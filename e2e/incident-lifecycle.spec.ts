import { expect, test } from '@playwright/test';

test('enforces creator-only close/reopen and syncs closed and reopened state in real time', async ({ browser }) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `E2E Lifecycle ${uniqueSuffix}`;
  const creatorName = `Commander-${uniqueSuffix}`;
  const responderName = `Responder-${uniqueSuffix}`;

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
    await pageA.getByLabel(/Severity/i).selectOption('critical');
    await pageA.getByLabel(/Latitude/i).fill('37.7749');
    await pageA.getByLabel(/Longitude/i).fill('-122.4194');
    await pageA.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(pageA).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
    const incidentUrl = pageA.url();

    // 2. Browser B joins as an ordinary participant
    await pageB.goto(incidentUrl);
    await pageB.getByPlaceholder('Your display name').fill(responderName);
    await pageB.getByRole('button', { name: 'Join Incident' }).click();
    await expect(pageB.locator('.participants-panel').getByText(`${responderName} (you)`)).toBeVisible();

    // 3-4. Verify creator-only Close Incident visibility and backend 403 enforcement for non-creators
    await expect(pageA.getByRole('button', { name: 'Close Incident' })).toBeVisible();
    await expect(pageB.getByRole('button', { name: 'Close Incident' })).toHaveCount(0);

    const incidentId = incidentUrl.split('/').pop();
    const unauthClose = await pageB.request.post(`http://127.0.0.1:4000/api/incidents/${incidentId}/close`, {
      data: { actorName: responderName },
    });
    expect(unauthClose.status()).toBe(403);

    // 5-6. Browser A closes the incident via confirmation dialog
    pageA.once('dialog', async (dialog) => {
      await dialog.accept();
    });
    await pageA.getByRole('button', { name: 'Close Incident' }).click();

    await expect(pageA.locator('.workspace-title-group .pill-closed')).toBeVisible();
    await expect(pageA.getByText(/This incident is closed \(read-only\)/i)).toBeVisible();
    await expect(pageA.getByPlaceholder('Incident is closed')).toBeDisabled();

    // 7-8. Browser B receives closed status in real time and has no Reopen/Close controls
    await expect(pageB.locator('.workspace-title-group .pill-closed')).toBeVisible();
    await expect(pageB.getByText(/This incident is closed \(read-only\)/i)).toBeVisible();
    await expect(pageB.getByPlaceholder('Incident is closed')).toBeDisabled();
    await expect(pageB.getByRole('button', { name: 'Reopen Incident' })).toHaveCount(0);
    await expect(pageB.getByRole('button', { name: 'Close Incident' })).toHaveCount(0);

    // 9-10. Browser A reopens the incident and both browsers sync to open without refreshing
    await expect(pageA.getByRole('button', { name: 'Reopen Incident' })).toBeVisible();
    await pageA.getByRole('button', { name: 'Reopen Incident' }).click();

    await expect(pageA.locator('.workspace-title-group .pill-open')).toBeVisible();
    await expect(pageA.getByPlaceholder('Add message…')).toBeEnabled();

    await expect(pageB.locator('.workspace-title-group .pill-open')).toBeVisible();
    await expect(pageB.getByPlaceholder('Add message…')).toBeEnabled();
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
