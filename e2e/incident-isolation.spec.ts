import { expect, test } from '@playwright/test';

test('keeps messages and annotations isolated between two separate incidents', async ({ browser }) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const titleA = `E2E Incident A ${uniqueSuffix}`;
  const titleB = `E2E Incident B ${uniqueSuffix}`;
  const creatorA = `CmdA-${uniqueSuffix}`;
  const creatorB = `CmdB-${uniqueSuffix}`;
  const msgA = `Only in A ${uniqueSuffix}`;
  const msgB = `Only in B ${uniqueSuffix}`;
  const markerA = `MarkerA-${uniqueSuffix}`;

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    // 1. Browser A creates Incident A
    await pageA.goto('/incidents');
    await pageA.getByRole('button', { name: '+ Create Incident' }).click();
    await pageA.getByLabel(/Title/i).fill(titleA);
    await pageA.getByLabel(/Creator Name/i).fill(creatorA);
    await pageA.getByLabel(/Severity/i).selectOption('high');
    await pageA.getByLabel(/Latitude/i).fill('37.7749');
    await pageA.getByLabel(/Longitude/i).fill('-122.4194');
    await pageA.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(pageA).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
    await expect(pageA.getByText(titleA, { exact: true })).toBeVisible();
    await expect(pageA.getByTestId('socket-status')).toHaveText('socket connected');

    // 2-3. Browser B creates Incident B
    await pageB.goto('/incidents');
    await pageB.getByRole('button', { name: '+ Create Incident' }).click();
    await pageB.getByLabel(/Title/i).fill(titleB);
    await pageB.getByLabel(/Creator Name/i).fill(creatorB);
    await pageB.getByLabel(/Severity/i).selectOption('low');
    await pageB.getByLabel(/Latitude/i).fill('37.7850');
    await pageB.getByLabel(/Longitude/i).fill('-122.4090');
    await pageB.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(pageB).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
    await expect(pageB.getByText(titleB, { exact: true })).toBeVisible();
    await expect(pageB.getByTestId('socket-status')).toHaveText('socket connected');
    expect(pageA.url()).not.toBe(pageB.url());

    // 4-5. Browser A sends a message; visible in A, never in B
    await pageA.getByPlaceholder('Add message…').fill(msgA);
    await pageA.getByRole('button', { name: 'Send' }).click();
    await expect(pageA.locator('.incident-feed-list').getByText(msgA)).toBeVisible();
    await expect(pageB.locator('.incident-feed-list').getByText(msgA)).toHaveCount(0);

    // 6-7. Browser B sends a message; visible in B, never in A
    await pageB.getByPlaceholder('Add message…').fill(msgB);
    await pageB.getByRole('button', { name: 'Send' }).click();
    await expect(pageB.locator('.incident-feed-list').getByText(msgB)).toBeVisible();
    await expect(pageA.locator('.incident-feed-list').getByText(msgB)).toHaveCount(0);

    // 8-9. Browser A creates a map annotation; visible in A's history, never in B's history
    await pageA.getByRole('button', { name: '+ Marker' }).click();
    const mapCanvas = pageA.getByTestId('map-canvas');
    await expect(mapCanvas).toBeVisible();
    const box = await mapCanvas.boundingBox();
    expect(box).not.toBeNull();

    pageA.once('dialog', async (dialog) => {
      await dialog.accept(markerA);
    });

    await mapCanvas.click({
      position: {
        x: Math.floor((box?.width ?? 400) / 2),
        y: Math.floor((box?.height ?? 300) / 2),
      },
    });

    await expect(pageA.locator('.incident-history-list').getByText(markerA)).toBeVisible();
    await expect(pageB.locator('.incident-history-list').getByText(markerA)).toHaveCount(0);

    // 10. Both browsers remain connected with their own incident data intact
    await expect(pageA.getByTestId('socket-status')).toHaveText('socket connected');
    await expect(pageB.getByTestId('socket-status')).toHaveText('socket connected');
    await expect(pageA.locator('.incident-feed-list').getByText(msgA)).toBeVisible();
    await expect(pageB.locator('.incident-feed-list').getByText(msgB)).toBeVisible();
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
