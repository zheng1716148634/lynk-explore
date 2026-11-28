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

  /* ---------- 人机验证（极验 v4 滑块，登录页/发布页共用） ---------- */

  let geeInstance = null;
  let geeScriptPromise = null;
  let geeConfigPromise = null;

  function geeScriptCandidates(cfgx) {
    const list = [];
    const staticServer = (cfgx.staticServer || '').replace(/\/+$/, '');
    if (staticServer) {
      // 官方静态目录形如 .../www/js/，而 gt4.js 在 .../www/ 下
      list.push(staticServer.replace(/\/js$/, '') + '/gt4.js');
      list.push(staticServer + '/gt4.js');
    }
    list.push('https://static.geetest.com/v4/gt4.js');
    return list;
  }

  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve(src);
      s.onerror = () => reject(new Error('脚本加载失败：' + src));
      document.head.appendChild(s);
    });
  }

  function ensureGeeScript(cfgx) {
    if (typeof window.initGeetest === 'function') return Promise.resolve();
    if (!geeScriptPromise) {
      const urls = geeScriptCandidates(cfgx);
      geeScriptPromise = (async () => {
        let lastErr;
        for (const u of urls) {
          try {
            await loadScriptOnce(u);
            if (typeof window.initGeetest === 'function') return;
          } catch (e) {
            lastErr = e;
          }
        }
        geeScriptPromise = null;
        throw lastErr || new Error('验证组件加载失败');
      })();
    }
    return geeScriptPromise;
  }

  function geeMask(show, text) {
    let mask = document.getElementById('lxGeeMask');
    if (!mask) {
      mask = document.createElement('div');
      mask.id = 'lxGeeMask';
      mask.className = 'captcha-mask';
      mask.innerHTML =
        '<div class="captcha-card"><span class="spinner"></span><span id="lxGeeMaskText">正在加载安全验证…</span></div>';
      document.body.appendChild(mask);
    }
    if (text) mask.querySelector('#lxGeeMaskText').textContent = text;
    mask.classList.toggle('show', Boolean(show));
  }

  /**
   * 拉起极验滑块，返回 certifyId（challenge）
   * @param {string} scene 业务场景标识（mobileLoginSendsms / passwordLogin / publishDynamic…）
   */
  function runCaptcha(scene) {
    return new Promise(async (resolve, reject) => {
      let settled = false;
      const done = (fn, v) => {
        if (settled) return;
        settled = true;
        geeMask(false);
        fn(v);
      };

      geeMask(true, '正在加载安全验证…');

      let cfgx;
      try {
        cfgx = await api('/api/auth/captcha/config');
        if (!cfgx.ok) throw new Error(cfgx.message || '获取验证配置失败');
      } catch (e) {
        return done(reject, e);
      }

      // 官方未开启滑块时，会直接下发一个可用凭证
      if (!cfgx.typeSwitch && cfgx.certifyId) return done(resolve, cfgx.certifyId);

      try {
        await ensureGeeScript(cfgx);
      } catch (e) {
        return done(reject, new Error('安全验证组件加载失败，请检查网络后重试'));
      }

      if (geeInstance) {
        try {
          geeInstance.destroy();
        } catch (_) {}
        geeInstance = null;
      }

      const timer = setTimeout(() => done(reject, new Error('安全验证超时，请重新尝试')), 180000);

      try {
        window.initGeetest(
          {
            captchaId: cfgx.captchaId,
            product: 'bind',
            protocol: 'https://',
            apiServers: cfgx.apiServer ? [cfgx.apiServer] : undefined,
            staticServers: cfgx.staticServer ? [cfgx.staticServer] : undefined,
          },
          (obj) => {
            geeInstance = obj;

            if (typeof obj.onReady === 'function') {
              obj.onReady(() => {
                geeMask(false);
                try {
                  obj.showCaptcha();
                } catch (err) {
                  clearTimeout(timer);
                  done(reject, new Error('验证窗口打开失败：' + err.message));
                }
              });
            } else {
              geeMask(false);
              obj.showCaptcha();
            }

            obj.onSuccess(() => {
              const v = obj.getValidate() || {};
              clearTimeout(timer);
              if (!v.lot_number || !v.captcha_output || !v.pass_token) {
                done(reject, new Error('未取到验证结果，请重新拖动滑块'));
                return;
              }
              geeMask(true, '正在校验验证结果…');
              api('/api/auth/captcha/validate', {
                method: 'POST',
                body: {
                  lotNumber: v.lot_number,
                  captchaOutput: v.captcha_output,
                  passToken: v.pass_token,
                  genTime: v.gen_time,
                  scene: scene || 'publishDynamic',
                },
              })
                .then((r) => {
                  if (!r.ok || !r.challenge) throw new Error(r.message || '人机验证未通过');
                  done(resolve, r.challenge);
                })
                .catch((err) => done(reject, err));
            });

            if (typeof obj.onClose === 'function') {
              obj.onClose(() => {
                clearTimeout(timer);
                done(reject, new Error('已取消安全验证'));
              });
            }
            if (typeof obj.onError === 'function') {
              obj.onError(() => {
                clearTimeout(timer);
                done(reject, new Error('安全验证加载异常，请稍后重试'));
              });
            }
          }
        );
      } catch (e) {
        clearTimeout(timer);
        done(reject, new Error('验证窗口初始化失败：' + e.message));
      }
    });
  }

  return { api, toast, img, esc, fromMs, relTime, fmtDate, qs, go, runCaptcha };
})();
