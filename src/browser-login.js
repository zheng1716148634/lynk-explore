'use strict';

/**
 * 浏览器辅助登录
 *
 * 原因：官方登录接口（/auth/login/**）在发短信和登录时都要求「人机验证」
 * （阿里云无痕验证 / 滑块），纯接口调用拿不到 certifyId。
 * 所以这里用本机浏览器打开官方登录页，由你本人在页面上完成登录，
 * 登录成功后从页面 localStorage 读出 token 交给本地服务保存。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');
const lynk = require('./lynk-client');

const jobs = new Map();

function findBrowserExecutable() {
  const cands = [];
  if (process.env.CHROME_PATH) cands.push(process.env.CHROME_PATH);

  const localAppData = process.env.LOCALAPPDATA || '';
  if (localAppData) {
    const pwDir = path.join(localAppData, 'ms-playwright');
    if (fs.existsSync(pwDir)) {
      for (const d of fs.readdirSync(pwDir)) {
        if (!/^chromium-/.test(d)) continue;
        cands.push(path.join(pwDir, d, 'chrome-win64', 'chrome.exe'));
        cands.push(path.join(pwDir, d, 'chrome-win', 'chrome.exe'));
      }
    }
  }

  cands.push(
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge'
  );

  return cands.find((p) => {
    try {
      return fs.existsSync(p);
    } catch (_) {
      return false;
    }
  });
}

function loadPlaywright() {
  for (const name of ['playwright', 'playwright-core']) {
    try {
      return require(name);
    } catch (_) {
      /* 继续尝试 */
    }
  }
  return null;
}

function readStorage(page) {
  return page.evaluate(() => {
    const out = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (/LYNKCO|TOKEN|token/i.test(k)) out[k] = localStorage.getItem(k);
      }
    } catch (_) {
      /* ignore */
    }
    return out;
  });
}

function extractTokens(storage) {
  const raw = storage['LYNKCO-AUTH-TOKEN'];
  let accessToken = '';
  let refreshToken = '';
  if (raw) {
    try {
      const j = JSON.parse(raw);
      accessToken = j.accessToken || j.token || '';
      refreshToken = j.refreshToken || '';
    } catch (_) {
      accessToken = String(raw || '');
    }
  }
  let cepToken = '';
  let svcToken = '';
  try {
    const other = storage['LYNKCO-OTHER-TOKEN'];
    if (other) {
      const o = JSON.parse(other);
      cepToken = o.cepToken || '';
      svcToken = o.svcToken || '';
    }
  } catch (_) {}
  return { accessToken, refreshToken, cepToken, svcToken };
}

async function verifyToken(token) {
  const res = await lynk.request({
    path: '/app/setUp/user/self/info',
    token,
  });
  // 官方接口已不再返回 id（2026-11 实测恒为 null），有昵称/手机号即视为有效
  const d = res && res.data;
  if (res && res.code === 'success' && d && (d.id || d.displayName || d.nickName || d.mobile || d.name)) {
    return d;
  }
  return null;
}

/**
 * 启动一次登录窗口
 * @returns {{ok:boolean, jobId?:string, message?:string}}
 */
function start() {
  if (cfg.IS_SERVERLESS) {
    return {
      ok: false,
      message:
        '当前部署在 Serverless（Vercel）环境，无法打开本地浏览器窗口。请使用短信验证码登录，或粘贴 accessToken。',
    };
  }
  const pw = loadPlaywright();
  if (!pw) {
    return {
      ok: false,
      message:
        '未安装 playwright-core，无法使用浏览器辅助登录。请在项目目录执行 `npm install` 后重试，' +
        '或改用「粘贴 token」方式登录。',
    };
  }
  const exe = findBrowserExecutable();
  if (!exe) {
    return {
      ok: false,
      message:
        '没有找到可用的 Chrome/Edge 浏览器。可设置环境变量 CHROME_PATH 指向浏览器可执行文件，' +
        '或执行 `npx playwright install chromium` 安装内置内核。',
    };
  }

  const jobId = crypto.randomBytes(8).toString('hex');
  const job = {
    id: jobId,
    status: 'starting',
    message: '正在打开官方登录页…',
    result: null,
    startedAt: Date.now(),
  };
  jobs.set(jobId, job);

  (async () => {
    let browser;
    try {
      browser = await pw.chromium.launch({
        executablePath: exe,
        headless: false,
        args: ['--window-size=460,900', '--window-position=80,40', '--disable-blink-features=AutomationControlled'],
      });
      const ctx = await browser.newContext({
        viewport: { width: 430, height: 860 },
        userAgent: cfg.UA,
        locale: 'zh-CN',
      });
      const page = await ctx.newPage();
      job.status = 'waiting';
      job.message = '请在弹出的浏览器中完成登录（可用短信验证码或密码），登录成功后窗口会自动关闭。';

      let closed = false;
      browser.on('disconnected', () => {
        closed = true;
      });

      // 直接监听官方登录请求的响应，比读 localStorage 更可靠
      page.on('response', async (res) => {
        const url = res.url();
        if (!/\/auth\/login\/(mobileCodeLogin|sliding\/login)/.test(url)) return;
        if (job.status === 'success') return;
        try {
          const json = await res.json();
          const d = (json && json.data) || {};
          const t = d.centerTokenDto || {};
          const token = t.accessToken || t.token || '';
          if (json.code !== 'success' || !token) return;
          const user = d.centerUserInfoDto || (await verifyToken(token));
          if (!user) return;
          job.status = 'success';
          job.result = {
            token,
            refreshToken: t.refreshToken || '',
            cepToken: t.cepToken || '',
            svcToken: t.svcToken || '',
            user,
          };
          job.message = '登录成功';
          try {
            await browser.close();
          } catch (_) {}
        } catch (_) {
          /* 忽略非 JSON 响应 */
        }
      });

      await page.goto(cfg.OFFICIAL_LOGIN_PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });

      const deadline = Date.now() + cfg.BROWSER_LOGIN_TIMEOUT;
      let lastToken = '';

      while (Date.now() < deadline) {
        if (job.status === 'success') return;
        if (closed || job.status === 'cancelled') throw new Error('登录窗口已关闭');
        await new Promise((r) => setTimeout(r, 1500));

        let storage = {};
        try {
          storage = await readStorage(page);
        } catch (_) {
          if (closed) throw new Error('登录窗口已关闭');
          continue;
        }

        const t = extractTokens(storage);
        if (!t.accessToken) continue;
        if (t.accessToken === lastToken) continue;
        lastToken = t.accessToken;

        job.message = '检测到新的登录凭证，正在校验…';
        let user = null;
        try {
          user = await verifyToken(t.accessToken);
        } catch (_) {
          user = null;
        }
        if (!user) {
          job.message = '当前为未登录状态，请在窗口中完成登录…';
          continue;
        }

        job.status = 'success';
        job.result = {
          token: t.accessToken,
          refreshToken: t.refreshToken,
          cepToken: t.cepToken,
          svcToken: t.svcToken,
          user,
        };
        job.message = '登录成功';
        try {
          await browser.close();
        } catch (_) {}
        return;
      }
      throw new Error('等待超时，浏览器窗口已关闭，请重试');
    } catch (err) {
      if (job.status !== 'success') {
        job.status = 'error';
        job.message = err.message || '浏览器登录失败';
      }
      try {
        if (browser) await browser.close();
      } catch (_) {}
    }
  })();

  return { ok: true, jobId };
}

function status(jobId) {
  const job = jobs.get(jobId);
  if (!job) return { status: 'error', message: '登录任务不存在或已过期' };
  return { status: job.status, message: job.message, result: job.result };
}

function cancel(jobId) {
  const job = jobs.get(jobId);
  if (!job) return false;
  if (job.status === 'waiting' || job.status === 'starting') job.status = 'cancelled';
  return true;
}

module.exports = { start, status, cancel, findBrowserExecutable, loadPlaywright };
