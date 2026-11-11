# Cloudflare Workers / Durable Objects 部署（免费路线）

`server.js` 的 DO 移植版：wire 协议逐条一致（move/act/bead/paint/code/rename/chime/wallmile），状态经 DO storage 持久化（比 Node 版更优：休眠重启不清零）。

## 部署三步

```bash
cd temple/cf
npx wrangler login        # 浏览器授权（域名所在的同一个 CF 账号）
npx wrangler deploy       # 部署；routes 已配 joinstillroom.com + www 自动绑自定义域
```

DNS 面板**不用手填任何记录**——`custom_domain: true` 会自动创建。当前实测：`joinstillroom.com` 的 A 记录已指向 CF 代理（104.21.36.49 / 172.67.185.147）、NS 为 `max/keira.ns.cloudflare.com`，`www` 仍是 NXDOMAIN —— 即**域名已托管、Worker 尚未部署**，此时站点不可访问，所有收录脚本都跑不了。

## 上线前必改（wrangler.jsonc 的 vars，或 `wrangler secret put`）

| 变量 | 默认 | 说明 |
|---|---|---|
| `CONTACT` | 占位邮箱 | **必改**：举报邮箱 |
| `PREMIUM_CODES` | `XIYOU-2026` | **必改**：自己的兑换码 |
| `DONATE_URL` / `AFDIAN_URL` | 空 | 赞赏链接 |
| `PUBLIC_ORIGIN` | `https://joinstillroom.com` | 规范源站；canonical / og:url / sitemap / robots 全部以它为准，并用它做 www→裸域 301 |
| `DEFAULT_LANG` | `ko` | 无 `?lang=`、无 Accept-Language 时爬虫看到的分享卡片语言（v21 韩语主战场） |
| `VERIFY_METAS` | 空 | 百度 / Bing / Yandex 验证 meta，格式 `baidu-site-verification=codeva-XXX,msvalidate.01=YYY`；含 token 请用 `wrangler secret put VERIFY_METAS`，别写进仓库 vars |
| `ANALYTICS_DOMAIN` | `joinstillroom.com` | Plausible 站点名（无 cookie 统计），与本站域名一致。**置空即整站关闭埋点**；后台须已添加同名站点 |
| `ANALYTICS_SRC` | `https://plausible.shipsolo.io/js/script.js` | 自托管 Plausible 脚本地址；换实例时改这里，Node 版与 Worker 版同构 |

Google 已在 DNS 加了 `google-site-verification` TXT（网域属性），所以线上**没有**对应 meta 是正常的，别把它当缺口补。百度验证优先走 meta；若改用文件验证（`public/baidu_verify_*.html`），部署后必须跑 `verification_check.py` 确认文件是 200 而不是被 `.html` 规范化成 307。

## 访问统计（Plausible，无 cookie）

- 标签由**服务端在 `</head>` 前注入**，三个 HTML 模板一个字节都没改：`/`、`/quiet`、`/classic`（工程书冻结基线）、`/gallery` 全部覆盖，将来新增 HTML 页自动带上。`public/sw.js` 只拦同源白名单资产，第三方脚本请求不受影响；爬虫抓 og 不执行 JS，三语分享卡片不受影响。
- Node 版读 `ANALYTICS_DOMAIN` / `ANALYTICS_SRC` 环境变量，Worker 版读 `wrangler.jsonc` 的 `vars`，两端同构。**置空 `ANALYTICS_DOMAIN` 即整站关闭**（判空用 `=== undefined`，写成 `|| 默认值` 会让开关静默失效）；本地开发与压测建议关掉，避免污染真实数据。
- ⚠️ `data-domain` 必须与 Plausible 后台的「站点」名一致。当前填 `joinstillroom.com`（与本站域名同名）——**请确认该实例后台已添加 `joinstillroom.com` 站点**，否则事件会被丢弃。2026-11-11 已从误发的 `moonwarp.org` 更正，误填值不再使用。
- 语言切换用 `history.replaceState` 写回 `?lang=`，不会触发 Plausible 自动 pageview（也就不产生重复计数）。若以后要按语言拆分数据，再在 `syncLangUrl()` 后显式触发或改用 custom properties，别为此改 A2 链路。
- 验收：`npm test` 的 `--- analytics ---` 段 6 条断言（含「置空真能关掉」的反向验证）；线上用浏览器 Network 面板确认 `script.js` 200、且 `/api/event` 有上报。CF 若开了 Rocket Loader，会改写 defer 脚本，需关掉或单独复核计数。

## 故障排查：GSC 报「Robots.txt 无法访问」（2026-11-11 09:14 实测）

GSC 网址检查工具输出：用户代理「Google 检查工具智能手机版」／是否允许抓取「是」／**网页抓取 error：失败：Robots.txt 无法访问**／是否允许编入索引「不适用」／用户声明的规范网址「不适用」。

**先读结论**：这是**抓取阶段失败，不是索引阶段**。Google 连 `robots.txt` 都没拿到（5xx、超时或 TLS 握手失败），根本没走到渲染、canonical、内容质量那一步。「是否允许抓取？是」只是拿不到 robots 时按规则默认放行，**不代表抓到了页面**。此时改 sitemap、og、正文内容或反复点「请求编入索引」都没用 —— 先让 `/robots.txt` 返回 200。

| 优先级 | 可能原因 | 怎么确认 | 怎么修 |
|---|---|---|---|
| **P0** | **Worker 未部署 / custom_domain 没绑上**（最可能） | CF 面板 → Workers & Pages → `stillroom` → 设置 → **Domains & Routes**，看 `joinstillroom.com` 是否为 Active 的 Custom Domain；再看 DNS 面板那条 A 记录是 Worker 自动建的，还是手动加/注册商停车页残留 | 在 `temple/cf` 目录跑 `npx wrangler deploy`。CF 官方文档明确：Custom Domain 前提是「**A Worker to invoke**」，绑定后由 CF 自动创建 DNS 记录并签发 Advanced Certificate；**主机名上已有 CNAME 记录时不能创建 Custom Domain** → 有残留记录先删掉再绑。⚠️「域名已托管 CF」≠「Worker 已部署」：`104.21.x / 172.67.x` 只是 CF 任意播边缘 IP，橙云亮着也可能是空路由（521/522） |
| **P1** | 边缘证书还没签发 | CF 面板 → SSL/TLS → 边缘证书，看状态是否「有效」；刚接 CF 或刚加 custom domain 时证书可能仍在签发，HTTPS 握手失败会让 Google 报「robots.txt 无法访问」 | 等证书生效；加密模式选 **Full (strict)**，别用 Flexible |
| **P2** | CF 边缘把 Googlebot 挡了 | 用 Googlebot UA 实测（命令见下）；看返回体里有没有 `just a moment` / `error 1010` / `error 1020` / `Your request was blocked.` | 关 **Bot Fight Mode**；安全级别别设「我受到攻击」；「配置 AI 自动程序策略」训练档选「**不允许 AI 训练**」而不是 Block（2026-09-15 起 Block 会连 Googlebot/Bingbot 一起挡）；查 WAF 自定义规则有没有按 ASN/国家拦 Google；关「自动程序偏好同步」（它主要造成托管 robots 注入覆盖本站策略） |
| **P3** | `/robots.txt` 路由漏配，落到 Assets 层 404 | 部署后直接开 `https://joinstillroom.com/robots.txt` | 已加静态兜底 `public/robots.txt` + `public/sitemap.xml`（与动态生成内容一致，只在 `run_worker_first` 未覆盖时生效）。再确认 `wrangler.jsonc` 的 `run_worker_first` 数组含 `/robots.txt`、`/sitemap.xml`；若仍 404，按当前 wrangler 版本核对是否要改成 `true`（全量先走 Worker） |

部署后验收（**在终端里跑**，三条都应为 200，robots 正文含 `Content-Signal:` 与 `Sitemap: https://joinstillroom.com/sitemap.xml`，且没有挑战页特征）：

```bash
curl -i https://joinstillroom.com/robots.txt
curl -i https://joinstillroom.com/sitemap.xml
curl -A "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" -i https://joinstillroom.com/
```

三条通了之后，再回 GSC → 网址检查 → **测试实际网址**（别看历史结果）→ 请求编入索引，最后才提交 sitemap。`robots.txt` 200 之前不要重复提交站点地图，否则只会得到「无法读取」。

> 本轮 Agent 侧联网：`example.com` 对照组正常，但 `joinstillroom.com` 的 `/`、`/robots.txt`、`/sitemap.xml` 全部 `fetch failed`，与「Worker 未部署」一致；因本机 Bash 沙箱仍故障，拿不到精确状态码，**以你本机 curl 的结果为准**。

## 上线后必跑：搜索可见性审计

按 `search-visibility-launch-audit` 的七层脚本跑（脚本必须用**绝对路径**调用，Agent 的 cwd 通常不是 skill 目录）：

**最省事：跑一键脚本**（在终端里执行，与当前所在目录无关；脚本内已用绝对路径）：

```bash
bash "/Users/yguyg/ObsidianVaults/小红书知识库/08.项目/23.线上寺庙/temple/cf/run-visibility-audit.sh"
```

想逐条跑、看单项输出时用下面这组（**不能只敲 `robots_audit.py` 这种文件名**，zsh 不会在当前目录找；也不能把网址直接敲进终端，那是路径不是命令）：

```bash
SKILL="$HOME/.workbuddy/skills/search-visibility-launch-audit"
PUBLIC="/Users/yguyg/ObsidianVaults/小红书知识库/08.项目/23.线上寺庙/temple/public"
SITE="https://joinstillroom.com"

python3 "$SKILL/scripts/robots_audit.py"         "$SITE"
python3 "$SKILL/scripts/crawler_reachability.py" "$SITE"
python3 "$SKILL/scripts/supplement_check.py"     "$SITE"
python3 "$SKILL/scripts/sitemap_url_sweep.py"    "$SITE"
python3 "$SKILL/scripts/internal_link_audit.py"  "$SITE"
python3 "$SKILL/scripts/verification_check.py"   "$SITE" --repo-dir "$PUBLIC"
python3 "$SKILL/scripts/deploy_drift.py"         "$SITE" "$PUBLIC"
```

⚠️ 旧版这里写的是 `../public`（相对路径）—— 只有当 cwd 恰为 `temple/cf` 时才对，从项目根目录跑会指向错误目录。已改成绝对路径。Google 走 DNS TXT 网域属性，线上没有 `google-site-verification` meta 属正常，`verification_check.py` 报「无 meta」不是故障。

CF 面板必查（代码层改不到，四层互相独立）：

1. 关掉「**自动程序偏好同步 / Bot Preference Sync**」—— 开启时 CF 会把托管 robots 注入块前置到本站文件之上，爬虫只认第一个匹配 UA 组，本站的 `Allow` 全部失效；**关掉后隔天复跑防回流**
2. 「配置 AI 自动程序策略」训练档选「**不允许 AI 训练**」，不要选 Block（2026-09-15 起会连 Googlebot / Bingbot 一起挡）
3. 关 **Bot Fight Mode**，否则爬虫拿到 JS 挑战页而不是 HTML
4. 用 Googlebot / Baiduspider / Bingbot UA 实测首页为 200 且响应正文 > 100 字节（< 100 字节即拦截页）

验收判据：四层全绿 + sitemap 内 `/` 与 `/gallery` 均 200 + `robots_audit.py` 显示「托管注入块 : 0 行」。提交侧：Google/Bing 走 sitemap，Bing/Yandex/Seznam 另走 IndexNow（先查 `public/` 有没有已存在的 key，别重新生成覆盖），百度用手动/API 推送（境外未备案站 sitemap 配额通常为 0，robots 里的 Sitemap 行保证被动发现）。

## 本地试跑

```bash
npx wrangler dev    # http://localhost:8787
```

## 架构

- `src/worker.js`：入口——HTML 注入（canonical 固定为 `PUBLIC_ORIGIN`、og 按请求语言服务端注入、验证 meta 可配）、自管 robots 策略、sitemap、www→裸域 301、`/ws` 与 `/api/*` 转发 DO、其余静态资产由 CF 资产层边缘直发（自动 br/gz 压缩）
- `src/engine.do.js`：单例 DO 承载全部房间 + 画墙 + 灯阵 + 同在计数；WebSocket 休眠 API（无人时休眠、storage 持久）；合奏经 DO Alarm
- 静态资产：`../public`（og/icon PNG 已预生成为文件，因 Workers 无 zlib 运行时）
- 与 Node 版关系：`temple/server.js`（npm start / npm test）继续作为本地开发与测试基线，两版并存；SEO 层（robots 策略 / 语言注入 / PUBLIC_ORIGIN / 验证物）两版保持同构
