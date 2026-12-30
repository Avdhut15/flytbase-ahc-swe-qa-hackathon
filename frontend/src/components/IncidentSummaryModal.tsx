import { useState } from 'react';
import { useIncidentStore } from '../store/incident.store';

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

export function IncidentSummaryModal() {
  const [open, setOpen] = useState(false);
  const incident = useIncidentStore((s) => s.incident);
  const summary = useIncidentStore((s) => s.summary);
  const participants = useIncidentStore((s) => s.participants);
  const messages = useIncidentStore((s) => s.messages);
  const annotations = useIncidentStore((s) => s.annotations);
  const history = useIncidentStore((s) => s.history);

  if (!incident) return null;

  const duration = summary
    ? summary.duration
    : Math.max(0, (incident.closedAt ?? Date.now()) - incident.createdAt);
  const totalParticipants = participants.length;
  const activeParticipants = participants.filter((p) => p.isActive).length;
  const messageCount = messages.filter((m) => m.kind === 'message').length;
  const observationCount = messages.filter((m) => m.kind === 'observation').length;
  const annotationCount = annotations.length;
  const highlights =
    history.length > 0
      ? history
          .filter((e) =>
            ['incident_created', 'observation_created', 'annotation_created', 'incident_closed', 'incident_reopened'].includes(
              e.eventType,
            ),
          )
          .slice(-5)
      : (summary?.recentHighlights ?? []);

  return (
    <div className="summary-wrapper">
      <button type="button" onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide Summary' : 'Late-Joiner Summary'}
      </button>

      {open && (
        <div className="summary-modal" role="dialog" aria-label="Incident Summary">
          <div className="summary-header">
            <h3>Summary · {incident.title}</h3>
            <button type="button" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          <dl className="summary-stats">
            <div>
              <dt>Status</dt>
              <dd>{incident.status}</dd>
            </div>
            <div>
              <dt>Duration</dt>
              <dd>{formatDuration(duration)}</dd>
            </div>
            <div>
              <dt>Participants</dt>
              <dd>
                {activeParticipants} active / {totalParticipants} total
              </dd>
            </div>
            <div>
              <dt>Messages</dt>
              <dd>{messageCount}</dd>
            </div>
            <div>
              <dt>Observations</dt>
              <dd>{observationCount}</dd>
            </div>
            <div>
              <dt>Active Annotations</dt>
              <dd>{annotationCount}</dd>
            </div>
          </dl>
          <h4>Recent Highlights</h4>
          <ul className="summary-highlights">
            {highlights.map((ev) => (
              <li key={ev.id}>
                <strong>{ev.actorName}:</strong> {ev.summary}
              </li>
            ))}
            {highlights.length === 0 && <li className="muted">No highlights yet.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
