const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'apps', 'viewer', 'viewer.html'), 'utf8');
const boundary = JSON.parse(fs.readFileSync(path.join(root, 'apps', 'viewer', 'boundaries', 'img2988.json'), 'utf8'));
const poiConfig = JSON.parse(fs.readFileSync(path.join(root, 'apps', 'viewer', 'boundaries', 'img2988_pois.json'), 'utf8'));
const models = JSON.parse(fs.readFileSync(path.join(root, 'apps', 'viewer', 'models.json'), 'utf8'));
const model = models.models.find(candidate => candidate.id === 'img2988');

assert.deepEqual(models.models.slice(0, 3).map(candidate => candidate.id), [
  'auditorium_30k_room_only',
  'img2990',
  'img2988'
]);
assert.equal(models.models[1].name, 'Lobby');
assert.equal(models.models[2].name, 'Scaler Innovation Lab');
assert.equal(models.models.some(candidate =>
  candidate.id === 'largeroom_50k_v3_reg' || candidate.id === 'largeroom_2dgs'
), false, 'Large Room variants should not appear in the web viewer');

function source(name) {
  const start = html.indexOf(`        function ${name}(`);
  assert.notEqual(start, -1, `Missing ${name} in viewer`);
  const end = html.indexOf('\n        }', start) + 10;
  assert.ok(end >= 10, `Could not extract ${name} from viewer`);
  return html.slice(start, end);
}

assert.equal(model.boundaryConfig, 'boundaries/img2988.json');
assert.equal(model.poiConfig, 'boundaries/img2988_pois.json');
assert.deepEqual(poiConfig.pois.map(poi => poi.name), [
  'Scaler Innovation Lab (Entrance)',
  'Robotics Lab 01',
  'Drone Lab 02',
  'XR Lab 03',
  'IoT Lab 05'
]);

const context = {
  activeBoundary: {
    data: boundary,
    bytes: Uint8Array.from(Buffer.from(boundary.walkableBits, 'base64'))
  },
  activePois: poiConfig.pois,
  activeNavGraph: null
};
vm.createContext(context);
vm.runInContext([
  'worldToCell',
  'cellToWorld',
  'cellWalkable',
  'boundaryIsWalkable',
  'boundaryResolveMove',
  'nearestWalkablePosition',
  'gridAStar',
  'computeNavPath',
  'computePoiPath'
].map(source).join('\n'), context);

const start = [-0.02, -0.12, -0.04];
const startCell = context.worldToCell(start[0], start[1]);
assert.equal(context.cellWalkable(...startCell), true);
const iotPoi = poiConfig.pois.find(poi => poi.id === 'iot_lab_05');
assert.ok(Math.abs(iotPoi.position[0] - start[0]) <= boundary.cellSize,
  'IoT Lab 05 target should remain on the default camera forward axis');

for (const poi of poiConfig.pois) {
  const pathPoints = context.computePoiPath(start, poi.id);
  assert.ok(pathPoints && pathPoints.length > 1, `No route to ${poi.name}`);
  const destination = pathPoints[pathPoints.length - 1];
  assert.ok(Math.hypot(destination[0] - poi.position[0], destination[1] - poi.position[1]) <= boundary.cellSize * 2,
    `${poi.name} route did not end near its POI`);
  assert.equal(destination[2], boundary.floorZ + 0.02);
  assert.equal(context.boundaryIsWalkable(destination[0], destination[1]), true);
  for (let i = 1; i < pathPoints.length; i++) {
    assert.equal(context.boundaryResolveMove(
      pathPoints[i - 1][0], pathPoints[i - 1][1],
      pathPoints[i][0], pathPoints[i][1]
    ), 1, `${poi.name} route crosses a blocked cell`);
  }
}

for (const point of boundary.navPoints) {
  const pointCell = context.worldToCell(point.x, point.y);
  assert.equal(context.cellWalkable(...pointCell), true);
  assert.ok(context.computeNavPath(start[0], start[1], point.x, point.y),
    `Unreachable navigation marker at ${point.x}, ${point.y}`);
}

console.log('PASS: IMG_2988 POIs and floor markers have reachable, floor-constrained routes.');
