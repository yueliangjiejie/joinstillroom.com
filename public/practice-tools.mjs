import { trackEvent } from './site-events.mjs';

// A short wooden attack and a softer body resonance; both fade to silence.
export function woodenTap(ctx, output, level=1) {
  if (!ctx || level<=0) return;
  if (ctx.state==='suspended') ctx.resume().catch(()=>{});
  const t=ctx.currentTime, pitch=390*(0.97+Math.random()*.06);
  for (const [ratio, volume, duration] of [[1,.19,.17],[2.52,.08,.055],[4.12,.025,.022]]) {
    const osc=ctx.createOscillator(), gain=ctx.createGain();
    osc.frequency.setValueAtTime(pitch*ratio*1.07,t);
    osc.frequency.exponentialRampToValueAtTime(pitch*ratio,t+duration*.45);
    gain.gain.setValueAtTime(.00001,t);
    gain.gain.exponentialRampToValueAtTime(volume*level,t+.003);
    gain.gain.exponentialRampToValueAtTime(.00001,t+duration);
    osc.connect(gain); gain.connect(output); osc.start(t); osc.stop(t+duration+.004);
    osc.onended=()=>{osc.disconnect();gain.disconnect();};
  }
}

export function createRosarySound(ctx,output){
  let playing,active=false;
  const bufferPromise=fetch('/assets/audio/rosary-soft.mp3')
    .then(response=>response.arrayBuffer())
    .then(data=>ctx.decodeAudioData(data));
  function stop(){
    /* 松手即取消挂起中的播放：解码再慢，结束后也必须保持静默（防持续摩擦声） */
    active=false;
    if(!playing)return;
    const now=ctx.currentTime;
    playing.gain.gain.cancelScheduledValues(now);
    playing.gain.gain.setTargetAtTime(.0001,now,.08);
    playing.source.stop(now+.35);
    playing=null;
  }
  async function startMove(level=1){
    const buffer=await bufferPromise;
    if(!active||playing)return;
    const source=ctx.createBufferSource(),gain=ctx.createGain(),now=ctx.currentTime;
    source.buffer=buffer;
    source.loop=true;
    source.loopStart=1.45;
    source.loopEnd=buffer.duration;
    source.playbackRate.value=1;
    gain.gain.setValueAtTime(.0001,now);
    gain.gain.linearRampToValueAtTime(level,now+.11);
    source.connect(gain);gain.connect(output);
    source.start(now,source.loopStart);
    playing={source,gain};
  }
  return {
    move(level=1){active=true;return startMove(level);},
    stop
  };
}

// Each server write is idempotent for this browser and UTC day.
const sent=new Set();
export async function practiceEvent(event) {
  const key=new Date().toISOString().slice(0,10)+event;
  if (sent.has(key)) return;
  try {
    let id=localStorage.getItem('stillroom-practice-id');
    if (!id) { id=crypto.randomUUID(); localStorage.setItem('stillroom-practice-id',id); }
    sent.add(key);
    // The same moment also goes to the site's event record and Clarity;
    // the existing once-per-UTC-day gate keeps repeats from spamming the funnel.
    trackEvent('practice_'+event);
    if(event==='strike')trackEvent('task_start');
    const response=await fetch('/api/practice',{method:'POST',keepalive:true,headers:{'X-Practice-Device':id,'X-Practice-Event':event}});
    if (!response.ok) sent.delete(key);
  } catch { sent.delete(key); }
}
