import { expect, test } from '@playwright/test';
import { PREFIX, inr, isoDay, seed, uid } from './helpers';

test('dashboard shows a widget for each module with the latest records', async ({ page }) => {
  const id = uid();
  const names = {
    document: `${PREFIX} Licence ${id}`, bill: `${PREFIX} Airtel ${id}`, asset: `${PREFIX} AC ${id}`,
    society: `${PREFIX} Painting ${id}`, event: `${PREFIX} Recital ${id}`, expense: `${PREFIX} Fuel ${id}`,
  };
  // Seed through the API (the UI flows are covered by the other tests); dates are "today" so they sort first.
  await seed(page, '/documents', { title: names.document, expiresOn: isoDay(0) });
  await seed(page, '/bills/items', { billType: 'mobile', provider: names.bill, dueDate: isoDay(0), amountPaise: 59900 });
  await seed(page, '/assets/items', { name: names.asset, warrantyExpiry: isoDay(1) });
  await seed(page, '/society/dues', { kind: 'levy', title: names.society, dueDate: isoDay(0), amountPaise: 75000 });
  await seed(page, '/events/items', { title: names.event, kind: 'other', date: isoDay(0) });
  await seed(page, '/expenses', { amountPaise: 4321, spentOn: isoDay(0), description: names.expense, paymentMethod: 'cash' });
  const month = (await (await page.request.get('/api/v1/expenses/report/month')).json()).totalSpentPaise as number;

  await page.goto('/');
  const main = page.getByRole('main');
  // One widget per module (titles may be reworded, so match loosely).
  for (const title of [/document/i, /this month|spent/i, /bill/i, /warrant/i, /society/i, /upcoming|event/i])
    await expect(main.getByText(title).first(), `widget ${title}`).toBeVisible();
  // ...and each shows the record just added.
  for (const n of [names.document, names.bill, names.asset, names.society, names.event])
    await expect(main.getByText(n).first(), n).toBeVisible();
  await expect(main.getByText(inr(month)).first()).toBeVisible();  // this month's spend
});
