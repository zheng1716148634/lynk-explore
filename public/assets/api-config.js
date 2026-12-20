/* ------------------------------------------------------------------ */
/* API 配置（浏览器本地缓存）                                           */
/* 首页 /list 可编辑；其它页面以 view 模式挂载，只能查看                  */
/* 存储：localStorage['lynk.api.v1'] = { activeId, profiles: [...] }     */
/* ------------------------------------------------------------------ */
(function () {
  const { api, toast, esc, dropdown } = window.LX;
  const KEY = 'lynk.api.v1';
  const SEED_FLAG = KEY + '.seeded';

  const PRESETS = [
    ['OpenAI', 'https://api.openai.com/v1'],
    ['DeepSeek', 'https://api.deepseek.com/v1'],
    ['通义千问', 'https://dashscope.aliyuncs.com/compatible-mode/v1'],
    ['智谱 GLM', 'https://open.bigmodel.cn/api/paas/v4'],
    ['Ollama', 'http://127.0.0.1:11434/v1'],
  ];

  /* ------------------------------ 存储 ------------------------------ */

  function read() {
    let raw = {};
    try {
      raw = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    } catch (_) {
      raw = {};
    }
    const profiles = Array.isArray(raw.profiles)
      ? raw.profiles.filter((p) => p && p.id && (p.baseUrl || p.model))
      : [];
    let activeId = String(raw.activeId || '');
    if (!profiles.some((p) => p.id === activeId)) activeId = profiles[0] ? profiles[0].id : '';
    return { activeId, profiles };
  }

  function write(st) {
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({ activeId: st.activeId, profiles: st.profiles, updatedAt: Date.now() })
      );
      return true;
    } catch (_) {
      toast('浏览器不允许写入本地缓存，可能是隐私模式');
      return false;
    }
  }

  function active() {
    const st = read();
    return st.profiles.find((p) => p.id === st.activeId) || null;
  }

  /** 交给服务端用的三件套（服务端不落盘，只在这次请求里用） */
  function payload() {
    const p = active();
    if (!p) return null;
    return { baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model };
  }

  function mask(key) {
    const k = String(key || '');
    if (!k) return '';
    return k.length <= 8 ? '****' : k.slice(0, 4) + '****' + k.slice(-4);
  }

  function hostOf(url) {
    try {
      return new URL(url).host;
    } catch (_) {
      return String(url || '').replace(/^https?:\/\//, '').split('/')[0];
    }
  }

  function newId() {
    return 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function cleanName(s, fallback) {
    return String(s || '').trim() || fallback || '未命名配置';
  }

  /* ------------------------------ 面板 ------------------------------ */

  let mode = 'edit';
  let editingId = '';
  let els = null;
  let fabEl = null;
  let dotEl = null;
  let mounted = false;

  function tpl() {
    const chips = PRESETS.map(
      ([label, url]) =>
        '<button class="auto-chip" type="button" data-url="' + esc(url) + '">' + esc(label) + '</button>'
    ).join('');

    return (
      '<div class="auto-sheet-mask" id="lxApiMask" hidden>' +
      '<section class="auto-sheet" role="dialog" aria-modal="true" aria-labelledby="lxApiTitle">' +
      '<header class="auto-sheet-head">' +
      '<h2 id="lxApiTitle">API 配置</h2>' +
      '<button class="auto-sheet-x" type="button" data-close aria-label="关闭">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>' +
      '</button></header>' +
      '<div class="auto-sheet-body">' +
      '<div class="auto-sheet-sec">' +
      '<span class="auto-label">已保存的配置</span>' +
      '<button class="auto-link" type="button" data-new>＋ 新建一套</button>' +
      '</div>' +
      '<div class="auto-profiles" data-profiles></div>' +
      '<div data-edit>' +
      '<div class="auto-sheet-sec auto-sheet-sec-form">' +
      '<span class="auto-label" data-form-title>这套配置</span>' +
      '<button class="auto-link auto-link-danger" type="button" data-del style="display:none">删除这套</button>' +
      '</div>' +
      '<div class="auto-field">' +
      '<label class="auto-label auto-label-sm" for="lxPfName">名称</label>' +
      '<input class="auto-input" id="lxPfName" maxlength="40" placeholder="随便起个名，如 中转站 / DeepSeek" autocomplete="off" spellcheck="false" />' +
      '</div>' +
      '<div class="auto-field">' +
      '<label class="auto-label auto-label-sm" for="lxPfBaseUrl">API 地址</label>' +
      '<input class="auto-input" id="lxPfBaseUrl" placeholder="https://api.openai.com/v1" autocomplete="off" spellcheck="false" />' +
      '<div class="auto-chips" data-chips>' + chips + '</div>' +
      '</div>' +
      '<div class="auto-field">' +
      '<div class="auto-field-head">' +
      '<label class="auto-label auto-label-sm" for="lxPfKey">API Key</label>' +
      '<span class="auto-field-note" data-keyhint></span>' +
      '</div>' +
      '<div class="auto-input-group">' +
      '<input class="auto-input" id="lxPfKey" type="password" placeholder="sk-..." autocomplete="off" spellcheck="false" />' +
      '<button class="auto-inline-btn" type="button" data-models>获取模型</button>' +
      '</div>' +
      '</div>' +
      '<div class="auto-field">' +
      '<div class="auto-field-head">' +
      '<label class="auto-label auto-label-sm" for="lxPfModel">模型</label>' +
      '<span class="auto-field-note" data-modelcount></span>' +
      '</div>' +
      '<input class="auto-input" id="lxPfModel" placeholder="如 gpt-4o-mini / deepseek-chat" autocomplete="off" spellcheck="false" />' +
      '</div>' +
      '</div>' +
      '<p class="auto-kv-note" data-viewtip hidden>API 配置只能在首页（探索）右下角修改，这里仅查看。</p>' +
      '</div>' +
      '<footer class="auto-sheet-foot" data-foot-edit>' +
      '<button class="btn auto-sheet-cancel" type="button" data-close>取消</button>' +
      '<button class="btn btn-primary auto-sheet-ok" type="button" data-save>保存并使用</button>' +
      '</footer>' +
      '<footer class="auto-sheet-foot" data-foot-view hidden>' +
      '<a class="btn auto-sheet-cancel" href="/list">去首页配置</a>' +
      '<button class="btn btn-primary auto-sheet-ok" type="button" data-close>知道了</button>' +
      '</footer>' +
      '</section></div>'
    );
  }

  function build() {
    if (mounted) return;
    mounted = true;

    const wrap = document.createElement('div');
    wrap.innerHTML = tpl();
    const maskEl = wrap.firstChild;
    document.body.appendChild(maskEl);

    const q = (sel) => maskEl.querySelector(sel);
    els = {
      mask: maskEl,
      body: q('.auto-sheet-body'),
      profiles: q('[data-profiles]'),
      editBox: q('[data-edit]'),
      footEdit: q('[data-foot-edit]'),
      footView: q('[data-foot-view]'),
      viewTip: q('[data-viewtip]'),
      newBtn: q('[data-new]'),
      delBtn: q('[data-del]'),
      formTitle: q('[data-form-title]'),
      name: q('#lxPfName'),
      baseUrl: q('#lxPfBaseUrl'),
      key: q('#lxPfKey'),
      keyHint: q('[data-keyhint]'),
      modelsBtn: q('[data-models]'),
      model: q('#lxPfModel'),
      modelCount: q('[data-modelcount]'),
      saveBtn: q('[data-save]'),
    };
    els.picker = dropdown(els.model);

    if (mode === 'view') {
      els.editBox.hidden = true;
      els.footEdit.hidden = true;
      els.newBtn.hidden = true;
      els.footView.hidden = false;
      els.viewTip.hidden = false;
    }

    maskEl.addEventListener('click', (e) => {
      if (e.target === maskEl) close();
    });
    maskEl.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    if (mode === 'edit') {
      els.newBtn.addEventListener('click', () => edit(''));
      els.saveBtn.addEventListener('click', save);
      els.delBtn.addEventListener('click', remove);
      els.modelsBtn.addEventListener('click', fetchModels);
      els.profiles.addEventListener('click', (e) => {
        const item = e.target.closest('[data-id]');
        if (item) edit(item.getAttribute('data-id'));
      });
      maskEl.querySelector('[data-chips]').addEventListener('click', (e) => {
        const chip = e.target.closest('[data-url]');
        if (!chip) return;
        els.baseUrl.value = chip.getAttribute('data-url');
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.mask.hidden) close();
    });
  }

  let bound = false;

  function bindButton(button, dot) {
    if (bound) return;
    bound = true;
    fabEl = button || null;
    if (!fabEl) {
      fabEl = document.createElement('button');
      fabEl.type = 'button';
      fabEl.className = 'auto-fab api-fab';
      fabEl.setAttribute('aria-label', 'API 配置');
      fabEl.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">' +
        '<path d="M4.8 8.2h8M18.2 8.2h1M4.8 15.8h3.4M14.8 15.8h4.4" />' +
        '<circle cx="15.4" cy="8.2" r="2.2" /><circle cx="10.6" cy="15.8" r="2.2" /></svg>' +
        '<span class="auto-fab-dot"></span>';
      document.body.appendChild(fabEl);
    }
    dotEl = dot || fabEl.querySelector('.auto-fab-dot, .auto-config-dot');
    fabEl.addEventListener('click', open);
    window.addEventListener('storage', (e) => {
      if (e.key === KEY) refreshDot();
    });
  }

  function open() {
    build();
    els.mask.hidden = false;
    document.body.classList.add('auto-locked');
    render();
    if (mode === 'edit') {
      const st = read();
      edit(st.activeId);
    }
  }

  function close() {
    if (!els) return;
    els.mask.hidden = true;
    document.body.classList.remove('auto-locked');
    els.picker.close();
  }

  function refreshDot() {
    const st = read();
    const p = st.profiles.find((x) => x.id === st.activeId) || null;
    const ready = Boolean(p && p.model && p.apiKey);
    const warn = Boolean(p) && !ready;
    if (dotEl) {
      dotEl.classList.toggle('ok', ready);
      dotEl.classList.toggle('warn', warn);
    }
    if (fabEl) fabEl.classList.toggle('ok', ready);
    if (fabEl) {
      const label = p
        ? 'API 配置：' + (p.name || hostOf(p.baseUrl)) + ' · ' + (p.model || '未选模型')
        : 'API 配置：还没有配置';
      fabEl.setAttribute('title', label);
      fabEl.setAttribute('aria-label', label);
    }
  }

  function render() {
    const st = read();
    const box = els.profiles;

    if (!st.profiles.length) {
      box.innerHTML =
        '<div class="auto-profiles-empty">' +
        (mode === 'edit' ? '还没有配置，填下面这一套就能用' : '还没有配置，去首页（探索）右下角配一下') +
        '</div>';
      return;
    }

    box.innerHTML = st.profiles
      .map((p) => {
        const on = p.id === st.activeId;
        const sub = [p.model || '未选模型', hostOf(p.baseUrl), p.apiKey ? mask(p.apiKey) : '无 Key']
          .filter(Boolean)
          .join(' · ');
        const inner =
          '<span class="auto-profile-main"><b>' +
          esc(p.name || hostOf(p.baseUrl) || '未命名配置') +
          '</b><span>' +
          esc(sub) +
          '</span></span>' +
          (on ? '<span class="auto-profile-tag">使用中</span>' : '');
        return mode === 'edit'
          ? '<button class="auto-profile' + (on ? ' on' : '') + '" type="button" data-id="' + esc(p.id) + '">' + inner + '</button>'
          : '<div class="auto-profile' + (on ? ' on' : '') + '">' + inner + '</div>';
      })
      .join('');
  }

  /** 把某套配置读进表单；id 为空表示新建 */
  function edit(id) {
    if (mode !== 'edit') return;
    const st = read();
    const p = st.profiles.find((x) => x.id === id) || null;
    editingId = p ? p.id : '';

    els.name.value = p ? p.name : '';
    els.baseUrl.value = p ? p.baseUrl : '';
    els.key.value = '';
    els.key.placeholder = p && p.apiKey ? mask(p.apiKey) + '（留空则不修改）' : 'sk-...';
    els.keyHint.textContent = !p ? '本地模型可以留空' : p.apiKey ? '已存 ' + mask(p.apiKey) : '这套还没有 Key';
    els.model.value = p ? p.model : '';
    els.picker.setItems([]);
    els.picker.close();
    els.modelCount.textContent = '';
    els.delBtn.style.display = p ? '' : 'none';
    els.formTitle.textContent = p ? '编辑这套配置' : '新建一套';
    els.saveBtn.textContent = p ? '保存并使用' : '保存并启用';

    render();
    if (els.profiles && p) {
      els.profiles.querySelectorAll('[data-id]').forEach((el) => {
        el.classList.toggle('editing', el.getAttribute('data-id') === p.id);
      });
    }
  }

  async function fetchModels() {
    const baseUrl = els.baseUrl.value.trim();
    if (!baseUrl) {
      els.baseUrl.focus();
      toast('先填 API 地址');
      return;
    }
    const exist = read().profiles.find((x) => x.id === editingId);
    const apiKey = els.key.value.trim() || (exist && exist.apiKey) || '';
    els.modelsBtn.disabled = true;
    els.modelsBtn.textContent = '获取中…';
    try {
      const r = await api('/api/auto/models', { method: 'POST', body: { baseUrl, apiKey } });
      const list = r.models || [];
      if (!list.length) {
        toast('接口没返回模型列表，可以直接手填模型名');
        return;
      }
      els.picker.setItems(list);
      if (!els.model.value) {
        els.model.value =
          list.find((m) => /gpt-4o|gpt-4\.1|claude|qwen|glm|deepseek/i.test(m)) || list[0];
      }
      els.modelCount.textContent = '共 ' + list.length + ' 个';
      els.picker.open();
      toast('拿到 ' + list.length + ' 个模型，点模型框选一个');
    } catch (e) {
      toast(e.message);
    } finally {
      els.modelsBtn.disabled = false;
      els.modelsBtn.textContent = '获取模型';
    }
  }

  function save() {
    const baseUrl = els.baseUrl.value.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) {
      els.baseUrl.focus();
      toast('API 地址需要以 http(s):// 开头');
      return;
    }
    const model = els.model.value.trim();
    if (!model) {
      els.model.focus();
      toast('请先获取或填写模型');
      return;
    }

    const st = read();
    let p = st.profiles.find((x) => x.id === editingId) || null;
    const keyIn = els.key.value.trim();

    if (p) {
      p.baseUrl = baseUrl;
      p.model = model;
      p.name = cleanName(els.name.value, p.name || hostOf(baseUrl));
      if (keyIn && keyIn.indexOf('****') === -1) p.apiKey = keyIn;
      p.updatedAt = Date.now();
    } else {
      p = {
        id: newId(),
        name: cleanName(els.name.value, hostOf(baseUrl)),
        baseUrl,
        model,
        apiKey: keyIn,
        updatedAt: Date.now(),
      };
      st.profiles.push(p);
    }
    st.activeId = p.id;

    if (!write(st)) return;
    refreshDot();
    close();
    toast('已保存');

    // 同步到服务端存档：这样即使浏览器 localStorage 被清、或换设备/无痕打开，
    // 服务端的生成接口也能读到这套配置，避免"保存了却生成失败"。
    api('/api/auto/profile/save', {
      method: 'POST',
      body: {
        id: p.id,
        name: p.name,
        baseUrl: p.baseUrl,
        apiKey: p.apiKey,
        model: p.model,
        activate: true,
      },
    }).catch(function () {
      /* 同步失败不影响本地使用，生成接口已有兜底 */
    });
  }

  function remove() {
    if (!editingId) return;
    const st = read();
    const p = st.profiles.find((x) => x.id === editingId);
    if (!p) return;
    if (!window.confirm('删除「' + (p.name || hostOf(p.baseUrl)) + '」这套配置？')) return;
    st.profiles = st.profiles.filter((x) => x.id !== editingId);
    if (st.activeId === editingId) st.activeId = st.profiles[0] ? st.profiles[0].id : '';
    if (!write(st)) return;
    refreshDot();
    render();
    edit(st.activeId);
    toast('已删除');
  }

  /** 首次使用：把以前存在服务端的配置搬进 localStorage（仅本机可用） */
  async function seedFromServer() {
    if (sessionStorage.getItem(SEED_FLAG)) return;
    sessionStorage.setItem(SEED_FLAG, '1');
    try {
      const r = await api('/api/auto/config/export');
      if (!r || !r.ok || !r.api || (!r.api.apiKey && !r.api.model)) return;
      const st = read();
      if (st.profiles.length) return;
      const p = {
        id: newId(),
        name: r.name || '默认配置',
        baseUrl: r.api.baseUrl || '',
        apiKey: r.api.apiKey || '',
        model: r.api.model || '',
        updatedAt: Date.now(),
      };
      st.profiles.push(p);
      st.activeId = p.id;
      if (write(st)) {
        refreshDot();
        toast('已把之前的 API 配置存到本地缓存');
      }
    } catch (_) {
      /* 拿不到就算了，手动填 */
    }
  }

  function byRef(ref) {
    if (!ref) return null;
    if (typeof ref !== 'string') return ref;
    return document.getElementById(ref.replace(/^#/, '')) || document.querySelector(ref);
  }

  function mount(opts) {
    const o = opts || {};
    mode = o.mode === 'view' ? 'view' : 'edit';
    build();
    bindButton(byRef(o.button), byRef(o.dot));
    refreshDot();
    if (mode === 'edit') seedFromServer();
  }

  window.LXAPI = { mount, read, write, active, payload, mask, hostOf, refreshDot };
})();
