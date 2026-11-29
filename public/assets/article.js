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
  const sendBtn = document.getElementById('sendBtn');
  const aiBtn = document.getElementById('aiBtn');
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
    replyTo: null,
    sending: false,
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
      '<div class="comment" data-id="' + esc(c.commentId) + '" data-name="' + esc(c.creatorName) +
      '" data-created="' + esc(c.createdOn) + '" data-logical="' + esc(c.logicalParentId) + '">' +
      (c.avatarUrl ? '<img class="avatar" src="' + esc(img(c.avatarUrl)) + '" alt="" loading="lazy" />'
        : '<span class="avatar avatar-txt">' + esc((c.creatorName || '·').slice(0, 1)) + '</span>') +
      '<div class="comment-main">' +
      '<div class="comment-top"><span class="comment-name">' + esc(c.creatorName) + '</span>' + badge + '</div>' +
      '<div class="comment-text">' + replyTo + esc(c.content) + '</div>' +
      '<div class="comment-foot">' +
      '<span>' + esc(relTime(c.createdOn)) + '</span>' +
      '<button data-act="reply">回复</button>' +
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
    const commentId = item.dataset.id;
    const name = item.dataset.name;
    const created = item.dataset.created;
    const logical = item.dataset.logical;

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

    // 回复
    state.replyTo = {
      displayParentId: commentId,
      logicalParentId: logical && logical !== '0' ? logical : commentId,
      name: name,
      createdOn: created,
    };
    replyInput.placeholder = '回复 @' + name;
    replyInput.focus();
    replyBar.classList.add('replying');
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
  /* 发送评论                                                             */
  /* ------------------------------------------------------------------ */

  /* 输入框随内容自增高：AI 生成的整条文案要一眼看全，上限屏高 38% */
  function autoGrow() {
    const max = Math.round(window.innerHeight * 0.38);
    replyInput.style.height = 'auto';
    const need = replyInput.scrollHeight;
    replyInput.style.height = Math.min(need, max) + 'px';
    replyInput.style.overflowY = need > max ? 'auto' : 'hidden';

    // 回复栏变高后，给页面底部让出同样的空间，否则最后一条评论会被压住
    const shell = document.querySelector('.app-shell');
    if (shell) {
      shell.style.setProperty('--reply-space', replyBar.offsetHeight + 22 + 'px');
    }
  }

  replyInput.addEventListener('input', () => {
    autoGrow();
    sendBtn.disabled = !replyInput.value.trim() || state.sending;
  });

  replyInput.addEventListener('focus', () => {
    autoGrow();
    if (!state.loggedIn) {
      toast('登录后才能参与评论');
      replyInput.blur();
      setTimeout(() => location.assign('/login'), 700);
    }
  });

  replyInput.addEventListener('blur', () => {
    if (!replyInput.value.trim()) {
      state.replyTo = null;
      replyInput.placeholder = '留下你的精彩回复';
      replyBar.classList.remove('replying');
      autoGrow();
    }
  });

  async function send() {
    const content = replyInput.value.trim();
    if (!content || state.sending) return;
    if (!state.loggedIn) {
      toast('请先登录后再评论');
      setTimeout(() => location.assign('/login'), 800);
      return;
    }

    state.sending = true;
    sendBtn.disabled = true;
    sendBtn.textContent = '发送中';

    try {
      const body = { relaCode: id, content };
      if (state.replyTo) {
        body.displayParentId = state.replyTo.displayParentId;
        body.logicalParentId = state.replyTo.logicalParentId;
        body.targetCreatedOn = state.replyTo.createdOn;
      }
      await api('/api/explore/comment', { method: 'POST', body });

      toast('评论成功');
      replyInput.value = '';
      replyInput.placeholder = '留下你的精彩回复';
      replyBar.classList.remove('replying');
      autoGrow();
      state.replyTo = null;

      if (state.article) {
        state.article.commentCount = (state.article.commentCount || 0) + 1;
      }
      await loadComments(true);
      scrollToCommentSection();
    } catch (err) {
      toast(err.message);
      if (err.code === 'user-not-login' || err.code === 'user-login-invalid-expired') {
        setTimeout(() => location.assign('/login'), 1200);
      }
    } finally {
      state.sending = false;
      sendBtn.textContent = '发送';
      sendBtn.disabled = !replyInput.value.trim();
    }
  }

  sendBtn.addEventListener('click', send);
  replyInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });

  /* ------------------------------------------------------------------ */
  /* AI 生成评论（只生成填入，发送由人手动点击）                            */
  /* ------------------------------------------------------------------ */

  async function aiGenerate() {
    if (state.aiLoading) return;
    if (!id) return;
    if (replyInput.value.trim() && !confirm('输入框已有内容，重新生成会覆盖它，继续？')) return;

    state.aiLoading = true;
    aiBtn.disabled = true;
    const oldLabel = aiBtn.innerHTML;
    aiBtn.textContent = '生成中…';
    replyInput.placeholder = 'AI 正在阅读本文并撰写评论…';

    try {
      const r = await api('/api/auto/preview', { method: 'POST', body: { id } });
      const text = String(r.comment || '').trim();
      if (!text) throw new Error('AI 没写出合适的评论，再试一次吧');

      replyInput.value = text;
      replyInput.dispatchEvent(new Event('input'));
      autoGrow();
      replyInput.placeholder = '留下你的精彩回复';
      replyInput.focus();
      autoGrow();
      toast('已生成，确认内容后自己点「发送」');
    } catch (err) {
      replyInput.placeholder = '留下你的精彩回复';
      if (err.code === 'ai.noKey' || err.code === 'ai.noModel') {
        toast('还没配置 AI，请先到「AI 配置」页填写接口和模型');
      } else {
        toast(err.message);
      }
    } finally {
      state.aiLoading = false;
      aiBtn.disabled = false;
      aiBtn.innerHTML = oldLabel;
    }
  }

  aiBtn.addEventListener('click', aiGenerate);

  function scrollToCommentSection() {
    const y = commentSection.getBoundingClientRect().top + window.scrollY - 56;
    window.scrollTo({ top: y, behavior: 'smooth' });
  }
  function scrollToBottom() {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  }

  /* ------------------------------------------------------------------ */
  /* 启动                                                                */
  /* ------------------------------------------------------------------ */

  (async function boot() {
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
    replyInput.placeholder = state.loggedIn ? '留下你的精彩回复' : '登录后可参与评论';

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
