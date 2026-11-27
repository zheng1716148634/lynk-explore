/* 列表页逻辑 */
(function () {
  const { api, toast, img, esc, relTime } = window.LX;

  const feedEl = document.getElementById('feed');
  const endEl = document.getElementById('end');
  const tabsEl = document.getElementById('tabs');
  const userBox = document.getElementById('userBox');

  const state = { pageNo: 1, pageSize: 10, loading: false, hasMore: true, tab: '1001', total: 0 };

  /* ---------- 顶部用户区 ---------- */
  async function initUser() {
    try {
      const r = await api('/api/auth/me');
      if (!r.loggedIn) {
        location.replace('/login');
        return false;
      }
      const u = r.user || {};
      userBox.innerHTML =
        '<span>' + esc(u.displayName || '领克用户') + '</span>' +
        (u.avatarUrl
          ? '<img src="' + esc(img(u.avatarUrl)) + '" alt="" />'
          : '<span class="avatar avatar-txt">' + esc((u.displayName || '领').slice(0, 1)) + '</span>') +
        '<button id="logoutBtn" class="feed-logout">退出</button>';
      document.getElementById('logoutBtn').addEventListener('click', async () => {
        await api('/api/auth/logout', { method: 'POST', body: {} });
        location.replace('/login');
      });
      return true;
    } catch (e) {
      location.replace('/login');
      return false;
    }
  }

  /* ---------- 栏目 ---------- */
  async function initTabs() {
    try {
      const r = await api('/api/explore/tabs');
      const tabs = r.tabs || [];
      if (!tabs.length) throw new Error('empty');
      const def = tabs.find((t) => t.isDefault) || tabs[0];
      state.tab = def.pageCode;

      tabsEl.innerHTML = tabs
        .map(
          (t) =>
            '<button class="tab' + (t.pageCode === state.tab ? ' active' : '') + '" data-code="' +
            esc(t.pageCode) + '">' + esc(t.name) + '</button>'
        )
        .join('');

      tabsEl.addEventListener('click', (e) => {
        const btn = e.target.closest('.tab');
        if (!btn) return;
        const code = btn.dataset.code;
        if (code === state.tab) return;
        [...tabsEl.children].forEach((t) => t.classList.toggle('active', t === btn));
        state.tab = code;
        if (code !== '1001') {
          feedEl.innerHTML =
            '<div class="empty">「' + esc(btn.textContent) +
            '」栏目在原 App 中由独立业务模块渲染（车型库、活动、附近等），<br>本复刻版只接入了「首页 / 推荐」信息流。</div>';
          endEl.textContent = '';
          return;
        }
        reset();
        loadMore();
      });
    } catch (e) {
      tabsEl.innerHTML = '<button class="tab active">推荐</button>';
    }
  }

  /* ---------- 信息流 ---------- */
  function skeleton(n) {
    let html = '';
    for (let i = 0; i < n; i++) {
      html +=
        '<div class="card"><div class="card-main">' +
        '<div class="skeleton" style="height:16px;width:86%"></div>' +
        '<div class="skeleton" style="height:16px;width:62%;margin-top:8px"></div>' +
        '<div class="skeleton" style="height:12px;width:38%;margin-top:16px"></div>' +
        '</div><div class="card-cover skeleton"></div></div>';
    }
    return html;
  }

  function cardHtml(it) {
    return (
      '<a class="card" href="/article?id=' + encodeURIComponent(it.id) + '">' +
      '<div class="card-main">' +
      '<div class="card-title">' + esc(it.title || '无标题') + '</div>' +
      (it.desc ? '<div class="card-desc">' + esc(it.desc) + '</div>' : '') +
      '<div class="card-meta">' +
      '<span class="name">' + esc(it.author) + '</span>' +
      '<i class="sep"></i>' +
      '<span>' + esc(relTime(it.publishTime)) + '</span>' +
      (it.commentCount ? '<i class="sep"></i><span>' + it.commentCount + ' 评论</span>' : '') +
      '</div></div>' +
      (it.coverUrl
        ? '<div class="card-cover"><img src="' + esc(img(it.coverUrl)) + '" alt="" loading="lazy" />' +
          (it.officialIdentify ? '<span class="badge">官方</span>' : '') + '</div>'
        : '') +
      '</a>'
    );
  }

  function reset() {
    state.pageNo = 1;
    state.hasMore = true;
    state.total = 0;
    feedEl.innerHTML = skeleton(4);
    endEl.textContent = '加载中…';
  }

  async function loadMore() {
    if (state.loading || !state.hasMore) return;
    state.loading = true;
    if (state.pageNo === 1 && !feedEl.querySelector('.skeleton')) feedEl.innerHTML = skeleton(3);

    try {
      const r = await api(
        '/api/explore/feed?pageNo=' + state.pageNo + '&pageSize=' + state.pageSize
      );
      if (state.pageNo === 1) feedEl.innerHTML = '';
      state.total = r.total;
      const list = r.list || [];
      feedEl.insertAdjacentHTML('beforeend', list.map(cardHtml).join(''));
      state.hasMore = r.hasMore;
      state.pageNo += 1;

      if (!feedEl.children.length) {
        feedEl.innerHTML = '<div class="empty">还没有内容</div>';
      }
      endEl.textContent = state.hasMore ? '上滑加载更多' : '已经到底了 · 共 ' + state.total + ' 条';
    } catch (err) {
      if (state.pageNo === 1) feedEl.innerHTML = '';
      endEl.textContent = '';
      toast(err.message);
    } finally {
      state.loading = false;
    }
  }

  /* ---------- 滚动加载 ---------- */
  let io = null;
  function bindScroll() {
    io = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && state.tab === '1001') loadMore();
      },
      { rootMargin: '600px 0px' }
    );
    io.observe(endEl);
  }

  (async function boot() {
    const ok = await initUser();
    if (!ok) return;
    await initTabs();
    reset();
    loadMore();
    bindScroll();
  })();
})();
