import { useIncidentStore } from '../store/incident.store';

export function ParticipantsPanel() {
  const participants = useIncidentStore((s) => s.participants);
  const currentParticipant = useIncidentStore((s) => s.currentParticipant);

  const sorted = [...participants].sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.joinedAt - b.joinedAt);

  return (
    <section className="panel participants-panel">
      <h2 className="panel-title">
        <span>Participants</span>
        <span className="pill">{participants.filter((p) => p.isActive).length} active</span>
      </h2>
      <ul className="participants-list">
        {sorted.map((p) => (
          <li key={p.id} className="participant-row">
            <span className="participant-name">
              {p.displayName}
              {currentParticipant?.id === p.id ? ' (you)' : ''}
            </span>
            <span className={`pill pill-${p.isActive ? 'active' : 'left'}`}>
              {p.isActive ? 'active' : 'left'}
            </span>
          </li>
        ))}
        {sorted.length === 0 && <li className="muted">No responders have joined yet.</li>}
      </ul>
    </section>
  );
}
