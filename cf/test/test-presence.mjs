import assert from 'node:assert/strict';
import { Engine } from '../src/engine.do.js';

function socket(id, readyState = 1) {
  return {
    readyState, sent: [],
    attachment: id && {room:'lotus', inst:0, v:{id, name:'Visitor', wx:0, wz:0}},
    deserializeAttachment(){ return structuredClone(this.attachment); },
    serializeAttachment(value){ this.attachment=structuredClone(value); },
    send(message){ this.sent.push(JSON.parse(message)); }
  };
}

const first=socket('legacy'), second=socket('legacy'), closing=socket('departed',2);
const sockets=[first,second,closing,socket(null)];
let persist={merit:{lotus:7}, feat:{bell:4}};
const ctx={
  blockConcurrencyWhile(fn){this.ready=fn();},
  getWebSockets(tag){return !tag||tag==='r:lotus:0'?sockets:[];},
  storage:{
    async get(key){return key==='persist'?structuredClone(persist):undefined;},
    async put(key,value){if(key==='persist')persist=structuredClone(value);},
    async getAlarm(){return 1;}
  }
};
let engine=new Engine(ctx,{});
await ctx.ready;
assert.equal(engine.apiRooms()[0].instances[0].count,2);
assert.notEqual(first.attachment.v.id,second.attachment.v.id);
for(const [own,other] of [[first,second],[second,first]]){
  const msg=own.sent[0];
  assert.equal(msg.t,'welcome');
  assert.equal(msg.merit,7);
  assert.equal(msg.self.id,own.attachment.v.id);
  assert.deepEqual(msg.peers.map(p=>p.id),[other.attachment.v.id]);
}
await engine.webSocketMessage(first, JSON.stringify({t:'act',a:'muyu'}));
assert.equal(second.sent.at(-1).a,'muyu');
assert.equal(engine.rooms.lotus.merit,7);
await engine.webSocketMessage(first, JSON.stringify({t:'act',a:'bell'}));
await engine.flushNow();
clearTimeout(engine.saveT);
assert.equal(persist.merit.lotus,8);
assert.equal(persist.feat.bell,5);
engine=new Engine(ctx,{});
await ctx.ready;
await engine.flushNow();
assert.equal(engine.rooms.lotus.merit,8);
assert.equal(persist.feat.bell,5);
assert.equal(first.sent.filter(m=>m.t==='welcome').length,1);
const walker=engine.metaOf(first), neighbour=engine.metaOf(second);
walker.lastNav=Date.now()-600;neighbour.v.wx=1.3;
await engine.webSocketMessage(first,JSON.stringify({t:'move',x:.5,y:.5,wx:1.3,wz:0}));
assert.equal(first.sent.at(-1).t,'blocked');
assert.equal(walker.v.wx,0);
second.readyState=3;
await engine.webSocketClose(second);
assert.equal(first.sent.at(-1).id,second.attachment.v.id);
assert.equal(engine.apiRooms()[0].instances[0].count,1);
assert.equal((await engine.fetch(new Request('https://example.org/api/rooms'))).headers.get('cache-control'),'no-store');
await engine.recordVisit('ZZ','test-device-private',true);
await engine.recordVisit('ZZ','test-device-private',false);
await engine.recordVisit('ZZ','test-device-second',false);
for(const mode of [null,'1','archive']){
  const report=await engine.apiVisits(mode);
  assert.equal((report.today || report.persist).devices,2);
  assert.equal((report.today || report.persist).shareDevices,1);
  assert.ok(!JSON.stringify(report).includes('test-device-private'));
}
clearTimeout(engine.saveT);
console.log('PASS: active membership, legacy duplicate repair and counts across hibernation');
