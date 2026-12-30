import { describe, expect, it } from 'vitest';
import { FRESHNESS_THRESHOLDS_MS, getTelemetryFreshness } from './freshness';
import type { DeviceData } from './telemetry.store';

function makeDeviceData(ts: number, connected = true): DeviceData {
  return {
    heartbeat: {
      connected,
      system_time: ts,
      device_heartbeat_timestamp: ts,
    },
    global_position: {
      position: { latitude: 37.77, longitude: -122.41, height: 10, elevation: 20, gps_satellites: 12 },
      speed: { horizontal: 0, vertical: 0 },
      home_position: { latitude: 37.77, longitude: -122.41, distance: 0 },
      timestamp: ts,
    },
  };
}

describe('getTelemetryFreshness', () => {
  it('returns disconnected when socket is not connected', () => {
    const now = 100_000;
    expect(getTelemetryFreshness(makeDeviceData(now), 'disconnected', now)).toBe('disconnected');
    expect(getTelemetryFreshness(makeDeviceData(now), 'reconnecting', now)).toBe('disconnected');
  });

  it('returns unavailable when no telemetry exists or heartbeat.connected is false', () => {
    const now = 100_000;
    expect(getTelemetryFreshness(undefined, 'connected', now)).toBe('unavailable');
    expect(getTelemetryFreshness(makeDeviceData(now, false), 'connected', now)).toBe('unavailable');
  });

  it('classifies live, delayed, and stale based on payload timestamps (not treating retained old payloads as live)', () => {
    const now = 100_000;
    expect(getTelemetryFreshness(makeDeviceData(now - 500), 'connected', now)).toBe('live');
    expect(
      getTelemetryFreshness(makeDeviceData(now - FRESHNESS_THRESHOLDS_MS.LIVE_MAX - 100), 'connected', now),
    ).toBe('delayed');
    expect(
      getTelemetryFreshness(makeDeviceData(now - FRESHNESS_THRESHOLDS_MS.DELAYED_MAX - 500), 'connected', now),
    ).toBe('stale');
  });
});
