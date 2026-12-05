/* 设计走查截图：主题 / 搜索 / 继续学习 / 显示弹层 / 选中高亮 */
import puppeteer from 'puppeteer-core';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:17321/index.html';
const SHOTS = path.resolve('test/shots');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
const shot = name => page.screenshot({ path: path.join(SHOTS, name) });

try {
  await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 30000 });
  await page.waitForSelector('.book-card');
  await shot('d1-library-dark.png');

  await page.click('.book-card');
  await page.waitForSelector('#view-chapters:not(.hidden)');
  await shot('d2-chapters.png');

  await page.click('.chapter-item');
  await page.waitForSelector('#view-reader:not(.hidden)');
  await page.keyboard.type('Alice was beginning to get', { delay: 6 });
  // 选中一段文字，检查高亮是否连续
  await page.evaluate(() => {
    const p = document.querySelectorAll('#reader-text .para')[1] || document.querySelector('#reader-text .para');
    const range = document.createRange();
    range.selectNodeContents(p);
    const sel = window.getSelection();
    sel.removeAllRanges(); sel.addRange(range);
  });
  await sleep(150);
  await shot('d3-selection.png');
  await page.evaluate(() => window.getSelection().removeAllRanges());

  await page.click('#btn-display');
  await sleep(150);
  await shot('d4-display-pop.png');
  await page.keyboard.press('Escape'); // 关弹层
  await sleep(100);
  const popClosed = await page.$eval('#display-pop', el => el.classList.contains('hidden'));
  await page.keyboard.press('Escape'); // 返回章节
  await page.waitForSelector('#view-chapters:not(.hidden)');
  await shot('d5-chapters-progress.png');
  await page.click('#btn-back-library');
  await page.waitForSelector('#view-library:not(.hidden)');
  await sleep(300);
  const ccVisible = await page.$eval('#continue-card', el => !el.classList.contains('hidden'));
  await shot('d6-continue.png');

  await page.type('#book-search', 'alice', { delay: 10 });
  await sleep(300);
  const hitCount = (await page.$$('.book-card')).length;
  await shot('d7-search.png');
  await page.$eval('#book-search', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(300);

  await page.click('#btn-theme'); // light
  await sleep(150);
  await shot('d8-library-light.png');
  await page.click('.book-card');
  await page.waitForSelector('#view-chapters:not(.hidden)');
  await page.click('.chapter-item');
  await page.waitForSelector('#view-reader:not(.hidden)');
  await page.keyboard.type('Alice was', { delay: 6 });
  await shot('d9-reader-light.png');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#view-chapters:not(.hidden)');
  await page.click('#btn-back-library');
  await page.click('#btn-theme'); // sepia
  await sleep(150);
  await page.click('.book-card');
  await page.waitForSelector('#view-chapters:not(.hidden)');
  await page.click('.chapter-item');
  await page.waitForSelector('#view-reader:not(.hidden)');
  await page.keyboard.type('Alice was', { delay: 6 });
  await shot('d10-reader-sepia.png');

  console.log(JSON.stringify({ popClosed, ccVisible, hitCount }));
} finally {
  await browser.close();
}
