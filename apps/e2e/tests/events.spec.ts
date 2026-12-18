import { expect, test } from '@playwright/test';
import { PREFIX, field, isoDay, uid, visibleButton } from './helpers';

test('add an event and see it on the calendar', async ({ page }) => {
  const title = `${PREFIX} Dentist ${uid()}`;
  const date = isoDay(2);
  const day = Number(date.slice(8, 10));
  await page.goto('/events');
  await visibleButton(page, /^\s*new|add event/i).click();
  await field(page, 'Title').fill(title);
  await field(page, 'Date').fill(date);
  await field(page, 'Location').fill('City clinic');
  await visibleButton(page, /^save/i).click();
  await expect(field(page, 'Title')).toBeHidden();

  // Month grid: move to the event's month if it is next month, then open that day.
  if (date.slice(0, 7) !== isoDay(0).slice(0, 7)) await page.getByRole('button', { name: /next month/i }).click();
  await page.getByRole('button', { name: String(day), exact: true }).click();
  const item = page.getByRole('listitem').filter({ hasText: title });
  await expect(item).toBeVisible();
  await expect(item).toContainText(/city clinic/i);

  // Agenda (next 90 days) lists it too.
  await page.getByRole('button', { name: /^agenda$/i }).click();
  await expect(page.getByRole('listitem').filter({ hasText: title })).toBeVisible();
});
