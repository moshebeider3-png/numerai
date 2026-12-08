import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://localhost:4320',
    viewport: { width: 1280, height: 900 },
    headless: true,
    channel: process.env.NUMERAI_BROWSER_CHANNEL,
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node bin/numerai.js --no-open --port 4320 --data-dir ./test-results/local-models',
    url: 'http://localhost:4320/api/state',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
