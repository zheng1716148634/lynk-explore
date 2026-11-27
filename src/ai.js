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
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: '',
  temperature: 0.85,
  maxTokens: 300,
  vision: true,
  visionImages: 3,

  // 人设
  persona:
    '你是一个真实的车主，平时喜欢逛车主社区、随手留言。你说话自然、有生活气，不端着，也不会刻意讨好。',
  // 风格约束
  style:
    '抓住内容里 1 个具体细节（场景、路线、配置、拍摄地点、情绪），说出自己的真实感受或经验。口语化，别写成广告或作文。不要夸张吹捧，不要客套开场，不要提问，不要 @ 人，不要带话题标签。',

  minLen: 15,
  maxLen: 70,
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

/** 合并默认值后的完整配置 */
function getConfig() {
  const raw = readRaw();
  const cfg = Object.assign({}, DEFAULTS, raw);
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

/** 给前端看的配置（不含明文 key） */
function publicConfig() {
  const c = getConfig();
  return Object.assign({}, c, {
    apiKey: '',
    apiKeyMasked: maskKey(c.apiKey),
    hasKey: Boolean(c.apiKey),
  });
}

/**
 * 保存配置
 * 传入 apiKey 为空字符串时保留原 key（前端不回显明文）
 */
function saveConfig(patch) {
  const cur = getConfig();
  const next = Object.assign({}, cur, patch || {});
  delete next.apiKeyMasked;
  delete next.hasKey;

  next.baseUrl = normalizeBaseUrl(next.baseUrl);
  if (!/^https?:\/\//i.test(next.baseUrl)) {
    const e = new Error('API 地址需要以 http(s):// 开头');
    e.code = 'ai.baseUrl';
    throw e;
  }
  if (typeof patch.apiKey === 'string') {
    const k = patch.apiKey.trim();
    if (k && !/^\*+$/.test(k) && k.indexOf('****') === -1) next.apiKey = k;
    else next.apiKey = cur.apiKey;
  }
  if (!next.model) {
    const e = new Error('请先选择或填写模型');
    e.code = 'ai.model';
    throw e;
  }

  ensureDir();
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf8');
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
  if (status === 401 || status === 403) return 'API Key 无效或没有权限（401/403）：' + msg;
  if (status === 404) return '接口地址不对（404）：' + msg;
  if (status === 429) return '触发限流或余额不足（429）：' + msg;
  if (status >= 500) return 'AI 服务端异常（' + status + '）：' + msg;
  return msg;
}

/** 拉取可用模型列表 */
async function listModels(override) {
  const cfg = getConfig();
  const baseUrl = normalizeBaseUrl((override && override.baseUrl) || cfg.baseUrl);
  const apiKey = ((override && override.apiKey) || cfg.apiKey || '').trim();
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

/**
 * 调一次对话
 * @param {Array} messages OpenAI 格式消息
 * @param {object} [opts] { maxTokens, temperature }
 */
async function chat(messages, opts) {
  const cfg = getConfig();
  if (!cfg.apiKey) {
    const e = new Error('还没有配置 API Key，请先到「AI 配置」里填写');
    e.code = 'ai.noKey';
    throw e;
  }
  if (!cfg.model) {
    const e = new Error('还没有选择模型');
    e.code = 'ai.noModel';
    throw e;
  }

  const o = opts || {};
  const json = await requestJson(
    joinUrl(cfg.baseUrl, 'chat/completions'),
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + cfg.apiKey,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: typeof o.temperature === 'number' ? o.temperature : cfg.temperature,
        max_tokens: o.maxTokens || cfg.maxTokens,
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
}

module.exports = {
  DEFAULTS,
  getConfig,
  publicConfig,
  saveConfig,
  listModels,
  chat,
  imageToDataUrl,
  maskKey,
  normalizeBaseUrl,
  CONFIG_FILE,
};
