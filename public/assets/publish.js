/* 话题文案工具：AI 生成 + 一键复制（无需登录，复制后自己去领克 App 发）
 * 支持「参与话题」入口带话题预填 */
(function () {
  const { api, toast, esc, qs } = window.LX;

  const contentInput = document.getElementById('contentInput');
  const contentCount = document.getElementById('contentCount');
  const aiBtn = document.getElementById('aiBtn');
  /** 按钮默认长相（含图标），生成中临时改成纯文字，结束后按原样恢复 */
  const AI_LABEL = aiBtn.innerHTML;
  const topicChips = document.getElementById('topicChips');
  const addTopicBtn = document.getElementById('addTopicBtn');
  const copyBtn = document.getElementById('copyBtn');

  const state = {
    topics: [], // { id, name }
  };

  /** 首页「API 配置」里那套三件套：随请求带给服务端，避免用写死的默认 key */
  function apiPayload() {
    return (window.LXAPI && window.LXAPI.payload()) || null;
  }

  document.getElementById('back').addEventListener('click', () => {
    if (history.length > 1) history.back();
    else location.href = '/list';
  });

  /* ---------- 话题 ---------- */

  function renderTopics() {
    topicChips.innerHTML = state.topics
      .map(
        (t, i) =>
          '<span class="pub-topic-chip"># ' + esc(t.name) +
          '<button data-idx="' + i + '" aria-label="移除话题">×</button></span>'
      )
      .join('');
  }

  topicChips.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-idx]');
    if (!btn) return;
    state.topics.splice(Number(btn.dataset.idx), 1);
    renderTopics();
  });

  // 从话题榜（picker 模式）带回来的选择
  function consumePick() {
    try {
      const raw = localStorage.getItem('lx_topic_pick');
      if (!raw) return;
      localStorage.removeItem('lx_topic_pick');
      const p = JSON.parse(raw);
      if (!p || !p.id || !p.name || Date.now() - Number(p.at || 0) > 30000) return;
      if (!state.topics.some((t) => t.id === p.id)) {
        if (state.topics.length >= 5) {
          toast('最多带 5 个话题');
          return;
        }
        state.topics.push({ id: String(p.id), name: String(p.name) });
        renderTopics();
      }
    } catch (_) {
      /* ignore */
    }
  }

  window.addEventListener('pageshow', consumePick);

  // 支持 /publish?topicId=xx&topicName=xx（参与话题入口）
  const qTopicId = qs('topicId');
  const qTopicName = qs('topicName');
  if (qTopicId && qTopicName) {
    state.topics.push({ id: qTopicId, name: qTopicName });
    renderTopics();
  }

  /* ---------- AI 生成文案 ---------- */

  aiBtn.addEventListener('click', async () => {
    if (aiBtn.disabled) return;
    if (!state.topics.length) {
      toast('请先选择一个话题，AI 会按话题要求来写');
      return;
    }
    const t = state.topics[0];
    aiBtn.disabled = true;
    aiBtn.textContent = '生成中…（约 10~60 秒）';
    try {
      const r = await api('/api/explore/topic-compose', {
        method: 'POST',
        body: { topicId: t.id, name: t.name, api: apiPayload() },
      });
      // 已有内容就换行追加，空则直接填入
      contentInput.value = contentInput.value.trim()
        ? contentInput.value.trim() + '\n\n' + r.content
        : r.content;
      contentInput.dispatchEvent(new Event('input'));
      if (r.notice) {
        toast(r.notice, 5200);
      } else {
        toast('已生成，不满意可再点一次换一版');
      }
    } catch (err) {
      const needKey = err.code === 'ai.http.401' || err.code === 'ai.http.403';
      toast(
        needKey ? 'AI Key 无效，请在首页右下角「API 配置」里换成自己的 Key' : err.message || 'AI 生成失败',
        needKey ? 4200 : 2400
      );
      // 未配置 / Key 失效时引导去配置页
      if (err.code === 'ai.noKey' || err.code === 'ai.noModel' || needKey) {
        setTimeout(() => location.assign('/list'), 1800);
      }
    } finally {
      aiBtn.disabled = false;
      aiBtn.innerHTML = AI_LABEL;
    }
  });

  /* ---------- 复制文案 ---------- */

  contentInput.addEventListener('input', () => {
    contentCount.textContent = String(contentInput.value.length);
    updateCopyBtn();
  });

  function updateCopyBtn() {
    copyBtn.disabled = !contentInput.value.trim();
  }

  copyBtn.addEventListener('click', async () => {
    const content = contentInput.value.trim();
    if (!content) return toast('请先填写或生成文案');
    let ok = false;
    // 手机通过 http://局域网IP 访问时 navigator.clipboard 不可用，
    // 退回 execCommand 选中复制的方案
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(content);
        ok = true;
      }
    } catch (_) {
      /* fallthrough */
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = content;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch (_) {
        ok = false;
      }
      ta.remove();
    }
    if (ok) {
      toast('已复制，打开领克 App 粘贴发布即可');
    } else {
      toast('复制失败，请长按输入框手动全选复制');
    }
  });

  updateCopyBtn();
})();
