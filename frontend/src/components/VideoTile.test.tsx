import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const { playWhepMock } = vi.hoisted(() => ({
  playWhepMock: vi.fn(() => () => undefined),
}));

vi.mock('./whep', () => ({
  playWhep: playWhepMock,
}));

import { useTelemetryStore } from '../store/telemetry.store';
import { VideoTile } from './VideoTile';
import { TESTIDS } from '../testids';

describe('VideoTile', () => {
  beforeEach(() => {
    useTelemetryStore.getState().reset();
    playWhepMock.mockClear();
    useTelemetryStore.getState().setDevices([
      { id: 'drone-1', type: 'drone', name: 'Drone 1' },
      { id: 'drone-2', type: 'drone', name: 'Drone 2' },
    ]);
    useTelemetryStore.getState().applyPayload('drone-1', 'video', {
      enabled: true,
      url: 'http://localhost:8889/drone-1/whep',
    });
    useTelemetryStore.getState().applyPayload('drone-2', 'video', {
      enabled: true,
      url: 'http://localhost:8889/drone-2/whep',
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('switches drone video feeds, minimizes/restores, and closes/reopens locally', () => {
    render(<VideoTile />);

    expect(playWhepMock).toHaveBeenCalledWith('http://localhost:8889/drone-1/whep', expect.any(HTMLVideoElement), expect.any(Function));

    // Switch to Drone 2
    fireEvent.change(screen.getByLabelText('Select drone video'), { target: { value: 'drone-2' } });
    expect(playWhepMock).toHaveBeenLastCalledWith('http://localhost:8889/drone-2/whep', expect.any(HTMLVideoElement), expect.any(Function));

    // Minimize and restore
    fireEvent.click(screen.getByLabelText('Minimize video'));
    expect(screen.queryByTestId(TESTIDS.videoPlayer)).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Restore video'));
    expect(screen.getByTestId(TESTIDS.videoPlayer)).toBeInTheDocument();

    // Close and reopen without mutating backend/store video state
    fireEvent.click(screen.getByLabelText('Close video'));
    expect(screen.getByText('Show FPV Video')).toBeInTheDocument();
    expect(useTelemetryStore.getState().data['drone-2']?.video?.enabled).toBe(true);

    fireEvent.click(screen.getByText('Show FPV Video'));
    expect(screen.getByTestId(TESTIDS.videoPlayer)).toBeInTheDocument();
  });
});
