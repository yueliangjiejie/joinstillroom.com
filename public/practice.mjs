import { woodenTap,createRosarySound,practiceEvent } from './practice-tools.mjs';

import {words,bowlWords,backLabels,modes,practiceMode,instrumentCopy} from './practice-copy.mjs';

const $=id=>document.getElementById(id);
const query=new URLSearchParams(location.search);
let savedLang='',sound=true;
try {savedLang=localStorage.getItem('stillroom-lang');sound=localStorage.getItem('stillroom-practice-muted')!=='1';} catch {}
const lang=[query.get('lang'),savedLang,navigator.language].map(v=>(v||'').slice(0,2)).find(v=>words[v])||'zh';
const bowl=bowlWords[lang],w=words[lang],embedded=window.parent!==window && query.get('embed')==='1';
const instrument=$('instrument'),count=[0,0,0];
let mode=practiceMode(query),phase=0,drag=null,audio,animation,level=1;
if (embedded) {
  const initial=Number(query.get('level'));
  if (query.has('level') && Number.isFinite(initial)) level=Math.max(0,Math.min(1,initial));
}
function refresh() {
  document.documentElement.lang=lang;
  const {heading,hint,unit,action}=instrumentCopy(lang,mode);
  document.title=heading+' · '+w[0];$('brand').textContent=w[0];
  modes.forEach((id,i)=>{
    $(id).textContent=i===2?bowl[0]:w[i+1];
    $(id).setAttribute('aria-pressed',String(i===mode));
  });
  $('heading').textContent=heading;
  $('instruction').textContent=hint;
  $('unit').textContent=unit;
  $('sound').hidden=false;
  $('sound').textContent=w[sound?9:10];$('sound').setAttribute('aria-pressed',String(sound));
  $('exit').textContent=backLabels[lang];$('exit').href='/?lang='+lang;
  $('hall').textContent=w[embedded?12:11];$('hall').href='/quiet?practice=hall&lang='+lang;
  instrument.setAttribute('aria-label',action);
  $('fish').hidden=mode!==0;$('bead-scene').hidden=mode!==1;$('bronze').hidden=mode!==2;
  $('count').textContent=count[mode];
  if (mode===1) drawBeads();
  if (!embedded) practiceEvent('open');
}
const beadImage=new Image();
let beadOffset=0;
beadImage.onload=()=>drawBeads(beadOffset);
beadImage.src='/assets/practice/sandalwood.webp';
function drawBeads(offset=0) {
  beadOffset=offset;
  const g=$('bead-scene').getContext('2d');
  g.clearRect(0,0,300,700);
  g.fillStyle='#856242';g.fillRect(147,0,6,700);
  if(!beadImage.naturalWidth)return;
  g.canvas.dataset.painted='1';
  for(let i=-1;i<8;i++){
    const index=((i-phase)%18+18)%18,angle=.22*Math.sin(index*2.4);
    g.save();g.translate(150,(i+offset)*100);g.rotate(angle);
    g.drawImage(beadImage,-49,-49,98,98);g.restore();
  }
}
let output, rimVoice, rosarySound;
function audioOutput(){
  if(!sound || level<=0)return false;
  try{
    if(!audio){
      audio=new (window.AudioContext||window.webkitAudioContext)();
      output=audio.createGain();output.connect(audio.destination);
    }
    if(audio.state==='suspended')audio.resume().catch(()=>{});
    return true;
  }catch{return false;}
}
function ring(rubbing){
  if(!audioOutput())return;
  const now=audio.currentTime;
  if(rubbing && rimVoice && rimVoice.end>now){
    rimVoice.gain.gain.cancelScheduledValues(now);
    rimVoice.gain.gain.setTargetAtTime(.14*level,now,.08);
    rimVoice.gain.gain.setTargetAtTime(.0001,now+.12,.16);
    rimVoice.end=now+.9;rimVoice.nodes.forEach(node=>node.stop(rimVoice.end));
    return;
  }
  const gain=audio.createGain(),duration=rubbing?.9:3.6,end=now+duration;
  gain.connect(output);gain.gain.setValueAtTime(.0001,now);
  gain.gain.exponentialRampToValueAtTime((rubbing?.12:.22)*level,now+(rubbing?.12:.009));
  gain.gain.exponentialRampToValueAtTime(.0001,end);
  const nodes=[174,177,468].map((hz,i)=>{
    const node=audio.createOscillator(),mix=audio.createGain();mix.gain.value=[.55,.27,.12][i];
    node.frequency.value=hz;node.connect(mix);mix.connect(gain);
    node.onended=()=>{node.disconnect();mix.disconnect();if(i===0)gain.disconnect();};
    node.start();node.stop(end);return node;
  });
  if(rubbing)rimVoice={gain,nodes,end};
}
window.addEventListener('pagehide',()=>{finish();quiet();});
function advance(steps=1){
  count[mode]+=Math.abs(steps);$('count').textContent=count[mode];
}
function strike(){
  advance();
  if(mode===2)ring(false);
  else if(audioOutput())woodenTap(audio,output,level);
  if(mode===0){
    if(!embedded)practiceEvent('strike');
    else parent.postMessage('stillroom-practice-strike',location.origin);
  }
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const stick=mode===2?$('striker'):$('mallet');
  animation?.cancel();
  const poses=mode===2
    ? ['rotate(-44deg)','translate(-4%,110%) rotate(-25deg)','rotate(-49deg)']
    : ['rotate(28deg)','rotate(-7deg)','rotate(20deg)'];
  animation=stick.animate(poses.map(transform=>({transform})),{duration:200});
}
function turn(steps){
  advance(steps);phase=(phase+steps)%18;
  if(sound && audioOutput()){
    rosarySound??=createRosarySound(audio,output);
    rosarySound.move(level).catch(()=>{});
  }
}
function nudge(){
  turn(1);drawBeads();
}
function finish(){
  rosarySound?.stop();
  drag=null;$('mallet').style.transform='';
  $('striker').style.left='';$('striker').style.top='';
  if(mode===1)drawBeads();
}
function quiet(){
  rosarySound?.stop();rosarySound=null;
  if(output){output.disconnect();output=audio.createGain();output.connect(audio.destination);}
  rimVoice=null;
}
modes.forEach((id,i)=>$(id).onclick=()=>{
  if(mode===i)return;
  finish();animation?.cancel();quiet();mode=i;refresh();
});
$('sound').onclick=()=>{
  sound=!sound;if(!sound)quiet();
  try{localStorage.setItem('stillroom-practice-muted',sound?'0':'1');}catch{}
  refresh();
};
function rimAngle(e){
  const r=$('rim').getBoundingClientRect();
  const x=(e.clientX-r.left-r.width/2)/(r.width/2);
  const y=(e.clientY-r.top-r.height/2)/(r.height/2);
  const distance=Math.hypot(x,y);
  return distance>=.6 && distance<=1.45?Math.atan2(y,x):null;
}
instrument.onpointerdown=e=>{
  if(drag || e.button!==0)return;
  instrument.setPointerCapture(e.pointerId);
  drag={id:e.pointerId,x:e.clientX,y:e.clientY,anchor:e.clientY,moved:false,hit:false,
    angle:mode===2?rimAngle(e):null,arc:0};
  if(mode!==1)audioOutput();
  if(mode===0){animation?.cancel();$('mallet').style.transform='rotate(30deg)';}
};
function move(e){
  if(!drag || drag.id!==e.pointerId)return;
  const dy=e.clientY-drag.y;
  drag.moved ||= Math.hypot(e.clientX-drag.x,dy)>7;
  if(mode===0 && !drag.hit){
    $('mallet').style.transform='rotate('+Math.max(-7,Math.min(46,30-dy))+'deg)';
    if(dy>=32){drag.hit=true;strike();}
  }else if(mode===1){
    const pitch=$('bead-scene').getBoundingClientRect().height/7;
    const delta=e.clientY-drag.anchor, steps=Math.trunc(delta/pitch);
    if(steps){turn(steps);drag.anchor+=steps*pitch;}
    const offset=(e.clientY-drag.anchor)/pitch;
    drawBeads(offset);
  }else if(mode===2){
    const angle=rimAngle(e), previous=drag.angle;
    drag.angle=angle;
    if(angle===null || previous===null){drag.arc=0;return;}
    const diff=Math.atan2(Math.sin(angle-previous),Math.cos(angle-previous));
    if(Math.abs(diff)>1.4){drag.arc=0;return;}
    if(Math.abs(diff)<.001)return;
    $('striker').style.left=(50+47*Math.cos(angle))+'%';
    $('striker').style.top=(10.1+9.5*Math.sin(angle))+'%';
    ring(true);drag.arc+=diff;
    if(Math.abs(drag.arc)>=Math.PI*2-.015){advance();drag.arc=0;}
  }
}
instrument.onpointermove=move;
instrument.onpointerup=e=>{
  if(!drag || drag.id!==e.pointerId)return;
  move(e);
  const tapped=!drag.moved;
  finish();
  if(tapped)tapOnce();
};
instrument.onpointercancel=instrument.onlostpointercapture=e=>{if(drag?.id===e.pointerId)finish();};
/* 单拨一次（触屏轻点或键盘 Enter 合成点击）：念珠给一小段短音后收尾，木鱼给一记短敲 */
function tapOnce(){
  if(mode===1){nudge();setTimeout(()=>rosarySound?.stop(),700);}
  else strike();
}
instrument.onclick=e=>{if(e.detail===0)tapOnce();};
$('exit').onclick=e=>{
  if(!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && history.length>1 &&
     document.referrer && new URL(document.referrer).origin===location.origin){
    e.preventDefault();history.back();
  }
};
$('hall').onclick=e=>{
  if (embedded) {e.preventDefault();parent.postMessage('stillroom-practice-close',location.origin);}
  else {try{
    if(count[0]) sessionStorage.setItem('stillroom-practice-arrival',new Date().toISOString().slice(0,10));
    else sessionStorage.removeItem('stillroom-practice-arrival');
  }catch{}}
};
document.addEventListener('keydown',e=>{if(embedded&&e.key==='Escape')parent.postMessage('stillroom-practice-close',location.origin);});
refresh();
