import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 125_000,
  expect: { timeout: 15_000 },
  workers: 1,
  use: {
    actionTimeout: 12000,
    browserName: 'chromium',
    viewport: { width: 1520, height: 960 },
    trace: 'retain-on-failure',
  },
  reporter: 'list',
})
