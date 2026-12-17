/* Automate without a server: the project's own Python (scripts/automation) runs here, in a
   background thread of the visitor's browser, on a private in-memory copy of the model.
   Nothing is uploaded and nothing shared is changed. */
const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.28.3/full/';
const APP = '/app';
let python = null, ready = null;

const say = text => postMessage({ progress: text });
const json = async path => { const r = await fetch(path, { cache: 'no-store' }); return r.ok ? r.text() : null; };

function write(path, data) {
  const parts = path.split('/').slice(1, -1);
  let at = '';
  for (const part of parts) { at += '/' + part; try { python.FS.mkdir(at); } catch { /* exists */ } }
  python.FS.writeFile(path, data);
}

/* The analysis needs only each splat's position, opacity and size: 7 of its ~60 numbers. */
function slim(buffer) {
  const head = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(65536, buffer.byteLength)));
  const end = head.indexOf('end_header');
  if (!head.startsWith('ply') || end < 0) throw new Error('This model is not a PLY file.');
  const lines = head.slice(0, end).split('\n').map(s => s.trim());
  const count = Number(lines.find(l => l.startsWith('element vertex')).split(' ').pop());
  const names = lines.filter(l => l.startsWith('property ')).map(l => l.split(' ').pop());
  const keep = ['x', 'y', 'z', 'opacity', 'scale_0', 'scale_1', 'scale_2'];
  if (!keep.every(k => names.includes(k)) || lines.some(l => l.startsWith('property ') && l.split(' ')[1] !== 'float')) {
    throw new Error('Automate needs a Gaussian splat PLY.');
  }
  const start = end + 'end_header\n'.length, stride = names.length * 4, columns = keep.map(k => names.indexOf(k) * 4);
  const source = new DataView(buffer, start);
  const header = new TextEncoder().encode(`ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${keep.map(k => `property float ${k}\n`).join('')}end_header\n`);
  const out = new Uint8Array(header.length + count * keep.length * 4);
  out.set(header);
  const view = new DataView(out.buffer, header.length);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < keep.length; k++) view.setFloat32((i * keep.length + k) * 4, source.getFloat32(i * stride + columns[k], true), true);
  }
  return out;
}

async function download(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The model could not be downloaded (${response.status}).`);
  const total = Number(response.headers.get('content-length')) || 0;
  if (!total) return response.arrayBuffer();
  const all = new Uint8Array(total), reader = response.body.getReader();
  let got = 0, shown = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    all.set(value, got);
    got += value.length;
    const percent = Math.floor(100 * got / total);
    if (percent !== shown) { shown = percent; say(`Downloading the model: ${percent}% of ${(total / 1048576).toFixed(0)} MB`); }
  }
  return all.buffer;
}

async function prepare(modelId) {
  say('Loading the analysis tools (first time only)…');
  importScripts(PYODIDE + 'pyodide.js');
  python = await loadPyodide({ indexURL: PYODIDE });
  await python.loadPackage(['numpy', 'scipy', 'opencv-python']);
  for (const name of ['__init__', 'analysis', 'pipeline', 'store']) {
    const text = await json(`automation/${name}.py`);
    if (text === null) throw new Error('The analysis code is missing from this site.');
    write(`/code/automation/${name}.py`, text);
  }
  const manifest = JSON.parse(await json('models.json'));
  const model = manifest.models.find(m => m.id === modelId);
  if (!model?.splat) throw new Error('This model has no Gaussian splat to analyse.');
  write(`${APP}/models.json`, JSON.stringify(manifest));
  for (const path of [model.boundaryConfig, model.poiConfig, `pois/${modelId}.json`]) {
    const text = path ? await json(path) : null;
    if (text !== null) write(`${APP}/${path}`, text);
  }
  const buffer = await download(model.splat);
  say('Reading the model…');
  write(`${APP}/${model.splat.split('?')[0]}`, slim(buffer));
  // the published paths carry a cache tag that the file system must not see
  python.runPython(`
import json, sys
sys.path.insert(0, '/code')
p = '${APP}/models.json'
data = json.load(open(p))
for m in data['models']:
    if m.get('splat'): m['splat'] = m['splat'].split('?')[0]
json.dump(data, open(p, 'w'))
from pathlib import Path
from automation import pipeline, store
import js

def launch(app, path, model_id, run_id, start):
    pipeline.execute(app, model_id, run_id, start)

store.launch = launch   # no subprocesses here: run the stages right away
original = pipeline.write_json
def report(path, value):
    original(path, value)
    if str(path).endswith('job.json'):
        running = [s['label'] for s in value.get('stages', []) if s.get('status') == 'running']
        if running: js.say(running[0] + '…')
pipeline.write_json = report

def call(action, text):
    body = json.loads(text)
    app, model, run = Path('${APP}'), body.get('modelId'), body.get('runId')
    if action == 'runs': out = {'runs': store.runs(app, model), **store.versions(app, model)}
    elif action == 'result': out = store.result(app, model, run)
    elif action == 'start': out = {'runId': store.start(app, model)}
    elif action == 'regenerate': store.regenerate(app, model, run, body.get('stage'), body.get('params')); out = {'ok': True}
    elif action == 'review': store.save_review(app, model, run, body.get('review')); out = {'ok': True}
    elif action in ('approve', 'rollback'):
        if action == 'approve': out = store.approve(app, model, run, body.get('accepted', []), body.get('review', {}))
        else: store.rollback(app, model, body.get('version')); out = {'ok': True}
        active = pipeline.read_json(app / 'spatial' / model / 'approved.json')
        if active and (active.get('boundary') or active.get('hidden')):
            out['setup'] = {'version': active['version'], 'rooms': active.get('rooms'),
                            'boundary': pipeline.read_json(app / active['boundary']) if active.get('boundary') else None,
                            'hidden': pipeline.read_json(app / active['hidden']) if active.get('hidden') else None}
        else:
            out['setup'] = None
    else: raise ValueError('Unknown request')
    return json.dumps(out)
`);
}

self.say = say;
onmessage = async ({ data }) => {
  const { id, action, body } = data;
  try {
    // listing before anything has run needs no downloads
    if (!python && action === 'runs') return postMessage({ id, result: { runs: [], versions: [], active: null } });
    ready ||= prepare(body.modelId).catch(e => { ready = null; python = null; throw e; });
    await ready;
    const call = python.globals.get('call');
    postMessage({ id, result: JSON.parse(call(action, JSON.stringify(body))) });
  } catch (e) {
    const text = String(e.message || e).trim().split('\n').pop().replace(/^(\w+\.)*\w+Error: /, '');
    postMessage({ id, error: text });
  }
};
