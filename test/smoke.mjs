/* ENLearn 冒烟测试：puppeteer-core + 本机 Chrome 无头模式 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:17321/index.html';
const SHOTS = path.resolve('test/shots');
fs.mkdirSync(SHOTS, { recursive: true });
let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log('  PASS  ' + name);
  else { failures++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));

try {
  console.log('[1] 书架 / 示例书 / 内置词典');
  await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 30000 });
  await sleep(800);
  await page.evaluate(async () => { await Store.put('meta', { key: 'onboarded', value: true }); document.getElementById('onboard-overlay').classList.add('hidden'); });
  await page.click('.nav-btn[data-nav="library"]');
  await page.waitForSelector('.book-card', { timeout: 10000 });
  check('示例书已就位', (await page.$$('.book-card')).length >= 1);
  check('内置词典已加载', /内置词典/.test(await page.$eval('#dict-badge', el => el.textContent)));

  console.log('[2] 章节列表');
  await page.click('.book-card');
  await page.waitForSelector('#view-chapters:not(.hidden)');
  check('章节数 = 2', (await page.$$('.chapter-item')).length === 2);

  console.log('[3] 学习模式：手动空格 / 错误提示');
  await page.click('.chapter-item');
  await page.waitForSelector('#view-reader:not(.hidden)');
  await page.click('#mode-learn');
  const total = await page.$$eval('#reader-text .word', els => els.length);
  check('第一章单词数 > 300', total > 300, 'got ' + total);
  await page.keyboard.type('Alice', { delay: 8 });
  check('整词打对变绿', await page.$eval('#reader-text .word', el => el.classList.contains('done') && el.classList.contains('perfect')));
  check('词后出现空格步骤', await page.$eval('#reader-text .spc.current', el => el.textContent === '␣'));
  await page.keyboard.type('x', { delay: 8 }); // 空格步骤上打错
  check('空格步骤打错提示「应按 空格」', await page.$eval('#key-hint', el => !el.classList.contains('hidden') && el.textContent.includes('空格')));
  await page.keyboard.type(' ', { delay: 8 });
  await page.keyboard.type('x', { delay: 8 }); // was 的首字母打错
  check('单词打错提示应输入 w', await page.$eval('#key-hint', el => !el.classList.contains('hidden') && el.textContent.includes('w')));
  check('错误计数 = 2', (await page.$eval('#stat-errors', el => el.textContent)) === '2');
  await page.keyboard.type('was', { delay: 8 });
  check('推进到 2/' + total, (await page.$eval('#stat-words', el => el.textContent)) === '2/' + total);
  check('出错词完成显示黄色', await page.$$eval('#reader-text .word', els => els[1].classList.contains('imperfect')));
  await page.screenshot({ path: path.join(SHOTS, '2-learn.png') });

  console.log('[4] 悬停查词');
  await page.hover('#reader-text .word');
  await page.waitForFunction(() => {
    const t = document.getElementById('tooltip');
    return !t.classList.contains('hidden') && t.textContent.includes('爱丽丝');
  }, { timeout: 8000 });
  const tip = await page.$eval('#tooltip', el => el.innerHTML);
  check('含英美发音按钮', tip.includes('data-type="1"') && tip.includes('data-type="2"'));
  await page.mouse.move(5, 5);

  console.log('[5] 选中句子翻译');
  await page.evaluate(() => {
    const p = document.querySelector('#reader-text .para');
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection();
    sel.removeAllRanges(); sel.addRange(range);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await sleep(200);
  check('出现「翻译」浮动按钮', await page.$eval('#sel-trans-btn', el => !el.classList.contains('hidden')));
  await page.click('#sel-trans-btn');
  await page.waitForSelector('#trans-panel:not(.hidden)');
  check('翻译面板显示原文', (await page.$eval('#trans-src', el => el.textContent)).includes('Alice'));
  await page.waitForFunction(() => {
    const t = document.getElementById('trans-zh').textContent;
    return t && t !== '翻译中…';
  }, { timeout: 20000 }).catch(() => {});
  const zhText = await page.$eval('#trans-zh', el => el.textContent);
  check('翻译结果或离线提示', zhText.length > 0 && zhText !== '翻译中…', zhText.slice(0, 40));
  await page.screenshot({ path: path.join(SHOTS, '3-sentence.png') });
  await page.click('#trans-close');

  console.log('[6] 双语开关');
  await page.click('#btn-bilingual');
  await sleep(500);
  const zhCount = await page.$$eval('.para-zh', els => els.length);
  const paraCount = await page.$$eval('#reader-text .para', els => els.length);
  check('每段出现中文对照行', zhCount === paraCount, zhCount + '/' + paraCount);
  await page.screenshot({ path: path.join(SHOTS, '4-bilingual.png') });
  await page.click('#btn-bilingual');
  await sleep(200);
  check('关闭双语后对照行移除', (await page.$$('.para-zh')).length === 0);

  console.log('[7] 背诵模式');
  await page.click('#mode-recite');
  await sleep(300);
  check('单词隐藏为下划线', await page.$eval('#reader-text .word', el => /^_+$/.test(el.textContent)));
  check('标点仍然显示', await page.$eval('#reader-text', el => el.textContent.includes(',')));
  await page.keyboard.type('Alice', { delay: 8 });
  check('整词打对后揭示原词', await page.$eval('#reader-text .word', el => el.textContent === 'Alice' && el.classList.contains('done')));
  await page.keyboard.type(' ', { delay: 8 });
  await page.keyboard.type('z', { delay: 8 });
  check('背诵打错也有提示', await page.$eval('#key-hint', el => !el.classList.contains('hidden')));
  await page.screenshot({ path: path.join(SHOTS, '5-recite.png') });

  console.log('[7b] 听写模式');
  await page.click('#mode-dictate');
  await sleep(300);
  check('听写单词隐藏为下划线', await page.$eval('#reader-text .word', el => /^_+$/.test(el.textContent)));
  check('重听按钮可见', await page.$eval('#btn-replay', el => !el.classList.contains('hidden')));
  await page.keyboard.type('Alice', { delay: 8 });
  check('听写整词打对后揭示', await page.$eval('#reader-text .word', el => el.textContent === 'Alice' && el.classList.contains('done')));
  await page.click('#btn-replay');
  await sleep(120);
  check('重听不报错且进度不变', (await page.$eval('#stat-words', el => el.textContent)).startsWith('1/'));

  console.log('[7c] 整篇段落朗读');
  await page.click('#mode-learn');
  await sleep(200);
  // 测试桩：模拟语音引擎（每句 80ms 结束），验证播放状态机与段落高亮
  await page.evaluate(() => {
    window.speechSynthesis = {
      getVoices: () => [],
      speak(u) { setTimeout(() => u.onend && u.onend(), 80); },
      pause() {}, resume() {}, cancel() {}
    };
  });
  await page.click('#btn-play');
  await sleep(300);
  check('播放中按钮为暂停', (await page.$eval('#btn-play', el => el.textContent)).includes('暂停'));
  check('朗读段落高亮跟随', (await page.$$('#reader-text .para.playing')).length === 1);
  await page.click('#btn-play');
  await sleep(120);
  check('暂停后按钮为继续', (await page.$eval('#btn-play', el => el.textContent)).includes('继续'));
  await page.click('#btn-play');
  await sleep(120);
  check('继续后按钮为暂停', (await page.$eval('#btn-play', el => el.textContent)).includes('暂停'));
  await page.click('#mode-recite');
  await sleep(200);
  check('切换模式自动停止朗读', (await page.$eval('#btn-play', el => el.textContent)).includes('播放'));
  check('停止后无段落高亮', (await page.$$('#reader-text .para.playing')).length === 0);
  await page.click('#mode-learn');
  await sleep(200);

  console.log('[7d] 高清朗读（神经网络音频路径）');
  check('高清音色选项就位', await page.$eval('#opt-voice', el => el.innerHTML.includes('AriaNeural') && el.innerHTML.includes('SoniaNeural')));
  await page.evaluate(() => {
    // 1s 静音 WAV data URL + 逐词时间轴，模拟 /tts 返回的整段音频与 WordBoundary
    const n = 8000, rate = 8000;
    const buf = new Uint8Array(44 + n);
    const dv = new DataView(buf.buffer);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) buf[o + i] = s.charCodeAt(i); };
    ws(0, 'RIFF'); dv.setUint32(4, 36 + n, true); ws(8, 'WAVEfmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, rate, true); dv.setUint32(28, rate, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true);
    ws(36, 'data'); dv.setUint32(40, n, true);
    buf.fill(128, 44);
    let bin = ''; for (const b of buf) bin += String.fromCharCode(b);
    const url = 'data:audio/wav;base64,' + btoa(bin);
    TTS.audio = async text => {
      const ws2 = text.match(/[A-Za-z0-9]+(?:['’\-][A-Za-z0-9]+)*/g) || [];
      return { url, words: ws2.map((w, i) => ({ w, t: i * 0.08, d: 0.07 })) };
    };
  });
  await page.click('#btn-play');
  await sleep(250);
  check('高清路径播放中按钮为暂停', (await page.$eval('#btn-play', el => el.textContent)).includes('暂停'));
  check('高清路径段落高亮跟随', (await page.$$('#reader-text .para.playing')).length === 1);
  check('高清路径逐词高亮跟随', (await page.$$('#reader-text .word.speaking')).length === 1);
  check('高亮词位于朗读段落内', await page.evaluate(() => {
    const w = document.querySelector('#reader-text .word.speaking');
    return !!w && !!w.closest('.para.playing');
  }));
  await page.click('#btn-play');
  await sleep(120);
  check('高清路径暂停后按钮为继续', (await page.$eval('#btn-play', el => el.textContent)).includes('继续'));
  await page.click('#btn-play');
  await sleep(120);
  check('高清路径继续后按钮为暂停', (await page.$eval('#btn-play', el => el.textContent)).includes('暂停'));
  await page.click('#mode-recite');
  await sleep(200);
  check('高清路径切换模式自动停止', (await page.$eval('#btn-play', el => el.textContent)).includes('播放'));
  check('停止后无逐词高亮', (await page.$$('#reader-text .word.speaking')).length === 0);
  await page.click('#mode-learn');
  await sleep(200);

  console.log('[7e] 播放速度按钮');
  check('速度按钮初始 1.0×', (await page.$eval('#btn-speed', el => el.textContent)) === '1.0×');
  await page.click('#btn-speed');
  check('点击循环到 1.25×', (await page.$eval('#btn-speed', el => el.textContent)) === '1.25×');
  check('语速下拉同步 1.25', (await page.$eval('#opt-rate', el => el.value)) === '1.25');
  await page.click('#btn-speed');
  await page.click('#btn-speed');
  check('连续循环回到 0.5×', (await page.$eval('#btn-speed', el => el.textContent)) === '0.5×');
  await page.evaluate(() => {
    const s = document.getElementById('opt-rate');
    s.value = '1'; s.dispatchEvent(new Event('change'));
  });
  check('下拉改速同步按钮 1.0×', (await page.$eval('#btn-speed', el => el.textContent)) === '1.0×');

  console.log('[8] 词典 CSV 导入（含引号/逗号/换行）');
  const csvResult = await page.evaluate(async () => {
    const csv = 'word,phonetic,definition,translation,pos,collins,oxford,tag,bnc,frq,exchange\r\n' +
      'zztest,"ˈtest","a test word","测试词；试验",n:100,3,1,cet4,100,200,"s:zztests/p:zztested"\r\n' +
      'zzquote,"","def with ""quotes"" and, comma","含引号,逗号的释义\r\n第二行",,,,,,,\r\n';
    const file = new File([csv], 'test.csv', { type: 'text/csv' });
    const res = await Dict.importFile(file);
    const a = await Dict.lookup('zztest');
    const b = await Dict.lookup('zzquote');
    return { added: res.added, trans: a && a.translation, ex: a && a.exchange, defB: b && b.definition, transB: b && b.translation };
  });
  check('导入 2 条', csvResult.added === 2, JSON.stringify(csvResult));
  check('中文释义正确', csvResult.trans === '测试词；试验');
  check('词形变化正确', csvResult.ex === 's:zztests/p:zztested');
  check('引号/逗号解析正确', (csvResult.defB || '').includes('"quotes"') && csvResult.defB.includes('and, comma'));
  check('引号内换行解析正确', (csvResult.transB || '').includes('第二行'), csvResult.transB);

  console.log('[9] MDX 词典导入');
  const mdxResult = await page.evaluate(async () => {
    const enc = new TextEncoder();
    const concat = arrs => { const n = arrs.reduce((s, a) => s + a.length, 0); const out = new Uint8Array(n); let p = 0; for (const a of arrs) { out.set(a, p); p += a.length; } return out; };
    const u32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v); return b; };
    const u64 = v => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v)); return b; };
    const u16 = v => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v); return b; };
    const xml = '<Dictionary GeneratedByEngineVersion="2.0" RequiredEngineVersion="2.0" Format="Html" KeyCaseSensitive="No" StripKey="Yes" Encrypted="0" Encoding="UTF-8" StyleSheet=""/>';
    const header = new Uint8Array(xml.length * 2);
    for (let i = 0; i < xml.length; i++) { header[i * 2] = xml.charCodeAt(i) & 0xff; header[i * 2 + 1] = xml.charCodeAt(i) >> 8; }
    const recs = ['<b>mdxtest</b> n. 测试词条', '<i>mdxsecond</i> 第二个词条'];
    const recData = enc.encode(recs.join(''));
    const off2 = enc.encode(recs[0]).length;
    const keyParts = [];
    for (const [k, o] of [['mdxtest', 0], ['mdxsecond', off2]]) {
      keyParts.push(enc.encode(k), new Uint8Array([0]), u64(o));
    }
    const keyData = concat(keyParts);
    const le2 = new Uint8Array(4); new DataView(le2.buffer).setUint32(0, 2, true);
    const wrap = comp => concat([le2, u32(0), comp]); // type=2(zlib) 小端 + checksum + payload
    const kw = wrap(pako.deflate(keyData));
    const rw = wrap(pako.deflate(recData));
    const firstKey = concat([enc.encode('mdxtest'), new Uint8Array([0])]);
    const lastKey = concat([enc.encode('mdxsecond'), new Uint8Array([0])]);
    const bytes = concat([
      u32(header.length), header, u32(0),
      u64(1), u64(2),
      u16(firstKey.length), firstKey, u16(lastKey.length), lastKey, u64(kw.length), u64(keyData.length),
      kw,
      u64(1), u64(2),
      u64(rw.length), u64(recData.length),
      rw
    ]);
    const res = await Dict.importFile(new File([bytes], 'test.mdx'));
    const e = await Dict.lookup('mdxtest');
    const e2 = await Dict.lookup('mdxsecond');
    return { added: res.added, html: e && e.html, html2: e2 && e2.html };
  });
  check('MDX 导入 2 条', mdxResult.added === 2, JSON.stringify(mdxResult));
  check('MDX 词条内容正确', (mdxResult.html || '').includes('测试词条') && (mdxResult.html2 || '').includes('第二个词条'));

  console.log('[9b] Eudic (.eudic) 词典导入（真实 ECDICT 数据子集）');
  const eudicB64 = fs.readFileSync(path.resolve('test/fixtures/ecdict-subset.eudic')).toString('base64');
  const eudicResult = await page.evaluate(async b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const res = await Dict.importFile(new File([bytes], 'ecdict-subset.eudic'));
    const hello = await Dict.lookup('hello');
    return { added: res.added, html: hello && hello.html, src: hello && hello.source };
  }, eudicB64);
  check('Eudic 导入词条数 > 5000', eudicResult.added > 5000, JSON.stringify({ added: eudicResult.added }));
  check('hello 释义正确', /喂|哈罗|你好|int/.test(eudicResult.html || ''), (eudicResult.html || '').slice(0, 60));
  const zipB64 = fs.readFileSync(path.resolve('test/fixtures/ecdict-subset.zip')).toString('base64');
  const zipResult = await page.evaluate(async b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const res = await Dict.importFile(new File([bytes], 'ecdict-eudic-28.zip'));
    return res.added;
  }, zipB64);
  check('zip 包直接导入（免解压）', zipResult > 5000, 'added ' + zipResult);

  console.log('[10] TXT / EPUB 导入');
  const importResult = await page.evaluate(async () => {
    const txt = 'Chapter 1 The Beginning\n\nHello world this is a test paragraph with enough words to pass.\n\nChapter 2 The End\n\nGoodbye world this is the second chapter text here.\n';
    const txtBooks = await Books.importFiles([new File([txt], 'mybook.txt')]);
    const zip = new JSZip();
    zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
    zip.file('OEBPS/content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Test EPUB</dc:title><dc:creator>Tester</dc:creator></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>');
    zip.file('OEBPS/c1.xhtml', '<html><body><h1>First Chapter</h1><p>' + 'alpha beta gamma delta '.repeat(10) + '</p></body></html>');
    zip.file('OEBPS/c2.xhtml', '<html><body><h1>Second Chapter</h1><p>' + 'one two three four five '.repeat(10) + '</p></body></html>');
    const blob = await zip.generateAsync({ type: 'blob' });
    const epubBooks = await Books.importFiles([new File([blob], 'test.epub')]);
    return {
      txt: txtBooks.map(b => ({ t: b.title, n: b.chapters.length })),
      epub: epubBooks.map(b => ({ t: b.title, a: b.author, n: b.chapters.length }))
    };
  });
  check('TXT 自动分出 2 章', importResult.txt[0] && importResult.txt[0].n === 2, JSON.stringify(importResult.txt));
  check('EPUB 标题/作者/章节正确', importResult.epub[0] && importResult.epub[0].t === 'Test EPUB' && importResult.epub[0].a === 'Tester' && importResult.epub[0].n === 2, JSON.stringify(importResult.epub));

  console.log('[11] 完成整章（含手动空格）→ 结算面板');
  await page.evaluate(() => {
    const book = Books.getCurrentBook();
    Reader.open(book, book.chapters[1], 'learn');
  });
  await sleep(300);
  const paraWords = await page.$$eval('#reader-text .para', els => els.map(p => Array.from(p.querySelectorAll('.word')).map(w => w.dataset.w).join(' ')));
  await page.keyboard.type(paraWords.join(''), { delay: 1 });
  await page.waitForSelector('#finish-overlay:not(.hidden)', { timeout: 20000 });
  check('完成结算面板出现', true);
  check('进度 100%', (await page.$eval('#stat-progress', el => el.textContent)) === '100%');
  await page.screenshot({ path: path.join(SHOTS, '6-finish.png') });
  await page.click('#btn-finish-back');
  await page.waitForSelector('#view-chapters:not(.hidden)');
  check('章节列表标记已完成', (await page.$$('.chapter-item.done')).length >= 1);

  console.log('[11b] 书架管理：多选批量删除 / 单本快捷删除');
  await page.click('.nav-btn[data-nav="library"]');
  await page.waitForSelector('#view-library:not(.hidden)');
  await page.waitForFunction(() => document.querySelectorAll('#book-grid .book-card').length >= 3, { timeout: 5000 });
  const n0 = (await page.$$('#book-grid .book-card')).length;
  check('管理前书数 >= 3', n0 >= 3, 'got ' + n0);
  await page.click('#btn-manage-books');
  await sleep(250);
  check('管理条出现', await page.$eval('#manage-bar', el => !el.classList.contains('hidden')));
  check('网格进入管理模式', await page.$eval('#book-grid', el => el.classList.contains('managing')));
  await page.click('#book-grid .book-card');
  check('勾选一本计数 1', (await page.$eval('#manage-count', el => el.textContent)).includes('1'));
  check('管理模式下点击不打开书', await page.$eval('#view-library', el => !el.classList.contains('hidden')));
  await page.click('#btn-manage-all');
  check('全选计数 = ' + n0, (await page.$eval('#manage-count', el => el.textContent)).includes(String(n0)));
  await page.click('#btn-manage-all');
  check('取消全选后删除按钮禁用', await page.$eval('#btn-manage-delete', el => el.disabled));
  const mgCards = await page.$$('#book-grid .book-card');
  await mgCards[0].click();
  await mgCards[1].click();
  check('勾选两本计数 2', (await page.$eval('#manage-count', el => el.textContent)).includes('2'));
  await page.click('#btn-manage-delete');
  await page.waitForSelector('#confirm-overlay:not(.hidden)');
  await page.click('#confirm-ok');
  await page.waitForFunction(n => document.querySelectorAll('#book-grid .book-card').length === n, { timeout: 5000 }, n0 - 2);
  const n1 = (await page.$$('#book-grid .book-card')).length;
  check('批量删除后剩 ' + (n0 - 2), n1 === n0 - 2, 'got ' + n1);
  await page.click('#btn-manage-books');
  check('退出管理后管理条隐藏', await page.$eval('#manage-bar', el => el.classList.contains('hidden')));
  await sleep(250);
  await page.hover('#book-grid .book-card');
  await page.click('#book-grid .book-card .card-del');
  await page.waitForSelector('#confirm-overlay:not(.hidden)');
  await page.click('#confirm-ok');
  await page.waitForFunction(n => document.querySelectorAll('#book-grid .book-card').length === n, { timeout: 5000 }, n1 - 1);
  const n2 = (await page.$$('#book-grid .book-card')).length;
  check('快捷删除后剩 ' + (n1 - 1), n2 === n1 - 1, 'got ' + n2);
  check('删空后显示空书架提示', await page.$eval('#library-empty', el => !el.classList.contains('hidden')));

  console.log('[11c] 背单词：收藏 / 卡片 / 例句高亮');
  await page.click('.nav-btn[data-nav="dict"]');
  await page.waitForSelector('#view-dict:not(.hidden)');
  await page.type('#dict-search-input', 'hello');
  await page.click('#btn-dict-search');
  await page.waitForSelector('#dict-search-result .tt-collect', { timeout: 8000 });
  await page.click('#dict-search-result .tt-collect');
  await sleep(200);
  check('查词结果收藏按钮变为已收藏', (await page.$eval('#dict-search-result .tt-collect', el => el.textContent)).includes('已在生词本'));
  await page.evaluate(() => Words.toggle('study'));
  await sleep(200);
  await page.click('.nav-btn[data-nav="words"]');
  await page.waitForSelector('#view-words:not(.hidden)');
  await page.waitForSelector('#words-card .wc-word', { timeout: 8000 });
  check('词片数 = 2', (await page.$$('#words-chips .word-chip')).length === 2);
  check('最新收藏排在首位', (await page.$eval('#words-card .wc-word', el => el.textContent)) === 'study');
  // 桩例句：验证目标词及词形变化（studies / studied）高亮
  await page.evaluate(() => {
    Dict.examples = async w => w === 'study' ? [
      'I study English every day.',
      'She studies linguistics at college.',
      'They studied the map carefully.'
    ] : ['Hello, world.', 'Say hello to her.', 'A warm hello.'];
    return Words.render();
  });
  await sleep(200);
  check('例句数 = 3', (await page.$$('#words-card .wc-example')).length === 3);
  check('例句目标词高亮 >= 3 处', (await page.$$('#words-card .ex-hl')).length >= 3);
  const hlTexts = await page.$$eval('#words-card .ex-hl', els => els.map(e => e.textContent.toLowerCase()));
  check('词形变化 studies/studied 也高亮', hlTexts.includes('studies') && hlTexts.includes('studied'), hlTexts.join(','));
  check('位置指示 1 / 2', (await page.$eval('#words-pos', el => el.textContent)) === '1 / 2');
  check('例句喇叭按钮 = 3', (await page.$$('#words-card .ex-play')).length === 3);
  await page.click('#words-card .ex-play');
  await sleep(150);
  check('点击喇叭变为暂停', (await page.$eval('#words-card .ex-play', el => el.textContent)) === '⏸');
  await page.click('#words-card .ex-play');
  await sleep(100);
  check('再点停止回到喇叭', (await page.$eval('#words-card .ex-play', el => el.textContent)) === '🔊');
  await page.click('#btn-word-next');
  await sleep(200);
  check('下一个切换到 hello', (await page.$eval('#words-card .wc-word', el => el.textContent)) === 'hello');
  check('Eudic/MDX 释义在卡片显示（非未收录）', await page.$eval('#words-card .wc-meaning', el => !el.textContent.includes('未收录') && el.textContent.trim().length > 0));
  await page.click('#btn-word-remove');
  await sleep(300);
  check('移除后剩 1 词', (await page.$$('#words-chips .word-chip')).length === 1);
  check('移除后回到 study', (await page.$eval('#words-card .wc-word', el => el.textContent)) === 'study');

  console.log('[12] 在线书库：菜单 / 列表 / 下载导入');
  // 桩在线接口（http.server 无后端路由）：列表 3 期 + 下载返回真实迷你 EPUB
  await page.evaluate(() => {
    const realFetch = window.fetch.bind(window);
    window.fetch = async (url, opts) => {
      const u = String(url);
      if (u.startsWith('/online/list')) {
        return new Response(JSON.stringify({
          source: 'new_yorker', label: '纽约客', fetchedAt: Date.now() / 1000,
          issues: [
            { issue: '2026.12.07', path: '02_new_yorker/2026.12.07/new_yorker.2026.12.07.epub' },
            { issue: '2026.11.30', path: '02_new_yorker/2026.11.30/new_yorker.2026.11.30.epub' },
            { issue: '2026.11.16', path: '02_new_yorker/2026.11.16/new_yorker.2026.11.16.epub' }
          ]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.startsWith('/online/download')) {
        const z = new JSZip();
        z.file('mimetype', 'application/epub+zip');
        z.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
        z.file('OEBPS/content.opf', '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The New Yorker Test</dc:title><dc:creator>Test</dc:creator></metadata><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>');
        z.file('OEBPS/c1.xhtml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Notes</title></head><body><h1>Notes</h1><p>' + 'The quick brown fox jumps over the lazy dog again and again. '.repeat(4) + '</p></body></html>');
        const buf = await z.generateAsync({ type: 'uint8array' });
        return new Response(buf, { status: 200, headers: { 'Content-Type': 'application/epub+zip', 'Content-Length': String(buf.length) } });
      }
      return realFetch(url, opts);
    };
  });
  await page.click('#btn-nav-online');
  await page.waitForSelector('#view-online:not(.hidden)');
  check('子菜单展开含纽约客', await page.$eval('#online-submenu', el => !el.classList.contains('hidden') && el.textContent.includes('纽约客')));
  await page.click('.nav-sub-item[data-source="new_yorker"]');
  await page.waitForSelector('#online-grid .issue-card', { timeout: 8000 });
  check('期刊卡片 = 3', (await page.$$('#online-grid .issue-card')).length === 3);
  check('最新一期在前', (await page.$eval('#online-grid .issue-card', el => el.dataset.issue)) === '2026.12.07');
  check('状态显示共 3 期', (await page.$eval('#online-status', el => el.textContent)).includes('共 3 期'));
  check('顶栏在线书库高亮', await page.$eval('#btn-nav-online', el => el.classList.contains('active')));
  await page.screenshot({ path: path.join(SHOTS, '11-online.png') });
  await page.click('#online-grid .issue-card .issue-btn');
  await page.waitForFunction(() => {
    const c = document.querySelector('#online-grid .issue-card');
    return c && c.classList.contains('imported');
  }, { timeout: 15000 });
  check('导入后按钮变为已在书架', (await page.$eval('#online-grid .issue-card .issue-btn', el => el.textContent)).includes('已在书架'));
  check('书籍带在线来源标记', await page.evaluate(async () => {
    const books = await Store.getAll('books');
    return books.some(b => b.online && b.online.issue === '2026.12.07');
  }));
  await page.click('#online-grid .issue-card');
  await page.waitForSelector('#view-chapters:not(.hidden)');
  check('点击已导入期刊打开章节', (await page.$eval('#chapters-title', el => el.textContent)).includes('New Yorker'));
  await page.click('#btn-back-library');
  await page.waitForSelector('#view-library:not(.hidden)');
  check('书架出现下载的期刊', (await page.$eval('#book-grid', el => el.textContent)).includes('New Yorker'));
  await page.click('#btn-nav-online');
  await page.waitForSelector('#online-grid .issue-card.imported', { timeout: 8000 });
  check('返回在线书库状态保持', true);


  console.log('[14] 首页 / 水平测试 / 阅读模式默认 / 背诵回写 SRS / 复习会话 / 我的');
  await page.click('.nav-btn[data-nav="home"]');
  await page.waitForSelector('#view-home:not(.hidden)');
  check('首页为默认入口且含开始复习按钮', (await page.$('#home-start')) !== null);
  check('首页任务数字已渲染', (await page.$eval('#home-new', el => el.textContent)) !== '');
  check('首页周打卡 7 格', (await page.$$('#home-week .wk')).length === 7);

  await page.evaluate(() => Levels.openTest());
  await sleep(1500);
  const lvText = await page.$eval('#levels-body', el => el.textContent);
  check('词汇量测试出题或提示需 ECDICT', /认识|抽样失败|需要 ECDICT/.test(lvText), lvText.slice(0, 60));
  if (/认识/.test(lvText)) {
    for (let k = 0; k < 42; k++) {
      const yes = await page.$('#levels-body [data-lv="yes"]');
      if (!yes) break;
      await yes.click();
      await sleep(20);
    }
    await page.waitForSelector('#levels-body .lv-big', { timeout: 8000 }).catch(() => {});
    const big = await page.$eval('#levels-body', el => el.textContent);
    check('测试结束给出估算词汇量', /估算词汇量/.test(big) && /\d/.test(big));
    await page.evaluate(() => document.querySelector('#levels-body [data-lv="close"]').click());
  } else {
    await page.evaluate(() => document.querySelector('#levels-body [data-lv="close"]') && document.querySelector('#levels-body [data-lv="close"]').click());
    check('测试兜底提示正常', true);
  }
  await sleep(300);

  await page.evaluate(async () => { await Words.toggle('alice', 'Alice was beginning to get very tired.', 'Sample'); });
  // 前面的测试已清空书架，这里按 seedSample 的方式重新放入示例书
  await page.evaluate(async () => {
    const s = window.SAMPLE_BOOK;
    await Store.put('books', { id: 'b-sample', title: s.title, author: s.author, format: 'txt', addedAt: Date.now(), sample: true,
      chapters: s.chapters.map((c, i) => ({ id: 'c' + (i + 1), title: c.title, text: c.text, words: Books.countWords(c.text) })) });
  });
  const sampleId = 'b-sample';
  await page.evaluate(id => Books.openBook(id), sampleId);
  await page.waitForSelector('#view-chapters:not(.hidden)');
  await page.click('.chapter-item');
  await page.waitForSelector('#view-reader:not(.hidden)');
  check('阅读页默认为阅读模式', await page.$eval('#mode-read', el => el.classList.contains('active')));
  check('阅读模式显示读完按钮', await page.$eval('#btn-read-done', el => !el.classList.contains('hidden')));
  await page.keyboard.type('Alice', { delay: 5 });
  check('阅读模式下打字不改变单词状态', (await page.$$eval('#reader-text .word.done', els => els.length)) === 0);
  check('阅读模式生词有底色标记', (await page.$$eval('#reader-text .word.st-new', els => els.length)) >= 1);

  await page.click('#mode-recite');
  await sleep(150);
  await page.keyboard.type('Alice', { delay: 5 });
  await sleep(400);
  const logged = await page.evaluate(async () => (await Store.getAll('reviewlog')).filter(r => r.word === 'alice' && r.source === 'recite').length);
  check('背诵整词后回写复习记录', logged >= 1, 'logged=' + logged);
  check('背诵整词后仍显示原词', await page.$eval('#reader-text .word', el => el.textContent === 'Alice'));

  // 确保队列中有一个未学新词（前面的测试已移出了部分生词）
  await page.evaluate(async () => { if (!(await Store.get('words', 'kingdom'))) await Learn.addWord('kingdom', { ctx: 'The kingdom was large.', bookTitle: 'Sample' }); });
  await page.click('.nav-btn[data-nav="words"]');
  await page.waitForSelector('#view-words:not(.hidden)');
  await page.waitForSelector('#words-start-review:not([disabled])', { timeout: 8000 });
  await page.click('#words-start-review');
  await page.waitForSelector('#review-panel:not(.hidden) .rv-kind', { timeout: 15000 });
  check('复习会话出现题目', true);
  for (let k = 0; k < 12; k++) {
    if (await page.$('#rv-body #rv-back')) break;
    const opt = await page.$('#rv-body .rv-opt:not([disabled])');
    const inp = await page.$('#rv-body #rv-input');
    if (opt) { await opt.click(); }
    else if (inp) { await page.type('#rv-body #rv-input', 'zzz'); await page.click('#rv-body #rv-submit'); }
    await page.waitForSelector('#rv-body .rv-grade', { timeout: 8000 }).catch(() => {});
    await page.click('#rv-body .rv-grade.sug').catch(() => {});
    await sleep(200);
  }
  check('复习会话结束出现完成页', (await page.$('#rv-body #rv-back')) !== null || (await page.$('#rv-body .rv-done')) !== null);
  const logCount = await page.evaluate(async () => (await Store.getAll('reviewlog')).filter(r => r.source === 'review').length);
  check('复习会话写入复习记录', logCount >= 2, 'count=' + logCount);
  await page.click('#rv-body #rv-back').catch(() => {});
  await sleep(200);
  check('返回后词库列表恢复', await page.$eval('#words-browse', el => !el.classList.contains('hidden')));

  await page.click('.nav-btn[data-nav="me"]');
  await page.waitForSelector('#view-me:not(.hidden)');
  check('我的页面显示近 7 天柱状图', (await page.$$('#me-week .bar-col')).length === 7);
  check('我的页面显示备份入口', (await page.$('#btn-export-backup')) !== null);
  await page.select('#opt-newper', '20');
  await sleep(100);
  check('学习目标设置可保存', (await page.evaluate(() => Learn.settings().newPerDay)) === 20);
  await page.select('#opt-newper', '10');

  console.log('[14b] 页面 JS 错误（新功能）');
  check('新功能无页面 JS 错误', pageErrors.filter(m => !/favicon|net::ERR|Failed to load resource/i.test(m)).length === 0, pageErrors.join(' | '));
  console.log('[13] 页面 JS 错误');
  const realErrors = pageErrors.filter(m => !/favicon|net::ERR|Failed to load resource/i.test(m));
  check('无页面 JS 错误', realErrors.length === 0, realErrors.join(' | '));
} catch (e) {
  console.log('TEST CRASH:', e.message);
  failures++;
  await page.screenshot({ path: path.join(SHOTS, 'crash.png') }).catch(() => {});
}
await browser.close();
console.log(failures ? 'FAILURES: ' + failures : 'ALL PASS');
process.exit(failures ? 1 : 0);
