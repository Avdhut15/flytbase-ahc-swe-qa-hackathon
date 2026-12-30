import { io, type Socket } from 'socket.io-client';
import { CLIENT_EVENTS, INCIDENT_EVENTS } from '@cockpit/protocol';
import type { IncidentRoomAck } from '@cockpit/protocol';

export type SocketStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

type Handler = (payload: unknown) => void;

const SERVER_KICK_RETRY_MS = 1000;
const REJECTED_RETRY_MS = 2000;

export class SocketClient {
  status: SocketStatus = 'disconnected';

  private socket: Socket | null = null;
  private handlers = new Map<string, Set<Handler>>();
  private eventHandlers = new Map<string, Set<Handler>>();
  private incidentRooms = new Map<string, number>();
  private statusListeners = new Set<(s: SocketStatus) => void>();

  connect(url: string, orgId: string): void {
    if (this.socket) this.disconnect();
    this.setStatus('connecting');
    const socket = io(url, {
      auth: { 'org-id': orgId },
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });
    this.socket = socket;

    socket.on('connect', () => {
      this.setStatus('connected');
      for (const topic of this.handlers.keys()) {
        socket.emit(CLIENT_EVENTS.SUBSCRIBE, { topic });
      }
      for (const incidentId of this.incidentRooms.keys()) {
        socket.emit(INCIDENT_EVENTS.JOIN_ROOM, { incidentId });
      }
    });

    socket.on('connect_error', () => {
      this.setStatus('reconnecting');
      // A middleware rejection (server refusing connections) leaves the socket inactive:
      // socket.io will not retry by itself, so we re-kick it after a pause.
      if (!socket.active) {
        setTimeout(() => {
          if (this.socket === socket && !socket.connected) socket.connect();
        }, REJECTED_RETRY_MS);
      }
    });

    socket.on('disconnect', (reason: string) => {
      if (reason === 'io client disconnect') {
        this.setStatus('disconnected');
        return;
      }
      this.setStatus('reconnecting');
      // socket.io does not auto-reconnect after a server-side disconnect; we do.
      if (reason === 'io server disconnect') {
        setTimeout(() => {
          if (this.socket === socket) socket.connect();
        }, SERVER_KICK_RETRY_MS);
      }
    });

    socket.io.on('reconnect_failed', () => this.setStatus('disconnected'));

    socket.onAny((event: string, payload: unknown) => {
      const set = this.handlers.get(event);
      if (set) {
        for (const h of set) h(payload);
      }
      const eventSet = this.eventHandlers.get(event);
      if (eventSet) {
        for (const h of eventSet) h(payload);
      }
    });
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.setStatus('disconnected');
  }

  onStatus(cb: (s: SocketStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  /** Ref-counted: Subscribe is sent on the first handler, Unsubscribe on the last. */
  subscribe(topic: string, handler: Handler): () => void {
    let set = this.handlers.get(topic);
    if (!set) {
      set = new Set();
      this.handlers.set(topic, set);
      if (this.socket?.connected) this.socket.emit(CLIENT_EVENTS.SUBSCRIBE, { topic });
    }
    set.add(handler);
    return () => {
      const current = this.handlers.get(topic);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlers.delete(topic);
        if (this.socket?.connected) this.socket.emit(CLIENT_EVENTS.UNSUBSCRIBE, { topic });
      }
    };
  }

  /** Ref-counted: joins the incident room on the first caller and re-joins on reconnect. */
  joinIncidentRoom(incidentId: string, ack?: (res: IncidentRoomAck) => void): void {
    const id = incidentId.trim();
    if (!id) {
      ack?.({ ok: false, error: 'invalid incidentId' });
      return;
    }
    const prev = this.incidentRooms.get(id) ?? 0;
    this.incidentRooms.set(id, prev + 1);
    if (prev === 0 && this.socket?.connected) {
      this.socket.emit(INCIDENT_EVENTS.JOIN_ROOM, { incidentId: id }, ack);
    } else if (prev > 0) {
      ack?.({ ok: true });
    }
  }

  /** Ref-counted: leaves the incident room when the last caller leaves. */
  leaveIncidentRoom(incidentId: string): void {
    const id = incidentId.trim();
    const prev = this.incidentRooms.get(id);
    if (!prev) return;
    if (prev <= 1) {
      this.incidentRooms.delete(id);
      if (this.socket?.connected) {
        this.socket.emit(INCIDENT_EVENTS.LEAVE_ROOM, { incidentId: id });
      }
    } else {
      this.incidentRooms.set(id, prev - 1);
    }
  }

  /** Registers a listener for an incident Socket.IO event without triggering telemetry Subscribe. */
  onIncidentEvent<T = unknown>(event: string, handler: (payload: T) => void): () => void {
    let set = this.eventHandlers.get(event);
    if (!set) {
      set = new Set();
      this.eventHandlers.set(event, set);
    }
    const wrapped = handler as Handler;
    set.add(wrapped);
    return () => {
      const current = this.eventHandlers.get(event);
      if (!current) return;
      current.delete(wrapped);
      if (current.size === 0) this.eventHandlers.delete(event);
    };
  }

  private setStatus(s: SocketStatus) {
    if (this.status === s) return;
    this.status = s;
    for (const l of this.statusListeners) l(s);
  }
}

export const socketClient = new SocketClient();
