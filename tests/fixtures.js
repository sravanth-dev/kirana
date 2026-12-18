// Every browser test imports test and expect from here, not from @playwright/test.
// js/config.js holds the shop's real Google and Firebase IDs, and tests must never reach
// the shop's real database. So each browser context starts with an empty config (sync
// and Drive off) and with Google's and Firebase's addresses blocked. The Drive and sync
// specs then add their own routes, which win because Playwright tries the newest route
// first, and which answer with fake Google and Firebase servers.
import { test as base, expect } from '@playwright/test';

const EMPTY = "export const GOOGLE_CLIENT_ID = '';\nexport const FIREBASE = { apiKey: '', projectId: '' };";
const REAL = ['https://accounts.google.com/**', 'https://*.googleapis.com/**'];

export async function shopOff(ctx) {
  for (const url of REAL) await ctx.route(url, (r) => r.abort());
  await ctx.route('**/js/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: EMPTY }));
}

export const test = base.extend({
  context: async ({ context }, use) => {
    await shopOff(context);
    await use(context);
  },
});

export { expect };
