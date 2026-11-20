import { woodenTap,practiceEvent } from './practice-tools.mjs';

const $=id=>document.getElementById(id);
const words={
  zh:['方寸之间','木鱼','念珠','敲木鱼','拨念珠','轻点木鱼，按自己的节奏敲。','左右拨动木珠，也可以轻点一颗。','本次敲击','本次拨珠','声音开启','已静音','去圆殿坐一会儿 →','回到殿内','敲一下木鱼','拨一颗念珠'],
  en:['Stillroom','Wooden fish','Beads','Tap the wooden fish','Turn the beads','Tap at your own pace.','Slide left or right, or tap to turn one bead.','taps this session','beads this session','Sound on','Muted','Sit in the round hall →','Back to the hall','Strike the wooden fish','Turn one bead'],
  ko:['고요한 방','목탁','염주','목탁 두드리기','염주 굴리기','원하는 속도로 목탁을 가볍게 두드려 보세요.','좌우로 밀거나 살짝 눌러 한 알씩 굴려 보세요.','이번 두드림','이번에 굴린 알','소리 켜짐','음소거','원형 법당에 앉으러 가기 →','법당으로 돌아가기','목탁 한 번 두드리기','염주 한 알 굴리기']
};
const query=new URLSearchParams(location.search);
let savedLang='',sound=true;
try {savedLang=localStorage.getItem('stillroom-lang');sound=localStorage.getItem('stillroom-practice-muted')!=='1';} catch {}
const lang=[query.get('lang'),savedLang,navigator.language].map(v=>(v||'').slice(0,2)).find(v=>words[v])||'zh';
const w=words[lang],embedded=window.parent!==window && query.get('embed')==='1';
const instrument=$('instrument'),count=[0,0],pitch=32;
let mode=query.get('mode')==='beads'?1:0,phase=0,drag=null,audio,animation,level=1;
if (embedded) {
  const initial=Number(query.get('level'));
  if (query.has('level') && Number.isFinite(initial)) level=Math.max(0,Math.min(1,initial));
}
function refresh() {
  document.documentElement.lang=lang;document.title=w[mode?4:3]+' · '+w[0];
  $('brand').textContent=w[0];$('wood').textContent=w[1];$('beads').textContent=w[2];
  $('wood').setAttribute('aria-pressed',String(!mode));$('beads').setAttribute('aria-pressed',String(!!mode));
  $('heading').textContent=w[3+mode];$('instruction').textContent=w[5+mode];$('unit').textContent=w[7+mode];
  $('sound').textContent=w[sound?9:10];$('sound').setAttribute('aria-pressed',String(sound));
  $('hall').textContent=w[embedded?12:11];$('hall').href='/quiet?practice=hall&lang='+lang;
  instrument.setAttribute('aria-label',w[13+mode]);instrument.style.touchAction=mode?'none':'manipulation';
  $('fish').hidden=!!mode;$('bead-scene').hidden=!mode;$('count').textContent=count[mode];
  if (mode) drawBeads(); else if (!embedded) practiceEvent('open');
}
function drawBeads(offset=0) {
  const g=$('bead-scene').getContext('2d'),n=18;
  g.clearRect(0,0,840,500);g.save();g.scale(2,2);g.translate(210,124);
  g.strokeStyle='#775231';g.lineWidth=4;g.beginPath();g.ellipse(0,0,157,76,0,0,2*Math.PI);g.stroke();
  const beads=Array.from({length:n},(_,i)=>{
    const a=2*Math.PI*(i-phase-offset)/n;
    return {i,x:157*Math.cos(a),y:76*Math.sin(a),r:18+3*Math.sin(a)};
  }).sort((a,b)=>a.y-b.y);
  for (const {i,x,y,r} of beads) {
    const grad=g.createRadialGradient(x-r*.32,y-r*.42,1,x,y,r);
    grad.addColorStop(0,i===0?'#f2d6a0':'#d8ae78');grad.addColorStop(.35,i===0?'#ce9c56':'#ab7849');grad.addColorStop(.8,'#764d32');grad.addColorStop(1,'#442d23');
    g.fillStyle=grad;g.beginPath();g.arc(x,y,r,0,2*Math.PI);g.fill();
    g.strokeStyle='#50362144';g.lineWidth=.8;
    for(let j=-1;j<2;j++){g.beginPath();g.ellipse(x+j*4,y,r*(.48+j*.09),r*.91,-.44+i*.15,.2,2.76);g.stroke();}
  }
  g.restore();
}
function add(steps=1) {
  count[mode]+=Math.abs(steps);$('count').textContent=count[mode];
  if (sound && level>0) {
    try {audio ||= new (window.AudioContext||window.webkitAudioContext)();woodenTap(audio,audio.destination,!!mode,level);} catch {}
  }
  if (mode) {phase=(phase+steps)%18;drawBeads();return;}
  if (!embedded) practiceEvent('strike');
  else parent.postMessage('stillroom-practice-strike',location.origin);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    animation?.cancel();
    animation=$('mallet').animate([{transform:'rotate(-30deg)'},{transform:'rotate(-57deg)',offset:.23},{transform:'rotate(-30deg)'}],{duration:210});
  }
}
function setMode(next) {
  if (next===mode) return;
  drag=null;mode=next;refresh();
}
$('wood').onclick=()=>setMode(0);$('beads').onclick=()=>setMode(1);
$('sound').onclick=()=>{
  sound=!sound;try{localStorage.setItem('stillroom-practice-muted',sound?'0':'1');}catch{}
  refresh();
};
instrument.addEventListener('click',e=>{if (!mode||e.detail===0) add();});
instrument.onpointerdown=e=>{
  if (!mode || drag || e.button!==0) return;
  instrument.setPointerCapture(e.pointerId);
  drag={id:e.pointerId,anchor:e.clientX,start:e.clientX,moved:false};
};
function move(e) {
  if (!drag||e.pointerId!==drag.id) return;
  drag.moved ||= Math.abs(e.clientX-drag.start)>6;
  const delta=e.clientX-drag.anchor,steps=Math.trunc(delta/pitch);
  if (steps) {add(steps);drag.anchor+=steps*pitch;}
  drawBeads((e.clientX-drag.anchor)/pitch);
}
instrument.onpointermove=move;
instrument.onpointerup=e=>{
  if (!drag||e.pointerId!==drag.id) return;
  move(e);if(!drag.moved)add();drag=null;drawBeads();
};
instrument.onlostpointercapture=instrument.onpointercancel=()=>{drag=null;if(mode)drawBeads();};
$('hall').onclick=e=>{
  if (embedded) {e.preventDefault();parent.postMessage('stillroom-practice-close',location.origin);}
  else {try{
    if(count[0]) sessionStorage.setItem('stillroom-practice-arrival',new Date().toISOString().slice(0,10));
    else sessionStorage.removeItem('stillroom-practice-arrival');
  }catch{}}
};
document.addEventListener('keydown',e=>{if(embedded&&e.key==='Escape')parent.postMessage('stillroom-practice-close',location.origin);});
refresh();
