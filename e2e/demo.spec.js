const { expect, test } = require('@playwright/test');

test('a visitor opens the demo, reads a lab trend and gets a cited answer', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('note')).toHaveText('Demo: synthetic data, not for medical use');
  await page.getByRole('button', { name: 'Explore the demo' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Maya');

  // LDL belongs to the lipid panel, and its page shows the history.
  await page.getByRole('link', { name: 'Health records' }).click();
  await page.getByRole('button', { name: 'Labs' }).click();
  await page.getByRole('link', { name: 'View Lipid Panel' }).first().click();
  await page.getByRole('link', { name: /Low Density Lipoprotein/ }).click();
  await expect(page.getByRole('heading', { name: 'Trend' })).toBeVisible();
  await expect(page.getByText('134').first()).toBeVisible();

  // The stand-in model also returns a false number, which the server must drop.
  await page.getByRole('link', { name: 'AI insights' }).click();
  await page.getByLabel('Ask about your records').fill('What was my latest LDL?');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.getByText('Your most recent LDL cholesterol was 134 mg/dL.')).toBeVisible();
  await expect(page.getByText('987')).toHaveCount(0);

  // The answer explains itself: the dropped statement is counted, never shown.
  await page.getByRole('link', { name: 'See how this answer was made' }).click();
  await expect(page.getByText('The server dropped 1 statement')).toBeVisible();
  await expect(page.locator('.sent .cited')).toContainText('134');
  await expect(page.getByText('987 mg/dL')).toHaveCount(0);

  // The citation opens the record it came from.
  await page.locator('.sources').getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Low Density Lipoprotein');

  // A question the record can't answer gets no statements.
  await page.getByRole('link', { name: 'AI insights' }).click();
  await page.getByLabel('Ask about your records').fill('What is my blood type?');
  await page.getByRole('button', { name: 'Send question' }).click();
  await expect(page.getByText('Your records don’t contain the answer to that.')).toBeVisible();
  await expect(page.locator('.statements')).toHaveCount(0);
});
