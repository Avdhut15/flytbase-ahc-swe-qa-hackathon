import { expect, test } from '@playwright/test';

test('two connected browsers exchange incident messages in real time', async ({ browser }) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `E2E Messaging ${uniqueSuffix}`;
  const creatorName = `Commander-${uniqueSuffix}`;
  const responderName = `Responder-${uniqueSuffix}`;
  const msgFromA = `Msg from A ${uniqueSuffix}`;
  const msgFromB = `Msg from B ${uniqueSuffix}`;

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    // 1. Browser A creates the incident and enters workspace
    await pageA.goto('/incidents');
    await pageA.getByRole('button', { name: '+ Create Incident' }).click();
    await pageA.getByLabel(/Title/i).fill(title);
    await pageA.getByLabel(/Creator Name/i).fill(creatorName);
    await pageA.getByLabel(/Severity/i).selectOption('medium');
    await pageA.getByLabel(/Latitude/i).fill('37.7749');
    await pageA.getByLabel(/Longitude/i).fill('-122.4194');
    await pageA.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(pageA).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
    await expect(pageA.getByPlaceholder('Add message…')).toBeEnabled();
    const incidentUrl = pageA.url();

    // 2. Browser B opens incident URL and joins
    await pageB.goto(incidentUrl);
    await pageB.getByPlaceholder('Your display name').fill(responderName);
    await pageB.getByRole('button', { name: 'Join Incident' }).click();
    await expect(pageB.getByPlaceholder('Add message…')).toBeEnabled();

    // 3-5. Browser A sends a message and Browser B receives it without refresh
    await pageA.getByPlaceholder('Add message…').fill(msgFromA);
    await pageA.getByRole('button', { name: 'Send' }).click();

    await expect(pageA.locator('.incident-feed-list').getByText(msgFromA)).toBeVisible();
    await expect(pageB.locator('.incident-feed-list').getByText(msgFromA)).toBeVisible();

    // 6-7. Browser B sends a message and Browser A receives it without refresh
    await pageB.getByPlaceholder('Add message…').fill(msgFromB);
    await pageB.getByRole('button', { name: 'Send' }).click();

    await expect(pageB.locator('.incident-feed-list').getByText(msgFromB)).toBeVisible();
    await expect(pageA.locator('.incident-feed-list').getByText(msgFromB)).toBeVisible();
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
