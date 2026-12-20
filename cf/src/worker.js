'use strict';
// 方寸之间 · Cloudflare Worker 入口：静态资产 + HTML 注入 + 转发 DO
import { focusPage } from './focus-page.mjs';
import { practicePage } from './practice-page.mjs';
// 统计配置单一来源：lib/site-config.json 的 analyticsTags。wrangler 打包时把该 JSON 内联进 Worker，
// id 换新只改配置文件、不改代码（GA4/Clarity/GTM/Cloudflare/Plausible 哪个 key 在就发哪个）。
import siteConfig from '../../lib/site-config.json';
import { Engine } from './engine.do.js';
import { apiSign } from './sign.js';
import { entitlementProxy } from './entitlement.js';

export { Engine };
export { StudyRoom } from './study-room.mjs';

const HTML_PAGES = {
  '/': 'quiet.html',
  '/focus': 'focus.html',
  '/study-room': 'study-room.html',
  '/muyu': 'muyu.html',
  '/quiet': 'quiet.html',
  '/classic/2d': 'index.html',
  '/gallery': 'gallery.html',
  '/guide': 'guide.html',
  '/stats': 'stats.html'
};
const DO_API = { '/api/practice': '/api/practice', '/api/rooms': '/rpc/rooms', '/api/lamps': '/rpc/lamps', '/api/wall': '/rpc/wall', '/api/visits': '/rpc/visits' };

// 页面文字的三语字典，与 Node 版 server.js 保持一致。
// Threads / IG / Google 抓 og 时不执行 JS，必须由 Worker 按每次请求注入；
// 不执行脚本的爬虫和 AI 助手读到的也只是服务端给出的这一份。
// 2026-11-26 之前这里只有标题、简介和几个按钮名，韩文版和英文版页面的正文几乎是空的
// （其余是中文），搜索引擎没有任何内容可以和韩文、英文的搜索词对上。about1/about2/
// nojs 是给不执行脚本的读者看的正文，jsonld 是随语言的 structured data。
const TERM_SLUGS = ['start-of-spring','rain-water','awakening-of-insects','spring-equinox','pure-and-bright','grain-rain','start-of-summer','grain-buds','grain-in-ear','summer-solstice','minor-heat','major-heat','start-of-autumn','end-of-heat','white-dew','autumn-equinox','cold-dew','frosts-descent','start-of-winter','minor-snow','major-snow','winter-solstice','minor-cold','major-cold'];
// 六种语言的顺序就是语言菜单的顺序（2026-11-26 用户确定）：简体中文 → 한국어 → Tiếng Việt → ไทย → English → 日本語。
// hreflang、sitemap、指南区块筛选和结构化数据里的语言列表都从这里取，新增语言只改这一处和下面的字典。
const LANG_CODES = ['zh', 'ko', 'vi', 'th', 'en', 'ja'];
const ABOUT = {
  zh: {
    tagline: '一处不说话的安静房间',
    about1: '这里有七个可以走走的地方：塔影坪、兰园、竹园、天池、望江台、茶棚和树语坪。光线随一天的时间变化，不同的季节里飘着不同的粒子。',
    about2: '你可以点地面走动、坐下休息、做一组呼吸练习、给别人留一盏灯、把一句心事写下让它慢慢散去，也可以往茶棚的画墙上添一笔颜色，和此刻在这里的人一起慢慢画成一幅画。',
    nojs: '开启 JavaScript 后即可进入庭院。',
    features: ['圆殿静坐','多人安静共处','呼吸练习','留灯与心事牌','共创作画墙','六语界面'], currency: 'CNY'
  },
  en: {
    tagline: 'A quiet room where no one has to speak',
    about1: 'There are seven places to wander: the Pagoda Lawn, Orchid Garden, Bamboo Garden, Sky Pond, River Lookout, Tea Hut and the Grove. The light changes with the time of day, and each season drifts its own particles through the air.',
    about2: 'Click the ground to walk, sit down for a while, follow a breathing exercise, leave a lamp for someone, write down a worry and watch it slowly fade, or add one stroke to the shared painting wall in the Tea Hut.',
    nojs: 'Turn on JavaScript to enter the garden.',
    features: ['Sitting in the round hall','Quiet company of others','Breathing exercises','Leaving a lamp or a note','A painting wall everyone adds to','Interface in six languages'], currency: 'USD'
  },
  ko: {
    tagline: '말없이 머무는 조용한 방',
    about1: '일곱 곳을 둘러볼 수 있어요. 탑 그늘 마당, 난원, 대나무 정원, 하늘 연못, 강 전망대, 찻집, 나무 마당. 빛은 하루의 시간에 따라 바뀌고, 계절마다 다른 입자가 공중에 떠다녀요.',
    about2: '땅을 눌러 걷고, 앉아서 쉬고, 호흡 연습을 따라 하고, 누군가에게 등불을 남기고, 마음에 걸리는 일을 적어서 천천히 흩어지게 할 수 있어요. 찻집의 공동 그림 벽에 한 획을 더해도 좋아요.',
    nojs: 'JavaScript를 켜면 정원에 들어갈 수 있어요.',
    features: ['원형 법당 명상','조용히 함께 머물기','호흡 연습','등불과 마음 쪽지','공동 그림 벽','6개 언어 인터페이스'], currency: 'KRW'
  },
  // 越南语、泰语、日语三份由 AI 依据中英文原文翻译（2026-11-26），尚未经母语审校。
  vi: {
    tagline: 'Một căn phòng yên tĩnh, không ai cần phải nói',
    about1: 'Có bảy nơi để dạo bước: Sân tháp, Vườn lan, Vườn tre, Hồ trời, Đài ngắm sông, Chòi trà và Rặng cây. Ánh sáng đổi theo giờ trong ngày, mỗi mùa lại có những hạt nhỏ riêng bay trong không khí.',
    about2: 'Chạm vào mặt đất để đi, ngồi nghỉ một lát, theo một bài tập hô hấp, để lại một ngọn đèn cho ai đó, viết một nỗi niềm xuống rồi xem nó từ từ tan đi, hoặc thêm một nét vào bức tranh tường chung ở Chòi trà.',
    nojs: 'Bật JavaScript để bước vào vườn.',
    features: ['Ngồi thiền trong điện tròn','Im lặng bên người khác','Bài tập hô hấp','Để lại đèn và tấm bảng','Bức tranh tường chung','Giao diện sáu ngôn ngữ'], currency: 'VND'
  },
  th: {
    tagline: 'ห้องเงียบที่ไม่มีใครต้องพูด',
    about1: 'มีเจ็ดที่ให้เดินเล่น: ลานเจดีย์ สวนกล้วยไม้ สวนไผ่ สระฟ้า จุดชมแม่น้ำ ศาลาน้ำชา และป่าไม้เล็ก แสงเปลี่ยนตามเวลาในแต่ละวัน และแต่ละฤดูมีละอองต่างกันลอยอยู่ในอากาศ',
    about2: 'แตะพื้นเพื่อเดิน นั่งพักสักครู่ ฝึกหายใจ ฝากไฟไว้ให้ใครสักคน เขียนเรื่องในใจแล้วดูมันค่อย ๆ จางหาย หรือลงเส้นหนึ่งเส้นบนภาพวาดร่วมที่ศาลาน้ำชา',
    nojs: 'เปิด JavaScript เพื่อเข้าสู่สวน',
    features: ['นั่งสมาธิในอุโบสถทรงกลม','เงียบ ๆ ด้วยกัน','ฝึกหายใจ','ฝากไฟและป้ายข้อความ','ภาพวาดที่ทุกคนร่วมวาด','อินเทอร์เฟซ 6 ภาษา'], currency: 'THB'
  },
  ja: {
    tagline: '誰も話さなくていい、静かな部屋',
    about1: '歩ける場所が七つあります。塔影坪、蘭園、竹園、天池、望江台、茶棚、樹語坪。光は時間帯で変わり、季節ごとに違う粒が空中を漂います。',
    about2: '地面をクリックして歩く、少し座って休む、呼吸エクササイズに沿う、誰かに灯りを残す、心配事を書いてゆっくり消えていくのを見る、茶棚のみんなの絵に一筆加える。',
    nojs: 'JavaScript を有効にすると庭園に入れます。',
    features: ['円殿で座る','他の人と静かに過ごす','呼吸エクササイズ','灯りと札を残す','みんなで描く絵','六言語のインターフェース'], currency: 'JPY'
  }
};
const OG_L10N = {
  zh: {
    lang: 'zh-CN', enter: '走进庭院', guide: '静坐指南', fish: '木鱼', beads: '盘手串', bowl: '颂钵', dock: '法器', bowltip: '支持', site: '方寸之间', locale: 'zh_CN',
    timer: '番茄钟', study: '线上自习室 (EN)',
    title: '方寸之间 · 东方庭院专注与线上自习室',
    desc: '方寸之间（Stillroom）是一座可以专注和自习的东方庭院。用番茄钟读一章书，和他人安静自习，或走进圆殿静坐。无需注册、摄像头或聊天。',
    descOg: '用番茄钟专注，和他人安静自习，或走进东方庭院静坐。'
  },
  en: {
    lang: 'en', enter: 'Enter the garden', guide: 'Sitting guide', fish: 'Wooden fish', beads: 'Beads', bowl: 'Singing bowl', dock: 'Tools', bowltip: 'Support', site: 'Stillroom', locale: 'en_US',
    timer: 'Pomodoro timer', study: 'Online study room',
    title: 'Stillroom · A Quiet Garden for Focus and Silent Study',
    desc: 'Set a Pomodoro timer, study together without cameras or chat, or walk through a Chinese temple garden. Free in your browser, no sign-up.',
    descOg: 'Focus with a Pomodoro timer or join a silent online study room in a Chinese garden.'
  },
  ko: {
    lang: 'ko', enter: '정원으로 들어가기', guide: '명상 안내', fish: '목탁', beads: '염주', bowl: '싱잉볼', dock: '법기', bowltip: '후원', site: '고요한 방', locale: 'ko_KR',
    timer: '뽀모도로 타이머', study: '스터디룸 (EN)',
    title: '고요한 방 · 정원에서 집중하는 온라인 스터디룸',
    desc: '뽀모도로 타이머로 혼자 집중하거나 온라인 스터디룸에서 함께 공부해 보세요. 쉬는 시간에는 사찰 정원을 거닐 수 있어요. 가입과 카메라, 채팅 없이 무료로 이용하세요.',
    descOg: '정원에서 뽀모도로 타이머로 집중하거나 말없이 함께 공부하세요.'
  },
  vi: {
    lang: 'vi', enter: 'Bước vào vườn', guide: 'Hướng dẫn ngồi thiền', fish: 'Mộc ngư', beads: 'Tràng hạt', bowl: 'Bát cộng hưởng', dock: 'Pháp khí', bowltip: 'Ủng hộ', site: 'Stillroom', locale: 'vi_VN',
    timer: 'Đồng hồ Pomodoro', study: 'Phòng học (EN)',
    title: 'Stillroom · Khu vườn yên tĩnh để học và tập trung',
    desc: 'Dùng đồng hồ Pomodoro để tập trung, học cùng nhau trong im lặng hoặc dạo quanh sân chùa. Miễn phí, không cần đăng ký, bật camera hay trò chuyện.',
    descOg: 'Hẹn giờ Pomodoro hoặc vào phòng học trực tuyến yên tĩnh giữa khu vườn.'
  },
  th: {
    lang: 'th', enter: 'เข้าสู่สวน', guide: 'คู่มือนั่งสมาธิ', fish: 'ปลาไม้', beads: 'ลูกประคำ', bowl: 'ชามสิงกิ้งโบวล์', dock: 'เครื่องมือ', bowltip: 'สนับสนุน', site: 'Stillroom', locale: 'th_TH',
    timer: 'จับเวลาโพโมโดโร', study: 'ห้องเรียน (EN)',
    title: 'Stillroom · สวนสงบและห้องอ่านหนังสือออนไลน์',
    desc: 'ตั้งเวลาแบบโพโมโดโร อ่านหนังสือด้วยกันเงียบ ๆ หรือพักเดินเล่นในสวนวัดจีน ใช้ฟรี ไม่ต้องสมัคร เปิดกล้อง หรือแชต',
    descOg: 'ตั้งเวลาแบบโพโมโดโรหรือเข้าห้องอ่านหนังสือออนไลน์ในสวนสงบ'
  },
  ja: {
    lang: 'ja', enter: '庭園に入る', guide: '座り方ガイド', fish: '木魚', beads: '数珠', bowl: 'シンギングボウル', dock: '法器', bowltip: '支援', site: 'Stillroom', locale: 'ja_JP',
    timer: 'ポモドーロタイマー', study: '自習室 (EN)',
    title: 'Stillroom · 静かな庭で集中できるオンライン自習室',
    desc: 'ポモドーロタイマーで集中したり、オンライン自習室で誰かと静かに勉強したり。休憩には中国の寺院の庭を散歩できます。登録・カメラ・チャット不要で無料です。',
    descOg: '静かな庭でポモドーロタイマーを使ったり、オンライン自習室で一緒に学んだりできます。'
  }
};
for (const code of Object.keys(OG_L10N)) {
  const t = OG_L10N[code], a = ABOUT[code];
  // code 是两字母的语言代码（zh / en / ko / vi / th / ja），lang 是页面标记用的全称（zh-CN / en / ko / vi / th / ja）。
  // 指向分语言页面的链接必须用 code，才能和 hreflang、sitemap 里的地址逐字一致。
  Object.assign(t, a, { code });
  // 其余五种语言的 og:locale：分享卡片据此声明替代版本，新增语言时不必手工维护这张表。
  t.localeAlts = Object.values(OG_L10N).filter(o => o !== t).map(o => o.locale);
  t.jsonld = { '@context': 'https://schema.org', '@type': 'WebApplication', name: t.site, alternateName: ['方寸之间', 'Stillroom', '고요한 방'],
    description: t.descOg, applicationCategory: 'LifestyleApplication', operatingSystem: 'Web',
    offers: { '@type': 'Offer', price: '0', priceCurrency: a.currency }, inLanguage: LANG_CODES, featureList: [t.timer, t.study, ...a.features] };
}
// 指南页按语言拆开后的标题与简介。正文在 public/guide.html 的六个语言区块里。
const GUIDE_L10N = {
  zh: { title: '方寸之间 · 使用指南', titleOg: '方寸之间 · 使用指南与常见问题',
        desc: '方寸之间（Stillroom）使用指南：从塔影坪进入圆殿，选一方蒲团静坐；也可在庭院漫步、呼吸、放河灯。无需注册。',
        descOg: '从塔影坪走进圆殿，选一方蒲团静坐。查看地图、庭院与可选互动的使用指南。' },
  en: { title: 'Stillroom · Garden and study guide', titleOg: 'Stillroom · Garden and study guide',
        desc: 'Learn how to start a focus timer, study together and visit the Grove. Find your way around the garden, from meditation mats to river lanterns.',
        descOg: 'Walk into the round hall, choose a mat and sit quietly. A guide to the garden and what you can do here.' },
  ko: { title: '고요한 방 · 온라인 사찰 이용 안내', titleOg: '고요한 방 · 명상 안내와 자주 묻는 질문',
        desc: '온라인 사찰 고요한 방 이용 안내: 원형 법당에 들어가 방석을 골라 조용히 앉는 방법, 호흡 연습, 연등 띄우기, 공동 그림 벽. 채팅도 가입도 없습니다.',
        descOg: '원형 법당에 들어가 방석을 골라 조용히 앉아 보세요. 정원과 할 수 있는 일을 안내합니다.' },
  vi: { title: 'Stillroom · Hướng dẫn sử dụng ngôi chùa trực tuyến', titleOg: 'Stillroom · Hướng dẫn ngồi thiền và các câu hỏi thường gặp',
        desc: 'Cách sử dụng Stillroom, một ngôi chùa trực tuyến yên tĩnh: bước vào điện tròn, chọn một chiếc đệm và ngồi yên tĩnh bên người khác. Không chat, không cần đăng ký. Kèm hướng dẫn hô hấp, thả hoa đăng và bức tranh tường chung.',
        descOg: 'Bước vào điện tròn, chọn một chiếc đệm và ngồi trong im lặng. Hướng dẫn về khu vườn và những điều có thể làm ở đây.' },
  th: { title: 'Stillroom · คู่มือการใช้วัดออนไลน์', titleOg: 'Stillroom · คู่มือนั่งสมาธิและคำถามที่พบบ่อย',
        desc: 'วิธีใช้ Stillroom วัดออนไลน์ที่เงียบสงบ: เข้าไปในอุโบสถทรงกลม เลือกเบาะ แล้วนั่งเงียบ ๆ ด้วยกัน ไม่มีแชท ไม่ต้องสมัครสมาชิก พร้อมคู่มือหายใจ การปล่อยโคมลอยน้ำ และภาพวาดร่วม',
        descOg: 'เข้าไปในอุโบสถทรงกลม เลือกเบาะ แล้วนั่งเงียบ ๆ คู่มือเดินในสวนและสิ่งที่ทำได้ที่นี่' },
  ja: { title: 'Stillroom · オンライン寺院の使い方', titleOg: 'Stillroom · 座り方ガイドとよくある質問',
        desc: '静かなオンライン寺院 Stillroom の使い方。円殿に入って座布団を選び、他の人と静かに座ります。チャットも会員登録も不要。呼吸ガイド、灯籠流し、みんなで描く絵もあります。',
        descOg: '円殿に入って座布団を選び、静かに座ってみてください。庭園の歩き方と、ここでできることのガイド。' }
};

function reqLang(req, env) {
  const u = new URL(req.url);
  const q = (u.searchParams.get('lang') || '').slice(0, 2).toLowerCase();
  if (OG_L10N[q]) return q;
  if (['/', '/quiet', '/focus'].includes(u.pathname)) return 'en';
  const al = (req.headers.get('accept-language') || '').toLowerCase();
  for (const part of al.split(',')) {
    const c = part.trim().slice(0, 2);
    if (OG_L10N[c]) return c;
  }
  // 无语言偏好时按 cf.country 分流：大中华区回落到中文
  const cc = String((req.cf && req.cf.country) || '').toUpperCase();
  if (cc === 'CN' || cc === 'TW' || cc === 'HK') return 'zh';
  if (cc === 'KR') return 'ko';
  if (cc === 'VN') return 'vi';
  if (cc === 'TH') return 'th';
  if (cc === 'JP') return 'ja';
  const d = String(env.DEFAULT_LANG || 'en').toLowerCase().slice(0, 2);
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

// ── 统计标签（生产专用）：单一来源 lib/site-config.json 的 analyticsTags ──
// GA4 / Clarity / GTM / Cloudflare Web Analytics / Plausible：配置里哪个 key 在就渲染哪个，
// 全部在 </head> 前注入（不改 HTML 模板 → /classic 冻结基线保持原样；爬虫抓 og 不执行 JS 不受影响）。
// 仅生产域名（PUBLIC_ORIGIN 的 host）注入：workers.dev 预览与 wrangler dev 本地一个脚本都不发。
// 每个 id 先过白名单正则再进 HTML，配置写坏也拼不出引号或标签之外的内容。
function isProdOrigin(req, env) {
  const fixed = String(env.PUBLIC_ORIGIN || '').replace(/\/+$/, '');
  if (!fixed) return false;
  try { return new URL(req.url).host === new URL(fixed).host; } catch (e) { return false; }
}

function analyticsHeadTags(prod, html) {
  if (!prod) return [];
  const t = (siteConfig && siteConfig.analyticsTags) || {};
  const id = (v, re) => { const s = String(v == null ? '' : v).trim(); return re.test(s) ? s : ''; };
  const tags = [];
  // GA4：gtag 引导写成普通代码（不是脚本正文），再加载 gtag/js
  const ga4 = id(t.ga4, /^G-[A-Z0-9_-]{2,20}$/);
  if (ga4 && html.indexOf('googletagmanager.com/gtag/js') < 0) {
    tags.push('<script>window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments)};gtag("js",new Date());gtag("config","' + ga4 + '");</script>');
    tags.push('<script async src="https://www.googletagmanager.com/gtag/js?id=' + ga4 + '"></script>');
  }
  // Clarity：官方排队函数 + tag 加载器
  const clarityId = id(t.clarity, /^[a-z0-9]+$/);
  if (clarityId && html.indexOf('clarity.ms/tag/') < 0) {
    tags.push('<script>window.clarity=window.clarity||function(){(window.clarity.q=window.clarity.q||[]).push(arguments)};</script>');
    tags.push('<script async src="https://www.clarity.ms/tag/' + clarityId + '"></script>');
  }
  // Google Tag Manager：dataLayer 先推 gtm.start，再加载 gtm.js
  const gtm = id(t.gtm, /^GTM-[A-Z0-9_-]{2,16}$/);
  if (gtm && html.indexOf('googletagmanager.com/gtm.js') < 0) {
    tags.push('<script>window.dataLayer=window.dataLayer||[];window.dataLayer.push({"gtm.start":Date.now(),event:"gtm.js"});</script>');
    tags.push('<script async src="https://www.googletagmanager.com/gtm.js?id=' + gtm + '"></script>');
  }
  // Cloudflare Web Analytics：token 走 data-cf-beacon 属性
  const cfToken = id(t.cloudflare, /^[A-Za-z0-9_-]{8,64}$/);
  if (cfToken && html.indexOf('static.cloudflareinsights.com') < 0) {
    tags.push('<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=\'{"token":"' + cfToken + '"}\'></script>');
  }
  // Plausible：src 与 domain 都读配置
  const pl = (t.plausible && typeof t.plausible === 'object') ? t.plausible : {};
  const plSrc = String(pl.src || ''), plDom = id(pl.domain, /^[A-Za-z0-9.-]+$/);
  if (plDom && /^https:\/\/[^\s"'<>]+$/.test(plSrc) && html.indexOf('data-domain=') < 0) {
    tags.push('<script defer data-domain="' + plDom + '" src="' + plSrc + '"></script>');
  }
  return tags;
}

// ── 站点事件落库（POST /api/_site/events，Events 契约的第三上报通道）──
// 表 shipsite_events：cf/migrations/0001_shipsite_events.sql，D1 绑定名 DB（见 wrangler.jsonc）。
// 校验：id = evt_ + 16 位小写 hex；name ^[a-z][a-z0-9_]{1,39}$ 且不得是支付四事件
//（purchase / refund / checkout_started / checkout_completed 只许支付代码以 evs_ 直写，一律 400）；
// path / props / sid 收敛长度与字符；occurred_at 缺省取 Worker 的 ISO 时间。
// 每访客每分钟限速（x-shipsite-qa-visit 头优先，否则连接 IP），每小时顺带清一次 90 天前的旧行。
const RESERVED_EVENT_NAMES = { purchase: 1, refund: 1, checkout_started: 1, checkout_completed: 1 };
const EVENT_RATE_PER_MIN = 60;
const eventRateWindow = new Map();
let lastEventSweepAt = 0;

function eventVisitorKey(req) {
  const qa = String(req.headers.get('x-shipsite-qa-visit') || '').trim();
  if (/^[A-Za-z0-9._:-]{1,80}$/.test(qa)) return 'qa:' + qa;
  return 'ip:' + String(req.headers.get('cf-connecting-ip') || 'unknown');
}

function eventRateLimited(key) {
  const now = Date.now();
  const q = (eventRateWindow.get(key) || []).filter(t => now - t < 60000);
  eventRateWindow.set(key, q);
  if (q.length >= EVENT_RATE_PER_MIN) return true;
  q.push(now);
  if (eventRateWindow.size > 500) {
    for (const [k, v] of eventRateWindow) {
      if (!v.length || now - v[v.length - 1] > 60000) eventRateWindow.delete(k);
    }
  }
  return false;
}

async function siteEventsRoute(req, env, ctx) {
  const fail = (status, err) => new Response(JSON.stringify({ error: err }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  let b;
  try { b = await req.json(); } catch (e) { return fail(400, 'badjson'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail(400, 'badbody');
  const id = String(b.id || ''), name = String(b.name || '');
  if (!/^evt_[0-9a-f]{16}$/.test(id)) return fail(400, 'bad_id');
  if (!/^[a-z][a-z0-9_]{1,39}$/.test(name)) return fail(400, 'bad_name');
  if (RESERVED_EVENT_NAMES[name]) return fail(400, 'reserved_name');
  let path = String(b.path || '').slice(0, 300);
  if (!/^[\x20-\x7e]*$/.test(path) || /["'<>\\]/.test(path)) path = '';
  const props = (b.props && typeof b.props === 'object' && !Array.isArray(b.props)) ? b.props : {};
  let propsJson = JSON.stringify(props);
  if (propsJson.length > 2000) propsJson = '{}';
  const sid = /^[0-9a-f]{16}$/.test(String(b.sid === undefined ? '' : b.sid)) ? String(b.sid) : '';
  const at = (typeof b.occurred_at === 'string' && b.occurred_at.length <= 40 && !isNaN(Date.parse(b.occurred_at)))
    ? new Date(Date.parse(b.occurred_at)).toISOString() : new Date().toISOString();
  if (!env.DB) return fail(503, 'no_d1');
  if (eventRateLimited(eventVisitorKey(req))) return fail(429, 'rate_limited');
  try {
    await env.DB.prepare('INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, name, path, propsJson, at, sid).run();
    const now = Date.now();
    if (now - lastEventSweepAt > 3600000) {
      lastEventSweepAt = now;
      try {
        const sweep = env.DB.prepare('DELETE FROM shipsite_events WHERE occurred_at < ?')
          .bind(new Date(now - 90 * 86400000).toISOString()).run();
        if (ctx && ctx.waitUntil) ctx.waitUntil(sweep.catch(() => {}));
      } catch (e) {}
    }
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    return fail(500, 'db');
  }
}

// hreflang：首页（/ 与 /quiet 归并成一组）和指南页（/guide）各成一组。?lang= 变体自指 canonical，
// 三语互为替代页 → 六语互为替代页（2026-11-26），x-default 指向不带参数的入口（首页与专注页默认英文）。
// 若不把 ?lang= 页自指 canonical，Google 会视其为带参数重复页并忽略 hreflang。
function langAlt(req, canon) {
  const u = new URL(req.url);
  const p = u.pathname, page = (p === '/' || p === '/quiet') ? '/' : ['/guide','/focus'].includes(p) ? p : null;
  if (!page) return null;
  const q = (u.searchParams.get('lang') || '').toLowerCase().slice(0, 2);
  const tags = ['x-default'].concat(LANG_CODES).map(h =>
    '<link rel="alternate" hreflang="' + h + '" href="' + canon + page + (h === 'x-default' || (page === '/focus' && h === 'en') ? '' : '?lang=' + h) + '">'
  ).join('\n');
  return { self: OG_L10N[q] ? canon + page + (page === '/focus' && q === 'en' ? '' : '?lang=' + q) : '', tags };
}

// 把 <!--KEY:xx-->…<!--/KEY:xx--> 标出的、不属于当前语言的区块整段去掉。
function dropBlocks(html, key, keep) {
  let out = html;
  for (const code of LANG_CODES) {
    if (code === keep) continue;
    const open = '<!--' + key + ':' + code + '-->', close = '<!--/' + key + ':' + code + '-->';
    const a = out.indexOf(open), b = a < 0 ? -1 : out.indexOf(close, a);
    if (a >= 0 && b >= 0) out = out.slice(0, a) + out.slice(b + close.length);
  }
  return out;
}

// 指南页一次只给一种语言：正文区块和常见问题的结构化数据都只留当前语言，
// 标题与简介也换成该语言的。三种语言堆在同一地址时，搜索引擎只能把它当成一个中文页。
function guidePage(html, lang) {
  const g = GUIDE_L10N[lang];
  return dropBlocks(dropBlocks(html, 'GUIDE', lang), 'FAQ', lang)
    .replace(/<!--\/?(?:GUIDE|FAQ):[a-z]{2}-->/g, '')
    .replace(/__G_TITLE_OG__/g, escHtml(g.titleOg)).replace(/__G_TITLE__/g, escHtml(g.title))
    .replace(/__G_DESC_OG__/g, escHtml(g.descOg)).replace(/__G_DESC__/g, escHtml(g.desc));
}

function inject(html, req, env, canon) {
  let out = html
    .replace(/__CANON__/g, canon)
    .replace(/"__CONTACT_EMAIL__"/g, JSON.stringify(env.CONTACT || 'support@joinstillroom.com'))
    .replace(/"__DONATE_URL__"/g, JSON.stringify(env.DONATE_URL || ''))
    .replace(/"__AFDIAN_URL__"/g, JSON.stringify(env.AFDIAN_URL || ''))
    .replace(/__VERIFY_METAS__/g, verifyTags(env));
  if (out.indexOf('__L_LANG__') >= 0) {
    const t = OG_L10N[reqLang(req, env)];
    const tags = {
      __L_TITLE__: t.title, __L_DESC_OG__: t.descOg, __L_DESC__: t.desc, __L_SITE__: t.site, __L_ENTER__: t.enter,
      __L_GUIDE__: t.guide, __L_FOCUS__: t.timer, __L_STUDY__: t.study,
      __L_FOCUS_URL__: t.code === 'en' ? '/focus' : '/focus?lang=' + t.code,
      __L_FISH__: t.fish, __L_DOCK__: t.dock, __L_TEA__: t.bowltip, __L_BEADS__: t.beads, __L_BOWL__: t.bowl,
      __L_LOCALE__: t.locale, __L_LANG__: t.lang, __L_CODE__: t.code, __L_TAGLINE__: t.tagline, __L_ABOUT1__: t.about1, __L_ABOUT2__: t.about2, __L_NOJS__: t.nojs
    };
    for (const k in tags) out = out.split(k).join(escHtml(tags[k]));
    out = out.split('__L_LOCALE_ALTS__').join(t.localeAlts.map(l => '<meta property="og:locale:alternate" content="' + l + '">').join('\n'));
    // JSON 放在 <script type="application/ld+json"> 里，不能再做 HTML 转义。
    out = out.split('__L_JSONLD__').join(JSON.stringify(t.jsonld));
  }
  const alt = langAlt(req, canon);
  if (alt) {
    if (alt.self) out = out.replace(/<meta property="og:url"[^>]*>/, '<meta property="og:url" content="' + alt.self + '">').replace(/<link rel="canonical"[^>]*>/, '<link rel="canonical" href="' + alt.self + '">\n' + alt.tags);
    else out = out.replace('</head>', alt.tags + '\n</head>');
  }
  // 统计标签全部来自 lib/site-config.json 的 analyticsTags（id 换新只改配置），仅生产域名注入；
  // workers.dev 预览与 wrangler dev 本地一个第三方脚本都不发。
  // Keep the standalone timer light. Only load the site's aggregate Plausible counter here.
  const path = new URL(req.url).pathname;
  if (path === '/study-room') return out; // Keep invitation fragments out of analytics.
  const focus = path === '/focus';
  const head = analyticsHeadTags(isProdOrigin(req, env), out).filter(tag => !focus || tag.includes('data-domain='));
  if (head.length) out = out.replace('</head>', head.join('\n') + '\n</head>');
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
    if (p === '/ws/study') {
      if (req.headers.get('upgrade') !== 'websocket') return new Response(null, { status: 426 });
      if (req.headers.get('origin') !== u.origin) return new Response(null, { status: 403 });
      return env.STUDY.get(env.STUDY.idFromName('invites-v1')).fetch(req);
    }
    // WebSocket → DO
    if (p === '/ws' && req.headers.get('upgrade') === 'websocket') {
      const id = env.ENGINE.idFromName('global');
      const stub = env.ENGINE.get(id);
      return stub.fetch(req);
    }
    // API → DO：原始请求直接透传（DO 侧识别 /api/* 与 /rpc/* 双别名），无 URL 构造
    if (DO_API[p] || ['/api/tea/webhook','/api/tea/status','/api/tea/checkout'].includes(p)) {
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
    // 站点事件（Events 契约）：POST /api/_site/events → D1 shipsite_events。
    // 非法 body 一律 400（支付四事件名也在拒收之列），成功 204；这条路由对 POST 绝不 404。
    if (p === '/api/_site/events' && req.method === 'POST') {
      return siteEventsRoute(req, env, ctx);
    }
    const legacyTerm = /^\/(?:ko|en)\/terms\/([a-z-]+)\/?$/.exec(p);
    if (legacyTerm && TERM_SLUGS.includes(legacyTerm[1])) {
      return Response.redirect(canon + '/terms/' + legacyTerm[1], 301);
    }
    // robots / sitemap
    if (p === '/robots.txt') {
      return new Response(robotsTxt(canon), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    if (p === '/sitemap.xml') {
      // 分语言地址按 LANG_CODES 生成，顺序与语言菜单一致；不带参数的 / 与 /guide 另列在前面。
      const langUrls = page => LANG_CODES.filter(c => page !== '/focus' || c !== 'en').map(c => '<url><loc>' + canon + page + '?lang=' + c + '</loc></url>').join('\n');
      const termUrls = TERM_SLUGS
        .map(s => '<url><loc>' + canon + '/terms/' + s + '</loc><changefreq>yearly</changefreq><priority>0.5</priority></url>').join('');
      return new Response('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>' + canon + '/</loc><changefreq>daily</changefreq><priority>1.0</priority></url>\n' + langUrls('/') + '\n<url><loc>' + canon + '/gallery</loc><changefreq>hourly</changefreq><priority>0.8</priority></url>\n<url><loc>' + canon + '/guide</loc><changefreq>weekly</changefreq><priority>0.9</priority></url>\n' + langUrls('/guide') + '\n<url><loc>' + canon + '/focus</loc></url>\n' + langUrls('/focus') + '\n<url><loc>' + canon + '/study-room</loc></url>\n<url><loc>' + canon + '/pricing</loc></url>\n<url><loc>' + canon + '/still-room</loc></url>' + '\n<url><loc>' + canon + '/breath</loc><changefreq>monthly</changefreq><priority>0.7</priority></url>\n<url><loc>' + canon + '/terms</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>\n' + termUrls + '\n<url><loc>' + canon + '/muyu</loc></url>\n</urlset>\n', { headers: { 'content-type': 'application/xml; charset=utf-8' } });
    }
    // HTML 页：走注入
    if (HTML_PAGES[p] && req.method === 'GET') {
      const asset = await env.ASSETS.fetch('https://assets/' + HTML_PAGES[p]);
      if (asset.ok) {
        let html = await asset.text();
        if (p === '/focus') html = focusPage(html,reqLang(req,env));
        if (p === '/muyu') html = practicePage(html,u.searchParams,reqLang(req,env));
        if (p === '/guide') html = guidePage(html, reqLang(req, env));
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
