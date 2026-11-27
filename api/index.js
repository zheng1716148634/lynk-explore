'use strict';

// Vercel Serverless Function 入口：所有请求经 vercel.json 的 rewrite 汇总到这里，
// 再由 src/server.js 里的统一 handler 处理（API、页面、静态文件、图片代理）。
module.exports = require('../src/server').handler;
