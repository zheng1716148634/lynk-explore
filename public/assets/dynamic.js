/* 动态详情页 + 评论（复刻官方 exploration/dynamic/page-dynamic） */
(function () {
  const { api, toast, img, esc, fmtDate, relTime, fromMs, qs } = window.LX;

  const id = qs('id');
  const typeCode = qs('typeCode');
  const dynamicRoot = document.getElementById('dynamicRoot');
  const commentSection = document.getElementById('commentSection');
  const commentList = document.getElementById('commentList');
  const commentTotal = document.getElementById('commentTotal');
  const loadMoreBtn = document.getElementById('loadMoreComment');
  const replyInput = document.getElementById('replyInput');
  const sendBtn = document.getElementById('sendBtn');
  const replyBar = document.getElementById('replyBar');

  const state = {
    dynamic: null,
    loggedIn: false,
    me: null,
    pageNo: 1,
    pageSize: 10,
    loading: false,
    hasMore: false,
    comments: [],
    replyTo: null,
    sending: false,
  };

  document.getElementById('back').addEventListener('click', () => {
    if (history.length > 1) history.back();
    else location.href = '/list';
  });

  /* ------------------------------------------------------------------ */
  /* 动态正文                                                             */
  /* ------------------------------------------------------------------ */

  function renderDynamic(d) {
    const tags = (d.tags || []).map((t) => '<span># ' + esc(t) + '</span>').join('');
    const identify = (d.communityIdentify || [])[0];

    // 图片流：官方按 width/height 原始比例展示，这里限宽自适应
    const images = (d.images || [])
      .map(
        (f) =>
          '<div class="dyn-img-box"><img src="' + esc(img(f.url)) + '" alt="" loading="lazy" /></div>'
      )
      .join('');

    dynamicRoot.innerHTML =
      '<article class="article-body">' +
      '<div class="article-author">' +
      (d.avatarUrl
        ? '<img class="avatar" src="' + esc(img(d.avatarUrl)) + '" alt="" />'
        : '<span class="avatar avatar-txt">' + esc((d.author || '·').slice(0, 1)) + '</span>') +
      '<div class="who"><b>' + esc(d.author) + '</b>' +
      '<span>' + esc(fromMs(d.timeDifference) || relTime(d.createdOn)) +
      (d.officialIdentify ? ' · 官方账号' : identify ? ' · ' + esc(identify) : '') +
      '</span></div>' +
      '</div>' +
      '<div class="article-content dyn-content">' + esc(d.content).replace(/\n/g, '<br>') + '</div>' +
      (images ? '<div class="dyn-images">' + images + '</div>' : '') +
      (tags ? '<div class="article-tags">' + tags + '</div>' : '') +
      '<div class="article-stats">发布于 ' + esc(fmtDate(Number(d.createdOn))) +
      ' · 点赞 ' + (d.likeCount || 0) +
      ' · 评论 ' + (d.commentCount || 0) + '</div>' +
      '</article>' +
      '<div class="article-actions">' +
      '<button class="chip' + (d.liked ? ' liked' : '') + '" id="likeBtn">' +
      '<span>' + (d.liked ? '♥' : '♡') + '</span><span id="likeCount">' + (d.likeCount || 0) + '</span></button>' +
      '<button class="chip" id="toComment">💬 写评论</button>' +
      '<button class="chip" id="toTop" style="margin-left:auto">顶部</button>' +
      '</div>';

    document.getElementById('toComment').addEventListener('click', () => {
      replyInput.focus();
      scrollToBottom();
    });
    document.getElementById('toTop').addEventListener('click', () =>
      window.scrollTo({ top: 0, behavior: 'smooth' })
    );
  }

  /* ------------------------------------------------------------------ */
  /* 评论（pageType=3 的 point 评论体系，结构与文章评论一致）              */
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
        if (state.dynamic) state.dynamic.commentCount = Math.max(0, state.dynamic.commentCount - 1);
      } catch (err) {
        toast(err.message);
      }
      return;
    }

    // 回复某条评论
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
    if (state.loading || !state.dynamic) return;
    state.loading = true;
    if (reset) {
      state.pageNo = 1;
      state.comments = [];
    }
    try {
      const d = state.dynamic;
      const r = await api(
        '/api/explore/dynamic/comments?relaCode=' + encodeURIComponent(d.id) +
          '&typeCode=' + encodeURIComponent(d.typeCode) +
          (d.additionalRelaCode ? '&additionalRelaCode=' + encodeURIComponent(d.additionalRelaCode) : '') +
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

  replyInput.addEventListener('input', () => {
    sendBtn.disabled = !replyInput.value.trim() || state.sending;
  });

  replyInput.addEventListener('focus', () => {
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
      const d = state.dynamic;
      const body = {
        relaCode: d.id,
        typeCode: d.typeCode,
        content,
        dynamicCreatedOn: d.createdOn,
      };
      if (d.additionalRelaCode) body.additionalRelaCode = d.additionalRelaCode;
      if (state.replyTo) {
        body.displayParentId = state.replyTo.displayParentId;
        body.logicalParentId = state.replyTo.logicalParentId;
        body.targetCreatedOn = state.replyTo.createdOn;
      }
      await api('/api/explore/dynamic/comment', { method: 'POST', body });

      toast('评论成功');
      replyInput.value = '';
      replyInput.placeholder = '留下你的精彩回复';
      replyBar.classList.remove('replying');
      state.replyTo = null;

      if (state.dynamic) {
        state.dynamic.commentCount = (state.dynamic.commentCount || 0) + 1;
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
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });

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
    if (!id || !typeCode) {
      dynamicRoot.innerHTML = '<div class="error-box">缺少动态 id 或来源类型编码，请从广场列表进入</div>';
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
      const r = await api(
        '/api/explore/dynamic?id=' + encodeURIComponent(id) + '&typeCode=' + encodeURIComponent(typeCode)
      );
      state.dynamic = r.dynamic;
      document.title = (r.dynamic.author || '动态详情') + '的动态 · 领克领地';
      renderDynamic(r.dynamic);
      commentSection.style.display = '';
      await loadComments(true);
    } catch (err) {
      dynamicRoot.innerHTML =
        '<div class="error-box">动态加载失败<br><span class="hint">' +
        esc(err.message) + '</span></div>';
    }
  })();
})();
