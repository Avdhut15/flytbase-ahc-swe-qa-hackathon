import { create } from 'zustand';
import type { Incident, IncidentEvent, IncidentMessage, IncidentSummary, MapAnnotation, Participant } from '@cockpit/protocol';

export interface IncidentState {
  incident: Incident | null;
  participants: Participant[];
  messages: IncidentMessage[];
  annotations: MapAnnotation[];
  history: IncidentEvent[];
  summary: IncidentSummary | null;
  currentParticipant: Participant | null;
  setIncidentState: (payload: {
    incident: Incident;
    participants: Participant[];
    messages: IncidentMessage[];
    annotations?: MapAnnotation[];
    history?: IncidentEvent[];
    summary?: IncidentSummary | null;
  }) => void;
  setCurrentParticipant: (participant: Participant | null) => void;
  upsertParticipant: (participant: Participant) => void;
  appendMessage: (message: IncidentMessage) => void;
  appendAnnotation: (annotation: MapAnnotation) => void;
  removeAnnotation: (annotationId: string) => void;
  appendEvent: (event: IncidentEvent) => void;
  markClosed: (incident: Incident) => void;
  markReopened: (incident: Incident) => void;
  reset: () => void;
}

export const useIncidentStore = create<IncidentState>((set) => ({
  incident: null,
  participants: [],
  messages: [],
  annotations: [],
  history: [],
  summary: null,
  currentParticipant: null,

  setIncidentState({ incident, participants, messages, annotations = [], history = [], summary = null }) {
    set((s) => {
      const current = s.currentParticipant
        ? participants.find((p) => p.id === s.currentParticipant?.id) ?? null
        : null;
      return {
        incident,
        participants,
        messages,
        annotations,
        history,
        summary,
        currentParticipant: current && current.isActive ? current : null,
      };
    });
  },

  setCurrentParticipant(currentParticipant) {
    set({ currentParticipant });
  },

  upsertParticipant(participant) {
    set((s) => {
      const idx = s.participants.findIndex((p) => p.id === participant.id);
      const participants =
        idx === -1
          ? [...s.participants, participant]
          : s.participants.map((p, i) => (i === idx ? participant : p));
      const currentParticipant =
        s.currentParticipant?.id === participant.id ? participant : s.currentParticipant;
      return { participants, currentParticipant };
    });
  },

  appendMessage(message) {
    set((s) => {
      if (s.messages.some((m) => m.id === message.id)) {
        return s;
      }
      return { messages: [...s.messages, message] };
    });
  },

  appendAnnotation(annotation) {
    set((s) => {
      if (s.annotations.some((a) => a.id === annotation.id)) {
        return s;
      }
      return { annotations: [...s.annotations, annotation] };
    });
  },

  removeAnnotation(annotationId) {
    set((s) => ({
      annotations: s.annotations.filter((a) => a.id !== annotationId),
    }));
  },

  appendEvent(event) {
    set((s) => {
      if (s.history.some((e) => e.id === event.id)) {
        return s;
      }
      return { history: [...s.history, event] };
    });
  },

  markClosed(incident) {
    set((s) => ({
      incident: s.incident?.id === incident.id ? incident : s.incident,
    }));
  },

  markReopened(incident) {
    set((s) => ({
      incident: s.incident?.id === incident.id ? incident : s.incident,
    }));
  },

  reset() {
    set({
      incident: null,
      participants: [],
      messages: [],
      annotations: [],
      history: [],
      summary: null,
      currentParticipant: null,
    });
  },
}));
