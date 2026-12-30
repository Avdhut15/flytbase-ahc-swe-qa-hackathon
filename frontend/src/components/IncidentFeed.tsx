import { useEffect, useState, type FormEvent } from 'react';
import {
  INCIDENT_EVENTS,
  type IncidentMessageCreatedPayload,
  type IncidentMessageKind,
} from '@cockpit/protocol';
import { fetchIncident, postIncidentMessage } from '../api/incidents';
import { socketClient } from '../socket/socket-client';
import { useIncidentStore } from '../store/incident.store';
import { useTelemetryStore } from '../store/telemetry.store';

export interface IncidentFeedProps {
  incidentId: string;
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function IncidentFeed({ incidentId }: IncidentFeedProps) {
  const incident = useIncidentStore((s) => s.incident);
  const messages = useIncidentStore((s) => s.messages);
  const currentParticipant = useIncidentStore((s) => s.currentParticipant);
  const setIncidentState = useIncidentStore((s) => s.setIncidentState);
  const appendMessage = useIncidentStore((s) => s.appendMessage);
  const appendEvent = useIncidentStore((s) => s.appendEvent);
  const devices = useTelemetryStore((s) => s.devices);
  const drones = devices.filter((d) => d.type === 'drone');

  const [kind, setKind] = useState<IncidentMessageKind>('message');
  const [body, setBody] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (useIncidentStore.getState().incident?.id !== incidentId) {
      fetchIncident(incidentId)
        .then((res) => {
          if (active) setIncidentState(res);
        })
        .catch(() => undefined);
    }

    const off = socketClient.onIncidentEvent<IncidentMessageCreatedPayload>(
      INCIDENT_EVENTS.MESSAGE_CREATED,
      (payload) => {
        if (payload.incidentId === incidentId) {
          appendMessage(payload.message);
          if (payload.event) appendEvent(payload.event);
        }
      },
    );

    return () => {
      active = false;
      off();
    };
  }, [incidentId, setIncidentState, appendMessage, appendEvent]);

  const canPost =
    incident?.status === 'open' && currentParticipant !== null && currentParticipant.isActive && !submitting;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!currentParticipant || !body.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await postIncidentMessage(incidentId, {
        participantId: currentParticipant.id,
        kind,
        body: body.trim(),
        ...(kind === 'observation' && deviceId ? { deviceId } : {}),
      });
      appendMessage(res.message);
      setBody('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="panel incident-feed">
      <h2>Incident Feed</h2>
      <ul className="incident-feed-list">
        {messages.map((m) => (
          <li key={m.id} className={`feed-item feed-item-${m.kind}`}>
            <div className="feed-meta">
              <span className={`pill pill-${m.kind}`}>{m.kind}</span>
              {m.deviceId && <span className="pill">{m.deviceId}</span>}
              <strong>{m.authorName}</strong>
              <span className="muted">{formatTime(m.createdAt)}</span>
            </div>
            <p className="feed-body">{m.body}</p>
          </li>
        ))}
        {messages.length === 0 && <li className="muted">No messages or observations yet.</li>}
      </ul>

      <form className="incident-feed-form" onSubmit={handleSubmit}>
        <div className="feed-controls">
          <select value={kind} onChange={(e) => setKind(e.target.value as IncidentMessageKind)} disabled={!canPost}>
            <option value="message">Message</option>
            <option value="observation">Observation</option>
          </select>
          {kind === 'observation' && (
            <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} disabled={!canPost}>
              <option value="">No drone</option>
              {drones.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.id})
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="feed-input-row">
          <input
            type="text"
            placeholder={
              incident?.status === 'closed'
                ? 'Incident is closed'
                : currentParticipant?.isActive
                  ? `Add ${kind}…`
                  : 'Join incident to post'
            }
            value={body}
            onChange={(e) => setBody(e.target.value)}
            disabled={!canPost}
          />
          <button type="submit" disabled={!canPost || !body.trim()}>
            Send
          </button>
        </div>
        {error && <div className="feed-error">{error}</div>}
      </form>
    </section>
  );
}
