#!/usr/bin/env python3
"""Turn the standalone Terra-Preview.html into the website's opening page.

    python scripts/import_home.py C:/path/to/Terra-Preview.html

The standalone file carries its films and scene data inside itself (60 MB). Here they become
files under apps/viewer/home/, so the page opens at once and the films stream. The design is
left as it is; only links into the app are added. The model library itself is models.html.
"""
import argparse
import base64
import hashlib
import re
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / 'apps/viewer'

STYLE = '''<style>/* links into the app */
#terra .go{display:flex;align-items:center;gap:8px}
#terra .go a{padding:10px 17px;border:1px solid #ffffff40;border-radius:32px;background:#0a0b0ebe;color:#fff;font-size:14px;white-space:nowrap}
#terra .go a:hover{border-color:var(--accent);color:var(--accent)}
#terra .go a.campus{background:var(--accent);border-color:var(--accent);color:#141414;font-weight:600}
#terra .go a.campus:hover{background:#ffb984;color:#141414}
#terra #opening .go{animation:appear .8s .5s both}
#terra .hero .actions{flex-wrap:wrap}
#terra .hero .actions a{white-space:nowrap}
#terra footer .go a{border:0;background:none;padding:10px}
@media(min-width:741px) and (max-width:1750px){#terra .tourTag{top:calc(100% + 12px)}}
@media(max-width:1350px){#terra nav{gap:24px}}
@media(max-width:800px){
#terra #pin header nav{display:none}
#terra .go{gap:5px}
#terra .go a{padding:8px 11px;font-size:12px}
#terra .go .wide{display:none}
#terra footer{height:auto;padding-block:18px;gap:10px;flex-wrap:wrap}
#terra footer .go .wide{display:inline-flex}
}
@media(max-width:480px){#terra .filmTop,#terra #mast{flex-wrap:wrap;gap:10px}#terra .tourTag{display:none}}
</style></head>'''

CAMPUS = '<a class="campus" data-campus hidden>Walk the campus</a>'
LINKS = CAMPUS + '<a data-go="models">Models</a><a data-go="editor">Super Editor</a>'

# Old links such as /?model=img2988 opened a model: they still do.
REDIRECT = "<script>if(new URLSearchParams(location.search).has('model'))location.replace('viewer.html'+location.search)</script>"

FILM = '''<script>
// A server that can send parts of a file streams the film; seeking in one that cannot needs all of it.
(async()=>{for(const [selector,url] of [['#film','home/tour.mp4?v=TOUR'],['#showcase video','home/ar.mp4?v=AR']]){
 const video=document.querySelector(selector);let parts=false;
 try{parts=(await fetch(url,{method:'HEAD'})).headers.get('accept-ranges')==='bytes'}catch{}
 try{video.src=parts?url:URL.createObjectURL(await(await fetch(url)).blob())}catch{video.src=url}
}})();
</script>'''

ROUTES = '''<script>
window.terraRoutes = { create: 'admin.html', models: 'models.html', editor: 'super-editor.html' };
</script>'''

APP_LINKS = '''<script>
// Where "Create" goes depends on who is serving the page, exactly as in the model library.
(async()=>{
 const create=document.querySelectorAll('[data-go="create"]');
 const go=url=>create.forEach(a=>a.href=url);
 let local=false;try{local=(await fetch('/api/status')).ok}catch{}
 if(!local){
  let url='';try{url=(await(await fetch('backend.json',{cache:'no-store'})).json()).url.replace(/\\/$/,'')}catch{}
  go(/^https:\\/\\//.test(url)?(new URL(url).origin===location.origin?'admin.html':url+'/admin.html'):'models.html');
 }
})();
// The newest building published from the Super Editor.
(async()=>{try{
 const r=await fetch('buildings/published/index.json',{cache:'no-store'});if(!r.ok)return;
 const [b]=(await r.json()).buildings.sort((x,y)=>(y.publishedAt||'').localeCompare(x.publishedAt||''));if(!b)return;
 document.querySelectorAll('[data-campus]').forEach(a=>{a.href='viewer.html?building='+encodeURIComponent(b.id);a.title=b.name;a.hidden=false});
}catch{}})();
</script>
</body>'''


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('html', type=Path)
    page = parser.parse_args().html.read_text(encoding='utf-8')
    home = APP / 'home'
    files = {}

    def once(old, new):
        nonlocal page
        if page.count(old) != 1: raise SystemExit(f'This page is not laid out as expected ({page.count(old)} of: {old[:70]!r}). Nothing was written.')
        page = page.replace(old, new)

    # films: <script>(()=>{const raw=atob('...') ... </script>
    blocks = re.findall(r"<script>\s*\(\(\)=>\{const raw=atob\('[^']+'\);.*?</script>", page, re.S)
    if len(blocks) != 2: raise SystemExit('The two films were not found. Nothing was written.')
    for name, block in zip(('tour.mp4', 'ar.mp4'), blocks):
        files[name] = base64.b64decode(re.search(r"atob\('([^']+)'\)", block)[1])
        if files[name][4:8] != b'ftyp': raise SystemExit(f'{name} is not an MP4 film. Nothing was written.')
        once(block, '<!--FILM-->' if name == 'tour.mp4' else '')
    poster = re.search(r'poster="data:image/jpeg;base64,([^"]+)"', page)
    files['poster.jpg'] = base64.b64decode(poster[1])
    once(poster[0], 'poster="home/poster.jpg"')
    # the 3D library and the captured scene, loaded in the same order as before
    for name, start in (('three.js', 'window.TerraThree='), ('scene.js', 'window.TerraCapture=')):
        block = re.search(r'<script>\n(' + re.escape(start) + r'.*?)</script>', page, re.S)
        if not block: raise SystemExit(f'{start} was not found. Nothing was written.')
        files[name] = block[1].encode()
        once(block[0], f'<script src="home/{name}?v={hashlib.sha256(files[name]).hexdigest()[:10]}"></script>')
    version = lambda name: hashlib.sha256(files[name]).hexdigest()[:10]
    once('<!--FILM-->', FILM.replace('v=TOUR', 'v=' + version('tour.mp4')).replace('v=AR', 'v=' + version('ar.mp4')))

    routes = re.search(r'<script>\s*// For a homepage.*?</script>', page, re.S)
    once(routes[0], ROUTES)
    once('<meta charset="utf-8">', '<meta charset="utf-8">' + REDIRECT)
    once('</style></head>', '</style>\n' + STYLE)
    once('<button id="playFilm"', f'<div class="go">{LINKS}<a class="wide" data-go="create">Create from video</a><button id="playFilm"')
    once('<span></span></button></div>', '<span></span></button></div></div>')
    once('<button id="skip">Skip intro <i data-icon="down"></i></button>', f'<div class="go">{LINKS.replace(CAMPUS, "")}<button id="skip">Skip intro <i data-icon="down"></i></button></div>')
    once('<a data-go="models">Models</a></nav>', '<a data-go="models">Models</a><a data-go="editor">Super Editor</a><a data-campus hidden>Campus</a></nav>')
    once('<a data-go="models"><i data-icon="box"></i>View models</a></div>', '<a data-go="models"><i data-icon="box"></i>View models</a><a data-go="editor"><i data-icon="mesh"></i>Super Editor</a></div>')
    once('<a data-go="create">Create model <i data-icon="arrow"></i></a></footer>', f'<div class="go">{LINKS.replace(CAMPUS, "")}<a class="wide" data-go="create">Create model <i data-icon="arrow"></i></a></div></footer>')
    once('</body>', APP_LINKS)

    home.mkdir(exist_ok=True)
    for name, data in files.items(): (home / name).write_bytes(data)
    (APP / 'index.html').write_text(page, encoding='utf-8', newline='\n')
    for name, size in [('index.html', len(page)), *((f'home/{n}', len(d)) for n, d in files.items())]: print(f'{size / 1e6:8.2f} MB  {name}')


if __name__ == '__main__':
    main()
