"""The only listener meant to sit behind a public tunnel.

Visitors can look: the model library, the viewer and what it loads. Everything that changes
anything (uploads, the GPU, editing, automation) needs the password in
namma-space-project/.work/public.json. Anything not listed here is refused.
"""
import hashlib
import hmac
import json
import posixpath
import secrets
import threading
import time
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from admin_server import Handler, ROOT

SETTINGS = ROOT / 'namma-space-project/.work/public.json'
SECRET = secrets.token_bytes(32)  # a restart signs everyone out
SESSION_HOURS = 12
FILES = {'/editor.html', '/editor.js', '/automation-worker.js', '/automation/__init__.py', '/automation/analysis.py',
         '/automation/pipeline.py', '/automation/store.py', '/backend.json', '/', '/index.html', '/models.html', '/viewer.html', '/super-editor.html', '/gallery.js', '/studio.css', '/models.json', '/favicon.ico'}
FOLDERS = ('/viewer-assets/', '/vendor/', '/models/', '/boundaries/', '/pois/', '/spatial/', '/buildings/published/', '/buildings/spaces/', '/home/')
ATTEMPTS = []
LOCK = threading.Lock()

LOGIN = '''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in</title><link rel="stylesheet" href="/studio.css"></head><body><main style="max-width:360px"><h1>Sign in</h1><p>{note}</p><form method="post" action="/login"><label>Password<input type="password" name="password" autocomplete="current-password" required autofocus></label><button class="primary" style="width:100%">Sign in</button></form><p><a href="/models.html">← Back to the models</a></p></main></body></html>'''


def password():
    """The admin password, created on first use. It is never printed or sent out."""
    try:
        return str(json.loads(SETTINGS.read_text(encoding='utf-8'))['password'])
    except (FileNotFoundError, ValueError, KeyError):
        SETTINGS.parent.mkdir(parents=True, exist_ok=True)
        value = secrets.token_urlsafe(15)
        SETTINGS.write_text(json.dumps({'password': value}) + '\n', encoding='utf-8')
        return value


def allowed_origin(origin):
    """Vercel deployments, plus a custom domain given as "site" in public.json."""
    try:
        site = str(json.loads(SETTINGS.read_text(encoding='utf-8')).get('site', '')).rstrip('/')
    except (FileNotFoundError, ValueError):
        site = ''
    parsed = urlparse(origin)
    return bool(origin) and (origin == site or (parsed.scheme == 'https' and (parsed.hostname or '').endswith('.vercel.app')))


def sign(expires):
    return f'{expires}.{hmac.new(SECRET, str(expires).encode(), hashlib.sha256).hexdigest()}'


def public_path(raw):
    """May someone who has not signed in read this?"""
    path = unquote(urlparse(raw).path)
    # refuse anything that could mean another path once the file system sees it
    if '\\' in path or '\0' in path or posixpath.normpath(path) != (path.rstrip('/') or '/'):
        return False
    if path in FILES:
        return True
    if path.endswith('/') or path.endswith(('.bak', '.lock', '.tmp', '.log')) or '/runs/' in path or '/.' in path:
        return False
    return path.startswith(FOLDERS)


class PublicHandler(Handler):
    def valid_host(self):
        return True  # the tunnel's own host name; access is decided by sign-in

    def end_headers(self):
        # the published site may read the public model list, and nothing else across origins
        origin = self.headers.get('Origin', '')
        if urlparse(self.path).path == '/models.json' and allowed_origin(origin):
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
        super().end_headers()

    def signed_in(self):
        try:
            value = SimpleCookie(self.headers.get('Cookie', '')).get('ns_session').value
            expires = int(value.split('.')[0])
        except (AttributeError, ValueError):
            return False
        return expires > time.time() and hmac.compare_digest(value, sign(expires))

    def page(self, note, status=200, cookie=None):
        body = LOGIN.format(note=note).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        if cookie:
            self.send_header('Set-Cookie', cookie)
        self.end_headers()
        self.wfile.write(body)

    def redirect(self, to, cookie=None):
        self.send_response(303)
        self.send_header('Location', to)
        if cookie:
            self.send_header('Set-Cookie', cookie)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def refuse(self):
        path = urlparse(self.path).path
        if path.startswith('/api/'):
            return self.answer({'error': 'Sign in first.'}, 401)
        if path in ('/admin', '/admin.html'):
            return self.redirect('/login')
        self.send_error(404)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == '/login':
            return self.page('Signing in lets you upload videos and edit models.')
        if self.signed_in() or public_path(self.path):
            return super().do_GET()
        self.refuse()

    def do_HEAD(self):
        if self.signed_in() or public_path(self.path):
            return super().do_HEAD()
        self.refuse()

    def do_POST(self):
        if urlparse(self.path).path != '/login':
            if not self.signed_in():
                return self.answer({'error': 'Sign in first.'}, 401)
            return super().do_POST()
        with LOCK:  # slow down guessing, whoever is doing it
            now = time.time()
            ATTEMPTS[:] = [t for t in ATTEMPTS if now - t < 60]
            if len(ATTEMPTS) >= 8:
                return self.page('Too many attempts. Wait a minute.', 429)
            ATTEMPTS.append(now)
        length = min(int(self.headers.get('Content-Length', '0') or 0), 2000)
        given = parse_qs(self.rfile.read(length).decode('utf-8', 'replace')).get('password', [''])[0]
        if not hmac.compare_digest(given.encode(), password().encode()):
            return self.page('That password is not right.', 401)
        cookie = f'ns_session={sign(int(time.time()) + SESSION_HOURS * 3600)}; Path=/; Max-Age={SESSION_HOURS * 3600}; HttpOnly; Secure; SameSite=Strict'
        self.redirect('/admin.html', cookie)
