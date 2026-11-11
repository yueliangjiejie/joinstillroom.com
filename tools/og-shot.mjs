/**
 * 真实场景截图（用于产品封面 / og 图 / 详情图集）
 * 用法：node tools/og-shot.mjs <输出png> [url] [宽] [高] [dpr]
 * 例：  node tools/og-shot.mjs /tmp/cover.png http://127.0.0.1:8091/?lang=zh 1280 720 2
 *
 * 做四件事：点「进入」→ 隐藏全部 HTML UI → 隐藏 3D 名字牌 → 截图。
 * dpr=2 时输出 2 倍像素（2560×1440），再由 make-cover.sh 用 sips 缩回 1280×720，等效超采样。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(HERE, '..', 'package.json'));
const WebSocket = require('ws');

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = process.argv[2] || path.join(HERE, '..', 'public', 'cover-1280x720.png');
const TARGET = process.argv[3] || 'http://127.0.0.1:8091/?lang=zh';
const W = Number(process.argv[4] || 1280);
const H = Number(process.argv[5] || 720);
const DSF = Number(process.argv[6] || 2);
const PORT = 9931;
const PROFILE = '/tmp/stillroom-shot-profile';
const sleep = ms => new Promise(r => setTimeout(r, ms));

if (!fs.existsSync(CHROME)) {
  console.error('[x] 找不到 Chrome：' + CHROME);
  console.error('    可用 CHROME_PATH=/path/to/Chrome 指定');
  process.exit(1);
}

fs.rmSync(PROFILE, { recursive: true, force: true });
const proc = spawn(CHROME, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-background-networking',
  '--no-proxy-server', '--hide-scrollbars', '--mute-audio',
  '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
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
  if (!page) throw new Error('CDP 未就绪（Chrome 没起来）');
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
  return { cmd, ws };
}

const ev = async (cdp, expr) => {
  const m = await cdp.cmd('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (m.result && m.result.exceptionDetails) return { __err: m.result.exceptionDetails.text };
  return m.result && m.result.result ? m.result.result.value : null;
};

const cdp = await connect();
await cdp.cmd('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: DSF, mobile: false });
await cdp.cmd('Page.navigate', { url: TARGET });

// 等 3D 场景就绪（首次加载资源较慢）；超时也继续，避免白等
let ready = false;
for (let i = 0; i < 40; i++) {
  const st = await ev(cdp, `(typeof window.__stillroom==='object' && window.__stillroom && window.__stillroom.sceneObjects>50) ? 'ok' : 'no'`);
  if (st === 'ok') { ready = true; break; }
  await sleep(500);
}
console.log('scene ready:', ready);
await sleep(1200);

// 点「进入」（开场卡由 JS 生成，按 id 或按钮文字找）
const entered = await ev(cdp, `(()=>{
  const byId = document.getElementById('btn-enter');
  if (byId) { byId.click(); return 'btn-enter'; }
  const list = [...document.querySelectorAll('button,[role="button"],.btn,a')];
  const hit = list.find(b => /进入|进来|开始|入内|进去|Enter|들어/i.test((b.textContent||'').trim()));
  if (hit) { hit.click(); return 'text:' + (hit.textContent||'').trim(); }
  return 'none';
})()`);
console.log('enter:', entered);
await sleep(1800);

// 只留 #scene（body 直接子元素里的 canvas），其余 HTML UI 全部隐藏；再关掉 3D 名字牌
const hide = await ev(cdp, `(()=>{
  let html = 0;
  [...document.body.children].forEach(el => {
    if (el.id === 'scene') return;
    el.style.setProperty('display','none','important');
    html++;
  });
  const sc = window.__stillroom && window.__stillroom.sceneRef;
  let labels = 0;
  if (sc) sc.traverse(o => { if (o.userData && o.userData.label) { o.userData.label.visible = false; labels++; } });
  const cv = document.getElementById('scene');
  const box = cv ? cv.getBoundingClientRect() : null;
  return 'hidden:' + html + ' labels:' + labels + ' canvas:' + (box ? Math.round(box.width) + 'x' + Math.round(box.height) : 'missing');
})()`);
console.log('hide:', hide);
await sleep(3500);

const shot = await cdp.cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
if (!shot.result || !shot.result.data) {
  console.error('[x] 截图失败', JSON.stringify(shot).slice(0, 300));
  process.exit(2);
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
const buf = fs.readFileSync(OUT);
console.log('written', OUT, buf.length, 'bytes,', buf.readUInt32BE(16) + 'x' + buf.readUInt32BE(20));
cleanup();
process.exit(0);
