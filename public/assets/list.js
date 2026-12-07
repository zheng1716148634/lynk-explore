/* 列表页逻辑 */
(function () {
  const { api, toast, img, esc, relTime } = window.LX;

  const feedEl = document.getElementById('feed');
  const endEl = document.getElementById('end');
  const tabsEl = document.getElementById('tabs');
  const squareNav = document.getElementById('squareNav');
  const userBox = document.getElementById('userBox');

  // 广场栏目的 pageCode（官方lynkco3-cordova应用 pages/square/index）
  const SQUARE_CODE = 'LYNKCO_APP_1053';

  const state = {
    pageNo: 1, pageSize: 10, loading: false, hasMore: true, tab: '1001', total: 0,
    mode: 'feed', // feed=推荐信息流 / square=广场
    sort: 'hot',  // 广场排序：hot 热门 / new 最新（与官方一致默认热门）
    topics: [], topicsRendered: false,
    items: [],    // 已加载的原始条目，用于返回时还原列表
  };
  let seq = 0; // 请求序号：reset 后丢弃过期响应，避免旧数据混进新列表
  let cooldownUntil = 0; // 请求失败后的冷却时间，避免滚动时持续重试

  /* ---------- 返回恢复缓存 ----------
     详情页返回时页面会整体重载（服务器对 HTML 是 no-cache），这里把已加载的
     信息流与滚动位置存进 sessionStorage：TTL 内返回直接还原，不再刷新。 */
  const CACHE_KEY = 'lx.listCache';
  const SCROLL_KEY = 'lx.listScroll';
  const CACHE_TTL = 10 * 60 * 1000;
  let cachedTabs = null;

  function readCache() {
    try {
      const c = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
      if (!c || !Array.isArray(c.items) || !Array.isArray(c.tabs)) return null;
      if (Date.now() - c.at > CACHE_TTL) return null;
      return c;
    } catch (e) {
      return null;
    }
  }

  function writeCache() {
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({
        at: Date.now(),
        tab: state.tab, mode: state.mode, sort: state.sort,
        pageNo: state.pageNo, hasMore: state.hasMore, total: state.total,
        topics: state.topics, topicsRendered: state.topicsRendered,
        tabs: cachedTabs, items: state.items,
      }));
    } catch (e) { /* 存储满或隐私模式：缓存尽力而为 */ }
  }

  function clearListCache() {
    try { sessionStorage.removeItem(CACHE_KEY); } catch (e) {}
  }

  function saveScroll(y) {
    try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ y: y, at: Date.now() })); } catch (e) {}
  }

  function restoreScroll() {
    let s = null;
    try { s = JSON.parse(sessionStorage.getItem(SCROLL_KEY) || 'null'); } catch (e) {}
    if (!s || Date.now() - s.at > CACHE_TTL || s.y <= 0) return;
    const apply = () => window.scrollTo(0, s.y);
    apply();
    // 懒加载图片补齐高度后再校正两次，防止落点漂移
    setTimeout(apply, 150);
    setTimeout(apply, 500);
  }

  /* ---------- 顶部用户区 ---------- */
  async function initUser() {
    let r = null;
    try {
      r = await api('/api/auth/me');
    } catch (e) {
      r = null;
    }
    if (!r || !r.loggedIn) {
      // 未登录不再强制跳转，允许匿名浏览信息流；点赞/评论等操作会在使用时提示登录
      userBox.innerHTML = '<a href="/login" class="feed-logout">去登录</a>';
      return false;
    }
    const u = r.user || {};
    userBox.innerHTML =
      '<span>' + esc(u.displayName || '领克用户') + '</span>' +
      (u.avatarUrl
        ? '<img src="' + esc(img(u.avatarUrl)) + '" alt="" />'
        : '<span class="avatar avatar-txt">' + esc((u.displayName || '领').slice(0, 1)) + '</span>') +
      '<button id="sessBtn" class="sess-pill" aria-label="登录态检测">检测中…</button>' +
      '<button id="logoutBtn" class="feed-logout">退出</button>';
    document.getElementById('logoutBtn').addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST', body: {} });
      location.replace('/login');
    });
    return true;
  }

  /* ---------- 登录态指示灯 ---------- */
  // level: ok=绿 / warn=黄(本地会话将到期) / bad=红(token 失效或未登录)
  function sessLevel(st) {
    if (!st || !st.loggedIn) return 'bad';
    if (!st.tokenValid) return 'bad';
    if (st.session && st.session.remainingMs < 24 * 3600 * 1000) return 'warn';
    return 'ok';
  }

  function sessLabel(st) {
    const lv = sessLevel(st);
    if (lv === 'bad') return '已失效';
    if (lv === 'warn') return '将到期';
    return '正常';
  }

  async function checkSession(openPanel) {
    const pill = document.getElementById('sessBtn');
    if (!pill) return;
    pill.textContent = '检测中…';
    pill.className = 'sess-pill';
    let st;
    try {
      st = await api('/api/auth/session-status');
    } catch (e) {
      pill.textContent = '检测失败';
      pill.className = 'sess-pill bad';
      if (openPanel) sessPanel(null, e.message);
      return;
    }
    const lv = sessLevel(st);
    pill.textContent = sessLabel(st);
    pill.className = 'sess-pill ' + lv;
    if (openPanel) sessPanel(st);
  }

  /** 登录态详情浮层（点击状态灯弹出） */
  function sessPanel(st, errMsg) {
    const old = document.getElementById('sessPanel');
    if (old) old.remove();

    const row = (k, v, cls) =>
      '<div class="sp-row"><span class="sp-k">' + k + '</span><span class="sp-v ' + (cls || '') + '">' + v + '</span></div>';
    let body;
    if (!st) {
      body = '<div class="sp-err">' + esc(errMsg || '检测失败') + '</div>';
    } else if (!st.loggedIn) {
      body = '<div class="sp-err">本地没有登录会话，请先登录。</div>';
    } else {
      const lv = sessLevel(st);
      const sess = st.session || {};
      body =
        row('官方 token 实测', st.tokenValid ? '✔ 有效' : '✖ 已失效', st.tokenValid ? 'good' : 'badg') +
        (st.tokenValid ? '' : row('失效原因', esc(st.tokenMessage || st.tokenCode || '未知'), 'badg')) +
        row('登录账号', esc((st.user && st.user.displayName) || '领克用户')) +
        row('会话创建', LX.fmtDate(sess.createdAt)) +
        row('最近活跃', LX.fmtDate(sess.updatedAt)) +
        row('本地会话到期', LX.fmtDate(sess.expiresAt) + '（剩 ' + esc(sess.remainingText || '-') + '）') +
        row('本次检测', LX.fmtDate(st.checkedAt));
      if (lv === 'warn') {
        body += '<div class="sp-note">⚠️ 本地会话不足 24 小时，到期后需要重新登录；官方 token 有效不受此影响。</div>';
      }
    }
    const el = document.createElement('div');
    el.id = 'sessPanel';
    el.className = 'sess-panel';
    el.innerHTML =
      '<div class="sp-head"><b>登录态</b><button class="sp-close" aria-label="关闭">✕</button></div>' +
      body +
      '<div class="sp-actions">' +
      '<button class="sp-btn" id="spRecheck">重新检测</button>' +
      '<button class="sp-btn primary" id="spRelogin">重新登录</button>' +
      '</div>';
    document.body.appendChild(el);

    el.querySelector('.sp-close').addEventListener('click', () => el.remove());
    el.querySelector('#spRecheck').addEventListener('click', () => {
      el.remove();
      checkSession(true);
    });
    el.querySelector('#spRelogin').addEventListener('click', () => {
      location.href = '/login';
    });
    // 点击浮层以外区域关闭
    setTimeout(() => {
      const close = (e) => {
        if (!el.contains(e.target) && e.target !== document.getElementById('sessBtn')) {
          el.remove();
          document.removeEventListener('click', close);
        }
      };
      document.addEventListener('click', close);
    }, 0);
  }

  /* ---------- 栏目 ---------- */
  function renderTabs(tabs) {
    tabsEl.innerHTML = tabs
      .map(
        (t) =>
          '<button class="tab' + (t.pageCode === state.tab ? ' active' : '') + '" data-code="' +
          esc(t.pageCode) + '">' + esc(t.name) + '</button>'
      )
      .join('');
  }

  function bindTabs() {
    tabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab');
      if (!btn) return;
      const code = btn.dataset.code;
      if (code === state.tab) {
        // 再点当前栏目 = 手动刷新（返回还原后唯一的主动刷新入口）
        clearListCache();
        reset();
        loadMore();
        return;
      }
      [...tabsEl.children].forEach((t) => t.classList.toggle('active', t === btn));
      state.tab = code;
      state.mode = code === SQUARE_CODE ? 'square' : 'feed';
      // 排序切换条只在广场下显示；切栏目时恢复默认热门
      squareNav.hidden = state.mode !== 'square';
      [...squareNav.children].forEach((b) => b.classList.toggle('active', b.dataset.sort === state.sort));
      reset();
      loadMore();
    });
  }

  async function initTabs() {
    try {
      const r = await api('/api/explore/tabs');
      // 本复刻只接入「首页 / 推荐」信息流与「广场」动态，其余栏目（车型/本地/资讯）由官方独立模块渲染
      const KEEP = ['1001', SQUARE_CODE];
      const tabs = (r.tabs || []).filter((t) => KEEP.indexOf(t.pageCode) >= 0);
      if (!tabs.length) throw new Error('empty');
      const def = tabs.find((t) => t.isDefault) || tabs[0];
      state.tab = def.pageCode;
      cachedTabs = tabs;
      renderTabs(tabs);
    } catch (e) {
      tabsEl.innerHTML = '<button class="tab active">推荐</button>';
    }
  }

  /* ---------- 广场排序切换 ---------- */
  squareNav.addEventListener('click', (e) => {
    const btn = e.target.closest('.square-sort');
    if (!btn || btn.dataset.sort === state.sort) return;
    [...squareNav.children].forEach((b) => b.classList.toggle('active', b === btn));
    state.sort = btn.dataset.sort;
    reset();
    loadMore();
  });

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

  /* ---------- 广场卡片 ---------- */
  function squareCardHtml(it) {
    if (!it) return '';
    const isArticle = it.type === 'article';
    // 文章 → 现有文章详情页；动态 → 动态详情页（需带官方的来源类型编码 typeCode）
    const href = isArticle
      ? '/article?id=' + encodeURIComponent(it.id)
      : '/dynamic?id=' + encodeURIComponent(it.id) +
        (it.typeCode ? '&typeCode=' + encodeURIComponent(it.typeCode) : '');
    const open = '<a class="card square-card" href="' + href + '">';

    // 封面：文章用封面图；动态取首图，多图时加角标
    let media = '';
    if (it.coverUrl) {
      const more = !isArticle && it.imageCount > 1 ? '<span class="sq-count">' + it.imageCount + ' 图</span>' : '';
      media = '<div class="card-cover"><img src="' + esc(img(it.coverUrl)) + '" alt="" loading="lazy" />' + more + '</div>';
    }

    const tagsHtml = (it.tags || [])
      .slice(0, 3)
      .map((t) => '<span class="sq-tag"># ' + esc(t) + '</span>')
      .join('');

    return (
      open +
      '<div class="card-main">' +
      (isArticle && it.title ? '<div class="card-title">' + esc(it.title) + '</div>' : '') +
      (it.desc ? '<div class="card-desc' + (isArticle ? '' : ' sq-text') + '">' + esc(it.desc) + '</div>' : '') +
      (tagsHtml ? '<div class="sq-tags">' + tagsHtml + '</div>' : '') +
      '<div class="card-meta">' +
      '<span class="name">' + esc(it.author) + '</span>' +
      (it.communityIdentify && it.communityIdentify.length
        ? '<i class="sep"></i><span>' + esc(it.communityIdentify[0]) + '</span>'
        : '') +
      '</div>' +
      '<div class="sq-stats">' +
      '<span>' + (it.likeCount || 0) + ' 赞</span>' +
      '<span>' + (it.commentCount || 0) + ' 评论</span>' +
      '<span class="sq-type">' + esc(it.contentType || (isArticle ? '文章' : '动态')) + '</span>' +
      '</div></div>' +
      media +
      '</a>'
    );
  }

  /* ---------- 广场 · 热门话题卡（官方 App 同款：bg 卡图 + 题图 + 三行列表） ---------- */
  const TOPIC_IMG = 'https://app-cdn.lynkco.com/lynkco-images/applets-images/';

  /** 人气缩写：与官方 hotNumFil 一致（>=1万 显示 x.xw） */
  function fmtHot(n) {
    const v = Number(n) || 0;
    if (v < 10000) return String(v);
    return (v / 10000).toFixed(1).replace(/\.0$/, '') + 'w';
  }

  function topicStripHtml(topics) {
    const rows = topics.slice(0, 3).map((t, i) => {
      // 官方：第 1 条挂「新」角标、第 2 条挂「热」角标
      const badge = i === 0 ? 'new' : i === 1 ? 'hot' : '';
      return (
        '<button class="topic-card-row" data-id="' + esc(t.id) +
        '" data-name="' + esc(t.content || t.name || '') + '">' +
        '<span class="tcr-left">' +
        '<span class="tcr-icon" aria-hidden="true"></span>' +
        '<span class="tcr-name">' + esc(t.content || t.name) + '</span>' +
        (badge
          ? '<img class="tcr-badge" src="' + img(TOPIC_IMG + 'miniapp-theme-mode/' + badge + '_light.png') + '" alt="" />'
          : '') +
        '</span>' +
        '<span class="tcr-heat">' + fmtHot(t.hotCount) + '热度</span>' +
        '</button>'
      );
    }).join('');

    return (
      '<section class="topic-card">' +
      '<div class="topic-card-head">' +
      '<span class="topic-card-title" role="img" aria-label="热门话题"></span>' +
      '<a class="topic-card-more" href="/topics" aria-label="全部话题"></a>' +
      '</div>' +
      '<div class="topic-card-list">' + rows + '</div>' +
      '</section>' +
      '<button class="square-fab" id="pubBtn" aria-label="发布动态">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>' +
      '</button>'
    );
  }

  function bindTopicStrip() {
    feedEl.querySelectorAll('.topic-card-row').forEach((row) => {
      row.addEventListener('click', () => {
        location.href =
          '/topic?id=' + encodeURIComponent(row.dataset.id) +
          '&name=' + encodeURIComponent(row.dataset.name);
      });
    });
    const fab = document.getElementById('pubBtn');
    if (fab) fab.addEventListener('click', () => { location.href = '/publish'; });
  }

  function reset() {
    seq += 1;
    state.pageNo = 1;
    state.hasMore = true;
    state.total = 0;
    state.loading = false;
    state.topicsRendered = false;
    state.items = [];
    feedEl.innerHTML = skeleton(4);
    endEl.textContent = '加载中…';
  }

  function updateEnd() {
    endEl.textContent = state.hasMore
      ? '上滑加载更多'
      : state.mode === 'square'
        ? '已经到底了'
        : '已经到底了 · 共 ' + state.total + ' 条';
  }

  async function loadMore() {
    if (state.loading || !state.hasMore) return;
    state.loading = true;
    const mySeq = seq;
    const beforeHeight = document.documentElement.scrollHeight;
    if (state.pageNo === 1 && !feedEl.querySelector('.skeleton')) feedEl.innerHTML = skeleton(3);

    try {
      let list;
      let hasMore;
      if (state.mode === 'square') {
        const r = await api('/api/explore/square?pageNo=' + state.pageNo + '&sort=' + state.sort);
        if (mySeq !== seq) return;
        list = r.list || [];
        hasMore = r.hasMore;
        if (r.topics && r.topics.length) state.topics = r.topics;
      } else {
        const r = await api(
          '/api/explore/feed?pageNo=' + state.pageNo + '&pageSize=' + state.pageSize
        );
        if (mySeq !== seq) return;
        state.total = r.total;
        list = r.list || [];
        hasMore = r.hasMore;
      }

      if (state.pageNo === 1) feedEl.innerHTML = '';
      feedEl.insertAdjacentHTML(
        'beforeend',
        (state.mode === 'square' ? list.map(squareCardHtml) : list.map(cardHtml)).join('')
      );
      // 广场首屏：在列表最上方插入热门话题条（只插一次）
      if (state.mode === 'square' && state.pageNo === 1 && state.topics.length && !state.topicsRendered) {
        feedEl.insertAdjacentHTML('afterbegin', topicStripHtml(state.topics));
        state.topicsRendered = true;
        bindTopicStrip();
      }
      state.hasMore = hasMore;
      state.pageNo += 1;
      state.items = state.items.concat(list);
      writeCache();

      if (!feedEl.children.length) {
        feedEl.innerHTML = '<div class="empty">还没有内容</div>';
      }
      updateEnd();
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

  /** 用缓存还原列表：不请求信息流接口，直接重渲染已加载条目并回到原滚动位置 */
  function restoreFromCache(c) {
    cachedTabs = c.tabs;
    state.tab = c.tab;
    state.mode = c.mode;
    state.sort = c.sort;
    state.items = c.items;
    state.pageNo = c.pageNo;
    state.hasMore = c.hasMore;
    state.total = c.total;
    state.topics = c.topics || [];
    renderTabs(c.tabs);
    squareNav.hidden = state.mode !== 'square';
    [...squareNav.children].forEach((b) => b.classList.toggle('active', b.dataset.sort === state.sort));
    feedEl.innerHTML = (state.mode === 'square' ? state.items.map(squareCardHtml) : state.items.map(cardHtml)).join('');
    if (state.mode === 'square' && c.topicsRendered && state.topics.length) {
      feedEl.insertAdjacentHTML('afterbegin', topicStripHtml(state.topics));
      state.topicsRendered = true;
      bindTopicStrip();
    }
    if (!feedEl.children.length) {
      feedEl.innerHTML = '<div class="empty">还没有内容</div>';
    }
    updateEnd();
    restoreScroll();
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
      const loadable =
        state.mode === 'square' ? true : state.tab === '1001';
      if (!loadable || state.loading || !state.hasMore) return;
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
    let saveTick = 0;
    const onScroll = () => {
      if (!saveTick) {
        saveTick = setTimeout(() => {
          saveTick = 0;
          saveScroll(window.scrollY || document.documentElement.scrollTop || 0);
        }, 300);
      }
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        checkMore();
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    // 离开页面前（点卡片进详情）补存一次，防止最后一次节流写入还没落
    window.addEventListener('pagehide', () =>
      saveScroll(window.scrollY || document.documentElement.scrollTop || 0));

    // 兜底：点击底部提示也能继续加载
    endEl.addEventListener('click', () => {
      const loadable = state.mode === 'square' ? true : state.tab === '1001';
      if (!loadable || state.loading || !state.hasMore) return;
      cooldownUntil = 0;
      loadMore();
    });
  }

  (async function boot() {
    await initUser(); // 未登录也继续，允许匿名浏览
    const sessBtn = document.getElementById('sessBtn');
    if (sessBtn) sessBtn.addEventListener('click', () => checkSession(true));
    checkSession(false); // 后台静默检测一次，状态灯点亮
    bindTabs();
    const c = readCache();
    if (c) {
      // 从详情页返回：还原上次加载的列表与滚动位置，不重新拉取信息流
      restoreFromCache(c);
      bindScroll();
      return;
    }
    await initTabs();
    reset();
    loadMore();
    bindScroll();
  })();
})();
