import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'enlearn-check-'));
const file = path.join(dir, 'backup.json');
const payload = {
  format: 'ENLearn-backup', version: 1, exportedAt: new Date().toISOString(),
  data: {
    books: [{ id: 'backup-book', title: 'Backup Book', author: 'Test', format: 'txt', chapters: [], addedAt: 1 }],
    progress: [{ key: 'backup-book:chapter:learn', bookId: 'backup-book', chapterId: 'chapter', mode: 'learn', pct: 42, updatedAt: 2 }],
    words: [{ word: 'resilient', addedAt: 3 }]
  }
};
await fs.writeFile(file, JSON.stringify(payload));
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:17321/index.html', { waitUntil: 'networkidle2', timeout: 30000 });
  await page.waitForFunction(() => typeof Store !== 'undefined' && typeof Dict !== 'undefined');
  await page.evaluate(async () => { await Store.put('meta', { key: 'onboarded', value: true }); document.getElementById('onboard-overlay').classList.add('hidden'); });
  const dictBefore = await page.evaluate(() => Store.count('dict'));
  await page.click('.nav-btn[data-nav="me"]');
  await page.waitForSelector('#view-me:not(.hidden)');
  await page.click('#btn-restore-backup');
  // Set input via Puppeteer file upload after the button opens the chooser.
  await page.$('#file-backup').then(el => el.uploadFile(file));
  await page.waitForSelector('#confirm-overlay:not(.hidden)', { timeout: 5000 });
  await page.click('#confirm-ok');
  await page.waitForFunction(async () => (await Store.get('books', 'backup-book'))?.title === 'Backup Book');
  const state = await page.evaluate(async () => ({
    book: await Store.get('books', 'backup-book'),
    progress: await Store.get('progress', 'backup-book:chapter:learn'),
    word: await Store.get('words', 'resilient'),
    dictCount: await Store.count('dict')
  }));
  if (!state.book || !state.progress || !state.word || state.dictCount !== dictBefore) throw new Error('restore verification failed: ' + JSON.stringify(state));
  const sanitized = await page.evaluate(() => {
    const html = Dict.renderEntry({ word: 'test', html: '<div onclick="alert(1)" style="background:url(https://attacker.invalid/x)"><b>Safe</b><script>alert(2)</script><img src=x onerror=alert(3)><a href="javascript:alert(4)">Link</a><iframe src="https://attacker.invalid"></iframe></div>' }, 'test');
    const host = document.createElement('div'); host.innerHTML = html;
    return { html: host.innerHTML, scripts: host.querySelectorAll('script,iframe,img,style').length, attrs: [...host.querySelectorAll('*')].some(el => [...el.attributes].some(a => /^on/i.test(a.name) || a.name === 'style' || a.name === 'href')) };
  });
  if (sanitized.scripts !== 0 || sanitized.attrs || !sanitized.html.includes('Safe')) throw new Error('MDX sanitization failed: ' + JSON.stringify(sanitized));
  console.log('PASS backup restore (books/progress/words replaced; dictionary preserved)');
  console.log('PASS untrusted MDX content sanitization');
} finally {
  await browser.close();
  await fs.rm(dir, { recursive: true, force: true });
}
