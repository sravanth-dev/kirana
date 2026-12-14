// Phase 6: the whole section 6 day script through the real screens, scans via __scan.
import { test, expect } from '@playwright/test';
import { openApp, playDayScript, expectEndState, expectToday } from './helpers.js';

test('day script through the screens gives section 6 numbers', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await playDayScript(page);
  await expectEndState(page);
  await expectToday(page);

  // Console checks: rebuildFromEvents matches; conservation gap is ₹1.00
  const rb = await page.evaluate(() => window.rebuildFromEvents());
  expect(rb.diffs).toEqual([]);
  expect(rb.matches).toBe(true);
  const gap = await page.evaluate(async () => {
    const core = await import('./js/core.js');
    const items = await window.kirana.listItems(true);
    const units = Object.fromEntries(items.map((i) => [i.id, i.unit]));
    const t = core.dayTotals(await window.eventsForDay(), units);
    const closing = items.reduce((s, i) => s + core.stockValue(i.stock, i.avg_cost, i.unit), 0);
    return { opening: t.opening, purchases: t.purchases, cost: t.cost, closing, gap: t.opening + t.purchases - t.cost - closing };
  });
  expect(gap).toEqual({ opening: 667400, purchases: 161600, cost: 193716, closing: 635184, gap: 100 });
  expect(errors).toEqual([]);
});

test('keypad open: scans add nothing; + Add on a registered code opens that item', async ({ page }) => {
  await openApp(page);
  const { register, scan, tab, CODES } = await import('./helpers.js');
  await register(page, 'K01', { te: 'చక్కెర', en: 'Sugar', unit: 'g', sell: '48', buy: '42', stock: '50' });
  await tab(page, 'bill');
  await scan(page, 'K01');
  await expect(page.getByTestId('keypad')).toBeVisible();
  expect(await scan(page, CODES.biscuit)).toBe(null);
  expect(await scan(page, 'K01')).toBe(null);
  await page.getByTestId('key-cancel').click();
  await expect(page.getByTestId('line')).toHaveCount(0);
  await tab(page, 'items');
  await page.getByTestId('items-add').click();
  await scan(page, 'K01');
  await expect(page.getByTestId('f-te')).toHaveValue('చక్కెర');
  await expect(page.getByTestId('f-buy')).toHaveCount(0); // edit form: no stock or cost fields
});
