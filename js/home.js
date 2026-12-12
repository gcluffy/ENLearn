/* 首页：今日任务、连续打卡、继续阅读、适合水平的推荐书籍、学习提醒与备份提醒、首次引导 */
const Home = (() => {
  const $ = id => document.getElementById(id);
  const REMIND_KEY = 'enlearn-remind-notified';
  const LAST_EXPORT_KEY = 'enlearn-last-export';

  function visible() { return !$('view-home').classList.contains('hidden'); }

  async function render() {
    const now = Date.now();
    const s = Learn.settings();
    const q = await Learn.queues(now);
    const day = await Learn.daily(now);
    const newCap = Math.max(0, s.newPerDay - day.newDone);
    const revCap = Math.max(0, s.reviewMax - day.revDone);
    const newToday = Math.min(newCap, q.fresh.length);
    const revToday = Math.min(revCap, q.due.length);
    const doneN = day.newDone + day.revDone;
    const totalN = doneN + newToday + revToday;
    const pct = totalN ? Math.round(doneN / totalN * 100) : 0;
    const days = await Learn.activeDays();
    const streak = Learn.streakFrom(days, now);
    const week = await Learn.weekReport(now);
    const cont = await Books.getContinue();
    const vt = await Levels.getResult();
    const books = await Store.getAll('books');
    const userTier = vt ? vt.tier : null;

    // 任务卡
    $('home-ring').style.setProperty('--p', pct);
    $('home-ring-val').textContent = pct + '%';
    $('home-task-sub').textContent = totalN
      ? '今日已完成 ' + doneN + ' / ' + totalN + ' 个词'
      : (q.all.length ? '今日任务已完成，做得很好' : '词库为空：阅读时查词并加入生词，即可开始复习');
    $('home-new').textContent = newToday;
    $('home-rev').textContent = revToday;
    $('home-start').disabled = !(newToday + revToday) && !q.all.some(r => r.reps > 0);
    $('home-start').textContent = (newToday + revToday) ? '开始今日复习' : '加练已学词';
    $('home-start').dataset.practice = (newToday + revToday) ? '' : '1';

    // 连续打卡 + 本周
    $('home-streak').textContent = streak;
    const names = ['日', '一', '二', '三', '四', '五', '六'];
    const activeSet = new Set(days);
    $('home-week').innerHTML = week.map((d, i) => {
      const dt = new Date(now - (6 - i) * 86400000);
      const on = activeSet.has(d.key);
      return '<div class="wk' + (on ? ' on' : '') + (i === 6 ? ' today' : '') + '"><i></i><span>' + names[dt.getDay()] + '</span></div>';
    }).join('');

    // 继续阅读
    const contEl = $('home-continue');
    if (cont) {
      contEl.classList.remove('hidden');
      $('home-cont-title').textContent = cont.book.title + ' · ' + cont.ch.title;
      $('home-cont-sub').textContent = Books.modeLabel(cont.mode) + '到 ' + Math.round(cont.pct) + '%';
    } else {
      contEl.classList.add('hidden');
    }

    // 推荐书籍
    const levels = {};
    for (const b of books) levels[b.id] = await Levels.getBookLevel(b.id);
    const cards = books.map(b => ({ book: b, tier: levels[b.id] ? levels[b.id].tier : null }));
    const ranked = userTier ? Levels.rankForUser(cards.filter(c => c.tier), userTier) : cards.filter(c => c.tier);
    const picks = ranked.slice(0, 3);
    $('home-rec').innerHTML = picks.length ? picks.map(c => {
      const info = Levels.tierInfo(c.tier);
      const fit = userTier ? Levels.fitOf(c.tier, userTier) : null;
      return '<button class="rec-card" data-book="' + Dict.esc(c.book.id) + '">' +
        '<span class="rec-title">' + Dict.esc(c.book.title) + '</span>' +
        '<span class="rec-meta"><span class="lvl lvl-' + c.tier + '">' + (info ? info.label : '') + '</span>' +
        (fit ? '<span class="fit fit-' + fit.key + '">' + fit.text + '</span>' : '') + '</span></button>';
    }).join('') : '<div class="rec-empty">' + (books.length ? '书籍分级计算中，或需导入 ECDICT 词典后显示推荐。' : '书架还是空的，先导入一本电子书或打开示例书。') + '</div>';

    // 水平测试入口
    $('home-level').innerHTML = vt
      ? '<div class="card-h">词汇水平</div><div class="lv-home">估算词汇量 <b>' + vt.vocab.toLocaleString() + '</b> · 适合 <b>' + (Levels.tierInfo(vt.tier) || {}).label + '</b> 文章 <button class="btn ghost small" id="home-retest">重新测试</button></div>'
      : '<div class="card-h">词汇水平</div><div class="lv-cta">还没有水平评估。<button class="btn primary small" id="home-test">做 3 分钟词汇量测试</button></div>';

    // 提醒与备份
    renderBanners(q, day, books);
    $('view-home').dataset.ready = '1';
    Icons.hydrate($('view-home'));
  }

  function renderBanners(q, day, books) {
    const box = $('home-banners');
    const out = [];
    const s = Learn.settings();
    const now = new Date();
    if (s.reminder && (day.newDone + day.revDone) === 0) {
      const parts = s.reminder.split(':');
      const t = new Date(now); t.setHours(+parts[0] || 0, +parts[1] || 0, 0, 0);
      if (now >= t) out.push('<div class="banner"><span data-icon="bell"></span><span>今天还没有学习，现在做 ' + Math.max(1, Math.min(10, s.newPerDay)) + ' 个词吧。</span><button class="btn small" data-banner="review">去复习</button></div>');
    }
    const last = +localStorage.getItem(LAST_EXPORT_KEY) || 0;
    if (books.length && Date.now() - last > 7 * 86400000) {
      out.push('<div class="banner warn"><span data-icon="download"></span><span>' + (last ? '已超过 7 天未导出备份' : '还没有导出过备份') + '，换设备或清理浏览数据前请先备份。</span><button class="btn small" data-banner="backup">去备份</button></div>');
    }
    box.innerHTML = out.join('');
    Icons.hydrate(box);
  }

  function refreshIfVisible() { if (visible()) render(); }

  /* 首次引导：三步，可跳过 */
  let onStep = 0;
  async function maybeOnboard() {
    const done = await Store.get('meta', 'onboarded');
    if (done) return;
    showOnboard(0);
  }
  function showOnboard(step) {
    onStep = step;
    const s = Learn.settings();
    const body = $('onboard-body');
    const dots = '<div class="ob-dots">' + [0, 1, 2].map(i => '<i class="' + (i === step ? 'on' : '') + '"></i>').join('') + '</div>';
    if (step === 0) {
      body.innerHTML = '<h2>欢迎使用 ENLearn</h2>' +
        '<p class="sub">用你想读的英文原文学单词：阅读时查词、加入生词，系统会按遗忘曲线安排复习。先设定每天的新词数量。</p>' +
        '<div class="ob-choice">' + [5, 10, 20].map(n => '<button class="ob-opt' + (s.newPerDay === n ? ' on' : '') + '" data-newper="' + n + '"><b>' + n + ' 词/天</b><span>' + (n === 5 ? '轻松' : n === 10 ? '推荐' : '进阶') + '</span></button>').join('') + '</div>' + dots +
        '<div class="ob-actions"><button class="btn ghost" data-ob="skip">跳过引导</button><button class="btn primary" data-ob="next">下一步</button></div>';
    } else if (step === 1) {
      body.innerHTML = '<h2>了解你的词汇水平</h2>' +
        '<p class="sub">约 3 分钟，判断 42 个词里你认识哪些，估算词汇量并推荐合适的文章难度。也可以以后在首页再做。</p>' + dots +
        '<div class="ob-actions"><button class="btn ghost" data-ob="next">稍后再说</button><button class="btn primary" data-ob="test">开始测试</button></div>';
    } else {
      body.innerHTML = '<h2>开始第一次阅读</h2>' +
        '<p class="sub">示例书《爱丽丝漫游奇境记》节选可直接体验。阅读时鼠标悬停单词查看释义，点击「加入生词」即可在词库中复习。</p>' + dots +
        '<div class="ob-actions"><button class="btn ghost" data-ob="finish">进入首页</button><button class="btn primary" data-ob="sample">打开示例书</button></div>';
    }
    $('onboard-overlay').classList.remove('hidden');
  }
  async function finishOnboard() {
    await Store.put('meta', { key: 'onboarded', value: true, at: Date.now() });
    $('onboard-overlay').classList.add('hidden');
    render();
  }

  function init() {
    $('home-start').addEventListener('click', () => {
      App.showView('words');
      Review.start({ practice: $('home-start').dataset.practice === '1' });
    });
    $('home-continue').addEventListener('click', e => {
      if (e.target.closest('#home-cont-go') || e.target === $('home-continue') || e.target.closest('.cont-body')) Books.resumeContinue();
    });
    $('home-rec').addEventListener('click', async e => {
      const b = e.target.closest('[data-book]');
      if (b) Books.openBook(b.dataset.book);
    });
    $('home-level').addEventListener('click', e => {
      if (e.target.closest('#home-test') || e.target.closest('#home-retest')) Levels.openTest();
    });
    $('home-banners').addEventListener('click', e => {
      const b = e.target.closest('[data-banner]');
      if (!b) return;
      if (b.dataset.banner === 'review') { App.showView('words'); }
      if (b.dataset.banner === 'backup') { App.showView('me'); }
    });
    $('onboard-body').addEventListener('click', async e => {
      const newper = e.target.closest('[data-newper]');
      if (newper) {
        Learn.setSettings({ newPerDay: +newper.dataset.newper });
        $('onboard-body').querySelectorAll('.ob-opt').forEach(x => x.classList.toggle('on', x === newper));
        return;
      }
      const b = e.target.closest('[data-ob]');
      if (!b) return;
      const a = b.dataset.ob;
      if (a === 'skip' || a === 'finish') return finishOnboard();
      if (a === 'next') return showOnboard(onStep + 1);
      if (a === 'test') { await Store.put('meta', { key: 'onboarded', value: true, at: Date.now() }); $('onboard-overlay').classList.add('hidden'); Levels.openTest(); return; }
      if (a === 'sample') {
        await Store.put('meta', { key: 'onboarded', value: true, at: Date.now() });
        $('onboard-overlay').classList.add('hidden');
        const sample = (await Store.getAll('books')).find(x => x.sample) || (await Store.getAll('books'))[0];
        if (sample) Books.openBook(sample.id); else App.showView('library');
      }
    });
    setInterval(checkReminder, 60000);
  }

  /* 系统通知（若运行环境支持并已授权）；页面内横幅始终可用 */
  async function checkReminder() {
    const s = Learn.settings();
    if (!s.reminder) return;
    const today = Learn.dayKey(Date.now());
    if (localStorage.getItem(REMIND_KEY) === today) return;
    const parts = s.reminder.split(':');
    const t = new Date(); t.setHours(+parts[0] || 0, +parts[1] || 0, 0, 0);
    if (Date.now() < t.getTime()) return;
    const day = await Learn.daily(Date.now());
    if (day.newDone + day.revDone > 0) { localStorage.setItem(REMIND_KEY, today); return; }
    localStorage.setItem(REMIND_KEY, today);
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification('ENLearn', { body: '今天的单词复习还没开始，花 5 分钟学一下吧。' }); } catch (e) {}
    }
    if (visible()) render();
  }

  return { init, render, refreshIfVisible, maybeOnboard, LAST_EXPORT_KEY };
})();
