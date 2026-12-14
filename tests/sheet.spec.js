// Phase 2 check: the code sheet renders, prints to code-sheet.pdf, and the vendored
// ZXing polyfill decodes every one of K01..K24 from the rendered page.
import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const CODES = Array.from({ length: 24 }, (_, i) => 'K' + String(i + 1).padStart(2, '0'));
const live = !!process.env.BASE_URL;

test('code sheet renders K01-K24 and the polyfill decodes each one', async ({ page }) => {
  test.skip(live, 'the sheet is a local tool that needs node_modules');
  await page.setViewportSize({ width: 900, height: 1300 });
  await page.goto('tools/sheet.html');
  await expect(page.locator('body[data-ready="1"]')).toHaveCount(1);
  await expect(page.locator('.cell')).toHaveCount(24);

  // Each bar area must be at least 6 cm wide (96 CSS px per inch).
  const minPx = (60 / 25.4) * 96 - 0.5;
  const boxes = [];
  for (const code of CODES) {
    const box = await page.locator(`.cell[data-code="${code}"] .bars`).boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(minPx);
    boxes.push(box);
  }
  // 3 columns x 8 rows
  const xs = [...new Set(boxes.map((b) => Math.round(b.x)))];
  const ys = [...new Set(boxes.map((b) => Math.round(b.y)))];
  expect(xs.length).toBe(3);
  expect(ys.length).toBe(8);

  await page.addScriptTag({ url: '../vendor/barcode-detector-ponyfill.js' });
  await page.evaluate(() => {
    const base = new URL('../vendor/', location.href).href;
    window.BarcodeDetectionAPI.prepareZXingModule({
      overrides: { locateFile: (p, prefix) => (p.endsWith('.wasm') ? base + p : prefix + p) },
      fireImmediately: true,
    });
    window.__det = new window.BarcodeDetectionAPI.BarcodeDetector({ formats: ['code_128'] });
  });

  for (let i = 0; i < CODES.length; i++) {
    const b = boxes[i];
    const png = await page.screenshot({ clip: { x: b.x - 15, y: b.y - 10, width: b.width + 30, height: b.height + 20 } });
    const found = await page.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const res = await window.__det.detect(new Blob([bytes], { type: 'image/png' }));
      return res.map((r) => ({ value: r.rawValue, format: r.format }));
    }, png.toString('base64'));
    expect(found, `decoding ${CODES[i]}`).toEqual([{ value: CODES[i], format: 'code_128' }]);
  }

  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: fileURLToPath(new URL('../code-sheet.pdf', import.meta.url)), format: 'A4', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
});
