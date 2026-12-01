# 复核：/stillroom/ 指南页与首页接线（验收取证）

- 变更：`chg-1aedbe146a2e42cebe24` · 指南页 `stillroom`（策划记录 `strat-2026-12-01-952515ba`）
- 基准提交：`1b42853a798c9585bcad411daf1270c6945d6059`
- 复核性质：只读快照的**静态复核** + 运行归属登记（边界见 §1，务必先读）

## 0. 结论速览

| 项 | 结论 |
|---|---|
| 指南页内容是否成立 | 成立。开篇 `data-stillroom-intro` 段 **46 词**，首句直接回答 *what is a still room / stillroom*；正文自然覆盖 `still room`、`the stillroom`、`still rooms` |
| 是否首页子页 + 双向互链 | 成立。`/stillroom/` 内 6 处 `href="/"`（导航 1 + 正文 CTA 4 + 页脚 1）；`public/quiet.html` 在 `a[href^="/guide"]` 之后注入 `href="/stillroom/"` 入口 |
| 三个埋点 | `task_start` / `task_complete` / `export` 三个字面量都在 `public/quiet.html` 的接线脚本内，全部走存在性守卫；analytics 关闭时事件被静默丢弃，不抛错 |
| 价格 / 支付 / 主流程 | 本次变更文件集合内不含相关文件；新增脚本块内不含任何价格或支付标识（§2、§4.4） |
| `npm test` 与 `node tools/check-stillroom-guide.mjs` | **本复核未执行任何命令**。§3 给出按检查脚本逐条复算的期望输出，权威运行日志由确定性运行时在本提交上执行并记录 |
| 线上 `/stillroom/` 返回 200 | **未验证**，必须部署后实测（§5 第 1 项） |

## 1. 复核范围与方法（边界，先读）

本复核在没有命令执行能力的只读上下文中完成。实际可用的是基准提交上的 10 个文件正文：

`package.json`、`package-lock.json`、`README.md`、`public/sitemap.xml`、`public/llms.txt`、`public/quiet.html`、`public/practice.mjs`、`public/stillroom/index.html`、`tools/check-stillroom-guide.mjs`、`docs/shipsite/changes/stillroom-guide/audit.md`。

因此，请注意以下边界，本文所有结论都不得越过它们：

- **未运行** `npm test`、未运行 `node tools/check-stillroom-guide.mjs`、未启动 `node server.js`、未做浏览器/无障碍验收、未提交、未部署。
- `server.js` 与测试套件源码（`test-scene.js`、`test-resident-poses.mjs`、`cf/test/*`、`test.js`）**未载入**。凡涉及它们的结论一律标为「待验」，不标「通过」。
- 未取字节级 diff。范围判定依据「本次变更文件集合 + 快照逐字阅读」，聚焦新增段落与关键字面量，而不是逐行比对全文。

§3 的输出块是**按检查脚本逻辑对快照逐条复算的期望值**，不是运行结果。若运行日志与本文不一致，以运行日志为准，并回填本节。

## 2. 变更文件与范围（scope creep 判定）

| 路径 | 性质 |
|---|---|
| `public/stillroom/index.html` | 新增，指南页本体（英文，单页） |
| `tools/check-stillroom-guide.mjs` | 新增，零依赖确定性接线检查（9 条断言） |
| `public/sitemap.xml` | +1 行 `<url><loc>https://joinstillroom.com/stillroom/</loc></url>` |
| `public/llms.txt` | `## 主要页面` +1 行「静室指南（英文，讲 what is a still room）」 |
| `public/quiet.html` | `<head>` 内新增一个 `<script>` 接线块（首页入口链接 + 三个埋点 + 垫片） |
| `package.json` | `test` 脚本末尾追加 `node tools/check-stillroom-guide.mjs` |
| `docs/shipsite/changes/stillroom-guide/audit.md` | 新增，前置只读审计 |
| `docs/shipsite/changes/stillroom-guide/review.md` | 本文件 |

范围判定：

- **无新增依赖**：`package.json` 的 `dependencies` 仍只有 `ws ^8.16.0`；`package-lock.json` 只有 `ws@8.22.0` 一条，没有为新检查引入任何包（脚本只用 `node:fs` / `node:path` / `node:url`）。
- **变更集合内不含** `server.js`、`public/index.html`（2D 版）、`public/practice.mjs`、支付/权益相关配置或字典文件。
- `public/quiet.html` 的唯一新增是一个独立 `<script>` 块（注释头 `stillroom-guide homepage wiring`），插在 `</head>` 之前，未改写既有模块脚本的任何一行。

## 3. 必跑命令与结果

### 3.1 `node tools/check-stillroom-guide.mjs`

**运行归属**：由确定性运行时在本提交上执行；输出以运行时日志为准。下表是按脚本逐条复算的期望结果（`PASS: <name>`，脚本仅在失败时追加 detail）。

| # | 断言（= 脚本输出名） | 快照证据 | 复算 |
|---|---|---|---|
| 1 | `public/stillroom/index.html exists` | 文件存在 | PASS |
| 2 | `data-stillroom-intro paragraph is 40-60 words` | `<p class="lead" data-stillroom-intro>` 去标签后按空白切分为 **46** 个含字母/数字的 token，落在 40–60 区间 | PASS（46 words） |
| 3 | `guide links to /` | `href="/"` 出现 6 次（导航「Stillroom home」、4 个 `.cta`、页脚「Home」） | PASS |
| 4 | `public/quiet.html exists` | 文件存在 | PASS |
| 5 | `quiet.html links to /stillroom/` | 接线脚本 `link.href = '/stillroom/';`，命中脚本的 `.href = '/stillroom/'` 分支 | PASS |
| 6 | `analytics event task_start referenced` | `function startTask() { … track('task_start'); }` | PASS |
| 7 | `analytics event task_complete referenced` | `function completeTask() { … track('task_complete'); }` | PASS |
| 8 | `analytics event export referenced` | `function exportAction() { … track('export'); }` | PASS |
| 9 | `public/sitemap.xml lists /stillroom/` | 末行 `<url><loc>https://joinstillroom.com/stillroom/</loc></url>` | PASS |

期望输出形态：

```
PASS: public/stillroom/index.html exists
PASS: data-stillroom-intro paragraph is 40-60 words
PASS: guide links to /
PASS: public/quiet.html exists
PASS: quiet.html links to /stillroom/
PASS: analytics event task_start referenced
PASS: analytics event task_complete referenced
PASS: analytics event export referenced
PASS: public/sitemap.xml lists /stillroom/
---
stillroom-guide-check: 9 passed, 0 failed
```

### 3.2 `npm test`

`package.json` 的 `test` 是 7 步串联，顺序为：

```
node test-scene.js
node test-resident-poses.mjs
node cf/test/test-visits-core.mjs
node cf/test/test-presence.mjs
node cf/test/test-practice.mjs
node test.js
node tools/check-stillroom-guide.mjs   ← 本变更追加的第 7 步
```

结论边界：第 7 步即 §3.1，静态复算 9/9 PASS；第 1–6 步的源码不在本次载入范围内，**本复核没有执行、也不代为声明它们通过**。全绿结论必须由运行时的 `npm test` 日志给出。

```
$ npm test
# 结果：以确定性运行时日志为准（本复核未执行）
```

## 4. 验收逐条对照

### 4.1 「以 stillroom 为目标词的英文指南页上线，开篇 40-60 词直答，内容真实不薄」

- 开篇（`public/stillroom/index.html`）：
  > A stillroom, also written still room, is a small quiet room set aside for stillness. Historically a stillroom was where a household distilled waters and kept herbs; today the word means any calm space, physical or online, reserved for breathing, reading, or simply sitting without interruption.

  46 词，首句即定义，第二句给出词源，第三句给出当代用法 —— 满足 40–60 词直答。
- 词族覆盖：`still room`（「When people today say still room」「Stillroom and still room are the same idea」「a still room is a place you set apart」）、`the stillroom`（「The old stillroom was a working room.」）、`still rooms`（「Still rooms, in the plural, are simply more than one such space」）。
- 非薄页：正文含 5 个 H2（是什么 / 适合谁 / 如何在家辟一间 / 五分钟静坐练习 / FAQ）、7 步布置清单、5 分钟逐分钟练习、6 条 FAQ，并带 `FAQPage` 结构化数据、canonical、og/twitter 元信息。

### 4.2 「首页与指南页双向互链，且正式首页（3D 版 quiet.html）上有指向该页的入口」

- 指南 → 首页：`<nav class="links"><a href="/">Stillroom home</a></nav>`，以及 4 个指回首页盘手串工具的 CTA：`Open the free practice tool` / `Sit for five minutes` / `Try the bead practice` / `Enter Stillroom`，页脚再补一行 `Home`。
- 首页 → 指南：`public/quiet.html` 接线脚本 `ready()` 里用 `document.querySelector('a[href="/guide"], a[href^="/guide"]')` 定位现有指南入口，然后 `insertBefore(link, guide.nextSibling)` 注入 `href="/stillroom/"` 的新锚点，带 `data-track="nav_stillroom"`；找不到锚点时退化为固定定位的可见链接，不会静默丢失入口。
- 该入口为首屏 `#intro` 内、`#intro-guide` 右侧，与既有「静坐指南」并列，符合「作为首页子页」的定位。

### 4.3 「首页主工具在开始、完成、导出时发出 task_start、task_complete、export，页面无控制台错误」

| 事件 | 触发点 | 说明 |
|---|---|---|
| `task_start` | `window.addEventListener('message', …)`：`event.data === 'stillroom-practice-strike'` 且同源时调用 `startTask()`；`taskOpen` 去重，一次练习只发一次 | `strike` 消息由 iframe 内 `public/practice.mjs` 的 `strike()` 在 `embedded` 时 `parent.postMessage` 发出 |
| `task_complete` | 同一监听器：`'stillroom-practice-close'` → `completeTask()`，同时把 `taskOpen` 复位 | 该消息由 `practice.mjs` 的 `$('hall').onclick`（嵌入态）与 `Escape` 分支发出 |
| `export` | `exportAction()`：`#btn-photo` 的 click 监听 + document 捕获阶段对 `a[download]` 的兜底；500ms 去重 | `#btn-photo` 在 quiet.html 中存在（`<button class="btn" id="btn-photo">留影</button>`），其 `toBlob` → `a.download='stillroom.png'` 即导出成功 |

无控制台错误的依据：

- `track()` 整体包在 `try { … } catch (e) {}` 里，且只在 `typeof window.plausible === 'function'` 时才调用；`ANALYTICS_DOMAIN=''` 时 `plausible` 不注入，事件被安静丢弃，不产生未捕获异常。
- 整块脚本另有 `if (typeof window === 'undefined' || typeof document === 'undefined') return;` 与 `ready()` 内的 `try/catch`，`querySelector`/`insertBefore` 失败不会中断 3D 客户端的模块脚本（两者是独立的 `<script>`，块内异常不会传播到场景代码）。
- 接线脚本不发起任何网络请求、不改写 wire 协议、不注册任何主流程快捷键。

### 4.4 「不改动价格、支付与既有页面主流程」

- 新增脚本块内**不含**任何价格/支付标识：无 `¥6`、无 `teaQuery`、无 `/api/entitlement`、无 `AFDIAN_URL` / `DONATE_URL` / `localStorage['stillroom-tea']`。
- `public/quiet.html` 内既有的赞赏与买断链路仍在其原始位置、原始实现：`teaInit()` / `teaQuery()` / `teaApply()` / `teaUnlocked()`、`#btn-tea` 「¥6 · 请茶」、`#btn-tea-check`、`#tea-qr`，以及 `DONATE_URL` / `AFDIAN_URL` 常量声明。
- 主流程（WebSocket 的 `move` / `act` / `bead` / `paint` / `seat` / `rename`、走位 `walkToWorld`、呼吸面板 `breathTick`、冥想 `startMeditate`、`/muyu` 嵌入 `<dialog>`）在快照中保持原有实现，接线脚本没有 hook 这些处理函数。
- `public/practice.mjs` 的 `/api/practice` 计数链路（`practiceEvent('open' | 'strike' | 'hall' | 'muyu' | 'bell')`）在快照中未被改写；`strike` 的 `embedded` 分支保持「非嵌入才发 practiceEvent，嵌入改发 postMessage」的原判据。

## 5. 残留风险与部署后待验（按优先级）

1. **线上 `/stillroom/` 是否 200 —— 未验证，且是本变更唯一可能整体翻车的点。** `server.js` 未在本次只读快照内，无法确认是否已按前置审计 §6 增加 `/stillroom/` 路由。若未加，`server.js` 的静态兜底只放行根目录 `*.txt|*.html`，目录式路径不会命中 → 线上 404。部署后必须：`curl -sI https://joinstillroom.com/stillroom/ | head -1`。
2. **线上 `/sitemap.xml` 由 `server.js` 动态生成**，`public/sitemap.xml` 是死文件（不参与线上响应）。本变更只同步了死文件，动态分支是否也收录 `/stillroom/` 需在 `server.js` 里确认：`curl -s https://joinstillroom.com/sitemap.xml | grep -c '/stillroom/'`。
3. **canonical 写死为 `https://joinstillroom.com/stillroom/`**，未用仓库约定的 `__CANON__` 占位符（前置审计 §4 建议）。生产源站正确，但预发/镜像域会指向生产；另外硬编码意味着该页是否走 `serveHtml()` 已不影响 canonical。是否改回占位符属主人决策，不阻塞本次验收。
4. **`task_complete` 的上报口径偏窄**：只有 iframe 内点「回圆殿」（`$('hall')`）或按 `Escape` 才会发出 `stillroom-practice-close`；用 `<dialog>` 右上角「关闭」（`#practice-close`）或点遮罩收尾**不会**上报，完成率会被系统性低估。这是埋点口径问题，不是缺陷，建议后续在 `practiceDialog.onclose` 里补一次 `completeTask()`。
5. **`task_start` 依赖真实拨动/敲击**：只打开对话框不计数；`#btn-beads`、`#beads-canvas`、`#beads-overlay` 三个 id 在 3D 客户端里都不存在，接线脚本对应的兜底绑定是空操作（不报错），实际生效路径是 postMessage 桥 + `#btn-photo`。若日后 3D 客户端改用手串 overlay，需重新对齐 id。
6. **注入入口的样式未对齐**：新链接复制的是 `guide.className`，而现有指南入口用的是 `id="intro-guide"`（`#intro-guide{…}` 由 id 选择器提供样式），因此新锚点落到 `#intro` 内时是浏览器默认链接外观，不是金色小字。功能、可点击性与 `data-track` 不受影响；另外 `className` 里带了一个 `plausible-event-name=stillroom_guide` token，不是合法 CSS 标识符，不会被任何样式命中。
7. **静态资源存在性未核对**：`/og.png`、`/icon-192.png`、`/manifest.webmanifest` 不在本次快照内，无法确认指南页引用的这些资源可用。
8. **`public/llms.txt` 只补了「主要页面」一行**，`## 可摘录问答` 段未追加与开篇同文的 `What is a still room?` 问答（前置审计 §5.2 建议追加，用于 AI 摘录一致性）。不影响页面自身验收，建议后续补齐。
9. 指南页为单语英文、无 hreflang、`robots` 为 `index,follow`（策划即如此）；`<html lang="en">` 与内容一致。

## 6. 复现命令清单

```bash
# 1) 全仓测试（第 7 步即 stillroom 检查；结果由确定性运行时记录）
npm test

# 2) 单独跑指南页接线检查（本复核的 §3.1 为其静态复算）
node tools/check-stillroom-guide.mjs

# 3) 部署后：正式站 200、首页入口、sitemap 收录
curl -sI https://joinstillroom.com/stillroom/ | head -1
curl -s  https://joinstillroom.com/ | grep -c '/stillroom/'
curl -s  https://joinstillroom.com/sitemap.xml | grep -c '/stillroom/'
```

期望：

- (1)(2) 退出码 0，`stillroom-guide-check: 9 passed, 0 failed`；
- (3) `HTTP/2 200`，两条 `grep -c` 均 ≥ 1。

以上 (1)(2) 由运行时执行并记录，(3) 只能在部署后由人执行 —— 本文不预先声明任何一项已通过。
