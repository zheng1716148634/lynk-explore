'use strict';

const crypto = require('crypto');

const lynk = require('../lynk-client');
const ai = require('../ai');
const studioRoutes = require('./studio');

function fail(message, extra) {
  return Object.assign({ ok: false, message }, extra || {});
}

/**
 * 首页「API 配置」把三件套存在浏览器 localStorage，请求时随 body.api 带上来。
 * 带了就用它（服务端不落盘，只在这次请求里用），没带才回落到服务端保存的配置/写死默认。
 */
function pickClientApi(raw) {
  const a = raw && typeof raw === 'object' ? raw : null;
  if (!a) return null;
  const baseUrl = String(a.baseUrl || '').trim();
  const apiKey = String(a.apiKey || '').trim();
  const model = String(a.model || '').trim();
  if (!apiKey || !model) return null;
  return { baseUrl, apiKey, model };
}

/** 本次请求该用哪套 API：浏览器带的最优先，其次服务端存档，最后创作台那套 */
function resolveApi(raw) {
  return pickClientApi(raw) || (ai.activeApi ? ai.activeApi() : null) || studioRoutes.chatApi();
}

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
  const all = (res.data || []).slice().sort((a, b) => (a.sortNo || 0) - (b.sortNo || 0));
  // 本复刻版只做了「首页/推荐」信息流与「广场」两个栏目，
  // 车型 / 本地 / 资讯等由原 App 独立模块渲染的栏目直接不展示
  const KEEP_CODES = ['1001', 'LYNKCO_APP_1053'];
  const list = all.filter((t) => KEEP_CODES.includes(String(t.pageCode)));
  if (!list.length) {
    // 网关侧栏目代号变了时兜底：宁可多显示，也不能空着
    list.push(...all);
  }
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
  const b = ctx.body || {};
  const content = String(b.content || '').trim();
  if (!String(b.relaCode || '').trim()) return fail('缺少内容 id');
  if (!content) return fail('内容不能为空');
  if (content.length > 500) return fail('评论最多 500 字');

  const r = await postComment({
    token: ctx.token,
    user: null,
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
  const commentId = String(ctx.query.commentId || (ctx.body && ctx.body.commentId) || '').trim();
  if (!commentId) return fail('缺少评论 id');
  const typeCode = String(ctx.query.typeCode || 'content-comment');

  const res = await lynk.request({
    path: '/app/explore/home-page/v3/comment/delete',
    method: 'DELETE',
    params: { commentId, typeCode },
    token: ctx.token,
  });
  if (res && res.code === 'success' && res.data) return { ok: true };
  return fail((res && res.message) || '删除失败', { code: res && res.code });
}

/** POST /api/explore/thumb  { id, thumbed } */
async function thumb(ctx) {
  const b = ctx.body || {};
  const id = String(b.id || '').trim();
  if (!id) return fail('缺少内容 id');
  const res = await lynk.request({
    path: '/app/explore/home-page/article/operation/agree',
    method: 'POST',
    params: { itemId: id, type: 'ThumbCount', isForward: Boolean(b.thumbed) },
    token: ctx.token,
  });
  if (res && res.code === 'success') {
    articleCache.delete(id);
    return { ok: true };
  }
  return fail((res && res.message) || '操作失败', { code: res && res.code });
}

/* ------------------------------------------------------------------ */
/* 广场（复刻官方 lynkco3-cordova 应用 pages/square/index）            */
/* ------------------------------------------------------------------ */

/**
 * 官方广场动态项 → 统一卡片结构。
 * 广场列表里混着两类内容：
 * - article：图文文章（articleId / title / coverImage / summary），可进详情页
 * - dynamic：纯动态（dynamicId / content / dynamicAttachFileDtos 多图 / 话题标签）
 * 官方列表接口不带时间戳字段，所以卡片不放相对时间。
 */
function normSquareItem(it) {
  if (!it) return null;
  const isArticle = it.contentTypeCode === 'article';
  const files = Array.isArray(it.dynamicAttachFileDtos) ? it.dynamicAttachFileDtos : [];
  const images = files
    .filter((f) => f && f.fileUrl)
    .map((f) => ({ url: f.fileUrl, width: Number(f.width || 0), height: Number(f.height || 0), type: f.type || '' }));

  let tags = [];
  if (typeof it.topicTagContents === 'string' && it.topicTagContents) {
    try {
      const parsed = JSON.parse(it.topicTagContents);
      if (Array.isArray(parsed)) tags = parsed.map(String).filter(Boolean);
    } catch (_) {
      /* 容错：标签解析失败不影响主列表 */
    }
  }

  return {
    id: String(it.articleId || it.dynamicId || ''),
    type: isArticle ? 'article' : 'dynamic',
    title: it.title || '',
    desc: (isArticle ? it.summary : it.content) || '',
    coverUrl: it.coverImage || (images[0] && images[0].url) || '',
    images: images.slice(0, 3),
    imageCount: images.length,
    tags,
    author: it.creatorName || '领克用户',
    authorId: String(it.creator || ''),
    avatarUrl: it.creatorAvatar || '',
    communityIdentify: Array.isArray(it.communityIdentify) ? it.communityIdentify : [],
    likeCount: Number(it.likeCount || 0),
    commentCount: Number(it.commentCnt || 0),
    liked: Boolean(it.isLiked),
    contentType: it.contentType || '',
    // 动态详情接口需要这个来源类型编码（如 lynkco-dtgc-001）
    typeCode: it.typeCode || '',
  };
}

/**
 * GET /api/explore/square?sort=hot|new&pageNo=1
 * 官方接口：POST /app/explore/home-page/square/index2
 *   body: { refreshType: 'OPEN'|'REFRESH'|'MORE', dynamicSort: 'hot'|'new', pageNo }
 * sort 默认 'hot'（与官方一致，官方首屏 navsIndex=0 即热门）；无 total 字段，空列表即到底。
 */
async function square(ctx) {
  const sort = ctx.query.sort === 'new' ? 'new' : 'hot';
  const pageNo = Math.max(1, Number(ctx.query.pageNo) || 1);
  const refreshType = pageNo === 1 ? 'OPEN' : 'MORE';

  const res = await lynk.request({
    path: '/app/explore/home-page/square/index2',
    method: 'POST',
    body: { refreshType, dynamicSort: sort, pageNo },
    token: ctx.token,
  });
  if (!res || res.code !== 'success') {
    return fail((res && res.message) || '广场加载失败', { code: res && res.code });
  }

  const d = res.data || {};
  const list = (d.userByteDynamicsResponseDTOS || []).map(normSquareItem).filter(Boolean);

  return {
    ok: true,
    sort,
    pageNo,
    hasMore: list.length > 0,
    topics: (d.recommendedTopics || []).map((t) => ({
      id: String(t.id || ''),
      content: t.content || '',
      hotCount: Number(t.hotCount || 0),
      coverUrl: t.backGroundUrl || '',
    })),
    list,
  };
}

/** GET /api/explore/square/follow?pageNo=1  广场「关注」流 */
async function squareFollow(ctx) {
  const pageNo = Math.max(1, Number(ctx.query.pageNo) || 1);
  const refreshType = pageNo === 1 ? 'OPEN' : 'MORE';

  const res = await lynk.request({
    path: '/app/explore/home-page/square/follow',
    method: 'POST',
    body: { refreshType, pageNo },
    token: ctx.token,
  });
  if (!res || res.code !== 'success') {
    return fail((res && res.message) || '关注流加载失败', { code: res && res.code });
  }
  const d = res.data || {};
  const list = ((d.userByteDynamicsResponseDTOS || d.followDynamics || [])).map(normSquareItem).filter(Boolean);
  return { ok: true, pageNo, hasMore: list.length > 0, list };
}

/* ------------------------------------------------------------------ */
/* 动态详情页（复刻官方 exploration/dynamic/page-dynamic）              */
/* ------------------------------------------------------------------ */

/**
 * GET /api/explore/dynamic?id=&typeCode=
 * 官方接口：GET /app/explore/point/dynamics/query/{dynamicId}?typeCode={typeCode}
 * typeCode 是来源类型编码（如 lynkco-dtgc-001），来自广场列表项，缺了会被拒。
 */
async function dynamicDetail(ctx) {
  const id = String(ctx.query.id || '').trim();
  const typeCode = String(ctx.query.typeCode || '').trim();
  if (!id) return fail('缺少动态 id');
  if (!typeCode) return fail('缺少来源类型编码');

  const res = await lynk.request({
    path: '/app/explore/point/dynamics/query/' + encodeURIComponent(id),
    params: { typeCode },
    token: ctx.token,
  });
  if (!res || res.code !== 'success') {
    return fail((res && res.message) || '动态不存在或已删除', { code: res && res.code });
  }

  const d = res.data || {};
  const info = d.data || {};
  const stat = info.userOperateStatisticInfo || {};
  const files = Array.isArray(info.dynamicAttachFileDtos) ? info.dynamicAttachFileDtos : [];

  let tags = [];
  if (typeof info.topicTagContents === 'string' && info.topicTagContents) {
    try {
      const parsed = JSON.parse(info.topicTagContents);
      if (Array.isArray(parsed)) tags = parsed.map(String).filter(Boolean);
    } catch (_) {
      /* 忽略 */
    }
  }

  return {
    ok: true,
    dynamic: {
      id: String(info.dynamicId || id),
      typeCode: info.typeCode || typeCode,
      commentTypeCode: info.commentTypeCode || 'lynkco-dtgcpl-001',
      content: info.content || '',
      images: files
        .filter((f) => f && f.fileUrl)
        .map((f) => ({ url: f.fileUrl, width: Number(f.width || 0), height: Number(f.height || 0), type: f.type || '' })),
      videos: files.filter((f) => f && f.type === 'video').map((f) => f.fileUrl),
      tags,
      author: info.creatorName || '领克用户',
      authorId: String(info.creator || ''),
      avatarUrl: info.avatarUrl || '',
      medalUrl: info.medalUrl || '',
      communityIdentify: Array.isArray(info.communityIdentify) ? info.communityIdentify : [],
      officialIdentify: info.officialIdentify || '',
      vehicleIdentifyUrl: info.vehicleIdentifyUrl || '',
      createdOn: info.createdOn || '',
      timeDifference: info.timeDifference || '',
      commentCount: Number(info.commentCnt || 0),
      likeCount: Number((stat.agree && stat.agree.count) || 0),
      liked: Boolean(info.userOperateInfo && info.userOperateInfo.agree && info.userOperateInfo.agree.flag),
      myselfFlag: Boolean(info.myselfFlag),
      additionalRelaCode: info.additionalRelaCode || '',
    },
  };
}

/** 动态评论统一走 pageType=3 的 point 评论接口 */
const DYNAMIC_COMMENT_PARAMS = { pageType: 3 };

/** GET /api/explore/dynamic/comments?relaCode=&typeCode=&pageNo=&pageSize= */
async function dynamicComments(ctx) {
  const relaCode = String(ctx.query.relaCode || '').trim();
  const typeCode = String(ctx.query.typeCode || '').trim();
  if (!relaCode || !typeCode) return fail('缺少动态 id 或来源类型编码');
  const pageNo = Math.max(1, Number(ctx.query.pageNo) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(ctx.query.pageSize) || 10));
  const me = meFromUser(ctx.session && ctx.session.user);

  const params = Object.assign(
    { typeCode, relaCode, pageNo, pageSize },
    DYNAMIC_COMMENT_PARAMS
  );
  if (ctx.query.additionalRelaCode) params.additionalRelaCode = ctx.query.additionalRelaCode;

  const res = await lynk.request({
    path: '/app/explore/point/comments/all/query',
    params,
    token: ctx.token,
  });
  if (!res || res.code !== 'success') {
    return fail((res && res.message) || '评论加载失败', { code: res && res.code });
  }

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

/**
 * POST /api/explore/dynamic/comment  { relaCode, typeCode, content, displayParentId?, logicalParentId?, targetCreatedOn? }
 * 官方接口：POST /app/explore/point/comment/create?pageType=3&relaTypeCode={typeCode}&...
 * 风控（盾山）参数与文章评论同一套，但 commentTopicType 动态固定为 2。
 */
async function createDynamicComment(ctx) {
  const b = ctx.body || {};
  const relaCode = String(b.relaCode || '').trim();
  const typeCode = String(b.typeCode || '').trim();
  const content = String(b.content || '').trim();
  if (!relaCode) return fail('缺少动态 id');
  if (!typeCode) return fail('缺少来源类型编码');
  if (!content) return fail('内容不能为空');
  if (content.length > 500) return fail('评论最多 500 字');

  const displayParentId = String(b.displayParentId || 0);
  const logicalParentId = String(b.logicalParentId || 0);

  // 动态的创建时间（毫秒时间戳字符串）
  const dynTime = fmtTime(Number(b.dynamicCreatedOn) || Date.now());
  let targetTime = dynTime;
  if (displayParentId !== '0' && b.targetCreatedOn) {
    targetTime = fmtTime(Number(b.targetCreatedOn));
  }

  const riskInfo = {
    commentTopicType: 2, // dynamic
    commentTopicID: relaCode,
    commentTopicTime: dynTime,
    commentTargetType: displayParentId !== '0' ? 4 : 5,
    commentTargetID: logicalParentId !== '0' ? logicalParentId : relaCode,
    commentTargetTime: targetTime,
    openTimeStamp: fmtTime(Date.now()),
  };

  const params = {
    displayParentId,
    isPublishLocation: false,
    logicalParentId,
    relaCode,
    relaTypeCode: typeCode,
    pageType: 3,
  };
  if (b.additionalRelaCode) params.additionalRelaCode = String(b.additionalRelaCode);

  const res = await lynk.request({
    path: '/app/explore/point/comment/create',
    method: 'POST',
    params,
    body: { content, skipDunshanFlag: 0 },
    token: ctx.token,
    headers: {
      use_security: 'true',
      risk_type: '2',
      risk_request_info: JSON.stringify(riskInfo),
    },
  });

  if (res && res.code === 'success') {
    return {
      ok: true,
      comment: normComment(
        Object.assign({ content, createdOn: String(Date.now()) }, res.data || {}),
        meFromUser(null)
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

/* ------------------------------------------------------------------ */
/* 话题（复刻官方 exploration/talk/page-talk-list 与 talk/index）        */
/* ------------------------------------------------------------------ */

/**
 * 发布动态的「广场」归属常量。
 * 官方 vendor 配置：dtgcDynamic: { activityId: 'DTGC001' }，
 * 从话题页 / 广场发布普通动态时 relaCode=DTGC001、relaTypeCode=dtgcDynamic。
 */
const DTGC_ACTIVITY_ID = 'DTGC001';

function normTopic(t) {
  if (!t) return null;
  return {
    id: String(t.id || ''),
    name: t.content || '',
    coverUrl: t.backGroundUrl || '',
    hotCount: Number(t.hotCount || 0),
    hotCountToday: Number(t.hotCountToday || 0),
    marshalName: t.marshalName || '',
    marshalAvatar: t.marshalAvtar || '',
    remark: t.remark || '',
    eventGuidelines: t.eventGuidelines || '',
    // attribute=1 为广场通用话题（可直接带话题发广场动态）；其余归属圈子/领地
    attribute: Number(t.attribute || 0),
    ascription: String(t.ascription || ''),
    ascriptionType: t.ascriptionType == null ? '' : String(t.ascriptionType),
  };
}

/** GET /api/explore/topics/hot  官方：GET /app/topic/together/hot */
async function topicsHot(ctx) {
  const res = await lynk.request({ path: '/app/topic/together/hot', token: ctx.token });
  if (!res || res.code !== 'success') {
    return fail((res && res.message) || '热门话题加载失败', { code: res && res.code });
  }
  return { ok: true, list: (res.data || []).map(normTopic).filter(Boolean) };
}

/**
 * GET /api/explore/topics?pageNo=&pageSize=&keyword=
 * 官方：GET /app/topic/together/list（话题榜，支持关键词搜索、分页）
 */
async function topics(ctx) {
  const pageNo = Math.max(1, Number(ctx.query.pageNo) || 1);
  const pageSize = Math.min(30, Math.max(1, Number(ctx.query.pageSize) || 10));
  const keyword = String(ctx.query.keyword || '').trim();

  const res = await lynk.request({
    path: '/app/topic/together/list',
    params: { pageNo, pageSize, keyword },
    token: ctx.token,
  });
  if (!res || res.code !== 'success') {
    return fail((res && res.message) || '话题列表加载失败', { code: res && res.code });
  }
  const d = res.data || {};
  const total = Number(d.total || 0);
  return {
    ok: true,
    total,
    pageNo,
    pageSize,
    hasMore: total > pageNo * pageSize,
    list: (d.data || []).map(normTopic).filter(Boolean),
  };
}

/**
 * GET /api/explore/topic?id=&sort=Hot|New&pageNo=&pageSize=
 * 官方：GET /app/topic/together/dynamic/list?topicId=&sortEnum=&pageNo=&pageSize=
 * data 返回 { topicData, dynamicData }；dynamicData 是数组（同广场动态结构）。
 */
async function topicDetail(ctx) {
  const id = String(ctx.query.id || '').trim();
  if (!id) return fail('缺少话题 id');
  const sort = ctx.query.sort === 'New' ? 'New' : 'Hot';
  const pageNo = Math.max(1, Number(ctx.query.pageNo) || 1);
  const pageSize = Math.min(30, Math.max(1, Number(ctx.query.pageSize) || 10));

  const res = await lynk.request({
    path: '/app/topic/together/dynamic/list',
    params: { topicId: id, sortEnum: sort, pageNo, pageSize },
    token: ctx.token,
  });
  if (!res || res.code !== 'success') {
    return fail((res && res.message) || '话题不存在或加载失败', { code: res && res.code });
  }
  const d = res.data || {};
  // dynamicData 有两种形态：单页少量时是数组，分页时是 { data, empty, total }
  const dd = d.dynamicData;
  const rawList = Array.isArray(dd) ? dd : ((dd && dd.data) || []);
  const total = Array.isArray(dd) ? rawList.length : Number((dd && dd.total) || 0);
  return {
    ok: true,
    topic: normTopic(d.topicData),
    pageNo,
    hasMore: total > pageNo * pageSize,
    list: rawList.map(normSquareItem).filter(Boolean),
  };
}

/* ------------------------------------------------------------------ */
/* AI 生成参与话题文案                                                   */
/* ------------------------------------------------------------------ */

/**
 * 去掉文案里的「话题标签」和「@提及」，只保留纯文案正文。
 * 生成结果、参考动态、以及前端复制都会用到，确保输出和复制都不带 #话题# / @某人。
 */
function stripDecorations(text) {
  return String(text || '')
    // 成对的话题标签 #xxx#（含中间空白），整个移除
    .replace(/#([^#\r\n]{1,40})#/g, '')
    // 落单的话题标签 #xxx（行首/空白后到空白或结尾）
    .replace(/(^|\s)#[\w\u4e00-\u9fa5·\-]{1,30}(?=\s|$)/g, '$1')
    // @ 提及：@后面跟昵称（中文/字母/数字/下划线/点），到空白或标点为止
    .replace(/@[\w\u4e00-\u9fa5·.\-]{1,30}/g, '')
    // 收尾：压缩多余空格 / 空行
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * POST /api/explore/topic-compose  body: { topicId, name?, hint? }
 * 拉话题介绍（remark/eventGuidelines）+ 话题下热门动态做参考，交给 AI 生成一条
 * 符合话题要求、并参考用户「导向文案」的动态文案。返回纯文案（不带话题标签和 @ 提及）。
 */
async function topicCompose(ctx) {
  const b = ctx.body || {};
  const topicId = String(b.topicId || '').trim();
  const nameHint = String(b.name || '').trim();
  const guidance = String(b.hint || '').trim().slice(0, 1000);
  if (!topicId && !nameHint) return fail('请先选择一个话题');

  let topic = null;
  const refs = [];
  if (topicId) {
    // 话题详情 + 热门动态（一条接口全拿到），拉 8 条做参考
    const res = await lynk.request({
      path: '/app/topic/together/dynamic/list',
      params: { topicId, sortEnum: 'Hot', pageNo: 1, pageSize: 8 },
      token: ctx.token,
    });
    if (res && res.code === 'success') {
      topic = normTopic((res.data || {}).topicData);
      const dd = (res.data || {}).dynamicData;
      const rawList = Array.isArray(dd) ? dd : ((dd && dd.data) || []);
      for (const it of rawList) {
        const n = normSquareItem(it);
        if (n && n.desc) refs.push(n.desc);
        if (refs.length >= 4) break;
      }
    }
  }

  const name = (topic && topic.name) || nameHint;
  if (!name) return fail('话题信息获取失败，请重试');

  const requirements = []
    .concat(topic && topic.remark ? [topic.remark] : [])
    .concat(topic && topic.eventGuidelines ? [topic.eventGuidelines] : [])
    .join('\n')
    .slice(0, 1200);

  // 有些话题规则会写「AI 创作判为参与失败」——照实提醒用户，但文案照常生成
  const aiForbidden = /AI|人工智能|机器人|机生成|自动生成/i.test(requirements);

  const refText = refs.length
    ? refs
        .map((s, i) => (i + 1) + '. ' + stripDecorations(String(s).replace(/\s+/g, ' ').slice(0, 120)))
        .filter(Boolean)
        .join('\n')
    : '（暂时拿不到参考动态，按话题名自由发挥）';

  // 用首页「API 配置」里那套（随请求带上来），没带才用服务端存档
  const apiOpts = resolveApi(b.api);

  const system =
    '你是领克（Lynk & Co）车主社区里的真实车主，经常在社区发动态。' +
    '你写的东西要像真人随手发的：口语化、有具体场景或细节、带点情绪，' +
    '绝不要广告腔、AI 腔、排比句和客套话。' +
    '你只输出一条纯文案正文，绝不输出话题标签、@提及、引号或任何解释说明。';

  const user =
    '我要参与话题「' + name + '」，帮我写一条动态文案。\n\n' +
    (requirements ? '话题要求（只用来把握内容方向，不要把规则复述进文案）：\n' + requirements + '\n\n' : '') +
    (guidance ? '我给的导向文案（务必围绕它来写，把它当成这条动态的核心内容）：\n' + guidance + '\n\n' : '') +
    '话题里的热门动态（只学它们的口吻和选材角度，不要照抄，也不要照搬其中的话题标签和 @ 提及）：\n' +
    refText +
    '\n\n' +
    '要求：\n' +
    '- 60~140 字，第一人称，像发朋友圈一样自然\n' +
    '- 抓 1~2 个具体细节（场景/路线/配置/天气/情绪），不要空泛\n' +
    '- 只输出文案正文本身：不要任何 #话题标签#，不要 @ 任何人，不要标题、引号、列表或写作建议\n' +
    '- 话题要求里可能有活动规则说明，参考它把握内容方向，但你必须输出一条完整的动态文案本身；' +
    '不要输出写作建议、规则复述或任何说明\n' +
    '- 只输出文案，不要引号';

  try {
    const raw = await ai.chat(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      Object.assign({ maxTokens: 500 }, apiOpts ? { api: apiOpts } : {})
    );
    // 兜底清理：即便模型偶尔带出话题标签 / @ 提及，也在这里剥掉，只留纯文案
    const content = stripDecorations(raw);
    if (!content) return fail('AI 没有返回内容，请重试');
    return {
      ok: true,
      content,
      topicName: name,
      notice: aiForbidden ? '注意：该话题规则提到「AI 创作判为参与失败」，以下文案仅供参考，建议用自己的话改写后再发布' : '',
    };
  } catch (err) {
    return fail(err.message || 'AI 生成失败', { code: err.code || 'ai.compose' });
  }
}

/* ------------------------------------------------------------------ */
/* AI 生成「文章」（标题 + 摘要 + 正文），供用户复制到领克 App 投稿        */
/* ------------------------------------------------------------------ */

/**
 * 领克社区文章的范式（取自真实文章样本分析，见 2032358632007651328）：
 * - 标题：6~12 字文艺短句，有意境，如「在旷野，与风并肩」
 * - 摘要：一句场景化概括，10~20 字，如「把城市的喧嚣丢在身后，一头扎进西北的辽阔」
 * - 正文：3~6 段，每段配 1 张图；第一人称、口语化、抓具体场景与感官细节
 *         （路况/车色/天气/声音/情绪），段落间留空方便插图；结尾一句升华，可带 1 个 emoji
 * - 标签：车型 / 栏目 / 场景，如「领克07」「驾旅记」
 */
const ARTICLE_STYLE_RULE =
  '你写的是领克车主社区「领地」里的图文文章，风格范式如下，务必遵守：\n' +
  '1. 标题：6~12 字的文艺短句，简短有意境，不要问句、不要标题党，例如「在旷野，与风并肩」。\n' +
  '2. 摘要：一句话场景化概括，10~20 字，读起来像正文的引子，不要复述标题。\n' +
  '3. 正文：3~6 段，每段 40~120 字；第一人称、口语化、真诚，不要广告腔和 AI 腔；' +
  '每段抓 1~2 个具体细节（地点、路况、车色、天气、声音、某个瞬间、情绪），' +
  '多写画面和感官，少写空泛形容词；段落之间空一行，每段之后适合配一张图；' +
  '结尾用一两句自然升华，可带 1 个 emoji，但不要网络梗、不要用排比句。\n' +
  '4. 标签：给 1~3 个贴合内容的标签，如车型（领克07/领克08/领克Z10）、栏目（驾旅记/用车日常）、场景（露营/自驾）。';

/** 从 AI 输出里稳健解析出 JSON（兼容 ```json 代码块 / 前后夹带文字） */
function parseJsonLoose(text) {
  if (!text) return null;
  const s = String(text).trim();
  const tryParse = (x) => {
    try {
      return JSON.parse(x);
    } catch (_) {
      return null;
    }
  };
  const direct = tryParse(s);
  if (direct) return direct;
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const v = tryParse(fenced[1].trim());
    if (v) return v;
  }
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const v = tryParse(s.slice(first, last + 1));
    if (v) return v;
  }
  return null;
}

/**
 * POST /api/explore/article-compose
 * body: { subject, hint?, refId?, tone? }
 * 依据领克文章范式生成 { title, digest, body, tags }，用户复制到领克 App 逐段粘贴、自行配图发布。
 * refId 可选：传一篇领克文章 id，会拉它的正文作为口吻/选材参考（不照抄）。
 */
async function articleCompose(ctx) {
  const b = ctx.body || {};
  const subject = String(b.subject || '').trim();
  const hint = String(b.hint || '').trim().slice(0, 400);
  const tone = String(b.tone || '').trim().slice(0, 40);
  const refId = String(b.refId || '').trim();
  if (!subject) return fail('请先写下你想写的主题');
  if (subject.length > 80) return fail('主题请控制在 80 字以内');

  // 有参考文章就拉它的正文做风格采样（失败不影响生成）
  let refText = '';
  if (refId) {
    try {
      const data = await getArticle(refId, ctx.token);
      if (data) {
        const text = htmlToText(data.detail || '');
        refText = String(text)
          .replace(/\s+/g, ' ')
          .slice(0, 700);
      }
    } catch (_) {
      /* 参考文章拉取失败时按范式自由发挥 */
    }
  }

  const system =
    '你是开了多年领克的资深车主，在领克车主社区「领地」发图文文章，' +
    '文字真诚、有画面感，常被官方推荐。你只输出成品文章，不解释、不写写作建议。\n\n' +
    ARTICLE_STYLE_RULE;

  let user =
    '请以这个主题写一篇领克社区文章：' + subject + '\n';
  if (hint) user += '\n补充说明（务必纳入）：' + hint + '\n';
  if (tone) user += '\n语气倾向：' + tone + '\n';
  if (refText) {
    user +=
      '\n下面是一篇领克社区的真实文章，学习它的口吻和选材角度，但不要照抄、不要雷同：\n' +
      refText +
      '\n';
  }
  user +=
    '\n严格只输出一个 JSON 对象，不要任何多余文字，字段如下：\n' +
    '{"title":"标题","digest":"摘要10~20字","body":"正文，段落之间用两个换行符分隔","tags":["标签1","标签2"]}\n' +
    '注意 body 里只放正文文字，不要写 [图片] 之类的占位符——用户会自己配图。';

  // 优先用用户在「API 配置」里保存的那套（随请求带上来）
  let apiOpts = resolveApi(b.api);

  try {
    const raw = await ai.chat(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      Object.assign({ maxTokens: 1200 }, apiOpts ? { api: apiOpts } : {})
    );
    if (!raw) return fail('AI 没有返回内容，请重试');

    const j = parseJsonLoose(raw);
    if (!j || typeof j !== 'object') {
      // 兜底：模型没按 JSON 输出时，把原文当正文返回，让前端仍可用
      return {
        ok: true,
        title: '',
        digest: '',
        body: String(raw).trim(),
        tags: [],
        notice: 'AI 这次没有按结构返回，已把原文放进正文，可手动拆分标题和摘要',
      };
    }

    const title = String(j.title || '').trim().replace(/^["'「]|["'」]$/g, '').slice(0, 40);
    const digest = String(j.digest || j.summary || j.desc || '').trim().replace(/^["'「]|["'」]$/g, '').slice(0, 30);
    let body = j.body != null ? j.body : j.content != null ? j.content : '';
    if (Array.isArray(body)) body = body.join('\n\n');
    body = String(body).trim();
    // 去掉模型偶尔塞进正文的配图占位符
    body = body.replace(/^\s*\[图片\]\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    const tags = Array.isArray(j.tags)
      ? j.tags.map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean).slice(0, 3)
      : [];

    if (!body) return fail('AI 生成的正文为空，请重试');
    return { ok: true, title, digest, body, tags };
  } catch (err) {
    return fail(err.message || 'AI 生成失败', { code: err.code || 'ai.article' });
  }
}

/* ------------------------------------------------------------------ */
/* 发布动态（复刻官方 activity/publishStatus/page-publishStatus）        */
/* ------------------------------------------------------------------ */

const PUBLISH_ERROR_MAP = {
  'article.dunshan.validate': '官方要求人机验证，本次发布未成功，请稍后重试',
  'article.dunshan.reject': '操作过快，请一小时之后再试',
  'geely.contentsecurity.text.error': '内容未通过官方社区安全检查，请修改文案后重试',
  'geely.contentsecurity.image.error': '图片未通过官方社区安全检查，请更换图片后重试',
};

/**
 * POST /api/explore/publish
 * body: { content, topics:[{id,name}], images:[url], certifyId?, challenge? }
 * 官方：POST /app/explore/home-page/dynamics/create?relaCode=DTGC001&relaTypeCode=dtgcDynamic
 *   body: { content, dynamicAttachFileDto, atUserList, interactContent,
 *           topicTagContents, topicTags, skipDunshanFlag }
 */
async function publish(ctx) {
  const b = ctx.body || {};
  const content = String(b.content || '').trim();
  if (!content) return fail('请填写动态内容');

  const topicsIn = Array.isArray(b.topics) ? b.topics : [];
  for (const t of topicsIn) {
    if (!t || !String(t.id || '').trim() || !String(t.name || '').trim()) {
      return fail('话题参数不完整');
    }
  }
  const images = (Array.isArray(b.images) ? b.images : [])
    .map((u) => String(u || '').trim())
    .filter((u) => /^https?:\/\//i.test(u))
    .slice(0, 9);

  const params = { relaCode: DTGC_ACTIVITY_ID, relaTypeCode: 'dtgcDynamic' };
  const body = {
    content,
    dynamicAttachFileDto: images.map((u, i) => ({
      fileId: String(i),
      fileUrl: u,
      name: 'string',
      size: 0,
      type: 'picture',
      width: null,
      height: null,
    })),
    atUserList: [],
    // 关键：interactContent 必须是字符串（@ 富文本序列化结果），
    // 传数组官方服务端会异常返回 code=fail「网络开小差」
    interactContent: '',
    topicTagContents: topicsIn.map((t) => String(t.name)),
    topicTags: topicsIn.map((t) => String(t.id)),
    // 盾山人机验证：滑块通过后置 1 重发（与官方 handlePublish 一致）
    skipDunshanFlag: b.skipDunshan ? 1 : 0,
  };

  const res = await lynk.request({
    path: '/app/explore/home-page/dynamics/create',
    method: 'POST',
    params,
    body,
    token: ctx.token,
    headers: Object.assign(
      { use_security: 'true' },
      b.certifyId ? { certifyId: String(b.certifyId) } : {},
      b.challenge ? { challenge: String(b.challenge) } : {}
    ),
  });

  if (res && res.code === 'success') {
    const d = res.data || {};
    return {
      ok: true,
      dynamicId: String(d.dynamicId || d.id || ''),
      typeCode: d.typeCode || 'lynkco-dtgc-001',
    };
  }
  const code = (res && res.code) || '';
  return fail(PUBLISH_ERROR_MAP[code] || (res && (res.message || res.msg)) || '发布失败', {
    code: code || 'publish.failed',
  });
}

/* ------------------------------------------------------------------ */
/* 图片上传（官方发布页走 OSS STS 直传）                                 */
/* ------------------------------------------------------------------ */

const OSS_BUCKET = 'lynk-capp-prod';
const OSS_ENDPOINT = 'https://lynk-capp-prod.oss-cn-hangzhou.aliyuncs.com';
const OSS_DIR = 'lynkcoapp-production/marketing-lingdi-partners';
const OSS_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
};

function ossGuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * 用官方下发的 STS 临时凭证直传 OSS（OSS Header 签名 v1）。
 * 官方发布页同款路径：lynkcoapp-production/marketing-lingdi-partners/<guid>.<ext>
 */
async function ossUpload(buffer, ext) {
  const r = await lynk.request({ path: '/app/v1/oss/security/token' });
  if (!r || r.code !== 'success' || !r.data) {
    throw new Error((r && r.message) || '获取上传凭证失败');
  }
  const sts = r.data;
  const key = OSS_DIR + '/' + ossGuid() + '.' + ext;
  const contentType = OSS_MIME[ext] || 'application/octet-stream';
  const date = new Date().toUTCString();

  const stringToSign = [
    'PUT',
    '', // Content-MD5
    contentType,
    date,
    'x-oss-security-token:' + sts.securityToken,
    '/' + OSS_BUCKET + '/' + key,
  ].join('\n');
  const signature = crypto
    .createHmac('sha1', sts.accessKeySecret)
    .update(stringToSign, 'utf8')
    .digest('base64');

  const res = await fetch(OSS_ENDPOINT + '/' + key, {
    method: 'PUT',
    headers: {
      Date: date,
      'Content-Type': contentType,
      'x-oss-security-token': sts.securityToken,
      Authorization: 'OSS ' + sts.accessKeyId + ':' + signature,
    },
    body: buffer,
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error('图片上传失败（OSS HTTP ' + res.status + '）' + (t ? '：' + t.slice(0, 120) : ''));
  }
  return OSS_ENDPOINT + '/' + key;
}

/**
 * POST /api/explore/upload
 * body: { name: 'a.jpg', data: '<base64 或 dataURL>' }（≤ 8MB）
 * 返回 { ok, url }，url 直接可用于 dynamics/create 的图片列表。
 */
async function uploadImage(ctx) {
  const b = ctx.body || {};
  let data = String(b.data || '');
  if (!data) return fail('缺少图片数据');

  const dataUrl = data.match(/^data:([^;]+);base64,(.*)$/);
  let mime = '';
  if (dataUrl) {
    mime = dataUrl[1];
    data = dataUrl[2];
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(data)) return fail('图片数据格式不正确');
  const buffer = Buffer.from(data, 'base64');
  if (!buffer.length) return fail('图片内容为空');
  if (buffer.length > 8 * 1024 * 1024) return fail('图片不能超过 8MB');

  const name = String(b.name || '');
  let ext = (name.split('.').pop() || '').toLowerCase();
  if (!OSS_MIME[ext]) {
    // 扩展名不可靠时按 MIME 推断
    const byMime = Object.entries(OSS_MIME).find(([, m]) => m === mime);
    ext = byMime ? byMime[0] : 'jpg';
  }

  try {
    const url = await ossUpload(buffer, ext);
    return { ok: true, url };
  } catch (err) {
    return fail(err.message || '图片上传失败', { code: 'upload.failed' });
  }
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
  square,
  squareFollow,
  topicsHot,
  topics,
  topicDetail,
  topicCompose,
  articleCompose,
  publish,
  uploadImage,
  dynamicDetail,
  dynamicComments,
  createDynamicComment,
  // 供自动评论复用
  getArticle,
  postComment,
  findMyComment,
  htmlToText,
  extractImages,
  sanitizeHtml,
};
