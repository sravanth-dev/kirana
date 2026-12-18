// Phase 7: backup holds 5 items and 15 events; restore in a fresh browser context
// reproduces the Today screen; undo B8 after P2 gives 44 biscuits at ₹8.75; add barcode.
import { test, expect, shopOff } from './fixtures.js';
import { readFile } from 'node:fs/promises';
import { openApp, playDayScript, expectEndState, expectToday, tab, scan, itemRow, save, CODES } from './helpers.js';

test('backup, restore in a fresh context, undo, add barcode', async ({ page, browser }, testInfo) => {
  await openApp(page);
  await playDayScript(page);
  await tab(page, 'today');
  await expect(page.getByTestId('t-backup')).toHaveText('Last backup: never');
  await expect(page.getByTestId('t-backup')).toHaveClass(/red/);
  await expect(page.getByTestId('t-storage')).toHaveText(/^Storage protected: (yes|no)$/);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup').click()]);
  expect(download.suggestedFilename()).toMatch(/^grocery-billing-backup-\d{4}-\d\d-\d\d-\d{4}\.txt$/);
  const path = testInfo.outputPath('backup.txt');
  await download.saveAs(path);
  const data = JSON.parse(await readFile(path, 'utf8'));
  expect(data.app).toBe('kirana');
  expect(data.items.length).toBe(5);
  expect(data.events.length).toBe(15);
  const types = {};
  for (const e of data.events) types[e.type] = (types[e.type] || 0) + 1;
  expect(types).toEqual({ opening: 5, sale: 8, purchase: 2 });
  await expect(page.getByTestId('t-backup')).toHaveText(/^Last backup: today \d\d:\d\d \(file\)$/);
  await expect(page.getByTestId('t-backup')).not.toHaveClass(/red/);
  await expect(page.getByTestId('restore-file')).toHaveCount(0); // not offered on a non-empty app

  // Restore in a fresh browser context (a new phone, or Chrome's data cleared)
  const ctx = await browser.newContext(testInfo.project.use);
  await shopOff(ctx);
  const p2 = await ctx.newPage();
  await openApp(p2);
  await tab(p2, 'today');
  await expect(p2.getByTestId('t-bills')).toHaveText('0');
  await p2.getByTestId('restore-file').setInputFiles(path);
  await expect(p2.locator('#toast')).toHaveText('Restored 5 items, 15 records');
  await expectToday(p2);
  await expectEndState(p2);
  const rb = await p2.evaluate(() => window.rebuildFromEvents());
  expect(rb.matches).toBe(true);
  // a second restore is refused: the app is no longer empty
  const refused = await p2.evaluate(async (d) => { try { await window.kirana.importAll(d); return 'ok'; } catch (e) { return e.message; } }, data);
  expect(refused).toMatch(/only works on an empty app/);
  await ctx.close();

  // Undo B8 (the last bill), after P2
  await tab(page, 'today');
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('undo-note')).toContainText('Tap again to undo the bill of ₹220');
  await page.getByTestId('undo').click();
  await expect(page.locator('#toast')).toHaveText('Undone ₹220');
  await expect(page.getByTestId('t-bills')).toHaveText('7');
  await tab(page, 'items');
  expect(await itemRow(page, 'Biscuit')).toEqual({ stock: '44 pc', stockRed: false, sell: '₹10', avg: '₹8.75' });
  const ev = await page.evaluate(async () => (await window.eventsForDay()).pop());
  expect(ev.type).toBe('void');
  expect(ev.lines[0]).toMatchObject({ qty: -22, amount: -22000, cost: -18700, price: 1000 });
  expect(await page.evaluate(() => window.rebuildFromEvents().then((r) => r.matches))).toBe(true);

  // Add barcode: a new pack design for Biscuit
  await page.locator('[data-testid="item-row"][data-name="Biscuit"] [data-testid="item-open"]').click();
  await page.getByTestId('f-addcode').click();
  await expect(page.getByTestId('addcode')).toBeVisible();
  await scan(page, '8901063099999');
  await expect(page.locator('#toast')).toHaveText('Barcode added');
  await expect(page.getByTestId('f-code')).toHaveText(`Code ${CODES.biscuit}, 8901063099999`);
  await page.getByTestId('f-cancel').click();
  await tab(page, 'bill');
  await scan(page, '8901063099999');
  await expect(page.getByTestId('line')).toHaveCount(1);
  await save(page, '₹10');
});
