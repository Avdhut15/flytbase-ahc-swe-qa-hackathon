import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { INCIDENT_SEVERITIES, type Incident, type IncidentSeverity } from '@cockpit/protocol';
import { closeIncident, createIncident, fetchIncidents, joinIncident, reopenIncident } from '../api/incidents';
import { config } from '../config';

export function participantStorageKey(incidentId: string): string {
  return `flytbase:incident:${incidentId}:participant`;
}

export function creatorTokenStorageKey(incidentId: string): string {
  return `flytbase:incident:${incidentId}:creatorToken`;
}

export function creatorParticipantStorageKey(incidentId: string): string {
  return `flytbase:incident:${incidentId}:creatorParticipant`;
}

export function IncidentsLobbyPage() {
  const navigate = useNavigate();
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<IncidentSeverity>('high');
  const [latitude, setLatitude] = useState('37.7749');
  const [longitude, setLongitude] = useState('-122.4194');
  const [createdBy, setCreatedBy] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchIncidents()
      .then((res) => {
        if (!active) return;
        setIncidents(res.incidents);
        setLoadError(null);
      })
      .catch((err) => {
        if (active) setLoadError((err as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanCreator = createdBy.trim();
    const lat = Number(latitude);
    const lon = Number(longitude);

    if (!cleanTitle) return setFormError('Title is required.');
    if (!cleanCreator) return setFormError('Creator name is required.');
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) return setFormError('Latitude must be between -90 and 90.');
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) return setFormError('Longitude must be between -180 and 180.');

    setSubmitting(true);
    setFormError(null);
    try {
      const created = await createIncident({
        title: cleanTitle,
        description: description.trim(),
        severity,
        latitude: lat,
        longitude: lon,
        createdBy: cleanCreator,
      });
      const joined = await joinIncident(created.incident.id, { displayName: cleanCreator });
      const participantRecord = JSON.stringify({
        participantId: joined.participant.id,
        displayName: joined.participant.displayName,
      });
      localStorage.setItem(creatorTokenStorageKey(created.incident.id), created.creatorToken);
      localStorage.setItem(creatorParticipantStorageKey(created.incident.id), participantRecord);
      localStorage.setItem(participantStorageKey(created.incident.id), participantRecord);
      sessionStorage.setItem(participantStorageKey(created.incident.id), participantRecord);
      navigate(`/incidents/${created.incident.id}`);
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLobbyClose(inc: Incident) {
    const creatorToken = localStorage.getItem(creatorTokenStorageKey(inc.id));
    if (!creatorToken) return;
    try {
      const res = await closeIncident(inc.id, { actorName: inc.createdBy, creatorToken });
      setIncidents((prev) => prev.map((item) => (item.id === inc.id ? res.incident : item)));
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }

  async function handleLobbyReopen(inc: Incident) {
    const creatorToken = localStorage.getItem(creatorTokenStorageKey(inc.id));
    if (!creatorToken) return;
    try {
      const res = await reopenIncident(inc.id, { actorName: inc.createdBy, creatorToken });
      setIncidents((prev) => prev.map((item) => (item.id === inc.id ? res.incident : item)));
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }

  const openIncidents = incidents.filter((i) => i.status === 'open');
  const closedIncidents = incidents.filter((i) => i.status === 'closed');

  return (
    <div className="lobby-page">
      <header className="cockpit-top">
        <div className="brand">FlytBase Incident Response</div>
        <div className="top-right">
          <button type="button" className="btn btn-primary btn-small" onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Cancel' : '+ Create Incident'}
          </button>
          <a className="dashboard-link" href={`${config.apiUrl}/dashboard`} target="_blank" rel="noreferrer">
            Control panel →
          </a>
        </div>
      </header>

      <main className="lobby-main">
        {showForm && (
          <section className="panel lobby-form-panel">
            <h2>Create New Incident</h2>
            <form className="lobby-form" onSubmit={handleCreate}>
              <div className="form-grid">
                <label>
                  <span>Title *</span>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. North Warehouse Fire"
                  />
                </label>
                <label>
                  <span>Creator Name *</span>
                  <input
                    type="text"
                    value={createdBy}
                    onChange={(e) => setCreatedBy(e.target.value)}
                    placeholder="Your display name"
                  />
                </label>
                <label>
                  <span>Severity *</span>
                  <select value={severity} onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}>
                    {INCIDENT_SEVERITIES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Latitude *</span>
                  <input type="number" step="any" value={latitude} onChange={(e) => setLatitude(e.target.value)} />
                </label>
                <label>
                  <span>Longitude *</span>
                  <input type="number" step="any" value={longitude} onChange={(e) => setLongitude(e.target.value)} />
                </label>
                <label className="form-full">
                  <span>Description</span>
                  <textarea
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Optional situational details"
                  />
                </label>
              </div>
              {formError && <div className="feed-error">{formError}</div>}
              <div className="form-actions">
                <button type="submit" className="btn btn-primary btn-small" disabled={submitting}>
                  {submitting ? 'Creating…' : 'Create & Join Incident'}
                </button>
              </div>
            </form>
          </section>
        )}

        {loading && <div className="panel muted">Loading incidents…</div>}
        {loadError && <div className="panel feed-error">Failed to load incidents: {loadError}</div>}

        {!loading && !loadError && (
          <>
            <section className="panel">
              <h2>Open Incidents ({openIncidents.length})</h2>
              <ul className="incident-cards">
                {openIncidents.map((inc) => (
                  <li key={inc.id} className="incident-card">
                    <div className="incident-card-top">
                      <Link to={`/incidents/${inc.id}`} className="incident-card-title">
                        {inc.title}
                      </Link>
                      <div className="device-pills">
                        <span className={`pill pill-severity-${inc.severity}`}>{inc.severity}</span>
                        <span className="pill pill-open">open</span>
                        {localStorage.getItem(creatorTokenStorageKey(inc.id)) && (
                          <button type="button" className="btn btn-danger btn-small" onClick={() => handleLobbyClose(inc)}>
                            Close
                          </button>
                        )}
                      </div>
                    </div>
                    {inc.description && <p className="incident-card-desc">{inc.description}</p>}
                    <div className="incident-card-meta muted">
                      <span>By {inc.createdBy}</span>
                      <span>
                        {inc.latitude.toFixed(4)}, {inc.longitude.toFixed(4)}
                      </span>
                      <span>{new Date(inc.createdAt).toLocaleString()}</span>
                    </div>
                  </li>
                ))}
                {openIncidents.length === 0 && <li className="muted">No open incidents. Create one to begin.</li>}
              </ul>
            </section>

            <section className="panel">
              <h2>Closed Incidents ({closedIncidents.length})</h2>
              <ul className="incident-cards">
                {closedIncidents.map((inc) => (
                  <li key={inc.id} className="incident-card incident-card-closed">
                    <div className="incident-card-top">
                      <Link to={`/incidents/${inc.id}`} className="incident-card-title">
                        {inc.title}
                      </Link>
                      <div className="device-pills">
                        <span className={`pill pill-severity-${inc.severity}`}>{inc.severity}</span>
                        <span className="pill pill-closed">closed</span>
                        {localStorage.getItem(creatorTokenStorageKey(inc.id)) && (
                          <button type="button" className="btn btn-primary btn-small" onClick={() => handleLobbyReopen(inc)}>
                            Reopen
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="incident-card-meta muted">
                      <span>By {inc.createdBy}</span>
                      <span>{new Date(inc.createdAt).toLocaleString()}</span>
                    </div>
                  </li>
                ))}
                {closedIncidents.length === 0 && <li className="muted">No closed incidents.</li>}
              </ul>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
