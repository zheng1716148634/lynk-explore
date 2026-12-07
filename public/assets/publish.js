/* 发布动态页（复刻官方 activity/publishStatus/page-publishStatus）
 * 支持「参与话题」入口带话题预填，多图 OSS 直传（服务端代理签名） */
(function () {
  const { api, toast, esc, qs } = window.LX;

  const contentInput = document.getElementById('contentInput');
  const contentCount = document.getElementById('contentCount');
  const aiBtn = document.getElementById('aiBtn');
  /** 按钮默认长相（含图标），生成中临时改成纯文字，结束后按原样恢复 */
  const AI_LABEL = aiBtn.innerHTML;
  const topicChips = document.getElementById('topicChips');
  const addTopicBtn = document.getElementById('addTopicBtn');
  const imgGrid = document.getElementById('imgGrid');
  const imgAdd = document.getElementById('imgAdd');
  const fileInput = document.getElementById('fileInput');
  const uploadHint = document.getElementById('uploadHint');
  const publishBtn = document.getElementById('publishBtn');
  const cancelBtn = document.getElementById('cancelBtn');

  const state = {
    loggedIn: false,
    topics: [], // { id, name }
    images: [], // 已上传的 url
    uploading: 0,
    publishing: false,
  };

  document.getElementById('back').addEventListener('click', () => {
    if (history.length > 1) history.back();
    else location.href = '/list';
  });
  cancelBtn.addEventListener('click', () => {
    if (history.length > 1) history.back();
    else location.href = '/list';
  });

  /* ---------- 登录校验 ---------- */

  (async function checkLogin() {
    try {
      const r = await api('/api/auth/me');
      state.loggedIn = Boolean(r.loggedIn);
    } catch (_) {
      state.loggedIn = false;
    }
    if (!state.loggedIn) {
      toast('请先登录后再发布动态');
      setTimeout(() => location.assign('/login'), 800);
    }
  })();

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

  /* ---------- 图片 ---------- */

  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files || []);
    fileInput.value = '';
    if (!files.length) return;
    const room = 9 - state.images.length - state.uploading;
    if (room <= 0) {
      toast('最多 9 张图片');
      return;
    }
    files.slice(0, room).forEach((f) => uploadOne(f));
  });

  function renderImgs() {
    // 重建除「添加」按钮外的预览
    [...imgGrid.querySelectorAll('.pub-img-item')].forEach((el) => el.remove());
    state.images.forEach((url, i) => {
      const el = document.createElement('div');
      el.className = 'pub-img-item';
      el.innerHTML =
        '<img src="' + esc(url) + '" alt="" /><button data-idx="' + i + '" aria-label="删除图片">×</button>';
      imgGrid.insertBefore(el, imgAdd);
    });
    imgAdd.style.display = state.images.length >= 9 ? 'none' : '';
  }

  imgGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.pub-img-item button');
    if (!btn) return;
    state.images.splice(Number(btn.dataset.idx), 1);
    renderImgs();
  });

  /** HEIC/HEIF（iPhone 默认格式）尽量在前端转成 JPEG，官方 App 也是这么做的 */
  function isHeic(file) {
    return /^image\/hei[cf]$/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
  }

  function toJpegDataUrl(dataUrl, maxSide) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, (maxSide || 2500) / Math.max(img.naturalWidth, img.naturalHeight));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            (blob) => {
              if (!blob) return reject(new Error('转换失败'));
              const r = new FileReader();
              r.onload = () => resolve(r.result);
              r.onerror = () => reject(new Error('读取转换结果失败'));
              r.readAsDataURL(blob);
            },
            'image/jpeg',
            0.9
          );
        } catch (e) {
          reject(e);
        }
      };
      img.onerror = () => reject(new Error('decode'));
      img.src = dataUrl;
    });
  }

  async function uploadOne(file) {
    if (file.size > 8 * 1024 * 1024) {
      toast('「' + file.name + '」超过 8MB，已跳过');
      return;
    }
    state.uploading += 1;
    updateUploadHint();
    try {
      let dataUrl = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(new Error('读取图片失败'));
        r.readAsDataURL(file);
      });
      let name = file.name;
      if (isHeic(file)) {
        try {
          dataUrl = await toJpegDataUrl(dataUrl);
          name = name.replace(/\.[^.]*$/, '') + '.jpg';
        } catch (_) {
          throw new Error('HEIC 图片此浏览器无法转换（建议用 Safari 选择，或改发 JPG/PNG）');
        }
      }
      const r = await api('/api/explore/upload', {
        method: 'POST',
        body: { name: name, data: dataUrl },
      });
      state.images.push(r.url);
      renderImgs();
    } catch (err) {
      toast(err.message || '图片上传失败');
    } finally {
      state.uploading -= 1;
      updateUploadHint();
      updatePublishBtn();
    }
  }

  function updateUploadHint() {
    uploadHint.textContent = state.uploading > 0 ? '正在上传图片… ' + state.uploading + ' 张' : '';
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
        body: { topicId: t.id, name: t.name },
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
      toast(err.message || 'AI 生成失败');
      // 未配置 AI 时引导去配置页
      if (err.code === 'ai.noKey' || err.code === 'ai.noModel') {
        setTimeout(() => location.assign('/auto'), 1200);
      }
    } finally {
      aiBtn.disabled = false;
      aiBtn.innerHTML = AI_LABEL;
    }
  });

  /* ---------- 发布 ---------- */

  contentInput.addEventListener('input', () => {
    contentCount.textContent = String(contentInput.value.length);
    updatePublishBtn();
  });

  function updatePublishBtn() {
    publishBtn.disabled =
      state.publishing || state.uploading > 0 || !contentInput.value.trim();
    publishBtn.textContent =
      state.uploading > 0 ? '图片上传中' : state.publishing ? '发布中…' : '发布';
  }

  publishBtn.addEventListener('click', async () => {
    const content = contentInput.value.trim();
    if (!content) return toast('请先填写动态内容');
    if (state.publishing || state.uploading > 0) return;
    if (!state.loggedIn) {
      toast('请先登录');
      return setTimeout(() => location.assign('/login'), 800);
    }

    state.publishing = true;
    updatePublishBtn();

    try {
      const r = await doPublish({ content, topics: state.topics, images: state.images });
      toast('发布成功 🎉');
      // 发布成功后作废列表页的返回恢复缓存，保证回列表能看到新内容
      try { sessionStorage.removeItem('lx.listCache'); } catch (_) {}
      // 官方发布成功后跳「我的发布」；这里回到广场看新动态
      setTimeout(() => {
        location.href = r.dynamicId
          ? '/dynamic?id=' + encodeURIComponent(r.dynamicId) + '&typeCode=' + encodeURIComponent(r.typeCode || 'lynkco-dtgc-001')
          : '/list';
      }, 900);
    } catch (err) {
      // 官方盾山要求人机验证：弹滑块，通过后自动重试一次（与官方 handlePublish 一致）
      if (err.code === 'article.dunshan.validate') {
        toast('官方要求人机验证，请完成滑块');
        try {
          const challenge = await LX.runCaptcha('publishDynamic');
          const r = await doPublish({
            content,
            topics: state.topics,
            images: state.images,
            skipDunshan: true,
            challenge,
          });
          toast('发布成功 🎉');
          setTimeout(() => {
            location.href = r.dynamicId
              ? '/dynamic?id=' + encodeURIComponent(r.dynamicId) + '&typeCode=' + encodeURIComponent(r.typeCode || 'lynkco-dtgc-001')
              : '/list';
          }, 900);
        } catch (err2) {
          toast(err2.message || '发布失败');
        }
      } else {
        toast(err.message || '发布失败');
        if (err.code === 'user-not-login' || err.code === 'user-login-invalid-expired') {
          setTimeout(() => location.assign('/login'), 1200);
        }
      }
    } finally {
      state.publishing = false;
      updatePublishBtn();
    }
  });

  function doPublish(payload) {
    return api('/api/explore/publish', { method: 'POST', body: payload });
  }

  updatePublishBtn();
})();
