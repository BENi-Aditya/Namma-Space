from pathlib import Path
import base64,json,hashlib
r=Path(__file__).resolve().parent/'Share'
template=(r/'Terra-Space.html').read_text()
data=base64.b64encode((r/'Powai.ply').read_bytes()).decode()
init="""<script>window.terraFile=new Blob([Uint8Array.from(atob('"""+data+"""'),c=>c.charCodeAt(0))]);</script>"""
(r/'Powai-Walkthrough.html').write_text(template.replace('<div id="root"></div>', '<div id="root"></div>'+init))
