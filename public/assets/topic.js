/* 话题详情页（复刻官方 exploration/talk/index） */
(function () {
  const { api, toast, img, esc, qs } = window.LX;

  const topicId = qs('id');
  const nameParam = qs('name');
  const feedEl = document.getElementById('feed');
  const endEl = document.getElementById('end');
  const heroEl = document.getElementById('topicHero');
  const sortTabsEl = document.getElementById('sortTabs');
  const joinBtn = document.getElementById('joinBtn');

  const state = {
    topic: null,
    sort: 'Hot', // Hot | New
    pageNo: 1,
    loading: false,
    hasMore: true,
    seq: 0,
    cooldownUntil: 0,
  };

  document.getElementById('back').addEventListener('click', () => {
    if (history.length > 1) history.back();
    else location.href = '/list';
  });

  /* ---------- 话题头 ---------- */

  function fmtHot(n) {
    const v = Number(n) || 0;
    if (v < 10000) return String(v);
    return (v / 10000).toFixed(1).replace(/\.0$/, '') + 'w';
  }

  function renderHero(t) {
    const marshal = t.marshalName
      ? '<div class="th-marshal">' +
        (t.marshalAvatar
          ? '<img class="avatar" src="' + esc(img(t.marshalAvatar)) + '" alt="" />'
          : '<span class="avatar avatar-txt">' + esc(t.marshalName.slice(0, 1)) + '</span>') +
        '<span>主持人 · ' + esc(t.marshalName) + '</span></div>'
      : '';

    heroEl.innerHTML =
      '<div class="topic-hero">' +
      (t.coverUrl ? '<img class="th-bg" src="' + esc(img(t.coverUrl)) + '" alt="" />' : '') +
      '<div class="th-mask"></div>' +
      '<div class="th-body">' +
      '<h1 class="th-name"># ' + esc(t.name) + ' #</h1>' +
      '<div class="th-stats">' +
      '<span><b>' + fmtHot(t.hotCount) + '</b>人气</span>' +
      (t.hotCountToday ? '<span><b>+' + t.hotCountToday + '</b>今日</span>' : '') +
      '</div>' +
      marshal +
      '</div></div>' +
      (t.remark
        ? '<div class="topic-remark"><b>话题介绍</b><p id="remarkText">' +
          esc(t.remark).replace(/\n/g, '<br>') +
          '</p><button class="remark-toggle" id="remarkToggle">展开全部</button></div>'
        : '');

    heroEl.style.display = '';

    const toggle = document.getElementById('remarkToggle');
    if (toggle) {
      toggle.addEventListener('click', () => {
        const p = document.getElementById('remarkText');
        const open = p.classList.toggle('open');
        toggle.textContent = open ? '收起' : '展开全部';
      });
    }
  }

  /* ---------- 动态列表 ---------- */

  function squareCardHtml(it) {
    if (!it) return '';
    const isArticle = it.type === 'article';
    const href = isArticle
      ? '/article?id=' + encodeURIComponent(it.id)
      : '/dynamic?id=' + encodeURIComponent(it.id) +
        (it.typeCode ? '&typeCode=' + encodeURIComponent(it.typeCode) : '');
    const open = '<a class="card square-card" href="' + href + '">';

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
      '</div></div>' +
      media +
      '</a>'
    );
  }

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

  function reset() {
    state.seq += 1;
    state.pageNo = 1;
    state.hasMore = true;
    state.loading = false;
    feedEl.innerHTML = skeleton(3);
    endEl.textContent = '加载中…';
  }

  async function loadMore() {
    if (state.loading || !state.hasMore || !topicId) return;
    state.loading = true;
    const mySeq = state.seq;
    const beforeHeight = document.documentElement.scrollHeight;

    try {
      const r = await api(
        '/api/explore/topic?id=' + encodeURIComponent(topicId) +
          '&sort=' + state.sort + '&pageNo=' + state.pageNo
      );
      if (mySeq !== state.seq) return;

      if (r.topic && !state.topic) {
        state.topic = r.topic;
        renderHero(r.topic);
        document.getElementById('navTitle').textContent = '# ' + r.topic.name + ' #';
        updateJoinBtn();
      }

      if (state.pageNo === 1) feedEl.innerHTML = '';
      feedEl.insertAdjacentHTML('beforeend', (r.list || []).map(squareCardHtml).join(''));
      state.hasMore = Boolean(r.hasMore);
      state.pageNo += 1;

      if (!feedEl.children.length) {
        feedEl.innerHTML = '<div class="empty">这个话题还没有动态，快来抢首发</div>';
      }
      endEl.textContent = state.hasMore ? '上滑加载更多' : '已经到底了';
    } catch (err) {
      if (mySeq !== state.seq) return;
      if (state.pageNo === 1) feedEl.innerHTML = '';
      endEl.textContent = '加载失败，点击重试';
      state.cooldownUntil = Date.now() + 3000;
      toast(err.message);
    } finally {
      if (mySeq === state.seq) {
        state.loading = false;
        if (document.documentElement.scrollHeight > beforeHeight) checkMore();
      }
    }
  }

  /* ---------- 排序 Tab ---------- */

  sortTabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.sort-tab');
    if (!btn || btn.dataset.sort === state.sort) return;
    [...sortTabsEl.children].forEach((t) => t.classList.toggle('active', t === btn));
    state.sort = btn.dataset.sort;
    reset();
    loadMore();
  });

  /* ---------- 参与话题 ---------- */

  function updateJoinBtn() {
    const t = state.topic;
    if (!t) return;
    // attribute=1 为广场通用话题，可直接带话题发动态；其余归属圈子/领地，官方也是跳 App 内发布
    if (t.attribute && t.attribute !== 1) {
      joinBtn.textContent = '该话题属于圈子发布 · 暂不支持网页端参与';
      joinBtn.disabled = true;
    }
  }

  joinBtn.addEventListener('click', () => {
    if (joinBtn.disabled) return;
    if (!topicId) return;
    const name = (state.topic && state.topic.name) || nameParam;
    location.href =
      '/publish?topicId=' + encodeURIComponent(topicId) +
      (name ? '&topicName=' + encodeURIComponent(name) : '');
  });

  /* ---------- 滚动加载 ---------- */

  let checkTimer = 0;
  function nearBottom() {
    const docEl = document.documentElement;
    const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    const y = window.scrollY || docEl.scrollTop || 0;
    return y + vh + 400 >= docEl.scrollHeight;
  }
  function checkMore() {
    if (checkTimer) return;
    checkTimer = setTimeout(() => {
      checkTimer = 0;
      if (state.loading || !state.hasMore) return;
      if (Date.now() < state.cooldownUntil) return;
      if (nearBottom()) loadMore();
    }, 80);
  }
  window.addEventListener('scroll', checkMore, { passive: true });
  window.addEventListener('resize', checkMore);
  endEl.addEventListener('click', () => {
    state.cooldownUntil = 0;
    loadMore();
  });

  /* ---------- 启动 ---------- */

  (async function boot() {
    if (!topicId) {
      feedEl.innerHTML = '<div class="error-box">缺少话题 id，请从话题榜或广场话题条进入</div>';
      endEl.textContent = '';
      joinBtn.disabled = true;
      return;
    }
    if (nameParam) {
      document.getElementById('navTitle').textContent = '# ' + nameParam + ' #';
    }
    reset();
    loadMore();
  })();
})();
