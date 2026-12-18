import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against a RUNNING HomeHub stack (docker compose up), through Caddy.
 *   BASE_URL        default http://localhost
 *   E2E_EMAIL       default smoke@homehub.local   (an admin user; create it with the api CLI)
 *   E2E_PASSWORD    default smoke-test-pass-123
 *   E2E_KEEP_DATA=1 keep the "E2E ..." records after the run (they are always removed at the start of a run)
 */
export const BASE_URL = process.env.BASE_URL ?? 'http://localhost';
export const STORAGE_STATE = '.auth/admin.json';

export default defineConfig({
  testDir: './tests',
  // All tests share one household database and one admin user; dashboard totals are checked exactly,
  // so run one test at a time (the whole suite still finishes in a couple of minutes).
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  use: {
    baseURL: BASE_URL,
    storageState: STORAGE_STATE,
    // The server computes "today" in IST; keep the browser on the same calendar day.
    timezoneId: 'Asia/Kolkata',
    locale: 'en-IN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },   // chromium, 412x915 touch viewport
  ],
});
