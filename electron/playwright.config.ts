import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // One Electron app at a time: the single-instance lock makes parallel
  // workers queue behind each other anyway.
  workers: 1,
  timeout: 30_000,
  retries: 0,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
