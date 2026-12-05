/* 学习/背诵/听写引擎：逐词打字（手动空格）、颜色反馈、错误提示、自动滚动、悬停查词、双语对照、选句翻译、整篇朗读 */
const Reader = (() => {

  let book = null, chapter = null, mode = 'learn';
  let steps = [], si = 0, ci = 0;
  let totalWords = 0, wordsDone = 0;
  let errors = 0, correct = 0, hintsUsed = 0;
  let startTime = null, timerId = null, finished = false, active = false;
  let ignoreCase = true, bilingual = false, bilingualToken = 0;
  let cursorEl = null, hintTimer = null, flashTimer = null;
  let tooltipTimer = null, tooltipEntry = null, tooltipWord = null;
  let selText = '';
  const WORD_RE = /[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*/g;

  const $ = id => document.getElementById(id);

  function normChar(c) {
    if (c === '’' || c === '‘') return "'";
    return ignoreCase ? c.toLowerCase() : c;
  }

  /* ---------- 构建文本（单词 + 手动空格步骤） ---------- */
  function build() {
    const container = $('reader-text');
    container.innerHTML = '';
    steps = []; totalWords = 0; wordsDone = 0;
    const paras = chapter.text.split(/\n+/).map(p => p.trim()).filter(Boolean);
    for (const p of paras) {
      const pEl = document.createElement('div');
      pEl.className = 'para';
      pEl.dataset.src = p;
      let last = 0, m;
      WORD_RE.lastIndex = 0;
      while ((m = WORD_RE.exec(p))) {
        if (m.index > last) appendGap(pEl, p.slice(last, m.index));
        appendWord(pEl, m[0]);
        last = m.index + m[0].length;
      }
      if (last < p.length) appendGap(pEl, p.slice(last));
      container.appendChild(pEl);
    }
    if (bilingual) applyBilingual();
  }

  function appendGap(pEl, text) {
    const re = /(\s+)|([^\s]+)/g;
    let m;
    while ((m = re.exec(text))) {
      const s = document.createElement('span');
      if (m[1]) {
        s.className = 'spc';
        s.textContent = ' ';
        pEl.appendChild(s);
        steps.push({ type: 'space', el: s, done: false });
      } else {
        s.className = 'gap';
        s.textContent = m[2];
        pEl.appendChild(s);
      }
    }
  }

  function appendWord(pEl, word) {
    const el = document.createElement('span');
    el.className = 'word' + (mode !== 'learn' ? ' recite' : '');
    const chEls = [];
    for (const c of word) {
      const s = document.createElement('span');
      s.className = 'ch';
      s.textContent = mode !== 'learn' ? '_' : c;
      el.appendChild(s);
      chEls.push(s);
    }
    el.dataset.i = steps.length;
    el.dataset.w = word;
    pEl.appendChild(el);
    steps.push({ type: 'word', word, chars: [...word], el, chEls, done: false, errors: 0, hinted: false });
    totalWords++;
  }

  /* ---------- 光标与滚动 ---------- */
  function setCursor() {
    if (cursorEl) cursorEl.classList.remove('cursor');
    const st = steps[si];
    cursorEl = st && st.type === 'word' ? st.chEls[ci] : null;
    if (cursorEl) cursorEl.classList.add('cursor');
  }

  function enterCurrent() {
    const st = steps[si];
    if (!st) return;
    if (st.type === 'word') {
      st.el.classList.add('current');
      setCursor();
      if (mode === 'dictate' && playState === 'idle') Dict.play(st.word, voiceType());
    } else {
      st.el.textContent = '␣';
      st.el.classList.add('current');
    }
  }

  function scrollToCurrent() {
    const st = steps[si];
    if (!st) return;
    const scroller = $('reader-scroll');
    const r = st.el.getBoundingClientRect(), sr = scroller.getBoundingClientRect();
    const rel = r.top - sr.top;
    if (rel > scroller.clientHeight * 0.55 || rel < scroller.clientHeight * 0.12) {
      scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + rel - scroller.clientHeight * 0.35), behavior: 'smooth' });
    }
  }

  /* ---------- 打字判定 ---------- */
  function onKey(e) {
    if (!active || finished) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    $('sel-trans-btn').classList.add('hidden');

    if (e.key === 'Backspace') {
      e.preventDefault();
      const st = steps[si];
      if (st && st.type === 'word' && ci > 0) {
        ci--;
        correct = Math.max(0, correct - 1);
        st.chEls[ci].classList.remove('ok');
        setCursor();
        updateStats();
      }
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return; }
    if (e.key.length !== 1) return;
    e.preventDefault();

    if (!startTime) {
      startTime = Date.now();
      timerId = setInterval(updateStats, 500);
      $('start-hint').classList.add('hidden');
    }

    const st = steps[si];
    if (st.type === 'space') {
      if (e.key === ' ') { correct++; completeStep(); }
      else { errors++; flashError(st, '空格'); }
      updateStats();
      return;
    }
    if (e.key === ' ') {
      errors++; st.errors++;
      flashError(st, st.chars[ci]);
      updateStats();
      return;
    }
    const expected = st.chars[ci];
    if (normChar(e.key) === normChar(expected)) {
      correct++;
      st.chEls[ci].classList.add('ok');
      st.chEls[ci].classList.remove('cursor');
      ci++;
      if (ci >= st.chars.length) completeStep();
      else setCursor();
    } else {
      errors++;
      st.errors++;
      flashError(st, expected);
    }
    updateStats();
  }

  function flashError(st, expected) {
    const target = st.type === 'word' ? st.chEls[ci] : st.el;
    target.classList.add('bad');
    setTimeout(() => target.classList.remove('bad'), 260);
    st.el.classList.remove('shake');
    void st.el.offsetWidth;
    st.el.classList.add('shake');

    const flash = $('error-flash');
    flash.classList.add('on');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => flash.classList.remove('on'), 130);

    const hint = $('key-hint');
    const r = target.getBoundingClientRect();
    hint.innerHTML = expected === '空格' ? '应按 <b>空格</b>' : '应输入 <b>' + Dict.esc(expected) + '</b>';
    hint.classList.remove('hidden');
    hint.style.left = Math.min(window.innerWidth - 120, Math.max(6, r.left - 20)) + 'px';
    hint.style.top = Math.max(6, r.top - 38) + 'px';
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => hint.classList.add('hidden'), 900);
  }

  function completeStep() {
    const st = steps[si];
    if (st.type === 'word') {
      st.done = true;
      st.el.classList.remove('current', 'shake');
      st.el.classList.add('done', (st.errors > 0 || st.hinted) ? 'imperfect' : 'perfect');
      if (mode !== 'learn') st.chEls.forEach((s, i) => { s.textContent = st.chars[i]; });
      wordsDone++;
      if (wordsDone % 25 === 0) saveProgress(false);
    } else {
      st.done = true;
      st.el.textContent = ' ';
      st.el.classList.remove('current');
      st.el.classList.add('done');
    }
    si++; ci = 0;
    if (si >= steps.length) { finish(); return; }
    enterCurrent();
    scrollToCurrent();
  }

  function showHint() {
    if (!active || finished || mode === 'learn') return;
    const st = steps[si];
    if (!st || st.type !== 'word' || st.hinted) return;
    st.hinted = true;
    hintsUsed++;
    st.chEls.forEach((s, i) => { s.textContent = st.chars[i]; });
    App.toast('已显示当前单词（记为一次提示）');
  }

  /* ---------- 听写发音 ---------- */
  function voiceType() { return $('opt-voice').value.startsWith('en-GB') ? 1 : 2; }
  function replayWord() {
    if (!active || finished || mode !== 'dictate') return;
    const st = steps[si];
    if (!st || st.type !== 'word') return;
    if (playState !== 'idle') stopPlayback();
    Dict.play(st.word, voiceType());
  }

  /* ---------- 整篇朗读（段落 + 逐词跟随高亮，优先高清神经网络语音） ---------- */
  let playState = 'idle', playToken = 0, playAudio = null, speakEl = null;
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];

  function updatePlayBtn() {
    const b = $('btn-play');
    b.textContent = playState === 'playing' ? '⏸ 暂停' : playState === 'paused' ? '▶ 继续' : '▶ 播放';
    b.classList.toggle('active', playState !== 'idle');
  }

  /* ----- 播放速度 ----- */
  function normRate(v) {
    const x = parseFloat(v);
    if (!isFinite(x)) return 1;
    let best = SPEEDS[0];
    for (const s of SPEEDS) if (Math.abs(s - x) < Math.abs(best - x)) best = s;
    return best;
  }
  function fmtRate(r) { return (r === 1 ? '1.0' : String(r)) + '×'; }
  function applyRate(r, persist) {
    r = normRate(r);
    $('opt-rate').value = String(r);
    $('btn-speed').textContent = fmtRate(r);
    if (playAudio) playAudio.playbackRate = r;
    if (persist) localStorage.setItem('enlearn-rate', String(r));
    return r;
  }
  function cycleSpeed() {
    const idx = SPEEDS.indexOf(normRate($('opt-rate').value));
    const next = SPEEDS[(idx + 1) % SPEEDS.length];
    applyRate(next, true);
    App.toast('播放速度 ' + fmtRate(next));
  }

  /* ----- 逐词跟随高亮 ----- */
  function normWord(s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function countWords(s) { const m = s.match(/[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*/g); return m ? m.length : 0; }

  function setSpeaking(el) {
    if (speakEl === el) return;
    if (speakEl) speakEl.classList.remove('speaking');
    speakEl = el;
    if (el) { el.classList.add('speaking'); scrollSpeakIntoView(el); }
  }
  function clearSpeaking() {
    if (speakEl) speakEl.classList.remove('speaking');
    speakEl = null;
  }
  function scrollSpeakIntoView(el) {
    const scroller = $('reader-scroll');
    const r = el.getBoundingClientRect(), sr = scroller.getBoundingClientRect();
    const rel = r.top - sr.top;
    if (rel > scroller.clientHeight * 0.6 || rel < scroller.clientHeight * 0.1) {
      scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + rel - scroller.clientHeight * 0.4), behavior: 'smooth' });
    }
  }

  /* 把词时间轴对齐到段落单词元素；元数据缺失处按词长插值，无元数据则整体按词长估算 */
  function buildWordEntries(p, words, duration, wOff, wc) {
    const all = Array.from(p.querySelectorAll('.word'));
    const els = all.slice(wOff, wOff + wc);
    const entries = els.map(el => ({ el, t: null, d: null }));
    if (words && words.length) {
      let wi = 0;
      for (const b of words) {
        const bn = normWord(b.w);
        if (!bn) continue;
        let found = -1;
        for (let k = wi; k < Math.min(wi + 4, els.length); k++) {
          const wn = normWord(els[k].dataset.w);
          if (!wn) continue;
          if (wn === bn || (Math.min(wn.length, bn.length) >= 3 && (bn.startsWith(wn) || wn.startsWith(bn)))) { found = k; break; }
        }
        if (found >= 0) { entries[found].t = b.t; entries[found].d = b.d != null ? b.d : null; wi = found + 1; }
      }
    }
    fillTimes(entries, duration);
    return entries;
  }

  function fillTimes(entries, duration) {
    const n = entries.length;
    if (!n) return;
    const dur = isFinite(duration) && duration > 0 ? duration : 0;
    const anchors = [{ i: -1, t: 0 }];
    entries.forEach((e, i) => { if (e.t != null) anchors.push({ i, t: e.t }); });
    anchors.push({ i: n, t: dur });
    for (let a = 0; a < anchors.length - 1; a++) {
      const lo = anchors[a], hi = anchors[a + 1];
      const from = lo.i + 1, to = hi.i - 1;
      if (to < from) continue;
      const span = Math.max(0, hi.t - lo.t);
      let total = 0; const weights = [];
      for (let i = from; i <= to; i++) { const w = (entries[i].el.dataset.w || '').length + 1; weights.push(w); total += w; }
      let acc = 0;
      for (let i = from; i <= to; i++) {
        const w = weights[i - from];
        entries[i].t = lo.t + span * acc / total;
        entries[i].d = span * w / total;
        acc += w;
      }
    }
    for (let i = 0; i < n; i++) {
      if (entries[i].d == null) {
        const nextT = i + 1 < n ? entries[i + 1].t : dur;
        entries[i].d = Math.max(0.05, (nextT || entries[i].t) - entries[i].t);
      }
    }
  }

  /* 系统语音兜底（离线或无本地代理时）；逐词高亮为 best-effort（依赖 onboundary） */
  function speakSystem(text, p, wOff) {
    return new Promise(resolve => {
      if (!('speechSynthesis' in window) || !text) { resolve(); return; }
      const u = new SpeechSynthesisUtterance(text);
      u.lang = TTS.voice().startsWith('en-GB') ? 'en-GB' : 'en-US';
      u.rate = normRate($('opt-rate').value);
      const want = u.lang;
      const vs = speechSynthesis.getVoices();
      const v = vs.find(x => x.lang.replace('_', '-') === want) || vs.find(x => x.lang.replace('_', '-').startsWith('en'));
      if (v) u.voice = v;
      const all = p ? Array.from(p.querySelectorAll('.word')) : [];
      const starts = [];
      if (p) { const re = /[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*/g; let m; while ((m = re.exec(text))) starts.push(m.index); }
      u.onboundary = e => {
        if (e.name !== 'word' || !p || playState !== 'playing') return;
        let ord = -1;
        for (let i = 0; i < starts.length; i++) { if (starts[i] <= e.charIndex) ord = i; else break; }
        if (ord >= 0 && wOff + ord < all.length) setSpeaking(all[wOff + ord]);
      };
      let done = false;
      const fin = () => {
        if (done) return;
        if (playState === 'paused') { setTimeout(fin, 250); return; }
        done = true; clearTimeout(guard); clearSpeaking(); resolve();
      };
      u.onend = fin;
      u.onerror = fin;
      // 兜底：语音事件丢失时按文本长度限时推进，避免卡住
      const guard = setTimeout(fin, Math.max(6000, text.length * 150));
      speechSynthesis.speak(u);
    });
  }

  /* 播放 /tts 返回的高清音频；支持暂停 / 继续 / 取消，并按词时间轴逐词高亮 */
  function playAudioUrl(res, token, p, wOff, wc) {
    return new Promise(resolve => {
      const a = new Audio(res.url);
      playAudio = a;
      a.playbackRate = normRate($('opt-rate').value);
      let done = false, started = false;
      let entries = null, idx = -1, raf = 0;
      function tick() {
        if (done) return;
        if (token !== playToken) { fin(); return; }
        if (!entries && isFinite(a.duration) && a.duration > 0) entries = buildWordEntries(p, res.words, a.duration, wOff, wc);
        if (entries && entries.length) {
          const t = a.currentTime;
          while (idx + 1 < entries.length && entries[idx + 1].t <= t) idx++;
          if (idx >= 0) setSpeaking(entries[idx].el);
        }
        raf = requestAnimationFrame(tick);
      }
      function fin() {
        if (done) return;
        done = true;
        clearInterval(guard);
        cancelAnimationFrame(raf);
        clearSpeaking();
        if (playAudio === a) playAudio = null;
        resolve();
      }
      const guard = setInterval(() => {
        if (token !== playToken) { try { a.pause(); } catch (e) {} fin(); return; }
        if (!started && playState === 'playing') { started = true; a.play().catch(fin); }
      }, 100);
      a.onended = fin;
      a.onerror = fin;
      if (playState === 'playing') { started = true; a.play().catch(fin); }
      raf = requestAnimationFrame(tick);
    });
  }

  async function speakChunk(text, token, p, wOff, wc) {
    if (!text) return;
    const res = await TTS.audio(text);
    if (token !== playToken) return;
    if (res) await playAudioUrl(res, token, p, wOff, wc);
    else await speakSystem(text, p, wOff);
  }

  /* 长段落按句子边界切成 ≤limit 字符的块，每块整段合成，保证语调连贯 */
  function splitChunks(text, limit) {
    const sentences = text.match(/[^.!?]+[.!?]*/g) || [text];
    const chunks = [];
    let cur = '';
    for (const s of sentences) {
      if (s.length > limit) {
        if (cur.trim()) { chunks.push(cur.trim()); cur = ''; }
        for (let i = 0; i < s.length; i += limit) chunks.push(s.slice(i, i + limit).trim());
        continue;
      }
      if (cur && (cur + s).length > limit) { chunks.push(cur.trim()); cur = ''; }
      cur += s;
    }
    if (cur.trim()) chunks.push(cur.trim());
    return chunks.filter(Boolean);
  }

  function paraText(p) { return (p.dataset.src || p.textContent).replace(/\s+/g, ' ').trim(); }

  function scrollParaIntoView(p) {
    const scroller = $('reader-scroll');
    const r = p.getBoundingClientRect(), sr = scroller.getBoundingClientRect();
    const rel = r.top - sr.top;
    if (rel > scroller.clientHeight * 0.4 || rel < 0) {
      scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + rel - 60), behavior: 'smooth' });
    }
  }

  async function startPlayback() {
    const token = ++playToken;
    playState = 'playing';
    updatePlayBtn();
    const paras = Array.from($('reader-text').querySelectorAll('.para'));
    let startIdx = 0;
    const cur = steps[si];
    if (cur && cur.el) {
      const p = cur.el.closest('.para');
      const i = paras.indexOf(p);
      if (i >= 0) startIdx = i;
    }
    for (let i = startIdx; i < paras.length; i++) {
      if (token !== playToken) return;
      const p = paras[i];
      p.classList.add('playing');
      scrollParaIntoView(p);
      const chunks = splitChunks(paraText(p), 1500);
      // 预取下一段首块，减少段间等待
      if (i + 1 < paras.length) TTS.prefetch(splitChunks(paraText(paras[i + 1]), 1500)[0]);
      let wOff = 0;
      for (const c of chunks) {
        if (token !== playToken) { p.classList.remove('playing'); return; }
        const wc = countWords(c);
        await speakChunk(c, token, p, wOff, wc);
        wOff += wc;
      }
      p.classList.remove('playing');
    }
    if (token === playToken) { playState = 'idle'; updatePlayBtn(); }
  }

  function togglePlayback() {
    if (!active) return;
    if (playState === 'idle') { startPlayback(); return; }
    if (playState === 'playing') {
      playState = 'paused';
      if (playAudio) { try { playAudio.pause(); } catch (e) {} }
      try { speechSynthesis.pause(); } catch (e) {}
      updatePlayBtn();
    } else {
      playState = 'playing';
      if (playAudio) { try { playAudio.play().catch(() => {}); } catch (e) {} }
      try { speechSynthesis.resume(); } catch (e) {}
      updatePlayBtn();
    }
  }

  function stopPlayback() {
    playToken++;
    playState = 'idle';
    if (playAudio) { try { playAudio.pause(); } catch (e) {} playAudio = null; }
    try { speechSynthesis.cancel(); } catch (e) {}
    clearSpeaking();
    document.querySelectorAll('#reader-text .para.playing').forEach(p => p.classList.remove('playing'));
    updatePlayBtn();
  }

  /* ---------- 统计 ---------- */
  function elapsedSec() { return startTime ? (Date.now() - startTime) / 1000 : 0; }
  function fmtTime(sec) {
    sec = Math.floor(sec);
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }
  function updateStats() {
    const pct = totalWords ? wordsDone / totalWords * 100 : 0;
    $('progress-bar').style.width = pct + '%';
    $('stat-progress').textContent = Math.floor(pct) + '%';
    $('stat-words').textContent = wordsDone + '/' + totalWords;
    const min = elapsedSec() / 60;
    $('stat-wpm').textContent = min > 0.02 ? Math.round(correct / 5 / min) : 0;
    const acc = correct + errors > 0 ? correct / (correct + errors) * 100 : 100;
    $('stat-acc').textContent = acc.toFixed(acc < 99.95 ? 1 : 0) + '%';
    const errEl = $('stat-errors');
    errEl.textContent = errors;
    errEl.classList.toggle('hot', errors > 0);
    $('stat-time').textContent = fmtTime(elapsedSec());
  }

  /* ---------- 进度保存 ---------- */
  function progressKey() { return book.id + ':' + chapter.id + ':' + mode; }
  function saveProgress(isFinished) {
    if (!book || !chapter) return;
    Store.put('progress', {
      key: progressKey(), bookId: book.id, chapterId: chapter.id, mode,
      pct: totalWords ? wordsDone / totalWords * 100 : 0,
      wordsDone, totalWords, errors, correct, hintsUsed,
      elapsed: elapsedSec(), finished: !!isFinished, updatedAt: Date.now()
    }).catch(() => {});
  }

  /* ---------- 完成 ---------- */
  function finish() {
    finished = true;
    clearInterval(timerId); timerId = null;
    stopPlayback();
    if (cursorEl) cursorEl.classList.remove('cursor');
    saveProgress(true);
    updateStats();
    const min = elapsedSec() / 60;
    const acc = correct + errors > 0 ? (correct / (correct + errors) * 100).toFixed(1) : '100';
    $('finish-title').textContent = mode === 'recite' ? '🎉 背诵完成！' : mode === 'dictate' ? '🎉 听写完成！' : '🎉 本章学习完成！';
    $('finish-stats').innerHTML = `
      <div class="fs"><b>${fmtTime(elapsedSec())}</b><label>用时</label></div>
      <div class="fs"><b>${min > 0 ? Math.round(correct / 5 / min) : 0}</b><label>词/分</label></div>
      <div class="fs"><b>${acc}%</b><label>正确率</label></div>
      <div class="fs"><b>${errors}${mode !== 'learn' ? ' / ' + hintsUsed : ''}</b><label>错误${mode !== 'learn' ? ' / 提示' : ''}</label></div>`;
    const idx = book.chapters.findIndex(c => c.id === chapter.id);
    const next = idx >= 0 && idx < book.chapters.length - 1 ? book.chapters[idx + 1] : null;
    $('finish-next').textContent = next ? '下一章：' + next.title : '已是本书最后一章';
    $('btn-next-chapter').classList.toggle('hidden', !next);
    $('finish-overlay').classList.remove('hidden');
  }

  /* ---------- 双语对照 ---------- */
  async function applyBilingual() {
    const container = $('reader-text');
    container.querySelectorAll('.para-zh').forEach(e => e.remove());
    if (!bilingual) return;
    const token = ++bilingualToken;
    const paras = Array.from(container.querySelectorAll('.para'));
    const zhEls = paras.map(p => {
      const d = document.createElement('div');
      d.className = 'para-zh';
      d.textContent = '翻译中…';
      p.after(d);
      return d;
    });
    for (let i = 0; i < paras.length; i += 3) {
      if (token !== bilingualToken) return;
      await Promise.all(paras.slice(i, i + 3).map(async (p, j) => {
        const el = zhEls[i + j];
        try {
          const t = await Translate.zh(p.dataset.src || p.textContent);
          if (token === bilingualToken) el.textContent = t;
        } catch (e) {
          if (token === bilingualToken) {
            el.textContent = '（翻译暂不可用：首次需联网，成功后自动缓存供离线使用）';
            el.classList.add('fail');
          }
        }
      }));
    }
  }

  function toggleBilingual() {
    bilingual = !bilingual;
    $('btn-bilingual').classList.toggle('active', bilingual);
    localStorage.setItem('enlearn-bilingual', bilingual ? '1' : '0');
    applyBilingual();
  }

  /* ---------- 选中句子翻译 ---------- */
  function bindSelection() {
    document.addEventListener('mouseup', e => {
      if (!active) return;
      setTimeout(() => {
        const sel = window.getSelection();
        const str = sel ? sel.toString().replace(/\s+/g, ' ').trim() : '';
        const btn = $('sel-trans-btn');
        if (str.length > 1 && /[A-Za-z]/.test(str) && sel.anchorNode && $('reader-text').contains(sel.anchorNode)) {
          selText = str;
          const r = sel.getRangeAt(0).getBoundingClientRect();
          btn.style.left = Math.min(window.innerWidth - 100, Math.max(6, r.right - 50)) + 'px';
          btn.style.top = Math.max(6, r.bottom + 6) + 'px';
          btn.classList.remove('hidden');
        } else if (!(e.target.closest && e.target.closest('#sel-trans-btn'))) {
          btn.classList.add('hidden');
        }
      }, 0);
    });
    $('sel-trans-btn').addEventListener('click', () => {
      $('sel-trans-btn').classList.add('hidden');
      openTransPanel(selText);
    });
    $('trans-close').addEventListener('click', () => $('trans-panel').classList.add('hidden'));
  }

  async function openTransPanel(text) {
    $('trans-src').textContent = text;
    $('trans-zh').textContent = '翻译中…';
    $('trans-panel').classList.remove('hidden');
    try {
      $('trans-zh').textContent = await Translate.zh(text);
    } catch (e) {
      $('trans-zh').textContent = '翻译失败：' + e.message + '。查词可离线使用，整句翻译首次需联网。';
    }
  }

  /* ---------- 打开 / 重置 / 退出 ---------- */
  function resetState() {
    si = 0; ci = 0; errors = 0; correct = 0; hintsUsed = 0;
    finished = false; startTime = null;
    clearInterval(timerId); timerId = null;
    cursorEl = null;
    stopPlayback();
    $('finish-overlay').classList.add('hidden');
    $('key-hint').classList.add('hidden');
    $('sel-trans-btn').classList.add('hidden');
    $('trans-panel').classList.add('hidden');
    $('start-hint').classList.remove('hidden');
    build();
    enterCurrent();
    $('reader-scroll').scrollTop = 0;
    updateStats();
  }

  function open(b, ch, m) {
    if (active) exit();
    book = b; chapter = ch; mode = m || 'learn';
    ignoreCase = $('opt-case').checked;
    $('reader-title').textContent = b.title + ' · ' + ch.title;
    syncModeUI();
    resetState();
    active = true;
    document.addEventListener('keydown', onKey);
    App.showView('reader');
  }

  function restart() { resetState(); }

  function syncModeUI() {
    $('mode-learn').classList.toggle('active', mode === 'learn');
    $('mode-recite').classList.toggle('active', mode === 'recite');
    $('mode-dictate').classList.toggle('active', mode === 'dictate');
    $('btn-hint').classList.toggle('hidden', mode === 'learn');
    $('btn-replay').classList.toggle('hidden', mode !== 'dictate');
    $('start-hint').textContent = mode === 'recite'
      ? '背诵模式：单词已隐藏为 _ · 凭记忆输入，单词间手动按空格 · 打错会提示正确字母'
      : mode === 'dictate'
        ? '听写模式：自动播放当前单词发音 · 凭听力输入 · 🔊 重听可重复播放 · 单词间手动按空格'
        : '直接开始打字 · 单词之间手动按空格 · 打错标红提示 · 悬停查词，选中句子可翻译';
  }

  function setMode(m) {
    if (m === mode) return;
    saveProgress(false);
    mode = m;
    syncModeUI();
    resetState();
  }

  function exit() {
    if (!active) return;
    saveProgress(finished);
    active = false;
    stopPlayback();
    document.removeEventListener('keydown', onKey);
    clearInterval(timerId); timerId = null;
    hideTooltip();
    $('sel-trans-btn').classList.add('hidden');
    $('trans-panel').classList.add('hidden');
  }

  function nextChapter() {
    const idx = book.chapters.findIndex(c => c.id === chapter.id);
    if (idx >= 0 && idx < book.chapters.length - 1) {
      open(book, book.chapters[idx + 1], mode);
    }
  }

  /* ---------- 悬停查词 ---------- */
  function hideTooltip() {
    clearTimeout(tooltipTimer);
    $('tooltip').classList.add('hidden');
    tooltipEntry = null; tooltipWord = null;
  }

  async function showTooltip(wordEl) {
    const word = wordEl.dataset.w;
    const st = steps[+wordEl.dataset.i];
    if (mode !== 'learn' && st && !st.done) return;
    const tip = $('tooltip');
    tooltipWord = word;
    tip.innerHTML = '<div class="tt-loading">查询中…</div>';
    positionTooltip(wordEl);
    tip.classList.remove('hidden');
    const entry = await Dict.lookup(word);
    if (tooltipWord !== word) return;
    tooltipEntry = entry;
    tip.innerHTML = Dict.renderEntry(entry, word);
    Words.syncCollectButtons();
    positionTooltip(wordEl);
  }

  function positionTooltip(wordEl) {
    const tip = $('tooltip');
    const r = wordEl.getBoundingClientRect();
    const tw = 360, th = Math.min(tip.offsetHeight || 200, 420);
    let left = r.left + r.width / 2 - tw / 2;
    left = Math.max(8, Math.min(window.innerWidth - tw - 8, left));
    let top = r.bottom + 8;
    if (top + th > window.innerHeight - 8) top = Math.max(8, r.top - th - 8);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function bindHover() {
    const text = $('reader-text');
    const tip = $('tooltip');
    text.addEventListener('mouseover', e => {
      const w = e.target.closest('.word');
      if (!w) return;
      clearTimeout(tooltipTimer);
      tooltipTimer = setTimeout(() => showTooltip(w), 200);
    });
    text.addEventListener('mouseout', e => {
      const w = e.target.closest('.word');
      if (!w) return;
      clearTimeout(tooltipTimer);
      tooltipTimer = setTimeout(() => {
        if (!tip.matches(':hover')) hideTooltip();
      }, 250);
    });
    tip.addEventListener('mouseenter', () => clearTimeout(tooltipTimer));
    tip.addEventListener('mouseleave', () => hideTooltip());
    tip.addEventListener('click', e => {
      const btn = e.target.closest('button[data-audio]');
      if (btn) Dict.play(btn.dataset.audio, +btn.dataset.type, tooltipEntry);
    });
    text.addEventListener('click', e => {
      const w = e.target.closest('.word');
      if (!w) return;
      const st = steps[+w.dataset.i];
      if (mode !== 'learn' && st && !st.done) return;
      Dict.play(w.dataset.w, 2);
    });
  }

  /* ---------- 初始化 ---------- */
  function init() {
    bindHover();
    bindSelection();
    $('btn-restart').addEventListener('click', restart);
    $('btn-hint').addEventListener('click', showHint);
    $('btn-bilingual').addEventListener('click', toggleBilingual);
    $('mode-learn').addEventListener('click', () => setMode('learn'));
    $('mode-recite').addEventListener('click', () => setMode('recite'));
    $('mode-dictate').addEventListener('click', () => setMode('dictate'));
    $('btn-play').addEventListener('click', togglePlayback);
    $('btn-speed').addEventListener('click', cycleSpeed);
    $('btn-replay').addEventListener('click', replayWord);
    applyRate(localStorage.getItem('enlearn-rate') || 1, false);
    const savedVoice = localStorage.getItem('enlearn-voice');
    const voiceMap = { 'en-US': 'en-US-AriaNeural', 'en-GB': 'en-GB-SoniaNeural' };
    if (savedVoice) $('opt-voice').value = voiceMap[savedVoice] || savedVoice;
    $('opt-rate').addEventListener('change', e => applyRate(e.target.value, true));
    $('opt-voice').addEventListener('change', e => localStorage.setItem('enlearn-voice', e.target.value));
    $('opt-case').addEventListener('change', e => {
      ignoreCase = e.target.checked;
      localStorage.setItem('enlearn-ignore-case', ignoreCase ? '1' : '0');
    });
    const savedCase = localStorage.getItem('enlearn-ignore-case');
    if (savedCase === '0') { $('opt-case').checked = false; ignoreCase = false; }
    bilingual = localStorage.getItem('enlearn-bilingual') === '1';
    $('btn-bilingual').classList.toggle('active', bilingual);
    $('btn-back-chapters').addEventListener('click', () => {
      exit();
      Books.openBook(book.id);
    });
    $('btn-again').addEventListener('click', restart);
    $('btn-next-chapter').addEventListener('click', nextChapter);
    $('btn-finish-back').addEventListener('click', () => {
      exit();
      Books.openBook(book.id);
    });
    const savedFont = parseInt(localStorage.getItem('enlearn-font'));
    if (savedFont >= 16 && savedFont <= 34) document.documentElement.style.setProperty('--reader-font', savedFont + 'px');
    syncFontVal();
    $('btn-font-inc').addEventListener('click', () => changeFont(2));
    $('btn-font-dec').addEventListener('click', () => changeFont(-2));
    // Esc：先关弹层/翻译面板，否则返回章节列表
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || !active) return;
      if (!$('display-pop').classList.contains('hidden')) { $('display-pop').classList.add('hidden'); return; }
      if (!$('trans-panel').classList.contains('hidden')) { $('trans-panel').classList.add('hidden'); return; }
      exit();
      Books.openBook(book.id);
    });
    window.addEventListener('resize', hideTooltip);
    $('reader-scroll').addEventListener('scroll', () => {
      hideTooltip();
      $('sel-trans-btn').classList.add('hidden');
    }, { passive: true });
  }

  function changeFont(d) {
    const cur = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--reader-font')) || 22;
    const next = Math.max(16, Math.min(34, cur + d));
    document.documentElement.style.setProperty('--reader-font', next + 'px');
    localStorage.setItem('enlearn-font', next);
    syncFontVal();
  }

  function syncFontVal() {
    const cur = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--reader-font')) || 22;
    $('font-val').textContent = cur;
  }

  return { init, open, exit, restart };
})();
