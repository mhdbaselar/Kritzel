const { defineConfig } = require('@playwright/test');

const port = 8420;

module.exports = defineConfig({
  testDir: './tests/e2e',
  timeout: 50_000,
  expect: { timeout: 7500 },
  workers: 3,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    locale: 'en-US',
    trace: 'retain-on-failure'
  },
  projects: ['chromium', 'firefox', 'webkit'].map(browserName => ({ name: browserName, use: { browserName } })),
  webServer: {
    command: 'npm run build && npm start',
    env: { PORT: String(port), KRITZEL_WS_URL: '', KRITZEL_ALLOWED_ORIGINS: '' },
    url: `http://127.0.0.1:${port}/healthz`,
    reuseExistingServer: false
  }
});
