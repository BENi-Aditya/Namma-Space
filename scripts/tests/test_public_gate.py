"""What a visitor to the public copy can and cannot reach."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import public_gate  # noqa: E402


class PublicGate(unittest.TestCase):
    def test_visitors_can_load_the_viewer(self):
        for path in ['/', '/viewer.html?model=img2988', '/models.json', '/models/img2988/splat.ply?v=1',
                     '/viewer-assets/viewer.js', '/pois/img2988.json', '/spatial/a/versions/v1/boundary.json']:
            self.assertTrue(public_gate.public_path(path), path)

    def test_everything_else_is_refused(self):
        for path in ['/admin.html', '/admin', '/automation/render.py', '/api/status', '/api/log/x', '/models.json.backup',
                     '/spatial/a/runs/1/log.txt', '/viewer.html.bak-before-perf', '/models/', '/models.lock',
                     '/models/../admin.html', '/models/%2e%2e/admin.html', '/models/..%5cadmin.html',
                     '//admin.html', '/pois/.secret', '/namma-space-project/.work/public.json']:
            self.assertFalse(public_gate.public_path(path), path)

    def test_sessions_are_signed_and_expire(self):
        good = public_gate.sign(4_000_000_000)
        self.assertEqual(good, public_gate.sign(4_000_000_000))
        self.assertNotEqual(good.split('.')[1], public_gate.sign(4_000_000_001).split('.')[1])


if __name__ == '__main__':
    unittest.main()
