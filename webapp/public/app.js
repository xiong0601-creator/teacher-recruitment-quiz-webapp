/* 教师招聘综合测试 · 网页版刷题
   纯前端 + 本地 Node 代理（/api/probe、/api/chat）。数据来自 questions.js。 */
(function () {
  'use strict';

  var DATA = window.QUIZ_DATA;
  if (!DATA || !Array.isArray(DATA.questions)) {
    document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif">题库加载失败：请确认 questions.js 与 index.html 在同一目录。</div>';
    return;
  }

  var KEYS = ['A', 'B', 'C', 'D', 'E', 'F'];
  var LS = {
    records: 'web_quiz_records_v1',
    recordsBackup: 'web_quiz_records_v1_backup',
    fixes: 'web_quiz_fixes_v1',
    positions: 'web_quiz_positions_v1',
    ai: 'web_ai_cache_v1',
    chats: 'web_ai_chats_v1',
    cfg: 'web_byok_v1'
  };
  var MODE_NAMES = { seq: '顺序练习', random: '随机练习', wrong: '错题重练', fav: '收藏练习' };
  var PRESETS = [
    { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    { id: 'dashscope', name: '阿里百炼', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
    { id: 'siliconflow', name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct' },
    { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    { id: 'custom', name: '自定义', baseUrl: '', model: '' }
  ];

  var SOURCE_MAP = {};
  DATA.sources.forEach(function (s) { SOURCE_MAP[s.id] = s; });

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function clampAnswer(q) {
    var n = Number(q.answer);
    if (!Number.isInteger(n) || n < 0) return 0;
    return Math.min(n, q.options.length - 1);
  }
  function load(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function persist(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      toast('本机存储失败：可能空间不足或浏览器禁用了 localStorage');
      return false;
    }
  }
  function loadRecords() {
    var primary = load(LS.records, null);
    if (primary && typeof primary === 'object' && !Array.isArray(primary) && Object.keys(primary).length) {
      return primary;
    }
    var backup = load(LS.recordsBackup, null);
    if (backup && typeof backup === 'object' && !Array.isArray(backup) && Object.keys(backup).length) {
      try { localStorage.setItem(LS.records, JSON.stringify(backup)); } catch (e) {}
      return backup;
    }
    return primary && typeof primary === 'object' && !Array.isArray(primary) ? primary : {};
  }
  function shuffle(list) {
    var arr = list.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  var state = {
    view: 'home',
    source: 'all',
    mode: 'seq',
    listKind: 'wrong',
    queue: [],
    idx: 0,
    current: null,
    answered: false,
    sessionRight: 0,
    sessionWrong: 0,
    records: loadRecords(),
    fixes: load(LS.fixes, {}),
    positions: load(LS.positions, {}),
    aiCache: load(LS.ai, {}),
    chats: load(LS.chats, {}),
    cfg: load(LS.cfg, null),
    models: [],
    lastProbe: null,
    fixDraft: null,
    aiLoading: false,
    reviewLoading: false,
    sync: { available: false, busy: false, pending: false, pendingClear: false, lastAt: 0, checked: false }
  };

  var toastTimer = null;
  function toast(text) {
    var el = $('toast');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add('hidden'); }, 2600);
  }

  function getRecord(id) {
    return state.records[id] || null;
  }
  function ensureRecord(id) {
    if (!state.records[id]) {
      state.records[id] = { times: 0, right: 0, wrong: 0, lastCorrect: null, fav: false, reported: false };
    }
    return state.records[id];
  }
  function saveRecords() {
    if (persist(LS.records, state.records)) persist(LS.recordsBackup, state.records);
    queueProgressSync();
  }
  function savePositions() {
    persist(LS.positions, state.positions);
    queueProgressSync();
  }

  var syncTimer = null;

  function setStorageHint(text, kind) {
    var el = $('storage-hint');
    if (!el) return;
    el.textContent = text;
    el.className = 'storage-hint' + (kind ? ' ' + kind : '');
  }

  function hasAnyProgress() {
    return Object.keys(state.records || {}).length > 0
      || Object.keys(state.fixes || {}).length > 0
      || Object.keys(state.chats || {}).length > 0
      || Object.keys(state.positions || {}).length > 0;
  }

  function mergeByUpdatedAt(local, remote) {
    var out = Object.assign({}, local || {});
    Object.keys(remote || {}).forEach(function (id) {
      var r = remote[id];
      var l = out[id];
      if (!l || (Number(r && r.updatedAt) || 0) >= (Number(l && l.updatedAt) || 0)) {
        out[id] = r;
      }
    });
    return out;
  }

  function mergeChats(local, remote) {
    var out = {};
    [remote || {}, local || {}].forEach(function (source) {
      Object.keys(source).forEach(function (id) {
        var seen = {};
        var list = [];
        (out[id] || []).concat(source[id] || []).forEach(function (m) {
          if (!m || typeof m.content !== 'string') return;
          var key = (m.role || '') + '\u0000' + m.content;
          if (seen[key]) return;
          seen[key] = true;
          list.push(m);
        });
        out[id] = list;
      });
    });
    Object.keys(out).forEach(function (id) {
      if (out[id].length > 40) out[id] = out[id].slice(-40);
    });
    return out;
  }

  function progressPayload(clear) {
    return {
      records: clear ? {} : state.records,
      fixes: clear ? {} : state.fixes,
      chats: clear ? {} : state.chats,
      positions: clear ? {} : state.positions,
      clear: !!clear
    };
  }

  function queueProgressSync(delay, clear) {
    if (location.protocol === 'file:') return;
    if (state.sync.checked && !state.sync.available && !clear) return;
    if (clear) state.sync.pendingClear = true;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(function () { syncProgress(false); }, typeof delay === 'number' ? delay : 300);
  }

  async function syncProgress(clear) {
    if (location.protocol === 'file:') return;
    if (state.sync.busy) {
      state.sync.pending = true;
      if (clear) state.sync.pendingClear = true;
      return;
    }
    state.sync.busy = true;
    var useClear = !!clear || !!state.sync.pendingClear;
    state.sync.pendingClear = false;
    try {
      var res = await fetch('/api/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(progressPayload(useClear))
      });
      var data = await res.json();
      if (!data.ok) throw new Error(data.message || '同步失败');
      state.sync.available = true;
      state.sync.checked = true;
      state.sync.lastAt = Date.now();
      var t = new Date();
      var hh = String(t.getHours()).padStart(2, '0');
      var mm = String(t.getMinutes()).padStart(2, '0');
      setStorageHint('已同步到本地服务 · ' + hh + ':' + mm + '（手机/电脑共用）', 'ok');
    } catch (e) {
      state.sync.available = false;
      state.sync.checked = true;
      setStorageHint('同步失败，数据仍保存在本机。请确认本地服务已启动。', 'warn');
    } finally {
      state.sync.busy = false;
      if (state.sync.pending) {
        state.sync.pending = false;
        syncProgress(false);
      }
    }
  }

  async function loadServerProgress() {
    if (location.protocol === 'file:') {
      setStorageHint('当前是直接打开的本地文件，只保存在本浏览器；用 start.bat 启动后可同步到手机/电脑。', 'warn');
      return;
    }
    setStorageHint('正在检查本地服务同步…');
    try {
      var res = await fetch('/api/progress', { cache: 'no-store' });
      var data = await res.json();
      if (!data.ok) throw new Error(data.message || '读取失败');
      state.sync.available = true;
      state.sync.checked = true;
      var remote = data.progress;
      if (remote) {
        state.records = mergeByUpdatedAt(state.records, remote.records);
        state.fixes = mergeByUpdatedAt(state.fixes, remote.fixes);
        state.chats = mergeChats(state.chats, remote.chats);
        state.positions = mergeByUpdatedAt(state.positions, remote.positions);
        seedPositions();
        persist(LS.records, state.records);
        persist(LS.recordsBackup, state.records);
        persist(LS.fixes, state.fixes);
        persist(LS.chats, state.chats);
        persist(LS.positions, state.positions);
        renderHome();
        if (state.view === 'list') renderList();
        setStorageHint('已同步本机进度（手机/电脑共用）', 'ok');
        queueProgressSync(0);
      } else if (hasAnyProgress()) {
        setStorageHint('本机已有记录，正在同步到本地服务…');
        queueProgressSync(0);
      } else {
        setStorageHint('答题后会自动同步到本地服务，手机和电脑共用同一份记录。');
      }
    } catch (e) {
      state.sync.available = false;
      state.sync.checked = true;
      setStorageHint('仅本机保存：本地服务未连接或同步失败，记录不会丢，但手机/电脑不共享。', 'warn');
    }
  }

  function applyFixes(raw) {
    var fix = Object.assign({}, DATA.corrections[raw.id] || {}, state.fixes[raw.id] || {});
    if (!fix || !Object.keys(fix).length) {
      return Object.assign({}, raw, { isFixed: false });
    }
    var q = Object.assign({}, raw);
    if (typeof fix.stem === 'string' && fix.stem.trim()) q.stem = fix.stem.trim();
    if (Array.isArray(fix.options) && fix.options.length >= 2 && fix.options.length <= 6) {
      q.options = fix.options.slice();
    }
    if (typeof fix.answer === 'number' && fix.answer >= 0 && fix.answer < q.options.length) {
      q.answer = fix.answer;
    }
    if (typeof fix.explanation === 'string') q.explanation = fix.explanation;
    if (typeof fix.needsCheck === 'boolean') q.needsCheck = fix.needsCheck;
    q.isFixed = true;
    return q;
  }

  function counts() {
    var total = DATA.questions.length;
    var answered = 0;
    var right = 0;
    var all = 0;
    var wrong = 0;
    var fav = 0;
    Object.keys(state.records).forEach(function (id) {
      var r = state.records[id];
      if (!r) return;
      if (r.times > 0) answered++;
      right += r.right || 0;
      all += (r.right || 0) + (r.wrong || 0);
      if (r.lastCorrect === false) wrong++;
      if (r.fav) fav++;
    });
    return {
      total: total,
      answered: answered,
      accuracy: all ? Math.round((right / all) * 100) : 0,
      wrong: wrong,
      fav: fav
    };
  }

  function switchView(name) {
    state.view = name;
    var views = document.querySelectorAll('.view');
    for (var i = 0; i < views.length; i++) {
      views[i].classList.toggle('hidden', views[i].id !== 'view-' + name);
    }
    var navs = document.querySelectorAll('.topnav button');
    for (var j = 0; j < navs.length; j++) {
      navs[j].classList.remove('active');
      var target = navs[j].getAttribute('data-view');
      if (target === name) navs[j].classList.add('active');
    }
    window.scrollTo(0, 0);
    if (name === 'home') renderHome();
    if (name === 'settings') renderSettings();
    if (name === 'list') renderList();
  }

  function renderHome() {
    var c = counts();
    $('stat-total').textContent = c.total;
    $('stat-answered').textContent = c.answered;
    $('stat-accuracy').textContent = c.accuracy + '%';
    $('home-wrong-count').textContent = c.wrong;
    $('home-fav-count').textContent = c.fav;

    var chips = [{ id: 'all', name: '全部题库', count: DATA.questions.length }];
    DATA.sources.forEach(function (s) {
      chips.push({
        id: s.id,
        name: s.short || s.name,
        count: DATA.questions.filter(function (q) { return q.source === s.id; }).length
      });
    });
    var box = $('source-chips');
    box.innerHTML = chips.map(function (item) {
      return '<button type="button" class="chip' + (state.source === item.id ? ' active' : '') +
        '" data-source="' + esc(item.id) + '">' + esc(item.name) + '<small>' + item.count + ' 题</small></button>';
    }).join('');
    var current = chips.filter(function (x) { return x.id === state.source; })[0] || chips[0];
    $('source-summary').textContent = '当前：' + current.name + ' · ' + current.count + ' 题';

    var info = resumeInfo();
    var box = $('resume-box');
    var seqHint = $('seq-hint');
    if (info) {
      var sourceName = state.source === 'all' ? '全部题库' : renderSourceName(state.source);
      box.classList.remove('hidden');
      $('btn-resume').setAttribute('data-resume-done', info.done ? '1' : '0');
      if (info.done) {
        $('resume-title').textContent = sourceName + ' · 本轮已完成';
        $('resume-sub').textContent = '共 ' + info.queue.length + ' 题，点一下从头再来';
        seqHint.textContent = '本轮已完成，点一下重新开始';
      } else {
        $('resume-title').textContent = sourceName + ' · 继续第 ' + (info.next + 1) + ' 题';
        $('resume-sub').textContent = '上次做到第 ' + (info.index + 1) + ' 题 · 共 ' + info.queue.length + ' 题';
        seqHint.textContent = '继续上次 · 第 ' + (info.next + 1) + ' 题';
      }
    } else {
      box.classList.add('hidden');
      seqHint.textContent = '按题号从头过一遍';
    }
  }

  function renderSourceName(id) {
    var s = SOURCE_MAP[id];
    return s ? (s.short || s.name) : id;
  }

  function buildQueue(mode) {
    var list = DATA.questions.filter(function (q) {
      return state.source === 'all' || q.source === state.source;
    });
    if (mode === 'seq') {
      list.sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
    } else if (mode === 'random') {
      list = shuffle(list);
    } else if (mode === 'wrong') {
      list = list.filter(function (q) {
        var r = getRecord(q.id);
        return r && r.lastCorrect === false;
      });
    } else if (mode === 'fav') {
      list = list.filter(function (q) {
        var r = getRecord(q.id);
        return r && r.fav;
      });
    }
    return list;
  }

  function startQuiz(mode, opts) {
    var queue = buildQueue(mode);
    if (!queue.length) {
      toast(mode === 'wrong' ? '还没有错题，先做几题吧' : mode === 'fav' ? '还没有收藏的题' : '这个题库没有题目');
      return;
    }
    var fromStart = !!(opts && opts.fromStart);
    state.mode = mode;
    state.queue = queue;
    state.idx = mode === 'seq' && !fromStart ? resumeIndex(queue) : 0;
    state.sessionRight = 0;
    state.sessionWrong = 0;
    switchView('quiz');
    renderQuestion();
    if (mode === 'seq' && !fromStart) {
      var p = savedPosition();
      if (p && (p.done || (p.answered && p.idx >= queue.length - 1))) {
        toast('这一轮已经完成，从头开始');
      } else if (state.idx > 0) {
        toast('已继续上次：第 ' + (state.idx + 1) + ' 题');
      }
    }
  }

  function savedPosition() {
    var p = state.positions && state.positions[state.source];
    return p && typeof p === 'object' ? p : null;
  }

  function positionIndex(queue, p) {
    if (!p) return -1;
    if (p.id) {
      for (var i = 0; i < queue.length; i++) {
        if (queue[i].id === p.id) return i;
      }
    }
    if (Number.isInteger(p.idx)) {
      return Math.min(Math.max(p.idx, 0), queue.length - 1);
    }
    return -1;
  }

  function resumeIndex(queue) {
    var p = savedPosition();
    if (!p || p.done) return 0;
    var i = positionIndex(queue, p);
    if (i < 0) return 0;
    if (p.answered) i++;
    if (i >= queue.length) return 0;
    return i;
  }

  function resumeInfo() {
    var p = savedPosition();
    if (!p) return null;
    var queue = buildQueue('seq');
    var i = positionIndex(queue, p);
    if (i < 0) return null;
    var next = p.answered ? i + 1 : i;
    var done = !!p.done || next >= queue.length;
    return { p: p, queue: queue, index: i, next: done ? queue.length : next, done: done };
  }

  function saveCurrentPosition(answered, done) {
    if (state.mode !== 'seq' || !state.source) return;
    if (!state.current && !done) return;
    var p = {
      idx: state.idx,
      answered: !!answered,
      done: !!done,
      updatedAt: Date.now()
    };
    if (state.current) p.id = state.current.id;
    state.positions[state.source] = p;
    savePositions();
  }

  function queueForSource(source) {
    var list = DATA.questions.filter(function (q) {
      return source === 'all' || q.source === source;
    });
    list.sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); });
    return list;
  }

  // 兼容已经做过题、但还没有 positions 的旧数据：
  // 用每个题库里最后作答的题推断“上次做到哪里”，避免升级后又从第一题开始。
  function seedPositions() {
    state.positions = state.positions || {};
    var keys = ['all'].concat(DATA.sources.map(function (s) { return s.id; }));
    var changed = false;
    keys.forEach(function (key) {
      var queue = queueForSource(key);
      var existing = state.positions[key];
      var latest = null;
      var latestIdx = -1;
      var latestStamp = 0;
      for (var i = 0; i < queue.length; i++) {
        var rec = getRecord(queue[i].id);
        if (!rec || !rec.times) continue;
        // 已有位置时只看“顺序练习”留下的时间，避免错题/随机练习把进度带跑。
        var stamp = existing ? Number(rec.seqUpdatedAt) || 0 : Number(rec.updatedAt) || 0;
        if (!stamp) continue;
        if (!latest || stamp >= latestStamp) {
          latest = rec;
          latestIdx = i;
          latestStamp = stamp;
        }
      }
      if (!latest || latestIdx < 0) return;
      if (existing) {
        if (latestStamp <= (Number(existing.updatedAt) || 0)) return;
        var existingIdx = positionIndex(queue, existing);
        if (existingIdx >= 0 && latestIdx < existingIdx) return;
        if (existingIdx >= 0 && latestIdx === existingIdx && existing.answered) return;
      }
      state.positions[key] = {
        id: queue[latestIdx].id,
        idx: latestIdx,
        answered: true,
        done: latestIdx >= queue.length - 1,
        updatedAt: latestStamp
      };
      changed = true;
    });
    if (changed) persist(LS.positions, state.positions);
  }

  function renderQuestion() {
    var raw = state.queue[state.idx];
    if (!raw) { showDone(); return; }
    var q = applyFixes(raw);
    state.current = q;
    state.answered = false;
    saveCurrentPosition(false, false);

    $('quiz-mode').textContent = MODE_NAMES[state.mode] || '练习';
    $('quiz-counter').textContent = (state.idx + 1) + ' / ' + state.queue.length;
    $('quiz-progress').style.width = Math.round(((state.idx + 1) / state.queue.length) * 100) + '%';

    $('q-source').textContent = renderSourceName(q.source);
    $('q-year').textContent = q.year || (SOURCE_MAP[q.source] ? SOURCE_MAP[q.source].year : '');
    $('q-year').classList.toggle('hidden', !$('q-year').textContent);
    $('q-id').textContent = q.id;
    $('q-fixed').classList.toggle('hidden', !q.isFixed);
    $('q-check').classList.toggle('hidden', !q.needsCheck);
    $('q-stem').textContent = q.stem;

    $('q-options').innerHTML = q.options.map(function (text, i) {
      return '<button type="button" class="option" data-index="' + i + '">' +
        '<span class="option-key">' + KEYS[i] + '</span>' +
        '<span class="option-text">' + esc(text) + '</span>' +
        '<span class="option-mark"></span></button>';
    }).join('');

    $('q-feedback').classList.add('hidden');
    $('q-result').className = 'result-line';
    $('q-answer').textContent = '';
    $('q-explanation').textContent = '';
    $('q-ai-text').classList.add('hidden');
    $('q-ai-text').textContent = '';
    $('btn-ai').disabled = false;
    $('btn-ai').textContent = '生成解析';
    $('btn-ai-force').classList.add('hidden');
    $('ai-hint').textContent = '不点按钮不会调用 API。点「生成解析」才会请求 AI，用来节省 Key 额度；追问也需要手动发送。';
    $('ai-hint').classList.remove('hidden');
    resetFollowup();

    var cached = state.aiCache[q.id];
    if (cached) {
      $('q-ai-text').textContent = cached;
      $('q-ai-text').classList.remove('hidden');
      $('ai-hint').classList.add('hidden');
      $('btn-ai').textContent = '查看 AI 解析';
      $('btn-ai-force').classList.remove('hidden');
    }

    var rec = getRecord(q.id) || {};
    $('btn-fav').textContent = rec.fav ? '★ 已收藏' : '☆ 收藏';
    $('btn-fav').classList.toggle('on', !!rec.fav);
    $('btn-report').disabled = !!rec.reported;
    $('btn-report').textContent = rec.reported ? '✓ 已标记待复核' : '答案或解析存疑？标记复核';

    $('quiz-card').classList.remove('hidden');
    $('quiz-bottom').classList.remove('hidden');
    $('done-card').classList.add('hidden');
    $('btn-next').textContent = state.idx === state.queue.length - 1 ? '完成本轮' : '下一题';
  }

  function chooseOption(index) {
    if (state.answered || !state.current) return;
    var q = state.current;
    var correct = clampAnswer(q);
    var isCorrect = index === correct;
    state.answered = true;

    var buttons = $('q-options').querySelectorAll('.option');
    for (var i = 0; i < buttons.length; i++) {
      var btn = buttons[i];
      var idx = Number(btn.getAttribute('data-index'));
      var mark = btn.querySelector('.option-mark');
      btn.disabled = true;
      if (idx === correct) {
        btn.classList.add('correct');
        mark.textContent = '✓';
      } else if (idx === index) {
        btn.classList.add('wrong');
        mark.textContent = '✕';
      } else {
        btn.classList.add('muted');
      }
    }

    var rec = ensureRecord(q.id);
    rec.times = (rec.times || 0) + 1;
    if (isCorrect) {
      rec.right = (rec.right || 0) + 1;
      rec.lastCorrect = true;
      state.sessionRight++;
    } else {
      rec.wrong = (rec.wrong || 0) + 1;
      rec.lastCorrect = false;
      state.sessionWrong++;
    }
    rec.updatedAt = Date.now();
    if (state.mode === 'seq') rec.seqUpdatedAt = rec.updatedAt;
    saveRecords();
    saveCurrentPosition(true, false);
    $('q-result').textContent = isCorrect ? '回答正确' : '回答错误';
    $('q-result').className = 'result-line ' + (isCorrect ? 'right' : 'wrong');
    $('q-answer').textContent = '正确答案：' + KEYS[correct] + ' ' + (q.options[correct] || '');
    $('q-explanation').textContent = q.explanation || '题库未提供文字解析，可用下方 AI 生成。';
    $('q-feedback').classList.remove('hidden');
    $('btn-fav').textContent = rec.fav ? '★ 已收藏' : '☆ 收藏';
    $('btn-fav').classList.toggle('on', !!rec.fav);
  }

  function nextQuestion() {
    if (!state.answered) { toast('先选一个答案'); return; }
    if (state.idx >= state.queue.length - 1) {
      saveCurrentPosition(true, true);
      showDone();
      return;
    }
    state.idx++;
    renderQuestion();
  }

  function showDone() {
    var total = state.sessionRight + state.sessionWrong;
    $('done-total').textContent = total;
    $('done-right').textContent = state.sessionRight;
    $('done-accuracy').textContent = (total ? Math.round((state.sessionRight / total) * 100) : 0) + '%';
    $('quiz-card').classList.add('hidden');
    $('quiz-bottom').classList.add('hidden');
    $('done-card').classList.remove('hidden');
  }

  function toggleFav() {
    if (!state.current) return;
    var rec = ensureRecord(state.current.id);
    rec.fav = !rec.fav;
    rec.updatedAt = Date.now();
    saveRecords();
    $('btn-fav').textContent = rec.fav ? '★ 已收藏' : '☆ 收藏';
    $('btn-fav').classList.toggle('on', rec.fav);
    toast(rec.fav ? '已收藏' : '已取消收藏');
  }

  function reportQuestion() {
    if (!state.current) return;
    var rec = ensureRecord(state.current.id);
    rec.reported = true;
    rec.updatedAt = Date.now();
    saveRecords();
    $('btn-report').disabled = true;
    $('btn-report').textContent = '✓ 已标记待复核';
    toast('已在本机标记，方便之后集中复核');
  }

  function getConfig() {
    var cfg = state.cfg;
    if (!cfg || !cfg.baseUrl || !cfg.key || !cfg.model) return null;
    return cfg;
  }

  function optionLines(q) {
    return q.options.map(function (t, i) { return KEYS[i] + '. ' + t; }).join('\n');
  }

  function buildPrompt(q) {
    var answer = KEYS[clampAnswer(q)];
    var source = q.explanation ? '\n题库所给解析（只用于核对，不要照抄）：' + q.explanation : '\n题库未提供解析。';
    return [
      '你是一位严谨的教师招聘考试辅导老师。请先独立分析这道单项选择题，暂时不要看题库答案；然后核对题库答案；最后给出学习解析。',
      '要求：',
      '1. 先独立作答，写出你认可的选项及理由，不要为了迎合题库答案而扭曲推理。',
      '2. 再核对题库答案。一致则简要说明；不一致或题目/选项疑似有 OCR 错误、答案存疑，必须明确写“答案存疑”，指出问题，不得强行解释错误答案。',
      '3. 用简体中文，180—260 字，包含“我的判断”“答案核对”“解题思路”“易错提醒”四部分。',
      '4. 只依据题干和明确的学科知识，不编造题目未给的条件；法规题不要臆造条文。',
      '5. 不复述整道题干，不把题库解析直接抄回来。',
      '',
      '题干：' + q.stem,
      '选项：',
      optionLines(q),
      '题库答案：' + answer + source
    ].join('\n');
  }

  function buildReviewPrompt(q, answerIndex) {
    return [
      '你是一位题库校对编辑。下面这道题来自扫描件 OCR，题干或选项可能有错字、漏字、串行，答案也可能标错。',
      '请完成三件事：',
      '1. 判断题干、选项是否存在明显的 OCR 错误；只指出有把握的，不要猜测。',
      '2. 独立作答，并判断题库答案是否正确。',
      '3. 输出可执行的修改建议：建议题干、建议选项、建议答案；无法确定就写“无法确定”。',
      '用简体中文分点回答，300 字以内。不要编造题目没有的条件。',
      '',
      '题干：' + q.stem,
      '选项：',
      optionLines(q),
      '题库答案：' + KEYS[answerIndex],
      '题库解析：' + (q.explanation || '无')
    ].join('\n');
  }

  function apiError() {
    if (location.protocol === 'file:') {
      return new Error('当前是直接打开的本地文件，无法调用 AI。请运行 start.bat / start.ps1，然后用 http://127.0.0.1:8787 打开。');
    }
    return new Error('请求失败：确认本地服务已启动（node webapp/server.mjs）');
  }

  async function apiChat(messages, maxTokens, temperature) {
    var cfg = getConfig();
    if (!cfg) throw new Error('请先在「AI 设置」里填写接口地址、Key 和模型');
    var res;
    try {
      res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: cfg.baseUrl,
          key: cfg.key,
          model: cfg.model,
          messages: messages,
          maxTokens: maxTokens || 1200,
          temperature: typeof temperature === 'number' ? temperature : 0.2
        })
      });
    } catch (e) {
      throw apiError();
    }
    var data;
    try { data = await res.json(); } catch (e) { throw new Error('本地服务返回异常（HTTP ' + res.status + '）'); }
    if (!data.ok) throw new Error(data.message || 'AI 请求失败');
    return data.content;
  }

  async function generateAI(force) {
    if (!state.current || state.aiLoading) return;
    var q = state.current;
    if (!getConfig()) {
      toast('先在「AI 设置」里配置接口和 Key');
      switchView('settings');
      return;
    }
    if (!force && state.aiCache[q.id]) {
      $('q-ai-text').textContent = state.aiCache[q.id];
      $('q-ai-text').classList.remove('hidden');
      return;
    }
    state.aiLoading = true;
    $('btn-ai').disabled = true;
    $('btn-ai').textContent = 'AI 分析中…';
    $('ai-hint').textContent = '正在请求模型，通常需要 5—20 秒…';
    try {
      var content = await apiChat([
        { role: 'system', content: '你是一位严谨、诚实的教师招聘考试辅导老师。你会独立判断题目，也会明确指出题库答案的可疑之处。' },
        { role: 'user', content: buildPrompt(q) }
      ], 1200, 0.2);
      state.aiCache[q.id] = content;
      persist(LS.ai, state.aiCache);
      $('q-ai-text').textContent = content;
      $('q-ai-text').classList.remove('hidden');
      $('ai-hint').classList.add('hidden');
      $('btn-ai').disabled = false;
      $('btn-ai').textContent = '重新生成';
      $('btn-ai-force').classList.remove('hidden');
      toast('AI 解析已生成');
    } catch (e) {
      $('btn-ai').disabled = false;
      $('btn-ai').textContent = '生成解析';
      $('ai-hint').textContent = '不点按钮不会调用 API。点「生成解析」才会请求 AI，用来节省 Key 额度；追问也需要手动发送。';
      toast(e.message || 'AI 解析失败');
    } finally {
      state.aiLoading = false;
    }
  }

  function buildFollowupContext(q) {
    var answer = KEYS[clampAnswer(q)];
    var lines = [
      '你是一位教师招聘考试辅导老师，正在和一名学生讨论下面这道题。',
      '请直接回答学生的追问，不要重复整段解析，也不要把题库解析原样抄回来。',
      '要求：用简体中文；先给结论，再给理由；控制在 200 字左右；如果学生问的知识超出本题，可以补充讲解，但要说明与题目的关系；如果题目本身有 OCR 错误或答案存疑，要明确指出；不要编造法条或题干没有的条件。',
      '',
      '题干：' + q.stem,
      '选项：',
      optionLines(q),
      '题库答案：' + answer,
      '题库解析：' + (q.explanation || '无')
    ];
    if (state.aiCache[q.id]) {
      lines.push('你之前给过学生的解析（可引用，但不要重复）：' + state.aiCache[q.id]);
    }
    return lines.join('\n');
  }

  function ensureChat(qid) {
    if (!Array.isArray(state.chats[qid])) state.chats[qid] = [];
    return state.chats[qid];
  }

  function renderChat(qid) {
    var box = $('chat-messages');
    if (!box || !qid) return;
    var list = ensureChat(qid);
    if (!list.length) {
      box.innerHTML = '<div class="chat-empty">还没有追问。可以问「为什么不是 B」「这条法条怎么记」「再举一个例子」。</div>';
      return;
    }
    var html = list.map(function (m) {
      return '<div class="chat-bubble ' + (m.role === 'user' ? 'user' : 'assistant') + '">' + esc(m.content) + '</div>';
    }).join('');
    if (state.chatLoading && state.current && state.current.id === qid) {
      html += '<div class="chat-bubble assistant pending">正在思考…</div>';
    }
    box.innerHTML = html;
    box.scrollTop = box.scrollHeight;
  }

  function persistChats() {
    persist(LS.chats, state.chats);
    queueProgressSync();
  }

  async function sendFollowup() {
    if (state.chatLoading || !state.current) return;
    var input = $('chat-input');
    var text = input.value.trim();
    if (!text) { toast('先输入要追问的内容'); return; }
    if (!getConfig()) {
      toast('先在「AI 设置」里配置接口和 Key');
      switchView('settings');
      return;
    }
    var q = state.current;
    var qid = q.id;
    var list = ensureChat(qid);
    list.push({ role: 'user', content: text });
    if (list.length > 40) list.splice(0, list.length - 40);
    persistChats();
    input.value = '';
    state.chatLoading = true;
    $('btn-send').disabled = true;
    renderChat(qid);
    try {
      var content = await apiChat([
        { role: 'system', content: buildFollowupContext(q) }
      ].concat(list.slice(-10)), 900, 0.3);
      list.push({ role: 'assistant', content: content });
      if (list.length > 40) list.splice(0, list.length - 40);
      persistChats();
    } catch (e) {
      list.pop();
      persistChats();
      if (state.current && state.current.id === qid) input.value = text;
      toast(e.message || '追问失败');
    } finally {
      state.chatLoading = false;
      $('btn-send').disabled = false;
      if (state.current && state.current.id === qid) renderChat(qid);
    }
  }

  function toggleFollowup() {
    var panel = $('followup-panel');
    if (!panel) return;
    var hidden = panel.classList.toggle('hidden');
    $('btn-followup-toggle').textContent = hidden ? '展开对话' : '收起对话';
    if (!hidden) {
      renderChat(state.current && state.current.id);
      setTimeout(function () { $('chat-input').focus(); }, 60);
    } else {
      stopVoice();
    }
  }

  function resetFollowup() {
    stopVoice();
    var panel = $('followup-panel');
    if (panel) panel.classList.add('hidden');
    if ($('btn-followup-toggle')) $('btn-followup-toggle').textContent = '展开对话';
    if ($('chat-messages')) $('chat-messages').innerHTML = '';
    if ($('chat-input')) $('chat-input').value = '';
    if ($('btn-send')) $('btn-send').disabled = false;
    state.chatLoading = false;
  }

  var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  var voice = { rec: null, recording: false, base: '' };

  function setChatHint(text) {
    if ($('chat-hint')) $('chat-hint').textContent = text;
  }

  function stopVoice() {
    if (voice.rec) {
      try { voice.rec.stop(); } catch (e) { /* ignore */ }
    }
    voice.recording = false;
    var btn = $('btn-mic');
    if (btn) btn.classList.remove('recording');
    setChatHint('Enter 发送，Shift+Enter 换行。语音识别由浏览器提供，录音会交给浏览器厂商识别；不使用语音则不会上传音频。');
  }

  function toggleVoice() {
    var btn = $('btn-mic');
    if (!SpeechRec) {
      toast('当前浏览器不支持网页语音识别，请用手机键盘上的麦克风输入');
      return;
    }
    if (voice.recording) { stopVoice(); return; }
    var rec = new SpeechRec();
    voice.rec = rec;
    voice.base = $('chat-input').value.trim();
    rec.lang = 'zh-CN';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onstart = function () {
      voice.recording = true;
      btn.classList.add('recording');
      setChatHint('正在听…说完后会自动停止，再点一次麦克风可提前结束。');
    };
    rec.onresult = function (event) {
      var text = '';
      for (var i = event.resultIndex; i < event.results.length; i++) {
        text += event.results[i][0].transcript;
      }
      var merged = (voice.base + ' ' + text).replace(/\s+/g, ' ').trim();
      $('chat-input').value = merged;
      $('chat-input').style.height = 'auto';
      $('chat-input').style.height = Math.min($('chat-input').scrollHeight, 120) + 'px';
    };
    rec.onerror = function (event) {
      var code = event.error || '';
      var msg = code === 'not-allowed' ? '麦克风权限被拒绝。手机端如果打不开，请直接用键盘上的麦克风输入。'
        : code === 'no-speech' ? '没有听到声音，再试一次。'
        : code === 'network' ? '语音识别服务不可用，请改用文字输入。'
        : '语音识别失败：' + code;
      toast(msg);
      voice.recording = false;
      btn.classList.remove('recording');
      setChatHint(msg);
    };
    rec.onend = function () {
      voice.recording = false;
      btn.classList.remove('recording');
      if ($('chat-hint') && $('chat-hint').textContent.indexOf('正在听') === 0) {
        setChatHint('已停止录音。可以修改文字后点发送。');
      }
    };
    try {
      rec.start();
    } catch (e) {
      voice.recording = false;
      btn.classList.remove('recording');
      toast('无法启动语音识别，请改用键盘麦克风或文字输入');
    }
  }


  function openModal(html) {
    $('modal-root').innerHTML = '<div class="modal-backdrop" id="modal-backdrop"><div class="modal">' + html + '</div></div>';
    var backdrop = $('modal-backdrop');
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) closeModal();
    });
  }
  function closeModal() { $('modal-root').innerHTML = ''; }

  function openFix(q) {
    if (!q) return;
    state.fixDraft = {
      id: q.id,
      stem: q.stem,
      options: q.options.slice(),
      answer: clampAnswer(q),
      explanation: q.explanation || ''
    };
    openModal(
      '<h2>题目纠错</h2>' +
      '<p class="modal-sub">' + esc(renderSourceName(q.source)) + ' · ' + esc(q.id) + '。保存后只影响本机，答题页和错题本立即生效。</p>' +
      '<label for="fix-stem">题干</label>' +
      '<textarea id="fix-stem" rows="3">' + esc(q.stem) + '</textarea>' +
      '<label>选项</label><div id="fix-options"></div>' +
      '<button class="text-btn" type="button" id="fix-add-option">＋ 增加选项</button>' +
      '<label for="fix-answer">正确答案</label>' +
      '<select id="fix-answer"></select>' +
      '<label for="fix-explanation">解析（可留空，答题时用 AI 生成）</label>' +
      '<textarea id="fix-explanation" rows="4">' + esc(q.explanation || '') + '</textarea>' +
      '<div class="modal-actions">' +
      '<button class="text-btn left" type="button" id="fix-ai">AI 核对这道题</button>' +
      '<button class="text-btn" type="button" id="fix-reset">撤销本题修改</button>' +
      '<button class="ghost" type="button" id="fix-cancel">取消</button>' +
      '<button class="primary" type="button" id="fix-save">保存到本机</button>' +
      '</div>' +
      '<div class="review-text hidden" id="review-text"></div>'
    );
    renderFixOptions();
    $('fix-answer').innerHTML = state.fixDraft.options.map(function (_, i) {
      return '<option value="' + i + '"' + (i === state.fixDraft.answer ? ' selected' : '') + '>' + KEYS[i] + '</option>';
    }).join('');
    $('fix-stem').addEventListener('input', function (e) { state.fixDraft.stem = e.target.value; });
    $('fix-explanation').addEventListener('input', function (e) { state.fixDraft.explanation = e.target.value; });
    $('fix-answer').addEventListener('change', function (e) { state.fixDraft.answer = Number(e.target.value); });
    $('fix-add-option').addEventListener('click', function () {
      if (state.fixDraft.options.length >= 6) { toast('最多 6 个选项'); return; }
      state.fixDraft.options.push('');
      renderFixOptions();
    });
    $('fix-cancel').addEventListener('click', closeModal);
    $('fix-save').addEventListener('click', saveFix);
    $('fix-reset').addEventListener('click', resetFix);
    $('fix-ai').addEventListener('click', aiReviewFix);
  }

  function renderFixOptions() {
    var draft = state.fixDraft;
    var box = $('fix-options');
    box.innerHTML = draft.options.map(function (text, i) {
      return '<div class="fix-option-row">' +
        '<span class="fix-option-key">' + KEYS[i] + '</span>' +
        '<textarea rows="2" data-fix-option="' + i + '">' + esc(text) + '</textarea>' +
        (draft.options.length > 2 ? '<button class="text-btn danger" type="button" data-remove-option="' + i + '">删</button>' : '') +
        '</div>';
    }).join('');
    box.querySelectorAll('[data-fix-option]').forEach(function (el) {
      el.addEventListener('input', function (e) {
        draft.options[Number(e.target.getAttribute('data-fix-option'))] = e.target.value;
      });
    });
    box.querySelectorAll('[data-remove-option]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        var i = Number(e.target.getAttribute('data-remove-option'));
        draft.options.splice(i, 1);
        if (draft.answer >= draft.options.length) draft.answer = draft.options.length - 1;
        renderFixOptions();
        $('fix-answer').innerHTML = draft.options.map(function (_, j) {
          return '<option value="' + j + '"' + (j === draft.answer ? ' selected' : '') + '>' + KEYS[j] + '</option>';
        }).join('');
      });
    });
  }

  function saveFix() {
    var d = state.fixDraft;
    if (!d) return;
    var stem = String(d.stem || '').trim();
    var options = d.options.map(function (x) { return String(x || '').trim(); });
    if (stem.length < 4) { toast('题干太短'); return; }
    if (options.length < 2) { toast('至少 2 个选项'); return; }
    if (options.some(function (x) { return !x; })) { toast('选项不能为空'); return; }
    if (d.answer < 0 || d.answer >= options.length) { toast('答案超出选项范围'); return; }
    state.fixes[d.id] = {
      stem: stem,
      options: options,
      answer: d.answer,
      explanation: String(d.explanation || '').trim(),
      needsCheck: false,
      updatedAt: Date.now()
    };
    persist(LS.fixes, state.fixes);
    queueProgressSync();
    closeModal();
    renderQuestion();
    toast('已保存到本机');
  }

  function resetFix() {
    if (!state.fixDraft) return;
    delete state.fixes[state.fixDraft.id];
    persist(LS.fixes, state.fixes);
    queueProgressSync();
    closeModal();
    renderQuestion();
    toast('已撤销本题的本机修改');
  }

  async function aiReviewFix() {
    if (state.reviewLoading) return;
    var d = state.fixDraft;
    if (!getConfig()) { toast('先在「AI 设置」里配置接口和 Key'); return; }
    state.reviewLoading = true;
    var btn = $('fix-ai');
    var out = $('review-text');
    btn.disabled = true;
    btn.textContent = 'AI 核对中…';
    out.classList.remove('hidden');
    out.textContent = '正在请求模型…';
    try {
      var q = { stem: d.stem, options: d.options, answer: d.answer, explanation: d.explanation };
      var content = await apiChat([
        { role: 'system', content: '你是一位严谨的题库校对编辑，只对有把握的问题提出修改，不臆造内容。' },
        { role: 'user', content: buildReviewPrompt(q, d.answer) }
      ], 900, 0.1);
      out.textContent = content;
    } catch (e) {
      out.textContent = e.message || 'AI 核对失败';
    } finally {
      state.reviewLoading = false;
      btn.disabled = false;
      btn.textContent = 'AI 核对这道题';
    }
  }

  function openList(kind) {
    state.listKind = kind;
    switchView('list');
  }

  function listItems(kind) {
    return DATA.questions.filter(function (q) {
      var r = getRecord(q.id);
      if (!r) return false;
      return kind === 'wrong' ? r.lastCorrect === false : !!r.fav;
    });
  }

  function renderList() {
    var kind = state.listKind;
    var items = listItems(kind);
    $('list-title').textContent = kind === 'wrong' ? '错题本' : '收藏夹';
    $('list-subtitle').textContent = items.length + ' 题';
    $('list-practice').textContent = kind === 'wrong' ? '开始错题重练' : '开始收藏练习';
    $('list-practice').disabled = !items.length;
    if (!items.length) {
      $('list-items').innerHTML = '<div class="empty">' + (kind === 'wrong' ? '还没有错题。答错的题会自动出现在这里。' : '还没有收藏。答题时点「☆ 收藏」即可加入。') + '</div>';
      return;
    }
    $('list-items').innerHTML = items.map(function (q) {
      var fixed = applyFixes(q);
      var r = getRecord(q.id) || {};
      var meta = renderSourceName(fixed.source) + ' · ' + (fixed.year || '') + (r.wrong ? ' · 错 ' + r.wrong + ' 次' : '');
      return '<button type="button" class="list-item" data-list-id="' + esc(q.id) + '">' +
        '<span class="list-item-main"><span class="list-item-stem">' + esc(fixed.stem) + '</span>' +
        '<span class="list-item-meta">' + esc(meta) + '</span></span>' +
        '<span class="list-item-badge">' + (kind === 'wrong' ? '错题' : '收藏') + '</span></button>';
    }).join('');
  }

  function showDetail(id) {
    var raw = DATA.questions.filter(function (q) { return q.id === id; })[0];
    if (!raw) return;
    var q = applyFixes(raw);
    var answer = clampAnswer(q);
    openModal(
      '<h2>题目详情</h2>' +
      '<p class="modal-sub">' + esc(renderSourceName(q.source)) + ' · ' + esc(q.id) + (q.isFixed ? ' · 已修正' : '') + '</p>' +
      '<div class="detail-explain" style="font-weight:650;color:#15243a">' + esc(q.stem) + '</div>' +
      '<div style="margin-top:10px">' + q.options.map(function (t, i) {
        return '<div class="detail-option">' + (i === answer ? '<b>✓ ' + KEYS[i] + '.</b> ' : KEYS[i] + '. ') + esc(t) + '</div>';
      }).join('') + '</div>' +
      '<div class="detail-answer">正确答案：' + KEYS[answer] + '</div>' +
      '<div class="detail-explain">' + esc(q.explanation || '题库未提供解析。') + '</div>' +
      '<div class="modal-actions"><button class="text-btn left" type="button" id="detail-fix">纠错这道题</button>' +
      '<button class="primary" type="button" id="detail-close">关闭</button></div>'
    );
    $('detail-close').addEventListener('click', closeModal);
    $('detail-fix').addEventListener('click', function () { closeModal(); openFix(q); });
  }

  function normalizeBase(input) {
    var url = String(input || '').trim().replace(/\/+$/, '');
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    url = url.replace(/\/chat\/completions$/i, '').replace(/\/models$/i, '');
    return url.replace(/\/+$/, '');
  }

  function renderSettings() {
    var cfg = state.cfg || {};
    $('cfg-base').value = cfg.baseUrl || PRESETS[0].baseUrl;
    $('cfg-key').value = cfg.key || '';
    $('cfg-model').value = cfg.model || PRESETS[0].model;
    $('model-options').innerHTML = state.models.map(function (m) { return '<option value="' + esc(m) + '"></option>'; }).join('');
    $('model-hint').textContent = state.models.length
      ? '已拉取 ' + state.models.length + ' 个模型，可下拉选择或手填。'
      : '测试成功后会拉取模型列表，可下拉选择或手填。';
    $('probe-result').classList.add('hidden');
    $('settings-status').textContent = cfg.key ? '当前已保存一套配置：' + (cfg.model || '') : '';
    $('file-warning').classList.toggle('hidden', location.protocol !== 'file:');

    $('preset-list').innerHTML = PRESETS.map(function (p) {
      var active = normalizeBase(cfg.baseUrl || '') === normalizeBase(p.baseUrl || '') && p.id !== 'custom';
      return '<button type="button" class="chip' + (active ? ' active' : '') + '" data-preset="' + p.id + '">' +
        esc(p.name) + '</button>';
    }).join('');
  }

  async function testConnection() {
    var baseUrl = normalizeBase($('cfg-base').value);
    var key = $('cfg-key').value.trim();
    var model = $('cfg-model').value.trim();
    if (!baseUrl || !key || !model) { toast('地址、Key、模型都要填'); return; }
    state.lastProbe = null;
    var btn = $('btn-test');
    btn.disabled = true;
    btn.textContent = '测试中…';
    var box = $('probe-result');
    box.className = 'probe-result';
    box.classList.remove('hidden');
    box.innerHTML = '<div class="probe-title">正在连接…</div><div class="probe-msg">先请求 /models，再发一次 max_tokens=1 的对话。</div>';
    try {
      if (location.protocol === 'file:') throw apiError();
      var res = await fetch('/api/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: baseUrl, key: key, model: model })
      });
      var data = await res.json();
      state.lastProbe = data;
      box.className = 'probe-result ' + (data.ok ? 'ok' : 'fail');
      box.innerHTML = '<div class="probe-title">' + (data.ok ? '✓ 连接成功' : '✕ 连接失败') + '</div>' +
        '<div class="probe-msg">' + esc(data.message || '') + '</div>' +
        (data.steps || []).map(function (s) {
          return '<div class="probe-step ' + (s.ok ? 'ok' : 'fail') + '"><b>' + esc(s.name) + '</b><span>' + (s.ok ? '通过' : '失败') + ' · ' + esc(s.detail) + '</span></div>';
        }).join('') +
        (data.base ? '<div class="probe-base">实际使用：' + esc(data.base) + '</div>' : '') +
        (data.latency ? '<div class="probe-base">耗时：' + data.latency + ' ms</div>' : '');
      if (data.ok) {
        state.models = data.models || [];
        $('cfg-base').value = data.base || baseUrl;
        $('model-options').innerHTML = state.models.map(function (m) { return '<option value="' + esc(m) + '"></option>'; }).join('');
        $('model-hint').textContent = state.models.length ? '已拉取 ' + state.models.length + ' 个模型，可下拉选择或手填。' : '接口可用，但未返回模型列表，可手填模型名。';
        if (state.models.length && state.models.indexOf($('cfg-model').value.trim()) === -1) {
          $('cfg-model').value = state.models[0];
        }
        toast('连接成功');
      } else {
        toast(data.message || '连接失败');
      }
    } catch (e) {
      box.className = 'probe-result fail';
      box.innerHTML = '<div class="probe-title">✕ 连接失败</div><div class="probe-msg">' + esc(e.message || '请求失败') + '</div>';
      toast(e.message || '连接失败');
    } finally {
      btn.disabled = false;
      btn.textContent = '测试连接';
    }
  }

  function saveConfig() {
    var baseUrl = normalizeBase($('cfg-base').value);
    var key = $('cfg-key').value.trim();
    var model = $('cfg-model').value.trim();
    if (!baseUrl || !key || !model) { toast('地址、Key、模型都要填'); return; }
    var probe = state.lastProbe;
    var effectiveBase = probe && probe.ok && probe.base ? probe.base : baseUrl;
    state.cfg = {
      baseUrl: effectiveBase,
      key: key,
      model: model,
      status: probe && probe.ok ? 'ok' : (probe ? 'fail' : ''),
      latency: probe ? probe.latency : 0,
      updatedAt: Date.now()
    };
    persist(LS.cfg, state.cfg);
    $('settings-status').textContent = '已保存：' + model + ' · ' + effectiveBase;
    toast('已保存并使用');
  }

  function clearConfig() {
    if (!confirm('清除本机保存的接口地址、API Key 和模型名？已生成的 AI 解析缓存会保留。')) return;
    state.cfg = null;
    state.models = [];
    state.lastProbe = null;
    try { localStorage.removeItem(LS.cfg); } catch (e) {}
    renderSettings();
    toast('已清除 Key');
  }

  function clearRecords() {
    if (!confirm('清空做题记录、错题、收藏和「继续上次」进度？本机题目修正不会被清除。')) return;
    state.records = {};
    state.positions = {};
    persist(LS.positions, state.positions);
    saveRecords();
    try { localStorage.removeItem(LS.recordsBackup); } catch (e) {}
    clearTimeout(syncTimer);
    queueProgressSync(0, true);
    renderHome();
    toast('已清空做题记录');
  }

  function bind() {
    $('brand-home').addEventListener('click', function () { switchView('home'); });
    document.querySelectorAll('.topnav [data-view]').forEach(function (btn) {
      btn.addEventListener('click', function () { switchView(btn.getAttribute('data-view')); });
    });
    $('nav-wrong').addEventListener('click', function () { openList('wrong'); });
    $('btn-wrong-list').addEventListener('click', function () { openList('wrong'); });
    $('btn-settings').addEventListener('click', function () { switchView('settings'); });
    $('btn-clear').addEventListener('click', clearRecords);

    $('source-chips').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-source]');
      if (!btn) return;
      state.source = btn.getAttribute('data-source');
      renderHome();
    });

    document.querySelectorAll('.mode[data-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () { startQuiz(btn.getAttribute('data-mode')); });
    });

    $('btn-resume').addEventListener('click', function () {
      startQuiz('seq', { fromStart: this.getAttribute('data-resume-done') === '1' });
    });
    $('btn-resume-restart').addEventListener('click', function () {
      startQuiz('seq', { fromStart: true });
    });

    $('q-options').addEventListener('click', function (e) {
      var btn = e.target.closest('.option');
      if (!btn || btn.disabled) return;
      chooseOption(Number(btn.getAttribute('data-index')));
    });

    $('quiz-back').addEventListener('click', function () { switchView('home'); });
    $('btn-next').addEventListener('click', nextQuestion);
    $('btn-fav').addEventListener('click', toggleFav);
    $('btn-report').addEventListener('click', reportQuestion);
    $('quiz-fix').addEventListener('click', function () { openFix(state.current); });
    $('btn-fix').addEventListener('click', function () { openFix(state.current); });
    $('btn-ai').addEventListener('click', function () {
      if (state.aiCache[state.current.id] && !state.aiLoading) {
        $('q-ai-text').classList.toggle('hidden');
        if (!$('q-ai-text').classList.contains('hidden')) $('ai-hint').classList.add('hidden');
      } else {
        generateAI(false);
      }
    });
    $('btn-ai-force').addEventListener('click', function () { generateAI(true); });

    $('btn-followup-toggle').addEventListener('click', toggleFollowup);
    $('btn-send').addEventListener('click', sendFollowup);
    $('btn-mic').addEventListener('click', toggleVoice);
    $('chat-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendFollowup();
      }
    });
    $('chat-input').addEventListener('input', function () {
      this.style.height = 'auto';
      this.style.height = Math.min(this.scrollHeight, 120) + 'px';
    });
    if (!SpeechRec) {
      $('btn-mic').title = '当前浏览器不支持网页语音，请用手机键盘上的麦克风输入';
    }

    $('done-again').addEventListener('click', function () { startQuiz(state.mode); });
    $('done-home').addEventListener('click', function () { switchView('home'); });

    $('list-back').addEventListener('click', function () { switchView('home'); });
    $('list-practice').addEventListener('click', function () { startQuiz(state.listKind); });
    $('list-items').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-list-id]');
      if (btn) showDetail(btn.getAttribute('data-list-id'));
    });

    $('preset-list').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-preset]');
      if (!btn) return;
      var p = PRESETS.filter(function (x) { return x.id === btn.getAttribute('data-preset'); })[0];
      if (!p) return;
      $('cfg-base').value = p.baseUrl || '';
      $('cfg-model').value = p.model || '';
      state.models = [];
      state.lastProbe = null;
      $('model-options').innerHTML = '';
      $('probe-result').classList.add('hidden');
      $('model-hint').textContent = '测试成功后会拉取模型列表，可下拉选择或手填。';
      $('preset-list').querySelectorAll('.chip').forEach(function (chip) {
        chip.classList.toggle('active', chip === btn);
      });
      toast('已填入 ' + p.name + ' 的默认地址，记得填 Key');
    });
    $('toggle-key').addEventListener('click', function () {
      var input = $('cfg-key');
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      $('toggle-key').textContent = show ? '隐藏' : '显示';
    });
    ['cfg-base', 'cfg-key', 'cfg-model'].forEach(function (id) {
      $(id).addEventListener('input', function () { state.lastProbe = null; });
    });
    $('btn-test').addEventListener('click', testConnection);
    $('btn-save').addEventListener('click', saveConfig);
    $('btn-clear-config').addEventListener('click', clearConfig);
  }

  seedPositions();
  renderHome();
  bind();
  switchView('home');
  loadServerProgress();
})();
