import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const BUG_API_URL = 'http://127.0.0.1:4000/api/control/bug';
const HEALTH_URL = 'http://127.0.0.1:4000/api/health';
const QA_SECRET = process.env.BUG_INJECTION_SECRET ?? 'qa-bug-secret';
const REQUEST_TIMEOUT_MS = 5000;

const EXPECTED_DETECTION_MAP = {
  'participant-broadcast-drop': ['e2e/incident-join.spec.ts', 'e2e/incident-participant-lifecycle.spec.ts'],
  'auth-bypass-close': ['e2e/incident-lifecycle.spec.ts'],
  'message-broadcast-drop': ['e2e/incident-messaging.spec.ts'],
  'telemetry-always-live': ['e2e/incident-telemetry-freshness.spec.ts'],
  'duplicate-participant-rejoin': ['e2e/incident-participant-lifecycle.spec.ts'],
};

async function bugApi(method, body) {
  const headers = { 'x-qa-secret': QA_SECRET };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(BUG_API_URL, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new Error(`Bug API ${method} failed (HTTP ${res.status}): ${json?.error ?? 'unavailable'}`);
  }
  return json;
}

function runBlindQaRunner() {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [resolve('scripts/run-autonomous-qa.mjs')], {
      stdio: 'inherit',
      env: { ...process.env },
    });
    const onSignal = (sig) => child.kill(sig);
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    child.on('error', (err) => {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      rejectRun(err);
    });
    child.on('close', (code) => {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      resolveRun(code ?? 1);
    });
  });
}

function latestRunDir(beforeDirs) {
  const runsRoot = resolve('qa-reports', 'runs');
  const afterDirs = readdirSync(runsRoot).sort();
  const created = afterDirs.filter((d) => !beforeDirs.has(d));
  const picked = created.length > 0 ? created[created.length - 1] : afterDirs[afterDirs.length - 1];
  return picked ? join(runsRoot, picked) : null;
}

function classifyDetection(bugKind, resultsJson) {
  if (!resultsJson || !resultsJson.baseline) {
    return { classification: 'inconclusive', reason: 'Missing or malformed results.json from QA runner' };
  }
  const failed = resultsJson.baseline.failedTests ?? [];
  const infraFailure = failed.some(
    (f) => f.error && (f.error.includes('ECONNRESET') || f.error.includes('ERR_CONNECTION_RESET')),
  );
  if (infraFailure && failed.length === resultsJson.baseline.total) {
    return { classification: 'inconclusive', reason: 'All tests failed due to connection/infrastructure error' };
  }

  const expectedFiles = EXPECTED_DETECTION_MAP[bugKind] ?? [];
  const matched = failed.filter((f) => {
    const file = f.file.replace(/\\/g, '/');
    return expectedFiles.some((ef) => file.endsWith(ef) || ef.endsWith(file));
  });
  if (matched.length > 0) {
    return {
      classification: 'detected',
      reason: `Detected by ${matched.map((m) => m.file).join(', ')}`,
      matchedFailures: matched,
    };
  }
  if (failed.length > 0) {
    return {
      classification: 'inconclusive',
      reason: `Unrelated test(s) failed (${failed.map((f) => f.file).join(', ')}); expected ${expectedFiles.join(', ')}`,
      matchedFailures: failed,
    };
  }
  return { classification: 'not_detected', reason: 'All baseline tests passed despite active bug', matchedFailures: [] };
}

async function main() {
  const bugFlagIdx = process.argv.indexOf('--bug');
  const requestedBug = bugFlagIdx !== -1 ? process.argv[bugFlagIdx + 1] : null;
  const targets = requestedBug ? [requestedBug] : Object.keys(EXPECTED_DETECTION_MAP);

  // Fail closed if bug injection is disabled or secret is rejected
  const status = await bugApi('GET');
  if (!status.enabled) {
    throw new Error('Bug injection is not enabled on the backend');
  }
  if (status.activeBug !== null) {
    await bugApi('DELETE');
  }

  const evaluations = [];
  for (const bugKind of targets) {
    console.log(`\n[blind-eval] Activating bug: ${bugKind}`);
    const runsRoot = resolve('qa-reports', 'runs');
    mkdirSync(runsRoot, { recursive: true });
    const beforeDirs = new Set(readdirSync(runsRoot));

    let runDir = null;
    let runnerCode = 1;
    let resultsJson = null;

    try {
      await bugApi('POST', { kind: bugKind });
      runnerCode = await runBlindQaRunner();
      runDir = latestRunDir(beforeDirs);
      if (runDir) {
        resultsJson = JSON.parse(readFileSync(join(runDir, 'results.json'), 'utf8'));
      }
    } finally {
      try {
        await bugApi('DELETE');
        const verify = await bugApi('GET');
        if (verify.activeBug !== null) {
          throw new Error(`Bug registry not empty after reset: ${verify.activeBug}`);
        }
      } catch (cleanupErr) {
        console.error(`[blind-eval] CRITICAL cleanup error: ${cleanupErr.message}`);
        process.exitCode = 1;
      }
    }

    const outcome = classifyDetection(bugKind, resultsJson);
    evaluations.push({
      bugKind,
      runnerExitCode: runnerCode,
      runDir,
      ...outcome,
    });
    console.log(`[blind-eval] ${bugKind} => ${outcome.classification.toUpperCase()} (${outcome.reason})`);
  }

  const evalId = new Date().toISOString().replace(/[:.]/g, '-');
  const evalDir = resolve('qa-reports', 'blind-evals');
  mkdirSync(evalDir, { recursive: true });
  const evalJsonPath = join(evalDir, `${evalId}.json`);
  const evalMdPath = join(evalDir, `${evalId}.md`);

  writeFileSync(evalJsonPath, JSON.stringify({ evalId, evaluations }, null, 2), 'utf8');
  const mdLines = [
    `# Blind Bug-Detection Evaluation (${evalId})`,
    '',
    '| Bug Kind | Classification | Reason | Evidence Run |',
    '|---|---|---|---|',
    ...evaluations.map(
      (e) => `| \`${e.bugKind}\` | **${e.classification}** | ${e.reason} | \`${e.runDir ?? 'N/A'}\` |`,
    ),
  ];
  writeFileSync(evalMdPath, `${mdLines.join('\n')}\n`, 'utf8');

  const healthRes = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  console.log(`[blind-eval] Final backend health HTTP ${healthRes.status}; report saved to ${evalMdPath}`);

  if (evaluations.some((e) => e.classification !== 'detected')) {
    process.exitCode = 1;
  }
}

main().catch(async (err) => {
  console.error(`[blind-eval] Failed: ${err instanceof Error ? err.message : String(err)}`);
  try {
    await bugApi('DELETE');
  } catch {
    // ignore if unreachable
  }
  process.exitCode = 1;
});
