/**
 * 到访计数持久性哨兵（v39.9）：deploy 后必跑——join 一次，跨 alarm 周期复查，计数不得回滚。
 * 用法：node tools/verify-visits.mjs [https://joinstillroom.com]
 * 退出码非 0 = 计数回滚（多实例竞写回归），必须排查后再收工。
 */
import { createRequire } from 'node:module';
const require = createRequire(new URL('..', import.meta.url));
const WebSocket = require('ws');

const BASE = process.argv[2] || 'https://joinstillroom.com';
const q = () => fetch(BASE + '/api/visits').then(r => r.json()).then(v => v.today.total);

const t0 = await q();
const ws = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws?room=pine&inst=0');
await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
await new Promise(r => setTimeout(r, 3000));
const t1 = await q();
await new Promise(r => setTimeout(r, 70000)); // 跨至少一个 alarm 周期
const t2 = await q();
ws.close();

console.log(`哨兵: join前=${t0} join后3s=${t1} 73s后=${t2}`);
const ok = t1 >= t0 + 1 && t2 >= t1;
if (!ok) {
  console.error('FAIL: 计数回滚（join 未持久化或被覆盖）——查 flushNow/mergeVisits/多实例竞写');
  process.exit(1);
}
console.log('PASS: 计数单调持久，无回滚');
