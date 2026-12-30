import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Incident } from "@cockpit/protocol";
import type { IncidentDetailResponse } from "../api/incidents";
import { MemoryRouter, Route, Routes, Navigate } from "react-router-dom";

const { statusListeners, socketClientMock, apiMock } = vi.hoisted(() => {
  const statusListeners = new Set<
    (s: "disconnected" | "connecting" | "connected" | "reconnecting") => void
  >();
  const socketClientMock = {
    status: "connected" as
      | "disconnected"
      | "connecting"
      | "connected"
      | "reconnecting",
    connect: vi.fn(),
    disconnect: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    joinIncidentRoom: vi.fn(),
    leaveIncidentRoom: vi.fn(),
    onIncidentEvent: vi.fn(() => () => undefined),
    onStatus: vi.fn(
      (
        cb: (
          s: "disconnected" | "connecting" | "connected" | "reconnecting",
        ) => void,
      ) => {
        statusListeners.add(cb);
        return () => statusListeners.delete(cb);
      },
    ),
  };

  const apiMock = {
    fetchIncidents: vi.fn(),
    createIncident: vi.fn(),
    fetchIncident: vi.fn(),
    fetchIncidentHistory: vi.fn(),
    joinIncident: vi.fn(),
    leaveIncident: vi.fn(),
    closeIncident: vi.fn(),
    reopenIncident: vi.fn(),
    postIncidentMessage: vi.fn(),
    createAnnotation: vi.fn(),
    deleteAnnotation: vi.fn(),
  };

  return { statusListeners, socketClientMock, apiMock };
});

vi.mock("../socket/socket-client", () => ({
  socketClient: socketClientMock,
}));

vi.mock("../components/CesiumMap", () => ({
  CesiumMap: () => <div data-testid="mock-cesium-map">CesiumMap</div>,
}));

vi.mock("../api/incidents", () => apiMock);

vi.mock("../api/client", () => ({
  apiFetch: vi.fn().mockResolvedValue({ devices: [] }),
}));

import { IncidentsLobbyPage, creatorParticipantStorageKey, creatorTokenStorageKey, participantStorageKey } from './IncidentsLobbyPage';
import { IncidentPage } from './IncidentPage';
import { useIncidentStore } from '../store/incident.store';
import { useTelemetryStore } from '../store/telemetry.store';

const openIncident: Incident = {
  id: "inc-open",
  title: "North Dock Fire",
  description: "Smoke reported",
  severity: "high",
  status: "open",
  latitude: 37.77,
  longitude: -122.41,
  createdBy: "Alice",
  createdAt: 1000,
  closedAt: null,
};

const closedIncident: Incident = {
  ...openIncident,
  id: "inc-closed",
  title: "Resolved Spill",
  status: "closed",
  closedAt: 5000,
};

function makeDetail(
  incident: Incident,
  overrides: Partial<IncidentDetailResponse> = {},
): IncidentDetailResponse {
  return {
    incident,
    participants: [
      {
        id: "p-1",
        incidentId: incident.id,
        displayName: "Alice",
        joinedAt: 1000,
        leftAt: null,
        isActive: true,
      },
    ],
    messages: [],
    annotations: [],
    history: [],
    summary: {
      duration: 1000,
      totalParticipants: 1,
      activeParticipants: 1,
      messageCount: 0,
      observationCount: 0,
      annotationCount: 0,
      recentHighlights: [],
    },
    ...overrides,
  };
}

describe("Incident Response routing, lobby, and workspace", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    statusListeners.clear();
    useIncidentStore.getState().reset();
    useTelemetryStore.getState().reset();
    vi.clearAllMocks();
    socketClientMock.status = "connected";
    apiMock.fetchIncidents.mockResolvedValue({
      incidents: [openIncident, closedIncident],
    });
    apiMock.fetchIncidentHistory.mockResolvedValue({ history: [] });
  });

  afterEach(() => {
    cleanup();
  });

  it("redirects / to /incidents and renders open and closed incidents in the lobby", async () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<Navigate to="/incidents" replace />} />
          <Route path="/incidents" element={<IncidentsLobbyPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("North Dock Fire")).toBeInTheDocument();
      expect(screen.getByText("Resolved Spill")).toBeInTheDocument();
    });
  });

  it('creates an incident from the lobby, joins as creator, and preserves creator access', async () => {
    apiMock.createIncident.mockResolvedValue({
      incident: openIncident,
      sharePath: '/incidents/inc-open',
      creatorToken: 'secret-creator-token',
    });
    apiMock.joinIncident.mockResolvedValue({
      participant: {
        id: "p-1",
        incidentId: "inc-open",
        displayName: "Alice",
        joinedAt: 1000,
        leftAt: null,
        isActive: true,
      },
      incident: openIncident,
    });
    apiMock.fetchIncident.mockResolvedValue(makeDetail(openIncident));

    render(
      <MemoryRouter initialEntries={["/incidents"]}>
        <Routes>
          <Route path="/incidents" element={<IncidentsLobbyPage />} />
          <Route path="/incidents/:incidentId" element={<IncidentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() =>
      expect(screen.getByText("+ Create Incident")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText("+ Create Incident"));

    fireEvent.change(screen.getByPlaceholderText("e.g. North Warehouse Fire"), {
      target: { value: "North Dock Fire" },
    });
    fireEvent.change(screen.getByPlaceholderText("Your display name"), {
      target: { value: "Alice" },
    });
    fireEvent.click(screen.getByText("Create & Join Incident"));

    await waitFor(() => {
      expect(apiMock.createIncident).toHaveBeenCalledTimes(1);
      expect(apiMock.joinIncident).toHaveBeenCalledWith("inc-open", {
        displayName: "Alice",
      });
      expect(screen.getByText("Leave")).toBeInTheDocument();
      expect(screen.getByText('Close Incident')).toBeInTheDocument();
    });

    expect(localStorage.getItem(creatorTokenStorageKey('inc-open'))).toBe('secret-creator-token');
    expect(sessionStorage.getItem(participantStorageKey("inc-open"))).toContain(
      "p-1",
    );
  });

  it('preserves creator access when opening own share link in a new tab without creating a new participant', async () => {
    localStorage.setItem(creatorTokenStorageKey('inc-open'), 'secret-creator-token');
    localStorage.setItem(
      creatorParticipantStorageKey('inc-open'),
      JSON.stringify({ participantId: 'p-1', displayName: 'Alice' }),
    );
    apiMock.fetchIncident.mockResolvedValue(makeDetail(openIncident));

    render(
      <MemoryRouter initialEntries={['/incidents/inc-open']}>
        <Routes>
          <Route path="/incidents/:incidentId" element={<IncidentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Close Incident')).toBeInTheDocument();
      expect(screen.getByText('Leave')).toBeInTheDocument();
    });
    expect(apiMock.joinIncident).not.toHaveBeenCalled();
  });

  it('treats a second browser opening the share link as an ordinary participant without close controls', async () => {
    sessionStorage.setItem(
      participantStorageKey('inc-open'),
      JSON.stringify({ participantId: 'p-2', displayName: 'Alice' }),
    );
    apiMock.fetchIncident.mockResolvedValue(
      makeDetail(openIncident, {
        participants: [
          { id: 'p-1', incidentId: 'inc-open', displayName: 'Alice', joinedAt: 1000, leftAt: null, isActive: true },
          { id: 'p-2', incidentId: 'inc-open', displayName: 'Alice', joinedAt: 2000, leftAt: null, isActive: true },
        ],
      }),
    );

    render(
      <MemoryRouter initialEntries={['/incidents/inc-open']}>
        <Routes>
          <Route path="/incidents/:incidentId" element={<IncidentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Leave')).toBeInTheDocument();
    });
    expect(screen.queryByText('Close Incident')).not.toBeInTheDocument();
    expect(screen.queryByText('Reopen Incident')).not.toBeInTheDocument();
  });

  it("restores active participant from sessionStorage on refresh and reloads state on reconnect", async () => {
    sessionStorage.setItem(
      participantStorageKey("inc-open"),
      JSON.stringify({ participantId: "p-1", displayName: "Alice" }),
    );
    apiMock.fetchIncident.mockResolvedValue(makeDetail(openIncident));

    render(
      <MemoryRouter initialEntries={["/incidents/inc-open"]}>
        <Routes>
          <Route path="/incidents/:incidentId" element={<IncidentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("North Dock Fire")).toBeInTheDocument();
      expect(screen.getByText("Leave")).toBeInTheDocument();
      expect(socketClientMock.joinIncidentRoom).toHaveBeenCalledWith(
        "inc-open",
      );
    });

    // Simulate Socket.IO reconnecting -> connected recovery
    for (const cb of statusListeners) cb("reconnecting");
    for (const cb of statusListeners) cb("connected");

    await waitFor(() => {
      expect(apiMock.fetchIncident).toHaveBeenCalledTimes(2);
    });
  });

  it("renders closed incidents in read-only mode without join or posting controls", async () => {
    apiMock.fetchIncident.mockResolvedValue(makeDetail(closedIncident));

    render(
      <MemoryRouter initialEntries={["/incidents/inc-closed"]}>
        <Routes>
          <Route path="/incidents/:incidentId" element={<IncidentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByText(/This incident is closed \(read-only\)/i),
      ).toBeInTheDocument();
      expect(screen.queryByText("Join Incident")).not.toBeInTheDocument();
      expect(screen.getByPlaceholderText("Incident is closed")).toBeDisabled();
    });
  });

  it("allows creator to leave without closing and auto-reactivates existing participantId on return without asking for name", async () => {
    localStorage.setItem(creatorTokenStorageKey("inc-open"), "secret-creator-token");
    localStorage.setItem(
      creatorParticipantStorageKey("inc-open"),
      JSON.stringify({ participantId: "p-1", displayName: "Alice" }),
    );
    localStorage.setItem(
      participantStorageKey("inc-open"),
      JSON.stringify({ participantId: "p-1", displayName: "Alice" }),
    );

    apiMock.fetchIncident.mockResolvedValue(
      makeDetail(openIncident, {
        participants: [
          { id: "p-1", incidentId: "inc-open", displayName: "Alice", joinedAt: 1000, leftAt: 2000, isActive: false },
          { id: "p-2", incidentId: "inc-open", displayName: "Bob", joinedAt: 1500, leftAt: null, isActive: true },
        ],
      }),
    );
    apiMock.joinIncident.mockResolvedValue({
      participant: { id: "p-1", incidentId: "inc-open", displayName: "Alice", joinedAt: 1000, leftAt: null, isActive: true },
      incident: openIncident,
    });

    render(
      <MemoryRouter initialEntries={["/incidents/inc-open"]}>
        <Routes>
          <Route path="/incidents/:incidentId" element={<IncidentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(apiMock.joinIncident).toHaveBeenCalledWith("inc-open", {
        displayName: "Alice",
        participantId: "p-1",
      });
      expect(screen.getByText("Leave")).toBeInTheDocument();
      expect(screen.getByText("Close Incident")).toBeInTheDocument();
    });
    expect(screen.queryByPlaceholderText("Your display name")).not.toBeInTheDocument();
  });

  it("displays live drone freshness on initial load without refresh and keeps video independent from telemetry", async () => {
    const now = Date.now();
    socketClientMock.status = "connecting";
    useTelemetryStore.getState().setDevices([
      { id: "drone-1", type: "drone", name: "Drone 1" },
      { id: "drone-2", type: "drone", name: "Drone 2" },
    ]);
    useTelemetryStore.getState().applyPayload("drone-1", "heartbeat", {
      connected: true,
      system_time: now,
      device_heartbeat_timestamp: now,
    });
    // drone-2 has video playing, but no telemetry payload -> must be unavailable, not live
    useTelemetryStore.getState().applyPayload("drone-2", "video", {
      enabled: true,
      url: "http://localhost:8889/drone-2/whep",
    });

    apiMock.fetchIncident.mockResolvedValue(makeDetail(openIncident));

    render(
      <MemoryRouter initialEntries={["/incidents/inc-open"]}>
        <Routes>
          <Route path="/incidents/:incidentId" element={<IncidentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByTestId("device-row-drone-1")).toBeInTheDocument());

    // Simulate Socket.IO finishing connection after initial render
    socketClientMock.status = "connected";
    for (const cb of statusListeners) cb("connected");

    await waitFor(() => {
      expect(screen.getAllByText("live").length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("unavailable")).toBeInTheDocument();
    });
  });

  it("shows accurate late-joiner summary immediately after joining without manual refresh", async () => {
    apiMock.fetchIncident.mockResolvedValue(
      makeDetail(openIncident, {
        participants: [
          { id: "p-1", incidentId: "inc-open", displayName: "Alice", joinedAt: 1000, leftAt: null, isActive: true },
        ],
        messages: [
          {
            id: "m-1",
            incidentId: "inc-open",
            participantId: "p-1",
            authorName: "Alice",
            kind: "observation",
            body: "Smoke spotted",
            deviceId: "drone-1",
            createdAt: 1200,
          },
        ],
        history: [
          {
            id: "e-1",
            incidentId: "inc-open",
            actorName: "Alice",
            eventType: "observation_created",
            summary: "Alice logged an observation for drone-1",
            createdAt: 1200,
          },
        ],
      }),
    );

    apiMock.joinIncident.mockResolvedValue({
      participant: { id: "p-2", incidentId: "inc-open", displayName: "Bob", joinedAt: 2000, leftAt: null, isActive: true },
      incident: openIncident,
    });

    render(
      <MemoryRouter initialEntries={["/incidents/inc-open"]}>
        <Routes>
          <Route path="/incidents/:incidentId" element={<IncidentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByPlaceholderText("Your display name")).toBeInTheDocument());
    fireEvent.change(screen.getByPlaceholderText("Your display name"), { target: { value: "Bob" } });
    fireEvent.click(screen.getByText("Join Incident"));

    await waitFor(() => expect(screen.getByText("Late-Joiner Summary")).toBeInTheDocument());
    fireEvent.click(screen.getByText("Late-Joiner Summary"));

    const dialog = screen.getByRole("dialog", { name: "Incident Summary" });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByText("1 active / 1 total")).toBeInTheDocument();
    expect(within(dialog).getByText("Alice logged an observation for drone-1")).toBeInTheDocument();
  });
});
