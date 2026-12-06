/* 详情页 + 评论 */
(function () {
  const { api, toast, img, esc, fmtDate, relTime, qs } = window.LX;

  const id = qs('id');
  const articleRoot = document.getElementById('articleRoot');
  const commentSection = document.getElementById('commentSection');
  const commentList = document.getElementById('commentList');
  const commentTotal = document.getElementById('commentTotal');
  const loadMoreBtn = document.getElementById('loadMoreComment');
  const replyInput = document.getElementById('replyInput');
  const copyTextBtn = document.getElementById('copyTextBtn');
  const genBtn = document.getElementById('genBtn');
  const openAppBtn = document.getElementById('openAppBtn');
  const copyBtn = document.getElementById('copyBtn');
  const aiCfgBtn = document.getElementById('aiCfgBtn');
  const replyBar = document.getElementById('replyBar');

  const state = {
    article: null,
    loggedIn: false,
    me: null,
    pageNo: 1,
    pageSize: 10,
    loading: false,
    hasMore: false,
    comments: [],
    aiLoading: false,
  };

  document.getElementById('back').addEventListener('click', () => {
    if (history.length > 1) history.back();
    else location.href = '/list';
  });

  /* ------------------------------------------------------------------ */
  /* 文章                                                                */
  /* ------------------------------------------------------------------ */

  function renderArticle(a) {
    const tags = (a.tags || []).map((t) => '<span>' + esc(t) + '</span>').join('');
    const identify = (a.communityIdentify || [])[0];

    articleRoot.innerHTML =
      '<article class="article-body">' +
      '<h1 class="article-title">' + esc(a.title) + '</h1>' +
      '<div class="article-author">' +
      (a.avatarUrl
        ? '<img class="avatar" src="' + esc(img(a.avatarUrl)) + '" alt="" />'
        : '<span class="avatar avatar-txt">' + esc((a.author || '·').slice(0, 1)) + '</span>') +
      '<div class="who"><b>' + esc(a.author) + '</b>' +
      '<span>' + esc(relTime(a.publishTime)) + ' · ' + (a.readCount || 0) + ' 次阅读' +
      (a.officialIdentify ? ' · 官方账号' : identify ? ' · ' + esc(identify) : '') +
      '</span></div>' +
      '</div>' +
      (tags ? '<div class="article-tags">' + tags + '</div>' : '') +
      '<div class="article-content">' + a.detail + '</div>' +
      '<div class="article-stats">发布于 ' + esc(fmtDate(a.publishTime)) +
      ' · 点赞 ' + (a.thumbCount || 0) +
      ' · 评论 ' + (a.commentCount || 0) +
      ' · 分享 ' + (a.shareCount || 0) + '</div>' +
      '</article>' +
      '<div class="article-actions">' +
      '<button class="chip' + (a.thumbed ? ' liked' : '') + '" id="likeBtn">' +
      '<span>' + (a.thumbed ? '♥' : '♡') + '</span><span id="likeCount">' + (a.thumbCount || 0) + '</span></button>' +
      '<button class="chip" id="toComment">💬 写评论</button>' +
      '<button class="chip" id="toTop" style="margin-left:auto">顶部</button>' +
      '</div>';

    document.getElementById('likeBtn').addEventListener('click', onLike);
    document.getElementById('toComment').addEventListener('click', () => {
      replyInput.focus();
      scrollToBottom();
    });
    document.getElementById('toTop').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

    // 首字下沉：正文第一段往往只有一张图，真正带字的第一段才配收
    const paras = articleRoot.querySelectorAll('.article-content p');
    for (const p of paras) {
      if (p.textContent.trim().length > 1) {
        p.classList.add('para-first');
        break;
      }
    }

    // 正文里的图片补全 referer（走本地代理）
    articleRoot.querySelectorAll('.article-content img').forEach((im) => {
      const src = im.getAttribute('src') || '';
      if (src && !src.startsWith('/api/img') && !src.startsWith('data:')) im.src = img(src);
      im.loading = 'lazy';
    });
  }

  async function onLike() {
    if (!state.loggedIn) {
      toast('登录后才能点赞');
      return;
    }
    const a = state.article;
    const next = !a.thumbed;
    const btn = document.getElementById('likeBtn');
    const cnt = document.getElementById('likeCount');
    btn.disabled = true;
    try {
      await api('/api/explore/thumb', { method: 'POST', body: { id: a.id, thumbed: next } });
      a.thumbed = next;
      a.thumbCount = Math.max(0, (a.thumbCount || 0) + (next ? 1 : -1));
      btn.classList.toggle('liked', next);
      btn.querySelector('span').textContent = next ? '♥' : '♡';
      cnt.textContent = a.thumbCount;
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* 评论                                                                */
  /* ------------------------------------------------------------------ */

  function commentHtml(c, isSub) {
    const replyTo = c.displayParentName
      ? '<span class="reply-to">回复 @' + esc(c.displayParentName) + '</span> '
      : '';
    const badge = c.officialIdentify ? '<span class="comment-badge">官方</span>' : '';
    const del = c.isMine
      ? '<button data-act="del" data-id="' + esc(c.commentId) + '" data-type="' + esc(c.typeCode) + '">删除</button>'
      : '';

    const subs = (c.subCommentList || []).filter(Boolean);
    const subHtml = !isSub && subs.length
      ? '<div class="sub-comments">' + subs.map((s) => commentHtml(s, true)).join('') + '</div>'
      : '';

    return (
      '<div class="comment" data-id="' + esc(c.commentId) + '">' +
      (c.avatarUrl ? '<img class="avatar" src="' + esc(img(c.avatarUrl)) + '" alt="" loading="lazy" />'
        : '<span class="avatar avatar-txt">' + esc((c.creatorName || '·').slice(0, 1)) + '</span>') +
      '<div class="comment-main">' +
      '<div class="comment-top"><span class="comment-name">' + esc(c.creatorName) + '</span>' + badge + '</div>' +
      '<div class="comment-text">' + replyTo + esc(c.content) + '</div>' +
      '<div class="comment-foot">' +
      '<span>' + esc(relTime(c.createdOn)) + '</span>' +
      del +
      '</div>' +
      subHtml +
      '</div></div>'
    );
  }

  function renderComments() {
    if (!state.comments.length) {
      commentList.innerHTML = '<div class="empty" style="padding:34px 0">还没有评论，来说两句吧</div>';
    } else {
      commentList.innerHTML = state.comments.map((c) => commentHtml(c, false)).join('');
    }
    loadMoreBtn.style.display = state.hasMore ? '' : 'none';
  }

  commentList.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    const item = e.target.closest('.comment');
    if (!item) return;

    if (btn && btn.dataset.act === 'del') {
      if (!confirm('确认删除此评论？')) return;
      try {
        await api(
          '/api/explore/comment?commentId=' + encodeURIComponent(btn.dataset.id) +
            '&typeCode=' + encodeURIComponent(btn.dataset.type),
          { method: 'DELETE' }
        );
        toast('已删除');
        state.comments = state.comments.filter((c) => c.commentId !== btn.dataset.id);
        renderComments();
        if (state.article) state.article.commentCount = Math.max(0, state.article.commentCount - 1);
      } catch (err) {
        toast(err.message);
      }
      return;
    }
  });

  async function loadComments(reset) {
    if (state.loading) return;
    state.loading = true;
    if (reset) {
      state.pageNo = 1;
      state.comments = [];
    }
    try {
      const r = await api(
        '/api/explore/comments?relaCode=' + encodeURIComponent(id) +
          '&pageNo=' + state.pageNo + '&pageSize=' + state.pageSize
      );
      state.comments = reset ? r.list : state.comments.concat(r.list);
      state.hasMore = r.hasMore;
      state.pageNo += 1;
      commentTotal.textContent = r.total + ' 条';
      renderComments();
    } catch (err) {
      toast(err.message);
    } finally {
      state.loading = false;
    }
  }

  loadMoreBtn.addEventListener('click', () => loadComments(false));

  /* ------------------------------------------------------------------ */
  /* 复制评论（页面只管产出文案，发送去领克 App 手动完成）                    */
  /* ------------------------------------------------------------------ */

  /* 输入框随内容自增高：AI 生成的整条文案要一眼看全，上限屏高 56% */
  function autoGrow() {
    const max = Math.round(window.innerHeight * 0.56);
    replyInput.style.height = 'auto';
    const need = Math.max(replyInput.scrollHeight, 84);
    replyInput.style.height = Math.min(need, max) + 'px';
    replyInput.style.overflowY = need > max ? 'auto' : 'hidden';

    // 回复栏变高后，给页面底部让出同样的空间，否则最后一条评论会被压住
    const shell = document.querySelector('.app-shell');
    if (shell) {
      shell.style.setProperty('--reply-space', replyBar.offsetHeight + 22 + 'px');
    }
    // AI 配置悬浮球跟着停在回复栏上方
    const fab = document.getElementById('aiFab');
    if (fab) fab.style.bottom = replyBar.offsetHeight + 14 + 'px';
  }

  /** 写剪贴板：安全上下文走 clipboard API，老内核 / http 局域网退回隐藏域选中复制 */
  async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }

  replyInput.addEventListener('input', () => {
    autoGrow();
    copyTextBtn.disabled = !replyInput.value.trim();
  });

  replyInput.addEventListener('focus', autoGrow);

  async function copyGenerated() {
    const content = replyInput.value.trim();
    if (!content) return;
    try {
      await copyToClipboard(content);
      toast('文案已复制，去领克 App 这篇文章的评论区粘贴发送');
    } catch (_) {
      toast('复制失败，请长按输入框手动全选复制');
    }
  }

  copyTextBtn.addEventListener('click', copyGenerated);

  /* ------------------------------------------------------------------ */
  /* AI 生成评论（只生成填入，发送由人去 App 手动完成）                      */
  /* ------------------------------------------------------------------ */

  async function aiGenerate() {
    if (state.aiLoading) return;
    if (!id) return;
    if (replyInput.value.trim() && !confirm('输入框已有内容，重新生成会覆盖它，继续？')) return;

    state.aiLoading = true;
    genBtn.disabled = true;
    const oldLabel = genBtn.innerHTML;
    genBtn.textContent = '生成中…';
    replyInput.placeholder = 'AI 正在阅读本文并撰写评论…';

    try {
      const r = await api('/api/auto/preview', { method: 'POST', body: { id } });
      const text = String(r.comment || '').trim();
      if (!text) throw new Error('AI 没写出合适的评论，再试一次吧');

      replyInput.value = text;
      replyInput.dispatchEvent(new Event('input'));
      autoGrow();
      replyInput.placeholder = 'AI 生成的评论会填在这里，点「复制」拿去领克 App 发';
      toast('已生成，点右侧「复制」拿去 App 粘贴发送');
    } catch (err) {
      replyInput.placeholder = 'AI 生成的评论会填在这里，点「复制」拿去领克 App 发';
      if (err.code === 'ai.noKey' || err.code === 'ai.noModel') {
        // 没配过就地把配置面板拉起来，省得用户自己去找入口
        toast('还没配置 AI，填一下接口和模型');
        setTimeout(() => window.LXAiConfig && window.LXAiConfig.open(), 500);
      } else {
        toast(err.message);
      }
    } finally {
      state.aiLoading = false;
      genBtn.disabled = false;
      genBtn.innerHTML = oldLabel;
    }
  }

  genBtn.addEventListener('click', aiGenerate);

  /* 复制链接 / 打开 App                                                  */
  /* ------------------------------------------------------------------ */

  /**
   * 官方 App 分享这篇文章时的两个地址（取自官方 article bundle）：
   * - scheme：lynkco://wx/?routeUrl=... 直接唤起领克 App 进文章详情
   * - 分享 H5 页：任何手机浏览器都能打开，页面里的「打开App」引导用 isShare 里的 scheme
   */
  function articleShareLinks() {
    const scheme =
      'lynkco://wx/?routeUrl=/pages/exploration/article/index.js?id=' + encodeURIComponent(id);
    const sharePage =
      'https://app.lynkco.com/app-h5/dist/web/pages/exploration/article/index.html?id=' +
      encodeURIComponent(id) +
      '&isShare=' + encodeURIComponent(scheme);
    return { scheme, sharePage };
  }

  async function copyLink() {
    const { sharePage } = articleShareLinks();
    try {
      await copyToClipboard(sharePage);
      toast('已复制领克 App 的分享链接，任何手机打开都能看这篇');
    } catch (_) {
      toast('复制失败，可长按地址栏手动复制');
    }
  }

  copyBtn.addEventListener('click', copyLink);

  function openApp() {
    const { scheme } = articleShareLinks();
    let left = false;
    const onHide = () => { left = true; };
    document.addEventListener('visibilitychange', onHide);
    setTimeout(() => {
      document.removeEventListener('visibilitychange', onHide);
      // 2.5s 后页面还在前台，说明 App 没接住这个 scheme
      if (!left && document.visibilityState === 'visible') {
        toast('没跳过去？确认这台手机装了领克 App，或改用「复制链接」');
      }
    }, 2500);
    location.href = scheme;
  }

  openAppBtn.addEventListener('click', openApp);

  aiCfgBtn.addEventListener('click', () => {
    if (window.LXAiConfig) window.LXAiConfig.open();
  });

  /* ---------------- AI 配置悬浮球 ---------------- */
  const aiFab = document.getElementById('aiFab');
  const aiFabDot = document.getElementById('aiFabDot');

  async function refreshAiFab() {
    if (!aiFab) return;
    try {
      const r = await api('/api/auto/config');
      const c = (r && r.config) || {};
      const ready = Boolean(c.hasKey && c.model);
      aiFab.classList.toggle('ok', ready);
      if (aiFabDot) {
        aiFabDot.classList.toggle('ok', ready);
        aiFabDot.classList.toggle('warn', !ready && Boolean(c.baseUrl || c.model));
      }
    } catch (_) {}
  }

  if (aiFab) {
    let observing = false;
    aiFab.addEventListener('click', () => {
      if (!window.LXAiConfig) return;
      window.LXAiConfig.open();
      // 面板关闭（保存或取消）后刷新状态灯
      if (!observing) {
        const mask = document.getElementById('aiCfgMask');
        if (mask) {
          observing = true;
          new MutationObserver(() => {
            if (mask.hidden) refreshAiFab();
          }).observe(mask, { attributes: true, attributeFilter: ['hidden'] });
        }
      }
    });
    refreshAiFab();
  }

  function scrollToBottom() {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  }

  /* ------------------------------------------------------------------ */
  /* 启动                                                                */
  /* ------------------------------------------------------------------ */

  (async function boot() {
    // 先把底部操作栏的实际高度量出来，页面留白才不会被压住
    autoGrow();

    if (!id) {
      articleRoot.innerHTML = '<div class="error-box">缺少内容 id，请从列表页进入</div>';
      return;
    }

    try {
      const me = await api('/api/auth/me');
      state.loggedIn = Boolean(me.loggedIn);
      state.me = me.user;
    } catch (_) {
      state.loggedIn = false;
    }

    try {
      const r = await api('/api/explore/article?id=' + encodeURIComponent(id));
      state.article = r.article;
      document.title = r.article.title + ' · 领克领地';
      renderArticle(r.article);
      commentSection.style.display = '';
      await loadComments(true);
    } catch (err) {
      articleRoot.innerHTML =
        '<div class="error-box">内容加载失败<br><span class="hint">' +
        esc(err.message) + '</span></div>';
    }
  })();
})();
