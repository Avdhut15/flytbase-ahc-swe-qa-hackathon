import { useEffect, useRef, useState } from 'react';
import { useTelemetryStore } from '../store/telemetry.store';
import { TESTIDS } from '../testids';
import { playWhep, type WhepState } from './whep';

export function VideoTile() {
  const selected = useTelemetryStore((s) => s.selectedDeviceId);
  const devices = useTelemetryStore((s) => s.devices);
  const drones = devices.filter((d) => d.type === 'drone');

  const [overrideDroneId, setOverrideDroneId] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [closed, setClosed] = useState(false);

  const selectedDevice = devices.find((d) => d.id === selected);
  const selectedDroneId = selectedDevice?.type === 'drone' ? selectedDevice.id : selectedDevice?.droneId;
  const activeDroneId =
    overrideDroneId && drones.some((d) => d.id === overrideDroneId) ? overrideDroneId : selectedDroneId;
  const activeDrone = drones.find((d) => d.id === activeDroneId);

  const video = useTelemetryStore((s) => (activeDroneId ? s.data[activeDroneId]?.video : undefined));
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<WhepState>('connecting');

  const enabled = !closed && !minimized && video?.enabled === true && !!video.url;

  useEffect(() => {
    const el = videoRef.current;
    if (!enabled || !el || !video?.url) return;
    setState('connecting');
    return playWhep(video.url, el, setState);
  }, [enabled, video?.url]);

  const label = video?.enabled !== true || !video.url ? 'off' : state === 'playing' ? 'live' : state;

  if (closed) {
    return (
      <button type="button" className="video-restore-btn btn btn-small" onClick={() => setClosed(false)}>
        Show FPV Video
      </button>
    );
  }

  return (
    <div className={`video-tile ${minimized ? 'video-tile-minimized' : ''}`}>
      <div className="video-header">
        <div className="video-header-left">
          <span>FPV</span>
          {drones.length > 0 ? (
            <select
              aria-label="Select drone video"
              className="video-drone-select"
              value={activeDroneId ?? ''}
              onChange={(e) => setOverrideDroneId(e.target.value || null)}
            >
              {drones.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          ) : (
            <span>{activeDrone?.name ? `· ${activeDrone.name}` : ''}</span>
          )}
        </div>
        <div className="video-header-actions">
          <span className={`muted video-state video-state-${label}`} data-testid={TESTIDS.videoState}>
            {label}
          </span>
          <button
            type="button"
            className="video-icon-btn"
            aria-label={minimized ? 'Restore video' : 'Minimize video'}
            title={minimized ? 'Restore video' : 'Minimize video'}
            onClick={() => setMinimized((m) => !m)}
          >
            {minimized ? '□' : '—'}
          </button>
          <button
            type="button"
            className="video-icon-btn"
            aria-label="Close video"
            title="Close video"
            onClick={() => setClosed(true)}
          >
            ×
          </button>
        </div>
      </div>
      {!minimized &&
        (video?.enabled === true && video.url ? (
          <video
            data-testid={TESTIDS.videoPlayer}
            data-state={state}
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className="video-player"
          />
        ) : (
          <div className="video-placeholder" data-testid={TESTIDS.videoPlayer} data-state="off">
            Video off
          </div>
        ))}
    </div>
  );
}
