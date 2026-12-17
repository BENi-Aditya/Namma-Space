/* Model Editor: start an automation run, watch its real stages, review, approve. */
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const modelId = new URLSearchParams(location.search).get('model');
const PARTS = [
  ['cleanup', 'Outer blob removal', 'blob_margin', 'Kept around the building (m)'],
  ['floor_plan', 'Floor plan', 'fill_holes', 'Hole filling (m)'],
  ['walkable', 'Walkable areas', 'narrowest', 'Narrowest half-gap (m)'],
  ['collision', 'Collision geometry', 'obstacle_weight', 'Obstacle threshold'],
  ['rooms', 'Rooms and doorways', 'room_core', 'Room separation (m)'],
  ['graph', 'Navigation graph'],
];
const DEFAULTS = { fill_holes: 0.4, narrowest: 0.3, obstacle_weight: 3, room_core: 0.6, blob_margin: 0.3 };
let token, model, data, runId, known = [], currentGrid = null, listing = { runs: [], versions: [] };
let review = blank(), maps = null, tool = 'select', view = null, timer = 0;

function blank() { return { accept: {}, rejectedObstacles: [], walkableEdits: { add: [], remove: [] }, roomNames: {} }; }
function say(text, bad) { const m = $('#message'); m.textContent = text || ''; m.className = text ? 'notice' + (bad ? ' error' : '') : ''; }
// Without the local server (the published site) the same Python runs in this browser.
let worker = null, waiting = new Map(), calls = 0;
const SETUP = () => `namma.spatial:${modelId}`;
const mine = () => { try { return JSON.parse(localStorage.getItem(SETUP())); } catch { return null; } };
function local(action, body) {
  if (!worker) {
    worker = new Worker('automation-worker.js');
    worker.onmessage = ({ data }) => {
      if (data.progress) { $('#state').textContent = 'Working'; say(data.progress); return; }
      const call = waiting.get(data.id); waiting.delete(data.id);
      if (data.error) call.reject(new Error(data.error)); else call.resolve(data.result);
    };
    worker.onerror = () => { for (const call of waiting.values()) call.reject(new Error('Automate stopped: this device may not have enough memory.')); waiting.clear(); worker = null; };
  }
  return new Promise((resolve, reject) => { waiting.set(++calls, { resolve, reject }); worker.postMessage({ id: calls, action, body: { modelId, ...body } }); })
    .then(out => {
      if (action === 'approve' || action === 'rollback') {
        if (out.setup) localStorage.setItem(SETUP(), JSON.stringify(out.setup)); else localStorage.removeItem(SETUP());
      }
      if (action === 'start') say('');
      return out;
    });
}
async function api(path, body) {
  if (!token) {
    const [action, query] = path.split('?');
    return local(action, body || Object.fromEntries([...new URLSearchParams(query)].map(([k, v]) => [{ run: 'runId', model: 'modelId' }[k] || k, v])));
  }
  const r = await fetch('/api/automation/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Namma-Token': token }, body: JSON.stringify({ modelId, ...body }) } : { cache: 'no-store' });
  const out = await r.json().catch(() => null);
  if (!r.ok || !out) throw new Error(out?.error || `The server answered ${r.status}. Restart start-viewer and reload.`);
  return out;
}
const json = async path => { const r = await fetch(path, { cache: 'no-store' }); return r.ok ? r.json() : null; };
const bits = (text, n) => { const raw = atob(text), out = new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = (raw.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1; return out; };

// ---------------------------------------------------------------- loading

async function refreshList() {
  listing = await api('runs?model=' + encodeURIComponent(modelId));
  const select = $('#runs');
  select.hidden = !listing.runs.length;
  select.replaceChildren(...listing.runs.map(j => el('option', { value: j.runId, textContent: `${new Date(j.created * 1000).toLocaleString()} — ${j.state}` })));
  if (runId) select.value = runId;
  renderHistory();
}

async function openRun(id) {
  clearTimeout(timer);
  const changed = id !== runId;
  runId = id;
  data = await api(`result?model=${encodeURIComponent(modelId)}&run=${encodeURIComponent(id)}`);
  if (changed) { review = { ...blank(), ...data.review }; view = null; }
  const running = data.job?.state === 'running';
  maps = !running && data.result?.components?.validation ? decode(data.result) : null;
  known = await locations();
  currentGrid = await activeGrid();
  renderAll();
  if (running) timer = setTimeout(() => openRun(id).catch(e => say(e.message, true)), 600);
  else await refreshList();
}

async function locations() {
  const saved = await json(`pois/${modelId}.json`);
  if (saved) return saved.pois;
  const authored = model.poiConfig ? await json(model.poiConfig) : null;
  return (authored?.pois || []).map(p => ({ id: p.id, name: p.name, position: { x: p.position[0], y: p.position[1], z: p.position[2] } }));
}

async function activeGrid() {
  if (!token && mine()?.boundary) return mine().boundary;
  const active = data?.active;
  const path = active?.boundary || model.boundaryConfig;
  return path ? json(path) : null;
}

function decode(result) {
  const f = result.frame, n = f.cols * f.rows, c = result.components;
  const labels = new Uint16Array(n);
  const raw = atob(c.collision.labels);
  for (let i = 0; i < n; i++) labels[i] = raw.charCodeAt(2 * i) | (raw.charCodeAt(2 * i + 1) << 8);
  return { f, floor: bits(c.floor_plan.floor, n), walkable: bits(c.walkable.bits, n), labels };
}

// ---------------------------------------------------------------- panels

function renderAll() {
  const job = data?.job, ready = job?.state === 'ready';
  const completed = ready && data.active?.runId === runId;
  const running = job?.stages?.find(s => s.status === 'running');
  $('#state').textContent = !job ? 'No run yet' : job.state === 'running' ? (running?.label || 'Queued') : completed ? 'Completed' : ready ? 'Ready for review' : 'Failed';
  $('#automate').disabled = job?.state === 'running';
  const done = job?.stages?.filter(s => s.status === 'done').length || 0;
  $('#stages').replaceChildren(...(job?.stages || []).map(s => el('li', {},
    el('b', { textContent: { done: '✓', running: '▸', failed: '✗' }[s.status] || '·' }),
    el('span', { textContent: `${s.label}${s.message ? ' — ' + s.message : ''}${s.seconds !== undefined ? ` (${s.seconds}s)` : ''}`, className: s.status === 'failed' ? 'error' : '' }))));
  if (job?.stages?.length) $('#stages').append(el('li', { className: 'muted', textContent: `${done} of ${job.stages.length} stages finished` }));
  if (job?.state === 'failed') {
    const from = job.stages?.find(s => s.status !== 'done')?.name || 'prepare';
    $('#stages').append(el('li', { className: 'error', textContent: job.error }),
      el('li', {}, el('button', { className: 'small', textContent: 'Retry from the failed stage', onclick: () => regenerate(from) })));
  }
  renderComponents();
  draw();
}

function summary(name, c) {
  if (name === 'cleanup') return c.removed ? `Hides ${c.removed.toLocaleString()} splats (${(100 * c.removed / c.total).toFixed(1)}%) of fog and blobs outside the building, in the overview only. The model file is not changed.` : 'No blobs outside the building.';
  if (name === 'floor_plan') return `${c.width_m} × ${c.depth_m} m, ${c.area_m2} m² of floor seen`;
  if (name === 'walkable') return `${c.area_m2} m² walkable`;
  if (name === 'collision') return `${c.items.length} obstacles, ${review.rejectedObstacles.length} ignored by you`;
  if (name === 'rooms') return `${c.rooms.length} room(s), ${c.doors.length} doorway(s)`;
  return `${c.nodes.length} nodes, ${c.edges.length} connections, ${c.components} part(s)`;
}

function renderComponents() {
  const comps = maps ? data.result.components : null;
  $('#approve').hidden = !comps;
  const root = $('#components');
  root.replaceChildren();
  if (!comps) return;
  const a = comps.analysis;
  root.append(el('div', { className: 'card' }, el('h3', { textContent: 'Analysis and validation' }),
    el('p', { textContent: `Floor fit ${Math.round(a.floorFit * 100)}% (±${a.floorError_m} m, slope ${a.floorSlope_deg}°). Scale from ${a.scaleSource} (confidence ${Math.round(a.scaleConfidence * 100)}%).` }),
    ...[...a.warnings, ...comps.validation.issues].map(w => el('p', { className: 'warn', textContent: '⚠ ' + w })),
    ...(comps.validation.issues.length ? [] : [el('p', { textContent: 'No validation issues found on the proposed map.' })])));
  for (const [name, title, param, paramLabel] of PARTS) {
    const c = comps[name], state = review.accept[name];
    if (!c) continue; // a run from before this step existed
    const unusable = (name === 'walkable' || name === 'cleanup') && c.unusable;
    const choose = value => () => { review.accept[name] = state === value ? undefined : value; persist(); renderAll(); };
    const row = el('div', { className: 'row' },
      el('button', { className: 'small' + (state === 'accept' ? ' on-accept' : ''), textContent: state === 'accept' ? 'Accepted' : 'Accept', disabled: !!unusable, onclick: choose('accept') }),
      el('button', { className: 'small' + (state === 'reject' ? ' on-reject' : ''), textContent: state === 'reject' ? 'Rejected' : 'Reject', onclick: choose('reject') }));
    if (param) {
      const input = el('input', { type: 'number', step: param === 'obstacle_weight' ? 0.5 : 0.1, value: data.result.params?.[param] ?? DEFAULTS[param], ariaLabel: paramLabel, title: paramLabel });
      row.append(input, el('button', { className: 'small', textContent: 'Regenerate', title: paramLabel + '. Later stages are recomputed too.', onclick: () => regenerate(name, { [param]: Number(input.value) }) }));
    } else row.append(el('button', { className: 'small', textContent: 'Regenerate', onclick: () => regenerate(name) }));
    const card = el('div', { className: 'card' },
      el('div', { className: 'row' }, el('h3', { textContent: title }), el('span', { className: 'tag', textContent: `confidence ${Math.round((c.confidence || 0) * 100)}%` })),
      el('p', { textContent: summary(name, c) }), ...(c.warnings || []).map(w => el('p', { className: 'warn', textContent: w })));
    if (name === 'rooms') for (const room of c.rooms) card.append(el('input', { value: review.roomNames[room.id] ?? room.name, ariaLabel: `Name of ${room.name}`, title: `${room.area_m2} m²`, onchange: e => { review.roomNames[room.id] = e.target.value; persist(); } }));
    if (name === 'cleanup') {
      const here = `viewer.html?edit=1&model=${encodeURIComponent(modelId)}`;
      if (token && c.removed) card.append(el('p', {}, el('a', { href: `${here}&run=${encodeURIComponent(runId)}`, target: '_blank', textContent: 'Preview the overview without the blobs ↗' })));
      card.append(el('p', { className: 'muted' }, 'Something left over? ', el('a', { href: here + '&erase=1', textContent: 'Remove it with the eraser brush' }), '.'));
    }
    if (name === 'graph') card.append(el('p', { className: 'muted', textContent: c.note }));
    card.append(row);
    root.append(card);
  }
  const chosen = PARTS.filter(([n]) => review.accept[n] === 'accept').map(([, t]) => t);
  $('#approveNote').textContent = chosen.length ? 'Will save: ' + chosen.join(', ') + '.' : 'Accept the parts you want to keep.';
  $('#save').disabled = !chosen.length;
}

function renderHistory() {
  const root = $('#history');
  const item = (label, active, version) => el('div', { className: 'row', style: 'margin:6px 0' }, el('span', { textContent: label, style: 'flex:1;font-size:12px' }),
    active ? el('span', { className: 'tag', textContent: 'active' }) : el('button', { className: 'small', textContent: 'Use this', onclick: () => rollback(version) }));
  const saved = !token && mine();
  if (saved && !listing.versions.some(v => v.version === saved.version)) {
    // approved in an earlier visit: it is applied in this browser until removed
    root.replaceChildren(el('div', { className: 'row', style: 'margin:6px 0' }, el('span', { textContent: 'Your saved setup (this browser)', style: 'flex:1;font-size:12px' }), el('span', { className: 'tag', textContent: 'active' })),
      el('button', { className: 'small', textContent: 'Remove it and use the published setup', onclick: () => { localStorage.removeItem(SETUP()); say('The viewer now uses the published setup.'); renderHistory(); } }),
      ...listing.versions.map(v => item(`Version ${v.version} · ${v.created}`, false, v.version)));
    return;
  }
  root.replaceChildren(item('Built-in setup (original)', listing.active === null || listing.active === undefined, null),
    ...listing.versions.map(v => item(`Version ${v.version} · ${v.created}${v.walkable_m2 ? ` · ${v.walkable_m2} m² walkable` : ''}${v.walkable_m2 < 5 ? ' (unusable)' : ''}`, listing.active === v.version, v.version)));
}

// ---------------------------------------------------------------- actions

function persist() {
  if (data?.job?.state !== 'ready') return;
  clearTimeout(persist.timer);
  persist.timer = setTimeout(() => api('review', { runId, review }).catch(e => say(e.message, true)), 500);
}

async function regenerate(stage, params) {
  try {
    if (['floor_plan', 'walkable', 'collision'].includes(stage)) { review.rejectedObstacles = []; await api('review', { runId, review }); }
    // obstacle settings also change what the floor plan and walkable stages see
    await api('regenerate', { runId, stage: stage === 'collision' ? 'floor_plan' : stage, params });
    say('');
    await openRun(runId);
  } catch (e) { say(e.message, true); }
}

async function rollback(version) {
  try {
    await api('rollback', { version });
    say(version === null ? 'The viewer now uses the original built-in setup.' : `The viewer now uses version ${version}.`);
    await refreshList();
    if (runId) await openRun(runId);
  } catch (e) { say(e.message, true); }
}

$('#automate').onclick = async () => {
  try { $('#automate').disabled = true; say(''); const { runId: id } = await api('start', {}); await refreshList(); await openRun(id); }
  catch (e) { say(e.message, true); $('#automate').disabled = false; }
};
$('#runs').onchange = e => openRun(e.target.value).catch(err => say(err.message, true));
$('#acceptAll').onclick = () => {
  const c = data.result.components;
  for (const [name] of PARTS) if (review.accept[name] !== 'reject' && (name !== 'graph' || c.graph.components <= 1) && !(c.walkable.unusable && ['walkable', 'collision', 'graph'].includes(name)) && c[name] && !(name === 'cleanup' && (c.cleanup.unusable || !c.cleanup.removed))) review.accept[name] = 'accept';
  persist(); renderAll();
  say('All valid parts accepted. Press Save approved results to use them.');
};
$('#save').onclick = async () => {
  const accepted = PARTS.map(p => p[0]).filter(n => review.accept[n] === 'accept');
  if (accepted.includes('walkable') && !accepted.includes('collision') && !confirm('Without collision geometry, furniture and pillars will not block movement. Save anyway?')) return;
  try {
    $('#save').disabled = true;
    clearTimeout(persist.timer);
    const out = await api('approve', { runId, accepted, review });
    await refreshList(); await openRun(runId);
    say(`Saved as version ${out.version}${out.walkable_m2 ? `, ${out.walkable_m2} m² walkable` : ''}. The viewer loads it now.`);
  } catch (e) { say(e.message, true); $('#save').disabled = false; }
};

// ---------------------------------------------------------------- map

const canvas = $('#map');
const layer = name => $(`[data-layer="${name}"]`).checked;
const toScreen = (col, row) => [view.x + col * view.s, view.y + (maps.f.rows - row) * view.s];
const toCell = (x, y) => [(x - view.x) / view.s, maps.f.rows - (y - view.y) / view.s];
const cellOf = p => [(p.x - maps.f.x0) / maps.f.cell, (p.y - maps.f.y0) / maps.f.cell];

function draw() {
  const ratio = devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * ratio; canvas.height = h * ratio;
  const g = canvas.getContext('2d');
  g.scale(ratio, ratio);
  if (!maps) { g.fillStyle = '#777'; g.fillText(data ? 'Waiting for results…' : 'Press Automate to analyse this model.', 20, 30); return; }
  const { f, floor, walkable, labels } = maps;
  if (!view) { const s = Math.min(w / f.cols, h / f.rows) * 0.95; view = { s, x: (w - f.cols * s) / 2, y: (h - f.rows * s) / 2 }; }
  const image = new ImageData(f.cols, f.rows);
  const added = new Set(review.walkableEdits.add), removed = new Set(review.walkableEdits.remove), ignored = new Set(review.rejectedObstacles);
  const now = layer('current') && currentGrid;
  const t = model.viewState?.position || { x: 0, y: 0 }, scale = model.viewState?.scale || 1;
  const nowBits = now ? bits(currentGrid.walkableBits, currentGrid.cols * currentGrid.rows) : null;
  for (let row = 0; row < f.rows; row++) for (let col = 0; col < f.cols; col++) {
    const i = row * f.cols + col;
    let c = [8, 8, 10];
    if (layer('floor') && floor[i]) c = [62, 62, 70];
    if (layer('walkable') && (walkable[i] || added.has(i)) && !removed.has(i)) c = added.has(i) ? [90, 220, 250] : [52, 150, 96];
    if (layer('walkable') && removed.has(i)) c = [90, 40, 90];
    if (layer('obstacles') && labels[i]) c = ignored.has(labels[i]) ? [110, 100, 60] : [205, 66, 55];
    if (now) {
      const gx = Math.floor(((f.x0 + (col + .5) * f.cell) * scale + t.x - currentGrid.origin[0]) / currentGrid.cellSize);
      const gy = Math.floor(((f.y0 + (row + .5) * f.cell) * scale + t.y - currentGrid.origin[1]) / currentGrid.cellSize);
      if (gx >= 0 && gy >= 0 && gx < currentGrid.cols && gy < currentGrid.rows && nowBits[gy * currentGrid.cols + gx]) c = [c[0] * .6, c[1] * .6, Math.min(255, c[2] + 130)];
    }
    image.data.set([...c, 255], ((f.rows - 1 - row) * f.cols + col) * 4);
  }
  const small = el('canvas', { width: f.cols, height: f.rows });
  small.getContext('2d').putImageData(image, 0, 0);
  g.imageSmoothingEnabled = false;
  g.drawImage(small, view.x, view.y, f.cols * view.s, f.rows * view.s);
  const comps = data.result.components;
  const dot = (x, y, r, fill, label) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = fill; g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1; g.stroke(); if (label) { g.fillStyle = '#fff'; g.font = '11px system-ui'; g.shadowColor = '#000'; g.shadowBlur = 3; g.fillText(label, x + r + 3, y + 4); g.shadowBlur = 0; } };
  if (layer('graph')) {
    g.strokeStyle = 'rgba(80,160,255,.55)'; g.lineWidth = 1; g.beginPath();
    for (const [a, b] of comps.graph.edges) { const p = comps.graph.nodes[a], q = comps.graph.nodes[b]; g.moveTo(...toScreen(p[1] + .5, p[0] + .5)); g.lineTo(...toScreen(q[1] + .5, q[0] + .5)); }
    g.stroke();
  }
  if (layer('rooms')) {
    for (const d of comps.rooms.doors) { const [x, y] = toScreen(d.col, d.row); g.strokeStyle = '#4aa8ff'; g.lineWidth = 3; g.strokeRect(x - 5, y - 5, 10, 10); }
    for (const r of comps.rooms.rooms) { const [x, y] = toScreen(r.col, r.row); g.fillStyle = '#bfe0ff'; g.font = 'bold 13px system-ui'; g.fillText(review.roomNames[r.id] ?? r.name, x - 24, y - 14); }
  }
  if (layer('pois')) {
    for (const p of known) { const [col, row] = cellOf(p.position); dot(...toScreen(col, row), 4, '#fff', p.name); }
  }
}

let drag = null;
function paint(e) {
  const box = canvas.getBoundingClientRect(), [col, row] = toCell(e.clientX - box.left, e.clientY - box.top), r = Number($('#brush').value);
  const add = new Set(review.walkableEdits.add), remove = new Set(review.walkableEdits.remove);
  for (let y = Math.floor(row - r); y <= row + r; y++) for (let x = Math.floor(col - r); x <= col + r; x++) {
    if (x < 0 || y < 0 || x >= maps.f.cols || y >= maps.f.rows || (x + .5 - col) ** 2 + (y + .5 - row) ** 2 > r * r) continue;
    const i = y * maps.f.cols + x;
    if (tool === 'add') { add.add(i); remove.delete(i); } else { remove.add(i); add.delete(i); }
  }
  review.walkableEdits = { add: [...add], remove: [...remove] };
  persist(); draw();
}
canvas.onpointerdown = e => {
  if (!maps) return;
  canvas.setPointerCapture(e.pointerId);
  const box = canvas.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
  if (e.button !== 0) { drag = { pan: true, x: e.clientX, y: e.clientY }; return; }
  if (tool !== 'select') { drag = { paint: true }; paint(e); return; }
  const [col, row] = toCell(x, y);
  const label = col >= 0 && row >= 0 && col < maps.f.cols && row < maps.f.rows ? maps.labels[Math.floor(row) * maps.f.cols + Math.floor(col)] : 0;
  if (label) {
    const list = review.rejectedObstacles, at = list.indexOf(label);
    if (at < 0) list.push(label); else list.splice(at, 1);
    const o = data.result.components.collision.items[label - 1];
    say(`Obstacle ${label} (${o.type}, ${o.area_m2} m², confidence ${Math.round(o.confidence * 100)}%) ${at < 0 ? 'will be ignored' : 'blocks movement again'}. ${o.note}`);
    persist(); renderComponents(); draw();
  } else drag = { pan: true, x: e.clientX, y: e.clientY };
};
canvas.onpointermove = e => {
  if (!drag) return;
  if (drag.pan) { view.x += e.clientX - drag.x; view.y += e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; draw(); }
  else paint(e);
};
canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };
canvas.oncontextmenu = e => e.preventDefault();
canvas.addEventListener('wheel', e => {
  if (!view) return;
  e.preventDefault();
  const box = canvas.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top, k = Math.exp(-e.deltaY * 0.001);
  view = { s: view.s * k, x: x - (x - view.x) * k, y: y - (y - view.y) * k };
  draw();
}, { passive: false });
addEventListener('resize', () => { view = null; draw(); });
for (const b of document.querySelectorAll('[data-tool]')) b.onclick = () => { tool = b.dataset.tool; document.querySelectorAll('[data-tool]').forEach(o => o.setAttribute('aria-pressed', o === b)); };
for (const c of document.querySelectorAll('[data-layer]')) c.onchange = draw;

// ---------------------------------------------------------------- start

(async () => {
  try {
    const status = await json('/api/status');
    token = status?.token || null;
    if (!token) $('.intro p').textContent += ' Here it runs in your browser: results are saved in this browser only, and the first run downloads the whole model.';
    const manifest = await json('models.json');
    model = manifest?.models.find(m => m.id === modelId);
    if (!model) throw new Error('Unknown model. Open the editor from the model library.');
    $('#title').textContent = model.name;
    $('#view').href = 'viewer.html?model=' + encodeURIComponent(modelId);
    $('#erase').href = 'viewer.html?edit=1&erase=1&model=' + encodeURIComponent(modelId);
    $('#back').href = 'viewer.html?edit=1&model=' + encodeURIComponent(modelId);
    await refreshList();
    $('#automate').disabled = false;
    if (listing.runs.length) await openRun(listing.runs[0].runId);
    else draw();
  } catch (e) { $('#title').textContent = 'Model Editor'; say(e.message, true); }
})();
