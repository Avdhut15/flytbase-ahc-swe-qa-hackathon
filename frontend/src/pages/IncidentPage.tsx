import { Suspense, lazy, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  DEVICES_TOPIC,
  INCIDENT_EVENTS,
  type DeviceInfo,
  type IncidentAnnotationCreatedPayload,
  type IncidentAnnotationDeletedPayload,
  type IncidentClosedPayload,
  type IncidentParticipantJoinedPayload,
  type IncidentParticipantLeftPayload,
  type IncidentReopenedPayload,
} from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { closeIncident, fetchIncident, joinIncident, leaveIncident, reopenIncident } from '../api/incidents';
import { AlertToasts } from '../components/AlertToasts';
import { DeviceList } from '../components/DeviceList';
import { IncidentFeed } from '../components/IncidentFeed';
import { IncidentHistoryPanel } from '../components/IncidentHistoryPanel';
import { IncidentSummaryModal } from '../components/IncidentSummaryModal';
import { ParticipantsPanel } from '../components/ParticipantsPanel';
import { SocketBadge } from '../components/SocketBadge';
import { TelemetryPanel } from '../components/TelemetryPanel';
import { VideoTile } from '../components/VideoTile';
import { config } from '../config';
import { useDeviceSubscriptions } from '../hooks/useDeviceSubscriptions';
import { socketClient, type SocketStatus } from '../socket/socket-client';
import { useIncidentStore } from '../store/incident.store';
import { useTelemetryStore } from '../store/telemetry.store';
import {
  creatorParticipantStorageKey,
  creatorTokenStorageKey,
  participantStorageKey,
} from './IncidentsLobbyPage';

const CesiumMap = lazy(() => import('../components/CesiumMap').then((m) => ({ default: m.CesiumMap })));

type MobileTab = 'map' | 'devices' | 'collab';

export function IncidentPage() {
  const { incidentId = '' } = useParams<{ incidentId: string }>();
  const devices = useTelemetryStore((s) => s.devices);
  const setDevices = useTelemetryStore((s) => s.setDevices);

  const incident = useIncidentStore((s) => s.incident);
  const currentParticipant = useIncidentStore((s) => s.currentParticipant);
  const setIncidentState = useIncidentStore((s) => s.setIncidentState);
  const setCurrentParticipant = useIncidentStore((s) => s.setCurrentParticipant);
  const upsertParticipant = useIncidentStore((s) => s.upsertParticipant);
  const appendAnnotation = useIncidentStore((s) => s.appendAnnotation);
  const removeAnnotation = useIncidentStore((s) => s.removeAnnotation);
  const appendEvent = useIncidentStore((s) => s.appendEvent);
  const markClosed = useIncidentStore((s) => s.markClosed);
  const markReopened = useIncidentStore((s) => s.markReopened);
  const resetIncident = useIncidentStore((s) => s.reset);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [socketStatus, setSocketStatus] = useState<SocketStatus>(socketClient.status);
  const [mobileTab, setMobileTab] = useState<MobileTab>('map');
  const [leftIdentity, setLeftIdentity] = useState<{ participantId: string; displayName: string } | null>(null);

  const creatorToken = incidentId ? localStorage.getItem(creatorTokenStorageKey(incidentId)) : null;
  const isCreator = Boolean(creatorToken);

  const prevStatusRef = useRef<SocketStatus>(socketClient.status);

  const loadAndRestore = useCallback(async () => {
    if (!incidentId) return;
    const detail = await fetchIncident(incidentId);
    setIncidentState(detail);

    const hasCreatorToken = Boolean(localStorage.getItem(creatorTokenStorageKey(incidentId)));
    const storedRaw =
      sessionStorage.getItem(participantStorageKey(incidentId)) ??
      localStorage.getItem(participantStorageKey(incidentId)) ??
      (hasCreatorToken ? localStorage.getItem(creatorParticipantStorageKey(incidentId)) : null);

    if (storedRaw) {
      try {
        const stored = JSON.parse(storedRaw) as { participantId?: string; displayName?: string };
        const matched = detail.participants.find((p) => p.id === stored.participantId);
        if (matched && matched.isActive) {
          const rec = JSON.stringify({ participantId: matched.id, displayName: matched.displayName });
          sessionStorage.setItem(participantStorageKey(incidentId), rec);
          localStorage.setItem(participantStorageKey(incidentId), rec);
          setCurrentParticipant(matched);
          setLeftIdentity(null);
        } else if (matched && !matched.isActive && detail.incident.status === 'open') {
          const rejoined = await joinIncident(incidentId, {
            displayName: matched.displayName,
            participantId: matched.id,
          });
          const rec = JSON.stringify({
            participantId: rejoined.participant.id,
            displayName: rejoined.participant.displayName,
          });
          sessionStorage.setItem(participantStorageKey(incidentId), rec);
          localStorage.setItem(participantStorageKey(incidentId), rec);
          upsertParticipant(rejoined.participant);
          setCurrentParticipant(rejoined.participant);
          setLeftIdentity(null);
        } else if (!matched) {
          sessionStorage.removeItem(participantStorageKey(incidentId));
          localStorage.removeItem(participantStorageKey(incidentId));
          setCurrentParticipant(null);
        } else {
          setCurrentParticipant(null);
        }
      } catch {
        sessionStorage.removeItem(participantStorageKey(incidentId));
        localStorage.removeItem(participantStorageKey(incidentId));
        setCurrentParticipant(null);
      }
    } else {
      setCurrentParticipant(null);
    }
  }, [incidentId, setIncidentState, setCurrentParticipant, upsertParticipant]);

  useEffect(() => {
    socketClient.connect(config.apiUrl, config.orgId);
    const unsubDevices = socketClient.subscribe(DEVICES_TOPIC, (payload) => {
      if (Array.isArray(payload)) setDevices(payload as DeviceInfo[]);
    });
    apiFetch<{ devices: DeviceInfo[] }>('/api/devices')
      .then((res) => {
        if (useTelemetryStore.getState().devices.length === 0) setDevices(res.devices);
      })
      .catch(() => undefined);

    return () => {
      unsubDevices();
      socketClient.disconnect();
    };
  }, [setDevices]);

  useDeviceSubscriptions(devices, config.orgId);

  useEffect(() => {
    if (!incidentId) return;
    let active = true;
    setLoading(true);
    setError(null);

    loadAndRestore()
      .catch((err) => {
        if (active) setError((err as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const offJoined = socketClient.onIncidentEvent<IncidentParticipantJoinedPayload>(
      INCIDENT_EVENTS.PARTICIPANT_JOINED,
      (p) => {
        if (p.incidentId !== incidentId) return;
        upsertParticipant(p.participant);
        if (p.event) appendEvent(p.event);
      },
    );
    const offLeft = socketClient.onIncidentEvent<IncidentParticipantLeftPayload>(
      INCIDENT_EVENTS.PARTICIPANT_LEFT,
      (p) => {
        if (p.incidentId !== incidentId) return;
        upsertParticipant(p.participant);
        if (p.event) appendEvent(p.event);
      },
    );
    const offAnnCreated = socketClient.onIncidentEvent<IncidentAnnotationCreatedPayload>(
      INCIDENT_EVENTS.ANNOTATION_CREATED,
      (p) => {
        if (p.incidentId !== incidentId) return;
        appendAnnotation(p.annotation);
        if (p.event) appendEvent(p.event);
      },
    );
    const offAnnDeleted = socketClient.onIncidentEvent<IncidentAnnotationDeletedPayload>(
      INCIDENT_EVENTS.ANNOTATION_DELETED,
      (p) => {
        if (p.incidentId !== incidentId) return;
        removeAnnotation(p.annotationId);
        if (p.event) appendEvent(p.event);
      },
    );
    const offClosed = socketClient.onIncidentEvent<IncidentClosedPayload>(INCIDENT_EVENTS.CLOSED, (p) => {
      if (p.incidentId !== incidentId) return;
      markClosed(p.incident);
      if (p.event) appendEvent(p.event);
    });
    const offReopened = socketClient.onIncidentEvent<IncidentReopenedPayload>(INCIDENT_EVENTS.REOPENED, (p) => {
      if (p.incidentId !== incidentId) return;
      markReopened(p.incident);
      if (p.event) appendEvent(p.event);
    });

    setSocketStatus(socketClient.status);
    const offStatus = socketClient.onStatus((nextStatus) => {
      const prev = prevStatusRef.current;
      prevStatusRef.current = nextStatus;
      setSocketStatus(nextStatus);
      if (nextStatus === 'connected' && prev === 'reconnecting') {
        void loadAndRestore().catch(() => undefined);
      }
    });

    return () => {
      active = false;
      offJoined();
      offLeft();
      offAnnCreated();
      offAnnDeleted();
      offClosed();
      offReopened();
      offStatus();
      resetIncident();
    };
  }, [
    incidentId,
    loadAndRestore,
    upsertParticipant,
    appendAnnotation,
    removeAnnotation,
    appendEvent,
    markClosed,
    markReopened,
    resetIncident,
  ]);

  useEffect(() => {
    if (!incident?.id) return;
    socketClient.joinIncidentRoom(incident.id);
    return () => {
      socketClient.leaveIncidentRoom(incident.id);
    };
  }, [incident?.id]);

  async function handleJoin(e: FormEvent) {
    e.preventDefault();
    if (!incident || incident.status !== 'open' || !displayName.trim()) return;
    setJoining(true);
    setJoinError(null);
    try {
      const res = await joinIncident(incident.id, { displayName: displayName.trim() });
      const rec = JSON.stringify({ participantId: res.participant.id, displayName: res.participant.displayName });
      sessionStorage.setItem(participantStorageKey(incident.id), rec);
      localStorage.setItem(participantStorageKey(incident.id), rec);
      setCurrentParticipant(res.participant);
      upsertParticipant(res.participant);
      setLeftIdentity(null);
      await loadAndRestore();
    } catch (err) {
      setJoinError((err as Error).message);
    } finally {
      setJoining(false);
    }
  }

  async function handleRejoin() {
    if (!incident || incident.status !== 'open' || !leftIdentity) return;
    setJoining(true);
    setJoinError(null);
    try {
      const res = await joinIncident(incident.id, {
        displayName: leftIdentity.displayName,
        participantId: leftIdentity.participantId,
      });
      const rec = JSON.stringify({ participantId: res.participant.id, displayName: res.participant.displayName });
      sessionStorage.setItem(participantStorageKey(incident.id), rec);
      localStorage.setItem(participantStorageKey(incident.id), rec);
      setCurrentParticipant(res.participant);
      upsertParticipant(res.participant);
      setLeftIdentity(null);
      await loadAndRestore();
    } catch (err) {
      setJoinError((err as Error).message);
    } finally {
      setJoining(false);
    }
  }

  async function handleLeave() {
    if (!incident || !currentParticipant) return;
    try {
      const res = await leaveIncident(incident.id, { participantId: currentParticipant.id });
      const rec = JSON.stringify({ participantId: res.participant.id, displayName: res.participant.displayName });
      sessionStorage.setItem(participantStorageKey(incident.id), rec);
      localStorage.setItem(participantStorageKey(incident.id), rec);
      upsertParticipant(res.participant);
      setLeftIdentity({ participantId: res.participant.id, displayName: res.participant.displayName });
      setCurrentParticipant(null);
    } catch {
      // ignore
    }
  }

  async function handleCloseIncident() {
    if (!incident || !creatorToken || incident.status === 'closed') return;
    if (!window.confirm('Close this incident? It will become read-only for all participants.')) return;
    try {
      const actorName = currentParticipant?.displayName ?? incident.createdBy;
      const res = await closeIncident(incident.id, { actorName, creatorToken });
      markClosed(res.incident);
    } catch {
      // ignore
    }
  }

  async function handleReopenIncident() {
    if (!incident || !creatorToken || incident.status === 'open') return;
    try {
      const actorName = currentParticipant?.displayName ?? incident.createdBy;
      const res = await reopenIncident(incident.id, { actorName, creatorToken });
      markReopened(res.incident);
    } catch {
      // ignore
    }
  }

  function handleCopyLink() {
    void navigator.clipboard?.writeText(window.location.href).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  if (loading) {
    return (
      <div className="lobby-page">
        <header className="cockpit-top">
          <Link to="/incidents" className="dashboard-link">
            ← Lobby
          </Link>
        </header>
        <main className="lobby-main">
          <div className="panel muted">Loading incident workspace…</div>
        </main>
      </div>
    );
  }

  if (error || !incident) {
    return (
      <div className="lobby-page">
        <header className="cockpit-top">
          <Link to="/incidents" className="dashboard-link">
            ← Back to Incidents
          </Link>
        </header>
        <main className="lobby-main">
          <div className="panel feed-error">{error ?? 'Incident not found'}</div>
        </main>
      </div>
    );
  }

  const isClosed = incident.status === 'closed';

  return (
    <div className={`incident-workspace mobile-tab-${mobileTab}`}>
      <header className="cockpit-top">
        <div className="workspace-title-group">
          <Link to="/incidents" className="dashboard-link">
            ← Lobby
          </Link>
          <span className="brand">{incident.title}</span>
          <span className={`pill pill-severity-${incident.severity}`}>{incident.severity}</span>
          <span className={`pill pill-${incident.status}`}>{incident.status}</span>
        </div>
        <div className="top-right">
          <SocketBadge />
          <IncidentSummaryModal />
          <button type="button" className="btn btn-small" onClick={handleCopyLink}>
            {copied ? 'Copied!' : 'Copy Share Link'}
          </button>
          {!isClosed && currentParticipant?.isActive && (
            <button type="button" className="btn btn-small" onClick={handleLeave}>
              Leave
            </button>
          )}
          {!isClosed && isCreator && (
            <button type="button" className="btn btn-danger btn-small" onClick={handleCloseIncident}>
              Close Incident
            </button>
          )}
          {isClosed && isCreator && (
            <button type="button" className="btn btn-primary btn-small" onClick={handleReopenIncident}>
              Reopen Incident
            </button>
          )}
          <a className="dashboard-link" href={`${config.apiUrl}/dashboard`} target="_blank" rel="noreferrer">
            Control panel →
          </a>
        </div>
      </header>

      {socketStatus === 'reconnecting' && (
        <div className="workspace-banner banner-warning">Connection lost — reconnecting and syncing incident state…</div>
      )}
      {isClosed && (
        <div className="workspace-banner banner-closed">
          This incident is closed (read-only). Historical records remain available.
        </div>
      )}
      {!isClosed && !currentParticipant?.isActive && leftIdentity && (
        <div className="workspace-banner banner-join">
          <span>You left this incident as {leftIdentity.displayName}.</span>
          <button type="button" className="btn btn-primary btn-small" onClick={handleRejoin} disabled={joining}>
            {joining ? 'Rejoining…' : `Rejoin as ${leftIdentity.displayName}`}
          </button>
          {joinError && <span className="feed-error">{joinError}</span>}
        </div>
      )}
      {!isClosed && !currentParticipant?.isActive && !leftIdentity && (
        <form className="workspace-banner banner-join" onSubmit={handleJoin}>
          <span>Enter your display name to join and collaborate:</span>
          <input
            type="text"
            placeholder="Your display name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            disabled={joining}
          />
          <button type="submit" className="btn btn-primary btn-small" disabled={joining || !displayName.trim()}>
            {joining ? 'Joining…' : 'Join Incident'}
          </button>
          {joinError && <span className="feed-error">{joinError}</span>}
        </form>
      )}

      <nav className="mobile-tabs" aria-label="Workspace views">
        <button type="button" className={mobileTab === 'map' ? 'active' : ''} onClick={() => setMobileTab('map')}>
          Map & Video
        </button>
        <button type="button" className={mobileTab === 'devices' ? 'active' : ''} onClick={() => setMobileTab('devices')}>
          Drones
        </button>
        <button type="button" className={mobileTab === 'collab' ? 'active' : ''} onClick={() => setMobileTab('collab')}>
          Feed & History
        </button>
      </nav>

      <aside className="workspace-left">
        <DeviceList />
        <TelemetryPanel />
      </aside>

      <main className="workspace-center">
        <Suspense fallback={<div className="map-loading">Loading map…</div>}>
          <CesiumMap />
        </Suspense>
        <VideoTile />
      </main>

      <aside className="workspace-right">
        <ParticipantsPanel />
        <IncidentFeed incidentId={incident.id} />
        <IncidentHistoryPanel incidentId={incident.id} />
      </aside>

      <AlertToasts />
    </div>
  );
}
