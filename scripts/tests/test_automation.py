"""The automation pipeline and approval on a small synthetic scan: two rooms and a door."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

try:
    import numpy as np
    import scipy  # noqa: F401
    import cv2  # noqa: F401
    from automation import analysis as an, pipeline, store
except ImportError:  # the analysis libraries are optional for the viewer itself
    np = None

RUN = '20260101-000000-abcd'


def scan(path):
    """8 x 4 m, a dividing wall with a 1 m door, a table, walls 2.5 m high. 1 unit = 1 m."""
    rng = np.random.default_rng(1)
    parts = []

    def box(x0, x1, y0, y1, z0, z1, n):
        parts.append(np.c_[rng.uniform(x0, x1, n), rng.uniform(y0, y1, n), rng.uniform(z0, z1, n)])

    box(0, 8, 0, 4, -0.01, 0.01, 30000)
    for x0, x1, y0, y1 in [(0, 8, 0, .1), (0, 8, 3.9, 4), (0, .1, 0, 4), (7.9, 8, 0, 4), (3.95, 4.05, 0, 1.5), (3.95, 4.05, 2.5, 4)]:
        box(x0, x1, y0, y1, 0, 2.5, 5000)
    box(1.5, 2.3, 1.6, 2.4, 0.6, 0.8, 2000)
    box(0, 8, 0, 4, 2.49, 2.51, 8000)
    points = np.concatenate(parts).astype(np.float32)
    names = ['x', 'y', 'z', 'opacity', 'scale_0', 'scale_1', 'scale_2']
    data = np.zeros(len(points), dtype=[(n, '<f4') for n in names])
    data['x'], data['y'], data['z'] = points.T
    data['opacity'] = 4
    for k in names[4:]:
        data[k] = np.log(0.02)
    header = 'ply\nformat binary_little_endian 1.0\n' + f'element vertex {len(data)}\n' + ''.join(f'property float {n}\n' for n in names) + 'end_header\n'
    path.write_bytes(header.encode() + data.tobytes())


@unittest.skipIf(np is None, 'numpy, scipy and opencv are needed for automation')
class Automation(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.app = Path(self.folder.name)
        (self.app / 'models/room').mkdir(parents=True)
        scan(self.app / 'models/room/splat.ply')
        self.model = {'id': 'room', 'defaultAsset': 'gaussian', 'splat': 'models/room/splat.ply', 'cameraUp': [0, 0, 1],
                      'viewState': {'camera': {'position': [1, 1, 1.6]}}}
        (self.app / 'models.json').write_text(json.dumps({'models': [self.model], 'latest': 'room'}), encoding='utf-8')
        (self.app / 'pois').mkdir()
        self.mine = {'id': 'mine', 'name': 'My desk', 'category': 'Office', 'description': '', 'floorId': '', 'info': '',
                     'position': {'x': 6, 'y': 2, 'z': 1}, 'thumbnail': None, 'hidden': False, 'createdAt': 't', 'updatedAt': 't'}
        (self.app / 'pois/room.json').write_text(json.dumps({'version': 2, 'pois': [self.mine]}), encoding='utf-8')
        self.run_dir = self.app / 'spatial/room/runs' / RUN

    def tearDown(self):
        self.folder.cleanup()

    def process(self):
        job = pipeline.execute(self.app, 'room', RUN)
        self.assertEqual(job['state'], 'ready', job.get('error'))
        return json.loads((self.run_dir / 'result.json').read_text(encoding='utf-8'))

    def approve(self, accepted, review):
        return store.approve(self.app, 'room', RUN, accepted, review)

    def cell(self, result, x, y):
        f = result['frame']
        walk = an.unpack(result['components']['walkable']['bits'], (f['rows'], f['cols']))
        return walk[int((y - f['y0']) / f['cell']), int((x - f['x0']) / f['cell'])]

    def add_blobs(self):
        """Fog outside the walls: large faint splats and a few spikes. Returns how many."""
        path = self.app / 'models/room/splat.ply'
        old = an.read_ply(path)
        rng = np.random.default_rng(2)
        fog = np.zeros(400, dtype=old.dtype)
        fog['x'], fog['y'], fog['z'] = rng.uniform(10, 16, 400), rng.uniform(-6, 10, 400), rng.uniform(0, 3, 400)
        fog['opacity'] = -1
        for k in ('scale_0', 'scale_1', 'scale_2'):
            fog[k] = np.log(rng.uniform(0.05, 2, 400))
        data = np.concatenate([fog[:200], old, fog[200:]])
        header = 'ply\nformat binary_little_endian 1.0\n' + f'element vertex {len(data)}\n' + ''.join(f'property float {n}\n' for n in old.dtype.names) + 'end_header\n'
        path.write_bytes(header.encode() + data.tobytes())
        return len(old)

    def test_hides_blobs_outside_the_building_only(self):
        kept = self.add_blobs()
        result = self.process()
        c = result['components']['cleanup']
        self.assertEqual((c['total'], c['removed']), (kept + 400, 400))
        saved = json.loads((self.run_dir / 'hidden.json').read_text(encoding='utf-8'))
        mask = an.unpack(saved['bits'], (1, saved['count']))[0]
        self.assertTrue(mask[:200].all() and mask[-200:].all() and not mask[200:-200].any())

    def test_blob_removal_is_versioned_and_leaves_the_model_alone(self):
        self.add_blobs()
        before = (self.app / 'models/room/splat.ply').read_bytes()
        self.process()
        version = self.approve(['cleanup'], {})['version']
        active = json.loads((self.app / 'spatial/room/approved.json').read_text(encoding='utf-8'))
        self.assertTrue((self.app / active['hidden']).is_file())
        self.assertEqual((self.app / 'models/room/splat.ply').read_bytes(), before)
        # approving something else later keeps it; rolling back removes it
        self.approve(['floor_plan'], {})
        self.assertIn('hidden', json.loads((self.app / 'spatial/room/approved.json').read_text(encoding='utf-8')))
        store.rollback(self.app, 'room', None)
        self.assertFalse((self.app / 'spatial/room/approved.json').exists())
        self.assertEqual(version, 1)

    def test_finds_the_floor_rooms_door_and_obstacles(self):
        result = self.process()
        c = result['components']
        self.assertAlmostEqual(result['frame']['unitsPerMetre'], 1, delta=0.15)
        self.assertTrue(self.cell(result, 1, 1) and self.cell(result, 6, 2) and self.cell(result, 4, 2))
        self.assertFalse(self.cell(result, 1.9, 2.0), 'the table must block')
        self.assertFalse(self.cell(result, 4.0, 0.7), 'the wall must block')
        self.assertEqual(len(c['rooms']['rooms']), 2)
        self.assertEqual(len(c['rooms']['doors']), 1)
        self.assertEqual(c['graph']['components'], 1)
        self.assertEqual(c['validation']['issues'], [])
        self.assertNotIn('pois', c, 'automation does no location labelling')

    def test_approval_versions_and_keeps_existing_data(self):
        self.process()
        ply = (self.app / 'models/room/splat.ply').read_bytes()
        locations = (self.app / 'pois/room.json').read_bytes()
        self.approve(['walkable', 'collision', 'rooms'], {})
        active = json.loads((self.app / 'spatial/room/approved.json').read_text(encoding='utf-8'))
        self.assertTrue((self.app / active['boundary']).is_file())
        self.assertEqual(self.approve(['walkable', 'collision'], {})['version'], 2)
        self.assertEqual((self.app / 'pois/room.json').read_bytes(), locations)
        self.assertEqual((self.app / 'models/room/splat.ply').read_bytes(), ply)
        store.rollback(self.app, 'room', 1)
        self.assertEqual(store.versions(self.app, 'room')['active'], 1)
        store.rollback(self.app, 'room', None)
        self.assertFalse((self.app / 'spatial/room/approved.json').exists())
        self.assertTrue((self.app / 'spatial/room/versions/v2/config.json').exists())

    def test_hand_edits_apply(self):
        result = self.process()
        f = result['frame']
        walk = an.unpack(result['components']['walkable']['bits'], (f['rows'], f['cols']))
        out = self.approve(['walkable', 'collision'], {})
        erased = [int(i) for i in np.flatnonzero(walk)[:200]]
        smaller = self.approve(['walkable', 'collision'], {'walkableEdits': {'remove': erased}})
        self.assertLess(smaller['walkable_m2'], out['walkable_m2'])
        table = result['components']['collision']['items']
        freed = self.approve(['walkable', 'collision'], {'rejectedObstacles': [o['id'] for o in table]})
        self.assertGreater(freed['walkable_m2'], out['walkable_m2'])

    def test_failures_are_reported_and_retry_reuses_finished_stages(self):
        (self.app / 'models/room/splat.ply').write_bytes(b'ply\nnot a splat\nend_header\n')
        job = pipeline.execute(self.app, 'room', RUN)
        self.assertEqual(job['state'], 'failed')
        self.assertIn('Preparing model', job['error'])
        scan(self.app / 'models/room/splat.ply')
        self.process()
        (self.app / 'models/room/splat.ply').unlink()
        self.assertEqual(pipeline.execute(self.app, 'room', RUN, 'walkable')['state'], 'ready')


if __name__ == '__main__':
    unittest.main()
