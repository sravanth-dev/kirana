// Phase 2: the scan test page loads, finds a detector and lists the supported formats.
import { test, expect } from '@playwright/test';

test('scan test page lists formats from a detector', async ({ page }) => {
  await page.goto('scan-test.html');
  await expect(page.locator('#source')).toHaveText(/built-in|polyfill/, { timeout: 30_000 });
  await expect(page.locator('#formats')).toContainText('code_128');
  await expect(page.locator('#formats')).toContainText('ean_13');
  await expect(page.locator('#chrome')).not.toHaveText('–');
});
