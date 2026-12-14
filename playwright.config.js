// Playwright runs the browser tests (tests/*.spec.js).
// Locally it starts tools/serve.mjs; set BASE_URL to test the live GitHub Pages site instead.
import { defineConfig, devices } from '@playwright/test';

const live = process.env.BASE_URL;
const PORT = 4173;

export default defineConfig({
  testDir: 'tests',
  testMatch: /.*\.spec\.js$/,
  timeout: 90_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: live || `http://localhost:${PORT}/kirana/`,
    ...devices['Pixel 5'],
    browserName: 'chromium',
    serviceWorkers: 'allow',
  },
  webServer: live ? undefined : {
    command: `node tools/serve.mjs ${PORT}`,
    url: `http://localhost:${PORT}/kirana/scan-test.html`,
    reuseExistingServer: true,
  },
});
