// The map, visible paths, click-to-walk and both multiplayer engines use this world layout.
export const AREA_POS = {
  courtyard: [0, 0], hall: [0, -64], bamboo: [64, 0],
  stream: [-64, 0], terrace: [0, 64], tea: [-64, -64], grove: [64, 64]
};
export const AREA_ENTRY = {
  courtyard: [0, 15.5], hall: [0, -59.5], bamboo: [64, 4.5],
  stream: [-59, 4.5], terrace: [10, 62.5], tea: [-64, -59.5], grove: [64, 59]
};
// Shared junctions keep the map route and the visible forks on the same centreline.
const courtApproach = [[0,15.5],[0,18]];
export const HALL_DECK_FRONT = -51.5;
const hallApproach = [AREA_ENTRY.hall,[0,HALL_DECK_FRONT],[0,-48]];
const teaApproach = [AREA_ENTRY.tea,[-64,-58.08],[-64,-55],[-63.7,-53.2],[-62.8,-51.8],[-61.1,-51],[-59,-51]];
export const ROAD_LINKS = [
  { a: 'courtyard', b: 'hall', p: [...courtApproach,[-12,18],[-14,17.4],[-15,15.6],[-15,-42],[-14.5,-44],[-13,-45.6],[-5,-47.6],[-2.5,-48],...hallApproach.slice().reverse()] },
  { a: 'courtyard', b: 'bamboo', p: [...courtApproach,[10,18],[31,16],[45,16],[61,18],[63,17.2],[64,15],[64,4.5]] },
  { a: 'courtyard', b: 'stream', p: [...courtApproach,[-12,18],[-32,19.5],[-56,18],[-58,17.2],[-59,15],[-59,4.5]] },
  { a: 'courtyard', b: 'terrace', p: [...courtApproach,[10,18],[11.5,31],[12,46],[12,62.5],AREA_ENTRY.terrace] },
  { a: 'stream', b: 'tea', p: [[-59,4.5],[-59,-19],[-57.8,-34],[-59,-51],...teaApproach.slice(0,-1).reverse()] },
  { a: 'hall', b: 'tea', p: [...hallApproach,[-2.5,-48],[-27,-50.8],[-43,-51],...teaApproach.slice().reverse()] },
  { a: 'bamboo', b: 'grove', p: [AREA_ENTRY.bamboo,[64,36],[63.15,57.5],AREA_ENTRY.grove] },
  { a: 'terrace', b: 'grove', p: [AREA_ENTRY.terrace,[12,62.5],[30,62.5],[48,62.5],[59,62.2],[61.5,61.5],AREA_ENTRY.grove] }
];
// Navigation continues onto the two decks. The outdoor paving stops at their thresholds.
export function pavedPoints(link) {
  return link.p.filter(p => p !== AREA_ENTRY.hall && p !== AREA_ENTRY.tea);
}
export const HALL_PAD_X = [-2.75,-1.95,-1.15,1.15,1.95,2.75];
export const HALL_PAD_Z = [-.375,.625,1.625,2.625];
export const ROUND_HALL_SCALE = 1.6;
export const ROUND_HALL_CENTER_Z = -10.5;
export const ROUND_HALL_MATS = HALL_PAD_Z.flatMap(z => HALL_PAD_X.map(x => [x*ROUND_HALL_SCALE,ROUND_HALL_CENTER_Z+z*ROUND_HALL_SCALE]));
export const HALL_SEAT_ORDER = [14,15,8,9,20,21,13,16,7,10,19,22,12,17,6,11,18,23,2,3,1,4,0,5];
export function firstFreeHallSeat(occupied) {
  return HALL_SEAT_ORDER.find(i => !occupied.has(i)) ?? -1;
}

export function routeBetween(from,to) {
  const ids=Object.keys(AREA_ENTRY),dist={},prev={},done={};
  ids.forEach(id => {dist[id]=Infinity;});dist[from]=0;
  while (true) {
    let cur=null;
    ids.forEach(id => {if(!done[id]&&(cur===null||dist[id]<dist[cur]))cur=id;});
    if(cur===null||dist[cur]===Infinity||cur===to)break;
    done[cur]=true;
    ROAD_LINKS.forEach(link => {
      const other=link.a===cur?link.b:link.b===cur?link.a:null;
      if(!other||done[other])return;
      let cost=0;for(let i=1;i<link.p.length;i++)cost+=Math.hypot(link.p[i][0]-link.p[i-1][0],link.p[i][1]-link.p[i-1][1]);
      if(dist[cur]+cost<dist[other]){dist[other]=dist[cur]+cost;prev[other]={id:cur,link};}
    });
  }
  const edges=[];let at=to;
  while(at!==from&&prev[at]){edges.unshift({from:prev[at].id,link:prev[at].link});at=prev[at].id;}
  if(at!==from)return null;
  const route=[];edges.forEach(edge => {
    const points=edge.link.a===edge.from?edge.link.p:edge.link.p.slice().reverse();
    // Two roads often share the last metres into an area. Turn at the
    // junction instead of walking the shared approach twice in reverse.
    for (const point of points.slice(1)) {
      const previous=route.at(-2);
      if (previous && previous[0]===point[0] && previous[1]===point[1]) route.pop();
      else route.push(point);
    }
  });
  return route;
}
const AV_R = .55;
export const STREAM_BRIDGE_Z = 9.5;
// Shared by the 3D tree trunks and pathfinding, in world coordinates.
export const GROVE_TREES=[[60,52],[68,52],[56,66],[72,68],[59,46],[69,43],[58,36],[70,34],[59,29],[69,25],[58,21],[71,18]];
export const AREA_BLOCK = {
  courtyard: { circles: [[-3.4,-3,.55],[3.4,-3,.55],[-4.3,13,.6],[4.3,13,.6],[-7,5,1.1],[0,-15.46,1.35],[-2.96,-15.38,1.2],[2.96,-15.38,1.2],[-4.96,-13.38,.5],[4.96,-13.38,.5]] },
  hall: { circles: [[-9,-9,.7],[-9,-3,.7],[-9,3,.7],[-9,9,.7],[9,-9,.7],[9,-3,.7],[9,3,.7],[9,9,.7]] },
  bamboo: { circles: [[-2,-6,.55],[3,-5.2,.65]] },
  stream: { rects: [[-9.7,-13.2,-.3,STREAM_BRIDGE_Z-1.23],[-9.7,STREAM_BRIDGE_Z+1.23,-.3,13.2]], circles: [[7,-8,.9],[8,7,.9],[3,11,.9],[2,-3,.55],[.4,-4,.65]] },
  terrace: { rects: [[-7.2,-5.7,7.2,-4.3],[-7.2,4.3,7.2,5.7]], circles: [[-8,0,.55],[8,0,.55],[6,3,.55]] },
  tea: { rects: [[-5.2,-1.4,5.2,1.4],[-9,-12,9,-3.3]], circles: [[-6.5,-3.5,.7],[6.5,-3.5,.7],[-6.5,3.5,.7],[6.5,3.5,.7],[-6.8,3.2,.55],[6.8,3.2,.55],[4.2,2.2,.5],[5.5,4.2,.6],[-5.5,4.2,.6]] },
  grove: { rects: [[-8.4,-6.4,-4.6,-4.9]], circles: [[-3.4,-5.7,.6],[9.2,-5.4,.55],[-9.3,4.6,.5],[2,-7,.85],[-3.05,-9.5,.32],...GROVE_TREES.map(([x,z])=>[x-64,z-64,.65])] }
};
for (let i = 0; i < 10; i++) {
  const a = i / 10 * Math.PI * 2;
  AREA_BLOCK.courtyard.circles.push([Math.cos(a)*8.08, -10.5+Math.sin(a)*8.08, .48]);
}
// Fixed coordinates are essential: random bamboo produced a different collision map per visitor.
export const BAMBOO_STEMS = [];
for (let i = 0; i < 34; i++) {
  const x = 64 + (Math.sin((i+1)*127.1)*43758.5453 % 1) * 11;
  const z = (Math.sin((i+1)*311.7)*17341.391 % 1) * 11;
  if (Math.abs(x-64) >= 2.2) BAMBOO_STEMS.push([x,z,.72]);
}

export function resolveSpot(lx,lz,areaId) {
  const block = AREA_BLOCK[areaId];
  lx = Math.max(-10.2,Math.min(10.2,lx));
  lz = areaId === 'courtyard' ? Math.max(-14.8,Math.min(16,lz)) : Math.max(-6.9,Math.min(4.9,lz));
  if (!block) return {x:lx,z:lz};
  let x=lx, y=lz;
  for (let k=0;k<3;k++) {
    if (block.rects) for (const r of block.rects) {
      if (x>r[0]-AV_R && x<r[2]+AV_R && y>r[1]-AV_R && y<r[3]+AV_R) {
        const dl=x-(r[0]-AV_R),dr=r[2]+AV_R-x,dn=y-(r[1]-AV_R),df=r[3]+AV_R-y;
        const m=Math.min(dl,dr,dn,df);
        if (m===df) y=r[3]+AV_R; else if (m===dn) y=r[1]-AV_R;
        else if (m===dr) x=r[2]+AV_R; else x=r[0]-AV_R;
      }
    }
    if (block.circles) for (const c of block.circles) {
      const rr=c[2]+AV_R,dx=x-c[0],dy=y-c[1],d=Math.hypot(dx,dy);
      if (d<rr && d>1e-4) { x=c[0]+dx/d*rr;y=c[1]+dy/d*rr; }
      else if (d<=1e-4) x=c[0]+rr;
    }
    if (areaId==='courtyard') {
      const dz=y+10.5,rd=Math.hypot(x,dz);
      if (rd>6.7 && rd<7.95 && !(dz>6 && Math.abs(x)<2.6)) {
        const edge=rd<7.3?6.7:7.95;
        x=x/rd*edge;y=-10.5+dz/rd*edge;
      }
    }
  }
  return {x,z:y};
}

// Keep new visitors inside the gate. The default camera sits behind them;
// spawning near the gate put the camera inside its roof and blocked the scene.
export function courtyardSpawn(occupied) {
  for (const z of [0,1.5,3,4.5]) for (const col of [0,-1,1,-2,2,-3,3,-4,4,-5,5,-6,6,-7,7]) {
    const spot=resolveSpot(col*1.3,z,'courtyard');
    if (navBlocked(spot.x,spot.z)) continue;
    if (occupied.every(p => Math.hypot(p[0]-spot.x,p[1]-spot.z)>1.1)) return spot;
  }
  return resolveSpot(0,0,'courtyard');
}

export function navBlocked(x,z) {
  if (Math.abs(x)>120 || Math.abs(z)>120) return true;
  for (const [id,pos] of Object.entries(AREA_POS)) {
    const lx=x-pos[0],lz=z-pos[1],b=AREA_BLOCK[id];
    if (Math.abs(lx)>18 || Math.abs(lz)>(id==='grove'?48:19)) continue;
    if (b.rects) for (const r of b.rects)
      if (lx>r[0]-AV_R && lx<r[2]+AV_R && lz>r[1]-AV_R && lz<r[3]+AV_R) return true;
    if (b.circles) for (const c of b.circles)
      if (Math.hypot(lx-c[0],lz-c[1])<c[2]+AV_R) return true;
    if (id==='courtyard') {
      const d=Math.hypot(lx,lz+10.5);
      if (d>6.7 && d<7.95 && !(lz+10.5>6 && Math.abs(lx)<2.6)) return true;
    }
  }
  if (Math.hypot(x+11,z-9)<2.1 || Math.hypot(x-11,z-9)<1.3) return true;
  for (const stem of BAMBOO_STEMS) if (Math.hypot(x-stem[0],z-stem[1])<stem[2]) return true;
  return false;
}

export function segmentClear(a,b) {
  if (navBlocked(a[0],a[1]) || navBlocked(b[0],b[1])) return false;
  const n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.5));
  for (let i=1;i<n;i++) if (navBlocked(a[0]+(b[0]-a[0])*i/n,a[1]+(b[1]-a[1])*i/n)) return false;
  return true;
}

// Sweep the step against people, including between network updates. Allow a
// visitor who starts overlapped to walk out without moving closer first.
export function crowdClear(from,to,others) {
  const dx=to[0]-from[0],dz=to[1]-from[1],lengthSq=dx*dx+dz*dz;
  for (const other of others) {
    const x=other.wx-from[0],z=other.wz-from[1],radius=other.clearance || .78;
    const projection=x*dx+z*dz;
    if (lengthSq && projection<=0) continue;
    const t=lengthSq?Math.min(1,Math.max(0,projection/lengthSq)):0;
    if ((x-t*dx)**2+(z-t*dz)**2<radius*radius) return false;
  }
  return true;
}

export function groundPath(start,end,others) {
  const clear = others?.length ? (a,b) => crowdClear(a,b,others) && segmentClear(a,b) : segmentClear;
  if (navBlocked(end[0],end[1]) || (others?.length && !crowdClear(end,end,others))) return null;
  if (clear(start,end)) return [end];
  const step=1.5,x0=Math.floor((Math.min(start[0],end[0])-12)/step),x1=Math.ceil((Math.max(start[0],end[0])+12)/step);
  const z0=Math.floor((Math.min(start[1],end[1])-12)/step),z1=Math.ceil((Math.max(start[1],end[1])+12)/step);
  const w=x1-x0+1,count=w*(z1-z0+1),prev=new Int32Array(count),queue=new Int32Array(count);
  prev.fill(-1);
  const key=(ix,iz)=>(iz-z0)*w+ix-x0;
  const point=k=>[(x0+k%w)*step,(z0+Math.floor(k/w))*step];
  const sx=Math.round(start[0]/step),sz=Math.round(start[1]/step),ex=Math.round(end[0]/step),ez=Math.round(end[1]/step);
  let source=key(sx,sz),goal=key(ex,ez),head=0,tail=0;
  if (navBlocked(sx*step,sz*step) || !clear(start,[sx*step,sz*step])) {
    let best=Infinity;
    for (let ax=sx-2;ax<=sx+2;ax++) for (let az=sz-2;az<=sz+2;az++) {
      const d=Math.hypot(ax*step-start[0],az*step-start[1]);
      if (d<best && clear(start,[ax*step,az*step])) {best=d;source=key(ax,az);}
    }
    if (best===Infinity) return null;
  }
  if (navBlocked(ex*step,ez*step) || !clear([ex*step,ez*step],end)) {
    let best=Infinity;
    for (let gx=ex-2;gx<=ex+2;gx++) for (let gz=ez-2;gz<=ez+2;gz++) {
      const d=Math.hypot(gx*step-end[0],gz*step-end[1]);
      if (d<best && clear([gx*step,gz*step],end)) {best=d;goal=key(gx,gz);}
    }
    if (best===Infinity) return null;
  }
  queue[tail++]=source;prev[source]=source;
  const dirs=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
  while (head<tail && prev[goal]===-1) {
    const here=queue[head++],ix=x0+here%w,iz=z0+Math.floor(here/w);
    for (const dir of dirs) {
      const nx=ix+dir[0],nz=iz+dir[1];
      if (nx<x0 || nx>x1 || nz<z0 || nz>z1) continue;
      const next=key(nx,nz);if (prev[next]!==-1 || navBlocked(nx*step,nz*step)) continue;
      if (dir[0] && dir[1] && (navBlocked(nx*step,iz*step) || navBlocked(ix*step,nz*step))) continue;
      if (!clear([ix*step,iz*step],[nx*step,nz*step])) continue;
      prev[next]=here;queue[tail++]=next;
    }
  }
  if (prev[goal]===-1) return null;
  const path=[];
  for (let at=goal;at!==source;at=prev[at]) path.push(point(at));
  path.reverse();path.unshift(point(source));path.push(end);
  return path;
}

export function validMove(from,to,elapsedMs) {
  if (!to || !Number.isFinite(to[0]) || !Number.isFinite(to[1]) || navBlocked(to[0],to[1])) return false;
  if (!from || !Number.isFinite(from[0]) || !Number.isFinite(from[1])) return true;
  const distance=Math.hypot(to[0]-from[0],to[1]-from[1]);
  return distance<=.45+Math.min(500,Math.max(0,elapsedMs))*.005 && segmentClear(from,to);
}
