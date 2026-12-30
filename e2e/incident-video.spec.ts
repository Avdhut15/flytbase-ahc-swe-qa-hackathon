import { expect, test } from '@playwright/test';

test('switches drone video feeds, minimizes/restores, and closes/reopens without affecting backend stream', async ({
  browser,
}) => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `E2E Video ${uniqueSuffix}`;
  const creatorName = `Commander-${uniqueSuffix}`;

  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  try {
    // 1. Create incident in Browser A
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

    // 2-4. Verify initial drone list and video association (drone-1)
    await expect(pageA.getByTestId('device-row-drone-1')).toBeVisible();
    await expect(pageA.getByTestId('device-row-drone-2')).toBeVisible();

    const videoSelect = pageA.getByLabel('Select drone video');
    await expect(videoSelect).toBeVisible();
    await expect(videoSelect).toHaveValue('drone-1');
    await expect(pageA.getByTestId('video-player')).toBeVisible();
    await expect(pageA.getByTestId('video-state')).not.toHaveText('off');

    // 5-6. Switch video viewer to drone-2
    await videoSelect.selectOption('drone-2');
    await expect(videoSelect).toHaveValue('drone-2');
    await expect(pageA.getByTestId('video-state')).not.toHaveText('off');

    // 7. Minimize video viewer and verify map controls remain accessible
    await pageA.getByRole('button', { name: 'Minimize video' }).click();
    await expect(pageA.getByTestId('video-player')).toHaveCount(0);
    await expect(pageA.getByRole('button', { name: '+ Marker' })).toBeVisible();
    await expect(pageA.getByRole('button', { name: '2D' })).toBeVisible();

    // 8. Restore video viewer and verify selected drone (drone-2) is preserved
    await pageA.getByRole('button', { name: 'Restore video' }).click();
    await expect(pageA.getByTestId('video-player')).toBeVisible();
    await expect(videoSelect).toHaveValue('drone-2');

    // 9-10. Close local video viewer; verify Browser B still has active video and Browser A can reopen it
    await pageA.getByRole('button', { name: 'Close video' }).click();
    await expect(pageA.getByRole('button', { name: 'Show FPV Video' })).toBeVisible();
    await expect(pageA.getByTestId('video-player')).toHaveCount(0);

    await pageB.goto(incidentUrl);
    await expect(pageB.getByTestId('video-player')).toBeVisible();
    await expect(pageB.getByTestId('video-state')).not.toHaveText('off');

    await pageA.getByRole('button', { name: 'Show FPV Video' }).click();
    await expect(pageA.getByTestId('video-player')).toBeVisible();
    await expect(videoSelect).toHaveValue('drone-2');
  } finally {
    await contextA.close();
    await contextB.close();
  }
});
