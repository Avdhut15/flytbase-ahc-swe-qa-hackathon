import { expect, test } from '@playwright/test';

test('late joiner sees prior messages, annotations, history, and summary without refreshing', async ({ browser }) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `E2E Late Joiner ${uniqueSuffix}`;
  const creatorName = `Commander-${uniqueSuffix}`;
  const responderName = `LateResponder-${uniqueSuffix}`;
  const earlyMsg = `Initial update ${uniqueSuffix}`;
  const markerLabel = `Hazard-${uniqueSuffix}`;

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
    await pageA.getByLabel(/Severity/i).selectOption('high');
    await pageA.getByLabel(/Latitude/i).fill('37.7749');
    await pageA.getByLabel(/Longitude/i).fill('-122.4194');
    await pageA.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(pageA).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
    const incidentUrl = pageA.url();

    // 2. Browser A sends a unique message
    await pageA.getByPlaceholder('Add message…').fill(earlyMsg);
    await pageA.getByRole('button', { name: 'Send' }).click();
    await expect(pageA.locator('.incident-feed-list').getByText(earlyMsg)).toBeVisible();

    // 3. Browser A creates a map annotation with a unique label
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
    await expect(pageA.locator('.incident-history-list').getByText(markerLabel)).toBeVisible();

    // 4. Browser B opens the incident URL after these actions and joins
    await pageB.goto(incidentUrl);
    await pageB.getByPlaceholder('Your display name').fill(responderName);
    await pageB.getByRole('button', { name: 'Join Incident' }).click();
    await expect(pageB.locator('.participants-panel').getByText(`${responderName} (you)`)).toBeVisible();

    // 5. Browser B sees the earlier message in feed and history
    await expect(pageB.locator('.incident-feed-list').getByText(earlyMsg)).toBeVisible();
    await expect(pageB.locator('.incident-history-list').getByText(earlyMsg)).toBeVisible();

    // 6. Browser B sees the earlier annotation in incident history
    await expect(pageB.locator('.incident-history-list').getByText(markerLabel)).toBeVisible();

    // 7. Browser B opens Late-Joiner Summary and verifies counts + highlights
    await pageB.getByRole('button', { name: 'Late-Joiner Summary' }).click();
    const summaryDialog = pageB.getByRole('dialog', { name: 'Incident Summary' });
    await expect(summaryDialog).toBeVisible();
    await expect(summaryDialog.getByText('2 active / 2 total')).toBeVisible();
    await expect(summaryDialog.getByText(markerLabel)).toBeVisible();

    // 8. Browser A receives Browser B's participant update without refreshing
    await expect(pageA.locator('.participants-panel').getByText(responderName, { exact: true })).toBeVisible();
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
