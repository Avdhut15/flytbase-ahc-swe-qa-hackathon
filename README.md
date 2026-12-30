# FlytBase Live Incident Response & Autonomous QA Platform

A collaborative drone incident response workspace paired with an autonomous Playwright end-to-end testing, environmental fault-resilience, and blind bug-detection evaluation system.

Operators can create incidents, share a join link for multi-user coordination, exchange real-time messages and drone-linked observations, annotate a shared 3D Cesium map, monitor live drone telemetry freshness and WebRTC video streams, and review an auditable incident timeline. Alongside the application, an autonomous QA harness verifies multi-browser behaviour, infrastructure fault recovery, and regression detection without mocking core APIs or Socket.IO.

---

## Project Context & Attribution

> This project was developed as part of a FlytBase Software Engineering hiring assignment. The initial starter repository and application structure were provided by FlytBase. This repository contains my extensions and implementation built on top of that starter.

- **Original starter repository:** [FlytBaseAILabs/flytbase-ahc-swe-qa-hackathon](https://github.com/FlytBaseAILabs/flytbase-ahc-swe-qa-hackathon)
- **Note:** This repository reflects local development and testing work and has not been officially submitted to or evaluated by FlytBase.

---

## Features Implemented

- **Incident creation and lifecycle management:** Create incidents with title, description, severity (`low`, `medium`, `high`, `critical`), coordinates, and creator name; list open and closed incidents in the lobby (`/incidents`).
- **Join/leave and participant synchronization:** Join incidents via shareable `/incidents/:incidentId` links using `sessionStorage`-scoped participant identity; leaving marks participants inactive while preserving history, and rejoining reactivates existing records without creating duplicates.
- **Creator-only close and reopen permissions:** Incident creation issues a high-entropy creator capability token whose SHA-256 hash is stored in SQLite. Share links omit this token so only the verified creator can close or reopen an incident (enforced on the backend with HTTP `403` for non-creators).
- **Real-time messaging and observations:** Chronological incident feed distinguishing plain messages from drone-linked observations (`deviceId`), persisted in SQLite and synchronized via Socket.IO rooms.
- **Shared map annotations:** Collaborative `marker` and `zone` (with radius) annotations rendered on the Cesium 3D map alongside incident origin, drone models, and dock billboards.
- **Incident history and late-joiner summaries:** Audit timeline (`incident_events`) and summary modal showing duration, active/total participant counts, message/observation/annotation counts, and recent highlights for late joiners.
- **Drone telemetry and freshness indicators:** Real-time telemetry panel and device list computing `Live`, `Delayed`, `Stale`, `Disconnected`, and `Unavailable` states from payload timestamps without treating retained payloads as live.
- **Video stream viewing and controls:** Floating WebRTC (WHEP) FPV video overlay with drone switching, minimize/restore, and local close controls that leave underlying streams and other participants unaffected.
- **Reconnection and recovery behaviour:** Automatic Socket.IO room rejoin and full incident-state reconciliation on reconnect, keeping rooms subscribed across `open`/`closed` transitions while mounted.
- **Responsive incident workspace:** Three-column desktop layout (devices/telemetry, Cesium map + video, participants/feed/history) with mobile/tablet panel tabs and read-only enforcement for closed incidents.

---

## Autonomous QA Testing System

The QA suite tests the running Docker stack using real Chromium browser contexts (including two-browser collaboration tests) without mocking backend REST APIs or Socket.IO:

- **Baseline E2E execution (`npm run qa:baseline`):** Runs pre-flight health and active-fault checks, executes all 12 baseline specs in `e2e/` sequentially (`workers: 1`), and writes structured JSON, Markdown, failure screenshots, and first-retry traces under `qa-reports/runs/`. Retried passes are flagged as `flaky` rather than clean passes.
- **Environmental fault injection (`npm run qa:faults`):** Runs the 12 baseline specs followed by 4 sequential fault-resilience scenarios (`sim-offline`, `socket-kick`, `socket-refuse`, `video-freeze`) using `FaultController` (`/api/control/fault`). Tests verify that the UI detects the disruption and recovers cleanly, with `finally` cleanup and backend health polling between scenarios.
- **Controlled application bug injection (`BugRegistry`):** Disabled by default (`ENABLE_BUG_INJECTION=false`). When explicitly enabled on the backend and authenticated via the `x-qa-secret` header (`timingSafeEqual`), `/api/control/bug` allows activating one isolated regression at a time:
  1. `participant-broadcast-drop` — persists participant join/leave in SQLite but suppresses the Socket.IO room broadcast.
  2. `auth-bypass-close` — bypasses creator token verification on incident close.
  3. `message-broadcast-drop` — persists messages in SQLite but suppresses the real-time room broadcast.
  4. `telemetry-always-live` — emits fresh heartbeat timestamps while the simulator is disconnected, masking stale telemetry.
  5. `duplicate-participant-rejoin` — inserts a duplicate active participant record on rejoin instead of reactivating the existing one.
- **Blind evaluation (`npm run qa:blind`):** `scripts/run-blind-eval.mjs` activates one bug at a time and spawns `scripts/run-autonomous-qa.mjs` without passing the active bug's identity. Afterward, it matches failed spec paths in `results.json` against `EXPECTED_DETECTION_MAP`: a non-zero exit alone is not counted as detection (`detected` requires the mapped behavioural spec to fail; unrelated or connection failures are classified `inconclusive`; all-pass is `not_detected`). Every run cleans up via `finally` and signal handlers and verifies `activeBug: null`.
- **Scope note:** The QA system verifies the implemented behavioural contracts and the five regression classes above; it does not claim to detect arbitrary unspecified bugs.

---

## Architecture

```mermaid
flowchart LR
  FE["Frontend (:4010)<br/>React 18, Vite 5, Cesium, Zustand 5"] <-->|REST + Socket.IO| BE["Backend (:4000)<br/>Express 4, Socket.IO 4.8"]
  BE <-->|better-sqlite3| DB[("SQLite<br/>WAL + Foreign Keys")]
  SIM["Simulator<br/>Drone & Dock State Machines"] -->|"/sim namespace"| BE
  VID["MediaMTX (:8889 WHEP)"] -->|WebRTC Video| FE
  BE -->|Stream Control| VID
  EVAL["Blind Evaluator<br/>scripts/run-blind-eval.mjs"] -->|"POST/DELETE /api/control/bug"| BE
  EVAL -->|Spawns blindly| QA["Autonomous QA Runner<br/>scripts/run-autonomous-qa.mjs"]
  QA -->|Playwright Chromium| FE
```

| Directory | Responsibility |
|---|---|
| `protocol/` | Shared TypeScript types (`Incident`, `Participant`, `IncidentMessage`, `MapAnnotation`, `IncidentEvent`, `IncidentSummary`), Socket.IO event constants, and telemetry topic helpers. |
| `backend/` | Express REST API (`/api/incidents/*`, `/api/control/*`, `/api/health`), Socket.IO room fan-out (`incident:{id}`) and `/sim` namespace, SQLite persistence (`backend/src/db/`), `FaultController`, `BugRegistry`, and control dashboard (`backend/public/dashboard.html`). |
| `frontend/` | React 18 SPA with Lobby (`/incidents`), 3-column Workspace (`/incidents/:incidentId`), legacy Cockpit (`/cockpit`), Zustand telemetry/incident stores, Cesium 3D map, and WHEP video player. |
| `simulator/` | Deterministic seeded-RNG drone and dock state machines publishing telemetry over Socket.IO. |
| `e2e/` | 12 baseline Playwright specs covering creation, joining, messaging, annotations, late joining, lifecycle/auth, participant leave/rejoin, reconnection, telemetry freshness, video controls, isolation, and smoke checks. |
| `e2e-faults/` | Targeted Playwright specs for `socket-kick`, `socket-refuse`, and `video-freeze` fault-resilience scenarios. |
| `scripts/` | `run-autonomous-qa.mjs` (baseline/fault orchestrator), `run-blind-eval.mjs` (blind 5-bug evaluator), and `run-video-demo.mjs` (headed slow-motion demo runner). |

---

## Technology Stack

- **Frontend:** React 18, TypeScript, Vite 5, React Router 6, Zustand 5, Cesium, `socket.io-client`
- **Backend:** Node.js, TypeScript, Express 4, Socket.IO 4.8, `better-sqlite3` (SQLite)
- **Simulation & Video:** Node.js simulator, MediaMTX (RTSP / WebRTC WHEP)
- **Testing & QA:** Vitest, Testing Library, Supertest, Playwright (`@playwright/test` + Chromium)
- **Infrastructure:** Docker Compose

---

## Repository Structure

```text
flytbase-ahc-swe-qa-hackathon/
├── backend/                # Express API, Socket.IO hub, SQLite DB, fault & bug control
├── deliverables/           # Design document PDF (deliverables/design-document.pdf)
├── docs/                   # Starter reference documentation (docs/reference.md)
├── e2e/                    # 12 baseline Playwright E2E specs
├── e2e-faults/             # Environmental fault-resilience Playwright specs
├── frontend/               # React + Cesium + Zustand incident response UI
├── protocol/               # Shared TypeScript protocol package
├── scripts/                # Autonomous QA, blind evaluator, and video demo runners
├── simulator/              # Deterministic drone/dock telemetry simulator
├── video/                  # MediaMTX config and 4 bundled sample MP4 clips
├── docker-compose.yml
├── docker-compose.override.yml
├── playwright.config.ts
├── playwright.faults.config.ts
├── playwright.video-demo.config.ts
├── .env.example
└── package.json
```

---

## Prerequisites & Setup

- **Docker Desktop** (with `docker compose`)
- **Node.js 20+** and **npm** (for running unit tests, typechecks, Playwright, and QA scripts on the host)
- **Internet access** (for initial Docker image builds and Cesium map tiles)

### 1. Install Dependencies & Playwright Browser

```bash
npm install
npx playwright install chromium
```

### 2. Start the Application Stack

```bash
docker compose up -d --build
```

*(Or `docker compose watch` during active development.)*

To enable controlled bug injection on the backend for blind evaluation or video demos (disabled by default):

```bash
# Set your own secret in .env or export BUG_INJECTION_SECRET in your shell
ENABLE_BUG_INJECTION=true docker compose up -d backend
```

### 3. Run Unit, Typecheck, and QA Commands

```bash
npm run typecheck          # TypeScript checks across protocol, backend, simulator, frontend
npm test                   # Vitest unit/integration suites across all workspaces
npm run test:e2e           # Run the 12 Playwright E2E specs directly
npm run qa:baseline        # Pre-flight checks + 12-spec baseline with QA report generation
npm run qa:faults          # Baseline + 4 environmental fault-resilience scenarios
npm run qa:blind           # Blind 5-bug injection & detection evaluation
npm run qa:video-demo      # Headed slow-motion demo for message-broadcast-drop & auth-bypass-close
```

---

## Accessing the Application

| URL | Purpose |
|---|---|
| `http://127.0.0.1:4010/incidents` | **Incident Lobby** — browse open/closed incidents and create new ones |
| `http://127.0.0.1:4010/incidents/:id` | **Incident Workspace** — collaborative map, telemetry, video, participants, feed, and history |
| `http://127.0.0.1:4010/cockpit` | **Starter Cockpit** — single-operator drone cockpit view |
| `http://127.0.0.1:4000/dashboard` | **Control Panel** — simulator start/stop/reset, drone commands, and manual fault controls |
| `http://127.0.0.1:4000/api/health` | **Health Endpoint** — backend, simulator, and video service status |

*(Note: `127.0.0.1` is used by default for local host URLs to avoid IPv6 `::1` localhost resolution delays on Windows.)*

---

## Results (Development & Local Testing Runs)

The following results were recorded during local development and testing against the Docker Compose stack (not independently verified production results):

- **Baseline QA (`npm run qa:baseline`):** 12 passed, 0 failed, 0 flaky.
- **Environmental Fault Scenarios (`npm run qa:faults`):** All 4 scenarios (`sim-offline`, `socket-kick`, `socket-refuse`, `video-freeze`) passed with post-run cleanup verified.
- **Blind Bug Evaluation (`npm run qa:blind`):** All 5 injected bugs (`participant-broadcast-drop`, `auth-bypass-close`, `message-broadcast-drop`, `telemetry-always-live`, `duplicate-participant-rejoin`) classified as `detected`, exiting with code `0` and `activeBug: null` afterward.

---

## Design Decisions, Trade-offs & Limitations

- **SQLite (`better-sqlite3`) instead of an external database server:** Keeps setup self-contained with WAL mode and foreign keys, at the cost of single-node storage.
- **Capability tokens instead of full user accounts:** Creator close/reopen authorization uses a per-incident SHA-256 hashed token stored in SQLite rather than enterprise authentication or RBAC.
- **Sequential Playwright execution (`workers: 1`):** Prevents cross-test interference on the shared Docker simulator and MediaMTX streams, trading parallel speed for determinism.
- **Simulated hardware & known test gaps:** Drones, telemetry, and looping video clips are simulated; the E2E suite does not cover exhaustive accessibility, load/performance, multi-viewport responsive matrices, geospatial coordinate accuracy, or pixel-level frozen-frame video detection.

---

## Acknowledgements

Thanks to [FlytBase](https://github.com/FlytBaseAILabs/flytbase-ahc-swe-qa-hackathon) for providing the original starter repository, drone simulator, MediaMTX setup, and cockpit foundation.
