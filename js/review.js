/* 复习会话：看英选中 / 中文拼写 / 听写 / 语境填空。答题后给出系统建议，由用户自评四档，并按 SRS 排期。 */
const Review = (() => {
  const $ = id => document.getElementById(id);
  const esc = s => Dict.esc(s);
  const escRe = s => String(s).replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');

  let items = [], pos = 0, cur = null, stage = 'idle', ok = false, practice = false, active = false, busy = false;
  let tally = { n: 0, right: 0, grades: { 1: 0, 2: 0, 3: 0, 4: 0 } };
  let body = null;

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* 释义取第一义项的前几个字，便于选择题选项与拼写提示 */
  function shortMeaning(s) {
    s = String(s || '').split(/\n/)[0].replace(/^\s*[a-z]+\.\s*/i, '').trim();
    return s.split(/[；;，,]/)[0].trim().slice(0, 24);
  }
  function meaningOf(entry) {
    if (!entry || entry.notFound) return '';
    let s = entry.translation || '';
    if (!s && entry.html) {
      const doc = new DOMParser().parseFromString(String(entry.html), 'text/html');
      s = (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
    }
    const m = shortMeaning(s);
    return /[\u4e00-\u9fa5]/.test(m) ? m : '';
  }
  function distractors(exclude, n) {
    const pool = (window.BUILTIN_DICT || [])
      .map(a => shortMeaning(a[2] || ''))
      .filter(x => x && x !== exclude && /[\u4e00-\u9fa5]/.test(x));
    shuffle(pool);
    const out = [];
    for (const m of pool) { if (out.indexOf(m) < 0) out.push(m); if (out.length >= n) break; }
    return out;
  }
  function phoneticOf(entry) {
    return entry ? (entry.phoneticUS || entry.phonetic || entry.phoneticUK || '') : '';
  }
  function normAns(s) {
    return String(s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z'\-]/g, '');
  }
  function highlightWord(text, word) {
    return esc(text).replace(new RegExp('\\b(' + escRe(word) + ')\\b', 'gi'), '<mark class="ex-hl">$1</mark>');
  }
  function blankSentence(text, word) {
    return esc(text).replace(new RegExp('\\b' + escRe(word) + '\\b', 'gi'), '<span class="rv-blank">____</span>');
  }

  /* 为当前词决定题型并准备选项。新词优先“看英选中”，复习词随机抽取题型 */
  async function prepare(item) {
    const rec = item.rec;
    const entry = await Dict.lookup(rec.word);
    const meaning = meaningOf(entry);
    let ctx = rec.ctx || '';
    if (!ctx) {
      try {
        const ex = await Dict.examples(rec.word);
        const x = ex && ex[0];
        ctx = typeof x === 'string' ? x : ((x && x.en) || '');
      } catch (e) { ctx = ''; }
    }
    const hasCtx = !!ctx && new RegExp('\\b' + escRe(rec.word) + '\\b', 'i').test(ctx);
    const dis = meaning ? distractors(meaning, 3) : [];
    const can = { choice: !!meaning && dis.length === 3, spell: !!meaning, listen: true, cloze: hasCtx };
    const order = rec.reps ? shuffle(['spell', 'choice', 'listen', 'cloze']) : ['choice', 'spell', 'listen', 'cloze'];
    let type = 'listen';
    for (const t of order) { if (can[t]) { type = t; break; } }
    let opts = null, ans = -1;
    if (type === 'choice') {
      opts = shuffle([meaning].concat(dis));
      ans = opts.indexOf(meaning);
    }
    return { rec: rec, entry: entry, meaning: meaning, ctx: hasCtx ? ctx : '', type: type, opts: opts, ans: ans };
  }

  function inputRow() {
    return '<div class="rv-input"><input id="rv-input" type="text" autocomplete="off" spellcheck="false" placeholder="输入单词，按 Enter 提交">' +
      '<button class="btn primary" id="rv-submit">提交</button></div>';
  }

  function renderAsk(q) {
    const word = q.rec.word;
    const ph = phoneticOf(q.entry);
    let h = '';
    if (q.type === 'choice') {
      h += '<div class="rv-kind">看英文，选择释义</div>';
      h += '<div class="rv-word">' + esc(word) + '</div>';
      if (ph) h += '<div class="rv-ph">' + esc(ph) + '</div>';
      h += '<div class="rv-opts">' + q.opts.map((o, i) =>
        '<button class="rv-opt" data-opt="' + i + '"><kbd>' + (i + 1) + '</kbd><span>' + esc(o) + '</span></button>').join('') + '</div>';
    } else if (q.type === 'spell') {
      h += '<div class="rv-kind">看释义，拼写单词</div>';
      h += '<div class="rv-prompt">' + esc(q.meaning) + '</div>' + inputRow();
    } else if (q.type === 'listen') {
      h += '<div class="rv-kind">听发音，拼写单词</div>';
      h += '<button class="rv-play" id="rv-play"><span data-icon="volume"></span>播放发音</button>' + inputRow();
    } else {
      h += '<div class="rv-kind">语境填空</div>';
      h += '<div class="rv-sent">' + blankSentence(q.ctx, word) + '</div>';
      if (q.meaning) h += '<div class="rv-hint">释义：' + esc(q.meaning) + '</div>';
      h += inputRow();
    }
    return h;
  }

  async function renderReveal(q, right, pickedIdx) {
    const word = q.rec.word;
    const ph = phoneticOf(q.entry);
    const sug = right ? 3 : 1;
    const pv = Learn.preview(q.rec, Date.now());
    let h = '<div class="rv-verdict ' + (right ? 'ok' : 'bad') + '"><span data-icon="' + (right ? 'check' : 'x') + '"></span>' + (right ? '答对了' : '答错了') + '</div>';
    if (q.type === 'choice') {
      h += '<div class="rv-word">' + esc(word) + '</div>';
      h += '<div class="rv-opts">' + q.opts.map((o, i) => {
        const cls = i === q.ans ? ' right' : (i === pickedIdx && !right ? ' wrong' : '');
        return '<button class="rv-opt' + cls + '" disabled><kbd>' + (i + 1) + '</kbd><span>' + esc(o) + '</span></button>';
      }).join('') + '</div>';
    } else {
      h += '<div class="rv-answer"><span class="rv-word sm">' + esc(word) + '</span>';
      if (ph) h += '<span class="rv-ph">' + esc(ph) + '</span>';
      h += '<button class="btn ghost icon" id="rv-listen" title="播放发音"><span data-icon="volume"></span></button></div>';
      if (q.meaning) h += '<div class="rv-trans">' + esc(q.meaning) + '</div>';
    }
    if (q.ctx) h += '<div class="rv-sent">' + highlightWord(q.ctx, word) + '</div>';
    const names = { 1: '忘记', 2: '困难', 3: '一般', 4: '容易' };
    h += '<div class="rv-grades">' + [1, 2, 3, 4].map(g =>
      '<button class="rv-grade g' + g + (g === sug ? ' sug' : '') + '" data-g="' + g + '"><b>' + names[g] + '</b><span>' + pv[g] + '</span><kbd>' + g + '</kbd></button>'
    ).join('') + '</div>';
    h += '<div class="rv-tip">' + (right ? '答对可选「一般」或「容易」；按 Enter 采用推荐评分' : '答错建议选「忘记」，它会很快再次出现') + '</div>';
    return h;
  }

  function updateProgress() {
    const total = items.length || 1;
    $('rv-progress').textContent = (practice ? '加练 ' : '') + Math.min(pos + 1, items.length) + ' / ' + items.length;
    $('rv-bar-fill').style.width = Math.round(pos / total * 100) + '%';
  }

  function setBody(html) {
    body.innerHTML = html;
    Icons.hydrate(body);
    const inp = $('rv-input');
    if (inp) {
      inp.focus();
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submitTyped(); }
      });
    }
  }

  async function next() {
    if (pos >= items.length) { finishSession(); return; }
    stage = 'loading';
    updateProgress();
    setBody('<div class="rv-loading"><div class="skeleton" style="height:40px;width:50%"></div><div class="skeleton" style="height:120px"></div></div>');
    cur = await prepare(items[pos]);
    stage = 'ask';
    updateProgress();
    setBody(renderAsk(cur));
    if (cur.type === 'listen') Dict.play(cur.rec.word, 2, cur.entry);
  }

  async function reveal(right, pickedIdx) {
    ok = right;
    stage = 'result';
    setBody(await renderReveal(cur, right, pickedIdx));
  }

  function submitTyped() {
    if (stage !== 'ask' || !cur || cur.type === 'choice') return;
    const v = $('rv-input');
    if (!v) return;
    if (!normAns(v.value)) { v.focus(); return; }
    reveal(normAns(v.value) === normAns(cur.rec.word), -1);
  }

  function pick(i) {
    if (stage !== 'ask' || !cur || cur.type !== 'choice') return;
    reveal(i === cur.ans, i);
  }

  async function commit(g) {
    if (stage !== 'result' || busy) return;
    busy = true;
    try {
      await Learn.grade(cur.rec.word, g, { source: 'review', wrong: !ok, practice: practice });
      tally.n++;
      if (ok) tally.right++;
      tally.grades[g]++;
    } finally { busy = false; }
    pos++;
    await next();
  }

  async function finishSession() {
    stage = 'done';
    await Learn.markActive(Date.now());
    await Learn.track('review_done', { n: tally.n, right: tally.right, practice: practice });
    const acc = tally.n ? Math.round(tally.right / tally.n * 100) : 0;
    const q = await Learn.queues();
    const more = q.all.some(r => r.reps > 0);
    let h = '<div class="rv-done"><div class="rv-done-icon"><span data-icon="check"></span></div>' +
      '<h2>' + (practice ? '加练完成' : '今日复习完成') + '</h2>' +
      '<div class="rv-done-stats">' +
      '<div><b>' + tally.n + '</b><span>复习词数</span></div>' +
      '<div><b>' + acc + '%</b><span>正确率</span></div>' +
      '<div><b>' + q.due.length + '</b><span>当前到期</span></div>' +
      '</div>' +
      '<div class="rv-done-actions">' +
      (!practice && more ? '<button class="btn" id="rv-practice">再练 10 个（不计入今日目标）</button>' : '') +
      '<button class="btn primary" id="rv-back">返回词库</button></div></div>';
    setBody(h);
    updateProgress();
  }

  /* 启动会话：默认为今日队列（到期复习 + 新词，受每日上限约束）；practice 为加练 */
  async function start(opts) {
    practice = !!(opts && opts.practice);
    const now = Date.now();
    const q = await Learn.queues(now);
    const s = Learn.settings();
    const day = await Learn.daily(now);
    if (practice) {
      const pool = shuffle(q.all.filter(r => r.reps > 0 && r.due > now)).slice(0, 10);
      items = pool.map(r => ({ rec: r, kind: 'rev' }));
    } else {
      const revCap = Math.max(0, s.reviewMax - day.revDone);
      const newCap = Math.max(0, s.newPerDay - day.newDone);
      items = q.due.slice(0, revCap).map(r => ({ rec: r, kind: 'rev' }))
        .concat(q.fresh.slice(0, newCap).map(r => ({ rec: r, kind: 'new' })));
    }
    tally = { n: 0, right: 0, grades: { 1: 0, 2: 0, 3: 0, 4: 0 } };
    pos = 0; cur = null;
    active = true;
    if (!items.length) {
      stage = 'done';
      const hasAny = q.all.some(r => r.reps > 0);
      setBody('<div class="rv-done"><div class="rv-done-icon"><span data-icon="check"></span></div>' +
        '<h2>今日没有待复习的词</h2><p class="sub">新词与到期复习都已完成，或已达到每日上限。</p>' +
        '<div class="rv-done-actions">' + (hasAny ? '<button class="btn" id="rv-practice">加练 10 个已学词</button>' : '') +
        '<button class="btn primary" id="rv-back">返回词库</button></div></div>');
      updateProgress();
      $('rv-progress').textContent = '0 / 0';
      return true;
    }
    Words.render();
    await next();
    return true;
  }

  function exit() {
    if (!active) return;
    active = false;
    stage = 'idle';
    cur = null;
    Words.render();
    Home.refreshIfVisible();
  }

  function onKey(e) {
    if (!active) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { e.preventDefault(); exit(); return; }
    if (stage === 'ask' && cur && cur.type === 'choice' && /^[1-4]$/.test(e.key)) { e.preventDefault(); pick(+e.key - 1); return; }
    if (stage === 'result' && /^[1-4]$/.test(e.key)) { e.preventDefault(); commit(+e.key); return; }
    if (stage === 'result' && e.key === 'Enter') { e.preventDefault(); commit(ok ? 3 : 1); }
  }

  function init() {
    body = $('rv-body');
    body.addEventListener('click', e => {
      const opt = e.target.closest('[data-opt]');
      if (opt && !opt.disabled) { pick(+opt.dataset.opt); return; }
      const g = e.target.closest('[data-g]');
      if (g) { commit(+g.dataset.g); return; }
      if (e.target.closest('#rv-submit')) { submitTyped(); return; }
      if (e.target.closest('#rv-play') || e.target.closest('#rv-listen')) {
        if (cur) Dict.play(cur.rec.word, 2, cur.entry);
        return;
      }
      if (e.target.closest('#rv-practice')) { start({ practice: true }); return; }
      if (e.target.closest('#rv-back')) { exit(); }
    });
    $('rv-exit').addEventListener('click', exit);
    document.addEventListener('keydown', onKey);
  }

  return { init, start, exit, isActive: () => active };
})();
