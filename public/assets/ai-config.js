/* 文章页的 AI 配置弹层（只读展示）
 * ---------------------------------------------------------------------------
 * API 地址 / Key / 模型已在服务端写死（src/ai.js 的 DEFAULTS，可用环境变量
 * LYNK_AI_BASE_URL / LYNK_AI_KEY / LYNK_AI_MODEL 覆盖），页面不再提供编辑。
 * 这里只展示当前生效的配置和创作文案，改文案请编辑 src/ai.js 后重新部署。
 */
(function () {
  'use strict';

  const { api, toast } = window.LX;

  let mask = null;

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
          <p class="ai-cfg-tip">配置已内置在服务端（src/ai.js），无需填写即可直接使用；要改动请编辑该文件后重新部署。</p>
          <div id="aiCfgView"><div class="skeleton" style="height:120px"></div></div>
        </div>

        <footer class="auto-sheet-foot">
          <button class="btn auto-sheet-cancel" id="aiCfgCancel" type="button">关闭</button>
        </footer>
      </section>`;
    document.body.appendChild(mask);

    mask.querySelector('#aiCfgClose').addEventListener('click', close);
    mask.querySelector('#aiCfgCancel').addEventListener('click', close);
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

  function textBlock(k, v) {
    return (
      '<div class="ai-cfg-text"><span class="ai-cfg-k">' + esc(k) + '</span>' +
      '<p class="ai-cfg-copy">' + esc(v || '（未设置）') + '</p></div>'
    );
  }

  async function open() {
    build();
    mask.hidden = false;
    const view = mask.querySelector('#aiCfgView');
    try {
      const r = await api('/api/auto/config');
      const c = (r && r.config) || {};
      view.innerHTML =
        row('API 地址', c.baseUrl || '-') +
        row('API Key', c.apiKeyMasked || (c.hasKey ? '已配置' : '未配置')) +
        row('模型', c.model || '-') +
        row('温度', String(c.temperature != null ? c.temperature : '-')) +
        row('长度范围', (c.minLen || '-') + ' ~ ' + (c.maxLen || '-') + ' 字') +
        textBlock('人设文案', c.persona) +
        textBlock('风格文案', c.style);
    } catch (e) {
      view.innerHTML = '<p class="ai-cfg-tip">' + esc(e.message || '读取配置失败') + '</p>';
      toast('读取配置失败');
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
