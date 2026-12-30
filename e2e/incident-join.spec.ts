import { expect, test } from '@playwright/test';

test('two independent browsers share an incident and sync participants in real time', async ({ browser }) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `E2E Multi-User ${uniqueSuffix}`;
  const creatorName = `Commander-${uniqueSuffix}`;
  const responderName = `Responder-${uniqueSuffix}`;

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    // Browser A creates the incident
    await pageA.goto('/incidents');
    await pageA.getByRole('button', { name: '+ Create Incident' }).click();
    await pageA.getByLabel(/Title/i).fill(title);
    await pageA.getByLabel(/Creator Name/i).fill(creatorName);
    await pageA.getByLabel(/Severity/i).selectOption('high');
    await pageA.getByLabel(/Latitude/i).fill('37.7749');
    await pageA.getByLabel(/Longitude/i).fill('-122.4194');
    await pageA.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(pageA).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
    await expect(pageA.locator('.participants-panel').getByText(`${creatorName} (you)`)).toBeVisible();
    const incidentUrl = pageA.url();

    // Browser B opens the share URL and joins as an ordinary participant
    await pageB.goto(incidentUrl);
    await expect(pageB.getByText(title, { exact: true })).toBeVisible();
    await pageB.getByPlaceholder('Your display name').fill(responderName);
    await pageB.getByRole('button', { name: 'Join Incident' }).click();

    await expect(pageB.locator('.participants-panel').getByText(`${responderName} (you)`)).toBeVisible();
    await expect(pageB.locator('.participants-panel').getByText(creatorName, { exact: true })).toBeVisible();
    await expect(pageB.getByRole('button', { name: 'Close Incident' })).toHaveCount(0);

    // Browser A receives the new participant in real time without refreshing
    await expect(pageA.locator('.participants-panel').getByText(responderName, { exact: true })).toBeVisible();
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
