/* 词库：生词收藏、复习入口、筛选（到期 / 错题 / 已掌握）与卡片式浏览。每词展示释义与最多 3 条例句，目标词（含词形变化）高亮。 */
const Words = (() => {
  const $ = id => document.getElementById(id);
  let list = [];        // 当前筛选后的收藏记录
  let all = [];         // 全部收藏记录
  let idx = 0;
  let filter = 'all';
  let curExs = [];      // 当前卡片例句
  let exAudio = null, exPlaying = -1, exToken = 0;

  function escRe(s) { return String(s).replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&'); }

  async function load() {
    const now = Date.now();
    all = (await Store.getAll('words')).map(r => Learn.getNormalized ? r : r).sort((a, b) => b.addedAt - a.addedAt);
    all = all.map(r => (r.state ? r : Object.assign(Learn.fresh(r.word, r.addedAt || now), r)));
    list = all.filter(r => matches(r, now));
    if (idx >= list.length) idx = Math.max(0, list.length - 1);
    return list;
  }

  function matches(r, now) {
    const st = Learn.statusOf(r);
    if (filter === 'due') return r.reps > 0 && r.due <= now;
    if (filter === 'new') return st === 'new';
    if (filter === 'wrong') return !!r.wrong;
    if (filter === 'mastered') return st === 'mastered';
    return true;
  }

  async function toggle(word, ctx, bookTitle) {
    const w = String(word || '').toLowerCase();
    if (!w) return false;
    const existing = await Store.get('words', w);
    if (existing) {
      await Store.del('words', w);
      App.toast('已移出生词本：' + w);
    } else {
      await Learn.addWord(w, { ctx: ctx || '', bookTitle: bookTitle || '' });
      App.toast('已加入生词本：' + w + '，将在「词库」中复习', 'success');
      Learn.track('word_add', { src: bookTitle ? 'reader' : 'dict' });
    }
    await syncCollectButtons();
    return !existing;
  }

  /* 同步页面中所有收藏按钮的状态 */
  async function syncCollectButtons() {
    const btns = Array.from(document.querySelectorAll('[data-collect]'));
    if (!btns.length) return;
    const set = new Set((await Store.getAll('words')).map(x => x.word));
    for (const b of btns) {
      const on = set.has(b.dataset.collect);
      b.classList.toggle('on', on);
      b.textContent = on ? '✓ 已在生词本' : '＋ 加入生词本';
    }
  }

  /* 目标词 + 常见词形变化，用于例句高亮 */
  function variants(word, entry) {
    const b = String(word).toLowerCase();
    const set = new Set([b, b + 's', b + 'es', b + 'ed', b + 'd', b + 'ing']);
    if (b.endsWith('y')) { set.add(b.slice(0, -1) + 'ies'); set.add(b.slice(0, -1) + 'ied'); }
    if (b.endsWith('e')) { set.add(b.slice(0, -1) + 'ing'); set.add(b.slice(0, -1) + 'ed'); }
    if (entry && entry.exchange) {
      for (const m of String(entry.exchange).matchAll(/[a-z0-9]+:([^/]+)/g)) set.add(m[1].toLowerCase());
    }
    return [...set].filter(x => x.length > 1).sort((a, c) => c.length - a.length);
  }

  function highlight(text, word, entry) {
    const alts = variants(word, entry).map(escRe);
    const re = new RegExp('\\b(' + alts.join('|') + ')\\b', 'gi');
    return Dict.esc(text).replace(re, '<mark class="ex-hl">$1</mark>');
  }

  /* MDX / Eudic 词条释义在 html 字段中，提取纯文本供卡片展示 */
  function htmlText(html) {
    if (!html) return '';
    const doc = new DOMParser().parseFromString(String(html), 'text/html');
    return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
  }

  async function renderCard() {
    const rec = list[idx];
    if (!rec) return;
    stopExample();
    const card = $('words-card');
    // 先立即显示单词与复习状态，释义 / 例句联网补齐
    const st0 = Learn.statusOf(rec);
    card.innerHTML = '<div class="wc-head"><span class="wc-word">' + Dict.esc(rec.word) + '</span><span class="st st-' + st0 + '">' + Learn.STATUS_LABEL[st0] + '</span></div>' +
      '<div class="wc-sched">' + (rec.reps ? '下次复习：' + Learn.dueText(rec) + ' · 已复习 ' + rec.reps + ' 次' : '尚未复习，在「复习」中开始学习') + '</div>' +
      '<div class="skeleton" style="height:18px;width:60%"></div><div class="skeleton" style="height:70px;margin-top:14px"></div>';
    $('words-pos').textContent = (idx + 1) + ' / ' + list.length;
    const entry = await Dict.lookup(rec.word);
    const exs = await Dict.examples(rec.word);
    if (list[idx] !== rec) return; // 加载期间切换了单词
    curExs = exs;
    const uk = entry && (entry.phoneticUK || entry.phonetic);
    const us = entry && (entry.phoneticUS || entry.phonetic);
    const st = Learn.statusOf(rec);
    let html = '<div class="wc-head"><span class="wc-word">' + Dict.esc(rec.word) + '</span>';
    html += '<span class="st st-' + st + '">' + Learn.STATUS_LABEL[st] + '</span>';
    if (uk) html += '<span class="wc-phonetic">英 ' + Dict.esc(uk) + '</span>';
    if (us && us !== uk) html += '<span class="wc-phonetic">美 ' + Dict.esc(us) + '</span>';
    html += '<span class="tt-audio">' +
      '<button data-audio="' + Dict.esc(rec.word) + '" data-type="1" title="英式发音">英音</button>' +
      '<button data-audio="' + Dict.esc(rec.word) + '" data-type="2" title="美式发音">美音</button>' +
      '</span></div>';
    html += '<div class="wc-sched">' + (rec.reps ? '下次复习：' + Learn.dueText(rec) + ' · 已复习 ' + rec.reps + ' 次' : '尚未复习，在「复习」中开始学习') + '</div>';
    const meaning = entry && !entry.notFound
      ? (entry.translation || entry.definition || htmlText(entry.html))
      : '';
    html += '<div class="wc-meaning">' + (meaning ? Dict.esc(meaning) : '（离线词典未收录，联网后自动补充）') + '</div>';
    if (rec.ctx) {
      html += '<div class="wc-ex-label">来自你读过的原文' + (rec.bookTitle ? ' · ' + Dict.esc(rec.bookTitle) : '') + '</div>';
      html += '<div class="wc-example wc-origin"><div class="wc-ex-body"><div>' + highlight(rec.ctx, rec.word, entry) + '</div></div></div>';
    }
    html += '<div class="wc-ex-label">例句 · 目标词高亮</div>';
    if (exs.length) {
      html += exs.slice(0, 3).map((x, i) => {
        const en = typeof x === 'string' ? x : (x.en || '');
        const zh = typeof x === 'string' ? '' : (x.zh || '');
        return '<div class="wc-example"><button class="ex-play" data-ex="' + i + '" title="播放例句">🔊</button><i>' + (i + 1) + '.</i><div class="wc-ex-body">' +
          '<div>' + highlight(en, rec.word, entry) + '</div>' +
          (zh ? '<div class="wc-ex-zh">' + Dict.esc(zh) + '</div>' : '') +
          '</div></div>';
      }).join('');
    } else {
      html += '<div class="wc-example none">例句需联网加载一次，之后离线可用。</div>';
    }
    card.innerHTML = html;
    syncCollectButtons();
  }

  /* ----- 例句播放（高清 /tts 整句朗读，可播放/停止） ----- */
  function setExBtn(i, on) {
    document.querySelectorAll('#words-card .ex-play').forEach(b => {
      const active = on && +b.dataset.ex === i;
      b.classList.toggle('on', active);
      b.textContent = active ? '⏸' : '🔊';
    });
  }

  function stopExample() {
    exToken++;
    if (exAudio) { try { exAudio.pause(); } catch (e) {} exAudio = null; }
    try { speechSynthesis.cancel(); } catch (e) {}
    exPlaying = -1;
    setExBtn(-1, false);
  }

  async function playExample(i) {
    if (exPlaying === i) { stopExample(); return; }
    stopExample();
    const token = ++exToken;
    const x = curExs[i];
    const en = typeof x === 'string' ? x : (x && x.en) || '';
    if (!en) return;
    exPlaying = i;
    setExBtn(i, true);
    const done = () => { if (exToken === token) { exPlaying = -1; exAudio = null; setExBtn(-1, false); } };
    const res = await TTS.audio(en);
    if (token !== exToken) return;
    if (res) {
      const a = new Audio(res.url);
      exAudio = a;
      a.onended = done;
      a.onerror = done;
      a.play().catch(done);
    } else if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(en);
      u.lang = 'en-US';
      u.onend = done;
      u.onerror = done;
      speechSynthesis.speak(u);
    } else {
      done();
    }
  }

  async function render() {
    await load();
    const total = all.length;
    const now = Date.now();
    const due = all.filter(r => r.reps > 0 && r.due <= now).length;
    const fresh = all.filter(r => !r.reps).length;
    const mastered = all.filter(r => Learn.statusOf(r) === 'mastered').length;
    const wrong = all.filter(r => r.wrong).length;
    $('words-count').textContent = total ? '生词 ' + total + ' 个' : '生词本为空';
    $('words-stats').innerHTML = total
      ? '<span><b>' + due + '</b>待复习</span><span><b>' + fresh + '</b>新词</span><span><b>' + mastered + '</b>已掌握</span><span><b>' + wrong + '</b>错题</span>'
      : '';
    document.querySelectorAll('#words-filter [data-f]').forEach(b => {
      b.classList.toggle('active', b.dataset.f === filter);
      const n = b.dataset.f === 'due' ? due : b.dataset.f === 'new' ? fresh : b.dataset.f === 'wrong' ? wrong : b.dataset.f === 'mastered' ? mastered : total;
      b.querySelector('em').textContent = n;
    });

    const reviewing = Review.isActive();
    $('review-panel').classList.toggle('hidden', !reviewing);
    $('review-entry').classList.toggle('hidden', reviewing);
    $('words-browse').classList.toggle('hidden', reviewing);
    if (!reviewing) {
      $('words-due-count').textContent = due + fresh > 0 ? '今天待学 ' + (due + Math.min(fresh, Learn.settings().newPerDay)) + ' 个' : '今日任务已完成';
      $('words-start-review').disabled = due + fresh === 0;
    }

    const chips = $('words-chips');
    chips.innerHTML = '';
    list.forEach((r, i) => {
      const c = document.createElement('button');
      c.className = 'word-chip' + (i === idx ? ' active' : '') + ' st-' + Learn.statusOf(r);
      c.textContent = r.word;
      c.addEventListener('click', () => { idx = i; render(); });
      chips.appendChild(c);
    });
    $('words-empty').classList.toggle('hidden', list.length > 0);
    $('words-card-wrap').classList.toggle('hidden', list.length === 0);
    if (!total) {
      $('words-empty').querySelector('.empty-title').textContent = '生词本还是空的';
    } else if (!list.length) {
      $('words-empty').querySelector('.empty-title').textContent = '当前筛选下没有单词';
    }
    if (list.length) await renderCard();
    Icons.hydrate($('view-words'));
  }

  function startReview(practice) {
    App.showView('words');
    Review.start({ practice: !!practice });
  }

  function init() {
    $('btn-word-prev').addEventListener('click', () => { if (idx > 0) { idx--; render(); } });
    $('btn-word-next').addEventListener('click', () => { if (idx < list.length - 1) { idx++; render(); } });
    $('btn-word-remove').addEventListener('click', async () => {
      const rec = list[idx];
      if (!rec) return;
      await Store.del('words', rec.word);
      App.toast('已移出生词本：' + rec.word);
      await render();
    });
    $('words-card').addEventListener('click', e => {
      const b = e.target.closest('.ex-play');
      if (b) { e.stopPropagation(); playExample(+b.dataset.ex); return; }
    });
    document.querySelectorAll('#words-filter [data-f]').forEach(b => {
      b.addEventListener('click', () => { filter = b.dataset.f; idx = 0; render(); });
    });
    $('words-start-review').addEventListener('click', () => startReview(false));
    $('words-practice').addEventListener('click', () => startReview(true));
    // 收藏按钮（悬浮查词卡 / 查词测试结果）统一委托
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-collect]');
      if (b) { e.stopPropagation(); toggle(b.dataset.collect, b.dataset.ctx || '', b.dataset.book || ''); }
    });
  }

  return { init, render, toggle, syncCollectButtons, startReview };
})();
