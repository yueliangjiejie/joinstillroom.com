const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('public/quiet.html', 'utf8');
const script = html.match(/<script>\s*(\(function \(\) \{\s*var seen = [\s\S]*?\}\)\(\);)\s*<\/script>/)[1];
for (const webdriver of [false, true]) {
  const calls = [];
  const listeners = {};
  const addEventListener = (name, fn) => { listeners[name] = fn; };
  const window = { plausible: (name, props) => calls.push(name), addEventListener };
  vm.runInNewContext(script, {window, document: {addEventListener, hidden: true}, navigator: {webdriver}});
  listeners.visibilitychange?.();
  listeners.pagehide?.();
  assert.deepEqual(calls, []);
  window.stillroomTrack.result('sit-end');
  assert.deepEqual(calls, []);
  window.stillroomTrack.use('sit');
  window.stillroomTrack.use('sit');
  window.stillroomTrack.result('sit-end');
  window.stillroomTrack.result('sit-end');
  assert.deepEqual(calls, webdriver ? [] : ['use','result']);
}
console.log('PASS: passive visits and automation excluded, actual practice counted once.');
