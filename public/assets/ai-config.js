/* 文章页的 AI 配置弹层
 * ---------------------------------------------------------------------------
 * 为什么单独一个文件：自动评论页（auto.html）那套配置面板耦合了轮询、状态机、
 * 多套存档，搬不过来。这里只留「地址 / Key / 模型」三件事，够让详情页的
 * 「生成评论」跑起来即可。
 *
 * 弹层样式直接复用 auto-sheet 一套（同一个底部面板的视觉语言），
 * 只是把 id 前缀换成 ai-cfg 避免和 auto 页冲突。
 */
(function () {
  'use strict';

  const { api, toast } = window.LX;

  const PRESETS = [
    ['OpenAI', 'https://api.openai.com/v1'],
    ['DeepSeek', 'https://api.deepseek.com/v1'],
    ['通义千问', 'https://dashscope.aliyuncs.com/compatible-mode/v1'],
    ['智谱 GLM', 'https://open.bigmodel.cn/api/paas/v4'],
    ['Ollama', 'http://127.0.0.1:11434/v1'],
  ];

  let mask = null;
  let loading = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[c]);
  }

  function build() {
    if (mask) return;
    mask = document.createElement('div');
    mask.className = 'auto-sheet-mask';
    mask.id = 'aiCfgMask';
    mask.hidden = true;
    mask.innerHTML = `
      <section class="auto-sheet" role="dialog" aria-modal="true" aria-labelledby="aiCfgTitle">
        <header class="auto-sheet-head">
          <h2 id="aiCfgTitle">AI 配置</h2>
          <button class="auto-sheet-x" id="aiCfgClose" type="button" aria-label="关闭">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>
          </button>
        </header>

        <div class="auto-sheet-body">
          <p class="ai-cfg-tip">填一次就够，之后点「生成评论」都用这套。Key 只保存在本机。</p>

          <div class="auto-field">
            <label class="auto-label auto-label-sm" for="aiCfgBase">API 地址</label>
            <input class="auto-input" id="aiCfgBase" placeholder="https://api.deepseek.com/v1" autocomplete="off" spellcheck="false" />
            <div class="auto-chips" id="aiCfgChips">
              ${PRESETS.map(([n, u]) => `<button class="auto-chip" type="button" data-url="${esc(u)}">${esc(n)}</button>`).join('')}
            </div>
          </div>

          <div class="auto-field">
            <div class="auto-field-head">
              <label class="auto-label auto-label-sm" for="aiCfgKey">API Key</label>
              <span class="auto-field-note" id="aiCfgKeyHint"></span>
            </div>
            <div class="auto-input-group">
              <input class="auto-input" id="aiCfgKey" type="password" placeholder="sk-..." autocomplete="off" spellcheck="false" />
              <button class="auto-inline-btn" id="aiCfgModels" type="button">获取模型</button>
            </div>
          </div>

          <div class="auto-field">
            <div class="auto-field-head">
              <label class="auto-label auto-label-sm" for="aiCfgModel">模型</label>
              <span class="auto-field-note" id="aiCfgModelNote"></span>
            </div>
            <input class="auto-input" id="aiCfgModel" list="aiCfgModelList" placeholder="如 deepseek-chat / gpt-4o-mini" autocomplete="off" spellcheck="false" />
            <datalist id="aiCfgModelList"></datalist>
          </div>
        </div>

        <footer class="auto-sheet-foot">
          <button class="btn auto-sheet-cancel" id="aiCfgCancel" type="button">取消</button>
          <button class="btn btn-primary auto-sheet-ok" id="aiCfgSave" type="button">保存</button>
        </footer>
      </section>`;
    document.body.appendChild(mask);

    mask.querySelector('#aiCfgClose').addEventListener('click', close);
    mask.querySelector('#aiCfgCancel').addEventListener('click', close);
    mask.addEventListener('click', (e) => {
      if (e.target === mask) close();
    });
    mask.querySelector('#aiCfgChips').addEventListener('click', (e) => {
      const b = e.target.closest('.auto-chip');
      if (!b) return;
      mask.querySelector('#aiCfgBase').value = b.dataset.url;
      mask.querySelector('#aiCfgModelNote').textContent = '';
    });
    mask.querySelector('#aiCfgModels').addEventListener('click', fetchModels);
    mask.querySelector('#aiCfgSave').addEventListener('click', save);
    mask.querySelector('#aiCfgKey').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') fetchModels();
    });
  }

  async function open() {
    build();
    mask.hidden = false;

    const baseEl = mask.querySelector('#aiCfgBase');
    const keyEl = mask.querySelector('#aiCfgKey');
    const modelEl = mask.querySelector('#aiCfgModel');
    const keyHint = mask.querySelector('#aiCfgKeyHint');

    keyEl.value = '';
    keyEl.placeholder = 'sk-...';
    keyHint.textContent = '';

    try {
      const r = await api('/api/auto/config');
      const cfg = (r && r.config) || {};
      baseEl.value = cfg.baseUrl || '';
      modelEl.value = cfg.model || '';
      if (cfg.hasKey) {
        keyEl.placeholder = cfg.apiKeyMasked || '已保存，留空则沿用';
        keyHint.textContent = '已存 Key，留空即沿用';
      } else {
        keyHint.textContent = '还没填过';
      }
    } catch (e) {
      toast(e.message || '读取配置失败');
    }
  }

  function close() {
    if (mask) mask.hidden = true;
  }

  async function fetchModels() {
    if (loading) return;
    const baseUrl = mask.querySelector('#aiCfgBase').value.trim();
    const apiKey = mask.querySelector('#aiCfgKey').value.trim();
    const btn = mask.querySelector('#aiCfgModels');
    const note = mask.querySelector('#aiCfgModelNote');
    const list = mask.querySelector('#aiCfgModelList');

    if (!baseUrl) {
      toast('先填 API 地址');
      return;
    }
    loading = true;
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '拉取中…';
    note.textContent = '';
    try {
      const r = await api('/api/auto/models', {
        method: 'POST',
        body: { baseUrl, apiKey: apiKey || undefined },
      });
      const models = (r && r.models) || [];
      list.innerHTML = models.map((m) => `<option value="${esc(m)}"></option>`).join('');
      note.textContent = models.length ? '共 ' + models.length + ' 个，输入框可下拉选' : '接口没返回模型，手动填吧';
      if (models.length && !mask.querySelector('#aiCfgModel').value) {
        mask.querySelector('#aiCfgModel').value = models[0];
      }
    } catch (e) {
      note.textContent = '';
      toast(e.message || '拉取模型失败');
    } finally {
      loading = false;
      btn.disabled = false;
      btn.textContent = old;
    }
  }

  async function save() {
    const baseUrl = mask.querySelector('#aiCfgBase').value.trim();
    const apiKey = mask.querySelector('#aiCfgKey').value.trim();
    const model = mask.querySelector('#aiCfgModel').value.trim();
    const btn = mask.querySelector('#aiCfgSave');

    if (!baseUrl) {
      toast('先填 API 地址');
      return;
    }
    if (!/^https?:\/\//i.test(baseUrl)) {
      toast('地址要以 http:// 或 https:// 开头');
      return;
    }

    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '保存中…';
    try {
      await api('/api/auto/config', {
        method: 'POST',
        body: { baseUrl, apiKey, model },
      });
      toast('配置已保存');
      close();
    } catch (e) {
      toast(e.message || '保存失败');
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mask && !mask.hidden) close();
  });

  window.LXAiConfig = { open: open, close: close };
})();
