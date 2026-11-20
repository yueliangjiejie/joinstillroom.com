import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { practiceApi } from '../src/practice-metrics.mjs';
const db=new DatabaseSync(':memory:');
const exec=(sql,...args)=>db.prepare(sql).all(...args);
const first='7fbcf188-83b0-41e5-81cd-691603821a8b',other='1fbcf188-83b0-41e5-81cd-691603821a8b';
const day1=new Date('2026-11-20T23:59:59Z'), day2=new Date('2026-11-21T00:00:01Z');
function event(id,kind,date=day1){return practiceApi(exec,'POST',id,kind,date).status;}
function read(date){return practiceApi(exec,'GET','','',date).body;}
assert.equal(event('bad','open'),400);
assert.equal(event(first,'invalid'),400);
assert.equal(event(first,'hall'),204);
assert.equal(read(day1).opened,0);
for(const kind of ['strike','open','open','strike','hall','hall'])event(first,kind);
event(other,'open');event(other,'hall');
assert.deepEqual(read(day1),{day:'2026-11-20',opened:2,struck:1,arrived:1,previous:0,returned:0});
event(first,'open',day2);
assert.equal(read(day2).returned,0);
event(first,'strike',day2);
assert.deepEqual(read(day2),{day:'2026-11-21',opened:1,struck:1,arrived:0,previous:1,returned:1});
assert.equal(practiceApi(exec,'GET','','',day2,'2026-11-20').body.opened,2);
assert.equal(practiceApi(exec,'GET','','',day2,'2026-11-30').status,400);
console.log('Practice metrics passed: input, duplicate, out-of-order, empty and next-day cohort');
