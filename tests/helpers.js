// Shared steps for the Playwright tests: they drive the real screens and feed scans
// through window.__scan, the same path the camera uses.
import { expect } from '@playwright/test';

export const CODES = { biscuit: '8901063010017', oil: '8901030865749', unknown: '8906002560016' };
export const APP = 'index.html?test=1&cam=0';

export async function openApp(page, url) {
  await page.goto(url || APP);
  await expect(page.locator('body[data-ready="1"]')).toHaveCount(1, { timeout: 30_000 });
}

export async function scan(page, code, hold) {
  return page.evaluate(([c, h]) => window.__scan(c, h), [code, !!hold]);
}

export async function tab(page, name) {
  await page.getByTestId('tab-' + name).click();
}

export async function lastEvent(page) {
  return page.evaluate(async () => {
    const list = await window.eventsForDay();
    return list[list.length - 1];
  });
}

// Register an item the way a person does: Items, + Add, scan, fill the form, save.
export async function register(page, code, f) {
  await tab(page, 'items');
  await page.getByTestId('items-add').click();
  await expect(page.getByTestId('addscan')).toBeVisible();
  await scan(page, code);
  await expect(page.getByTestId('itemform')).toBeVisible();
  await expect(page.getByTestId('f-code')).toContainText(code);
  await page.getByTestId('f-te').fill(f.te);
  await page.getByTestId('f-en').fill(f.en);
  await page.getByTestId('f-unit-' + f.unit).click();
  await page.getByTestId('f-sell').fill(f.sell);
  await page.getByTestId('f-buy').fill(f.buy);
  await page.getByTestId('f-stock').fill(f.stock);
  await page.getByTestId('f-save').click();
  await expect(page.getByTestId('itemform')).toHaveCount(0);
}

export async function keys(page, str) {
  for (const ch of str) {
    await page.getByTestId('key-' + (ch === '.' ? 'dot' : ch)).click();
  }
}

export async function save(page, totalText) {
  const btn = page.getByTestId('save');
  await expect(btn).toHaveText(new RegExp('SAVE\\s+' + totalText.replace(/[.₹,]/g, (m) => '\\' + m) + '$'));
  await btn.click();
  await expect(page.locator('#toast')).toHaveText('Saved ' + totalText);
  await expect(page.getByTestId('line')).toHaveCount(0);
}

export async function typeQtyOnTopLine(page, n) {
  await page.getByTestId('line').first().getByTestId('qty').click();
  await expect(page.getByTestId('keypad')).toBeVisible();
  await keys(page, String(n));
  await page.getByTestId('key-add').click();
  await expect(page.getByTestId('keypad')).toHaveCount(0);
}

export async function itemRow(page, name) {
  const row = page.locator(`[data-testid="item-row"][data-name="${name}"]`);
  return {
    stock: await row.getByTestId('i-stock').textContent(),
    stockRed: await row.getByTestId('i-stock').evaluate((el) => el.classList.contains('red')),
    sell: await row.getByTestId('i-sell').textContent(),
    avg: await row.getByTestId('i-avg').textContent(),
  };
}

// The section 6 setup plus B1..P2, checking every Expect value on the way.
export async function playDayScript(page) {
  await register(page, CODES.biscuit, { te: 'బిస్కెట్', en: 'Biscuit', unit: 'pc', sell: '10', buy: '8.50', stock: '24' });
  await register(page, CODES.oil, { te: 'నూనె', en: 'Oil 1L', unit: 'pc', sell: '150', buy: '130', stock: '10' });
  await register(page, 'K01', { te: 'చక్కెర', en: 'Sugar', unit: 'g', sell: '48', buy: '42', stock: '50' });
  await register(page, 'K02', { te: 'కందిపప్పు', en: 'Toor dal', unit: 'g', sell: '130', buy: '110', stock: '25' });
  await register(page, 'K03', { te: 'జీలకర్ర', en: 'Jeera', unit: 'g', sell: '400', buy: '320', stock: '1' });

  await tab(page, 'bill');

  // B1: scan Biscuit, tap its quantity, type 3
  await scan(page, CODES.biscuit);
  await typeQtyOnTopLine(page, 3);
  await save(page, '₹30');
  let e = await lastEvent(page);
  expect([e.total, e.cost, e.total - e.cost]).toEqual([3000, 2550, 450]);
  await tab(page, 'items');
  expect((await itemRow(page, 'Biscuit')).stock).toBe('21 pc');
  await tab(page, 'bill');

  // B2: K01 0.750, K02 0.350
  await scan(page, 'K01');
  await expect(page.getByTestId('keypad')).toBeVisible();
  await keys(page, '0.750');
  await expect(page.getByTestId('keyshow')).toHaveText('0.750 kg  =  ₹36.00');
  await page.getByTestId('key-add').click();
  await scan(page, 'K02');
  await keys(page, '0.350');
  await expect(page.getByTestId('keyshow')).toHaveText('0.350 kg  =  ₹45.50');
  await page.getByTestId('key-add').click();
  await expect(page.locator('#roundline')).toHaveText('₹81.50 + ₹0.50 round');
  await save(page, '₹82');
  e = await lastEvent(page);
  expect([e.sub, e.round, e.total, e.cost, e.total - e.cost]).toEqual([8150, 50, 8200, 7000, 1200]);

  // B3: K03, Money mode, ₹20
  await scan(page, 'K03');
  await page.getByTestId('mode-money').click();
  await keys(page, '20');
  await expect(page.getByTestId('keyshow')).toHaveText('₹20 = 50 g');
  await page.getByTestId('key-add').click();
  await save(page, '₹20');
  e = await lastEvent(page);
  expect([e.lines[0].qty, e.cost, e.total - e.cost]).toEqual([50, 1600, 400]);

  // B4: scan Oil 4 times, moving it out of view between scans
  for (let i = 0; i < 4; i++) {
    await scan(page, CODES.oil);
    await scan(page, CODES.oil, true); // still in view: must not add
  }
  await expect(page.getByTestId('line')).toHaveCount(1);
  await expect(page.getByTestId('line').first().getByTestId('qty')).toHaveText('4');
  await save(page, '₹600');
  e = await lastEvent(page);
  expect([e.total, e.cost, e.total - e.cost]).toEqual([60000, 52000, 8000]);
  const b4uid = e.uid;

  // P1: Stock In, Oil, 10 pc, ₹1,400
  await tab(page, 'stockin');
  await scan(page, CODES.oil);
  await expect(page.getByTestId('p-now')).toHaveText('now: 6 pc, ₹130.00');
  await page.getByTestId('p-qty').fill('10');
  await page.getByTestId('p-paid').fill('1400');
  await expect(page.getByTestId('p-per')).toHaveText('= ₹140.00 per pc (sells at ₹150)');
  await expect(page.getByTestId('p-per')).not.toHaveClass(/red/);
  await expect(page.getByTestId('p-avg')).toHaveText('New average cost: ₹136.25');
  await page.getByTestId('p-save').click();
  await expect(page.locator('#toast')).toHaveText('Saved: Oil 1L 16 pc, ₹136.25');

  // E1: edit Oil, selling price ₹160
  await tab(page, 'items');
  await page.locator('[data-testid="item-row"][data-name="Oil 1L"] [data-testid="item-open"]').click();
  await page.getByTestId('f-sell').fill('160');
  await page.getByTestId('f-save').click();
  await expect(page.locator('#toast')).toHaveText('Item saved');
  expect((await itemRow(page, 'Oil 1L')).sell).toBe('₹160');

  // B5: scan Oil, type quantity 8
  await tab(page, 'bill');
  await scan(page, CODES.oil);
  await typeQtyOnTopLine(page, 8);
  await save(page, '₹1,280');
  e = await lastEvent(page);
  expect([e.total, e.cost, e.total - e.cost]).toEqual([128000, 109000, 19000]);

  // H1: history stays frozen
  const b4 = await page.evaluate(async (uid) => (await window.eventsForDay()).find((x) => x.uid === uid), b4uid);
  expect([b4.lines[0].price, b4.cost]).toEqual([15000, 52000]);

  // B6: unregistered packet, Sell as Other ₹ 15, then Biscuit
  await scan(page, CODES.unknown);
  await expect(page.getByTestId('unknown')).toBeVisible();
  await expect(page.getByTestId('unknown-code')).toHaveText(CODES.unknown);
  await page.getByTestId('sell-other').click();
  await keys(page, '15');
  await page.getByTestId('key-add').click();
  await scan(page, CODES.biscuit);
  await save(page, '₹25');
  e = await lastEvent(page);
  expect([e.total, e.cost, e.total - 1500 - e.cost]).toEqual([2500, 850, 150]);
  expect(e.lines.find((l) => l.item == null)).toEqual({ item: null, amount: 1500, cost: null, code: CODES.unknown });

  // B7: K03, Money mode, ₹25
  await scan(page, 'K03');
  await page.getByTestId('mode-money').click();
  await keys(page, '25');
  await expect(page.getByTestId('keyshow')).toHaveText('₹25 = 63 g');
  await page.getByTestId('key-add').click();
  await save(page, '₹25');
  e = await lastEvent(page);
  expect([e.lines[0].qty, e.cost, e.total - e.cost]).toEqual([63, 2016, 484]);

  // B8: Biscuit, quantity 22 with only 20 left
  await scan(page, CODES.biscuit);
  await typeQtyOnTopLine(page, 22);
  await save(page, '₹220');
  e = await lastEvent(page);
  expect([e.total, e.cost]).toEqual([22000, 18700]);
  await tab(page, 'items');
  const bisc = await itemRow(page, 'Biscuit');
  expect(bisc.stock).toBe('-2 pc');
  expect(bisc.stockRed).toBe(true);

  // P2: Stock In, Biscuit, 24 pc, ₹216: average resets to ₹9.00
  await tab(page, 'stockin');
  await scan(page, CODES.biscuit);
  await expect(page.getByTestId('p-now')).toHaveText('now: -2 pc, ₹8.50');
  await page.getByTestId('p-qty').fill('24');
  await page.getByTestId('p-paid').fill('216');
  await expect(page.getByTestId('p-per')).toHaveText('= ₹9.00 per pc (sells at ₹10)');
  await expect(page.getByTestId('p-avg')).toHaveText('New average cost: ₹9.00');
  await page.getByTestId('p-save').click();
  await expect(page.locator('#toast')).toHaveText('Saved: Biscuit 22 pc, ₹9.00');
}

export async function expectEndState(page) {
  await tab(page, 'items');
  expect(await itemRow(page, 'Biscuit')).toEqual({ stock: '22 pc', stockRed: false, sell: '₹10', avg: '₹9.00' });
  expect(await itemRow(page, 'Oil 1L')).toEqual({ stock: '8 pc', stockRed: false, sell: '₹160', avg: '₹136.25' });
  expect(await itemRow(page, 'Sugar')).toEqual({ stock: '49.25 kg', stockRed: false, sell: '₹48', avg: '₹42.00' });
  expect(await itemRow(page, 'Toor dal')).toEqual({ stock: '24.65 kg', stockRed: false, sell: '₹130', avg: '₹110.00' });
  expect(await itemRow(page, 'Jeera')).toEqual({ stock: '0.887 kg', stockRed: false, sell: '₹400', avg: '₹320.00' });
}

export async function expectToday(page, bills) {
  await tab(page, 'today');
  await expect(page.getByTestId('t-bills')).toHaveText(String(bills || 8));
  if (!bills || bills === 8) {
    await expect(page.getByTestId('t-sales')).toHaveText('₹2,282.00');
    await expect(page.getByTestId('t-other')).toHaveText('₹15.00');
    await expect(page.getByTestId('t-cost')).toHaveText('₹1,937.16');
    await expect(page.getByTestId('t-profit')).toHaveText('₹329.84');
  }
}
