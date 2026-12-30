import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import type { Command, CommandAck } from '@cockpit/protocol';
import { closeDatabase, initDatabase } from './db/database.js';
import { createIncidentRepository } from './incidents/repository.js';
import { incidentsRouter } from './incidents/router.js';
import { BUG_KINDS, BugRegistry } from './control/bugs.js';
import { controlRouter } from './control/router.js';
import { FaultController } from './control/faults.js';
import { SimClient } from './control/sim-client.js';
import { VideoController } from './control/video.js';
import { RetainedStore } from './socket/retained.js';
import { attachSocket } from './socket/server.js';

export interface AppOptions {
  simSharedSecret: string;
  simUrl: string;
  corsOrigin: string[];
  orgId: string;
  videoApiUrl: string;
  videoRtspInternal: string;
  videoWhepPublicUrl: string;
  videoSampleFiles: string[];
  dbPath?: string;
  enableBugInjection?: boolean;
  bugInjectionSecret?: string;
}

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function createApp(opts: AppOptions) {
  const app = express();
  const httpServer = createServer(app);
  const db = initDatabase(opts.dbPath ?? ':memory:');
  const bugs = new BugRegistry(Boolean(opts.enableBugInjection));
  const incidentRepo = createIncidentRepository(db, bugs);
  const retained = new RetainedStore();
  const sim = new SimClient(opts.simUrl);
  const startedAt = Date.now();
  let simConnected = false;
  let faults: FaultController | undefined;

  const hub = attachSocket(httpServer, {
    simSharedSecret: opts.simSharedSecret,
    corsOrigin: opts.corsOrigin,
    retained,
    onCommand: async (cmd: Command): Promise<CommandAck> => {
      try {
        return await sim.command(cmd);
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },
    onSimStatus: (connected) => {
      simConnected = connected;
    },
    faults: () => faults,
    canJoinIncident: (incidentId: string) => {
      const inc = incidentRepo.getById(incidentId);
      if (!inc) return { ok: false, error: 'incident not found' };
      if (inc.status === 'closed') return { ok: false, error: 'incident is closed' };
      return { ok: true };
    },
  });

  const video = new VideoController({
    apiUrl: opts.videoApiUrl,
    rtspInternal: opts.videoRtspInternal,
    whepPublicUrl: opts.videoWhepPublicUrl,
    sampleFiles: opts.videoSampleFiles,
    orgId: opts.orgId,
    publish: hub.publish,
  });

  faults = new FaultController({
    kickClients: hub.kickClients,
    kickSimulator: hub.kickSimulator,
    video,
    droneIds: async () => (await sim.devices()).filter((d) => d.type === 'drone').map((d) => d.id),
  });

  app.use(cors({ origin: opts.corsOrigin.includes('*') ? '*' : opts.corsOrigin }));
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.method !== 'GET') console.log(`[backend] ${req.method} ${req.path} from ${req.ip} ua=${(req.get('user-agent') ?? '').slice(0, 40)} ref=${req.get('referer') ?? '-'}`);
    next();
  });

  app.get('/api/health', async (_req, res) => {
    res.json({
      status: 'ok',
      simulator: simConnected ? 'connected' : 'disconnected',
      video: (await video.isUp()) ? 'up' : 'down',
      uptime: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/devices', async (_req, res) => {
    try {
      const devices = await sim.devices();
      res.json({ devices, orgId: opts.orgId });
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
    }
  });

  app.use('/api/control', controlRouter(sim, video, faults));
  if (bugs.enabled) {
    const expectedSecret = opts.bugInjectionSecret ?? 'qa-bug-secret';
    const checkBugAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const provided = req.get('x-qa-secret') ?? '';
      const a = Buffer.from(provided, 'utf8');
      const b = Buffer.from(expectedSecret, 'utf8');
      if (a.length === 0 || a.length !== b.length || !timingSafeEqual(a, b)) {
        return res.status(403).json({ error: 'forbidden' });
      }
      next();
    };
    app.get('/api/control/bug', checkBugAuth, (_req, res) => {
      res.json({ enabled: true, activeBug: bugs.getActive(), supported: BUG_KINDS });
    });
    app.post('/api/control/bug', checkBugAuth, (req, res) => {
      const kind = typeof (req.body as Record<string, unknown> | undefined)?.kind === 'string'
        ? ((req.body as Record<string, unknown>).kind as string)
        : '';
      try {
        const activeBug = bugs.activate(kind);
        return res.json({ activeBug });
      } catch (e) {
        return res.status(400).json({ error: (e as Error).message });
      }
    });
    app.delete('/api/control/bug', checkBugAuth, (_req, res) => {
      bugs.clear();
      res.json({ activeBug: null });
    });
  }

  const bugHeartbeatTimer = setInterval(() => {
    if (!bugs.isActive('telemetry-always-live') || simConnected) return;
    const now = Date.now();
    for (const topic of retained.keys()) {
      if (topic.endsWith('/heartbeat')) {
        hub.io.of('/').to(topic).emit(topic, {
          connected: true,
          system_time: now,
          device_heartbeat_timestamp: now,
        });
      }
    }
  }, 1000);
  httpServer.on('close', () => {
    clearInterval(bugHeartbeatTimer);
    closeDatabase(db);
  });

  app.use('/api/incidents', incidentsRouter(incidentRepo, hub.emitToRoom, bugs));

  app.get('/dashboard', (_req, res) => res.sendFile(join(publicDir, 'dashboard.html')));
  app.use('/dashboard', express.static(publicDir));
  app.get('/', (_req, res) => res.redirect('/dashboard'));

  return { app, httpServer, io: hub.io, publish: hub.publish, sim, video, retained, faults, db, bugs };
}
