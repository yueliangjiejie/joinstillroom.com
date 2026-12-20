/* 爱猹收（pay.watcha.cn）权益代理 · v39.11
 * 文档：https://pay.watcha.cn/agent.md —— 纯 API、无回调（靠 access 重查）、失败关闭。
 *
 * 设计偏离说明（匿名产品无账户体系）：
 *   文档要求 user_id 为"服务端稳定主键、不信任客户端传入 ID"。本项目无注册体系，
 *   user_id = 客户端 localStorage 设备 UUID（WS/HTTP 带上，服务端代为查询，API Key 不出服务端）。
 *   冒用他人 dev 的最坏结果 = 替他人解锁 ¥6 装饰权益（无账户资产、无 consume 额度），
 *   风险可接受且是匿名结构下的唯一选择；接入账户体系时应替换为真实主键。
 *
 * 行为：
 *   POST /api/entitlement {dev} →
 *     env 未配置 Key/权益ID → {configured:false}（前端隐藏入口）
 *     access 200 granted     → {status:'granted'}
 *     access 200 purchase_required → {status:'purchase_required', url, qr}
 *     超时/非2xx/解析失败    → {status:'error'}（失败关闭：前端不开放能力）
 */
export async function entitlementProxy(req, env) {
  const cors = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  let dev = '';
  try {
    const body = await req.json();
    dev = String(body && body.dev || '');
  } catch (e) { return new Response(JSON.stringify({ status: 'error' }), { status: 400, headers: cors }); }
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(dev)) return new Response(JSON.stringify({ status: 'error' }), { status: 400, headers: cors });

  const base = String(env.WATCHAPAY_BASE || 'https://pay.watcha.cn').replace(/\/+$/, '');
  const key = String(env.WATCHAPAY_API_KEY || '');
  const ent = String(env.WATCHAPAY_ENTITLEMENT_ID || '');
  if (!key || !ent) return new Response(JSON.stringify({ configured: false }), { headers: cors });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(base + '/v1/entitlements/access', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'authorization': 'Bearer ' + key },
      body: JSON.stringify({ entitlement_id: ent, user_id: dev }),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (r.status !== 200) return new Response(JSON.stringify({ status: 'error', reason: 'http_' + r.status }), { headers: cors });
    const d = await r.json().catch(() => null);
    if (!d) return new Response(JSON.stringify({ status: 'error', reason: 'badjson' }), { headers: cors });
    /* 平台响应形状（实测 2026-11-18）：顶层 access='granted'|'purchase_required'，
       未购时 purchase.url / purchase.qr_code_url。严格按值分派，未知形状一律失败关闭。 */
    const acc = String(d.access || '');
    if (acc === 'granted') return new Response(JSON.stringify({ status: 'granted' }), { headers: cors });
    if (acc === 'purchase_required') {
      const out = { status: 'purchase_required' };
      const u = String(d.purchase && d.purchase.url || '');
      const qr = String(d.purchase && d.purchase.qr_code_url || '');
      if (/^alipays:\/\/platformapi\//.test(u)) out.url = u;
      if (/^https:\/\/mobilecodec\.alipay\.com\//.test(qr)) out.qr = qr;
      if (!out.url && !out.qr) return new Response(JSON.stringify({ status: 'error' }), { headers: cors });
      return new Response(JSON.stringify(out), { headers: cors });
    }
    return new Response(JSON.stringify({ status: 'error', reason: 'shape_' + String(d.access || 'none') }), { headers: cors });
  } catch (e) {
    clearTimeout(timer);
    return new Response(JSON.stringify({ status: 'error', reason: 'exc_' + String(e && e.name || 'unknown') }), { headers: cors });
  }
}
