/* 电子书模块：TXT/EPUB 导入、自动分章、书架与章节列表 */
const Books = (() => {

  const WORD_RE = /[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*/g;
  function countWords(text) { return (text.match(WORD_RE) || []).length; }

  function uid(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  async function readTextFile(file) {
    const buf = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) {
      try { return new TextDecoder('gbk').decode(buf); }
      catch (e2) { return new TextDecoder('utf-8').decode(buf); }
    }
  }

  /* ---------- TXT 分章 ---------- */
  function splitTxtChapters(text) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const headingRe = /^\s*(?:chapter\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b.*|part\s+(?:\d+|[ivxlcdm]+)\b.*|prologue|epilogue|preface|introduction|第\s*[0-9一二三四五六七八九十百千零两]+\s*[章节回卷部篇].*|序章|序言|楔子|尾声|后记)\s*$/i;
    const heads = [];
    lines.forEach((l, i) => {
      const t = l.trim();
      if (t && t.length < 80 && headingRe.test(t)) heads.push(i);
    });
    const chapters = [];
    if (heads.length >= 2) {
      const pre = lines.slice(0, heads[0]).join('\n').trim();
      if (countWords(pre) > 120) chapters.push({ title: '前言', text: pre });
      for (let k = 0; k < heads.length; k++) {
        const end = k + 1 < heads.length ? heads[k + 1] : lines.length;
        const title = lines[heads[k]].trim();
        const body = lines.slice(heads[k] + 1, end).join('\n').trim();
        if (countWords(body) > 0) chapters.push({ title, text: body });
      }
    } else {
      const paras = text.split(/\n+/).map(p => p.trim()).filter(Boolean);
      const total = countWords(text);
      if (total <= 3200) {
        chapters.push({ title: '全文', text: paras.join('\n\n') });
      } else {
        let buf = [], wc = 0, n = 0;
        for (const p of paras) {
          buf.push(p); wc += countWords(p);
          if (wc >= 2200) {
            n++; chapters.push({ title: '第 ' + n + ' 部分', text: buf.join('\n\n') });
            buf = []; wc = 0;
          }
        }
        if (buf.length) { n++; chapters.push({ title: '第 ' + n + ' 部分', text: buf.join('\n\n') }); }
      }
    }
    return chapters;
  }

  /* ---------- EPUB 解析 ---------- */
  function xmlEls(doc, name) { return Array.from(doc.getElementsByTagNameNS('*', name)); }

  function resolveHref(baseDir, href) {
    href = decodeURIComponent(href.split('#')[0]);
    if (href.startsWith('/')) return href.slice(1);
    const parts = (baseDir + href).split('/');
    const out = [];
    for (const p of parts) {
      if (p === '.' || p === '') continue;
      if (p === '..') out.pop();
      else out.push(p);
    }
    return out.join('/');
  }

  function extractXhtmlText(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,rt,rp').forEach(e => e.remove());
    const body = doc.body;
    if (!body) return { text: '', heading: '' };
    let blocks = Array.from(body.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,figcaption,dt,dd'));
    blocks = blocks.filter(b => !b.querySelector('p,div,h1,h2,h3,h4,h5,h6,li,blockquote,pre'));
    let parts = [];
    if (blocks.length) {
      for (const b of blocks) {
        const t = b.textContent.replace(/\s+/g, ' ').trim();
        if (t && t !== parts[parts.length - 1]) parts.push(t);
      }
    } else {
      parts = body.textContent.split(/\n{2,}/).map(x => x.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
    }
    const h = body.querySelector('h1,h2,h3');
    return { text: parts.join('\n\n'), heading: h ? h.textContent.replace(/\s+/g, ' ').trim() : '' };
  }

  async function parseEpub(file) {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const containerFile = zip.file('META-INF/container.xml');
    if (!containerFile) throw new Error('不是有效的 EPUB 文件');
    const container = new DOMParser().parseFromString(await containerFile.async('text'), 'application/xml');
    const rootfile = xmlEls(container, 'rootfile')[0];
    const opfPath = rootfile.getAttribute('full-path');
    const opfFile = zip.file(opfPath);
    if (!opfFile) throw new Error('EPUB 缺少 OPF 文件');
    const opf = new DOMParser().parseFromString(await opfFile.async('text'), 'application/xml');
    const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';

    const titleEl = xmlEls(opf, 'title')[0];
    const creatorEl = xmlEls(opf, 'creator')[0];
    const title = titleEl ? titleEl.textContent.trim() : file.name.replace(/\.epub$/i, '');
    const author = creatorEl ? creatorEl.textContent.trim() : '';

    const manifest = {};
    let navItem = null, ncxItem = null;
    for (const item of xmlEls(opf, 'item')) {
      const id = item.getAttribute('id');
      const rec = {
        href: resolveHref(baseDir, item.getAttribute('href') || ''),
        type: item.getAttribute('media-type') || '',
        props: item.getAttribute('properties') || ''
      };
      manifest[id] = rec;
      if (rec.props.split(/\s+/).includes('nav')) navItem = rec;
      if (rec.type === 'application/x-dtbncx+xml') ncxItem = rec;
    }

    // 目录标题映射
    const titleMap = {};
    try {
      if (navItem && zip.file(navItem.href)) {
        const navDoc = new DOMParser().parseFromString(await zip.file(navItem.href).async('text'), 'text/html');
        const nav = navDoc.querySelector('nav') || navDoc;
        nav.querySelectorAll('a[href]').forEach(a => {
          const href = resolveHref(baseDir, a.getAttribute('href'));
          const t = a.textContent.replace(/\s+/g, ' ').trim();
          if (t && !titleMap[href]) titleMap[href] = t;
        });
      } else if (ncxItem && zip.file(ncxItem.href)) {
        const ncxDir = ncxItem.href.includes('/') ? ncxItem.href.slice(0, ncxItem.href.lastIndexOf('/') + 1) : '';
        const ncx = new DOMParser().parseFromString(await zip.file(ncxItem.href).async('text'), 'application/xml');
        for (const np of xmlEls(ncx, 'navPoint')) {
          const label = xmlEls(np, 'text')[0];
          const content = xmlEls(np, 'content')[0];
          if (label && content) {
            const src = resolveHref(ncxDir, content.getAttribute('src') || '');
            const t = label.textContent.replace(/\s+/g, ' ').trim();
            if (t && !titleMap[src]) titleMap[src] = t;
          }
        }
      }
    } catch (e) { /* 目录解析失败不影响正文 */ }

    const chapters = [];
    const spine = xmlEls(opf, 'itemref');
    let n = 0;
    for (const ref of spine) {
      const item = manifest[ref.getAttribute('idref')];
      if (!item || !/html|xml/.test(item.type)) continue;
      const f = zip.file(item.href);
      if (!f) continue;
      let extracted;
      try { extracted = extractXhtmlText(await f.async('text')); }
      catch (e) { continue; }
      if (countWords(extracted.text) < 15) continue;
      n++;
      const chTitle = titleMap[item.href] || extracted.heading || '第 ' + n + ' 节';
      chapters.push({ title: chTitle.slice(0, 120), text: extracted.text });
    }
    if (!chapters.length) throw new Error('EPUB 中没有解析到正文内容');
    return { title, author, chapters };
  }

  /* ---------- 导入 ---------- */
  async function importFiles(files, meta) {
    const results = [];
    for (const file of files) {
      const name = file.name.toLowerCase();
      try {
        let parsed;
        if (name.endsWith('.epub')) {
          parsed = await parseEpub(file);
        } else if (name.endsWith('.txt')) {
          const text = await readTextFile(file);
          if (countWords(text) < 5) throw new Error('文件中几乎没有英文内容');
          parsed = {
            title: file.name.replace(/\.txt$/i, ''),
            author: '',
            chapters: splitTxtChapters(text)
          };
        } else {
          App.toast('不支持的格式：' + file.name + '（仅支持 .txt / .epub）', 'error');
          continue;
        }
        const book = {
          id: uid('b'),
          title: parsed.title || file.name,
          author: parsed.author || '',
          format: name.endsWith('.epub') ? 'epub' : 'txt',
          addedAt: Date.now(),
          ...(meta || {}),
          chapters: parsed.chapters.map((c, i) => ({
            id: 'c' + (i + 1), title: c.title, text: c.text, words: countWords(c.text)
          }))
        };
        await Store.put('books', book);
        results.push(book);
        App.toast('已导入《' + book.title + '》，共 ' + book.chapters.length + ' 章', 'success');
      } catch (e) {
        App.toast('导入失败：' + file.name + ' — ' + e.message, 'error');
      }
    }
    return results;
  }

  async function seedSample() {
    const seeded = await Store.get('meta', 'sampleSeeded');
    if (seeded) return;
    const count = await Store.count('books');
    if (count === 0 && window.SAMPLE_BOOK) {
      const s = window.SAMPLE_BOOK;
      await Store.put('books', {
        id: 'b-sample', title: s.title, author: s.author, format: 'txt',
        addedAt: Date.now(), sample: true,
        chapters: s.chapters.map((c, i) => ({ id: 'c' + (i + 1), title: c.title, text: c.text, words: countWords(c.text) }))
      });
    }
    await Store.put('meta', { key: 'sampleSeeded', value: true });
  }

  /* ---------- 书架 UI ---------- */
  const COVERS = [
    'linear-gradient(135deg,#3b5bdb,#7048e8)', 'linear-gradient(135deg,#0ca678,#1098ad)',
    'linear-gradient(135deg,#e8590c,#d6336c)', 'linear-gradient(135deg,#5f3dc4,#c2255c)',
    'linear-gradient(135deg,#1971c2,#0c8599)', 'linear-gradient(135deg,#2f9e44,#66a80f)',
    'linear-gradient(135deg,#9c36b5,#6741d9)', 'linear-gradient(135deg,#c92a2a,#e8590c)'
  ];
  function coverOf(title) {
    let h = 0;
    for (const c of title) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return COVERS[h % COVERS.length];
  }

  async function renderLibrary(filter) {
    const kw = (filter || '').toLowerCase();
    const all = (await Store.getAll('books')).sort((a, b) => b.addedAt - a.addedAt);
    const books = kw ? all.filter(b => (b.title + ' ' + (b.author || '')).toLowerCase().includes(kw)) : all;
    const progress = await Store.getAll('progress');
    const grid = document.getElementById('book-grid');
    const empty = document.getElementById('library-empty');
    grid.innerHTML = '';
    grid.classList.toggle('managing', manageMode);
    empty.classList.toggle('hidden', books.length > 0);
    for (const book of books) {
      const done = new Set(progress.filter(p => p.bookId === book.id && p.finished).map(p => p.chapterId)).size;
      const pct = book.chapters.length ? Math.round(done / book.chapters.length * 100) : 0;
      const card = document.createElement('div');
      card.className = 'book-card';
      card.dataset.id = book.id;
      if (manageMode && selected.has(book.id)) card.classList.add('selected');
      card.innerHTML = `
        <div class="book-cover" style="background:${coverOf(book.title)}">
          <div class="cover-spine"></div>
          <div class="cover-title">${Dict.esc(book.title)}</div>
          <div class="cover-author">${Dict.esc(book.author || '未知作者')}</div>
          <div class="card-check">✓</div>
          <button class="card-del" title="删除此书">🗑</button>
        </div>
        <div class="book-info">
          <div class="book-meta">
            <span class="chip">${book.format === 'epub' ? 'EPUB' : 'TXT'}</span>
            <span>${book.chapters.length} 章 · ${pct}% 完成</span>
          </div>
          <div class="book-progress"><div style="width:${pct}%"></div></div>
        </div>`;
      card.querySelector('.card-del').addEventListener('click', e => { e.stopPropagation(); deleteBooks([book.id]); });
      card.addEventListener('click', () => {
        if (manageMode) toggleSelect(book.id, card);
        else openBook(book.id);
      });
      grid.appendChild(card);
    }
    if (kw) document.getElementById('continue-card').classList.add('hidden');
    else await renderContinue(progress);
  }

  /* 继续学习卡片：最近一次未完成的学习 */
  async function renderContinue(progress) {
    const card = document.getElementById('continue-card');
    const last = progress.filter(p => !p.finished && p.pct > 0).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!last) { card.classList.add('hidden'); return; }
    const book = await Store.get('books', last.bookId);
    const ch = book && book.chapters.find(c => c.id === last.chapterId);
    if (!book || !ch) { card.classList.add('hidden'); return; }
    document.getElementById('cc-title').textContent = book.title + ' · ' + ch.title;
    document.getElementById('cc-sub').textContent =
      (last.mode === 'recite' ? '背诵' : last.mode === 'dictate' ? '听写' : '学习') + '到 ' + Math.round(last.pct) + '% · ' + (last.wordsDone || 0) + '/' + (last.totalWords || 0) + ' 词';
    card.classList.remove('hidden');
    document.getElementById('cc-go').onclick = () => Reader.open(book, ch, last.mode);
  }

  /* ---------- 书架管理（多选批量删除 / 单本快捷删除） ---------- */
  let manageMode = false;
  const selected = new Set();

  function isManaging() { return manageMode; }

  function syncManageBar() {
    document.getElementById('manage-count').textContent = '已选 ' + selected.size + ' 本';
    const del = document.getElementById('btn-manage-delete');
    del.disabled = selected.size === 0;
    del.textContent = selected.size ? '删除所选（' + selected.size + '）' : '删除所选';
  }

  function setManageMode(on) {
    manageMode = on;
    if (!on) selected.clear();
    document.getElementById('manage-bar').classList.toggle('hidden', !on);
    const btn = document.getElementById('btn-manage-books');
    btn.textContent = on ? '退出管理' : '管理';
    btn.classList.toggle('active', on);
    renderLibrary(document.getElementById('book-search').value);
    syncManageBar();
  }

  function toggleSelect(id, card) {
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    if (card) card.classList.toggle('selected', selected.has(id));
    syncManageBar();
  }

  function selectAll() {
    const cards = Array.from(document.querySelectorAll('#book-grid .book-card'));
    const allSelected = cards.length > 0 && cards.every(c => selected.has(c.dataset.id));
    if (allSelected) selected.clear(); else cards.forEach(c => selected.add(c.dataset.id));
    cards.forEach(c => c.classList.toggle('selected', selected.has(c.dataset.id)));
    document.getElementById('btn-manage-all').textContent = allSelected ? '全选' : '取消全选';
    syncManageBar();
  }

  async function removeBooksData(ids) {
    const idSet = new Set(ids);
    const progress = await Store.getAll('progress');
    for (const p of progress.filter(p => idSet.has(p.bookId))) await Store.del('progress', p.key);
    for (const id of ids) await Store.del('books', id);
  }

  async function deleteBooks(ids) {
    if (!ids.length) return;
    const all = await Store.getAll('books');
    const targets = all.filter(b => ids.includes(b.id));
    if (!targets.length) return;
    const names = targets.map(b => '《' + b.title + '》').join('、');
    const ok = await App.confirm('删除 ' + targets.length + ' 本书？', names + ' 及其学习进度将被移除，此操作不可恢复。');
    if (!ok) return;
    await removeBooksData(targets.map(b => b.id));
    for (const id of targets.map(b => b.id)) selected.delete(id);
    if (currentBook && targets.some(b => b.id === currentBook.id)) currentBook = null;
    App.toast('已删除 ' + targets.length + ' 本书', 'success');
    await renderLibrary(document.getElementById('book-search').value);
    syncManageBar();
  }

  async function deleteSelected() { await deleteBooks(Array.from(selected)); }

  /* ---------- 章节列表 UI ---------- */
  let currentBook = null;

  async function openBook(bookId) {
    const book = await Store.get('books', bookId);
    if (!book) return;
    currentBook = book;
    document.getElementById('chapters-title').textContent = book.title;
    const totalWords = book.chapters.reduce((s, c) => s + (c.words || 0), 0);
    document.getElementById('chapters-meta').textContent =
      (book.author ? book.author + ' · ' : '') + book.chapters.length + ' 章 · 约 ' + totalWords.toLocaleString() + ' 词';
    const progress = await Store.getAll('progress');
    const list = document.getElementById('chapter-list');
    list.innerHTML = '';
    book.chapters.forEach((ch, i) => {
      const ps = progress.filter(p => p.bookId === book.id && p.chapterId === ch.id);
      const best = ps.slice().sort((a, b) => (b.pct || 0) - (a.pct || 0))[0];
      const learnDone = ps.some(p => p.mode === 'learn' && p.finished);
      const reciteDone = ps.some(p => p.mode === 'recite' && p.finished);
      const dictateDone = ps.some(p => p.mode === 'dictate' && p.finished);
      const finished = learnDone || reciteDone || dictateDone;
      let badges = '';
      if (learnDone) badges += '<span class="badge">已学</span>';
      if (reciteDone) badges += '<span class="badge">已背</span>';
      if (dictateDone) badges += '<span class="badge">已听</span>';
      if (!finished && best && best.pct > 0) badges += '<span class="badge part">学到 ' + Math.round(best.pct) + '%</span>';
      const item = document.createElement('div');
      item.className = 'chapter-item' + (finished ? ' done' : '');
      item.innerHTML = `
        <div class="chapter-num">${finished ? '✓' : i + 1}</div>
        <div class="chapter-main">
          <div class="chapter-name">${Dict.esc(ch.title)}</div>
          <div class="chapter-track"><div style="width:${best ? Math.round(best.pct || 0) : 0}%"></div></div>
        </div>
        <div class="chapter-sub">${(ch.words || 0).toLocaleString()} 词</div>
        <div class="chapter-badges">${badges}</div>`;
      item.addEventListener('click', () => Reader.open(book, ch, 'learn'));
      list.appendChild(item);
    });
    App.showView('chapters');
  }

  async function deleteCurrentBook() {
    if (!currentBook) return;
    const ok = await App.confirm('删除《' + currentBook.title + '》？', '书籍和学习进度将被移除，此操作不可恢复。');
    if (!ok) return;
    await removeBooksData([currentBook.id]);
    App.toast('已删除《' + currentBook.title + '》', 'success');
    currentBook = null;
    await renderLibrary();
    App.showView('library');
  }

  function getCurrentBook() { return currentBook; }

  return {
    importFiles, seedSample, renderLibrary, openBook, deleteCurrentBook, getCurrentBook, countWords,
    isManaging, setManageMode, selectAll, deleteSelected, deleteBooks,
  };
})();
