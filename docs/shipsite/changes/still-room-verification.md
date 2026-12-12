# 验收记录：/still-room 指南页 + 首页工具使用埋点

- 变更：chg-60771d5410e246ba96b1「每日增长：新增 still room 指南页并补齐首页工具使用埋点」
- 复核基准：de5f5a1cbaab（实现分支 commit 95dd48760927、7e24257bd012 已集成为该基准）
- 复核对象（本任务可读范围）：public/still-room/index.html、public/index.html、public/practice-tools.mjs、public/sitemap.xml
- 背景：Google 已展示 still room 相关搜索 194 次（平均第 8.4 位、0 点击）但无承接页；首页近 7 天 155 次访问但使用漏斗无数据。

口径说明：本记录只登记源码级证据与本地观察方法；npm test、正式站 200、浏览器控制台、Plausible 后台事件等动态结果由必检项 repository CI 与上线后核对得出，不在本记录中代为宣布。

## 1. /still-room 内容非模板薄页（验收条 1）

证据：public/still-room/index.html

- 首屏 lead 段直接回答 what is a still room，56 词（要求 40–60）：
  > A still room is a quiet room in an old house where herbs dried, preserves simmered, and slow work happened undisturbed. Online, a still room is a free, quiet space you open in a browser: no talking, no chat, no notifications — just a calm room where you can sit, breathe, and let your mind settle.
- 其后有完整展开，不是模板薄页：
  - What a still room is：still room 的来历与本站沿用此名的用意；
  - Who a still room is for：5 条具体人群场景（会间要 5 分钟安静、下班头脑太吵不想说话、想念远方的人、被冥想 App 与打卡吓退、喜欢无所期待的空间）；
  - It is free：无账号、无试用期、无广告、无锁房，请喝茶自愿；
  - How to make your own still room online：3 步上手（Open the room / Pick a hall / Sit）并给出离线替代做法；
  - Using a still room for mindfulness meditation：Box 4·4·4·4、Calm 4·2·6、Ease 6·6、Sleep 4·7·8 四套呼吸节奏，并内链 /breath 呼吸指南。
- FAQ 6 条真实条目，可见文本与页面内 FAQPage JSON-LD 逐字一致，覆盖用途、是否要注册/下载、是否收费、宗教性质、建议时长、与冥想 App 的区别。
- 副标题行明示免费无门槛：Free to use, forever ｜ No sign-up, no download ｜ Phone and desktop ｜ Stillroom · joinstillroom.com

## 2. 双向链接齐备（验收条 2）

- 首页 → /still-room：public/index.html 底栏按钮
  `<a class="btn" id="btn-stillroom" href="/still-room" style="text-decoration:none">什么是 Still Room</a>`
  随界面语言切换（applyLang 内 T('btn-stillroom',L.stillGuide)；zh「什么是 Still Room」／en「What is a still room?」／ko「Still Room이란?」）。
- /still-room → 首页：4 处回链
  - 正文 `<a href="/">Stillroom</a>`；
  - 步骤 1 `<a href="/">joinstillroom.com</a>`；
  - CTA `<a class="cta" href="/">Enter the still room</a>`；
  - 页脚 `<a href="/">Home</a>`。
- 上线后人工核对项（部署后执行）：正式域名下两个页面的双向链接均可见可点。

## 3. lastModified 为内容日期、非构建时间（验收条 3）

- public/sitemap.xml：`<url><loc>https://joinstillroom.com/still-room</loc><lastmod>2026-12-12</lastmod><changefreq>monthly</changefreq><priority>0.7</priority></url>` —— 日期写定在源码内，不随构建/部署时间变化。
- 页面 JSON-LD "dateModified":"2026-12-12" 与 sitemap 一致。
- 维护约定：今后改动 /still-room 正文，需同步更新这两处日期。

## 4. 首页主工具埋点 task_start / task_complete / export（验收条 4）

事件通道：public/index.html 的 trackEvent 复用 server.js 按 ANALYTICS_DOMAIN 注入的同一个无 cookie Plausible 脚本；同名事件每次页面加载只发一次（funnelSent 去重）；脚本未就绪时进官方 window.plausible.q 队列；全程 try/catch，脚本缺失（本地置空 ANALYTICS_DOMAIN）时静默无害、无网络请求、无控制台错误。

```js
function trackEvent(name){
if(funnelSent[name])return;
funnelSent[name]=true;
try{
window.plausible=window.plausible||function(){(window.plausible.q=window.plausible.q||[]).push(arguments)};
window.plausible(name);
}catch(e){}
}
```

触发点（与验收语义一一对应）：

| 事件 | 位置 | 时机 |
|---|---|---|
| task_start | showBeads() 内 trackEvent('task_start') | 打开「盘手串」主工具即开始 |
| task_complete | tapBead() 内 if(beadsCount===BEADS)trackEvent('task_complete') | 盘满 108 颗即完成 |
| export | takePhoto() 内 trackEvent('export') | 点「留影」导出/保存 PNG |

同一漏斗口径：public/practice-tools.mjs 的 practiceEvent() 按 UTC 日对同类事件去重，event==='strike' 时同步 trackEvent('task_start')，3D 场景页木鱼敲击与盘手串共用 task_start 口径，practice_* 同时进站内事件记录（/api/practice）。

本地观察方法（README 建议本地 ANALYTICS_DOMAIN= 置空，避免污染真实数据）：

1. ANALYTICS_DOMAIN= npm start 后打开首页；
2. 依次操作：打开盘手串 → 盘满 108 颗 → 点留影；
3. 控制台读取 window.plausible.q，应见 task_start、task_complete、export 三条入队记录；Network 无第三方统计请求，Console 无报错；
4. 预览/正式环境（脚本已注入）到 Plausible 后台核对三类事件到账。

## 5. 既有主流程与价格/支付零改动（验收条 5）

- 变更涉及的文件只有三个：新建 public/still-room/index.html、public/sitemap.xml 追加 /still-room 一个 url 条目、public/index.html 增加埋点与 still-room 链接；其余页面与模块不在变更内。
- public/index.html 的问候/鞠躬/盘手串/上香/敲钟/放下/留影/在场/殿堂/设置交互与 WebSocket 协议保持原样；
- 供养按钮仍仅由 DONATE_URL 环境变量开启，PayPal/爱发电双渠道、PREMIUM_CODES 兑换与 README「变现说明」未改动。

## 6. CI 与上线核对清单

- npm test（必检项 repository CI）中与本次相关的既有断言：
  - static sitemap only lists addresses the served sitemap also lists：静态 sitemap 里的 /still-room 必须也出现在 server 实际下发的那份 sitemap 中；
  - ANALYTICS_DOMAIN="" disables analytics、clarity stays when plausible is off：统计注入与关闭开关回归不受新增 trackEvent 影响。
- 上线后核对：
  - https://joinstillroom.com/still-room 返回 200；
  - 首页与 /still-room 双向链接在正式页面均可见；
  - 浏览器控制台无错误，进殿/落座/互动/留影主流程不变；
  - Plausible 后台出现 task_start、task_complete、export，使用漏斗开始有数据。

## 结论

源码层面五条变更验收均有可核对证据（第 1–5 节）；动态项按第 6 节由 repository CI 与上线后核对收口。本次复核未改动任何代码文件，仅新增本验收记录。
