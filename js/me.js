/* 我的：学习统计与周报、学习目标与提醒、词汇水平、数据备份与快照、隐私与本地事件 */
const Me = (() => {
  const $ = id => document.getElementById(id);

  async function render() {
    const now = Date.now();
    const q = await Learn.queues(now);
    const counts = { new: 0, learning: 0, review: 0, mastered: 0 };
    let wrong = 0;
    for (const r of q.all) {
      counts[Learn.statusOf(r)]++;
      if (r.wrong) wrong++;
    }
    const vt = await Levels.getResult();
    const books = await Store.getAll('books');
    const progress = await Store.getAll('progress');
    const finishedChapters = progress.filter(p => p.finished).length;
    $('me-vocab').textContent = vt ? vt.vocab.toLocaleString() : '未测试';
    $('me-vocab-sub').textContent = vt ? '适合 ' + (Levels.tierInfo(vt.tier) || {}).label + ' 文章 · ' + new Date(vt.at).toLocaleDateString('zh-CN') + ' 测试' : '在首页做一次词汇量测试';
    $('me-mastered').textContent = counts.mastered;
    $('me-learning').textContent = counts.learning + counts.review;
    $('me-total').textContent = q.all.length;
    $('me-wrong').textContent = wrong;
    $('me-chapters').textContent = finishedChapters;
    $('me-books').textContent = books.length;

    const week = await Learn.weekReport(now);
    const max = Math.max(1, ...week.map(d => d.reviews));
    const wk = ['日', '一', '二', '三', '四', '五', '六'];
    $('me-week').innerHTML = week.map(d => {
      const dt = new Date(d.key.replace(/-/g, '/'));
      const acc = d.reviews ? Math.round(d.correct / d.reviews * 100) : null;
      return '<div class="bar-col" title="' + d.reviews + ' 次复习' + (acc == null ? '' : '，正确率 ' + acc + '%') + '">' +
        '<div class="bar-track"><div class="bar-fill" style="height:' + Math.round(d.reviews / max * 100) + '%"></div></div>' +
        '<b>' + d.reviews + '</b><span>周' + wk[dt.getDay()] + '</span></div>';
    }).join('');
    const totalWeek = week.reduce((s, d) => s + d.reviews, 0);
    const correctWeek = week.reduce((s, d) => s + d.correct, 0);
    $('me-week-sub').textContent = totalWeek
      ? '近 7 天复习 ' + totalWeek + ' 次，正确率 ' + Math.round(correctWeek / totalWeek * 100) + '%'
      : '近 7 天还没有复习记录';

    const s = Learn.settings();
    $('opt-newper').value = String(s.newPerDay);
    $('opt-revmax').value = String(s.reviewMax);
    $('opt-reminder').value = s.reminder || '';
    $('opt-typesound').checked = !!s.typeSound;
    $('opt-notify-state').textContent = !('Notification' in window) ? '当前环境不支持系统通知，提醒以页面横幅显示'
      : Notification.permission === 'granted' ? '系统通知已开启' : Notification.permission === 'denied' ? '系统通知已被禁用，请在系统设置中开启' : '未开启系统通知';

    const last = +localStorage.getItem(Home.LAST_EXPORT_KEY) || 0;
    $('me-export-state').textContent = last ? '上次导出：' + new Date(last).toLocaleString('zh-CN') : '尚未导出过备份';
    const latest = await Store.get('autobackup', 'latest');
    $('me-autosnap').textContent = latest ? '自动快照：' + new Date(latest.at).toLocaleString('zh-CN') + '（每天自动保存一次，保留最近两份）' : '自动快照：尚未生成';
    $('btn-restore-auto').disabled = !latest;

    const ev = await Learn.eventCount();
    $('me-events').textContent = ev;

    Icons.hydrate($('view-me'));
  }

  function init() {
    $('opt-newper').addEventListener('change', e => { Learn.setSettings({ newPerDay: +e.target.value }); render(); });
    $('opt-revmax').addEventListener('change', e => { Learn.setSettings({ reviewMax: +e.target.value }); render(); });
    $('opt-reminder').addEventListener('change', e => {
      Learn.setSettings({ reminder: e.target.value });
      if (e.target.value && 'Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().then(() => render()).catch(() => render());
      } else render();
    });
    $('opt-typesound').addEventListener('change', e => { Learn.setSettings({ typeSound: e.target.checked }); });
    $('btn-retest').addEventListener('click', () => Levels.openTest());
    $('btn-ev-export').addEventListener('click', async () => {
      const all = await Store.getAll('events');
      const blob = new Blob([JSON.stringify({ format: 'ENLearn-events', exportedAt: new Date().toISOString(), events: all }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'ENLearn-events-' + Learn.dayKey(Date.now()) + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      App.toast('本地事件已导出', 'success');
    });
    $('btn-ev-clear').addEventListener('click', async () => {
      const ok = await App.confirm('清空本地事件？', '仅删除行为记录，不影响单词、书籍与学习进度。');
      if (!ok) return;
      await Learn.clearEvents();
      App.toast('本地事件已清空', 'success');
      render();
    });
    $('btn-restore-auto').addEventListener('click', () => App.restoreSnapshot());
  }

  return { init, render };
})();
