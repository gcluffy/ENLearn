/* 词汇分级：词频排名（ECDICT 的 bnc / frq）→ 书籍难度估算、词汇量测试、书籍推荐。
   全部结果为估算，仅供参考。需要导入含词频字段的词典（ECDICT）；内置基础词典无此字段。 */
const Levels = (() => {
  const WORD_RE = /[A-Za-z]+(?:['\u2019\-][A-Za-z]+)*/g;
  const TIERS = [
    { code: 'A', label: '入门', tip: '高频 3000 词覆盖 95% 以上' },
    { code: 'B1', label: '进阶', tip: '高频 5000 词覆盖 95% 以上' },
    { code: 'B2', label: '中高阶', tip: '高频 8000 词覆盖 95% 以上' },
    { code: 'C1', label: '高阶', tip: '需要 8000 词以上的词汇量' }
  ];
  const BANDS = [[1, 1000], [1001, 2000], [2001, 3000], [3001, 5000], [5001, 8000], [8001, 12000], [12001, 20000]];
  const PER_BAND = 6;
  const MAX_LOOKUP = 5000;   // 只查询出现最多的 5000 个不同词，其余视为超出高频范围

  function rankOf(e) { return e ? ((+e.bnc || 0) || (+e.frq || 0)) : 0; }
  function tierIndex(code) { return TIERS.findIndex(t => t.code === code); }
  function tierInfo(code) { return TIERS.find(t => t.code === code) || null; }
  function tierOfVocab(v) { return v < 3000 ? 'A' : v < 5000 ? 'B1' : v < 8000 ? 'B2' : 'C1'; }
  function pct(x) { return Math.round(x * 1000) / 10; }

  /* 书籍难度：高频词覆盖率达到 95% 的最低档即为该书档位（Nation 等研究常用的阅读覆盖率阈值） */
  async function bookLevel(book) {
    const counts = new Map();
    let tokens = 0;
    for (const ch of book.chapters) {
      const toks = ch.text.match(WORD_RE) || [];
      for (const t of toks) {
        const w = t.toLowerCase();
        counts.set(w, (counts.get(w) || 0) + 1);
        tokens++;
      }
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_LOOKUP);
    const cov = { 3000: 0, 5000: 0, 8000: 0 };
    let ranked = 0;
    for (const pair of top) {
      const e = await Store.get('dict', pair[0]);
      const r = rankOf(e);
      if (!r) continue;
      ranked++;
      for (const N of [3000, 5000, 8000]) if (r <= N) cov[N] += pair[1];
    }
    if (!ranked || !tokens) return { tier: null, tokens: tokens, coverage: null, at: Date.now() };
    const c3 = cov[3000] / tokens, c5 = cov[5000] / tokens, c8 = cov[8000] / tokens;
    const tier = c3 >= 0.95 ? 'A' : c5 >= 0.95 ? 'B1' : c8 >= 0.95 ? 'B2' : 'C1';
    return { tier: tier, tokens: tokens, coverage: { top3000: pct(c3), top5000: pct(c5), top8000: pct(c8) }, at: Date.now() };
  }

  async function getBookLevel(bookId) {
    return (await Store.get('meta', 'level:' + bookId)) || null;
  }
  async function assign(book) {
    const lv = await bookLevel(book);
    await Store.put('meta', Object.assign({ key: 'level:' + book.id, dictN: await Store.count('dict') }, lv));
    return lv;
  }

  /* 为缺少分级的书籍补算（导入词典后也会重算未知分级的书） */
  let backfilling = false;
  async function backfill(onDone) {
    if (backfilling) return;
    backfilling = true;
    try {
      const dictN = await Store.count('dict');
      let changed = false;
      for (const b of await Store.getAll('books')) {
        const have = await getBookLevel(b.id);
        if (have && (have.tier || have.dictN === dictN)) continue;
        await assign(b);
        changed = true;
      }
      if (changed && onDone) onDone();
    } catch (e) {
      /* 分级失败不影响阅读 */
    } finally {
      backfilling = false;
    }
  }

  /* ---------- 词汇量测试 ---------- */
  function randLetter() { return String.fromCharCode(97 + Math.floor(Math.random() * 26)); }

  async function sampleBand(lo, hi, n) {
    const out = [];
    const seen = new Set();
    let windows = 0;
    while (out.length < n && windows < 500) {
      windows++;
      const start = randLetter() + randLetter() + randLetter();
      await Store.scan('dict', IDBKeyRange.lowerBound(start), 400, v => {
        if (out.length >= n) return false;
        const w = v.word;
        if (!/^[a-z]{3,}$/.test(w) || seen.has(w)) return true;
        const r = rankOf(v);
        if (r >= lo && r <= hi) { seen.add(w); out.push(w); }
        return true;
      });
    }
    return out;
  }

  async function buildTest() {
    const items = [];
    for (let bi = 0; bi < BANDS.length; bi++) {
      const words = await sampleBand(BANDS[bi][0], BANDS[bi][1], PER_BAND);
      for (const w of words) items.push({ word: w, band: bi });
    }
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = items[i]; items[i] = items[j]; items[j] = t;
    }
    return items;
  }

  /* answers[i] = true 表示认识。各词段认识比例 × 词段宽度求和 */
  function estimate(items, answers) {
    const bands = BANDS.map(() => ({ n: 0, known: 0 }));
    items.forEach((it, i) => {
      bands[it.band].n++;
      if (answers[i]) bands[it.band].known++;
    });
    let vocab = 0, partial = false;
    const detail = BANDS.map((b, i) => {
      const n = bands[i].n;
      if (!n) partial = true;
      const p = n ? bands[i].known / n : 0;
      vocab += p * (b[1] - b[0] + 1);
      return { lo: b[0], hi: b[1], p: n ? Math.round(p * 100) : null, n: n };
    });
    return { vocab: Math.round(vocab / 100) * 100, tier: tierOfVocab(vocab), detail: detail, partial: partial };
  }

  async function saveResult(res) {
    await Store.put('meta', Object.assign({ key: 'vocabTest' }, res, { at: Date.now() }));
  }
  async function getResult() { return (await Store.get('meta', 'vocabTest')) || null; }

  /* 书籍与用户水平的匹配：书档位 − 用户档位 */
  function fitOf(bookTier, userTier) {
    const d = tierIndex(bookTier) - tierIndex(userTier);
    if (d <= -2) return { key: 'easy', text: '偏简单' };
    if (d <= 0) return { key: 'fit', text: '适合当前水平' };
    if (d === 1) return { key: 'stretch', text: '略有挑战' };
    return { key: 'hard', text: '偏难' };
  }

  /* 推荐排序：优先适合（同档 > 低一档），其次略有挑战 */
  function rankForUser(books, userTier) {
    const score = t => {
      const d = tierIndex(t) - tierIndex(userTier);
      return d === 0 ? 0 : d === -1 ? 1 : d === 1 ? 2 : d < -1 ? 4 : 3;
    };
    return books.slice().sort((a, b) => score(a.tier) - score(b.tier));
  }

  return {
    TIERS, BANDS, tierInfo, tierIndex, tierOfVocab, bookLevel, getBookLevel, assign, backfill,
    buildTest, estimate, saveResult, getResult, fitOf, rankForUser, rankOf
  };
})();
