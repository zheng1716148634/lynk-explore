# 领克·领地 复刻版（lynk-explore）

把领克 App H5 的「探索 / 领地」三件套——**登录页、列表页、详情页（含评论发送）**——复刻成一个可以本地启动的项目。
所有数据与操作都走官方接口，不写死假数据。

- 登录页：`/login`
- 列表页：`/list`（推荐信息流，分页加载）
- 详情页：`/article?id=<内容id>`（正文 + 评论 + 发评论 / 回复 / 删除 / 点赞）
- 自动评论：`/auto`（配置任意 OpenAI 兼容模型，逐篇读内容→生成评论→自动发送）

界面默认**夜间黑**，每个页面右上角都能一键切到**日间**，选择记在本机，刷新/换页面都保持。

功能与接口的完整梳理见 [`docs/01-功能与接口清单.md`](docs/01-功能与接口清单.md)。

## 快速开始

```bash
cd lynk-explore
npm install          # 只为「官方登录窗口」安装 playwright-core，可跳过
npm start            # 默认 http://localhost:5180
```

需要 Node.js ≥ 18（内置 fetch）。`npm install` 可以省略，省略后除「官方登录窗口」外的功能都正常。

开发时用 `npm run dev`：进程只启动一次并常驻，

- 改 `public/`（页面、样式、前端脚本）**不重启进程**，服务端会通过 SSE 让浏览器自己刷新；
- 改 `src/` 由 `node --watch` 重启进程，页面等新进程起来后自动重连刷新；
- 加 `LYNK_RELOAD=0` 可关掉自动刷新，行为退回纯 `npm start`；
- 端口被占用时会直接提示，而不是抛一堆启动失败信息（看是谁占着：`lsof -nP -iTCP:5180 -sTCP:LISTEN`）。

打开 <http://localhost:5180> 会自动判断登录态：未登录进 `/login`，已登录进 `/list`。

## 登录怎么走

官方发码 `sendSms` 和密码登录都要求人机验证，本地已把官方那套**极验 v4 滑块**接进来了，
所以直接在登录页操作即可：

1. **验证码登录（常规路径）**
   填手机号 → 点「获取验证码」→ 弹出官方同款滑块 → 拖动通过 → 短信真的会发到手机上 →
   填验证码 → 登录成功进列表页。
2. **密码登录**
   填手机号 + 密码 → 点「登录」→ 先过滑块 → 再提交登录。
3. **使用官方登录页登录（备用）**
   滑块加载不出来时（比如断网、极验域名被拦）用它：本机会弹出官方登录窗口，
   你在窗口里正常登录，本地服务监听登录响应取回 token 后自动进列表页。
4. **高级：粘贴 accessToken**
   已登录官方的浏览器里执行 `localStorage['LYNKCO-AUTH-TOKEN']`，把里面的 `accessToken` 粘进来。

### 这块是怎么还原的

官方登录页（`vendor` 里的 `LYNKVerify` 组件）并不是阿里云验证码，而是**极验 v4**：

| 步骤 | 接口 | 说明 |
|---|---|---|
| 1 | `GET /auth/v1/security/config?type=GEE_TEST_V4` | 必须带 `tenantId: 569001643002` 头，否则返回「品牌参数错误」；返回 `captchaId`、极验服务器地址、`typeSwitch` |
| 2 | 浏览器加载 `gt4.js` 并用 `initGeetest` 渲染滑块 | 官方 `captchaId` 直接可用，`product: 'bind'` + `showCaptcha()` |
| 3 | `POST /auth/v1/security/geeTestV4/validate` | 用 `lot_number / captcha_output / pass_token / gen_time` 换 `certifyId` |
| 4 | `POST /auth/login/sliding/sendSms` | 把 `certifyId` 放进 body 的 **`challenge`** 字段（官方就是这么传的） |

`src/captcha.js` 只做第 1、3 步的服务端代理（签名与 `tenantId` 头都在服务端补），
滑块本身在浏览器里渲染，所以你拖动的是真正的官方验证码。

登录态只把 token 存在本机 `data/sessions.json`，不保存账号密码；浏览器里只放一个 HttpOnly cookie 作为会话标识。

## AI 自动评论（/auto）

列表页右上角「AI 评论」进入，或直接打开 <http://localhost:5180/auto>。

**它做什么**：按顺序翻推荐流 → 逐篇取详情（正文 + 图片）→ 交给模型生成一条像车主随手写的评论 →
用你登录的账号发出去 → 随机间隔后再处理下一篇 → 翻页继续，直到本轮数量上限或你点停止。

### 配置

| 项 | 说明 |
|---|---|
| API 地址 / Key / 模型 | 在**首页 `/list` 右下角的悬浮球**里填，存在浏览器本地，可保存多套随时切换（见下） |
| 随机度 / 字数 | 随机度控制发挥，字数控制评论长度（默认 55~80 字） |
| 人设 / 风格 | 直接改 prompt：它是谁、怎么写；内置了「抓具体细节、口语化、不吹捧、不提问、不带话题标签」 |
| 看图 | 打开后把正文图片（最多 3 张，走 OSS 缩略图）作为 `image_url` 发给视觉模型 |
| 间隔 / 上限 | 默认 25~75 秒一条、每轮最多 10 条 |
| 试运行 | 只生成不发送，先在日志里看效果 |

### API 配置放在首页，本地缓存

API 地址 / Key / 模型只在**首页（探索）右下角的悬浮球**里配置，其他页面（如 `/auto`）的「API 配置」只能查看：

- **存储**：`localStorage['lynk.api.v1']`，形如 `{ activeId, profiles: [{ id, name, baseUrl, apiKey, model }] }`。
  服务端不落盘，只在启动自动评论 / 试生成时随请求带上去用一次。
- **首页悬浮球**（可编辑）：点开是配置面板，上半部分「已保存的配置」点一行切换，当前那套标「使用中」；
  下半部分可改名字、地址、Key、模型；「获取模型」直接问这套接口要列表。
- **`/auto` 页**（只读）：同一颗面板只列出配置、模型和掩码后的 Key，底部给一个「去首页配置」。
- **首次升级**：首页打开时若本地缓存为空，会自动调一次 `GET /api/auto/config/export`（仅本机开放），
  把以前存在 `data/ai-config.json` 的地址 / Key / 模型搬进 localStorage，不用重填。
- **Key 只回显掩码**（`sk-L****2LW`），留空保存即沿用旧 Key。
- `data/ai-config.json` 现在只存创作 / 运行参数（人设、风格、间隔、上限等），全局共用。

### 面板布局

从上到下是一条「看一眼状态 → 调配置 → 走」的动线，不用来回找按钮：

- **运行状态卡**：状态灯 + 当前阶段（读内容 / 写评论 / 发送 / 冷却）+ 已发送 / 失败 / 跳过三项计数；
  正在跑时下面会显示这一篇的标题和已生成的评论
- **当前 API**：一行摘要，点开是上面说的配置面板
- **创作风格 → 运行策略** 两张卡：每个开关都带一行说明；随机度、字数、间隔、上限都在这里
- **底部常驻操作条**：左「保存设置」、右「开始 / 停止」，上方一行小字平时显示保存结果，
  改了任何字段会变成「有未保存的改动」，运行时会变成实时状态（`运行中 · AI 正在写评论 · 已发送 6 条`）
- **运行日志**：时间列对齐，warn / error 分级着色

### 几个防翻车的设计

- **不重复评论**：评论过的 id 记在 `data/auto-state.json`，默认跳过；发评论前还会翻一遍该篇的评论列表，只要发现本账号已经留过言就直接换下一篇；面板里可以一键清空记录重来
- **内容太短 / 取不到详情**：直接跳过，不硬凑
- **去模板化**：生成结果会过滤「作为AI」「总的来说」「不得不说」这类句子，与最近 20 条做相似度对比，太像就重写
- **风控即停**：遇到 `comment.dunshan.validate`、`user-not-login` 等直接停机并说明原因，不会硬发
- **可随时停**：停止指令在 0.4 秒内生效（等待间隔也是可中断的）

接口：`GET/POST /api/auto/config`（创作与运行参数）、`POST /api/auto/profile/save|activate|delete`（多套 API）、
`POST /api/auto/models`、`POST /api/auto/preview`、`POST /api/auto/start|stop`、`GET /api/auto/status`、`POST /api/auto/reset`。

## 主题：夜间（默认）/ 日间

品牌本身就是黑 + 红，所以默认走夜间：

- **夜间**：`#0b0b0d` 底 + `#131417` 卡面，靠 1px 细描边分层，不用大阴影堆出来
- **日间**：`#f1f2f6` 底 + 纯白卡面，细边 + 极淡投影

切换入口在四个页面的右上角（登录页在品牌行右侧），点击后写入 `localStorage['lx-theme']`：
`<head>` 里的 `theme.js` 是同步脚本，首帧之前就把 `data-theme` 打到 `<html>` 上，所以刷新不会白闪。

改配色只动 `public/assets/style.css` 顶部的两个令牌块：

| 令牌 | 夜间 | 日间 |
|---|---|---|
| `--bg` / `--surface` / `--surface-2` | `#0b0b0d` / `#131417` / `#1a1c21` | `#f1f2f6` / `#ffffff` / `#eff1f5` |
| `--text` / `--text-2` / `--text-3` | 100% / 72% / 52% 白 | `#101114` / `#45494f` / `#6d727a` |
| `--brand` / `--brand-ink` | `#e6002d` 填充、`#ff556b` 文字 | `#d4002a` / `#c30026` |

`--brand` 只管填充，`--brand-ink` 只管文字——黑底上要用更亮的红才够对比，白底上则要更深。
其余组件一律引用语义变量，不要再写死颜色，否则会出现「切到日间还有一块是黑的」。

## 目录结构

```
lynk-explore/
├─ src/
│  ├─ config.js            网关地址、APPCODE、签名密钥、H5 固定头等常量
│  ├─ lynk-client.js       阿里云网关 HMAC-SHA256 签名 + 统一请求
│  ├─ sessions.js          本机会话存储（cookie sid → token/user）
│  ├─ captcha.js           极验 v4 配置代理 + 验证结果换 challenge
│  ├─ browser-login.js     官方登录窗口（playwright-core，可选依赖）
│  ├─ ai.js                AI 配置存取 + OpenAI 兼容调用 + 图片转 dataURL
│  ├─ auto-comment.js      自动评论引擎（翻页 / 生成 / 发送 / 去重 / 风控停机）
│  ├─ routes/auth.js       登录 / 滑块配置与校验 / 登出 / 当前用户
│  ├─ routes/explore.js    栏目、信息流、详情、评论、点赞
│  ├─ routes/auto.js       自动评论的配置、模型、预览、启停、状态
│  └─ server.js            零依赖 HTTP 服务、静态资源、图片代理
├─ public/                 四个页面 + 原生 CSS/JS（无构建步骤）
│  └─ assets/theme.js      主题初始化与切换（同步执行，防首屏闪白）
├─ docs/                   功能与接口清单
└─ data/                   运行时生成的会话文件
```

## 接口一览（本地 → 官方）

| 本地接口 | 上游 |
| --- | --- |
| `GET /api/explore/tabs` | `/app/explore/home-page/tab/available` |
| `GET /api/explore/feed?pageNo=&pageSize=` | `/app/explore/home-page/v3/not/login` |
| `GET /api/explore/article?id=` | `/app/explore/home-page/article/content/{id}` |
| `GET /api/explore/comments?relaCode=&pageNo=` | `/app/explore/home-page/comments/all/query` |
| `POST /api/explore/comment` | `/app/explore/home-page/comment/create` |
| `DELETE /api/explore/comment?commentId=` | `/app/explore/home-page/v3/comment/delete` |
| `POST /api/explore/thumb` | `/app/explore/home-page/article/operation/agree` |
| `POST /api/auth/sms/send` `POST /api/auth/sms/login` | `/auth/login/sliding/sendSms`、`/auth/login/mobileCodeLogin` |
| `GET /api/auth/me` `POST /api/auth/logout` | `/app/setUp/user/self/info` + 本地会话 |

本地接口签名、请求头、风控字段与官方前端完全一致，见 `src/lynk-client.js`、`src/routes/explore.js`。

## 发评论的实现要点

1. 必须先登录，`token` 放在请求头 `token` 里。
2. 参数：`displayParentId`（回复的那条评论 id，顶层评论传 0）、`logicalParentId`（所属主评论 id）、
   `relaCode`（文章 id）、`relaTypeCode=content`、`pageType=2`。
3. 请求体：`{ content, skipDunshanFlag: 0 }`。
4. 风控头：`use_security: true`、`risk_type: 2`、`risk_request_info: {...}`（时间取文章/被回复评论的发布时间）。
5. 常见返回：`success` 成功；`comment.dunshan.validate` 需人机验证；`comment.dunshan.reject` 评论过快；
   `content.relation.blocked` 对方设置限制；`user-not-login` 未登录 / 登录失效。

## 扩展建议

- 想要「车型 / 广场 / 本地 / 资讯」栏目：它们各自是独立 bundle，接口是 `/app/page/detail?pageCode=` +
  各自的业务接口，需要单独还原数据结构（见 docs 第 4.2 节）。
- 想要分享 / 举报 / 收藏 / 关注：接口已在 docs 中列出，按 `routes/explore.js` 的写法加路由即可。
- 想换端口：`PORT=6000 npm start`。

## 部署到 Vercel

本项目不是构建型框架（没有 build 产物），而是「`api/index.js` 一个 Serverless 函数 + `public/` 静态文件」，
`vercel.json` 里的 rewrite 把所有请求都收进这个函数：

- `api/index.js` → 函数入口，导出 `src/server.js` 的 handler
- `functions.api/index.js.includeFiles = public/**` → 把静态页打进函数包
- `rewrites` → `/(.*)` 转成 `/api/index?__lx_path=/$1`，函数再从 `__lx_path` 还原原始路径

Vercel 项目设置请按下面来（Import 之后在 Settings → Build & Development Settings 里）：

| 项 | 值 |
| --- | --- |
| Framework Preset | **Other**（不要选 Node） |
| Build Command | 留空 / Override 后清空 |
| Output Directory | 留空 / Override 后清空 |
| Install Command | 默认 |
| Root Directory | 空（仓库根就是项目根） |

> 选 `Node` 预设时，Vercel 会把 `package.json` 的 `main`（`src/server.js`）当成整站服务入口，
> 而它原本只导出 `{ handler }`，入口识别失败，整站会 500/404 —— 页面就会「打不开」。
> 现在 `src/server.js` 和 `api/index.js` 都同时导出可调用函数与 `.default` / `.handler`，两种预设都能跑，
> 但仍建议用 **Other**，走静态 + 函数的常规路径。

改完设置后必须 **Redeploy**（设置只对新部署生效）。验证：打开 `https://<你的域名>/api/health`，
应返回 `{"ok":true,...,"publicOk":true}`；`publicOk` 为 `false` 说明静态文件没打进函数包。

## 说明

本项目仅用于个人学习与本地调试，接口与内容版权归领克汽车所有；请勿用于批量抓取或商业用途。
