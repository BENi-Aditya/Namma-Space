"""Saving locations through the local studio server (temporary folder, no network)."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import admin_server  # noqa: E402


def poi(ident='p1', **patch):
    return {'id': ident, 'name': 'XR Lab', 'category': 'XR Lab', 'position': {'x': 1, 'y': 2, 'z': 3}, **patch}


class PoiStorage(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.original = admin_server.APP
        admin_server.APP = Path(self.folder.name)
        self.manifest = json.dumps({'models': [{'id': 'room'}], 'latest': 'room'})
        (admin_server.APP / 'models.json').write_text(self.manifest, encoding='utf-8')

    def tearDown(self):
        admin_server.APP = self.original
        self.folder.cleanup()

    def save(self, item, base=None, **extra):
        return admin_server.change_poi({'modelId': 'room', 'op': 'save', 'poi': item, 'baseUpdatedAt': base, **extra})

    def stored(self):
        return json.loads((admin_server.APP / 'pois/room.json').read_text(encoding='utf-8'))['pois']

    def test_create_update_delete_persists_and_leaves_the_model_alone(self):
        created = self.save(poi())[0]
        self.assertEqual(self.stored()[0]['name'], 'XR Lab')
        updated = self.save(poi(name='Renamed'), created['updatedAt'])[0]
        self.assertEqual(updated['createdAt'], created['createdAt'])
        self.assertEqual(self.stored()[0]['name'], 'Renamed')
        admin_server.change_poi({'modelId': 'room', 'op': 'delete', 'id': 'p1'})
        self.assertEqual(self.stored(), [])
        self.assertEqual((admin_server.APP / 'models.json').read_text(encoding='utf-8'), self.manifest)

    def test_repeated_requests_do_not_duplicate(self):
        self.save(poi())
        self.save(poi())
        self.assertEqual(len(self.stored()), 1)

    def test_stale_edit_is_refused(self):
        first = self.save(poi())[0]
        self.save(poi(name='One'), first['updatedAt'])
        with self.assertRaises(admin_server.Conflict):
            self.save(poi(name='Two'), first['updatedAt'])
        self.assertEqual(self.stored()[0]['name'], 'One')

    def test_seed_is_used_only_for_the_first_change(self):
        self.save(poi('new'), seed=[poi('old')])
        self.save(poi('other'), seed=[poi('ignored')])
        self.assertEqual([p['id'] for p in self.stored()], ['old', 'new', 'other'])

    def test_bad_input_is_refused(self):
        for bad in [poi(name=' '), poi(id='../x'), poi(position={'x': 1, 'y': float('nan'), 'z': 0}),
                    poi(thumbnail='javascript:alert(1)'), poi(description='x' * 3000)]:
            with self.assertRaises(ValueError):
                self.save(bad)
        with self.assertRaises(ValueError):
            admin_server.change_poi({'modelId': '../../etc', 'op': 'save', 'poi': poi()})
        self.assertFalse((admin_server.APP / 'pois').exists())


if __name__ == '__main__':
    unittest.main()
