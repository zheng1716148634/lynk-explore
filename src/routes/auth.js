'use strict';

const lynk = require('../lynk-client');
const cfg = require('../config');
const sessions = require('../sessions');
const browserLogin = require('../browser-login');
const captcha = require('../captcha');

const LOGIN_CODE_MESSAGES = {
  'sliding.check.error': '需要完成人机验证（官方滑块/无痕验证），纯接口登录无法通过',
  'user.account.risk.control.interception': '账号触发安全风控，需要额外身份验证',
  'untrusted.device': '这是一台新设备，官方要求先完成身份验证',
  'user.account.is.ash': '账号状态异常，已被限制登录',
  'user-not-login': '用户未登录',
  'user-login-invalid-expired': '登录已失效，请重新登录',
};

function fail(message, extra) {
  return Object.assign({ ok: false, message }, extra || {});
}

function mapCodeError(res) {
  const code = (res && res.code) || '';
  const message =
    (res && (res.message || res.msg)) ||
    LOGIN_CODE_MESSAGES[code] ||
    '登录失败（' + (code || '未知错误') + '）';
  return fail(message, { code });
}

/**
 * 官方 /app/setUp/user/self/info 的有效性判断。
 * 注意：官方接口已不再返回 id（实测 2026-11 起 id 恒为 null，但昵称/手机号等照常返回），
 * 所以只要 code=success 且有昵称或手机号就视为有效；id 缺失由调用方用会话里已有的补齐。
 */
function selfInfoOk(res) {
  const d = res && res.data;
  if (!res || res.code !== 'success' || !d) return false;
  return Boolean(d.id || d.displayName || d.nickName || d.mobile || d.name);
}

async function fetchSelf(token) {
  try {
    const res = await lynk.request({ path: '/app/setUp/user/self/info', token });
    if (selfInfoOk(res)) return res.data;
  } catch (_) {}
  return null;
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    displayName: user.displayName || user.nickName || user.name || '',
    mobile: user.mobile ? String(user.mobile).replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2') : '',
    avatarUrl: user.avatarUrl || '',
    email: user.email || '',
  };
}

/** GET /api/auth/captcha/config —— 前端渲染滑块需要的公开配置 */
async function captchaConfig() {
  try {
    const c = await captcha.getConfig();
    return {
      ok: true,
      typeSwitch: c.typeSwitch,
      // typeSwitch=false 时官方直接给一个可用凭证，前端无需渲染滑块
      certifyId: c.certifyId,
      captchaId: c.captchaId,
      apiServer: c.apiServer,
      staticServer: c.staticServer,
    };
  } catch (err) {
    return fail(err.message || '获取验证码配置失败', { code: err.code || 'captcha.config' });
  }
}

/** POST /api/auth/captcha/validate —— 滑块结果换 challenge */
async function captchaValidate(ctx) {
  const b = ctx.body || {};
  try {
    const certifyId = await captcha.validate({
      lotNumber: b.lotNumber,
      captchaOutput: b.captchaOutput,
      passToken: b.passToken,
      genTime: b.genTime,
      scene: b.scene,
    });
    return { ok: true, challenge: certifyId, certifyId };
  } catch (err) {
    return fail(err.message || '人机验证未通过', { code: err.code || 'captcha.fail' });
  }
}

/** POST /api/auth/sms/send  { mobile, challenge } */
async function smsSend(ctx) {
  const mobile = String((ctx.body && ctx.body.mobile) || '').trim();
  if (!/^1\d{10}$/.test(mobile)) return fail('请输入正确的 11 位手机号');

  // 官方前端把滑块结果放在 body 的 challenge 字段里（不是请求头）
  const body = { mobile };
  const challenge = String((ctx.body && (ctx.body.challenge || ctx.body.certifyId)) || '');
  if (challenge) body.challenge = challenge;
  if (ctx.body && ctx.body.sliding) Object.assign(body, ctx.body.sliding);

  const res = await lynk.request({
    base: lynk.H5_API,
    method: 'POST',
    path: '/auth/login/sliding/sendSms',
    body,
  });

  if (res && res.code === 'success') return { ok: true, message: '验证码已发送' };
  return mapCodeError(res);
}

/** POST /api/auth/sms/login  { mobile, verificationCode, challenge? } */
async function smsLogin(ctx) {
  const b = ctx.body || {};
  const mobile = String(b.mobile || '').trim();
  const code = String(b.verificationCode || '').trim();
  if (!/^1\d{10}$/.test(mobile)) return fail('请输入正确的 11 位手机号');
  if (!code) return fail('请输入短信验证码');

  const challenge = String(b.challenge || b.certifyId || '');

  const res = await lynk.request({
    base: lynk.H5_API,
    method: 'POST',
    path: '/auth/login/mobileCodeLogin',
    params: {
      mobile,
      verificationCode: code,
      deviceId: b.deviceId || ctx.deviceId || '',
      hardwareDeviceId: '',
      deviceModel: 'Web',
      deviceType: 'Web',
      appVersion: '3.0.0',
    },
    headers: Object.assign(
      { use_security: 'true' },
      challenge ? { certifyId: challenge } : {}
    ),
  });

  return finishLogin(ctx, res);
}

/** POST /api/auth/password/login  { username, password, challenge? } */
async function passwordLogin(ctx) {
  const b = ctx.body || {};
  const username = String(b.username || '').trim();
  const password = String(b.password || '');
  if (!username || !password) return fail('请输入账号和密码');

  const challenge = String(b.challenge || b.certifyId || '');

  const res = await lynk.request({
    base: lynk.H5_API,
    method: 'POST',
    path: '/auth/login/sliding/login',
    params: Object.assign(
      {
        username,
        password,
        deviceId: b.deviceId || ctx.deviceId || '',
        hardwareDeviceId: '',
        deviceModel: 'Web',
        deviceType: 'Web',
        appVersion: '3.0.0',
      },
      challenge ? { challenge } : {}
    ),
    headers: Object.assign(
      { use_security: 'true' },
      challenge ? { certifyId: challenge } : {}
    ),
  });

  return finishLogin(ctx, res);
}

async function finishLogin(ctx, res) {
  if (!res || res.code !== 'success') return mapCodeError(res);

  const data = res.data || {};
  const tokenDto = data.centerTokenDto || {};
  const userDto = data.centerUserInfoDto || {};
  const token = tokenDto.accessToken || tokenDto.token || '';
  if (!token) return fail('登录成功但未返回 token，无法继续');

  // 官方 self/info 已不再返回 id，所以与登录响应自带的 centerUserInfoDto 合并，保留 id
  const selfInfo = await fetchSelf(token);
  const user = selfInfo ? mergeUser(userDto, selfInfo) : userDto;

  const s = sessions.create({
    token,
    refreshToken: tokenDto.refreshToken || '',
    cepToken: tokenDto.cepToken || '',
    svcToken: tokenDto.svcToken || '',
    user,
  });
  ctx.setSessionCookie(s.sid);

  return { ok: true, user: publicUser(user), verified: Boolean(user && user.id), sessionId: s.sid };
}

/** POST /api/auth/browser/start */
async function browserStart(ctx) {
  const r = browserLogin.start();
  if (!r.ok) return fail(r.message);
  return { ok: true, jobId: r.jobId };
}

/** GET /api/auth/browser/status?jobId= */
async function browserStatus(ctx) {
  const job = browserLogin.status(String(ctx.query.jobId || ''));
  if (job.status === 'success' && job.result) {
    const t = job.result;
    const user = t.user || (await fetchSelf(t.token));
    const s = sessions.create({
      token: t.token,
      refreshToken: t.refreshToken,
      cepToken: t.cepToken,
      svcToken: t.svcToken,
      user,
    });
    ctx.setSessionCookie(s.sid);
    return { ok: true, status: 'success', message: '登录成功', user: publicUser(user) };
  }
  return { ok: job.status !== 'error', status: job.status, message: job.message };
}

/** POST /api/auth/browser/cancel */
async function browserCancel(ctx) {
  browserLogin.cancel(String((ctx.body && ctx.body.jobId) || ''));
  return { ok: true };
}

/** POST /api/auth/token  { token } —— 手动粘贴 accessToken */
async function tokenLogin(ctx) {
  const token = String((ctx.body && ctx.body.token) || '').trim();
  if (!token) return fail('请填写 token');
  const user = await fetchSelf(token);
  if (!user) return fail('token 无效或已过期，请重新获取');
  const s = sessions.create({ token, user });
  ctx.setSessionCookie(s.sid);
  return { ok: true, user: publicUser(user) };
}

/** 官方 self/info 可能不再带 id，刷新用户信息时保留会话里已有的 id */
function mergeUser(prev, next) {
  if (!next) return prev;
  return Object.assign({}, next, {
    id: (next && next.id) || (prev && prev.id) || null,
  });
}

/** GET /api/auth/me */
async function me(ctx) {
  if (!ctx.session) return { ok: true, user: null, loggedIn: false };
  let user = ctx.session.user;
  if (!user || !user.id) {
    const fresh = await fetchSelf(ctx.session.token);
    if (fresh) {
      user = mergeUser(user, fresh);
      const next = sessions.update(ctx.session.sid, { user });
      // Serverless 下会话在 cookie 里，用户信息补全后需要刷新 cookie
      if (next && next.sid !== ctx.session.sid) ctx.setSessionCookie(next.sid);
    }
  }
  return {
    ok: true,
    user: publicUser(user),
    loggedIn: Boolean(user && (user.id || user.displayName || user.mobile)),
  };
}

/* ---------- 登录态检测（GET /api/auth/session-status） ---------- */

// 实时校验结果缓存：同一会话 60 秒内不重复打官方接口
const TOKEN_CHECK_TTL = 60 * 1000;
let tokenCheck = { sid: '', at: 0, valid: false, code: '', message: '' };

/** 拿 token 实测官方接口，返回 { valid, code, message } */
async function checkToken(token) {
  try {
    const res = await lynk.request({ path: '/app/setUp/user/self/info', token });
    if (selfInfoOk(res)) {
      return { valid: true, code: '', message: '' };
    }
    const code = (res && res.code) || '';
    const rawMsg = (res && (res.message || res.msg)) || '';
    return {
      valid: false,
      code,
      // 官方经常把错误码原样放进 message，优先用本地映射的友好文案
      message: LOGIN_CODE_MESSAGES[code] || rawMsg || 'token 校验未通过（' + (code || '未知错误') + '）',
    };
  } catch (e) {
    return { valid: false, code: e.code || 'network', message: '检测失败：' + (e.message || '网络异常') };
  }
}

function fmtRemaining(ms) {
  if (ms <= 0) return '已过期';
  const m = Math.floor(ms / 60000);
  if (m < 60) return m + ' 分钟';
  const h = Math.floor(m / 60);
  if (h < 48) return h + ' 小时 ' + (m % 60) + ' 分';
  return Math.floor(h / 24) + ' 天 ' + (h % 24) + ' 小时';
}

/**
 * GET /api/auth/session-status —— 登录态体检
 * 返回本地会话信息（创建/更新/到期时间）+ 官方 token 实测结果
 */
async function sessionStatus(ctx) {
  const s = ctx.session;
  if (!s) return { ok: true, loggedIn: false, tokenValid: false, reason: 'no-session' };

  const now = Date.now();
  const updatedAt = s.updatedAt || s.createdAt || now;
  const expiresAt = updatedAt + cfg.SESSION_TTL;
  const remainingMs = expiresAt - now;

  // 官方 token 实测（60 秒缓存）
  if (!(tokenCheck.sid === s.sid && now - tokenCheck.at < TOKEN_CHECK_TTL)) {
    const r = await checkToken(s.token);
    tokenCheck = Object.assign({ sid: s.sid, at: now }, r);
    // 顺手把最新用户信息刷进会话（保留已有 id，官方接口可能不再返回 id）
    if (r.valid) {
      const fresh = await fetchSelf(s.token);
      if (fresh) sessions.update(s.sid, { user: mergeUser(s.user, fresh) });
    }
  }

  return {
    ok: true,
    loggedIn: true,
    user: publicUser(s.user),
    session: {
      createdAt: s.createdAt || updatedAt,
      updatedAt,
      expiresAt,
      remainingMs,
      remainingText: fmtRemaining(remainingMs),
      expiredLocal: remainingMs <= 0,
    },
    tokenValid: tokenCheck.valid,
    tokenCode: tokenCheck.code || '',
    tokenMessage: tokenCheck.message || '',
    checkedAt: tokenCheck.at,
    checking: false,
  };
}

/** POST /api/auth/logout */
async function logout(ctx) {
  if (ctx.session) sessions.destroy(ctx.session.sid);
  ctx.clearSessionCookie();
  return { ok: true };
}

module.exports = {
  captchaConfig,
  captchaValidate,
  smsSend,
  smsLogin,
  passwordLogin,
  browserStart,
  browserStatus,
  browserCancel,
  tokenLogin,
  me,
  sessionStatus,
  logout,
  publicUser,
  fetchSelf,
  fail,
  cfg,
};
