/* 视觉验证：背单词卡片（真实例句）+ 书架管理模式 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:17321/index.html';
const SHOTS = path.resolve('test/shots');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 30000 });
await page.waitForSelector('.book-card', { timeout: 10000 });

// 导入 Eudic 词库子集，复现「离线词典查词通过」场景
const eudicB64 = fs.readFileSync(path.resolve('test/fixtures/ecdict-subset.eudic')).toString('base64');
await page.evaluate(async b64 => {
  const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  await Dict.importFile(new File([bytes], 'ecdict-subset.eudic'));
}, eudicB64);

await page.evaluate(async () => { await Words.toggle('beginning'); await Words.toggle('hello'); });
await page.click('.nav-btn[data-nav="words"]');
await page.waitForSelector('#words-card .wc-word', { timeout: 8000 });
await sleep(2500); // 等真实例句加载
const ex = await page.$$eval('#words-card .wc-example', els => els.length);
const hl = await page.$$eval('#words-card .ex-hl', els => els.map(e => e.textContent));
console.log('examples:', ex, 'highlighted:', hl.join(','));
await page.screenshot({ path: path.join(SHOTS, '9-words.png') });

await page.click('.nav-btn[data-nav="library"]');
await page.waitForSelector('#view-library:not(.hidden)');
await page.click('#btn-manage-books');
await sleep(300);
await page.click('#book-grid .book-card');
await sleep(200);
await page.screenshot({ path: path.join(SHOTS, '10-manage.png') });
await browser.close();
console.log('OK');
