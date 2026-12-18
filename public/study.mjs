const $ = id => document.getElementById(id);
const title=document.title;
const roomUrl=location.origin+'/study-room';
const invitation=/^#(join|host)=([a-f0-9]{32})$/.exec(location.hash);
let publicRoom=!location.hash&&history.state?.public===true;
let room=publicRoom?history.state.room:invitation?.[2], hostKey, minutes=25, socket, state;
let offset=0, retry, watchdog, tick, heartbeat, attempts=0;
if(invitation?.[1]==='host'){
  try {hostKey=sessionStorage.getItem('study-host:'+room)||undefined;} catch {}
}

function label(id,value){
  const el=$(id);
  if(el.textContent!==value)el.textContent=value;
}
function clock(seconds){
  const value=[Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
  label('clock',value);
  document.title=state?.until ? value+' · Study together · Stillroom' : title;
}
function countdown(){
  clearTimeout(tick);
  if(!state)return;
  const ms=state.until-Date.now()-offset;
  clock(state.until ? Math.max(0,Math.ceil(ms/1000)) : minutes*60);
  const running=ms>0, complete=!!state.until&&!running;
  const matching=ms>(minutes-2)*60000;
  const others=state.count-1;
  const company=others ? 'You and '+(others===1?'one study partner':others+' study partners') :
    publicRoom&&matching?'It’s just you for now.':'You’re studying solo.';
  $('start').hidden=!state.host||running;
  label('start',complete?'Start next round':'Start together');
  label('status',complete?'Session complete. Take a moment to stretch.':running?company:
    !state.hostOnline?'Waiting for the host to return.':state.host?'Invite a friend, then start when you’re ready.':'Waiting for the host to start.');
  $('grove').hidden=!complete;
  if(publicRoom){
    $('match').hidden=running;
    label('match','Join next round');
    label('hint',complete?'Join a new group or take a garden break.':
      !matching?'Matching has closed for this round.':state.count===8?'All eight places are taken.':
      'Others can join in the first two minutes.');
  }
  if(running)tick=setTimeout(countdown,ms%1000||1000);
}
function render(msg){
  clearTimeout(watchdog);
  attempts=0;
  state=msg;
  room=msg.room;
  minutes=msg.minutes;
  offset=msg.now-Date.now();
  if(msg.host){
    hostKey=msg.hostKey;
    try{sessionStorage.setItem('study-host:'+room,hostKey);}catch{}
  }else hostKey=undefined;
  publicRoom=!!msg.public;
  if(publicRoom)history.replaceState({public:true,room},'',roomUrl);
  else history.replaceState(null,'',roomUrl+(msg.host?'#host=':'#join=')+room);
  $('invite').hidden=publicRoom;
  $('people').hidden=false;
  const lamps=$('lamps');
  while(lamps.childElementCount>msg.count)lamps.lastElementChild.remove();
  while(lamps.childElementCount<msg.count)lamps.append(document.createElement('i'));
  label('connection',msg.count+' / 8 · '+(publicRoom?'Public':msg.host?'Host':'Guest'));
  $('start').disabled=false;
  if(!publicRoom)label('hint',msg.host?'Keep this tab open to host.':msg.hostOnline?'Only the host can start a round.':'The host is away. A running timer will continue.');
  countdown();
}
function disconnect(){
  clearTimeout(retry);retry=null;clearTimeout(watchdog);clearTimeout(tick);clearInterval(heartbeat);
  if(socket){socket.onclose=socket.onmessage=socket.onopen=null;socket.close();socket=null;}
  state=null;
  $('grove').hidden=$('match').hidden=$('start').hidden=$('people').hidden=$('invite').hidden=$('link').hidden=true;
}
function unavailable(code){
  disconnect();
  $('choices').hidden=$('create').hidden=true;
  clock(0);
  $('status').textContent=code==='full'?'This room is full.':code==='expired'?(publicRoom?'This public session has ended.':'This invite is no longer active.'):'Unable to connect.';
  $('hint').textContent=code==='expired'?'Return to choose another room.':'Try again in a moment.';
  $('leave').textContent='Return';
  $('leave').hidden=false;
  $('retry').hidden=code==='expired';
}
function send(msg){
  socket.send(JSON.stringify(msg));
  clearTimeout(watchdog);
  watchdog=setTimeout(()=>socket?.close(),12000);
}
function connect(){
  disconnect();
  $('choices').hidden=$('create').hidden=$('retry').hidden=true;
  $('leave').hidden=false;
  $('leave').textContent='Leave';
  $('hint').textContent='';
  $('status').textContent='Connecting…';
  socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws/study');
  watchdog=setTimeout(()=>socket?.close(),12000);
  socket.onopen=()=>{
    send(room?{type:'join',room,hostKey}:{type:publicRoom?'match':'create',minutes});
    heartbeat=setInterval(()=>{if(socket.readyState===1)send({type:'ping'});},25000);
  };
  socket.onmessage=e=>{
    const msg=JSON.parse(e.data);
    if(msg.type==='pong')clearTimeout(watchdog);
    if(msg.type==='state')render(msg);
    if(msg.type==='error')unavailable(msg.code);
  };
  socket.onclose=()=>{
    disconnect();
    if(!room||attempts>=4)return unavailable();
    $('status').textContent='Reconnecting…';
    $('hint').textContent='';
    retry=setTimeout(connect,1000*2**attempts++);
  };
}
for(const option of $('choices').children)option.onclick=()=>{
  minutes=Number(option.value);
  for(const button of $('choices').children)button.setAttribute('aria-pressed',String(option===button));
  clock(minutes*60);
};
$('match').onclick=()=>{
  room=hostKey=undefined;
  publicRoom=true;
  attempts=0;
  history.replaceState(null,'',roomUrl);
  connect();
};
$('create').onclick=$('retry').onclick=connect;
$('start').onclick=()=>{
  if(!state?.host||socket.readyState!==1)return;
  $('start').disabled=true;
  send({type:'start'});
};
$('invite').onclick=async()=>{
  const link=roomUrl+'#join='+room;
  try{
    await navigator.clipboard.writeText(link);
    $('hint').textContent='Invite link copied. Share it with a friend.';
  }catch{
    $('link').hidden=false;
    $('link').value=link;
    $('link').select();
    $('hint').textContent='Copy the selected link to invite a friend.';
  }
};
$('leave').onclick=()=>{
  disconnect();
  history.replaceState(null,'',roomUrl);
  location.reload();
};
$('help').onclick=()=>$('how').scrollIntoView();
window.addEventListener('pagehide',disconnect);
window.addEventListener('pageshow',e=>{if(e.persisted&&room)connect();});
window.addEventListener('offline',()=>{
  if(!socket||!room)return;
  disconnect();
  $('status').textContent='Offline. Waiting to reconnect…';
  $('hint').textContent='The shared timer keeps running.';
  $('retry').hidden=false;
});
window.addEventListener('online',()=>{if(!socket&&room&&(retry||!$('retry').hidden))connect();});
window.addEventListener('hashchange',()=>{location.reload();});
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&state){
    countdown();
    if(socket.readyState===1)send({type:'ping'});
  }
});
if(room)connect();
else if(location.hash&&location.hash!=='#how')unavailable('expired');
