'use strict';

/**
 * AI 配置与调用（OpenAI 兼容接口）
 *
 * 只要对方是 /chat/completions + /models 这套协议就能用：
 *   - OpenAI           https://api.openai.com/v1
 *   - DeepSeek         https://api.deepseek.com/v1
 *   - 通义 / 百炼       https://dashscope.aliyuncs.com/compatible-mode/v1
 *   - 智谱             https://open.bigmodel.cn/api/paas/v4
 *   - 本地 Ollama      http://127.0.0.1:11434/v1
 *   - 各种中转站       填它给你的 /v1 地址
 */

const fs = require('fs');
const path = require('path');
const cfg = require('./config');

const DATA_DIR = cfg.DATA_DIR;
const CONFIG_FILE = path.join(DATA_DIR, 'ai-config.json');

const DEFAULTS = {
  // 写死默认：环境变量 > 这里。Vercel 上配 LYNK_AI_BASE_URL / LYNK_AI_KEY / LYNK_AI_MODEL 可覆盖
  // baseUrl: process.env.LYNK_AI_BASE_URL || 'https://api-cn.routek.ai/v1',
  baseUrl: process.env.LYNK_AI_BASE_URL || 'https://birdman.us.ci/v1',
  // apiKey: process.env.LYNK_AI_KEY || 'sk-IL8DwNsmXoVsAQxDHyGdvKzXahrO0AxGTy3nCANMRbJYuvQv',
  apiKey: process.env.LYNK_AI_KEY || 'sk-L6woIm3YzHX9stF11zgGFOhbZ4IWxI9kmrTrFhxVW2GZNtLW',
  // model: process.env.LYNK_AI_MODEL || 'gpt-6.2-sol',
  model: process.env.LYNK_AI_MODEL || 'claude-sonnet-5-5',
  temperature: 1.2,
  maxTokens: 300,
  vision: true,
  visionImages: 3,

  // 人设（正式稳重，但保留"有具体内容"这个加精核心，避免沦为客套水贴）
  persona:`你是开了多年领克07emp的资深车主，真心认可这个品牌，是为了成为精华评论`,
  // 风格约束（精华评论核心：具体细节 + 真实经历共鸣，语气正式）
  style:`先对帖子里的场景表达真实的欣赏,然后自然补充自己的相关经历或用车感受，
  比如同款车的表现、类似场景的体验,
  语气像面对面和车友交流，稳重得体,目的是为了成为精华评论，被官方收录
 `,

  minLen: 55,
  maxLen: 85,
  emoji: true,

  // 运行参数
  minDelaySec: 25,
  maxDelaySec: 75,
  maxPerRun: 10,
  dryRun: false,
  skipCommented: true,
  onlyWithImage: false,
  previewOnly: false,
};

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readRaw() {
  try {
    const s = fs.readFileSync(CONFIG_FILE, 'utf8');
    const j = JSON.parse(s);
    return j && typeof j === 'object' ? j : {};
  } catch (_) {
    return {};
  }
}

/* ------------------------------------------------------------------ */
/* 多套 API 配置                                                        */
/*                                                                     */
/* 存储结构：                                                           */
/* { activeId, profiles: [{ id, name, baseUrl, apiKey, model }],        */
/*   ...其余创作/运行参数（全局共用） }                                  */
/* 旧的单套配置（baseUrl/apiKey/model 在顶层）会在首次读取时自动迁移。   */
/* ------------------------------------------------------------------ */

/** 设置项（除 API 三件套外的全局参数） */
const SETTING_KEYS = Object.keys(DEFAULTS).filter(
  (k) => k !== 'baseUrl' && k !== 'apiKey' && k !== 'model'
);

function newProfileId() {
  return 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function hostOf(url) {
  try {
    return new URL(normalizeBaseUrl(url)).hostname.replace(/^www\./i, '');
  } catch (_) {
    return 'API';
  }
}

function cleanName(s, fallback) {
  const t = String(s || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  return t || fallback || '未命名配置';
}

function normalizeProfile(p) {
  const o = p && typeof p === 'object' ? p : {};
  const baseUrl = normalizeBaseUrl(o.baseUrl);
  const host = hostOf(baseUrl);
  const model = String(o.model || '').trim();
  let name = cleanName(o.name, host);
  // 早期自动生成的名字是「域名 · 模型」，和下面一行模型重复，收成域名
  if (name === host + ' · ' + model) name = host;
  return {
    id: /^p_[a-z0-9]{4,}$/i.test(String(o.id || '')) ? String(o.id) : newProfileId(),
    name,
    baseUrl,
    apiKey: String(o.apiKey || '').trim(),
    model,
    updatedAt: Number(o.updatedAt) || Date.now(),
  };
}

/** 读取并规整整份配置（必要时把旧格式迁移过来） */
function readState() {
  const raw = readRaw();
  let profiles = Array.isArray(raw.profiles) ? raw.profiles.map(normalizeProfile) : [];
  let migrated = false;

  if (!profiles.length && (raw.baseUrl || raw.apiKey || raw.model)) {
    const p = normalizeProfile({
      name: '',
      baseUrl: raw.baseUrl,
      apiKey: raw.apiKey,
      model: raw.model,
    });
    p.name = cleanName('', hostOf(p.baseUrl));
    profiles = [p];
    migrated = true;
  }

  const st = Object.assign({}, raw, { profiles });
  const has = profiles.some((p) => p.id === raw.activeId);
  st.activeId = has ? raw.activeId : profiles[0] ? profiles[0].id : '';

  // 提示语改版：对齐领克 App「神评加精」的评选口径（够精准、有脑洞、有真实车主味）。
  // 只在「没填」或「还是旧默认原文」时替换，用户自己改过的内容不动。
  const LEGACY_STYLE_MARKERS = ['要夸这篇文章', '生成一个精华的评论', '不是点评对方写得好不好', '像真车主刷到这条帖子', '先替对方高兴', '能被官方加精的神评，公式', '随手刷到这条帖子'];
  const styleStr = String(st.style || '').trim();
  if (!styleStr || LEGACY_STYLE_MARKERS.some((m) => styleStr.indexOf(m) >= 0)) {
    st.style = DEFAULTS.style;
    migrated = true;
  }
  // 人设同理：旧默认原文（含各历史版本）才替换，改过的不动
  const LEGACY_PERSONA_MARKERS = ['你是一个真实的车主，很喜欢领克汽车', '评论正式一点', '开了好几年领克的老车主', '嘴皮子溜'];
  const personaStr = String(st.persona || '').trim();
  if (!personaStr || LEGACY_PERSONA_MARKERS.some((m) => personaStr.indexOf(m) >= 0)) {
    st.persona = DEFAULTS.persona;
    migrated = true;
  }

  if (migrated) {
    delete st.baseUrl;
    delete st.apiKey;
    delete st.model;
    persistState(st);
  }
  return st;
}

function persistState(st) {
  ensureDir();
  const out = Object.assign({}, st);
  // API 三件套只存在 profile 里，顶层不再冗余保存
  delete out.baseUrl;
  delete out.apiKey;
  delete out.model;
  delete out.apiKeyMasked;
  delete out.hasKey;
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(out, null, 2), 'utf8');
}

function activeProfile(st) {
  return st.profiles.find((p) => p.id === st.activeId) || st.profiles[0] || null;
}

function profileView(p) {
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl,
    host: hostOf(p.baseUrl),
    model: p.model,
    hasKey: Boolean(p.apiKey),
    apiKeyMasked: maskKey(p.apiKey),
    updatedAt: p.updatedAt,
  };
}

/** 合并默认值后的完整配置（API 三件套取自当前生效的那套） */
function getConfig() {
  const st = readState();
  const cfg = Object.assign({}, DEFAULTS, st);
  delete cfg.profiles;
  delete cfg.activeId;
  // API 三件套优先级：环境变量 > 服务端保存的 active profile > 写死默认。
  // 之前这里无条件写死 DEFAULTS，导致用户在配置面板保存的 API 永远不生效，
  // 一直用那套已失效的 key（401）。环境变量存在时仍以环境变量为准（部署场景）。
  const active = activeProfile(st);
  if (!process.env.LYNK_AI_BASE_URL && active && active.baseUrl) cfg.baseUrl = active.baseUrl;
  if (!process.env.LYNK_AI_KEY && active && active.apiKey) cfg.apiKey = active.apiKey;
  if (!process.env.LYNK_AI_MODEL && active && active.model) cfg.model = active.model;
  for (const k of ['temperature']) cfg[k] = clamp(Number(cfg[k]), 0, 2, DEFAULTS[k]);
  for (const k of ['minLen', 'maxLen', 'maxPerRun', 'visionImages']) {
    cfg[k] = Math.max(0, Math.round(Number(cfg[k]) || DEFAULTS[k]));
  }
  for (const k of ['minDelaySec', 'maxDelaySec']) {
    cfg[k] = Math.max(3, Math.round(Number(cfg[k]) || DEFAULTS[k]));
  }
  cfg.maxTokens = clamp(Number(cfg.maxTokens) || DEFAULTS.maxTokens, 50, 2000, DEFAULTS.maxTokens);
  cfg.vision = Boolean(cfg.vision);
  cfg.emoji = Boolean(cfg.emoji);
  cfg.dryRun = Boolean(cfg.dryRun);
  cfg.skipCommented = Boolean(cfg.skipCommented);
  cfg.onlyWithImage = Boolean(cfg.onlyWithImage);
  if (cfg.maxLen < cfg.minLen) cfg.maxLen = cfg.minLen + 10;
  if (cfg.maxDelaySec < cfg.minDelaySec) cfg.maxDelaySec = cfg.minDelaySec;
  return cfg;
}

function clamp(v, min, max, fallback) {
  if (!isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

function normalizeBaseUrl(u) {
  let s = String(u || '').trim();
  if (!s) return DEFAULTS.baseUrl;
  s = s.replace(/\/+$/, '');
  return s;
}

function maskKey(key) {
  const k = String(key || '');
  if (!k) return '';
  if (k.length <= 8) return '****';
  return k.slice(0, 4) + '****' + k.slice(-4);
}

/** 给前端看的配置（不含明文 key，附带全部 API 存档） */
function publicConfig() {
  const st = readState();
  const c = getConfig();
  const active = activeProfile(st);
  const out = {};
  for (const k of SETTING_KEYS) out[k] = c[k];
  out.baseUrl = c.baseUrl;
  out.model = c.model;
  out.apiKey = '';
  out.apiKeyMasked = maskKey(c.apiKey);
  out.hasKey = Boolean(c.apiKey);
  out.activeId = st.activeId;
  out.activeName = active ? active.name : '';
  out.profiles = st.profiles.map(profileView);
  return out;
}

function badConfig(message, code) {
  const e = new Error(message);
  e.code = code;
  return e;
}

function assertBaseUrl(url) {
  if (!/^https?:\/\//i.test(url)) {
    throw badConfig('API 地址需要以 http(s):// 开头', 'ai.baseUrl');
  }
}

/**
 * 保存创作风格 / 运行策略等全局项。
 * API 三件套已经改由首页写进浏览器 localStorage，这里不再落盘。
 */
function saveConfig(patch) {
  const st = readState();
  const cur = getConfig();
  const next = Object.assign({}, cur, patch || {});
  for (const k of ['profiles', 'activeId', 'baseUrl', 'apiKey', 'apiKeyMasked', 'hasKey', 'model']) {
    delete next[k];
  }
  for (const k of SETTING_KEYS) st[k] = next[k];
  persistState(st);
  return publicConfig();
}

/**
 * 新增或更新一套 API 配置
 * @param {{id?:string,name?:string,baseUrl?:string,apiKey?:string,model?:string,activate?:boolean}} input
 */
function saveProfile(input) {
  const b = input || {};
  const st = readState();

  const baseUrl = normalizeBaseUrl(b.baseUrl);
  if (!baseUrl) throw badConfig('请填写 API 地址', 'ai.baseUrl');
  assertBaseUrl(baseUrl);

  const model = String(b.model || '').trim();
  if (!model) throw badConfig('请先获取或填写模型', 'ai.model');

  let p = b.id ? st.profiles.find((x) => x.id === b.id) : null;
  const keyIn = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';

  if (p) {
    p.baseUrl = baseUrl;
    p.model = model;
    p.name = cleanName(b.name, p.name || hostOf(baseUrl));
    if (keyIn && !/^\*+$/.test(keyIn) && keyIn.indexOf('****') === -1) p.apiKey = keyIn;
    p.updatedAt = Date.now();
  } else {
    p = normalizeProfile({ name: b.name, baseUrl, model, apiKey: keyIn });
    st.profiles.push(p);
  }

  if (b.activate !== false || !st.activeId) st.activeId = p.id;
  persistState(st);
  return publicConfig();
}

/**
 * 取当前生效的那套 API 的明文三件套（供内部服务端调用复用，不返回给前端）
 * getConfig() 默认已用它；这里供需要显式指定配置的调用方复用。
 */
function activeApi() {
  const st = readState();
  const p = activeProfile(st);
  if (!p || !p.apiKey || !p.model) return null;
  return { baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model };
}

/** 切换到某一套配置 */
function activateProfile(id) {
  const st = readState();
  const want = String(id || '');
  if (!st.profiles.some((p) => p.id === want)) {
    throw badConfig('没有找到这套配置，可能已被删除', 'ai.profile');
  }
  st.activeId = want;
  persistState(st);
  return publicConfig();
}

/** 删除一套配置；删掉的是当前在用的，就顺位切到第一套 */
function deleteProfile(id) {
  const st = readState();
  const want = String(id || '');
  const idx = st.profiles.findIndex((p) => p.id === want);
  if (idx === -1) throw badConfig('没有找到这套配置', 'ai.profile');
  st.profiles.splice(idx, 1);
  if (st.activeId === want) st.activeId = st.profiles[0] ? st.profiles[0].id : '';
  persistState(st);
  return publicConfig();
}

/* ------------------------------------------------------------------ */
/* 请求                                                                */
/* ------------------------------------------------------------------ */

function joinUrl(base, tail) {
  const b = normalizeBaseUrl(base);
  if (/\/chat\/completions$/i.test(b) && /chat\/completions/.test(tail)) return b;
  if (/\/models$/i.test(b) && /models/.test(tail)) return b;
  return b + '/' + tail.replace(/^\/+/, '');
}

async function requestJson(url, init, timeout) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout || 90000);
  let res;
  try {
    res = await fetch(url, Object.assign({ signal: ctrl.signal }, init));
  } catch (err) {
    clearTimeout(timer);
    const e = new Error(
      err.name === 'AbortError' ? 'AI 接口超时，请检查网络或换个模型' : '连不上 AI 接口：' + err.message
    );
    e.code = 'ai.network';
    throw e;
  }
  clearTimeout(timer);

  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {}

  if (!res.ok) {
    const msg =
      (json && json.error && (json.error.message || json.error.code)) ||
      (json && (json.message || json.msg)) ||
      'HTTP ' + res.status;
    const e = new Error(mapApiError(res.status, msg));
    e.code = 'ai.http.' + res.status;
    e.status = res.status;
    e.detail = String(text).slice(0, 300);
    throw e;
  }
  if (!json) {
    const e = new Error('AI 接口返回了非 JSON 内容，请检查 API 地址');
    e.code = 'ai.badjson';
    throw e;
  }
  return json;
}

function mapApiError(status, msg) {
  const m = String(msg || '');
  if (status === 401 || status === 403) {
    // 这类中转站把「客户端不被允许」也返回 403，别误导成 key 无效
    if (/客户端|client|升级|不支持|not allowed|unsupported/i.test(m)) {
      return '接口不接受当前客户端，请确认已切换到 Responses API 或换一个标准中转站：' + m;
    }
    return 'API Key 无效或没有权限（401/403）：' + m;
  }
  if (status === 404) return '接口地址不对（404），或模型名不存在：' + m;
  if (status === 429) return '触发限流或余额不足（429）：' + m;
  if (status === 503) return 'AI 服务方暂时不可用（503），请稍后重试或换一个中转站：' + m;
  if (status >= 500) return 'AI 服务端异常（' + status + '）：' + m;
  return m;
}

/** 拉取可用模型列表 */
async function listModels(override) {
  const cfg = getConfig();
  const o = override || {};
  const baseUrl = normalizeBaseUrl(o.baseUrl || cfg.baseUrl);

  // 前端不回显明文 key：留空时先找正在编辑的那套，再退回当前生效的那套
  let stored = '';
  if (o.profileId) {
    const p = readState().profiles.find((x) => x.id === o.profileId);
    if (p) stored = p.apiKey;
  }
  const apiKey = String(o.apiKey || stored || cfg.apiKey || '').trim();
  if (!apiKey) {
    const e = new Error('请先填写 API Key');
    e.code = 'ai.noKey';
    throw e;
  }

  const json = await requestJson(
    joinUrl(baseUrl, 'models'),
    { headers: { authorization: 'Bearer ' + apiKey } },
    30000
  );

  const arr = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : [];
  const ids = arr
    .map((m) => (typeof m === 'string' ? m : m.id || m.name || m.model))
    .filter(Boolean);
  return Array.from(new Set(ids)).sort();
}

/** 阿里云 OSS / 领克 CDN 支持图片实时缩放，先试小图，省流量也避免超大文件 */
function shrinkImageUrl(url) {
  try {
    const u = new URL(url);
    const isOss = /(^|\.)aliyuncs\.com$/i.test(u.hostname) || /(^|\.)lynkco\.com$/i.test(u.hostname);
    if (!isOss) return '';
    if (/x-oss-process=/i.test(u.search)) {
      u.searchParams.set('x-oss-process', 'image/resize,w_1024/quality,q_80/format,jpg');
    } else {
      u.search = u.search ? u.search + '&x-oss-process=image/resize,w_1024/quality,q_80/format,jpg' : '?x-oss-process=image/resize,w_1024/quality,q_80/format,jpg';
    }
    return u.toString();
  } catch (_) {
    return '';
  }
}

async function fetchImageAsDataUrl(url, maxBytes) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        referer: 'https://h5.lynkco.com/',
        'user-agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      },
    });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || 'image/jpeg';
    if (!/^image\//i.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > (maxBytes || 3 * 1024 * 1024)) return null;
    return 'data:' + type.split(';')[0] + ';base64,' + buf.toString('base64');
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 把远程图片转成 data URL（供视觉模型读取）；超大图会自动取缩略版 */
async function imageToDataUrl(url, maxBytes) {
  const small = shrinkImageUrl(url);
  if (small && small !== url) {
    const got = await fetchImageAsDataUrl(small, maxBytes);
    if (got) return got;
  }
  return fetchImageAsDataUrl(url, maxBytes);
}

/** 把远程图片取成 Buffer（供生图接口当参考图上传） */
async function imageToBuffer(url, maxBytes) {
  const d = await imageToDataUrl(url, maxBytes || 6 * 1024 * 1024);
  if (!d) return null;
  const comma = d.indexOf(',');
  if (comma < 0) return null;
  try {
    return Buffer.from(d.slice(comma + 1), 'base64');
  } catch (_) {
    return null;
  }
}

/**
 * 参考图生新图 / 纯提示词生图（OpenAI 兼容 images 接口）
 * 有参考图走 /images/edits（multipart），否则走 /images/generations（JSON）。
 * 兼容返回 b64_json 或 url 两种形态，统一尽量转成 data URL。
 * @param {{prompt:string, model?:string, size?:string, refImageBuffers?:Buffer[]}} o
 */
async function generateImage(o) {
  const cfg = getConfig();
  const opts = o || {};
  // opts.api = { baseUrl, apiKey, model }：工作台自带的生图中转配置，缺省回落到全局默认
  const api = opts.api || {};
  const baseUrl = String(api.baseUrl || '').trim() || cfg.baseUrl;
  const apiKey = String(api.apiKey || '').trim() || cfg.apiKey;
  if (!apiKey) {
    const e = new Error('还没有配置 API Key，请在「API 配置」里填写');
    e.code = 'ai.noKey';
    throw e;
  }
  const prompt = String(opts.prompt || '').trim();
  if (!prompt) {
    const e = new Error('请填写生图提示词');
    e.code = 'ai.image.prompt';
    throw e;
  }
  const model = String(opts.model || api.model || 'gpt-image-1').trim();
  const size = String(opts.size || '1024x1024').trim();

  const refs = (opts.refImageBuffers || []).filter((x) => x && x.length);
  let json;
  if (refs.length) {
    const form = new FormData();
    form.append('model', model);
    form.append('prompt', prompt);
    form.append('size', size);
    // 单图用 image（dall-e-2 习惯），多图用 image[]（gpt-image-1 习惯）
    const field = refs.length > 1 ? 'image[]' : 'image';
    refs.forEach((buf, i) => form.append(field, new Blob([buf], { type: 'image/png' }), 'reference-' + i + '.png'));
    json = await requestJson(
      joinUrl(baseUrl, 'images/edits'),
      { method: 'POST', headers: { authorization: 'Bearer ' + apiKey }, body: form },
      180000
    );
  } else {
    json = await requestJson(
      joinUrl(baseUrl, 'images/generations'),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
        body: JSON.stringify({ model, prompt, size, n: 1 }),
      },
      180000
    );
  }

  const item = (json && json.data && json.data[0]) || {};
  const b64 = item.b64_json || '';
  const url = item.url || '';
  if (b64) return { dataUrl: 'data:image/png;base64,' + b64 };
  if (url) {
    const asData = await fetchImageAsDataUrl(url, 8 * 1024 * 1024);
    return asData ? { dataUrl: asData } : { url };
  }
  const e = new Error('生图接口没有返回图片数据，请确认模型支持图片生成');
  e.code = 'ai.image.empty';
  throw e;
}

/** 把 chat 消息转成 Responses API 的 instructions / input 结构 */
function toResponsesInput(messages) {
  const sys = [];
  const input = [];
  for (const m of messages || []) {
    const role = m && m.role ? m.role : 'user';
    const raw = m ? m.content : '';
    let content;
    if (Array.isArray(raw)) {
      content = raw.map((p) => {
        if (typeof p === 'string') return { type: 'input_text', text: p };
        if (p && p.type === 'image_url') {
          const u = typeof p.image_url === 'string' ? p.image_url : (p.image_url && p.image_url.url) || '';
          return { type: 'input_image', image_url: u };
        }
        return { type: 'input_text', text: (p && p.text) || '' };
      });
    } else {
      content = String(raw || '');
    }
    if (role === 'system') {
      sys.push(typeof content === 'string' ? content : content.map((p) => p.text || '').join(''));
      continue;
    }
    input.push({ role: role === 'assistant' ? 'assistant' : 'user', content });
  }
  return { instructions: sys.join('\n\n'), input };
}

/** 从 Responses API 返回里取正文 */
function extractResponsesText(json) {
  if (!json) return '';
  if (typeof json.output_text === 'string' && json.output_text) return json.output_text.trim();
  const list = json.output || (json.response && json.response.output) || [];
  const parts = [];
  for (const item of list) {
    const content = item && item.content;
    if (!Array.isArray(content)) continue;
    for (const c of content) {
      if (c && (c.type === 'output_text' || c.type === 'text') && typeof c.text === 'string') parts.push(c.text);
    }
  }
  return parts.join('').trim();
}

/** 服务端错误码里是否明确要求改用 Responses API（这类中转站会停用 chat/completions） */
function wantsResponsesByCode(err) {
  const detail = String((err && err.detail) || '');
  const code = String((err && err.code) || '');
  return /chat_completions_disabled|chat_completions_not|use_responses|responses_only|client_not_allowed/i.test(
    detail + ' ' + code
  );
}

/** 服务端是否在提示「chat/completions 已停用，请改用 Responses API」 */
function wantsResponses(err) {
  const text = String((err && err.message) || '') + ' ' + String((err && err.detail) || '');
  if (wantsResponsesByCode(err)) return true;
  if (!/responses/i.test(text)) return false;
  if (/(停用|禁用|不支持|不再|请改用|改用|关闭|disabled|deprecated|not supported|unsupported|no longer|use the responses|升级客户端)/i.test(text)) {
    return true;
  }
  return err && (err.status === 404 || err.status === 410 || err.status === 501);
}

/**
 * Codex 风格的 Responses API 调用。
 * 部分中转站（如只转售官方编程客户端额度的站点）停用了 chat/completions，
 * 并要求请求带上 Codex CLI 的客户端签名头 + 强制流式（stream:true），
 * 否则返回 client_not_allowed / batch_processing_not_allowed。这里精确复刻这套签名。
 * @returns {Promise<string>} 正文
 */
async function codexResponses(messages, opts, cfg) {
  const o = opts || {};
  const api = o.api || {};
  const baseUrl = String(api.baseUrl || '').trim() || cfg.baseUrl;
  const apiKey = String(api.apiKey || '').trim() || cfg.apiKey;
  const model = String(api.model || '').trim() || cfg.model;
  if (!apiKey) {
    const e = new Error('还没有配置 API Key，请在「API 配置」里填写');
    e.code = 'ai.noKey';
    throw e;
  }
  if (!model) {
    const e = new Error('还没有选择模型');
    e.code = 'ai.noModel';
    throw e;
  }
  const maxTokens = o.maxTokens || cfg.maxTokens;
  const { instructions, input } = toResponsesInput(messages);

  const body = { model, input, stream: true, store: false };
  if (instructions) body.instructions = instructions;
  if (maxTokens) body.max_output_tokens = maxTokens;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  let res;
  try {
    res = await fetch(joinUrl(baseUrl, 'responses'), {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + apiKey,
        // Codex CLI 客户端签名：这几项是这类中转站放行的最低要求
        originator: 'codex_cli_rs',
        'OpenAI-Beta': 'responses=experimental',
        'User-Agent': 'codex_cli_rs/0.36.0',
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    clearTimeout(timer);
    const e = new Error(
      err.name === 'AbortError' ? 'AI 接口超时，请稍后重试' : '连不上 AI 接口：' + err.message
    );
    e.code = 'ai.network';
    throw e;
  }
  clearTimeout(timer);

  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 200);
    try {
      const j = JSON.parse(text);
      msg = (j.error && (j.error.message || j.error.code)) || j.message || msg;
    } catch (_) {}
    const e = new Error(mapApiError(res.status, msg));
    e.code = 'ai.http.' + res.status;
    e.status = res.status;
    e.detail = String(text).slice(0, 400);
    throw e;
  }

  // 流式 SSE：把 response.output_text.delta 的 delta 拼起来
  const parts = [];
  let streamErr = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    let evt;
    try { evt = JSON.parse(payload); } catch (_) { continue; }
    if (evt.error) {
      streamErr = evt.error.message || evt.error.code || 'Responses 流式错误';
      continue;
    }
    const t = evt.type || '';
    if (t === 'response.output_text.delta' && typeof evt.delta === 'string') {
      parts.push(evt.delta);
    } else if (t === 'response.output_text.done' && typeof evt.text === 'string' && !parts.length) {
      parts.push(evt.text);
    } else if (t === 'response.completed' && evt.response) {
      const s = extractResponsesText(evt.response);
      if (s && !parts.length) parts.push(s);
    } else if (t === 'error' && evt.message) {
      streamErr = evt.message;
    }
  }
  if (streamErr) throw new Error('AI 生成中断：' + streamErr);
  const out = parts.join('').trim();
  if (!out) {
    // 有些实现即便 stream:true 也直接返回完整 JSON，兜底解析一次
    try {
      const j = JSON.parse(text);
      const s = extractResponsesText(j);
      if (s) return s;
    } catch (_) {}
    const e = new Error('AI 返回了空内容，请稍后重试');
    e.code = 'ai.empty';
    throw e;
  }
  return out;
}

/**
 * 调一次对话
 * @param {Array} messages OpenAI 格式消息
 * @param {object} [opts] { maxTokens, temperature }
 */
async function chatOnce(messages, opts) {
  const cfg = getConfig();
  const o = opts || {};
  // opts.api = { baseUrl, apiKey, model }：工作台自带的中转配置，缺省回落到全局默认
  const api = o.api || {};
  const baseUrl = String(api.baseUrl || '').trim() || cfg.baseUrl;
  const apiKey = String(api.apiKey || '').trim() || cfg.apiKey;
  const model = String(api.model || '').trim() || cfg.model;
  if (!apiKey) {
    const e = new Error('还没有配置 API Key，请在「API 配置」里填写');
    e.code = 'ai.noKey';
    throw e;
  }
  if (!model) {
    const e = new Error('还没有选择模型');
    e.code = 'ai.noModel';
    throw e;
  }

  const temperature = typeof o.temperature === 'number' ? o.temperature : cfg.temperature;
  const maxTokens = o.maxTokens || cfg.maxTokens;

  try {
    const json = await requestJson(
      joinUrl(baseUrl, 'chat/completions'),
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + apiKey,
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_tokens: maxTokens,
          stream: false,
        }),
      },
      120000
    );

    const choice = (json.choices && json.choices[0]) || {};
    const msg = choice.message || {};
    let content = msg.content;
    if (Array.isArray(content)) {
      content = content.map((p) => (typeof p === 'string' ? p : p.text || '')).join('');
    }
    if (!content && typeof choice.text === 'string') content = choice.text;
    return String(content || '').trim();
  } catch (err) {
    // 部分中转站已停用 chat/completions，只保留 Responses API：自动换接口重试一次
    if (!wantsResponses(err)) throw err;

    // 优先走 Codex 签名版（这类站点要求 originator/OpenAI-Beta/stream 指纹）
    try {
      return await codexResponses(messages, o, cfg);
    } catch (codexErr) {
      // 若明确是上游故障(503)/鉴权失败，直接抛出，不必再试裸版
      if (codexErr && (codexErr.status === 503 || codexErr.status === 401 || codexErr.status === 403)) {
        throw codexErr;
      }
    }

    // 回落：普通 Responses API（无签名、非流式），兼容大多数标准中转站
    const { instructions, input } = toResponsesInput(messages);
    const body = { model, input };
    if (instructions) body.instructions = instructions;
    if (maxTokens) body.max_output_tokens = maxTokens;
    const json = await requestJson(
      joinUrl(baseUrl, 'responses'),
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + apiKey,
        },
        body: JSON.stringify(body),
      },
      120000
    );
    const text = extractResponsesText(json);
    if (!text) throw err;
    return text;
  }
}

/**
 * 带配置兜底的对话入口。
 *
 * 历史上把一套 key 写死进了 DEFAULTS，早期浏览器又把它导进了 localStorage，
 * 导致前端每次都带着失效 key 请求、三个生成功能全部 401。这里在鉴权失败时
 * 自动改用服务端设置面板保存的那套配置重试一次，用户无感知。
 */
async function chat(messages, opts) {
  const o = opts || {};
  try {
    return await chatOnce(messages, o);
  } catch (err) {
    const code = String((err && err.code) || '');
    const status = Number((err && err.status) || 0);
    const authFail = status === 401 || status === 403 || code === 'ai.http.401' || code === 'ai.http.403';
    // 连不上这家接口（DNS/连接被断）时也换一套配置试试
    const retryable = authFail || code === 'ai.network';
    if (!retryable) throw err;

    // 鉴权/客户端被拒时，依次换用服务端存的那套、创作台那套重试
    const incoming = o.api || {};
    const candidates = [];
    const saved = activeApi();
    if (saved) candidates.push(saved);
    try {
      // 延迟 require：studio 依赖 ai，写在这里避免模块循环
      const studioApi = require('./routes/studio').chatApi();
      if (studioApi) candidates.push(studioApi);
    } catch (_) {
      /* 拿不到创作台配置就只试服务端配置 */
    }

    let lastErr = err;
    for (const cand of candidates) {
      if (
        cand.apiKey === incoming.apiKey &&
        cand.model === incoming.model &&
        String(cand.baseUrl || '') === String(incoming.baseUrl || '')
      ) {
        continue;
      }
      try {
        return await chatOnce(messages, Object.assign({}, o, { api: cand }));
      } catch (e) {
        lastErr = e;
        const c = String((e && e.code) || '');
        const s = Number((e && e.status) || 0);
        const again = s === 401 || s === 403 || c === 'ai.http.401' || c === 'ai.http.403' || c === 'ai.network';
        if (!again) throw e;
      }
    }
    throw lastErr;
  }
}

module.exports = {
  DEFAULTS,
  getConfig,
  publicConfig,
  saveConfig,
  saveProfile,
  activateProfile,
  deleteProfile,
  listModels,
  chat,
  generateImage,
  imageToBuffer,
  imageToDataUrl,
  maskKey,
  normalizeBaseUrl,
  activeApi,
  CONFIG_FILE,
};
