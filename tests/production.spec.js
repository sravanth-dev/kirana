// Production checks: the tab bar stays on screen when the visible height is short
// (Android Chrome's address bar), the backup reminder, and disabled buttons look disabled.
import { test, expect } from '@playwright/test';
import { openApp, register, tab, scan, save, CODES } from './helpers.js';

test('the tab bar and SAVE stay inside the visible screen at any height', async ({ page }) => {
  for (const [w, hgt] of [[393, 851], [360, 560], [320, 480], [412, 700]]) {
    await page.setViewportSize({ width: w, height: hgt });
    await openApp(page);
    for (const id of ['tab-bill', 'tab-today', 'save']) {
      const b = await page.getByTestId(id).boundingBox();
      expect(b.y + b.height, id + ' at ' + w + 'x' + hgt).toBeLessThanOrEqual(hgt + 0.5);
    }
    expect(await page.evaluate(() => document.body.getBoundingClientRect().height)).toBeCloseTo(hgt, 0);
  }
  // the visible height shrinks after load (address bar appears): the app follows
  await page.setViewportSize({ width: 393, height: 700 });
  await page.setViewportSize({ width: 393, height: 600 });
  const nav = await page.getByTestId('tab-items').boundingBox();
  expect(nav.y + nav.height).toBeLessThanOrEqual(600.5);
  await tab(page, 'items');
  await expect(page.getByTestId('items-add')).toBeVisible();
});

test('backup reminder shows when there is data and no backup today', async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId('backup-banner')).toBeHidden();
  await register(page, CODES.biscuit, { te: 'బిస్కెట్', en: 'Biscuit', unit: 'pc', sell: '10', buy: '8.50', stock: '24' });
  await expect(page.getByTestId('backup-banner')).toBeVisible();
  await tab(page, 'bill');
  await scan(page, CODES.biscuit);
  await save(page, '₹10');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup-banner').click()]);
  expect(download.suggestedFilename()).toMatch(/\.txt$/);
  await expect(page.getByTestId('backup-banner')).toBeHidden();
});

test('disabled buttons look disabled; Today shows space and storage lines', async ({ page }) => {
  await openApp(page);
  await tab(page, 'today');
  const undo = page.getByTestId('undo');
  await expect(undo).toBeDisabled();
  expect(await undo.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(136, 136, 136)');
  await expect(page.getByTestId('t-storage')).toHaveText(/^Storage protected: (yes|no)$/);
  await expect(page.getByTestId('t-space')).toHaveText(/^Data \d+ MB · free for the app \d+ (MB|GB)$/);
});
