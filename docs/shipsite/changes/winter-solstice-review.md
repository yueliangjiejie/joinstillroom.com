# 质量审查：winter-solstice 内容完整性与链接核验

- **Change**：每日增长：重写冬季页 `/en/terms/winter-solstice`，承接 winter solstice 搜索
- **审查任务**：task_6dab4ab6af574725a517（质量审查：内容完整性与链接核验）
- **审查基线**：`589426f982be`（shipsite/change-chg-e1597350a44947818065-v1 集成后快照）
- **改动提交**：`3a67f432abf6`（winter-solstice 页面，1 文件 5 处编辑）、`b6371ce736f7`（sitemap lastmod，1 文件 1 处编辑）
- **审查材料**：`public/terms/winter-solstice/index.html`、`public/sitemap.xml`、`public/terms/minor-snow/index.html`、`test.js`

## 结论

代码层面逐条核对，Change 的内容要求与范围约束全部满足；本批 diff 仅触碰 `public/terms/winter-solstice/index.html` 与 `public/sitemap.xml` 两个文件，未触及价格、支付、首页主流程与其他页面。`npm test` 与 `shipsite-check` 由流水线在本提交上实际执行并记录结果；基于代码阅读，审查未发现会导致失败的改动点。

## 逐条核对

### 1. 页首 40–60 词直接回答 winter solstice 是什么、在什么时候

`<p class="date">` 之后、中文导语之前的英文段：

> The winter solstice is the day each year when the sun sits lowest in the sky and daylight is shortest. In the Northern Hemisphere it falls around December 21, which is why it is also called the December solstice. In Chinese tradition this day is 冬至 (Dōngzhì), the turning point when daylight slowly begins to grow again.

- 词数：按空白切分为 57 词；不计「冬至」「(Dōngzhì)」两个非英文词则为 55 词，两种口径均落在 40–60 区间。
- 直接回答 what（太阳全年最低、白昼最短的一天）与 when（北半球约 12 月 21 日），自然带入 winter solstice、December solstice、冬至 (Dōngzhì)。

### 2. 原有民俗 / 食物 / 养生内容与中英韩三语保留

页面补丁为对该文件的 5 处定点编辑，非整文件替换。现快照中：

- 中文导语「天寒地冻，万物闭藏……」与 note「快到年底了。宜：慢走一圈。」在位；
- 页头三语标识 冬至 / Winter Solstice / 동지 保留，In English 与 한국어 两个小节完整；
- 时令食物（汤圆、饺子）在 FAQ 第 2 条答案中保留；
- CTA 行、「← 全部节气」返回链接与页脚结构未变。

### 3. FAQ ≥ 3 条且关键词覆盖

可见 FAQ 共 3 条，并带配套 FAQPage JSON-LD（3 个 Question，与可见文案一一对应）。三条均为真实事实：日期 12 月 21/22 日、「冬/至」字源与阴极阳生、北半球最短白昼。

| 条目 | winter solstice | December solstice | 冬至 |
|---|---|---|---|
| When is the winter solstice? | 问＋答 | 答 | 答（第 22 个节气） |
| 为什么叫「冬至」？ | 答 | — | 问＋答 |
| Is it really the shortest day of the year? | 问＋答 | 答 | 答（「冬至一阳生」） |

三个目标关键词全部自然覆盖。

### 4. 内链

`/en/terms/winter-solstice` 页面代码中的链接：

- 链回首页：相关节气行 `<a href="/">返回首页</a>`、CTA `<a class="cta" href="/">进去坐一会儿</a>`、页脚 `<a href="/">首页</a>`。
- `/en/terms/minor-snow`：相关节气行「小雪 Minor Snow」与页脚各一处。
- `/terms/winter-solstice`：相关节气行「冬至 Winter Solstice（本页）」与页脚各一处。

「上线后在正式页面核对链接」属部署后动作，不在代码审查范围。

### 5. lastmod 为内容实际修改日期

`public/sitemap.xml`：

- `https://joinstillroom.com/en/terms/winter-solstice` → `<lastmod>2026-11-26</lastmod>`
- `https://joinstillroom.com/terms/winter-solstice` → `<lastmod>2026-11-26</lastmod>`（同一内容的中文规范路由，日期保持一致）

日期为手写字面量，与页面 JSON-LD 的 `dateModified:"2026-11-26"` 一致，不是构建时间戳；本批未改动任何 `<loc>`，不影响 test.js 中静态/下发 sitemap 的 `<loc>` 一致性断言。

### 6. 范围约束与无控制台错误

按集成记录，本批合计仅 2 个文件：winter-solstice 页（5 处编辑）与 sitemap（1 处编辑）。`public/terms/minor-snow/index.html` 保持原样；`test.js` 无本次新增断言；未触碰价格、支付与首页主流程。页面为纯静态 HTML，本批未新增可执行脚本，代码层面无新引入控制台错误的来源。

## CI 证据说明

- `npm test`：与本次改动相关的断言为「static sitemap only lists addresses the served sitemap also lists」（只比对 `<loc>` 集合，仅写 lastmod 不影响）与既有 terms 路由 200/canonical 检查；页面正文不在断言范围。预期通过，实际结果以流水线在 `589426f982be` 上的运行记录为准，本审查不代为宣称。
- `shipsite-check`：由平台校验器执行并记录；本审查补丁只新增本文档，落在声明 glob `docs/shipsite/changes/winter-solstice-review.md` 内。

## 非阻塞备注

1. 相关节气行的「（本页）」标签：本路由为 `/en/terms/winter-solstice`，`/terms/winter-solstice` 是同一内容的中文规范路由（页面 canonical 指向后者），标签从内容角度成立，属表述习惯。
2. 该页 canonical 仍为 `https://joinstillroom.com/terms/winter-solstice`（改动前即如此，本批未改）；若要让 `/en/` 路由独立承接搜索，是否为 `/en/` 路由改写 canonical 属后续独立决策，超出本 Change 范围。
3. 正式站 200、正式页面链接核验、无控制台错误需部署后线上验证；`/en/terms/minor-snow` 与 `/en/terms/winter-solstice` 路由由托管层（server.js / CF Worker，均不在本次可读文件内）解析，本次未直接核验其可用性。
