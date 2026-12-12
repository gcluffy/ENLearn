/* 词典模块：ECDICT 导入、本地/在线查词、词形变化、英美发音 */
const Dict = (() => {

  const TAG_MAP = { zk: '中考', gk: '高考', cet4: '四级', cet6: '六级', ky: '考研', toefl: '托福', ielts: '雅思', gre: 'GRE' };
  const POS_MAP = { n: '名词', v: '动词', a: '形容词', ad: '副词', prep: '介词', conj: '连词', pron: '代词', art: '冠词', num: '数词', int: '感叹词', u: '不可数名词', c: '可数名词' };
  const EX_MAP = { p: '过去式', d: '过去分词', i: '现在分词', '3': '三单', s: '复数', r: '比较级', t: '最高级', '0': '原形' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function normalize(raw) {
    return String(raw || '').toLowerCase().replace(/[’‘]/g, "'").replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '').trim();
  }

  /* ---------- 词形变化 / 标签解析 ---------- */
  function parseExchange(ex) {
    if (!ex) return [];
    const out = [];
    for (const part of String(ex).split('/')) {
      const idx = part.indexOf(':');
      if (idx < 0) continue;
      const type = part.slice(0, idx), val = part.slice(idx + 1);
      if (EX_MAP[type] && val) out.push({ label: EX_MAP[type], value: val, type });
    }
    out.sort((a, b) => (a.type === '0' ? -1 : b.type === '0' ? 1 : 0));
    return out;
  }

  function parseTags(tag) {
    if (!tag) return [];
    return String(tag).split(/\s+/).filter(t => TAG_MAP[t]).map(t => TAG_MAP[t]);
  }

  function parsePos(pos) {
    if (!pos) return '';
    const parts = String(pos).split('/').map(p => {
      const [k, v] = p.split(':');
      return { name: POS_MAP[k] || k, pct: parseInt(v) || 0 };
    }).filter(p => p.name).sort((a, b) => b.pct - a.pct).slice(0, 3);
    return parts.map(p => p.name).join(' / ');
  }

  /* ---------- 查词 ---------- */
  function guessLemmas(w) {
    const set = new Set();
    if (w.endsWith('ies') && w.length > 4) set.add(w.slice(0, -3) + 'y');
    if (w.endsWith('ied') && w.length > 4) set.add(w.slice(0, -3) + 'y');
    if (w.endsWith('es') && w.length > 3) { set.add(w.slice(0, -2)); set.add(w.slice(0, -1)); }
    else if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) set.add(w.slice(0, -1));
    if (w.endsWith('ing') && w.length > 4) {
      const base = w.slice(0, -3);
      set.add(base); set.add(base + 'e');
      if (base.length > 2 && base[base.length - 1] === base[base.length - 2]) set.add(base.slice(0, -1));
    }
    if (w.endsWith('ed') && w.length > 3) {
      const base = w.slice(0, -2);
      set.add(base); set.add(base + 'e');
      if (base.length > 2 && base[base.length - 1] === base[base.length - 2]) set.add(base.slice(0, -1));
    }
    if (w.endsWith('er') && w.length > 3) {
      const b = w.slice(0, -2);
      set.add(b); set.add(b + 'e');
      if (b.length > 2 && b[b.length - 1] === b[b.length - 2]) set.add(b.slice(0, -1));
    }
    if (w.endsWith('est') && w.length > 4) { const b = w.slice(0, -3); set.add(b); set.add(b + 'e'); }
    set.delete(w);
    return [...set];
  }

  async function lookupLocal(w) {
    const hit = await Store.get('dict', w);
    if (hit) return hit;
    for (const lemma of guessLemmas(w)) {
      const base = await Store.get('dict', lemma);
      if (base) return Object.assign({}, base, { lemmaNote: w + ' → ' + base.word });
    }
    // 连字符复合词：尝试最后一个词段，如 book-shelves → shelves
    if (w.includes('-')) {
      const tail = w.split('-').pop();
      if (tail && tail !== w) {
        const hit2 = await lookupLocal(tail);
        if (hit2) return Object.assign({}, hit2, { lemmaNote: w + ' → ' + hit2.word });
      }
    }
    return null;
  }

  function mapOnline(w, data) {
    const entry = { word: w, source: 'online', examples: [] };
    const phonetics = [];
    const defs = [];
    for (const e of (Array.isArray(data) ? data : [])) {
      for (const p of (e.phonetics || [])) phonetics.push(p);
      for (const m of (e.meanings || [])) {
        const pos = m.partOfSpeech || '';
        for (const d of (m.definitions || []).slice(0, 3)) {
          defs.push((pos ? pos + '. ' : '') + d.definition);
          if (d.example && entry.examples.length < 3) entry.examples.push(d.example);
        }
      }
    }
    entry.definition = defs.slice(0, 6).join('\n');
    for (const p of phonetics) {
      if (p.text && !entry.phonetic) entry.phonetic = p.text.replace(/^\/|\/$/g, '');
      const a = p.audio || '';
      if (a.endsWith('-uk.mp3')) { entry.audioUK = a; if (p.text) entry.phoneticUK = p.text.replace(/^\/|\/$/g, ''); }
      if (a.endsWith('-us.mp3')) { entry.audioUS = a; if (p.text) entry.phoneticUS = p.text.replace(/^\/|\/$/g, ''); }
    }
    return entry;
  }

  async function lookup(raw) {
    const w = normalize(raw);
    if (!w) return null;
    const local = await lookupLocal(w);
    if (local) return local;
    const cached = await Store.get('cache', w);
    if (cached) return cached;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(w), { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) {
        const miss = { word: w, notFound: true, source: 'online' };
        Store.put('cache', miss).catch(() => {});
        return miss;
      }
      const entry = mapOnline(w, await res.json());
      Store.put('cache', entry).catch(() => {});
      return entry;
    } catch (e) {
      return null;
    }
  }

  /* ---------- MDX 样式与 HTML 净化 ---------- */
  /* 例句（在线 dictionaryapi.dev，最多 3 条；结果入 cache 供离线复用） */
  async function examples(raw) {
    const w = normalize(raw);
    if (!w) return [];
    const cached = await Store.get('excache', w);
    if (cached && cached.examples && cached.examples.length) return cached.examples.slice(0, 3);
    // 优先本地代理（有道双语例句，稳定 3 条，规避浏览器 CORS）
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const res = await fetch('/examples?word=' + encodeURIComponent(w), { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const exs = ((await res.json()).examples || []).slice(0, 3);
        if (exs.length) {
          Store.put('excache', { word: w, examples: exs, at: Date.now() }).catch(() => {});
          return exs;
        }
      }
    } catch (e) { /* 代理不可用则直连兜底 */ }
    // 兜底：直连 dictionaryapi.dev（纯静态部署）
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(w), { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return [];
      const entry = mapOnline(w, await res.json());
      const exs = (entry.examples || []).slice(0, 3).map(en => ({ en, zh: '' }));
      if (exs.length) Store.put('excache', { word: w, examples: exs, at: Date.now() }).catch(() => {});
      return exs;
    } catch (e) {
      return [];
    }
  }

  function sanitizeHtml(htmlStr) {
    // Imported MDX is untrusted content: retain formatting tags only, with no
    // attributes, styles, links or remote resources.
    const doc = new DOMParser().parseFromString(String(htmlStr), 'text/html');
    const allowed = new Set(['A', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'BR', 'HR', 'P', 'DIV', 'SPAN', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'SUB', 'SUP', 'SMALL']);
    doc.querySelectorAll('script,style,link,meta,iframe,object,embed,form,input,button,svg,math,video,audio,source,img').forEach(e => e.remove());
    for (const el of Array.from(doc.body.querySelectorAll('*'))) {
      if (!allowed.has(el.tagName)) {
        el.replaceWith(...Array.from(el.childNodes));
        continue;
      }
      for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
      if (el.tagName === 'A') {
        const replacement = doc.createElement('span');
        replacement.textContent = el.textContent;
        el.replaceWith(replacement);
      }
    }
    return doc.body.innerHTML;
  }

  /* ---------- 渲染词条卡片 ---------- */
  function renderEntry(entry, queryWord, opts) {
    if (!entry) return '<div class="tt-none">查询失败（离线且本地词典未收录）</div>';
    const w = entry.word || queryWord;
    if (entry.notFound) {
      return `<div class="tt-head"><span class="tt-word">${esc(w)}</span></div>
        <div class="tt-none">未找到该词。导入 ECDICT 离线词典可获得完整释义。</div>`;
    }
    let html = '<div class="tt-head"><span class="tt-word">' + esc(w) + '</span>';
    const uk = entry.phoneticUK || entry.phonetic;
    const us = entry.phoneticUS || entry.phonetic;
    if (uk) html += `<span class="tt-phonetic">英 ${esc(uk.startsWith('/') ? uk : '/' + uk + '/')}</span>`;
    if (us && us !== uk) html += `<span class="tt-phonetic">美 ${esc(us.startsWith('/') ? us : '/' + us + '/')}</span>`;
    html += `<span class="tt-audio">
      <button data-audio="${esc(queryWord || w)}" data-type="1" title="英式发音">🔊 英</button>
      <button data-audio="${esc(queryWord || w)}" data-type="2" title="美式发音">🔊 美</button>
    </span><button class="tt-collect" data-collect="${esc(queryWord || w)}" title="加入生词本，在「词库」中复习">＋ 加入生词本</button></div>`;
    if (entry.html) {
      html += (opts && opts.compact)
        ? '<details class="tt-more" open><summary>释义</summary><div class="tt-mdx">' + sanitizeHtml(entry.html) + '</div></details>'
        : '<div class="tt-mdx">' + sanitizeHtml(entry.html) + '</div>';
      html += '<div class="tt-source">离线 MDX 词典</div>';
      return html;
    }
    if (entry.lemmaNote) html += `<div class="tt-def">词形还原：${esc(entry.lemmaNote)}</div>`;
    if (entry.translation) html += `<div class="tt-trans">${esc(entry.translation)}</div>`;
    if (entry.definition) html += `<div class="tt-def">${esc(entry.definition)}</div>`;

    const pos = parsePos(entry.pos);
    const tags = parseTags(entry.tag);
    const ex = parseExchange(entry.exchange);
    const meta = [];
    if (pos) meta.push('词性：' + pos);
    if (entry.collins && +entry.collins > 0) meta.push('柯林斯 ' + '★'.repeat(+entry.collins));
    if (+entry.oxford === 1) meta.push('牛津核心词汇');
    if (meta.length) html += `<div class="tt-section"><div class="tt-label">常用用法</div><div>${esc(meta.join(' · '))}</div></div>`;
    if (tags.length || entry.bnc || entry.frq) {
      let t = tags.map(x => `<span class="tt-tag">${esc(x)}</span>`).join('');
      const rank = +entry.bnc || +entry.frq;
      if (rank > 0) t += `<span class="tt-tag freq">词频 #${rank}</span>`;
      html += `<div class="tt-section"><div class="tt-tags">${t}</div></div>`;
    }
    if (ex.length) {
      html += '<div class="tt-section"><div class="tt-label">词形变化</div><div class="tt-exchange">' +
        ex.map(x => `<span><i>${esc(x.label)}</i><b>${esc(x.value)}</b></span>`).join('') + '</div></div>';
    }
    if (entry.examples && entry.examples.length) {
      html += '<div class="tt-section"><div class="tt-label">例句</div>' +
        entry.examples.map(x => `<div class="tt-example">${esc(x)}</div>`).join('') + '</div>';
    }
    const src = entry.source === 'online' ? '在线词典（dictionaryapi.dev）'
      : entry.source === 'builtin' ? '内置基础词典 · 导入 ECDICT 获得完整释义'
      : '离线词典';
    html += `<div class="tt-source">${src}</div>`;
    if (opts && opts.compact) {
      // 悬停卡默认只显示释义，词形 / 例句 / 标签收进「更多」
      const i = html.indexOf('<div class="tt-section">');
      const j = html.lastIndexOf('<div class="tt-source">');
      if (i > 0 && j > i) html = html.slice(0, i) + '<details class="tt-more"><summary>更多释义 · 词形 · 例句</summary>' + html.slice(i, j) + '</details>' + html.slice(j);
    }
    return html;
  }

  /* ---------- 发音 ---------- */
  let currentAudio = null;
  function speak(word, type) {
    if (!('speechSynthesis' in window)) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(word);
      u.lang = type === 1 ? 'en-GB' : 'en-US';
      u.rate = 0.9;
      const voices = speechSynthesis.getVoices();
      const want = type === 1 ? 'en-GB' : 'en-US';
      const v = voices.find(x => x.lang.replace('_', '-').startsWith(want)) || voices.find(x => x.lang.startsWith('en'));
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch (e) { /* 忽略 */ }
  }

  function play(word, type, entry) {
    word = normalize(word);
    if (!word) return;
    if (currentAudio) { try { currentAudio.pause(); } catch (e) {} currentAudio = null; }
    try { speechSynthesis.cancel(); } catch (e) {}
    const url = (type === 1 ? entry && entry.audioUK : entry && entry.audioUS) ||
      'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(word) + '&type=' + (type === 1 ? 1 : 2);
    const a = new Audio(url);
    currentAudio = a;
    let fell = false;
    const fallback = () => { if (!fell) { fell = true; speak(word, type); } };
    a.onerror = fallback;
    a.play().catch(fallback);
    setTimeout(() => { if (currentAudio === a && a.readyState === 0) fallback(); }, 3500);
  }

  /* ---------- 词典导入 ---------- */
  function rowToEntry(headerIdx, row) {
    const g = k => {
      const i = headerIdx[k];
      return i == null ? '' : (row[i] || '').trim();
    };
    const word = g('word');
    if (!word || !/^[A-Za-z0-9]/.test(word)) return null;
    return {
      word: word.toLowerCase(),
      display: word,
      phonetic: g('phonetic'),
      definition: g('definition'),
      translation: g('translation'),
      pos: g('pos'),
      collins: g('collins'),
      oxford: g('oxford'),
      tag: g('tag'),
      bnc: g('bnc'),
      frq: g('frq'),
      exchange: g('exchange'),
      source: 'local'
    };
  }

  const HEADER_ALIAS = {
    word: 'word', '单词': 'word',
    phonetic: 'phonetic', '音标': 'phonetic',
    definition: 'definition', '英文释义': 'definition',
    translation: 'translation', '中文释义': 'translation', '释义': 'translation',
    pos: 'pos', collins: 'collins', oxford: 'oxford', tag: 'tag',
    bnc: 'bnc', frq: 'frq', exchange: 'exchange', '词形变化': 'exchange'
  };

  async function importCSV(file, onProgress) {
    const reader = file.stream().getReader();
    const decoder = new TextDecoder('utf-8');
    let headerIdx = null;
    let field = '', row = [], inQuotes = false, pendingCR = false;
    let batch = [], total = 0, bytesRead = 0, firstChunk = true;

    async function flush(final) {
      if (batch.length >= 3000 || (final && batch.length)) {
        await Store.putBatch('dict', batch);
        batch = [];
      }
    }

    function endRow() {
      row.push(field); field = '';
      const r = row; row = [];
      if (!r.length || (r.length === 1 && !r[0].trim())) return;
      if (!headerIdx) {
        headerIdx = {};
        r.forEach((h, i) => {
          const key = HEADER_ALIAS[h.trim().toLowerCase().replace(/^\uFEFF/, '')];
          if (key && headerIdx[key] == null) headerIdx[key] = i;
        });
        if (headerIdx.word == null) throw new Error('CSV 缺少 word 列（需要表头：word,phonetic,definition,translation,…）');
        return;
      }
      const entry = rowToEntry(headerIdx, r);
      if (entry) { batch.push(entry); total++; }
    }

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      let text = decoder.decode(value, { stream: true });
      if (firstChunk) { text = text.replace(/^\uFEFF/, ''); firstChunk = false; }
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQuotes) {
          if (c === '"') {
            if (text[i + 1] === '"') { field += '"'; i++; }
            else inQuotes = false;
          } else if (c !== '\r') field += c;
        } else if (c === '"' && field === '') {
          inQuotes = true;
        } else if (c === ',') {
          if (pendingCR) { endRow(); pendingCR = false; }
          row.push(field); field = '';
        } else if (c === '\r') {
          pendingCR = true;
        } else if (c === '\n') {
          endRow(); pendingCR = false;
        } else {
          if (pendingCR) { endRow(); pendingCR = false; }
          field += c;
        }
      }
      await flush(false);
      if (onProgress) onProgress(bytesRead, file.size, total);
      await new Promise(r => setTimeout(r, 0)); // 让出主线程，刷新进度条
    }
    if (pendingCR) endRow();
    if (field !== '' || row.length) endRow();
    await flush(true);
    return total;
  }

  async function importJSON(file, onProgress) {
    const data = JSON.parse(await file.text());
    let items = [];
    if (Array.isArray(data)) items = data;
    else if (data && typeof data === 'object') {
      items = Object.keys(data).map(k => Object.assign({ word: k }, typeof data[k] === 'string' ? { translation: data[k] } : data[k]));
    }
    const entries = [];
    for (const it of items) {
      if (!it || !it.word) continue;
      entries.push({
        word: String(it.word).toLowerCase(), display: it.word,
        phonetic: it.phonetic || '', definition: it.definition || '',
        translation: it.translation || it.trans || it.meaning || '',
        pos: it.pos || '', collins: it.collins || '', oxford: it.oxford || '',
        tag: it.tag || '', bnc: it.bnc || '', frq: it.frq || '',
        exchange: it.exchange || '', source: 'local'
      });
    }
    for (let i = 0; i < entries.length; i += 3000) {
      await Store.putBatch('dict', entries.slice(i, i + 3000));
      if (onProgress) onProgress(Math.min(i + 3000, entries.length), entries.length, Math.min(i + 3000, entries.length));
    }
    return entries.length;
  }

  /* ---------- MDX（Mdict）词典导入 ---------- */
  async function importMDX(file, onProgress) {
    if (typeof pako === 'undefined') throw new Error('缺少 pako 解压库');
    const buf = new Uint8Array(await file.arrayBuffer());
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let pos = 0;
    const u8 = () => buf[pos++];
    const u16 = () => { const v = dv.getUint16(pos); pos += 2; return v; };
    const u32 = () => { const v = dv.getUint32(pos); pos += 4; return v; };
    const u64 = () => { const hi = dv.getUint32(pos), lo = dv.getUint32(pos + 4); pos += 8; return hi * 4294967296 + lo; };
    const yieldUI = () => new Promise(r => setTimeout(r, 0));

    // 头部（UTF-16LE XML + adler32）
    const headerLen = u32();
    const headerXml = new TextDecoder('utf-16le').decode(buf.subarray(pos, pos + headerLen));
    pos += headerLen + 4;
    const attrs = {};
    const are = /([A-Za-z_]+)\s*=\s*"([^"]*)"/g;
    let am;
    while ((am = are.exec(headerXml))) attrs[am[1]] = am[2];
    const encrypted = parseInt(attrs.Encrypted || '0', 10) || 0;
    if (encrypted & 1) throw new Error('该 MDX 的索引已加密，暂不支持');
    if (encrypted & 2) throw new Error('该 MDX 的内容已加密，暂不支持');
    const v2 = parseFloat(attrs.GeneratedByEngineVersion || '1') >= 2;
    const enc = (attrs.Encoding || 'UTF-8').toLowerCase();
    const decName = (enc === 'utf-16' || enc === 'utf-16le') ? 'utf-16le'
      : (enc === 'gbk' || enc === 'gb2312' || enc === 'gb18030') ? 'gbk'
      : enc === 'big5' ? 'big5' : 'utf-8';
    const decoder = new TextDecoder(decName);

    // 关键词块索引
    const numKeyBlocks = u64();
    u64(); // 总词条数
    const keyBlocks = [];
    for (let i = 0; i < numKeyBlocks; i++) {
      const firstSize = v2 ? u16() : u8();
      pos += firstSize;
      const lastSize = v2 ? u16() : u8();
      pos += lastSize;
      const compSize = u64(), decompSize = u64();
      keyBlocks.push({ compSize, decompSize, start: pos });
      pos += compSize;
    }

    // 记录块索引
    const numRecBlocks = u64();
    u64(); // 总词条数
    const recBlocks = [];
    for (let i = 0; i < numRecBlocks; i++) {
      const compSize = u64(), decompSize = u64();
      recBlocks.push({ compSize, decompSize, start: pos });
      pos += compSize;
    }

    function inflateBlock(block) {
      const type = dv.getUint32(block.start, true); // 小端：0=无压缩 2=zlib
      const payload = buf.subarray(block.start + 8, block.start + block.compSize);
      if (type === 2) return pako.inflate(payload);
      if (type === 0) return payload;
      throw new Error('该 MDX 使用 LZO 压缩，暂不支持（请换 zlib 压缩的版本）');
    }

    // 解压关键词块 → [{key, offset}]
    const entries = [];
    let processed = 0;
    for (const kb of keyBlocks) {
      const data = inflateBlock(kb);
      const ddv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      let p = 0;
      while (p < data.length) {
        let end = p;
        while (end < data.length && data[end] !== 0) end++;
        const key = decoder.decode(data.subarray(p, end)).trim();
        p = end + 1;
        if (p + (v2 ? 8 : 4) > data.length) break;
        const offset = v2 ? Number(ddv.getBigUint64(p)) : ddv.getUint32(p);
        p += v2 ? 8 : 4;
        if (key) entries.push({ key, offset });
      }
      processed += kb.compSize;
      if (onProgress) onProgress(processed, file.size, entries.length);
      await yieldUI();
    }

    // 解压记录块（保留各块基址，按全局偏移取记录）
    const recData = [];
    let base = 0;
    for (const rb of recBlocks) {
      const data = inflateBlock(rb);
      recData.push({ base, end: base + data.length, data });
      base += data.length;
      processed += rb.compSize;
      if (onProgress) onProgress(processed, file.size, entries.length);
      await yieldUI();
    }

    // 每条记录的结束偏移 = 下一个不同偏移
    const distinct = [...new Set(entries.map(e => e.offset))].sort((a, b) => a - b);
    const endMap = new Map();
    for (let i = 0; i < distinct.length; i++) {
      endMap.set(distinct[i], i + 1 < distinct.length ? distinct[i + 1] : base);
    }
    function findBlock(o) {
      let lo = 0, hi = recData.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const b = recData[mid];
        if (o < b.base) hi = mid - 1;
        else if (o >= b.end) lo = mid + 1;
        else return b;
      }
      return null;
    }

    // 批量入库
    let batch = [], total = 0;
    for (const e of entries) {
      const o = e.offset, end = endMap.get(o);
      const block = findBlock(o);
      if (!block || end == null || end <= o) continue;
      const html = decoder.decode(block.data.subarray(o - block.base, Math.min(end, block.end) - block.base));
      batch.push({ word: e.key.toLowerCase(), display: e.key, html, source: 'mdx' });
      total++;
      if (batch.length >= 1500) {
        await Store.putBatch('dict', batch);
        batch = [];
        if (onProgress) onProgress(processed, file.size, total);
        await yieldUI();
      }
    }
    if (batch.length) await Store.putBatch('dict', batch);
    return total;
  }

  async function importFile(file, onProgress) {
    const name = file.name.toLowerCase();
    let src = file;
    if (name.endsWith('.zip')) src = await extractDictFromZip(file);
    const inner = src.name.toLowerCase();
    const n = inner.endsWith('.json') ? await importJSON(src, onProgress)
      : inner.endsWith('.mdx') ? await importMDX(src, onProgress)
      : inner.endsWith('.eudic') ? await importEudic(src, onProgress)
      : await importCSV(src, onProgress);
    const count = await Store.count('dict');
    const meta = (await Store.get('meta', 'dict')) || { key: 'dict' };
    meta.count = count;
    meta.name = file.name;
    meta.importedAt = Date.now();
    await Store.put('meta', meta);
    return { added: n, count };
  }

  /* 从 zip 包中取出词典文件（.eudic / .mdx / .csv / .json），无需手动解压 */
  async function extractDictFromZip(file) {
    if (typeof JSZip === 'undefined') throw new Error('缺少 JSZip 解压库');
    const zip = await JSZip.loadAsync(file);
    const names = Object.keys(zip.files).filter(n => !zip.files[n].dir && /\.(eudic|mdx|csv|json)$/i.test(n));
    if (!names.length) throw new Error('zip 内未找到词典文件（.eudic / .mdx / .csv / .json）');
    names.sort((a, b) => (/\.eudic$/i.test(b) ? 1 : 0) - (/\.eudic$/i.test(a) ? 1 : 0));
    const blob = await zip.files[names[0]].async('blob');
    const base = names[0].split(/[\\/]/).pop();
    return new File([blob], base, { type: 'application/octet-stream' });
  }

  /* ---------- Eudic（.eudic）词典导入 ----------
   * ECDICT 发布的 .eudic 为二进制格式：
   *   u16 魔数 0x1156 + u32 保留 + u32 数据区起始偏移 dataStart
   *   头部信息块（词典说明 / XML 分类）
   *   u32 块数量 + N 个 u64 小端块偏移 + 1 字节分隔符 0x01
   *   N 个 zlib 压缩块（解压后多为 16KB，UTF-8 文本可能跨块截断）
   * 解压拼接后的文本中，每条词条形如：
   *   <b style="font-size:180%;">单词</b></br></br>释义HTML
   */
  async function importEudic(file, onProgress) {
    if (typeof pako === 'undefined') throw new Error('缺少 pako 解压库');
    const buf = new Uint8Array(await file.arrayBuffer());
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (buf.length < 64) throw new Error('文件过小，不是有效的 .eudic 词典');
    const dataStart = dv.getUint32(6, true);
    if (dataStart >= buf.length || buf[dataStart] !== 0x78) {
      throw new Error('不是有效的 Eudic (.eudic) 词典文件（数据区标识不符）');
    }
    // 从数据区起点向前回扫 u64 块偏移索引（偏移严格递增）
    let pos = dataStart - 1; // 跳过 1 字节分隔符
    const offs = [];
    let prev = buf.length;
    while (pos >= 8) {
      const lo = dv.getUint32(pos - 8, true), hi = dv.getUint32(pos - 4, true);
      const v = hi * 4294967296 + lo;
      if (!v || v >= prev || v < dataStart) break;
      offs.push(v);
      prev = v;
      pos -= 8;
    }
    offs.reverse();
    if (!offs.length) throw new Error('无法解析 .eudic 数据块索引');

    const MARK = '<b style="font-size:180%;">';
    const MARK_END = '</b></br></br>';
    const decoder = new TextDecoder('utf-8');
    const yieldUI = () => new Promise(r => setTimeout(r, 0));
    let carry = '', pending = null;
    let batch = [], total = 0;

    async function flush(final) {
      if (batch.length >= 3000 || (final && batch.length)) {
        await Store.putBatch('dict', batch);
        batch = [];
      }
    }
    function push(word, html) {
      word = word.trim();
      if (!word) return;
      html = html.replace(/(?:\s|<\/br>|<br\s*\/?>)+$/i, '');
      batch.push({ word: word.toLowerCase(), display: word, html, source: 'mdx' });
      total++;
    }

    for (let i = 0; i < offs.length; i++) {
      const end = i + 1 < offs.length ? offs[i + 1] : buf.length;
      const inf = new pako.Inflate();
      inf.push(buf.subarray(offs[i], end), true);
      if (inf.err) throw new Error('解压第 ' + (i + 1) + ' 块失败：' + inf.msg);
      const t = carry + decoder.decode(inf.result, { stream: true });
      carry = '';
      let first = t.indexOf(MARK);
      if (pending) {
        if (first < 0) { pending.html += t; }
        else {
          pending.html += t.slice(0, first);
          push(pending.word, pending.html);
          pending = null;
        }
      }
      let idx = first;
      while (idx >= 0) {
        const ws = idx + MARK.length;
        const we = t.indexOf(MARK_END, ws);
        if (we < 0) { carry = t.slice(idx); break; } // 标记跨块，留到下一块
        const word = t.slice(ws, we);
        const cs = we + MARK_END.length;
        const next = t.indexOf(MARK, cs);
        if (next < 0) { pending = { word, html: t.slice(cs) }; break; }
        push(word, t.slice(cs, next));
        idx = next;
      }
      await flush(false);
      if (onProgress && (i % 16 === 0 || i === offs.length - 1)) {
        onProgress(Math.min(offs[i], buf.length), buf.length, total);
      }
      if (i % 32 === 0) await yieldUI();
    }
    if (pending) push(pending.word, pending.html);
    await flush(true);
    return total;
  }

  /* ---------- 内置基础词典 ---------- */
  async function seedBuiltin() {
    const seeded = await Store.get('meta', 'builtinSeeded');
    if (seeded) return;
    const entries = (window.BUILTIN_DICT || []).map(a => ({
      word: a[0], display: a[0], phonetic: a[1] || '', translation: a[2] || '',
      exchange: a[3] || '', tag: a[4] || '', definition: '', pos: '',
      collins: '', oxford: '', bnc: '', frq: '', source: 'builtin'
    }));
    await Store.putBatch('dict', entries);
    await Store.put('meta', { key: 'builtinSeeded', value: true, at: Date.now() });
  }

  return { normalize, lookup, renderEntry, play, importFile, seedBuiltin, parseExchange, esc, examples };
})();
