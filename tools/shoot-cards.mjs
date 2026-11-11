/**
 * 生成「带文字」的产品封面与配图（6 张，1280×720）
 * 用法：node temple/tools/shoot-cards.mjs
 * 产物：temple/public/covers/card-00-cover.png … card-05-not.png
 *
 * 依赖：temple/public/cover-1280x720.png（纯场景底图，由 make-cover.sh 生成）
 * 流程：一个 headless Chrome → 逐张打开 tools/cover.html?card=xxx → 2560×1440 截图 → sips 缩回 1280×720
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(HERE, '..', 'package.json'));
const WebSocket = require('ws');

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE = path.join(HERE, '..', 'public', 'cover-1280x720.png');
const HTML = pathToFileURL(path.join(HERE, 'cover.html')).href;
const OUTDIR = process.argv[2] || path.join(HERE, '..', 'public', 'covers');
const RAW_DIR = '/tmp/stillroom-cards';
const PORT = 9932;
const PROFILE = '/tmp/stillroom-cards-profile';
const W = 1280, H = 720, DSF = 2;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const CARDS = [
  ['cover', 'card-00-cover'],
  ['p1', 'card-01-areas'],
  ['p2', 'card-02-together'],
  ['p3', 'card-03-time'],
  ['p4', 'card-04-anyone'],
  ['p5', 'card-05-not']
];

if (!fs.existsSync(BASE)) {
  console.error('[x] 缺少底图：' + BASE);
  console.error('    先跑一次 make-cover.sh 生成纯场景截图，再来做带文字的图。');
  process.exit(1);
}
if (!fs.existsSync(CHROME)) {
  console.error('[x] 找不到 Chrome：' + CHROME + '（可用 CHROME_PATH 指定）');
  process.exit(1);
}

fs.rmSync(RAW_DIR, { recursive: true, force: true });
fs.mkdirSync(RAW_DIR, { recursive: true });
fs.mkdirSync(OUTDIR, { recursive: true });
fs.rmSync(PROFILE, { recursive: true, force: true });

const proc = spawn(CHROME, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-background-networking', '--hide-scrollbars',
  '--allow-file-access-from-files', '--force-color-profile=srgb',
  `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${PORT}`,
  `--window-size=${W},${H}`, '--force-device-scale-factor=1',
  'about:blank'
], { stdio: 'ignore' });

const cleanup = () => { try { proc.kill('SIGKILL'); } catch {} };
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });

async function connect() {
  let page = null;
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      page = list.find(t => t.type === 'page');
      if (page) break;
    } catch {}
    await sleep(250);
  }
  if (!page) throw new Error('CDP 未就绪');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  let id = 0; const pending = new Map();
  ws.on('message', buf => {
    const m = JSON.parse(buf.toString());
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const cmd = (method, params = {}) => new Promise(res => {
    const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params }));
  });
  await cmd('Page.enable'); await cmd('Runtime.enable');
  return { cmd };
}

const ev = async (cdp, expr) => {
  const m = await cdp.cmd('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (m.result && m.result.exceptionDetails) return { __err: m.result.exceptionDetails.text };
  return m.result && m.result.result ? m.result.result.value : null;
};

const cdp = await connect();
await cdp.cmd('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: DSF, mobile: false });

const made = [];
for (const [key, name] of CARDS) {
  await cdp.cmd('Page.navigate', { url: `${HTML}?card=${key}` });
  let ok = false;
  for (let i = 0; i < 50; i++) {
    const st = await ev(cdp, `(document.readyState==='complete' && [...document.images].every(i=>i.complete && i.naturalWidth>0)) ? 'ok' : 'no'`);
    if (st === 'ok') { ok = true; break; }
    await sleep(200);
  }
  await ev(cdp, `document.fonts.ready.then(()=>'fonts')`);
  await sleep(ok ? 400 : 1200);

  const shot = await cdp.cmd('Page.captureScreenshot', { format: 'png' });
  if (!shot.result || !shot.result.data) { console.error('[x] 截图失败：' + key); continue; }
  const raw = path.join(RAW_DIR, key + '.png');
  fs.writeFileSync(raw, Buffer.from(shot.result.data, 'base64'));
  const out = path.join(OUTDIR, name + '.png');
  spawnSync('sips', ['-z', String(H), String(W), raw, '--out', out], { stdio: 'ignore' });
  if (fs.existsSync(out)) {
    const b = fs.readFileSync(out);
    made.push(`${name}.png  ${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`);
    console.log('  ✓ ' + name + '.png');
  } else {
    console.error('  [x] sips 缩放失败：' + name);
  }
}

cleanup();
console.log('\n目录：' + OUTDIR);
made.forEach(l => console.log('  ' + l));
process.exit(made.length === CARDS.length ? 0 : 2);
