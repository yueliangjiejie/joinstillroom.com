// Run against an otherwise idle local server: node cf/test/study-concurrency.mjs 48790
import assert from 'node:assert/strict';
import {once} from 'node:events';
import WebSocket from 'ws';

const [target='48790',...extra]=process.argv.slice(2);
const match=/^(?:(?:127\.0\.0\.1|localhost):)?([1-9]\d{0,4})$/.exec(target);
assert(!extra.length && match && +match[1]<=65535,'Expected a local port or localhost:port only');
// Always dial numeric loopback, even for localhost. Never follow redirects.
const address='127.0.0.1:'+match[1];
const clients=[];
async function open() {
  const ws=new WebSocket('ws://'+address+'/ws/study',{origin:'http://'+address,followRedirects:false});
  const client={ws,events:[],send:msg=>ws.send(JSON.stringify(msg))};
  clients.push(client);
  ws.on('message',raw=>{
    try { client.events.push(JSON.parse(raw.toString())); }
    catch (e) { client.error=e; }
  });
  ws.on('error',e=>{client.error=e;});
  await once(ws,'open');
  return client;
}
async function wait(label,condition) {
  const deadline=Date.now()+5000;
  while (!condition()) {
    const failed=clients.find(c=>c.error);
    if(failed)throw failed.error;
    if(Date.now()>deadline)throw new Error('Timed out waiting for '+label);
    await new Promise(resolve=>setTimeout(resolve,10));
  }
}
const last=c=>c.events.at(-1);
const close=c=>{const done=once(c.ws,'close');c.ws.close();return done;};
const timeout=setTimeout(()=>{
  console.error('FAIL: local room test exceeded 20 seconds');
  for(const c of clients)c.ws.terminate();
  process.exit(1);
},20000);

try {
  const all=await Promise.all(Array.from({length:72},open));
  const pub=all.slice(0,64),friends=all.slice(64),host=friends[0];
  host.send({type:'create',minutes:25});
  await wait('invitation',()=>last(host));
  const invite=last(host);
  assert(invite.hostKey && invite.host && invite.count===1 && invite.until===0);
  const began=Date.now();
  for(const c of friends.slice(1))c.send({type:'join',room:invite.room});
  pub.forEach((c,i)=>c.send({type:'match',minutes:i%2?50:25}));
  await wait('nine full groups',()=>all.every(c=>last(c)?.count===8));
  assert(friends.every(c=>last(c).until===0));
  host.send({type:'start'});
  await wait('friend clocks',()=>friends.every(c=>last(c)?.until>0));
  const rooms=new Map();
  for(const [i,c] of all.entries()) {
    const {room,until,minutes}=last(c);
    assert.equal(minutes,i<64&&i%2?50:25);
    assert.equal(room===invite.room,i>=64);
    assert(until-minutes*60000>=began && until-minutes*60000<=Date.now());
    for(const event of c.events) {
      assert.equal(event.type,'state');
      assert.equal(event.room,room);
      assert.equal(!!event.public,i<64);
      assert.equal(event.host,c===host);
      assert.equal('hostKey' in event,c===host);
      assert(event.count>=1 && event.count<=8);
      assert(Number.isFinite(event.now) && event.now<=Date.now());
      if(event.until)assert(event.now>=until-minutes*60000 && event.now<until);
      assert(event.until===until || (i>=64 && event.until===0));
    }
    if(!rooms.has(room))rooms.set(room,[]);
    rooms.get(room).push(c);
  }
  assert.equal(rooms.size,9);
  for(const group of rooms.values()) {
    assert.equal(group.length,8);
    assert(group.every(c=>last(c).until===last(group[0]).until && last(c).minutes===last(group[0]).minutes));
  }
  const overflow=await Promise.all([open(),open()]);
  overflow[0].send({type:'join',room:invite.room});
  overflow[1].send({type:'join',room:last(pub[0]).room});
  await wait('overflows',()=>overflow.every(c=>last(c)));
  for(const c of overflow)assert.deepEqual(last(c),{type:'error',code:'full'});
  const groups=[...rooms.values()];
  const endTimes=new Map(groups.map(g=>[last(g[0]).room,last(g[0]).until]));
  await Promise.all(groups.map(g=>close(g.pop())));
  const remaining=groups.flat();
  await wait('departures',()=>remaining.every(c=>last(c).count===7));
  for(const [id,g] of rooms)assert(g.every(c=>last(c).room===id && last(c).until===endTimes.get(id)));
  await Promise.all([...remaining,...overflow].map(close));
  assert(clients.every(c=>!c.error && c.ws.readyState===WebSocket.CLOSED));
  console.log('PASS: 64 public (32 x 25, 32 x 50) + 8 friends, 9 isolated clocks, 2 overflow refusals, 9 departures, all sockets closed');
} finally {
  clearTimeout(timeout);
  for(const c of clients)if(c.ws.readyState!==WebSocket.CLOSED)c.ws.terminate();
}
