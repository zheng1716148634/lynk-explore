/* 改写工作台（桌面端）逻辑 */
(function () {
  const { api, toast, img, esc } = window.LX;

  const phone = document.getElementById('phone');
  const stHint = document.getElementById('stHint');
  const srcState = document.getElementById('srcState');
  const srcEmpty = document.getElementById('srcEmpty');
  const srcBody = document.getElementById('srcBody');
  const srcTitle = document.getElementById('srcTitle');
  const srcText = document.getElementById('srcText');
  const srcImgs = document.getElementById('srcImgs');
  const presetSel = document.getElementById('presetSel');
  const presetName = document.getElementById('presetName');
  const promptText = document.getElementById('promptText');
  const rwState = document.getElementById('rwState');
  const outText = document.getElementById('outText');
  const igRef = document.getElementById('igRef');
  const igPrompt = document.getElementById('igPrompt');
  const igSize = document.getElementById('igSize');
  const igOut = document.getElementById('igOut');
  const carGallery = document.getElementById('carGallery');
  const carCount = document.getElementById('carCount');

  // API 配置（改写 / 生图各一套，可分别适配不同中转站）
  const apiEls = {
    chat: {
      base: document.getElementById('rwApiBase'),
      key: document.getElementById('rwApiKey'),
      model: document.getElementById('rwApiModel'),
      fetch: document.getElementById('rwFetchModels'),
      save: document.getElementById('rwSaveApi'),
      note: document.getElementById('rwApiNote'),
      pick: document.getElementById('rwModelPick'),
    },
    image: {
      base: document.getElementById('igApiBase'),
      key: document.getElementById('igApiKey'),
      model: document.getElementById('igApiModel'),
      fetch: document.getElementById('igFetchModels'),
      save: document.getElementById('igSaveApi'),
      note: document.getElementById('igApiNote'),
      pick: document.getElementById('igModelPick'),
    },
  };

  let currentArticleId = '';
  let refImage = ''; // 原文图片的原始 URL，作为生图参考
  let carSelected = []; // 勾选的本地车型图 URL（可多张，跨文章保留）
  let presets = [];
  let activePresetId = '';

  /* ---------------- 大图查看 ---------------- */

  // 生图默认提示词：保留文章场景，把车换成参考图中的车型，禁止车型形变
  const DEFAULT_IG_PROMPT =
    '第一张参考图是需要保留画面的场景原图，后面的参考图是我自己的车（前脸/侧面/后面等多角度实拍）。请生成一张新图：\n' +
    '1. 场景、背景、构图、光线氛围和机位视角完全沿用第一张场景原图，只把画面中的车辆替换为我参考图中的车；\n' +
    '2. 车辆的外观必须严格还原参考图：颜色、车标、格栅、大灯造型、轮毂、车身线条和比例都不得改动，不得拉伸、变形或风格化改造车型；\n' +
    '3. 让车辆以与场景匹配的透视角度出现（参考图中角度最接近的一个视角为主），车漆与环境光、地面阴影、周边反射自然融合，像在同一场景实拍；\n' +
    '4. 画面为真实摄影质感，无水印、无文字、无多余车辆，原车的所有特征彻底移除。';
  if (!igPrompt.value) igPrompt.value = DEFAULT_IG_PROMPT;

  const lightbox = document.getElementById('lightbox');
  const lbImg = document.getElementById('lbImg');
  const lbCap = document.getElementById('lbCap');
  const lbDownload = document.getElementById('lbDownload');

  function openLightbox(src, cap, fileName) {
    lbImg.src = src;
    lbCap.textContent = cap || '';
    lbDownload.href = src;
    lbDownload.download = fileName || (cap || 'image') + '.jpg';
    lightbox.hidden = false;
  }
  function closeLightbox() {
    lightbox.hidden = true;
    lbImg.src = '';
  }
  document.getElementById('lbClose').addEventListener('click', closeLightbox);
  lightbox.addEventListener('click', (e) => {
    if (e.target === lightbox) closeLightbox();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeLightbox();
  });

  /* ---------------- 手机 iframe 联动：检测进入文章 ---------------- */

  function articleIdFromHref(href) {
    try {
      const u = new URL(href, location.origin);
      if (/\/article\/?$/.test(u.pathname) || u.pathname === '/article.html') {
        return u.searchParams.get('id') || '';
      }
    } catch (_) {}
    return '';
  }

  function syncFromPhone() {
    let href = '';
    try {
      href = phone.contentWindow.location.href;
    } catch (_) {
      return; // 跨域或尚未就绪
    }
    const id = articleIdFromHref(href);
    if (id && id !== currentArticleId) {
      loadArticle(id);
    } else if (!id && !currentArticleId) {
      stHint.textContent = '在左侧手机里打开一篇文章，右侧会自动带出内容';
    }
  }

  phone.addEventListener('load', syncFromPhone);
  // 兜底轮询：极少数情况下 load 事件与 SPA 改址不同步
  setInterval(syncFromPhone, 1200);

  document.getElementById('phoneHome').addEventListener('click', () => {
    phone.src = '/list';
  });
  document.getElementById('phoneBack').addEventListener('click', () => {
    try { phone.contentWindow.history.back(); } catch (_) {}
  });
  document.getElementById('reloadPhone').addEventListener('click', () => {
    try { phone.contentWindow.location.reload(); } catch (_) {}
  });

  /* ---------------- 拉取并解析文章 ---------------- */

  async function loadArticle(id) {
    currentArticleId = id;
    srcState.textContent = '加载中…';
    srcState.classList.add('busy');
    stHint.textContent = '正在读取这篇文章…';
    try {
      const r = await api('/api/explore/article?id=' + encodeURIComponent(id));
      const a = r.article || {};
      const parsed = parseDetail(a.detail || '');
      srcTitle.value = a.title || '';
      srcText.value = parsed.text || a.desc || '';
      renderSourceImages(parsed.images);
      srcEmpty.hidden = true;
      srcBody.hidden = false;
      srcState.textContent = '已载入 · ' + parsed.images.length + ' 张图';
      srcState.classList.remove('busy');
      stHint.textContent = '已带出原文，可直接改写；点图片缩略图设为生图参考';
    } catch (e) {
      currentArticleId = '';
      srcState.textContent = '读取失败';
      srcState.classList.remove('busy');
      toast('文章读取失败：' + e.message);
    }
  }

  function parseDetail(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const images = [];
    doc.body.querySelectorAll('img').forEach((im) => {
      const src = im.getAttribute('src') || '';
      if (src && !/^data:/i.test(src) && images.indexOf(src) < 0) images.push(src);
    });
    let text;
    const ps = doc.body.querySelectorAll('p');
    if (ps.length) {
      text = Array.prototype.map
        .call(ps, (p) => p.textContent.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join('\n\n');
    } else {
      text = (doc.body.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    }
    return { text, images };
  }

  function renderSourceImages(urls) {
    refImage = '';
    refImageDims = '';
    srcImgs.innerHTML = urls
      .map((u, i) => '<div class="src-img" data-src="' + esc(u) + '" data-i="' + i + '"><img src="' + esc(img(u)) + '" alt="" loading="lazy" /><span class="ref-badge">参考</span><button class="zoom-btn" type="button" title="查看大图">⤢</button><button class="dl-btn" type="button" title="下载图片">⤓</button></div>')
      .join('');
    srcImgs.querySelectorAll('.zoom-btn').forEach((z) => {
      z.addEventListener('click', (e) => {
        e.stopPropagation();
        const tile = z.parentElement;
        openLightbox(tile.querySelector('img').src, '文章原图 ' + (+tile.dataset.i + 1), articleFileName(urls[+tile.dataset.i], +tile.dataset.i));
      });
    });
    srcImgs.querySelectorAll('.dl-btn').forEach((z) => {
      z.addEventListener('click', (e) => {
        e.stopPropagation();
        const tile = z.parentElement;
        downloadProxied(tile.querySelector('img').src, articleFileName(urls[+tile.dataset.i], +tile.dataset.i));
      });
    });
    srcImgs.querySelectorAll('.src-img').forEach((el) => {
      el.addEventListener('click', () => {
        const on = el.classList.contains('ref');
        srcImgs.querySelectorAll('.src-img').forEach((x) => x.classList.remove('ref'));
        refImage = on ? '' : el.dataset.src;
        if (on) {
          refImageDims = '';
        } else {
          el.classList.add('ref');
          pickSizeFromImage(el.querySelector('img'));
        }
        updateRefSummary();
      });
    });
    updateRefSummary();
  }

  /* ---------------- 图片下载 ---------------- */

  function articleFileName(url, i) {
    const m = String(url || '').match(/\.(jpe?g|png|webp|gif)(\?|$)/i);
    return 'article-' + (i + 1) + '.' + (m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg');
  }

  // 走同源代理取 blob 再触发下载，保证文件名可控、远程站防盗链也不影响
  async function downloadProxied(src, name) {
    try {
      const resp = await fetch(src);
      const blob = await resp.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('已下载 ' + name);
    } catch (e) {
      toast('下载失败：' + e.message);
    }
  }

  // 按文章原图的真实宽高比，自动选最接近的生图尺寸档位
  let refImageDims = '';
  function pickSizeFromImage(im) {
    if (!im.naturalWidth || !im.naturalHeight) {
      im.addEventListener('load', () => pickSizeFromImage(im), { once: true });
      return;
    }
    refImageDims = im.naturalWidth + '×' + im.naturalHeight;
    const r = im.naturalWidth / im.naturalHeight;
    igSize.value = r < 0.9 ? '1024x1536' : r > 1.1 ? '1536x1024' : '1024x1024';
  }

  /* ---------------- 本地车型图库 ---------------- */

  async function loadCarImages() {
    try {
      const r = await api('/api/studio/car-images');
      const list = r.images || [];
      carCount.textContent = list.length ? list.length + ' 张车型图' : '未找到车型图';
      carGallery.innerHTML = list
        .map((it) => '<div class="car-item" data-url="' + esc(it.url) + '"><img src="' + esc(it.url) + '" alt="' + esc(it.name) + '" loading="lazy" /><span class="car-name">' + esc(it.name) + '</span><span class="car-check">✓</span><button class="zoom-btn" type="button" title="查看大图">⤢</button></div>')
        .join('');
      carGallery.querySelectorAll('.zoom-btn').forEach((z) => {
        z.addEventListener('click', (e) => {
          e.stopPropagation();
          const cn = z.parentElement.querySelector('.car-name').textContent;
          openLightbox(z.parentElement.querySelector('img').src, '车型图 · ' + cn, cn + '.png');
        });
      });
      carGallery.querySelectorAll('.car-item').forEach((el) => {
        el.addEventListener('click', () => {
          const url = el.dataset.url;
          const i = carSelected.indexOf(url);
          if (i >= 0) carSelected.splice(i, 1);
          else carSelected.push(url);
          el.classList.toggle('on', i < 0);
          updateRefSummary();
        });
      });
    } catch (e) {
      carCount.textContent = '车型图读取失败';
    }
  }

  function updateRefSummary() {
    const parts = [];
    if (refImage) parts.push('文章原图 1 张');
    if (carSelected.length) parts.push('车型图 ' + carSelected.length + ' 张');
    if (!parts.length) {
      igRef.textContent = '未选参考图 —— 点原文缩略图或勾选车型图（也可直接纯提示词生图）';
      igRef.classList.remove('has');
    } else {
      let sizeNote = '';
      if (refImage && refImageDims) {
        const label = igSize.value === '1024x1536' ? '竖图' : igSize.value === '1536x1024' ? '横图' : '方图';
        sizeNote = '（原图 ' + refImageDims + '，已自动选' + label + ' ' + igSize.value + '）';
      }
      igRef.textContent = '本次参考：' + parts.join(' + ') + sizeNote + ' —— 生成时把这些图一起给模型作参考';
      igRef.classList.add('has');
    }
  }

  /* ---------------- 提示词预设 ---------------- */

  async function loadConfig() {
    try {
      const c = await api('/api/studio/config');
      presets = c.presets || [];
      activePresetId = c.activePresetId || (presets[0] && presets[0].id) || '';
      if (c.size) igSize.value = c.size;
      fillApiForm('chat', c.chatApi, c.fallback && { baseUrl: c.fallback.baseUrl, model: c.fallback.model, hasKey: c.fallback.hasKey });
      fillApiForm('image', c.imageApi, c.fallback && { baseUrl: c.fallback.baseUrl, model: c.fallback.imageModel, hasKey: c.fallback.hasKey });
      renderPresetSel();
    } catch (e) {
      toast('提示词配置读取失败：' + e.message);
    }
  }

  /* ---------------- API 配置（中转站适配） ---------------- */

  function fillApiForm(which, saved, fallback) {
    const el = apiEls[which];
    saved = saved || {};
    el.base.value = saved.baseUrl || '';
    el.key.value = '';
    el.key.placeholder = saved.hasKey ? '已保存（' + (saved.apiKeyMasked || '****') + '），留空则不修改' : 'API Key';
    el.model.value = saved.model || '';
    if (!el.model.value && fallback && fallback.model) el.model.placeholder = '留空用默认：' + fallback.model;
    el.note.textContent = saved.hasKey || saved.baseUrl
      ? '已保存这套中转配置'
      : fallback && fallback.hasKey
        ? '未配置：暂用 ai.js 全局默认（' + (fallback.baseUrl || '') + '）'
        : '未配置，且全局默认也没有 Key —— 请先填写';
  }

  function bindApiForm(which) {
    const el = apiEls[which];

    // 下拉选中后填回模型输入框（输入框仍是最终生效值，可继续手改）
    el.pick.addEventListener('change', () => {
      if (el.pick.value) el.model.value = el.pick.value;
    });

    el.fetch.addEventListener('click', async () => {
      el.fetch.disabled = true;
      el.note.textContent = '正在拉取模型列表…';
      try {
        const r = await api('/api/studio/models', {
          method: 'POST',
          body: {
            which,
            baseUrl: el.base.value.trim(),
            apiKey: el.key.value.trim(),
          },
        });
        if (!r.ok) throw new Error(r.message || '拉取失败');
        const names = r.models || [];
        if (!names.length) {
          el.note.textContent = '这个中转站没有返回任何模型，可直接手填模型名';
          return;
        }
        el.pick.innerHTML =
          '<option value="">从列表选择…</option>' +
          names.map((m) => '<option value="' + esc(m) + '">' + esc(m) + '</option>').join('');
        el.pick.hidden = false;
        el.note.textContent = '拿到 ' + names.length + ' 个模型，点下拉选择或继续手填';
      } catch (e) {
        el.note.textContent = '拉取模型失败：' + e.message;
      } finally {
        el.fetch.disabled = false;
      }
    });

    el.save.addEventListener('click', async () => {
      const patch = { baseUrl: el.base.value.trim(), model: el.model.value.trim() };
      if (el.key.value.trim()) patch.apiKey = el.key.value.trim();
      try {
        const body = which === 'chat' ? { chatApi: patch } : { imageApi: patch, imageModel: patch.model };
        const c = await api('/api/studio/config', { method: 'POST', body });
        fillApiForm(which, c[which === 'chat' ? 'chatApi' : 'imageApi'], null);
        apiEls[which].key.value = '';
        toast((which === 'chat' ? '改写' : '生图') + ' API 配置已保存');
      } catch (e) {
        toast('保存失败：' + e.message);
      }
    });
  }

  function renderPresetSel() {
    presetSel.innerHTML = presets
      .map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>')
      .join('');
    const cur = presets.find((p) => p.id === activePresetId) || presets[0];
    if (cur) {
      presetSel.value = cur.id;
      presetName.value = cur.name;
      promptText.value = cur.prompt;
      activePresetId = cur.id;
    }
  }

  presetSel.addEventListener('change', () => {
    const p = presets.find((x) => x.id === presetSel.value);
    if (!p) return;
    activePresetId = p.id;
    presetName.value = p.name;
    promptText.value = p.prompt;
  });

  document.getElementById('newPreset').addEventListener('click', () => {
    const p = { id: 'p_' + Date.now().toString(36), name: '新预设', prompt: '' };
    presets.push(p);
    activePresetId = p.id;
    renderPresetSel();
    presetName.value = '';
    promptText.value = '';
    presetName.focus();
  });

  document.getElementById('savePreset').addEventListener('click', async () => {
    const name = (presetName.value || '未命名预设').trim();
    const prompt = promptText.value.trim();
    let p = presets.find((x) => x.id === activePresetId);
    if (!p) {
      p = { id: 'p_' + Date.now().toString(36), name, prompt };
      presets.push(p);
      activePresetId = p.id;
    } else {
      p.name = name;
      p.prompt = prompt;
    }
    if (!prompt) return toast('提示词是空的，先写点内容再保存');
    try {
      const c = await api('/api/studio/config', {
        method: 'POST',
        body: { presets, activePresetId, size: igSize.value },
      });
      presets = c.presets || presets;
      renderPresetSel();
      toast('预设已保存');
    } catch (e) {
      toast('保存失败：' + e.message);
    }
  });

  document.getElementById('delPreset').addEventListener('click', async () => {
    if (presets.length <= 1) return toast('至少保留一套预设');
    presets = presets.filter((x) => x.id !== activePresetId);
    activePresetId = presets[0].id;
    try {
      await api('/api/studio/config', { method: 'POST', body: { presets, activePresetId } });
      renderPresetSel();
      toast('已删除该预设');
    } catch (e) {
      toast('删除失败：' + e.message);
    }
  });

  /* ---------------- 改写 ---------------- */

  const doRewrite = document.getElementById('doRewrite');
  doRewrite.addEventListener('click', async () => {
    const content = srcText.value.trim();
    const prompt = promptText.value.trim();
    if (!content) return toast('左侧还没有原文，先在手机里打开一篇文章');
    if (!prompt) return toast('请填写改写提示词');
    doRewrite.disabled = true;
    rwState.textContent = '改写中，请稍候…';
    rwState.classList.add('busy');
    try {
      const r = await api('/api/studio/rewrite', {
        method: 'POST',
        body: { title: srcTitle.value.trim(), content, prompt },
      });
      if (!r.ok) throw new Error(r.message || '改写失败');
      outText.value = r.text;
      rwState.textContent = '完成 · ' + r.text.length + ' 字';
      rwState.classList.remove('busy');
    } catch (e) {
      rwState.textContent = '失败';
      rwState.classList.remove('busy');
      toast('改写失败：' + e.message);
    } finally {
      doRewrite.disabled = false;
    }
  });

  document.getElementById('copyOut').addEventListener('click', async () => {
    if (!outText.value.trim()) return toast('还没有改写结果');
    try {
      await navigator.clipboard.writeText(outText.value);
      toast('已复制全文');
    } catch (_) {
      outText.select();
      document.execCommand('copy');
      toast('已复制全文');
    }
  });

  /* ---------------- 生图 ---------------- */

  const doGen = document.getElementById('doGen');
  doGen.addEventListener('click', async () => {
    const prompt = igPrompt.value.trim();
    if (!prompt) return toast('请填写生图提示词');
    doGen.disabled = true;
    const slot = document.createElement('div');
    slot.className = 'ig-item';
    slot.innerHTML = '<div class="ig-loading"><span class="spinner"></span>生成中（约 10~60 秒）…</div>';
    igOut.insertBefore(slot, igOut.firstChild);
    try {
      const refs = (refImage ? [refImage] : []).concat(carSelected);
      const r = await api('/api/studio/gen-image', {
        method: 'POST',
        body: {
          prompt,
          refImageUrls: refs,
          model: apiEls.image.model.value.trim(),
          size: igSize.value,
        },
      });
      if (!r.ok) throw new Error(r.message || '生图失败');
      const src = r.dataUrl || r.url;
      slot.innerHTML =
        '<img src="' + esc(src) + '" alt="生成图" />' +
        '<div class="ig-bar">' +
        '<a href="' + esc(src) + '" download="lynk-generated.png">下载</a>' +
        '<button type="button">复制图</button>' +
        '</div>';
      slot.querySelector('img').addEventListener('click', () => openLightbox(src, '生成图 · ' + prompt.slice(0, 40), 'generated-' + Date.now() + '.png'));
      slot.querySelector('button').addEventListener('click', async () => {
        try {
          const blob = await (await fetch(src)).blob();
          await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
          toast('图片已复制到剪贴板');
        } catch (e) {
          toast('复制失败，可直接右键/长按保存图片');
        }
      });
    } catch (e) {
      slot.remove();
      toast('生图失败：' + e.message);
    } finally {
      doGen.disabled = false;
    }
  });

  // 手动改尺寸档位时同步摘要文案
  igSize.addEventListener('change', updateRefSummary);

  bindApiForm('chat');
  bindApiForm('image');
  loadConfig();
  loadCarImages();
})();
