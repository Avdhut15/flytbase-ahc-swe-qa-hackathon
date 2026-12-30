import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const BUG_API_URL = 'http://127.0.0.1:4000/api/control/bug';
const FAULT_API_URL = 'http://127.0.0.1:4000/api/control/fault';
const HEALTH_URL = 'http://127.0.0.1:4000/api/health';
const FRONTEND_URL = 'http://127.0.0.1:4010/incidents';
const REQUEST_TIMEOUT_MS = 5000;
const PLAYWRIGHT_TIMEOUT_MS = 120_000;

const DEMOS = [
  {
    bugKind: 'message-broadcast-drop',
    spec: 'e2e/incident-messaging.spec.ts',
    description: 'Message is persisted in SQLite, but real-time Socket.IO broadcast to Browser B is dropped.',
    expectedAssertion: 'Browser B message feed visibility assertion (incident-feed-list / toBeVisible timeout)',
    matchesExpectedFailure: (errText) =>
      /incident-feed-list|toBeVisible/i.test(errText) && !/ECONNREFUSED|ERR_CONNECTION_REFUSED|ECONNRESET/i.test(errText),
  },
  {
    bugKind: 'auth-bypass-close',
    spec: 'e2e/incident-lifecycle.spec.ts',
    description: 'Creator token verification is bypassed, allowing a non-creator POST /close to succeed (200 instead of 403).',
    expectedAssertion: 'Non-creator close authorization check (Expected: 403, Received: 200)',
    matchesExpectedFailure: (errText) =>
      /403/.test(errText) && /200/.test(errText) && !/ECONNREFUSED|ERR_CONNECTION_REFUSED|ECONNRESET/i.test(errText),
  },
];

function readSecretFromDotEnv() {
  const envPath = resolve('.env');
  if (!existsSync(envPath)) return null;
  const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (key === 'BUG_INJECTION_SECRET') {
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      return val || null;
    }
  }
  return null;
}

function promptSecretHidden(promptText) {
  return new Promise((resolveSecret) => {
    if (!process.stdin.isTTY) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      rl.question(promptText, (ans) => {
        rl.close();
        resolveSecret(ans.trim());
      });
      return;
    }

    process.stdout.write(promptText);
    const wasRaw = process.stdin.isRaw;
    process.stdin.setRawMode(true);
    process.stdin.resume();

    let value = '';
    const onData = (buf) => {
      const ch = buf.toString('utf8');
      if (ch === '\r' || ch === '\n') {
        process.stdin.setRawMode(Boolean(wasRaw));
        process.stdin.pause();
        process.stdin.off('data', onData);
        process.stdout.write('\n');
        resolveSecret(value.trim());
      } else if (ch === '\u0003') {
        process.stdin.setRawMode(Boolean(wasRaw));
        process.stdout.write('\n');
        process.exit(130);
      } else if (ch === '\u007f' || ch === '\b') {
        if (value.length > 0) value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    process.stdin.on('data', onData);
  });
}

async function resolveSecret() {
  const fromEnv = process.env.BUG_INJECTION_SECRET?.trim();
  if (fromEnv) return fromEnv;
  const fromDotEnv = readSecretFromDotEnv();
  if (fromDotEnv) return fromDotEnv;
  const entered = await promptSecretHidden('Enter BUG_INJECTION_SECRET (input hidden): ');
  if (!entered) {
    throw new Error('BUG_INJECTION_SECRET is required');
  }
  return entered;
}

async function waitForEnter(message) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  await new Promise((resolvePrompt) => {
    rl.question(`\n${message} [Press Enter to continue] `, () => {
      rl.close();
      resolvePrompt();
    });
  });
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new Error(`${options.method ?? 'GET'} ${url} failed (HTTP ${res.status}): ${json?.error ?? 'unavailable'}`);
  }
  return json;
}

async function bugApi(secret, method, body) {
  const headers = { 'x-qa-secret': secret };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return fetchJson(BUG_API_URL, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function verifyEnvironment(secret) {
  const frontendRes = await fetch(FRONTEND_URL, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (frontendRes.status !== 200) {
    throw new Error(`Frontend check failed: ${FRONTEND_URL} returned HTTP ${frontendRes.status}`);
  }
  const health = await fetchJson(HEALTH_URL);
  if (health.status !== 'ok' || health.simulator !== 'connected' || health.video !== 'up') {
    throw new Error(`Backend health check failed: ${JSON.stringify(health)}`);
  }
  const faultState = await fetchJson(FAULT_API_URL);
  if (!Array.isArray(faultState.faults) || faultState.faults.length > 0) {
    throw new Error(`Active faults present: ${JSON.stringify(faultState.faults)}`);
  }
  const bugState = await bugApi(secret, 'GET');
  if (!bugState.enabled) {
    throw new Error('Bug injection is disabled on the backend (ENABLE_BUG_INJECTION must be true)');
  }
  return { health, faults: faultState.faults, bugState };
}

function runHeadedSpec(spec, jsonOutPath, onChildChange) {
  return new Promise((resolveRun, rejectRun) => {
    const cliPath = resolve('node_modules/@playwright/test/cli.js');
    const args = [
      cliPath,
      'test',
      spec,
      '--config=playwright.video-demo.config.ts',
      '--headed',
      '--retries=0',
      '--reporter=list,json',
    ];
    const child = spawn(process.execPath, args, {
      stdio: 'inherit',
      env: {
        ...process.env,
        PLAYWRIGHT_JSON_OUTPUT_NAME: jsonOutPath,
      },
    });
    onChildChange?.(child);

    const timeoutId = setTimeout(() => {
      child.kill('SIGTERM');
      rejectRun(new Error(`Playwright timed out after ${PLAYWRIGHT_TIMEOUT_MS}ms`));
    }, PLAYWRIGHT_TIMEOUT_MS);

    child.on('error', (err) => {
      clearTimeout(timeoutId);
      onChildChange?.(null);
      rejectRun(err);
    });
    child.on('close', (code) => {
      clearTimeout(timeoutId);
      onChildChange?.(null);
      resolveRun(code ?? 1);
    });
  });
}

function terminateChildAndWait(child, sig, timeoutMs = 3000) {
  if (!child || child.exitCode !== null || child.killed) {
    return Promise.resolve();
  }
  return new Promise((resolveStop) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off('close', finish);
      resolveStop();
    };
    const timer = setTimeout(() => {
      try {
        if (child.exitCode === null) child.kill('SIGKILL');
      } catch {
        // ignore if already exited
      }
      finish();
    }, timeoutMs);

    child.once('close', finish);
    try {
      child.kill(sig);
    } catch {
      finish();
    }
  });
}

function extractFailures(jsonPath) {
  if (!existsSync(jsonPath)) return [];
  const report = JSON.parse(readFileSync(jsonPath, 'utf8'));
  const failures = [];

  function walkSuites(suites) {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) {
        for (const test of spec.tests ?? []) {
          for (const result of test.results ?? []) {
            if (result.status !== 'passed' && result.status !== 'skipped') {
              const errMsg = (result.errors ?? [])
                .map((e) => e.message ?? e.stack ?? '')
                .join('\n')
                .trim();
              failures.push({
                title: spec.title,
                status: result.status,
                error: errMsg,
              });
            }
          }
        }
      }
      walkSuites(suite.suites);
    }
  }

  walkSuites(report.suites);
  return failures;
}

function stripAnsi(text) {
  return text.replace(/\u001b\[[0-9;]*m/g, '');
}

async function main() {
  const secret = await resolveSecret();

  let activeChildCleanupNeeded = false;
  let activeChild = null;
  let shuttingDown = false;
  const emergencyCleanup = async () => {
    if (!activeChildCleanupNeeded) return;
    try {
      await bugApi(secret, 'DELETE');
      activeChildCleanupNeeded = false;
    } catch {
      // best effort on signal
    }
  };
  const handleSignal = async (sig) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`\n[video-demo] Received ${sig}, stopping Playwright and cleaning up active bug...`);
    await Promise.all([
      terminateChildAndWait(activeChild, sig),
      emergencyCleanup(),
    ]);
    process.exit(130);
  };
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  try {
    console.log('[video-demo] Checking environment preconditions...');
    const initial = await verifyEnvironment(secret);
    if (initial.bugState.activeBug !== null) {
      await bugApi(secret, 'DELETE');
    }
    console.log('[video-demo] Environment healthy: frontend=200, simulator=connected, video=up, activeBug=null, faults=[]');

    const results = [];

    for (let i = 0; i < DEMOS.length; i += 1) {
      const demo = DEMOS[i];
      console.log(`\n============================================================`);
      console.log(`DEMO ${i + 1}/${DEMOS.length}: ${demo.bugKind}`);
      console.log(`Spec: ${demo.spec}`);
      console.log(`Behaviour: ${demo.description}`);
      console.log(`Expected failure: ${demo.expectedAssertion}`);
      console.log(`============================================================`);

      await waitForEnter(`Ready to activate "${demo.bugKind}" and launch headed Playwright.`);

      const jsonPath = join(tmpdir(), `video-demo-${demo.bugKind}-${Date.now()}.json`);
      let status = 'failed_unexpectedly';
      let detail = '';
      let cleanupOk = false;

      try {
        activeChildCleanupNeeded = true;
        const activated = await bugApi(secret, 'POST', { kind: demo.bugKind });
        console.log(`[video-demo] Activated bug: ${activated.activeBug}`);

        const exitCode = await runHeadedSpec(demo.spec, jsonPath, (c) => {
          activeChild = c;
        });
        const failures = extractFailures(jsonPath);
        const combinedErrors = stripAnsi(failures.map((f) => f.error).join('\n'));

        if (exitCode === 0 || failures.length === 0) {
          status = 'not_detected';
          detail = 'Test unexpectedly passed despite active bug.';
        } else if (demo.matchesExpectedFailure(combinedErrors)) {
          status = 'demonstrated';
          detail = `Intended behavioural assertion failed as expected (${failures[0].title}).`;
        } else {
          status = 'unrelated_failure';
          detail = `Test failed, but not from the intended assertion: ${combinedErrors.slice(0, 200)}`;
        }
      } finally {
        try {
          const cleared = await bugApi(secret, 'DELETE');
          cleanupOk = cleared.activeBug === null;
          activeChildCleanupNeeded = false;
          console.log(`[video-demo] Deactivated bug -> activeBug: ${cleared.activeBug}`);
        } catch (cleanupErr) {
          cleanupOk = false;
          console.error(`[video-demo] Cleanup failed: ${cleanupErr.message}`);
        }
        rmSync(jsonPath, { force: true });
      }

      let postDemoVerified = false;
      try {
        const postState = await verifyEnvironment(secret);
        postDemoVerified =
          postState.bugState.activeBug === null &&
          postState.faults.length === 0 &&
          postState.health.status === 'ok' &&
          postState.health.simulator === 'connected' &&
          postState.health.video === 'up';
        console.log(
          `[video-demo] Post-demo check: activeBug=${postState.bugState.activeBug}, faults=${JSON.stringify(postState.faults)}, health=${postState.health.status} (sim=${postState.health.simulator}, video=${postState.health.video})`,
        );
      } catch (verifyErr) {
        console.error(`[video-demo] Post-demo verification failed: ${verifyErr.message}`);
      }

      results.push({
        bugKind: demo.bugKind,
        spec: demo.spec,
        status,
        cleanupOk: cleanupOk && postDemoVerified,
        detail,
      });

      await waitForEnter(`Finished "${demo.bugKind}" (${status}). Capture terminal/artifacts now.`);
    }

    console.log('\n[video-demo] Running final environment verification...');
    const finalState = await verifyEnvironment(secret);
    const cleanFinal =
      finalState.bugState.activeBug === null &&
      finalState.faults.length === 0 &&
      finalState.health.status === 'ok' &&
      finalState.health.simulator === 'connected' &&
      finalState.health.video === 'up';

    console.log('\n==================== VIDEO DEMO SUMMARY ====================');
    for (const r of results) {
      console.log(`- Bug: ${r.bugKind}`);
      console.log(`  Test: ${r.spec}`);
      console.log(`  Result: ${r.status.toUpperCase()} | Cleanup: ${r.cleanupOk ? 'OK (activeBug: null)' : 'FAILED'}`);
      console.log(`  Detail: ${r.detail}`);
    }
    console.log(`Final state: activeBug=${finalState.bugState.activeBug}, faults=${JSON.stringify(finalState.faults)}, health=${JSON.stringify(finalState.health)}`);
    console.log('============================================================');

    const allOk =
      cleanFinal &&
      results.every((r) => r.status === 'demonstrated' && r.cleanupOk);
    process.exitCode = allOk ? 0 : 1;
  } finally {
    process.off('SIGINT', handleSignal);
    process.off('SIGTERM', handleSignal);
  }
}

main().catch((err) => {
  console.error(`[video-demo] Fatal error: ${err.message}`);
  process.exitCode = 1;
});
