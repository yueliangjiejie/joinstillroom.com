// Stillroom's own event record: one helper that reports page_view and the
// site's key actions at the moment each happens, POSTs them to the Worker's
// event route and mirrors every event into Clarity so its recordings can be
// found by what the visitor did. Aggregate measurement only: nothing is kept
// in the browser — no cookie, no sessionStorage, no localStorage, no sid.

const ENDPOINT='/api/_site/events';

// "evt_" + 16 lowercase hex characters, fresh per event.
function eventId(){
  try{
    const bytes=new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  }catch{
    let id='';
    for(let i=0;i<16;i++)id+='0123456789abcdef'[Math.floor(Math.random()*16)];
    return id;
  }
}

// navigator.sendBeacon first; otherwise fetch with keepalive and the response
// body cancelled, so the page can go network-idle again after the post.
function send(payload){
  const body=JSON.stringify(payload);
  try{
    if(navigator.sendBeacon && navigator.sendBeacon(ENDPOINT,new Blob([body],{type:'application/json'})))return;
  }catch{}
  fetch(ENDPOINT,{method:'POST',body,keepalive:true})
    .then(response=>{response.body?.cancel();})
    .catch(()=>{});
}

// The one helper every action site calls. Named events are fired at the
// moment they happen — never on page load; page_view below is the only event
// this module fires itself, once, when it loads.
export function trackEvent(name,props={}){
  try{
    window.clarity?.("event", name);
    window.clarity?.("set", "funnel_step", name);
  }catch{}
  send({
    id:'evt_'+eventId(),
    name,
    path:location.pathname,
    props:props&&typeof props==='object'?props:{},
    occurred_at:new Date().toISOString()
  });
}

// page_view, once when the helper loads. entrance marks the visit's first
// page: no referrer or another host (host only, never the full address) and
// not a reload; utm_source when the address carries one.
function pageView(){
  const props={};
  let refHost='';
  try{refHost=document.referrer?new URL(document.referrer).hostname:'';}catch{}
  let navigationType='';
  try{navigationType=performance.getEntriesByType('navigation')[0]?.type||'';}catch{}
  if((!document.referrer||refHost!==location.hostname)&&navigationType!=='reload'){
    props.entrance=true;
    if(refHost&&refHost!==location.hostname)props.referrer=refHost;
    try{
      const utm=new URLSearchParams(location.search).get('utm_source');
      if(utm)props.utm_source=utm;
    }catch{}
  }
  trackEvent('page_view',props);
}
try{pageView();}catch{}

// checkout: the visitor presses the donate/support button — reported at the
// press itself, on every public page that has the button.
try{
  document.getElementById('btn-donate')?.addEventListener('click',()=>trackEvent('checkout'));
}catch{}
