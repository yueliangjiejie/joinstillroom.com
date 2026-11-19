/* 到访计数核心纯函数（v39.9 抽取）：无 CF 依赖，DO 与测试共用。
   背景：11-13 三次计数回滚事故的根因是 deploy 过渡期新旧 DO 实例并发全量覆盖写；
   本模块的合并语义保证计数单调不减，所有写路径经 mergeVisits 后物理上无法回滚。 */

// One flag per device and calendar day: 1 = visited, 2 = also entered via a room share.
export function recordDevice(visits,id,shared) {
  visits.shareTracked=true;
  if (!id || !/^[a-zA-Z0-9-]{8,64}$/.test(id)) return;
  if (!visits.u) visits.u={};
  visits.u[id]=shared || visits.u[id]===2 ? 2 : 1;
}

export function publicVisits(visits,currentDate) {
  if (!visits) return visits;
  const { u, archive, shareTracked, ...counts } = visits;
  const devices=Object.values(u || {});
  const shared=devices.filter(flag => flag===2).length;
  return { ...counts, devices:devices.length, shareDevices:(shareTracked || shared || visits.date===currentDate) ? shared : null };
}

export function emptyVisits(date) {
  return { date, h: Array(24).fill(0), total: 0, o: Array(24).fill(0), n: Array(24).fill(0), p: Array(24).fill(0), c: {} };
}

/* 深拷贝基准（flush 成功后的快照，用于计算本实例增量） */
export function snapshotVisits(v) {
  if (!v) return null;
  return { date: v.date, h: v.h.slice(), total: v.total, o: (v.o || []).slice(), n: (v.n || []).slice(), p: (v.p || []).slice(), c: Object.assign({}, v.c || {}), u: Object.assign({}, v.u || {}) };
}

/* 合并语义（单调不减）：
   - 存储无当天数据（或跨天）→ 本实例值即基准（全量写）
   - 有基准（base）→ target = 存储现值 + max(0, 本实例增量)
   - 无基准（实例首次 flush）→ 与存储现值取逐项 max（宁可多计不可回滚）
   - p（峰值）恒取 max；c（国家）逐键 max 并并集 */
export function mergeVisits(pv, cur, base) {
  const r = emptyVisits(cur.date);
  r.h = cur.h.slice(); r.total = cur.total;
  r.o = (cur.o || Array(24).fill(0)).slice();
  r.n = (cur.n || Array(24).fill(0)).slice();
  r.p = (cur.p || Array(24).fill(0)).slice();
  r.c = Object.assign({}, cur.c || {});
  r.u = Object.assign({}, cur.u || {});
  r.shareTracked=!!(cur.shareTracked || (pv?.date===cur.date && pv.shareTracked));
  if (!pv || pv.date !== cur.date) return r;
  const b = (base && base.date === cur.date) ? base : null;
  const pos = x => Math.max(0, x);
  for (let i = 0; i < 24; i++) {
    const dh = b ? pos(cur.h[i] - b.h[i]) : 0;
    const dO = (b && b.o) ? pos(cur.o[i] - b.o[i]) : 0;
    const dN = (b && b.n) ? pos(cur.n[i] - b.n[i]) : 0;
    r.h[i] = Math.max(cur.h[i], (pv.h ? pv.h[i] : 0) + dh);
    r.o[i] = Math.max(cur.o[i], (pv.o ? pv.o[i] : 0) + dO);
    r.n[i] = Math.max(cur.n[i], (pv.n ? pv.n[i] : 0) + dN);
    r.p[i] = Math.max(cur.p[i], pv.p ? pv.p[i] : 0);
  }
  const dT = b ? pos(cur.total - b.total) : 0;
  r.total = Math.max(cur.total, (pv.total || 0) + dT);
  const pc = pv.c || {}, bc = (b && b.c) || {};
  const keys = new Set([...Object.keys(r.c), ...Object.keys(pc)]);
  for (const k of keys) {
    const dC = b ? pos((cur.c[k] || 0) - (bc[k] || 0)) : 0;
    r.c[k] = Math.max(cur.c[k] || 0, (pc[k] || 0) + dC);
  }
  /* 独立设备集（v39.12）：与存储并集（set 语义，单调不减） */
  for (const [id,flag] of Object.entries(pv.u || {})) r.u[id]=Math.max(r.u[id]===2?2:1,flag);
  return r;
}

/* 跨天判断：cur 为内存当前值，todayKey 为目标日 → 返回需归档的旧值或 null */
export function staleDay(v, todayKey) {
  return (v && v.date && v.date !== todayKey) ? v : null;
}

/* 功能使用计数合并（与 mergeVisits 同语义：单调不减，免疫多实例覆盖）：
   feat 为 {功能: 次数} 累计对象（跨天不清零）；base 为本实例上次 flush 快照 */
export function mergeCounts(pv, cur, base) {
  const r = Object.assign({}, cur || {});
  const p = pv || {}, b = base || {};
  const keys = new Set([...Object.keys(r), ...Object.keys(p)]);
  for (const k of keys) {
    const delta = Math.max(0, (r[k] || 0) - (b[k] || 0));
    r[k] = Math.max(r[k] || 0, (p[k] || 0) + delta);
  }
  return r;
}
export function snapshotCounts(c) { return Object.assign({}, c || {}); }
