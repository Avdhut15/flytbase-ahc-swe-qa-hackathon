import { useEffect } from 'react';
import { fetchIncidentHistory } from '../api/incidents';
import { useIncidentStore } from '../store/incident.store';

export interface IncidentHistoryPanelProps {
  incidentId: string;
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function IncidentHistoryPanel({ incidentId }: IncidentHistoryPanelProps) {
  const history = useIncidentStore((s) => s.history);

  useEffect(() => {
    if (useIncidentStore.getState().incident?.id === incidentId && useIncidentStore.getState().history.length > 0) {
      return;
    }
    fetchIncidentHistory(incidentId)
      .then((res) => {
        const appendEvent = useIncidentStore.getState().appendEvent;
        for (const ev of res.history) appendEvent(ev);
      })
      .catch(() => undefined);
  }, [incidentId]);

  return (
    <section className="panel incident-history">
      <h2>Incident History</h2>
      <ul className="incident-history-list">
        {history.map((ev) => {
          const kindBadge =
            ev.eventType === 'observation_created'
              ? 'observation'
              : ev.eventType === 'message_created'
                ? 'message'
                : null;
          const deviceId = typeof ev.metadata?.deviceId === 'string' ? ev.metadata.deviceId : null;
          const body = typeof ev.metadata?.body === 'string' ? ev.metadata.body : null;
          return (
            <li key={ev.id} className="history-item">
              <div className="history-meta">
                <span className={`pill ${kindBadge ? `pill-${kindBadge}` : ''}`}>
                  {kindBadge ?? ev.eventType}
                </span>
                {deviceId && <span className="pill">{deviceId}</span>}
                <strong>{ev.actorName}</strong>
                <span className="muted">{formatTime(ev.createdAt)}</span>
              </div>
              <div className="history-summary">{body ?? ev.summary}</div>
            </li>
          );
        })}
        {history.length === 0 && <li className="muted">No events recorded yet.</li>}
      </ul>
    </section>
  );
}
