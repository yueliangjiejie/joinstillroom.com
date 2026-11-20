// The textured horse faces +Z. Bind in model metres after its quantization transform.
import {Bone,Matrix4,Skeleton,SkinnedMesh,Sphere,Uint8BufferAttribute,Vector3} from './vendor/three.module.js';

function smooth(a,b,x){
  const t=Math.max(0,Math.min(1,(x-a)/(b-a)));
  return t*t*(3-2*t);
}

export function bindHorse(model){
  const source=model.getObjectByProperty('isMesh',true),geometry=source.geometry;
  source.updateMatrix();
  const bones=[],inverse=[];
  function joint(name,x,y,z,parent){
    const bone=new Bone(),point=new Vector3(x,y,z);
    bone.name=name;bone.position.copy(point);
    if(parent){bone.position.sub(parent.point);parent.bone.add(bone);}
    const index=bones.length;bones.push(bone);
    inverse.push(new Matrix4().makeTranslation(-x,-y,-z).multiply(source.matrix));
    return {bone,point,index};
  }
  const body=joint('Body',0,0,0),neck=joint('Neck',0,.48,.12,body);
  const head=joint('Head',0,.76,.255,neck),tail=joint('Tail',0,.50,-.32,body);
  const tip=joint('TailTip',.015,.33,-.365,tail);
  const legs=['ForeL','ForeR','HindL','HindR'].map((name,i)=>{
    const x=i%2?-.075:.075,front=i<2;
    const hip=joint(name,x,.39,front?.11:-.215,body);
    const knee=joint(name+'Knee',x,.16,front?.092:-.285,hip);
    return {hip,knee};
  });
  const pos=geometry.attributes.position,p=new Vector3();
  const ids=new Uint8Array(pos.count*4),weights=new Uint8Array(pos.count*4);
  for(let i=0;i<pos.count;i++){
    p.fromBufferAttribute(pos,i).applyMatrix4(source.matrix);
    let a,b,amount,distal;
    if(p.z>-.02 && p.y>.42){
      a=neck;b=head;
      amount=smooth(.45,.62,p.y)*smooth(-.015,.12,p.z);
      distal=smooth(.19,.31,p.z)*smooth(.52,.67,p.y);
    }else if(p.z<-.30 && p.y>.155){
      a=tail;b=tip;
      amount=smooth(.30,.365,-p.z)*(1-smooth(.47,.545,p.y))*smooth(.155,.19,p.y);
      distal=1-smooth(.28,.39,p.y);
    }else{
      const leg=legs[(p.z<-.06?2:0)+(p.x<0?1:0)];
      a=leg.hip;b=leg.knee;
      amount=(1-smooth(.245,.39,p.y))*smooth(.02,.105,Math.abs(p.z+.06));
      distal=1-smooth(.12,.205,p.y);
    }
    const k=4*i,total=Math.round(255*amount),lower=Math.round(total*distal);
    ids[k]=body.index;ids[k+1]=a.index;ids[k+2]=b.index;
    weights[k]=255-total;weights[k+1]=total-lower;weights[k+2]=lower;
  }
  geometry.setAttribute('skinIndex',new Uint8BufferAttribute(ids,4));
  geometry.setAttribute('skinWeight',new Uint8BufferAttribute(weights,4,true));
  const mesh=new SkinnedMesh(geometry,source.material),parent=source.parent;
  mesh.name='WhiteDragonHorse';mesh.castShadow=source.castShadow;mesh.receiveShadow=source.receiveShadow;
  mesh.boundingSphere=new Sphere(new Vector3(0,.46,0),.78);
  parent.remove(source);parent.add(mesh,body.bone);mesh.bind(new Skeleton(bones,inverse),new Matrix4());
  return {neck:neck.bone,head:head.bone,tail:tail.bone,tip:tip.bone,
    legs:legs.map(({hip,knee})=>({hip:hip.bone,knee:knee.bone,restY:hip.bone.position.y}))};
}

export function poseHorse(rig,t,pace,touchAge){
  const dip=(.5+.5*Math.sin(t*.60))**3;
  const greet=touchAge>=0&&touchAge<1.6?Math.sin(Math.PI*touchAge/1.6)**2:0;
  const tilt=.37*dip-.065+.026*Math.sin(t*1.41)-.16*greet;
  rig.neck.rotation.x=tilt;rig.head.rotation.x=.38*tilt;
  rig.head.rotation.y=.065*Math.sin(t*.78)+.095*greet;
  const swish=.12+.21*(.5+.5*Math.sin(t*.83))**3+.25*greet;
  rig.tail.rotation.z=swish*Math.sin(t*3.1);rig.tip.rotation.z=.8*swish*Math.sin(t*3.1-.63);
  for(let i=0;i<rig.legs.length;i++){
    const leg=rig.legs[i],phase=t*6.3+[0,Math.PI,Math.PI/2,1.5*Math.PI][i];
    // A single forehoof lifts and settles; the other three support the idle horse.
    const beat=(t+2.3)%8.8-(i===0?0:4.4);
    const tap=i<2&&beat>=0&&beat<1.05?Math.sin(Math.PI*beat/1.05)**2:0;
    const lift=tap*(1-pace)+Math.max(0,Math.sin(phase))*pace;
    leg.hip.position.y=leg.restY+.010*lift;
    leg.hip.rotation.x=-.20*tap*(1-pace)-.23*Math.sin(phase)*pace;
    leg.knee.rotation.x=.47*lift;
  }
}
