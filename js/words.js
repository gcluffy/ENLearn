/* 背单词：收藏单词 + 卡片式学习。每词展示释义与最多 3 条例句，例句中目标词（含词形变化）高亮。 */
const Words = (() => {
  const $ = id => document.getElementById(id);
  let list = [];   // 收藏记录（addedAt 倒序）
  let idx = 0;
  let curExs = [];      // 当前卡片例句
  let exAudio = null, exPlaying = -1, exToken = 0;

  async function load() {
    list = (await Store.getAll('words')).sort((a, b) => b.addedAt - a.addedAt);
    if (idx >= list.length) idx = Math.max(0, list.length - 1);
    return list;
  }

  async function toggle(word) {
    const w = String(word || '').toLowerCase();
    if (!w) return false;
    const existing = await Store.get('words', w);
    if (existing) {
      await Store.del('words', w);
      App.toast('已取消收藏 ' + w);
    } else {
      await Store.put('words', { word: w, addedAt: Date.now() });
      App.toast('已收藏 ' + w + '，可在「背单词」学习', 'success');
    }
    await syncCollectButtons();
    return !existing;
  }

  /* 同步页面中所有收藏按钮的 ☆/★ 状态 */
  async function syncCollectButtons() {
    const btns = Array.from(document.querySelectorAll('[data-collect]'));
    if (!btns.length) return;
    const set = new Set((await Store.getAll('words')).map(x => x.word));
    for (const b of btns) {
      const on = set.has(b.dataset.collect);
      b.classList.toggle('on', on);
      b.textContent = on ? '★ 已收藏' : '☆ 收藏';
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
    const alts = variants(word, entry).map(v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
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
    card.innerHTML = '<div class="wc-loading">加载中…</div>';
    $('words-pos').textContent = (idx + 1) + ' / ' + list.length;
    const entry = await Dict.lookup(rec.word);
    const exs = await Dict.examples(rec.word);
    if (list[idx] !== rec) return; // 加载期间切换了单词
    curExs = exs;
    const uk = entry && (entry.phoneticUK || entry.phonetic);
    const us = entry && (entry.phoneticUS || entry.phonetic);
    let html = '<div class="wc-head"><span class="wc-word">' + Dict.esc(rec.word) + '</span>';
    if (uk) html += '<span class="wc-phonetic">英 ' + Dict.esc(uk) + '</span>';
    if (us && us !== uk) html += '<span class="wc-phonetic">美 ' + Dict.esc(us) + '</span>';
    html += '<span class="tt-audio">' +
      '<button data-audio="' + Dict.esc(rec.word) + '" data-type="1" title="英式发音">🔊 英</button>' +
      '<button data-audio="' + Dict.esc(rec.word) + '" data-type="2" title="美式发音">🔊 美</button>' +
      '</span></div>';
    const meaning = entry && !entry.notFound
      ? (entry.translation || entry.definition || htmlText(entry.html))
      : '';
    html += '<div class="wc-meaning">' + (meaning ? Dict.esc(meaning) : '（离线词典未收录，联网后自动补充）') + '</div>';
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
  function setExBtn(idx, on) {
    document.querySelectorAll('#words-card .ex-play').forEach(b => {
      const active = on && +b.dataset.ex === idx;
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
    $('words-count').textContent = list.length ? '已收藏 ' + list.length + ' 词' : '尚未收藏单词';
    const chips = $('words-chips');
    chips.innerHTML = '';
    list.forEach((r, i) => {
      const c = document.createElement('button');
      c.className = 'word-chip' + (i === idx ? ' active' : '');
      c.textContent = r.word;
      c.addEventListener('click', () => { idx = i; render(); });
      chips.appendChild(c);
    });
    $('words-empty').classList.toggle('hidden', list.length > 0);
    $('words-card-wrap').classList.toggle('hidden', list.length === 0);
    if (list.length) await renderCard();
  }

  function init() {
    $('btn-word-prev').addEventListener('click', () => { if (idx > 0) { idx--; render(); } });
    $('btn-word-next').addEventListener('click', () => { if (idx < list.length - 1) { idx++; render(); } });
    $('btn-word-remove').addEventListener('click', async () => {
      const rec = list[idx];
      if (!rec) return;
      await Store.del('words', rec.word);
      App.toast('已移除 ' + rec.word);
      await render();
    });
    // 例句喇叭：播放 / 停止
    $('words-card').addEventListener('click', e => {
      const b = e.target.closest('.ex-play');
      if (b) { e.stopPropagation(); playExample(+b.dataset.ex); }
    });
    // 收藏按钮（悬浮查词卡 / 查词测试结果）统一委托
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-collect]');
      if (b) { e.stopPropagation(); toggle(b.dataset.collect); }
    });
  }

  return { init, render, toggle, syncCollectButtons };
})();
