'use strict';

/**
 * 领克 App H5「领地 / 探索」模块复刻版 —— 服务端配置
 *
 * 这里的所有常量都是从线上页面 bundle 中还原出来的公开前端配置，
 * 用于按官方 App 的方式给网关请求签名。
 */
module.exports = {
  // 网关（/app/** 业务接口）
  API_GW: 'https://app-api-gw-toc.lynkco.com',
  // H5 登录域（/auth/** 登录接口）
  H5_API: 'https://h5-api.lynkco.com',

  // 阿里云 API 网关签名所需
  APP_KEY: '204644386',
  APP_SECRET: 'QCl7udM3PB9cOIOwquwPglikFQnzJRsX',
  APP_CODE: '3fa3314998bd4195a9fe2df3e85e6a12',
  CEP_APP_ID: '59701c08ed454a43a9b',

  // 安全验证（极验 v4）所属品牌租户，缺这个头的请求会被判「品牌参数错误」
  TENANT_ID: '569001643002',
  // 安全验证类型
  GEE_TYPE: 'GEE_TEST_V4',

  // H5 站点固定 appSecret（/auth/mall/** 等 H5 会话接口使用）
  H5_APP_SECRET:
    'OTc1NTY3NjUxNDg4RjUzQ0UzMTUxRERDN0I5QzJBNDBEOTQ0MzlBNEE2RjVENEI5NzA4N0UxRTJDMDIxQzE3NUU3Q0REQkQzNzhDMUVCNjQ5NjQ0MzFBODAwOEMwNjdF',

  UA:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 ' +
    '(KHTML, like Gecko) Mobile/15E148 lynkcoapp/3.0.0 appVersionName/3.0.0 appVersionCode/3000000',

  PORT: Number(process.env.PORT || 5180),

  // 浏览器辅助登录使用的官方登录页
  OFFICIAL_LOGIN_PAGE: 'https://h5.lynkco.com/app-h5/dist/web/pages/login/',
  // 登录浏览器最长等待时间（毫秒）
  BROWSER_LOGIN_TIMEOUT: 5 * 60 * 1000,

  // 会话有效期（毫秒）：7 天
  SESSION_TTL: 7 * 24 * 60 * 60 * 1000,
};
