import { expect, test } from '@playwright/test';

test('creates a map marker annotation in Browser A and syncs it to Browser B in real time', async ({ browser }) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `E2E Annotations ${uniqueSuffix}`;
  const creatorName = `Commander-${uniqueSuffix}`;
  const responderName = `Responder-${uniqueSuffix}`;
  const markerLabel = `LZ-${uniqueSuffix}`;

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
    await expect(pageA.getByRole('button', { name: '+ Marker' })).toBeVisible({ timeout: 15_000 });
    const incidentUrl = pageA.url();

    // 2. Browser B opens the incident URL and joins
    await pageB.goto(incidentUrl);
    await pageB.getByPlaceholder('Your display name').fill(responderName);
    await pageB.getByRole('button', { name: 'Join Incident' }).click();
    await expect(pageB.getByRole('button', { name: '+ Marker' })).toBeVisible({ timeout: 15_000 });

    // 3-4. Browser A enables Marker mode, clicks the Cesium map canvas, and enters label in prompt
    await pageA.getByRole('button', { name: '+ Marker' }).click();
    const mapCanvas = pageA.getByTestId('map-canvas');
    await expect(mapCanvas).toBeVisible();

    const box = await mapCanvas.boundingBox();
    expect(box).not.toBeNull();

    pageA.once('dialog', async (dialog) => {
      await dialog.accept(markerLabel);
    });

    await mapCanvas.click({
      position: {
        x: Math.floor((box?.width ?? 400) / 2),
        y: Math.floor((box?.height ?? 300) / 2),
      },
    });

    // 5-6. Verify annotation_created appears in Browser A and syncs to Browser B without refresh
    await expect(pageA.locator('.incident-history-list').getByText(markerLabel)).toBeVisible();
    await expect(pageB.locator('.incident-history-list').getByText(markerLabel)).toBeVisible();
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
