import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { BugRegistry } from '../src/control/bugs.js';

describe('BugRegistry', () => {
  it('stays disabled by default and rejects activation when disabled', () => {
    const reg = new BugRegistry(false);
    expect(reg.enabled).toBe(false);
    expect(reg.getActive()).toBeNull();
    expect(reg.isActive('auth-bypass-close')).toBe(false);
    expect(() => reg.activate('auth-bypass-close')).toThrow('disabled');
  });

  it('allows only one active bug at a time, rejects unknown kinds, and clears cleanly', () => {
    const reg = new BugRegistry(true);
    expect(() => reg.activate('nonexistent-bug')).toThrow('unknown bug kind');

    reg.activate('auth-bypass-close');
    expect(reg.isActive('auth-bypass-close')).toBe(true);

    reg.activate('message-broadcast-drop');
    expect(reg.isActive('auth-bypass-close')).toBe(false);
    expect(reg.isActive('message-broadcast-drop')).toBe(true);

    reg.clear();
    expect(reg.getActive()).toBeNull();
    expect(reg.isActive('message-broadcast-drop')).toBe(false);
  });
});

describe('bug control API security', () => {
  let disabledApp: ReturnType<typeof createApp>;
  let enabledApp: ReturnType<typeof createApp>;

  beforeAll(async () => {
    disabledApp = createApp({
      simSharedSecret: 'sim-secret',
      simUrl: 'http://127.0.0.1:1',
      corsOrigin: ['*'],
      orgId: 'flytbase',
      videoApiUrl: 'http://127.0.0.1:1',
      videoRtspInternal: 'rtsp://localhost:8554',
      videoWhepPublicUrl: 'http://localhost:8889',
      videoSampleFiles: ['/samples/sample-1.mp4'],
    });
    enabledApp = createApp({
      simSharedSecret: 'sim-secret',
      simUrl: 'http://127.0.0.1:1',
      corsOrigin: ['*'],
      orgId: 'flytbase',
      videoApiUrl: 'http://127.0.0.1:1',
      videoRtspInternal: 'rtsp://localhost:8554',
      videoWhepPublicUrl: 'http://localhost:8889',
      videoSampleFiles: ['/samples/sample-1.mp4'],
      enableBugInjection: true,
      bugInjectionSecret: 'test-secret',
    });
    await Promise.all([
      new Promise<void>((r) => disabledApp.httpServer.listen(0, r)),
      new Promise<void>((r) => enabledApp.httpServer.listen(0, r)),
    ]);
  });

  afterAll(() => {
    disabledApp.io.close();
    disabledApp.httpServer.close();
    enabledApp.io.close();
    enabledApp.httpServer.close();
  });

  it('does not mount bug routes when disabled', async () => {
    const getRes = await request(disabledApp.app).get('/api/control/bug');
    expect(getRes.status).toBe(404);
    const postRes = await request(disabledApp.app).post('/api/control/bug').send({ kind: 'auth-bypass-close' });
    expect(postRes.status).toBe(404);
  });

  it('requires x-qa-secret when enabled, activates one bug, and resets cleanly', async () => {
    const unauth = await request(enabledApp.app).get('/api/control/bug');
    expect(unauth.status).toBe(403);

    const badSecret = await request(enabledApp.app)
      .post('/api/control/bug')
      .set('x-qa-secret', 'wrong')
      .send({ kind: 'auth-bypass-close' });
    expect(badSecret.status).toBe(403);

    const badKind = await request(enabledApp.app)
      .post('/api/control/bug')
      .set('x-qa-secret', 'test-secret')
      .send({ kind: 'fake-bug' });
    expect(badKind.status).toBe(400);

    const activate = await request(enabledApp.app)
      .post('/api/control/bug')
      .set('x-qa-secret', 'test-secret')
      .send({ kind: 'auth-bypass-close' });
    expect(activate.status).toBe(200);
    expect(activate.body.activeBug).toBe('auth-bypass-close');

    const clear = await request(enabledApp.app).delete('/api/control/bug').set('x-qa-secret', 'test-secret');
    expect(clear.status).toBe(200);
    expect(clear.body.activeBug).toBeNull();
  });
});
