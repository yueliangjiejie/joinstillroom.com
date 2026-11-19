/* 对抗性测试：11-13 三次回滚事故的最小复现全部固化为用例。
   运行：node cf/test/test-visits-core.mjs */
import { publicVisits, emptyVisits, snapshotVisits, mergeVisits, staleDay, mergeCounts, snapshotCounts } from '../src/visits-core.js';

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('PASS:', name); }
  else { failed++; console.log('FAIL:', name); }
}

/* ── 用例 1：单实例正常累积 ── */
{
  const v = emptyVisits('2026-11-13');
  v.h[10]++; v.total++; v.c.KR = 1;
  const m = mergeVisits(null, v, null);
  check('1a 首次 flush 全量写', m.total === 1 && m.h[10] === 1 && m.c.KR === 1);
  const base = snapshotVisits(m);
  v.h[10]++; v.total++; v.c.KR = 2;
  const m2 = mergeVisits(m, v, base);
  check('1b 增量累加', m2.total === 2 && m2.h[10] === 2);
}

/* ── 用例 2：事故复现 A——旧实例（无增量）覆盖新实例已写值 ──
   实例 B 内存还是 total=0（没收到 join），base=null，它 flush 时不得抹掉实例 A 已写的 total=1 */
{
  const a = emptyVisits('2026-11-13');
  a.h[14]++; a.total++; a.c.CN = 1;
  const persisted = mergeVisits(null, a, null); // 实例 A 已写入存储
  const b = emptyVisits('2026-11-13');          // 实例 B：一无所知的旧实例
  const m = mergeVisits(persisted, b, null);    // B 全量覆盖写 → 事故现场
  check('2a 旧实例空状态不得回滚存储（当日 total≥1）', m.total >= 1);
  check('2b 小时桶不得回滚', m.h[14] >= 1);
  check('2c 国家不得丢失', (m.c.CN || 0) >= 1);
}

/* ── 用例 3：事故复现 B——两实例各自有增量（真并发）── */
{
  const a = emptyVisits('2026-11-13');
  a.h[14] += 2; a.total += 2; a.c.KR = 2;
  const persisted = mergeVisits(null, a, null);
  const b = emptyVisits('2026-11-13');
  b.h[14]++; b.total++; b.c.KR = 1; b.c.US = 1; // B 自己也 join 了 1 次
  const m = mergeVisits(persisted, b, null);    // B 无 base → 逐项 max（保守）
  check('3a 并发增量不丢（取 max 保守）', m.total >= 2 && m.h[14] >= 2);
  check('3b 国家并集', (m.c.KR || 0) >= 2 && (m.c.US || 0) >= 1);
}

/* ── 用例 4：带 base 的正确增量叠加（正常路径）── */
{
  const persisted = emptyVisits('2026-11-13'); persisted.h[14] = 5; persisted.total = 5; persisted.c.KR = 5;
  const mem = emptyVisits('2026-11-13'); mem.h[14] = 7; mem.total = 7; mem.c.KR = 7; // 本实例又 +2
  const base = emptyVisits('2026-11-13'); base.h[14] = 5; base.total = 5; base.c.KR = 5;
  const m = mergeVisits(persisted, mem, base);
  check('4a delta 叠加', m.total === 7 && m.h[14] === 7);
  // 存储被别的实例推进到 10，本实例 +2 → 12
  const persisted2 = emptyVisits('2026-11-13'); persisted2.h[14] = 10; persisted2.total = 10; persisted2.c.KR = 10;
  const m2 = mergeVisits(persisted2, mem, base);
  check('4b 存储现值+本实例增量', m2.total === 12 && m2.h[14] === 12 && m2.c.KR === 12);
}

/* ── 用例 5：跨天——存储是昨天，内存今天 → 全量新天，昨天由调用方归档 ── */
{
  const pv = emptyVisits('2026-11-12'); pv.total = 9;
  const cur = emptyVisits('2026-11-13'); cur.total = 1;
  const m = mergeVisits(pv, cur, null);
  check('5a 新天从本实例值开始', m.date === '2026-11-13' && m.total === 1);
  check('5b staleDay 识别昨天', staleDay(pv, '2026-11-13') === pv && staleDay(cur, '2026-11-13') === null);
}

/* ── 用例 6：单调性 fuzz——随机序列下存储值永不回退 ── */
{
  let persisted = null, base = null;
  const mem = emptyVisits('2026-11-13');
  let prevTotal = 0, mono = true;
  for (let step = 0; step < 500; step++) {
    // 模拟随机 join / 采样 / 另一实例推进存储
    if (Math.random() < 0.5) { const h = (Math.random() * 24) | 0; mem.h[h]++; mem.total++; const cc = ['KR','CN','US'][(Math.random()*3)|0]; mem.c[cc] = (mem.c[cc]||0)+1; }
    const other = persisted ? JSON.parse(JSON.stringify(persisted)) : null;
    if (other && Math.random() < 0.3) { other.total += 2; other.h[3] += 2; } // 别的实例也在写
    const m = mergeVisits(other, mem, base);
    if (m.total < prevTotal - 0.0001) mono = false;
    prevTotal = m.total;
    persisted = m; base = snapshotVisits(m);
    // 内存对齐已合并值（与 DO flushNow 相同语义）
    mem.total = m.total; mem.h = m.h.slice(); mem.c = Object.assign({}, m.c);
  }
  check('6 500 步随机竞写单调不减', mono);
}

/* ── 用例 7：功能计数 mergeCounts——旧实例空状态不得回滚 + 并发增量 + 单调 fuzz ── */
{
  const a = { bow: 5, incense: 2 };
  const persisted = mergeCounts(null, a, null);
  const staleInstance = {}; // 旧实例一无所知，全量覆盖写 → 不得回滚
  const m1 = mergeCounts(persisted, staleInstance, null);
  check('7a 旧实例空状态不回滚功能计数', m1.bow >= 5 && m1.incense >= 2);
  const mem = { bow: 6, paint: 1 }; const base = { bow: 5, paint: 1 }; // 本实例 bow +1
  const m2 = mergeCounts({ bow: 9 }, mem, base); // 存储被别实例推进到 9
  check('7b delta 叠加', m2.bow === 10 && m2.paint === 1);
  let mono = true, prev = 0, curC = {}, baseC = null, persistC = null;
  for (let s = 0; s < 300; s++) {
    if (Math.random() < .5) { const k = ['bow','bell','wish'][(Math.random()*3)|0]; curC[k] = (curC[k]||0)+1; }
    const other = persistC ? Object.assign({}, persistC) : null;
    if (other && Math.random() < .3) other.bow = (other.bow||0) + 3;
    const m = mergeCounts(other, curC, baseC);
    if ((m.bow||0) < prev - .001) mono = false;
    prev = m.bow || 0; persistC = m; baseC = snapshotCounts(m); curC = Object.assign({}, m);
  }
  check('7c 300 步随机竞写功能计数单调', mono);
}

{
  const a = emptyVisits('2026-11-18'); a.total=3; a.u={'d1':1,'d2':1,'d3':1};
  const m1 = mergeVisits(null, a, null);
  check('8a merge 保留设备集', Object.keys(m1.u).length === 3);
  const stale = emptyVisits('2026-11-18');
  const m2 = mergeVisits(m1, stale, null);
  check('8b 旧实例空状态不丢设备集', Object.keys(m2.u).length >= 3);
  const persisted = JSON.parse(JSON.stringify(m1)); persisted.u['d4']=1;
  const mem = JSON.parse(JSON.stringify(a)); mem.u['d5']=1;
  const base = JSON.parse(JSON.stringify(a));
  const m3 = mergeVisits(persisted, mem, base);
  check('8c 设备并集（存储d4+本实例d5）', m3.u['d4']===1 && m3.u['d5']===1 && m3.u['d1']===1);
  const snap = snapshotVisits(m3);
  check('8d snapshot 携带设备集', Object.keys(snap.u).length === 5);
}

{
  const a=emptyVisits('2026-11-19'), b=emptyVisits(a.date);
  check('unmeasured archived share traffic stays unknown',publicVisits(a).shareDevices===null);
  a.shareTracked=true;
  check('measured day without shares reports zero',publicVisits(mergeVisits(a,b,null)).shareDevices===0);
  a.u={sameDevice:2};b.u={sameDevice:1};
  check('share attribution survives stale writers in either order',
    mergeVisits(a,b,null).u.sameDevice===2 && mergeVisits(b,a,null).u.sameDevice===2);
}
console.log('---');
console.log('visits-core: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
