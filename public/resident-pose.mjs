// Bind the original textured figures once. Points are in model metres, +Z forward.
import { Bone, Matrix4, Quaternion, Skeleton, SkinnedMesh, Sphere, Uint8BufferAttribute, Vector3 } from './vendor/three.module.js';

const patterns = {
  // Shoulder, elbow, wrist, resting wrist, praying wrist.
  tangseng: [[.126,.649,-.009],[.248,.571,.013],[.356,.552,.042],[.255,.445,.086],[.020,.572,.158]],
  bajie:    [[.188,.667,-.041],[.320,.635,-.045],[.452,.623,-.022],[.329,.440,.086],[.013,.618,.172]],
  shaseng:  [[.162,.690,-.042],[.311,.657,-.047],[.439,.645,-.023],[.304,.449,.078],[.020,.619,.183]],
  wukong:   [[.092,.587,-.002],[.146,.503,.009],[.191,.413,.024],[.191,.413,.024],[.012,.508,.151]]
};
const down = new Vector3(0,-1,0);
const front = new Vector3(0,0,1);
const smooth = (a,b,x) => {
  const t=Math.min(1,Math.max(0,(x-a)/(b-a)));
  return t*t*(3-2*t);
};

function frame(direction, normal) {
  const x=direction.clone().normalize(), z=x.clone().cross(normal).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x,z.clone().cross(x),z));
}

// Bend the elbow out and down, solve for the wrist, then orient the palm independently.
function armPose(shoulder, elbow, wrist, target, side, raised, monkey) {
  if(monkey && !raised)return [new Quaternion(),new Quaternion(),new Quaternion()];
  const upper=elbow.clone().sub(shoulder), lower=wrist.clone().sub(elbow);
  const axis=target.clone().sub(shoulder), span=axis.length();
  axis.normalize();
  const reach=Math.min(span,upper.length()+lower.length()-.0001);
  const along=(upper.lengthSq()-lower.lengthSq()+reach*reach)/(2*reach);
  const pole=raised ? new Vector3(side*.7,-1,-.25) : new Vector3(side*.85,-1,-.15);
  pole.addScaledVector(axis,-pole.dot(axis)).normalize();
  const bend=shoulder.clone().addScaledVector(axis,along)
    .addScaledVector(pole,Math.sqrt(Math.max(0,upper.lengthSq()-along*along)));
  const aim=(from,to)=>frame(to,down).multiply(frame(from,down).invert());
  const upperQ=aim(upper,bend.clone().sub(shoulder));
  const inside=new Vector3(-side,0,0);
  const foreNormal=monkey?inside:down;
  const lowerDir=target.clone().sub(bend);
  const lowerQ=frame(lowerDir,foreNormal).multiply(frame(lower,foreNormal).invert());
  if(!raised)lowerQ.slerp(frame(lowerDir,inside).multiply(frame(lower,front).invert()),.42);

  const restFinger=monkey?new Vector3(side*.014,-.094,.007):new Vector3(side,0,.1);
  const fingers=raised?new Vector3(0,1,.10):new Vector3(side*.05,-1,.12);
  const handQ=frame(fingers,inside).multiply(frame(restFinger,monkey?inside:front).invert());
  // Share idle wrist rotation with the forearm so the hand exits the cuff.
  if(!raised)handQ.slerp(lowerQ,.35);
  return [upperQ,upperQ.clone().invert().multiply(lowerQ),lowerQ.clone().invert().multiply(handQ)];
}

export function bindResident(model,kind) {
  const monkey=kind==='wukong', config=patterns[kind];
  const source=model.getObjectByProperty('isMesh',true), geometry=source.geometry;
  source.updateMatrix();
  const bind=source.matrix.clone(), bones=[], inverses=[];
  function joint(name,point,parent) {
    const bone=new Bone();bone.name=name;bone.position.copy(point);
    if(parent){bone.position.sub(parent.point);parent.bone.add(bone);}
    const index=bones.length;bones.push(bone);
    inverses.push(new Matrix4().makeTranslation(-point.x,-point.y,-point.z).multiply(bind));
    return {bone,point,index};
  }
  const root=joint('Feet',new Vector3());
  const torso=joint('Chest',new Vector3(0,.40,0),root);
  const arms=[-1,1].map(side=>{
    const [s,e,w,idle,pray]=config.map(([x,y,z])=>new Vector3(side*x,y,z));
    const label=side>0?'L':'R',upper=joint('Shoulder'+label,s,torso);
    const lower=joint('Elbow'+label,e,upper),hand=joint('Wrist'+label,w,lower);
    // Gather the hanging fabric about the wrist without scaling the fingers.
    const cuff=monkey?lower:joint('Cuff'+label,w,lower);
    return {bones:[upper,lower,hand],cuff,idle:armPose(s,e,w,idle,side,false,monkey),
      pray:armPose(s,e,w,pray,side,true,monkey)};
  });

  const pos=geometry.attributes.position, sleeve=geometry.attributes._sleeve, palmMask=geometry.attributes._palm, ids=new Uint8Array(pos.count*4);
  const weights=new Uint8Array(pos.count*4), p=new Vector3();
  for(let i=0;i<pos.count;i++){
    p.fromBufferAttribute(pos,i).applyMatrix4(bind);
    const x=Math.abs(p.x), y=p.y, side=p.x<0?0:1, arm=arms[side].bones;
    const limb=sleeve.getX(i);
    const along=monkey?(.587-y)/.174:(x-config[0][0])/(config[2][0]-config[0][0]);
    // The lower edge of Tang's broad sleeve hangs from the forearm as one
    // piece. Blending it across a narrow elbow hinge tears the hanging fabric.
    const wristY=config[2][1];
    const elbow=kind==='tangseng'?1-(1-smooth(.12,.74,along))*smooth(wristY-.20,wristY,y):smooth(.31,.65,along);

    // Only the exposed hand follows wrist rotation. The open cuff continues to hang.
    const palm=monkey?smooth(.78,1.21,along):palmMask.getX(i);
    const trunk=smooth(.31,.49,y);
    const base=i*4, body=Math.round(255*(1-limb)), feet=Math.round(body*(1-trunk));
    const atWrist=along>(monkey?.72:.76), proximal=atWrist?1-palm:1-elbow;
    const first=Math.round((255-body)*proximal);
    ids[base]=root.index;ids[base+1]=torso.index;
    ids[base+2]=atWrist?arms[side].cuff.index:arm[0].index;
    ids[base+3]=atWrist?arm[2].index:arms[side].cuff.index;
    weights[base]=feet;weights[base+1]=body-feet;
    weights[base+2]=first;weights[base+3]=255-body-first;
  }
  geometry.setAttribute('skinIndex',new Uint8BufferAttribute(ids,4));
  geometry.setAttribute('skinWeight',new Uint8BufferAttribute(weights,4,true));
  const mesh=new SkinnedMesh(geometry,source.material);
  mesh.name=kind;mesh.boundingSphere=new Sphere(new Vector3(0,.55,0),.85);
  const parent=source.parent;parent.remove(source);parent.add(mesh,root.bone);
  mesh.bind(new Skeleton(bones,inverses),new Matrix4());
  function pose(hands,bow){
    torso.bone.rotation.x=bow*.32;
    for(const arm of arms){
      arm.bones.forEach(({bone},i)=>bone.quaternion.slerpQuaternions(arm.idle[i],arm.pray[i],hands));
      if(!monkey)arm.cuff.bone.scale.y=1-(1-hands)*(kind==='tangseng'?.48:.38);
    }
  }
  pose(0,0);
  return pose;
}

export const saluteSeconds=2.5;
export function saluteAt(t){
  const hands=smooth(0,.68,t)*(1-smooth(1.86,saluteSeconds,t));
  const bow=smooth(.62,1.17,t)*(1-smooth(1.41,1.92,t));
  return [hands,bow];
}
