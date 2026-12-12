/* 句子 / 段落翻译：优先走本地 /translate 代理（服务端请求，规避浏览器 CORS，国内可用），
   代理不可用时退回浏览器直连 Google / MyMemory。按句分块请求并缓存到 IndexedDB，缓存后可离线使用。 */
const Translate = (() => {
  const CHUNK = 600;            // 单次请求的最大字符数（按句子边界切分）
  const PARALLEL = 3;           // 同一段落内并发请求数
  const PREF_KEY = 'enlearn-trans-provider';
  let serverAvailable = true;   // 本地代理是否可用（连续失败后本次会话不再尝试）
  const failures = {};          // 各通道连续失败次数：连续失败 2 次后本次会话不再尝试，避免反复等超时

  function norm(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }

  function withTimeout(promise, ms, label) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error((label || '请求') + '超时')), ms);
      promise.then(v => { clearTimeout(timer); resolve(v); },
        e => { clearTimeout(timer); reject(e); });
    });
  }

  /* 按句子边界切块：保证每块 ≤ CHUNK，避免把句子截断影响译文质量 */
  function splitChunks(text) {
    const sentences = text.match(/[^.!?]+[.!?]*/g) || [text];
    const out = [];
    let cur = '';
    for (const s of sentences) {
      if (s.length > CHUNK) {
        if (cur.trim()) { out.push(cur); cur = ''; }
        for (let i = 0; i < s.length; i += CHUNK) out.push(s.slice(i, i + CHUNK));
        continue;
      }
      if (cur && (cur + s).length > CHUNK) { out.push(cur); cur = ''; }
      cur += s;
    }
    if (cur.trim()) out.push(cur);
    return out.map(x => x.trim()).filter(Boolean);
  }

  /* ---------- 各翻译通道 ---------- */
  async function viaServer(q) {
    const res = await withTimeout(fetch('/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: q })
    }), 30000, '本地翻译服务');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const out = data && data.text;
    if (!out || !String(out).trim()) throw new Error('空译文');
    return String(out).trim();
  }

  async function viaGoogle(q) {
    const res = await withTimeout(
      fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' + encodeURIComponent(q)),
      4000, 'Google 翻译');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const s = (data[0] || []).map(x => x && x[0]).filter(Boolean).join('');
    if (!s.trim()) throw new Error('空译文');
    return s.trim();
  }

  async function viaMyMemory(q) {
    if (q.length > 480) throw new Error('too long');
    const res = await withTimeout(
      fetch('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(q) + '&langpair=en|zh-CN'),
      8000, 'MyMemory');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const s = data && data.responseData && data.responseData.translatedText;
    if (!s || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(s)) throw new Error('quota');
    return String(s).trim();
  }

  /* 通道顺序：本地代理优先（不受 CORS 与网络环境影响）；失败后才尝试浏览器直连 */
  function channels() {
    const list = [];
    if (serverAvailable) list.push({ name: 'local', fn: viaServer });
    let pref = '';
    try { pref = localStorage.getItem(PREF_KEY) || ''; } catch (e) {}
    const direct = [{ name: 'google', fn: viaGoogle }, { name: 'mymemory', fn: viaMyMemory }]
      .filter(c => (failures[c.name] || 0) < 2);
    if (pref === 'mymemory') direct.reverse();
    return list.concat(direct);
  }

  function remember(name) {
    if (name === 'local') return;
    try { localStorage.setItem(PREF_KEY, name); } catch (e) {}
  }

  /* 单个分块：先查缓存，再按通道顺序尝试 */
  async function translateChunk(q) {
    const key = norm(q);
    const hit = await Store.get('trans', key);
    if (hit && hit.value) return hit.value;
    let lastErr = null;
    for (const ch of channels()) {
      try {
        const out = await ch.fn(key);
        if (!out) continue;
        failures[ch.name] = 0;
        remember(ch.name);
        await Store.put('trans', { key, value: out, at: Date.now() });
        return out;
      } catch (e) {
        lastErr = e;
        if (ch.name === 'local') serverAvailable = false;
        else failures[ch.name] = (failures[ch.name] || 0) + 1;
      }
    }
    throw lastErr || new Error('翻译服务不可用');
  }

  /* 英译中：段落按句切分后并发翻译并拼接；整段结果另存一份缓存 */
  async function zh(text) {
    const key = norm(text);
    if (!key) return '';
    const hit = await Store.get('trans', key);
    if (hit && hit.value) return hit.value;
    const chunks = splitChunks(key);
    if (!chunks.length) return '';
    const parts = [];
    for (let i = 0; i < chunks.length; i += PARALLEL) {
      const batch = chunks.slice(i, i + PARALLEL);
      const out = await Promise.all(batch.map(c => translateChunk(c)));
      parts.push(...out);
    }
    const result = parts.join('');
    if (!result) throw new Error('翻译服务返回空结果');
    await Store.put('trans', { key, value: result, at: Date.now() });
    return result;
  }

  function failureHint() {
    return '翻译暂不可用：请确认已通过「启动ENLearn.bat」运行（本地翻译服务需要后端）并保持联网，翻译成功一次后会缓存供离线使用。';
  }

  return { zh, failureHint, splitChunks };
})();
