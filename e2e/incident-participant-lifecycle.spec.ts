import { expect, test } from '@playwright/test';

test('participant can leave and rejoin with the same identity without duplicates', async ({ browser }) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `E2E Participant Lifecycle ${uniqueSuffix}`;
  const creatorName = `Commander-${uniqueSuffix}`;
  const responderName = `Responder-${uniqueSuffix}`;

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    // 1. Browser A creates an incident
    await pageA.goto('/incidents');
    await pageA.getByRole('button', { name: '+ Create Incident' }).click();
    await pageA.getByLabel(/Title/i).fill(title);
    await pageA.getByLabel(/Creator Name/i).fill(creatorName);
    await pageA.getByLabel(/Severity/i).selectOption('medium');
    await pageA.getByLabel(/Latitude/i).fill('37.7749');
    await pageA.getByLabel(/Longitude/i).fill('-122.4194');
    await pageA.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(pageA).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
    const incidentUrl = pageA.url();

    // 2-3. Browser B joins and both participants appear as active
    await pageB.goto(incidentUrl);
    await pageB.getByPlaceholder('Your display name').fill(responderName);
    await pageB.getByRole('button', { name: 'Join Incident' }).click();

    const rowBInA = pageA.locator('.participants-panel .participant-row', { hasText: responderName });
    await expect(rowBInA).toHaveCount(1);
    await expect(rowBInA.locator('.pill-active')).toBeVisible();
    await expect(pageB.locator('.participants-panel').getByText(`${responderName} (you)`)).toBeVisible();

    // 4-6. Browser B leaves via UI; Browser B shows left/rejoin state and Browser A updates to 'left' without refresh
    await pageB.getByRole('button', { name: 'Leave' }).click();
    await expect(pageB.getByText(`You left this incident as ${responderName}.`)).toBeVisible();
    await expect(pageB.getByRole('button', { name: `Rejoin as ${responderName}` })).toBeVisible();
    await expect(rowBInA.locator('.pill-left')).toBeVisible();

    // 7-9. Browser B rejoins with the same identity (no name prompt), Browser A updates to active, and no duplicate row exists
    await pageB.getByRole('button', { name: `Rejoin as ${responderName}` }).click();
    await expect(pageB.locator('.participants-panel').getByText(`${responderName} (you)`)).toBeVisible();
    await expect(pageB.getByRole('button', { name: 'Leave' })).toBeVisible();

    await expect(rowBInA).toHaveCount(1);
    await expect(rowBInA.locator('.pill-active')).toBeVisible();
    await expect(pageB.locator('.participants-panel .participant-row', { hasText: responderName })).toHaveCount(1);
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
