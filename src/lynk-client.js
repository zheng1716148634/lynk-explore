'use strict';

const crypto = require('crypto');
const cfg = require('./config');

/** 阿里云网关的非签名头（与 App 内 SWXXHR 一致） */
function baseHeaders() {
  return {
    'content-type': 'application/json',
    accept: '*/*',
    authorization: 'APPCODE ' + cfg.APP_CODE,
    authentication: 'AppId=' + cfg.CEP_APP_ID,
    'acl-app': 'BUYER',
    'user-agent': cfg.UA,
    appversioncode: '3000000',
    appversionname: '3.0.0',
    origin: 'https://h5.lynkco.com',
    referer: 'https://h5.lynkco.com/',
  };
}

function nonce() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * 签名的规范化 URL：path + ? + 按 key 升序的 k=v
 * 与前端 buildApiSigature 的行为保持一致（值取解码后的原始值，空值只保留 key）
 */
function canonicalUrl(fullUrl) {
  const u = new URL(fullUrl);
  const entries = [];
  u.searchParams.forEach((v, k) => entries.push([k, v]));
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const qs = entries.map(([k, v]) => (v ? k + '=' + v : k)).join('&');
  return qs ? u.pathname + '?' + qs : u.pathname;
}

function signHeaders(method, fullUrl) {
  const caKey = cfg.APP_KEY;
  const n = nonce();
  const ts = String(Date.now());

  const stringToSign = [
    method.toUpperCase(),
    '*/*',
    '',
    'application/json',
    '',
    'X-Ca-Key:' + caKey,
    'X-Ca-Nonce:' + n,
    'X-Ca-Signature-Method:HMACSHA256',
    'X-Ca-Timestamp:' + ts,
    canonicalUrl(fullUrl),
  ].join('\n');

  const signature = crypto
    .createHmac('sha256', cfg.APP_SECRET)
    .update(stringToSign, 'utf8')
    .digest('base64');

  return {
    'X-Ca-Key': caKey,
    'X-Ca-Nonce': n,
    'X-Ca-Signature-Method': 'HMACSHA256',
    'X-Ca-Timestamp': ts,
    'X-Ca-Signature-Headers':
      'X-Ca-Key,X-Ca-Timestamp,X-Ca-Nonce,X-Ca-Signature-Method',
    'X-Ca-Signature': signature,
  };
}

/** 拼 query（跳过 undefined / null，保留空串） */
function buildQuery(params) {
  if (!params) return '';
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    usp.append(k, String(v));
  }
  const s = usp.toString();
  return s ? '?' + s : '';
}

/**
 * 统一请求
 * @param {object} opts
 * @param {string} opts.base   API_GW | H5_API
 * @param {string} opts.path   接口路径（以 / 开头）
 * @param {string} [opts.method]
 * @param {object} [opts.params]  query 参数
 * @param {object} [opts.body]    JSON body
 * @param {string} [opts.token]   用户 token
 * @param {object} [opts.headers] 额外请求头
 * @param {boolean} [opts.h5Session] 是否附带 H5 站点 appSecret
 */
async function request(opts) {
  const base = opts.base || cfg.API_GW;
  const method = (opts.method || 'GET').toUpperCase();
  const url = base + opts.path + buildQuery(opts.params);

  const headers = Object.assign(baseHeaders(), signHeaders(method, url), opts.headers || {});
  if (opts.token) headers.token = opts.token;
  if (opts.h5Session) headers.appsecret = cfg.H5_APP_SECRET;

  const init = { method, headers };
  if (method !== 'GET' && method !== 'HEAD' && method !== 'DELETE') {
    init.body = JSON.stringify(opts.body || {});
  } else if (opts.body) {
    init.body = JSON.stringify(opts.body);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout || 20000);
  init.signal = ctrl.signal;

  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    clearTimeout(timer);
    const e = new Error(
      err.name === 'AbortError' ? '接口请求超时，请稍后重试' : '网络异常：' + err.message
    );
    e.status = 504;
    throw e;
  }
  clearTimeout(timer);

  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    const e = new Error('接口返回了非 JSON 内容（HTTP ' + res.status + '）');
    e.status = 502;
    e.raw = text.slice(0, 300);
    throw e;
  }
  return data;
}

module.exports = {
  request,
  buildQuery,
  canonicalUrl,
  signHeaders,
  API_GW: cfg.API_GW,
  H5_API: cfg.H5_API,
};
