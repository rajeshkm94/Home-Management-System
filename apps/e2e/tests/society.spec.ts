import { expect, test } from '@playwright/test';
import { PREFIX, uid, visibleButton } from './helpers';

test('add a society due and mark it paid', async ({ page }) => {
  const title = `${PREFIX} Lift repair ${uid()}`;
  const receipt = `R-${uid()}`;
  await page.goto('/society');
  // A one-off due is a "special levy"; "Generate dues" bulk-creates the monthly maintenance.
  await visibleButton(page, /special levy/i).click();
  const form = page.getByRole('form', { name: 'Special levy' });
  await form.getByLabel('Title').fill(title);
  await form.getByLabel(/^Amount/).fill('1500');
  await form.getByRole('button', { name: /^add$/i }).click();

  const row = page.getByRole('listitem').filter({ hasText: title });
  await expect(row).toBeVisible();
  await expect(row).toContainText(/due/i);
  await expect(row).toContainText('1,500.00');

  page.once('dialog', (d) => d.accept(receipt));                  // optional receipt number prompt
  await row.getByRole('button', { name: /mark paid/i }).click();
  await expect(row).toContainText(/paid/i);
  await expect(row).toContainText(receipt);
  await expect(row.getByRole('button', { name: /mark paid/i })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('listitem').filter({ hasText: title })).toContainText(receipt);
});
