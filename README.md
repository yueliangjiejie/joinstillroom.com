# 方寸之间 Stillroom · 一处不说话的安静房间

多人在线安静共处空间。零构建：`node server.js` 即可运行；运行时唯一外部依赖是无 cookie 的 Plausible 访问统计脚本（可用 `ANALYTICS_DOMAIN=` 整站关闭），Three.js / 图标 / og 图全部本地化。

## 快速开始

```bash
npm install
npm start            # http://localhost:8080
npm test             # 集成测试
```

本机检查 3D 场景可直达指定入口，例如 `http://localhost:8080/quiet?lang=zh&time=day&preview=tea&angle=-0.8&distance=14`。`preview` 可填 `courtyard`、`hall`、`bamboo`、`stream`、`terrace`、`tea`；只在本机生效。修改 `public/quiet.html` 后需重启服务器再截图，详见[试用与验收记录](design-refs/guizang-game-skill-试用-2026-11-12.md)。

## 环境变量（部署/支付都在这里配置）

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8080` | 监听端口 |
| `CAP` / `MAXI` | `50` / `8` | 每实例人数上限 / 实例数 |
| `CONTACT` | 占位邮箱 | **必改**：举报/联系邮箱，注入页面 |
| `DONATE_URL` | 空 | PayPal 赞赏链接（海外渠道），设置后「支持」面板出现该按钮 |
| `AFDIAN_URL` | 空 | 爱发电主页链接（国内渠道，微信/支付宝），设置后「支持」面板出现该按钮 |
| `PREMIUM_CODES` | `XIYOU-2026` | 装扮兑换码，逗号分隔；随爱发电付费档位发放，解锁改名卡与 6 种扩展灯色。**部署时必须换成自己的码** |
| `PERSIST` | 关 | `=1` 时「同在」计数/灯阵/画墙落盘到 `data/` |
| `CHIME_TIMES` | `05:00,18:00` | 全房间合奏轻音时刻（HH:MM 逗号分隔） |
| `HOME_PAGE` | 3D 版 | `=classic` 时首页回退 2D 版 |
| `PUBLIC_ORIGIN` | 空 | 对外规范源站（部署在 CDN 后必填，如 `https://joinstillroom.com`）；canonical / og:url / sitemap / robots 以它为准 |
| `DEFAULT_LANG` | `ko` | 爬虫看到的分享卡片默认语言（v21 韩语主战场） |
| `VERIFY_METAS` | 空 | 百度 / Bing / Yandex 验证 meta，逗号分隔 `name=token` |
| `ANALYTICS_DOMAIN` | `joinstillroom.com` | Plausible 站点名（无 cookie 统计），与本站域名一致。**置空即整站关闭埋点**；本地开发建议关掉，避免污染真实数据 |
| `ANALYTICS_SRC` | `https://plausible.shipsolo.io/js/script.js` | 自托管 Plausible 脚本地址；换实例时改这里 |

示例：

```bash
CONTACT=hi@example.com \
AFDIAN_URL=https://afdian.com/a/yourpage \
DONATE_URL=https://paypal.me/yourname \
PREMIUM_CODES=CODE1,CODE2 \
PERSIST=1 PORT=8080 node server.js
```

`hi@example.com` 仅为配置示例，部署环境必须设置为可接收邮件的真实联系/举报邮箱。页面若仍显示占位邮箱，应视为发布前待办；更换前不要把示例地址当成实际受理渠道。

## 访问统计

`<script defer data-domain="…" src="…">` 由 `server.js` 在 `</head>` 前注入，**不在任何 HTML 模板里** —— 所以 `/`、`/classic`（工程书冻结基线）、`/gallery` 自动全覆盖，改配置不用动页面。爬虫抓 og 不执行 JS，三语分享卡片不受影响；`sw.js` 只拦同源白名单资产，第三方脚本请求不受影响。

⚠️ `data-domain` 必须与 Plausible 后台的「站点」名一致：当前填 `joinstillroom.com`（与本站域名同名），**请确认该实例后台已添加 `joinstillroom.com` 站点**，否则事件会被直接丢弃。2026-11-11 已从误发的 `moonwarp.org` 更正。

`npm test` 的 `--- analytics ---` 段共 6 条断言，含一条反向验证「置空真能关掉」。CF 部署版见 `cf/README.md`，两端注入逻辑同构。

## 变现说明

- 阶段一（赞赏）：底栏「支持」→ 面板双渠道 + 永久免费承诺
- 阶段二（轻增值）：爱发电付费档位自动发放兑换码 → 用户在「设置 → 装扮与改名」输码解锁：改名卡 + 扩展灯色（装饰性，不影响免费功能）
- 不做广告、不做仪式付费、不以宗教名义募捐

## 目录

- `server.js`：HTTP + WebSocket 房间引擎（协议：move/act/bead/paint/code/rename）
- `public/quiet.html`：3D 客户端（单文件 ES module）
- `public/assets/models/paifang-10-compact.glb`：当前页面唯一加载的建筑 GLB；其他候选模型保存在 `source-assets/models/`，不进入公开静态资源
- `public/index.html`：2D 经典版（`/classic`）
- `public/manifest.webmanifest`：PWA 静态版（CF Workers 走 Assets 必需；与 `server.js` 的 manifestJson **逐字同步维护**，改一处必改另一处）
- `public/sw.js`：Service Worker（仅缓存大资产）
- `test.js`：子进程集成测试
