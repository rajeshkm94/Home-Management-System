import { expect, test } from '@playwright/test';
import { PREFIX, field, isoDay, uid, visibleButton } from './helpers';

test('add an asset with warranty', async ({ page }) => {
  const name = `${PREFIX} Fridge ${uid()}`;
  await page.goto('/assets');
  await visibleButton(page, /^\s*add/i).click();
  await field(page, 'Item name').fill(name);
  await field(page, 'Brand').fill('Godrej');
  await field(page, 'Purchase date').fill(isoDay(-10));
  await field(page, 'Price (₹)').fill('32000');
  await field(page, 'Warranty expires').fill(isoDay(30));
  await visibleButton(page, /^save/i).click();
  await expect(field(page, 'Item name')).toBeHidden();

  await page.reload();                                            // persisted
  const card = page.getByRole('button').filter({ hasText: name });
  await expect(card).toBeVisible();
  await expect(card).toContainText(/warranty/i);
  await expect(card).toContainText(/\(30d\)/);                    // days left until warranty expiry
  await expect(card).toContainText('Godrej');
});
