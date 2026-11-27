'use strict';

const ai = require('../ai');
const auto = require('../auto-comment');
const explore = require('./explore');

/* ---------------------------- AI 配置 ---------------------------- */

/** GET /api/auto/config */
async function getConfig() {
  return { ok: true, config: ai.publicConfig(), commentedCount: auto.commentedCount() };
}

/** POST /api/auto/config */
async function saveConfig(ctx) {
  try {
    const cfg = ai.saveConfig(ctx.body || {});
    return { ok: true, config: cfg, message: '配置已保存' };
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
    const cfg = ai.saveProfile(ctx.body || {});
    return { ok: true, config: cfg, message: '配置已保存' };
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'ai.profile' };
  }
}

/** POST /api/auto/profile/activate  { id } */
async function activateProfile(ctx) {
  try {
    const cfg = ai.activateProfile(ctx.body && ctx.body.id);
    return { ok: true, config: cfg, message: '已切换' };
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'ai.profile' };
  }
}

/** POST /api/auto/profile/delete  { id } */
async function deleteProfile(ctx) {
  try {
    const cfg = ai.deleteProfile(ctx.body && ctx.body.id);
    return { ok: true, config: cfg, message: '已删除' };
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'ai.profile' };
  }
}

/* ---------------------------- 运行控制 ---------------------------- */

/** POST /api/auto/start */
async function start(ctx) {
  if (!ctx.session) return { ok: false, message: '请先登录后再启动自动评论', code: 'user-not-login' };
  const r = auto.start({ token: ctx.session.token, user: ctx.session.user });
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

/** POST /api/auto/preview  { id?, } 只生成不发送 */
async function preview(ctx) {
  const b = ctx.body || {};
  let id = String(b.id || '').trim();
  try {
    if (!id) {
      const feed = await explore.feed({
        query: { pageNo: 1, pageSize: 5 },
        token: ctx.token,
        session: ctx.session,
      });
      const first = (feed && feed.list && feed.list[0]) || null;
      if (!first) return { ok: false, message: '列表里没有可预览的内容' };
      id = first.id;
    }
    const r = await auto.preview(id, ctx.session ? ctx.session.token : '');
    return r;
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'auto.preview' };
  }
}

module.exports = {
  getConfig,
  saveConfig,
  models,
  saveProfile,
  activateProfile,
  deleteProfile,
  start,
  stop,
  status,
  reset,
  preview,
};
