/* 应用入口：视图路由、导入流程、词典管理、全局交互 */
const App = (() => {
  const $ = id => document.getElementById(id);
  let lastSearchEntry = null;

  /* ---------- 视图 ---------- */
  function showView(name) {
    document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
    $('view-' + name).classList.remove('hidden');
    document.querySelectorAll('.nav-btn').forEach(b => {
      const n = b.dataset.nav;
      const active = (name === 'library' || name === 'chapters') ? n === 'library' : n === name;
      b.classList.toggle('active', active);
    });
    if (name !== 'reader') Reader.exit();
    if (name === 'library') Books.renderLibrary($('book-search').value);
    if (name === 'home') Home.render();
    if (name === 'me') Me.render();
    if (name === 'online') Online.render();
    if (name === 'words') Words.render();
    if (name === 'dict') renderDictStats();
  }

  /* ---------- Toast ---------- */
  function toast(msg, type) {
    const el = document.createElement('div');
    el.className = 'toast' + (type ? ' ' + type : '');
    el.textContent = msg;
    $('toast-wrap').appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .3s';
      el.style.opacity = '0';
      setTimeout(() => el.remove(), 320);
    }, 3500);
  }

  /* ---------- 确认框 ---------- */
  function confirm(title, text) {
    return new Promise(resolve => {
      $('confirm-title').textContent = title;
      $('confirm-text').textContent = text;
      $('confirm-overlay').classList.remove('hidden');
      const done = val => {
        $('confirm-overlay').classList.add('hidden');
        $('confirm-ok').removeEventListener('click', ok);
        $('confirm-cancel').removeEventListener('click', cancel);
        resolve(val);
      };
      const ok = () => done(true);
      const cancel = () => done(false);
      $('confirm-ok').addEventListener('click', ok);
      $('confirm-cancel').addEventListener('click', cancel);
    });
  }

  /* ---------- 导入进度弹层 ---------- */
  function showImport(title, detail) {
    $('import-title').textContent = title;
    $('import-detail').textContent = detail || '';
    $('import-bar').style.width = '0%';
    $('import-overlay').classList.remove('hidden');
  }
  function setImportProgress(frac, detail) {
    $('import-bar').style.width = Math.min(100, frac * 100).toFixed(1) + '%';
    if (detail) $('import-detail').textContent = detail;
  }
  function hideImport() { $('import-overlay').classList.add('hidden'); }

  /* ---------- 电子书导入 ---------- */
  async function handleBookFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    showImport('正在导入电子书…', '解析文本与章节中，大文件可能需要几秒钟');
    setImportProgress(0.3);
    try {
      await Books.importFiles(files);
      showView('library');
      toast('电子书导入完成', 'success');
    } catch (e) {
      toast('电子书导入失败：' + (e.message || '未知错误'), 'error');
    } finally {
      hideImport();
    }
  }

  /* ---------- 词典 ---------- */
  async function updateDictBadge() {
    const count = await Store.count('dict');
    const badge = $('dict-badge');
    if (count > 2000) badge.textContent = '📦 词典 ' + count.toLocaleString() + ' 词';
    else if (count > 0) badge.textContent = '📦 内置词典 ' + count + ' 词 · 点击导入完整词典';
    else badge.textContent = '📦 未导入词典 · 点击导入';
  }

  async function renderDictStats() {
    const count = await Store.count('dict');
    const meta = await Store.get('meta', 'dict');
    const el = $('dict-stats');
    if (meta && meta.count > 0) {
      el.innerHTML = `已收录 <b>${count.toLocaleString()}</b> 个词条<br>
        最近导入：${Dict.esc(meta.name || '')}<br>
        导入时间：${new Date(meta.importedAt).toLocaleString('zh-CN')}`;
    } else if (count > 0) {
      el.innerHTML = `当前为内置基础词典（<b>${count}</b> 词）。<br>导入 ECDICT 后可离线查询数十万词条。`;
    } else {
      el.innerHTML = '词典为空。未导入词典时，联网状态下会自动使用在线词典。';
    }
    await updateDictBadge();
  }

  async function handleDictFile(file) {
    if (!file) return;
    showImport('正在导入词典…', file.name);
    try {
      const result = await Dict.importFile(file, (bytes, total, entries) => {
        const frac = total ? bytes / total : 0;
        setImportProgress(frac,
          (bytes / 1048576).toFixed(1) + ' / ' + (total / 1048576).toFixed(1) + ' MB · 已导入 ' + entries.toLocaleString() + ' 词条');
      });
      toast('词典导入完成：新增 ' + result.added.toLocaleString() + ' 条，共 ' + result.count.toLocaleString() + ' 词条', 'success');
    } catch (e) {
      toast('词典导入失败：' + e.message, 'error');
    } finally {
      hideImport();
      renderDictStats();
    }
  }

  async function searchDict() {
    const w = $('dict-search-input').value.trim();
    if (!w) return;
    const box = $('dict-search-result');
    box.innerHTML = '<div class="tt-loading">查询中…</div>';
    const entry = await Dict.lookup(w);
    lastSearchEntry = entry;
    box.innerHTML = '<div class="tooltip" style="position:static;width:100%;max-height:none">' + Dict.renderEntry(entry, w) + '</div>';
    Words.syncCollectButtons();
  }

  /* ---------- 初始化 ---------- */
  const THEMES = ['dark', 'light', 'sepia'];
  const THEME_META = {
    dark: { icon: '🌙', label: '深色' },
    light: { icon: '☀️', label: '浅色' },
    sepia: { icon: '📖', label: '护眼' }
  };
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('enlearn-theme', t); } catch (e) {}
    const m = THEME_META[t];
    $('btn-theme').textContent = m.icon;
    $('btn-theme').title = '当前：' + m.label + '主题 · 点击切换';
  }

  const BACKUP_STORES = ['books', 'progress', 'words'];

  async function exportBackup() {
    try {
      const payload = {};
      for (const name of BACKUP_STORES) payload[name] = await Store.getAll(name);
      payload.reviewlog = await Store.getAll('reviewlog');
      const backup = { format: 'ENLearn-backup', version: 1, exportedAt: new Date().toISOString(), data: payload };
      const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'ENLearn-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      localStorage.setItem(Home.LAST_EXPORT_KEY, String(Date.now()));
      toast('备份已导出（书籍、学习进度、生词与复习记录）', 'success');
    } catch (e) { toast('备份导出失败：' + (e.message || '存储读取失败'), 'error'); }
  }

  async function restoreBackup(file) {
    if (!file) return;
    try {
      if (file.size > 500 * 1024 * 1024) throw new Error('备份文件超过 500 MB，暂不支持恢复');
      const backup = JSON.parse(await file.text());
      if (!backup || backup.format !== 'ENLearn-backup' || backup.version !== 1 || !backup.data) throw new Error('文件格式或版本不受支持');
      const data = {};
      for (const name of BACKUP_STORES) {
        if (!Array.isArray(backup.data[name])) throw new Error('备份缺少有效的 ' + name + ' 数据');
        data[name] = backup.data[name];
      }
      if (!data.books.every(x => x && typeof x.id === 'string' && Array.isArray(x.chapters)) ||
          !data.progress.every(x => x && typeof x.key === 'string') ||
          !data.words.every(x => x && typeof x.word === 'string')) throw new Error('备份中的数据结构无效');
      if (Array.isArray(backup.data.reviewlog)) data.reviewlog = backup.data.reviewlog;
      const ok = await confirm('恢复备份？', '将替换当前书籍、学习进度和收藏单词。当前离线词典不会被更改；建议先导出当前数据备份。');
      if (!ok) return;
      await Store.replaceStores(data);
      await Books.renderLibrary();
      await Words.render();
      toast('备份恢复完成', 'success');
    } catch (e) { toast('备份恢复失败：' + (e.message || '文件无法读取'), 'error'); }
  }

  /* 自动快照：每天最多保存一次，保留最近两份，存于 IndexedDB（与手动备份相同的数据范围） */
  async function takeSnapshot() {
    const latest = await Store.get('autobackup', 'latest');
    if (latest && Date.now() - latest.at < 86400000) return;
    const data = {};
    for (const name of BACKUP_STORES) data[name] = await Store.getAll(name);
    if (!data.books.length) return;
    if (latest) await Store.put('autobackup', Object.assign({}, latest, { id: 'prev' }));
    await Store.put('autobackup', { id: 'latest', at: Date.now(), data: data });
  }

  async function restoreSnapshot() {
    const snap = await Store.get('autobackup', 'latest');
    if (!snap) { toast('还没有自动快照', 'error'); return; }
    const ok = await confirm('从自动快照恢复？', '将替换当前书籍、学习进度、生词与复习记录。快照时间：' + new Date(snap.at).toLocaleString('zh-CN') + '。');
    if (!ok) return;
    try {
      await Store.replaceStores(snap.data);
      await Books.renderLibrary();
      await Words.render();
      toast('已从自动快照恢复', 'success');
    } catch (e) { toast('恢复失败：' + (e.message || '未知错误'), 'error'); }
  }

  async function init() {
    Reader.init();
    Review.init();
    Home.init();
    Me.init();
    Icons.hydrate();

    // 主题切换：深色 → 浅色 → 护眼
    applyTheme(THEMES.includes(document.documentElement.dataset.theme) ? document.documentElement.dataset.theme : 'dark');
    $('btn-theme').addEventListener('click', () => {
      const cur = document.documentElement.dataset.theme || 'dark';
      applyTheme(THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length]);
    });

    // 书架搜索
    $('book-search').addEventListener('input', e => Books.renderLibrary(e.target.value));

    // 书架管理：进入/退出管理模式、全选、批量删除
    $('btn-manage-books').addEventListener('click', () => Books.setManageMode(!Books.isManaging()));
    $('btn-manage-all').addEventListener('click', () => Books.selectAll());
    $('btn-manage-delete').addEventListener('click', () => Books.deleteSelected());

    // 阅读页「显示设置」弹层
    $('btn-display').addEventListener('click', e => {
      e.stopPropagation();
      $('display-pop').classList.toggle('hidden');
    });
    document.addEventListener('click', e => {
      if (!(e.target.closest && e.target.closest('.pop-wrap'))) $('display-pop').classList.add('hidden');
    });

    $('brand-home').addEventListener('click', () => showView('home'));
    document.querySelectorAll('#lib-filters [data-lf]').forEach(b => b.addEventListener('click', () => Books.setLibFilter(b.dataset.lf)));
    document.addEventListener('click', e => {
      const g = e.target.closest('[data-nav-go]');
      if (g) showView(g.dataset.navGo);
    });
    document.querySelectorAll('.nav-btn').forEach(b =>
      b.addEventListener('click', () => {
        if (b.id === 'btn-nav-online') return; // 在线书库有独立的下拉菜单逻辑
        showView(b.dataset.nav);
      }));
    $('dict-badge').addEventListener('click', () => showView('dict'));

    // 在线书库：父菜单展开子菜单并进入视图；子菜单选择期刊源
    $('btn-nav-online').addEventListener('click', e => {
      e.stopPropagation();
      const menu = $('online-submenu');
      const willOpen = menu.classList.contains('hidden');
      menu.classList.toggle('hidden');
      if (willOpen) showView('online');
    });
    document.querySelectorAll('.nav-sub-item').forEach(b =>
      b.addEventListener('click', () => {
        $('online-submenu').classList.add('hidden');
        Online.setSource(b.dataset.source);
        showView('online');
      }));
    document.addEventListener('click', e => {
      if (!(e.target.closest && e.target.closest('#nav-online'))) $('online-submenu').classList.add('hidden');
    });
    Online.init();

    $('btn-import-book').addEventListener('click', () => $('file-book').click());
    $('btn-export-backup').addEventListener('click', exportBackup);
    $('btn-restore-backup').addEventListener('click', () => $('file-backup').click());
    $('file-backup').addEventListener('change', e => { restoreBackup(e.target.files[0]); e.target.value = ''; });
    $('file-book').addEventListener('change', e => {
      handleBookFiles(e.target.files);
      e.target.value = '';
    });
    $('btn-back-library').addEventListener('click', () => showView('library'));
    $('btn-delete-book').addEventListener('click', () => Books.deleteCurrentBook());

    $('btn-import-dict').addEventListener('click', () => $('file-dict').click());
    $('file-dict').addEventListener('change', e => {
      handleDictFile(e.target.files[0]);
      e.target.value = '';
    });
    $('btn-clear-dict').addEventListener('click', async () => {
      const ok = await confirm('清空离线词典？', '所有已导入词条将被删除（可重新导入）。');
      if (!ok) return;
      await Store.clear('dict');
      await Store.del('meta', 'dict');
      toast('词典已清空', 'success');
      renderDictStats();
    });
    $('btn-dict-search').addEventListener('click', searchDict);
    Words.init();
    $('dict-search-input').addEventListener('keydown', e => {
      if (e.key === 'Enter') searchDict();
    });
    document.addEventListener('click', e => {
      const btn = e.target.closest('button[data-audio]');
      if (btn && !btn.closest('#tooltip')) Dict.play(btn.dataset.audio, +btn.dataset.type, lastSearchEntry);
    });

    // 拖拽导入
    window.addEventListener('dragover', e => {
      e.preventDefault();
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) document.body.classList.add('dragging');
    });
    window.addEventListener('dragleave', e => {
      if (!e.relatedTarget) document.body.classList.remove('dragging');
    });
    window.addEventListener('drop', e => {
      e.preventDefault();
      document.body.classList.remove('dragging');
      const files = Array.from(e.dataTransfer.files || []);
      const books = files.filter(f => /\.(txt|epub)$/i.test(f.name));
      const dicts = files.filter(f => /\.(csv|json|mdx|eudic|zip)$/i.test(f.name));
      if (books.length) handleBookFiles(books);
      if (dicts.length) handleDictFile(dicts[0]);
      if (!books.length && !dicts.length && files.length) toast('仅支持 .txt / .epub 电子书和 .eudic / .mdx / .csv / .json / .zip 词典', 'error');
    });

    try {
      await Store.open();
      await Dict.seedBuiltin();
      await Books.seedSample();
      await updateDictBadge();
      await takeSnapshot();
      await Books.renderLibrary();
      showView('home');
      Home.maybeOnboard();
    } catch (e) {
      toast('初始化存储失败：' + e.message + '。请勿使用隐私模式打开。', 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  return { showView, toast, confirm, showImport, setImportProgress, hideImport, restoreSnapshot };
})();
