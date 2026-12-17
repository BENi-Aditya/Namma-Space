"""Super Editor storage and measuring (temporary folder, no network)."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import buildings  # noqa: E402
from public_gate import public_path  # noqa: E402


def building(**patch):
    space = {'id': 's1', 'modelId': 'room', 'floorId': 'f0', 'name': 'Room', 'x': 1, 'y': 2, 'rotation': 30, 'scale': 1, 'visible': True, 'locked': False, 'footprint': None}
    return {'id': 'b1', 'name': 'Campus', 'description': '', 'floors': [{'id': 'f0', 'name': 'Ground Floor', 'height': 3.5}],
            'instances': [space], 'connections': [], 'start': {'instanceId': 's1', 'view': None}, **patch}


class Buildings(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.app = Path(self.folder.name)
        (self.app / 'models/room').mkdir(parents=True)
        (self.app / 'models/room/splat.ply').write_bytes(b'ply\n')
        self.manifest = json.dumps({'models': [{'id': 'room', 'name': 'Room', 'splat': 'models/room/splat.ply'}]})
        (self.app / 'models.json').write_text(self.manifest, encoding='utf-8')

    def tearDown(self):
        self.folder.cleanup()

    def save(self, data=None, rev=0, **extra):
        return buildings.change(self.app, {'op': 'save', 'building': data or building(), 'baseRev': rev, **extra})

    def test_saves_without_touching_models(self):
        self.assertEqual(self.save()['rev'], 1)
        self.assertEqual(self.save(building(name='New name'), 1)['rev'], 2)
        self.assertEqual(buildings.load(self.app, 'b1')['name'], 'New name')
        self.assertEqual(buildings.load(self.app, 'b1')['instances'][0]['tiltX'], 0)  # older buildings have no tilt
        self.assertEqual(buildings.listing(self.app)[0]['spaces'], 1)
        self.assertEqual((self.app / 'models.json').read_text(encoding='utf-8'), self.manifest)

    def test_keeps_a_known_outside_only(self):
        self.save(building(shell='new-sac'))
        self.assertEqual(buildings.load(self.app, 'b1')['shell'], 'new-sac')
        self.save(building(shell='<b>'), 1)
        self.assertNotIn('shell', buildings.load(self.app, 'b1'))

    def test_two_windows_cannot_overwrite_each_other_silently(self):
        self.save()
        with self.assertRaises(buildings.Conflict): self.save(building(name='Other'), 0)
        self.assertEqual(self.save(building(name='Other'), 0, force=True)['rev'], 2)

    def test_refuses_bad_data(self):
        bad = [building(id='../../x'), building(name=' '), building(floors=[]), building(start={'instanceId': 's1', 'view': {'position': 1}})]
        for patch in ({'x': float('nan')}, {'scale': 0}, {'tiltX': 90}, {'floorId': 'nowhere'}, {'modelId': '../x'}, {'x': True}):
            data = building(); data['instances'][0].update(patch); bad.append(data)
        data = building(); data['instances'] *= 2; bad.append(data)
        for item in bad:
            with self.assertRaises(ValueError): self.save(item)
        self.assertEqual(buildings.listing(self.app), [])

    def test_visitors_see_only_what_was_published(self):
        self.save()
        buildings.change(self.app, {'op': 'publish', 'id': 'b1'})
        self.save(building(name='Unfinished'), 1)
        published = json.loads((self.app / 'buildings/published/b1.json').read_text(encoding='utf-8'))
        self.assertEqual(published['name'], 'Campus')
        self.assertEqual(len(json.loads((self.app / 'buildings/published/index.json').read_text(encoding='utf-8'))['buildings']), 1)
        buildings.change(self.app, {'op': 'unpublish', 'id': 'b1'})
        self.assertFalse((self.app / 'buildings/published/b1.json').exists())

    def test_a_picture_is_published_and_removed_with_the_building(self):
        self.save()
        picture = self.app / 'buildings/published/b1.webp'
        buildings.change(self.app, {'op': 'publish', 'id': 'b1', 'picture': 'data:image/webp;base64,QUJD'})
        self.assertEqual(picture.read_bytes(), b'ABC')
        buildings.change(self.app, {'op': 'publish', 'id': 'b1', 'picture': 'data:text/html;base64,QUJD'})
        self.assertFalse(picture.exists())
        buildings.change(self.app, {'op': 'publish', 'id': 'b1', 'picture': 'data:image/webp;base64,QUJD'})
        buildings.change(self.app, {'op': 'unpublish', 'id': 'b1'})
        self.assertFalse(picture.exists())

    def test_cannot_publish_without_a_start_or_a_model(self):
        self.save(building(start=None))
        with self.assertRaises(ValueError): buildings.change(self.app, {'op': 'publish', 'id': 'b1'})
        self.save(building(), 1)
        (self.app / 'models/room/splat.ply').unlink()
        with self.assertRaises(ValueError): buildings.change(self.app, {'op': 'publish', 'id': 'b1'})

    def test_delete_keeps_a_copy(self):
        self.save()
        buildings.change(self.app, {'op': 'delete', 'id': 'b1'})
        self.assertEqual(buildings.listing(self.app), [])
        self.assertEqual(len(list((self.app / 'buildings/deleted').glob('b1-*.json'))), 1)

    def test_measures_a_known_room(self):
        import numpy as np
        rng = np.random.default_rng(0)
        n = 40_000  # 8 x 5 m room, 3 m high, Z up
        side = rng.integers(0, 4, n)
        u, v, h = rng.uniform(0, 8, n), rng.uniform(0, 5, n), rng.uniform(0, 3, n)
        walls = np.c_[np.where(side == 0, 0, np.where(side == 1, 8, u)), np.where(side == 2, 0, np.where(side == 3, 5, v)), h]
        floor = np.c_[rng.uniform(0, 8, n * 2), rng.uniform(0, 5, n * 2), np.zeros(n * 2)]
        ceiling = np.c_[rng.uniform(0, 8, n), rng.uniform(0, 5, n), np.full(n, 3.0)]
        points = np.r_[walls, floor, ceiling]
        names = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity', 'scale_0', 'scale_1', 'scale_2']
        table = np.zeros((len(points), len(names)), '<f4')
        table[:, :3], table[:, 6], table[:, 7:] = points, 4, np.log(0.03)
        header = 'ply\nformat binary_little_endian 1.0\ncomment Vertical Axis: z\n' + f'element vertex {len(points)}\n' + ''.join(f'property float {k}\n' for k in names) + 'end_header\n'
        (self.app / 'models/room/splat.ply').write_bytes(header.encode() + table.tobytes())
        found = buildings.space(self.app, 'room')
        self.assertAlmostEqual(found['width'], 8, delta=0.8)
        self.assertAlmostEqual(found['depth'], 5, delta=0.8)
        self.assertEqual((self.app / 'buildings/spaces/room.pts').stat().st_size, found['points'] * 12)
        self.assertEqual(buildings.space(self.app, 'room'), found)

    def test_public_visitors_cannot_read_drafts(self):
        self.assertTrue(public_path('/buildings/published/b1.json'))
        self.assertTrue(public_path('/super-editor.html'))
        self.assertTrue(public_path('/models.html'))
        self.assertTrue(public_path('/home/tour.mp4'))
        self.assertFalse(public_path('/buildings/drafts/b1.json'))
        self.assertFalse(public_path('/buildings/deleted/b1.json'))


if __name__ == '__main__':
    unittest.main()
