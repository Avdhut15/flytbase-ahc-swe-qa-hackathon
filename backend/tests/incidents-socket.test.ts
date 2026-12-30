import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import {
  INCIDENT_EVENTS,
  topic,
  type IncidentAnnotationCreatedPayload,
  type IncidentAnnotationDeletedPayload,
  type IncidentClosedPayload,
  type IncidentMessageCreatedPayload,
  type IncidentParticipantJoinedPayload,
  type IncidentParticipantLeftPayload,
  type IncidentRoomAck,
} from '@cockpit/protocol';
import { createApp } from '../src/app.js';

let app: ReturnType<typeof createApp>;
let baseUrl = '';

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
  const addr = app.httpServer.address();
  baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});

afterAll(() => {
  app.io.close();
  app.httpServer.close();
});

function connect(auth: Record<string, unknown> = { 'org-id': 'flytbase' }, ns = '/'): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioc(`${baseUrl}${ns}`, { auth, transports: ['websocket'], reconnection: false });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(e));
  });
}

function joinRoom(socket: Socket, incidentId: string): Promise<IncidentRoomAck> {
  return new Promise((resolve) => {
    socket.emit(INCIDENT_EVENTS.JOIN_ROOM, { incidentId }, (ack: IncidentRoomAck) => resolve(ack));
  });
}

describe('incident Socket.IO synchronization', () => {
  it('allows joining a valid open incident room and rejects nonexistent or closed incidents', async () => {
    const created = await request(app.app).post('/api/incidents').send({
      title: 'Room Validation',
      severity: 'medium',
      latitude: 37.77,
      longitude: -122.41,
      createdBy: 'Alice',
    });
    const incidentId = created.body.incident.id as string;
    const creatorToken = created.body.creatorToken as string;

    const client = await connect();
    try {
      expect(await joinRoom(client, '')).toEqual({ ok: false, error: 'invalid incidentId' });
      expect(await joinRoom(client, 'does-not-exist')).toEqual({ ok: false, error: 'incident not found' });
      expect(await joinRoom(client, incidentId)).toEqual({ ok: true });

      await request(app.app).post(`/api/incidents/${incidentId}/close`).send({ actorName: 'Alice', creatorToken });
      expect(await joinRoom(client, incidentId)).toEqual({ ok: false, error: 'incident is closed' });
    } finally {
      client.disconnect();
    }
  });

  it('broadcasts join, leave, and close events only to the target incident room without breaking telemetry', async () => {
    const res1 = await request(app.app).post('/api/incidents').send({
      title: 'Incident One',
      severity: 'high',
      latitude: 12.97,
      longitude: 77.59,
      createdBy: 'Alice',
    });
    const res2 = await request(app.app).post('/api/incidents').send({
      title: 'Incident Two',
      severity: 'low',
      latitude: 12.98,
      longitude: 77.6,
      createdBy: 'Bob',
    });
    const id1 = res1.body.incident.id as string;
    const token1 = res1.body.creatorToken as string;
    const id2 = res2.body.incident.id as string;

    const client1 = await connect();
    const client2 = await connect();
    const sim = await connect({ secret: 'sim-secret' }, '/sim');

    try {
      expect(await joinRoom(client1, id1)).toEqual({ ok: true });
      expect(await joinRoom(client2, id2)).toEqual({ ok: true });

      const c2Events: string[] = [];
      client2.onAny((ev) => c2Events.push(ev));

      const joinedPromise = new Promise<IncidentParticipantJoinedPayload>((resolve) =>
        client1.once(INCIDENT_EVENTS.PARTICIPANT_JOINED, resolve),
      );
      const joinRes = await request(app.app).post(`/api/incidents/${id1}/join`).send({ displayName: 'Responder 1' });
      const joined = await joinedPromise;
      expect(joined.incidentId).toBe(id1);
      expect(joined.participant.displayName).toBe('Responder 1');

      const leftPromise = new Promise<IncidentParticipantLeftPayload>((resolve) =>
        client1.once(INCIDENT_EVENTS.PARTICIPANT_LEFT, resolve),
      );
      await request(app.app)
        .post(`/api/incidents/${id1}/leave`)
        .send({ participantId: joinRes.body.participant.id });
      const left = await leftPromise;
      expect(left.incidentId).toBe(id1);
      expect(left.participant.isActive).toBe(false);

      const closedPromise = new Promise<IncidentClosedPayload>((resolve) =>
        client1.once(INCIDENT_EVENTS.CLOSED, resolve),
      );
      await request(app.app).post(`/api/incidents/${id1}/close`).send({ actorName: 'Alice', creatorToken: token1 });
      const closed = await closedPromise;
      expect(closed.incidentId).toBe(id1);
      expect(closed.incident.status).toBe('closed');

      // Ensure unrelated room (client2 in id2) received none of id1's incident events
      expect(c2Events).toEqual([]);

      // Ensure existing drone telemetry continues working alongside incident rooms
      const t = topic('flytbase', 'drone-1', 'battery');
      const batteryPromise = new Promise<{ percent: number }>((resolve) => client1.once(t, resolve));
      client1.emit('Subscribe', { topic: t });
      await new Promise((r) => setTimeout(r, 40));
      sim.emit('publish', { topic: t, payload: { percent: 88, voltage: 22.4, temperature: 30, remaining_flight_time: 600 } });
      const battery = await batteryPromise;
      expect(battery.percent).toBe(88);
    } finally {
      client1.disconnect();
      client2.disconnect();
      sim.disconnect();
    }
  });

  it('broadcasts message_created only to the target incident room', async () => {
    const id1 = (
      await request(app.app).post('/api/incidents').send({
        title: 'Msg Room 1',
        severity: 'medium',
        latitude: 10,
        longitude: 20,
        createdBy: 'Alice',
      })
    ).body.incident.id as string;

    const id2 = (
      await request(app.app).post('/api/incidents').send({
        title: 'Msg Room 2',
        severity: 'low',
        latitude: 11,
        longitude: 21,
        createdBy: 'Bob',
      })
    ).body.incident.id as string;

    const p1 = (await request(app.app).post(`/api/incidents/${id1}/join`).send({ displayName: 'Alice' })).body
      .participant.id as string;

    const client1 = await connect();
    const client2 = await connect();
    try {
      expect(await joinRoom(client1, id1)).toEqual({ ok: true });
      expect(await joinRoom(client2, id2)).toEqual({ ok: true });

      const c2Events: string[] = [];
      client2.onAny((ev) => c2Events.push(ev));

      const msgPromise = new Promise<IncidentMessageCreatedPayload>((resolve) =>
        client1.once(INCIDENT_EVENTS.MESSAGE_CREATED, resolve),
      );
      await request(app.app).post(`/api/incidents/${id1}/messages`).send({
        participantId: p1,
        kind: 'observation',
        body: 'Clear visibility',
        deviceId: 'drone-2',
      });

      const payload = await msgPromise;
      expect(payload.incidentId).toBe(id1);
      expect(payload.message).toMatchObject({
        kind: 'observation',
        body: 'Clear visibility',
        deviceId: 'drone-2',
        authorName: 'Alice',
      });
      expect(c2Events).toEqual([]);
    } finally {
      client1.disconnect();
      client2.disconnect();
    }
  });

  it('broadcasts annotation_created and annotation_deleted only to the target incident room', async () => {
    const id1 = (
      await request(app.app).post('/api/incidents').send({
        title: 'Ann Room 1',
        severity: 'high',
        latitude: 10,
        longitude: 20,
        createdBy: 'Alice',
      })
    ).body.incident.id as string;

    const id2 = (
      await request(app.app).post('/api/incidents').send({
        title: 'Ann Room 2',
        severity: 'low',
        latitude: 11,
        longitude: 21,
        createdBy: 'Bob',
      })
    ).body.incident.id as string;

    const p1 = (await request(app.app).post(`/api/incidents/${id1}/join`).send({ displayName: 'Alice' })).body
      .participant.id as string;

    const client1 = await connect();
    const client2 = await connect();
    try {
      expect(await joinRoom(client1, id1)).toEqual({ ok: true });
      expect(await joinRoom(client2, id2)).toEqual({ ok: true });

      const c2Events: string[] = [];
      client2.onAny((ev) => c2Events.push(ev));

      const createdPromise = new Promise<IncidentAnnotationCreatedPayload>((resolve) =>
        client1.once(INCIDENT_EVENTS.ANNOTATION_CREATED, resolve),
      );
      const createRes = await request(app.app).post(`/api/incidents/${id1}/annotations`).send({
        participantId: p1,
        label: 'Search Sector A',
        kind: 'zone',
        latitude: 10.01,
        longitude: 20.01,
        radiusMeters: 200,
      });
      const created = await createdPromise;
      expect(created.incidentId).toBe(id1);
      expect(created.annotation.label).toBe('Search Sector A');

      const deletedPromise = new Promise<IncidentAnnotationDeletedPayload>((resolve) =>
        client1.once(INCIDENT_EVENTS.ANNOTATION_DELETED, resolve),
      );
      await request(app.app)
        .delete(`/api/incidents/${id1}/annotations/${createRes.body.annotation.id}`)
        .send({ participantId: p1 });
      const deleted = await deletedPromise;
      expect(deleted).toMatchObject({ incidentId: id1, annotationId: createRes.body.annotation.id });
      expect(c2Events).toEqual([]);
    } finally {
      client1.disconnect();
      client2.disconnect();
    }
  });
});
