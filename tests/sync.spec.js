// Sync between phones, against a fake Google sign-in and a fake Firebase (Auth and
// Firestore REST) that apply the same rules as firestore.rules: members only, owner
// edits the people list, records can only be added, never changed.
import { test, expect, shopOff } from './fixtures.js';
import { openApp, register, tab, scan, save, itemRow, keys, CODES } from './helpers.js';

test.use({ serviceWorkers: 'block' });

const OWNER = 'owner@example.com';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS' };

function fakeFirebase() {
  const docs = new Map(); // name -> { name, fields }
  let members = null;
  let ms = Date.UTC(2026, 11, 18, 4, 0, 0);
  const at = () => new Date(++ms).toISOString().replace('Z', '000Z'); // like Firestore: microseconds
  return { docs, getMembers: () => members, setMembers: (m) => { members = m; }, at };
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
    const isOwner = who === OWNER;
    const isMember = isOwner || (fb.getMembers() || []).indexOf(who) >= 0;
    const denied = () => json(route, { error: { code: 403, message: 'Missing or insufficient permissions.' } }, 403);
    const url = new URL(req.url());
    const path = decodeURIComponent(url.pathname);
    if (path.endsWith('/documents:batchWrite')) {
      if (!isMember) return denied();
      const t = fb.at();
      const status = JSON.parse(req.postData()).writes.map((w) => {
        if (fb.docs.has(w.update.name)) return { code: 6, message: 'already exists' };
        const fields = Object.assign({}, w.update.fields, { at: { timestampValue: t } });
        if (fields.uid.stringValue !== w.update.name.split('/').pop()) return { code: 7, message: 'uid must match' };
        fb.docs.set(w.update.name, { name: w.update.name, fields });
        return {};
      });
      return json(route, { writeResults: status.map(() => ({})), status });
    }
    if (path.endsWith('/documents:runQuery')) {
      if (!isMember) return denied();
      const q = JSON.parse(req.postData()).structuredQuery;
      let list = Array.from(fb.docs.values()).sort((a, b) => (a.fields.at.timestampValue + a.name < b.fields.at.timestampValue + b.name ? -1 : 1));
      if (q.startAt) {
        const [a, n] = q.startAt.values;
        list = list.filter((d) => d.fields.at.timestampValue > a.timestampValue || (d.fields.at.timestampValue === a.timestampValue && d.name > n.referenceValue));
      }
      list = list.slice(0, q.limit);
      return json(route, list.length ? list.map((d) => ({ document: d, readTime: 'x' })) : [{ readTime: 'x' }]);
    }
    if (path.endsWith('/config/members')) {
      if (req.method() === 'GET') {
        if (!isMember) return denied();
        const m = fb.getMembers();
        if (!m) return json(route, { error: { code: 404, message: 'not found' } }, 404);
        return json(route, { fields: { emails: { arrayValue: m.length ? { values: m.map((x) => ({ stringValue: x })) } : {} } } });
      }
      if (req.method() === 'PATCH') {
        if (!isOwner) return denied();
        const v = JSON.parse(req.postData()).fields.emails.arrayValue.values || [];
        fb.setMembers(v.map((x) => x.stringValue));
        return json(route, {});
      }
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
async function signIn(page, email, stranger) {
  await expect(page.getByTestId('sync-banner')).toHaveText('Sync is off on this phone: tap to sign in');
  await page.getByTestId('sync-banner').click();
  await page.getByTestId('gsi-button').click();
  await expect(page.getByTestId('sync-who')).toHaveText('Signed in as ' + email);
  if (!stranger) await expect(page.getByTestId('sync-banner')).toBeHidden();
}

test('two phones share bills, stock and item changes; only the shop\'s people can sync', async ({ browser }, testInfo) => {
  test.setTimeout(120000);
  const fb = fakeFirebase();

  // Owner's phone: sign in, register, sell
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

  // The owner adds a helper
  await a.getByTestId('sync-people').click();
  await expect(a.getByTestId('people-msg')).toHaveText('');
  await a.getByTestId('people-email').fill('Helper@Example.com');
  await a.getByTestId('people-add').click();
  await expect(a.getByTestId('people-msg')).toHaveText('Saved');
  await expect(a.getByTestId('person')).toHaveText(['helper@example.comRemove']);
  await a.locator('#panel').getByText('Close').click();

  // Helper's new phone: sign in, gets everything
  const B = await phone(browser, testInfo, fb, 'helper@example.com');
  const b = B.page;
  await signIn(b, 'helper@example.com');
  await syncNow(b);
  await tab(b, 'items');
  expect(await itemRow(b, 'Biscuit')).toEqual({ stock: '23 pc', stockRed: false, sell: '₹10', avg: '₹8.50' });
  await tab(b, 'today');
  await expect(b.getByTestId('t-bills')).toHaveText('1');
  await expect(b.getByTestId('t-sales')).toHaveText('₹10.00');
  await expect(b.getByTestId('undo')).toBeDisabled(); // the owner's bill is not B's to undo

  // Helper sells two; owner changes the price; both sync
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

  // The helper cannot change the people list
  await tab(b, 'today');
  await b.getByTestId('sync-people').click();
  await expect(b.getByTestId('person')).toHaveText(['helper@example.comRemove']);
  await b.getByTestId('people-email').fill('friend@example.com');
  await b.getByTestId('people-add').click();
  await expect(b.getByTestId('people-msg')).toHaveText('Only the shop owner can change this list');
  expect(fb.getMembers()).toEqual(['helper@example.com']);

  // A stranger signs in: told they are not allowed, and nothing is shared
  const C = await phone(browser, testInfo, fb, 'stranger@example.com');
  const c = C.page;
  await signIn(c, 'stranger@example.com', true);
  await syncNow(c);
  await expect(c.getByTestId('sync-state')).toHaveText('stranger@example.com is not allowed in this shop. Ask the owner to add it.');
  await expect(c.getByTestId('sync-banner')).toHaveText('This Google account may not sync: tap for details');
  await expect(c.getByTestId('t-bills')).toHaveText('0');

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
  await syncNow(a);
  await tab(a, 'items');
  expect((await itemRow(a, 'Sugar')).stock).toBe('49 kg');
  for (const p of [A, B]) await p.ctx.close();
});
