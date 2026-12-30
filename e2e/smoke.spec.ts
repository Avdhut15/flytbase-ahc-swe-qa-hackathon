import { expect, test } from '@playwright/test';

test('incidents lobby loads', async ({ page }) => {
  await page.goto('/incidents');
  await expect(page.getByText('FlytBase Incident Response')).toBeVisible();
  await expect(page.getByRole('heading', { name: /Open Incidents/i })).toBeVisible();
});
