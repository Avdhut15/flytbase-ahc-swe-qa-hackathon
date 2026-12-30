import type { SocketStatus } from '../socket/socket-client';
import type { DeviceData } from './telemetry.store';

export type TelemetryFreshness = 'live' | 'delayed' | 'stale' | 'disconnected' | 'unavailable';

/**
 * Thresholds in milliseconds based on simulator cadence:
 * - heartbeat is published at 1 Hz (1000 ms)
 * - global_position is published at 2 Hz (500 ms)
 *
 * Using the payload's own epoch-ms timestamp ensures that a retained old payload
 * replayed on Socket.IO reconnect is not treated as live.
 */
export const FRESHNESS_THRESHOLDS_MS = {
  LIVE_MAX: 2500,
  DELAYED_MAX: 6000,
} as const;

export function getLatestTelemetryTimestamp(data: DeviceData | undefined): number | null {
  if (!data) return null;
  const candidates: number[] = [];
  if (typeof data.heartbeat?.device_heartbeat_timestamp === 'number') {
    candidates.push(data.heartbeat.device_heartbeat_timestamp);
  }
  if (typeof data.heartbeat?.system_time === 'number') {
    candidates.push(data.heartbeat.system_time);
  }
  if (typeof data.global_position?.timestamp === 'number') {
    candidates.push(data.global_position.timestamp);
  }
  if (candidates.length === 0) return null;
  return Math.max(...candidates);
}

export function getTelemetryFreshness(
  data: DeviceData | undefined,
  socketStatus: SocketStatus,
  now = Date.now(),
): TelemetryFreshness {
  if (socketStatus !== 'connected') {
    return 'disconnected';
  }
  if (!data || data.heartbeat?.connected === false) {
    return 'unavailable';
  }
  const latestTs = getLatestTelemetryTimestamp(data);
  if (latestTs === null) {
    return 'unavailable';
  }
  const ageMs = Math.max(0, now - latestTs);
  if (ageMs <= FRESHNESS_THRESHOLDS_MS.LIVE_MAX) {
    return 'live';
  }
  if (ageMs <= FRESHNESS_THRESHOLDS_MS.DELAYED_MAX) {
    return 'delayed';
  }
  return 'stale';
}
