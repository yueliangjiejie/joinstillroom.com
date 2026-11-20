// A short wooden attack and a softer body resonance; both fade to silence.
export function woodenTap(ctx, output, bead=false, level=1) {
  if (!ctx || level<=0) return;
  if (ctx.state==='suspended') ctx.resume().catch(()=>{});
  const t=ctx.currentTime, pitch=(bead?760:390)*(0.97+Math.random()*.06);
  for (const [ratio, volume, length] of [[1,.19,.17],[2.52,.08,.055],[4.12,.025,.022]]) {
    const osc=ctx.createOscillator(), gain=ctx.createGain();
    const duration=bead?length*.54:length;
    osc.frequency.setValueAtTime(pitch*ratio*1.07,t);
    osc.frequency.exponentialRampToValueAtTime(pitch*ratio,t+duration*.45);
    gain.gain.setValueAtTime(.00001,t);
    gain.gain.exponentialRampToValueAtTime(volume*level*(bead?.52:1),t+.003);
    gain.gain.exponentialRampToValueAtTime(.00001,t+duration);
    osc.connect(gain); gain.connect(output); osc.start(t); osc.stop(t+duration+.004);
    osc.onended=()=>{osc.disconnect();gain.disconnect();};
  }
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
    const response=await fetch('/api/practice',{method:'POST',keepalive:true,headers:{'X-Practice-Device':id,'X-Practice-Event':event}});
    if (!response.ok) sent.delete(key);
  } catch { sent.delete(key); }
}
