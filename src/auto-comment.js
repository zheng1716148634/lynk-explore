'use strict';

/**
 * 自动评论引擎
 *
 * 流程：翻列表 → 逐篇取详情（正文 + 图片）→ 交给 AI 生成一条像真人的评论 →
 * 发出去 → 随机间隔后再处理下一篇 → 列表翻完继续下一页，直到达到本轮上限或被停止。
 *
 * 所有"像人"的细节都在这里：
 *   - 间隔随机（默认 25~75 秒）
 *   - 跳过已评论过的文章：本地记录 + 发评论前再查一遍该篇下有没有本账号的留言
 *   - 生成结果做去重、去模板句、长度裁剪
 *   - 遇到风控/掉登录立刻停机，不硬刚
 */

const fs = require('fs');
const path = require('path');

const lynk = require('./lynk-client');
const ai = require('./ai');
const cfg = require('./config');
const explore = require('./routes/explore');

const DATA_DIR = cfg.DATA_DIR;
const STATE_FILE = path.join(DATA_DIR, 'auto-state.json');
const LOG_LIMIT = 200;

const BANNED_PATTERNS = [
  /作为(一个)?(AI|人工智能|语言模型)/i,
  /总的来说/,
  /值得一提的是/,
  /不得不说/,
  /^这篇文章/,
  /^楼主/,
  /希望对你有帮助/,
  /以上就是/,
  /感谢分享[，,。!！]?$/,
  /^太棒了/,
  /^绝了/,
  /^学习了/,
  // 点评「写作」本身的口吻——用户明确不想看到这类文案
  /写得(真|太|很|特别|非常|挺|也)?(好|棒|不错|到位|细致|用心|生动)/,
  /(这段|这一段|文中|正文里|全文)(话)?(写|描述|讲|说|提)/,
  /(表达|文笔|措辞|条理|排版|结构|逻辑)(很|挺|非常|特别|清晰|流畅|不错)?/,
  /(文章|正文|全文|内容)(很|挺|非常|特别)?(丰富|充实|完整|精彩|干货)/,
  /(总结|概括|提炼)(得|一下|到)/,
];

const state = {
  running: false,
  stopFlag: false,
  startedAt: 0,
  endedAt: 0,
  reason: '',
  stats: { sent: 0, generated: 0, failed: 0, skipped: 0, aiCalls: 0 },
  current: null,
  logs: [],
  lastComment: null,
};

/* ------------------------------------------------------------------ */
/* 日志 / 状态                                                          */
/* ------------------------------------------------------------------ */

function log(level, msg, extra) {
  const item = {
    t: Date.now(),
    level: level || 'info',
    msg: String(msg || ''),
  };
  if (extra) item.extra = extra;
  state.logs.push(item);
  if (state.logs.length > LOG_LIMIT) state.logs.splice(0, state.logs.length - LOG_LIMIT);
  const tag = level === 'error' ? '[x]' : level === 'warn' ? '[!]' : '[·]';
  console.log(tag, msg);
}

function snapshot() {
  return {
    running: state.running,
    startedAt: state.startedAt,
    endedAt: state.endedAt,
    reason: state.reason,
    stats: Object.assign({}, state.stats),
    current: state.current,
    lastComment: state.lastComment,
    logs: state.logs.slice(-100),
  };
}

/* ------------------------------------------------------------------ */
/* 已评论记录                                                           */
/* ------------------------------------------------------------------ */

let store = null;

function loadStore() {
  if (store) return store;
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {};
  } catch (_) {}
  store = {
    commented: raw.commented && typeof raw.commented === 'object' ? raw.commented : {},
    // 评论里认领「本账号」用的 creator id（和会话 user.id 不是同一套，发成功一次就学会）
    myIds: Array.isArray(raw.myIds) ? raw.myIds.filter(Boolean).map(String) : [],
  };
  return store;
}

function saveStore() {
  if (!store) return;
  const ids = Object.keys(store.commented);
  if (ids.length > 3000) {
    ids
      .sort((a, b) => (store.commented[a].at || 0) - (store.commented[b].at || 0))
      .slice(0, ids.length - 3000)
      .forEach((id) => delete store.commented[id]);
  }
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (e) {
    log('warn', '保存评论记录失败：' + e.message);
  }
}

function commentedCount() {
  return Object.keys(loadStore().commented).length;
}

function resetStore() {
  store = { commented: {} };
  saveStore();
}

function recentComments(limit) {
  const s = loadStore();
  return Object.keys(s.commented)
    .map((id) => s.commented[id])
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, limit || 30)
    .map((x) => x.content || '')
    .filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* 文本处理                                                             */
/* ------------------------------------------------------------------ */

function randomInt(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1));
}

function wait(ms) {
  return new Promise((resolve) => {
    const end = Date.now() + ms;
    const tick = () => {
      if (state.stopFlag || Date.now() >= end) return resolve();
      setTimeout(tick, Math.min(400, Math.max(50, end - Date.now())));
    };
    tick();
  });
}

const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F02F}\u{2600}-\u{27BF}\u{FE0F}\u{1F1E6}-\u{1F1FF}]/gu;

function sanitizeComment(raw, cfg) {
  let s = String(raw || '').trim();

  // 去掉模型可能带的包装
  s = s.replace(/^```[\s\S]*?\n/, '').replace(/```$/,'');
  s = s.replace(/^(评论|留言|回复|答复)\s*[:：]\s*/, '');
  s = s.replace(/^\s*["'“”「」『』]+|["'“”「」『』]+\s*$/g, '');
  // 去掉话题标签与 @
  s = s.replace(/#[^#\s]{1,20}#/g, '');
  s = s.replace(/@[\w\u4e00-\u9fa5-]{1,20}/g, '');
  s = s.replace(/\*\*/g, '').replace(/^[-*•]\s+/, '');

  // 合并换行
  s = s.replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  s = s.replace(/[，,]{2,}/g, '，').replace(/[。.!！?？]{2,}/g, '。');

  if (!cfg.emoji) s = s.replace(EMOJI_RE, '');
  // 最多保留 1 个 emoji
  const emojis = s.match(EMOJI_RE);
  if (emojis && emojis.length > 1) {
    let kept = 0;
    s = s.replace(EMOJI_RE, (m) => (kept++ === 0 ? m : ''));
  }

  s = s.replace(/\s{2,}/g, ' ').trim();

  // 超长按标点截断
  if (s.length > cfg.maxLen) {
    const cut = s.slice(0, cfg.maxLen);
    const idx = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('，'));
    s = idx > cfg.minLen ? cut.slice(0, idx + 1) : cut;
    s = s.replace(/[，,、]$/, '。');
  }

  return s.trim();
}

function bigrams(s) {
  const t = String(s).replace(/[\s，。！？、,.!?~～]/g, '');
  const set = new Set();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  return set;
}

function similarity(a, b) {
  const A = bigrams(a);
  const B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

function isBanned(s) {
  return BANNED_PATTERNS.some((re) => re.test(s));
}

/* ------------------------------------------------------------------ */
/* AI 生成                                                              */
/* ------------------------------------------------------------------ */

async function collectImages(art, cfg) {
  if (!cfg.vision) return [];
  const html = art.detail || '';
  const urls = explore.extractImages(html, cfg.visionImages || 3);
  const out = [];
  for (const u of urls) {
    const dataUrl = await ai.imageToDataUrl(u);
    if (dataUrl) out.push(dataUrl);
    if (out.length >= (cfg.visionImages || 3)) break;
  }
  // 正文图片一张都没取到时，用封面兜底
  if (!out.length && art.coverUrl) {
    const dataUrl = await ai.imageToDataUrl(art.coverUrl);
    if (dataUrl) out.push(dataUrl);
  }
  return out;
}

function buildMessages(cfg, article, images, retryHint) {
  const bodyText = explore.htmlToText(article.detail || '');
  const brief = [
    '标题：' + (article.title || '（无标题）'),
    '作者：' + (article.author || '车友'),
    article.tags && article.tags.length ? '标签：' + article.tags.join('、') : '',
    '正文：',
    bodyText.slice(0, 1200) || article.desc || '（正文很短）',
  ]
    .filter(Boolean)
    .join('\n');

  const sys = [
    cfg.persona,
    '',
    cfg.style,
    '',
    '硬性要求：',
    `- 长度 ${cfg.minLen}-${cfg.maxLen} 个汉字，只写一段，不分行`,
    '- 直接输出评论正文，不要引号、不要前缀、不要解释',
    '- 不能出现"作为AI""这篇文章""楼主""感谢分享"这类说法',
    '- 不要点评对方写得怎么样：不准出现"写得""这段""文中""文中提到""表达""文笔""条理""排版"',
    '- 不要复述或概括内容，直接说自己的反应',
    '- 语气自然真诚，像和车友当面交流，稳重得体，不要用网络梗和夸张的表达',
    cfg.emoji ? '- 最多用 1 个 emoji，也可以不用' : '- 不要使用 emoji',
  ].join('\n');

  const ask =
    (retryHint ? retryHint + '\n\n' : '') +
    '下面是这篇内容，请写一条评论（只输出评论正文）：\n\n' +
    brief;

  if (images.length) {
    return [
      { role: 'system', content: sys },
      {
        role: 'user',
        content: [
          { type: 'text', text: ask },
          ...images.map((u) => ({ type: 'image_url', image_url: { url: u } })),
        ],
      },
    ];
  }

  return [
    { role: 'system', content: sys },
    { role: 'user', content: ask },
  ];
}

/** 兜底模型可能只支持纯文本（如 deepseek text-only），这类请求失败要能识别出来 */
function isImageUnsupported(err) {
  const s = String((err && err.message) || '') + ' ' + String((err && err.detail) || '');
  const code = String((err && err.code) || '');
  const status = Number((err && err.status) || 0);
  // 文本模型收到图片会直接 400；带大图请求也可能把连接压断（fetch failed）
  if (code === 'ai.network' || status === 400 || status === 413 || status === 415) return true;
  return /text-only|does not support (image|images|vision|audio)|不支持图片|不支持图像|不支持多模态|image.*not supported|vision.*not/i.test(
    s
  );
}

async function generateComment(article, cfg, opts) {
  const images = opts && opts.images ? opts.images : await collectImages(article, cfg);
  const recent = recentComments(20);

  let last = '';
  let attempt = 0;
  let useImages = images.length > 0;
  while (attempt < 3) {
    const hint =
      attempt === 0
        ? ''
        : '刚才那条像在点评了，换个说法：别评价对方写得好不好、也别概括内容，' +
          '就当自己刚刷到这条，顺口说说你羡慕哪个画面、想起自己去过的什么地方。';

    const messages = buildMessages(cfg, article, useImages ? images : [], hint);
    if (attempt > 0) messages.push({ role: 'user', content: '注意：不要和这条重复 —— ' + last });

    state.stats.aiCalls++;
    let raw;
    try {
      raw = await ai.chat(messages);
    } catch (err) {
      // 当前模型不支持读图（比如配到了文本模型）：去掉图片重来一次
      if (useImages && isImageUnsupported(err)) {
        useImages = false;
        log('warn', '当前模型不支持图片输入，改为只看文字生成');
        continue;
      }
      throw err;
    }
    attempt++;
    const text = sanitizeComment(raw, cfg);
    last = text;

    if (text.length < cfg.minLen) {
      log('warn', `生成过短（${text.length} 字），重试`);
      continue;
    }
    if (isBanned(text)) {
      log('warn', '生成内容在点评写作或像模板句，重试');
      continue;
    }
    const dup = recent.find((c) => similarity(c, text) > 0.7);
    if (dup) {
      log('warn', '与历史评论太像，重试');
      continue;
    }
    return text;
  }
  // 三次都没过：宁可这条不发，也不把「写得不错」这类文案发出去
  return '';
}

/* ------------------------------------------------------------------ */
/* 抓取                                                                 */
/* ------------------------------------------------------------------ */

async function fetchFeed(pageNo, token) {
  const res = await lynk.request({
    path: '/app/explore/home-page/v3/not/login',
    params: { pageNo, pageSize: 10 },
    token,
  });
  if (!res || res.code !== 'success') {
    throw new Error((res && res.message) || '列表加载失败');
  }
  const cl = (res.data && res.data.ContentList) || {};
  return {
    total: Number(cl.total || 0),
    list: (cl.list || []).map((it) => ({
      id: String(it.id || it.newId || ''),
      title: it.title || '',
      desc: it.desc || '',
      coverUrl: it.coverUrl || it.videoCover || '',
      author: it.author || '领克用户',
      publishTime: it.publishTime || '',
      commentCount: Number(it.commentCount || 0),
    })),
  };
}

/* ------------------------------------------------------------------ */
/* 主循环                                                               */
/* ------------------------------------------------------------------ */

const HARD_STOP_CODES = [
  'user-not-login',
  'user-login-invalid-expired',
  'comment.dunshan.validate',
  'user.account.risk.control.interception',
];

async function runLoop(ctx) {
  const cfg = ai.getConfig();
  const store2 = loadStore();
  const queueSeen = new Set();

  if (cfg.skipCommented && !(ctx.user && ctx.user.id)) {
    log('warn', '拿不到当前账号 id，本轮无法核对「这篇是否已经留过言」');
  }

  let pageNo = 1;
  let pages = 0;

  try {
    while (!state.stopFlag && state.stats.sent + state.stats.generated < cfg.maxPerRun) {
      if (pageNo > 8) {
        log('info', '已经翻到第 8 页，本轮结束');
        state.reason = '列表翻到底了';
        break;
      }

      let feed;
      try {
        feed = await fetchFeed(pageNo, ctx.token);
      } catch (e) {
        log('error', '拉取列表失败：' + e.message);
        state.reason = '列表加载失败';
        break;
      }
      pages++;
      log('info', `第 ${pageNo} 页 拿到 ${feed.list.length} 条内容`);

      if (!feed.list.length) {
        state.reason = '没有更多内容了';
        break;
      }

      for (const item of feed.list) {
        if (state.stopFlag) break;
        if (state.stats.sent + state.stats.generated >= cfg.maxPerRun) break;
        if (!item.id || queueSeen.has(item.id)) continue;
        queueSeen.add(item.id);

        if (cfg.skipCommented && store2.commented[item.id]) {
          state.stats.skipped++;
          continue;
        }
        if (cfg.onlyWithImage && !item.coverUrl) {
          state.stats.skipped++;
          continue;
        }

        state.current = {
          id: item.id,
          title: item.title,
          author: item.author,
          stage: 'reading',
          startedAt: Date.now(),
        };
        log('info', `读取《${item.title || item.id}》`);

        let art;
        try {
          art = await explore.getArticle(item.id, ctx.token);
        } catch (_) {
          art = null;
        }
        if (!art) {
          state.stats.failed++;
          log('warn', '详情取不到，跳过：' + item.id);
          state.current = null;
          continue;
        }

        const full = {
          id: item.id,
          title: art.title || item.title,
          desc: art.desc || item.desc,
          detail: art.detail || '',
          coverUrl: art.coverUrl || item.coverUrl,
          author: art.author || item.author,
          tags: art.tags || [],
        };

        const plain = explore.htmlToText(full.detail);
        if (plain.length < 15 && !full.coverUrl) {
          state.stats.skipped++;
          log('info', '内容太短，跳过');
          state.current = null;
          continue;
        }

        // 本篇下面已经有本账号的评论：留过言了就不再发，直接换下一篇
        // 认人靠 id + 头像 + 昵称（评论的 creator 和会话 user.id 不是同一套 id）
        const me = {
          ids: [String((ctx.user && ctx.user.id) || '')].concat(store2.myIds || []).filter(Boolean),
          name: String((ctx.user && ctx.user.displayName) || '').trim(),
          avatar: String((ctx.user && ctx.user.avatarUrl) || '').split('/').pop().toLowerCase(),
        };
        if (cfg.skipCommented && (me.ids.length || me.name)) {
          const chk = await explore.findMyComment({
            relaCode: item.id,
            me,
            token: ctx.token,
          });
          if (!chk.ok) {
            state.stats.skipped++;
            log('warn', '本篇评论列表查不到，先跳过：' + chk.message);
            state.current = null;
            continue;
          }
          if (chk.found) {
            const mine = chk.comment || {};
            state.stats.skipped++;
            // 顺手记住这次认出来的 creator id，之后就能直接按 id 认
            const cid = String(mine.creator || '');
            if (cid && store2.myIds.indexOf(cid) < 0) store2.myIds.push(cid);
            store2.commented[item.id] = {
              at: Date.now(),
              content: mine.content || '',
              title: full.title,
              fromServer: true,
            };
            saveStore();
            log('info', `本篇已有本账号的评论，跳过：《${full.title || item.id}》`);
            state.current = null;
            continue;
          }
        }

        state.current.stage = 'thinking';
        let comment = '';
        try {
          comment = await generateComment(full, cfg);
        } catch (e) {
          state.stats.failed++;
          log('error', 'AI 生成失败：' + e.message);
          if (e.code === 'ai.noKey' || e.code === 'ai.noModel') {
            state.reason = e.message;
            state.stopFlag = true;
            break;
          }
          state.current = null;
          await wait(randomInt(cfg.minDelaySec, Math.max(cfg.minDelaySec, 20)) * 1000);
          continue;
        }

        if (!comment) {
          state.stats.failed++;
          log('warn', '生成结果不可用，跳过');
          state.current = null;
          continue;
        }

        state.stats.generated++;
        state.current = Object.assign({}, state.current, { stage: 'writing', comment });

        if (cfg.dryRun) {
          log('info', `[试运行] 拟评论：${comment}`);
          state.lastComment = { id: item.id, title: full.title, content: comment, at: Date.now(), dryRun: true };
          state.current = null;
          await wait(randomInt(cfg.minDelaySec, cfg.maxDelaySec) * 1000);
          continue;
        }

        const r = await explore.postComment({
          token: ctx.token,
          user: ctx.user,
          relaCode: item.id,
          content: comment,
        });

        if (r.ok) {
          state.stats.sent++;
          // 记下自己在评论里的 creator id，下次判断「这篇评过没」就准了
          const cid = r.comment && r.comment.creator ? String(r.comment.creator) : '';
          if (cid && store2.myIds.indexOf(cid) < 0) store2.myIds.push(cid);
          store2.commented[item.id] = { at: Date.now(), content: comment, title: full.title };
          saveStore();
          state.lastComment = { id: item.id, title: full.title, content: comment, at: Date.now() };
          log('info', `已发送（${state.stats.sent}/${cfg.maxPerRun}）：${comment}`);
        } else {
          state.stats.failed++;
          log('error', '发送失败：' + r.message + (r.code ? '（' + r.code + '）' : ''));
          if (HARD_STOP_CODES.indexOf(r.code) !== -1) {
            state.reason = r.message || '触发风控，已停止';
            state.stopFlag = true;
            break;
          }
        }

        state.current = null;

        if (state.stats.sent + state.stats.generated >= cfg.maxPerRun) break;

        const sec = randomInt(cfg.minDelaySec, cfg.maxDelaySec);
        log('info', `等待 ${sec} 秒后继续`);
        state.current = { stage: 'cooling', waitSec: sec, until: Date.now() + sec * 1000 };
        await wait(sec * 1000);
      }

      pageNo++;
    }
  } catch (e) {
    log('error', '运行异常：' + (e.message || e));
    state.reason = e.message || '运行异常';
  } finally {
    state.running = false;
    state.stopFlag = false;
    state.endedAt = Date.now();
    state.current = null;
    if (!state.reason) {
      state.reason =
        state.stats.sent + state.stats.generated >= ai.getConfig().maxPerRun
          ? '已达到本轮数量上限'
          : '已停止';
    }
    log('info', `本轮结束：发送 ${state.stats.sent} 条，失败 ${state.stats.failed}，跳过 ${state.stats.skipped}（${state.reason}）`);
  }
}

/* ------------------------------------------------------------------ */
/* 对外                                                                 */
/* ------------------------------------------------------------------ */

function start(ctx) {
  if (state.running) return { ok: false, message: '自动任务正在运行中' };
  if (!ctx || !ctx.token) return { ok: false, message: '请先登录后再启动自动评论', code: 'user-not-login' };

  const cfg = ai.getConfig();
  if (!cfg.apiKey) return { ok: false, message: '还没有配置 API Key，请先到下方「AI 配置」里填写' };
  if (!cfg.model) return { ok: false, message: '还没有选择模型，请先到「AI 配置」里选择' };
  if (cfg.maxPerRun < 1) return { ok: false, message: '本轮数量上限至少为 1' };

  state.running = true;
  state.stopFlag = false;
  state.startedAt = Date.now();
  state.endedAt = 0;
  state.reason = '';
  state.stats = { sent: 0, generated: 0, failed: 0, skipped: 0, aiCalls: 0 };
  state.current = null;
  state.logs = [];

  log(
    'info',
    `开始运行：模型 ${cfg.model}，本轮上限 ${cfg.maxPerRun} 条，间隔 ${cfg.minDelaySec}-${cfg.maxDelaySec}s` +
      (cfg.dryRun ? '（试运行，不发送）' : '')
  );

  // 不阻塞 HTTP 响应
  setImmediate(() => runLoop(ctx));

  return { ok: true };
}

function stop() {
  if (!state.running) return { ok: true, message: '当前没有在跑' };
  state.stopFlag = true;
  log('warn', '收到停止指令，正在收尾…');
  return { ok: true };
}

/** 只生成一条，不发出去，用于预览效果 */
async function preview(articleId, token) {
  const cfg = ai.getConfig();
  const art = await explore.getArticle(articleId, token);
  if (!art) throw new Error('文章不存在或取不到详情');
  const full = {
    id: articleId,
    title: art.title,
    desc: art.desc,
    detail: art.detail,
    coverUrl: art.coverUrl,
    author: art.author,
    tags: art.tags || [],
  };
  const images = await collectImages(full, cfg);
  const text = await generateComment(full, cfg, { images });
  return { ok: true, title: full.title, images: images.length, comment: text };
}

module.exports = {
  start,
  stop,
  snapshot,
  preview,
  commentedCount,
  resetStore,
  STATE_FILE,
};
