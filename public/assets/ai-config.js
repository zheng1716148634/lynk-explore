/* 文章页的 AI 配置弹层
 * ---------------------------------------------------------------------------
 * API 地址 / Key / 模型在首页「API 配置」里维护（会同步到服务端存档），这里只读展示。
 * 人设文案 / 风格文案 / 温度 / 长度范围属于创作参数，可在这里直接编辑并保存到服务端。
 */
(function () {
  'use strict';

  const { api, toast } = window.LX;

  let mask = null;
  let current = null; // 最近一次读到的配置，用于保存时合并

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
          <p class="ai-cfg-tip">API 地址 / Key / 模型在首页「API 配置」里修改；下方创作参数可直接编辑并保存，保存后立即生效。</p>
          <div id="aiCfgView"><div class="skeleton" style="height:120px"></div></div>
        </div>

        <footer class="auto-sheet-foot">
          <button class="btn auto-sheet-cancel" id="aiCfgCancel" type="button">关闭</button>
          <button class="btn auto-sheet-ok" id="aiCfgSave" type="button">保存</button>
        </footer>
      </section>`;
    document.body.appendChild(mask);

    mask.querySelector('#aiCfgClose').addEventListener('click', close);
    mask.querySelector('#aiCfgCancel').addEventListener('click', close);
    mask.querySelector('#aiCfgSave').addEventListener('click', save);
    mask.addEventListener('click', (e) => {
      if (e.target === mask) close();
    });
  }

  function row(k, v) {
    return (
      '<div class="ai-cfg-row"><span class="ai-cfg-k">' + esc(k) + '</span>' +
      '<span class="ai-cfg-v">' + esc(v) + '</span></div>'
    );
  }

  function field(label, key, value, opts) {
    const o = opts || {};
    const tip = o.tip ? '<span class="ai-cfg-field-tip">' + esc(o.tip) + '</span>' : '';
    if (o.textarea) {
      return (
        '<div class="ai-cfg-field">' +
        '<label class="ai-cfg-field-label" for="aiCfg_' + key + '">' + esc(label) + '</label>' + tip +
        '<textarea class="ai-cfg-input ai-cfg-textarea" id="aiCfg_' + key + '" rows="' + (o.rows || 5) + '">' + esc(value || '') + '</textarea>' +
        '</div>'
      );
    }
    return (
      '<div class="ai-cfg-field">' +
      '<label class="ai-cfg-field-label" for="aiCfg_' + key + '">' + esc(label) + '</label>' + tip +
      '<input class="ai-cfg-input" id="aiCfg_' + key + '" type="' + (o.type || 'text') + '"' +
      (o.min != null ? ' min="' + o.min + '"' : '') + (o.max != null ? ' max="' + o.max + '"' : '') +
      (o.step ? ' step="' + o.step + '"' : '') + ' value="' + esc(value != null ? value : '') + '">' +
      '</div>'
    );
  }

  function render(c) {
    const view = mask.querySelector('#aiCfgView');
    view.innerHTML =
      '<div class="ai-cfg-sec-title">接口配置（只读）</div>' +
      row('API 地址', c.baseUrl || '-') +
      row('API Key', c.apiKeyMasked || (c.hasKey ? '已配置' : '未配置')) +
      row('模型', c.model || '-') +
      '<div class="ai-cfg-sec-title">创作参数（可编辑）</div>' +
      field('温度', 'temperature', c.temperature != null ? c.temperature : 1.2, {
        type: 'number', min: 0, max: 2, step: 0.1, tip: '0~2，越高越发散',
      }) +
      '<div class="ai-cfg-inline">' +
      field('最短字数', 'minLen', c.minLen != null ? c.minLen : 55, { type: 'number', min: 10, max: 300 }) +
      field('最长字数', 'maxLen', c.maxLen != null ? c.maxLen : 85, { type: 'number', min: 20, max: 500 }) +
      '</div>' +
      field('人设文案', 'persona', c.persona, {
        textarea: true, rows: 5, tip: '决定 AI 以什么身份和口吻发言',
      }) +
      field('风格文案', 'style', c.style, {
        textarea: true, rows: 8, tip: '决定评论的具体写法和约束',
      });
  }

  async function open() {
    build();
    mask.hidden = false;
    const view = mask.querySelector('#aiCfgView');
    view.innerHTML = '<div class="skeleton" style="height:120px"></div>';
    try {
      const r = await api('/api/auto/config');
      if (!r || !r.ok) throw new Error((r && r.message) || '读取配置失败');
      current = (r && r.config) || {};
      render(current);
    } catch (e) {
      view.innerHTML = '<p class="ai-cfg-tip">' + esc(e.message || '读取配置失败') + '</p>';
      toast('读取配置失败');
    }
  }

  function val(key) {
    const el = mask.querySelector('#aiCfg_' + key);
    return el ? el.value : '';
  }

  async function save() {
    if (!current) {
      toast('配置还没加载完，请稍候');
      return;
    }
    const temperature = Number(val('temperature'));
    const minLen = Number(val('minLen'));
    const maxLen = Number(val('maxLen'));
    const persona = String(val('persona') || '').trim();
    const style = String(val('style') || '').trim();

    if (!isFinite(temperature) || temperature < 0 || temperature > 2) {
      toast('温度需在 0~2 之间');
      return;
    }
    if (!isFinite(minLen) || !isFinite(maxLen) || minLen < 10 || maxLen < 20 || maxLen < minLen) {
      toast('字数范围不合法（最长需 ≥ 最短，且最短 ≥ 10）');
      return;
    }
    if (!persona || !style) {
      toast('人设文案和风格文案不能为空');
      return;
    }

    const btn = mask.querySelector('#aiCfgSave');
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      const r = await api('/api/auto/config', {
        method: 'POST',
        body: { temperature, minLen, maxLen, persona, style },
      });
      if (!r || !r.ok) throw new Error((r && r.message) || '保存失败');
      current = (r && r.config) || current;
      render(current);
      toast('已保存，立即生效');
    } catch (e) {
      toast(e.message || '保存失败');
    } finally {
      btn.disabled = false;
      btn.textContent = '保存';
    }
  }

  function close() {
    if (mask) mask.hidden = true;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mask && !mask.hidden) close();
  });

  window.LXAiConfig = { open: open, close: close };
})();
