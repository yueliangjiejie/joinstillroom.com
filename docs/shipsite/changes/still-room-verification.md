# /still-room 指南页 + 首页工具埋点 · 验收记录

- 复核基线：`737f92a6f5a5cabaf31ca39cca78773f445641c7`（两个实现任务分支均已合入）
- 复核方式：**静态源码复核**。本次质检运行无执行环境：`npm test`（repository CI）由运行时执行，正式站 200 与正式页面核对属上线后动作，本记录不代为自报结果。
- 本次改动：仅新增本记录文件，位于授权 Writable 范围内；其余文件零改动。

## 一、结论一览

| # | 验收项 | 状态 | 说明 |
|---|---|---|---|
| 1 | /still-room 非模板薄页、开头 40–60 词直答 | ✅ 静态复核通过 | lead 57 词（em dash 不计）；正文 5 章 + FAQ 7 条，与 FAQPage JSON-LD 逐字一致 |
| 2 | 首页 ↔ /still-room 双向链接 | ✅（已证实一侧：2D 经典首页）⏳（正式 `/` 待上线核对） | 见 §3 caveat |
| 3 | lastModified 为内容日期而非构建时间 | ✅ 通过 | 三处一致，均为静态字面量 |
| 4 | task_start / task_complete / export | ✅（已证实位置：2D 经典首页）⏳（正式 `/` 待上线核对） | 三个调用点齐全，本地经 `window.plausible.q` 可观察 |
| 5 | 页面无控制台错误、主流程不变 | ✅ 静态复核未见新增错误路径 | `track()` 全程 try/catch；事件调用为纯插入 |
| 6 | 价格、支付不变 | ✅ 通过 | 供养按钮 / 兑换码逻辑零触碰 |
| 7 | npm test 全部通过 | ⏳ 由 repository CI 判定 | 相关交叉校验点见 §6 待办 1 |
| 8 | 无未授权文件改动 | ✅ 通过 | 运行日志显示两实现提交合计 3 个文件（2 文件 1 编辑 + 1 文件 9 编辑），快照中对应 `public/still-room/index.html`、`public/sitemap.xml`、`public/index.html`，均在改动声明范围内；本次复核仅新增本记录 |

## 二、/still-room 内容复核（public/still-room/index.html）

- `<html lang="en">`，canonical 与 og:url 均指向 `https://joinstillroom.com/still-room`，og:image 为本站 `/og.png`。
- 开头直答（h1「What is a still room?」下的 lead，人工计数 57 词，落在 40–60 要求内）：
  > A still room is a quiet space set aside for stillness — a room where you do nothing but sit, breathe, and let the mind settle. Historically it meant a quiet room in a large house; here it means any corner you keep free of noise, screens and hurry, used for a few minutes of mindfulness each day.
- 结构化数据：Article（`"dateModified":"2026-12-01"`）+ FAQPage（7 组问答）。
- 正文章节：What a still room is / Who it is for / It is free / How to make one at home / How to use it: a five-minute mindfulness sit / FAQ。「免费可用」由 sub 行（Free to read and free to use｜No sign-up, no download）、"It is free" 章节与 FAQ 第 3 条共同承接；「适合谁」由 Who it is for 的 5 条人群清单承接。
- FAQ 真实且一致：7 组 Question/acceptedAnswer 与页面可见文字逐字一致（逐条比对通过），符合搜索引擎对 FAQ 结构化数据须与可见内容一致的要求；页脚也明确声明了这一点。
- 体量判断：**非薄页**——含历史释义、适用人群、居家辟室四步、五分钟入坐步骤与 7 条实质问答，均为独立成文内容，无模板占位。

## 三、双向链接

- 首页 → /still-room（public/index.html 底栏）：
  `<a class="btn" id="btn-stillroom" href="/still-room" style="text-decoration:none">静室指南</a>`
  并随 `applyLang()` 的 `T('btn-stillroom',L.stillroom)` 三语切换（zh 静室指南 / en Still room guide / ko 고요한 방 가이드）。
- /still-room → 首页（共 5 处 `href="/"`）：正文 Stillroom 锚链接、note 内 joinstillroom.com、CTA「Sit in the shared still room」、页尾「← Back to home」、links 区「Home」。
- 互相印证：public/sitemap.xml 已含 `/still-room`（monthly / 0.7 / lastmod 2026-12-01）。

⚠️ caveat：按 test.js 断言与 README，正式 `/` 正文由 3D 版（public/quiet.html + 服务端注入）承载；该文件**不在本次可读清单内**，无法静态证实 `/` 页面是否带此链接。静态可证实的「首页 → /still-room」位于 2D 经典首页 public/index.html（canonical `__CANON__/classic/2d`，即 `/classic/2d`）。变更验收明确要求「上线后在正式页面上核对两个方向的链接」——已列入 §6 待办 2；若正式 `/` 缺链接或缺事件，需另开任务补 public/quiet.html。

## 四、lastModified

三处一致，均为写死的字面量（非构建时间注入）：

1. sitemap：`<lastmod>2026-12-01</lastmod>`
2. JSON-LD：`"dateModified":"2026-12-01"`
3. 页面可见：`Last updated: December 1, 2026`

后续改版提醒：三处需同步更新，保持「内容实际最后修改日期」语义，避免回填构建时间。

## 五、埋点事件

stub（本地可观察的关键——事件先入队，脚本缺失或统计关闭时也不抛错）：

```js
function track(name,props){
try{
window.plausible=window.plausible||function(){(window.plausible.q=window.plausible.q||[]).push(arguments)};
window.plausible(name,props?{props:props}:undefined);
}catch(e){}
}
```

调用点与触发条件（均在 public/index.html）：

| 事件 | 属性 | 触发动作 | 条件 |
|---|---|---|---|
| task_start | tool=beads | showBeads()：点「盘手串」打开盘串界面 | 打开即发 |
| task_complete | tool=beads | tapBead()：盘满 108 颗 | `beadsCount===BEADS` 时发 |
| export | tool=photo | takePhoto()：点「留影」导出 PNG | toBlob 成功回调内、发起下载前发送 |

本地观察方法：`npm start` 后打开页面，依次触发上述动作，控制台查看 `window.plausible.q`，应出现 `['task_start', {props:{tool:'beads'}}]` 形态条目；`ANALYTICS_DOMAIN` 置空时同样只入队（符合 README「本地开发建议关掉埋点」的约定，且不报错）。

运维提醒：Plausible 后台站点名为 joinstillroom.com（README ⚠️）；需在后台为 task_start / task_complete / export 配置自定义事件目标（goal），事件到达后才会进入漏斗报表。

## 六、主流程 / 支付价格 / CI 相关

- 对既有流程的侵入仅为：底栏新增一个链接按钮；showBeads / tapBead / takePhoto 各插入一行 `track(...)`。问候、鞠躬、上香、敲钟、放下、留影下载本体、设置、语言切换、WebSocket 重连等逻辑未动。
- 供养按钮仍仅当 `DONATE_URL` 非空出现（`if(DONATE_URL){...}` → `window.open`）；`PREMIUM_CODES` 兑换链路不在改动文件中，零触碰。
- `public/practice-tools.mjs`（3D 页工具音频与 /api/practice 上报）无本次相关改动；/api/practice 计数通道与新增 Plausible 漏斗事件互不影响。

待办（不由本记录代报结果）：

1. `npm test` / repository CI：由运行时执行。与本次改动相关的交叉校验点：
   - test.js「static sitemap only lists addresses the served sitemap also lists」——静态 sitemap 新增了 `/still-room`，要求服务端下发的 sitemap 同样包含该地址；若服务端字典未同步，CI 会在此失败。
   - `html_handling=drop-trailing-slash` 断言保证 /still-room 以干净路径直接下发目录页（与 /gallery、/guide 同机制）。
2. 上线后核对（正式站）：`/still-room` 返回 200；正式 `/` 页面双向链接（含 3D 首页是否承载，见 §3 caveat）；三个事件在 Plausible 实时面板可见。
3. 控制台无错误：本地打开 `/classic/2d` 与 `/still-room`，确认 console 零报错、`window.plausible.q` 出现三类事件。

## 改动清单

- 新增：`docs/shipsite/changes/still-room-verification.md`（本记录；Writable 授权范围内唯一改动）
- 只读复核对象：`public/still-room/index.html`、`public/index.html`、`public/sitemap.xml`、`public/practice-tools.mjs`
