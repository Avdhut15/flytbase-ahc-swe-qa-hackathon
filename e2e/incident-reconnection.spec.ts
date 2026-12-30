import { expect, test } from '@playwright/test';

test('recovers Socket.IO connection and real-time sync after temporary network outage', async ({ browser }) => {
  test.setTimeout(90_000);

  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `E2E Reconnection ${uniqueSuffix}`;
  const creatorName = `Commander-${uniqueSuffix}`;
  const responderName = `Responder-${uniqueSuffix}`;
  const postReconnectMsg = `After reconnect ${uniqueSuffix}`;

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    // 1. Browser A creates the incident
    await pageA.goto('/incidents');
    await pageA.getByRole('button', { name: '+ Create Incident' }).click();
    await pageA.getByLabel(/Title/i).fill(title);
    await pageA.getByLabel(/Creator Name/i).fill(creatorName);
    await pageA.getByLabel(/Severity/i).selectOption('high');
    await pageA.getByLabel(/Latitude/i).fill('37.7749');
    await pageA.getByLabel(/Longitude/i).fill('-122.4194');
    await pageA.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(pageA).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
    await expect(pageA.getByTestId('socket-status')).toHaveText('socket connected');
    const incidentUrl = pageA.url();

    // 2-3. Browser B joins and both active participants are visible
    await pageB.goto(incidentUrl);
    await pageB.getByPlaceholder('Your display name').fill(responderName);
    await pageB.getByRole('button', { name: 'Join Incident' }).click();

    await expect(pageB.getByTestId('socket-status')).toHaveText('socket connected');
    await expect(pageA.locator('.participants-panel').getByText(responderName, { exact: true })).toBeVisible();
    await expect(pageB.locator('.participants-panel').getByText(`${responderName} (you)`)).toBeVisible();

    // 4-5. Simulate temporary network outage for Browser B and verify reconnecting/disconnected state
    await contextB.setOffline(true);
    await expect(pageB.getByTestId('socket-status')).toHaveText(/socket (reconnecting|disconnected)/, {
      timeout: 60_000,
    });

    // 6-7. Restore Browser B network and verify automatic reconnection without refresh
    await contextB.setOffline(false);
    await expect(pageB.getByTestId('socket-status')).toHaveText('socket connected', { timeout: 30_000 });
    await expect(pageB.locator('.participants-panel').getByText(`${responderName} (you)`)).toBeVisible();

    // 8-10. Browser A sends a message after Browser B reconnects; Browser B receives it and A still shows B active
    await pageA.getByPlaceholder('Add message…').fill(postReconnectMsg);
    await pageA.getByRole('button', { name: 'Send' }).click();

    await expect(pageB.locator('.incident-feed-list').getByText(postReconnectMsg)).toBeVisible();
    const rowBInA = pageA.locator('.participants-panel .participant-row', { hasText: responderName });
    await expect(rowBInA.locator('.pill-active')).toBeVisible();
  } finally {
    await contextB.setOffline(false).catch(() => undefined);
    await contextA.close();
    await contextB.close();
  }
});
