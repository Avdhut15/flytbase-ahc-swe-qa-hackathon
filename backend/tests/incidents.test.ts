import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  app = createApp({
    simSharedSecret: 'sim-secret',
    simUrl: 'http://127.0.0.1:1',
    corsOrigin: ['*'],
    orgId: 'flytbase',
    videoApiUrl: 'http://127.0.0.1:1',
    videoRtspInternal: 'rtsp://localhost:8554',
    videoWhepPublicUrl: 'http://localhost:8889',
    videoSampleFiles: ['/samples/sample-1.mp4'],
  });
  await new Promise<void>((r) => app.httpServer.listen(0, r));
});

afterAll(() => {
  app.io.close();
  app.httpServer.close();
});

describe('incidents API', () => {
  it('creates an incident, logs incident_created event, and returns sharePath', async () => {
    const res = await request(app.app).post('/api/incidents').send({
      title: 'Warehouse Fire',
      description: 'Smoke spotted near dock 2',
      severity: 'high',
      latitude: 37.7749,
      longitude: -122.4194,
      createdBy: 'Alice',
    });

    expect(res.status).toBe(201);
    expect(res.body.incident).toMatchObject({
      title: 'Warehouse Fire',
      description: 'Smoke spotted near dock 2',
      severity: 'high',
      status: 'open',
      latitude: 37.7749,
      longitude: -122.4194,
      createdBy: 'Alice',
      closedAt: null,
    });
    expect(typeof res.body.incident.id).toBe('string');
    expect(typeof res.body.creatorToken).toBe('string');
    expect(res.body.creatorToken.length).toBeGreaterThanOrEqual(32);
    expect(res.body.incident).not.toHaveProperty('creatorTokenHash');
    expect(res.body.incident).not.toHaveProperty('creator_token_hash');
    expect(res.body.sharePath).toBe(`/incidents/${res.body.incident.id}`);

    const events = app.db
      .prepare('SELECT event_type, actor_name FROM incident_events WHERE incident_id = ?')
      .all(res.body.incident.id) as Array<{ event_type: string; actor_name: string }>;
    expect(events).toEqual([{ event_type: 'incident_created', actor_name: 'Alice' }]);
  });

  it('rejects invalid creation payloads with 400', async () => {
    const base = {
      title: 'Valid Title',
      severity: 'medium',
      latitude: 10,
      longitude: 20,
      createdBy: 'Bob',
    };

    const cases = [
      { ...base, title: '   ' },
      { ...base, createdBy: '' },
      { ...base, severity: 'extreme' },
      { ...base, latitude: 95 },
      { ...base, latitude: -91 },
      { ...base, longitude: 181 },
      { ...base, longitude: -181 },
    ];

    for (const payload of cases) {
      const res = await request(app.app).post('/api/incidents').send(payload);
      expect(res.status).toBe(400);
      expect(typeof res.body.error).toBe('string');
    }
  });

  it('lists incidents newest first and retrieves by ID or returns 404', async () => {
    const first = await request(app.app).post('/api/incidents').send({
      title: 'First Incident',
      severity: 'low',
      latitude: 12.9716,
      longitude: 77.5946,
      createdBy: 'Carol',
    });
    const second = await request(app.app).post('/api/incidents').send({
      title: 'Second Incident',
      severity: 'critical',
      latitude: 12.972,
      longitude: 77.595,
      createdBy: 'Dave',
    });

    const listRes = await request(app.app).get('/api/incidents');
    expect(listRes.status).toBe(200);
    const ids = (listRes.body.incidents as Array<{ id: string }>).map((i) => i.id);
    expect(ids.indexOf(second.body.incident.id)).toBeLessThan(ids.indexOf(first.body.incident.id));

    const getRes = await request(app.app).get(`/api/incidents/${first.body.incident.id}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.incident.title).toBe('First Incident');

    const missingRes = await request(app.app).get('/api/incidents/does-not-exist');
    expect(missingRes.status).toBe(404);
    expect(missingRes.body.error).toBe('incident not found');
  });

  it('supports join, leave, close lifecycle and preserves participant history', async () => {
    const createRes = await request(app.app).post('/api/incidents').send({
      title: 'Lifecycle Test',
      severity: 'medium',
      latitude: 37.77,
      longitude: -122.41,
      createdBy: 'Alice',
    });
    const incidentId = createRes.body.incident.id as string;
    const creatorToken = createRes.body.creatorToken as string;

    const otherRes = await request(app.app).post('/api/incidents').send({
      title: 'Other Incident',
      severity: 'low',
      latitude: 37.78,
      longitude: -122.42,
      createdBy: 'Eve',
    });
    const otherId = otherRes.body.incident.id as string;

    // 1. Successful join
    const join1 = await request(app.app).post(`/api/incidents/${incidentId}/join`).send({ displayName: 'Bob' });
    expect(join1.status).toBe(201);
    expect(join1.body.participant).toMatchObject({
      incidentId,
      displayName: 'Bob',
      isActive: true,
      leftAt: null,
    });
    const bobId = join1.body.participant.id as string;

    const join2 = await request(app.app).post(`/api/incidents/${incidentId}/join`).send({ displayName: 'Carol' });
    expect(join2.status).toBe(201);

    // 2. Joining a nonexistent incident -> 404
    const joinMissing = await request(app.app).post('/api/incidents/no-such-id/join').send({ displayName: 'Bob' });
    expect(joinMissing.status).toBe(404);

    // 3. Invalid participant leave (wrong ID, wrong incident)
    const leaveInvalid = await request(app.app)
      .post(`/api/incidents/${incidentId}/leave`)
      .send({ participantId: 'nonexistent-participant' });
    expect(leaveInvalid.status).toBe(404);

    const joinOther = await request(app.app).post(`/api/incidents/${otherId}/join`).send({ displayName: 'Frank' });
    const leaveWrongIncident = await request(app.app)
      .post(`/api/incidents/${incidentId}/leave`)
      .send({ participantId: joinOther.body.participant.id });
    expect(leaveWrongIncident.status).toBe(404);

    // 4. Successful leave
    const leaveBob = await request(app.app)
      .post(`/api/incidents/${incidentId}/leave`)
      .send({ participantId: bobId });
    expect(leaveBob.status).toBe(200);
    expect(leaveBob.body.participant.isActive).toBe(false);
    expect(typeof leaveBob.body.participant.leftAt).toBe('number');

    // Duplicate leave -> 409
    const leaveAgain = await request(app.app)
      .post(`/api/incidents/${incidentId}/leave`)
      .send({ participantId: bobId });
    expect(leaveAgain.status).toBe(409);

    // 5. Participant history preservation in GET /api/incidents/:id
    const detail = await request(app.app).get(`/api/incidents/${incidentId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.participants).toHaveLength(2);
    expect(detail.body.participants[0]).toMatchObject({ displayName: 'Bob', isActive: false });
    expect(detail.body.participants[1]).toMatchObject({ displayName: 'Carol', isActive: true });

    // Unauthorized close without creatorToken (even using creator's name) -> 403
    const unauthClose = await request(app.app).post(`/api/incidents/${incidentId}/close`).send({ actorName: 'Alice' });
    expect(unauthClose.status).toBe(403);

    // 6. Successful close with creatorToken
    const closeRes = await request(app.app)
      .post(`/api/incidents/${incidentId}/close`)
      .send({ actorName: 'Alice', creatorToken });
    expect(closeRes.status).toBe(200);
    expect(closeRes.body.incident.status).toBe('closed');
    expect(typeof closeRes.body.incident.closedAt).toBe('number');

    // 7. Closing an already closed incident -> 409
    const closeAgain = await request(app.app)
      .post(`/api/incidents/${incidentId}/close`)
      .send({ actorName: 'Alice', creatorToken });
    expect(closeAgain.status).toBe(409);

    // Unauthorized reopen -> 403; authorized reopen -> 200; duplicate reopen -> 409
    const unauthReopen = await request(app.app)
      .post(`/api/incidents/${incidentId}/reopen`)
      .send({ actorName: 'Alice', creatorToken: 'wrong-token' });
    expect(unauthReopen.status).toBe(403);

    const reopenRes = await request(app.app)
      .post(`/api/incidents/${incidentId}/reopen`)
      .send({ actorName: 'Alice', creatorToken });
    expect(reopenRes.status).toBe(200);
    expect(reopenRes.body.incident.status).toBe('open');

    const reopenAgain = await request(app.app)
      .post(`/api/incidents/${incidentId}/reopen`)
      .send({ actorName: 'Alice', creatorToken });
    expect(reopenAgain.status).toBe(409);

    // Close again for subsequent closed-incident checks
    await request(app.app).post(`/api/incidents/${incidentId}/close`).send({ actorName: 'Alice', creatorToken });

    // 8. Joining a closed incident -> 409
    const joinClosed = await request(app.app).post(`/api/incidents/${incidentId}/join`).send({ displayName: 'LateUser' });
    expect(joinClosed.status).toBe(409);

    // Verify lifecycle events were recorded
    const events = app.db
      .prepare('SELECT event_type FROM incident_events WHERE incident_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(incidentId) as Array<{ event_type: string }>;
    expect(events.map((e) => e.event_type)).toEqual([
      'incident_created',
      'participant_joined',
      'participant_joined',
      'participant_left',
      'incident_closed',
      'incident_reopened',
      'incident_closed',
    ]);
  });

  it('creates messages and observations, validates inputs, and preserves chronological order', async () => {
    const inc1Res = (
      await request(app.app).post('/api/incidents').send({
        title: 'Message Test',
        severity: 'high',
        latitude: 37.77,
        longitude: -122.41,
        createdBy: 'Alice',
      })
    ).body;
    const inc1 = inc1Res.incident.id as string;
    const inc1Token = inc1Res.creatorToken as string;

    const inc2 = (
      await request(app.app).post('/api/incidents').send({
        title: 'Other Incident',
        severity: 'low',
        latitude: 37.78,
        longitude: -122.42,
        createdBy: 'Bob',
      })
    ).body.incident.id as string;

    const aliceId = (await request(app.app).post(`/api/incidents/${inc1}/join`).send({ displayName: 'Alice' })).body
      .participant.id as string;
    const bobId = (await request(app.app).post(`/api/incidents/${inc1}/join`).send({ displayName: 'Bob' })).body
      .participant.id as string;
    const otherParticipantId = (
      await request(app.app).post(`/api/incidents/${inc2}/join`).send({ displayName: 'Eve' })
    ).body.participant.id as string;

    // 1. Successful message creation
    const msgRes = await request(app.app).post(`/api/incidents/${inc1}/messages`).send({
      participantId: aliceId,
      kind: 'message',
      body: 'Arrived on scene',
    });
    expect(msgRes.status).toBe(201);
    expect(msgRes.body.message).toMatchObject({
      incidentId: inc1,
      participantId: aliceId,
      authorName: 'Alice',
      kind: 'message',
      body: 'Arrived on scene',
    });

    // 2. Successful observation creation with optional deviceId
    const obsRes = await request(app.app).post(`/api/incidents/${inc1}/messages`).send({
      participantId: bobId,
      kind: 'observation',
      body: 'Thermal hotspot on north roof',
      deviceId: 'drone-1',
    });
    expect(obsRes.status).toBe(201);
    expect(obsRes.body.message).toMatchObject({
      kind: 'observation',
      deviceId: 'drone-1',
      authorName: 'Bob',
    });

    // 3. Empty message rejection
    const emptyRes = await request(app.app).post(`/api/incidents/${inc1}/messages`).send({
      participantId: aliceId,
      kind: 'message',
      body: '   ',
    });
    expect(emptyRes.status).toBe(400);

    // 4. Invalid kind rejection
    const badKindRes = await request(app.app).post(`/api/incidents/${inc1}/messages`).send({
      participantId: aliceId,
      kind: 'alert',
      body: 'Invalid kind',
    });
    expect(badKindRes.status).toBe(400);

    // 5. Cross-incident participant rejection
    const crossRes = await request(app.app).post(`/api/incidents/${inc1}/messages`).send({
      participantId: otherParticipantId,
      kind: 'message',
      body: 'Wrong incident',
    });
    expect(crossRes.status).toBe(404);

    // 6. Inactive participant rejection
    await request(app.app).post(`/api/incidents/${inc1}/leave`).send({ participantId: bobId });
    const inactiveRes = await request(app.app).post(`/api/incidents/${inc1}/messages`).send({
      participantId: bobId,
      kind: 'message',
      body: 'Left already',
    });
    expect(inactiveRes.status).toBe(409);

    // 7. Closed incident rejection
    await request(app.app).post(`/api/incidents/${inc1}/close`).send({ actorName: 'Alice', creatorToken: inc1Token });
    const closedRes = await request(app.app).post(`/api/incidents/${inc1}/messages`).send({
      participantId: aliceId,
      kind: 'message',
      body: 'After close',
    });
    expect(closedRes.status).toBe(409);

    // 8. Message persistence & chronological order via GET /api/incidents/:id
    const detail = await request(app.app).get(`/api/incidents/${inc1}`);
    expect(detail.status).toBe(200);
    expect(detail.body.messages.map((m: { body: string }) => m.body)).toEqual([
      'Arrived on scene',
      'Thermal hotspot on north roof',
    ]);
    const msgEvents = detail.body.history.filter(
      (e: { eventType: string }) => e.eventType === 'message_created' || e.eventType === 'observation_created',
    );
    expect(msgEvents[0].summary).toContain('Arrived on scene');
    expect(msgEvents[0].metadata).toMatchObject({ kind: 'message', body: 'Arrived on scene' });
    expect(msgEvents[1].summary).toContain('Thermal hotspot on north roof');
    expect(msgEvents[1].metadata).toMatchObject({ kind: 'observation', body: 'Thermal hotspot on north roof', deviceId: 'drone-1' });
  });

  it('creates, validates, persists, and deletes marker and zone annotations', async () => {
    const inc1Res = (
      await request(app.app).post('/api/incidents').send({
        title: 'Annotation Test',
        severity: 'high',
        latitude: 37.77,
        longitude: -122.41,
        createdBy: 'Alice',
      })
    ).body;
    const inc1 = inc1Res.incident.id as string;
    const inc1Token = inc1Res.creatorToken as string;

    const inc2 = (
      await request(app.app).post('/api/incidents').send({
        title: 'Other Annotation Incident',
        severity: 'low',
        latitude: 37.78,
        longitude: -122.42,
        createdBy: 'Bob',
      })
    ).body.incident.id as string;

    const aliceId = (await request(app.app).post(`/api/incidents/${inc1}/join`).send({ displayName: 'Alice' })).body
      .participant.id as string;
    const bobId = (await request(app.app).post(`/api/incidents/${inc1}/join`).send({ displayName: 'Bob' })).body
      .participant.id as string;
    const eveId = (await request(app.app).post(`/api/incidents/${inc2}/join`).send({ displayName: 'Eve' })).body
      .participant.id as string;

    // 1. Marker annotation
    const markerRes = await request(app.app).post(`/api/incidents/${inc1}/annotations`).send({
      participantId: aliceId,
      label: 'Landing Zone',
      kind: 'marker',
      latitude: 37.771,
      longitude: -122.418,
    });
    expect(markerRes.status).toBe(201);
    expect(markerRes.body.annotation).toMatchObject({
      incidentId: inc1,
      authorName: 'Alice',
      label: 'Landing Zone',
      kind: 'marker',
    });
    const markerId = markerRes.body.annotation.id as string;

    // 2. Zone annotation
    const zoneRes = await request(app.app).post(`/api/incidents/${inc1}/annotations`).send({
      participantId: bobId,
      label: 'No-Fly Perimeter',
      kind: 'zone',
      latitude: 37.772,
      longitude: -122.419,
      radiusMeters: 150,
    });
    expect(zoneRes.status).toBe(201);
    expect(zoneRes.body.annotation).toMatchObject({
      kind: 'zone',
      radiusMeters: 150,
      authorName: 'Bob',
    });

    // 3. Invalid coordinates & invalid radius
    expect(
      (
        await request(app.app).post(`/api/incidents/${inc1}/annotations`).send({
          participantId: aliceId,
          label: 'Bad Lat',
          kind: 'marker',
          latitude: 95,
          longitude: 0,
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await request(app.app).post(`/api/incidents/${inc1}/annotations`).send({
          participantId: aliceId,
          label: 'Bad Radius',
          kind: 'zone',
          latitude: 37.77,
          longitude: -122.41,
          radiusMeters: 0,
        })
      ).status,
    ).toBe(400);

    // 4. Cross-incident deletion prevented (404)
    const crossDelete = await request(app.app)
      .delete(`/api/incidents/${inc2}/annotations/${markerId}`)
      .send({ participantId: eveId });
    expect(crossDelete.status).toBe(404);

    // 5. Inactive participant rejected (409)
    await request(app.app).post(`/api/incidents/${inc1}/leave`).send({ participantId: bobId });
    const inactiveCreate = await request(app.app).post(`/api/incidents/${inc1}/annotations`).send({
      participantId: bobId,
      label: 'After Leave',
      kind: 'marker',
      latitude: 37.77,
      longitude: -122.41,
    });
    expect(inactiveCreate.status).toBe(409);

    // 6. Delete annotation succeeds and persists
    const delRes = await request(app.app)
      .delete(`/api/incidents/${inc1}/annotations/${markerId}`)
      .send({ participantId: aliceId });
    expect(delRes.status).toBe(200);
    expect(delRes.body).toMatchObject({ deleted: true, annotationId: markerId });

    const detail = await request(app.app).get(`/api/incidents/${inc1}`);
    expect(detail.status).toBe(200);
    expect(detail.body.annotations).toHaveLength(1);
    expect(detail.body.annotations[0].label).toBe('No-Fly Perimeter');

    // 7. Closed incident rejects annotation creation
    await request(app.app).post(`/api/incidents/${inc1}/close`).send({ actorName: 'Alice', creatorToken: inc1Token });
    const closedCreate = await request(app.app).post(`/api/incidents/${inc1}/annotations`).send({
      participantId: aliceId,
      label: 'After Close',
      kind: 'marker',
      latitude: 37.77,
      longitude: -122.41,
    });
    expect(closedCreate.status).toBe(409);
  });

  it('returns complete chronological history and accurate late-joiner summary for open and closed incidents', async () => {
    const createRes = await request(app.app).post('/api/incidents').send({
      title: 'History & Summary Test',
      severity: 'critical',
      latitude: 37.77,
      longitude: -122.41,
      createdBy: 'Alice',
    });
    const incId = createRes.body.incident.id as string;
    const creatorToken = createRes.body.creatorToken as string;

    const aliceId = (await request(app.app).post(`/api/incidents/${incId}/join`).send({ displayName: 'Alice' })).body
      .participant.id as string;
    const bobId = (await request(app.app).post(`/api/incidents/${incId}/join`).send({ displayName: 'Bob' })).body
      .participant.id as string;

    await request(app.app).post(`/api/incidents/${incId}/messages`).send({
      participantId: aliceId,
      kind: 'message',
      body: 'Coordinating drones',
    });
    await request(app.app).post(`/api/incidents/${incId}/messages`).send({
      participantId: bobId,
      kind: 'observation',
      body: 'Perimeter clear',
      deviceId: 'drone-1',
    });

    const ann1 = await request(app.app).post(`/api/incidents/${incId}/annotations`).send({
      participantId: aliceId,
      label: 'Temp Marker',
      kind: 'marker',
      latitude: 37.771,
      longitude: -122.411,
    });
    await request(app.app).post(`/api/incidents/${incId}/annotations`).send({
      participantId: bobId,
      label: 'Search Zone',
      kind: 'zone',
      latitude: 37.772,
      longitude: -122.412,
      radiusMeters: 120,
    });
    await request(app.app)
      .delete(`/api/incidents/${incId}/annotations/${ann1.body.annotation.id}`)
      .send({ participantId: aliceId });
    await request(app.app).post(`/api/incidents/${incId}/leave`).send({ participantId: bobId });

    // Open incident summary
    const openDetail = await request(app.app).get(`/api/incidents/${incId}`);
    expect(openDetail.status).toBe(200);
    expect(openDetail.body.summary).toMatchObject({
      totalParticipants: 2,
      activeParticipants: 1,
      messageCount: 1,
      observationCount: 1,
      annotationCount: 1,
    });
    expect(openDetail.body.summary.duration).toBeGreaterThanOrEqual(0);
    expect(openDetail.body.summary.recentHighlights.length).toBeGreaterThan(0);

    // Close incident and verify closed duration + full history
    await request(app.app).post(`/api/incidents/${incId}/close`).send({ actorName: 'Alice', creatorToken });

    const closedDetail = await request(app.app).get(`/api/incidents/${incId}`);
    expect(closedDetail.status).toBe(200);
    expect(closedDetail.body.summary.duration).toBe(
      closedDetail.body.incident.closedAt - closedDetail.body.incident.createdAt,
    );

    const historyRes = await request(app.app).get(`/api/incidents/${incId}/history`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.history.map((e: { eventType: string }) => e.eventType)).toEqual([
      'incident_created',
      'participant_joined',
      'participant_joined',
      'message_created',
      'observation_created',
      'annotation_created',
      'annotation_created',
      'annotation_deleted',
      'participant_left',
      'incident_closed',
    ]);

    const missingHistory = await request(app.app).get('/api/incidents/nonexistent/history');
    expect(missingHistory.status).toBe(404);
  });

  it('reactivates existing participantId on rejoin without duplicates and keeps same-name users separate', async () => {
    const created = (
      await request(app.app).post('/api/incidents').send({
        title: 'Rejoin Identity Test',
        severity: 'medium',
        latitude: 37.77,
        longitude: -122.41,
        createdBy: 'Alice',
      })
    ).body;
    const incId = created.incident.id as string;

    const aliceJoin = (await request(app.app).post(`/api/incidents/${incId}/join`).send({ displayName: 'Alice' })).body
      .participant;
    const bobJoin = (await request(app.app).post(`/api/incidents/${incId}/join`).send({ displayName: 'Bob' })).body
      .participant;
    // Different user with the same displayName 'Alice' (no participantId)
    const alice2Join = (await request(app.app).post(`/api/incidents/${incId}/join`).send({ displayName: 'Alice' }))
      .body.participant;
    expect(alice2Join.id).not.toBe(aliceJoin.id);

    // Creator leaves without closing the incident; other participants remain active
    await request(app.app).post(`/api/incidents/${incId}/leave`).send({ participantId: aliceJoin.id });
    const afterLeave = await request(app.app).get(`/api/incidents/${incId}`);
    expect(afterLeave.body.incident.status).toBe('open');
    expect(afterLeave.body.summary.totalParticipants).toBe(3);
    expect(afterLeave.body.summary.activeParticipants).toBe(2);

    // Creator rejoins using existing participantId (twice across leave/rejoin cycles)
    const rejoin1 = await request(app.app)
      .post(`/api/incidents/${incId}/join`)
      .send({ displayName: 'Alice', participantId: aliceJoin.id });
    expect(rejoin1.status).toBe(201);
    expect(rejoin1.body.participant.id).toBe(aliceJoin.id);
    expect(rejoin1.body.participant.isActive).toBe(true);
    expect(rejoin1.body.participant.leftAt).toBeNull();

    await request(app.app).post(`/api/incidents/${incId}/leave`).send({ participantId: bobJoin.id });
    const bobRejoin = await request(app.app)
      .post(`/api/incidents/${incId}/join`)
      .send({ displayName: 'Bob', participantId: bobJoin.id });
    expect(bobRejoin.body.participant.id).toBe(bobJoin.id);
    expect(bobRejoin.body.participant.isActive).toBe(true);

    // Participant count must not inflate after repeated leave/rejoin cycles
    const finalDetail = await request(app.app).get(`/api/incidents/${incId}`);
    expect(finalDetail.body.participants).toHaveLength(3);
    expect(finalDetail.body.summary.totalParticipants).toBe(3);
    expect(finalDetail.body.summary.activeParticipants).toBe(3);
  });
});
