/* 词汇量测试界面：从词典按词频段抽样 42 词，用户判断「认识 / 不认识」，估算词汇量并给出推荐档位 */
(() => {
  const $ = id => document.getElementById(id);
  let items = [], answers = [], i = 0, active = false;

  function show(html) {
    $('levels-body').innerHTML = html;
    Icons.hydrate($('levels-body'));
  }

  function closeTest() {
    active = false;
    $('levels-overlay').classList.add('hidden');
    Home.refreshIfVisible();
    Me.render();
  }

  async function openTest() {
    $('levels-overlay').classList.remove('hidden');
    active = false;
    const dictN = await Store.count('dict');
    if (dictN < 5000) {
      show('<h2>需要 ECDICT 词典</h2>' +
        '<p class="sub">词汇量测试依赖词频排名，内置基础词典无此数据。请在「离线词典」导入 ECDICT（欧路版或 CSV）后再测试。</p>' +
        '<div class="lv-actions"><button class="btn ghost" data-lv="close">关闭</button><button class="btn primary" data-lv="dict">去导入词典</button></div>');
      return;
    }
    show('<div class="lv-loading"><div class="spinner"></div><p class="sub">正在从词典抽取测试词…</p></div>');
    try { items = await Levels.buildTest(); } catch (e) { items = []; }
    if (items.length < 20) {
      show('<h2>抽样失败</h2><p class="sub">当前词典缺少足够的词频数据，无法出题。可以换用含 bnc / frq 字段的 ECDICT 版本。</p>' +
        '<div class="lv-actions"><button class="btn primary" data-lv="close">关闭</button></div>');
      return;
    }
    answers = []; i = 0; active = true;
    renderItem();
  }

  function renderItem() {
    const it = items[i];
    show('<div class="lv-head"><span>词汇量测试 · ' + (i + 1) + ' / ' + items.length + '</span>' +
      '<button class="btn ghost small" data-lv="close">退出</button></div>' +
      '<div class="lv-bar"><div style="width:' + Math.round(i / items.length * 100) + '%"></div></div>' +
      '<div class="lv-word">' + Dict.esc(it.word) + '</div>' +
      '<p class="sub">你认识这个单词吗？（能说出或大致知道意思即可）</p>' +
      '<div class="lv-actions"><button class="btn ghost" data-lv="no">不认识 <kbd>←</kbd></button>' +
      '<button class="btn primary" data-lv="yes">认识 <kbd>→</kbd></button></div>' +
      '<div class="lv-tools"><button class="btn ghost small" data-lv="audio"><span data-icon="volume"></span>播放发音</button>' +
      '<span class="sub">约需 3 分钟 · 凭第一直觉作答</span></div>');
  }

  function answer(known) {
    if (!active) return;
    answers.push(!!known);
    i++;
    if (i >= items.length) finish(); else renderItem();
  }

  async function finish() {
    active = false;
    const res = Levels.estimate(items, answers);
    await Levels.saveResult(res);
    await Learn.track('vocab_test', { vocab: res.vocab, tier: res.tier });
    const info = Levels.tierInfo(res.tier) || { label: '', tip: '' };
    const bars = res.detail.map(d => {
      const lab = d.lo.toLocaleString() + '–' + d.hi.toLocaleString();
      return '<div class="lv-band"><span>' + lab + '</span><div class="lv-bar2"><i style="width:' + (d.p == null ? 0 : d.p) + '%"></i></div><b>' + (d.p == null ? '—' : d.p + '%') + '</b></div>';
    }).join('');
    show('<div class="lv-result">' +
      '<div class="lv-kicker">估算词汇量</div>' +
      '<div class="lv-big">' + res.vocab.toLocaleString() + '</div>' +
      '<p class="sub">推荐从「<b>' + Dict.esc(info.label) + '</b>」档位的文章开始：' + Dict.esc(info.tip) + '。</p>' +
      (res.partial ? '<p class="sub warn-text">部分词段样本不足，结果仅供参考。</p>' : '') +
      '<div class="lv-bands">' + bars + '</div>' +
      '<p class="sub small-note">估算基于随机抽样与「认识」自评，未校正猜测，结果仅供参考。</p>' +
      '<div class="lv-actions"><button class="btn ghost" data-lv="close">完成</button>' +
      '<button class="btn primary" data-lv="library">查看推荐书籍</button></div></div>');
  }

  function onKey(e) {
    if (!active) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); answer(true); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); answer(false); }
    else if (e.key === 'Escape') { closeTest(); }
  }

  function init() {
    $('levels-body').addEventListener('click', async e => {
      const b = e.target.closest('[data-lv]');
      if (!b) return;
      const a = b.dataset.lv;
      if (a === 'yes') answer(true);
      else if (a === 'no') answer(false);
      else if (a === 'audio' && items[i]) Dict.play(items[i].word, 2, null);
      else if (a === 'close') closeTest();
      else if (a === 'dict') { closeTest(); App.showView('dict'); }
      else if (a === 'library') {
        const r = await Levels.getResult();
        closeTest();
        App.showView('library');
        if (r && r.tier) Books.setLibFilter(r.tier);
      }
    });
    document.addEventListener('keydown', onKey);
  }

  Levels.openTest = openTest;
  init();
})();
