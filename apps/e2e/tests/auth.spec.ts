import { expect, test } from '@playwright/test';
import { EMAIL, PASSWORD, signOut } from './helpers';

// Fresh browser with no session: this test logs in and out itself (logout revokes the device).
test.use({ storageState: { cookies: [], origins: [] } });

test('login and logout', async ({ page }) => {
  await page.goto('/expenses');
  await expect(page).toHaveURL(/\/login$/);                       // protected page bounces to login

  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password').fill('definitely-wrong-password');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('alert')).toBeVisible();            // bad password is reported
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/expenses$/);                    // returns to the page that was asked for
  await expect(page.getByRole('navigation', { name: /main/i }).filter({ visible: true })).toBeVisible();
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(200);

  await signOut(page);
  await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  expect((await page.request.get('/api/v1/auth/me')).status()).toBe(401);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);                       // the session is really gone
});
