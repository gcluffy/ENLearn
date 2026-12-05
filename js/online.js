/* 在线书库：从 GitHub 开源书库获取期刊目录（本地服务端代理），
   下载 EPUB 后走既有导入流程进入书架，支持离线缓存与导入状态同步。 */
const Online = (() => {
  const SOURCES = {
    new_yorker: { label: '纽约客', en: 'The New Yorker', desc: '每周更新 · 来自 GitHub 开源书库' }
  };
  let curSource = 'new_yorker';
  let issues = [];          // [{issue, path}]，新刊在前
  let fetchedAt = 0;
  let loading = false;
  let listError = '';
  let importedMap = {};     // issue -> bookId
  const downloading = new Set();
  const progress = {};      // issue -> 0..1

  const $ = id => document.getElementById(id);

  function lsKey() { return 'enlearn-online-list-' + curSource; }

  function loadLocalList() {
    try {
      const d = JSON.parse(localStorage.getItem(lsKey()) || 'null');
      if (d && Array.isArray(d.issues) && d.issues.length) {
        issues = d.issues; fetchedAt = d.fetchedAt || 0;
      }
    } catch (e) { /* 忽略损坏缓存 */ }
  }

  async function syncImported() {
    const books = await Store.getAll('books');
    importedMap = {};
    for (const b of books) {
      if (b.online && b.online.source === curSource && b.online.issue) {
        importedMap[b.online.issue] = b.id;
      }
    }
  }

  async function loadList(force) {
    if (loading) return;
    loading = true; listError = '';
    renderStatus();
    try {
      const res = await fetch('/online/list?source=' + encodeURIComponent(curSource) + (force ? '&refresh=1' : ''));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data || !Array.isArray(data.issues) || !data.issues.length) throw new Error('目录为空');
      issues = data.issues;
      fetchedAt = data.fetchedAt || Date.now() / 1000;
      try { localStorage.setItem(lsKey(), JSON.stringify({ issues, fetchedAt })); } catch (e) {}
    } catch (e) {
      listError = '获取期刊目录失败（' + e.message + '）。请检查网络后重试。';
    } finally {
      loading = false;
      renderStatus();
      renderGrid();
    }
  }

  function fmtDate(issue) {
    const p = issue.split('.');
    return p.length === 3 ? p[0] + ' 年 ' + Number(p[1]) + ' 月 ' + Number(p[2]) + ' 日刊' : issue;
  }

  function renderStatus() {
    const el = $('online-status');
    if (loading) { el.textContent = '目录加载中…'; return; }
    if (listError && !issues.length) { el.textContent = '加载失败'; return; }
    if (!issues.length) { el.textContent = '暂无期刊'; return; }
    const t = fetchedAt ? new Date(fetchedAt * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    el.textContent = '共 ' + issues.length + ' 期' + (t ? ' · 更新于 ' + t : '');
  }

  function cardOf(issue) {
    return document.querySelector('#online-grid .issue-card[data-issue="' + issue + '"]');
  }

  function updateCard(it) {
    const card = cardOf(it.issue);
    if (!card) return;
    const btn = card.querySelector('.issue-btn');
    const state = card.querySelector('.issue-state');
    const bar = card.querySelector('.issue-progress');
    const fill = bar.querySelector('div');
    const imported = !!importedMap[it.issue];
    const busy = downloading.has(it.issue);
    card.classList.toggle('imported', imported);
    card.classList.toggle('busy', busy);
    if (busy) {
      const frac = progress[it.issue] || 0;
      btn.disabled = true;
      btn.className = 'btn issue-btn';
      btn.textContent = frac >= 1 ? '解析中…' : '下载中 ' + Math.round(frac * 100) + '%';
      bar.classList.remove('hidden');
      fill.style.width = (frac * 100).toFixed(1) + '%';
      state.textContent = frac >= 1 ? '正在导入' : '下载中';
    } else if (imported) {
      btn.disabled = false;
      btn.className = 'btn ghost issue-btn';
      btn.textContent = '✓ 已在书架 · 打开';
      bar.classList.add('hidden');
      state.textContent = '已导入';
    } else {
      btn.disabled = false;
      btn.className = 'btn primary issue-btn';
      btn.textContent = '⬇ 导入书架';
      bar.classList.add('hidden');
      state.textContent = '未导入';
    }
  }

  function renderGrid() {
    const grid = $('online-grid');
    const errBox = $('online-error');
    grid.innerHTML = '';
    if (listError && !issues.length) {
      errBox.classList.remove('hidden');
      $('online-error-text').textContent = listError;
      return;
    }
    errBox.classList.add('hidden');
    if (!issues.length) {
      if (loading) {
        grid.innerHTML = '<div class="empty"><div class="empty-icon">⏳</div><p>正在获取期刊目录…</p><p class="sub">首次加载需要联网，之后会自动缓存</p></div>';
      }
      return;
    }
    for (const it of issues) {
      const card = document.createElement('div');
      card.className = 'book-card issue-card';
      card.dataset.issue = it.issue;
      card.innerHTML = `
        <div class="book-cover issue-cover">
          <div class="cover-spine"></div>
          <div class="issue-masthead">${SOURCES[curSource].en}</div>
          <div class="issue-date">${it.issue}</div>
          <div class="cover-author">${SOURCES[curSource].label} · 周刊</div>
        </div>
        <div class="book-info">
          <div class="book-meta"><span class="chip">EPUB</span><span class="issue-state">未导入</span></div>
          <div class="issue-progress hidden"><div style="width:0%"></div></div>
          <button class="btn primary issue-btn">⬇ 导入书架</button>
        </div>`;
      card.addEventListener('click', () => onCardAction(it));
      grid.appendChild(card);
      updateCard(it);
    }
  }

  function onCardAction(it) {
    if (downloading.has(it.issue)) return;
    if (importedMap[it.issue]) { Books.openBook(importedMap[it.issue]); return; }
    downloadIssue(it);
  }

  async function downloadIssue(it) {
    downloading.add(it.issue);
    progress[it.issue] = 0;
    updateCard(it);
    let blob = null;
    try {
      const res = await fetch('/online/download?path=' + encodeURIComponent(it.path));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const total = Number(res.headers.get('Content-Length') || 0);
      if (res.body && total) {
        const reader = res.body.getReader();
        const chunks = [];
        let got = 0;
        for (;;) {
          const r = await reader.read();
          if (r.done) break;
          chunks.push(r.value);
          got += r.value.length;
          progress[it.issue] = Math.min(1, got / total);
          updateCard(it);
        }
        blob = new Blob(chunks, { type: 'application/epub+zip' });
      } else {
        blob = await res.blob();
      }
      if (!blob || blob.size < 1000) throw new Error('文件不完整');
    } catch (e) {
      downloading.delete(it.issue);
      updateCard(it);
      App.toast('下载失败：' + e.message + '（请检查网络后重试）', 'error');
      return;
    }
    progress[it.issue] = 1;
    updateCard(it);
    App.showImport('正在导入《' + SOURCES[curSource].label + ' ' + it.issue + '》…', '解析文本与章节中');
    App.setImportProgress(0.4);
    try {
      const file = new File([blob], 'new_yorker.' + it.issue + '.epub', { type: 'application/epub+zip' });
      const results = await Books.importFiles([file], {
        online: { source: curSource, issue: it.issue, path: it.path }
      });
      if (results.length) importedMap[it.issue] = results[0].id;
    } catch (e) {
      App.toast('导入失败：' + e.message, 'error');
    } finally {
      App.hideImport();
      downloading.delete(it.issue);
      delete progress[it.issue];
      updateCard(it);
    }
  }

  async function render(source) {
    if (source && SOURCES[source]) curSource = source;
    const cfg = SOURCES[curSource];
    $('online-title').textContent = '在线书库 · ' + cfg.label;
    $('online-sub').textContent = cfg.desc + '。点击「导入书架」下载到本地，即可离线打字精读、背诵、听写。';
    await syncImported();
    if (!issues.length) loadLocalList();
    renderStatus();
    renderGrid();
    if (!issues.length || Date.now() / 1000 - fetchedAt > 6 * 3600) loadList(false);
  }

  function refresh() { loadList(true); }

  function setSource(source) {
    if (!SOURCES[source] || source === curSource) return;
    curSource = source;
    issues = []; fetchedAt = 0; listError = '';
  }

  function init() {
    $('btn-online-refresh').addEventListener('click', refresh);
    $('btn-online-retry').addEventListener('click', refresh);
  }

  return { init, render, refresh, setSource };
})();
