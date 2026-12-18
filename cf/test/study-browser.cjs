// Optional local browser check. Run with Playwright and its browsers installed:
// node cf/test/study-browser.cjs 48793
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const port=Number(process.argv[2]);
assert(Number.isInteger(port)&&port>0&&port<65536);
const base='http://127.0.0.1:'+port;
const room=base+'/study-room';

async function check(desktop,phone){
  const user=await desktop.newContext({viewport:{width:390,height:844},hasTouch:true});
  const a=await user.newPage(), b=await phone.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844}});
  const errors=[], requests=[];
  let sockets=0;
  for(const p of [a,b]){
    p.setDefaultTimeout(15000);
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',r=>requests.push(r.url()));
    p.on('websocket',()=>sockets++);
    await p.route('https://**/*',r=>r.abort());
    await p.goto(room);
  }
  assert.equal(sockets,0);
  assert(!requests.some(url=>/three\.module|\.glb|\.mp3/.test(url)));
  const count=(page,n)=>page.waitForFunction(n=>{
    const el=document.querySelector('#people');
    return !el.hidden&&el.textContent.includes(n+' / 8');
  },n);
  await a.click('#match');await count(a,1);
  await b.tap('#match');await count(b,2);await count(a,2);
  for(const p of [a,b]){
    assert.equal(await p.locator('#lamps i').count(),2);
    assert.match(await p.innerText('#status'),/one study partner/);
  }
  assert.equal(b.url(),room);
  assert(!await b.isVisible('#invite')&&!await b.isVisible('#start'));
  await b.reload();await count(b,2);
  await b.context().setOffline(true);await b.waitForSelector('#retry');
  await b.context().setOffline(false);await count(b,2);
  const seconds=async p=>(await p.innerText('#clock')).split(':').reduce((s,v)=>s*60+Number(v),0);
  assert(Math.abs(await seconds(a)-await seconds(b))<=1);
  await b.tap('#leave');await count(a,1);
  assert.equal(await a.locator('#lamps i').count(),1);
  await a.click('#leave');
  await a.waitForSelector('#match');
  console.log('PASS: idle budget, public matching, mobile reload, offline, clock, exit');

  const timer=await user.newPage();
  await timer.clock.install();
  await timer.goto(base+'/focus');
  await timer.click('#history');
  assert.match(await timer.getAttribute('#report a','href'),/walk=grove/);
  await timer.click('#report button');
  await a.goto(base+'/quiet?focus=break&preview=grove&lang=en');
  const size=()=>a.evaluate(()=>window.__stillroom.sceneRef.getObjectByName('FocusTree').scale.x);
  await a.click('#btn-plant');
  await a.waitForFunction(()=>window.__stillroom.sceneRef.getObjectByName('FocusTree').scale.x>=.31);
  const initial=await size();
  await timer.click('#skip');await timer.click('#skip');
  assert(!await timer.isVisible('#reward'));
  await timer.click('#start');await timer.clock.fastForward(25*60000+1000);
  await a.waitForFunction(()=>document.querySelector('#btn-plant').textContent.includes('25 min'));
  await a.waitForFunction(x=>window.__stillroom.sceneRef.getObjectByName('FocusTree').scale.x>x,initial);
  assert.match(await timer.innerText('#reward'),/First flowers.*25 min/);
  await timer.click('#history');
  assert.match(await timer.innerText('#growth'),/50 min until the next stage/);
  await timer.click('#report button');
  await timer.click('#start');await timer.clock.fastForward(5*60000+1000);
  assert(!await timer.isVisible('#reward'));
  assert.equal(await timer.evaluate(()=>JSON.parse(localStorage.getItem('stillroom-focus-v1')).groveMinutes),25);
  await a.reload();await a.waitForSelector('#btn-plant');
  assert.match(await a.innerText('#btn-plant'),/25 min/);
  assert(await size()>initial);
  assert.deepEqual(errors,[]);
  console.log('PASS: planting, solo growth across tabs, persistence after refresh');
}

(async()=>{
  const desktop=await chromium.launch({channel:process.env.CHROME_CHANNEL,args:['--enable-unsafe-swiftshader']});
  let phone;
  try{
    phone=await webkit.launch({executablePath:process.env.WEBKIT_PATH});
    await check(desktop,phone);
  }finally{await phone?.close();await desktop.close();}
})();
