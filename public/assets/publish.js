/* 话题文案工具：AI 生成 + 一键复制（无需登录，复制后自己去领克 App 发）
 * 支持「参与话题」入口带话题预填 */
(function () {
  const { api, toast, esc, qs } = window.LX;

  const guideInput = document.getElementById('guideInput');
  const contentInput = document.getElementById('contentInput');
  const contentCount = document.getElementById('contentCount');
  const aiBtn = document.getElementById('aiBtn');
  /** 按钮默认长相（含图标），生成中临时改成纯文字，结束后按原样恢复 */
  const AI_LABEL = aiBtn.innerHTML;
  const topicChips = document.getElementById('topicChips');
  const addTopicBtn = document.getElementById('addTopicBtn');
  const copyBtn = document.getElementById('copyBtn');
  const reqBox = document.getElementById('reqBox');
  const reqTopicName = document.getElementById('reqTopicName');
  const reqBody = document.getElementById('reqBody');

  const state = {
    topics: [], // { id, name }
    reqSeq: 0, // 防止话题快速切换时旧请求覆盖新结果
  };

  /** 首页「API 配置」里那套三件套：随请求带给服务端，避免用写死的默认 key */
  function apiPayload() {
    return (window.LXAPI && window.LXAPI.payload()) || null;
  }

  /** 去掉话题标签和 @ 提及，只留纯文案（与后端兜底清理保持一致） */
  function cleanCopy(text) {
    return String(text || '')
      .replace(/#([^#\r\n]{1,40})#/g, '')
      .replace(/(^|\s)#[\w\u4e00-\u9fa5·\-]{1,30}(?=\s|$)/g, '$1')
      .replace(/@[\w\u4e00-\u9fa5·.\-]{1,30}/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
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
    refreshRequirement();
  });

  /* ---------- 话题要求（从话题详情拉取，展示在页面里免得来回翻） ---------- */

  async function refreshRequirement() {
    const t = state.topics[0];
    const seq = ++state.reqSeq;
    if (!t || !t.id) {
      reqBox.hidden = true;
      return;
    }
    reqTopicName.textContent = '# ' + t.name + '#';
    reqBody.innerHTML = '<span class="pub-req-loading">加载中…</span>';
    reqBox.hidden = false;
    try {
      const r = await api('/api/explore/topic?id=' + encodeURIComponent(t.id) + '&pageSize=1');
      if (seq !== state.reqSeq) return; // 期间话题变了，丢弃旧结果
      const topic = r.topic || {};
      const remark = String(topic.remark || '').trim();
      const guidelines = String(topic.eventGuidelines || '').trim();
      const parts = [];
      if (remark) parts.push('<div class="pub-req-item"><b>话题介绍</b><p>' + esc(remark).replace(/\n/g, '<br>') + '</p></div>');
      if (guidelines) parts.push('<div class="pub-req-item"><b>参与要求</b><p>' + esc(guidelines).replace(/\n/g, '<br>') + '</p></div>');
      if (!parts.length) {
        reqBody.innerHTML = '<span class="pub-req-empty">该话题暂无具体要求说明</span>';
      } else {
        reqBody.innerHTML = parts.join('');
      }
    } catch (_) {
      if (seq !== state.reqSeq) return;
      reqBody.innerHTML = '<span class="pub-req-empty">话题要求加载失败，可返回话题页查看</span>';
    }
  }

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
        refreshRequirement();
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
    refreshRequirement();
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
        body: { topicId: t.id, name: t.name, hint: guideInput.value.trim(), api: apiPayload() },
      });
      // 只取纯文案（去掉偶发的话题标签和 @ 提及）
      const text = cleanCopy(r.content);
      // 已有内容就换行追加，空则直接填入
      contentInput.value = contentInput.value.trim()
        ? contentInput.value.trim() + '\n\n' + text
        : text;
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
    // 只复制纯文案正文，不带话题标签和 @ 提及
    const content = cleanCopy(contentInput.value);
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
