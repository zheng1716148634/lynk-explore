'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { URL } = require('url');

const cfg = require('./config');
const sessions = require('./sessions');
const authRoutes = require('./routes/auth');
const exploreRoutes = require('./routes/explore');
const autoRoutes = require('./routes/auto');
const studioRoutes = require('./routes/studio');

// 静态目录：本地开发是 <repo>/public；Vercel 打包后位置可能变成 /var/task/public，
// 所以这里按候选路径找一遍（以 login.html 作为标记文件），避免打包后 404。
function pickPublicDir() {
  const cands = [
    process.env.LYNK_PUBLIC_DIR,
    path.join(__dirname, '..', 'public'),
    path.join(process.cwd(), 'public'),
    path.join(process.cwd(), '..', 'public'),
    '/var/task/public',
  ].filter(Boolean);
  for (const dir of cands) {
    try {
      if (fs.existsSync(path.join(dir, 'login.html'))) return dir;
    } catch (_) {
      /* ignore */
    }
  }
  return path.join(__dirname, '..', 'public');
}

const PUBLIC_DIR = pickPublicDir();
const START_AT = Date.now();

/* ------------------------------------------------------------------ */
/* 本地开发热刷新                                                       */
/* public/ 改动 → 推一条 reload 给页面（不用重启进程）                   */
/* src/    改动 → node --watch 重启进程，页面等它回来后自己刷新          */
/* 部署到 Vercel 或设置 LYNK_RELOAD=0 时关闭                            */
/* ------------------------------------------------------------------ */

const LIVE_RELOAD = !cfg.IS_SERVERLESS && process.env.LYNK_RELOAD !== '0';
const reloadClients = new Set();
let reloadTimer = 0;

function broadcastReload() {
  for (const res of reloadClients) {
    try {
      res.write('data: reload\n\n');
    } catch (_) {
      reloadClients.delete(res);
    }
  }
}

function watchPublic() {
  if (!LIVE_RELOAD) return;
  try {
    fs.watch(PUBLIC_DIR, { recursive: true }, (_evt, file) => {
      // 忽略编辑器临时文件（.xxx.swp、xxx~ 之类）
      if (file && /(^|\/)[.~]/.test(String(file))) return;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(broadcastReload, 120);
    });
  } catch (e) {
    console.warn('  [reload] 监听 public 失败：' + e.message);
  }
}

const RELOAD_JS = `(function () {
  var alive = false;
  function waitBack() {
    var t = setInterval(function () {
      fetch('/api/health', { cache: 'no-store' })
        .then(function (r) { if (r.ok) { clearInterval(t); location.reload(); } })
        .catch(function () {});
    }, 800);
  }
  function connect() {
    var es = new EventSource('/__reload');
    es.onopen = function () { alive = true; };
    es.onmessage = function (e) { if (e.data === 'reload') location.reload(); };
    es.onerror = function () {
      es.close();
      if (alive) return waitBack();
      setTimeout(connect, 1500);
    };
  }
  connect();
})();`;

function sseReload(req, res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  });
  res.write('retry: 1500\n\n');
  reloadClients.add(res);
  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch (_) {
      /* 连接已断，close 里会清理 */
    }
  }, 25000);
  req.on('close', () => {
    clearInterval(ping);
    reloadClients.delete(res);
  });
}

/* ------------------------------------------------------------------ */
/* 路由表                                                              */
/* ------------------------------------------------------------------ */

const routes = [
  ['GET', '/api/auth/captcha/config', authRoutes.captchaConfig],
  ['POST', '/api/auth/captcha/validate', authRoutes.captchaValidate],
  ['POST', '/api/auth/sms/send', authRoutes.smsSend],
  ['POST', '/api/auth/sms/login', authRoutes.smsLogin],
  ['POST', '/api/auth/password/login', authRoutes.passwordLogin],
  ['POST', '/api/auth/browser/start', authRoutes.browserStart],
  ['GET', '/api/auth/browser/status', authRoutes.browserStatus],
  ['POST', '/api/auth/browser/cancel', authRoutes.browserCancel],
  ['POST', '/api/auth/token', authRoutes.tokenLogin],
  ['GET', '/api/auth/me', authRoutes.me],
  ['GET', '/api/auth/session-status', authRoutes.sessionStatus],
  ['POST', '/api/auth/logout', authRoutes.logout],

  ['GET', '/api/explore/tabs', exploreRoutes.tabs],
  ['GET', '/api/explore/feed', exploreRoutes.feed],
  ['GET', '/api/explore/square', exploreRoutes.square],
  ['GET', '/api/explore/square/follow', exploreRoutes.squareFollow],
  ['GET', '/api/explore/topics/hot', exploreRoutes.topicsHot],
  ['GET', '/api/explore/topics', exploreRoutes.topics],
  ['GET', '/api/explore/topic', exploreRoutes.topicDetail],
  ['POST', '/api/explore/topic-compose', exploreRoutes.topicCompose],
  ['POST', '/api/explore/publish', exploreRoutes.publish],
  ['POST', '/api/explore/upload', exploreRoutes.uploadImage],
  ['GET', '/api/explore/dynamic', exploreRoutes.dynamicDetail],
  ['GET', '/api/explore/dynamic/comments', exploreRoutes.dynamicComments],
  ['POST', '/api/explore/dynamic/comment', exploreRoutes.createDynamicComment],
  ['GET', '/api/explore/article', exploreRoutes.article],
  ['GET', '/api/explore/comments', exploreRoutes.comments],
  ['GET', '/api/explore/comments/hot', exploreRoutes.hotComments],
  ['POST', '/api/explore/comment', exploreRoutes.createComment],
  ['DELETE', '/api/explore/comment', exploreRoutes.deleteComment],
  ['POST', '/api/explore/thumb', exploreRoutes.thumb],

  ['GET', '/api/auto/config', autoRoutes.getConfig],
  ['POST', '/api/auto/config', autoRoutes.saveConfig],
  ['POST', '/api/auto/models', autoRoutes.models],
  ['POST', '/api/auto/profile/save', autoRoutes.saveProfile],
  ['POST', '/api/auto/profile/activate', autoRoutes.activateProfile],
  ['POST', '/api/auto/profile/delete', autoRoutes.deleteProfile],
  ['POST', '/api/auto/preview', autoRoutes.preview],
  ['POST', '/api/auto/start', autoRoutes.start],
  ['POST', '/api/auto/stop', autoRoutes.stop],
  ['GET', '/api/auto/status', autoRoutes.status],
  ['POST', '/api/auto/reset', autoRoutes.reset],

  ['GET', '/api/studio/config', studioRoutes.getConfig],
  ['POST', '/api/studio/config', studioRoutes.saveConfig],
  ['POST', '/api/studio/rewrite', studioRoutes.rewrite],
  ['POST', '/api/studio/gen-image', studioRoutes.genImage],
  ['GET', '/api/studio/car-images', studioRoutes.carImages],
  ['POST', '/api/studio/models', studioRoutes.models],
];

/* ------------------------------------------------------------------ */
/* 静态资源                                                            */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

const PAGES = {
  '/login': 'login.html',
  '/list': 'list.html',
  '/article': 'article.html',
  '/dynamic': 'dynamic.html',
  '/topics': 'topics.html',
  '/topic': 'topic.html',
  '/publish': 'publish.html',
  '/auto': 'auto.html',
  '/studio': 'studio.html',
};

function sendFile(res, filePath) {
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('页面不存在');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    // 本地开发时给页面挂上热刷新脚本
    const body =
      LIVE_RELOAD && ext === '.html'
        ? buf.toString('utf8').replace('</body>', '  <script src="/__reload.js"></script>\n</body>')
        : null;
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(body === null ? buf : body);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

/* ------------------------------------------------------------------ */
/* 图片代理（防盗链 / 跨域）                                            */
/* ------------------------------------------------------------------ */

const IMG_HOST_ALLOW = /(^|\.)(lynkco\.com|lynkco\.cn|lynkco-test\.com|geely\.com|aliyuncs\.com|bytegoofy\.com)$/i;
const imgCache = new Map();
let imgCacheBytes = 0;
const IMG_CACHE_LIMIT = 40 * 1024 * 1024;

async function imageProxy(query, res) {
  let target;
  try {
    target = new URL(String(query.u || ''));
  } catch (_) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('bad url');
    return;
  }
  if (!/^https?:$/.test(target.protocol) || !IMG_HOST_ALLOW.test(target.hostname)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('host not allowed');
    return;
  }

  const key = target.toString();
  const hit = imgCache.get(key);
  if (hit) {
    res.writeHead(200, {
      'content-type': hit.type,
      'cache-control': 'public, max-age=86400',
      'content-length': hit.buf.length,
    });
    res.end(hit.buf);
    return;
  }

  try {
    const r = await fetch(key, {
      headers: { referer: 'https://h5.lynkco.com/', 'user-agent': cfg.UA },
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const type = r.headers.get('content-type') || 'image/jpeg';
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 4 * 1024 * 1024) {
      imgCache.set(key, { type, buf });
      imgCacheBytes += buf.length;
      if (imgCacheBytes > IMG_CACHE_LIMIT) {
        for (const [k, v] of imgCache) {
          imgCache.delete(k);
          imgCacheBytes -= v.buf.length;
          if (imgCacheBytes < IMG_CACHE_LIMIT * 0.7) break;
        }
      }
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'public, max-age=86400' });
    res.end(buf);
  } catch (e) {
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('image fetch failed');
  }
}

/* ------------------------------------------------------------------ */
/* 主处理                                                              */
/* ------------------------------------------------------------------ */

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    // 上限 12MB：发布图片 ≤8MB，base64 后约 10.7MB + JSON 结构
    const MAX = 12 * 1024 * 1024;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX) {
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (_) {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

async function handle(req, res) {
  const u = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const query = Object.fromEntries(u.searchParams.entries());
  // Vercel 的 rewrite 会把请求路径替换为函数路径，原始路径通过 __lx_path 传回
  const pathname = decodeURIComponent(query.__lx_path || u.pathname);
  delete query.__lx_path;

  res.setHeader('x-content-type-options', 'nosniff');

  // 本地开发热刷新
  if (LIVE_RELOAD && pathname === '/__reload.js') {
    res.writeHead(200, {
      'content-type': 'application/javascript; charset=utf-8',
      'cache-control': 'no-store',
    });
    return res.end(RELOAD_JS);
  }
  if (LIVE_RELOAD && pathname === '/__reload') return sseReload(req, res);

  // 图片代理
  if (pathname === '/api/img') return imageProxy(query, res);

  // 本地车型参考图（仓库根 assets/img，不进 public/，不随 APK）
  if (pathname.startsWith('/carimg/')) {
    const name = path.basename(decodeURIComponent(pathname.slice('/carimg/'.length)));
    if (!/\.(png|jpe?g|webp)$/i.test(name)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('图片不存在');
    }
    return sendFile(res, path.join(__dirname, '..', 'assets', 'img', name));
  }

  // 健康检查
  if (pathname === '/api/health') {
    let publicOk = false;
    try {
      publicOk = fs.existsSync(path.join(PUBLIC_DIR, PAGES['/login']));
    } catch (_) {
      publicOk = false;
    }
    return sendJson(res, 200, {
      ok: true,
      uptime: Math.round((Date.now() - START_AT) / 1000),
      serverless: Boolean(cfg.IS_SERVERLESS),
      publicDir: PUBLIC_DIR,
      publicOk,
      browserLogin: Boolean(!cfg.IS_SERVERLESS && require('./browser-login').loadPlaywright()),
    });
  }

  // API 路由
  const route = routes.find(([m, p]) => m === req.method && p === pathname);
  if (route) {
    const cookies = sessions.parseCookies(req);
    const session = sessions.get(cookies.lx_sid) || null;

    const ctx = {
      req,
      res,
      query,
      body: req.method === 'POST' || req.method === 'DELETE' ? await readBody(req) : {},
      session,
      token: session ? session.token : '',
      deviceId: String(req.headers['x-device-id'] || ''),
      setSessionCookie(sid) {
        res.setHeader(
          'set-cookie',
          'lx_sid=' + sid + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + Math.floor(cfg.SESSION_TTL / 1000)
        );
      },
      clearSessionCookie() {
        res.setHeader('set-cookie', 'lx_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
      },
    };

    try {
      const out = await route[2](ctx);
      if (!res.writableEnded) sendJson(res, 200, out);
    } catch (err) {
      console.error('[api]', pathname, err.message);
      if (!res.writableEnded) {
        sendJson(res, 200, {
          ok: false,
          message: err.message || '服务异常',
          code: 'server.error',
        });
      }
    }
    return;
  }

  if (pathname.startsWith('/api/')) {
    return sendJson(res, 404, { ok: false, message: '接口不存在' });
  }

  // 页面
  if (pathname === '/' || pathname === '/index.html') {
    res.writeHead(302, { location: '/list' });
    return res.end();
  }
  if (PAGES[pathname]) return sendFile(res, path.join(PUBLIC_DIR, PAGES[pathname]));

  // 静态文件
  const safe = path.normalize(pathname).replace(/^([/\\])+/, '');
  const full = path.join(PUBLIC_DIR, safe);
  if (!full.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end('forbidden');
  }
  return sendFile(res, full);
}

// 兼容多种入口约定：
// - api/index.js 里用 require('../src/server').handler
// - Vercel "Node" 预设把 main（src/server.js）当成整站入口时，需要直接可调用
module.exports = handle;
module.exports.handler = handle;
module.exports.default = handle;

// 本地直接 `node src/server.js` 时才监听端口；Serverless 只导出 handle
if (require.main === module) {
  const server = http.createServer(handle);

  // 端口被占用时给一句人话，而不是让进程崩掉触发 --watch 的 Failed running
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.log('');
      console.log('  端口 ' + cfg.PORT + ' 已经被占用，大概率是已经开着一个了。');
      console.log('  直接打开 http://localhost:' + cfg.PORT + ' 用那个实例就行；');
      console.log('  想再开一个可以换端口： PORT=' + (cfg.PORT + 1) + ' npm run dev');
      console.log('  查看是谁占着： lsof -nP -iTCP:' + cfg.PORT + ' -sTCP:LISTEN');
      console.log('');
      process.exit(0);
    }
    console.error('  [server] 启动失败：' + e.message);
    process.exit(1);
  });

  server.listen(cfg.PORT, () => {
    console.log('');
    console.log('  领克·领地 复刻版已启动');
    console.log('  本地地址： http://localhost:' + cfg.PORT);
    console.log('  登录页：   http://localhost:' + cfg.PORT + '/login');
    console.log('  列表页：   http://localhost:' + cfg.PORT + '/list');
    // 局域网地址：手机连同一 Wi-Fi 可直接访问调试
    const lan = [];
    for (const addrs of Object.values(os.networkInterfaces())) {
      for (const a of addrs || []) {
        if (a.family === 'IPv4' && !a.internal) lan.push(a.address);
      }
    }
    for (const ip of lan) {
      console.log('  手机调试： http://' + ip + ':' + cfg.PORT + '/list');
    }
    if (LIVE_RELOAD) {
      console.log('  改 public/ 会直接刷页面；改 src/ 会重启进程（--watch），页面自动重连');
    }
    console.log('');
  });

  watchPublic();
}
