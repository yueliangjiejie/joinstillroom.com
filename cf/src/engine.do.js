'use strict';
import { tea } from './tea.mjs';
import { courtyardSpawn, resolveSpot, validMove, crowdClear, firstFreeHallSeat } from '../../public/nav.mjs';
// 方寸之间 · Durable Object 房间引擎（自 server.js 移植，wire 协议逐条一致）
//
// 休眠安全 v2（2026-11-11 线上断线修复）：
// v1 把 ws.meta / live Map / insts Set 全放在 DO 内存里，DO 休眠或被运行体逐出后
// 这些状态全部丢失——唤醒后消息因 meta 为空被静默丢弃（连接变僵尸）、实例成员表
// 清空（同房互不可见）、客户端 25s app 层 ping 每次唤醒 DO 使其永远睡不着，反而
// 更频繁地被逐出、整房断线（2026-11-11 线上实测：单用户 5 分钟两次「连接断开了」）。
// v2 的全部状态都在 edge 一侧：
//   - 每个连接的 meta 经 serializeAttachment 挂在 socket 上（唤醒后 deserialize 重建）
//   - 实例成员按需 getWebSockets('r:房间:实例') 派生，不再维护内存 Set
//   - 客户端 {"t":"ping"} 由 setWebSocketAutoResponse 在 edge 代答，DO 可真正休眠
// DO 内存只剩 merit/wall/lamps 缓存（storage 兜底）与限速滑动窗口（瞬态，丢了无害）。

const CAP = 50, MAXI = 8, COUNT_CAP = 30;
const ROOMS = [
  { id: 'lotus', name: 'Lotus Hall' },
  { id: 'pine', name: 'Pine Hall' },
  { id: 'cloud', name: 'Cloud Hall' }
];
const ROOM_MAP = { lotus: 1, pine: 1, cloud: 1 };
const NAME_FIRST = ['Quiet','Calm','Gentle','Warm','Still','Soft','Slow','Clear','Bright','Deep'];
const NAME_SECOND = ['Wind','Wave','Pine','Bird','River','Cloud','Moon','Stone','Leaf','Rain'];
const COLORS = ['#e8a87c','#c38d9e','#85dcb0','#41b3a3','#e27d60','#f6c85f','#9fd3c7','#b8a9c9'];
const LAMP_TTL = 24 * 3600 * 1000, LAMP_MAX = 500;
const WALL_W = 24, WALL_H = 16, WALL_COLORS = 16;
let CHIME_TIMES = '05:00,18:00'.split(',');
let WALL_MILES = '100,500,1000'.split(',').map(Number);

/* visits-core：计数/合并纯函数（cf/test/test-visits-core.mjs 对抗测试覆盖，
   2026-11-13 三次回滚事故后所有写路径必须经 mergeVisits） */
import { practiceApi } from './practice-metrics.mjs';
import { mergeVisits, snapshotVisits, mergeCounts, snapshotCounts, recordDevice, publicVisits } from './visits-core.js';

export class Engine {
  constructor(state, env) {
    this.ctx = state;
    this.env = env;
    if (env) {
      if (env.CHIME_TIMES) CHIME_TIMES = String(env.CHIME_TIMES).split(',');
      if (env.WALL_MILES) WALL_MILES = String(env.WALL_MILES).split(',').map(Number);
    }
    // edge 代答客户端 app 层 ping（请求串必须与 quiet.html 的 send({t:'ping'})
    // 序列化结果逐字节一致）：消息不再进 DO，休眠期间也保活。
    try {
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    } catch (e) {}
    this.rooms = {}; ROOMS.forEach(r => this.rooms[r.id] = { merit: 0 });
    this.wall = new Uint8Array(WALL_W * WALL_H);
    this.lamps = [];
    this.visits = null; // 当天到访计数 {date,h:[24],total}，join 时累加、跨天归档（v39）
    this.feat = null; this._fbase = null; // 功能使用累计 {bow:n,...}（v39.10，跨天不清零）
    this.loaded = false;
    this.meta = new Map(); // 仅缓存，唤醒后按 attachment 逐个重建
    this.saveT = 0;
    state.blockConcurrencyWhile(() => this.load());
  }

  async load() {
    if (this.loaded) return;
    this.loaded = true;
    const p = await this.ctx.storage.get('persist');
    if (p) {
      p.merit && ROOMS.forEach(r => { if (typeof p.merit[r.id] === 'number') this.rooms[r.id].merit = p.merit[r.id]; });
      if (Array.isArray(p.wall)) for (let i = 0; i < p.wall.length && i < this.wall.length; i++) this.wall[i] = p.wall[i] | 0;
      if (Array.isArray(p.lamps)) this.lamps = p.lamps.filter(l => l && l.t > Date.now() - LAMP_TTL).slice(-LAMP_MAX);
      if (p.visits && p.visits.date) {
        console.log('[visits] load(): persist.date=' + p.visits.date + ' total=' + p.visits.total + ' | today=' + this.todayKey());
        if (p.visits.date === this.todayKey()) { this.visits = p.visits; this._vbase = snapshotVisits(p.visits); }
        else {
          /* 跨天休眠窗口：恢复的旧天数据先归档，再开新一天（否则被 flushNow 覆盖丢失——11-12 数据曾因此丢失） */
          try { await this.ctx.storage.put('v:' + p.visits.date, p.visits); } catch (e) {}
        }
      }
      if (p.feat && typeof p.feat === 'object') { this.feat = p.feat; this._fbase = snapshotCounts(p.feat); }
      if (!this.feat) this.feat = {};
    }
    if (!this.visits) this.visits = { date: this.todayKey(), h: Array(24).fill(0), total: 0, o: Array(24).fill(0), n: Array(24).fill(0), p: Array(24).fill(0), c: {} };
    this.repairDuplicateIds();
    this.sampleOnline();
    this.scheduleChime();
  }

  saveSoon() {
    if (this.saveT) return;
    this.saveT = setTimeout(() => { this.saveT = 0; this.flushNow(); }, 5000);
  }
  /* 增量合并写（v39.9）：合并语义在 visits-core.js（对抗测试覆盖），Engine 只做读-合并-写编排 */
  async flushNow() {
    try {
      this.ensureTodayVisits();
      const merit = {}; ROOMS.forEach(r => merit[r.id] = this.rooms[r.id].merit);
      let p = {};
      try { p = (await this.ctx.storage.get('persist')) || {}; } catch (e) {}
      const merged = mergeVisits(p.visits, this.visits, this._vbase);
      if (p.visits && p.visits.date && p.visits.date !== merged.date) {
        try { await this.ctx.storage.put('v:' + p.visits.date, p.visits); } catch (e) {}
      }
      p.merit = merit; p.wall = Array.from(this.wall); p.lamps = this.lamps; p.visits = merged;
      p.feat = mergeCounts(p.feat, this.feat, this._fbase);
      this._fbase = snapshotCounts(p.feat);
      this.feat = snapshotCounts(p.feat);
      await this.ctx.storage.put('persist', p);
      this._vbase = snapshotVisits(merged);
      this.visits = merged;
      console.log('[visits] flush merged total=' + merged.total);
    } catch (e) { console.log('[visits] flush FAIL', e && e.message); }
  }

  // ── 到访计数（v39）：join=一次到访（WS 唤醒必执行，休眠安全）；按天存档 90 天 ──
  todayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  /* 换天守卫（belt-and-suspenders）：同步立即重置 + 旧天异步归档补写。
     recordVisit / sampleOnline / flushNow / alarm 四条路径共用——任一先触发旧天都安全归档，
     杜绝静默覆盖（11-12 丢失教训）。归档 put 在同一 isolate 内先于后续 persist 写入发出，顺序有保障。 */
  ensureTodayVisits() {
    const tk = this.todayKey();
    if (this.visits && this.visits.date !== tk) {
      const old = this.visits;
      this.visits = { date: tk, h: Array(24).fill(0), total: 0, o: Array(24).fill(0), n: Array(24).fill(0), p: Array(24).fill(0), c: {} };
      this._vbase = null; /* 换天重置增量基准 */
      try { this.ctx.storage.put('v:' + old.date, old).catch(() => {}); } catch (e) {}
    }
    if (!this.visits) { this.visits = { date: tk, h: Array(24).fill(0), total: 0, o: Array(24).fill(0), n: Array(24).fill(0), p: Array(24).fill(0), c: {} }; this._vbase = null; }
    if (!this.visits.c) this.visits.c = {};
    if (!this.visits.o) { this.visits.o = Array(24).fill(0); this.visits.n = Array(24).fill(0); this.visits.p = Array(24).fill(0); }
  }
  /* join 计数 + 持久化（await 语义由调用方保证：handleWs await 本函数）。
     11-13 全天计数归零根因：fire-and-forget 的 flushNow 在 handleWs 返回后、DO 休眠时被中止，
     persist 未写入 → 下次唤醒从旧 persist 恢复 → 计数回滚。Workers 只保证被 await 的 promise 完成。 */
  async recordVisit(country, devId, shared) {
    const tk = this.todayKey();
    if (!this.visits || this.visits.date !== tk) this.ensureTodayVisits();
    else { if (!this.visits.c) this.visits.c = {}; if (!this.visits.o) { this.visits.o = Array(24).fill(0); this.visits.n = Array(24).fill(0); this.visits.p = Array(24).fill(0); } }
    this.visits.h[new Date().getHours()]++;
    this.visits.total++;
    const cc = (country && /^[A-Z]{2}$/.test(country)) ? country : 'ZZ';
    this.visits.c[cc] = (this.visits.c[cc] || 0) + 1;
    recordDevice(this.visits,devId,shared);
    console.log('[visits] join +' + cc + ' -> total=' + this.visits.total);
    try { await this.flushNow(); } catch (e) {}
  }
  // 同时在线采样：alarm 每分钟触发，每 5 分钟记一次全房间连接数（休眠唤醒也执行，无人时记 0）
  sampleOnline() {
    this.ensureTodayVisits();
    let c = 0;
    for (const r of ROOMS) for (let i = 0; i < MAXI; i++) c += this.socksOf(r.id, i).length;
    const h = new Date().getHours();
    this.visits.o[h] += c;
    this.visits.n[h]++;
    if (c > this.visits.p[h]) this.visits.p[h] = c;
    this.saveSoon();
  }
  async apiVisits(debug) {
    await this.load();
    this.ensureTodayVisits();
    this.sampleOnline(); /* 查询即采样：/stats 30s 轮询 → 在线曲线准实时 */
    try { await this.flushNow(); } catch (e) {} /* 读前对齐：任何实例响应查询都以存储合并值为准（多实例隔离期显示一致） */
    const days = [];
    try {
      const list = await this.ctx.storage.list({ prefix: 'v:' });
      for (const [k, v] of list) {
        if (k !== 'v:' + this.todayKey() && v && v.date) days.push(publicVisits(v));
      }
    } catch (e) {}
    days.sort((a, b) => a.date < b.date ? -1 : 1);
    if (debug === 'archive') {
      const arch = [];
      try {
        const list = await this.ctx.storage.list({ prefix: 'v:' });
        for (const [k, v] of list) arch.push({ k, date: v && v.date, total: v && v.total, h: v && v.h });
      } catch (e) {}
      const p0 = await this.ctx.storage.get('persist');
      return { arch, persist: publicVisits(p0 && p0.visits) };
    }
    if (debug) {
      const p = await this.ctx.storage.get('persist');
      return { today: publicVisits(this.visits,this.todayKey()), days: days.slice(-60), since: '2026-11-13', _mem: publicVisits(this.visits,this.todayKey()), _persistVisits: publicVisits(p && p.visits), _alarm: await this.ctx.storage.getAlarm(), _persistKeys: JSON.stringify(p && Object.keys(p)) };
    }
    return { today: publicVisits(this.visits,this.todayKey()), days: days.slice(-60), since: '2026-11-13', feat: this.feat || {} };
  }
  async rollVisitsArchive() {
    // 跨天归档：前一天的计数写入 storage（v:date），并清理 90 天前的旧档
    const tk = this.todayKey();
    if (!this.visits || this.visits.date === tk) return;
    try {
      await this.ctx.storage.put('v:' + this.visits.date, this.visits);
      const cutoff = new Date(Date.now() - 90 * 86400000);
      const cutKey = 'v:' + cutoff.getFullYear() + '-' + String(cutoff.getMonth() + 1).padStart(2, '0') + '-' + String(cutoff.getDate()).padStart(2, '0');
      const list = await this.ctx.storage.list({ prefix: 'v:' });
      for (const k of list.keys()) if (k < cutKey) await this.ctx.storage.delete(k);
    } catch (e) {}
    this.visits = { date: tk, h: Array(24).fill(0), total: 0, o: Array(24).fill(0), n: Array(24).fill(0), p: Array(24).fill(0), c: {} };
  }

  async scheduleChime() {
    try {
      const next = await this.ctx.storage.getAlarm();
      if (next) return;
      await this.ctx.storage.setAlarm(Date.now() + 60000);
    } catch (e) {}
  }

  async alarm() {
    try {
      const d = new Date();
      const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      if (CHIME_TIMES.indexOf(hm) >= 0) {
        let k = 'chime-' + d.toDateString() + '-' + hm;
        const sent = await this.ctx.storage.get(k);
        if (!sent) {
          await this.ctx.storage.set(k, 1);
          this.broadcastAll(JSON.stringify({ t: 'chime' }));
        }
      }
      if (d.getMinutes() % 5 === 0) this.sampleOnline();
      if (this.saveT) { clearTimeout(this.saveT); this.saveT = 0; }
      await this.rollVisitsArchive();
      await this.flushNow();
    } catch (e) {}
    finally {
      /* 保链：无论上面抛什么，下一分钟的 alarm 必须挂上——链一断，
         每分钟的兜底 flush 与跨天归档全部停摆（11-12 归档缺失的共因） */
      try { await this.ctx.storage.setAlarm(Date.now() + 60000); } catch (e) {}
    }
  }

  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/ws') return this.handleWs(req, u);
    const p = u.pathname;
    if (p.startsWith('/api/tea/')) return tea(req,this.ctx.storage);
    if (p==='/api/practice') {
      const run=(sql,...args)=>this.ctx.storage.sql.exec(sql,...args).toArray();
      const result=practiceApi(run,req.method,req.headers.get('X-Practice-Device'),req.headers.get('X-Practice-Event'),new Date(),u.searchParams.get('date'));
      return new Response(result.body?JSON.stringify(result.body):null,{status:result.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
    }
    // /api/* 与 /rpc/* 双别名：worker.js 转发的是原始 /api/* 请求
    if (p === '/rpc/rooms' || p === '/api/rooms') return this.rpc(this.apiRooms(), 'no-store');
    if (p === '/rpc/lamps' || p === '/api/lamps') return this.rpc(this.apiLamps());
    if (p === '/rpc/wall' || p === '/api/wall') return this.rpc(this.apiWall());
    if (p === '/rpc/visits' || p === '/api/visits') return this.rpc(await this.apiVisits(u.searchParams.get('debug')));
    return new Response('Not found', { status: 404 });
  }
  rpc(obj, cacheControl = 'public, max-age=5') { return new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cacheControl } }); }
  apiRooms() {
    return ROOMS.map(r => {
      const instances = [];
      for (let i = 0; i < MAXI; i++) {
        const c = this.socksOf(r.id, i).length;
        if (c > 0) instances.push({ inst: i, count: c, cap: CAP });
      }
      instances.sort((a, b) => a.inst - b.inst);
      return { id: r.id, name: r.name, cap: CAP, instances };
    });
  }
  apiLamps() {
    this.prune();
    return { count: this.lamps.length, recent: this.lamps.slice(-24).map(l => l.c) };
  }
  apiWall() { return { w: WALL_W, h: WALL_H, cells: Array.from(this.wall) }; }
  prune() {
    const cut = Date.now() - LAMP_TTL;
    this.lamps = this.lamps.filter(l => l.t > cut).slice(-LAMP_MAX);
  }

  // ── 休眠安全的成员派生 ──
  // 名单、容量与在线统计都只数已连接且有访客身份的会话。
  socksOf(roomId, instN) {
    const out = [];
    try {
      for (const s of this.ctx.getWebSockets('r:' + roomId + ':' + instN)) {
        if (s.readyState === 1 && this.metaOf(s)?.v?.id) out.push(s);
      }
    } catch (e) {}
    return out;
  }
  // meta：缓存 → attachment 重建（休眠唤醒路径）
  metaOf(ws) {
    let m = this.meta.get(ws);
    if (m) return m;
    try {
      const a = ws.deserializeAttachment();
      if (!a || !this.rooms[a.room]) return null;
      m = { room: a.room, inst: a.inst, v: a.v, frames: [], lastMove: 0, lastNav: a.lastNav ?? Date.now()-100, countTimes: a.countTimes || [], painted: !!a.painted };
      this.meta.set(ws, m);
      return m;
    } catch (e) { return null; }
  }
  // attachment 与缓存同步（位置/姿态/painted/改名后调用）
  sync(ws, m) {
    try { ws.serializeAttachment({ room: m.room, inst: m.inst, v: m.v, lastNav: m.lastNav, countTimes: m.countTimes, painted: m.painted }); } catch (e) {}
    this.meta.set(ws, m);
  }
  safeAtt(ws) { try { return ws.deserializeAttachment(); } catch (e) { return null; } }

  // ── WebSocket（休眠 API）──
  async handleWs(req, u) {
    if (req.headers.get('upgrade') !== 'websocket') return new Response('expected ws', { status: 400 });
    const roomId = u.searchParams.get('room') || ROOMS[0].id;
    if (!ROOM_MAP[roomId]) return new Response('no room', { status: 404 });
    await this.load();
    // 先选实例：tag 携带 room:inst，唤醒后才能零状态重建成员关系
    let inst = -1;
    const qp = u.searchParams.get('inst');
    if (qp !== null) { const n = parseInt(qp); if (n >= 0 && n < MAXI) { if (this.socksOf(roomId, n).length < CAP) inst = n; } }
    if (inst < 0) { let best = -1, bc = -1; for (let i = 0; i < MAXI; i++) { const c = this.socksOf(roomId, i).length; if (c < CAP && c > bc) { best = i; bc = c; } } if (best >= 0) inst = best; }
    if (inst < 0) {
      // 满员：accept 后才能发消息与 close
      const pair0 = new WebSocketPair();
      this.ctx.acceptWebSocket(pair0[1], ['r:' + roomId + ':full']);
      try { pair0[1].send(JSON.stringify({ t: 'full' })); pair0[1].close(4009, 'full'); } catch (e) {}
      return new Response(null, { status: 101, webSocket: pair0[0] });
    }
    const pair = new WebSocketPair();
    const ws = pair[1];
    this.ctx.acceptWebSocket(ws, ['r:' + roomId + ':' + inst]);
    const v = this.createVisitor(roomId, inst);
    const m = { room: roomId, v, inst, frames: [], lastMove: 0, lastNav: Date.now(), countTimes: [], painted: false };
    this.sync(ws, m);
    this.welcome(ws, m);
    this.relay(roomId, inst, ws, JSON.stringify({ t: 'join', peer: this.strip(v) }));
    await this.recordVisit(req.cf && req.cf.country,u.searchParams.get('dev'),u.searchParams.get('src')==='room_share');
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  welcome(ws, m) {
    const peers = this.socksOf(m.room, m.inst).filter(s => s !== ws).map(s => this.strip(this.metaOf(s).v));
    ws.send(JSON.stringify({ t: 'welcome', self: this.strip(m.v), peers, room: m.room, inst: m.inst, cap: CAP, merit: this.rooms[m.room].merit }));
  }
  // Legacy connections can survive an isolate restart with identical visitor IDs.
  // Republish the affected roster without disconnecting visitors or recording another visit.
  repairDuplicateIds() {
    const seen = new Set(), affected = new Map();
    for (const ws of this.ctx.getWebSockets()) {
      const m = this.metaOf(ws);
      if (ws.readyState !== 1 || !m?.v?.id) continue;
      const key = m.room + ':' + m.inst + ':';
      if (seen.has(key + m.v.id)) {
        m.v.id = crypto.randomUUID();
        this.sync(ws, m);
        affected.set(key, m);
      }
      seen.add(key + m.v.id);
    }
    for (const m of affected.values()) {
      for (const ws of this.socksOf(m.room, m.inst)) this.welcome(ws, this.metaOf(ws));
    }
  }

  createVisitor(roomId, inst) {
    const used = new Set();
    for (let i = 0; i < MAXI; i++) for (const o of this.ctx.getWebSockets('r:' + roomId + ':' + i)) { const a = this.safeAtt(o); if (a && a.v) used.add(a.v.name); }
    let name;
    do {
      name = NAME_FIRST[(Math.random() * 10) | 0] + ' ' + NAME_SECOND[(Math.random() * 10) | 0] + ' ' + String((Math.random() * 100) | 0).padStart(2, '0');
    } while (used.has(name));
    const occupied = this.socksOf(roomId, inst).map(o => this.metaOf(o)).filter(Boolean).map(m => [m.v.wx,m.v.wz]);
    const spot = courtyardSpawn(occupied);
    return { id: crypto.randomUUID(), name, color: COLORS[(Math.random() * COLORS.length) | 0], x: spot.x/21+.5, y: (spot.z-1)/32+.5, wx: spot.x, wz: spot.z, pose: 'stand' };
  }
  strip(v) { return { id: v.id, name: v.name, color: v.color, x: v.x, y: v.y, wx: v.wx, wz: v.wz, pose: v.pose }; }
  relay(roomId, instN, sender, s) { for (const o of this.socksOf(roomId, instN)) { if (o !== sender) { try { o.send(s); } catch (e) {} } } }
  broadcastAll(s) { for (const o of this.ctx.getWebSockets()) { try { o.send(s); } catch (e) {} } }

  async webSocketMessage(ws, data) {
    await this.load();
    const m = this.metaOf(ws);
    if (!m) return;
    const rs = this.rooms[m.room];
    if (!rs) return;
    const now = Date.now();
    m.frames = m.frames.filter(t => now - t < 1000);
    if (m.frames.length >= 20) return;
    m.frames.push(now);
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    const v = m.v;

    switch (msg.t) {
      case 'seat': {
        if (msg.release === true) { v.seat = null; this.sync(ws,m); return; }
        const occupied = new Set();
        for (const other of this.socksOf(m.room,m.inst)) {
          if (other === ws) continue;
          const peer = this.metaOf(other);
          if (peer && Number.isInteger(peer.v.seat) && peer.v.seat >= 0) occupied.add(peer.v.seat);
        }
        if (!Number.isInteger(v.seat) || v.seat < 0 || occupied.has(v.seat)) v.seat = firstFreeHallSeat(occupied);
        this.sync(ws,m);
        ws.send(JSON.stringify({t:'seat',seat:v.seat}));
        break;
      }
      case 'move':
        if (typeof msg.x !== 'number' || typeof msg.y !== 'number' || !isFinite(msg.x) || !isFinite(msg.y)) return;
        if ((msg.wx !== undefined || msg.wz !== undefined) &&
            (typeof msg.wx !== 'number' || typeof msg.wz !== 'number' || !isFinite(msg.wx) || !isFinite(msg.wz) || Math.abs(msg.wx) > 160 || Math.abs(msg.wz) > 160)) return;
        if (now - m.lastMove < 100) return;
        if (msg.wx !== undefined && !validMove([v.wx,v.wz],[msg.wx,msg.wz],now-m.lastNav)) return;
        if (msg.wx !== undefined && (msg.wx !== v.wx || msg.wz !== v.wz) &&
            !crowdClear([v.wx,v.wz],[msg.wx,msg.wz],this.socksOf(m.room,m.inst).filter(s => s !== ws).map(s => this.metaOf(s).v))) {
          ws.send(JSON.stringify({t:'blocked',x:v.x,y:v.y,wx:v.wx,wz:v.wz}));
          return;
        }
        v.x = Math.max(0, Math.min(1, msg.x)); v.y = Math.max(0, Math.min(1, msg.y)); v.pose = 'stand'; m.lastMove = now;
        if (msg.wx !== undefined) m.lastNav = now;
        v.wx = msg.wx === undefined ? (v.x-.5)*21 : msg.wx;
        v.wz = msg.wz === undefined ? (v.y-.5)*32+1 : msg.wz;
        this.relay(m.room, m.inst, ws, JSON.stringify({ t: 'move', id: v.id, x: v.x, y: v.y, wx: v.wx, wz: v.wz }));
        this.sync(ws, m);
        break;
      case 'act': {
        const valid = ['greet','bow','stand','beads','incense','bell','release','wish','muyu','turnbead'];
        if (!valid.includes(msg.a)) return;
        if (msg.a === 'bow') v.pose = 'bow'; else if (msg.a === 'stand') v.pose = 'stand'; else if (msg.a === 'beads') v.pose = 'beads';
        const actMsg = { t: 'act', id: v.id, a: msg.a };
        if (msg.a === 'incense' && msg.to && this.byId(m.room, m.inst, msg.to) && msg.to !== v.id) actMsg.to = msg.to;
        if (msg.a === 'wish') { if (!Number.isInteger(msg.n) || msg.n < 0 || msg.n > 15) return; actMsg.n = msg.n; }
        if (msg.a === 'incense' && Number.isInteger(msg.c) && msg.c >= 0 && msg.c <= 11) actMsg.c = msg.c;
        this.relay(m.room, m.inst, ws, JSON.stringify(actMsg));
        if (msg.a === 'incense') { this.lamps.push({ t: Date.now(), c: actMsg.c || 0 }); this.prune(); this.saveSoon(); }
        if (msg.a === 'incense' || msg.a === 'bell' || msg.a === 'turnbead') this.bumpCount(m, rs);
        this.bumpFeat(msg.a);
        this.sync(ws, m);
        break;
      }
      case 'bead': this.bumpCount(m, rs); this.bumpFeat('bead'); this.sync(ws, m); break;
      case 'paint': {
        if (m.painted) return;
        if (!Number.isInteger(msg.x) || !Number.isInteger(msg.y) || !Number.isInteger(msg.c)) return;
        if (msg.x < 0 || msg.x >= WALL_W || msg.y < 0 || msg.y >= WALL_H || msg.c < 1 || msg.c >= WALL_COLORS) return;
        m.painted = true;
        this.bumpFeat('paint');
        this.wall[msg.y * WALL_W + msg.x] = msg.c;
        this.broadcastAll(JSON.stringify({ t: 'paint', x: msg.x, y: msg.y, c: msg.c }));
        let n = 0; for (let i = 0; i < this.wall.length; i++) if (this.wall[i] > 0) n++;
        if (WALL_MILES.indexOf(n) >= 0) this.broadcastAll(JSON.stringify({ t: 'wallmile', n }));
        this.saveSoon();
        this.sync(ws, m);
        break;
      }
      case 'rename': {
        if (typeof msg.n !== 'string') return;
        const name = msg.n.trim().slice(0, 12);
        if (name.length < 1 || /[<>&"'\\\u0000-\u001f]/.test(name)) return;
        v.name = name;
        this.relay(m.room, m.inst, ws, JSON.stringify({ t: 'rename', id: v.id, n: name }));
        this.sync(ws, m);
        try { ws.send(JSON.stringify({ t: 'renamed', n: name })); } catch (e) {}
        break;
      }
      // auto-response 生效时 ping 不会到达这里；保留兜底（本地 dev / 无代答环境）
      case 'ping': try { ws.send(JSON.stringify({ t: 'pong' })); } catch (e) {} break;
    }
  }
  byId(roomId, instN, id) {
    for (const o of this.socksOf(roomId, instN)) { const om = this.metaOf(o); if (om && om.v.id === id) return o; }
    return null;
  }
  /* 功能使用计数（v39.10）：act/bead/paint 三类事件 ++，靠 alarm ≤60s flush 合并落盘（单调防回滚） */
  bumpFeat(k) {
    if (!this.feat) this.feat = {};
    this.feat[k] = (this.feat[k] || 0) + 1;
  }
  bumpCount(m, rs) {
    const now = Date.now();
    m.countTimes = m.countTimes.filter(t => now - t < 60000);
    if (m.countTimes.length >= COUNT_CAP) return;
    m.countTimes.push(now);
    rs.merit++;
    const s = JSON.stringify({ t: 'merit', merit: rs.merit });
    for (let i = 0; i < MAXI; i++) for (const o of this.socksOf(m.room, i)) { try { o.send(s); } catch (e) {} }
    this.saveSoon();
  }

  async webSocketClose(ws) {
    const m = this.metaOf(ws);
    if (m?.v?.id) {
      if (!this.socksOf(m.room, m.inst).some(s => s !== ws && this.metaOf(s).v.id === m.v.id))
        this.relay(m.room, m.inst, ws, JSON.stringify({ t: 'leave', id: m.v.id }));
      this.meta.delete(ws);
    }
    this.saveSoon();
  }
}
