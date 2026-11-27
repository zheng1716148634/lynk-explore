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

  return { api, toast, img, esc, fromMs, relTime, fmtDate, qs, go };
})();
