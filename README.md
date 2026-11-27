# 领克·领地 复刻版（lynk-explore）

把领克 App H5 的「探索 / 领地」三件套——**登录页、列表页、详情页（含评论发送）**——复刻成一个可以本地启动的项目。
所有数据与操作都走官方接口，不写死假数据。

- 登录页：`/login`
- 列表页：`/list`（推荐信息流，分页加载）
- 详情页：`/article?id=<内容id>`（正文 + 评论 + 发评论 / 回复 / 删除 / 点赞）
- 自动评论：`/auto`（配置任意 OpenAI 兼容模型，逐篇读内容→生成评论→自动发送）

功能与接口的完整梳理见 [`docs/01-功能与接口清单.md`](docs/01-功能与接口清单.md)。

## 快速开始

```bash
cd lynk-explore
npm install          # 只为「官方登录窗口」安装 playwright-core，可跳过
npm start            # 默认 http://localhost:5180
```

需要 Node.js ≥ 18（内置 fetch）。`npm install` 可以省略，省略后除「官方登录窗口」外的功能都正常。

打开 <http://localhost:5180> 会自动判断登录态：未登录进 `/login`，已登录进 `/list`。

## 部署到 Vercel

项目已改成「单个 Serverless 函数 + 全路由重写」的形式，无需构建命令：

- 入口：[`api/index.js`](api/index.js) 直接复用 `src/server.js` 导出的 `handler`
- 配置：[`vercel.json`](vercel.json) 把 `/(.*)` 全部重写到该函数，并声明 `public/**` 需要打进函数包
- 本地：`npm start` 仍然直接监听端口，行为不变

上线步骤（任选其一）：

```bash
# 方式一：CLI
npm i -g vercel
vercel          # 按提示登录、关联项目，直接部署
vercel --prod   # 发布到生产环境
```

方式二：把仓库推到 GitHub，在 Vercel 控制台 Import 该仓库，Framework Preset 选 **Other**，
Build Command / Output Directory 留空，直接 Deploy 即可。

Serverless 环境下的差异（代码已自动处理）：

| 项 | 处理方式 |
|---|---|
| 文件系统只读 | 运行时数据目录自动切到 `/tmp`（可用 `LYNK_DATA_DIR` 覆盖），不再写项目内 `data/` |
| 多实例、无共享磁盘 | 登录态改为编码在 HttpOnly cookie 里，任意实例都能还原；签名密钥可用 `LYNK_SESSION_SECRET` 覆盖 |
| 浏览器辅助登录 | Vercel 上无法打开本地浏览器窗口，会提示改用短信验证码或粘贴 accessToken |
| 自动评论 `/auto` | 后台长循环不适合 Serverless（函数返回后实例可能被冻结），建议仅本地使用 |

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
| API 地址 | 任意 OpenAI 兼容接口，点预设可一键填入：OpenAI / DeepSeek / 通义千问 / 智谱 / Ollama |
| API Key | 存在本机 `data/ai-config.json`，前端只回显 `sk-****abcd`，不会回传明文 |
| 模型 | 点「获取模型」调用 `GET {base}/models` 自动列出，也可以手填 |
| 温度 / 字数 | 温度控制发挥，字数控制评论长度（默认 15~70 字） |
| 人设 / 风格 | 直接改 prompt：它是谁、怎么写；内置了「抓具体细节、口语化、不吹捧、不提问、不带话题标签」 |
| 看图 | 打开后把正文图片（最多 3 张，走 OSS 缩略图）作为 `image_url` 发给视觉模型 |
| 间隔 / 上限 | 默认 25~75 秒一条、每轮最多 10 条 |
| 试运行 | 只生成不发送，先在日志里看效果 |

### 几个防翻车的设计

- **不重复评论**：评论过的 id 记在 `data/auto-state.json`，默认跳过；面板里可以一键清空重来
- **内容太短 / 取不到详情**：直接跳过，不硬凑
- **去模板化**：生成结果会过滤「作为AI」「总的来说」「不得不说」这类句子，与最近 20 条做相似度对比，太像就重写
- **风控即停**：遇到 `comment.dunshan.validate`、`user-not-login` 等直接停机并说明原因，不会硬发
- **可随时停**：停止指令在 0.4 秒内生效（等待间隔也是可中断的）

接口：`GET/POST /api/auto/config`、`POST /api/auto/models`、`POST /api/auto/preview`、
`POST /api/auto/start|stop`、`GET /api/auto/status`、`POST /api/auto/reset`。

## 目录结构

```
lynk-explore/
├─ api/
│  └─ index.js            Vercel Serverless 入口（复用 src/server.js 的 handler）
├─ vercel.json            全路由重写到 api/index.js + 打包 public/**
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
├─ public/                 三个页面 + 原生 CSS/JS（无构建步骤）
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

## 说明

本项目仅用于个人学习与本地调试，接口与内容版权归领克汽车所有；请勿用于批量抓取或商业用途。
