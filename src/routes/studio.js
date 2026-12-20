'use strict';

/**
 * 改写工作台（桌面端 /studio）后端：
 *  - 提示词预设：持久化到 <DATA_DIR>/studio.json，页面可增删改
 *  - 文章改写：把预设提示词当系统指令 + 原文当用户输入，调 ai.chat
 *  - 参考生图：可选原文图片作参考，调 ai.generateImage（OpenAI 兼容 images）
 */

const fs = require('fs');
const path = require('path');
const cfgRoot = require('../config');
const ai = require('../ai');

const STORE = path.join(cfgRoot.DATA_DIR, 'studio.json');
// 用户自备的车型参考图（仓库根 assets/img，不进 public/、不随 APK）
const CAR_IMG_DIR = path.join(__dirname, '..', '..', 'assets', 'img');
const CAR_EXT = /\.(png|jpe?g|webp)$/i;

const DEFAULT_PRESET = {
  id: 'p_default',
  name: '文章改写',
  prompt:
    '你是一位领克2026 款领克 07emp车主。请把下面这篇社区文章改写成一篇「领克 037 的文章」：' +
    '\n- 保留原文的核心信息与真实场景，但换一种说法、重新组织段落，避免与原文雷同；' +
    '\n- 语气真诚、口语化、有具体细节，不堆砌形容词、不用夸张网络梗；' +
    '\n- 结构：先一句抓人的开头，分成 4-5段展开，结尾一句自然收束，内容要正向说好的一面，不要带有贬低的情况；' +
    '\n- 只要标题、不要话题标签、不要解释说明、可以带一些符号比如：1️⃣2️⃣3️⃣4️⃣💎这种符号增加美观性，只输出改写后的正文。',
};

const DEFAULTS = {
  presets: [DEFAULT_PRESET],
  activePresetId: DEFAULT_PRESET.id,
  imageModel: '',
  size: '1024x1024',
  // 改写 / 生图各自一套中转配置，留空则回落到 ai.js 全局默认
  chatApi: { baseUrl: 'https://qingniaocoding.space/v1', apiKey: 'sk-COqOO9Jgi7wNzl8pXiYYdf1EMQh72gHBSX4OHjv21yUvm1OD', model: 'deepseek-v4.1-flash' },
  // orbitix 公益
  // imageApi: { baseUrl: 'https://new.orbitix.site/v1', apiKey: 'sk-LWmAE5d21eI2BVDwVl9SRmmjTFtEezEo5cNKaWXKDvqkqmW4', model: '' },
  // 流光绘镜
  imageApi: { baseUrl: 'https://images.aihappy.indevs.in/v1', apiKey: 'sk-7b14ef9e02cb5432bb95e5746618802d6cd9b91a84e4f9cbb89d3c84ee852633', model: '' },
};

/** 合并出干净的 api 三元组；apiKey 传掩码值或空串时保留已存 key */
function mergeApi(cur, patch) {
  const c = Object.assign({ baseUrl: '', apiKey: '', model: '' }, cur || {});
  const p = patch || {};
  if ('baseUrl' in p) c.baseUrl = String(p.baseUrl || '').trim().replace(/\/+$/, '');
  if ('model' in p) c.model = String(p.model || '').trim();
  const k = String(p.apiKey || '').trim();
  if (k && k.indexOf('****') < 0) c.apiKey = k;
  return c;
}

function apiView(a) {
  return { baseUrl: a.baseUrl, model: a.model, hasKey: Boolean(a.apiKey), apiKeyMasked: ai.maskKey(a.apiKey) };
}

function read() {
  let st;
  try {
    const j = JSON.parse(fs.readFileSync(STORE, 'utf8'));
    st = Object.assign({}, DEFAULTS, j);
  } catch (_) {
    st = JSON.parse(JSON.stringify(DEFAULTS));
  }
  // api 配置逐字段回落：文件里缺失或为空的字段，用代码里的 DEFAULTS 顶上
  st.chatApi = apiWithDefaults(DEFAULTS.chatApi, st.chatApi);
  st.imageApi = apiWithDefaults(DEFAULTS.imageApi, st.imageApi);
  if (!Array.isArray(st.presets) || !st.presets.length) st.presets = [DEFAULT_PRESET];
  return st;
}

function apiWithDefaults(def, saved) {
  const out = Object.assign({}, def);
  const s = saved && typeof saved === 'object' ? saved : {};
  ['baseUrl', 'apiKey', 'model'].forEach((k) => {
    if (String(s[k] || '').trim()) out[k] = String(s[k]).trim();
  });
  return out;
}

function write(st) {
  try {
    if (!fs.existsSync(cfgRoot.DATA_DIR)) fs.mkdirSync(cfgRoot.DATA_DIR, { recursive: true });
    fs.writeFileSync(STORE, JSON.stringify(st, null, 2), 'utf8');
  } catch (_) {
    /* 存储失败不阻断请求 */
  }
}

function newId() {
  return 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/* ---------------------------- 提示词预设 ---------------------------- */

/** 给前端的配置视图：API key 只回掩码 */
function view(st) {
  const g = ai.getConfig();
  return {
    ok: true,
    presets: st.presets,
    activePresetId: st.activePresetId,
    imageModel: st.imageModel,
    size: st.size,
    chatApi: apiView(st.chatApi),
    imageApi: apiView(st.imageApi),
    // 未填时的实际生效来源（ai.js 全局默认），供页面占位提示
    fallback: { baseUrl: g.baseUrl, model: g.model, imageModel: 'gpt-image-1', hasKey: Boolean(g.apiKey) },
  };
}

/** GET /api/studio/config */
async function getConfig() {
  return view(read());
}

/** POST /api/studio/models  { which:'chat'|'image', baseUrl?, apiKey? } 拉取中转站模型列表 */
async function models(ctx) {
  const b = ctx.body || {};
  const st = read();
  const src = b.which === 'image' ? st.imageApi : st.chatApi;
  const baseUrl = String(b.baseUrl || src.baseUrl || '').trim();
  const kIn = String(b.apiKey || '').trim();
  const apiKey = (kIn && kIn.indexOf('****') < 0 ? kIn : src.apiKey) || ai.getConfig().apiKey;
  if (!baseUrl && !apiKey) return { ok: false, message: '请先填写 API 地址和 Key', code: 'studio.models' };
  try {
    const list = await ai.listModels({ baseUrl, apiKey });
    // 生图面板过滤一下常见的图片模型关键词，中转站命名不一律，只做提示不过滤死
    return { ok: true, models: list };
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'studio.models' };
  }
}

/**
 * POST /api/studio/config
 * { presets?:[{id?,name,prompt}], activePresetId?, imageModel?, size?, chatApi?, imageApi? }
 * presets 传入时整体覆盖（前端维护列表，简单可靠）
 */
async function saveConfig(ctx) {
  const b = ctx.body || {};
  const st = read();
  if (Array.isArray(b.presets)) {
    st.presets = b.presets
      .map((p) => ({
        id: p.id || newId(),
        name: String(p.name || '未命名预设').slice(0, 40),
        prompt: String(p.prompt || ''),
      }))
      .filter((p) => p.prompt.trim());
    if (!st.presets.length) st.presets = [DEFAULT_PRESET];
  }
  if (b.activePresetId && st.presets.some((p) => p.id === b.activePresetId)) {
    st.activePresetId = b.activePresetId;
  }
  if (!st.activePresetId || !st.presets.some((p) => p.id === st.activePresetId)) {
    st.activePresetId = st.presets[0].id;
  }
  if (b.imageModel) st.imageModel = String(b.imageModel).trim();
  if (b.size) st.size = String(b.size).trim();
  if (b.chatApi) st.chatApi = mergeApi(st.chatApi, b.chatApi);
  if (b.imageApi) st.imageApi = mergeApi(st.imageApi, b.imageApi);
  write(st);
  return view(st);
}

/* ------------------------------ 改写 ------------------------------ */

/** POST /api/studio/rewrite  { title, content, prompt } */
async function rewrite(ctx) {
  const b = ctx.body || {};
  const title = String(b.title || '').trim();
  const content = String(b.content || '').trim();
  const prompt = String(b.prompt || '').trim();
  if (!content) return { ok: false, message: '没有可改写的正文', code: 'studio.empty' };
  if (!prompt) return { ok: false, message: '请先填写改写提示词', code: 'studio.prompt' };

  try {
    const text = await ai.chat(
      [
        { role: 'system', content: prompt },
        {
          role: 'user',
          content:
            '【原文标题】' + (title || '（无）') + '\n\n【原文正文】\n' + content +
            '\n\n请按系统提示词改写，直接输出改写后的正文。',
        },
      ],
      { maxTokens: 1500, temperature: 1.0, api: read().chatApi }
    );
    if (!text) return { ok: false, message: '模型没有返回内容，请重试或换个提示词', code: 'studio.empty' };
    return { ok: true, text };
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'studio.rewrite' };
  }
}

/* ------------------------------ 生图 ------------------------------ */

/** GET /api/studio/car-images —— 列出本地车型参考图 */
async function carImages() {
  let names = [];
  try {
    names = fs
      .readdirSync(CAR_IMG_DIR)
      .filter((n) => CAR_EXT.test(n) && !n.startsWith('.'))
      .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  } catch (_) {
    return { ok: true, images: [] };
  }
  return {
    ok: true,
    images: names.map((n) => ({ name: n.replace(CAR_EXT, ''), url: '/carimg/' + encodeURIComponent(n) })),
  };
}

/** POST /api/studio/gen-image  { prompt, refImageUrls?:string[], refImageUrl?, model?, size? } */
async function genImage(ctx) {
  const b = ctx.body || {};
  const st = read();
  const prompt = String(b.prompt || '').trim();
  if (!prompt) return { ok: false, message: '请填写生图提示词', code: 'studio.image' };

  // 兼容旧参数：refImageUrl 单个 / refImageUrls 多个（文章图 + 车型图组合参考）
  let refs = Array.isArray(b.refImageUrls) ? b.refImageUrls : [];
  if (!refs.length && b.refImageUrl) refs = [String(b.refImageUrl)];
  refs = refs.map((u) => String(u || '').trim()).filter(Boolean).slice(0, 4);

  try {
    const buffers = [];
    for (const ref of refs) {
      let buf = null;
      if (ref.startsWith('/carimg/')) {
        // 本地车型图：直接读文件，不走网络抓取
        const file = path.join(CAR_IMG_DIR, path.basename(decodeURIComponent(ref.slice('/carimg/'.length))));
        try {
          if (CAR_EXT.test(file) && file.startsWith(CAR_IMG_DIR)) buf = fs.readFileSync(file);
        } catch (_) {
          buf = null;
        }
      } else {
        buf = await ai.imageToBuffer(ref);
      }
      if (buf) buffers.push(buf);
    }
    if (refs.length && !buffers.length) {
      return { ok: false, message: '参考图抓取失败，可改用「纯提示词生图」', code: 'studio.ref' };
    }
    const r = await ai.generateImage({
      prompt,
      model: b.model || st.imageApi.model || st.imageModel,
      size: b.size || st.size,
      refImageBuffers: buffers,
      api: st.imageApi,
    });
    return Object.assign({ ok: true }, r);
  } catch (e) {
    return { ok: false, message: e.message, code: e.code || 'studio.image' };
  }
}

/**
 * 供「写文章 / 话题文案」复用：服务端已保存（或代码默认）的对话 API 三件套。
 * 首页把 API 配置存在浏览器，服务端唯一可靠的对话配置就是这里。
 */
function chatApi() {
  const a = read().chatApi;
  if (!a || !a.apiKey || !a.model) return null;
  return { baseUrl: a.baseUrl, apiKey: a.apiKey, model: a.model };
}

module.exports = { getConfig, saveConfig, rewrite, genImage, carImages, models, chatApi };
