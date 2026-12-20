import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { tea, record, verified } from '../src/tea.mjs';
import { entitlementProxy } from '../src/entitlement.js';

const request = (path,body={})=>new Request('https://joinstillroom.com/api/tea/'+path,{method:'POST',body:JSON.stringify(body)});
assert.equal((await tea(request('checkout',{dev:'dev-'+crypto.randomUUID(),mode:'prod'}))).status,403);
assert.equal((await tea(request('status',{dev:'abc'}))).status,400);
assert.equal((await tea(request('webhook'))).status,401);
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const key=publicKey.export({type:'spki',format:'der'}).toString('base64');
const sig=t=>'t='+t+',v1='+sign('RSA-SHA256',Buffer.from(t+'.{}'),privateKey).toString('base64');
const now=Date.now(), header=sig(now);
assert(await verified('{}',header,key));
assert(!await verified('{}',header));
assert(!await verified('{"tampered":true}',header,key));
assert(!await verified('{}',sig(now-2800000),key));
assert(!await verified('{}',sig(now+120000),key));
const db=new Map();
const tx={get:k=>db.get(k),put:(k,v)=>db.set(k,v),delete:k=>db.delete(k)};
const event=(type,data)=>({eventType:type,mode:'test',storeId:'STO_6G72EKNxqMxbOKqLM0w78f',data:{orderId:'ORD_123',...data}});
const paid=event('order.completed',{orderStatus:'completed',paymentStatus:'succeeded',productName:'Stillroom Teacup Badge',currency:'USD',amount:'4.09',listPrice:{subtotal:'3.99'}});
const complete=event('checkout.completed',{sessionId:'cs_original',status:'completed'});
const refund=event('refund.succeeded');
const badge='tea:test:badge:dev';
for (const pair of [[paid,complete],[complete,paid]]) {
  db.clear();
  db.set('tea:test:cs_original','dev');
  await record(tx,pair[0]);
  assert(!db.has(badge));
  for (const e of [...pair,...pair]) await record(tx,e);
  assert.equal(db.get(badge),'ORD_123');
  await record(tx,refund);
  for (const e of pair) await record(tx,e);
  assert(!db.has(badge));
}
for (const bad of [{...paid,mode:'prod'},{...paid,storeId:'other'},...[
  {currency:'CNY'},{amount:'0.00'},{productName:'other'},{paymentStatus:'failed'},{listPrice:{subtotal:'2.99'}}
].map(d=>({...paid,data:{...paid.data,...d}}))]){
  db.clear();
  db.set('tea:test:cs_original','dev');
  await record(tx,complete);
  await record(tx,bad);
  assert(!db.has(badge));
}
db.clear();
db.set('tea:test:cs_original','dev');
for(const e of [refund,complete,paid])await record(tx,e);
assert(!db.has(badge));
const saved=globalThis.fetch;
try{
  for(const access of ['granted','purchase_required','unknown']){
    globalThis.fetch=async()=>Response.json({access,purchase:{url:'alipays://platformapi/startapp',qr_code_url:'https://mobilecodec.alipay.com/x'}});
    const result=await entitlementProxy(request('check',{dev:'dev-'+crypto.randomUUID()}),{WATCHAPAY_API_KEY:'fake',WATCHAPAY_ENTITLEMENT_ID:'fake'});
    assert.equal((await result.json()).status,access==='unknown'?'error':access);
  }
}finally{globalThis.fetch=saved}
console.log('Tea verification, order matching, reversals, sandbox isolation and Alipay contract passed');
