/* AI 自动评论控制台 */
(function () {
  const { api, toast, esc } = window.LX;
  const $ = (id) => document.getElementById(id);

  const state = {
    loggedIn: false,
    running: false,
    polling: null,
    lastLogKey: '',
    coolingUntil: 0,
    dirty: false,
    savedText: '',
    profiles: [],
    activeId: '',
    editingId: '',
    pfModels: [],
  };

  /** 底部操作条上的小状态行 */
  function setSaveTip(text, dirty, live) {
    const el = $('saveTip');
    el.textContent = text || '';
    el.classList.toggle('dirty', Boolean(dirty));
    el.classList.toggle('live', Boolean(live));
    state.dirty = Boolean(dirty);
  }

  function markDirty() {
    if (state.dirty) return;
    setSaveTip('有未保存的改动', true);
  }

  /** 文本框按内容自适应高度 */
  function autoGrow(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.max(el.scrollHeight, 66) + 'px';
  }

  /* ---------------- 配置读写 ---------------- */

  function fill(cfg) {
    $('temperature').value = cfg.temperature;
    $('tempVal').textContent = Number(cfg.temperature).toFixed(2);
    $('minLen').value = cfg.minLen;
    $('maxLen').value = cfg.maxLen;
    $('persona').value = cfg.persona || '';
    $('style').value = cfg.style || '';
    $('vision').checked = Boolean(cfg.vision);
    $('emoji').checked = Boolean(cfg.emoji);
    $('minDelaySec').value = cfg.minDelaySec;
    $('maxDelaySec').value = cfg.maxDelaySec;
    $('maxPerRun').value = cfg.maxPerRun;
    $('dryRun').checked = Boolean(cfg.dryRun);
    $('skipCommented').checked = Boolean(cfg.skipCommented);
    $('onlyWithImage').checked = Boolean(cfg.onlyWithImage);
    renderApiFab(cfg);
  }

  function collect() {
    return {
      temperature: Number($('temperature').value),
      minLen: Number($('minLen').value),
      maxLen: Number($('maxLen').value),
      persona: $('persona').value,
      style: $('style').value,
      vision: $('vision').checked,
      emoji: $('emoji').checked,
      minDelaySec: Number($('minDelaySec').value),
      maxDelaySec: Number($('maxDelaySec').value),
      maxPerRun: Number($('maxPerRun').value),
      dryRun: $('dryRun').checked,
      skipCommented: $('skipCommented').checked,
      onlyWithImage: $('onlyWithImage').checked,
    };
  }

  async function loadConfig() {
    try {
      const r = await api('/api/auto/config');
      fill(r.config);
      if (typeof r.commentedCount === 'number') {
        $('commentedCount').textContent = r.commentedCount ? '（' + r.commentedCount + '）' : '';
      }
    } catch (e) {
      toast(e.message);
    }
  }

  async function save(silent) {
    const cfg = collect();
    const btn = $('saveBtn');
    if (!silent) {
      btn.disabled = true;
      btn.textContent = '保存中…';
    }
    try {
      const r = await api('/api/auto/config', { method: 'POST', body: cfg });
      fill(r.config);
      autoGrow($('persona'));
      autoGrow($('style'));
      state.savedText = '已保存 · ' + new Date().toLocaleTimeString();
      setSaveTip(state.savedText, false, false);
      if (!silent) toast('设置已保存');
      return true;
    } catch (e) {
      setSaveTip('', false);
      toast(e.message);
      return false;
    } finally {
      if (!silent) {
        btn.disabled = false;
        btn.textContent = '保存设置';
      }
    }
  }

  /* ---------------- API 悬浮球 ---------------- */

  function activeProfile() {
    return state.profiles.find((p) => p.id === state.activeId) || null;
  }

  function renderApiFab(cfg) {
    state.profiles = (cfg && cfg.profiles) || [];
    state.activeId = (cfg && cfg.activeId) || '';
    const p = activeProfile();
    const fab = $('apiOpenBtn');
    const dot = $('apiDot');

    const ready = Boolean(p && p.model);

    // 球上没有文字，把「用的是哪套」放进 title / aria-label
    let label = 'API 配置';
    if (p) {
      const bits = [p.name || p.host || '未命名配置', p.model || '未选模型'];
      // 名字本身就是域名时不再重复显示
      if (p.host && p.name !== p.host) bits.push(p.host);
      label += '：' + bits.join(' · ');
    } else {
      label += '：还没有配置，点这里填地址、Key 和模型';
    }

    fab.classList.toggle('ok', ready);
    fab.title = label;
    fab.setAttribute('aria-label', label);

    dot.classList.toggle('ok', ready);
    dot.classList.toggle('warn', Boolean(p) && !ready);
  }

  /* ---------------- API 配置面板 ---------------- */

  const MODEL_SENTINEL = '__manual__';

  function openSheet() {
    $('apiSheetMask').hidden = false;
    document.body.classList.add('auto-locked');
    renderProfiles();
    editProfile(state.activeId);
  }

  function closeSheet() {
    $('apiSheetMask').hidden = true;
    document.body.classList.remove('auto-locked');
    state.pfModels = [];
  }

  function renderProfiles() {
    const box = $('apiProfiles');
    if (!state.profiles.length) {
      box.innerHTML = '<div class="auto-profiles-empty">还没有保存过配置，填下面这一套就能用</div>';
      $('apiNewBtn').style.display = 'none';
      return;
    }
    $('apiNewBtn').style.display = '';
    box.innerHTML = state.profiles
      .map((p) => {
        const on = p.id === state.activeId;
        const ed = p.id === state.editingId;
        return (
          '<button class="auto-profile' +
          (on ? ' on' : '') +
          (ed ? ' editing' : '') +
          '" type="button" data-id="' +
          esc(p.id) +
          '">' +
          '<span class="auto-profile-main">' +
          '<b>' +
          esc(p.name || p.host || '未命名配置') +
          '</b>' +
          '<span>' +
          esc(p.model || '未选模型') +
          (p.hasKey ? '' : ' · 无 Key') +
          '</span>' +
          '</span>' +
          (on ? '<span class="auto-profile-tag">使用中</span>' : '') +
          '</button>'
        );
      })
      .join('');
  }

  /** 把某套配置读进表单；id 为空表示「新建」 */
  function editProfile(id) {
    const p = state.profiles.find((x) => x.id === id) || null;
    state.editingId = p ? p.id : '';

    $('pfName').value = p ? p.name : '';
    $('pfBaseUrl').value = p ? p.baseUrl : '';
    $('pfKey').value = '';
    $('pfKey').placeholder = p && p.hasKey ? p.apiKeyMasked + '（留空则不修改）' : 'sk-...';
    $('pfKeyHint').textContent = !p ? '本地模型可留空' : p.hasKey ? '已存 ' + p.apiKeyMasked : '这套还没有 Key';
    $('pfModel').value = p ? p.model : '';

    state.pfModels = [];
    $('pfModelList').innerHTML = '';
    $('pfModel').style.display = '';
    pfPicker([]);

    $('apiDeleteBtn').style.display = p ? '' : 'none';
    $('apiFormTitle').textContent = p ? '编辑这套配置' : '新建一套';
    $('apiSaveProfileBtn').textContent = p ? '保存并使用' : '保存并启用';
    renderProfiles();
  }

  /* 模型下拉（面板内） */

  function pfPicker(list) {
    state.pfModels = list;
    const wrap = $('pfPickerWrap');
    const sel = $('pfModelSelect');
    const input = $('pfModel');

    if (!list.length) {
      wrap.style.display = 'none';
      input.style.display = '';
      $('pfManualBtn').style.display = 'none';
      $('pfModelCount').textContent = '';
      sel.innerHTML = '';
      return;
    }

    const cur = input.value.trim();
    const opts = list.slice();
    if (cur && opts.indexOf(cur) === -1) opts.unshift(cur);

    sel.innerHTML =
      (cur ? '' : '<option value="">选择模型（共 ' + opts.length + ' 个）</option>') +
      opts.map((m) => '<option value="' + esc(m) + '">' + esc(m) + '</option>').join('') +
      '<option value="' + MODEL_SENTINEL + '">手动填写…</option>';
    sel.value = cur || '';

    wrap.style.display = '';
    input.style.display = 'none';
    $('pfManualBtn').style.display = 'none';
    $('pfModelCount').textContent = '共 ' + list.length + ' 个';
  }

  function pfUseManual() {
    $('pfPickerWrap').style.display = 'none';
    $('pfModel').style.display = '';
    $('pfModelCount').textContent = '';
    if (state.pfModels.length) {
      $('pfManualBtn').textContent = '改用下拉选择';
      $('pfManualBtn').style.display = '';
    } else {
      $('pfManualBtn').style.display = 'none';
    }
    $('pfModel').focus({ preventScroll: true });
  }

  async function pfFetchModels() {
    const btn = $('pfModelsBtn');
    const baseUrl = $('pfBaseUrl').value.trim();
    if (!baseUrl) {
      $('pfBaseUrl').focus();
      toast('先填 API 地址');
      return;
    }
    btn.disabled = true;
    btn.textContent = '获取中…';
    try {
      const r = await api('/api/auto/models', {
        method: 'POST',
        body: {
          baseUrl,
          apiKey: $('pfKey').value.trim(),
          profileId: state.editingId || undefined,
        },
      });
      const list = r.models || [];
      if (!list.length) {
        toast('接口没有返回模型列表，可以直接手填模型名');
        return;
      }
      $('pfModelList').innerHTML = list.map((m) => '<option value="' + esc(m) + '"></option>').join('');
      if (!$('pfModel').value) {
        $('pfModel').value =
          list.find((m) => /gpt-4o|gpt-4\.1|claude|qwen-vl|glm-4v|doubao|deepseek/i.test(m)) || list[0];
      }
      pfPicker(list);
      toast('拿到 ' + list.length + ' 个模型，选一个');
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '获取模型';
    }
  }

  /* 面板动作 */

  async function saveProfileFromSheet() {
    const body = {
      name: $('pfName').value.trim(),
      baseUrl: $('pfBaseUrl').value.trim(),
      apiKey: $('pfKey').value.trim(),
      model: $('pfModel').value.trim(),
    };
    if (state.editingId) body.id = state.editingId;

    if (!body.baseUrl) {
      $('pfBaseUrl').focus();
      toast('请填写 API 地址');
      return;
    }
    if (!body.model) {
      const pickerOpen = $('pfPickerWrap').style.display !== 'none';
      (pickerOpen ? $('pfModelSelect') : $('pfModel')).focus();
      toast('先选一个模型，或点「获取模型」拉列表');
      return;
    }

    const btn = $('apiSaveProfileBtn');
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      const r = await api('/api/auto/profile/save', { method: 'POST', body });
      renderApiFab(r.config);
      closeSheet();
      toast('已切换到「' + (r.config.activeName || '新配置') + '」');
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = state.editingId ? '保存并使用' : '保存并启用';
    }
  }

  async function activateProfile(id) {
    try {
      const r = await api('/api/auto/profile/activate', { method: 'POST', body: { id } });
      renderApiFab(r.config);
      editProfile(id);
      toast('已切换到「' + (r.config.activeName || '这套配置') + '」');
    } catch (e) {
      toast(e.message);
    }
  }

  async function deleteProfileFromSheet() {
    if (!state.editingId) return;
    const p = state.profiles.find((x) => x.id === state.editingId);
    const label = (p && (p.name || p.host)) || '这套配置';
    if (!confirm('删除「' + label + '」？只删本地保存的地址和 Key，不影响账号。')) return;
    try {
      const r = await api('/api/auto/profile/delete', { method: 'POST', body: { id: state.editingId } });
      renderApiFab(r.config);
      state.pfModels = [];
      editProfile(r.config.activeId || '');
      toast('已删除');
    } catch (e) {
      toast(e.message);
    }
  }

  /* ---------------- 预览 ---------------- */

  async function preview() {
    if (!ensureApi()) return;
    const btn = $('previewBtn');
    btn.disabled = true;
    btn.textContent = '生成中…';
    try {
      await save(true);
      const r = await api('/api/auto/preview', { method: 'POST', body: {} });
      $('previewBox').style.display = '';
      $('previewText').textContent = r.comment || '（没有生成出内容）';
      $('previewMeta').textContent =
        (r.title ? '《' + r.title + '》 · ' : '') + '参考图片 ' + (r.images || 0) + ' 张';
      $('previewBox').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      toast('生成完成');
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '试生成一条（不发送）';
    }
  }

  /* ---------------- 启停 ---------------- */

  /** 没有可用的 API 配置时，直接弹出面板，而不是等服务端报错 */
  function ensureApi() {
    const p = activeProfile();
    if (p && p.model) return true;
    openSheet();
    toast(p ? '这套配置还没选模型，补上再开始' : '先添加一套 API 配置');
    return false;
  }

  async function start() {
    if (!ensureApi()) return;
    const btn = $('startBtn');
    btn.disabled = true;
    btn.textContent = '启动中…';
    const ok = await save(true);
    if (!ok) {
      btn.disabled = false;
      btn.textContent = '开始自动评论';
      return;
    }
    try {
      await api('/api/auto/start', { method: 'POST', body: {} });
      toast('已开始');
      pollNow();
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '开始自动评论';
    }
  }

  async function stop() {
    try {
      await api('/api/auto/stop', { method: 'POST', body: {} });
      toast('已发送停止指令');
    } catch (e) {
      toast(e.message);
    }
  }

  async function resetState() {
    if (!confirm('清空「已评论过」的记录后，之前评论过的文章会被再次评论。确定吗？')) return;
    try {
      const r = await api('/api/auto/reset', { method: 'POST', body: {} });
      toast(r.message || '已清空');
      $('commentedCount').textContent = '';
    } catch (e) {
      toast(e.message);
    }
  }

  /* ---------------- 状态轮询 ---------------- */

  /** 已运行时长，给状态副标题用 */
  function elapsedText(startedAt) {
    if (!startedAt) return '';
    const sec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    if (sec < 60) return '本轮已运行 ' + sec + ' 秒';
    const min = Math.floor(sec / 60);
    if (min < 60) return '本轮已运行 ' + min + ' 分钟';
    return '本轮已运行 ' + Math.floor(min / 60) + ' 小时 ' + (min % 60) + ' 分';
  }

  function fmtTime(ts) {
    const d = new Date(ts);
    const p = (x) => (x < 10 ? '0' + x : x);
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function renderLogs(logs) {
    const key = logs.length + '|' + (logs.length ? logs[logs.length - 1].t + logs[logs.length - 1].msg : '');
    if (key === state.lastLogKey) return;
    state.lastLogKey = key;

    const box = $('logList');
    if (!logs.length) {
      box.innerHTML = '<div class="auto-log-empty">还没有日志。</div>';
      return;
    }
    box.innerHTML = logs
      .slice()
      .reverse()
      .map(
        (l) =>
          '<div class="auto-log-item lv-' +
          esc(l.level) +
          '"><span class="t">' +
          fmtTime(l.t) +
          '</span><span class="m">' +
          esc(l.msg) +
          '</span></div>'
      )
      .join('');
  }

  function render(s) {
    state.running = Boolean(s.running);
    state.coolingUntil = (s.current && s.current.stage === 'cooling' && s.current.until) || 0;

    $('numSent').textContent = s.stats ? s.stats.sent : 0;
    $('numFailed').textContent = s.stats ? s.stats.failed : 0;
    $('numSkipped').textContent = s.stats ? s.stats.skipped : 0;

    const led = $('led');
    led.classList.toggle('on', state.running);
    led.classList.toggle('dry', state.running && $('dryRun').checked);
    $('dryBadge').style.display = $('dryRun').checked ? '' : 'none';

    let text = '未运行';
    let sub = '';
    if (state.running) {
      const st = (s.current && s.current.stage) || 'starting';
      const map = {
        starting: '启动中',
        reading: '正在读内容',
        thinking: 'AI 正在写评论',
        writing: '正在发送',
        cooling: '冷却中',
      };
      text = map[st] || st;
      sub = s.reason || elapsedText(s.startedAt);
    } else if (s.reason) {
      text = '已停止';
      sub = s.reason;
    } else if (s.endedAt) {
      text = '已结束';
      sub = '本轮共发送 ' + ((s.stats && s.stats.sent) || 0) + ' 条';
    } else {
      sub = state.loggedIn ? '配置好模型后，点下面的按钮开始' : '登录后即可开始';
    }
    $('stateText').textContent = text;
    $('stateSub').textContent = sub;

    if (state.running) {
      setSaveTip(
        '运行中 · ' + text + ' · 已发送 ' + ((s.stats && s.stats.sent) || 0) + ' 条',
        false,
        true
      );
    } else if (state.dirty) {
      setSaveTip('有未保存的改动', true, false);
    } else if ($('saveTip').classList.contains('live')) {
      setSaveTip(state.savedText, false, false);
    }

    $('startBtn').style.display = state.running ? 'none' : '';
    $('stopBtn').style.display = state.running ? '' : 'none';

    const cur = s.current || {};
    const box = $('currentBox');
    if (cur.title || cur.comment) {
      box.style.display = '';
      $('currentTitle').textContent = cur.title ? '《' + cur.title + '》' + (cur.author ? ' · ' + cur.author : '') : '当前内容';
      $('currentComment').textContent = cur.comment || '';
    } else {
      box.style.display = 'none';
    }

    const cooling = $('coolingBox');
    if (state.coolingUntil && state.coolingUntil > Date.now()) {
      cooling.style.display = '';
      updateCooling();
    } else {
      cooling.style.display = 'none';
    }

    if (typeof s.commentedCount === 'number') {
      $('commentedCount').textContent = s.commentedCount ? '（' + s.commentedCount + '）' : '';
    }

    renderLogs(s.logs || []);
  }

  function updateCooling() {
    const left = Math.ceil((state.coolingUntil - Date.now()) / 1000);
    if (left > 0) {
      $('coolLeft').textContent = left;
      $('coolingBox').style.display = '';
    } else {
      $('coolingBox').style.display = 'none';
    }
  }

  async function pollNow() {
    try {
      const s = await api('/api/auto/status');
      render(s);
    } catch (_) {}
  }

  function startPolling() {
    if (state.polling) return;
    state.polling = setInterval(pollNow, 1500);
    setInterval(updateCooling, 1000);
  }

  /* ---------------- 事件绑定 ---------------- */

  $('saveBtn').addEventListener('click', () => save(false));
  $('previewBtn').addEventListener('click', preview);
  $('startBtn').addEventListener('click', start);
  $('stopBtn').addEventListener('click', stop);
  $('resetBtn').addEventListener('click', resetState);
  $('clearLog').addEventListener('click', () => {
    $('logList').innerHTML = '<div class="auto-log-empty">日志已清空（仅隐藏本地显示）</div>';
    state.lastLogKey = '';
  });

  /* API 面板 */
  $('apiOpenBtn').addEventListener('click', openSheet);
  $('apiSheetClose').addEventListener('click', closeSheet);
  $('apiCancelBtn').addEventListener('click', closeSheet);
  $('apiSheetMask').addEventListener('click', (e) => {
    if (e.target === $('apiSheetMask')) closeSheet();
  });
  $('apiNewBtn').addEventListener('click', () => {
    editProfile('');
    $('pfName').focus({ preventScroll: true });
  });
  $('apiSaveProfileBtn').addEventListener('click', saveProfileFromSheet);
  $('apiDeleteBtn').addEventListener('click', deleteProfileFromSheet);
  $('pfModelsBtn').addEventListener('click', pfFetchModels);
  $('apiProfiles').addEventListener('click', (e) => {
    const b = e.target.closest('.auto-profile');
    if (!b) return;
    const id = b.dataset.id;
    if (id === state.activeId) editProfile(id);
    else activateProfile(id);
  });

  $('pfPresets').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-url]');
    if (!b) return;
    $('pfBaseUrl').value = b.dataset.url;
    $('pfModelList').innerHTML = '';
    $('pfModel').value = '';
    pfPicker([]);
  });

  $('pfModelSelect').addEventListener('change', () => {
    const sel = $('pfModelSelect');
    if (sel.value === MODEL_SENTINEL) {
      pfUseManual();
      return;
    }
    $('pfModel').value = sel.value;
  });
  $('pfManualBtn').addEventListener('click', () => {
    pfPicker(state.pfModels);
    $('pfModelSelect').focus({ preventScroll: true });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('apiSheetMask').hidden) closeSheet();
  });

  /* 任何改动都提示「未保存」，避免改完忘了存 */
  $('cfgRoot').addEventListener('input', markDirty);
  $('cfgRoot').addEventListener('change', markDirty);

  $('temperature').addEventListener('input', () => {
    $('tempVal').textContent = Number($('temperature').value).toFixed(2);
  });

  $('persona').addEventListener('input', (e) => autoGrow(e.target));
  $('style').addEventListener('input', (e) => autoGrow(e.target));

  /* ---------------- 启动 ---------------- */

  (async function init() {
    await loadConfig();
    autoGrow($('persona'));
    autoGrow($('style'));
    try {
      const me = await api('/api/auth/me');
      state.loggedIn = Boolean(me.loggedIn);
      if (!state.loggedIn) {
        $('loginTip').style.display = '';
        $('startBtn').disabled = true;
        $('startBtn').textContent = '登录后才能开始';
      }
    } catch (_) {}

    await pollNow();
    startPolling();
  })();
})();
