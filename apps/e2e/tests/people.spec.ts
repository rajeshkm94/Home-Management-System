import { expect, test } from '@playwright/test';
import { PREFIX, field, uid, visibleButton } from './helpers';

test('add a family member', async ({ page }) => {
  const name = `${PREFIX} Kid ${uid()}`;
  await page.goto('/people');
  await visibleButton(page, /^\s*add/i).click();
  await field(page, 'Name').fill(name);
  await field(page, 'Role').selectOption('child');
  await field(page, 'Birthday').fill('2018-06-15');
  await field(page, 'Blood group').fill('B+');
  await visibleButton(page, /^save/i).click();

  await expect(field(page, 'Name')).toBeHidden();                 // form closed after save
  const card = page.getByText(name);
  await expect(card).toBeVisible();
  await page.reload();
  await expect(page.getByText(name)).toBeVisible();               // persisted
  await expect(page.getByText(/child/i).first()).toBeVisible();
});
