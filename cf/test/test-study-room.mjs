import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { StudyRoom, connectStudy } from '../src/study-room.mjs';

class Client extends EventEmitter {
  readyState=1;
  messages=[];
  send(data) { this.messages.push(JSON.parse(data)); }
  close() { this.readyState=3; this.emit('close'); }
  deserializeAttachment() { return structuredClone(this.meta); }
  serializeAttachment(value) { this.meta=structuredClone(value); }
  get last() { return this.messages.at(-1); }
}
function request(ws, msg) {
  ws.emit('message',Buffer.from(JSON.stringify(msg)),false);
  return ws.last;
}
const newClient=()=>{const ws=new Client();connectStudy(ws);return ws;};
const invalid={type:'error',code:'invalid'};
const host=newClient(), friend=newClient();
assert.deepEqual(request(host,{type:'create',minutes:30}),invalid);
assert.deepEqual(request(host,{type:'start'}),invalid);
const session=request(host,{type:'create',minutes:25});
const {room,hostKey}=session;
assert.match(room,/^[a-f0-9]{32}$/);
assert.match(hostKey,/^[a-f0-9]{32}$/);
assert.notEqual(room,hostKey);
assert.deepEqual([session.type,session.count,session.until,session.host],['state',1,0,true]);
assert.deepEqual(request(host,{type:'create',minutes:50}),invalid);
assert.deepEqual(request(friend,{type:'join',room,hostKey:room}),invalid);
assert.deepEqual(request(friend,{type:'join',room:hostKey}),{type:'error',code:'expired'});
assert.deepEqual(request(friend,{type:'join',room:'bad'}),invalid);
request(friend,{type:'join',room});
assert.equal(host.last.count,2);
assert.equal(friend.last.host,false);
assert.equal(friend.last.hostOnline,true);
assert.deepEqual(request(friend,{type:'start'}),invalid);
assert.deepEqual(request(friend,{type:'ping'}),{type:'pong'});
const first=request(host,{type:'start'});
assert.equal(first.until-first.now,25*60000);
assert.equal(friend.last.until,first.until);
assert.deepEqual(request(host,{type:'start'}),invalid);
const returning=newClient();
assert.equal(request(returning,{type:'join',room,hostKey}).host,true);
assert.equal(host.last.host,false);
assert(!('hostKey' in host.last));
assert.deepEqual(request(host,{type:'start'}),invalid);
host.close();
assert.equal(friend.last.count,2);
for (let i=0;i<6;i++) request(newClient(),{type:'join',room});
assert.equal(friend.last.count,8);
assert.deepEqual(request(newClient(),{type:'join',room}),{type:'error',code:'full'});
const refresh=newClient();
assert.equal(request(refresh,{type:'join',room,hostKey}).count,8);
assert.equal(returning.last.code,'full');
assert.equal(returning.readyState,3);
assert(!JSON.stringify(friend.messages).includes(hostKey));
const bad=newClient();
for(const [input,binary] of [['{',false],['null',false],['a'.repeat(257),false],['{"type":"ping"}',true]]) {
  bad.emit('message',Buffer.from(input),binary);
  assert.deepEqual(bad.last,invalid);
}
for(let i=0;i<21;i++)request(bad,{type:'join',room:'bad'});
assert.equal(bad.readyState,3);
console.log('PASS: Node study rooms enforce host ownership, capacity, privacy and message limits');


// Exercise the same matchmaking scenarios on Node and the hibernating DO.
function checkMatch(open, message, close, wake) {
  const match=(ws,minutes=25)=>message(ws,{type:'match',minutes});
  const a=open(),b=open(),privateHost=open();
  assert.deepEqual(match(a,30),invalid);
  const invitation=message(privateHost,{type:'create',minutes:25});
  message(privateHost,{type:'start'});
  const first=match(a);
  assert.notEqual(first.room,invitation.room);
  assert.equal(first.public,true);
  assert.equal(first.host,false);
  assert.equal(first.hostOnline,false);
  assert.equal(first.count,1);
  assert(!('hostKey' in first));
  assert.equal(first.until,now+25*60000);
  assert.deepEqual(message(a,{type:'start'}),invalid);
  assert.deepEqual(message(a,{type:'match',minutes:25}),invalid);
  assert.deepEqual(message(b,{type:'join',room:first.room,hostKey:invitation.hostKey}),invalid);
  const other=open(),long=match(other,50);
  assert.equal(long.until,now+50*60000);
  assert.notEqual(long.room,first.room);
  close(other);
  assert.notEqual(match(open(),50).room,long.room); // no empty room masquerading as a partner
  wake();
  now+=120000;
  const second=match(b);
  assert.equal(second.room,first.room);
  assert.equal(second.until,first.until);
  assert.equal(a.last.count,2);
  for(let i=3;i<=8;i++)assert.equal(match(open()).count,i);
  const overflow=match(open());
  assert.notEqual(overflow.room,first.room);
  assert.equal(overflow.count,1);
  assert.equal(a.last.count,8);
  assert.equal(privateHost.last.count,1);
  assert.deepEqual(message(open(),{type:'join',room:first.room}),{type:'error',code:'full'});
  close(b);
  assert.equal(a.last.count,7);
  now++;
  assert.equal(match(open()).room,overflow.room); // strictly past two minutes
  const recovered=message(open(),{type:'join',room:first.room});
  assert.equal(recovered.until,first.until);
  assert.equal(recovered.count,8);
  assert.equal(recovered.host,false);
  assert(!('hostKey' in recovered));
  now=first.until;
  assert.deepEqual(message(open(),{type:'join',room:first.room}),{type:'error',code:'expired'});
  assert.deepEqual(message(a,{type:'start'}),invalid);
  assert.equal(match(open()).until,now+25*60000);
}

// Simulate hibernation by throwing away the object and retaining only KV and socket attachments.
const kv=new Map(), sockets=new Set(), jobs=[];
let now=Date.now(),alarmAt=null;
const ctx={
  storage:{kv:{list:()=>structuredClone(kv),put:(k,v)=>kv.set(k,structuredClone(v)),delete:k=>kv.delete(k)},
    getAlarm:async()=>alarmAt,setAlarm:async t=>{alarmAt=t;}},
  waitUntil:p=>jobs.push(p),
  getWebSockets:()=>[...sockets].filter(s=>s.readyState===1),
  setWebSocketAutoResponse:pair=>assert.deepEqual(pair.data,['{"type":"ping"}','{"type":"pong"}'])
};
globalThis.WebSocketRequestResponsePair=class { constructor(...data){this.data=data;} };
const original=Date.now;
Date.now=()=>now;
try {
  let obj=new StudyRoom(ctx);
  const open=()=>{const ws=new Client();sockets.add(ws);obj.hub.open(ws);return ws;};
  const message=(ws,m)=>{obj.webSocketMessage(ws,JSON.stringify(m));return ws.last;};
  const a=open(),b=open(),idle=open();
  const s=message(a,{type:'create',minutes:50});
  message(b,{type:'join',room:s.room});
  const until=message(a,{type:'start'}).until;
  assert.equal(until-now,50*60000);
  await Promise.all(jobs);
  assert(alarmAt>now);
  now=alarmAt; alarmAt=null;
  obj=new StudyRoom(ctx);
  obj.alarm();
  assert.equal(idle.readyState,3);
  assert.deepEqual(message(b,{type:'start'}),invalid);
  obj.webSocketClose(a,1000);
  assert.equal(b.last.count,1);
  assert.equal(b.last.hostOnline,false);
  assert(!('hostKey' in b.last));
  b.close();
  obj.webSocketClose(b,1006);
  await Promise.all(jobs);
  assert(alarmAt>now);
  now+=11*60000;
  obj=new StudyRoom(ctx);
  const c=open();
  assert.equal(message(c,{type:'join',room:s.room,hostKey:s.hostKey}).until,until);
  now=until;
  assert.equal(message(c,{type:'start'}).until,now+50*60000);
  now+=50*60000;
  obj.webSocketClose(c,1000);
  now+=9*60000;
  obj=new StudyRoom(ctx);
  obj.alarm();
  assert.equal(kv.size,1);
  now+=2*60000;
  assert.deepEqual(message(open(),{type:'join',room:s.room}),{type:'error',code:'expired'});
  obj.alarm();
  assert.equal(kv.size,0);
  console.log('PASS: hibernation, restart, active round recovery, empty-room TTL and alarm cleanup');
  checkMatch(newClient,request,ws=>ws.close(),()=>{});
  checkMatch(open,message,ws=>obj.webSocketClose(ws,1000),()=>{obj=new StudyRoom(ctx);});
  for (const ws of ctx.getWebSockets()) obj.webSocketClose(ws,1000);
  now+=51*60000;
  obj=new StudyRoom(ctx);
  obj.alarm();
  assert.equal(kv.size,0);
  console.log('PASS: Node and DO public matches respect duration, cutoff, capacity, recovery and private invitations');
} finally {
  Date.now=original;
  delete globalThis.WebSocketRequestResponsePair;
}
