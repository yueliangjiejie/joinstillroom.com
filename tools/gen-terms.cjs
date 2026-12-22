#!/usr/bin/env node
/* 生成 /terms 下的 24 节气内容页（静态 HTML，三语，含 SEO 元信息与 JSON-LD）。
 * 用法：node tools/gen-terms.mjs
 * 输出：public/terms/index.html + public/terms/<slug>/index.html
 * 注意：与 quiet.html 的 TERM_DATA / TERM_GROUPS 保持同步；节气日期改动时两边都要改。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'public', 'terms');
/* 出稿即烘定正式域名：静态页在 CF/Node 端都是原始文件直发，不走 serveHtml 的 __CANON__ 替换 */
const BASE = String(process.env.STILLROOM_BASE || 'https://joinstillroom.com').replace(/\/+$/, '');
function bake(s) { return s.replace(/__CANON__/g, BASE); }

/* [slug, 月, 日, 中文, English, 한국어] — 顺序与 quiet.html TERM_DATA 一致 */
const TERMS = [
  ['start-of-spring',       2,  4, '立春',    'Start of Spring',      '입춘'],
  ['rain-water',            2, 19, '雨水',    'Rain Water',           '우수'],
  ['awakening-of-insects',  3,  5, '惊蛰',    'Awakening of Insects', '경칩'],
  ['spring-equinox',        3, 20, '春分',    'Spring Equinox',       '춘분'],
  ['pure-and-bright',       4,  4, '清明',    'Clear and Bright',     '청명'],
  ['grain-rain',            4, 20, '谷雨',    'Grain Rain',           '곡우'],
  ['start-of-summer',       5,  5, '立夏',    'Start of Summer',      '입하'],
  ['grain-buds',            5, 21, '小满',    'Grain Buds',           '소만'],
  ['grain-in-ear',          6,  5, '芒种',    'Grain in Ear',         '망종'],
  ['summer-solstice',       6, 21, '夏至',    'Summer Solstice',      '하지'],
  ['minor-heat',            7,  7, '小暑',    'Minor Heat',           '소서'],
  ['major-heat',            7, 22, '大暑',    'Major Heat',           '대서'],
  ['start-of-autumn',       8,  7, '立秋',    'Start of Autumn',      '입추'],
  ['end-of-heat',           8, 23, '处暑',    'End of Heat',          '처서'],
  ['white-dew',             9,  7, '白露',    'White Dew',            '백로'],
  ['autumn-equinox',        9, 23, '秋分',    'Autumn Equinox',       '추분'],
  ['cold-dew',             10,  8, '寒露',    'Cold Dew',             '한로'],
  ['frosts-descent',       10, 23, '霜降',    "Frost's Descent",      '상강'],
  ['start-of-winter',      11,  7, '立冬',    'Start of Winter',      '입동'],
  ['minor-snow',           11, 22, '小雪',    'Minor Snow',           '소설'],
  ['major-snow',           12,  7, '大雪',    'Major Snow',           '대설'],
  ['winter-solstice',      12, 21, '冬至',    'Winter Solstice',      '동지'],
  ['minor-cold',            1,  5, '小寒',    'Minor Cold',           '소한'],
  ['major-cold',            1, 20, '大寒',    'Major Cold',           '대한']
];

/* 与 quiet.html TERM_GROUPS 相同顺序：6 组，每组 4 句；termIdx>>2 为组，termIdx%4 取句 */
const GROUP_LINES = {
  zh: [['从一件小事开始','种点什么吧','天会亮得早一些','不急，慢慢来'],
       ['会长出来的','雨会停的','小满就很好','出门透透气'],
       ['吃点凉的','找个荫凉处','走慢一点','出汗了就歇歇'],
       ['收起一件小事','适合去散步','放下一件旧事','留一点给自己'],
       ['手边要有热茶','早点回家','被窝是好的','多穿一点'],
       ['吃点热乎的','快到年底了','今年也辛苦了','熬过这一阵']],
  en: [['Start with one small thing','Plant something','Daylight lasts longer now','No rush at all'],
       ['It will grow','The rain will stop','Enough is enough','Get some fresh air'],
       ['Have something cold','Find some shade','Walk slower','Rest when you sweat'],
       ['Tidy one small thing','Good weather for a walk','Let go of one old thing','Keep a little for yourself'],
       ['Keep tea within reach','Head home early','The blanket is good','Wear one more layer'],
       ['Eat something hot','The year is wrapping up','You worked hard this year','This stretch will pass']],
  ko: [['작은 것부터 시작해요','뭔가 심어볼까요','해가 조금 더 길어져요','천천히 해도 괜찮아요'],
       ['자라날 거예요','비는 그칠 거예요','지금도 충분해요','바깥바람 쐬어요'],
       ['차가운 것 하나 먹기','시원한 그늘 찾기','천천히 걷기','땀이 나면 쉬기'],
       ['작은 정리 하나','산책하기 좋은 계절','옛일 하나 내려놓기','나에게 조금 남기기'],
       ['따뜻한 차 곁에 두기','일찍 집에 가기','이불은 좋은 거예요','겹쳐 입기'],
       ['뜨거운 것 먹기','연말이 다가와요','올해도 수고했어요','이 고비도 지나가요']]
};

/* 每季一段物候文字（三语），页面按季共享，措辞随季节 */
const SEASON_BODY = {
  spring: {
    zh:'东风解冻，庭院里的草先绿了头。这个时节宜早睡早起，在晨光里站一会儿，让身体跟着天一起醒。',
    en:'The east wind thaws the ground, and the grass in the courtyard wakes first. Keep early hours; stand in the morning light and let your body wake with the day.',
    ko:'봄바람이 땅을 녹이고 마당의 풀이 먼저 움싹거려요. 일찍 자고 일찍 일어나, 아침 햇살 속에서 잠깐 서 있으면 몸도 하늘과 함께 깨어나요.'},
  summer: {
    zh:'昼长夜短，万物繁茂。暑气重的时候，躲进树荫里坐，听风穿过竹叶，就是最省凉的清凉散。',
    en:'Long days, short nights; everything is at its fullest. When the heat peaks, find shade, listen to the wind through the bamboo, and the day cools itself.',
    ko:'낮이 길어지고 만물이 우거지는 계절. 무더위가 오면 나무그늘에 앉아 대나무 사이 바람 소리를 들으면 제일 더운 날도 서늘해져요.'},
  autumn: {
    zh:'天高气清，一叶落而知秋。适合散步、整理和放下：把夏天没收的一件东西，还给自己。',
    en:'High clear sky; falling leaves announce the season. A good time for walks, for tidying, for letting go — return to yourself one thing summer kept from you.',
    ko:'하늘이 높아지고 낙엽이 계절을 알려요. 산책과 정리, 내려놓기에 좋은 때. 여름이 빼앗아 간 것을 하나 당신에게 돌려주세요.'},
  winter: {
    zh:'天寒地冻，万物闭藏。把日子过成炉边的一壶热茶：慢一点，暖一点，等春天自己走来。',
    en:'Cold and still; all things turn inward. Live like a pot of tea by the stove — slower, warmer, and let spring arrive on its own.',
    ko:'추워지고 만물이 감춰지는 계절. 찻주전자 하나 곁에 두고, 조금 더 천천히, 조금 더 따뜻하게. 봄은 저절로 돌아와요.'}
};
function seasonOf(m) { return (m >= 2 && m <= 4) ? 'spring' : (m >= 5 && m <= 7) ? 'summer' : (m >= 8 && m <= 10) ? 'autumn' : 'winter'; }
const seasonName = { zh: { spring: '春', summer: '夏', autumn: '秋', winter: '冬' }, en: { spring: 'spring', summer: 'summer', autumn: 'autumn', winter: 'winter' }, ko: { spring: '봄', summer: '여름', autumn: '가을', winter: '겨울' } };

function layout(p) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${p.title}</title>
<meta name="description" content="${p.desc}">
<meta property="og:title" content="${p.ogTitle}">
<meta property="og:description" content="${p.desc}">
<meta property="og:image" content="__CANON__/og.png">
<meta property="og:type" content="article">
<meta property="og:site_name" content="方寸之间">
<meta property="og:url" content="__CANON__/terms/${p.slug}">
<meta property="og:locale" content="zh_CN">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="__CANON__/terms/${p.slug}">
<link rel="icon" href="/icon-192.png">
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Article","headline":"${p.title}","about":{"@type":"Thing","name":"${p.tzh} 节气"},"isPartOf":{"@type":"WebSite","name":"方寸之间"},"inLanguage":"zh","dateModified":"${p.year}"}
</script>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#10181d;color:#d7eaec;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Apple SD Gothic Neo',sans-serif;line-height:2;padding:40px 20px 60px;max-width:760px;margin:0 auto}
h1{color:#e8c88a;font-weight:500;font-size:26px;margin-bottom:6px}
.sub{color:#8fa9ac;font-size:13px;margin-bottom:8px}
.date{color:#e8c88a;font-size:13px;letter-spacing:.2em;margin-bottom:28px}
p{font-size:14px;margin-bottom:12px}
.note{background:rgba(232,200,138,.07);border-left:2px solid rgba(232,200,138,.45);padding:8px 14px;font-size:13px;color:#e8dcc0;margin:20px 0}
.cta-row{margin-top:26px;display:flex;gap:14px;flex-wrap:wrap}
.cta{display:inline-block;padding:10px 30px;border:1px solid rgba(232,200,138,.5);border-radius:999px;color:#f0dcae;text-decoration:none;font-size:15px}
.cta:hover{background:rgba(232,200,138,.12)}
.back{color:#7fb3d5;text-decoration:none;font-size:13px;display:inline-block;margin-top:24px}
.foot{margin-top:40px;font-size:12px;color:#5f7d80;line-height:1.8}
.links{margin-top:16px;display:flex;gap:16px;flex-wrap:wrap;font-size:13px}
.links a{color:#7fb3d5;text-decoration:none}
</style>
</head>
<body>
<h1>${p.tzh}<span style="font-size:15px;color:#8fa9ac;font-weight:400;margin-left:10px">${p.ten}</span></h1>
<p class="sub">${p.tko}</p>
<p class="date">约 ${p.m} 月 ${p.d} 日 · ${p.seasonZh} · 季</p>
<p>${p.bodyZh}</p>
<div class="note">${p.lineZh}</div>
<h2 style="font-size:15px;color:#d7eaec;font-weight:500;margin:22px 0 6px">In English</h2>
<p>${p.bodyEn}</p>
<p style="color:#8fa9ac;font-size:13px">“${p.lineEn}”</p>
<h2 style="font-size:15px;color:#d7eaec;font-weight:500;margin:22px 0 6px">한국어</h2>
<p>${p.bodyKo}</p>
<p style="color:#8fa9ac;font-size:13px">“${p.lineKo}”</p>
<p class="cta-row"><a class="cta" href="/">进去坐一会儿</a><a class="cta" href="/breath" style="border-color:rgba(127,216,220,.4);color:#a7d6d8">呼吸练习</a></p>
<a class="back" href="/terms">← 全部节气</a>
<div class="foot">本作品为虚拟文化空间，节气文案与场景意象与景区及寺院官方无关。空间借鉴南宁景区的山林与寺院建筑意象。
<div class="links"><a href="/">首页</a><a href="/terms">节气志</a><a href="/breath">呼吸练习指南</a><a href="/guide">使用指南</a></div></div>
<footer style="text-align:center;font-size:13px;padding:12px 0"><a style="color:inherit" href="mailto:support@joinstillroom.com">support@joinstillroom.com</a></footer>
</body>
</html>
`;
}

const idxJson = {
  '@context': 'https://schema.org', '@type': 'ItemList',
  itemListElement: TERMS.map((t, i) => ({
    '@type': 'ListItem', position: i + 1, name: `${t[3]} ${t[4]}`,
    url: '/terms/' + t[0], inLanguage: ['zh', 'en', 'ko']
  }))
};

const year = new Date().getFullYear();
const idxHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>节气志 · 二十四节气 · 方寸之间</title>
<meta name="description" content="方寸之间节气志：一年 24 个节气，一页一个。跟着节气调整呼吸与作息，在庭院里慢慢过四季。">
<meta property="og:title" content="节气志 · 方寸之间">
<meta property="og:description" content="一年 24 个节气，一页一个。跟着节气呼吸，在庭院里慢慢过四季。">
<meta property="og:image" content="__CANON__/og.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="方寸之间">
<meta property="og:url" content="__CANON__/terms">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="__CANON__/terms">
<link rel="icon" href="/icon-192.png">
<script type="application/ld+json">
${JSON.stringify(idxJson)}
</script>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{background:#10181d;color:#d7eaec;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Apple SD Gothic Neo',sans-serif;line-height:1.9;padding:40px 20px 60px;max-width:760px;margin:0 auto}
h1{color:#e8c88a;font-weight:500;font-size:24px;margin-bottom:8px}
.sub{color:#8fa9ac;font-size:13px;margin-bottom:28px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.term{display:block;background:rgba(127,216,220,.05);border:1px solid rgba(127,216,220,.14);border-radius:10px;padding:12px 14px;color:#d7eaec;text-decoration:none;font-size:14px}
.term:hover{border-color:rgba(232,200,138,.5)}
.term b{color:#e8c88a;font-weight:500}
.term small{display:block;color:#8ba9ac;font-size:11px;margin-top:2px}
.foot{margin-top:40px;font-size:12px;color:#5f7d80;line-height:1.8}
.links{margin-top:16px;display:flex;gap:16px;flex-wrap:wrap;font-size:13px}
.links a{color:#7fb3d5;text-decoration:none}
</style>
</head>
<body>
<h1>节气志</h1>
<p class="sub">一年 24 个节气，一页一个。跟着节气调整呼吸与作息，在庭院里慢慢过四季。</p>
<div class="grid">
${TERMS.map(t => {
  const s = seasonOf(t[1]);
  return `  <a class="term" href="__CANON__/terms/${t[0]}" hreflang="zh"><b>${t[3]}</b><small>${t[1]} 月 ${t[2]} 日 · ${seasonName.zh[s]}</small></a>`;
}).join('\n')}
</div>
<div class="foot">节气日期按通行版本近似排列，每年有一至两天浮动。
<div class="links"><a href="/">首页</a><a href="/breath">呼吸练习</a><a href="/guide">使用指南</a><a href="/gallery">共创作画墙</a></div></div>
<footer style="text-align:center;font-size:13px;padding:12px 0"><a style="color:inherit" href="mailto:support@joinstillroom.com">support@joinstillroom.com</a></footer>
</body>
</html>
`;

fs.mkdirSync(ROOT, { recursive: true });
let written = 0;
TERMS.forEach((t, i) => {
  const [slug, m, d, tzh, ten, tko] = t;
  const g = GROUP_LINES, s = seasonOf(m);
  const gi = i >> 2, li = i % 4;
  const p = {
    slug, m, d, tzh, ten, tko, year,
    title: `${tzh} · ${ten} · 二十四节气 · 方寸之间`,
    ogTitle: `${tzh} · 节气志 · 方寸之间`,
    desc: `${tzh}（${ten}，约 ${m} 月 ${d} 日）。方寸之间节气志：一页节气一页呼吸，跟着老历法在庭院里慢慢过四季。`,
    seasonZh: seasonName.zh[s],
    bodyZh: SEASON_BODY[s].zh, lineZh: g.zh[gi][li] + '。' + `宜：${['静坐片刻','慢走一圈','做一组呼吸','看看天色'][li]}。`,
    bodyEn: SEASON_BODY[s].en, lineEn: g.en[gi][li],
    bodyKo: SEASON_BODY[s].ko, lineKo: g.ko[gi][li]
  };
  const dir = path.join(ROOT, slug);
  fs.mkdirSync(dir, { recursive: true });
  // 保留单独编写的冬至双语问答与阅读计时入口。
  const file = path.join(dir, 'index.html');
  if (slug === 'winter-solstice' && fs.existsSync(file)) return;
  fs.writeFileSync(file, bake(layout(p)));
  written++;
});
fs.writeFileSync(path.join(ROOT, 'index.html'), bake(idxHtml));
console.log(`terms: wrote index + ${written} term pages to ${path.relative(process.cwd(), ROOT)}`);
