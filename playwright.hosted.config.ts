import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-hosted',
  timeout: 30000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4330',
    viewport: { width: 390, height: 844 },
    headless: true,
    channel: process.env.NUMERAI_BROWSER_CHANNEL,
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npx vite preview --host 127.0.0.1 --port 4330 --strictPort',
    url: 'http://127.0.0.1:4330',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
