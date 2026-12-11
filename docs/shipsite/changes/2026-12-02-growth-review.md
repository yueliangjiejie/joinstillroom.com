# 增长策划验收记录 · 2026-12-02 · `/`

- 任务：`task_1aaf18bad9324106887e` — Verify growth plan acceptance on `/`
- 基准提交：`88baaf13f5d5c271612849b30ccca7a36d9c3d80`
- 被验实现：`public/quiet.html`（commit `0a8e3ee36003`，本次只读，不修改）
- 本轮可读上下文：`public/quiet.html`、`server.js`、`test.js`、`package.json`、`public/index.html`、`README.md`

## 结论

**部分通过。** 路由、埋点注入机制与套餐契约可以用 `server.js` / `test.js` 直接核实；标题与 meta description 的字面量、关键词出现次数、`use` / `result` 的调用点，必须读到 `public/quiet.html` 的实际字节才能判定。本轮评审上下文里没有加载该文件内容，相应条目标为 **UNVERIFIED**，不做推断性结论。

## 1. 逐条验收

### 1.1 `strat-2026-12-02-fb181e70` — 标题与 meta description

要求：`/` 的 title 为 `Still Room — Sit in Silence in an Online Temple`，meta description 为给定文案，关键词只出现一次。

状态：**UNVERIFIED**（`public/quiet.html` 未随上下文加载）。

已核实的相关机制（`server.js`）：

- 响应里只要出现 `__L_LANG__`，`serveHtml()` 就会整组替换语言占位符：`__L_TITLE__: t.title, __L_DESC_OG__: t.descOg, __L_DESC__: t.desc, …`，随后 `for (const k in tags) out = out.split(k).join(escHtml(tags[k]));`。
- 因此 `test.js` 断言 `/?lang=zh` 的标题必须是 `<title>方寸之间 · 线上寺院静坐空间</title>`，`/?lang=ko` 必须是 `<title>고요한 방 · 온라인 사찰 명상 공간</title>`，且 `koBody.indexOf('__L_') < 0`。

需要在 `public/quiet.html` 上确认的两点：

1. `<title>` 与 `<meta name="description">` 的实际字面量是否逐字等于要求文案；
2. 该文案与上面的语言注入是否冲突 —— 若 `<title>` 写成固定英文串而页面其余部分仍保留 `__L_LANG__`，语言断言会失败；若仍是 `__L_TITLE__`，则 `/` 的标题由 `?lang=` / `Accept-Language` / `DEFAULT_LANG`（默认 `ko`）决定，不会固定为英文串。二者必须选一个并在评审里写清楚。

### 1.2 `strat-2026-12-02-fbf21bec` — `use` / `result` 事件

要求：`/` 上记录 `use`（进入静室 / 坐下）与 `result`（停留结束 / 完成一次静坐或呼吸）。

状态：**UNVERIFIED**（事件调用只可能写在 `public/quiet.html` 的脚本里）。

已核实：

- Plausible 由 `server.js` 的 `withAnalytics()` 注入到 `</head>` 之前：`'<script defer data-domain="' + ANALYTICS_DOMAIN + '" src="' + ANALYTICS_SRC + '"></script>'`；页面侧只负责调用 `window.plausible('use' | 'result')`。
- `ANALYTICS_DOMAIN=''` 时整段注入被跳过（`test.js` 的反向断言 `ANALYTICS_DOMAIN="" disables analytics`）。

即：是否真的发出 `use` / `result`，完全取决于 `public/quiet.html` 里的调用点，注入逻辑本身不产生事件。

### 1.3 `strat-2026-12-02-c4c13967` — 首页内容与顺序

要求：首屏一句话 + 进入静室按钮 → 三步开始 → 能做什么（留一盏灯 / 种一棵树 / 放河灯 / 轻音）→ 没有聊天、不用注册 → 常见问题 → 回到静室；不新增页面；页面上不写价格。

- **不新增页面：PASS。** `server.js` 里 `/` 仍然走 `serveHtml(req, res, HOME_CLASSIC ? indexHtml : readHtml('quiet.html', quietHtml))`；现有路由集合为 `/`、`/muyu`、`/classic`、`/classic/2d`、`/quiet`、`/gallery`、`/guide`、`/stats`、`/breath`、`/terms*`、`/llms.txt`、`/robots.txt`、`/sitemap.xml` 及若干静态资产，没有出现 `stillroom` / `still-room` 之类的新路径。
- **页面上不写价格：部分通过。** 页面上唯一价格形状的数据来自站点自己的套餐契约：`server.js` 的 JSON-LD `offers: { '@type': 'Offer', price: '0', priceCurrency: a.currency }`（免费档），不是价格 UI；`public/quiet.html` 里是否另有价格字符串，本轮无法判定。
- **段落顺序（首屏 → 三步 → 能做什么 → 无聊天免注册 → 常见问题 → 回到静室，同一按钮出现两次）：UNVERIFIED。** 需要 `public/quiet.html` 的正文。

## 2. 测试

`npm test` 由确定性运行时在集成后执行，**本轮评审未执行、不代填结果**；通过与否以运行日志为准，本文件不声称任何测试结论。

供参考：`package.json` 的 `test` 脚本包含 `node test.js`，其中直接读取 `public/quiet.html` 源码的既有断言至少包括
`scene text tables cover six languages and line up with the Chinese source`、
`every hard-coded Chinese attribute is replaced when the language changes`、
`no-script guide links cover six languages in menu order`。
若首页正文被大幅重排（三步、常见问题、回到静室），这些断言依赖的语言表结构与文案选择器必须仍然成立，否则 `npm test` 会变红。

## 3. 遗留事项与下一步

1. 用包含 `public/quiet.html` 的上下文重跑一次评审，补齐 1.1 / 1.2 / 1.3 三个 UNVERIFIED 项的逐条证据：title 与 description 的字面量、关键词出现次数、`plausible('use')` 与 `plausible('result')` 的调用点、正文段落顺序。
2. 先决定 `__L_TITLE__` 的去留，再确认标题写法与 `test.js` 的 `?lang=zh` / `?lang=ko` 断言不冲突。
3. 确认 `public/quiet.html` 中没有价格 UI 或价格字符串；结构化数据里的 `price: '0'` 属于套餐契约，保留即可。
