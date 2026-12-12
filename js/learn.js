/* 学习引擎：间隔复习调度（SM-2 变体 + 学习阶段）、每日目标、连续打卡、复习记录、本地事件。
   schedule / statusOf / preview 为纯函数，便于单测；其余函数读写 IndexedDB。 */
const Learn = (() => {
  const MIN = 60000, DAY = 86400000;
  const LEARN_STEPS = [1, 10];                 // 学习阶段的间隔（分钟）
  const MASTER_DAYS = 21;                      // 间隔达到该天数视为已掌握
  const DEFAULTS = { newPerDay: 10, reviewMax: 100, reminder: '', typeSound: false };
  const STATUS_LABEL = { new: '新词', learning: '学习中', review: '复习中', mastered: '已掌握' };

  const pad = n => (n < 10 ? '0' : '') + n;
  function dayKey(ts) {
    const d = new Date(ts == null ? Date.now() : ts);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function uid(p) { return (p || 'id') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  /* ---------- 纯调度 ---------- */
  function fresh(word, now) {
    return { word: word, state: 'new', step: 0, ivl: 0, ease: 2.5, reps: 0, lapses: 0, due: now, last: 0 };
  }

  function graduate(r, grade, now) {
    r.ivl = grade === 4 ? Math.max(r.ivl, 4) : Math.max(r.ivl, 1);
    r.state = 'review';
    r.step = 0;
    r.due = now + r.ivl * DAY;
  }

  /* grade: 1 忘记 · 2 困难 · 3 一般 · 4 容易。返回新记录，不修改入参 */
  function schedule(rec, grade, now) {
    now = now == null ? Date.now() : now;
    const r = Object.assign(fresh(rec && rec.word, now), rec || {});
    r.reps = (r.reps || 0) + 1;
    r.last = now;
    if (r.state !== 'review') {
      if (grade === 1) { r.step = 0; r.state = 'learning'; r.due = now + LEARN_STEPS[0] * MIN; }
      else if (grade === 2) { r.state = 'learning'; r.due = now + LEARN_STEPS[Math.min(r.step, LEARN_STEPS.length - 1)] * MIN; }
      else if (grade === 3 && r.step + 1 < LEARN_STEPS.length) { r.step++; r.state = 'learning'; r.due = now + LEARN_STEPS[r.step] * MIN; }
      else graduate(r, grade, now);
      return r;
    }
    if (grade === 1) {
      r.lapses = (r.lapses || 0) + 1;
      r.ease = Math.max(1.3, r.ease - 0.2);
      r.ivl = Math.max(1, Math.round(r.ivl * 0.5));
      r.state = 'learning';
      r.step = 0;
      r.due = now + LEARN_STEPS[0] * MIN;
    } else if (grade === 2) {
      r.ease = Math.max(1.3, r.ease - 0.15);
      r.ivl = Math.max(r.ivl + 1, Math.round(r.ivl * 1.2));
      r.due = now + r.ivl * DAY;
    } else if (grade === 3) {
      r.ivl = Math.max(r.ivl + 1, Math.round(r.ivl * r.ease));
      r.due = now + r.ivl * DAY;
    } else {
      r.ease = r.ease + 0.15;
      r.ivl = Math.max(r.ivl + 1, Math.round(r.ivl * r.ease * 1.3));
      r.due = now + r.ivl * DAY;
    }
    return r;
  }

  function fmtIvl(ms) {
    const m = Math.max(1, Math.round(ms / MIN));
    if (m < 60) return m + ' 分钟';
    const h = Math.round(m / 60);
    if (h < 24) return h + ' 小时';
    return Math.round(h / 24) + ' 天';
  }

  /* 四个评分按钮下方显示的“下次复习间隔” */
  function preview(rec, now) {
    now = now == null ? Date.now() : now;
    const o = {};
    for (const g of [1, 2, 3, 4]) o[g] = fmtIvl(schedule(rec, g, now).due - now);
    return o;
  }

  function statusOf(r) {
    if (!r || !r.reps) return 'new';
    if (r.state === 'learning') return 'learning';
    if (r.state === 'review') return r.ivl >= MASTER_DAYS ? 'mastered' : 'review';
    return 'new';
  }

  function dueText(r, now) {
    now = now == null ? Date.now() : now;
    if (!r || !r.reps) return '尚未学习';
    if (r.due <= now) return '待复习';
    return fmtIvl(r.due - now) + '后复习';
  }

  /* ---------- 设置 ---------- */
  function settings() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem('enlearn-learn') || '{}') || {}; } catch (e) { s = {}; }
    return Object.assign({}, DEFAULTS, s);
  }
  function setSettings(patch) {
    const s = Object.assign(settings(), patch);
    try { localStorage.setItem('enlearn-learn', JSON.stringify(s)); } catch (e) {}
    return s;
  }

  /* ---------- 存储 ---------- */
  function normalize(rec, now) {
    if (!rec.state) return Object.assign(fresh(rec.word, rec.addedAt || now), rec);
    return rec;
  }
  async function getWord(word) {
    const r = await Store.get('words', word);
    return r ? normalize(r, Date.now()) : null;
  }
  async function addWord(word, extra) {
    const now = Date.now();
    const rec = Object.assign(fresh(word, now), { word: word, addedAt: now }, extra || {});
    await Store.put('words', rec);
    return rec;
  }

  async function bumpDaily(key, now) {
    const id = 'daily:' + dayKey(now);
    const cur = (await Store.get('meta', id)) || { key: id, newDone: 0, revDone: 0 };
    cur[key] = (cur[key] || 0) + 1;
    await Store.put('meta', cur);
  }
  async function daily(ts) {
    return (await Store.get('meta', 'daily:' + dayKey(ts))) || { newDone: 0, revDone: 0 };
  }

  async function markActive(now) {
    const k = dayKey(now);
    const rec = (await Store.get('meta', 'activeDays')) || { key: 'activeDays', days: [] };
    if (rec.days.indexOf(k) >= 0) return;
    rec.days.push(k);
    if (rec.days.length > 800) rec.days.splice(0, rec.days.length - 800);
    await Store.put('meta', rec);
  }
  async function activeDays() {
    const rec = await Store.get('meta', 'activeDays');
    return rec ? rec.days : [];
  }
  /* 连续天数：今天未学不断签，从昨天起算 */
  function streakFrom(days, now) {
    const set = new Set(days);
    let d = new Date(now == null ? Date.now() : now);
    let n = 0;
    if (!set.has(dayKey(d))) d = new Date(d.getTime() - DAY);
    while (set.has(dayKey(d))) { n++; d = new Date(d.getTime() - DAY); }
    return n;
  }

  /* 评分一次复习。opts: {source, wrong, practice}；非收藏词不写入 words，仅记录日志 */
  async function grade(word, g, opts) {
    opts = opts || {};
    const now = Date.now();
    const stored = await Store.get('words', word);
    const cur = stored ? normalize(stored, now) : fresh(word, now);
    const wasNew = !cur.reps;
    const next = schedule(cur, g, now);
    if (opts.wrong) next.wrong = (cur.wrong || 0) + 1;
    if (stored) await Store.put('words', next);
    await Store.put('reviewlog', { id: uid('r'), word: word, grade: g, ts: now, isNew: wasNew, source: opts.source || 'review' });
    if (!opts.practice) await bumpDaily(wasNew ? 'newDone' : 'revDone', now);
    await markActive(now);
    return next;
  }

  /* 背诵 / 听写的整词结果自动折算成评分：无错 → 一般，有错 → 困难，提示或跳过 → 忘记 */
  async function recordAttempt(word, st, source) {
    const bad = !!(st.hinted || st.skipped);
    const g = bad ? 1 : (st.errors > 0 ? 2 : 3);
    return grade(word, g, { wrong: bad || st.errors > 0, source: source });
  }

  /* 今日可复习队列：到期的复习词（按到期时间）+ 未学新词（按加入时间） */
  async function queues(now) {
    now = now == null ? Date.now() : now;
    const all = (await Store.getAll('words')).map(r => normalize(r, now));
    const due = all.filter(r => r.reps > 0 && r.due <= now).sort((a, b) => a.due - b.due);
    const fresh = all.filter(r => !r.reps).sort((a, b) => a.addedAt - b.addedAt);
    return { due: due, fresh: fresh, all: all };
  }

  async function statusMap() {
    const m = new Map();
    const now = Date.now();
    for (const r of await Store.getAll('words')) m.set(r.word, statusOf(normalize(r, now)));
    return m;
  }

  /* 最近 7 天每日复习量与正确率（正确 = 评分 ≥ 2） */
  async function weekReport(now) {
    now = now == null ? Date.now() : now;
    const days = [];
    for (let i = 6; i >= 0; i--) days.push({ key: dayKey(now - i * DAY), reviews: 0, correct: 0, newWords: 0 });
    const idx = {};
    days.forEach(d => { idx[d.key] = d; });
    for (const r of await Store.getAll('reviewlog')) {
      const d = idx[dayKey(r.ts)];
      if (!d) continue;
      d.reviews++;
      if (r.grade >= 2) d.correct++;
      if (r.isNew) d.newWords++;
    }
    return days;
  }

  /* ---------- 本地事件（埋点）：仅本机记录，不上报 ---------- */
  const EV_MAX = 3000;
  let evCount = 0;
  async function track(name, props) {
    try {
      await Store.put('events', { id: uid('e'), name: name, ts: Date.now(), props: props || {} });
      if (++evCount % 50 === 0) await trimEvents();
    } catch (e) { /* 埋点失败不影响使用 */ }
  }
  async function trimEvents() {
    const all = (await Store.getAll('events')).sort((a, b) => a.ts - b.ts);
    const extra = all.length - EV_MAX;
    for (let i = 0; i < extra; i++) await Store.del('events', all[i].id);
  }
  async function eventCount() { return Store.count('events'); }
  async function clearEvents() { await Store.clear('events'); }

  return {
    DEFAULTS, STATUS_LABEL, MASTER_DAYS, dayKey, uid, fresh, schedule, preview, fmtIvl, statusOf, dueText,
    settings, setSettings, getWord, addWord, grade, recordAttempt, daily, bumpDaily, markActive, activeDays,
    streakFrom, queues, statusMap, weekReport, track, eventCount, clearEvents
  };
})();
