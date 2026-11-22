'use strict';
// 方寸之间 · Cloudflare Worker 入口：静态资产 + HTML 注入 + 转发 DO
import { practicePage } from './practice-page.mjs';
import { Engine } from './engine.do.js';
import { apiSign } from './sign.js';
import { entitlementProxy } from './entitlement.js';

export { Engine };

const HTML_PAGES = {
  '/': 'quiet.html',
  '/muyu': 'muyu.html',
  '/quiet': 'quiet.html',
  '/classic/2d': 'index.html',
  '/gallery': 'gallery.html',
  '/guide': 'guide.html',
  '/stats': 'stats.html'
};
const DO_API = { '/api/practice': '/api/practice', '/api/rooms': '/rpc/rooms', '/api/lamps': '/rpc/lamps', '/api/wall': '/rpc/wall', '/api/visits': '/rpc/visits' };

// 分享卡片三语字典，与 Node 版 server.js 保持一致。
// Threads / IG / Google 抓 og 时不执行 JS，必须由 Worker 按每次请求注入；
// 启动时写死中文会让韩语主战场的分享卡片失效。
const OG_L10N = {
  zh: {
    lang: 'zh-CN', enter: '走进庭院', guide: '静坐指南', fish: '木鱼', beads: '盘手串', bowl: '颂钵', dock: '法器', bowltip: '支持', site: '方寸之间', locale: 'zh_CN', localeAlt: 'ko_KR',
    title: '方寸之间 · 线上寺院静坐空间',
    desc: '方寸之间（Stillroom）是一个可以和不认识的人一起安静待着的线上空间：走进线上寺院的庭院与圆殿，选一方蒲团静坐。没有聊天框，不用注册。',
    descOg: '走进线上寺院的圆殿，选一方蒲团静坐。'
  },
  en: {
    lang: 'en', enter: 'Enter the garden', guide: 'Sitting guide', fish: 'Wooden fish', beads: 'Beads', bowl: 'Singing bowl', dock: 'Tools', bowltip: 'Support', site: 'Stillroom', locale: 'en_US', localeAlt: 'ko_KR',
    title: 'Stillroom · A quiet online temple',
    desc: 'Stillroom (方寸之间) is a quiet online space where strangers keep each other company in silence: walk into its temple courtyard and round hall, choose a mat, and sit. No chat, no sign-up.',
    descOg: 'Walk into the round hall, choose a mat, and sit quietly.'
  },
  ko: {
    lang: 'ko', enter: '정원으로 들어가기', guide: '명상 안내', fish: '목탁', beads: '염주', bowl: '싱잉볼', dock: '법기', bowltip: '후원', site: '고요한 방', locale: 'ko_KR', localeAlt: 'zh_CN',
    title: '고요한 방 · 온라인 사찰 명상 공간',
    desc: '고요한 방(方寸之间)은 모르는 사람들과 함께 조용히 머무는 온라인 공간입니다. 사찰 마당과 원형 법당으로 들어가 방석을 골라 앉아 보세요. 채팅도, 가입도 없습니다.',
    descOg: '원형 법당에서 방석을 골라 조용히 앉아 보세요.'
  }
};

function reqLang(req, env) {
  const u = new URL(req.url);
  const q = (u.searchParams.get('lang') || '').slice(0, 2).toLowerCase();
  if (OG_L10N[q]) return q;
  const al = (req.headers.get('accept-language') || '').toLowerCase();
  for (const part of al.split(',')) {
    const c = part.trim().slice(0, 2);
    if (OG_L10N[c]) return c;
  }
  // 无语言偏好时按 cf.country 分流：大中华区回落到中文
  const cc = String((req.cf && req.cf.country) || '').toUpperCase();
  if (cc === 'CN' || cc === 'TW' || cc === 'HK') return 'zh';
  if (cc === 'KR') return 'ko';
  const d = String(env.DEFAULT_LANG || 'ko').toLowerCase().slice(0, 2);
  return OG_L10N[d] ? d : 'zh';
}

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
                  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// 规范源站：部署期在 vars 里固定 PUBLIC_ORIGIN，避免 CDN 回源时
// x-forwarded-proto / host 被改写，导致 canonical 变成内网地址或 http://。
function canonBase(req, env) {
  const fixed = String(env.PUBLIC_ORIGIN || '').replace(/\/+$/, '');
  if (fixed) return fixed;
  const u = new URL(req.url);
  const proto = req.headers.get('x-forwarded-proto') || u.protocol.replace(':', '');
  return proto + '://' + (req.headers.get('host') || u.host);
}

// 站长验证 meta（百度 / Bing / Yandex）。Google 已走 DNS TXT 网域属性，
// 线上没有 google-site-verification meta 属正常，别误报缺口。
// 格式：VERIFY_METAS="baidu-site-verification=codeva-XXX,msvalidate.01=YYY"
function verifyTags(env) {
  return String(env.VERIFY_METAS || '')
    .split(',').map(s => s.trim()).filter(Boolean).map(pair => {
      const i = pair.indexOf('=');
      if (i < 1) return '';
      const n = pair.slice(0, i).trim(), c = pair.slice(i + 1).trim();
      if (!/^[A-Za-z0-9._-]+$/.test(n) || !/^[A-Za-z0-9._-]+$/.test(c)) return '';
      return '<meta name="' + n + '" content="' + c + '">';
    }).filter(Boolean).join('\n');
}

// 隐私友好访问统计（Plausible），与 Node 版 server.js 同构。
// 置空 ANALYTICS_DOMAIN 即整站关闭：必须用 `=== undefined` 判默认，
// 写成 `env.X || 默认` 会让空串被回退、关不掉。
// 在 </head> 前插入而不改 HTML 文件 → /classic 工程书冻结基线保持原样；
// 爬虫抓 og 不执行 JS，服务端三语注入不受影响。
function analyticsTag(env) {
  const domain = String(env.ANALYTICS_DOMAIN === undefined ? 'joinstillroom.com' : env.ANALYTICS_DOMAIN).trim();
  const src = String(env.ANALYTICS_SRC || 'https://plausible.shipsolo.io/js/script.js');
  if (!domain) return '';
  // 与 Node 版一致：只放行 https 且排除引号/尖括号/空白，允许端口与 query。
  if (!/^[A-Za-z0-9.-]+$/.test(domain) || !/^https:\/\/[^\s"'<>]+$/.test(src)) return '';
  return '<script defer data-domain="' + domain + '" src="' + src + '"></script>';
}

// hreflang：?lang= 变体自指 canonical，三语互为替代页，x-default 指向无参数入口
// （按 Accept-Language 协商）。/quiet 归并到首页语言版本。
// 若不把 ?lang= 页自指 canonical，Google 会视其为带参数重复页并忽略 hreflang。
function langAlt(req, canon) {
  const u = new URL(req.url);
  const p = u.pathname;
  if (p !== '/' && p !== '/quiet') return null;
  const q = (u.searchParams.get('lang') || '').toLowerCase();
  const tags = ['x-default', 'zh', 'en', 'ko'].map(h =>
    '<link rel="alternate" hreflang="' + h + '" href="' + canon + '/' + (h === 'x-default' ? '' : '?lang=' + h) + '">'
  ).join('\n');
  return { self: OG_L10N[q] ? canon + '/?lang=' + q : '', tags };
}

function inject(html, req, env, canon) {
  let out = html
    .replace(/__CANON__/g, canon)
    .replace(/"__CONTACT_EMAIL__"/g, JSON.stringify(env.CONTACT || 'report@example.com'))
    .replace(/"__DONATE_URL__"/g, JSON.stringify(env.DONATE_URL || ''))
    .replace(/"__AFDIAN_URL__"/g, JSON.stringify(env.AFDIAN_URL || ''))
    .replace(/__VERIFY_METAS__/g, verifyTags(env));
  if (out.indexOf('__L_TITLE__') >= 0) {
    const t = OG_L10N[reqLang(req, env)];
    out = out.replace(/__L_TITLE__/g, escHtml(t.title))
             .replace(/__L_DESC_OG__/g, escHtml(t.descOg))
             .replace(/__L_DESC__/g, escHtml(t.desc))
             .replace(/__L_SITE__/g, escHtml(t.site))
             .replace(/__L_ENTER__/g, escHtml(t.enter))
             .replace(/__L_GUIDE__/g, escHtml(t.guide))
             .replace(/__L_FISH__/g, escHtml(t.fish))
             .replace(/__L_DOCK__/g, escHtml(t.dock))
             .replace(/__L_TEA__/g, escHtml(t.bowltip))
             .replace(/__L_BEADS__/g, escHtml(t.beads))
             .replace(/__L_BOWL__/g, escHtml(t.bowl))
             .replace(/__L_LOCALE_ALT__/g, escHtml(t.localeAlt))
             .replace(/__L_LOCALE__/g, escHtml(t.locale))
             .replace(/__L_LANG__/g, escHtml(t.lang));
  }
  const alt = langAlt(req, canon);
  if (alt) {
    if (alt.self) out = out.replace(/<meta property="og:url"[^>]*>/, '<meta property="og:url" content="' + alt.self + '">').replace(/<link rel="canonical"[^>]*>/, '<link rel="canonical" href="' + alt.self + '">\n' + alt.tags);
    else out = out.replace('</head>', alt.tags + '\n</head>');
  }
  const tag = analyticsTag(env);
  if (tag && out.indexOf('data-domain=') < 0) out = out.replace('</head>', tag + '\n</head>');
  return out;
}

// 站点自管爬虫策略。CF 面板若开启「自动程序偏好同步 / Bot Preference Sync」，
// 会在此文件之上前置 # BEGIN Cloudflare Managed content 注入块；爬虫只认第一个
// 匹配的 UA 组，本文件的 Allow 全部失效。关掉后重回面板保存策略会回流，需隔天复跑
// robots_audit.py。另：robots 放行 Googlebot 时，CF「配置 AI 自动程序策略」不能把
// 训练档设为 Block（2026-09-15 起会连 Googlebot / Bingbot 一起挡）。
function robotsTxt(canon) {
  return [
    '# 方寸之间 / Stillroom — 站点自管爬虫策略',
    '# 关闭 CDN 托管 robots 注入：安全性 → 设置 → 自动程序流量 → 配置 AI 自动程序策略 → 自动程序偏好同步',
    '# 验收：robots_audit.py 显示「托管注入块 : 0 行」，且隔天复跑无回流',
    'Content-Signal: search=yes, ai-input=yes, ai-train=no',
    '',
    '# 搜索引擎：全部放行',
    'User-agent: Googlebot', 'Allow: /', '',
    'User-agent: Bingbot', 'Allow: /', '',
    'User-agent: Baiduspider', 'Allow: /', '',
    'User-agent: YandexBot', 'Allow: /', '',
    'User-agent: PetalBot', 'Allow: /', '',
    'User-agent: Bytespider', 'Allow: /', '',
    'User-agent: Sogou web spider', 'Allow: /', '',
    'User-agent: DuckDuckBot', 'Allow: /', '',
    '# AI 搜索：保留引用与回链入口',
    'User-agent: OAI-SearchBot', 'Allow: /',
    'User-agent: PerplexityBot', 'Allow: /',
    'User-agent: Claude-SearchBot', 'Allow: /',
    'User-agent: KimiBot', 'Allow: /', '',
    '# 纯训练爬虫：不喂语料（须与 CF 边缘分类策略一致）',
    'User-agent: GPTBot', 'Disallow: /',
    'User-agent: ClaudeBot', 'Disallow: /',
    'User-agent: CCBot', 'Disallow: /',
    'User-agent: Google-Extended', 'Disallow: /',
    'User-agent: Applebot-Extended', 'Disallow: /',
    'User-agent: meta-externalagent', 'Disallow: /', '',
    '# 通用兜底',
    'User-agent: *', 'Allow: /', 'Disallow: /api/', 'Disallow: /ws', '',
    'Sitemap: ' + canon + '/sitemap.xml', ''
  ].join('\n');
}

export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url);
    const p = u.pathname;
    const canon = canonBase(req, env);
    const fixed = String(env.PUBLIC_ORIGIN || '').replace(/\/+$/, '');

    // www → 裸域 301 收敛。仅在 PUBLIC_ORIGIN 已设置且 host 恰为 www.<规范域> 时生效，
    // 不影响 workers.dev 预览，也不动 WebSocket / API。当前 www 无 A 记录（NXDOMAIN），
    // 但 wrangler routes 里配了 www custom_domain，部署后会自动建记录，须提前收敛。
    if (fixed) {
      try {
        const ch = new URL(fixed).host;
        if (u.host === 'www.' + ch && (HTML_PAGES[p] || p === '/robots.txt' || p === '/sitemap.xml')) {
          return new Response(null, {
            status: 301,
            headers: { location: fixed + p + u.search, 'cache-control': 'public, max-age=86400' }
          });
        }
      } catch (e) {}
    }

    if(p==='/classic' && (req.method==='GET'||req.method==='HEAD')){
      return new Response(null,{status:302,headers:{location:'/quiet'+u.search,'cache-control':'no-store'}});
    }
    // WebSocket → DO
    if (p === '/ws' && req.headers.get('upgrade') === 'websocket') {
      const id = env.ENGINE.idFromName('global');
      const stub = env.ENGINE.get(id);
      return stub.fetch(req);
    }
    // API → DO：原始请求直接透传（DO 侧识别 /api/* 与 /rpc/* 双别名），无 URL 构造
    if (DO_API[p]) {
      const id = env.ENGINE.idFromName('global');
      const stub = env.ENGINE.get(id);
      return stub.fetch(req);
    }
    // 爱猹收权益代理（v39.11：worker 层独立模块，不碰 DO；env 未配置时前端隐藏入口）
    if (p === '/api/entitlement' && req.method === 'POST') {
      return entitlementProxy(req, env);
    }
    // AI 修心签（sign.js：Workers AI 免费额度，每 IP 每日 5 次）
    if (p === '/api/sign' && req.method === 'POST') {
      return apiSign(req, env);
    }
    // robots / sitemap
    if (p === '/robots.txt') {
      return new Response(robotsTxt(canon), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    if (p === '/sitemap.xml') {
      const termUrls = ['start-of-spring','rain-water','awakening-of-insects','spring-equinox','pure-and-bright','grain-rain','start-of-summer','grain-buds','grain-in-ear','summer-solstice','minor-heat','major-heat','start-of-autumn','end-of-heat','white-dew','autumn-equinox','cold-dew','frosts-descent','start-of-winter','minor-snow','major-snow','winter-solstice','minor-cold','major-cold']
        .map(s => '<url><loc>' + canon + '/terms/' + s + '</loc><changefreq>yearly</changefreq><priority>0.5</priority></url>').join('');
      return new Response('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>' + canon + '/</loc><changefreq>daily</changefreq><priority>1.0</priority></url>\n<url><loc>' + canon + '/?lang=zh</loc></url>\n<url><loc>' + canon + '/?lang=en</loc></url>\n<url><loc>' + canon + '/?lang=ko</loc></url>\n<url><loc>' + canon + '/gallery</loc><changefreq>hourly</changefreq><priority>0.8</priority></url>\n<url><loc>' + canon + '/guide</loc><changefreq>weekly</changefreq><priority>0.9</priority></url>\n<url><loc>' + canon + '/breath</loc><changefreq>monthly</changefreq><priority>0.7</priority></url>\n<url><loc>' + canon + '/terms</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>\n' + termUrls + '\n<url><loc>' + canon + '/muyu</loc></url>\n</urlset>\n', { headers: { 'content-type': 'application/xml; charset=utf-8' } });
    }
    // HTML 页：走注入
    if (HTML_PAGES[p] && req.method === 'GET') {
      const asset = await env.ASSETS.fetch('https://assets/' + HTML_PAGES[p]);
      if (asset.ok) {
        let html = await asset.text();
        if (p === '/muyu') html = practicePage(html,u.searchParams,reqLang(req,env));
        // no-store：注入页必须每请求现算（语言/hreflang/canonical），边缘存任何副本都会串语言
        return new Response(inject(html, req, env, canon), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
      }
    }
    // 其余静态资产（three.module.js / 图标 / og / manifest / sw.js / 站长验证物）
    // 由资产层直接回源。百度验证优先用 VERIFY_METAS 的 meta 方式；若用文件方式，
    // 部署后必须跑 verification_check.py 确认 .html 没有被 307 规范化。
    return env.ASSETS.fetch(req);
  }
};
