// Today: each bill on its own, under the same day totals.
import { test, expect } from '@playwright/test';
import { openApp, playDayScript, tab } from './helpers.js';

test('Today lists each bill with its total and profit, and opens one to show its items', async ({ page }) => {
  await openApp(page);
  await playDayScript(page);
  await tab(page, 'today');
  await expect(page.getByTestId('t-bills')).toHaveText('8'); // the dashboard is as before
  await expect(page.getByTestId('bill-list')).toHaveCount(0); // closed until asked

  await page.getByTestId('bills-toggle').click();
  await expect(page.getByTestId('bills-toggle')).toContainText('Hide bills (8)');
  const rows = page.getByTestId('bill-row');
  await expect(rows).toHaveCount(8);
  await expect(rows.first()).toHaveAttribute('data-no', '8'); // newest first

  // B2 from section 6: K01 0.750 kg + K02 0.350 kg = ₹82 after rounding, profit ₹12
  const b2 = page.locator('[data-testid="bill-row"][data-no="2"]');
  await expect(b2.getByTestId('b-total')).toHaveText('₹82');
  await expect(b2.getByTestId('b-sub')).toHaveText('2 items · profit ₹12.00');
  await b2.click();
  const lines = page.getByTestId('bill-lines');
  await expect(lines).toHaveCount(1);
  await expect(lines).toContainText('0.750 kg');
  await expect(lines).toContainText('₹36.00');
  await expect(lines).toContainText('0.350 kg');
  await expect(lines).toContainText('₹45.50');
  await expect(lines).toContainText('Rounding₹0.50');
  await expect(lines.getByTestId('b-profit')).toHaveText('₹12.00');

  // the bills' own totals add up to the dashboard
  const sumOfBills = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="b-total"]'))
    .reduce((s, el) => s + Number(el.textContent.replace(/[₹,]/g, '')), 0));
  expect('₹' + sumOfBills.toLocaleString('en-IN') + '.00').toBe(await page.getByTestId('t-sales').textContent());

  // undo the last bill: it stays in the list, marked, and leaves the totals
  await page.getByTestId('undo').click();
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('t-bills')).toHaveText('7');
  await expect(page.getByTestId('bills-toggle')).toContainText('(7)');
  await expect(rows).toHaveCount(8);
  await expect(rows.first().getByTestId('b-sub')).toHaveText('Undone, not counted');

  // close it again
  await b2.click();
  await expect(page.getByTestId('bill-lines')).toHaveCount(0);
  await page.getByTestId('bills-toggle').click();
  await expect(page.getByTestId('bill-list')).toHaveCount(0);
});
