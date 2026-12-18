import { expect, test } from '@playwright/test';
import { PREFIX, field, isoDay, makePdf, uid, visibleButton } from './helpers';

test('upload a document with expiry and find it by search', async ({ page }) => {
  const token = uid();
  const title = `${PREFIX} Passport ${token}`;
  await page.goto('/documents');
  await visibleButton(page, /^\s*add/i).click();
  await field(page, 'Title').fill(title);
  await field(page, 'Document number').fill(`P${token.toUpperCase()}`);
  await field(page, 'Expires on').fill(isoDay(45));
  await field(page, 'Files (PDF or photos)').setInputFiles({ name: `passport-${token}.pdf`, mimeType: 'application/pdf', buffer: makePdf(['Republic of India', 'Passport', `No P${token}`]) });
  await visibleButton(page, /^save/i).click();
  await expect(field(page, 'Title')).toBeHidden();

  await page.getByPlaceholder(/search/i).fill(token);
  const row = page.getByRole('listitem').filter({ hasText: title });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('1 file');
  await expect(row).toContainText(/\b4[4-6]d\b/);                 // days left until expiry
  // nothing else matches the unique token
  await expect(page.getByRole('listitem').filter({ hasText: PREFIX })).toHaveCount(1);

  // the uploaded file is attached and downloadable
  await row.click();
  const link = page.getByRole('link', { name: `passport-${token}.pdf` });
  await expect(link).toBeVisible();
  const res = await page.request.get((await link.getAttribute('href'))!);
  expect(res.status()).toBe(200);
  expect((await res.body()).subarray(0, 4).toString()).toBe('%PDF');
});
