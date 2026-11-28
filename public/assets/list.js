/* 列表页逻辑 */
(function () {
  const { api, toast, img, esc, relTime } = window.LX;

  const feedEl = document.getElementById('feed');
  const endEl = document.getElementById('end');
  const tabsEl = document.getElementById('tabs');
  const userBox = document.getElementById('userBox');

  const state = { pageNo: 1, pageSize: 10, loading: false, hasMore: true, tab: '1001', total: 0 };
  let seq = 0; // 请求序号：reset 后丢弃过期响应，避免旧数据混进新列表
  let cooldownUntil = 0; // 请求失败后的冷却时间，避免滚动时持续重试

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
    seq += 1;
    state.pageNo = 1;
    state.hasMore = true;
    state.total = 0;
    state.loading = false;
    feedEl.innerHTML = skeleton(4);
    endEl.textContent = '加载中…';
  }

  async function loadMore() {
    if (state.loading || !state.hasMore) return;
    state.loading = true;
    const mySeq = seq;
    const beforeHeight = document.documentElement.scrollHeight;
    if (state.pageNo === 1 && !feedEl.querySelector('.skeleton')) feedEl.innerHTML = skeleton(3);

    try {
      const r = await api(
        '/api/explore/feed?pageNo=' + state.pageNo + '&pageSize=' + state.pageSize
      );
      if (mySeq !== seq) return;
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
      if (mySeq !== seq) return;
      if (state.pageNo === 1) feedEl.innerHTML = '';
      endEl.textContent = '加载失败，点击重试';
      cooldownUntil = Date.now() + 3000;
      toast(err.message);
    } finally {
      if (mySeq === seq) {
        state.loading = false;
        // 新内容渲染后触发区可能仍在屏幕内，主动续拉下一屏
        if (document.documentElement.scrollHeight > beforeHeight) checkMore();
      }
    }
  }

  /* ---------- 滚动加载 ---------- */
  const TRIGGER = 400; // 距底部多少像素开始预加载
  let io = null;
  let checkTimer = 0;

  function nearBottom() {
    const docEl = document.documentElement;
    const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    const y = window.scrollY || docEl.scrollTop || 0;
    return y + vh + TRIGGER >= docEl.scrollHeight;
  }

  /**
   * 主动复检是否需要继续加载。
   * 移动端首屏内容常常不足「一屏 + rootMargin」，IntersectionObserver 只会回调一次 isIntersecting=true，
   * 之后 end 一直停在触发区内不会再有 true 事件，页面就再也拉不动了；所以渲染完成和滚动时都要复检。
   */
  function checkMore() {
    if (checkTimer) return;
    checkTimer = setTimeout(() => {
      checkTimer = 0;
      if (state.tab !== '1001' || state.loading || !state.hasMore) return;
      if (Date.now() < cooldownUntil) return;
      if (nearBottom()) loadMore();
    }, 80);
  }

  function bindScroll() {
    io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) checkMore();
      },
      { rootMargin: '0px 0px ' + TRIGGER + 'px 0px' }
    );
    io.observe(endEl);

    // 惯性滚动时 IntersectionObserver 回调不够及时，用 scroll 兜底
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        checkMore();
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);

    // 兜底：点击底部提示也能继续加载
    endEl.addEventListener('click', () => {
      if (state.tab !== '1001' || state.loading || !state.hasMore) return;
      cooldownUntil = 0;
      loadMore();
    });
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
