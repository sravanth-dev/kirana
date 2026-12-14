// Phase 8: the app reloads offline from the service worker cache and saves a scanned bill;
// with the CPU slowed 6x, every tap updates the cart within 100 ms.
import { test, expect } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { openApp, register, scan, tab, save, keys, CODES } from './helpers.js';

const root = new URL('../', import.meta.url);

test('service worker precaches every app file and matches the app version', () => {
  const sw = readFileSync(new URL('sw.js', root), 'utf8');
  const app = readFileSync(new URL('js/app.js', root), 'utf8');
  const v1 = sw.match(/const VERSION = '([^']+)'/)[1];
  const v2 = app.match(/export const VERSION = '([^']+)'/)[1];
  expect(v1).toBe(v2);
  expect(sw).not.toMatch(/skipWaiting\(/);
  const list = JSON.parse('[' + sw.match(/const FILES = \[([\s\S]*?)\];/)[1].replace(/'/g, '"').replace(/,\s*$/, '') + ']');
  const want = ['index.html', 'scan-test.html', 'manifest.json'];
  for (const dir of ['css', 'js', 'vendor', 'icons']) {
    for (const f of readdirSync(new URL(dir + '/', root))) if (!/LICENSE/.test(f)) want.push(dir + '/' + f);
  }
  for (const f of want) expect(list, f).toContain(f);
});

test('offline reload: app loads, a scanned bill saves', async ({ page, context }) => {
  await openApp(page);
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
    }
    return reg.active.state;
  });
  await register(page, CODES.biscuit, { te: 'బిస్కెట్', en: 'Biscuit', unit: 'pc', sell: '10', buy: '8.50', stock: '24' });
  await register(page, 'K01', { te: 'చక్కెర', en: 'Sugar', unit: 'g', sell: '48', buy: '42', stock: '50' });

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('body[data-ready="1"]')).toHaveCount(1, { timeout: 30_000 });
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  // the polyfill and its .wasm come from the cache too
  const det = await page.evaluate(async () => {
    const m = await import('./js/detector.js');
    const d = await m.getDetectorClass(true);
    return (await d.Detector.getSupportedFormats()).includes('code_128');
  });
  expect(det).toBe(true);
  await tab(page, 'bill');
  await scan(page, CODES.biscuit);
  await scan(page, 'K01');
  await keys(page, '0.5');
  await page.getByTestId('key-add').click();
  await save(page, '₹34');
  await tab(page, 'today');
  await expect(page.getByTestId('t-bills')).toHaveText('1');
  await context.setOffline(false);
});

test('with the CPU slowed 6x, every tap updates the cart within 100 ms', async ({ page, context }) => {
  await openApp(page);
  await register(page, CODES.biscuit, { te: 'బిస్కెట్', en: 'Biscuit', unit: 'pc', sell: '10', buy: '8.50', stock: '24' });
  await register(page, CODES.oil, { te: 'నూనె', en: 'Oil 1L', unit: 'pc', sell: '150', buy: '130', stock: '10' });
  await register(page, 'K01', { te: 'చక్కెర', en: 'Sugar', unit: 'g', sell: '48', buy: '42', stock: '50' });
  for (let i = 2; i <= 12; i++) {
    await register(page, 'K' + String(i).padStart(2, '0'), { te: 'వస్తువు ' + i, en: 'Item ' + i, unit: 'pc', sell: String(10 + i), buy: '5', stock: '100' });
  }
  await tab(page, 'bill');

  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });

  // Latency of one tap: from the input event's timestamp to the next animation frame
  // after the cart has changed.
  await page.evaluate(() => {
    window.__lat = [];
    const cart = document.getElementById('cart');
    document.addEventListener('click', (e) => {
      const t0 = e.timeStamp;
      const label = (e.target.closest('[data-testid]') || e.target).getAttribute('data-testid');
      const before = cart.innerHTML + document.getElementById('btn-save').textContent;
      requestAnimationFrame(() => {
        const changed = (cart.innerHTML + document.getElementById('btn-save').textContent) !== before;
        window.__lat.push({ label, ms: performance.now() - t0, changed });
      });
    }, true);
  });
  const scanLatency = async (code) => page.evaluate(async (c) => {
    const t0 = performance.now();
    window.__scan(c);
    await new Promise((r) => requestAnimationFrame(r));
    return performance.now() - t0;
  }, code);

  const scans = [];
  for (let i = 2; i <= 12; i++) scans.push(await scanLatency('K' + String(i).padStart(2, '0')));
  scans.push(await scanLatency(CODES.biscuit));
  scans.push(await scanLatency(CODES.oil));
  scans.push(await scanLatency(CODES.biscuit));

  // A tap is a raw mouse click at the element's centre (page.mouse), so the timing holds
  // only the browser's input handling and the app; a locator click() would also run
  // Playwright's own hit-target checks inside the same event dispatch.
  const tap = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const b = await locator.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  };
  const line = page.getByTestId('line').first();
  for (let i = 0; i < 5; i++) await tap(line.getByTestId('plus'));
  for (let i = 0; i < 3; i++) await tap(line.getByTestId('minus'));
  await tap(page.getByTestId('line').nth(3).getByTestId('remove'));
  await scan(page, 'K01');
  for (const ch of '1.25') await tap(page.getByTestId('key-' + (ch === '.' ? 'dot' : ch)));
  await tap(page.getByTestId('key-add'));
  await tap(page.getByTestId('line').first().getByTestId('remove'));

  const taps = await page.evaluate(() => window.__lat);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const cartTaps = taps.filter((t) => ['plus', 'minus', 'remove', 'key-add'].includes(t.label));
  console.log('scan ms', scans.map(Math.round).join(' '));
  console.log('tap ms', taps.map((t) => t.label + ':' + Math.round(t.ms)).join(' '));
  expect(cartTaps.length).toBe(11);
  for (const t of cartTaps) expect(t.changed, t.label).toBe(true);
  for (const t of taps) expect(t.ms, t.label).toBeLessThan(100);
  for (const s of scans) expect(s).toBeLessThan(100);
});
