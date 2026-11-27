'use strict';

// Vercel Serverless Function 入口：所有请求经 vercel.json 的 rewrite 汇总到这里，
// 再由 src/server.js 里的统一 handler 处理（API、页面、静态文件、图片代理）。
//
// 注意：@vercel/node 支持 `module.exports = fn`、`module.exports.default`、
// `export default` 等多种导出约定。这里同时挂上 default / handler，
// 保证无论项目用的是 "Other" 还是 "Node" 预设，入口都能被正确识别。
const handler = require('../src/server').handler;

module.exports = handler;
module.exports.default = handler;
module.exports.handler = handler;
