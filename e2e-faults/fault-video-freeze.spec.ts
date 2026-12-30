import { expect, test } from '@playwright/test';

const BACKEND_API = 'http://127.0.0.1:4000/api';

test('video tile detects video-freeze as reconnecting and recovers to live', async ({ page, request }) => {
  test.setTimeout(45_000);

  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `Fault Video ${uniqueSuffix}`;
  const creatorName = `Cmd-${uniqueSuffix}`;

  try {
    await page.goto('/incidents');
    await page.getByRole('button', { name: '+ Create Incident' }).click();
    await page.getByLabel(/Title/i).fill(title);
    await page.getByLabel(/Creator Name/i).fill(creatorName);
    await page.getByLabel(/Severity/i).selectOption('medium');
    await page.getByLabel(/Latitude/i).fill('37.7749');
    await page.getByLabel(/Longitude/i).fill('-122.4194');
    await page.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(page).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);
    await expect(page.getByTestId('video-player')).toBeVisible();
    await expect(page.getByTestId('video-state')).toHaveText('live', { timeout: 15_000 });

    // Freeze drone-1 video for 10s -> WHEP stall detector triggers 'reconnecting' after STALL_MS (4000ms)
    const res = await request.post(`${BACKEND_API}/control/fault`, {
      data: { kind: 'video-freeze', deviceId: 'drone-1', seconds: 10 },
    });
    expect(res.ok()).toBe(true);

    await expect(page.getByTestId('video-state')).toHaveText('reconnecting', { timeout: 15_000 });

    // Clear fault and verify stream recovers to 'live'
    const clearRes = await request.delete(`${BACKEND_API}/control/fault`);
    expect(clearRes.ok()).toBe(true);

    await expect(page.getByTestId('video-state')).toHaveText('live', { timeout: 15_000 });
  } finally {
    await request.delete(`${BACKEND_API}/control/fault`).catch(() => undefined);
  }
});
