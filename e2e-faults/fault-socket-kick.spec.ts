import { expect, test } from '@playwright/test';

const BACKEND_API = 'http://127.0.0.1:4000/api';

test('clients recover room sync after socket-kick fault', async ({ browser, request }) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `Fault Kick ${uniqueSuffix}`;
  const creatorName = `Cmd-${uniqueSuffix}`;
  const responderName = `Resp-${uniqueSuffix}`;
  const postKickMsg = `After kick ${uniqueSuffix}`;

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    await pageA.goto('/incidents');
    await pageA.getByRole('button', { name: '+ Create Incident' }).click();
    await pageA.getByLabel(/Title/i).fill(title);
    await pageA.getByLabel(/Creator Name/i).fill(creatorName);
    await pageA.getByLabel(/Severity/i).selectOption('medium');
    await pageA.getByLabel(/Latitude/i).fill('37.7749');
    await pageA.getByLabel(/Longitude/i).fill('-122.4194');
    await pageA.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(pageA).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
    await expect(pageA.getByTestId('socket-status')).toHaveText('socket connected');
    const incidentUrl = pageA.url();

    await pageB.goto(incidentUrl);
    await pageB.getByPlaceholder('Your display name').fill(responderName);
    await pageB.getByRole('button', { name: 'Join Incident' }).click();
    await expect(pageB.getByTestId('socket-status')).toHaveText('socket connected');

    // Inject instantaneous socket-kick fault
    const res = await request.post(`${BACKEND_API}/control/fault`, {
      data: { kind: 'socket-kick' },
    });
    expect(res.ok()).toBe(true);

    // Both clients must recover to connected and continue real-time incident messaging
    await expect(pageA.getByTestId('socket-status')).toHaveText('socket connected', { timeout: 15_000 });
    await expect(pageB.getByTestId('socket-status')).toHaveText('socket connected', { timeout: 15_000 });

    await pageA.getByPlaceholder('Add message…').fill(postKickMsg);
    await pageA.getByRole('button', { name: 'Send' }).click();
    await expect(pageB.locator('.incident-feed-list').getByText(postKickMsg)).toBeVisible({ timeout: 10_000 });
  } finally {
    await request.delete(`${BACKEND_API}/control/fault`).catch(() => undefined);
    await contextA.close();
    await contextB.close();
  }
});
