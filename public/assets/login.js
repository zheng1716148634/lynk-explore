/* 登录页逻辑 */
(function () {
  const { api, toast } = window.LX;

  const $ = (id) => document.getElementById(id);
  const state = { mode: 'sms', counting: false, submitting: false, challenge: '' };

  // 已登录且官方 token 仍有效才直接进列表；
  // 本地会话在但 token 已失效时清掉旧会话、留在登录页（否则会形成 /login ↔ /list 死循环）
  api('/api/auth/session-status')
    .then((r) => {
      if (!r || !r.loggedIn) return;
      if (r.tokenValid) {
        location.replace('/list');
        return;
      }
      api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
      showAlert('原登录已失效（' + (r.tokenMessage || 'token 过期') + '），请重新登录');
    })
    .catch(() => {});

  /* ------------------------------------------------------------------ */
  /* 人机验证（极验 v4 滑块）                                             */
  /* ------------------------------------------------------------------ */

  const GEE_SCRIPT_CANDIDATES = (cfg) => {
    const list = [];
    const staticServer = (cfg.staticServer || '').replace(/\/+$/, '');
    if (staticServer) {
      // 官方静态目录形如 .../www/js/，而 gt4.js 在 .../www/ 下
      list.push(staticServer.replace(/\/js$/, '') + '/gt4.js');
      list.push(staticServer + '/gt4.js');
    }
    list.push('https://static.geetest.com/v4/gt4.js');
    return list;
  };

  let geeConfigPromise = null;
  let geeScriptPromise = null;
  let geeInstance = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve(src);
      s.onerror = () => reject(new Error('脚本加载失败：' + src));
      document.head.appendChild(s);
    });
  }

  function getGeeConfig() {
    if (geeConfigPromise) return geeConfigPromise;
    geeConfigPromise = api('/api/auth/captcha/config').then((r) => {
      if (!r.ok) throw new Error(r.message || '获取验证配置失败');
      return r;
    });
    // 失败后允许下次重试
    geeConfigPromise.catch(() => {
      geeConfigPromise = null;
    });
    return geeConfigPromise;
  }

  function ensureGeeScript(cfg) {
    if (typeof window.initGeetest === 'function') return Promise.resolve();
    if (geeScriptPromise) return geeScriptPromise;

    const urls = GEE_SCRIPT_CANDIDATES(cfg);
    geeScriptPromise = (async () => {
      let lastErr;
      for (const u of urls) {
        try {
          await loadScript(u);
          if (typeof window.initGeetest === 'function') return;
        } catch (e) {
          lastErr = e;
        }
      }
      geeScriptPromise = null;
      throw lastErr || new Error('验证组件加载失败');
    })();
    return geeScriptPromise;
  }

  function setCaptchaMask(show, text) {
    const mask = $('captchaMask');
    if (text) $('captchaText').textContent = text;
    mask.classList.toggle('show', Boolean(show));
  }

  /**
   * 拉起滑块，拿到 challenge（即官方所说的 certifyId）
   * @param {string} scene mobileLoginSendsms | passwordLogin
   */
  function runCaptcha(scene) {
    return new Promise(async (resolve, reject) => {
      let settled = false;
      const done = (fn, v) => {
        if (settled) return;
        settled = true;
        setCaptchaMask(false);
        fn(v);
      };

      setCaptchaMask(true, '正在加载安全验证…');

      let cfg;
      try {
        cfg = await getGeeConfig();
      } catch (e) {
        return done(reject, e);
      }

      // 官方未开启滑块时，会直接下发一个可用凭证
      if (!cfg.typeSwitch && cfg.certifyId) return done(resolve, cfg.certifyId);

      try {
        await ensureGeeScript(cfg);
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
            captchaId: cfg.captchaId,
            product: 'bind',
            protocol: 'https://',
            apiServers: cfg.apiServer ? [cfg.apiServer] : undefined,
            staticServers: cfg.staticServer ? [cfg.staticServer] : undefined,
          },
          (obj) => {
            geeInstance = obj;

            if (typeof obj.onReady === 'function') {
              obj.onReady(() => {
                setCaptchaMask(false);
                try {
                  obj.showCaptcha();
                } catch (err) {
                  clearTimeout(timer);
                  done(reject, new Error('验证窗口打开失败：' + err.message));
                }
              });
            } else {
              setCaptchaMask(false);
              obj.showCaptcha();
            }

            obj.onSuccess(() => {
              const v = obj.getValidate() || {};
              clearTimeout(timer);
              if (!v.lot_number || !v.captcha_output || !v.pass_token) {
                done(reject, new Error('未取到验证结果，请重新拖动滑块'));
                return;
              }
              setCaptchaMask(true, '正在校验验证结果…');
              api('/api/auth/captcha/validate', {
                method: 'POST',
                body: {
                  lotNumber: v.lot_number,
                  captchaOutput: v.captcha_output,
                  passToken: v.pass_token,
                  genTime: v.gen_time,
                  scene,
                },
              })
                .then((r) => {
                  if (!r.ok || !r.challenge) throw new Error(r.message || '人机验证未通过');
                  state.challenge = r.challenge;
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

  /* ---------- 切换登录方式 ---------- */
  $('tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.login-tab');
    if (!btn) return;
    state.mode = btn.dataset.mode;
    [...$('tabs').children].forEach((t) => t.classList.toggle('active', t === btn));
    $('smsField').style.display = state.mode === 'sms' ? '' : 'none';
    $('pwdField').style.display = state.mode === 'password' ? '' : 'none';
    $('submitBtn').textContent = '登录';
    hideAlert();
  });

  function showAlert(msg) {
    const el = $('alert');
    el.textContent = msg;
    el.classList.add('show');
  }
  function hideAlert() {
    $('alert').classList.remove('show');
  }

  /* ---------- 获取验证码 ---------- */
  let timer = null;
  function startCountdown(sec) {
    const btn = $('sendCode');
    let left = sec;
    state.counting = true;
    btn.disabled = true;
    btn.textContent = left + 's';
    clearInterval(timer);
    timer = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearInterval(timer);
        state.counting = false;
        btn.disabled = false;
        btn.textContent = '重新获取';
      } else {
        btn.textContent = left + 's';
      }
    }, 1000);
  }

  $('sendCode').addEventListener('click', async () => {
    if (state.counting) return;
    const mobile = $('account').value.trim();
    if (!/^1\d{10}$/.test(mobile)) {
      toast('请输入正确的 11 位手机号');
      return;
    }
    const btn = $('sendCode');
    btn.disabled = true;
    btn.textContent = '发送中…';
    try {
      // 先过滑块，拿 challenge（官方接口必须带，否则报「滑块校验错误」）
      let challenge = state.challenge;
      try {
        challenge = await runCaptcha('mobileLoginSendsms');
      } catch (err) {
        if (/取消安全验证/.test(err.message)) {
          btn.disabled = false;
          btn.textContent = '获取验证码';
          toast('已取消安全验证');
          return;
        }
        throw err;
      }

      const r = await api('/api/auth/sms/send', {
        method: 'POST',
        body: { mobile, challenge },
      });
      toast(r.message || '验证码已发送');
      startCountdown(60);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '获取验证码';
      showAlert(err.message);
    }
  });

  /* ---------- 提交登录 ---------- */
  $('submitBtn').addEventListener('click', async () => {
    if (state.submitting) return;
    if (!$('agree').checked) {
      toast('请先阅读并同意协议');
      return;
    }
    const account = $('account').value.trim();
    if (!/^1\d{10}$/.test(account)) {
      toast('请输入正确的 11 位手机号');
      return;
    }

    hideAlert();
    const btn = $('submitBtn');
    state.submitting = true;
    btn.disabled = true;
    btn.textContent = '登录中…';

    try {
      let r;
      if (state.mode === 'sms') {
        const code = $('code').value.trim();
        if (!code) throw new Error('请输入短信验证码');
        r = await api('/api/auth/sms/login', {
          method: 'POST',
          body: { mobile: account, verificationCode: code },
        });
      } else {
        const password = $('password').value;
        if (!password) throw new Error('请输入登录密码');
        // 密码登录官方要求先过人机验证
        const challenge = await runCaptcha('passwordLogin');
        r = await api('/api/auth/password/login', {
          method: 'POST',
          body: { username: account, password, challenge },
        });
      }
      toast('登录成功，正在进入…');
      setTimeout(() => location.replace('/list'), 400);
    } catch (err) {
      showAlert(err.message);
      toast(err.message);
      btn.disabled = false;
      btn.textContent = '登录';
    } finally {
      state.submitting = false;
    }
  });

  /* ---------- 官方登录页辅助登录 ---------- */
  let pollTimer = null;

  $('browserLogin').addEventListener('click', async () => {
    const modal = $('browserModal');
    const text = $('bStatusText');
    const spin = $('bStatusSpin');
    modal.classList.add('show');
    spin.style.display = '';
    text.textContent = '正在打开官方登录窗口…';

    let jobId = '';
    try {
      const r = await api('/api/auth/browser/start', { method: 'POST', body: {} });
      jobId = r.jobId;
      text.textContent = '请在弹出的浏览器窗口中完成登录，登录成功后会自动继续。';
    } catch (err) {
      spin.style.display = 'none';
      text.textContent = err.message;
      return;
    }

    clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      try {
        const s = await api('/api/auth/browser/status?jobId=' + encodeURIComponent(jobId));
        if (s.status === 'success') {
          clearInterval(pollTimer);
          spin.style.display = 'none';
          text.textContent = '登录成功，正在进入…';
          setTimeout(() => location.replace('/list'), 400);
          return;
        }
        if (s.status === 'error' || s.status === 'cancelled') {
          clearInterval(pollTimer);
          spin.style.display = 'none';
          text.textContent = s.message || '登录未完成';
          return;
        }
        text.textContent = s.message || '等待登录中…';
      } catch (err) {
        /* 轮询失败忽略 */
      }
    }, 1500);
  });

  $('bCancel').addEventListener('click', async () => {
    clearInterval(pollTimer);
    $('browserModal').classList.remove('show');
    try {
      await api('/api/auth/browser/cancel', { method: 'POST', body: {} });
    } catch (_) {}
  });

  /* ---------- 手动 token ---------- */
  $('tokenLogin').addEventListener('click', async () => {
    const token = $('rawToken').value.trim();
    if (!token) return toast('请先粘贴 token');
    try {
      const r = await api('/api/auth/token', { method: 'POST', body: { token } });
      toast('登录成功，正在进入…');
      setTimeout(() => location.replace('/list'), 400);
    } catch (err) {
      toast(err.message);
      showAlert(err.message);
    }
  });

  $('account').addEventListener('input', hideAlert);
})();
