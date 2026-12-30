import { expect, test } from '@playwright/test';

const BACKEND_API = 'http://127.0.0.1:4000/api';

test('drone freshness transitions from live to stale when simulator goes offline and recovers to live', async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);

  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const title = `E2E Freshness ${uniqueSuffix}`;
  const creatorName = `Commander-${uniqueSuffix}`;

  try {
    // 1-2. Open app, create an incident, and verify initial drone telemetry is 'live'
    await page.goto('/incidents');
    await page.getByRole('button', { name: '+ Create Incident' }).click();
    await page.getByLabel(/Title/i).fill(title);
    await page.getByLabel(/Creator Name/i).fill(creatorName);
    await page.getByLabel(/Severity/i).selectOption('medium');
    await page.getByLabel(/Latitude/i).fill('37.7749');
    await page.getByLabel(/Longitude/i).fill('-122.4194');
    await page.getByRole('button', { name: 'Create & Join Incident' }).click();

    await expect(page).toHaveURL(/\/incidents\/[0-9a-f-]+$/i);

    const droneRow = page.getByTestId('device-row-drone-1');
    await expect(droneRow).toBeVisible();
    await expect(droneRow.locator('.pill-freshness-live')).toBeVisible({ timeout: 10_000 });

    // 3-5. Stop simulator telemetry using backend fault control (sim-offline) and verify transition to 'stale'
    const faultRes = await request.post(`${BACKEND_API}/control/fault`, {
      data: { kind: 'sim-offline', seconds: 30 },
    });
    expect(faultRes.ok()).toBe(true);

    // Thresholds: LIVE_MAX = 2500ms, DELAYED_MAX = 6000ms -> stale after >6000ms
    await expect(droneRow.locator('.pill-freshness-stale')).toBeVisible({ timeout: 15_000 });

    // 6-7. Clear fault to restore simulator telemetry and verify freshness returns to 'live'
    const clearRes = await request.delete(`${BACKEND_API}/control/fault`);
    expect(clearRes.ok()).toBe(true);

    await expect(droneRow.locator('.pill-freshness-live')).toBeVisible({ timeout: 15_000 });
  } finally {
    await request.delete(`${BACKEND_API}/control/fault`).catch(() => undefined);
  }
});
