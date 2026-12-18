import { expect, test } from '@playwright/test';
import { PREFIX, field, isoDay, makePdf, uid, visibleButton } from './helpers';

test('scan a bill: OCR pre-fills amount and due date, then save', async ({ page }) => {
  const provider = `${PREFIX} Power ${uid()}`;
  const due = isoDay(7);
  const [y, m, d] = due.split('-');
  const rupees = 1000 + Math.floor(Math.random() * 8000);
  const bill = makePdf(['TP Central Odisha Distribution Ltd', 'Electricity Bill', 'Consumer No: 51234567890', 'Units Consumed: 245',
    `Due Date: ${d}-${m}-${y}`, `Total Amount Payable: Rs. ${rupees.toLocaleString('en-IN')}.00`]);

  await page.goto('/bills');
  await page.getByRole('link', { name: /add bill/i }).click();
  await expect(page).toHaveURL(/\/bills\/new$/);

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /photo|upload|scan/i }).click();
  await (await chooser).setFiles({ name: 'bill.pdf', mimeType: 'application/pdf', buffer: bill });

  // OCR runs as a background job; the form is pre-filled when it finishes.
  await expect(page.getByText(/details filled in|check them/i)).toBeVisible({ timeout: 45_000 });
  await expect(field(page, 'Amount payable (₹)')).toHaveValue(new RegExp(`^${rupees}(\\.0+)?$`));
  await expect(field(page, 'Due date')).toHaveValue(due);
  await expect(field(page, 'Units consumed')).toHaveValue('245');

  await field(page, 'Provider').fill(provider);                   // unique name to find it again
  await visibleButton(page, /confirm and save|^save/i).click();
  await expect(page).toHaveURL(/\/bills$/);
  const row = page.getByRole('link').filter({ hasText: provider });
  await expect(row).toBeVisible();
  await expect(row).toContainText(`${rupees.toLocaleString('en-IN')}.00`);
  await expect(row).toContainText(/unpaid/i);
});
