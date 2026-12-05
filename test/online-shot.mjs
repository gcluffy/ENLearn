/* 视觉验证：在线书库（真实 GitHub 目录 + 真实下载导入） */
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

// 打开在线书库菜单 → 纽约客
await page.click('#btn-nav-online');
await page.waitForSelector('#view-online:not(.hidden)');
await sleep(300);
await page.screenshot({ path: path.join(SHOTS, '11-online-menu.png') });
await page.click('.nav-sub-item[data-source="new_yorker"]');
await page.waitForSelector('#online-grid .issue-card', { timeout: 30000 });
await sleep(400);
const n = (await page.$$('#online-grid .issue-card')).length;
const status = await page.$eval('#online-status', el => el.textContent);
console.log('issues:', n, '| status:', status);
await page.screenshot({ path: path.join(SHOTS, '12-online-list.png') });

// 导入最新一期（后端磁盘缓存已预热，下载应很快）
await page.click('#online-grid .issue-card .issue-btn');
await page.waitForFunction(() => {
  const c = document.querySelector('#online-grid .issue-card');
  return c && c.classList.contains('imported');
}, { timeout: 60000 });
await sleep(400);
await page.screenshot({ path: path.join(SHOTS, '13-online-imported.png') });

// 打开已导入期刊 → 真实章节列表
await page.click('#online-grid .issue-card');
await page.waitForSelector('#view-chapters:not(.hidden)', { timeout: 10000 });
await sleep(300);
const chTitle = await page.$eval('#chapters-title', el => el.textContent);
const chCount = (await page.$$('.chapter-item')).length;
console.log('book:', chTitle, '| chapters:', chCount);
await page.screenshot({ path: path.join(SHOTS, '14-newyorker-chapters.png') });

await browser.close();
console.log('OK');
