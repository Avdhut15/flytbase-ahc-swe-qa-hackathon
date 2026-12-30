export const ORG_ID = 'flytbase';

export type FlightStatus = 'standby' | 'taking_off' | 'in_flight' | 'landing';

export type DroneAttribute =
  | 'heartbeat'
  | 'global_position'
  | 'attitude'
  | 'battery'
  | 'flight_status'
  | 'alerts'
  | 'video';

export type DockAttribute = 'heartbeat' | 'dock';

export type TelemetryAttribute = DroneAttribute | DockAttribute;

export const DRONE_ATTRIBUTES: DroneAttribute[] = [
  'heartbeat',
  'global_position',
  'attitude',
  'battery',
  'flight_status',
  'alerts',
  'video',
];

export const DOCK_ATTRIBUTES: DockAttribute[] = ['heartbeat', 'dock'];

export function topic(orgId: string, deviceId: string, attribute: TelemetryAttribute): string {
  return `${orgId}/${deviceId}/telemetry/${attribute}`;
}

export interface ParsedTopic {
  orgId: string;
  deviceId: string;
  attribute: TelemetryAttribute;
}

export function parseTopic(t: string): ParsedTopic | null {
  const parts = t.split('/');
  if (parts.length !== 4 || parts[2] !== 'telemetry') return null;
  return { orgId: parts[0], deviceId: parts[1], attribute: parts[3] as TelemetryAttribute };
}

export interface HeartbeatPayload {
  connected: boolean;
  system_time: number;
  device_heartbeat_timestamp: number;
}

export interface GlobalPositionPayload {
  position: {
    latitude: number;
    longitude: number;
    height: number;
    elevation: number;
    gps_satellites: number;
  };
  speed: { horizontal: number; vertical: number };
  home_position: { latitude: number; longitude: number; distance: number };
  timestamp: number;
}

export interface AttitudePayload {
  roll: number;
  pitch: number;
  yaw: number;
}

export interface BatteryPayload {
  percent: number;
  voltage: number;
  temperature: number;
  remaining_flight_time: number;
}

export interface FlightStatusPayload {
  flight_status: FlightStatus;
  mode: 'auto' | 'manual';
  in_air: boolean;
  armed: boolean;
}

export interface AlertPayload {
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  timestamp: number;
}

export interface VideoPayload {
  enabled: boolean;
  url: string | null;
}

export type DockStatus = 'closed' | 'opening' | 'open' | 'closing';

export interface DockPayload {
  status: DockStatus;
  dock_location: { latitude: number; longitude: number; altitude: number };
  weather: {
    temperature: number;
    humidity: number;
    rainfall: number;
    wind: { speed: number; direction: number };
  };
}

export type CommandType = 'takeoff' | 'land';

export interface Command {
  deviceId: string;
  type: CommandType;
}

export interface CommandAck {
  ok: boolean;
  error?: string;
}

export interface SimControl {
  action: 'start' | 'stop' | 'reset';
  speed?: number;
}

export interface VideoControl {
  action: 'start' | 'stop';
  deviceId?: string;
}

export interface DeviceInfo {
  id: string;
  type: 'drone' | 'dock';
  name: string;
  dockId?: string;
  droneId?: string;
}

export interface DroneSnapshot {
  id: string;
  status: FlightStatus;
  latitude: number;
  longitude: number;
  height: number;
  heading: number;
  battery: number;
}

export interface SimSnapshot {
  running: boolean;
  speed: number;
  tick: number;
  drones: Record<string, DroneSnapshot>;
}

export const DEVICES_TOPIC = 'devices';

export interface AddDroneRequest {
  name?: string;
  latitude?: number;
  longitude?: number;
}

export interface PublishMessage {
  topic: string;
  payload: unknown;
}

export const CLIENT_EVENTS = {
  SUBSCRIBE: 'Subscribe',
  UNSUBSCRIBE: 'Unsubscribe',
  COMMAND: 'command',
} as const;

export const SIM_EVENTS = {
  PUBLISH: 'publish',
} as const;

export type FaultKind =
  | 'socket-kick'
  | 'socket-refuse'
  | 'socket-delay'
  | 'socket-drop'
  | 'sim-offline'
  | 'video-freeze'
  | 'video-stutter'
  | 'video-degrade'
  | 'video-flicker';

export const FAULT_KINDS: FaultKind[] = [
  'socket-kick',
  'socket-refuse',
  'socket-delay',
  'socket-drop',
  'sim-offline',
  'video-freeze',
  'video-stutter',
  'video-degrade',
  'video-flicker',
];

export interface FaultRequest {
  kind: FaultKind;
  /** Video faults only: one drone, or every drone when omitted. */
  deviceId?: string;
  /** How long the fault stays active. Omitted = until cleared (kick is instantaneous). */
  seconds?: number;
  /** socket-delay: milliseconds; socket-drop: percent 0..100; video-flicker: restart period in seconds. */
  value?: number;
}

export interface ActiveFault {
  kind: FaultKind;
  deviceId?: string;
  /** Epoch ms when it clears itself, or null when it stays until cleared. */
  until: number | null;
  value?: number;
}

export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';

export const INCIDENT_SEVERITIES: IncidentSeverity[] = ['low', 'medium', 'high', 'critical'];

export type IncidentStatus = 'open' | 'closed';

export interface Incident {
  id: string;
  title: string;
  description: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  latitude: number;
  longitude: number;
  createdBy: string;
  createdAt: number;
  closedAt: number | null;
}

export interface CreateIncidentRequest {
  title: string;
  description?: string;
  severity: IncidentSeverity;
  latitude: number;
  longitude: number;
  createdBy: string;
}

export interface Participant {
  id: string;
  incidentId: string;
  displayName: string;
  joinedAt: number;
  leftAt: number | null;
  isActive: boolean;
}

export interface JoinIncidentRequest {
  displayName: string;
  participantId?: string;
}

export interface LeaveIncidentRequest {
  participantId: string;
}

export interface CloseIncidentRequest {
  actorName: string;
  creatorToken?: string;
}

export interface ReopenIncidentRequest {
  actorName: string;
  creatorToken?: string;
}

export const INCIDENT_EVENTS = {
  JOIN_ROOM: 'incident:join_room',
  LEAVE_ROOM: 'incident:leave_room',
  PARTICIPANT_JOINED: 'incident:participant_joined',
  PARTICIPANT_LEFT: 'incident:participant_left',
  MESSAGE_CREATED: 'incident:message_created',
  ANNOTATION_CREATED: 'incident:annotation_created',
  ANNOTATION_DELETED: 'incident:annotation_deleted',
  CLOSED: 'incident:closed',
  REOPENED: 'incident:reopened',
} as const;

export function incidentRoom(incidentId: string): string {
  return `incident:${incidentId}`;
}

export interface IncidentRoomRequest {
  incidentId: string;
}

export interface IncidentRoomAck {
  ok: boolean;
  error?: string;
}

export interface IncidentParticipantJoinedPayload {
  incidentId: string;
  participant: Participant;
  event?: IncidentEvent;
}

export interface IncidentParticipantLeftPayload {
  incidentId: string;
  participant: Participant;
  event?: IncidentEvent;
}

export interface IncidentClosedPayload {
  incidentId: string;
  incident: Incident;
  event?: IncidentEvent;
}

export interface IncidentReopenedPayload {
  incidentId: string;
  incident: Incident;
  event?: IncidentEvent;
}

export type IncidentMessageKind = 'message' | 'observation';

export const INCIDENT_MESSAGE_KINDS: IncidentMessageKind[] = ['message', 'observation'];

export interface IncidentMessage {
  id: string;
  incidentId: string;
  participantId: string | null;
  authorName: string;
  kind: IncidentMessageKind;
  body: string;
  deviceId?: string;
  createdAt: number;
}

export interface CreateIncidentMessageRequest {
  participantId: string;
  kind: IncidentMessageKind;
  body: string;
  deviceId?: string;
}

export interface IncidentMessageCreatedPayload {
  incidentId: string;
  message: IncidentMessage;
  event?: IncidentEvent;
}

export type MapAnnotationKind = 'marker' | 'zone';

export const MAP_ANNOTATION_KINDS: MapAnnotationKind[] = ['marker', 'zone'];

export interface MapAnnotation {
  id: string;
  incidentId: string;
  authorName: string;
  label: string;
  kind: MapAnnotationKind;
  latitude: number;
  longitude: number;
  radiusMeters?: number;
  createdAt: number;
}

export interface CreateMapAnnotationRequest {
  participantId: string;
  label: string;
  kind: MapAnnotationKind;
  latitude: number;
  longitude: number;
  radiusMeters?: number;
}

export interface DeleteMapAnnotationRequest {
  participantId: string;
}

export interface IncidentAnnotationCreatedPayload {
  incidentId: string;
  annotation: MapAnnotation;
  event?: IncidentEvent;
}

export interface IncidentAnnotationDeletedPayload {
  incidentId: string;
  annotationId: string;
  event?: IncidentEvent;
}

export type IncidentEventType =
  | 'incident_created'
  | 'participant_joined'
  | 'participant_left'
  | 'message_created'
  | 'observation_created'
  | 'annotation_created'
  | 'annotation_deleted'
  | 'incident_closed'
  | 'incident_reopened';

export interface IncidentEvent {
  id: string;
  incidentId: string;
  actorName: string;
  eventType: IncidentEventType;
  summary: string;
  metadata?: Record<string, unknown>;
  createdAt: number;
}

export interface IncidentSummary {
  duration: number;
  totalParticipants: number;
  activeParticipants: number;
  messageCount: number;
  observationCount: number;
  annotationCount: number;
  recentHighlights: IncidentEvent[];
}
