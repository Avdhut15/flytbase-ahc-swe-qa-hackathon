import { expect, test } from '@playwright/test';

test('creates an incident from the lobby and enters the workspace as creator', async ({ page }) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `E2E Warehouse Fire ${uniqueSuffix}`;
  const description = 'Automated E2E incident creation check';
  const creatorName = `Commander-${uniqueSuffix}`;

  await page.goto('/incidents');
  await expect(page.getByText('FlytBase Incident Response')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Open Incidents/i })).toBeVisible();

  await page.getByRole('button', { name: '+ Create Incident' }).click();

  await page.getByLabel(/Title/i).fill(title);
  await page.getByLabel(/Creator Name/i).fill(creatorName);
  await page.getByLabel(/Severity/i).selectOption('high');
  await page.getByLabel(/Latitude/i).fill('37.7749');
  await page.getByLabel(/Longitude/i).fill('-122.4194');
  await page.getByLabel(/Description/i).fill(description);

  await page.getByRole('button', { name: 'Create & Join Incident' }).click();

  await expect(page).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await expect(page.getByText(`${creatorName} (you)`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close Incident' })).toBeVisible();
});
