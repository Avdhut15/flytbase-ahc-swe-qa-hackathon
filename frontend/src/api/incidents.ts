import type {
  CloseIncidentRequest,
  CreateIncidentMessageRequest,
  CreateIncidentRequest,
  CreateMapAnnotationRequest,
  DeleteMapAnnotationRequest,
  Incident,
  IncidentEvent,
  IncidentMessage,
  IncidentSummary,
  JoinIncidentRequest,
  LeaveIncidentRequest,
  MapAnnotation,
  Participant,
  ReopenIncidentRequest,
} from '@cockpit/protocol';
import { apiFetch } from './client';

export interface IncidentDetailResponse {
  incident: Incident;
  participants: Participant[];
  messages: IncidentMessage[];
  annotations: MapAnnotation[];
  history: IncidentEvent[];
  summary: IncidentSummary;
}

export function fetchIncidents() {
  return apiFetch<{ incidents: Incident[] }>('/api/incidents');
}

export function createIncident(body: CreateIncidentRequest) {
  return apiFetch<{ incident: Incident; sharePath: string; creatorToken: string }>('/api/incidents', {
    method: 'POST',
    body,
  });
}

export function fetchIncident(id: string) {
  return apiFetch<IncidentDetailResponse>(`/api/incidents/${encodeURIComponent(id)}`);
}

export function fetchIncidentHistory(id: string) {
  return apiFetch<{ history: IncidentEvent[] }>(`/api/incidents/${encodeURIComponent(id)}/history`);
}

export function joinIncident(id: string, body: JoinIncidentRequest) {
  return apiFetch<{ participant: Participant; incident: Incident }>(`/api/incidents/${encodeURIComponent(id)}/join`, {
    method: 'POST',
    body,
  });
}

export function leaveIncident(id: string, body: LeaveIncidentRequest) {
  return apiFetch<{ participant: Participant }>(`/api/incidents/${encodeURIComponent(id)}/leave`, {
    method: 'POST',
    body,
  });
}

export function closeIncident(id: string, body: CloseIncidentRequest) {
  return apiFetch<{ incident: Incident }>(`/api/incidents/${encodeURIComponent(id)}/close`, {
    method: 'POST',
    body,
  });
}

export function reopenIncident(id: string, body: ReopenIncidentRequest) {
  return apiFetch<{ incident: Incident }>(`/api/incidents/${encodeURIComponent(id)}/reopen`, {
    method: 'POST',
    body,
  });
}

export function postIncidentMessage(id: string, body: CreateIncidentMessageRequest) {
  return apiFetch<{ message: IncidentMessage }>(`/api/incidents/${encodeURIComponent(id)}/messages`, {
    method: 'POST',
    body,
  });
}

export function createAnnotation(id: string, body: CreateMapAnnotationRequest) {
  return apiFetch<{ annotation: MapAnnotation }>(`/api/incidents/${encodeURIComponent(id)}/annotations`, {
    method: 'POST',
    body,
  });
}

export function deleteAnnotation(id: string, annotationId: string, body: DeleteMapAnnotationRequest) {
  return apiFetch<{ deleted: boolean; annotationId: string }>(
    `/api/incidents/${encodeURIComponent(id)}/annotations/${encodeURIComponent(annotationId)}`,
    {
      method: 'DELETE',
      body,
    },
  );
}
