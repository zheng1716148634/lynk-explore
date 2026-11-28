'use strict';

const lynk = require('../lynk-client');
const auth = require('./auth');

const fail = auth.fail;

/* ------------------------------------------------------------------ */
/* 工具                                                                */
/* ------------------------------------------------------------------ */

function pad(n) {
  return n < 10 ? '0' + n : String(n);
}
function fmtTime(ts) {
  const d = new Date(Number(ts) || Date.now());
  return (
    d.getFullYear() +
    '-' +
    pad(d.getMonth() + 1) +
    '-' +
    pad(d.getDate()) +
    ' ' +
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes()) +
    ':' +
    pad(d.getSeconds())
  );
}

/** 去掉脚本 / 事件属性，避免详情 HTML 直接执行 */
function sanitizeHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/javascript:/gi, '');
}

const articleCache = new Map(); // id -> {at, data}

async function getArticle(id, token) {
  const hit = articleCache.get(id);
  if (hit && Date.now() - hit.at < 60 * 1000) return hit.data;
  const res = await lynk.request({
    path: '/app/explore/home-page/article/content/' + encodeURIComponent(id),
    params: { typeCode: 'content' },
    token,
  });
  if (!res || res.code !== 'success') return null;
  const data = (res.data && res.data.data) || null;
  if (data) articleCache.set(id, { at: Date.now(), data });
  return data;
}

/** 正文 HTML → 纯文本（给 AI 读） */
function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** 取正文里的图片地址 */
function extractImages(html, limit) {
  const out = [];
  if (!html) return out;
  const re = /<img[^>]+src=["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(String(html)))) {
    const u = m[1];
    if (!/^https?:\/\//i.test(u)) continue;
    if (out.indexOf(u) === -1) out.push(u);
    if (limit && out.length >= limit) break;
  }
  return out;
}

const COMMENT_ERROR_MAP = {
  'comment.dunshan.validate': '官方要求人机验证，本条评论未发送成功，请稍后重试',
  'comment.dunshan.reject': '评论太快啦，请 1 分钟后再试',
  'content.relation.blocked': '由于对方设置，您暂时无法评论',
  'mcc.ucontent.manage.is.blacked': '你已被对方拉黑，无法评论',
  'dynamic.not.exist': '内容不存在或已删除',
  'user-not-login': '请先登录后再评论',
  'user-login-invalid-expired': '登录已失效，请重新登录',
};

/**
 * 发一条评论（页面发评论与自动任务共用）
 * @returns {Promise<{ok:boolean, code?:string, message?:string, comment?:object}>}
 */
async function postComment(opts) {
  const relaCode = String(opts.relaCode || '').trim();
  const content = String(opts.content || '').trim();
  if (!relaCode) return { ok: false, code: 'params', message: '缺少内容 id' };
  if (!content) return { ok: false, code: 'params', message: '内容不能为空' };
  if (content.length > 500) return { ok: false, code: 'params', message: '评论最多 500 字' };

  const displayParentId = String(opts.displayParentId || 0);
  const logicalParentId = String(opts.logicalParentId || 0);
  const token = opts.token || '';

  const art = await getArticle(relaCode, token);
  const artTime = fmtTime((art && (art.publishTime || art.createdDate)) || Date.now());

  // 回复某条评论时，目标时间取被回复评论的创建时间
  let targetTime = artTime;
  if (displayParentId && displayParentId !== '0' && opts.targetCreatedOn) {
    targetTime = fmtTime(opts.targetCreatedOn);
  }

  const riskInfo = {
    commentTopicType: 1,
    commentTopicID: relaCode,
    commentTopicTime: artTime,
    commentTargetType: displayParentId && displayParentId !== '0' ? 4 : 5,
    commentTargetID: logicalParentId !== '0' ? logicalParentId : relaCode,
    commentTargetTime: targetTime,
    openTimeStamp: fmtTime(Date.now()),
  };

  const res = await lynk.request({
    path: '/app/explore/home-page/comment/create',
    method: 'POST',
    params: {
      displayParentId,
      isPublishLocation: false,
      logicalParentId,
      relaCode,
      relaTypeCode: 'content',
      pageType: 2,
    },
    body: { content, skipDunshanFlag: 0 },
    token,
    headers: Object.assign(
      {
        use_security: 'true',
        risk_type: '2',
        risk_request_info: JSON.stringify(riskInfo),
      },
      opts.headers || {}
    ),
  });

  if (res && res.code === 'success') {
    articleCache.delete(relaCode);
    return {
      ok: true,
      comment: normComment(
        Object.assign({ content, createdOn: String(Date.now()) }, res.data || {}),
        opts.me || meFromUser(opts.user, opts.extraIds)
      ),
    };
  }

  const code = (res && res.code) || '';
  return {
    ok: false,
    code,
    message: COMMENT_ERROR_MAP[code] || (res && (res.message || res.msg)) || '评论失败',
  };
}

function avatarKey(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  const i = s.lastIndexOf('/');
  return (i >= 0 ? s.slice(i + 1) : s).toLowerCase();
}

/** 把会话用户整理成「认领评论」用的身份信息 */
function meFromUser(user, extraIds) {
  const ids = [];
  if (user && user.id) ids.push(String(user.id));
  for (const id of extraIds || []) {
    if (id && ids.indexOf(String(id)) < 0) ids.push(String(id));
  }
  return {
    ids,
    name: String((user && (user.displayName || user.nickName || user.name)) || '').trim(),
    avatar: avatarKey(user && user.avatarUrl),
  };
}

/**
 * 判断一条评论是不是本账号发的。
 * 注意：评论里的 creator 和 /app/setUp/user/self/info 返回的 id 不是同一套
 * （实测同一账号也会不同，如 id=7143191… vs creator=7082124…），
 * 所以只比 id 会永远认不出来，必须用头像、昵称兜底。
 * @param {boolean} loose 判断「这篇还要不要评论」时用宽松模式：昵称一致也算自己
 */
function isMyComment(c, me, loose) {
  if (!c || !me) return false;
  const id = String(c.creator || '');
  if (id && me.ids.indexOf(id) >= 0) return true;
  const av = avatarKey(c.avatarUrl);
  if (av && me.avatar && av === me.avatar) return true;
  if (!loose) return false;
  const name = String(c.creatorName || '').trim();
  // 宁可少评一条，也别重复评
  return Boolean(name) && name === me.name;
}

function normComment(c, me) {
  if (!c) return null;
  const subs = Array.isArray(c.subCommentList) ? c.subCommentList.map((x) => normComment(x, me)) : [];
  return {
    commentId: String(c.commentId || ''),
    content: c.content || '',
    creator: String(c.creator || ''),
    creatorName: c.creatorName || '领克用户',
    avatarUrl: c.avatarUrl || '',
    createdOn: c.createdOn || '',
    displayParentId: String(c.displayParentId || '0'),
    logicalParentId: String(c.logicalParentId || '0'),
    displayParentName: c.displayParentName || '',
    commentCnt: Number(c.commentCnt || 0),
    typeCode: c.typeCode || 'content-comment',
    communityIdentify: c.communityIdentify || [],
    officialIdentify: c.officialIdentify || '',
    medalUrl: c.medalUrl || '',
    isMine: isMyComment(c, me),
    subCommentList: subs,
  };
}

/**
 * 查一篇文章下面有没有本账号发过的评论（含楼中楼回复）。
 * 官方没有「我在这篇下的评论」这种接口，只能翻评论列表，所以最多翻 maxPages 页。
 * @returns {Promise<{ok:boolean, found?:boolean, comment?:object, message?:string}>}
 */
async function findMyComment(opts) {
  const relaCode = String(opts.relaCode || '').trim();
  const me = opts.me || meFromUser(opts.user, opts.extraIds);
  if (!relaCode || !me || (!me.ids.length && !me.name)) {
    return { ok: false, message: '缺少内容 id 或用户信息' };
  }

  const pageSize = Math.min(50, Math.max(1, Number(opts.pageSize) || 20));
  const maxPages = Math.max(1, Number(opts.maxPages) || 5);

  for (let pageNo = 1; pageNo <= maxPages; pageNo++) {
    const res = await lynk.request({
      path: '/app/explore/home-page/comments/all/query',
      params: { typeCode: 'content', relaCode, pageNo, pageSize, pageType: 2 },
      token: opts.token,
    });
    if (!res || res.code !== 'success') {
      return { ok: false, message: (res && res.message) || '评论列表加载失败' };
    }

    const d = res.data || {};
    const list = Array.isArray(d.data) ? d.data : [];
    for (const c of list) {
      if (isMyComment(c, me, true)) return { ok: true, found: true, comment: c };
      const subs = Array.isArray(c.subCommentList) ? c.subCommentList : [];
      const hit = subs.filter((x) => isMyComment(x, me, true))[0];
      if (hit) return { ok: true, found: true, comment: hit };
    }

    if (list.length < pageSize) break;
    if (Number(d.total || 0) <= pageNo * pageSize) break;
  }

  return { ok: true, found: false };
}

/* ------------------------------------------------------------------ */
/* 接口                                                                */
/* ------------------------------------------------------------------ */

/** GET /api/explore/tabs */
async function tabs(ctx) {
  const res = await lynk.request({
    path: '/app/explore/home-page/tab/available',
    params: { rootPageCode: 1000 },
    token: ctx.token,
  });
  if (!res || res.code !== 'success') return fail('栏目加载失败');
  const list = (res.data || []).slice().sort((a, b) => (a.sortNo || 0) - (b.sortNo || 0));
  return {
    ok: true,
    tabs: list.map((t) => ({
      tabId: t.tabId,
      name: t.tabName,
      pageCode: t.pageCode,
      isDefault: Boolean(t.isDefault),
      childTabs: (t.childTabs || []).map((c) => ({
        tabId: c.tabId,
        name: c.tabName,
        pageCode: c.pageCode,
      })),
    })),
  };
}

/** GET /api/explore/feed?pageNo=1&pageSize=15 */
async function feed(ctx) {
  const pageNo = Math.max(1, Number(ctx.query.pageNo) || 1);
  const pageSize = Math.min(30, Math.max(1, Number(ctx.query.pageSize) || 10));

  const res = await lynk.request({
    path: '/app/explore/home-page/v3/not/login',
    params: { pageNo, pageSize },
    token: ctx.token,
  });
  if (!res || res.code !== 'success') return fail('列表加载失败');

  const cl = (res.data && res.data.ContentList) || {};
  const list = (cl.list || []).map((it) => ({
    id: String(it.id || it.newId || ''),
    title: it.title || '',
    desc: it.desc || '',
    coverUrl: it.coverUrl || it.videoCover || '',
    author: it.author || '领克用户',
    authorId: String(it.authorId || ''),
    avatarUrl: it.avatarUrl || '',
    officialIdentify: it.officialIdentify || '',
    communityIdentify: it.communityIdentify || [],
    commentCount: Number(it.commentCount || 0),
    thumbCount: Number(it.thumbCount || 0),
    readCount: Number(it.readCount || 0),
    publishTime: it.publishTime || it.createdDate || '',
    timeDifference: it.timeDifference || '',
  }));

  return {
    ok: true,
    total: Number(cl.total || 0),
    pageNo,
    pageSize,
    hasMore: Number(cl.total || 0) > pageNo * pageSize,
    list,
  };
}

/** GET /api/explore/article?id= */
async function article(ctx) {
  const id = String(ctx.query.id || '').trim();
  if (!id) return fail('缺少文章 id');

  const data = await getArticle(id, ctx.token);
  if (!data) return fail('文章不存在或已被删除');

  return {
    ok: true,
    article: {
      id: String(data.id || id),
      title: data.title || '',
      desc: data.desc || '',
      detail: sanitizeHtml(data.detail || ''),
      coverUrl: data.coverUrl || '',
      author: data.author || '领克用户',
      authorId: String(data.authorId || ''),
      avatarUrl: data.avatarUrl || '',
      communityIdentify: data.communityIdentify || [],
      officialIdentify: data.officialIdentify || '',
      medalUrl: data.medalUrl || '',
      tags: (data.tags || []).map((t) => t.name).filter(Boolean),
      publishTime: data.publishTime || '',
      createdDate: data.createdDate || '',
      commentCount: Number(data.commentCount || 0),
      thumbCount: Number(data.thumbCount || 0),
      readCount: Number(data.readCount || 0),
      shareCount: Number(data.shareCount || 0),
      facoriteCount: Number(data.facoriteCount || 0),
      thumbed: Boolean(data.userThumbCountFlag),
      articleType: Number(data.articleType || 0),
      commentTypeCode: data.commentTypeCode || 'content-comment',
    },
  };
}

/** GET /api/explore/comments?relaCode=&pageNo=&pageSize= */
async function comments(ctx) {
  const relaCode = String(ctx.query.relaCode || '').trim();
  if (!relaCode) return fail('缺少内容 id');
  const pageNo = Math.max(1, Number(ctx.query.pageNo) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(ctx.query.pageSize) || 10));
  const me = meFromUser(ctx.session && ctx.session.user);

  const res = await lynk.request({
    path: '/app/explore/home-page/comments/all/query',
    params: { typeCode: 'content', relaCode, pageNo, pageSize, pageType: 2 },
    token: ctx.token,
  });
  if (!res || res.code !== 'success') return fail((res && res.message) || '评论加载失败');

  const d = res.data || {};
  const total = Number(d.total || 0);
  return {
    ok: true,
    total,
    pageNo,
    pageSize,
    hasMore: total > pageNo * pageSize,
    list: (d.data || []).map((c) => normComment(c, me)),
  };
}

/** GET /api/explore/comments/hot?relaCode= */
async function hotComments(ctx) {
  const relaCode = String(ctx.query.relaCode || '').trim();
  if (!relaCode) return { ok: true, list: [] };
  const me = meFromUser(ctx.session && ctx.session.user);
  const res = await lynk.request({
    path: '/app/explore/point/boutique-top/comments/all/query',
    params: { typeCode: 'content', relaCode, pageNo: 1, pageSize: 5, pageType: 2, findCode: 1 },
    token: ctx.token,
  });
  if (!res || res.code !== 'success') return { ok: true, list: [] };
  return { ok: true, list: ((res.data && res.data.data) || []).map((c) => normComment(c, me)) };
}

/** POST /api/explore/comment */
async function createComment(ctx) {
  if (!ctx.session) return fail('请先登录后再评论', { code: 'user-not-login' });

  const b = ctx.body || {};
  const content = String(b.content || '').trim();
  if (!String(b.relaCode || '').trim()) return fail('缺少内容 id');
  if (!content) return fail('内容不能为空');
  if (content.length > 500) return fail('评论最多 500 字');

  const r = await postComment({
    token: ctx.session.token,
    user: ctx.session.user,
    relaCode: String(b.relaCode || '').trim(),
    content,
    displayParentId: b.displayParentId,
    logicalParentId: b.logicalParentId,
    targetCreatedOn: b.targetCreatedOn,
    headers: Object.assign(
      {},
      b.certifyId ? { certifyId: String(b.certifyId) } : {},
      b.challenge ? { challenge: String(b.challenge) } : {}
    ),
  });

  return r.ok ? { ok: true, comment: r.comment } : fail(r.message, { code: r.code });
}

/** DELETE /api/explore/comment?commentId=&typeCode= */
async function deleteComment(ctx) {
  if (!ctx.session) return fail('请先登录', { code: 'user-not-login' });
  const commentId = String(ctx.query.commentId || (ctx.body && ctx.body.commentId) || '').trim();
  if (!commentId) return fail('缺少评论 id');
  const typeCode = String(ctx.query.typeCode || 'content-comment');

  const res = await lynk.request({
    path: '/app/explore/home-page/v3/comment/delete',
    method: 'DELETE',
    params: { commentId, typeCode },
    token: ctx.session.token,
  });
  if (res && res.code === 'success' && res.data) return { ok: true };
  return fail((res && res.message) || '删除失败', { code: res && res.code });
}

/** POST /api/explore/thumb  { id, thumbed } */
async function thumb(ctx) {
  if (!ctx.session) return fail('请先登录', { code: 'user-not-login' });
  const b = ctx.body || {};
  const id = String(b.id || '').trim();
  if (!id) return fail('缺少内容 id');
  const res = await lynk.request({
    path: '/app/explore/home-page/article/operation/agree',
    method: 'POST',
    params: { itemId: id, type: 'ThumbCount', isForward: Boolean(b.thumbed) },
    token: ctx.session.token,
  });
  if (res && res.code === 'success') {
    articleCache.delete(id);
    return { ok: true };
  }
  return fail((res && res.message) || '操作失败', { code: res && res.code });
}

module.exports = {
  tabs,
  feed,
  article,
  comments,
  hotComments,
  createComment,
  deleteComment,
  thumb,
  // 供自动评论复用
  getArticle,
  postComment,
  findMyComment,
  htmlToText,
  extractImages,
  sanitizeHtml,
};
