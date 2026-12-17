#!/usr/bin/env python3
"""Local viewer server. Never terminates a process to claim its port."""
import argparse
from http.server import ThreadingHTTPServer
from admin_server import Handler as StudioHandler, start_worker
import remote_gpu
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8080)
    parser.add_argument('--public-port', type=int, help='also serve a sign-in protected copy on this port, for a tunnel')
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error('port must be between 1 and 65535')
    class ViewerHandler(StudioHandler):
        def do_POST(self):
            allowed = ['/api/view-state', '/api/rename', '/api/add-model', '/api/erase-copy', '/api/pois', '/api/buildings']
            # with a GPU server configured, this viewer also takes videos
            if remote_gpu.config(): allowed += ['/api/upload', '/api/upload-chunk', '/api/cancel', '/api/retry']
            if not self.path.startswith('/api/automation/') and self.path.split('?')[0] not in allowed:
                return self.answer({'error':'Start ./start-admin.sh to manage training.'}, 403)
            super().do_POST()
    handler = ViewerHandler
    try:
        server = ThreadingHTTPServer(('127.0.0.1', args.port), handler)
        if remote_gpu.config(): start_worker()
        if args.public_port:
            import threading
            from public_gate import PublicHandler, password
            password()  # create it now so it can be read before anyone visits
            public = ThreadingHTTPServer(('127.0.0.1', args.public_port), PublicHandler)
            threading.Thread(target=public.serve_forever, daemon=True).start()
            print(f'Public copy on http://127.0.0.1:{args.public_port}/ (password in namma-space-project/.work/public.json)', flush=True)
    except OSError as error:
        parser.exit(1, f'Cannot serve port {args.port}: {error}. Choose --port 8081. No process was stopped.\n')
    print(f'Namma Space: http://127.0.0.1:{args.port}/', flush=True)
    print('Local preview only. Public HTTPS deployment is required for submission.', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
