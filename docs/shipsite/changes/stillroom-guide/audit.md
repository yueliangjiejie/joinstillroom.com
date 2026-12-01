# 审计：首页入口、工具生命周期与 SEO 面（/stillroom/ 前置只读审计）

基准提交：`b134470b3ee64c4e4cb8cb8628f855891bcbc2ab`（本轮未改动任何产品文件）

> 可信度标记：**[V]** = 已在本次交付的仓库快照里逐字读到；**[G]** = 快照中未包含该文件正文（`public/quiet.html` 在文件索引里，但本次加载的 10 个文件不含其内容），因此只给**唯一 grep 锚点 + 插入规则**，由实现任务用一条 `grep -n` 落位，不需要猜。

---

## 0. 结论速览（给实现任务的硬约束）

| 问题 | 结论 |
|---|---|
| 入口链接插在哪 | `public/quiet.html`，导航区里 `__L_GUIDE__`（指 /guide 的那个 `<a>`）旁边，`href="/stillroom/"`，不要走 i18n 占位符 |
| task_start / task_complete / export 谁负责 | **单一归属文件：`public/quiet.html`**（顶层文档）；`public/practice.mjs` 只在 iframe 内上报 strike，不得重复发 pageview 级事件 |
| `plausible()` 可用吗 | 可用但**不保证早于用户操作就已加载**（脚本 `defer`，由 `server.js` 注入）。必须用 `window.plausible` 存在性守卫 + `plausible.q` 队列垫片 |
| canonical 写法 | `<link rel="canonical" href="__CANON__/stillroom/">`，**并且页面必须走 `serveHtml()`**，否则 `__CANON__` 不会被替换 |
| sitemap | 线上 `/sitemap.xml` 由 `server.js` 动态生成；`public/sitemap.xml` 是死文件（见 §5.1），两处都要改但只有前者生效 |
| 路由 | `/stillroom/` 目前 404，必须在 `server.js` 增加路由（见 §6） |

---

## 1. 首页入口链接（3D 版 `public/quiet.html`）

**文件：`public/quiet.html`［G］**

`server.js` 的服务端注入表证明了该文件里存在以下可复用的锚文本占位符［V，`server.js` `serveHtml()` 的 `tags` 表］：

```
__L_ENTER__  __L_GUIDE__  __L_FISH__  __L_BEADS__  __L_BOWL__  __L_DOCK__  __L_TEA__
```

→ 说明 quiet.html 里已有一组指向 `/guide`、`/muyu`（木鱼）、念珠/颂钵工具的 `<a>` 链接，且文字走服务端按语言注入。**新入口应挂在这组链接里，复用同一套样式类**。

落位步骤（一条命令即可，不需要读全文件）：

```bash
grep -n '__L_GUIDE__\|__L_DOCK__\|__L_ENTER__' public/quiet.html
```

- 首选插入点：**包含 `__L_GUIDE__` 的那个 `<a>` 的紧邻位置**（同一父元素内、其后），保持同级标签与 class。
- 次选插入点：底部工具坞（`__L_DOCK__` 所在容器内的 `__L_FISH__` / `__L_BEADS__` / `__L_BOWL__` 链接组）。
- 文案**不要**新增 `__L_*__` 占位符（那需要同时改 `server.js` 的 `OG_L10N` 六语字典，超出本变更范围）：直接用英文 `Still room`，或复用 `__L_GUIDE__` 旁已有的短标签风格。
- `href` 用**相对路径** `/stillroom/`（不要带 `?lang=`），保证服务端注入语言时不被打断。
- 埋点属性建议 `data-track="nav_stillroom"`，与 §3 的 `track()` 一起用。

对照实现（已存在的同类入口，勿改动）：`public/index.html`（2D 版）顶栏 `#topbar` / 底栏 `#bottombar` 结构［V］。

---

## 2. 主工具（盘手串 / 静坐练习）在哪里

两个候选文件，职责不同：

| 文件 | 角色 | 证据 |
|---|---|---|
| `public/practice.mjs` | 独立的练习页（`/muyu` 系列），支持 `?embed=1` 以 iframe 被嵌入；木鱼 / 念珠 / 颂钵三种 mode |［V］全文已读 |
| `public/quiet.html` | 3D 首页单文件客户端；含自己的手串/留影 UI，并负责嵌入练习 |［G］需 grep 确认 |

`practice.mjs` 的生命周期锚点（**已逐字确认**，可直接用于埋点位置判断）［V］：

| 阶段 | 锚点原文 | 说明 |
|---|---|---|
| 打开 | `if (!embedded) practiceEvent('open');`（在 `refresh()` 内） | 现成的打开埋点，走 `/api/practice` 而不是 Plausible |
| 开始 | `instrument.onpointerdown=e=>{` | 按住工具开始拨动/敲击 = 一次练习开始 |
| 过程 | `function strike(){` / `function turn(steps){` / `function nudge(){` | 单次动作 |
| 结束 | `function finish(){` | 抬手收尾；被 `pointerup` / `pointercancel` / `pagehide` 调用 |
| 完成/返回 | `$('hall').onclick=e=>{` | 写 `sessionStorage['stillroom-practice-arrival']` = 完成一次练习并回圆殿 |
| 导出 | **没有** | `practice.mjs` 内无 `toBlob` / `download` / `share`，导出不可能归属它 |
| 嵌入通信 | `parent.postMessage('stillroom-practice-strike', location.origin)` 与 `'stillroom-practice-close'` | 顶层页可监听这两个消息 |

`public/index.html`（2D 版）的对应锚点［V］，仅作参照、**本变更不修改**：

- 开始：`function showBeads(){`（`#btn-beads` 的 onclick）
- 计数/完成：`function tapBead(){` → `if(beadsCount<BEADS){ beadsCount++; … }`，`BEADS=108`
- 导出：`function takePhoto(){ canvas.toBlob(... a.download='temple-'+Date.now()+'.png' ...) }`

---

## 3. 事件埋点：唯一归属文件与守卫策略

### 3.1 `plausible()` 的来源（已确认）

`server.js`［V］：

```js
const ANALYTICS_TAG = (function () { if (!ANALYTICS_DOMAIN) return ''; … return '<script defer data-domain="' + … + '" src="' + … + '"></script>'; })();
function withAnalytics(html) { if (!ANALYTICS_TAG || html.indexOf('data-domain=') >= 0) return html; return html.replace('</head>', ANALYTICS_TAG + '\n</head>'); }
```

- 注入只在**读盘/预读时**发生：`injectPage()` → `withAnalytics()`，调用方是 `indexHtml` / `quietHtml` / `galleryHtml` / `statsHtml` / `guideHtml` 以及 `readHtml()`。`/` 与 `/quiet` 走 `serveHtml(req,res,readHtml('quiet.html', quietHtml))`，**所以 quiet.html 一定带 `data-domain` 脚本**。
- 加载方式：`<script defer … src="…/js/script.js">`（**不是** `script.manual.js`），因此脚本一旦执行，`window.plausible(name, {props})` 可用；但**用户可能在 defer 脚本执行前就点按钮**。
- `/muyu`（`practice.mjs` 所在文档）由 `serveHtml(req,res,practicePage(readHtml('muyu.html',''),…))` 提供，`readHtml` 已含 `injectPage`，故**只有当 `public/muyu.html` 里有 `</head>` 时**才带埋点 —— 需要一条 `grep -c '</head>' public/muyu.html` 复核（若为 0，则 practice.mjs 内不能发 Plausible 事件）。

### 3.2 唯一归属文件：`public/quiet.html`

理由：

1. 它是**顶层文档**，埋点脚本 100% 存在（§3.1）。
2. 若在 iframe 内的 `practice.mjs` 上报，会产生两个文档各自加载一次 `script.js` 的重复 pageview，且 iframe 内脚本存在性不确定。
3. 导出（留影/分享）是首页级动作，`practice.mjs` 里根本没有导出路径（§2 表）。

因此 `public/quiet.html` 内新增一个统一入口，`practice.mjs` **保持不动**（其已有的 `practiceEvent()` → `/api/practice` 服务端计数链路与本变更无关，不要改）。

### 3.3 守卫脚本（原样复制，放在 quiet.html 模块脚本顶部）

```js
// Plausible 由 server.js 注入 <head>（defer）：脚本可能晚到，先挂队列垫片再上报。
window.plausible = window.plausible || function () { (window.plausible.q = window.plausible.q || []).push(arguments); };
function track(name, props) { try { window.plausible(name, props ? { props } : undefined); } catch (e) {} }
```

- 关闭埋点时（`ANALYTICS_DOMAIN=''`）`ANALYTICS_TAG` 为空，`q` 数组只进不出，无网络请求，无控制台报错 → 满足「无控制台错误」验收。
- 事件名固定小写蛇形：`task_start` / `task_complete` / `export`。

### 3.4 三个事件在 quiet.html 的落点

先用一条 grep 定位（这是唯一需要确认的一步）：

```bash
grep -n 'onpointerdown\|pointerdown\|beads\|toBlob\|download=\|practice\b' public/quiet.html
```

| 事件 | 插入点 | 触发条件 |
|---|---|---|
| `task_start` | 手串/练习工具的**按下**处理函数第一行（2D 版的对应位置是 `showBeads`；3D 版就是包含 `onpointerdown`/`pointerdown` 监听的函数） | 每次练习只发一次：加 `let taskOpen=false`，`if(!taskOpen){taskOpen=true;track('task_start')}` |
| `task_complete` | 同一工具里计数到 `108` 的分支（2D 版对应 `if(beadsCount<BEADS)` 的 else 侧；3D 版 grep `108` 或 `BEADS`） | 满串/满轮时发一次，并把 `taskOpen=false` |
| `export` | 留影/下载/分享函数内（grep `toBlob` / `download=`），在 `a.click()` 之后 | 每次导出成功后发一次 |
| 兜底 | 若 3D 版的手串是「按住 iframe 里的 practice 页」，则改在 `message` 监听里映射：收到 `'stillroom-practice-strike'` 视为 `task_start`，收到 `'stillroom-practice-close'` 视为 `task_complete` | 见 `practice.mjs` 的 `parent.postMessage(...)`［V］ |

若 `grep -n 'toBlob' public/quiet.html` **无输出**（3D 版没有导出功能）：`export` 事件改由 `public/practice.mjs` 的 `$('hall').onclick` 或 quiet.html 的分享按钮承担；都在 quiet.html 缺失时才允许回落到 practice.mjs，并在实现 commit 里注明。

---

## 4. head / meta / canonical 既有约定

来源 `public/index.html`［V］：

```html
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>…</title>
<meta name="robots" content="noindex,follow">
<link rel="canonical" href="__CANON__/classic/2d">
<meta name="description" content="…">
<meta property="og:title" …> <meta property="og:description" …> <meta property="og:image" content="/og.png"> <meta name="twitter:card" content="summary_large_image">
```

配合 `server.js`［V］：

- `__CANON__` 在 `serveHtml()` 里被替换成 `canonBase(req)`；`canonBase` **优先用 `PUBLIC_ORIGIN`**，否则回退 `x-forwarded-host`/`host` + `x-forwarded-proto`。
- `__VERIFY_METAS__` → `VERIFY_TAGS`。
- 六语正文/标题走 `__L_*__` 占位符（**新页面不需要**，除非同时改 `OG_L10N`）。
- hreflang：`langAlt()` 只认 `/`、`/quiet`、`/guide` 三个路径，其它路径返回 `null` → **`/stillroom/` 不会自动获得 hreflang，也不会被改写 canonical**。这正好：子页只写自己的 canonical 即可。
- `serveHtml()` 统一 `Cache-Control: no-store`。

**新子页 head 的推荐写法**（canonical 必须是 `__CANON__` 前缀，且页面必须经过 `serveHtml()`）：

```html
<link rel="canonical" href="__CANON__/stillroom/">
<meta property="og:url" content="__CANON__/stillroom/">
<meta property="og:type" content="article">
<meta name="robots" content="index,follow">
```

⚠️ 反例：`/breath` 与 `/terms` 是 `fs.readFileSync` 直出**裸文件**（`server.js` 里 `public/breath/index.html`、`public/terms/…`），**不经 `serveHtml`**，所以那里的 `__CANON__` 不会被替换、也不会带 Plausible 脚本。`/stillroom/` **不要**照抄这个模式。

---

## 5. 现有 SEO 面结构

### 5.1 sitemap.xml（两处，一处是死的）

- **生效**：`server.js` 的 `u.pathname === '/sitemap.xml'` 分支动态拼 XML 并 `res.end(...)`［V］。子页要上线必须改这里。当前顺序：`/` → 六语 `?lang=` → `/gallery` → `/guide` → 六语 guide → `/breath` → `/terms` → 24 条 `/terms/<slug>` → `/muyu`。插入锚点（唯一）：

```js
'<url><loc>' + cb + '/breath</loc><changefreq>monthly</changefreq><priority>0.7</priority></url>\n'
```

建议新增：`'<url><loc>' + cb + '/stillroom/</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>\n'`（放在 `/breath` 前后均可，保持 priority 递减观感）。
- **死文件**：`public/sitemap.xml`［V］只列 `/`、六语、`/gallery`、`/guide`、六语、`/muyu`，**没有** `/breath`、`/terms`（证明它已停止同步）。`server.js` 的静态文件分支 `/^\/[A-Za-z0-9._-]+\.(txt|html)$/` 只放行 `.txt`/`.html`，且 `/sitemap.xml` 有显式路由 → 这个静态文件永远不会被送出。为一致性可同步补一行（`<url><loc>https://joinstillroom.com/stillroom/</loc></url>`），但它不影响线上。

### 5.2 llms.txt

- **生效**：`server.js` 的 `/llms.txt` 分支读 `public/llms.txt` 原样返回，`Content-Type: text/plain; charset=utf-8`，`max-age=86400`［V］。
- 结构：`# 标题` → `> 一句话` → `## 它是什么` → `## 主要页面`（URL 列表）→ `## 可摘录问答`（**问答对**，AI 摘要直接抓这一段）→ `## 使用要点` → `## 边界` → `## 技术`。
- 插入锚点（唯一，`## 主要页面` 内）：

```
- 木鱼 / 念珠 / 颂钵：https://joinstillroom.com/muyu
```

在其后加一行 `- 静室指南（英文）：https://joinstillroom.com/stillroom/`；并在 `## 可摘录问答` 追加一条「问：What is a still room? 答：…40-60 词答案…」，与页面开篇直答保持一致（llms.txt 是 AI 搜索的摘录位，和 /stillroom/ 的答案必须同文，否则会被判定内容不一致）。

### 5.3 robots.txt

由 `server.js` 内联生成［V］，`Sitemap: <canonBase>/sitemap.xml`；已有 `Disallow: /api/`、`/ws`。**`/stillroom/` 无需改 robots**（通用组 `Allow: /` 已覆盖）。

---

## 6. 路由缺口（必须在实现阶段补）

`server.js` 现有路由清单里**没有** `/stillroom` 或 `/stillroom/`［V］；静态兜底只处理根目录 `*.txt|*.html`，`server.js` 也不会把 `public/stillroom/index.html` 目录式暴露。

推荐照 `/guide` 的模式（能用 `serveHtml` 的 `__CANON__` 替换 + Plausible 注入）：

```js
} else if ((u.pathname === '/stillroom' || u.pathname === '/stillroom/') && req.method === 'GET') {
  serveHtml(req, res, readHtml('stillroom/index.html', stillroomHtml));
}
```

（`stillroomHtml` 的预读缓存块与 `guideHtml` 同构；`/stillroom` 可 301 到 `/stillroom/`，或两者都 200。）

⚠️ 这与 `/breath` 分支（直出裸文件）不同，属于**有意偏离**：直出会丢 canonical 替换与埋点。

---

## 7. 实现任务清单（本审计不做修改）

1. 新增 `public/stillroom/index.html`，`<link rel="canonical" href="__CANON__/stillroom/">`，开篇 40–60 词直答。
2. `server.js`：加 `/stillroom/` 路由（§6）+ sitemap 一行（§5.1）。
3. `public/llms.txt`：`## 主要页面` 加一行 + `## 可摘录问答` 加一条（§5.2）。
4. `public/quiet.html`：`__L_GUIDE__` 旁加入口 `<a href="/stillroom/">`；模块顶部加 `track()` 垫片；在开始/完成/导出三处调用（§1、§3）。
5. 双向互链：`/stillroom/` 页内多处指回 `/`（盘手串工具），首页入口指 `/stillroom/`。
6. 不动 `public/index.html`（2D 版）、价格、支付、`practice.mjs` 既有 `/api/practice` 计数。

---

## 8. 诚实声明（本审计的边界）

- 本次交付的快照共加载 10 个文件，**`public/quiet.html` 正文未包含在内**（文件索引列出、正文缺失）。因此 §1、§3.4 的 quiet.html 位置以**唯一 grep 锚点 + 插入规则**给出，而不是行号；`__L_GUIDE__` / `__L_DOCK__` / `__L_ENTER__` 的存在由 `server.js` 注入表［V］反证，可靠；具体行号与元素/class 名需实现时用一条 `grep -n` 确认。
- `public/muyu.html` 是否含 `</head>`（决定练琴页是否带 Plausible）未验证，见 §3.1 的复核命令。
- 本审计**没有**运行 `node server.js`、`npm test` 或任何浏览器检查，也未提交、部署任何东西；上述均为静态阅读结论。
