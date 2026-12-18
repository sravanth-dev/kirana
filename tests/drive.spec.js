// Google Drive backup and restore, against a fake Google sign-in and a fake Drive
// (the real ones need the shop's Google account). The routes stand in for
// accounts.google.com and www.googleapis.com; the app code runs unchanged.
import { test, expect, shopOff } from './fixtures.js';
import { openApp, register, tab, scan, save, CODES } from './helpers.js';

test.use({ serviceWorkers: 'block' }); // so the routed config.js is the one the page uses

const TOKEN = 'fake-token';

function fakeDrive() {
  const files = new Map();
  let n = 0;
  const add = (f) => { const id = 'f' + (++n); files.set(id, Object.assign({ id, trashed: false, createdTime: new Date(2026, 0, 1, 0, 0, n).toISOString() }, f)); return id; };
  return { files, add };
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS' };

async function wire(target, drive, opts) {
  const o = opts || {};
  const prompts = [];
  await target.route('**/js/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "export const GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';" }));
  await target.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({
    contentType: 'text/javascript',
    body: `window.google = { accounts: { oauth2: { initTokenClient: function (cfg) {
      return { requestAccessToken: function (o) {
        window.__prompts = (window.__prompts || []).concat([o.prompt]);
        setTimeout(function () { cfg.callback({ access_token: '${TOKEN}', expires_in: 3600 }); }, 20);
      } };
    } } } };`,
  }));
  await target.route('https://www.googleapis.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (req.headers().authorization !== 'Bearer ' + TOKEN) return route.fulfill({ status: 401, headers: CORS, body: '{}' });
    const url = new URL(req.url());
    const json = (obj, status) => route.fulfill({ status: status || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS), body: JSON.stringify(obj) });
    const m = url.pathname.match(/\/files\/([^/]+)$/);
    if (url.pathname.startsWith('/upload/')) {
      if (o.failUpload) return json({ error: { message: 'backend error' } }, 500);
      const body = req.postData();
      const boundary = req.headers()['content-type'].split('boundary=')[1];
      const parts = body.split('--' + boundary).slice(1, 3).map((p) => p.slice(p.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, ''));
      const meta = JSON.parse(parts[0]);
      const id = drive.add({ name: meta.name, parents: meta.parents, mimeType: meta.mimeType, content: parts[1] });
      return json({ id, name: meta.name });
    }
    if (m && req.method() === 'PATCH') { drive.files.get(m[1]).trashed = JSON.parse(req.postData()).trashed; return json({ id: m[1] }); }
    if (m && url.searchParams.get('alt') === 'media') return route.fulfill({ status: 200, headers: CORS, body: drive.files.get(m[1]).content });
    if (url.pathname === '/drive/v3/files' && req.method() === 'POST') {
      const meta = JSON.parse(req.postData());
      return json({ id: drive.add({ name: meta.name, mimeType: meta.mimeType }) });
    }
    if (url.pathname === '/drive/v3/files' && req.method() === 'GET') {
      const qy = url.searchParams.get('q');
      let list = Array.from(drive.files.values()).filter((f) => !f.trashed);
      const inParent = qy.match(/'([^']+)' in parents/);
      if (inParent) list = list.filter((f) => f.parents && f.parents.includes(inParent[1]));
      else list = list.filter((f) => f.mimeType === 'application/vnd.google-apps.folder' && qy.includes("name='" + f.name + "'"));
      list.sort((a, b) => (a.createdTime < b.createdTime ? 1 : -1));
      const size = Number(url.searchParams.get('pageSize') || 100);
      return json({ files: list.slice(0, size).map((f) => ({ id: f.id, name: f.name, createdTime: f.createdTime })) });
    }
    return json({ error: { message: 'unexpected ' + req.method() + ' ' + url.pathname } }, 400);
  });
  return prompts;
}

test('backup to Google Drive keeps the newest 30, and a fresh phone restores from it', async ({ page, browser }, testInfo) => {
  const drive = fakeDrive();
  // An existing folder with 30 older backups, as after a month of use
  const folder = drive.add({ name: 'Grocery Billing backups', mimeType: 'application/vnd.google-apps.folder' });
  for (let i = 0; i < 30; i++) drive.add({ name: 'old-' + i + '.txt', parents: [folder], mimeType: 'text/plain', content: '{}' });

  await wire(page, drive);
  await openApp(page);
  await register(page, CODES.biscuit, { te: 'బిస్కెట్', en: 'Biscuit', unit: 'pc', sell: '10', buy: '8.50', stock: '24' });
  await tab(page, 'bill');
  await scan(page, CODES.biscuit);
  await save(page, '₹10');

  // the red banner backs up to Drive
  await expect(page.getByTestId('backup-banner')).toBeVisible();
  await page.getByTestId('backup-banner').click();
  await expect(page.locator('#toast')).toHaveText('Saved to Google Drive: 1 items, 2 records');
  await expect(page.getByTestId('backup-banner')).toBeHidden();
  expect(await page.evaluate(() => window.__prompts)).toEqual(['consent']);

  const live = () => Array.from(drive.files.values()).filter((f) => f.parents && f.parents[0] === folder && !f.trashed);
  expect(live().length).toBe(30);                       // 31 backups, the oldest moved to the trash
  expect(drive.files.get('f2').trashed).toBe(true);     // old-0
  const newest = live().sort((a, b) => (a.createdTime < b.createdTime ? 1 : -1))[0];
  expect(newest.name).toMatch(/^grocery-billing-backup-\d{4}-\d\d-\d\d-\d{4}\.txt$/);
  const data = JSON.parse(newest.content);
  expect([data.items.length, data.events.length]).toEqual([1, 2]);

  await tab(page, 'today');
  await expect(page.getByTestId('backup')).toContainText('BACKUP NOW to Google Drive');
  await expect(page.getByTestId('t-backup')).toHaveText(/^Last backup: today \d\d:\d\d \(Google Drive\)$/);
  await expect(page.getByTestId('backup-file')).toBeVisible();

  // A fresh phone (or Chrome's data cleared): restore from Drive
  const ctx = await browser.newContext(Object.assign({}, testInfo.project.use, { serviceWorkers: 'block' }));
  await shopOff(ctx);
  const p2 = await ctx.newPage();
  await wire(p2, drive);
  await openApp(p2);
  await tab(p2, 'today');
  await p2.getByTestId('restore-drive').click();
  await expect(p2.locator('#toast')).toHaveText(/^Restored 1 items, 2 records from grocery-billing-backup-/);
  await expect(p2.getByTestId('t-bills')).toHaveText('1');
  await expect(p2.getByTestId('t-sales')).toHaveText('₹10.00');
  await ctx.close();
});

test('when Drive fails, the backup is saved as a file instead', async ({ page }) => {
  const drive = fakeDrive();
  await wire(page, drive, { failUpload: true });
  await openApp(page);
  await register(page, 'K01', { te: 'చక్కెర', en: 'Sugar', unit: 'g', sell: '48', buy: '42', stock: '50' });
  await tab(page, 'today');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup').click()]);
  expect(download.suggestedFilename()).toMatch(/\.txt$/);
  await expect(page.getByTestId('t-backup')).toHaveText(/\(file\)$/);
});

test('without a client ID the Drive buttons are hidden', async ({ page }) => {
  await openApp(page);
  await tab(page, 'today');
  await expect(page.getByTestId('backup')).toContainText('BACKUP NOW');
  await expect(page.getByTestId('backup')).not.toContainText('Google Drive');
  await expect(page.getByTestId('backup-file')).toHaveCount(0);
  await expect(page.getByTestId('restore-drive')).toHaveCount(0);
});
