'use strict';

const { spawn } = require('child_process');
const WebSocket = require('ws');
const http = require('http');
const path = require('path');
const fs = require('fs');

let totalChecks = 0;
let passedChecks = 0;

function check(name, condition) {
  totalChecks++;
  if (condition) {
    passedChecks++;
    console.log('  PASS: ' + name);
  } else {
    console.log('  FAIL: ' + name);
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function getFreePort() {
  return new Promise((resolve) => {
    const srv = require('net').createServer();
    srv.listen(0, () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function wsConnect(port, room, inst) {
  return new Promise((resolve, reject) => {
    let url = 'ws://localhost:' + port + '/ws';
    const params = [];
    if (room) params.push('room=' + room);
    if (inst !== undefined) params.push('inst=' + inst);
    if (params.length) url += '?' + params.join('&');
    const ws = new WebSocket(url);
    // The upgrade and welcome frame can arrive in one network read.
    ws.captureWelcome = data => { ws.earlyWelcome = data; };
    ws.once('message', ws.captureWelcome);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
    setTimeout(() => reject(new Error('timeout')), 5000);
  });
}

function wsMessage(ws, timeout) {
  if (ws.captureWelcome) {
    ws.off('message', ws.captureWelcome);
    delete ws.captureWelcome;
    if (ws.earlyWelcome) {
      const message = JSON.parse(ws.earlyWelcome.toString());
      delete ws.earlyWelcome;
      return Promise.resolve(message);
    }
  }
  return new Promise((resolve, reject) => {
    const handler = (data) => {
      ws.off('message', handler);
      try { resolve(JSON.parse(data.toString())); }
      catch { resolve(null); }
    };
    ws.on('message', handler);
    setTimeout(() => {
      ws.off('message', handler);
      reject(new Error('timeout'));
    }, timeout || 8000);
  });
}

// 等到指定类型的消息，跳过其它广播（paint 每笔都会广播，先于 wallmile 到达）
function wsWaitType(ws, type, timeout) {
  return new Promise((resolve, reject) => {
    const handler = (data) => {
      let m = null;
      try { m = JSON.parse(data.toString()); } catch { return; }
      if (!m || m.t !== type) return;
      ws.off('message', handler);
      resolve(m);
    };
    ws.on('message', handler);
    setTimeout(() => {
      ws.off('message', handler);
      reject(new Error('timeout waiting for ' + type));
    }, timeout || 8000);
  });
}

function wsClose(ws) {
  return new Promise((resolve) => {
    if (ws.readyState === 3) { resolve(); return; }
    ws.on('close', () => resolve());
    ws.close();
  });
}

function httpGet(port, urlPath, headers) {
  return new Promise((resolve, reject) => {
    http.get({ host: 'localhost', port: port, path: urlPath, headers: headers || {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks)
        });
      });
    }).on('error', reject);
  });
}

async function waitForListening(port) {
  for (let i = 0; i < 50; i++) {
    try {
      await httpGet(port, '/');
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error('server did not start');
}

async function main() {
  // ── Server 1: CAP=3 MAXI=8 ──────────────────────────────
  const port1 = await getFreePort();
  const srv1 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
    env: { ...process.env, CAP: '3', MAXI: '8', PORT: String(port1), COUNT_CAP: '3', WALL_MILES: '3' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  srv1.stdout.on('data', (d) => process.stdout.write('[srv1] ' + d));
  srv1.stderr.on('data', (d) => process.stderr.write('[srv1-err] ' + d));

  await waitForListening(port1);
  console.log('Server 1 started on port ' + port1);

  try {
    // A and B join lotus instance 0
    console.log('\n--- A and B join lotus inst 0 ---');
    const A = await wsConnect(port1, 'lotus', 0);
    const welcomeA = await wsMessage(A);
    check('A welcome type', welcomeA.t === 'welcome');
    check('A welcome room lotus', welcomeA.room === 'lotus');
    check('A welcome inst 0', welcomeA.inst === 0);
    check('A welcome cap 3', welcomeA.cap === 3);
    check('A welcome self has id', welcomeA.self && welcomeA.self.id && welcomeA.self.id.startsWith('v'));
    check('A welcome peers empty', Array.isArray(welcomeA.peers) && welcomeA.peers.length === 0);

    const joiningB = wsWaitType(A, 'join');
    const B = await wsConnect(port1, 'lotus', 0);
    const welcomeB = await wsMessage(B);
    check('B welcome type', welcomeB.t === 'welcome');
    check('B welcome has peers', welcomeB.peers && welcomeB.peers.length === 1);
    check('B welcome peer is A', welcomeB.peers[0].id === welcomeA.self.id);

    // A gets join for B
    const joinB = await joiningB;
    check('A gets join', joinB.t === 'join');
    check('A join peer is B', joinB.peer && joinB.peer.id === welcomeB.self.id);

    // names differ and match two words and two digits
    const nameA = welcomeA.self.name;
    const nameB = welcomeB.self.name;
    check('names differ', nameA !== nameB);
    check('name A matches pattern', /^\w+ \w+ \d{2}$/.test(nameA));
    check('name B matches pattern', /^\w+ \w+ \d{2}$/.test(nameB));

    // 同一房间的并发请求由服务端分配蒲团，释放后可再次使用。
    const seatAWait = wsMessage(A), seatBWait = wsMessage(B);
    A.send(JSON.stringify({ t: 'seat' })); B.send(JSON.stringify({ t: 'seat' }));
    const [seatA, seatB] = await Promise.all([seatAWait, seatBWait]);
    check('hall seats assigned atomically', seatA.t === 'seat' && seatB.t === 'seat' && seatA.seat >= 0 && seatB.seat >= 0 && seatA.seat !== seatB.seat);
    A.send(JSON.stringify({ t: 'seat', release: true }));
    const seatAgainWait = wsMessage(A); A.send(JSON.stringify({ t: 'seat' }));
    const seatAgain = await seatAgainWait;
    check('released hall seat can be reused', seatAgain.t === 'seat' && seatAgain.seat === seatA.seat);
    A.send(JSON.stringify({ t: 'seat', release: true })); B.send(JSON.stringify({ t: 'seat', release: true }));

    // A act greet reaches B
    console.log('\n--- act greet ---');
    A.send(JSON.stringify({ t: 'act', a: 'greet' }));
    const greetB = await wsMessage(B);
    check('B gets greet', greetB.t === 'act' && greetB.a === 'greet' && greetB.id === welcomeA.self.id);

    // A act release with extra text field reaches B with no text
    console.log('\n--- act release with text ---');
    A.send(JSON.stringify({ t: 'act', a: 'release', text: 'secret' }));
    const releaseB = await wsMessage(B);
    check('B gets release', releaseB.t === 'act' && releaseB.a === 'release');
    check('release has no text field', releaseB.text === undefined);

    // A act incense to B keeps to and color index
    console.log('\n--- act incense ---');
    const firstMerit=wsWaitType(B,'merit');
    A.send(JSON.stringify({ t: 'act', a: 'incense', to: welcomeB.self.id, c: 2 }));
    const incenseB = await wsMessage(B);
    check('B gets incense', incenseB.t === 'act' && incenseB.a === 'incense');
    check('incense keeps to', incenseB.to === welcomeB.self.id);
    check('incense keeps c', incenseB.c === 2);
    // merit should be 1 from incense
    const meritB = await firstMerit;
    check('merit is 1 from incense', meritB.t === 'merit' && meritB.merit === 1);

    // A act wish n=2 reaches B with n; wish never changes merit
    console.log('\n--- act wish ---');
    A.send(JSON.stringify({ t: 'act', a: 'wish', n: 2 }));
    const wishB = await wsMessage(B);
    check('B gets wish with n', wishB.t === 'act' && wishB.a === 'wish' && wishB.n === 2);
    // A act wish with out-of-range n is dropped entirely; a following greet proves B responsive
    A.send(JSON.stringify({ t: 'act', a: 'wish', n: 99 }));
    A.send(JSON.stringify({ t: 'act', a: 'greet' }));
    const greet2B = await wsMessage(B);
    check('wish n out of range dropped', greet2B.t === 'act' && greet2B.a === 'greet');

    // A act shout never reaches B
    console.log('\n--- act shout (invalid) ---');
    A.send(JSON.stringify({ t: 'act', a: 'shout' }));
    // A chat frame never reaches B
    A.send(JSON.stringify({ t: 'chat', text: 'hello' }));
    // Instead send a valid bead to B and check it arrives (proving B is still responsive)
    await sleep(200);
    // Send bead from A
    A.send(JSON.stringify({ t: 'bead' }));
    const meritB2 = await wsMessage(B, 3000);
    // The merit message might come from the bead
    check('bead makes merit 2', meritB2.t === 'merit' && meritB2.merit === 2);

    // incense with a non-integer c still relays the act but without c
    console.log('\n--- act incense bad c ---');
    const thirdMerit=wsWaitType(B,'merit');
    A.send(JSON.stringify({ t: 'act', a: 'incense', c: 'x' }));
    const incenseBadB = await wsMessage(B, 3000);
    check('bad c dropped from incense', incenseBadB.t === 'act' && incenseBadB.a === 'incense' && incenseBadB.c === undefined);
    const meritB3 = await thirdMerit;
    check('merit is 3 after incense', meritB3.t === 'merit' && meritB3.merit === 3);

    // counting cap (COUNT_CAP=3): A already used 3 counting events; bead over cap is silent
    console.log('\n--- counting cap ---');
    A.send(JSON.stringify({ t: 'bead' }));
    // 超限后：1500ms 内不应有 merit 广播（类型等待超时即证明）
    let beadMerit = false;
    try { await wsWaitType(B, 'merit', 1500); beadMerit = true; } catch {}
    check('bead over cap adds no merit', beadMerit === false);
    // incense over cap: act still relayed, but no merit broadcast follows
    A.send(JSON.stringify({ t: 'act', a: 'incense' }));
    const capActB = await wsWaitType(B, 'act', 3000);
    check('incense over cap still relayed', capActB.t === 'act' && capActB.a === 'incense' && capActB.c === undefined);
    // 同样确认无 merit 跟随
    let capMerit = false;
    try { await wsWaitType(B, 'merit', 1500); capMerit = true; } catch {}
    check('no merit after capped incense', capMerit === false);

    // rename: 免费开放（纯赞助模式），格式校验仍生效
    console.log('\n--- rename (free) ---');
    A.send(JSON.stringify({ t: 'rename', n: '行脚僧' }));
    const renamedAck = await wsMessage(A, 3000);
    check('rename ack for self', renamedAck.t === 'renamed' && renamedAck.n === '行脚僧');
    const renameBP = wsMessage(B, 3000);
    A.send(JSON.stringify({ t: 'rename', n: '云水客' }));
    const renamedAck2 = await wsMessage(A, 3000);
    check('second rename ack', renamedAck2.t === 'renamed' && renamedAck2.n === '云水客');
    const renameB = await renameBP;
    check('rename relayed to peer', renameB.t === 'rename' && renameB.n === '云水客' && renameB.id === welcomeA.self.id);
    A.send(JSON.stringify({ t: 'rename', n: 'bad<script>' }));
    A.send(JSON.stringify({ t: 'act', a: 'greet' }));
    const badRenameB = await wsMessage(B, 3000);
    check('rename invalid chars dropped', badRenameB.t === 'act' && badRenameB.a === 'greet');
    // paint wall: valid paint echoes to all; invalid dropped; one-per-connection limit
    console.log('\n--- paint wall ---');
    A.send(JSON.stringify({ t: 'paint', x: 3, y: 2, c: 5 }));
    const paintB = await wsMessage(B, 3000);
    check('B gets paint', paintB.t === 'paint' && paintB.x === 3 && paintB.y === 2 && paintB.c === 5);
    A.send(JSON.stringify({ t: 'paint', x: 99, y: 0, c: 1 }));
    A.send(JSON.stringify({ t: 'act', a: 'greet' }));
    const greet3B = await wsMessage(B, 3000);
    check('paint invalid coords dropped', greet3B.t === 'act' && greet3B.a === 'greet');
    A.send(JSON.stringify({ t: 'paint', x: 4, y: 2, c: 6 }));
    A.send(JSON.stringify({ t: 'act', a: 'greet' }));
    const greet4B = await wsMessage(B, 3000);
    check('second paint from same conn dropped', greet4B.t === 'act' && greet4B.a === 'greet');

    // move to x 5 reaches B as x 1
    console.log('\n--- move clamp ---');
    const firstStep = { wx: welcomeA.self.wx, wz: welcomeA.self.wz + .55 };
    A.send(JSON.stringify({ t: 'move', x: welcomeA.self.x, y: welcomeA.self.y, ...firstStep }));
    const firstRelay = await wsMessage(B, 3000);
    check('first world step uses elapsed time from join', firstRelay.t === 'move' && firstRelay.wz === firstStep.wz);
    await sleep(130);
    A.send(JSON.stringify({ t: 'move', x: 5, y: 0.5 }));
    const moveB = await wsMessage(B, 3000);
    check('B gets move', moveB.t === 'move');
    check('move x clamped to 1', moveB.x === 1);
    await sleep(130);
    A.send(JSON.stringify({ t: 'move', x: 10.3 / 21 + 0.5, y: 0.5, wx: 10.3, wz: 1 }));
    const worldMoveB = await wsMessage(B, 3000);
    check('valid world step reaches peer', worldMoveB.t === 'move' && worldMoveB.wx === 10.3 && worldMoveB.wz === 1);
    await sleep(130);
    A.send(JSON.stringify({ t: 'move', x: 0.2, y: 0.4, wx: -61.5, wz: 10 }));
    A.send(JSON.stringify({ t: 'act', a: 'greet' }));
    const afterTeleport = await wsMessage(B, 3000);
    check('world teleport dropped', afterTeleport.t === 'act' && afterTeleport.a === 'greet');
    await sleep(130);
    A.send(JSON.stringify({ t: 'move', x: 0.2, y: 0.4, wx: 999, wz: 10 }));
    A.send(JSON.stringify({ t: 'act', a: 'greet' }));
    const afterBadWorld = await wsMessage(B, 3000);
    check('out of bounds world move dropped', afterBadWorld.t === 'act' && afterBadWorld.a === 'greet');

    // C joins instance 0
    console.log('\n--- C joins inst 0 ---');
    const C = await wsConnect(port1, 'lotus', 0);
    const welcomeC = await wsMessage(C);
    check('C welcome inst 0', welcomeC.inst === 0);
    check('C welcome peers has 2', welcomeC.peers && welcomeC.peers.length === 2);
    check('late join sees world position', welcomeC.peers.some(p => p.id === welcomeA.self.id && p.wx === 10.3 && p.wz === 1));

    // D joins instance 1 (inst 0 is full with CAP=3)
    console.log('\n--- D joins inst 1 ---');
    const D = await wsConnect(port1, 'lotus');
    const welcomeD = await wsMessage(D);
    check('D welcome inst 1', welcomeD.inst === 1);
    check('D welcome no peers', welcomeD.peers && welcomeD.peers.length === 0);

    // wall milestone: WALL_MILES=3 here; A painted earlier (1), C paints (2), D paints (3) -> broadcast
    console.log('\n--- wall milestone ---');
    C.send(JSON.stringify({ t: 'paint', x: 2, y: 3, c: 4 }));
    await sleep(300);
    const mileP = wsWaitType(A, 'wallmile', 3000);
    D.send(JSON.stringify({ t: 'paint', x: 5, y: 3, c: 7 }));
    const mile = await mileP;
    check('wall milestone broadcast at 3', mile.t === 'wallmile' && mile.n === 3);
    try { await wsMessage(B, 1000); } catch {} /* 排掉 B 的里程碑消息，避免影响后续断言 */

    // E joins instance 1
    console.log('\n--- E joins inst 1 ---');
    const E = await wsConnect(port1, 'lotus');
    const welcomeE = await wsMessage(E);
    check('E welcome inst 1', welcomeE.inst === 1);

    // /api/rooms shows lotus instance 0 count 3 and instance 1 count 2
    console.log('\n--- /api/rooms ---');
    const roomsResp = await httpGet(port1, '/api/rooms');
    check('/api/rooms status 200', roomsResp.status === 200);
    check('/api/rooms cache-control', roomsResp.headers['cache-control'] === 'no-store');
    const roomsData = JSON.parse(roomsResp.body.toString());
    const lotusRoom = roomsData.find(r => r.id === 'lotus');
    check('lotus has 2 instances', lotusRoom && lotusRoom.instances.length === 2);
    const inst0 = lotusRoom.instances.find(i => i.inst === 0);
    const inst1 = lotusRoom.instances.find(i => i.inst === 1);
    check('inst 0 count 3', inst0 && inst0.count === 3);
    check('inst 1 count 2', inst1 && inst1.count === 2);

    // lamps API reflects earlier incense acts (24h field)
    console.log('\n--- /api/lamps ---');
    const lampsResp = await httpGet(port1, '/api/lamps');
    check('/api/lamps status 200', lampsResp.status === 200);
    const lampsData = JSON.parse(lampsResp.body.toString());
    check('lamps count >= 3 from incense acts', lampsData.count >= 3 && Array.isArray(lampsData.recent));

    // wall API reflects painted cell
    console.log('\n--- /api/wall ---');
    const wallResp = await httpGet(port1, '/api/wall');
    check('/api/wall status 200', wallResp.status === 200);
    const wallData = JSON.parse(wallResp.body.toString());
    check('wall cells hold painted value', wallData.w === 24 && wallData.h === 16 && wallData.cells.length === 384 && wallData.cells[2 * 24 + 3] === 5);

    // B leaves and A gets leave
    console.log('\n--- B leaves ---');
    const leavingB = wsWaitType(A, 'leave', 3000);
    await wsClose(B);
    const leaveA = await leavingB;
    check('A gets leave for B', leaveA.t === 'leave' && leaveA.id === welcomeB.self.id);

    // C leaves, inst 0 has 1, inst 1 has 2, F joins inst 1
    console.log('\n--- C leaves, F joins ---');
    await wsClose(C);
    // Wait a bit for leave to propagate
    // A might get leave for C
    try { await wsMessage(A, 1000); } catch {}

    const F = await wsConnect(port1, 'lotus');
    const welcomeF = await wsMessage(F);
    check('F joins inst 1 (most visitors)', welcomeF.inst === 1);

    // D and E leave, both instances have 1, G joins inst 0 by tie rule
    console.log('\n--- D and E leave, G joins ---');
    await wsClose(D);
    await wsClose(E);
    // D and E leaving might trigger messages to F
    try { await wsMessage(F, 500); } catch {}
    try { await wsMessage(F, 500); } catch {}

    const G = await wsConnect(port1, 'lotus');
    const welcomeG = await wsMessage(G);
    check('G joins inst 0 (tie rule)', welcomeG.inst === 0);

    // no room param joins lotus
    console.log('\n--- no room param ---');
    const H = await wsConnect(port1, null, undefined);
    const welcomeH = await wsMessage(H);
    check('no room param joins lotus', welcomeH.room === 'lotus');
    await wsClose(H);

    // room nope closes 4004
    console.log('\n--- unknown room ---');
    const nopeWs = await wsConnect(port1, 'nope', undefined).catch(() => null);
    if (nopeWs) {
      const closePromise = new Promise((resolve) => {
        nopeWs.on('close', (code) => resolve(code));
      });
      // Might already be closing
      if (nopeWs.readyState === 3) {
        // Already closed, check if we got a close event
      }
      try {
        const closeCode = await Promise.race([
          closePromise,
          sleep(2000).then(() => -1)
        ]);
        check('room nope closes 4004', closeCode === 4004);
      } catch {
        check('room nope closes 4004', false);
      }
    } else {
      check('room nope closes 4004', true); // Connection rejected
    }

    // Clean up remaining connections
    await wsClose(A);
    await wsClose(F);
    await wsClose(G);

    // ── Server 2: CAP=1 MAXI=1 ─────────────────────────────
    console.log('\n--- Server 2: CAP=1 MAXI=1 ---');
    const port2 = await getFreePort();
    const srv2 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      // 显式固定统计域名：断言不能受调用方 shell 里 ANALYTICS_DOMAIN 的影响
      env: { ...process.env, CAP: '1', MAXI: '1', PORT: String(port2), ANALYTICS_DOMAIN: 'joinstillroom.com' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    srv2.stdout.on('data', (d) => process.stdout.write('[srv2] ' + d));
    srv2.stderr.on('data', (d) => process.stderr.write('[srv2-err] ' + d));

    await waitForListening(port2);

    const X = await wsConnect(port2, 'lotus', 0);
    const welcomeX = await wsMessage(X);
    check('X joins inst 0', welcomeX.inst === 0);

    // Second client should get full and 4009
    let gotFull = false;
    let gotClose4009 = false;
    try {
      const Y = new WebSocket('ws://localhost:' + port2 + '/ws?room=lotus');
      await new Promise((resolve) => {
        Y.on('message', (data) => {
          try {
            const msg = JSON.parse(data.toString());
            if (msg.t === 'full') gotFull = true;
          } catch {}
        });
        Y.on('close', (code) => {
          if (code === 4009) gotClose4009 = true;
          resolve();
        });
        Y.on('open', () => {});
        Y.on('error', () => resolve());
        setTimeout(resolve, 5000);
      });
    } catch {}

    check('second client gets full message', gotFull);
    check('second client closes 4009', gotClose4009);

    // ── HTTP checks ─────────────────────────────────────────
    console.log('\n--- HTTP checks ---');
    const homeResp = await httpGet(port2, '/');
    check('GET / is 200', homeResp.status === 200);
    check('GET / is html', homeResp.headers['content-type'] && homeResp.headers['content-type'].indexOf('text/html') >= 0);
    const navResp = await httpGet(port2, '/nav.mjs');
    check('shared navigation module served', navResp.status === 200 && /javascript/.test(navResp.headers['content-type']) && navResp.body.includes(Buffer.from('groundPath')));
    const homeBody = homeResp.body.toString();
    // no-store（v41）：注入页每请求现算语言/hreflang/canonical；no-cache 曾让
    // /guide 的资产层原始响应进边缘缓存并遮住 Worker 注入结果
    check('home is no-store', homeResp.headers['cache-control'] === 'no-store');
    check('home has canonical with host', homeBody.indexOf('rel="canonical"') >= 0 && homeBody.indexOf('http://localhost:' + port2 + '/') >= 0);
    check('home has JSON-LD', homeBody.indexOf('application/ld+json') >= 0 && homeBody.indexOf('WebApplication') >= 0);
    check('home has noscript fallback', homeBody.indexOf('<noscript>') >= 0);
    check('home has support panel', homeBody.indexOf('panel-support') >= 0 && homeBody.indexOf('__AFDIAN_URL__') < 0);

    const ogResp = await httpGet(port2, '/og.png');
    check('GET /og.png is 200', ogResp.status === 200);
    check('GET /og.png is image/png', ogResp.headers['content-type'] === 'image/png');
    check('og.png starts with PNG signature', ogResp.body[0] === 0x89 && ogResp.body[1] === 0x50 && ogResp.body[2] === 0x4E && ogResp.body[3] === 0x47);

    const swResp = await httpGet(port2, '/sw.js');
    check('GET /sw.js is 200', swResp.status === 200);
    check('sw.js is javascript no-cache', swResp.headers['content-type'] && swResp.headers['content-type'].indexOf('javascript') >= 0 && swResp.headers['cache-control'] === 'no-cache');

    const manifestResp = await httpGet(port2, '/manifest.webmanifest');
    const staticManifest = fs.readFileSync(path.join(__dirname, 'public/manifest.webmanifest'), 'utf8');
    check('node and worker manifests agree', manifestResp.status === 200 &&
      JSON.stringify(JSON.parse(manifestResp.body)) === JSON.stringify(JSON.parse(staticManifest)));

    const missingResp = await httpGet(port2, '/missing');
    check('GET /missing is 404', missingResp.status === 404);

    // SEO routes
    console.log('\n--- SEO routes ---');
    const robotsResp = await httpGet(port2, '/robots.txt');
    check('robots.txt 200 plain with sitemap', robotsResp.status === 200 &&
      robotsResp.headers['content-type'].indexOf('text/plain') >= 0 &&
      robotsResp.body.toString().indexOf('Sitemap: http://localhost:' + port2 + '/sitemap.xml') >= 0);
    check('robots declares Content-Signal', robotsResp.body.toString().indexOf('Content-Signal: search=yes') >= 0);
    check('robots allows Googlebot explicitly', robotsResp.body.toString().indexOf('User-agent: Googlebot') >= 0);
    // 语言注入必须在每次请求时由 serveHtml 完成（injectPage 不得提前替换 __L_*__，
    // 否则爬虫看到的分享卡片永远退回中文，韩语主战场失效）。
    const koHome = await httpGet(port2, '/?lang=ko');
    const koBody = koHome.body.toString();
    check('ko share card injected server-side', koBody.indexOf('<title>고요한 방 · 정원에서 집중하는 온라인 스터디룸</title>') >= 0 && koBody.indexOf('__L_') < 0);
    const zhHome = await httpGet(port2, '/?lang=zh');
    check('zh share card injected server-side', zhHome.body.toString().indexOf('<title>方寸之间 · 东方庭院专注与线上自习室</title>') >= 0);
    const sitemapResp = await httpGet(port2, '/sitemap.xml');
    check('sitemap.xml 200 urlset', sitemapResp.status === 200 && sitemapResp.body.toString().indexOf('<urlset') >= 0 && sitemapResp.body.toString().indexOf('<loc>http://localhost:' + port2 + '/</loc>') >= 0);
    check('sitemap includes gallery', sitemapResp.body.toString().indexOf('<loc>http://localhost:' + port2 + '/gallery</loc>') >= 0);
    check('sitemap includes guide', sitemapResp.body.toString().indexOf('<loc>http://localhost:' + port2 + '/guide</loc>') >= 0);
    // 六种语言的顺序就是语言菜单的顺序（2026-11-26 用户确定）：简体中文 → 한국어 → Tiếng Việt → ไทย → English → 日本語。
    const CODES = ['zh', 'ko', 'vi', 'th', 'en', 'ja'];
    const MENU = '<option value="zh">简体中文</option><option value="ko">한국어</option><option value="vi">Tiếng Việt</option><option value="th">ไทย</option><option value="en">English</option><option value="ja">日本語</option>';
    const SITE = { zh: '方寸之间', en: 'Stillroom', ko: '고요한 방', vi: 'Stillroom', th: 'Stillroom', ja: 'Stillroom' };
    const LOCALE = { zh: 'zh_CN', en: 'en_US', ko: 'ko_KR', vi: 'vi_VN', th: 'th_TH', ja: 'ja_JP' };
    const locs = [...sitemapResp.body.toString().matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
    const localized = ['/', '/guide', '/focus'].flatMap(page =>
      CODES.filter(c => page !== '/focus' || c !== 'en').map(c => 'http://localhost:' + port2 + page + '?lang=' + c));
    check('sitemap lists home, guide and focus in menu language order',
      locs.filter(l => l.includes('?lang=')).join('\n') === localized.join('\n') &&
      new Set(locs).size === locs.length);
    // public/sitemap.xml 是资产层的兜底副本，里面列的地址必须都还在真正下发的那一份里。
    const staticLocs = [...fs.readFileSync(path.join(__dirname, 'public/sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replace('https://joinstillroom.com', 'http://localhost:' + port2));
    check('static sitemap only lists addresses the served sitemap also lists', staticLocs.length >= 10 && staticLocs.every(l => locs.includes(l)));
    for (const page of ['/pricing','/terms-of-use','/privacy']) {
      const resp = await httpGet(port2,page);
      const html = resp.body.toString();
      check(page+' public page with contact', resp.status===200 && html.includes('mailto:support@joinstillroom.com') && html.includes('https://joinstillroom.com'+page));
    }
    for (const page of ['/', '/quiet', '/focus', '/focus?lang=zh', '/study-room', '/muyu', '/guide', '/terms/winter-solstice']) {
      const html = (await httpGet(port2,page)).body.toString().replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
      check(page+' shows a direct customer contact', html.includes('href="mailto:support@joinstillroom.com">support@joinstillroom.com</a>'));
    }
    const galleryResp = await httpGet(port2, '/gallery');
    const galleryBody = galleryResp.body.toString();
    check('/gallery 200 wall & canonical', galleryResp.status === 200 && galleryBody.indexOf('id="wall"') >= 0 && galleryBody.indexOf('href="http://localhost:' + port2 + '/gallery"') >= 0);
    // 指南页按语言各给一个可收录的页面。以前几种语言堆在同一个地址上，搜索引擎只能把它当成中文页。
    const guideSource = fs.readFileSync(path.join(__dirname, 'public/guide.html'), 'utf8');
    check('guide source keeps six marked language blocks', CODES.every(code => guideSource.includes('<!--GUIDE:' + code + '-->') && guideSource.includes('<!--/GUIDE:' + code + '-->') && guideSource.includes('<!--FAQ:' + code + '-->')));
    const GUIDE = { zh: { section: 'zh', html: 'zh-CN', title: '方寸之间 · 使用指南', cta: '/?lang=zh', probe: '塔影坪的牌坊' },
                    en: { section: 'en', html: 'en', title: 'Stillroom · Garden and study guide', cta: '/?lang=en', probe: 'A quiet room in your browser' },
                    ko: { section: 'ko', html: 'ko', title: '고요한 방 · 온라인 사찰 이용 안내', cta: '/?lang=ko', probe: '브라우저에서 열리는 조용한 공간' },
                    vi: { section: 'vi', html: 'vi', title: 'Stillroom · Hướng dẫn sử dụng ngôi chùa trực tuyến', cta: '/?lang=vi', probe: 'Bảy nơi có thể dạo bước' },
                    th: { section: 'th', html: 'th', title: 'Stillroom · คู่มือการใช้วัดออนไลน์', cta: '/?lang=th', probe: 'เจ็ดที่ให้เดินเล่น' },
                    ja: { section: 'ja', html: 'ja', title: 'Stillroom · オンライン寺院の使い方', cta: '/?lang=ja', probe: '歩ける七つの場所' } };
    const GUIDE_LINK = { zh: '静坐指南', en: 'Sitting guide', ko: '명상 안내', vi: 'Hướng dẫn ngồi thiền', th: 'คู่มือนั่งสมาธิ', ja: '座り方ガイド' };
    for (const lang of CODES) {
      const path = '/?lang=' + lang;
      const href = 'http://localhost:' + port2 + path;
      const entry = (await httpGet(port2, '/quiet?room=pine&inst=2&lang=' + lang)).body.toString();
      const focusPage = await httpGet(port2, '/focus?lang=' + lang);
      const focusBody = focusPage.body.toString();
      check(lang + ' focus opens directly with a lightweight timer', focusPage.status === 200 &&
        entry.includes('id="intro-focus" href="/focus' + (lang === 'en' ? '' : '?lang=' + lang) + '"') && focusBody.includes('<html lang="' + GUIDE[lang].html + '">') &&
        focusBody.includes('href="/study-room"') && focusBody.includes('id="min">25<') && focusBody.includes('id="start"') &&
        focusBody.includes('src="/focus.mjs"') && !/__(?:L|F)_|three\.module|\.glb|\.mp3|clarity\.ms|googletagmanager/.test(focusBody));
      const focusURL = 'http://localhost:' + port2 + '/focus' + (lang === 'en' ? '' : '?lang=' + lang);
      check(lang + ' Focus has a canonical page and English alternate',
        focusBody.includes('rel="canonical" href="' + focusURL + '"') && locs.includes(focusURL) &&
        focusBody.includes('hreflang="en" href="http://localhost:' + port2 + '/focus"') &&
        (lang !== 'en' || (focusBody.includes('<h1>Free Online Pomodoro Timer</h1>') && focusBody.includes('50/10 timer for studying') &&
          focusBody.includes('id="longPreset"') && focusBody.includes('study timer with nature sounds') && focusBody.includes('id="history"') &&
          focusBody.includes('How does the focus tree grow?') && focusBody.includes('walk=grove'))));
      check(lang + ' home has a single search snippet and both tools before JS',
        (entry.match(/<title>/g) || []).length === 1 && (entry.match(/<meta name="description"/g) || []).length === 1 &&
        entry.includes('id="intro-study" href="/study-room"') &&
        (lang !== 'en' || (entry.includes('Pomodoro timer') && entry.includes('Online study room'))));
      check(lang + ' readable entry and guide before JS', entry.includes('href="/guide?lang=' + lang + '">' + GUIDE_LINK[lang] + '</a>') &&
        /id="intro-desc">[^<]+</.test(entry) && !entry.includes('__L_'));
      check(lang + ' has first-screen links for all three instruments',
        entry.includes('href="/muyu?lang=' + lang + '">') &&
        entry.includes('href="/muyu?mode=beads&amp;lang=' + lang + '">') &&
        entry.includes('href="/muyu?mode=bowl&amp;lang=' + lang + '">'));
      for(const [mode,scene] of [['wood','fish'],['beads','bead-scene'],['bowl','bronze']]){
        const page=await httpGet(port2,'/muyu?mode='+mode+'&lang='+lang);
        const body=page.body.toString();
        check(lang+' '+mode+' is ready in the first document',page.status===200 &&
          body.includes('id="'+mode+'" aria-pressed="true"') && !body.includes('__P_') &&
          ['fish','bead-scene','bronze'].every(id=>{
            const tag=body.match(new RegExp('<(?:span|canvas) id="'+id+'"[^>]*>'))?.[0];
            return tag && tag.includes('hidden')===(id!==scene);
          }));
      }
      check(lang + ' room shares use clean canonical and OG URL', entry.includes('rel="canonical" href="' + href + '"') &&
        entry.includes('property="og:url" content="' + href + '"') && sitemapResp.body.toString().includes('<loc>' + href + '</loc>'));

      // 首页：爬虫不执行脚本时读到的正文必须是该语言，不能只剩一句简介。
      const home = (await httpGet(port2, path)).body.toString();
      // 只数读者能看到的文字：HTML 注释（给开发者的说明）不算正文；自带 lang 标记的链接是给读者切换语言的入口
      // （越南语页面里也会列出「한국어 안내」），同样不算当前语言的正文。
      const noscript = home.slice(home.indexOf('<noscript>'), home.indexOf('</noscript>')).replace(/<!--[\s\S]*?-->/g, '').replace(/<a [^>]*\slang="[^"]*"[^>]*>[\s\S]*?<\/a>/g, '');
      const count = (s, re) => (s.match(re) || []).length;
      const cjkZh = count(noscript, /[\u4e00-\u9fff]/g), hangul = count(noscript, /[\uac00-\ud7a3]/g);
      const kana = count(noscript, /[\u3040-\u30ff]/g), thai = count(noscript, /[\u0e00-\u0e7f]/g);
      // 品牌名「方寸之间」在每个语言版本的简介里都保留，所以越南语、泰语正文允许出现这几个汉字。
      const bodyIsLang = { zh: cjkZh > 150 && hangul < 10, ko: hangul > 150 && cjkZh < 10,
        en: cjkZh < 10 && hangul < 10 && /There are seven places to wander/.test(noscript),
        vi: cjkZh <= 8 && thai < 10 && hangul < 10 && /Có bảy nơi để dạo bước/.test(noscript),
        th: thai > 150 && cjkZh <= 8 && hangul < 10,
        ja: kana > 60 && cjkZh > 60 && hangul < 10 }[lang];
      check(lang + ' noscript body is written in that language',
        home.includes('<html lang="' + GUIDE[lang].html + '">') && !home.includes('__L_') && bodyIsLang);
      const jsonld = home.slice(home.indexOf('application/ld+json'));
      check(lang + ' structured data and og locales follow the language',
        jsonld.slice(0, 600).includes('"name":"' + SITE[lang] + '"') &&
        home.includes('property="og:locale" content="' + LOCALE[lang] + '"') &&
        CODES.every(other => other === lang || home.includes('property="og:locale:alternate" content="' + LOCALE[other] + '"')) &&
        (home.match(/property="og:locale:alternate"/g) || []).length === 5 &&
        (home.match(/hreflang="/g) || []).length === 7 &&
        jsonld.includes('"inLanguage":[' + CODES.map(c => '"' + c + '"').join(',') + ']'));

      // 指南页：只含当前语言的正文与常见问题，自指 canonical，并声明六语替代页。
      const guide = (await httpGet(port2, '/guide?lang=' + lang)).body.toString();
      const g = GUIDE[lang];
      const faqStart = guide.indexOf('{', guide.indexOf('application/ld+json'));
      let faqMatches = false;
      try {
        const data = JSON.parse(guide.slice(faqStart, guide.indexOf('</script>', faqStart)));
        const squash = s => String(s).replace(/\s+/g, '');
        // 只看页面上真正显示的文字：脚本内容（包括这段结构化数据自己）不算。
        const shown = squash(guide.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ''));
        // 搜索引擎要求常见问题的结构化数据与页面上看得见的文字一致。
        faqMatches = data['@type'] === 'FAQPage' && data.inLanguage === lang && data.mainEntity.length >= 3 &&
          data.mainEntity.every(q => shown.includes(squash(q.name)) && shown.includes(squash(q.acceptedAnswer.text)));
      } catch (e) {}
      check(lang + ' guide is its own indexable page',
        guide.includes('<html lang="' + g.html + '">') && guide.includes('<title>' + g.title + '</title>') &&
        guide.includes('<section id="' + g.section + '"') && guide.includes(g.probe) && guide.includes('class="cta" href="' + g.cta + '"') &&
        Object.values(GUIDE).every(other => other.section === g.section || !guide.includes('<section id="' + other.section + '"')) &&
        (guide.match(/application\/ld\+json/g) || []).length === 1 && faqMatches &&
        guide.includes('rel="canonical" href="http://localhost:' + port2 + '/guide?lang=' + lang + '"') &&
        ['x-default'].concat(CODES).every(h => guide.includes('hreflang="' + h + '" href="http://localhost:' + port2 + '/guide' + (h === 'x-default' ? '' : '?lang=' + h) + '"')) &&
        !guide.includes('__L_') && !guide.includes('__G_') && !guide.includes('<!--GUIDE:') && !guide.includes('<!--FAQ:') &&
        sitemapResp.body.toString().includes('<loc>http://localhost:' + port2 + '/guide?lang=' + lang + '</loc>'));
      check(lang + ' guide carries no other language section', CODES.every(code => code === lang || !guide.includes('<section id="' + code + '"')));
    }
    {
      // 不带参数的入口按浏览器语言协商，是指南页那组替代页里的 x-default。
      const negotiated = await httpGet(port2, '/guide', { 'Accept-Language': 'en-US,en;q=0.9' });
      const body = negotiated.body.toString();
      check('guide without a parameter follows the browser language and stays the x-default',
        negotiated.status === 200 && body.includes('<html lang="en">') && body.includes('href="http://localhost:' + port2 + '/guide"') &&
        body.includes('hreflang="x-default" href="http://localhost:' + port2 + '/guide"'));
      const zhGuide = (await httpGet(port2, '/guide?lang=zh')).body.toString();
      check('zh guide keeps its source note', zhGuide.includes('南宁景区'));
      // 新增的三种语言按浏览器语言和来源地都能分流到位。
      for (const [lang, header] of [['th', 'th-TH,th;q=0.9'], ['vi', 'vi-VN,vi;q=0.9'], ['ja', 'ja-JP,ja;q=0.9']]) {
        const r = await httpGet(port2, '/guide', { 'Accept-Language': header });
        check('guide follows the browser language for ' + lang, r.status === 200 && r.body.toString().includes('<html lang="' + lang + '">'));
      }
      for (const path of ['/', '/quiet', '/focus']) {
        const r = await httpGet(port2, path, { 'cf-ipcountry':'JP', 'Accept-Language':'zh-CN' });
        check(path + ' opens in English before language selection', r.status === 200 &&
          r.body.toString().includes('<html lang="en">') && r.body.toString().includes(path === '/focus' ? 'Start focus' : 'id="intro-focus" href="/focus"'));
      }
      for (const path of ['/still-room', '/terms/winter-solstice']) {
        const page = (await httpGet(port2, path)).body.toString();
        check(path + ' links to both tools', page.includes('href="/focus"') && page.includes('href="/study-room"') && !page.includes('/en/terms/'));
      }
      for (const path of ['/ko/terms/major-snow', '/en/terms/minor-snow']) {
        const r = await httpGet(port2, path);
        check(path + ' points to the same trilingual article', r.status === 301 && r.headers.location === path.slice(3));
      }
      const study = await httpGet(port2, '/study-room');
      const roomHtml = study.body.toString();
      const roomUrl = 'http://localhost:' + port2 + '/study-room';
      check('one public study room URL with English tools and no invite data', study.status === 200 &&
        roomHtml.includes('<html lang="en">') && roomHtml.includes('rel="canonical" href="'+roomUrl+'"') &&
        roomHtml.includes('Create room') && roomHtml.includes('Join public') && roomHtml.includes('Walk to the Grove') && locs.includes(roomUrl) && !locs.some(l=>l.includes('#')));
      check('study room is light and does not start third party trackers', roomHtml.length < 16000 &&
        !/three\.module|\.glb|\.mp3|clarity\.ms|googletagmanager|plausible|__CANON__/.test(roomHtml));
      check('study room script is available', (await httpGet(port2, '/study.mjs')).status === 200);
      const events = await httpGet(port2, '/site-events.mjs');
      check('garden imports its analytics helper', events.status === 200 && events.body.toString().includes('export function trackEvent'));
      const dawn = await httpGet(port2, '/assets/practice/bamboo-dawn.webp');
      check('Focus alternative garden is a lightweight WebP', dawn.status===200 && dawn.body.length < 300000 && dawn.body.toString('ascii',8,12)==='WEBP');
      const garden = await httpGet(port2, '/assets/practice/moon-garden.webp');
      check('Focus illustration is served as WebP', garden.status===200 && garden.body.toString('ascii',8,12)==='WEBP');
      // 法器页：新语言也要拿到本语言的简介和导航标签，不能是中文，也不能留下占位符。
      const PRACTICE = { vi: /Gõ mộc ngư/, th: /เคาะปลาไม้/, ja: /木魚をたた/ };
      for (const lang of ['vi', 'th', 'ja']) {
        const body = (await httpGet(port2, '/muyu?lang=' + lang)).body.toString();
        const head = body.slice(0, body.indexOf('</head>'));
        // 日语正文里有汉字是正常的，所以日语只看有没有假名；越南语、泰语的页头不允许出现汉字。
        check(lang + ' practice page is written in ' + lang, body.includes('<html lang="' + lang + '">') && !body.includes('__P_') &&
          /[\u4e00-\u9fff]/.test(head) === (lang === 'ja') && /[\u0e00-\u0e7f]/.test(head) === (lang === 'th') && /[\u3040-\u30ff]/.test(head) === (lang === 'ja'));
        // 页面简介、分享简介和底部导航的无障碍标签也要是本语言。占位符没对上键时会被换成字符串 undefined。
        const desc = (body.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
        const descOg = (body.match(/<meta property="og:description" content="([^"]*)"/) || [])[1] || '';
        const nav = (body.match(/<nav aria-label="([^"]*)"/) || [])[1] || '';
        check(lang + ' practice page carries its own description and navigation label',
          PRACTICE[lang].test(desc) && desc.length > 30 && descOg.length > 20 && nav.length >= 2 && !/undefined/.test(desc + descOg + nav));
      }
      // 线上 Worker 与本地服务器各有一份同构的语言字典，文字必须逐字一致，否则两边给爬虫的内容不同。
      // 筛选语言区块、拼指南页这两个函数两边写法相同，也逐字比对；选语言和生成替代页的函数两边因运行环境不同
      // 写法不一样（本地版的请求地址只有路径），只能靠各自输出的页面来验证。
      const seg = (file, start, ends) => {
        const s = fs.readFileSync(path.join(__dirname, file), 'utf8');
        const a = s.indexOf(start);
        if (a < 0) return '';
        let b = -1;
        for (const e of ends) { const i = s.indexOf(e, a); if (i >= 0 && (b < 0 || i < b)) b = i; }
        return b < 0 ? '' : s.slice(a, b).replace(/\s+$/, '');
      };
      const dict = seg('server.js', 'const LANG_CODES', ['function reqLang']);
      // 两边函数上方的说明注释不同，只比对代码本身。
      const funcs = file => seg(file, 'function dropBlocks(', ['function serveHtml', 'function inject(']).replace(/^\s*\/\/.*$/gm, '').replace(/\n{2,}/g, '\n').trim();
      check('worker and local server carry the same page text', dict.length > 5000 && dict === seg('cf/src/worker.js', 'const LANG_CODES', ['function reqLang']));
      check('worker and local server trim language blocks and build the guide page the same way', funcs('server.js').length > 500 && funcs('server.js') === funcs('cf/src/worker.js'));
      // 场景页的六张语言表必须和中文原文逐项对齐（键名、嵌套键、函数、数组长度），否则界面上会出现空白或中文。
      // 这里只读源码做文本比对，不执行页面脚本。
      {
        const src = fs.readFileSync(path.join(__dirname, 'public/quiet.html'), 'utf8');
        const between = (start, end) => { const a = src.indexOf(start), b = src.indexOf(end, a); return a < 0 || b < 0 ? '' : src.slice(a, b); };
        // 数组字面量的元素个数：从 open 位置的 [ 数到配对的 ]，跳过单引号字符串和嵌套括号。
        const arrLen = (text, open) => {
          let depth = 0, quoted = false, commas = 0, last = '';
          for (let i = open; i < text.length; i++) {
            const c = text[i];
            if (quoted) { if (c === '\\') i++; else if (c === "'") quoted = false; continue; }
            if (c === "'") { quoted = true; if (depth === 1) last = 'x'; continue; }
            if (c === '[' || c === '{' || c === '(') { depth++; if (depth === 1) continue; }
            else if (c === ']' && depth === 1) break;
            else if (c === ']' || c === '}' || c === ')') depth--;
            if (depth === 1) { if (c === ',') commas++; if (!/\s/.test(c)) last = c; }
          }
          return last === '' ? 0 : last === ',' ? commas : commas + 1;
        };
        // 按书写顺序取出每个「键: 值」，值记成 str / fn / obj / arr 加元素个数。
        const shapeOf = text => {
          const out = [], re = /(?:^|[,{\[])\s*([A-Za-z_$][\w$]*)\s*:\s*/g;
          let m;
          while ((m = re.exec(text))) {
            const rest = text.slice(re.lastIndex), head = rest.match(/^(function\b|\[|\{|')/);
            let kind = head ? (head[1] === 'function' ? 'fn' : head[1] === '[' ? 'arr' : head[1] === '{' ? 'obj' : 'str') : 'str';
            if (kind === 'arr') kind += arrLen(text, re.lastIndex);
            out.push(m[1] + ':' + kind);
          }
          return out;
        };
        const langs = between('var LANGS = {', 'function pickLang(){');
        const blocks = {};
        for (const m of langs.matchAll(/^  (zh|en|ko|vi|th|ja):\{\n([\s\S]*?)^  \}/gm)) blocks[m[1]] = m[2];
        const zhShape = shapeOf(blocks.zh || '');
        const terms = between('var TERM_DATA=[', 'var TERM_GROUPS=[').split('\n').filter(l => /^\s*\{d:/.test(l));
        // 每组的第一行带着组的开头大括号（{zh:[…]}），所以要允许代码前有一个 {。
        const groupLines = [...between('var TERM_GROUPS=[', 'var TERM_SLUG=').matchAll(/^\s+\{?(zh|en|ko|vi|th|ja):(\[.*\])/gm)];
        const medLines = [...between('var MED_SETS=[', 'var medSetIdx').matchAll(/^\s+\{?(zh|en|ko|vi|th|ja):\{t:'[^']+',l:(\[.*\])/gm)];
        const areaLines = between('var AREAS = [', 'var NAME_A = ').split('\n').filter(l => /^\s*\{ id:'/.test(l));
        // 场景页里这几张表按中、英、韩、越、泰、日的顺序书写，和语言菜单的顺序不同。
        const SRC = ['zh', 'en', 'ko', 'vi', 'th', 'ja'];
        check('scene text tables cover six languages and line up with the Chinese source',
          Object.keys(blocks).sort().join() === CODES.slice().sort().join() && zhShape.length >= 150 &&
          CODES.every(c => { const s = shapeOf(blocks[c] || ''); return s.length === zhShape.length && s.every((v, i) => v === zhShape[i]); }) &&
          terms.length === 24 && terms.every(l => new Set(l.match(/\b(zh|en|ko|vi|th|ja):/g)).size === 6) &&
          groupLines.length === 36 && groupLines.every((m, i) => m[1] === SRC[i % 6] && arrLen(m[2], 0) === 4) &&
          medLines.length === 24 && medLines.every((m, i) => m[1] === SRC[i % 6] && arrLen(m[2], 0) === 5) &&
          areaLines.length === 7 && areaLines.every(l => ['vi', 'th', 'ja'].every(c => (l.match(new RegExp('\\b' + c + ':', 'g')) || []).length === 2)));
      }
      // 页面标记里写死的中文属性（无障碍标签、提示文字、占位文字）都必须在切换语言时被替换，否则非中文用户读到中文。
      {
        const src = fs.readFileSync(path.join(__dirname, 'public/quiet.html'), 'utf8');
        const markup = src.slice(src.indexOf('<body>'), src.indexOf('<script id="scene-source"'));
        const a = src.indexOf('function applyLang(){');
        const apply = src.slice(a, src.indexOf('var selfV=null', a));
        const hardcoded = [...markup.matchAll(/<([a-z]+)([^>]*[\u4e00-\u9fff][^>]*)>/g)]
          .map(m => ({ tag: m[1], attrs: m[2], id: (m[2].match(/ id="([^"]+)"/) || [])[1] }))
          .filter(e => /\s(?:aria-label|title|placeholder|alt)="[^"]*[\u4e00-\u9fff]/.test(e.attrs));
        check('every hard-coded Chinese attribute is replaced when the language changes',
          hardcoded.length >= 4 && hardcoded.every(e => { const id = e.id || (e.tag === 'iframe' ? 'practice-dialog' : ''); return id && new RegExp("['#]" + id + "(?:['\"\\s])").test(apply); }));
        // 不执行脚本的读者看到的指南链接要覆盖六种语言，顺序与语言菜单一致。
        const nojs = markup.slice(markup.indexOf('<noscript>'), markup.indexOf('</noscript>'));
        const nojsOrder = CODES.map(c => nojs.indexOf('/guide?lang=' + c));
        check('no-script guide links cover six languages in menu order', nojsOrder.every((v, i) => v >= 0 && (i === 0 || v > nojsOrder[i - 1])));
        // 散落在页面各处的小语言表（进场失败提示、站名、法器名、七个区域的欢迎语等）也必须写全六种语言，
        // 否则取不到时会回落成中文。以前驻守角色的欢迎语只有中、英、韩三列。
        const lines = src.split('\n');
        const inline = lines.map((l, i) => ({ l, i })).filter(o => /\bzh:\s*['[{]/.test(o.l) && /\bko:/.test(o.l) && /\ben:/.test(o.l));
        check('every inline language table covers all six languages', inline.length >= 10 &&
          inline.every(o => ['vi', 'th', 'ja'].every(c => new RegExp('\\b' + c + ':').test(o.l) || new RegExp('\\b' + c + ':').test(lines[o.i + 1] || ''))));
      }
      // 语言菜单按用户确定的六语顺序排列，并带上「排除自己访问」的开关。
      check('language menu lists six languages in the agreed order and can exclude the owner', homeBody.includes(MENU) &&
        homeBody.includes("localStorage.setItem('plausible_ignore','true')"));
      // 托管层直接出 /breath、/terms/<节气>，不再 307 到带斜杠的地址；sitemap 里也就不该出现带斜杠的写法。
      const wrangler = fs.readFileSync(path.join(__dirname, 'cf/wrangler.jsonc'), 'utf8');
      check('hosting serves directory pages without a trailing-slash redirect',
        /"html_handling"\s*:\s*"drop-trailing-slash"/.test(wrangler) &&
        !/<loc>[^<]*\/(?:terms|breath)[^<]*\/<\/loc>/.test(sitemapResp.body.toString()));
      const breath = await httpGet(port2, '/breath');
      const startOfSpring = await httpGet(port2, '/terms/start-of-spring');
      check('breath and solar-term pages answer 200 in the canonical form', breath.status === 200 && startOfSpring.status === 200 &&
        breath.body.toString().includes('rel="canonical" href="https://joinstillroom.com/breath"') && startOfSpring.body.toString().includes('rel="canonical" href="https://joinstillroom.com/terms/start-of-spring"'));
    }
    const favResp = await httpGet(port2, '/favicon.ico');
    check('favicon.ico 200 png', favResp.status === 200 && favResp.headers['content-type'] === 'image/png' && favResp.body[0] === 0x89);

    // ── 到访日历内页（v39）：join 计数 + /api/visits + /stats ──
    console.log('\n--- visit calendar ---');
    const statsResp = await httpGet(port2, '/stats');
    const statsBody = statsResp.body.toString();
    check('/stats 200 noindex', statsResp.status === 200 && statsBody.indexOf('noindex,follow') >= 0 && statsBody.indexOf('id="cal"') >= 0);
    check('/stats tagged', statsBody.indexOf('<script defer data-domain="joinstillroom.com"') >= 0);
    const visitsResp1 = await httpGet(port2, '/api/visits');
    let visitsOk1 = false, visitsTotal0 = -1;
    try {
      const v = JSON.parse(visitsResp1.body.toString());
      visitsTotal0 = v.today && typeof v.today.total === 'number' ? v.today.total : -1;
      visitsOk1 = visitsResp1.status === 200 && Array.isArray(v.today && v.today.h) && v.today.h.length === 24 && Array.isArray(v.days);
    } catch (e) { visitsOk1 = false; }
    let featB0 = 0;
    try { const f0 = JSON.parse(visitsResp1.body.toString()); featB0 = (f0.feat && f0.feat.bow) || 0; } catch (e) {}
    check('/api/visits shape {today.h[24], days[]}', visitsOk1);
    // join 一次 → total 递增（v39 join 计数；lotus inst0 被 CAP=1 的前段连接占用，用空房间 pine）
    const wsA2 = new WebSocket('ws://localhost:' + port2 + '/ws?room=pine&inst=0');
    let joined = false;
    wsA2.on('message', d => { const m = JSON.parse(d.toString()); if (m.t === 'welcome') joined = true; });
    await new Promise(res => { wsA2.on('open', res); });
    await sleep(250);
    const visitsResp2 = await httpGet(port2, '/api/visits');
    let visitsDelta = false, featHas = false;
    try {
      const v2 = JSON.parse(visitsResp2.body.toString());
      visitsDelta = v2.today && typeof v2.today.total === 'number' && v2.today.total > visitsTotal0;
      featHas = v2.feat && typeof v2.feat === 'object';
    } catch (e) { visitsDelta = false; }
    check('join increments /api/visits total', joined && visitsDelta);
    check('/api/visits has feat{}', featHas);
    // 发一次 bow → feat.bow 递增（v39.10 功能计数）
    wsA2.send(JSON.stringify({ t: 'act', a: 'bow' }));
    await sleep(250);
    let featBumped = false;
    try {
      const vf = JSON.parse((await httpGet(port2, '/api/visits')).body.toString());
      featBumped = vf.feat && typeof vf.feat.bow === 'number' && vf.feat.bow > featB0;
    } catch (e) {}
    check('act increments feat.bow', featBumped);
    try { wsA2.close(); } catch (e) {}

    // ── 隐私友好访问统计：部署期注入，不写死在 HTML 模板 ──
    console.log('\n--- analytics ---');
    check('home has plausible tag', homeBody.indexOf('<script defer data-domain="joinstillroom.com"') >= 0 && homeBody.indexOf('https://plausible.shipsolo.io/js/script.js') >= 0);
    check('analytics tag inside head', homeBody.indexOf('data-domain=') >= 0 && homeBody.indexOf('data-domain=') < homeBody.indexOf('</head>'));
    check('analytics tag not duplicated', (homeBody.match(/data-domain=/g) || []).length === 1);
    const clarityInHead = (body) => {
      const head = body.slice(0, body.indexOf('</head>'));
      return head.indexOf('t.src="https://www.clarity.ms/tag/"+i') >= 0
        && head.indexOf('(function(c,l,a,r,i,t,y)') >= 0
        && head.indexOf('zl4fl0apb5') >= 0
        && head.indexOf('clarity.ms/tag/zl4fl0apb5') < 0;
    };
    check('home has clarity tag inside head', clarityInHead(homeBody));
    const zhBody = zhHome.body.toString();
    check('zh home has clarity tag', clarityInHead(zhBody) && zhBody.indexOf('<script defer data-domain="joinstillroom.com"') >= 0);
    const oldRoom = await httpGet(port2, '/classic?room=lotus&inst=0');
    check('old room link opens the matching garden',oldRoom.status===302 && oldRoom.headers.location==='/quiet?room=lotus&inst=0');
    const classicAnalytics = await httpGet(port2, '/classic/2d');
    check('classic tagged without editing frozen baseline', classicAnalytics.body.toString().indexOf('<script defer data-domain="joinstillroom.com"') >= 0);
    check('classic has clarity tag', clarityInHead(classicAnalytics.body.toString()));
    check('gallery tagged', galleryBody.indexOf('<script defer data-domain="joinstillroom.com"') >= 0);
    check('gallery has clarity tag', clarityInHead(galleryBody));
    const quietFile = fs.readFileSync(path.join(__dirname, 'public', 'quiet.html'), 'utf8');
    const indexFile = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
    const galleryFile = fs.readFileSync(path.join(__dirname, 'public', 'gallery.html'), 'utf8');
    check('clarity tag is injected, not written into html templates',
      [quietFile, indexFile, galleryFile].every(src => src.indexOf('zl4fl0apb5') < 0 && src.indexOf('clarity.ms') < 0));
    const workerSrc = fs.readFileSync(path.join(__dirname, 'cf', 'src', 'worker.js'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const clarityProject = require('./lib/site-config.json').analyticsTags.clarity;
    check('worker and server use the same Clarity project',
      clarityProject === 'zl4fl0apb5' && workerSrc.includes("https://www.clarity.ms/tag/' + clarityId") &&
      workerSrc.includes('id(t.clarity,') && serverSrc.includes('t.src="https://www.clarity.ms/tag/"+i') &&
      serverSrc.includes("const CLARITY_PROJECT_ID = '" + clarityProject + "'"));
    // 反向验证：置空必须真能关掉（`'' || 默认值` 会让开关静默失效）
    const port3 = await getFreePort();
    const srv3 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      env: { ...process.env, CAP: '1', MAXI: '1', PORT: String(port3), ANALYTICS_DOMAIN: '' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let analyticsOff = false;
    let clarityStays = false;
    try {
      await waitForListening(port3);
      const offBody = (await httpGet(port3, '/')).body.toString();
      analyticsOff = offBody.indexOf('data-domain=') < 0;
      clarityStays = clarityInHead(offBody);
    } finally {
      srv3.kill();
    }
    check('ANALYTICS_DOMAIN="" disables analytics', analyticsOff);
    check('clarity stays when plausible is off', clarityStays);

    // three.js 压缩协商：br 优先、无 Accept-Encoding 走裸传
    console.log('\n--- compression ---');
    const threeBr = await httpGet(port2, '/vendor/three.module.js', { 'Accept-Encoding': 'br, gzip' });
    check('three.js brotli <400KB', threeBr.headers['content-encoding'] === 'br' && threeBr.body.length < 400000);
    const threeRaw = await httpGet(port2, '/vendor/three.module.js');
    check('three.js raw fallback intact', !threeRaw.headers['content-encoding'] && threeRaw.body.length > 1200000);

    // 24 个真实连接占满圆殿，第 25 个必须等待；释放后同一连接可获得座位。
    const port4 = await getFreePort();
    const srv4 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      env: { ...process.env, CAP: '50', MAXI: '1', PORT: String(port4) }, stdio: 'ignore'
    });
    const seatSockets = [], seatNumbers = [], visitors = [];
    try {
      await waitForListening(port4);
      for (let i = 0; i < 50; i++) {
        const sock = await wsConnect(port4, 'lotus', 0);
        seatSockets.push(sock);
        visitors.push((await wsMessage(sock)).self);
        const answer = wsMessage(sock);
        sock.send(JSON.stringify({ t: 'seat' }));
        seatNumbers.push((await answer).seat);
      }
      check('24 hall cushions have distinct owners', new Set(seatNumbers.slice(0,24)).size === 24 && seatNumbers.slice(0,24).every(n => n >= 0));
      check('visitors 25 through 50 see full hall', seatNumbers.slice(24).every(seat => seat===-1));
      const moved = new Set();
      const delivered = new Promise((resolve,reject) => {
        const timer=setTimeout(() => reject(Error('missing crowd movements: '+moved.size)),5000);
        const watch=data=>{
          const msg=JSON.parse(data);
          if(msg.t==='move')moved.add(msg.id);
          if(moved.size===49){clearTimeout(timer);seatSockets[0].off('message',watch);resolve();}
        };
        seatSockets[0].on('message',watch);
      });
      const ownMove=wsWaitType(seatSockets[1],'move');
      for(let i=0;i<50;i++){
        const v=visitors[i];seatSockets[i].send(JSON.stringify({t:'move',x:v.x,y:v.y,wx:v.wx,wz:v.wz+.16}));
      }
      await delivered;
      check('50 visitors can take a concurrent clear step', (await ownMove).id===visitors[0].id && moved.size===49);
      await new Promise(resolve=>setTimeout(resolve,420));
      const blocked=wsWaitType(seatSockets[0],'blocked');
      seatSockets[0].send(JSON.stringify({t:'move',x:.5,y:.5,wx:visitors[1].wx,wz:visitors[1].wz+.16}));
      const correction=await blocked;
      check('occupied destination keeps the last accepted position', correction.wx===visitors[0].wx && correction.wz===visitors[0].wz+.16);

      seatSockets[0].send(JSON.stringify({ t: 'seat', release: true }));
      const released = wsWaitType(seatSockets[0], 'pong');
      seatSockets[0].send(JSON.stringify({ t: 'ping' }));
      await released;
      const answer = wsWaitType(seatSockets[24],'seat');
      seatSockets[24].send(JSON.stringify({ t: 'seat' }));
      check('waiting visitor receives released cushion', (await answer).seat === seatNumbers[0]);
    } finally {
      seatSockets.forEach(sock => sock.close());
      srv4.kill();
    }

    await wsClose(X);

    // Clean up servers
    srv2.kill();
    srv1.kill();

  } catch (err) {
    check('integration suite completed', false);
    console.error('Test error:', err);
    srv1.kill();
    try { srv2.kill(); } catch {}
  }

  // ── Summary ──────────────────────────────────────────────
  console.log('\n=========================');
  console.log('Total: ' + totalChecks + ', Passed: ' + passedChecks + ', Failed: ' + (totalChecks - passedChecks));
  console.log('=========================');

  process.exit(passedChecks === totalChecks ? 0 : 1);
}

main();
