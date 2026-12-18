// Deleting an item and correcting its buying price, through the screens.
import { test, expect } from '@playwright/test';
import { openApp, playDayScript, register, tab, scan, save, itemRow, CODES } from './helpers.js';

test('delete takes two taps, frees the barcode and keeps the history', async ({ page }) => {
  await openApp(page);
  await playDayScript(page);
  await tab(page, 'items');
  const row = page.locator('[data-testid="item-row"][data-name="Biscuit"]');
  await row.getByTestId('item-delete').click();
  await expect(row.getByTestId('item-delete')).toContainText('Tap again');
  await expect(row).toHaveCount(1); // one tap deletes nothing
  await row.getByTestId('item-delete').click();
  await expect(page.locator('#toast')).toHaveText('Deleted Biscuit');
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId('item-row')).toHaveCount(4);

  // its barcode is now unknown on the Bill screen
  await tab(page, 'bill');
  await scan(page, CODES.biscuit);
  await expect(page.getByTestId('unknown')).toBeVisible();
  await page.getByTestId('unknown-cancel').click();

  // and can be registered again
  await register(page, CODES.biscuit, { te: 'బిస్కెట్', en: 'Biscuit', unit: 'pc', sell: '12', buy: '10', stock: '6' });
  expect((await itemRow(page, 'Biscuit')).stock).toBe('6 pc');

  // past bills and the Today totals are untouched
  await tab(page, 'today');
  await expect(page.getByTestId('t-bills')).toHaveText('8');
  await expect(page.getByTestId('t-sales')).toHaveText('₹2,282.00');
  expect((await page.evaluate(() => window.rebuildFromEvents())).matches).toBe(true);
});

test('a single delete tap times out and resets', async ({ page }) => {
  await openApp(page);
  await register(page, 'K01', { te: 'చక్కెర', en: 'Sugar', unit: 'g', sell: '48', buy: '42', stock: '50' });
  const del = page.locator('[data-testid="item-row"][data-name="Sugar"]').getByTestId('item-delete');
  await del.click();
  await expect(del).toContainText('Tap again');
  await expect(del).toContainText('Delete', { timeout: 6000 });
  await expect(del).not.toContainText('Tap again');
});

test('correct the buying price per unit or as a total for all stock', async ({ page }) => {
  await openApp(page);
  await playDayScript(page);
  await tab(page, 'items');

  // Oil: 8 pc at ₹136.25 = ₹1,090.00 total. Type a new total of ₹1,120 -> ₹140.00 each.
  await page.locator('[data-testid="item-row"][data-name="Oil 1L"] [data-testid="item-open"]').click();
  await expect(page.getByTestId('f-cost')).toHaveValue('136.25');
  await expect(page.getByTestId('f-cost-total')).toHaveValue('1090');
  await page.getByTestId('f-cost-total').fill('1120');
  await expect(page.getByTestId('f-cost')).toHaveValue('140');
  await page.getByTestId('f-save').click();
  await expect(page.locator('#toast')).toHaveText('Item saved');
  expect(await itemRow(page, 'Oil 1L')).toEqual({ stock: '8 pc', stockRed: false, sell: '₹160', avg: '₹140.00' });

  // Sugar per kg: 49.25 kg; type ₹44 per kg -> total ₹2,167
  await page.locator('[data-testid="item-row"][data-name="Sugar"] [data-testid="item-open"]').click();
  await page.getByTestId('f-cost').fill('44');
  await expect(page.getByTestId('f-cost-total')).toHaveValue('2167');
  await page.getByTestId('f-save').click();
  await expect(page.locator('#sheet')).toBeHidden(); // saved and the list redrawn
  expect((await itemRow(page, 'Sugar')).avg).toBe('₹44.00');

  const ev = await page.evaluate(async () => (await window.eventsForDay()).filter((e) => e.type === 'cost'));
  expect(ev.map((e) => [e.avg_before, e.avg_after, e.value_change])).toEqual([[13625, 14000, 3000], [4200, 4400, 9850]]);
  expect((await page.evaluate(() => window.rebuildFromEvents())).matches).toBe(true);

  // the next sale is costed at the new price; past bills keep theirs
  await tab(page, 'bill');
  await scan(page, CODES.oil);
  await save(page, '₹160');
  const last = await page.evaluate(async () => (await window.eventsForDay()).pop());
  expect(last.cost).toBe(14000);
  await tab(page, 'today');
  await expect(page.getByTestId('t-bills')).toHaveText('9');
  await expect(page.getByTestId('t-cost')).toHaveText('₹2,077.16'); // ₹1,937.16 + ₹140

  // editing names only does not create a cost event
  await tab(page, 'items');
  await page.locator('[data-testid="item-row"][data-name="Jeera"] [data-testid="item-open"]').click();
  await page.getByTestId('f-te').fill('జీలకర్ర (కొత్త)');
  await page.getByTestId('f-save').click();
  const costEvents = await page.evaluate(async () => (await window.eventsForDay()).filter((e) => e.type === 'cost').length);
  expect(costEvents).toBe(2);
});
