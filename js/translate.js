/* 句子/段落翻译：在线翻译 + IndexedDB 缓存（缓存后可离线使用） */
const Translate = (() => {

  async function fetchWithTimeout(url, ms) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function google(q) {
    const data = await fetchWithTimeout(
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' + encodeURIComponent(q), 5000);
    const s = (data[0] || []).map(x => x && x[0]).filter(Boolean).join('');
    if (!s) throw new Error('empty');
    return s;
  }

  async function mymemory(q) {
    if (q.length > 480) throw new Error('too long');
    const data = await fetchWithTimeout(
      'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(q) + '&langpair=en|zh-CN', 8000);
    const s = data && data.responseData && data.responseData.translatedText;
    if (!s || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(s)) throw new Error('quota');
    return s;
  }

  /* 英译中：先查缓存，再依次尝试在线服务 */
  async function zh(text) {
    const key = String(text || '').replace(/\s+/g, ' ').trim();
    if (!key) return '';
    const hit = await Store.get('trans', key);
    if (hit && hit.value) return hit.value;
    // 优先使用上次成功的翻译服务，避免每次都在不可用的服务上等待超时
    const providers = { google, mymemory };
    let pref = null;
    try { pref = localStorage.getItem('enlearn-trans-provider'); } catch (e) {}
    const order = pref === 'mymemory' ? ['mymemory', 'google'] : ['google', 'mymemory'];
    let out = null;
    for (const name of order) {
      try {
        out = await providers[name](key);
        if (out) { try { localStorage.setItem('enlearn-trans-provider', name); } catch (e) {} break; }
      } catch (e) { /* 尝试下一个 */ }
    }
    if (!out) throw new Error('翻译服务不可用（需要联网）');
    await Store.put('trans', { key, value: out, at: Date.now() });
    return out;
  }

  return { zh };
})();
