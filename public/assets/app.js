/* 公共工具：请求、提示、图片代理、时间格式化 */

window.LX = (function () {
  async function api(path, opts) {
    opts = opts || {};
    const init = {
      method: opts.method || 'GET',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
    };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);

    let res;
    try {
      res = await fetch(path, init);
    } catch (e) {
      throw new Error('网络异常，请检查本机服务是否正常运行');
    }
    if (!res.ok) throw new Error('服务异常（HTTP ' + res.status + '）');

    const data = await res.json();
    if (data && data.ok === false) {
      const err = new Error(data.message || '操作失败');
      err.code = data.code;
      err.payload = data;
      throw err;
    }
    return data;
  }

  let toastEl = null;
  let toastTimer = null;
  function toast(msg, duration) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration || 2400);
  }

  /** 远端图片走本地代理，规避防盗链 */
  function img(url) {
    if (!url) return '';
    if (url.startsWith('data:') || url.startsWith('/api/img')) return url;
    return '/api/img?u=' + encodeURIComponent(url);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /** 相对时间：与官方列表的 timeDifference（毫秒）一致 */
  function fromMs(ms) {
    const n = Number(ms);
    if (!n || n < 0) return '刚刚';
    const m = Math.floor(n / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + '分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + '小时前';
    const d = Math.floor(h / 24);
    if (d < 30) return d + '天前';
    const dt = new Date(Date.now() - n);
    return dt.getFullYear() + '.' + (dt.getMonth() + 1) + '.' + dt.getDate();
  }

  function relTime(ts) {
    const t = Number(ts);
    if (!t) return '';
    return fromMs(Date.now() - t);
  }

  function fmtDate(ts) {
    const n = Number(ts);
    if (!n) return '';
    const d = new Date(n);
    const p = (x) => (x < 10 ? '0' + x : x);
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function qs(name) {
    return new URLSearchParams(location.search).get(name) || '';
  }

  function go(url) {
    location.href = url;
  }

  /**
   * 把输入框变成点得开的下拉候选框。
   * 原生 datalist 在 iOS 浏览器上根本不弹、select 在内嵌 WebView 里也常点不开，
   * 这里统一用 fixed 浮层实现：点输入框展开全部候选，输入内容时按关键字过滤。
   * 浮层用不透明底色（页面主色 + 一层表面色），并且列表自己可以纵向滑动。
   */
  function dropdown(input) {
    if (!input) return { setItems() {}, open() {}, close() {} };

    let items = [];
    let panel = null;
    let opened = false;
    let filtering = false;

    function ensurePanel() {
      if (panel) return panel;
      const style = document.createElement('style');
      style.textContent =
        '.lx-pick-item{display:block;padding:11px 12px;border-radius:8px;cursor:pointer;' +
        'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px;line-height:1.35}' +
        '.lx-pick-item + .lx-pick-item{margin-top:2px}' +
        '.lx-pick-item:hover,.lx-pick-item.on{background:var(--brand-soft,rgba(255,255,255,.12))}';
      document.head.appendChild(style);

      panel = document.createElement('div');
      panel.className = 'lx-pick-panel';
      panel.style.cssText = [
        'position:fixed',
        'z-index:10000',
        'display:none',
        'box-sizing:border-box',
        'padding:6px',
        'border-radius:14px',
        'overflow-y:auto',
        'overscroll-behavior:contain',
        '-webkit-overflow-scrolling:touch',
        'touch-action:pan-y',
        // 不透明底：主色打底 + 一层表面色叠加，避免任何情形下看起来是透明的
        'background-color:var(--bg,#0a0e16)',
        'background-image:linear-gradient(var(--surface-3,rgba(255,255,255,.13)),var(--surface-3,rgba(255,255,255,.13)))',
        'border:1px solid var(--line-2,rgba(255,255,255,.14))',
        'box-shadow:0 18px 40px rgba(0,0,0,.55)',
        'font-size:14px',
        'line-height:1.4',
        'color:var(--text,#f2f5fa)',
      ].join(';');
      // 按住候选项时别让输入框先失焦，否则点击会被吞掉；
      // 但不能拦浮层自己的滚动条拖动
      panel.addEventListener('mousedown', (e) => {
        if (e.target.closest('.lx-pick-item')) e.preventDefault();
      });
      panel.addEventListener('click', (e) => {
        const row = e.target.closest('.lx-pick-item[data-value]');
        if (!row) return;
        input.value = row.getAttribute('data-value');
        input.dispatchEvent(new Event('input', { bubbles: true }));
        close();
      });
      document.body.appendChild(panel);
      return panel;
    }

    function viewarea() {
      const vv = window.visualViewport;
      if (vv && vv.height) return { top: vv.offsetTop, height: vv.height };
      return { top: 0, height: window.innerHeight };
    }

    function place() {
      const r = input.getBoundingClientRect();
      const v = viewarea();
      const maxH = Math.min(280, Math.max(140, v.height * 0.45));
      panel.style.maxHeight = Math.round(maxH) + 'px';
      const h = Math.min(panel.scrollHeight, maxH);
      let top = r.bottom + 6;
      if (top + h > v.top + v.height - 10) top = Math.max(v.top + 10, r.top - 6 - h);
      panel.style.left = Math.max(10, Math.min(r.left, window.innerWidth - 190)) + 'px';
      panel.style.width = Math.max(180, r.width) + 'px';
      panel.style.top = Math.round(top) + 'px';
    }

    function render() {
      ensurePanel();
      const kw = filtering ? String(input.value || '').trim().toLowerCase() : '';
      const rows = kw ? items.filter((m) => String(m).toLowerCase().indexOf(kw) >= 0) : items;
      const cur = String(input.value || '').trim();
      panel.innerHTML = rows.length
        ? rows
            .map(
              (m) =>
                '<div class="lx-pick-item' +
                (m === cur ? ' on' : '') +
                '" data-value="' +
                esc(m) +
                '">' +
                esc(m) +
                '</div>'
            )
            .join('')
        : '<div class="lx-pick-item" style="cursor:default;color:var(--text-3,#8d939c)">没有匹配的模型，可直接手填</div>';
      panel.style.display = 'block';
      place();
      // 打开时把当前选中的项滚到可见位置
      const on = panel.querySelector('.lx-pick-item.on');
      if (on) panel.scrollTop = Math.max(0, on.offsetTop - panel.clientHeight / 2 + on.offsetHeight / 2);
      else panel.scrollTop = 0;
    }

    function open() {
      if (!items.length) return;
      filtering = false;
      opened = true;
      render();
    }

    function close() {
      if (!panel) return;
      panel.style.display = 'none';
      opened = false;
      filtering = false;
    }

    input.addEventListener('click', () => {
      if (!items.length) return;
      if (opened) close();
      else open();
    });
    input.addEventListener('input', () => {
      if (!opened) return;
      filtering = true;
      render();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
    });
    document.addEventListener('pointerdown', (e) => {
      if (!opened) return;
      if (e.target === input || (panel && panel.contains(e.target))) return;
      close();
    });

    // 页面/弹层滚动时跟着移动输入框，而不是一滚动就把列表关掉；
    // 列表自身滚动（事件源在浮层内）完全放行。
    function followScroll(e) {
      if (!opened) return;
      if (e && e.target && panel && panel.contains(e.target)) return;
      const r = input.getBoundingClientRect();
      const v = viewarea();
      if (r.bottom < v.top || r.top > v.top + v.height) return close();
      place();
    }
    window.addEventListener('scroll', followScroll, true);
    window.addEventListener('resize', followScroll);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', followScroll);
      window.visualViewport.addEventListener('scroll', followScroll);
    }

    return {
      setItems(list) {
        items = Array.isArray(list) ? list.slice() : [];
        if (opened) render();
      },
      open,
      close,
    };
  }

  return { api, toast, img, esc, fromMs, relTime, fmtDate, qs, go, dropdown };
})();
