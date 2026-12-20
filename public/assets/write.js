/* 写文章：AI 按领克文章范式生成标题/摘要/正文，逐段复制，用户自行配图发布 */
(function () {
  const { api, toast, esc } = window.LX;

  const $ = (id) => document.getElementById(id);
  const subjectEl = $('subject');
  const hintEl = $('hint');
  const toneEl = $('tone'); // 可能不存在，语气用按钮组
  const refIdEl = $('refId');
  const genBtn = $('genBtn');
  const result = $('result');
  const bar = $('bar');
  const GEN_LABEL = genBtn.innerHTML;

  let tone = '';
  let data = null; // { title, digest, body, tags }

  /** 首页「API 配置」里那套三件套：随请求带给服务端，避免用写死的默认 key */
  function apiPayload() {
    return (window.LXAPI && window.LXAPI.payload()) || null;
  }

  document.getElementById('back').addEventListener('click', () => {
    if (history.length > 1) history.back();
    else location.href = '/list';
  });

  /* ---------- 语气选择 ---------- */
  $('tones').addEventListener('click', (e) => {
    const btn = e.target.closest('.wr-tone');
    if (!btn) return;
    document.querySelectorAll('.wr-tone').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    tone = btn.dataset.tone || '';
  });

  /* ---------- 领克07 随机主题库 ---------- */
  // 每条：[主题, 补充说明, 建议语气]
  const TOPIC_BANK = [
    ['第一次开领克07跑长途，高速上的踏实感', '写第一次带家人跑高速，辅助驾驶、隔音、座椅舒服，服务区休息的细节', '温暖'],
    ['周末开着07去山里，山路才是它的主场', '写山路驾驶的操控、过弯、动力响应，沿途风景和到山顶的心情', '轻松'],
    ['提车三个月，聊聊07最让我惊喜的几个瞬间', '写真实用车三个月里印象深的细节：无框车门、车机、音响、空间，避免广告腔', '稳重'],
    ['带着孩子坐后排，07让我这个当爸的放心了', '写带娃出行，后排空间、儿童安全座椅、孩子在后排的状态，家人视角', '温暖'],
    ['下班路上，07是我短暂逃离喧嚣的小空间', '写下班车内独处，关上车门、放首歌、座椅放倒，城市夜色和情绪', '文艺'],
    ['领克07的油耗，跑了一万公里我服了', '写真实油耗数据、加油场景、省心的感受，用具体数字和加油站画面', '稳重'],
    ['露营季，把07的后备箱塞满是什么体验', '写露营装备装车、后备箱空间、到达营地、车旁边搭帐篷的过程', '轻松'],
    ['下雨天开07，这种安全感是谁懂', '写雨天驾驶，雨刮、视野、轮胎抓地、车灯，雨夜路上的安心感', '温暖'],
    ['深夜独自开车回家，07陪我走过最后一段路', '写夜驾、城市灯光、车机放歌、到家前舍不得下车的心情', '文艺'],
    ['朋友坐上我的07，问的第一句话让我笑了', '写朋友第一次坐车的反应，无框车门、内饰质感、加速，朋友对话', '轻松'],
    ['领克07陪我跨城通勤，这一年值不值', '写跨城通勤日常，早起、里程、加油、车机导航，一年下来的真实感受', '稳重'],
    ['秋天带家人去看银杏，07停在那棵树下', '写秋季自驾看风景，车停在银杏树下，家人拍照、落叶、暖阳', '文艺'],
    ['领克07的音响，让我重新爱上了听歌', '写车载音响体验，某首歌、下班路上、音质细节，音乐带来的情绪', '文艺'],
    ['第一次自己洗车，才发现07的线条这么耐看', '写自己洗车的过程，车身线条、水珠、擦车细节，洗完的满足感', '轻松'],
    ['节假日返程堵车，07让等待也没那么烦', '写堵车场景，辅助驾驶跟车、车机、空调，堵车里的心态和小确幸', '轻松'],
    ['领克07陪我经历的第一次自驾露营', '写第一次露营的完整过程，出发、装车、路上、扎营、夜晚，新车体验', '温暖'],
    ['终于明白为什么很多人第一眼就爱上07', '写外观颜值，无框车门、溜背、车色、前脸，停在路边回头的瞬间', '轻松'],
    ['带爸妈坐07，他们一路夸个不停', '写载父母的出行，老人对空间、座椅、安静的评价，家人的满足感', '温暖'],
    ['领克07跑山路，动力和底盘给了我信心', '写山路驾驶的操控质感，超车、过弯、底盘支撑，驾驶乐趣', '稳重'],
    ['加班到很晚，07的车机陪我卸下疲惫', '写夜里用车，车机语音、氛围灯、放歌，一个人在车里放松的时刻', '文艺'],
    ['开着07去海边，找回久违的松弛感', '写海边自驾，吹海风、沿海公路、停车看海、夕阳，放松的心情', '轻松'],
    ['提车后的第一个冬天，07的暖和劲儿', '写冬季用车，座椅加热、空调、除霜、冷车启动，冬天的温暖细节', '温暖'],
    ['领克07的空间，装下了我们一家人的周末', '写一家人周末出行，后备箱装东西、后排坐人、装载能力，家庭场景', '温暖'],
    ['一个人开车去陌生城市，07让我不再紧张', '写独自远行，导航、辅助驾驶、停车辅助，克服紧张独立完成旅程', '稳重'],
    ['领克07的语音助手，成了我开车时最顺手的工具', '写车机语音交互，导航、切歌、调空调，解放双手的真实体验', '轻松'],
    ['周末带家人去郊外，07一路都很稳', '写周末郊游，装载、路况、家人感受，稳健从容的驾驶体验', '温暖'],
    ['开了一年07，聊聊那些不被注意的小细节', '写长期用车才发现的贴心设计：储物、杯架、氛围灯、门板，细节控', '稳重'],
    ['领克07陪我看过的最美的一次日落', '写某次日落自驾，车停在观景点，晚霞、剪影、安静的片刻', '文艺'],
    ['第一次带07去洗车店，被问是不是新车', '写洗车、美容场景，别人对车的评价，车主的小得意和日常', '轻松'],
    ['领克07让我重新爱上了周末出门', '写有了车之后生活方式的变化，周末不再宅家，说走就走的自在', '温暖'],
  ];

  let lastTopicIdx = -1;
  function randomTopic() {
    let i = Math.floor(Math.random() * TOPIC_BANK.length);
    if (TOPIC_BANK.length > 1 && i === lastTopicIdx) i = (i + 1) % TOPIC_BANK.length;
    lastTopicIdx = i;
    const [subject, hint, suggestedTone] = TOPIC_BANK[i];
    subjectEl.value = subject;
    hintEl.value = hint;
    // 同步语气选择到该主题的建议语气
    document.querySelectorAll('.wr-tone').forEach((b) => {
      const on = b.dataset.tone === suggestedTone;
      b.classList.toggle('active', on);
      if (on) tone = suggestedTone;
    });
    toast('已随机一个领克07主题，可点「生成文章」');
  }
  $('randomBtn').addEventListener('click', randomTopic);

  /* ---------- 从链接或 id 里提取文章 id ---------- */
  function parseRefId(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^\d+$/.test(s)) return s;
    try {
      const u = new URL(s);
      return u.searchParams.get('id') || '';
    } catch (_) {
      const m = s.match(/[?&]id=(\d+)/);
      return m ? m[1] : '';
    }
  }

  /* ---------- 复制工具（含 http 环境降级） ---------- */
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_) {}
    ta.remove();
    return ok;
  }

  /* ---------- 生成 ---------- */
  genBtn.addEventListener('click', async () => {
    const subject = subjectEl.value.trim();
    if (!subject) {
      toast('请先写下你想写的主题');
      subjectEl.focus();
      return;
    }
    const refId = parseRefId(refIdEl.value);
    if (refIdEl.value.trim() && !refId) {
      toast('没能从链接里识别文章 id，留空即可按内置范式写作');
      return;
    }

    genBtn.disabled = true;
    genBtn.textContent = '生成中…（约 10~60 秒）';
    try {
      const r = await api('/api/explore/article-compose', {
        method: 'POST',
        body: {
          subject,
          hint: hintEl.value.trim(),
          tone,
          refId,
          api: apiPayload(),
        },
      });
      data = { title: r.title || '', digest: r.digest || '', body: r.body || '', tags: r.tags || [] };
      render(r.notice || '');
      toast('已生成，可逐段复制');
    } catch (err) {
      const needKey = err.code === 'ai.http.401' || err.code === 'ai.http.403';
      toast(
        needKey ? 'AI Key 无效，请在首页右下角「API 配置」里换成自己的 Key' : err.message || '生成失败，请重试',
        needKey ? 4200 : 2400
      );
      if (err.code === 'ai.noKey' || err.code === 'ai.noModel' || needKey) {
        setTimeout(() => location.assign('/list'), 1800);
      }
    } finally {
      genBtn.disabled = false;
      genBtn.innerHTML = GEN_LABEL;
    }
  });

  /* ---------- 渲染结果 ---------- */
  function render(notice) {
    $('outTitle').textContent = data.title || '（未生成标题，可自己拟一个）';
    $('outDigest').textContent = data.digest || '（未生成摘要）';

    const tagsBlock = $('tagsBlock');
    if (data.tags.length) {
      tagsBlock.hidden = false;
      $('outTags').innerHTML = data.tags.map((t) => '<span class="wr-tag"># ' + esc(t) + '</span>').join('');
    } else {
      tagsBlock.hidden = true;
      $('outTags').innerHTML = '';
    }

    const paras = data.body.split(/\n\s*\n/).filter((p) => p.trim());
    $('outBody').innerHTML = paras.map((p) => '<p>' + esc(p) + '</p>').join('');
    $('bodyMeta').textContent = '· ' + paras.length + ' 段 · ' + data.body.replace(/\s/g, '').length + ' 字';

    const noticeEl = $('notice');
    if (notice) {
      noticeEl.hidden = false;
      noticeEl.textContent = notice;
    } else {
      noticeEl.hidden = true;
    }

    result.hidden = false;
    bar.hidden = false;
    result.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- 分段复制 ---------- */
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('.wr-copy');
    if (!btn || !data) return;
    const key = btn.dataset.copy;
    let text = '';
    if (key === 'title') text = data.title;
    else if (key === 'digest') text = data.digest;
    else if (key === 'body') text = data.body;
    else if (key === 'tags') text = data.tags.map((t) => '#' + t).join(' ');
    if (!text) {
      toast('这一段是空的');
      return;
    }
    const ok = await copyText(text);
    toast(ok ? '已复制，去领克 App 粘贴即可' : '复制失败，请长按文字手动复制');
  });

  /* ---------- 复制全文 ---------- */
  $('copyAllBtn').addEventListener('click', async () => {
    if (!data) return;
    const parts = [];
    if (data.title) parts.push('【标题】' + data.title);
    if (data.digest) parts.push('【摘要】' + data.digest);
    if (data.tags.length) parts.push('【标签】' + data.tags.map((t) => '#' + t).join(' '));
    parts.push('【正文】\n' + data.body);
    const ok = await copyText(parts.join('\n\n'));
    toast(ok ? '已复制全文' : '复制失败，请长按文字手动复制');
  });
})();
