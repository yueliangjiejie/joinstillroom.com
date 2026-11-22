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
    check('home has noscript fallback', homeBody.indexOf('<noscript>') >= 0 && homeBody.indexOf('方寸之间（Stillroom）是一个') >= 0);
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
    check('ko share card injected server-side', koBody.indexOf('<title>고요한 방 · 온라인 사찰 명상 공간</title>') >= 0 && koBody.indexOf('__L_') < 0);
    const zhHome = await httpGet(port2, '/?lang=zh');
    check('zh share card injected server-side', zhHome.body.toString().indexOf('<title>方寸之间 · 线上寺院静坐空间</title>') >= 0);
    const sitemapResp = await httpGet(port2, '/sitemap.xml');
    check('sitemap.xml 200 urlset', sitemapResp.status === 200 && sitemapResp.body.toString().indexOf('<urlset') >= 0 && sitemapResp.body.toString().indexOf('<loc>http://localhost:' + port2 + '/</loc>') >= 0);
    check('sitemap includes gallery', sitemapResp.body.toString().indexOf('<loc>http://localhost:' + port2 + '/gallery</loc>') >= 0);
    check('sitemap includes guide', sitemapResp.body.toString().indexOf('<loc>http://localhost:' + port2 + '/guide</loc>') >= 0);
    const galleryResp = await httpGet(port2, '/gallery');
    const galleryBody = galleryResp.body.toString();
    check('/gallery 200 wall & canonical', galleryResp.status === 200 && galleryBody.indexOf('id="wall"') >= 0 && galleryBody.indexOf('href="http://localhost:' + port2 + '/gallery"') >= 0);
    const guideResp = await httpGet(port2, '/guide');
    check('/guide source and canonical', guideResp.status === 200 && guideResp.body.toString().includes('南宁景区') && guideResp.body.toString().includes('href="http://localhost:' + port2 + '/guide"'));
    for (const [lang, anchor, label] of [['zh','zh-CN','静坐指南'],['en','en','Sitting guide'],['ko','ko','명상 안내']]) {
      const path = '/?lang=' + lang;
      const href = 'http://localhost:' + port2 + path;
      const entry = (await httpGet(port2, '/quiet?room=pine&inst=2&lang=' + lang)).body.toString();
      check(lang + ' readable entry and guide before JS', entry.includes('href="/guide#' + anchor + '">' + label + '</a>') &&
        /id="intro-desc">[^<]+</.test(entry) && !entry.includes('__L_'));
      check(lang + ' has first-screen links for all three instruments',
        entry.includes('href="/muyu?lang=' + anchor + '">') &&
        entry.includes('href="/muyu?mode=beads&amp;lang=' + anchor + '">') &&
        entry.includes('href="/muyu?mode=bowl&amp;lang=' + anchor + '">'));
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
      check(lang + ' guide returns to matching language', guideResp.body.toString().includes('id="' + anchor + '"') &&
        guideResp.body.toString().includes('class="cta" href="' + path + '"'));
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
    const oldRoom = await httpGet(port2, '/classic?room=lotus&inst=0');
    check('old room link opens the matching garden',oldRoom.status===302 && oldRoom.headers.location==='/quiet?room=lotus&inst=0');
    const classicAnalytics = await httpGet(port2, '/classic/2d');
    check('classic tagged without editing frozen baseline', classicAnalytics.body.toString().indexOf('<script defer data-domain="joinstillroom.com"') >= 0);
    check('gallery tagged', galleryBody.indexOf('<script defer data-domain="joinstillroom.com"') >= 0);
    // 反向验证：置空必须真能关掉（`'' || 默认值` 会让开关静默失效）
    const port3 = await getFreePort();
    const srv3 = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
      env: { ...process.env, CAP: '1', MAXI: '1', PORT: String(port3), ANALYTICS_DOMAIN: '' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let analyticsOff = false;
    try {
      await waitForListening(port3);
      analyticsOff = (await httpGet(port3, '/')).body.toString().indexOf('data-domain=') < 0;
    } finally {
      srv3.kill();
    }
    check('ANALYTICS_DOMAIN="" disables analytics', analyticsOff);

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
