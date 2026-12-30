import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
  CreateIncidentRequest,
  Incident,
  IncidentEvent,
  IncidentEventType,
  IncidentMessage,
  IncidentMessageKind,
  IncidentSeverity,
  IncidentStatus,
  IncidentSummary,
  MapAnnotation,
  MapAnnotationKind,
  Participant,
} from '@cockpit/protocol';
import type { AppDatabase } from '../db/database.js';
import type { BugRegistry } from '../control/bugs.js';

function hashCreatorToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function verifyCreatorTokenHash(token: string | undefined, storedHash: string | null | undefined): boolean {
  if (!token || !storedHash) return false;
  const computed = Buffer.from(hashCreatorToken(token), 'utf8');
  const expected = Buffer.from(storedHash, 'utf8');
  if (computed.length !== expected.length) return false;
  return timingSafeEqual(computed, expected);
}

interface IncidentRow {
  id: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  latitude: number;
  longitude: number;
  created_by: string;
  creator_token_hash: string | null;
  created_at: number;
  closed_at: number | null;
}

function rowToIncident(row: IncidentRow): Incident {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    severity: row.severity,
    status: row.status,
    latitude: row.latitude,
    longitude: row.longitude,
    createdBy: row.created_by,
    createdAt: row.created_at,
    closedAt: row.closed_at,
  };
}

interface ParticipantRow {
  id: string;
  incident_id: string;
  display_name: string;
  joined_at: number;
  left_at: number | null;
  is_active: number;
}

function rowToParticipant(row: ParticipantRow): Participant {
  return {
    id: row.id,
    incidentId: row.incident_id,
    displayName: row.display_name,
    joinedAt: row.joined_at,
    leftAt: row.left_at,
    isActive: row.is_active === 1,
  };
}

interface MessageRow {
  id: string;
  incident_id: string;
  participant_id: string | null;
  author_name: string;
  kind: IncidentMessageKind;
  body: string;
  device_id: string | null;
  created_at: number;
}

function rowToMessage(row: MessageRow): IncidentMessage {
  return {
    id: row.id,
    incidentId: row.incident_id,
    participantId: row.participant_id,
    authorName: row.author_name,
    kind: row.kind,
    body: row.body,
    ...(row.device_id ? { deviceId: row.device_id } : {}),
    createdAt: row.created_at,
  };
}

interface AnnotationRow {
  id: string;
  incident_id: string;
  author_name: string;
  label: string;
  kind: MapAnnotationKind;
  latitude: number;
  longitude: number;
  radius_m: number | null;
  created_at: number;
}

function rowToAnnotation(row: AnnotationRow): MapAnnotation {
  return {
    id: row.id,
    incidentId: row.incident_id,
    authorName: row.author_name,
    label: row.label,
    kind: row.kind,
    latitude: row.latitude,
    longitude: row.longitude,
    ...(row.radius_m !== null ? { radiusMeters: row.radius_m } : {}),
    createdAt: row.created_at,
  };
}

interface EventRow {
  id: string;
  incident_id: string;
  actor_name: string;
  event_type: IncidentEventType;
  summary: string;
  metadata_json: string | null;
  created_at: number;
}

function rowToEvent(row: EventRow): IncidentEvent {
  let metadata: Record<string, unknown> | undefined;
  if (row.metadata_json) {
    try {
      metadata = JSON.parse(row.metadata_json) as Record<string, unknown>;
    } catch {
      metadata = undefined;
    }
  }
  return {
    id: row.id,
    incidentId: row.incident_id,
    actorName: row.actor_name,
    eventType: row.event_type,
    summary: row.summary,
    ...(metadata ? { metadata } : {}),
    createdAt: row.created_at,
  };
}

export type JoinIncidentResult =
  | { status: 'not_found' }
  | { status: 'closed' }
  | { status: 'ok'; participant: Participant; incident: Incident; event: IncidentEvent };

export type LeaveIncidentResult =
  | { status: 'not_found' }
  | { status: 'invalid_participant' }
  | { status: 'already_left' }
  | { status: 'ok'; participant: Participant; event: IncidentEvent };

export type CloseIncidentResult =
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'already_closed' }
  | { status: 'ok'; incident: Incident; event: IncidentEvent };

export type ReopenIncidentResult =
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'already_open' }
  | { status: 'ok'; incident: Incident; event: IncidentEvent };

export type CreateMessageResult =
  | { status: 'not_found' }
  | { status: 'closed' }
  | { status: 'invalid_participant' }
  | { status: 'inactive_participant' }
  | { status: 'ok'; message: IncidentMessage; event: IncidentEvent };

export type CreateAnnotationResult =
  | { status: 'not_found' }
  | { status: 'closed' }
  | { status: 'invalid_participant' }
  | { status: 'inactive_participant' }
  | { status: 'ok'; annotation: MapAnnotation; event: IncidentEvent };

export type DeleteAnnotationResult =
  | { status: 'not_found' }
  | { status: 'closed' }
  | { status: 'invalid_participant' }
  | { status: 'inactive_participant' }
  | { status: 'annotation_not_found' }
  | { status: 'ok'; annotationId: string; event: IncidentEvent };

export function createIncidentRepository(db: AppDatabase, bugs?: BugRegistry) {
  const insertIncident = db.prepare(`
    INSERT INTO incidents (id, title, description, severity, status, latitude, longitude, created_by, creator_token_hash, created_at, closed_at)
    VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, NULL)
  `);

  const insertEvent = db.prepare(`
    INSERT INTO incident_events (id, incident_id, actor_name, event_type, summary, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const selectAll = db.prepare(`
    SELECT id, title, description, severity, status, latitude, longitude, created_by, creator_token_hash, created_at, closed_at
    FROM incidents
    ORDER BY created_at DESC, rowid DESC
  `);

  const selectById = db.prepare(`
    SELECT id, title, description, severity, status, latitude, longitude, created_by, creator_token_hash, created_at, closed_at
    FROM incidents
    WHERE id = ?
  `);

  const insertParticipant = db.prepare(`
    INSERT INTO participants (id, incident_id, display_name, joined_at, left_at, is_active)
    VALUES (?, ?, ?, ?, NULL, 1)
  `);

  const selectParticipantsByIncident = db.prepare(`
    SELECT id, incident_id, display_name, joined_at, left_at, is_active
    FROM participants
    WHERE incident_id = ?
    ORDER BY joined_at ASC, rowid ASC
  `);

  const selectParticipantByIdAndIncident = db.prepare(`
    SELECT id, incident_id, display_name, joined_at, left_at, is_active
    FROM participants
    WHERE id = ? AND incident_id = ?
  `);

  const markParticipantLeft = db.prepare(`
    UPDATE participants
    SET is_active = 0, left_at = ?
    WHERE id = ? AND incident_id = ?
  `);

  const markParticipantActive = db.prepare(`
    UPDATE participants
    SET is_active = 1, left_at = NULL
    WHERE id = ? AND incident_id = ?
  `);

  const markIncidentClosed = db.prepare(`
    UPDATE incidents
    SET status = 'closed', closed_at = ?
    WHERE id = ?
  `);

  const markIncidentReopened = db.prepare(`
    UPDATE incidents
    SET status = 'open', closed_at = NULL
    WHERE id = ?
  `);

  const insertMessage = db.prepare(`
    INSERT INTO messages (id, incident_id, participant_id, author_name, kind, body, device_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const selectMessagesByIncident = db.prepare(`
    SELECT id, incident_id, participant_id, author_name, kind, body, device_id, created_at
    FROM messages
    WHERE incident_id = ?
    ORDER BY created_at ASC, rowid ASC
  `);

  const selectMessageById = db.prepare(`
    SELECT id, incident_id, participant_id, author_name, kind, body, device_id, created_at
    FROM messages
    WHERE id = ?
  `);

  const insertAnnotation = db.prepare(`
    INSERT INTO annotations (id, incident_id, author_name, label, kind, latitude, longitude, radius_m, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const selectAnnotationsByIncident = db.prepare(`
    SELECT id, incident_id, author_name, label, kind, latitude, longitude, radius_m, created_at
    FROM annotations
    WHERE incident_id = ?
    ORDER BY created_at ASC, rowid ASC
  `);

  const selectAnnotationByIdAndIncident = db.prepare(`
    SELECT id, incident_id, author_name, label, kind, latitude, longitude, radius_m, created_at
    FROM annotations
    WHERE id = ? AND incident_id = ?
  `);

  const deleteAnnotationByIdAndIncident = db.prepare(`
    DELETE FROM annotations
    WHERE id = ? AND incident_id = ?
  `);

  const selectEventsByIncident = db.prepare(`
    SELECT id, incident_id, actor_name, event_type, summary, metadata_json, created_at
    FROM incident_events
    WHERE incident_id = ?
    ORDER BY created_at ASC, rowid ASC
  `);

  const selectEventById = db.prepare(`
    SELECT id, incident_id, actor_name, event_type, summary, metadata_json, created_at
    FROM incident_events
    WHERE id = ?
  `);

  const selectHighlightsByIncident = db.prepare(`
    SELECT id, incident_id, actor_name, event_type, summary, metadata_json, created_at
    FROM incident_events
    WHERE incident_id = ?
      AND event_type IN ('incident_created', 'observation_created', 'annotation_created', 'incident_closed')
    ORDER BY created_at DESC, rowid DESC
    LIMIT 5
  `);

  const countTotalParticipants = db.prepare('SELECT COUNT(*) AS c FROM participants WHERE incident_id = ?');
  const countActiveParticipants = db.prepare(
    'SELECT COUNT(*) AS c FROM participants WHERE incident_id = ? AND is_active = 1',
  );
  const countMessagesByKind = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE incident_id = ? AND kind = ?');
  const countAnnotations = db.prepare('SELECT COUNT(*) AS c FROM annotations WHERE incident_id = ?');

  const createTx = db.transaction((input: CreateIncidentRequest): { incident: Incident; creatorToken: string } => {
    const id = randomUUID();
    const creatorToken = randomBytes(32).toString('base64url');
    const creatorTokenHash = hashCreatorToken(creatorToken);
    const now = Date.now();
    const description = input.description?.trim() ?? '';

    insertIncident.run(
      id,
      input.title.trim(),
      description,
      input.severity,
      input.latitude,
      input.longitude,
      input.createdBy.trim(),
      creatorTokenHash,
      now,
    );

    insertEvent.run(
      randomUUID(),
      id,
      input.createdBy.trim(),
      'incident_created',
      `Incident "${input.title.trim()}" created (${input.severity})`,
      JSON.stringify({ severity: input.severity, latitude: input.latitude, longitude: input.longitude }),
      now,
    );

    const row = selectById.get(id) as IncidentRow;
    return { incident: rowToIncident(row), creatorToken };
  });

  const joinTx = db.transaction((incidentId: string, displayName: string, existingParticipantId?: string): JoinIncidentResult => {
    const incidentRow = selectById.get(incidentId) as IncidentRow | undefined;
    if (!incidentRow) return { status: 'not_found' };
    if (incidentRow.status === 'closed') return { status: 'closed' };

    const now = Date.now();
    const cleanName = displayName.trim();

    if (existingParticipantId && !bugs?.isActive('duplicate-participant-rejoin')) {
      const existing = selectParticipantByIdAndIncident.get(existingParticipantId, incidentId) as ParticipantRow | undefined;
      if (existing) {
        const eventId = randomUUID();
        if (existing.is_active === 0) {
          markParticipantActive.run(existing.id, incidentId);
        }
        insertEvent.run(
          eventId,
          incidentId,
          existing.display_name,
          'participant_joined',
          `${existing.display_name} joined the incident`,
          JSON.stringify({ participantId: existing.id, rejoined: true }),
          now,
        );
        const updated = selectParticipantByIdAndIncident.get(existing.id, incidentId) as ParticipantRow;
        const eRow = selectEventById.get(eventId) as EventRow;
        return {
          status: 'ok',
          participant: rowToParticipant(updated),
          incident: rowToIncident(incidentRow),
          event: rowToEvent(eRow),
        };
      }
    }

    const participantId = randomUUID();
    const eventId = randomUUID();

    insertParticipant.run(participantId, incidentId, cleanName, now);
    insertEvent.run(
      eventId,
      incidentId,
      cleanName,
      'participant_joined',
      `${cleanName} joined the incident`,
      JSON.stringify({ participantId }),
      now,
    );

    const pRow = selectParticipantByIdAndIncident.get(participantId, incidentId) as ParticipantRow;
    const eRow = selectEventById.get(eventId) as EventRow;
    return {
      status: 'ok',
      participant: rowToParticipant(pRow),
      incident: rowToIncident(incidentRow),
      event: rowToEvent(eRow),
    };
  });

  const leaveTx = db.transaction((incidentId: string, participantId: string): LeaveIncidentResult => {
    const incidentRow = selectById.get(incidentId) as IncidentRow | undefined;
    if (!incidentRow) return { status: 'not_found' };

    const pRow = selectParticipantByIdAndIncident.get(participantId, incidentId) as ParticipantRow | undefined;
    if (!pRow) return { status: 'invalid_participant' };
    if (pRow.is_active === 0) return { status: 'already_left' };

    const eventId = randomUUID();
    const now = Date.now();
    markParticipantLeft.run(now, participantId, incidentId);
    insertEvent.run(
      eventId,
      incidentId,
      pRow.display_name,
      'participant_left',
      `${pRow.display_name} left the incident`,
      JSON.stringify({ participantId }),
      now,
    );

    const updated = selectParticipantByIdAndIncident.get(participantId, incidentId) as ParticipantRow;
    const eRow = selectEventById.get(eventId) as EventRow;
    return { status: 'ok', participant: rowToParticipant(updated), event: rowToEvent(eRow) };
  });

  const closeTx = db.transaction((incidentId: string, actorName: string, creatorToken?: string): CloseIncidentResult => {
    const incidentRow = selectById.get(incidentId) as IncidentRow | undefined;
    if (!incidentRow) return { status: 'not_found' };
    if (!bugs?.isActive('auth-bypass-close') && !verifyCreatorTokenHash(creatorToken, incidentRow.creator_token_hash)) {
      return { status: 'forbidden' };
    }
    if (incidentRow.status === 'closed') return { status: 'already_closed' };

    const eventId = randomUUID();
    const now = Date.now();
    const cleanActor = actorName.trim();
    markIncidentClosed.run(now, incidentId);
    insertEvent.run(
      eventId,
      incidentId,
      cleanActor,
      'incident_closed',
      `Incident closed by ${cleanActor}`,
      null,
      now,
    );

    const updated = selectById.get(incidentId) as IncidentRow;
    const eRow = selectEventById.get(eventId) as EventRow;
    return { status: 'ok', incident: rowToIncident(updated), event: rowToEvent(eRow) };
  });

  const reopenTx = db.transaction((incidentId: string, actorName: string, creatorToken?: string): ReopenIncidentResult => {
    const incidentRow = selectById.get(incidentId) as IncidentRow | undefined;
    if (!incidentRow) return { status: 'not_found' };
    if (!bugs?.isActive('auth-bypass-close') && !verifyCreatorTokenHash(creatorToken, incidentRow.creator_token_hash)) {
      return { status: 'forbidden' };
    }
    if (incidentRow.status === 'open') return { status: 'already_open' };

    const eventId = randomUUID();
    const now = Date.now();
    const cleanActor = actorName.trim();
    markIncidentReopened.run(incidentId);
    insertEvent.run(
      eventId,
      incidentId,
      cleanActor,
      'incident_reopened',
      `Incident reopened by ${cleanActor}`,
      null,
      now,
    );

    const updated = selectById.get(incidentId) as IncidentRow;
    const eRow = selectEventById.get(eventId) as EventRow;
    return { status: 'ok', incident: rowToIncident(updated), event: rowToEvent(eRow) };
  });

  const createMessageTx = db.transaction(
    (
      incidentId: string,
      participantId: string,
      input: { kind: IncidentMessageKind; body: string; deviceId?: string },
    ): CreateMessageResult => {
      const incidentRow = selectById.get(incidentId) as IncidentRow | undefined;
      if (!incidentRow) return { status: 'not_found' };
      if (incidentRow.status === 'closed') return { status: 'closed' };

      const pRow = selectParticipantByIdAndIncident.get(participantId, incidentId) as ParticipantRow | undefined;
      if (!pRow) return { status: 'invalid_participant' };
      if (pRow.is_active === 0) return { status: 'inactive_participant' };

      const messageId = randomUUID();
      const eventId = randomUUID();
      const now = Date.now();
      const cleanBody = input.body.trim();
      const cleanDevice = input.deviceId?.trim() || null;

      insertMessage.run(messageId, incidentId, participantId, pRow.display_name, input.kind, cleanBody, cleanDevice, now);

      const eventType = input.kind === 'observation' ? 'observation_created' : 'message_created';
      const summary =
        input.kind === 'observation'
          ? `${pRow.display_name} observed${cleanDevice ? ` (${cleanDevice})` : ''}: "${cleanBody}"`
          : `${pRow.display_name} messaged: "${cleanBody}"`;

      insertEvent.run(
        eventId,
        incidentId,
        pRow.display_name,
        eventType,
        summary,
        JSON.stringify({
          messageId,
          kind: input.kind,
          body: cleanBody,
          ...(cleanDevice ? { deviceId: cleanDevice } : {}),
        }),
        now,
      );

      const row = selectMessageById.get(messageId) as MessageRow;
      const eRow = selectEventById.get(eventId) as EventRow;
      return { status: 'ok', message: rowToMessage(row), event: rowToEvent(eRow) };
    },
  );

  const createAnnotationTx = db.transaction(
    (
      incidentId: string,
      participantId: string,
      input: {
        label: string;
        kind: MapAnnotationKind;
        latitude: number;
        longitude: number;
        radiusMeters?: number;
      },
    ): CreateAnnotationResult => {
      const incidentRow = selectById.get(incidentId) as IncidentRow | undefined;
      if (!incidentRow) return { status: 'not_found' };
      if (incidentRow.status === 'closed') return { status: 'closed' };

      const pRow = selectParticipantByIdAndIncident.get(participantId, incidentId) as ParticipantRow | undefined;
      if (!pRow) return { status: 'invalid_participant' };
      if (pRow.is_active === 0) return { status: 'inactive_participant' };

      const annotationId = randomUUID();
      const eventId = randomUUID();
      const now = Date.now();
      const cleanLabel = input.label.trim();
      const radiusM = input.kind === 'zone' ? (input.radiusMeters ?? null) : null;

      insertAnnotation.run(
        annotationId,
        incidentId,
        pRow.display_name,
        cleanLabel,
        input.kind,
        input.latitude,
        input.longitude,
        radiusM,
        now,
      );

      insertEvent.run(
        eventId,
        incidentId,
        pRow.display_name,
        'annotation_created',
        `${pRow.display_name} added ${input.kind} annotation "${cleanLabel}"`,
        JSON.stringify({ annotationId, kind: input.kind, latitude: input.latitude, longitude: input.longitude }),
        now,
      );

      const row = selectAnnotationByIdAndIncident.get(annotationId, incidentId) as AnnotationRow;
      const eRow = selectEventById.get(eventId) as EventRow;
      return { status: 'ok', annotation: rowToAnnotation(row), event: rowToEvent(eRow) };
    },
  );

  const deleteAnnotationTx = db.transaction(
    (incidentId: string, participantId: string, annotationId: string): DeleteAnnotationResult => {
      const incidentRow = selectById.get(incidentId) as IncidentRow | undefined;
      if (!incidentRow) return { status: 'not_found' };
      if (incidentRow.status === 'closed') return { status: 'closed' };

      const pRow = selectParticipantByIdAndIncident.get(participantId, incidentId) as ParticipantRow | undefined;
      if (!pRow) return { status: 'invalid_participant' };
      if (pRow.is_active === 0) return { status: 'inactive_participant' };

      const existing = selectAnnotationByIdAndIncident.get(annotationId, incidentId) as AnnotationRow | undefined;
      if (!existing) return { status: 'annotation_not_found' };

      const eventId = randomUUID();
      deleteAnnotationByIdAndIncident.run(annotationId, incidentId);
      insertEvent.run(
        eventId,
        incidentId,
        pRow.display_name,
        'annotation_deleted',
        `${pRow.display_name} removed ${existing.kind} annotation "${existing.label}"`,
        JSON.stringify({ annotationId }),
        Date.now(),
      );

      const eRow = selectEventById.get(eventId) as EventRow;
      return { status: 'ok', annotationId, event: rowToEvent(eRow) };
    },
  );

  return {
    create(input: CreateIncidentRequest): { incident: Incident; creatorToken: string } {
      return createTx(input);
    },

    list(): Incident[] {
      const rows = selectAll.all() as IncidentRow[];
      return rows.map(rowToIncident);
    },

    getById(id: string): Incident | null {
      const row = selectById.get(id) as IncidentRow | undefined;
      return row ? rowToIncident(row) : null;
    },

    listParticipants(incidentId: string): Participant[] {
      const rows = selectParticipantsByIncident.all(incidentId) as ParticipantRow[];
      return rows.map(rowToParticipant);
    },

    joinIncident(incidentId: string, displayName: string, participantId?: string): JoinIncidentResult {
      return joinTx(incidentId, displayName, participantId);
    },

    leaveIncident(incidentId: string, participantId: string): LeaveIncidentResult {
      return leaveTx(incidentId, participantId);
    },

    closeIncident(incidentId: string, actorName: string, creatorToken?: string): CloseIncidentResult {
      return closeTx(incidentId, actorName, creatorToken);
    },

    reopenIncident(incidentId: string, actorName: string, creatorToken?: string): ReopenIncidentResult {
      return reopenTx(incidentId, actorName, creatorToken);
    },

    createMessage(
      incidentId: string,
      participantId: string,
      input: { kind: IncidentMessageKind; body: string; deviceId?: string },
    ): CreateMessageResult {
      return createMessageTx(incidentId, participantId, input);
    },

    listMessages(incidentId: string): IncidentMessage[] {
      const rows = selectMessagesByIncident.all(incidentId) as MessageRow[];
      return rows.map(rowToMessage);
    },

    createAnnotation(
      incidentId: string,
      participantId: string,
      input: {
        label: string;
        kind: MapAnnotationKind;
        latitude: number;
        longitude: number;
        radiusMeters?: number;
      },
    ): CreateAnnotationResult {
      return createAnnotationTx(incidentId, participantId, input);
    },

    deleteAnnotation(incidentId: string, participantId: string, annotationId: string): DeleteAnnotationResult {
      return deleteAnnotationTx(incidentId, participantId, annotationId);
    },

    listAnnotations(incidentId: string): MapAnnotation[] {
      const rows = selectAnnotationsByIncident.all(incidentId) as AnnotationRow[];
      return rows.map(rowToAnnotation);
    },

    listEvents(incidentId: string): IncidentEvent[] {
      const rows = selectEventsByIncident.all(incidentId) as EventRow[];
      return rows.map(rowToEvent);
    },

    getIncidentSummary(incidentId: string): IncidentSummary | null {
      const incidentRow = selectById.get(incidentId) as IncidentRow | undefined;
      if (!incidentRow) return null;

      const endTime = incidentRow.closed_at ?? Date.now();
      const duration = Math.max(0, endTime - incidentRow.created_at);
      const totalParticipants = (countTotalParticipants.get(incidentId) as { c: number }).c;
      const activeParticipants = (countActiveParticipants.get(incidentId) as { c: number }).c;
      const messageCount = (countMessagesByKind.get(incidentId, 'message') as { c: number }).c;
      const observationCount = (countMessagesByKind.get(incidentId, 'observation') as { c: number }).c;
      const annotationCount = (countAnnotations.get(incidentId) as { c: number }).c;
      const highlightRows = selectHighlightsByIncident.all(incidentId) as EventRow[];

      return {
        duration,
        totalParticipants,
        activeParticipants,
        messageCount,
        observationCount,
        annotationCount,
        recentHighlights: highlightRows.map(rowToEvent).reverse(),
      };
    },
  };
}

export type IncidentRepository = ReturnType<typeof createIncidentRepository>;
