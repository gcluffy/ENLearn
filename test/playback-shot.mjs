/* 真实播放验证：连本地 /tts（exe 或 enlearn.py），播放整段并截图逐词高亮 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:17321/index.html';
const SHOTS = path.resolve('test/shots');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 900 });
page.on('console', m => console.log('PAGE:', m.text()));
page.on('requestfailed', r => console.log('REQFAIL:', r.url().slice(0, 80), r.failure() && r.failure().errorText));
page.on('response', r => { if (r.url().includes('/tts')) console.log('TTS resp:', r.status()); });
await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 30000 });
await page.waitForSelector('.book-card', { timeout: 10000 });
await page.click('.book-card');
await page.waitForSelector('#view-chapters:not(.hidden)');
await page.click('.chapter-item');
await page.waitForSelector('#view-reader:not(.hidden)');

await page.click('#btn-play');
await sleep(2000);
const probe = await page.evaluate(async () => {
  const p = document.querySelector('#reader-text .para');
  const text = (p.dataset.src || p.textContent).replace(/\s+/g, ' ').trim();
  const res = await TTS.audio(text);
  return { text: text.slice(0, 40), res: res ? { words: res.words.length, url: res.url.slice(0, 30) } : null };
});
console.log('probe:', JSON.stringify(probe));
const info = await page.evaluate(() => {
  const w = document.querySelector('#reader-text .word.speaking');
  const para = document.querySelector('#reader-text .para.playing');
  return {
    speaking: w ? w.dataset.w : null,
    speakingIdx: w ? +w.dataset.i : null,
    paraPlaying: !!para,
    speedBtn: document.getElementById('btn-speed').textContent,
  };
});
console.log('playback state:', JSON.stringify(info));
await page.screenshot({ path: path.join(SHOTS, '7-playback.png') });

// 速度按钮循环
await page.click('#btn-speed');
const spd = await page.$eval('#btn-speed', el => el.textContent);
console.log('speed after click:', spd);

await page.click('#btn-play'); // 暂停
await sleep(200);
await page.screenshot({ path: path.join(SHOTS, '8-playback-paused.png') });

await browser.close();
if (!info.speaking || !info.paraPlaying) { console.log('FAIL: no word highlight'); process.exit(1); }
console.log('OK');
