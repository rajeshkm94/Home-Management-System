import { expect, test } from '@playwright/test';
import { PREFIX, field, inr, uid, visibleButton } from './helpers';

test("add an expense and see it in this month's total", async ({ page }) => {
  const desc = `${PREFIX} Groceries ${uid()}`;
  const paise = 10_000 + Math.floor(Math.random() * 90_000);    // ₹100.00 - ₹999.99, unique-ish
  const before = (await (await page.request.get('/api/v1/expenses/report/month')).json()).totalSpentPaise as number;

  await page.goto('/expenses');
  await visibleButton(page, /^\s*add$/i).click();
  await field(page, 'Amount (₹)').fill((paise / 100).toFixed(2));
  await field(page, 'What for').fill(desc);
  await visibleButton(page, /add expense|^save$/i).click();

  const row = page.getByRole('listitem').filter({ hasText: desc });
  await expect(row).toBeVisible();
  await expect(row).toContainText(inr(paise));

  // Home dashboard: this month's spend now includes the new expense.
  await page.goto('/');
  await expect(page.getByText(inr(before + paise)).first()).toBeVisible();
});
