'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { randomInt } = require('node:crypto');
const WebSocket = require('ws');
let movementNav;

// ── Config from env with defaults ──────────────────────────────
const CAP = parseInt(process.env.CAP) || 50;
const MAXI = parseInt(process.env.MAXI) || 8;
const PORT = parseInt(process.env.PORT) || 8080;
// 计数类消息（incense/bell/bead）每人每 60s 计数上限：防脚本灌「同在」计数
const COUNT_CAP = parseInt(process.env.COUNT_CAP) || 30;
// 房间合奏轻音时刻（本地时区 HH:MM，逗号分隔）
const CHIME_TIMES_SRV = (process.env.CHIME_TIMES || '05:00,18:00').split(',').map(s => s.trim()).filter(Boolean);
// 画墙里程碑：落笔总数恰好达到这些值时全房间广播
const WALL_MILES = (process.env.WALL_MILES || '100,500,1000').split(',').map(s => parseInt(s.trim())).filter(n => n > 0);
// 节气志 URL 段（与 quiet.html TERM_DATA、tools/gen-terms.cjs 同步）
const TERM_SLUGS = ['start-of-spring','rain-water','awakening-of-insects','spring-equinox','pure-and-bright','grain-rain','start-of-summer','grain-buds','grain-in-ear','summer-solstice','minor-heat','major-heat','start-of-autumn','end-of-heat','white-dew','autumn-equinox','cold-dew','frosts-descent','start-of-winter','minor-snow','major-snow','winter-solstice','minor-cold','major-cold'];

const ROOMS = [
  { id: 'lotus', name: 'Lotus Hall' },
  { id: 'pine', name: 'Pine Hall' },
  { id: 'cloud', name: 'Cloud Hall' }
];
const ROOM_MAP = {};
ROOMS.forEach(r => { ROOM_MAP[r.id] = r; });

// ── Name parts ─────────────────────────────────────────────────
const NAME_FIRST = ['Quiet','Calm','Gentle','Warm','Still','Soft','Slow','Clear','Bright','Deep'];
const NAME_SECOND = ['Wind','Wave','Pine','Bird','River','Cloud','Moon','Stone','Leaf','Rain'];
const COLORS = ['#e8a87c','#c38d9e','#85dcb0','#41b3a3','#e27d60','#f6c85f','#9fd3c7','#b8a9c9'];

let visitorCounter = 0;

// ── Room state ─────────────────────────────────────────────────
const state = {};
ROOMS.forEach(r => { state[r.id] = { merit: 0, instances: {} }; });

// ── Lamp field (24h) & shared paint wall (in-memory, PERSIST=1 落盘) ──
const LAMP_TTL = 24 * 3600 * 1000, LAMP_MAX = 500;
let lampLog = []; // {t: epoch ms, c: color idx}
function pruneLamps() {
  const cut = Date.now() - LAMP_TTL;
  lampLog = lampLog.filter(l => l.t > cut).slice(-LAMP_MAX);
}
const WALL_W = 24, WALL_H = 16, WALL_COLORS = 16;
const wall = new Uint8Array(WALL_W * WALL_H);

// ── Optional merit persistence (PERSIST=1, default off) ────────
const PERSIST = process.env.PERSIST === '1';
const DATA_DIR = path.join(__dirname, 'data');
const DATA_ROOT = path.resolve(DATA_DIR);
// 数据目录里的文件只通过这里取路径：解析后的路径必须仍在数据目录内，否则拒绝使用。
function dataFile(name) {
  const file = path.resolve(DATA_ROOT, name);
  if (path.dirname(file) !== DATA_ROOT) throw new Error('refusing to use a path outside the data directory');
  return file;
}
const MERIT_FILE = dataFile('merit.json');
const PUBLIC_ROOT = path.resolve(__dirname, 'public');
// public 目录里的路径同样只通过这里取：解析后必须仍在 public 目录内，否则拒绝使用。
function publicDir(relative) {
  const dir = path.resolve(PUBLIC_ROOT, relative);
  if (!dir.startsWith(PUBLIC_ROOT + path.sep)) throw new Error('refusing to use a path outside the public directory');
  return dir;
}
// Visit calendar state must be declared before the PERSIST restore block reads it (TDZ)
let visitsToday = { date: '', h: Array(24).fill(0), total: 0 };
let visitsArchive = [];
if (PERSIST) {
  try {
    const d = JSON.parse(fs.readFileSync(MERIT_FILE, 'utf8'));
    ROOMS.forEach(r => { if (typeof d[r.id] === 'number') state[r.id].merit = d[r.id]; });
    console.log('merit restored from ' + MERIT_FILE);
  } catch (e) { /* first run or unreadable: start from 0 */ }
  try {
    const l = JSON.parse(fs.readFileSync(dataFile('lamps.json'), 'utf8'));
    if (Array.isArray(l)) lampLog = l.filter(x => x && Number.isInteger(x.t) && Number.isInteger(x.c) && x.t > Date.now() - LAMP_TTL).slice(-LAMP_MAX);
  } catch (e) { }
  try {
    const w = JSON.parse(fs.readFileSync(dataFile('wall.json'), 'utf8'));
    if (w && Array.isArray(w.cells) && w.cells.length === WALL_W * WALL_H) {
      for (let i = 0; i < w.cells.length; i++) {
        if (Number.isInteger(w.cells[i]) && w.cells[i] >= 0 && w.cells[i] < WALL_COLORS) wall[i] = w.cells[i];
      }
    }
  } catch (e) { }
  try {
    const vv = JSON.parse(fs.readFileSync(dataFile('visits.json'), 'utf8'));
    if (vv && vv.date) {
      if (Array.isArray(vv.archive)) visitsArchive = vv.archive;
      delete vv.archive;
      if (vv.date === visitDateKey()) visitsToday = vv;
      else {
        /* 跨天停机窗口：旧天数据先归档（与 DO 版同构，防覆盖丢失） */
        if (!visitsArchive.some(d => d.date === vv.date)) visitsArchive.push(vv);
        visitsArchive.sort((a, b) => a.date < b.date ? -1 : 1);
      }
    }

  } catch (e) { }
}

// ── Visit calendar (v39): join = one visit; hourly buckets, archived per day (90 days) ──
function visitDateKey(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
visitsToday.date = visitDateKey();
sampleOnline();
let visitMetrics;
function recordVisit(country,devId,shared) {
  const tk = visitDateKey();
  if (visitsToday.date !== tk) {
    visitsArchive.push(visitsToday);
    visitsArchive = visitsArchive.filter(d => d && d.date && d.date >= visitDateKey(new Date(Date.now() - 90 * 86400000)));
    if (visitsArchive.length > 90) visitsArchive = visitsArchive.slice(-90);
    visitsToday = { date: tk, h: Array(24).fill(0), total: 0, o: Array(24).fill(0), n: Array(24).fill(0), p: Array(24).fill(0), c: {} };
  }
  if (!visitsToday.c) visitsToday.c = {};
  visitsToday.h[new Date().getHours()]++;
  visitsToday.total++;
  visitMetrics.recordDevice(visitsToday,devId,shared);
  const cc = (country && /^[A-Z]{2}$/.test(country)) ? country : 'ZZ';
  visitsToday.c[cc] = (visitsToday.c[cc] || 0) + 1;
}
// 换天守卫（与 DO 版 ensureTodayVisits 同构）：任何写路径遇到旧天先归档再重置
function ensureTodayVisits() {
  const tk = visitDateKey();
  if (visitsToday.date !== tk) {
    if (!visitsArchive.some(d => d.date === visitsToday.date)) visitsArchive.push(visitsToday);
    visitsArchive.sort((a, b) => a.date < b.date ? -1 : 1);
    visitsToday = { date: tk, h: Array(24).fill(0), total: 0, o: Array(24).fill(0), n: Array(24).fill(0), p: Array(24).fill(0), c: {} };
  }
}
// 同时在线采样（v39.1）：每 5 分钟记一次全房间连接数（与 DO 版同构，含 0 样本）
function countOnline() {
  let c = 0;
  for (const r of ROOMS) for (const inst of Object.values(state[r.id].instances)) c += Object.keys(inst).length;
  return c;
}
function sampleOnline() {
  ensureTodayVisits();
  if (!visitsToday.o) visitsToday.o = Array(24).fill(0);
  if (!visitsToday.n) visitsToday.n = Array(24).fill(0);
  if (!visitsToday.p) visitsToday.p = Array(24).fill(0);
  const c = countOnline(), h = new Date().getHours();
  visitsToday.o[h] += c;
  visitsToday.n[h]++;
  if (c > visitsToday.p[h]) visitsToday.p[h] = c;
}
function apiVisits() {
  return { today: visitMetrics.publicVisits(visitsToday,visitDateKey()), days: visitsArchive.slice(-60).map(visitMetrics.publicVisits), since: '2026-11-13', feat: featCounts };
}
// 功能使用累计（v39.10，与 DO 版同构；单实例无竞写，直接 ++ 即可）
let featCounts = {};
function bumpFeat(k) { featCounts[k] = (featCounts[k] || 0) + 1; }
function writeJson(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
// 走 JSON 的接口响应统一从这里发出：写明 JSON 类型和字符集，禁止浏览器嗅探，
// 并把 < > & 转成等价的 \u003c 写法，即使响应被当成 HTML 解析也不会执行脚本（解析成 JSON 后内容不变）。
// 没有正文时（例如 204）只发状态码和响应头。
function sendJson(res, status, body, cacheControl) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': cacheControl || 'no-store' };
  res.writeHead(status, headers);
  if (body === undefined) { res.end(); return; }
  res.end(JSON.stringify(body).replace(/[<>&\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')));
}
// 落盘的到访统计只包含这几个字段，并写成明确的类型。
function persistedVisits() {
  const t = visitsToday;
  return {
    date: String(t.date), h: Array.from(t.h, n => Number(n) || 0), total: Number(t.total) || 0,
    u: Object.assign({}, t.u), shareTracked: t.shareTracked === true, archive: visitsArchive
  };
}
function saveMerit() {
  if (!PERSIST) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const d = {};
    ROOMS.forEach(r => { d[r.id] = state[r.id].merit; });
    writeJson(MERIT_FILE, d);
    pruneLamps();
    writeJson(dataFile('lamps.json'), lampLog);
    writeJson(dataFile('wall.json'), { cells: Array.from(wall) });
    writeJson(dataFile('visits.json'), persistedVisits());
  } catch (e) { /* best effort */ }
}
setInterval(saveMerit, 60000).unref();
setInterval(() => { try { if (new Date().getMinutes() % 5 === 0) sampleOnline(); } catch (e) {} }, 60000).unref();
for (const SIG of ['SIGINT', 'SIGTERM']) {
  process.on(SIG, () => { saveMerit(); process.exit(0); });
}

// ── PNG generation (1200×630, bg 1a1410, gold disc radius 140) ─
function makeCRC32Table() {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      if (c & 1) c = 0xEDB88320 ^ (c >>> 1);
      else c = c >>> 1;
    }
    t[n] = c;
  }
  return t;
}

function crc32buf(buf, table) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    crc = table[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function makeChunk(type, data, table) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32buf(Buffer.concat([typeBuf, data]), table), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makePng(W, H, pixelFn) {
  const table = makeCRC32Table();

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 2;   // color type RGB
  ihdr[10] = 0;  // compression
  ihdr[11] = 0;  // filter
  ihdr[12] = 0;  // interlace

  const raw = Buffer.alloc(H * (1 + W * 3));
  let off = 0;
  for (let y = 0; y < H; y++) {
    raw[off++] = 0; // filter byte per scanline
    for (let x = 0; x < W; x++) {
      const c = pixelFn(x, y);
      raw[off++] = c[0]; raw[off++] = c[1]; raw[off++] = c[2];
    }
  }

  const compressed = zlib.deflateSync(raw);
  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr, table),
    makeChunk('IDAT', compressed, table),
    makeChunk('IEND', Buffer.alloc(0), table)
  ]);
}

// og 卡：夜空星月 + 九层塔剪影 + 两盏暖灯（像素级程序生成，无外部资产）
function makeOGPng() {
  const hash = (x, y) => {
    const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const cxT = 380, baseY = 520;
  const tier = (i) => ({ y0: baseY - (i + 1) * 42, w: 150 - i * 13 });
  return makePng(1200, 630, (x, y) => {
    const t = y / 630;
    let r = 14 + t * 20, g = 26 + t * 34, b = 40 + t * 46;
    if (y < 430 && hash(x >> 1, y >> 1) > 0.994) {
      const k = (hash(x >> 1, y >> 1) - 0.994) * 300;
      r += k; g += k; b += k * 0.8;
    }
    const mdx = x - 960, mdy = y - 120, md = Math.sqrt(mdx * mdx + mdy * mdy);
    if (md < 44) { r = 240; g = 236; b = 214; }
    else if (md < 120) { const k = 1 - md / 120; r += 60 * k; g += 58 * k; b += 40 * k; }
    let tower = false;
    for (let i = 0; i < 9; i++) {
      const t2 = tier(i);
      if (y >= t2.y0 && y <= t2.y0 + 34 && x >= cxT - t2.w && x <= cxT + t2.w) tower = true;
      if (y >= t2.y0 && y <= t2.y0 + 9 && x >= cxT - t2.w - 16 && x <= cxT + t2.w + 16) tower = true;
    }
    if (y > baseY - 460 && y < baseY - 402 && Math.abs(x - cxT) < 4) tower = true;
    if (tower) { r = 22; g = 28; b = 36; }
    const lamps = [[190, 468], [580, 468]];
    for (const L of lamps) {
      const dx = x - L[0], dy = y - L[1], d = Math.sqrt(dx * dx + dy * dy);
      if (d < 7) { r = 255; g = 220; b = 160; }
      else if (d < 75) { const k = (1 - d / 75) * 0.55; r += (255 - r) * k; g += (190 - g) * k; b += (110 - b) * k; }
    }
    if (y > 555) {
      r *= 0.55; g *= 0.6; b *= 0.7;
      for (const L of lamps) {
        const dx = x - L[0];
        if (Math.abs(dx) < 60 && y < 615) { const k = (1 - Math.abs(dx) / 60) * 0.3; r += 120 * k; g += 90 * k; b += 50 * k; }
      }
    }
    return [Math.min(255, r) | 0, Math.min(255, g) | 0, Math.min(255, b) | 0];
  });
}

// PWA icons: dark ground + gold ring + offset inner circle (moon-gate motif)
function makeIconPng(size) {
  const cx = size / 2, cy = size / 2, R = size * 0.36, r = size * 0.22, ox = size * 0.055;
  return makePng(size, size, (x, y) => {
    if (Math.hypot(x - (cx + ox), y - cy) <= r) return [0x14, 0x10, 0x0c];
    if (Math.hypot(x - cx, y - cy) <= R) return [0xe0, 0xa8, 0x4a];
    return [0x14, 0x10, 0x0c];
  });
}

// OG 卡片：优先用 public/og.png（真实 3D 场景截图），缺失时回退到程序化生成
let ogPng;
try {
  ogPng = fs.readFileSync(path.join(__dirname, 'public', 'og.png'));
  console.log('[og] 使用 public/og.png，' + ogPng.length + ' bytes');
} catch (e) {
  ogPng = makeOGPng();
  console.log('[og] public/og.png 缺失，回退到程序化生成');
}
const icon192 = makeIconPng(192);
const icon512 = makeIconPng(512);
const manifestJson = JSON.stringify({
  name: '方寸之间 · Stillroom',
  short_name: '方寸之间',
  description: '走进线上寺院庭院与圆殿，选一方蒲团静坐。',
  start_url: '/',
  display: 'standalone',
  background_color: '#14100c',
  theme_color: '#14100c',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }
  ]
});
// 对外规范源站：部署在 CDN 反代之后必须显式设置，否则 canonical / og:url /
// sitemap / robots 会按回源 Host 生成内网地址或 http://，与真实域名不一致。
// 例：PUBLIC_ORIGIN=https://joinstillroom.com
const PUBLIC_ORIGIN = String(process.env.PUBLIC_ORIGIN || '').replace(/\/+$/, '');
// 站长验证 meta（百度 / Bing / Yandex 等）。Google 走 DNS TXT 网域属性，
// 不要注入 google-site-verification —— 线上无该 meta 属正常，别误报缺口。
// 格式：VERIFY_METAS="baidu-site-verification=codeva-XXX,msvalidate.01=YYY"
const VERIFY_TAGS = String(process.env.VERIFY_METAS || '')
  .split(',').map(s => s.trim()).filter(Boolean).map(pair => {
    const i = pair.indexOf('=');
    if (i < 1) return '';
    const n = pair.slice(0, i).trim(), c = pair.slice(i + 1).trim();
    if (!/^[A-Za-z0-9._-]+$/.test(n) || !/^[A-Za-z0-9._-]+$/.test(c)) return '';
    return '<meta name="' + n + '" content="' + c + '">';
  }).filter(Boolean).join('\n');
const CONTACT = process.env.CONTACT || 'report@example.com';
const DONATE_URL = process.env.DONATE_URL || '';
const AFDIAN_URL = process.env.AFDIAN_URL || '';

// ── 隐私友好访问统计（Plausible：无 cookie、无跨站追踪、不采集表单内容）──
// 部署期可配；ANALYTICS_DOMAIN 置空即整站关闭（本地开发 / 压测时建议关掉）。
// 用「在 </head> 前插入」而不是改 HTML 模板：/classic 是工程书原样冻结基线，
// 一个字节都不动也能覆盖；将来新增 HTML 页自动带上；爬虫抓 og 不执行 JS，
// 不影响服务端三语注入。defer 保证不阻塞解析，Service Worker 只拦同源白名单
// 资产，第三方脚本请求不受影响。
// 注意：data-domain 是 Plausible 后台的「站点」名，此处与本站域名一致；
// 后台必须已注册 joinstillroom.com 这个站点，否则上报事件会被丢弃。
// 站点统计 ID 的唯一来源是 lib/site-config.json 的 analyticsTags：
// 以后换 ID 只改那一个文件，这里一行代码都不用动；每个厂商只在配置里有它的键时才注入。
const SITE_CONFIG = (function () {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'lib', 'site-config.json'), 'utf8')) || {}; }
  catch (e) { return {}; }
})();
const ANALYTICS_TAGS = (SITE_CONFIG.analyticsTags && typeof SITE_CONFIG.analyticsTags === 'object') ? SITE_CONFIG.analyticsTags : {};
// 生产环境才注入：NEXT_PUBLIC_BUILD_ENV（或 NODE_ENV）标成 development / preview 时整站
// 关闭埋点（本地开发、压测、预览都不注入）；不显式标注即按生产处理（与既有部署一致）。
const BUILD_ENV_FLAG = String(process.env.NEXT_PUBLIC_BUILD_ENV || '').trim().toLowerCase();
const ANALYTICS_ON = BUILD_ENV_FLAG !== 'development' && BUILD_ENV_FLAG !== 'dev' && BUILD_ENV_FLAG !== 'preview'
  && process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'preview';
// 只放行跟踪码本身的字符（字母/数字/下划线/连字符），排除引号/尖括号/空白，
// 不会把配置值写坏成可注入 HTML 的片段。
function trackingId(v) {
  const s = String(v === undefined || v === null ? '' : v).trim();
  return /^[A-Za-z0-9_-]+$/.test(s) ? s : '';
}
// GA4：先内联 dataLayer/gtag 引导（js + config），再异步加载 gtag.js。
const GA4_TAG = (function () {
  const id = trackingId(ANALYTICS_TAGS.ga4);
  if (!ANALYTICS_ON || !id) return '';
  return '<script type="text/javascript">\n' +
    '    window.dataLayer = window.dataLayer || [];\n' +
    '    window.gtag = function () { window.dataLayer.push(arguments); };\n' +
    "    window.gtag('js', new Date());\n" +
    "    window.gtag('config', '" + id + "');\n" +
    '</script>\n' +
    '<script async src="https://www.googletagmanager.com/gtag/js?id=' + id + '"></script>';
})();
// Google Tag Manager：先推 dataLayer 的 gtm.start 事件，再异步加载容器脚本。
const GTM_TAG = (function () {
  const id = trackingId(ANALYTICS_TAGS.gtm);
  if (!ANALYTICS_ON || !id) return '';
  return '<script type="text/javascript">\n' +
    '    window.dataLayer = window.dataLayer || [];\n' +
    "    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });\n" +
    '</script>\n' +
    '<script async src="https://www.googletagmanager.com/gtm.js?id=' + id + '"></script>';
})();
// Cloudflare Web Analytics：beacon 脚本，token 放 data-cf-beacon（JSON）。
const CLOUDFLARE_TAG = (function () {
  const token = trackingId(ANALYTICS_TAGS.cloudflare);
  if (!ANALYTICS_ON || !token) return '';
  return '<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=\'{"token": "' + token + '"}\'></script>';
})();
// Plausible：脚本地址与站点名都读配置（plausible.src / plausible.domain）。
const PLAUSIBLE_CFG = (ANALYTICS_TAGS.plausible && typeof ANALYTICS_TAGS.plausible === 'object') ? ANALYTICS_TAGS.plausible : {};
const PLAUSIBLE_SRC = String(PLAUSIBLE_CFG.src || '');
// 不能用 `|| 默认值`：那样 ANALYTICS_DOMAIN='' 会被回退成默认站点，关不掉埋点。
const ANALYTICS_DOMAIN = String(process.env.ANALYTICS_DOMAIN === undefined ? String(PLAUSIBLE_CFG.domain || '') : process.env.ANALYTICS_DOMAIN).trim();
const ANALYTICS_TAG = (function () {
  if (!ANALYTICS_ON || !ANALYTICS_DOMAIN) return '';
  // 只放行 https 且排除引号/尖括号/空白即可：允许端口、query、版本号等常见 URL 形态，
  // 又不会把部署变量写坏成可注入 HTML 的片段。
  if (!/^[A-Za-z0-9.-]+$/.test(ANALYTICS_DOMAIN) || !/^https:\/\/[^\s"'<>]+$/.test(PLAUSIBLE_SRC)) return '';
  return '<script defer data-domain="' + ANALYTICS_DOMAIN + '" src="' + PLAUSIBLE_SRC + '"></script>';
})();
// Microsoft Clarity 会话录制，与 cf/src/worker.js 同构。项目 ID 是公开跟踪码。
// 官方引导脚本在浏览器里拼接 t.src = "https://www.clarity.ms/tag/" + i。
// Clarity 项目 ID 现在唯一读 lib/site-config.json（analyticsTags.clarity）；
// 下面这行旧常量只为 test.js 的「两端注入同构」断言保留，注入本身不再使用它。
const CLARITY_PROJECT_ID = 'zl4fl0apb5';
function clarityTag() {
  const id = trackingId(ANALYTICS_TAGS.clarity);
  if (!ANALYTICS_ON || !/^[a-z0-9]+$/.test(id)) return '';
  return '<script type="text/javascript">\n' +
    '    (function(c,l,a,r,i,t,y){\n' +
    '        c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};\n' +
    '        t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;\n' +
    '        y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);\n' +
    '    })(window, document, "clarity", "script", "' + id + '");\n' +
    '</script>';
}
function withAnalytics(html) {
  let out = html;
  if (GA4_TAG && out.indexOf('googletagmanager.com/gtag/js?id=') < 0) out = out.replace('</head>', GA4_TAG + '\n</head>');
  if (GTM_TAG && out.indexOf('googletagmanager.com/gtm.js?id=') < 0) out = out.replace('</head>', GTM_TAG + '\n</head>');
  if (CLOUDFLARE_TAG && out.indexOf('static.cloudflareinsights.com/beacon.min.js') < 0) out = out.replace('</head>', CLOUDFLARE_TAG + '\n</head>');
  if (ANALYTICS_TAG && out.indexOf('data-domain=') < 0) out = out.replace('</head>', ANALYTICS_TAG + '\n</head>');
  const clarity = clarityTag();
  if (clarity && out.indexOf('https://www.clarity.ms/tag/') < 0) out = out.replace('</head>', clarity + '\n</head>');
  return out;
}

// 注意：__L_*__ 语言占位符绝不能在这里替换 —— 它们必须由 serveHtml() 按
// 每个请求的语言（?lang= > Accept-Language > DEFAULT_LANG）注入，因为
// Threads / IG / Google 抓 og 时不执行 JS，写死中文会让韩语主战场的卡片失效。
function injectPage(raw) {
  const out = raw.replace(/"__CONTACT_EMAIL__"/g, JSON.stringify(CONTACT))
                 .replace(/"__DONATE_URL__"/g, JSON.stringify(DONATE_URL))
                 .replace(/"__AFDIAN_URL__"/g, JSON.stringify(AFDIAN_URL));
  return withAnalytics(out);
}
const indexHtml = injectPage(fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8'));
let quietHtml = indexHtml;
try {
  quietHtml = injectPage(fs.readFileSync(path.join(__dirname, 'public', 'quiet.html'), 'utf8'));
} catch (e) {
  console.warn('quiet.html missing; / falls back to classic page');
}
let galleryHtml = '';
let statsHtml = '';
let guideHtml = '';
try {
  statsHtml = injectPage(fs.readFileSync(path.join(__dirname, 'public', 'stats.html'), 'utf8'));
} catch (e) {
  console.warn('stats.html missing; /stats returns 404');
}
try {
  guideHtml = injectPage(fs.readFileSync(path.join(__dirname, 'public', 'guide.html'), 'utf8'));
} catch (e) {
  console.warn('guide.html missing; /guide returns 404');
}
try {
  galleryHtml = injectPage(fs.readFileSync(path.join(__dirname, 'public', 'gallery.html'), 'utf8'));
} catch (e) {
  console.warn('gallery.html missing; /gallery returns 404');
}
let threeJs = Buffer.alloc(0);
let threeJsBr = null, threeJsGz = null;
try {
  threeJs = fs.readFileSync(path.join(__dirname, 'public', 'vendor', 'three.module.js'));
  // 预压缩：br 优先（约 210KB），gzip 兜底（约 256KB），裸传 1.27MB 只给不支持压缩的极老客户端
  try {
    threeJsBr = zlib.brotliCompressSync(threeJs, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } });
    threeJsGz = zlib.gzipSync(threeJs, { level: 9 });
    console.log('three.js precompressed: br ' + threeJsBr.length + 'B / gz ' + threeJsGz.length + 'B');
  } catch (e) { console.warn('precompress failed, serving raw'); }
} catch (e) {
  console.warn('vendor/three.module.js missing');
}
let swJs = '';
try {
  swJs = fs.readFileSync(path.join(__dirname, 'public', 'sw.js'), 'utf8');
} catch (e) {
  console.warn('public/sw.js missing');
}
/* ── GLB 管线静态路由表：启动时扫描白名单目录，请求路径只做精确查表（不拼文件路径，物理消除路径穿越）── */
var GLB_STATIC = {};
// 列出可以按精确路径提供的静态文件。只接收 public 以内的相对目录名：读目录之前先在这里核对
// 解析出的路径仍在 public 目录内；文件名只允许字母、数字、点、下划线和连字符，所以不可能借助 .. 或分隔符走到目录之外。
function listStaticFiles(relativeDir, urlPrefix) {
  var dir = path.resolve(PUBLIC_ROOT, relativeDir), list;
  if (!dir.startsWith(PUBLIC_ROOT + path.sep)) return;
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  list.forEach(function (ent) {
    if (ent.name.startsWith('.') || !/^[A-Za-z0-9._-]+$/.test(ent.name)) return;
    if (urlPrefix === '/assets/models' && (ent.name === 'preview' || /^old-.*\.glb$/.test(ent.name))) return;
    var relative = relativeDir + '/' + ent.name;
    if (ent.isDirectory()) listStaticFiles(relative, urlPrefix + '/' + ent.name);
    else GLB_STATIC[urlPrefix + '/' + ent.name] = publicDir(relative);
  });
}
(function scanGlbStatic() {
  listStaticFiles('vendor/loaders', '/vendor/loaders');
  listStaticFiles('assets/models', '/assets/models');
  listStaticFiles('assets/audio', '/assets/audio');
  console.log('GLB static routes: ' + Object.keys(GLB_STATIC).length);
})();
const HOME_CLASSIC = process.env.HOME_PAGE === 'classic';

// ── SEO helpers: canonical 固定为对外规范源站（部署期设置 PUBLIC_ORIGIN）──
function canonBase(req) {
  if (PUBLIC_ORIGIN) return PUBLIC_ORIGIN;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  return proto + '://' + host;
}

// ── 页面文字的三语字典，与 CF 版 worker.js 同构 ──
// 默认语言：浏览器没有给出可用语言、来源地也不在分流名单里时使用，可用 DEFAULT_LANG 覆盖。
const DEFAULT_LANG = String(process.env.DEFAULT_LANG || 'en').toLowerCase().slice(0, 2);
// Threads / IG / Google 抓 og 时不执行 JS，必须按每个请求的语言在服务端注入；
// 不执行脚本的爬虫和 AI 助手读到的也只是这一份。
// 2026-11-26 之前这里只有标题、简介和几个按钮名，韩文版和英文版页面的正文几乎是空的
// （其余是中文），搜索引擎没有任何内容可以和韩文、英文的搜索词对上。
// 六种语言的顺序就是语言菜单的顺序（2026-11-26 用户确定）：简体中文 → 한국어 → Tiếng Việt → ไทย → English → 日本語。
// hreflang、sitemap、指南区块筛选和结构化数据里的语言列表都从这里取，新增语言只改这一处和下面的字典。
const LANG_CODES = ['zh', 'ko', 'vi', 'th', 'en', 'ja'];
const ABOUT = {
  zh: {
    tagline: '一处不说话的安静房间',
    about1: '这里有七个可以走走的地方：塔影坪、兰园、竹园、天池、望江台、茶棚和树语坪。光线随一天的时间变化，不同的季节里飘着不同的粒子。',
    about2: '你可以点地面走动、坐下休息、做一组呼吸练习、给别人留一盏灯、把一句心事写下让它慢慢散去，也可以往茶棚的画墙上添一笔颜色，和此刻在这里的人一起慢慢画成一幅画。',
    nojs: '开启 JavaScript 后即可进入庭院。',
    features: ['圆殿静坐','多人安静共处','呼吸练习','留灯与心事牌','共创作画墙','六语界面'], currency: 'CNY'
  },
  en: {
    tagline: 'A quiet room where no one has to speak',
    about1: 'There are seven places to wander: the Pagoda Lawn, Orchid Garden, Bamboo Garden, Sky Pond, River Lookout, Tea Hut and the Grove. The light changes with the time of day, and each season drifts its own particles through the air.',
    about2: 'Click the ground to walk, sit down for a while, follow a breathing exercise, leave a lamp for someone, write down a worry and watch it slowly fade, or add one stroke to the shared painting wall in the Tea Hut.',
    nojs: 'Turn on JavaScript to enter the garden.',
    features: ['Sitting in the round hall','Quiet company of others','Breathing exercises','Leaving a lamp or a note','A painting wall everyone adds to','Interface in six languages'], currency: 'USD'
  },
  ko: {
    tagline: '말없이 머무는 조용한 방',
    about1: '일곱 곳을 둘러볼 수 있어요. 탑 그늘 마당, 난원, 대나무 정원, 하늘 연못, 강 전망대, 찻집, 나무 마당. 빛은 하루의 시간에 따라 바뀌고, 계절마다 다른 입자가 공중에 떠다녀요.',
    about2: '땅을 눌러 걷고, 앉아서 쉬고, 호흡 연습을 따라 하고, 누군가에게 등불을 남기고, 마음에 걸리는 일을 적어서 천천히 흩어지게 할 수 있어요. 찻집의 공동 그림 벽에 한 획을 더해도 좋아요.',
    nojs: 'JavaScript를 켜면 정원에 들어갈 수 있어요.',
    features: ['원형 법당 명상','조용히 함께 머물기','호흡 연습','등불과 마음 쪽지','공동 그림 벽','6개 언어 인터페이스'], currency: 'KRW'
  },
  // 越南语、泰语、日语三份由 AI 依据中英文原文翻译（2026-11-26），尚未经母语审校。
  vi: {
    tagline: 'Một căn phòng yên tĩnh, không ai cần phải nói',
    about1: 'Có bảy nơi để dạo bước: Sân tháp, Vườn lan, Vườn tre, Hồ trời, Đài ngắm sông, Chòi trà và Rặng cây. Ánh sáng đổi theo giờ trong ngày, mỗi mùa lại có những hạt nhỏ riêng bay trong không khí.',
    about2: 'Chạm vào mặt đất để đi, ngồi nghỉ một lát, theo một bài tập hô hấp, để lại một ngọn đèn cho ai đó, viết một nỗi niềm xuống rồi xem nó từ từ tan đi, hoặc thêm một nét vào bức tranh tường chung ở Chòi trà.',
    nojs: 'Bật JavaScript để bước vào vườn.',
    features: ['Ngồi thiền trong điện tròn','Im lặng bên người khác','Bài tập hô hấp','Để lại đèn và tấm bảng','Bức tranh tường chung','Giao diện sáu ngôn ngữ'], currency: 'VND'
  },
  th: {
    tagline: 'ห้องเงียบที่ไม่มีใครต้องพูด',
    about1: 'มีเจ็ดที่ให้เดินเล่น: ลานเจดีย์ สวนกล้วยไม้ สวนไผ่ สระฟ้า จุดชมแม่น้ำ ศาลาน้ำชา และป่าไม้เล็ก แสงเปลี่ยนตามเวลาในแต่ละวัน และแต่ละฤดูมีละอองต่างกันลอยอยู่ในอากาศ',
    about2: 'แตะพื้นเพื่อเดิน นั่งพักสักครู่ ฝึกหายใจ ฝากไฟไว้ให้ใครสักคน เขียนเรื่องในใจแล้วดูมันค่อย ๆ จางหาย หรือลงเส้นหนึ่งเส้นบนภาพวาดร่วมที่ศาลาน้ำชา',
    nojs: 'เปิด JavaScript เพื่อเข้าสู่สวน',
    features: ['นั่งสมาธิในอุโบสถทรงกลม','เงียบ ๆ ด้วยกัน','ฝึกหายใจ','ฝากไฟและป้ายข้อความ','ภาพวาดที่ทุกคนร่วมวาด','อินเทอร์เฟซ 6 ภาษา'], currency: 'THB'
  },
  ja: {
    tagline: '誰も話さなくていい、静かな部屋',
    about1: '歩ける場所が七つあります。塔影坪、蘭園、竹園、天池、望江台、茶棚、樹語坪。光は時間帯で変わり、季節ごとに違う粒が空中を漂います。',
    about2: '地面をクリックして歩く、少し座って休む、呼吸エクササイズに沿う、誰かに灯りを残す、心配事を書いてゆっくり消えていくのを見る、茶棚のみんなの絵に一筆加える。',
    nojs: 'JavaScript を有効にすると庭園に入れます。',
    features: ['円殿で座る','他の人と静かに過ごす','呼吸エクササイズ','灯りと札を残す','みんなで描く絵','六言語のインターフェース'], currency: 'JPY'
  }
};
const OG_L10N = {
  zh: {
    lang: 'zh-CN', enter: '走进庭院', guide: '静坐指南', fish: '木鱼', beads: '盘手串', bowl: '颂钵', dock: '法器', bowltip: '支持', site: '方寸之间', locale: 'zh_CN',
    title: '方寸之间 · 线上寺院静坐空间',
    desc: '方寸之间（Stillroom）是一个可以和不认识的人一起安静待着的线上空间：走进线上寺院的庭院与圆殿，选一方蒲团静坐。没有聊天框，不用注册。',
    descOg: '走进线上寺院的圆殿，选一方蒲团静坐。'
  },
  en: {
    lang: 'en', enter: 'Enter the garden', guide: 'Sitting guide', fish: 'Wooden fish', beads: 'Beads', bowl: 'Singing bowl', dock: 'Tools', bowltip: 'Support', site: 'Stillroom', locale: 'en_US',
    title: 'Stillroom · A quiet online temple',
    desc: 'Stillroom (方寸之间) is a quiet online space where strangers keep each other company in silence: walk into its temple courtyard and round hall, choose a mat, and sit. No chat, no sign-up.',
    descOg: 'Walk into the round hall, choose a mat, and sit quietly.'
  },
  ko: {
    lang: 'ko', enter: '정원으로 들어가기', guide: '명상 안내', fish: '목탁', beads: '염주', bowl: '싱잉볼', dock: '법기', bowltip: '후원', site: '고요한 방', locale: 'ko_KR',
    title: '고요한 방 · 온라인 사찰 명상 공간',
    desc: '고요한 방(方寸之间)은 모르는 사람들과 함께 조용히 머무는 온라인 공간입니다. 사찰 마당과 원형 법당으로 들어가 방석을 골라 앉아 보세요. 채팅도, 가입도 없습니다.',
    descOg: '원형 법당에서 방석을 골라 조용히 앉아 보세요.'
  },
  vi: {
    lang: 'vi', enter: 'Bước vào vườn', guide: 'Hướng dẫn ngồi thiền', fish: 'Mộc ngư', beads: 'Tràng hạt', bowl: 'Bát cộng hưởng', dock: 'Pháp khí', bowltip: 'Ủng hộ', site: 'Stillroom', locale: 'vi_VN',
    title: 'Stillroom · Ngôi chùa trực tuyến yên tĩnh',
    desc: 'Stillroom (方寸之间) là một không gian trực tuyến yên tĩnh, nơi những người xa lạ ngồi bên nhau trong im lặng: bước vào sân chùa và điện tròn của ngôi chùa trực tuyến, chọn một chiếc đệm rồi ngồi. Không chat, không cần đăng ký.',
    descOg: 'Bước vào điện tròn của ngôi chùa trực tuyến, chọn một chiếc đệm và ngồi trong im lặng.'
  },
  th: {
    lang: 'th', enter: 'เข้าสู่สวน', guide: 'คู่มือนั่งสมาธิ', fish: 'ปลาไม้', beads: 'ลูกประคำ', bowl: 'ชามสิงกิ้งโบวล์', dock: 'เครื่องมือ', bowltip: 'สนับสนุน', site: 'Stillroom', locale: 'th_TH',
    title: 'Stillroom · วัดออนไลน์แสนเงียบสงบ',
    desc: 'Stillroom (方寸之间) คือพื้นที่ออนไลน์ที่เงียบสงบ ให้คนที่ไม่รู้จักกันนั่งเคียงกันอย่างเงียบงัน เดินเข้ามาในลานวัดและอุโบสถทรงกลม เลือกเบาะแล้วนั่งสมาธิ ไม่มีแชท ไม่ต้องสมัครสมาชิก',
    descOg: 'เดินเข้าไปในอุโบสถทรงกลม เลือกเบาะแล้วนั่งสมาธิอย่างเงียบสงบ'
  },
  ja: {
    lang: 'ja', enter: '庭園に入る', guide: '座り方ガイド', fish: '木魚', beads: '数珠', bowl: 'シンギングボウル', dock: '法器', bowltip: '支援', site: 'Stillroom', locale: 'ja_JP',
    title: 'Stillroom · 静かに座れるオンライン寺院',
    desc: 'Stillroom（方寸之间）は、見知らぬ人同士が静かにそばにいるオンライン空間です。寺院の中庭と円形の堂へ入って、座布団を選び、座ってみてください。チャットも会員登録もありません。',
    descOg: 'オンライン寺院の円殿に入り、座布団を選んで静かに座ってみてください。'
  }
};
for (const code of Object.keys(OG_L10N)) {
  const t = OG_L10N[code], a = ABOUT[code];
  // code 是两字母的语言代码（zh / en / ko / vi / th / ja），lang 是页面标记用的全称（zh-CN / en / ko / vi / th / ja）。
  // 指向分语言页面的链接必须用 code，才能和 hreflang、sitemap 里的地址逐字一致。
  Object.assign(t, a, { code });
  // 其余五种语言的 og:locale：分享卡片据此声明替代版本，新增语言时不必手工维护这张表。
  t.localeAlts = Object.values(OG_L10N).filter(o => o !== t).map(o => o.locale);
  t.jsonld = { '@context': 'https://schema.org', '@type': 'WebApplication', name: t.site, alternateName: ['方寸之间', 'Stillroom', '고요한 방'],
    description: t.descOg, applicationCategory: 'LifestyleApplication', operatingSystem: 'Web',
    offers: { '@type': 'Offer', price: '0', priceCurrency: a.currency }, inLanguage: LANG_CODES, featureList: a.features };
}
// 指南页按语言拆开后的标题与简介。正文在 public/guide.html 的六个语言区块里。
const GUIDE_L10N = {
  zh: { title: '方寸之间 · 使用指南', titleOg: '方寸之间 · 使用指南与常见问题',
        desc: '方寸之间（Stillroom）使用指南：从塔影坪进入圆殿，选一方蒲团静坐；也可在庭院漫步、呼吸、放河灯。无需注册。',
        descOg: '从塔影坪走进圆殿，选一方蒲团静坐。查看地图、庭院与可选互动的使用指南。' },
  en: { title: 'Stillroom · Guide to an online temple', titleOg: 'Stillroom · Sitting guide and FAQ',
        desc: 'How to use Stillroom, a quiet online temple: walk into the round hall, choose a mat and sit with others in silence. No chat, no sign-up. Breathing guide, river lanterns and a shared painting wall.',
        descOg: 'Walk into the round hall, choose a mat and sit quietly. A guide to the garden and what you can do here.' },
  ko: { title: '고요한 방 · 온라인 사찰 이용 안내', titleOg: '고요한 방 · 명상 안내와 자주 묻는 질문',
        desc: '온라인 사찰 고요한 방 이용 안내: 원형 법당에 들어가 방석을 골라 조용히 앉는 방법, 호흡 연습, 연등 띄우기, 공동 그림 벽. 채팅도 가입도 없습니다.',
        descOg: '원형 법당에 들어가 방석을 골라 조용히 앉아 보세요. 정원과 할 수 있는 일을 안내합니다.' },
  vi: { title: 'Stillroom · Hướng dẫn sử dụng ngôi chùa trực tuyến', titleOg: 'Stillroom · Hướng dẫn ngồi thiền và các câu hỏi thường gặp',
        desc: 'Cách sử dụng Stillroom, một ngôi chùa trực tuyến yên tĩnh: bước vào điện tròn, chọn một chiếc đệm và ngồi yên tĩnh bên người khác. Không chat, không cần đăng ký. Kèm hướng dẫn hô hấp, thả hoa đăng và bức tranh tường chung.',
        descOg: 'Bước vào điện tròn, chọn một chiếc đệm và ngồi trong im lặng. Hướng dẫn về khu vườn và những điều có thể làm ở đây.' },
  th: { title: 'Stillroom · คู่มือการใช้วัดออนไลน์', titleOg: 'Stillroom · คู่มือนั่งสมาธิและคำถามที่พบบ่อย',
        desc: 'วิธีใช้ Stillroom วัดออนไลน์ที่เงียบสงบ: เข้าไปในอุโบสถทรงกลม เลือกเบาะ แล้วนั่งเงียบ ๆ ด้วยกัน ไม่มีแชท ไม่ต้องสมัครสมาชิก พร้อมคู่มือหายใจ การปล่อยโคมลอยน้ำ และภาพวาดร่วม',
        descOg: 'เข้าไปในอุโบสถทรงกลม เลือกเบาะ แล้วนั่งเงียบ ๆ คู่มือเดินในสวนและสิ่งที่ทำได้ที่นี่' },
  ja: { title: 'Stillroom · オンライン寺院の使い方', titleOg: 'Stillroom · 座り方ガイドとよくある質問',
        desc: '静かなオンライン寺院 Stillroom の使い方。円殿に入って座布団を選び、他の人と静かに座ります。チャットも会員登録も不要。呼吸ガイド、灯籠流し、みんなで描く絵もあります。',
        descOg: '円殿に入って座布団を選び、静かに座ってみてください。庭園の歩き方と、ここでできることのガイド。' }
};
function reqLang(req) {
  try {
    const u = new URL(req.url, 'http://x');
    const q = String(u.searchParams.get('lang') || '').slice(0, 2).toLowerCase();
    if (OG_L10N[q]) return q;
    if (['/', '/quiet', '/focus'].includes(u.pathname)) return 'en';
  } catch (e) {}
  const al = String(req.headers['accept-language'] || '').toLowerCase();
  for (const part of al.split(',')) {
    const c = part.trim().slice(0, 2);
    if (OG_L10N[c]) return c;
  }
  // 无语言偏好头时按来源地分流（Node 环境没有 CF cf.country，用 cf-ipcountry 探测头）
  const cc = String(req.headers['cf-ipcountry'] || '').toUpperCase();
  if (cc === 'CN' || cc === 'TW' || cc === 'HK') return 'zh';
  if (cc === 'KR') return 'ko';
  if (cc === 'VN') return 'vi';
  if (cc === 'TH') return 'th';
  if (cc === 'JP') return 'ja';
  return OG_L10N[DEFAULT_LANG] ? DEFAULT_LANG : 'zh';
}
function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
                  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
/* HTML 每请求读盘（v39.6）：启动预读曾两次导致「改了文件线上/本地不生效」——
   HTML 体积小（<200KB），每请求读盘成本可忽略；读盘失败回退启动时缓存。
   index.html（/classic 工程书冻结基线）保持预读不变。 */
function readHtml(file, cached) {
  try {
    return injectPage(fs.readFileSync(path.join(__dirname, 'public', file), 'utf8'));
  } catch (e) {
    return cached;
  }
}
// hreflang：首页（/ 与 /quiet 归并成一组）和指南页（/guide）各成一组。?lang= 变体自指 canonical，
// 六语互为替代页，x-default 指向不带参数的入口（首页与专注页默认英文）。
// 与 CF 版 worker.js 保持同构。若不把 ?lang= 页自指 canonical，Google 会视其为
// 带参数重复页并忽略 hreflang。
function langAlt(req, cb) {
  let page = null, q = '';
  try {
    const u2 = new URL(req.url, 'http://x');
    page = (u2.pathname === '/' || u2.pathname === '/quiet') ? '/' : ['/guide','/focus'].includes(u2.pathname) ? u2.pathname : null;
    q = String(u2.searchParams.get('lang') || '').toLowerCase().slice(0, 2);
  } catch (e) {}
  if (!page) return null;
  const tags = ['x-default'].concat(LANG_CODES).map(h =>
    '<link rel="alternate" hreflang="' + h + '" href="' + cb + page + (h === 'x-default' || (page === '/focus' && h === 'en') ? '' : '?lang=' + h) + '">'
  ).join('\n');
  return { self: OG_L10N[q] ? cb + page + (page === '/focus' && q === 'en' ? '' : '?lang=' + q) : '', tags };
}
// 把 <!--KEY:xx-->…<!--/KEY:xx--> 标出的、不属于当前语言的区块整段去掉。
function dropBlocks(html, key, keep) {
  let out = html;
  for (const code of LANG_CODES) {
    if (code === keep) continue;
    const open = '<!--' + key + ':' + code + '-->', close = '<!--/' + key + ':' + code + '-->';
    const a = out.indexOf(open), b = a < 0 ? -1 : out.indexOf(close, a);
    if (a >= 0 && b >= 0) out = out.slice(0, a) + out.slice(b + close.length);
  }
  return out;
}
// 指南页一次只给一种语言：正文区块和常见问题的结构化数据都只留当前语言，标题与简介也换成该语言的。
function guidePage(html, lang) {
  const g = GUIDE_L10N[lang];
  return dropBlocks(dropBlocks(html, 'GUIDE', lang), 'FAQ', lang)
    .replace(/<!--\/?(?:GUIDE|FAQ):[a-z]{2}-->/g, '')
    .replace(/__G_TITLE_OG__/g, escHtml(g.titleOg)).replace(/__G_TITLE__/g, escHtml(g.title))
    .replace(/__G_DESC_OG__/g, escHtml(g.descOg)).replace(/__G_DESC__/g, escHtml(g.desc));
}
// ── / 首页六节文案与站点标题（2026-12-12 增长策划）──
// imported 仓库不用平台托管文件：/ 的 title、meta description 与六节正文都在
// serveHtml 之前由 homeEnhance 注入，public 下的模板保持原样（其余内容不删不改）。
const HOME_TITLE = 'Still Room — Sit in Silence Together, Online | 方寸之间';
const HOME_DESC = 'Stillroom is a quiet online temple: walk in, pick a cushion, and sit in silence with strangers. No chat, no sign-up, free to stay.';
const HOME_NOTES = [
  '<h2>Still Room 是什么</h2>',
  '<p>Still Room（方寸之间）是一处不说话的线上安静房间：不用注册，打开就能进。走进圆殿，选一方空着的蒲团坐下，和此刻在场的陌生人一起安静地待一会儿。没有聊天框，没有人看你，坐三分钟或者更久都可以。</p>',
  '<h2>旧宅的药草、果酱与腌渍</h2>',
  '<p>老宅子的秋天是从房梁开始的：新收的药草扎成小束挂上去，在阴凉里慢慢阴干；果子洗净去核，小火熬成酱，趁热装进玻璃罐，拧紧盖子倒过来，听那声轻轻的响；坛子里码好菜，撒上盐，压一块石头，剩下的都交给时间。这些事有一个共同点：急不得，也吵不得。人只要在旁边安安静静待着，它们自己会慢慢变成该成为的样子。方寸之间想给你的，正是这样一个可以安安静静待着的房间。</p>',
  '<h2>今天用法：先坐三分钟</h2>',
  '<p>今天就能用起来：打开页面，点「进殿」，从莲华殿、松风殿、云水殿里挑一座，点一个空着的蒲团坐下，待满三分钟再走。工作间隙来一次，睡前再来一次。不用注册、不用说话、也不用提前学任何东西——坐下，就是全部的用法。</p>',
  '<h2>三步入坐</h2>',
  '<p>第一步 · 进殿：在「殿堂」里选一座殿，人少的殿更安静。</p>',
  '<p>第二步 · 选垫：殿里亮着的蒲团都还空着，点一个坐下；要是刚好被人先坐了，换一个就是。</p>',
  '<p>第三步 · 静坐：坐定之后不必做任何事。想添一点安静的小动作，可以上一炷香、轻轻敲一声钟、慢慢盘一会儿手串，或者向身边的人鞠一躬。</p>',
  '<h2>呼吸引导：坐定之后</h2>',
  '<p>坐下后可以把注意力交给呼吸：用鼻子吸气四秒，轻轻屏住四秒，再用嘴呼气四秒，停四秒，像沿着一个方盒子的四条边慢慢走一圈。数不准也没关系，节奏对了就好。呼吸稳了，殿里的小动作也会跟着慢下来：上香的一次、敲钟的一声、手串的一颗，都可以正好落在一次呼气上。想跟着气泡练完整的节奏（方箱 4·4·4·4、平和 4·2·6、安神 6·6、助眠 4·7·8），先读这份<a href="/breath">呼吸练习</a>指南，再回殿里选一方蒲团坐下，把它用起来。</p>',
  '<h2>简短问答</h2>',
  '<p><strong>要注册吗？</strong>不用，打开页面就能进。</p>',
  '<p><strong>要说话吗？</strong>不用，这里没有聊天框，也没有人期待你回应。</p>',
  '<p><strong>收费吗？</strong>不收费，坐多久都免费。</p>',
  '<p><strong>一个人坐会不会奇怪？</strong>不会。殿里总有别人和你一样安静地坐着；就算此刻只有你，空着的蒲团也在等你。</p>',
  '<p><strong>什么时候来都合适吗？</strong>合适。三分钟也够——呼吸稳了，这一趟就没有白来。</p>'
].join('\n');
// homeEnhance：换掉 / 的 title 与 meta description，把六节文案补到 </body> 前，
// 并在浏览器里钉住标题（页面自带的多语言脚本会在切换语言时改写 document.title）。
// 注入失败时原样返回，保证进殿主流程不受影响。
function homeEnhance(html) {
  try {
    let out = html.replace(/<title>[\s\S]*?<\/title>/, '<title>' + HOME_TITLE + '</title>')
                  .replace(/<meta name="description"[^>]*>/i, '<meta name="description" content="' + HOME_DESC + '">');
    const pinScript = '<script>(function(){try{' +
      'var T=' + JSON.stringify(HOME_TITLE) + ',D=' + JSON.stringify(HOME_DESC) + ';' +
      'function pin(){if(document.title!==T)document.title=T;var m=document.querySelector("meta[name=description]");if(m)m.setAttribute("content",D);}' +
      'if(typeof applyLang==="function"){var a=applyLang;applyLang=function(){a();pin();};}' +
      'pin();if(window.addEventListener)window.addEventListener("load",pin);' +
      '}catch(e){}})();</script>';
    const inject = '<style>html,body{overflow:auto!important}' +
      '#still-notes{position:relative;z-index:6;max-width:720px;margin:100vh auto 96px;background:rgba(26,20,16,.94);border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:26px 28px;color:#d7cfc4;font-size:14px;line-height:2}' +
      '#still-notes h2{color:#e8c88a;font-weight:500;font-size:18px;margin:26px 0 8px}' +
      '#still-notes h2:first-child{margin-top:0}' +
      '#still-notes p{margin:0 0 10px}' +
      '#still-notes a{color:#7fb3d5}' +
      '</style><section id="still-notes">' + HOME_NOTES + '</section>' + pinScript;
    if (out.indexOf('</body>') >= 0) {
      out = out.replace('</body>', function () { return inject + '</body>'; });
    } else {
      out += inject;
    }
    return out;
  } catch (e) { return html; }
}

function serveHtml(req, res, html, lang) {
  if (lang && html.indexOf('__G_TITLE__') >= 0) html = guidePage(html, lang);
  let out = html.replace(/__CANON__/g, canonBase(req))
                .replace(/__VERIFY_METAS__/g, VERIFY_TAGS);
  // 页面文字：Threads / IG / Google 抓取时不执行 JS，必须在服务端按请求的语言注入
  if (out.indexOf('__L_LANG__') >= 0) {
    const t = OG_L10N[lang || reqLang(req)];
    const tags = {
      __L_TITLE__: t.title, __L_DESC_OG__: t.descOg, __L_DESC__: t.desc, __L_SITE__: t.site, __L_ENTER__: t.enter,
      __L_GUIDE__: t.guide, __L_FOCUS__: ({zh:'专注计时',en:'Focus timer',ko:'집중 타이머',ja:'集中タイマー',vi:'Hẹn giờ',th:'จับเวลา'})[t.code], __L_FISH__: t.fish, __L_DOCK__: t.dock, __L_TEA__: t.bowltip, __L_BEADS__: t.beads, __L_BOWL__: t.bowl,
      __L_LOCALE__: t.locale, __L_LANG__: t.lang, __L_CODE__: t.code, __L_TAGLINE__: t.tagline, __L_ABOUT1__: t.about1, __L_ABOUT2__: t.about2, __L_NOJS__: t.nojs
    };
    for (const k in tags) out = out.split(k).join(escHtml(tags[k]));
    out = out.split('__L_LOCALE_ALTS__').join(t.localeAlts.map(l => '<meta property="og:locale:alternate" content="' + l + '">').join('\n'));
    // JSON 放在 <script type="application/ld+json"> 里，不能再做 HTML 转义。
    out = out.split('__L_JSONLD__').join(JSON.stringify(t.jsonld));
  }
  const alt = langAlt(req, canonBase(req));
  if (alt) {
    if (alt.self) out = out.replace(/<meta property="og:url"[^>]*>/, '<meta property="og:url" content="' + alt.self + '">').replace(/<link rel="canonical"[^>]*>/, '<link rel="canonical" href="' + alt.self + '">\n' + alt.tags);
    else out = out.replace('</head>', alt.tags + '\n</head>');
  }
  // no-store：注入页必须每请求现算（语言/hreflang/canonical），与 CF 版 worker.js 同构
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(out);
}

// ── Visitor creation (W3) ──────────────────────────────────────
function genName(instance) {
  const used = new Set();
  for (const v of Object.values(instance)) used.add(v.name);
  let name;
  do {
    const w1 = NAME_FIRST[randomInt(NAME_FIRST.length)];
    const w2 = NAME_SECOND[randomInt(NAME_SECOND.length)];
    const d = String(randomInt(100)).padStart(2, '0');
    name = w1 + ' ' + w2 + ' ' + d;
  } while (used.has(name));
  return name;
}

function createVisitor(instance) {
  visitorCounter++;
  const spot = movementNav.courtyardSpawn(Object.values(instance).map(v => [v.wx,v.wz]));
  return {
    id: 'v' + visitorCounter,
    name: genName(instance),
    color: COLORS[randomInt(COLORS.length)],
    x: spot.x / 21 + .5,
    y: (spot.z - 1) / 32 + .5,
    wx: spot.x,
    wz: spot.z,
    pose: 'stand'
  };
}

function stripVisitor(v) {
  return { id: v.id, name: v.name, color: v.color, x: v.x, y: v.y, wx: v.wx, wz: v.wz, pose: v.pose };
}

// ── Instance selection (HOW step 3) ────────────────────────────
function selectInstance(roomId, instParam) {
  const rs = state[roomId];

  // Check explicit inst param
  if (instParam !== null && instParam !== undefined) {
    const n = parseInt(instParam);
    if (!isNaN(n) && n >= 0 && n < MAXI) {
      const inst = rs.instances[n];
      if (!inst || Object.keys(inst).length < CAP) {
        if (!inst) rs.instances[n] = {};
        return n;
      }
    }
  }

  // Find existing instance with most visitors below CAP
  let best = -1, bestCount = -1;
  for (let i = 0; i < MAXI; i++) {
    const inst = rs.instances[i];
    if (inst) {
      const c = Object.keys(inst).length;
      if (c < CAP && c > bestCount) { best = i; bestCount = c; }
    }
  }
  if (best >= 0) return best;

  // Create lowest index not in use
  for (let i = 0; i < MAXI; i++) {
    if (!rs.instances[i]) {
      rs.instances[i] = {};
      return i;
    }
  }

  // All full
  return -1;
}

// ── Relay helpers ──────────────────────────────────────────────
function relay(instance, sender, msg) {
  const s = JSON.stringify(msg);
  for (const v of Object.values(instance)) {
    if (v.id !== sender.id && v.ws && v.ws.readyState === 1) v.ws.send(s);
  }
}

function broadcastMerit(roomId) {
  const rs = state[roomId];
  const msg = JSON.stringify({ t: 'merit', merit: rs.merit });
  for (const inst of Object.values(rs.instances)) {
    for (const v of Object.values(inst)) {
      if (v.ws && v.ws.readyState === 1) {
        try {
          v.ws.send(msg);
        } catch (e) {
          console.log('[merit-dbg] send fail id=' + v.id + ': ' + e.message);
        }
      }
    }
  }
}

// 计数入口：滑动窗口 60s，超限则不计（动作本身照常转发，计数不涨）
function countMerit(v, rs, roomId) {
  const now = Date.now();
  v.countTimes = v.countTimes.filter(t => now - t < 60000);
  console.log('[merit-dbg] countTimes=' + v.countTimes.length + ' cap=' + COUNT_CAP + ' room=' + roomId);
  if (v.countTimes.length >= COUNT_CAP) return false;
  v.countTimes.push(now);
  rs.merit++;
  try {
    broadcastMerit(roomId);
  } catch (e) {
    console.log('[merit-dbg] broadcast throw: ' + e.message);
  }
  return true;
}

// ── HTTP server ────────────────────────────────────────────────
let practiceDb;
// /api/practice 的处理过程单独放在这里（与 DO 版共用同一个统计模块），路由里只负责把结果发出去。
async function practiceResponse(req, u) {
  if (!practiceDb) {
    const { DatabaseSync } = require('node:sqlite');
    if (PERSIST) fs.mkdirSync(DATA_DIR, { recursive: true });
    practiceDb = new DatabaseSync(PERSIST ? dataFile('practice.sqlite') : ':memory:');
  }
  const { practiceApi } = await import('./cf/src/practice-metrics.mjs');
  const run = (sql, ...args) => practiceDb.prepare(sql).all(...args);
  return practiceApi(run, req.method, req.headers['x-practice-device'], req.headers['x-practice-event'], new Date(), u.searchParams.get('date'));
}
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');

  if (u.pathname === '/' && req.method === 'GET') {
    const html = HOME_CLASSIC ? indexHtml : readHtml('quiet.html', quietHtml);
    serveHtml(req, res, reqLang(req) === 'en' ? homeEnhance(html) : html);
  } else if (u.pathname === '/study-room' && req.method === 'GET') {
    serveHtml(req,res,fs.readFileSync(path.join(__dirname,'public','study-room.html'),'utf8'));
  } else if (u.pathname === '/focus' && req.method === 'GET') {
    const {focusPage}=await import('./cf/src/focus-page.mjs');
    const timer = fs.readFileSync(path.join(__dirname, 'public', 'focus.html'), 'utf8');
    serveHtml(req,res,focusPage(timer,reqLang(req)).replace('</head>', ANALYTICS_TAG + '</head>'));
  } else if (u.pathname === '/muyu' && req.method === 'GET') {
    const {practicePage}=await import('./cf/src/practice-page.mjs');
    serveHtml(req,res,practicePage(readHtml('muyu.html',''),u.searchParams,reqLang(req)));
  } else if (['/assets/practice/wooden-fish.webp','/assets/practice/bead-icon.png','/assets/practice/sandalwood.webp','/assets/practice/bronze-bowl.webp','/assets/practice/night-court.webp','/assets/practice/moon-garden.webp','/assets/practice/bamboo-dawn.webp'].includes(u.pathname) && req.method==='GET') {
    res.writeHead(200,{'Content-Type':u.pathname.endsWith('.png')?'image/png':'image/webp'});
    res.end(fs.readFileSync(path.join(__dirname,'public',u.pathname)));
  } else if (u.pathname === '/classic' && (req.method === 'GET' || req.method === 'HEAD')) {
    res.writeHead(302,{'Location':'/quiet'+u.search,'Cache-Control':'no-store'});
    res.end();
  } else if (u.pathname === '/classic/2d' && req.method === 'GET') {
    serveHtml(req, res, indexHtml);
  } else if (u.pathname === '/quiet' && req.method === 'GET') {
    serveHtml(req, res, readHtml('quiet.html', quietHtml));
  } else if (u.pathname === '/gallery' && req.method === 'GET') {
    if (galleryHtml) serveHtml(req, res, readHtml('gallery.html', galleryHtml));
  } else if (u.pathname === '/guide' && req.method === 'GET') {
    if (guideHtml) serveHtml(req, res, readHtml('guide.html', guideHtml), reqLang(req));
    else { res.writeHead(404); res.end('Not found'); }
  } else if (u.pathname === '/stats' && req.method === 'GET') {
    if (statsHtml) serveHtml(req, res, readHtml('stats.html', statsHtml));
    else { res.writeHead(404); res.end('Not found'); }
  } else if (u.pathname === '/still-room' && req.method === 'GET') {
    serveHtml(req, res, readHtml('still-room/index.html',''));
  } else if (u.pathname === '/breath' && req.method === 'GET') {
    /* 呼吸练习指南落地页（静态目录型，SEO 词重点页） */
    try {
      const buf = fs.readFileSync(path.join(__dirname, 'public', 'breath', 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      res.end(buf);
    } catch (e) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); }
  } else if ((u.pathname === '/terms' || /^\/terms\/[a-z0-9-]+$/i.test(u.pathname)) && req.method === 'GET') {
    /* 节气志：/terms 与 /terms/<slug>/index.html */
    try {
      const rel = u.pathname === '/terms' ? 'index.html'
        : path.join(decodeURIComponent(u.pathname).replace(/^\/terms\//, '').replace(/\/$/, ''), 'index.html');
      const buf = fs.readFileSync(path.join(__dirname, 'public', 'terms', rel));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      res.end(buf);
    } catch (e) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); }
  } else if (u.pathname === '/llms.txt' && req.method === 'GET') {
    // AI 搜索（ChatGPT / Perplexity / Claude / Kimi 等）抓取入口，文件放 public/llms.txt
    const f = path.join(__dirname, 'public', 'llms.txt');
    try {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
      res.end(fs.readFileSync(f));
    } catch (e) { res.writeHead(404); res.end('Not found'); }
  } else if (u.pathname === '/robots.txt' && req.method === 'GET') {
    // 自管爬虫策略。Cloudflare 若打开「自动程序偏好同步 / Bot Preference Sync」，
    // 会在此文件之上前置 # BEGIN Cloudflare Managed content 注入块；爬虫只认第一个
    // 匹配的 UA 组，本文件的 Allow 全部失效。关掉后重回面板保存策略会回流，需隔天复跑
    // robots_audit.py 复核。另：robots 放行 Googlebot 时，CF「配置 AI 自动程序策略」
    // 不能把训练档设为 Block（2026-09-15 起会连 Googlebot / Bingbot 一起挡）。
    const rb = [
      '# 方寸之间 / Stillroom — 站点自管爬虫策略',
      '# 关闭 CDN 托管 robots 注入：安全性 → 设置 → 自动程序流量 → 配置 AI 自动程序策略 → 自动程序偏好同步',
      '# 验收：robots_audit.py 显示「托管注入块 : 0 行」，且隔天复跑无回流',
      'Content-Signal: search=yes, ai-input=yes, ai-train=no',
      '',
      '# 搜索引擎：全部放行',
      'User-agent: Googlebot', 'Allow: /', '',
      'User-agent: Bingbot', 'Allow: /', '',
      'User-agent: Baiduspider', 'Allow: /', '',
      'User-agent: YandexBot', 'Allow: /', '',
      'User-agent: PetalBot', 'Allow: /', '',
      'User-agent: Bytespider', 'Allow: /', '',
      'User-agent: Sogou web spider', 'Allow: /', '',
      'User-agent: DuckDuckBot', 'Allow: /', '',
      '# AI 搜索：保留引用与回链入口',
      'User-agent: OAI-SearchBot', 'Allow: /',
      'User-agent: PerplexityBot', 'Allow: /',
      'User-agent: Claude-SearchBot', 'Allow: /',
      'User-agent: KimiBot', 'Allow: /', '',
      '# 纯训练爬虫：不喂语料（须与 CF 边缘分类策略一致）',
      'User-agent: GPTBot', 'Disallow: /',
      'User-agent: ClaudeBot', 'Disallow: /',
      'User-agent: CCBot', 'Disallow: /',
      'User-agent: Google-Extended', 'Disallow: /',
      'User-agent: Applebot-Extended', 'Disallow: /',
      'User-agent: meta-externalagent', 'Disallow: /', '',
      '# 通用兜底',
      'User-agent: *', 'Allow: /', 'Disallow: /api/', 'Disallow: /ws', '',
      'Sitemap: ' + canonBase(req) + '/sitemap.xml', ''
    ].join('\n');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(rb);
  } else if (u.pathname === '/sitemap.xml' && req.method === 'GET') {
    const cb = canonBase(req);
    // 分语言地址按 LANG_CODES 生成，顺序与语言菜单一致；不带参数的 / 与 /guide 另列在前面。
    const langUrls = page => LANG_CODES.filter(c => page !== '/focus' || c !== 'en').map(c => '<url><loc>' + cb + page + '?lang=' + c + '</loc></url>').join('\n');
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
    res.end('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>' + cb + '/</loc><changefreq>daily</changefreq><priority>1.0</priority></url>\n' + langUrls('/') + '\n<url><loc>' + cb + '/gallery</loc><changefreq>hourly</changefreq><priority>0.8</priority></url>\n<url><loc>' + cb + '/guide</loc><changefreq>weekly</changefreq><priority>0.9</priority></url>\n' + langUrls('/guide') + '\n<url><loc>' + cb + '/focus</loc></url>\n' + langUrls('/focus') + '\n<url><loc>' + cb + '/study-room</loc></url>\n<url><loc>' + cb + '/still-room</loc></url>' + '\n<url><loc>' + cb + '/breath</loc><changefreq>monthly</changefreq><priority>0.7</priority></url>\n<url><loc>' + cb + '/terms</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>\n' + TERM_SLUGS.map(function(s){return '<url><loc>' + cb + '/terms/' + s + '</loc><changefreq>yearly</changefreq><priority>0.5</priority></url>';}).join('') + '\n<url><loc>' + cb + '/muyu</loc></url>\n</urlset>\n');
  } else if (u.pathname === '/favicon.ico' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
    res.end(icon192);
  } else if (['/site-events.mjs','/focus.mjs','/study.mjs','/practice-tools.mjs','/practice-copy.mjs','/practice.mjs','/nav.mjs','/resident-pose.mjs','/horse-pose.mjs'].includes(u.pathname) && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'public', u.pathname.slice(1))));
  } else if (u.pathname === '/vendor/three.module.js' && req.method === 'GET') {
    const encs = String(req.headers['accept-encoding'] || '').split(',').map(s => s.trim().split(';')[0]);
    if (encs.indexOf('br') >= 0 && threeJsBr) {
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=86400',
        'Content-Encoding': 'br',
        'Vary': 'Accept-Encoding'
      });
      res.end(threeJsBr);
    } else if (encs.indexOf('gzip') >= 0 && threeJsGz) {
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=86400',
        'Content-Encoding': 'gzip',
        'Vary': 'Accept-Encoding'
      });
      res.end(threeJsGz);
    } else {
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=86400'
      });
      res.end(threeJs);
    }
  } else if (req.method === 'GET' && GLB_STATIC[u.pathname]) {
    /* GLB 管线静态资产：精确查表（GLB_STATIC 启动时扫描建立，请求路径不参与文件路径拼接） */
    const abs = GLB_STATIC[u.pathname];
    try {
      const buf = fs.readFileSync(abs);
      const ext = path.extname(abs).toLowerCase();
      const mime = ext === '.js' ? 'text/javascript; charset=utf-8'
        : ext === '.glb' ? 'model/gltf-binary'
        : ext === '.gltf' ? 'model/gltf+json'
        : ext === '.bin' ? 'application/octet-stream'
        : ext === '.png' ? 'image/png'
        : (ext === '.jpg' || ext === '.jpeg') ? 'image/jpeg'
        : ext === '.ktx2' ? 'image/ktx2'
        : ext === '.mp3' ? 'audio/mpeg'
        : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=86400' });
      res.end(buf);
    } catch (e) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
    }
  } else if (u.pathname === '/sw.js' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache'
    });
    res.end(swJs);
  } else if (u.pathname === '/og.png' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(ogPng);
  } else if (u.pathname === '/manifest.webmanifest' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
    res.end(manifestJson);
  } else if (u.pathname === '/icon-192.png' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800' });
    res.end(icon192);
  } else if (u.pathname === '/icon-512.png' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800' });
    res.end(icon512);
  } else if (u.pathname === '/api/lamps' && req.method === 'GET') {
    pruneLamps();
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=30'
    });
    res.end(JSON.stringify({ count: lampLog.length, recent: lampLog.slice(-24).map(l => l.c) }));
  } else if (u.pathname === '/api/practice') {
    try {
      const outcome = await practiceResponse(req, u);
      sendJson(res, outcome.status, outcome.body);
    } catch { res.writeHead(503); res.end(); }
  } else if (u.pathname === '/api/visits' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=30'
    });
    res.end(JSON.stringify(apiVisits()));
  } else if (u.pathname === '/api/wall' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=10'
    });
    res.end(JSON.stringify({ w: WALL_W, h: WALL_H, cells: Array.from(wall) }));
  } else if (u.pathname === '/api/rooms' && req.method === 'GET') {
    const result = ROOMS.map(r => {
      const rs = state[r.id];
      const instances = [];
      for (const [n, visitors] of Object.entries(rs.instances)) {
        const c = Object.values(visitors).filter(v => v.ws.readyState === 1).length;
        if (c > 0) instances.push({ inst: parseInt(n), count: c, cap: CAP });
      }
      instances.sort((a, b) => a.inst - b.inst);
      return { id: r.id, name: r.name, cap: CAP, instances };
    });
    sendJson(res, 200, result);
  } else if (/^\/[A-Za-z0-9._-]+\.(txt|html)$/.test(u.pathname) && req.method === 'GET') {
    // 站长验证物 / IndexNow key：根目录 200 直出，绝不 307 规范化。
    // 百度文件验证（baidu_verify_codeva-XXX.html，32 位哈希、无行尾换行）与
    // IndexNow {key}.txt 都靠这条；文件不存在仍 404，不影响 /missing 断言。
    let vfBuf = null;
    try { vfBuf = fs.readFileSync(path.join(__dirname, 'public', path.basename(u.pathname))); } catch (e) {}
    if (!vfBuf) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, {
      'Content-Type': /\.html$/i.test(u.pathname) ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
      'Cache-Control': 'no-cache'
    });
    res.end(vfBuf);
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

// ── WebSocket server (path /ws, maxPayload 512) ────────────────
const wss = new WebSocket.Server({ noServer: true, maxPayload: 512 });

const studySockets = new WebSocket.Server({ noServer:true, maxPayload:512, clientTracking:false });
server.on('upgrade', async (req, socket, head) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/ws/study') {
    if (req.headers.origin !== 'http://' + req.headers.host) return socket.destroy();
    const {connectStudy}=await import('./cf/src/study-room.mjs');
    studySockets.handleUpgrade(req,socket,head,connectStudy);
    return;
  }
  if (u.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws, req) => {
  const u = new URL(req.url, 'http://localhost');
  const roomId = u.searchParams.get('room') || ROOMS[0].id;

  if (!ROOM_MAP[roomId]) {
    ws.close(4004);
    return;
  }

  const instParam = u.searchParams.get('inst');
  const instNum = selectInstance(roomId, instParam);

  if (instNum < 0) {
    ws.send(JSON.stringify({ t: 'full' }));
    ws.close(4009);
    return;
  }

  const rs = state[roomId];
  const instance = rs.instances[instNum];
  const visitor = createVisitor(instance);
  visitor.ws = ws;
  visitor.lastMove = 0;
  visitor.lastNav = Date.now();
  visitor.frames = [];
  visitor.countTimes = [];
  visitor.painted = false;
  instance[visitor.id] = visitor;

  ws._room = roomId;
  ws._inst = instNum;
  ws._visitor = visitor;
  ws._alive = true;

  // Welcome (W4)
  const peers = [];
  for (const v of Object.values(instance)) {
    if (v.id !== visitor.id && v.ws.readyState === 1) peers.push(stripVisitor(v));
  }
  ws.send(JSON.stringify({
    t: 'welcome',
    self: stripVisitor(visitor),
    peers,
    room: roomId,
    inst: instNum,
    cap: CAP,
    merit: rs.merit
  }));
  recordVisit(req.headers['cf-ipcountry'],u.searchParams.get('dev'),u.searchParams.get('src')==='room_share');

  // Join to others in this instance
  const joinMsg = JSON.stringify({ t: 'join', peer: stripVisitor(visitor) });
  for (const v of Object.values(instance)) {
    if (v.id !== visitor.id && v.ws.readyState === 1) v.ws.send(joinMsg);
  }

  ws.on('error', () => {});

  ws.on('message', (data, isBinary) => {
    const v = ws._visitor;
    if (!v) return;
    const rs2 = state[ws._room];
    const inst = rs2.instances[ws._inst];
    if (!inst) return;

    // Rate limit: 20 frames per 1s sliding window
    const now = Date.now();
    v.frames = v.frames.filter(t => now - t < 1000);
    if (v.frames.length >= 20) return;
    v.frames.push(now);

    // Drop binary
    if (isBinary) return;

    // Parse JSON
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;

    switch (msg.t) {
      case 'seat': {
        if (msg.release === true) { v.seat = null; break; }
        const occupied = new Set(Object.values(inst).filter(peer => peer !== v && Number.isInteger(peer.seat) && peer.seat >= 0).map(peer => peer.seat));
        if (!Number.isInteger(v.seat) || v.seat < 0 || occupied.has(v.seat)) v.seat = movementNav.firstFreeHallSeat(occupied);
        ws.send(JSON.stringify({ t: 'seat', seat: v.seat }));
        break;
      }
      case 'move':
        if (typeof msg.x !== 'number' || typeof msg.y !== 'number' ||
            !isFinite(msg.x) || !isFinite(msg.y)) return;
        if ((msg.wx !== undefined || msg.wz !== undefined) &&
            (typeof msg.wx !== 'number' || typeof msg.wz !== 'number' ||
             !isFinite(msg.wx) || !isFinite(msg.wz) || Math.abs(msg.wx) > 160 || Math.abs(msg.wz) > 160)) return;
        if (now - v.lastMove < 100) return;
        if (msg.wx !== undefined && !movementNav.validMove([v.wx,v.wz],[msg.wx,msg.wz],now-v.lastNav)) return;
        if (msg.wx !== undefined && (msg.wx !== v.wx || msg.wz !== v.wz) &&
            !movementNav.crowdClear([v.wx,v.wz],[msg.wx,msg.wz],Object.values(inst).filter(peer => peer !== v && peer.ws.readyState === 1))) {
          ws.send(JSON.stringify({t:'blocked',x:v.x,y:v.y,wx:v.wx,wz:v.wz}));
          return;
        }
        v.x = Math.max(0, Math.min(1, msg.x));
        v.y = Math.max(0, Math.min(1, msg.y));
        v.wx = msg.wx === undefined ? (v.x-.5)*21 : msg.wx;
        v.wz = msg.wz === undefined ? (v.y-.5)*32+1 : msg.wz;
        v.pose = 'stand';
        v.lastMove = now;
        if (msg.wx !== undefined) v.lastNav = now;
        relay(inst, v, { t: 'move', id: v.id, x: v.x, y: v.y, wx: v.wx, wz: v.wz });
        break;

      case 'act': {
        const valid = ['greet','bow','stand','beads','incense','bell','release','wish','muyu','turnbead'];
        if (!valid.includes(msg.a)) return;
        if (msg.a === 'bow') v.pose = 'bow';
        else if (msg.a === 'stand') v.pose = 'stand';
        else if (msg.a === 'beads') v.pose = 'beads';

        let to = undefined;
        if (msg.a === 'incense' && msg.to && inst[msg.to] && inst[msg.to].id !== v.id) {
          to = msg.to;
        }

        const actMsg = { t: 'act', id: v.id, a: msg.a };
        if (to !== undefined) actMsg.to = to;

        // wish: 预设短句索引 0..15，越界/非整数整条丢弃
        if (msg.a === 'wish') {
          if (!Number.isInteger(msg.n) || msg.n < 0 || msg.n > 15) return;
          actMsg.n = msg.n;
        }
        // incense: 可选灯色索引 0..11（6-11 为解锁扩展色），非法值不透传（动作本身仍有效）
        if (msg.a === 'incense' && Number.isInteger(msg.c) && msg.c >= 0 && msg.c <= 11) {
          actMsg.c = msg.c;
        }

        relay(inst, v, actMsg);

        if (msg.a === 'incense') {
          lampLog.push({ t: Date.now(), c: actMsg.c || 0 });
          pruneLamps();
        }
        if (msg.a === 'incense' || msg.a === 'bell' || msg.a === 'turnbead') {
          countMerit(v, rs2, ws._room);
        }
        bumpFeat(msg.a);
        break;
      }

      case 'bead':
        countMerit(v, rs2, ws._room);
        bumpFeat('bead');
        break;

      // 共创作画：每次连接限 1 笔，坐标与颜色越界整条丢弃，全房间广播
      case 'paint': {
        if (v.painted) return;
        if (!Number.isInteger(msg.x) || !Number.isInteger(msg.y) || !Number.isInteger(msg.c)) return;
        if (msg.x < 0 || msg.x >= WALL_W || msg.y < 0 || msg.y >= WALL_H || msg.c < 1 || msg.c >= WALL_COLORS) return;
        v.painted = true;
        bumpFeat('paint');
        wall[msg.y * WALL_W + msg.x] = msg.c;
        const pmsg = JSON.stringify({ t: 'paint', x: msg.x, y: msg.y, c: msg.c });
        wss.clients.forEach(cws => { if (cws.readyState === 1) cws.send(pmsg); });
        let painted = 0;
        for (let i = 0; i < wall.length; i++) if (wall[i] > 0) painted++;
        if (WALL_MILES.indexOf(painted) >= 0) {
          const mmsg = JSON.stringify({ t: 'wallmile', n: painted });
          wss.clients.forEach(cws => { if (cws.readyState === 1) cws.send(mmsg); });
        }
        break;
      }

      // 改名：1-12 字符，禁控制符与尖括号引号（纯赞助模式，改名免费开放）
      case 'rename': {
        if (typeof msg.n !== 'string') return;
        const name = msg.n.trim().slice(0, 12);
        if (name.length < 1) return;
        if (/[<>&"'\\\u0000-\u001f]/.test(name)) return;
        v.name = name;
        relay(inst, v, { t: 'rename', id: v.id, n: name });
        ws.send(JSON.stringify({ t: 'renamed', n: name }));
        break;
      }

      case 'ping':
        ws.send(JSON.stringify({ t: 'pong' }));
        break;
    }
  });

  ws.on('close', () => {
    const v = ws._visitor;
    const roomId2 = ws._room;
    const instNum2 = ws._inst;
    if (!v || !roomId2) return;

    const rs3 = state[roomId2];
    const inst2 = rs3.instances[instNum2];
    if (!inst2) return;

    delete inst2[v.id];

    const leaveMsg = JSON.stringify({ t: 'leave', id: v.id });
    for (const other of Object.values(inst2)) {
      if (other.ws && other.ws.readyState === 1) other.ws.send(leaveMsg);
    }

    if (Object.keys(inst2).length === 0) {
      delete rs3.instances[instNum2];
    }
  });

  ws.on('pong', () => { ws._alive = true; });
});

// ── Protocol ping every 30s, terminate missed pong ─────────────
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws._alive === false) {
      ws.terminate();
      return;
    }
    ws._alive = false;
    ws.ping();
  });
}, 30000);

// ── Room-wide chime at CHIME_TIMES (server clock, fire once per key) ──
const chimeFired = {};
setInterval(() => {
  const d = new Date();
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  if (CHIME_TIMES_SRV.indexOf(hm) < 0) return;
  const key = d.toDateString() + ' ' + hm;
  if (chimeFired[key]) return;
  chimeFired[key] = true;
  const msg = JSON.stringify({ t: 'chime' });
  wss.clients.forEach((ws) => { if (ws.readyState === 1) ws.send(msg); });
}, 10000).unref();

// ── Start ──────────────────────────────────────────────────────
Promise.all([import('./public/nav.mjs'),import('./cf/src/visits-core.js')]).then(([nav,metrics]) => {
  visitMetrics=metrics;
  movementNav = nav;
  server.listen(PORT, () => { console.log('listening on ' + PORT); });
}).catch(err => { console.error('navigation layout failed to load', err); process.exitCode = 1; });
