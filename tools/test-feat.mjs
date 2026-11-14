/**
 * feat 计数集成测试（独立于 test.js 主流程——主流程当前被并行会话改动回归，见台账）
 * 用法：node tools/test-feat.mjs
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'));
const WebSocket = require('ws');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = 8099;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (n, c) => { if (c) { pass++; console.log('PASS:', n); } else { fail++; console.log('FAIL:', n); } };

const srv = spawn(process.execPath, [path.join(HERE, '..', 'server.js')], {
  env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore'
});
await sleep(1200);

try {
  const v0 = await (await fetch(`http://127.0.0.1:${PORT}/api/visits`)).json();
  check('feat 字段存在', v0.feat && typeof v0.feat === 'object');
  const bow0 = v0.feat.bow || 0, incense0 = v0.feat.incense || 0;

  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?room=pine&inst=0`);
  await new Promise(r => ws.on('open', r));
  await sleep(300);
  ws.send(JSON.stringify({ t: 'act', a: 'bow' }));
  ws.send(JSON.stringify({ t: 'act', a: 'incense', c: 2 }));
  await sleep(300);
  const v1 = await (await fetch(`http://127.0.0.1:${PORT}/api/visits`)).json();
  check('bow 计数 +1', (v1.feat.bow || 0) === bow0 + 1);
  check('incense 计数 +1', (v1.feat.incense || 0) === incense0 + 1);
  ws.send(JSON.stringify({ t: 'paint', x: 3, y: 4, c: 5 }));
  await sleep(250);
  const v2 = await (await fetch(`http://127.0.0.1:${PORT}/api/visits`)).json();
  check('paint 计数 +1', (v2.feat.paint || 0) === ((v1.feat.paint || 0)) + 1);
  const statsPage = await fetch(`http://127.0.0.1:${PORT}/stats`);
  const statsBody = await statsPage.text();
  check('stats 页含功能区块', statsPage.status === 200 && statsBody.indexOf('t-feat') >= 0 && statsBody.indexOf('功能使用排行') >= 0);
  ws.close();
} catch (e) {
  console.log('ERROR:', e.message);
  fail++;
} finally {
  srv.kill();
}
console.log('---');
console.log(`feat-integration: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
