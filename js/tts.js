/* 高清朗读客户端：通过本地 /tts 代理获取微软神经网络语音（整段合成，语调连贯）
   及逐词时间轴（WordBoundary），供播放时逐词跟随高亮。
   LRU 缓存 {url, words}；代理不可用（纯静态部署 / 断网）时返回 null，由调用方退回系统语音。 */
const TTS = (() => {
  const cache = new Map(); // key -> {url, words}（Map 迭代序即 LRU 序）
  const MAX = 60;
  let unavailable = false; // 404 = 服务端无 /tts，永久退回；其他错误下次重试

  function voice() {
    const el = document.getElementById('opt-voice');
    const v = el ? el.value : '';
    if (/^en-(US|GB)-[A-Za-z]+Neural$/.test(v)) return v;
    return v === 'en-GB' ? 'en-GB-SoniaNeural' : 'en-US-AriaNeural';
  }

  function b64ToBlob(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'audio/mpeg' });
  }

  async function fetchAudio(text, v) {
    const url = '/tts?format=json&text=' + encodeURIComponent(text) + '&voice=' + encodeURIComponent(v);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data || !data.audio) throw new Error('empty audio');
      const blob = b64ToBlob(data.audio);
      if (!blob.size) throw new Error('empty audio');
      return { url: URL.createObjectURL(blob), words: Array.isArray(data.words) ? data.words : [] };
    } finally {
      clearTimeout(timer);
    }
  }

  function remember(key, obj) {
    cache.set(key, obj);
    while (cache.size > MAX) {
      const oldest = cache.keys().next().value;
      URL.revokeObjectURL(cache.get(oldest).url);
      cache.delete(oldest);
    }
  }

  /* 返回 {url, words}；不可用时返回 null（调用方走系统语音兜底） */
  async function audio(text) {
    if (unavailable || !text) return null;
    const key = voice() + '|' + text;
    if (cache.has(key)) {
      const obj = cache.get(key);
      cache.delete(key); cache.set(key, obj); // LRU touch
      return obj;
    }
    try {
      const obj = await fetchAudio(text, voice());
      remember(key, obj);
      return obj;
    } catch (e) {
      if (/HTTP 404/.test(e.message)) unavailable = true;
      return null;
    }
  }

  /* 预取下一段，减少段间等待 */
  function prefetch(text) {
    if (text) audio(text).catch(() => {});
  }

  return { audio, prefetch, voice };
})();
