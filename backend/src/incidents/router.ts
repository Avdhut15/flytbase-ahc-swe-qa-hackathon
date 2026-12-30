import { Router } from 'express';
import {
  INCIDENT_EVENTS,
  INCIDENT_MESSAGE_KINDS,
  INCIDENT_SEVERITIES,
  MAP_ANNOTATION_KINDS,
  incidentRoom,
} from '@cockpit/protocol';
import type { CreateIncidentRequest, IncidentMessageKind, IncidentSeverity, MapAnnotationKind } from '@cockpit/protocol';
import type { IncidentRepository } from './repository.js';
import type { BugRegistry } from '../control/bugs.js';

export type RoomEmitter = (room: string, event: string, payload: unknown) => void;

function isFiniteInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
}

function validateCreateBody(body: unknown): { ok: true; data: CreateIncidentRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'request body must be a JSON object' };
  }
  const b = body as Record<string, unknown>;

  if (typeof b.title !== 'string' || b.title.trim().length === 0) {
    return { ok: false, error: 'title is required and must be a non-empty string' };
  }
  if (typeof b.createdBy !== 'string' || b.createdBy.trim().length === 0) {
    return { ok: false, error: 'createdBy is required and must be a non-empty string' };
  }
  if (typeof b.severity !== 'string' || !INCIDENT_SEVERITIES.includes(b.severity as IncidentSeverity)) {
    return { ok: false, error: `severity must be one of: ${INCIDENT_SEVERITIES.join(', ')}` };
  }
  if (!isFiniteInRange(b.latitude, -90, 90)) {
    return { ok: false, error: 'latitude must be a finite number between -90 and 90' };
  }
  if (!isFiniteInRange(b.longitude, -180, 180)) {
    return { ok: false, error: 'longitude must be a finite number between -180 and 180' };
  }
  if (b.description !== undefined && typeof b.description !== 'string') {
    return { ok: false, error: 'description must be a string if provided' };
  }

  return {
    ok: true,
    data: {
      title: b.title.trim(),
      description: typeof b.description === 'string' ? b.description.trim() : '',
      severity: b.severity as IncidentSeverity,
      latitude: b.latitude,
      longitude: b.longitude,
      createdBy: b.createdBy.trim(),
    },
  };
}

function nonEmptyString(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

export function incidentsRouter(repo: IncidentRepository, emitToRoom?: RoomEmitter, bugs?: BugRegistry): Router {
  const r = Router();

  r.post('/', (req, res) => {
    const parsed = validateCreateBody(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }
    const { incident, creatorToken } = repo.create(parsed.data);
    return res.status(201).json({
      incident,
      sharePath: `/incidents/${incident.id}`,
      creatorToken,
    });
  });

  r.get('/', (_req, res) => {
    res.json({ incidents: repo.list() });
  });

  r.get('/:id', (req, res) => {
    const incident = repo.getById(req.params.id);
    if (!incident) {
      return res.status(404).json({ error: 'incident not found' });
    }
    return res.json({
      incident,
      participants: repo.listParticipants(incident.id),
      messages: repo.listMessages(incident.id),
      annotations: repo.listAnnotations(incident.id),
      history: repo.listEvents(incident.id),
      summary: repo.getIncidentSummary(incident.id),
    });
  });

  r.get('/:id/history', (req, res) => {
    const incident = repo.getById(req.params.id);
    if (!incident) {
      return res.status(404).json({ error: 'incident not found' });
    }
    return res.json({ history: repo.listEvents(incident.id) });
  });

  r.post('/:id/join', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const displayName = nonEmptyString(body.displayName);
    if (!displayName) {
      return res.status(400).json({ error: 'displayName is required and must be a non-empty string' });
    }
    const participantId = nonEmptyString(body.participantId) ?? undefined;
    const result = repo.joinIncident(req.params.id, displayName, participantId);
    if (result.status === 'not_found') return res.status(404).json({ error: 'incident not found' });
    if (result.status === 'closed') return res.status(409).json({ error: 'cannot join a closed incident' });
    if (!bugs?.isActive('participant-broadcast-drop')) {
      emitToRoom?.(incidentRoom(req.params.id), INCIDENT_EVENTS.PARTICIPANT_JOINED, {
        incidentId: req.params.id,
        participant: result.participant,
        event: result.event,
      });
    }
    return res.status(201).json({ participant: result.participant, incident: result.incident, event: result.event });
  });

  r.post('/:id/leave', (req, res) => {
    const participantId = nonEmptyString((req.body as Record<string, unknown> | undefined)?.participantId);
    if (!participantId) {
      return res.status(400).json({ error: 'participantId is required and must be a non-empty string' });
    }
    const result = repo.leaveIncident(req.params.id, participantId);
    if (result.status === 'not_found') return res.status(404).json({ error: 'incident not found' });
    if (result.status === 'invalid_participant') {
      return res.status(404).json({ error: 'participant not found for this incident' });
    }
    if (result.status === 'already_left') return res.status(409).json({ error: 'participant has already left' });
    if (!bugs?.isActive('participant-broadcast-drop')) {
      emitToRoom?.(incidentRoom(req.params.id), INCIDENT_EVENTS.PARTICIPANT_LEFT, {
        incidentId: req.params.id,
        participant: result.participant,
        event: result.event,
      });
    }
    return res.json({ participant: result.participant, event: result.event });
  });

  r.post('/:id/close', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const actorName = nonEmptyString(body.actorName);
    if (!actorName) {
      return res.status(400).json({ error: 'actorName is required and must be a non-empty string' });
    }
    const creatorToken = nonEmptyString(req.get('x-creator-token')) ?? nonEmptyString(body.creatorToken) ?? undefined;
    const result = repo.closeIncident(req.params.id, actorName, creatorToken);
    if (result.status === 'not_found') return res.status(404).json({ error: 'incident not found' });
    if (result.status === 'forbidden') {
      return res.status(403).json({ error: 'only the incident creator can close this incident' });
    }
    if (result.status === 'already_closed') return res.status(409).json({ error: 'incident is already closed' });
    emitToRoom?.(incidentRoom(req.params.id), INCIDENT_EVENTS.CLOSED, {
      incidentId: req.params.id,
      incident: result.incident,
      event: result.event,
    });
    return res.json({ incident: result.incident, event: result.event });
  });

  r.post('/:id/reopen', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const actorName = nonEmptyString(body.actorName);
    if (!actorName) {
      return res.status(400).json({ error: 'actorName is required and must be a non-empty string' });
    }
    const creatorToken = nonEmptyString(req.get('x-creator-token')) ?? nonEmptyString(body.creatorToken) ?? undefined;
    const result = repo.reopenIncident(req.params.id, actorName, creatorToken);
    if (result.status === 'not_found') return res.status(404).json({ error: 'incident not found' });
    if (result.status === 'forbidden') {
      return res.status(403).json({ error: 'only the incident creator can reopen this incident' });
    }
    if (result.status === 'already_open') return res.status(409).json({ error: 'incident is already open' });
    emitToRoom?.(incidentRoom(req.params.id), INCIDENT_EVENTS.REOPENED, {
      incidentId: req.params.id,
      incident: result.incident,
      event: result.event,
    });
    return res.json({ incident: result.incident, event: result.event });
  });

  r.post('/:id/messages', (req, res) => {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const participantId = nonEmptyString(raw.participantId);
    if (!participantId) {
      return res.status(400).json({ error: 'participantId is required and must be a non-empty string' });
    }
    if (typeof raw.kind !== 'string' || !INCIDENT_MESSAGE_KINDS.includes(raw.kind as IncidentMessageKind)) {
      return res.status(400).json({ error: `kind must be one of: ${INCIDENT_MESSAGE_KINDS.join(', ')}` });
    }
    const body = nonEmptyString(raw.body);
    if (!body) {
      return res.status(400).json({ error: 'body is required and must be a non-empty string' });
    }
    let deviceId: string | undefined;
    if (raw.deviceId !== undefined) {
      const cleanDevice = nonEmptyString(raw.deviceId);
      if (!cleanDevice) {
        return res.status(400).json({ error: 'deviceId must be a non-empty string when provided' });
      }
      deviceId = cleanDevice;
    }

    const result = repo.createMessage(req.params.id, participantId, {
      kind: raw.kind as IncidentMessageKind,
      body,
      deviceId,
    });
    if (result.status === 'not_found') return res.status(404).json({ error: 'incident not found' });
    if (result.status === 'closed') return res.status(409).json({ error: 'cannot post to a closed incident' });
    if (result.status === 'invalid_participant') {
      return res.status(404).json({ error: 'participant not found for this incident' });
    }
    if (result.status === 'inactive_participant') {
      return res.status(409).json({ error: 'inactive participant cannot post messages' });
    }

    if (!bugs?.isActive('message-broadcast-drop')) {
      emitToRoom?.(incidentRoom(req.params.id), INCIDENT_EVENTS.MESSAGE_CREATED, {
        incidentId: req.params.id,
        message: result.message,
        event: result.event,
      });
    }
    return res.status(201).json({ message: result.message, event: result.event });
  });

  r.post('/:id/annotations', (req, res) => {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    const participantId = nonEmptyString(raw.participantId);
    if (!participantId) {
      return res.status(400).json({ error: 'participantId is required and must be a non-empty string' });
    }
    const label = nonEmptyString(raw.label);
    if (!label) {
      return res.status(400).json({ error: 'label is required and must be a non-empty string' });
    }
    if (typeof raw.kind !== 'string' || !MAP_ANNOTATION_KINDS.includes(raw.kind as MapAnnotationKind)) {
      return res.status(400).json({ error: `kind must be one of: ${MAP_ANNOTATION_KINDS.join(', ')}` });
    }
    if (!isFiniteInRange(raw.latitude, -90, 90)) {
      return res.status(400).json({ error: 'latitude must be a finite number between -90 and 90' });
    }
    if (!isFiniteInRange(raw.longitude, -180, 180)) {
      return res.status(400).json({ error: 'longitude must be a finite number between -180 and 180' });
    }

    let radiusMeters: number | undefined;
    if (raw.kind === 'zone') {
      if (typeof raw.radiusMeters !== 'number' || !Number.isFinite(raw.radiusMeters) || raw.radiusMeters <= 0) {
        return res.status(400).json({ error: 'radiusMeters must be a positive number for zone annotations' });
      }
      radiusMeters = raw.radiusMeters;
    }

    const result = repo.createAnnotation(req.params.id, participantId, {
      label,
      kind: raw.kind as MapAnnotationKind,
      latitude: raw.latitude,
      longitude: raw.longitude,
      radiusMeters,
    });
    if (result.status === 'not_found') return res.status(404).json({ error: 'incident not found' });
    if (result.status === 'closed') return res.status(409).json({ error: 'cannot annotate a closed incident' });
    if (result.status === 'invalid_participant') {
      return res.status(404).json({ error: 'participant not found for this incident' });
    }
    if (result.status === 'inactive_participant') {
      return res.status(409).json({ error: 'inactive participant cannot add annotations' });
    }

    emitToRoom?.(incidentRoom(req.params.id), INCIDENT_EVENTS.ANNOTATION_CREATED, {
      incidentId: req.params.id,
      annotation: result.annotation,
      event: result.event,
    });
    return res.status(201).json({ annotation: result.annotation, event: result.event });
  });

  r.delete('/:id/annotations/:annotationId', (req, res) => {
    const bodyParticipant = nonEmptyString((req.body as Record<string, unknown> | undefined)?.participantId);
    const queryParticipant = nonEmptyString(req.query.participantId);
    const participantId = bodyParticipant ?? queryParticipant;
    if (!participantId) {
      return res.status(400).json({ error: 'participantId is required and must be a non-empty string' });
    }

    const result = repo.deleteAnnotation(req.params.id, participantId, req.params.annotationId);
    if (result.status === 'not_found') return res.status(404).json({ error: 'incident not found' });
    if (result.status === 'closed') return res.status(409).json({ error: 'cannot modify a closed incident' });
    if (result.status === 'invalid_participant') {
      return res.status(404).json({ error: 'participant not found for this incident' });
    }
    if (result.status === 'inactive_participant') {
      return res.status(409).json({ error: 'inactive participant cannot delete annotations' });
    }
    if (result.status === 'annotation_not_found') {
      return res.status(404).json({ error: 'annotation not found for this incident' });
    }

    emitToRoom?.(incidentRoom(req.params.id), INCIDENT_EVENTS.ANNOTATION_DELETED, {
      incidentId: req.params.id,
      annotationId: result.annotationId,
      event: result.event,
    });
    return res.json({ deleted: true, annotationId: result.annotationId, event: result.event });
  });

  return r;
}
