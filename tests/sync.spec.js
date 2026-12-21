// Sync between phones, against a fake Google sign-in and a fake Firebase (Auth and
// Firestore REST) that apply the same rules as firestore.rules: one Google account is one
// shop, an account reads and adds only its own shop's records, never changes one.
import { test, expect, shopOff } from './fixtures.js';
import { openApp, register, tab, scan, save, itemRow, keys, CODES } from './helpers.js';

test.use({ serviceWorkers: 'block' });

const OWNER = 'shop@example.com';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS' };

function fakeFirebase() {
  const docs = new Map(); // name -> { name, fields }
  let ms = Date.UTC(2026, 11, 18, 4, 0, 0);
  const at = () => new Date(++ms).toISOString().replace('Z', '000Z'); // like Firestore: microseconds
  return { docs, at };
}

async function wire(ctx, fb, email) {
  await ctx.addInitScript((e) => { window.__gsiEmail = e; }, email);
  await ctx.route('**/js/config.js', (r) => r.fulfill({ contentType: 'text/javascript',
    body: "export const GOOGLE_CLIENT_ID = 'test.apps.googleusercontent.com';\nexport const FIREBASE = { apiKey: 'test-key', projectId: 'shop' };" }));
  await ctx.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'text/javascript', body: `
    window.google = { accounts: {
      oauth2: { initTokenClient: function () { return { requestAccessToken: function () {} }; } },
      id: {
        initialize: function (cfg) { window.__gsiCfg = cfg; },
        renderButton: function (el) {
          var b = document.createElement('button');
          b.textContent = 'Sign in with Google';
          b.setAttribute('data-testid', 'gsi-button');
          b.onclick = function () { window.__gsiCfg.callback({ credential: 'jwt-' + window.__gsiEmail }); };
          el.appendChild(b);
        }
      }
    } };` }));
  const json = (route, obj, status) => route.fulfill({ status: status || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS), body: JSON.stringify(obj) });
  await ctx.route('https://identitytoolkit.googleapis.com/**', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = JSON.parse(route.request().postData());
    const e = decodeURIComponent(body.postBody.match(/id_token=([^&]+)/)[1]).replace(/^jwt-/, '');
    return json(route, { idToken: 'id-' + e, refreshToken: 'rf-' + e, expiresIn: '3600', email: e, localId: 'u-' + e });
  });
  await ctx.route('https://securetoken.googleapis.com/**', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const e = decodeURIComponent(route.request().postData().match(/refresh_token=([^&]+)/)[1]).replace(/^rf-/, '');
    return json(route, { id_token: 'id-' + e, refresh_token: 'rf-' + e, expires_in: '3600' });
  });
  await ctx.route('https://firestore.googleapis.com/**', (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const who = (req.headers().authorization || '').replace(/^Bearer id-/, '');
    const mine = '/documents/shops/u-' + who; // this account's shop (its Firebase id is u-<email>)
    const denied = () => json(route, { error: { code: 403, message: 'Missing or insufficient permissions.' } }, 403);
    const url = new URL(req.url());
    const path = decodeURIComponent(url.pathname);
    if (path.endsWith('/documents:batchWrite')) return denied(); // the real one refused it from phones
    if (path.endsWith('/documents:commit')) {
      // All or nothing, like Firestore: any refused write refuses the whole commit
      const writes = JSON.parse(req.postData()).writes;
      for (const w of writes) {
        const name = w.update.name;
        if (name.indexOf(mine + '/events/') < 0) return denied();
        if (w.update.fields.uid.stringValue !== name.split('/').pop()) return denied();
        if (fb.docs.has(name)) return json(route, { error: { code: 409, status: 'ALREADY_EXISTS', message: 'Document already exists: ' + name } }, 409);
      }
      const t = fb.at();
      for (const w of writes) fb.docs.set(w.update.name, { name: w.update.name, fields: Object.assign({}, w.update.fields, { at: { timestampValue: t } }) });
      fb.commits = (fb.commits || 0) + 1;
      return json(route, { writeResults: writes.map(() => ({})), commitTime: t });
    }
    if (path.endsWith(':runQuery')) {
      if (!path.endsWith(mine + ':runQuery')) return denied();
      const q = JSON.parse(req.postData()).structuredQuery;
      let list = Array.from(fb.docs.values()).filter((d) => d.name.indexOf(mine + '/events/') >= 0)
        .sort((a, b) => (a.fields.at.timestampValue + a.name < b.fields.at.timestampValue + b.name ? -1 : 1));
      if (q.startAt) {
        const [a, n] = q.startAt.values;
        list = list.filter((d) => d.fields.at.timestampValue > a.timestampValue || (d.fields.at.timestampValue === a.timestampValue && d.name > n.referenceValue));
      }
      list = list.slice(0, q.limit);
      return json(route, list.length ? list.map((d) => ({ document: d, readTime: 'x' })) : [{ readTime: 'x' }]);
    }
    return json(route, { error: { message: 'unexpected ' + req.method() + ' ' + path } }, 400);
  });
}

async function phone(browser, testInfo, fb, email) {
  const ctx = await browser.newContext(Object.assign({}, testInfo.project.use, { serviceWorkers: 'block' }));
  await shopOff(ctx);
  await wire(ctx, fb, email);
  const page = await ctx.newPage();
  await openApp(page);
  return { ctx, page };
}
const syncNow = (page) => page.evaluate(() => window.__syncNow());
async function signIn(page, email) {
  await expect(page.getByTestId('sync-banner')).toHaveText('Sync is off on this phone: tap to sign in');
  await page.getByTestId('sync-banner').click();
  await page.getByTestId('gsi-button').click();
  await expect(page.getByTestId('sync-who')).toHaveText('Signed in as ' + email);
  await expect(page.getByTestId('sync-banner')).toBeHidden();
}

test('phones on the same Google account share bills, stock and item changes; another account has its own shop', async ({ browser }, testInfo) => {
  test.setTimeout(120000);
  const fb = fakeFirebase();

  // Phone A: sign in, register, sell
  const A = await phone(browser, testInfo, fb, OWNER);
  const a = A.page;
  await signIn(a, OWNER);
  await register(a, CODES.biscuit, { te: 'బిస్కెట్', en: 'Biscuit', unit: 'pc', sell: '10', buy: '8.50', stock: '24' });
  await tab(a, 'bill');
  await scan(a, CODES.biscuit);
  await save(a, '₹10');
  await syncNow(a);
  await tab(a, 'today');
  await expect(a.getByTestId('sync-waiting')).toHaveText('Waiting to send: 0');
  await expect(a.getByTestId('sync-state')).toHaveText(/^Last sync: today \d\d:\d\d$/);
  await expect(a.getByTestId('backup-banner')).toBeHidden(); // synced today counts as the backup

  // Phone B, new, same Google account: gets everything
  const B = await phone(browser, testInfo, fb, OWNER);
  const b = B.page;
  await signIn(b, OWNER);
  await syncNow(b);
  await tab(b, 'items');
  expect(await itemRow(b, 'Biscuit')).toEqual({ stock: '23 pc', stockRed: false, sell: '₹10', avg: '₹8.50' });
  await tab(b, 'today');
  await expect(b.getByTestId('t-bills')).toHaveText('1');
  await expect(b.getByTestId('t-sales')).toHaveText('₹10.00');
  await expect(b.getByTestId('undo')).toBeDisabled(); // phone A's bill is not B's to undo

  // B sells two; A changes the price; both sync
  await tab(b, 'bill');
  await scan(b, CODES.biscuit);
  await scan(b, CODES.biscuit);
  await save(b, '₹20');
  await tab(a, 'items');
  await a.locator('[data-testid="item-row"][data-name="Biscuit"] [data-testid="item-open"]').click();
  await a.getByTestId('f-sell').fill('12');
  await a.getByTestId('f-save').click();
  await syncNow(b);
  await syncNow(a);
  await syncNow(b);
  await tab(b, 'items');
  expect(await itemRow(a, 'Biscuit')).toEqual({ stock: '21 pc', stockRed: false, sell: '₹12', avg: '₹8.50' });
  expect(await itemRow(b, 'Biscuit')).toEqual({ stock: '21 pc', stockRed: false, sell: '₹12', avg: '₹8.50' });
  await tab(a, 'today');
  await expect(a.getByTestId('t-bills')).toHaveText('2');
  await expect(a.getByTestId('t-sales')).toHaveText('₹30.00');
  await a.getByTestId('bills-toggle').click();
  await expect(a.getByTestId('bill-row')).toHaveCount(2);
  for (const p of [a, b]) expect((await p.evaluate(() => window.rebuildFromEvents())).matches).toBe(true);

  // Phone C, another Google account: syncs fine, but into its own empty shop
  const C = await phone(browser, testInfo, fb, 'other@example.com');
  const c = C.page;
  await signIn(c, 'other@example.com');
  await syncNow(c);
  await tab(c, 'today');
  await expect(c.getByTestId('sync-state')).toHaveText(/^Last sync: today \d\d:\d\d$/);
  await expect(c.getByTestId('t-bills')).toHaveText('0');
  await tab(c, 'items');
  await expect(c.locator('[data-testid="item-row"]')).toHaveCount(0);
  const names = Array.from(fb.docs.keys());
  expect(names.every((n) => n.indexOf('/documents/shops/u-' + OWNER + '/events/') > 0)).toBe(true);

  for (const p of [A, B, C]) await p.ctx.close();
});

test('a phone offline keeps billing and sends everything when the internet returns', async ({ browser }, testInfo) => {
  test.setTimeout(90000);
  const fb = fakeFirebase();
  const A = await phone(browser, testInfo, fb, OWNER);
  const a = A.page;
  await signIn(a, OWNER);
  await register(a, 'K01', { te: 'చక్కెర', en: 'Sugar', unit: 'g', sell: '48', buy: '42', stock: '50' });
  await syncNow(a);
  const B = await phone(browser, testInfo, fb, OWNER);
  const b = B.page;
  await signIn(b, OWNER);
  await syncNow(b);

  await B.ctx.setOffline(true);
  await tab(b, 'bill');
  await scan(b, 'K01');
  await expect(b.getByTestId('keypad')).toBeVisible(); // sugar is weighed
  await keys(b, '1');
  await b.getByTestId('key-add').click();
  await save(b, '₹48');
  await syncNow(b);
  await tab(b, 'today');
  await expect(b.getByTestId('sync-state')).toHaveText('No internet: bills are kept and sent later');
  await expect(b.getByTestId('sync-waiting')).toHaveText('Waiting to send: 1');

  await B.ctx.setOffline(false);
  await syncNow(b);
  await expect(b.getByTestId('sync-waiting')).toHaveText('Waiting to send: 0');

  // An answer got lost: B sends everything again. Records already there are skipped, not doubled.
  const before = fb.docs.size;
  await b.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.indexOf('kirana.sync.up.') === 0) localStorage.setItem(k, '0'); });
  await syncNow(b);
  await expect(b.getByTestId('sync-waiting')).toHaveText('Waiting to send: 0');
  await expect(b.getByTestId('sync-state')).toHaveText(/^Last sync: today/);
  expect(fb.docs.size).toBe(before);
  await syncNow(a);
  await tab(a, 'items');
  expect((await itemRow(a, 'Sugar')).stock).toBe('49 kg');
  for (const p of [A, B]) await p.ctx.close();
});

test('a backup file from the old phone, added on a signed-in phone, reaches every phone of the account', async ({ browser }, testInfo) => {
  test.setTimeout(120000);
  const fb = fakeFirebase();

  // The old phone, never signed in: its items and a bill, saved as a backup file
  const octx = await browser.newContext(Object.assign({}, testInfo.project.use, { serviceWorkers: 'block' }));
  await shopOff(octx);
  const o = await octx.newPage();
  await openApp(o);
  await register(o, CODES.biscuit, { te: 'బిస్కెట్', en: 'Biscuit', unit: 'pc', sell: '10', buy: '8.50', stock: '24' });
  await register(o, CODES.oil, { te: 'నూనె', en: 'Oil 1L', unit: 'pc', sell: '150', buy: '130', stock: '10' });
  await tab(o, 'bill');
  await scan(o, CODES.oil);
  await save(o, '₹150');
  await tab(o, 'today');
  const [download] = await Promise.all([o.waitForEvent('download'), o.getByTestId('backup').click()]);
  const path = testInfo.outputPath('old-phone.txt');
  await download.saveAs(path);

  // The testing phone: signed in, with a test item of its own and a bill
  const T = await phone(browser, testInfo, fb, OWNER);
  const t = T.page;
  await signIn(t, OWNER);
  await register(t, 'K01', { te: 'చక్కెర', en: 'Sugar', unit: 'g', sell: '48', buy: '42', stock: '5' });
  await tab(t, 'today');
  await t.getByTestId('merge-file').setInputFiles(path);
  await expect(t.getByTestId('merge-msg')).toHaveText(/^Added \d+ records \(2 items\) from old-phone\.txt\.$/);
  await syncNow(t);
  await tab(t, 'today');
  await expect(t.getByTestId('sync-waiting')).toHaveText('Waiting to send: 0');
  await expect(t.getByTestId('undo')).toBeDisabled(); // the old phone's bill is not this phone's to undo
  await tab(t, 'items');
  expect(await itemRow(t, 'Oil 1L')).toEqual({ stock: '9 pc', stockRed: false, sell: '₹150', avg: '₹130.00' });

  // Adding the same file again adds nothing
  await tab(t, 'today');
  await t.getByTestId('merge-file').setInputFiles(path);
  await expect(t.getByTestId('merge-msg')).toHaveText('Nothing new: everything in old-phone.txt is already here.');

  // Another phone on the same account gets all three items and the bill
  const N = await phone(browser, testInfo, fb, OWNER);
  const n = N.page;
  await signIn(n, OWNER);
  await syncNow(n);
  await tab(n, 'items');
  expect(await itemRow(n, 'Oil 1L')).toEqual({ stock: '9 pc', stockRed: false, sell: '₹150', avg: '₹130.00' });
  expect(await itemRow(n, 'Biscuit')).toEqual({ stock: '24 pc', stockRed: false, sell: '₹10', avg: '₹8.50' });
  expect((await itemRow(n, 'Sugar')).stock).toBe('5 kg');
  await tab(n, 'today');
  await expect(n.getByTestId('t-bills')).toHaveText('1');
  for (const p of [T, N]) await p.ctx.close();
  await octx.close();
});
