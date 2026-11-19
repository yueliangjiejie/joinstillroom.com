// Exercise the actual quantized meshes and the same skinning math used by Three.js.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BufferAttribute,BufferGeometry,Group,Mesh,Vector3} from './public/vendor/three.module.js';
import {bindResident,saluteAt,saluteSeconds} from './public/resident-pose.mjs';

for(const kind of ['tangseng','wukong','bajie','shaseng']){
  const file=readFileSync(new URL('./public/assets/models/'+kind+'-hy.glb',import.meta.url));
  const end=20+file.readUInt32LE(12),gltf=JSON.parse(file.toString('utf8',20,end));
  const primitive=gltf.meshes[0].primitives[0],geometry=new BufferGeometry();
  function attribute(i,dim){
    const a=gltf.accessors[i],v=gltf.bufferViews[a.bufferView];
    const Type={5121:Uint8Array,5122:Int16Array,5123:Uint16Array}[a.componentType],data=new Type(a.count*dim);
    const start=end+8+v.byteOffset+(a.byteOffset||0),size=Type.BYTES_PER_ELEMENT;
    for(let k=0;k<a.count;k++)for(let c=0;c<dim;c++){
      const off=start+k*(v.byteStride||dim*size)+c*size;
      data[k*dim+c]=size===1?file[off]:a.componentType===5122?file.readInt16LE(off):file.readUInt16LE(off);
    }
    return new BufferAttribute(data,dim,!!a.normalized);
  }
  geometry.setAttribute('position',attribute(primitive.attributes.POSITION,3));
  if(kind!=='wukong')geometry.setAttribute('_palm',attribute(primitive.attributes._PALM,1));
  geometry.setAttribute('_sleeve',attribute(primitive.attributes._SLEEVE,1));
  const source=new Mesh(geometry),node=gltf.nodes[0],model=new Group();
  source.position.fromArray(node.translation);source.quaternion.fromArray(node.rotation);source.scale.fromArray(node.scale);model.add(source);
  const pose=bindResident(model,kind),mesh=model.getObjectByName(kind);
  const wrists=['L','R'].map(s=>model.getObjectByName('Wrist'+s));
  const palmSpan=()=>wrists[0].getWorldPosition(new Vector3()).distanceTo(wrists[1].getWorldPosition(new Vector3()));
  model.updateMatrixWorld(true);const idle=palmSpan();
  pose(...saluteAt(1.3));model.updateMatrixWorld(true);
  assert(palmSpan()<.045 && idle>.28,kind+' must bring its wrists together');
  assert(model.getObjectByName('Chest').rotation.x>.3);
  pose(...saluteAt(saluteSeconds));model.updateMatrixWorld(true);
  assert(Math.abs(palmSpan()-idle)<1e-5);
  {
    const pos=geometry.attributes.position,rest=Array.from({length:pos.count},(_,i)=>new Vector3().fromBufferAttribute(pos,i).applyMatrix4(source.matrix));
    const indices=attribute(primitive.indices,1).array;
    const posed=rest.map(()=>new Vector3());
    const fixedBelow={tangseng:.40,wukong:.445,bajie:.48,shaseng:.535}[kind];
    let maxExtra=0;
    for(let step=0;step<=12;step++){
      pose(step/12,0);model.updateMatrixWorld(true);
      for(let i=0;i<pos.count;i++){
        mesh.getVertexPosition(i,posed[i]);
        if(rest[i].y<fixedBelow && geometry.attributes._sleeve.getX(i)===0)
          assert(posed[i].distanceTo(rest[i])<.00001,kind+' belt, robe or legs pulled by the hands');
      }
      if(step===0 && kind!=='wukong'){
        const sleeve=geometry.attributes._sleeve, palm=geometry.attributes._palm;
        for(const side of [-1,1]){
          const ids=posed.map((_,i)=>i).filter(i=>side*rest[i].x>0);
          const fingers=ids.filter(i=>palm.getX(i)===1 && sleeve.getX(i)===1);
          const tip=Math.min(...fingers.map(i=>posed[i].y));
          const hem=ids.filter(i=>palm.getX(i)<.08 && sleeve.getX(i)>.85);
          assert(hem.length && fingers.length && Math.min(...hem.map(i=>posed[i].y))-tip>.04,kind+' fingers hidden by idle cuff');
          const atTip=i=>posed[i].y>=tip && posed[i].y<tip+.05;
          const robe=ids.filter(i=>atTip(i) && sleeve.getX(i)<.04);
          const innerFinger=Math.min(...fingers.filter(atTip).map(i=>side*posed[i].x));
          assert(robe.length && innerFinger-Math.max(...robe.map(i=>side*posed[i].x))>.04,
            kind+' idle fingers overlap the robe in front view');
        }
      }
      for(let j=0;j<indices.length;j+=3)for(let k=0;k<3;k++){
        const a=indices[j+k],b=indices[j+(k+1)%3];
        const extra=posed[a].distanceTo(posed[b])-rest[a].distanceTo(rest[b]);
        maxExtra=Math.max(maxExtra,extra);
      }
      if(step===0)assert(maxExtra<.04,kind+' standing garment stretched by '+maxExtra+' m');
    }
    assert(maxExtra<(kind==='tangseng'?.07:.045),kind+' salute garment stretched by '+maxExtra+' m');
  }
}
console.log('PASS: four residents salute and release; standing robes and moving sleeves pass for all four');
