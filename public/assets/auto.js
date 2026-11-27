/* AI 自动评论控制台 */
(function () {
  const { api, toast, esc } = window.LX;
  const $ = (id) => document.getElementById(id);

  const state = {
    loggedIn: false,
    running: false,
    maskedKey: '',
    polling: null,
    lastLogKey: '',
    coolingUntil: 0,
  };

  /* ---------------- 配置读写 ---------------- */

  function fill(cfg) {
    $('baseUrl').value = cfg.baseUrl || '';
    $('apiKey').value = '';
    $('apiKey').placeholder = cfg.hasKey ? cfg.apiKeyMasked + '（已保存，留空则不修改）' : 'sk-...';
    $('model').value = cfg.model || '';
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
    $('keyHint').textContent = cfg.hasKey ? '已保存 Key：' + cfg.apiKeyMasked : '还没有保存 Key';
    state.maskedKey = cfg.apiKeyMasked || '';
  }

  function collect() {
    return {
      baseUrl: $('baseUrl').value.trim(),
      apiKey: $('apiKey').value.trim(),
      model: $('model').value.trim(),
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
      $('saveTip').textContent = '已保存 · ' + new Date().toLocaleTimeString();
      if (!silent) toast('配置已保存');
      return true;
    } catch (e) {
      $('saveTip').textContent = '';
      toast(e.message);
      return false;
    } finally {
      if (!silent) {
        btn.disabled = false;
        btn.textContent = '保存配置';
      }
    }
  }

  /* ---------------- 模型列表 ---------------- */

  async function fetchModels() {
    const btn = $('modelsBtn');
    btn.disabled = true;
    btn.textContent = '获取中…';
    const keyTyped = $('apiKey').value.trim();
    try {
      const r = await api('/api/auto/models', {
        method: 'POST',
        body: { baseUrl: $('baseUrl').value.trim(), apiKey: keyTyped },
      });
      const list = r.models || [];
      if (!list.length) {
        toast('接口没有返回模型列表，可以直接手填模型名');
        return;
      }
      const dl = $('modelList');
      dl.innerHTML = list.map((m) => '<option value="' + esc(m) + '"></option>').join('');
      if (!$('model').value) {
        const prefer = list.find((m) => /gpt-4o|gpt-4\.1|claude|qwen-vl|glm-4v|doubao|deepseek-chat/i.test(m)) || list[0];
        $('model').value = prefer;
      }
      toast('拿到 ' + list.length + ' 个模型');
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '获取模型';
    }
  }

  /* ---------------- 预览 ---------------- */

  async function preview() {
    const btn = $('previewBtn');
    btn.disabled = true;
    btn.textContent = '生成中…';
    try {
      await save(true);
      const r = await api('/api/auto/preview', { method: 'POST', body: {} });
      $('previewBox').style.display = '';
      $('previewText').textContent = r.comment || '（没有生成出内容）';
      $('previewText').dataset.meta = (r.title || '') + ' · 参考图片 ' + (r.images || 0) + ' 张';
      toast('生成完成');
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '先看一条生成效果（不发送）';
    }
  }

  /* ---------------- 启停 ---------------- */

  async function start() {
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

    let text = '未运行';
    if (state.running) {
      const st = (s.current && s.current.stage) || 'starting';
      const map = {
        starting: '启动中…',
        reading: '正在读内容…',
        thinking: 'AI 正在想评论…',
        writing: '正在发送…',
        cooling: '冷却中',
      };
      text = '运行中 · ' + (map[st] || st);
      if (s.reason) text = '运行中 · ' + s.reason;
    } else if (s.reason) {
      text = s.reason;
    } else if (s.endedAt) {
      text = '已结束';
    }
    $('stateText').textContent = text;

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
  $('modelsBtn').addEventListener('click', fetchModels);
  $('previewBtn').addEventListener('click', preview);
  $('startBtn').addEventListener('click', start);
  $('stopBtn').addEventListener('click', stop);
  $('resetBtn').addEventListener('click', resetState);
  $('clearLog').addEventListener('click', () => {
    $('logList').innerHTML = '<div class="auto-log-empty">日志已清空（仅隐藏本地显示）</div>';
    state.lastLogKey = '';
  });

  $('temperature').addEventListener('input', () => {
    $('tempVal').textContent = Number($('temperature').value).toFixed(2);
  });

  $('presets').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-url]');
    if (!b) return;
    $('baseUrl').value = b.dataset.url;
    $('modelList').innerHTML = '';
    toast('已填入地址，记得保存');
  });

  /* ---------------- 启动 ---------------- */

  (async function init() {
    await loadConfig();
    try {
      const me = await api('/api/auth/me');
      state.loggedIn = Boolean(me.loggedIn);
      if (!state.loggedIn) {
        $('loginTip').style.display = '';
        $('startBtn').disabled = true;
        $('startBtn').textContent = '请先登录';
      }
    } catch (_) {}

    await pollNow();
    startPolling();
  })();
})();
