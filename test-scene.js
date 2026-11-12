'use strict';

const fs = require('fs');
const assert = require('assert');
const vm = require('vm');
const html = fs.readFileSync(require('path').join(__dirname, 'public/quiet.html'), 'utf8');
const numbers = s => (s.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
const match = (pattern, label) => {
  const found = html.match(pattern);
  assert(found, label + ' missing');
  return numbers(found[1]);
};

// The roof must cover the entire 15.4 × 9.4 m tea platform, not just look closed from one camera angle.
const roof = match(/teaRoofGeo\.setAttribute\('position',new THREE\.Float32BufferAttribute\(\[([\s\S]*?)\],3\)\)/, 'tea roof vertices');
const indices = match(/teaRoofGeo\.setIndex\(\[([\s\S]*?)\]\)/, 'tea roof faces');
assert.strictEqual(roof.length, 18, 'tea roof needs six vertices');
assert.strictEqual(indices.length, 18, 'tea roof needs six triangles');
const inside = (x, z, a, b, c) => {
  const cross = (p, q) => (x - p[0]) * (q[1] - p[1]) - (z - p[1]) * (q[0] - p[0]);
  const d1 = cross(a, b), d2 = cross(b, c), d3 = cross(c, a);
  const negative = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const positive = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(negative && positive);
};
for (let x = -7.5; x <= 7.5; x += .5) for (let z = -4.5; z <= 4.5; z += .5) {
  assert(indices.some((_, i) => {
    if (i % 3) return false;
    const pts = indices.slice(i, i + 3).map(n => [roof[n * 3], roof[n * 3 + 2]]);
    return inside(x, z, ...pts);
  }), `tea roof gap at ${x}, ${z}`);
}
console.log('PASS: tea roof covers all platform sample points');

const entry = match(/var AREA_ENTRY=\{[^\n]*tea:\[([^\]]+)\]/, 'tea entrance');
const horse = match(/var HORSE_SPOT=\{[^\n]*tea:\[([^\]]+)\]/, 'tea horse spot');
const sign = match(/areaSign\(([^)]+),'茶棚'\)/, 'tea sign');
const dist = (x, z) => Math.hypot(x - entry[0], z - entry[1]);
assert(dist(-64 + horse[0], -64 + horse[1]) > 3.5, 'horse blocks tea entrance');
assert(dist(sign[0], sign[1]) > 3.5, 'sign blocks tea entrance');
console.log('PASS: horse and sign clear the user at tea entrance');

assert(/if\(mtn>=5&&mtn<=8\)continue/.test(html), 'south hills can look like a second floating roof');
console.log('PASS: tea skyline has no overlapping polygon hills');

// A courtyard waypoint must update the world position used by placeAvatar.
const routeStep = html.match(/function advanceCourtyardRoute\(\)\{[\s\S]*?\n\}/);
assert(routeStep, 'courtyard route step missing');
const avatar = { userData: {} };
const routeState = {
  courtyardRoute: [{ x: 0, z: -4.7 }], courtyardWalking: true, courtyardWaypoint: null,
  area: { x: 0, z: 0 }, selfV: { id: 'visitor', wx: 0, wz: 15.5 },
  avatars: { visitor: avatar },
  placeAvatar: (g, v) => { g.userData.tx = v.wx; g.userData.tz = v.wz; },
  sendMove: () => {}, updateAreaButtons: () => {}
};
vm.runInNewContext(routeStep[0] + '\nadvanceCourtyardRoute();', routeState);
assert.strictEqual(routeState.selfV.wz, -4.7, 'courtyard route kept a stale world position');
assert.strictEqual(avatar.userData.tz, -4.7, 'avatar did not receive the indoor waypoint');
console.log('PASS: courtyard route advances the avatar world target');
