/* 话题榜页（复刻官方 exploration/talk/page-talk-list） */
(function () {
  const { api, toast, img, esc, qs } = window.LX;

  // picker=1 时是发布页的「选话题」模式：点击话题写回选择并返回
  const pickerMode = qs('picker') === '1';

  const mainEl = document.getElementById('main');
  const endEl = document.getElementById('end');
  const searchInput = document.getElementById('searchInput');
  const searchClear = document.getElementById('searchClear');

  const state = {
    pageNo: 1,
    pageSize: 10,
    loading: false,
    hasMore: true,
    keyword: '',
    hotLoaded: false,
    hotList: [],
    seq: 0,
  };

  document.getElementById('back').addEventListener('click', () => {
    if (history.length > 1) history.back();
    else location.href = '/list';
  });

  /* ---------- 渲染 ---------- */

  function topicRowHtml(t, rank) {
    const href =
      '/topic?id=' + encodeURIComponent(t.id) + '&name=' + encodeURIComponent(t.name) +
      (pickerMode ? '&picker=1' : '');
    return (
      '<a class="topic-row" href="' + href + '" data-id="' + esc(t.id) + '" data-name="' + esc(t.name) + '">' +
      (rank != null && rank < 3
        ? '<span class="topic-rank top">' + (rank + 1) + '</span>'
        : rank != null
          ? '<span class="topic-rank">' + (rank + 1) + '</span>'
          : '') +
      (t.coverUrl
        ? '<img class="topic-cover" src="' + esc(img(t.coverUrl)) + '" alt="" loading="lazy" />'
        : '<span class="topic-cover topic-cover-blank">#</span>') +
      '<div class="topic-info">' +
      '<b class="topic-name"># ' + esc(t.name) + '</b>' +
      '<span class="topic-meta">' +
      (t.marshalName ? '主持人 ' + esc(t.marshalName) : '#' + esc(t.name) + '#') +
      '</span>' +
      '</div>' +
      (t.hotCountToday ? '<span class="topic-today">今日 +' + t.hotCountToday + '</span>' : '') +
      '<span class="topic-heat">' + fmtHot(t.hotCount) + '热度</span>' +
      '</a>'
    );
  }

  /** 热门话题海报卡：官方 backGroundUrl 大图 + 底部渐变 + 话题名/热度 */
  function hotCardHtml(t) {
    const href =
      '/topic?id=' + encodeURIComponent(t.id) + '&name=' + encodeURIComponent(t.name) +
      (pickerMode ? '&picker=1' : '');
    return (
      '<a class="hot-card" href="' + href + '">' +
      (t.coverUrl
        ? '<img class="hot-card-bg" src="' + esc(img(t.coverUrl)) + '" alt="" loading="lazy" />'
        : '<div class="hot-card-bg hot-card-blank"></div>') +
      '<div class="hot-card-mask"></div>' +
      '<div class="hot-card-body">' +
      '<b class="hot-card-name"># ' + esc(t.name) + ' #</b>' +
      '<span class="hot-card-heat">🔥 ' + fmtHot(t.hotCount) + '热度</span>' +
      '</div></a>'
    );
  }

  /** 人气缩写（与官方 hotCountValue 一致） */
  function fmtHot(n) {
    const v = Number(n) || 0;
    if (v < 10000) return String(v);
    return (v / 10000).toFixed(1).replace(/\.0$/, '') + 'w';
  }

  /* ---------- 数据 ---------- */

  async function loadHot() {
    try {
      const r = await api('/api/explore/topics/hot');
      state.hotList = r.list || [];
    } catch (_) {
      state.hotList = [];
    }
    state.hotLoaded = true;
  }

  async function loadMore() {
    if (state.loading || !state.hasMore) return;
    state.loading = true;
    const mySeq = state.seq;

    try {
      const r = await api(
        '/api/explore/topics?pageNo=' + state.pageNo + '&pageSize=' + state.pageSize +
          '&keyword=' + encodeURIComponent(state.keyword)
      );
      if (mySeq !== state.seq) return;

      if (state.pageNo === 1) render(r.list || []);
      mainEl
        .querySelector('.topic-list-wrap')
        .insertAdjacentHTML('beforeend', (r.list || []).map((t) => topicRowHtml(t)).join(''));

      state.hasMore = Boolean(r.hasMore) && (r.list || []).length > 0;
      state.pageNo += 1;
      endEl.textContent = state.hasMore ? '上滑加载更多' : '已经到底了';
    } catch (err) {
      if (mySeq !== state.seq) return;
      if (state.pageNo === 1) {
        mainEl.innerHTML = '<div class="error-box">' + esc(err.message) + '</div>';
        endEl.textContent = '';
      } else {
        endEl.textContent = '加载失败，点击重试';
      }
    } finally {
      if (mySeq === state.seq) state.loading = false;
    }
  }

  /** 首屏：搜索词为空时先展示热门话题海报卡，再接全部话题分页 */
  function render(firstPage) {
    let html = '';
    if (!state.keyword && state.hotList.length) {
      html +=
        '<section class="topic-section"><h2 class="topic-section-title">🔥 热门话题</h2>' +
        '<div class="hot-cards">' + state.hotList.map(hotCardHtml).join('') + '</div></section>';
    }
    html +=
      '<section class="topic-section"><h2 class="topic-section-title">' +
      (state.keyword ? '搜索结果' : '全部话题') +
      '</h2><div class="topic-list-wrap"></div></section>';
    mainEl.innerHTML = html;
    mainEl
      .querySelector('.topic-list-wrap')
      .insertAdjacentHTML('beforeend', firstPage.map((t) => topicRowHtml(t)).join(''));

    const total = state.hotList.length + (firstPage || []).length;
    if (!total) {
      mainEl.innerHTML =
        '<div class="empty" style="padding:60px 0">没有找到相关话题<br><span class="hint">换个关键词试试，或去广场看看动态</span></div>';
      endEl.textContent = '';
    }
  }

  function reset() {
    state.seq += 1;
    state.pageNo = 1;
    state.hasMore = true;
    state.loading = false;
    mainEl.innerHTML =
      '<div class="page-loading">' +
      '<div class="skeleton" style="height:64px;width:100%;margin-bottom:12px"></div>' +
      '<div class="skeleton" style="height:64px;width:100%"></div></div>';
    endEl.textContent = '加载中…';
  }

  /* ---------- 搜索 ---------- */

  let searchTimer = 0;
  searchInput.addEventListener('input', () => {
    searchClear.style.display = searchInput.value ? '' : 'none';
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const kw = searchInput.value.trim();
      if (kw === state.keyword) return;
      state.keyword = kw;
      reset();
      loadMore();
    }, 350);
  });

  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    searchClear.style.display = 'none';
    state.keyword = '';
    reset();
    loadMore();
  });

  /* ---------- picker 模式：点击写回选择 ---------- */

  if (pickerMode) {
    document.body.classList.add('picker-mode');
    mainEl.addEventListener('click', (e) => {
      const row = e.target.closest('.topic-row, .hot-card');
      if (!row) return;
      e.preventDefault();
      try {
        localStorage.setItem(
          'lx_topic_pick',
          JSON.stringify({ id: row.dataset.id, name: row.dataset.name, at: Date.now() })
        );
      } catch (_) {
        /* ignore */
      }
      toast('已选择话题 #' + row.dataset.name);
      setTimeout(() => history.back(), 350);
    });
  }

  /* ---------- 滚动加载 ---------- */

  let checkTimer = 0;
  function nearBottom() {
    const docEl = document.documentElement;
    const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    const y = window.scrollY || docEl.scrollTop || 0;
    return y + vh + 400 >= docEl.scrollHeight;
  }
  window.addEventListener(
    'scroll',
    () => {
      if (checkTimer) return;
      checkTimer = setTimeout(() => {
        checkTimer = 0;
        if (nearBottom()) loadMore();
      }, 80);
    },
    { passive: true }
  );
  endEl.addEventListener('click', () => {
    if (state.loading || !state.hasMore) return;
    loadMore();
  });

  /* ---------- 启动 ---------- */

  (async function boot() {
    if (!state.keyword) await loadHot();
    loadMore();
  })();
})();
