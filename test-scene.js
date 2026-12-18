'use strict';

const fs = require('fs');
const assert = require('assert');
const html = fs.readFileSync(require('path').join(__dirname, 'public/quiet.html'), 'utf8');
const numbers = s => (s.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
const match = (pattern, label) => {
  const found = html.match(pattern);
  assert(found, label + ' missing');
  return numbers(found[1]);
};

async function main(){
const nav=await import('./public/nav.mjs');
const classic=fs.readFileSync(require('path').join(__dirname,'public/index.html'),'utf8');
assert(classic.includes("document.getElementById('beads-canvas').addEventListener('click',tapBead)"));
assert(!classic.includes("getElementById('btn-beads-canvas')"));
const enterHandler=html.indexOf("enter.addEventListener('click'");
assert(enterHandler>=0 && enterHandler<html.indexOf('<script id="scene-source"'),'entry tap must bind before the large scene arrives');
assert(html.includes('id="scene-source" type="text/plain"'),'first-time visitors choose before WebGL loads');

// A changed model must get a different URL, including during takeover from an old cache-first worker.
const modelUrls=[...html.matchAll(/'(\/assets\/models\/[\w-]+\.glb)([^']*)'/g)];
assert(modelUrls.length>=12);
for(const [,path,query] of modelUrls){
  const bytes=fs.readFileSync(require('path').join(__dirname,'public',path));
  const digest=require('crypto').createHash('sha256').update(bytes).digest('hex').slice(0,12);
  assert.equal(query,'?v='+digest,'stale model URL '+path);
}

// Dropping the skin from a re-export previously made the textured kitten slide as a rigid body.
{
  const file=fs.readFileSync(require('path').join(__dirname,'public/assets/models/cat2-hy.glb'));
  const end=20+file.readUInt32LE(12), cat=JSON.parse(file.toString('utf8',20,end));
  const attrs=cat.meshes[0].primitives[0].attributes;
  const joints=cat.accessors[attrs.JOINTS_0], weights=cat.accessors[attrs.WEIGHTS_0];
  assert(weights.normalized && weights.componentType===5121 && joints.componentType===5121);
  const boneNames=cat.skins[0].joints.map(n=>cat.nodes[n].name),weighted=new Set();
  const offset=a=>end+8+cat.bufferViews[a.bufferView].byteOffset+(a.byteOffset||0);
  const ids=offset(joints),values=offset(weights);
  for(let v=0;v<weights.count;v++){
    let sum=0;
    for(let i=v*4;i<v*4+4;i++){
      sum+=file[values+i];
      if(file[values+i]>127)weighted.add(boneNames[file[ids+i]]);
    }
    assert.strictEqual(sum,255);
  }
  for(const name of ['FrontL','FrontR','HindL','HindR']){
    assert(weighted.has(name+'Hip') && weighted.has(name+'Paw'));
  }
  for(const name of ['CatHead','EarL','EarR','TailBase','TailMiddle','TailTip'])assert(weighted.has(name));
  const bed=match(/var CAT_SLEEP_SPOT=\{([^}]+)\}/,'cat bed');
  const route=match(/var CAT_WAYPOINTS=\[([^;]+)\];/,'cat patrol');
  for(let i=0;i<route.length;i+=2)assert(nav.groundPath(route.slice(i,i+2),bed),'cat cannot reach its bed');
  console.log('PASS: kitten has weighted paws, ears, head and tail and can reach its bed');
}

// The rest-pose mesh is in a T-pose with palms toward +Z. Follow the actual
// exported joint tracks so a replacement GLB cannot silently turn the palms out.
{
  const modelPath='/assets/models/shami-2-rig.glb';
  assert(html.includes(modelPath));
  const file=fs.readFileSync(require('path').join(__dirname,'public',modelPath));
  const jsonEnd=20+file.readUInt32LE(12);
  const rig=JSON.parse(file.toString('utf8',20,jsonEnd));
  const attrs=rig.meshes[0].primitives[0].attributes;
  for(const key of ['WEIGHTS_0','JOINTS_0'])
    assert.equal(rig.accessors[attrs[key]].count,rig.accessors[attrs.POSITION].count);
  // Catch re-binding the loose cuffs to the torso or tearing the tunic between the legs.
  const positions=rig.accessors[attrs.POSITION],weights=rig.accessors[attrs.WEIGHTS_0];
  const joints=rig.accessors[attrs.JOINTS_0],height=positions.max[1];
  const start=a=>jsonEnd+8+rig.bufferViews[a.bufferView].byteOffset+(a.byteOffset||0);
  const posBase=start(positions),weightBase=start(weights),jointBase=start(joints);
  const boneNames=rig.skins[0].joints.map(n=>rig.nodes[n].name);
  let cuffs=0,centerHem=0;
  for(let i=0;i<positions.count;i++){
    const x=Math.abs(file.readFloatLE(posBase+i*12)/height),y=file.readFloatLE(posBase+i*12+4)/height;
    const cuff=x>.23&&x<.32&&y>.54&&y<.59;
    const hem=x<.03&&y>.30&&y<.33;
    if(!cuff&&!hem)continue;
    let torso=0,left=0;
    for(let k=0;k<4;k++){
      const bone=boneNames[file[jointBase+4*i+k]];
      const w=weights.componentType===5121?file[weightBase+4*i+k]/255:file.readFloatLE(weightBase+(4*i+k)*4);
      if(['Hips','Spine','Chest'].includes(bone))torso+=w;
      if(bone==='ThighL')left+=w;
    }
    if(cuff){cuffs++;assert(torso<.02,'loose cuff stretches back to torso');}
    if(hem){centerHem++;assert(left>.08&&left<.92,'center hem follows only one leg');}
  }
  assert(cuffs>0&&centerHem>0,'missing garment samples');
  const parents=new Map();
  rig.nodes.forEach((n,i)=>(n.children||[]).forEach(child=>parents.set(child,i)));
  const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
  for(const name of ['Idle','Walk','Sit']){
    const clip=rig.animations.find(a=>a.name===name);
    assert(clip,'missing '+name);
    const rotations=new Map(clip.channels.filter(c=>c.target.path==='rotation').map(c=>
      [c.target.node,rig.accessors[clip.samplers[c.sampler].output]]));
    for(const side of ['L','R']){
      const hand=rig.nodes.findIndex(n=>n.name==='Hand'+side);
      assert(rig.skins[0].joints.includes(hand));
      const count=name==='Sit'?1:rotations.get(hand).count;
      for(let frame=0;frame<count;frame++){
        let palm=[0,0,1];
        for(let joint=hand;parents.has(joint)||rotations.has(joint);joint=parents.get(joint)){
          const track=rotations.get(joint);
          if(!track)continue;
          const offset=jsonEnd+8+rig.bufferViews[track.bufferView].byteOffset+frame*16;
          const q=[0,1,2,3].map(i=>file.readFloatLE(offset+i*4));
          const uv=cross(q,palm),uuv=cross(q,uv);
          palm=palm.map((v,i)=>v+2*(q[3]*uv[i]+uuv[i]));
        }
        assert(palm[0]*(side==='L'?-1:1)>.9,`${name} frame ${frame}: ${side} palm faces out`);
      }
    }
  }
  console.log('PASS: new visitor skin, seated transition and inward palms throughout the gait');
}

// A round trip along the bridge must clear both banks, but never the water beside it.
for(const [a,b] of [[[-75,9.5],[-63,9.5]],[[-63,9.5],[-75,9.5]]]){
  assert(nav.segmentClear(a,b),'stream bridge entrance blocked');
  assert.deepStrictEqual(nav.groundPath(a,b),[b],'route detours around the bridge');
}
for(const z of [8.5,10.5])assert(nav.navBlocked(-69,z),'visitor can walk through a bridge rail');

for(const file of ['lux-tea-set.glb','lux-bamboo-tea.glb','lux-stone-stool.glb']){
  assert(!html.includes(file) && !fs.existsSync(require('path').join(__dirname,'public/assets/models',file)),
    'retired tea prop is still in the release: '+file);
}

// The roof must cover the entire 15.4 × 9.4 m tea platform, not just look closed from one camera angle.
const roof = match(/teaRoofGeo\.setAttribute\('position',new THREE\.Float32BufferAttribute\(\[([\s\S]*?)\],3\)\)/, 'tea roof vertices');
const indices = match(/teaRoofGeo\.setIndex\(\[([\s\S]*?)\]\)/, 'tea roof faces');
assert.strictEqual(roof.length, 18, 'tea roof needs six vertices');
assert.strictEqual(indices.length, 18, 'tea roof needs six triangles');
const inside = (x, z, a, b, c) => {
  const cross = (p, q) => (x - p[0]) * (q[1] - p[1]) - (z - p[1]) * (q[0] - p[0]);
  const d1 = cross(a, b), d2 = cross(b, c), d3 = cross(c, a);
  const negative = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const positive = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(negative && positive);
};
for (let x = -7.5; x <= 7.5; x += .5) for (let z = -4.5; z <= 4.5; z += .5) {
  assert(indices.some((_, i) => {
    if (i % 3) return false;
    const pts = indices.slice(i, i + 3).map(n => [roof[n * 3], roof[n * 3 + 2]]);
    return inside(x, z, ...pts);
  }), `tea roof gap at ${x}, ${z}`);
}
console.log('PASS: tea roof covers all platform sample points');

// Sample the rendered tower roofs above all four corners and the middle of each eave.
{
  const THREE=await import('./public/vendor/three.module.js');
  const {mergeGeometries}=await import('./public/vendor/loaders/utils/BufferGeometryUtils.js');
  const scene=new THREE.Scene(),walls=[];
  const build=html.match(/^function pagodaRoofGeometry\([\s\S]*?^function tower9\([\s\S]*?^\}/m);
  assert(build,'tower geometry missing');
  require('node:vm').runInNewContext(build[0]+'\ntower9(25,-19)',{
    THREE,scene,mergeGeometries,M:()=>new THREE.MeshBasicMaterial(),
    box:(w,h,d,c,x,y,z)=>walls.push({w,x,y,z}),cyl(){},ball(){}
  });
  scene.updateMatrixWorld(true);
  assert.equal(scene.children.length,9);
  scene.children.forEach((roof,i)=>{
    const {w,x,y,z}=walls[i+1]; // first box is the plinth
    const heightAt=(dx,dz)=>{
      const ray=new THREE.Raycaster(new THREE.Vector3(x+dx,y+2,z+dz),new THREE.Vector3(0,-1,0));
      return ray.intersectObject(roof)[0]?.point.y;
    };
    const tip=w*.88;
    const tipHeight=heightAt(tip,tip);
    assert(Number.isFinite(tipHeight),'missing slender pagoda corner on tier '+(i+1));
    for(const sx of [-1,1])for(const sz of [-1,1]){
      const rim=heightAt(sx*w*.75,0);
      assert(tipHeight>rim+.04,'pagoda tip must turn upward');
      assert(Math.abs(heightAt(sx*tip,sz*tip)-tipHeight)<1e-5,'unequal pagoda corners');
      assert.equal(heightAt(sx*tip,sz*(tip-.12)),undefined,'decoration must be a narrow strip');
      for(let t=.74;t<=.88;t+=.01)assert(Number.isFinite(heightAt(sx*t*w,sz*t*w)),'detached pagoda corner');
    }
  });
  console.log('PASS: nine pagoda roofs have four attached, equally raised corners');
}

const entry = nav.AREA_ENTRY.tea;
const horse = match(/var HORSE_SPOT=\{[^\n]*tea:\[([^\]]+)\]/, 'tea horse spot');
const sign = match(/areaSign\(([^)]+),'茶棚'\)/, 'tea sign');
const dist = (x, z) => Math.hypot(x - entry[0], z - entry[1]);
assert(dist(-64 + horse[0], -64 + horse[1]) > 3.5, 'horse blocks tea entrance');
assert(dist(sign[0], sign[1]) > 3.5, 'sign blocks tea entrance');
console.log('PASS: horse and sign clear the user at tea entrance');

assert(/if\(mtn>=5&&mtn<=8\)continue/.test(html), 'south hills can look like a second floating roof');
console.log('PASS: tea skyline has no overlapping polygon hills');

assert(html.includes("from './nav.mjs'"), '3D scene must load shared navigation');
assert(!html.includes('courtyardRoute'), 'old courtyard-only route must be removed');
{
  const cameraDistance = match(/var camYaw=0,camPitch=\.22,camDist=([^;]+);/, 'default camera distance')[0];
  const occupied=[];
  for (let i=0;i<50;i++) {
    const spot=nav.courtyardSpawn(occupied);
    assert(!nav.navBlocked(spot.x,spot.z), 'visitor spawned inside an obstacle');
    assert(occupied.every(p => Math.hypot(p[0]-spot.x,p[1]-spot.z)>1.1), 'visitor spawn overlaps another visitor');
    assert(spot.z+Math.cos(.22)*cameraDistance<12, 'default camera enters the gate roof');
    occupied.push([spot.x,spot.z]);
  }
  console.log('PASS: 50 visitors spawn separately with a clear default camera');
}
{
  const others=[{wx:0,wz:25}], start=[0,23], end=[0,27];
  assert(!nav.crowdClear(start,end,others));
  assert(!nav.groundPath(start,[0,25],others));
  const around=nav.groundPath(start,end,others);
  assert(around && around.length>1,'must route around a standing visitor');
  let previous=start;
  for(const p of around){assert(nav.crowdClear(previous,p,others));previous=p;}
  assert(nav.crowdClear([0,25.2],[0,25.4],others),'initial overlaps can separate');
  const pad = nav.ROUND_HALL_MATS[14];
  const path = nav.groundPath(nav.AREA_ENTRY.courtyard, pad);
  assert(path && path.length > 0, 'entrance must reach a hall cushion');
  let from = nav.AREA_ENTRY.courtyard;
  for (const point of path) { assert(nav.segmentClear(from, point), 'hall route crosses an obstacle'); from = point; }
  assert(nav.segmentClear([0,-3.5],[-.95,-3.5]), 'hall doorway must remain open');
  assert.strictEqual(nav.ROUND_HALL_MATS.length, 24, 'round hall must have 24 cushion targets');
  for (const mat of nav.ROUND_HALL_MATS) {
    assert(!nav.navBlocked(...mat), 'cushion target is obstructed');
    assert(nav.groundPath(nav.AREA_ENTRY.courtyard, mat), 'cushion cannot be reached through the doorway');
  }
  const occupied = new Set();
  for (let i=0;i<24;i++) { const seat=nav.firstFreeHallSeat(occupied); assert(!occupied.has(seat) && seat>=0);occupied.add(seat); }
  assert.strictEqual(nav.firstFreeHallSeat(occupied), -1, 'full hall must reject a 25th seat');
  assert.strictEqual(nav.groundPath([-59, 4.5], [-69, 4.5]), null, 'water must be blocked');
  assert.deepStrictEqual(nav.AREA_POS.grove,[64,64]);
  assert.deepStrictEqual(nav.AREA_ENTRY.grove,[64,59]);
  assert.deepStrictEqual(nav.ROAD_LINKS.filter(l=>l.b==='grove').map(l=>l.a).sort(),['bamboo','terrace']);
  for (const [x,z] of [[-6.5,-5.65],[-3.4,-5.7],[9.2,-5.4],[-9.3,4.6],[2,-7],[-8,2],[8,4],[-4,-12],[4,-12]]) {
    assert(nav.navBlocked(64+x,64+z),'grove furniture, rocks and trunks must block walking');
  }
  assert(nav.segmentClear(nav.AREA_ENTRY.grove,nav.AREA_POS.grove),'grove centre must be open from the entrance');
  for (const link of nav.ROAD_LINKS) {
    const paving=nav.pavedPoints(link);
    // Both the direct approach and the side branch must meet the same platform edge.
    for(const [area,edge] of [['hall',[0,nav.HALL_DECK_FRONT]],['tea',[-64,-58.08]]]){
      if(link.a===area || link.b===area){
        const end=link.a===area?0:-1;
        assert.deepStrictEqual(link.p.at(end),nav.AREA_ENTRY[area]);
        assert.deepStrictEqual(paving.at(end),edge,'outdoor paving must end at the threshold of '+area);
      }
    }
    let last = link.p[0];
    for (const point of link.p.slice(1)) {
      assert(nav.segmentClear(last,point), `paving crosses an obstacle on ${link.a}–${link.b}`);
      if (link.b==='grove') {
        const dx=point[0]-last[0],dz=point[1]-last[1],length=Math.hypot(dx,dz);
        for (const edge of [-1.2,1.2]) {
          const offset=([x,z])=>[x+edge*dz/length,z-edge*dx/length];
          assert(nav.segmentClear(offset(last),offset(point)), 'grove path must clear obstacles at both edges');
        }
      }
      const leg = nav.groundPath(last, point);
      assert(leg, `road ${link.a}-${link.b} must remain walkable`);
      let here = last;
      for (const p of leg) { assert(nav.segmentClear(here, p), 'road crosses an obstacle'); here = p; }
      last = point;
    }
  }
  for (const fromArea of Object.keys(nav.AREA_ENTRY)) for (const toArea of Object.keys(nav.AREA_ENTRY)) {
    if (fromArea===toArea) continue;
    let here=nav.AREA_ENTRY[fromArea];
    const route=nav.routeBetween(fromArea,toArea);
    assert(route, `${fromArea} cannot reach ${toArea}`);
    assert.deepStrictEqual(route.at(-1),nav.AREA_ENTRY[toArea]);
    const keys=[here,...route].map(p=>p.join(','));
    assert.equal(new Set(keys).size,keys.length,`${fromArea} to ${toArea} doubles back at a junction`);
    for (const point of route) { assert(nav.groundPath(here,point), `${fromArea} to ${toArea} has a blocked segment`); here=point; }
  }
  assert(nav.GROVE_TREES.every(([x,z])=>nav.navBlocked(x,z)), 'grove trunks must block walking');
  assert(nav.BAMBOO_STEMS.every(s => nav.navBlocked(s[0], s[1])), 'visible bamboo must block walking');
  assert(nav.validMove([0, 15.5], [0, 15.2], 100), 'normal step must be accepted');
  assert(!nav.validMove([0, 15.5], [0, -8], 100), 'teleport into hall must be rejected');
  assert(!nav.validMove([10, -10.5], [0, -10.5], 10000), 'crossing a hall wall must be rejected');
  console.log('PASS: shared navigation reaches the hall, blocks water and wall crossings, and keeps every road open');
}
}
main().catch(err => { console.error(err); process.exitCode = 1; });
