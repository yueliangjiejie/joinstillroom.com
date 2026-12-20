// Waffo Pancake sandbox only. No browser parameter can turn this into a live sale.
const store = 'STO_6G72EKNxqMxbOKqLM0w78f';
const product = 'PROD_2PXV8vj8izsPFJaUDGtt9W';
const slug = 'stillroom-hapkafpp';
const tester = '7cc6ff8be51aafac8b7416e9aaefb9d61e8f2eb8bceb09b636bc3b5ad0d79acc';
const prefix = 'tea:test:';
const utf8 = new TextEncoder();
// Public verification key from @waffo/pancake-ts 0.30.0 (TEST_PUBLIC_KEY).
const publicKey = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxnmRY6yMMA3lVqmAU6ZGb1sjL/+r/z6E+ZjkXaDAKiqOhk9rpazni0bNsGXwmftTPk9jy2wn+j6JHODD/WH/SCnSfvKkLIjy4Hk7BuCgB174C0ydan7J+KgXLkOwgCAxxB68t2tezldwo74ZpXgnF49opzMvQ9prEwIAWOE+kV9iK6gx/AckSMtHIHpUesoPDkldpmFHlB2qpf1vsFTZ5kD6DmGl+2GIVK01aChy2lk8pLv0yUMu18v44sLkO5M44TkGPJD9qG09wrvVG2wpOTVCn1n5pP8P+HRLcgzbUB3OlZVfdFurn6EZwtyL4ZD9kdkQ4EZE/9inKcp3c1h4xwIDAQAB';
const decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const json = (body, status=200) => Response.json(body,{status,headers:{'cache-control':'no-store'}});

export async function verified(raw, header, spki=publicKey) {
  const match = /^t=(\d{13}),\s*v1=([A-Za-z0-9+/]+=*)$/.exec(header);
  if (!match || Date.now()-match[1]>2700000 || match[1]-Date.now()>60000) return false;
  try {
    const key = await crypto.subtle.importKey('spki',decode(spki),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    return await crypto.subtle.verify(key.algorithm.name,key,decode(match[2]),utf8.encode(match[1]+'.'+raw));
  } catch { return false; }
}

// Match the two signed receipts by order, in either order. Reversals always win.
export async function record(tx,event) {
  const {eventType:type,data:d} = event;
  if (event.storeId!==store || event.mode!=='test' || !/^ORD_\w{1,64}$/.test(d?.orderId)) return;
  const key = prefix+'order:'+d.orderId;
  const order = await tx.get(key) || {};
  if (type==='refund.succeeded' || type==='chargeback.filed') {
    order.revoked=true;
  } else if (type==='checkout.completed' && d.status==='completed') {
    const owner = await tx.get(prefix+d.sessionId);
    if (!owner || !/^cs_[\w-]+$/.test(d.sessionId)) return;
    order.owner=owner;
  } else if (type==='order.completed' && d.orderStatus==='completed' && d.paymentStatus==='succeeded'
      && d.currency==='USD' && d.productName==='Stillroom Teacup Badge'
      && (d.listPrice?.subtotal ?? d.subtotal)==='3.99' && Number(d.chargedAmount ?? d.amount)>=3.99) {
    order.paid=true;
  } else return;
  await tx.put(key,order);
  if (!order.owner) return;
  const badge = prefix+'badge:'+order.owner;
  if (order.revoked) {
    if (await tx.get(badge)===d.orderId) await tx.delete(badge);
  } else if (order.paid) await tx.put(badge,d.orderId);
}

export async function tea(req,storage) {
  if (req.method!=='POST') return json({},405);
  const path = new URL(req.url).pathname;
  const webhook = path==='/api/tea/webhook';
  const sig = req.headers.get('X-Waffo-Signature');
  if (webhook && !sig) return json({},401);
  const raw=await req.text();
  if (raw.length>(webhook?65536:256)) return json({},413);
  if (webhook && !await verified(raw,sig)) return json({},401);
  let body;
  try { body=JSON.parse(raw); } catch { return json({},400); }
  if (webhook) {
    await storage.transaction(tx=>record(tx,body));
    return json({received:true});
  }
  if (!/^dev-[0-9a-f-]{36}$/.test(body?.dev)) return json({},400);
  const hash=await crypto.subtle.digest('SHA-256',utf8.encode(body.dev));
  const owner=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  if (owner!==tester) return json({available:false},403);
  if (await storage.get(prefix+'badge:'+owner)) return json({sandbox:true,verified:true});
  if (path==='/api/tea/status') return json({sandbox:true,verified:false});
  const pending=prefix+'pending:'+owner;
  const last=await storage.get(pending);
  if (last && Date.parse(last.expiresAt)>Date.now()) return json({sandbox:true,url:last.checkoutUrl});
  try {
    const res=await fetch('https://api.waffo.ai/v1/actions/checkout/create-session',{
      method:'POST', headers:{'Content-Type':'application/json','X-Store-Slug':slug,'X-Environment':'test'},
      body:JSON.stringify({productId:product,currency:'USD',language:'en',allowPromotionCodes:false,
        successUrl:'https://joinstillroom.com/pricing?test=1'}),signal:AbortSignal.timeout(10000)
    });
    const {sessionId,checkoutUrl,expiresAt}=(await res.json()).data;
    const url=new URL(checkoutUrl);
    if (res.ok && /^cs_[\w-]+$/.test(sessionId) && url.origin==='https://pancake.waffo.ai'
        && url.pathname==='/store/'+slug+'/checkout/'+sessionId && Date.parse(expiresAt)>Date.now()) {
      await storage.put({[prefix+sessionId]:owner,[pending]:{checkoutUrl,expiresAt}});
      return json({sandbox:true,url:checkoutUrl});
    }
  } catch { /* No receipt, no badge. */ }
  return json({available:false},502);
}
