const $ = id => document.getElementById(id);
const copy = JSON.parse($('copy').textContent);
const pageTitle=document.title;
const lang=document.documentElement.lang.slice(0,2);
const modes = [...document.querySelectorAll('.modes button')];
const fields = [...document.querySelectorAll('#prefs input')];
const presets = [[25,5,15],[50,10,20]];
const storageKey = 'stillroom-focus-v1';
const defaults = {minutes:presets[0], mode:0, done:0, until:0, paused:0, track:0, volume:30, bell:true};
function read(){
  try { return JSON.parse(localStorage.getItem(storageKey)); } catch { return null; }
}
let state = read() || {...defaults};
function save(){
  try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch {}
}
function select(buttons, index){
  buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
}
const tracks = [...$('tracks').children];
const player = new Audio();
player.loop = true;
let context;
function unlock(){
  if (!state.bell || !window.AudioContext) return;
  try {
    context ||= new AudioContext();
    context.resume().catch(()=>{});
  } catch {}
}
function chime(){
  if (!state.bell || !state.volume || context?.state !== 'running') return;
  const t = context.currentTime;
  for (const [hz,level] of [[523,.17],[1051,.04],[1578,.012]]){
    const note = context.createOscillator(), gain = context.createGain();
    note.frequency.value = hz;
    gain.gain.setValueAtTime(0,t);
    gain.gain.linearRampToValueAtTime(level*state.volume/100,t+.025);
    gain.gain.exponentialRampToValueAtTime(.00001,t+3.5);
    note.connect(gain).connect(context.destination);
    note.start(t); note.stop(t+3.6);
  }
}
function syncSound(){
  player.volume = state.volume/100;
  $('volume').value = state.volume;
  $('bell').checked = state.bell;
  select(tracks,state.track);
  $('sounds').querySelector('span').textContent = state.track ? tracks[state.track].textContent : copy.sounds;
}
function playTrack(){
  $('soundError').hidden = true;
  if (!state.track){ player.pause(); return; }
  const file = state.track===1 ? 'birds' : 'stream';
  const path = '/assets/audio/'+file+'-loop.mp3';
  if (player.getAttribute('src')!==path) player.src = path;
  player.play().catch(e=>{
    if (e.name!=='AbortError' && state.track) $('soundError').hidden = false;
  });
}
tracks.forEach((button,i)=>button.onclick=()=>{
  state.track=i; syncSound(); save(); playTrack();
});
$('volume').oninput=e=>{ state.volume=+e.target.value; player.volume=state.volume/100; save(); };
$('bell').onchange=e=>{ state.bell=e.target.checked; save(); unlock(); };
$('sounds').onclick=()=>$('audioPanel').showModal();
for(const dialog of document.querySelectorAll('dialog')){
  dialog.querySelector('header button').onclick=()=>dialog.close();
  dialog.onclick=e=>{
    if(e.target!==dialog)return;
    const {left,top,right,bottom}=dialog.getBoundingClientRect();
    if(e.clientX<left||e.clientX>right||e.clientY<top||e.clientY>bottom)dialog.close();
  };
}

const image=$('garden'), theme=$('theme');
function labelTheme(){
  const name=image.src.endsWith('/bamboo-dawn.webp') ? copy.dawn : copy.scene;
  theme.querySelector('span').textContent=name;
  theme.setAttribute('aria-label',copy.switchScene+' · '+name);
}
labelTheme();
theme.onclick=async()=>{
  const dawn=!image.src.endsWith('/bamboo-dawn.webp');
  const next=new Image();
  next.src='/assets/practice/'+(dawn?'bamboo-dawn':'moon-garden')+'.webp';
  theme.disabled=true;
  try {
    await next.decode();
    image.src=next.src; labelTheme();
    try {localStorage.setItem('stillroom-garden',dawn?'dawn':'moon');} catch {}
  } catch { $('status').textContent=copy.switchScene+' ↻'; }
  finally { theme.disabled=false; }
};

const pad = n => String(n).padStart(2,'0');
// Attribute a completed interval to the local day it ended, even after a delayed reload.
const dayKey = d => [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');
function recentDays(){
  const today=new Date();
  return Array.from({length:7},(_,i)=>new Date(today.getFullYear(),today.getMonth(),today.getDate()-i));
}
function logFocus(){
  const days=recentDays().map(dayKey), key=dayKey(new Date(state.until));
  const history=state.history ||= {};
  for (const day of Object.keys(history)) if (!days.includes(day)) delete history[day];
  if(!days.includes(key))return;
  const item=history[key] ||= {sessions:0,minutes:0};
  item.sessions++;
  item.minutes+=state.minutes[0];
  state.groveMinutes=(state.groveMinutes||0)+state.minutes[0];
}
const treeKey='stillroom-tree-v1';
const reward=$('reward');
reward.href=document.querySelector('#report a').href;
function growth(){
  let start;
  try{ start=localStorage.getItem(treeKey); }catch{}
  const minutes=Math.max(0,(state.groveMinutes||0)-Number(start));
  const limits=[25,75,150];
  const stage=limits.filter(limit=>minutes>=limit).length;
  const next=limits[stage]?'\n'+copy.growth[4].replace('#',limits[stage]-minutes):'';
  const name=copy.growth[stage];
  $('growth').hidden=start==null;
  $('growth').textContent=name+' · '+minutes+' min'+next;
  reward.querySelector('span').textContent=start==null?copy.grove:name+' · +'+state.minutes[0]+' min';
  reward.title=copy.grove;
  reward.setAttribute('aria-label',start==null?copy.grove:reward.textContent.trim()+' '+copy.grove);
}
function report(){
  growth();
  const rows=recentDays().map(date=>({date,...(state.history?.[dayKey(date)] || {sessions:0,minutes:0})}));
  const total=field=>rows.reduce((n,row)=>n+row[field],0);
  const max=Math.max(1,...rows.map(row=>row.minutes));
  $('count').textContent=total('sessions');
  $('duration').textContent=total('minutes');
  $('empty').hidden=total('sessions')>0;
  $('days').hidden=!$('empty').hidden;
  $('days').replaceChildren(...rows.map(({date,minutes},i)=>{
    const row=document.createElement('div'), day=document.createElement('span'), bar=document.createElement('i'), value=document.createElement('span');
    day.textContent=i?date.toLocaleDateString(lang,{month:'short',day:'numeric'}):copy.today;
    value.textContent=minutes;
    row.setAttribute('aria-label',day.textContent+' · '+minutes+' '+copy.totalMinutes);
    bar.style.setProperty('--bar',100*minutes/max+'%');
    row.append(day,bar,value);
    return row;
  }));
}
$('history').onclick=()=>{report();$('report').showModal();};
const active = () => state.until || state.paused;
const remaining = () => state.until ? Math.max(0,state.until-Date.now()) : state.paused || state.minutes[state.mode]*60000;
const confirmReset = () => !active() || window.confirm(copy.confirm);
const nextMode = () => state.mode ? 0 : state.done===4 ? 2 : 1;
let tick;
function render(){
  reward.hidden=true;
  select(modes,state.mode);
  $('visit').href=(state.mode?'/quiet?focus=break&':'/?')+'lang='+lang;
  $('visit').querySelector('span').textContent=state.mode?copy.visit:copy.garden;
  if($('report').open)report();
  $('start').querySelector('span').textContent = state.until ? copy.pause : state.paused ? copy.resume : state.mode ? copy.rest : copy.start;
  $('start').querySelector('use').setAttribute('href',state.until?'#pause':'#play');
  const round = Math.max(1,state.done+(state.mode ? 0 : 1));
  $('round').textContent = copy.round.replace('#',round)+' / 4';
  [...$('marks').children].forEach((mark,i)=>mark.classList.toggle('on',i<round));
  updateClock();
}
// Only repaint on second boundaries. The wall clock survives sleep, page freezes and reloads.
function updateClock(){
  clearTimeout(tick);
  const ms = remaining();
  if (state.until && !ms){
    const latest = read();
    if (latest && latest.until!==state.until){ state=latest; render(); return; }
    const focus = state.mode===0;
    if (focus) { logFocus(); state.done++; }
    changeMode(nextMode());
    $('status').textContent = focus ? copy.focused : copy.rested;
    if(focus){growth();reward.hidden=false;}
    chime();
    return;
  }
  const seconds=Math.ceil(ms/1000), min=pad(Math.floor(seconds/60)), sec=pad(seconds%60);
  $('min').textContent=min; $('sec').textContent=sec;
  $('clock').classList.toggle('wide',min.length>2);
  document.title=!active() && !state.mode ? pageTitle : min+':'+sec+' · '+modes[state.mode].textContent+' · Stillroom Focus';
  if(state.until) tick=setTimeout(updateClock,ms%1000 || 1000);
}
function changeMode(mode){
  if(mode===0 && state.done===4)state.done=0;
  state.mode=mode; state.until=0; state.paused=0;
  player.pause();
  $('status').textContent='';
  save(); render();
}
$('start').onclick=()=>{
  $('status').textContent='';
  if(state.until){
    state.paused=remaining();
    if(!state.paused){updateClock();return;}
    state.until=0;
    player.pause();
  }else{
    unlock();
    state.until=Date.now()+remaining();
    state.paused=0;
    playTrack();
  }
  save(); render();
};
modes.forEach((button,i)=>button.onclick=()=>{
  if(i!==state.mode && confirmReset())changeMode(i);
});
$('reset').onclick=()=>{if(confirmReset())changeMode(state.mode);};
$('skip').onclick=()=>{if(confirmReset())changeMode(nextMode());};
document.addEventListener('visibilitychange',updateClock);
window.addEventListener('pageshow',()=>{
  state=read() || state; syncSound(); render();
});
window.addEventListener('storage',e=>{
  if(e.key===treeKey){growth();return;}
  if(e.key&&e.key!==storageKey)return;
  $('status').textContent='';
  state=read() || {...defaults}; player.pause(); syncSound(); render();
});
document.onkeydown=e=>{
  if(e.code==='Space' && !e.repeat && e.target===document.body){
    e.preventDefault(); $('start').click();
  }
};

const presetButtons=[...$('presets').children];
function showPreset(minutes){
  fields.forEach((field,i)=>field.value=minutes[i]);
  const index=presets.findIndex(set=>set.every((v,i)=>v===minutes[i]));
  select(presetButtons,index<0?2:index);
}
$('settings').onclick=()=>{
  showPreset(state.minutes); $('language').value=lang;
  $('prefs').showModal();
};
$('longPreset')?.addEventListener('click',()=>{
  $('settings').click(); showPreset(presets[1]);
});
presetButtons.forEach((button,i)=>button.onclick=()=>{
  if(i<2)showPreset(presets[i]);
  else{ select(presetButtons,2); fields[0].select(); }
});
fields.forEach(field=>field.oninput=()=>select(presetButtons,2));
document.querySelector('form').onsubmit=e=>{
  e.preventDefault();
  const minutes=fields.map(f=>Number(f.value));
  const reset=state.minutes[state.mode]!==minutes[state.mode];
  if(reset && !confirmReset())return;
  state.minutes=minutes;
  if(reset)changeMode(state.mode);
  else save();
  $('prefs').close();
  window.scrollTo(0,0);
  const choice=$('language').value;
  if(choice!==lang)location.assign(choice==='en'?'/focus':'/focus?lang='+choice);
};
const full=$('full');
function syncFull(){
  const on=!!document.fullscreenElement || document.body.classList.contains('clean');
  full.title=on?copy.exit:copy.full;
  full.setAttribute('aria-label',full.title);
  full.querySelector('use').setAttribute('href',on?'#shrink':'#expand');
}
full.onclick=async()=>{
  if(document.fullscreenElement)await document.exitFullscreen();
  else if(document.fullscreenEnabled){
    try{await document.documentElement.requestFullscreen();}catch{document.body.classList.toggle('clean');}
  }else document.body.classList.toggle('clean');
  syncFull();
};
document.addEventListener('fullscreenchange',syncFull);
syncSound();
render();
