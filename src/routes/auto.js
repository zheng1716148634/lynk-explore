'use strict';

const ai = require('../ai');
const auto = require('../auto-comment');
const explore = require('./explore');
const cfg = require('../config');

/* ---------------------------- AI 配置 ---------------------------- */

/** GET /api/auto/config */
async function getConfig() {
  return { ok: true, config: ai.publicConfig() };
}

/** POST /api/auto/config */
async function saveConfig(ctx) {
  try {
    const next = ai.saveConfig(ctx.body || {});
    return { ok: true, config: next, message: '配置已保存' };
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'ai.save' };
  }
}

/** POST /api/auto/models  { baseUrl?, apiKey?, profileId? } */
async function models(ctx) {
  try {
    const b = ctx.body || {};
    const list = await ai.listModels({
      baseUrl: b.baseUrl,
      apiKey: b.apiKey,
      profileId: b.profileId,
    });
    return { ok: true, models: list };
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'ai.models' };
  }
}

/* ------------------------ 多套 API 配置存档 ------------------------ */

/** POST /api/auto/profile/save  { id?, name?, baseUrl, apiKey?, model } */
async function saveProfile(ctx) {
  try {
    const next = ai.saveProfile(ctx.body || {});
    return { ok: true, config: next, message: '配置已保存' };
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'ai.profile' };
  }
}

/** POST /api/auto/profile/activate  { id } */
async function activateProfile(ctx) {
  try {
    const next = ai.activateProfile(ctx.body && ctx.body.id);
    return { ok: true, config: next, message: '已切换' };
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'ai.profile' };
  }
}

/** POST /api/auto/profile/delete  { id } */
async function deleteProfile(ctx) {
  try {
    const next = ai.deleteProfile(ctx.body && ctx.body.id);
    return { ok: true, config: next, message: '已删除' };
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'ai.profile' };
  }
}

/** GET /api/auto/config/export
 *  一次性迁移用：把以前存在服务端的 API 三件套交给首页写入 localStorage。
 *  只在本机运行（非 Serverless）时开放。
 */
async function exportLegacyConfig() {
  if (cfg.IS_SERVERLESS) return { ok: false, message: '线上环境不支持导出旧配置' };
  const c = ai.getConfig();
  return {
    ok: true,
    api: { baseUrl: c.baseUrl, apiKey: c.apiKey, model: c.model },
    name: '从旧配置导入',
  };
}

/* ---------------------------- 运行控制 ---------------------------- */

/** POST /api/auto/start */
async function start(ctx) {
  // 无登录模式：允许不带 token 启动（能否写入取决于上游接口）
  const r = auto.start({ token: (ctx && ctx.token) || '', user: null });
  if (!r.ok) return { ok: false, message: r.message, code: r.code || 'auto.start' };
  return { ok: true, message: '已开始' };
}

/** POST /api/auto/stop */
async function stop() {
  return auto.stop();
}

/** GET /api/auto/status */
async function status() {
  return Object.assign({ ok: true, commentedCount: auto.commentedCount() }, auto.snapshot());
}

/** POST /api/auto/reset  清空「已评论过」的记录 */
async function reset() {
  auto.resetStore();
  return { ok: true, message: '已清空评论记录，之后可以重新评论这些文章' };
}

/** POST /api/auto/preview  { id? } 只生成不发送 */
async function preview(ctx) {
  const b = (ctx && ctx.body) || {};
  let id = String(b.id || '').trim();
  try {
    if (!id) {
      const feed = await explore.feed({
        query: { pageNo: 1, pageSize: 5 },
        token: (ctx && ctx.token) || '',
      });
      const first = (feed && feed.list && feed.list[0]) || null;
      if (!first) return { ok: false, message: '列表里没有可预览的内容' };
      id = first.id;
    }
    const r = await auto.preview(id, (ctx && ctx.token) || '');
    return r;
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'auto.preview' };
  }
}

module.exports = {
  getConfig,
  saveConfig,
  models,
  exportLegacyConfig,
  saveProfile,
  activateProfile,
  deleteProfile,
  start,
  stop,
  status,
  reset,
  preview,
};
