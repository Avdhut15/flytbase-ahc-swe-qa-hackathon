import { beforeEach, describe, expect, it } from 'vitest';
import type { Incident, IncidentEvent, IncidentMessage, MapAnnotation, Participant } from '@cockpit/protocol';
import { useIncidentStore } from './incident.store';

const sampleIncident: Incident = {
  id: 'inc-1',
  title: 'Test Incident',
  description: '',
  severity: 'high',
  status: 'open',
  latitude: 37.77,
  longitude: -122.41,
  createdBy: 'Alice',
  createdAt: 1000,
  closedAt: null,
};

const sampleParticipant: Participant = {
  id: 'p-1',
  incidentId: 'inc-1',
  displayName: 'Alice',
  joinedAt: 1000,
  leftAt: null,
  isActive: true,
};

describe('useIncidentStore', () => {
  beforeEach(() => {
    useIncidentStore.getState().reset();
  });

  it('deduplicates messages when both REST and Socket.IO deliver the same message', () => {
    const store = useIncidentStore.getState();
    store.setIncidentState({
      incident: sampleIncident,
      participants: [sampleParticipant],
      messages: [],
    });

    const msg: IncidentMessage = {
      id: 'm-1',
      incidentId: 'inc-1',
      participantId: 'p-1',
      authorName: 'Alice',
      kind: 'observation',
      body: 'Smoke visible',
      deviceId: 'drone-1',
      createdAt: 2000,
    };

    store.appendMessage(msg);
    store.appendMessage({ ...msg });

    const { messages } = useIncidentStore.getState();
    expect(messages).toHaveLength(1);
    expect(messages[0].id).toBe('m-1');
  });

  it('upserts participants and updates closed state', () => {
    const store = useIncidentStore.getState();
    store.setIncidentState({
      incident: sampleIncident,
      participants: [sampleParticipant],
      messages: [],
    });
    store.setCurrentParticipant(sampleParticipant);

    store.upsertParticipant({ ...sampleParticipant, isActive: false, leftAt: 3000 });
    expect(useIncidentStore.getState().participants).toHaveLength(1);
    expect(useIncidentStore.getState().participants[0].isActive).toBe(false);
    expect(useIncidentStore.getState().currentParticipant?.isActive).toBe(false);

    store.markClosed({ ...sampleIncident, status: 'closed', closedAt: 4000 });
    expect(useIncidentStore.getState().incident?.status).toBe('closed');
  });

  it('deduplicates and removes annotations cleanly', () => {
    const store = useIncidentStore.getState();
    store.setIncidentState({
      incident: sampleIncident,
      participants: [sampleParticipant],
      messages: [],
      annotations: [],
    });

    const ann: MapAnnotation = {
      id: 'ann-1',
      incidentId: 'inc-1',
      authorName: 'Alice',
      label: 'LZ Alpha',
      kind: 'marker',
      latitude: 37.77,
      longitude: -122.41,
      createdAt: 2500,
    };

    store.appendAnnotation(ann);
    store.appendAnnotation({ ...ann });
    expect(useIncidentStore.getState().annotations).toHaveLength(1);

    store.removeAnnotation('ann-1');
    expect(useIncidentStore.getState().annotations).toHaveLength(0);
  });

  it('deduplicates incident history events', () => {
    const store = useIncidentStore.getState();
    store.setIncidentState({
      incident: sampleIncident,
      participants: [sampleParticipant],
      messages: [],
      annotations: [],
      history: [],
      summary: null,
    });

    const ev: IncidentEvent = {
      id: 'ev-1',
      incidentId: 'inc-1',
      actorName: 'Alice',
      eventType: 'message_created',
      summary: 'Alice posted a message',
      createdAt: 3000,
    };

    store.appendEvent(ev);
    store.appendEvent({ ...ev });
    expect(useIncidentStore.getState().history).toHaveLength(1);
  });
});
