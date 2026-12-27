#!/usr/bin/env node
/** Screenshot of a page of the siege server: node promo/siege/probe.mjs "<path+query>" <out.jpg> [WxH] */
import { chromium } from 'playwright';

const [path, out, size = '1600x900'] = process.argv.slice(2);
const [width, height] = size.split('x').map(Number);
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
const page = await browser.newPage({ viewport: { width, height } });
page.on('pageerror', (e) => console.log('ERR', e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.text().startsWith('[siege]')) console.log(m.type(), m.text()); });
await page.goto(`http://localhost:5191/promo/siege/${path}`);
await page.waitForFunction(() => window.__probe, null, { timeout: 120000 });
console.log(JSON.stringify(await page.evaluate(() => window.__probe), null, process.env.WIDE ? 1 : 0).replace(/\},"/g, '},\n"'));
await page.screenshot({ path: out, type: 'jpeg', quality: 88 });
await browser.close();
