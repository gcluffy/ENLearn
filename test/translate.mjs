/* 翻译功能回归测试：本地 /translate 代理 + 双语对照 + 缓存命中（模拟断网）
   前置：本机 Python 可用；测试自行拉起 enlearn.Handler（不打开窗口） */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 17323;
const BASE = 'http://127.0.0.1:' + PORT + '/index.html';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log('  PASS  ' + name);
  else { failures++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
};

const serverCode = [
  'import os,sys,threading,time',
  'sys.path.insert(0, os.getcwd())',
  'from http.server import ThreadingHTTPServer',
  'import enlearn',
  'srv = ThreadingHTTPServer(("127.0.0.1", ' + PORT + '), enlearn.Handler)',
  'threading.Thread(target=srv.serve_forever, daemon=True).start()',
  'print("ready", flush=True)',
  'time.sleep(600)',
].join('\n');

const py = spawn('python', ['-c', serverCode], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
let ready = false;
py.stdout.on('data', d => { if (String(d).includes('ready')) ready = true; });
py.stderr.on('data', d => process.stderr.write(String(d)));
for (let i = 0; i < 40 && !ready; i++) await sleep(250);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));

try {
  await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 30000 });
  await sleep(800);
  console.log('[T1] /translate 代理');
  check('Python 服务已启动', ready);
  const direct = await page.evaluate(async port => {
    try {
      const res = await fetch('http://127.0.0.1:' + port + '/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'The kingdom was large and quiet.' })
      });
      const data = await res.json();
      return { ok: res.ok, text: data.text || '', provider: data.provider || '' };
    } catch (e) { return { ok: false, error: e.message }; }
  }, PORT).catch(e => ({ ok: false, error: e.message }));
  check('代理返回 200 且为中文译文', direct.ok && /[\u4e00-\u9fa5]/.test(direct.text), JSON.stringify(direct));
  check('记录实际使用的翻译服务', !!direct.provider, direct.provider);

  console.log('[T2] 双语对照');
  await page.evaluate(async () => {
    await Store.put('meta', { key: 'onboarded', value: true });
    document.getElementById('onboard-overlay').classList.add('hidden');
  });
  await page.evaluate(async () => {
    const s = window.SAMPLE_BOOK;
    await Store.put('books', { id: 'b-sample', title: s.title, author: s.author, format: 'txt', addedAt: Date.now(), sample: true,
      chapters: s.chapters.map((c, i) => ({ id: 'c' + (i + 1), title: c.title, text: c.text, words: Books.countWords(c.text) })) });
    Books.openBook('b-sample');
  });
  await page.waitForSelector('#view-chapters:not(.hidden)');
  await page.click('.chapter-item');
  await page.waitForSelector('#view-reader:not(.hidden)');
  await page.click('#btn-bilingual');
  await page.waitForFunction(() => {
    const els = Array.from(document.querySelectorAll('.para-zh'));
    const real = els.filter(e => /[\u4e00-\u9fa5]/.test(e.textContent) && !/^翻译中/.test(e.textContent) && !e.classList.contains('fail'));
    return real.length >= Math.min(2, els.length);
  }, { timeout: 120000 });
  const paraInfo = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('.para-zh'));
    return { total: els.length, fail: els.filter(e => e.classList.contains('fail')).length,
      sample: els[0].textContent.slice(0, 30) };
  });
  check('每段都有中文对照行', paraInfo.total > 0);
  check('译文出现且无失败提示', paraInfo.fail === 0, JSON.stringify(paraInfo));
  check('译文为中文', /[\u4e00-\u9fa5]/.test(paraInfo.sample), paraInfo.sample);

  console.log('[T3] 缓存与断网复用');
  const cached = await page.evaluate(async () => (await Store.getAll('trans')).length);
  check('译文已写入本地缓存', cached > 0, 'cache=' + cached);
  await page.setRequestInterception(true);
  page.on('request', req => {
    const u = req.url();
    if (u.includes('/translate') || /googleapis|mymemory/.test(u)) req.abort();
    else req.continue();
  });
  await page.evaluate(() => { document.getElementById('btn-bilingual').click(); });
  await sleep(300);
  await page.evaluate(() => { document.getElementById('btn-bilingual').click(); });
  await page.waitForFunction(() => {
    const els = Array.from(document.querySelectorAll('.para-zh'));
    return els.length > 0 && els.every(e => /[\u4e00-\u9fa5]/.test(e.textContent) && !/^翻译中/.test(e.textContent));
  }, { timeout: 20000 }).catch(() => {});
  const offlineInfo = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('.para-zh'));
    return { total: els.length, zh: els.filter(e => /[\u4e00-\u9fa5]/.test(e.textContent) && !/^翻译中/.test(e.textContent)).length };
  });
  check('断网后从缓存显示译文', offlineInfo.total > 0 && offlineInfo.zh === offlineInfo.total, JSON.stringify(offlineInfo));

  check('无页面 JS 错误', pageErrors.length === 0, pageErrors.join(' | '));
} catch (e) {
  console.log('TEST CRASH:', e.message);
  failures++;
} finally {
  await browser.close().catch(() => {});
  py.kill();
}
console.log(failures ? 'FAILURES: ' + failures : 'ALL PASS');
process.exit(failures ? 1 : 0);
