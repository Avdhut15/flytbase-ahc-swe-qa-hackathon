import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const FRONTEND_URL = 'http://127.0.0.1:4010/incidents';
const BACKEND_HEALTH_URL = 'http://127.0.0.1:4000/api/health';
const BACKEND_FAULT_URL = 'http://127.0.0.1:4000/api/control/fault';
const REQUEST_TIMEOUT_MS = 5000;
const PLAYWRIGHT_TIMEOUT_MS = 10 * 60 * 1000;
const RECOVERY_TIMEOUT_MS = 20_000;
const RECOVERY_POLL_MS = 500;

const FAULT_SCENARIOS = [
  {
    name: 'sim-offline',
    faultKind: 'sim-offline',
    spec: 'e2e/incident-telemetry-freshness.spec.ts',
    config: 'playwright.config.ts',
    expectedBehavior: 'Telemetry transitions from live to stale during sim-offline and recovers to live.',
  },
  {
    name: 'socket-kick',
    faultKind: 'socket-kick',
    spec: 'e2e-faults/fault-socket-kick.spec.ts',
    config: 'playwright.faults.config.ts',
    expectedBehavior: 'Clients recover Socket.IO connection, rejoin room, and receive subsequent messages.',
  },
  {
    name: 'socket-refuse',
    faultKind: 'socket-refuse',
    spec: 'e2e-faults/fault-socket-refuse.spec.ts',
    config: 'playwright.faults.config.ts',
    expectedBehavior: 'Clients display reconnecting during refusal window and recover after window ends.',
  },
  {
    name: 'video-freeze',
    faultKind: 'video-freeze',
    spec: 'e2e-faults/fault-video-freeze.spec.ts',
    config: 'playwright.faults.config.ts',
    expectedBehavior: 'Video tile detects stalled stream as reconnecting and recovers to live.',
  },
];

async function fetchJson(url, options = {}) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) {
    throw new Error(`${url} returned HTTP ${res.status}`);
  }
  return res.json();
}

async function ensureNoActiveFaults() {
  const faultState = await fetchJson(BACKEND_FAULT_URL);
  if (!Array.isArray(faultState.faults) || faultState.faults.length > 0) {
    throw new Error(`Active faults detected: ${JSON.stringify(faultState.faults)}`);
  }
  return faultState.faults;
}

async function clearAllFaults() {
  const data = await fetchJson(BACKEND_FAULT_URL, { method: 'DELETE' });
  if (!Array.isArray(data.faults) || data.faults.length > 0) {
    throw new Error(`Faults remained active after DELETE: ${JSON.stringify(data.faults)}`);
  }
}

async function waitForHealthy() {
  const deadline = Date.now() + RECOVERY_TIMEOUT_MS;
  let lastHealth = null;
  while (Date.now() < deadline) {
    try {
      const health = await fetchJson(BACKEND_HEALTH_URL);
      lastHealth = health;
      if (health.status === 'ok' && health.simulator === 'connected' && health.video === 'up') {
        return health;
      }
    } catch {
      // retry until deadline
    }
    await new Promise((r) => setTimeout(r, RECOVERY_POLL_MS));
  }
  throw new Error(`Backend failed to recover within ${RECOVERY_TIMEOUT_MS}ms: ${JSON.stringify(lastHealth)}`);
}

async function runPreflight() {
  const frontendRes = await fetch(FRONTEND_URL, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (frontendRes.status !== 200) {
    throw new Error(`Frontend pre-flight failed: ${FRONTEND_URL} returned HTTP ${frontendRes.status}`);
  }

  const health = await fetchJson(BACKEND_HEALTH_URL);
  if (health.status !== 'ok' || health.simulator !== 'connected' || health.video !== 'up') {
    throw new Error(`Backend health pre-flight failed: ${JSON.stringify(health)}`);
  }

  const faults = await ensureNoActiveFaults();
  return { frontendStatus: frontendRes.status, health, faults };
}

function runPlaywright(rawJsonPath, extraArgs = []) {
  return new Promise((resolveRun, rejectRun) => {
    const cliPath = resolve('node_modules/@playwright/test/cli.js');
    const args = [cliPath, 'test', '--reporter=html,list,json', ...extraArgs];
    const child = spawn(process.execPath, args, {
      stdio: 'inherit',
      env: {
        ...process.env,
        PLAYWRIGHT_JSON_OUTPUT_NAME: rawJsonPath,
      },
    });

    const timeoutId = setTimeout(() => {
      child.kill('SIGTERM');
      rejectRun(new Error(`Playwright timed out after ${PLAYWRIGHT_TIMEOUT_MS}ms`));
    }, PLAYWRIGHT_TIMEOUT_MS);

    const onSignal = (sig) => {
      child.kill(sig);
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);

    child.on('error', (err) => {
      clearTimeout(timeoutId);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      rejectRun(err);
    });

    child.on('close', (code, signal) => {
      clearTimeout(timeoutId);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      resolveRun({ code: code ?? 1, signal: signal ?? null, command: [process.execPath, ...args] });
    });
  });
}

function extractExpectedActual(message) {
  if (!message) return null;
  const expectedMatch = message.match(/Expected:\s*(.+)/i);
  const receivedMatch = message.match(/Received:\s*(.+)/i);
  if (!expectedMatch && !receivedMatch) return null;
  return {
    expected: expectedMatch ? expectedMatch[1].trim() : null,
    observed: receivedMatch ? receivedMatch[1].trim() : null,
  };
}

function collectTests(suite, prefix = []) {
  const collected = [];
  const nextPrefix = suite.title ? [...prefix, suite.title] : prefix;

  for (const spec of suite.specs ?? []) {
    const specTitle = [...nextPrefix, spec.title].filter(Boolean).join(' > ');
    for (const testEntry of spec.tests ?? []) {
      const results = testEntry.results ?? [];
      const lastResult = results[results.length - 1];
      const errors = results
        .flatMap((r) => [r.error?.message, ...(r.errors ?? []).map((e) => e.message)])
        .filter(Boolean);
      const attachments = results.flatMap((r) =>
        (r.attachments ?? [])
          .filter((a) => a.path)
          .map((a) => ({ name: a.name, contentType: a.contentType, path: a.path })),
      );
      const consoleErrors = results
        .flatMap((r) => (r.stderr ?? []).map((s) => (typeof s === 'string' ? s : s.text)))
        .filter(Boolean)
        .slice(0, 5);
      const errorMsg = errors[0] ?? lastResult?.error?.message ?? null;
      collected.push({
        title: specTitle,
        file: spec.file,
        line: spec.line,
        project: testEntry.projectName ?? 'chromium',
        status: testEntry.status,
        attempts: results.length,
        durationMs: results.reduce((sum, r) => sum + (r.duration ?? 0), 0),
        error: errorMsg,
        expectedVsObserved: extractExpectedActual(errorMsg),
        screenshots: attachments.filter((a) => a.contentType?.startsWith('image/')).map((a) => a.path),
        traces: attachments.filter((a) => a.name === 'trace' || a.path.endsWith('.zip')).map((a) => a.path),
        consoleErrors,
      });
    }
  }

  for (const child of suite.suites ?? []) {
    collected.push(...collectTests(child, nextPrefix));
  }
  return collected;
}

function analyzePlaywrightJson(rawJsonPath) {
  const raw = readFileSync(rawJsonPath, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.suites)) {
    throw new Error('Malformed Playwright JSON output: missing suites array');
  }

  const tests = parsed.suites.flatMap((s) => collectTests(s));
  if (tests.length === 0) {
    throw new Error('Malformed Playwright JSON output: 0 tests found');
  }

  const passed = tests.filter((t) => t.status === 'expected').length;
  const flaky = tests.filter((t) => t.status === 'flaky');
  const failed = tests.filter((t) => t.status === 'unexpected');
  const skipped = tests.filter((t) => t.status === 'skipped').length;
  const durationMs = parsed.stats?.duration ?? tests.reduce((sum, t) => sum + t.durationMs, 0);

  return {
    total: tests.length,
    passed,
    failed: failed.length,
    flaky: flaky.length,
    skipped,
    durationMs,
    failedTests: failed.map((t) => ({
      title: t.title,
      file: t.file,
      error: t.error,
      expectedVsObserved: t.expectedVsObserved,
      screenshots: t.screenshots,
      traces: t.traces,
      consoleErrors: t.consoleErrors,
    })),
    flakyTests: flaky.map((t) => ({ title: t.title, file: t.file, attempts: t.attempts, error: t.error })),
    tests,
  };
}

async function runFaultScenario(scenario, runDir) {
  await ensureNoActiveFaults();
  const rawJsonPath = join(runDir, `fault-${scenario.name}-raw.json`);
  let execResult = null;
  let scenarioSummary = null;
  let execError = null;
  let cleanupOk = false;
  let cleanupError = null;

  try {
    execResult = await runPlaywright(rawJsonPath, ['-c', scenario.config, scenario.spec]);
    scenarioSummary = analyzePlaywrightJson(rawJsonPath);
  } catch (err) {
    execError = err instanceof Error ? err.message : String(err);
  } finally {
    try {
      await clearAllFaults();
      await waitForHealthy();
      cleanupOk = true;
    } catch (err) {
      cleanupError = err instanceof Error ? err.message : String(err);
      cleanupOk = false;
    }
  }

  const status =
    execError || !scenarioSummary || scenarioSummary.failed > 0 || (execResult?.code ?? 1) !== 0
      ? 'failed'
      : scenarioSummary.flaky > 0
        ? 'flaky'
        : 'passed';

  return {
    name: scenario.name,
    faultKind: scenario.faultKind,
    spec: scenario.spec,
    expectedBehavior: scenario.expectedBehavior,
    actualOutcome:
      status === 'passed'
        ? 'Detected disruption and recovered cleanly'
        : status === 'flaky'
          ? 'Passed only after retry'
          : execError ?? scenarioSummary?.failedTests[0]?.error ?? 'Scenario failed',
    status,
    passed: scenarioSummary?.passed ?? 0,
    flaky: scenarioSummary?.flaky ?? 0,
    failed: scenarioSummary?.failed ?? 1,
    durationMs: scenarioSummary?.durationMs ?? 0,
    cleanupOk,
    cleanupError,
    rawJsonPath,
  };
}

function formatMarkdownReport({ runId, timestamp, mode, preflight, summary, faultResults, runDir }) {
  const faultsClean = faultResults.every((f) => f.status === 'passed' && f.cleanupOk);
  const cleanPass = summary.failed === 0 && summary.flaky === 0 && faultsClean;
  const lines = [
    `# Autonomous QA Report (${runId})`,
    '',
    `- **Mode**: ${mode}`,
    `- **Timestamp**: ${timestamp}`,
    `- **Overall Status**: ${cleanPass ? 'PASS' : 'FAIL'}`,
    `- **Baseline Duration**: ${(summary.durationMs / 1000).toFixed(2)}s`,
    '',
    '## Pre-Flight Checks',
    `- Frontend (\`${FRONTEND_URL}\`): HTTP ${preflight.frontendStatus}`,
    `- Backend Health (\`${BACKEND_HEALTH_URL}\`): \`${JSON.stringify(preflight.health)}\``,
    `- Active Faults (\`${BACKEND_FAULT_URL}\`): \`${JSON.stringify(preflight.faults)}\``,
    '',
    '## Baseline Test Summary',
    `| Metric | Count |`,
    `|---|---|`,
    `| Total | ${summary.total} |`,
    `| Passed (clean) | ${summary.passed} |`,
    `| Flaky (passed on retry) | ${summary.flaky} |`,
    `| Failed | ${summary.failed} |`,
    `| Skipped | ${summary.skipped} |`,
  ];

  if (faultResults.length > 0) {
    lines.push(
      '',
      '## Fault Resilience Scenarios',
      '| Scenario | Fault Kind | Status | Duration | Cleanup & Recovery | Outcome |',
      '|---|---|---|---|---|---|',
    );
    for (const f of faultResults) {
      const cleanup = f.cleanupOk ? 'OK' : `FAILED: ${f.cleanupError}`;
      lines.push(
        `| ${f.name} | \`${f.faultKind}\` | ${f.status} | ${(f.durationMs / 1000).toFixed(2)}s | ${cleanup} | ${f.actualOutcome} |`,
      );
    }
  }

  lines.push(
    '',
    '## Artifact Locations',
    `- Run Directory: \`${runDir}\``,
    `- Structured Results: \`${join(runDir, 'results.json')}\``,
    `- Run Metadata: \`${join(runDir, 'run-metadata.json')}\``,
    `- Playwright HTML Report: \`${resolve('playwright-report/index.html')}\``,
    `- Playwright Failure Artifacts: \`${resolve('test-results')}\``,
  );

  if (summary.failedTests.length > 0) {
    lines.push('', '## Baseline Failed Tests');
    for (const f of summary.failedTests) {
      lines.push(`- **${f.title}** (\`${f.file}\`): ${f.error ?? 'Unknown error'}`);
      if (f.expectedVsObserved) {
        lines.push(`  - Expected: ${f.expectedVsObserved.expected ?? 'N/A'} | Observed: ${f.expectedVsObserved.observed ?? 'N/A'}`);
      }
      if (f.screenshots?.length) {
        lines.push(`  - Screenshots: ${f.screenshots.map((p) => `\`${p}\``).join(', ')}`);
      }
      if (f.traces?.length) {
        lines.push(`  - Traces: ${f.traces.map((p) => `\`${p}\``).join(', ')}`);
      }
      if (f.consoleErrors?.length) {
        lines.push(`  - Console/Stderr: \`${f.consoleErrors[0].slice(0, 200)}\``);
      }
    }
  }

  if (summary.flakyTests.length > 0) {
    lines.push('', '## Baseline Flaky Tests');
    for (const f of summary.flakyTests) {
      lines.push(`- **${f.title}** (\`${f.file}\`, ${f.attempts} attempts): ${f.error ?? 'Passed on retry'}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

async function main() {
  const includeFaults = process.argv.includes('--include-faults');
  const mode = includeFaults ? 'baseline+faults' : 'baseline';
  const startedAt = new Date();
  const runId = startedAt.toISOString().replace(/[:.]/g, '-');
  const runDir = resolve('qa-reports', 'runs', runId);

  console.log(`[qa] Running pre-flight checks (mode=${mode})...`);
  const preflight = await runPreflight();
  console.log('[qa] Pre-flight passed.');

  mkdirSync(runDir, { recursive: true });
  const rawJsonPath = join(runDir, 'playwright-raw.json');

  const execResult = await runPlaywright(rawJsonPath);
  const summary = analyzePlaywrightJson(rawJsonPath);

  const faultResults = [];
  if (includeFaults) {
    for (const scenario of FAULT_SCENARIOS) {
      console.log(`[qa] Running fault scenario: ${scenario.name} (${scenario.spec})...`);
      const res = await runFaultScenario(scenario, runDir);
      faultResults.push(res);
      console.log(`[qa] Fault scenario ${scenario.name}: ${res.status} (cleanupOk=${res.cleanupOk})`);
    }
  }

  const resultsPath = join(runDir, 'results.json');
  const metadataPath = join(runDir, 'run-metadata.json');
  const reportPath = join(runDir, 'report.md');

  writeFileSync(resultsPath, JSON.stringify({ mode, baseline: summary, faultScenarios: faultResults }, null, 2), 'utf8');
  writeFileSync(
    metadataPath,
    JSON.stringify(
      {
        runId,
        mode,
        timestamp: startedAt.toISOString(),
        urls: { frontend: FRONTEND_URL, backendHealth: BACKEND_HEALTH_URL, backendFault: BACKEND_FAULT_URL },
        command: execResult.command.join(' '),
        playwrightExitCode: execResult.code,
        playwrightSignal: execResult.signal,
        durationMs: summary.durationMs,
      },
      null,
      2,
    ),
    'utf8',
  );
  writeFileSync(
    reportPath,
    formatMarkdownReport({
      runId,
      timestamp: startedAt.toISOString(),
      mode,
      preflight,
      summary,
      faultResults,
      runDir,
    }),
    'utf8',
  );

  console.log(`[qa] Report saved to ${runDir}`);
  console.log(
    `[qa] Baseline: total=${summary.total} passed=${summary.passed} flaky=${summary.flaky} failed=${summary.failed} skipped=${summary.skipped}`,
  );

  const anyFaultFailed = faultResults.some((f) => f.status !== 'passed' || !f.cleanupOk);
  if (execResult.code !== 0 || summary.failed > 0 || summary.flaky > 0 || anyFaultFailed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`[qa] Orchestrator failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
