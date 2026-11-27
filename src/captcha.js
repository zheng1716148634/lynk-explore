'use strict';

/**
 * 人机验证（极验 v4 / 滑块）
 *
 * 官方登录页的做法（vendor 中 LYNKVerify 组件）：
 *   1. GET  /auth/v1/security/config?type=GEE_TEST_V4
 *      → { apiServer, staticServer, captchaId, certifyId, typeSwitch }
 *      （必须带 tenantId 头，否则返回「品牌参数错误」）
 *   2. typeSwitch 为 true 时，在浏览器里用极验 v4 渲染滑块，
 *      拖动成功后拿到 { lot_number, captcha_output, pass_token, gen_time }
 *   3. POST /auth/v1/security/geeTestV4/validate 换成 certifyId（前端叫 challenge）
 *   4. 发短信 / 登录时把这个 challenge 一起带上，服务端就不再报「滑块校验错误」
 *
 * 本模块只负责第 1 步和第 3 步（服务端代理），滑块渲染在浏览器里做。
 */

const cfg = require('./config');
const lynk = require('./lynk-client');

const CONFIG_TTL = 5 * 60 * 1000;
let configCache = null;

function authHeaders() {
  return { tenantid: cfg.TENANT_ID };
}

/** 取验证码配置（含 captchaId 与极验服务器地址） */
async function getConfig(force) {
  if (!force && configCache && Date.now() - configCache.at < CONFIG_TTL) {
    return configCache.data;
  }

  const res = await lynk.request({
    base: cfg.H5_API,
    path: '/auth/v1/security/config',
    params: { type: cfg.GEE_TYPE },
    headers: authHeaders(),
  });

  if (!res || res.code !== 'success' || !res.data) {
    throw new Error((res && res.message) || '获取验证码配置失败');
  }

  const d = res.data;
  const data = {
    typeSwitch: Boolean(d.typeSwitch),
    // typeSwitch 为 false 时官方直接下发一个可用 certifyId
    certifyId: d.certifyId || '',
    captchaId: d.captchaId || '',
    apiServer: d.apiServer || '',
    staticServer: d.staticServer || '',
    resourcePath: d.resourcePath || '',
    type: d.type || cfg.GEE_TYPE,
  };

  configCache = { at: Date.now(), data };
  return data;
}

/**
 * 把极验 v4 的验证结果换成 certifyId
 * @param {{lotNumber:string, captchaOutput:string, passToken:string, genTime:string, scene?:string}} p
 */
async function validate(p) {
  const body = {
    lotNumber: String(p.lotNumber || ''),
    captchaOutput: String(p.captchaOutput || ''),
    passToken: String(p.passToken || ''),
    genTime: String(p.genTime || ''),
    scene: String(p.scene || 'mobileLoginSendsms'),
  };
  if (!body.lotNumber || !body.captchaOutput || !body.passToken) {
    const e = new Error('验证参数不完整，请重新拖动滑块');
    e.code = 'captcha.params';
    throw e;
  }

  const res = await lynk.request({
    base: cfg.H5_API,
    method: 'POST',
    path: '/auth/v1/security/geeTestV4/validate',
    body,
    headers: authHeaders(),
  });

  if (!res || res.code !== 'success' || !res.data || !res.data.certifyId) {
    const e = new Error((res && res.message) || '人机验证未通过，请重试');
    e.code = (res && res.code) || 'captcha.fail';
    throw e;
  }
  return res.data.certifyId;
}

module.exports = { getConfig, validate };
