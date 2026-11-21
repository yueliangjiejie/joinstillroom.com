import { woodenTap,practiceEvent } from './practice-tools.mjs';

const $=id=>document.getElementById(id);
const words={
  zh:['方寸之间','木鱼','念珠','敲木鱼','拨念珠','按住提槌，向下敲击，也可以轻点。','用拇指上下拨珠，每拨过一颗记一次。','本次敲击','本次拨珠','声音开启','已静音','去圆殿坐一会儿 →','返回场景','敲一下木鱼','拨一颗念珠'],
  en:['Stillroom','Wooden fish','Beads','Tap the wooden fish','Turn the beads','Hold to lift the mallet, then stroke down or tap.','Draw the strand up or down, one bead at a time.','taps this session','beads this session','Sound on','Muted','Sit in the round hall →','Back to the garden','Strike the wooden fish','Turn one bead'],
  ko:['고요한 방','목탁','염주','목탁 두드리기','염주 굴리기','눌러 채를 들고 아래로 내리거나 가볍게 두드리세요.','엄지로 위아래로 밀어 한 알씩 굴려 보세요.','이번 두드림','이번에 굴린 알','소리 켜짐','음소거','원형 법당에 앉으러 가기 →','정원으로 돌아가기','목탁 한 번 두드리기','염주 한 알 굴리기']
};
const bowlWords={
  zh:['颂钵','鸣钵','轻敲听余音，沿钵口缓缓画圈。','本次敲击与绕圈'],
  en:['Singing bowl','Sound the bowl','Tap to strike, or trace the rim slowly.','strikes and turns'],
  ko:['싱잉볼','싱잉볼 울리기','가볍게 두드리거나 테두리를 따라 천천히 원을 그리세요.','타격 및 회전 횟수']
};
const query=new URLSearchParams(location.search);
let savedLang='',sound=true;
try {savedLang=localStorage.getItem('stillroom-lang');sound=localStorage.getItem('stillroom-practice-muted')!=='1';} catch {}
const lang=[query.get('lang'),savedLang,navigator.language].map(v=>(v||'').slice(0,2)).find(v=>words[v])||'zh';
const bowl=bowlWords[lang],w=words[lang],embedded=window.parent!==window && query.get('embed')==='1';
const instrument=$('instrument'),count=[0,0,0], modes=['wood','beads','bowl'];
let mode=Math.max(0,modes.indexOf(query.get('mode'))),phase=0,drag=null,audio,animation,level=1;
if (embedded) {
  const initial=Number(query.get('level'));
  if (query.has('level') && Number.isFinite(initial)) level=Math.max(0,Math.min(1,initial));
}
function refresh() {
  document.documentElement.lang=lang;
  const heading=mode===2?bowl[1]:w[3+mode];
  document.title=heading+' · '+w[0];$('brand').textContent=w[0];
  modes.forEach((id,i)=>{
    $(id).textContent=i===2?bowl[0]:w[i+1];
    $(id).setAttribute('aria-pressed',String(i===mode));
  });
  $('heading').textContent=heading;
  $('instruction').textContent=mode===2?bowl[2]:w[5+mode];
  $('unit').textContent=mode===2?bowl[3]:w[7+mode];
  $('sound').textContent=w[sound?9:10];$('sound').setAttribute('aria-pressed',String(sound));
  $('hall').textContent=w[embedded?12:11];$('hall').href='/quiet?practice=hall&lang='+lang;
  instrument.setAttribute('aria-label',mode===2?bowl[1]:w[13+mode]);
  $('fish').hidden=mode!==0;$('bead-scene').hidden=mode!==1;$('bronze').hidden=mode!==2;
  $('count').textContent=count[mode];
  if (mode===1) drawBeads();
  if (!embedded) practiceEvent('open');
}
function drawBeads(offset=0) {
  const g=$('bead-scene').getContext('2d');
  g.clearRect(0,0,300,700);
  g.fillStyle='#8f7151';g.fillRect(148,0,4,700);
  for(let i=-1;i<8;i++){
    const y=(i+offset)*100, index=((i-phase)%18+18)%18;
    const grad=g.createRadialGradient(133,y-20,1,150,y,49);
    grad.addColorStop(0,index===0?'#edcb8e':'#ba9070');
    grad.addColorStop(.46,index===0?'#ab7944':'#885c3e');
    grad.addColorStop(.89,'#493022');grad.addColorStop(1,'#32241c');
    g.fillStyle=grad;g.beginPath();g.arc(150,y,48,0,2*Math.PI);g.fill();
    g.strokeStyle='#41271955';g.lineWidth=1;
    for(let j=1;j<=10;j++){
      g.beginPath();g.ellipse(150,y,4*j,45,index*.29,.25,2.92);g.stroke();
    }
  }
}
let output, rimVoice;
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
  else if(audioOutput())woodenTap(audio,output,false,level);
  if(mode===0){
    if(!embedded)practiceEvent('strike');
    else parent.postMessage('stillroom-practice-strike',location.origin);
  }
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const stick=mode===2?$('striker'):$('mallet');
  animation?.cancel();
  const poses=mode===2
    ? ['rotate(-44deg)','translate(-4%,110%) rotate(-25deg)','rotate(-38deg)']
    : ['rotate(28deg)','rotate(-7deg)','rotate(20deg)'];
  animation=stick.animate(poses.map(transform=>({transform})),{duration:200});
}
function turn(steps){
  advance(steps);phase=(phase+steps)%18;
  if(audioOutput())woodenTap(audio,output,true,level);
}
function finish(){
  drag=null;$('mallet').style.transform='';
  $('striker').style.left='';$('striker').style.top='';
  if(mode===1)drawBeads();
}
function quiet(){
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
  audioOutput();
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
    drawBeads((e.clientY-drag.anchor)/pitch);
  }else if(mode===2){
    const angle=rimAngle(e), previous=drag.angle;
    drag.angle=angle;
    if(angle===null || previous===null){drag.arc=0;return;}
    const diff=Math.atan2(Math.sin(angle-previous),Math.cos(angle-previous));
    if(Math.abs(diff)>1.4){drag.arc=0;return;}
    if(Math.abs(diff)<.001)return;
    $('striker').style.left=(50+49*Math.cos(angle))+'%';
    $('striker').style.top=(19+18*Math.sin(angle))+'%';
    ring(true);drag.arc+=diff;
    if(Math.abs(drag.arc)>=Math.PI*2-.015){advance();drag.arc=0;}
  }
}
instrument.onpointermove=move;
instrument.onpointerup=e=>{
  if(!drag || drag.id!==e.pointerId)return;
  move(e);
  if(!drag.moved){if(mode===1)turn(1);else strike();}
  finish();
};
instrument.onpointercancel=instrument.onlostpointercapture=e=>{if(drag?.id===e.pointerId)finish();};
instrument.onclick=e=>{if(e.detail===0){if(mode===1){turn(1);drawBeads();}else strike();}};
$('hall').onclick=e=>{
  if (embedded) {e.preventDefault();parent.postMessage('stillroom-practice-close',location.origin);}
  else {try{
    if(count[0]) sessionStorage.setItem('stillroom-practice-arrival',new Date().toISOString().slice(0,10));
    else sessionStorage.removeItem('stillroom-practice-arrival');
  }catch{}}
};
document.addEventListener('keydown',e=>{if(embedded&&e.key==='Escape')parent.postMessage('stillroom-practice-close',location.origin);});
refresh();
