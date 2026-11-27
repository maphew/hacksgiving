#!/usr/bin/env node
/**
 * Local entrypoint for Seeps Boggin: runs the real `seeps-local` Swamp workflow
 * against a local git repository that has Beads initialized (.beads/).
 */
import { execFile, spawn } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEFAULT_PROMPT = 'Compost this repo. Grow something we can breakfast on in the morning.';
export const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function acquireWorkspaceLock(swampRoot) {
  const lockPath = join(swampRoot, '.seeps-local.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lockPath, 'wx');
      writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
      closeSync(fd);
      return () => {
        try { unlinkSync(lockPath); } catch { /* already released */ }
      };
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      try {
        const raw = JSON.parse(readFileSync(lockPath, 'utf8'));
        if (raw?.pid && !isProcessAlive(Number(raw.pid))) {
          try { unlinkSync(lockPath); } catch { /* raced */ }
          continue;
        }
      } catch {
        // Corrupt or unreadable lock file; treat as active unless stale.
      }
      throw new Error('Another local Seeps run owns this workspace; wait for it to finish and try again.');
    }
  }
  throw new Error('Could not acquire the local Seeps workspace lock.');
}

export async function preflightLocalRepo(rawRepoPath, { exec = execFileAsync } = {}) {
  const trimmed = String(rawRepoPath ?? '').trim();
  if (!trimmed) {
    throw new Error('Provide a path to a local git repository.');
  }
  const candidate = resolve(trimmed);
  let realCandidate;
  try {
    realCandidate = realpathSync(candidate);
  } catch {
    throw new Error(`Repository path does not exist: ${candidate}`);
  }
  if (!statSync(realCandidate).isDirectory()) {
    throw new Error(`Repository path is not a directory: ${realCandidate}`);
  }

  let repoRoot;
  try {
    const { stdout } = await exec('git', ['-C', realCandidate, 'rev-parse', '--show-toplevel'], {
      timeout: 15_000,
      windowsHide: true,
    });
    repoRoot = realpathSync(stdout.trim());
  } catch {
    throw new Error(`Not a git repository: ${realCandidate}`);
  }

  const beadsDir = join(repoRoot, '.beads');
  if (!existsSync(beadsDir) || !statSync(beadsDir).isDirectory()) {
    throw new Error(
      `Target repository does not have Beads initialized (.beads/ not found in ${repoRoot}). Run "bd init" inside that repo first.`,
    );
  }

  return { repoRoot };
}

function parseJsonOutput(text, label) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) throw new Error(`${label} produced empty output.`);
  try {
    return JSON.parse(trimmed);
  } catch {
    // Some CLI invocations print a warning before the JSON object/array; recover the JSON payload.
    const objStart = trimmed.indexOf('{');
    const arrStart = trimmed.indexOf('[');
    const starts = [objStart, arrStart].filter((i) => i >= 0);
    if (starts.length > 0) {
      const start = Math.min(...starts);
      try {
        return JSON.parse(trimmed.slice(start));
      } catch {
        // Fall through to descriptive error.
      }
    }
    throw new Error(`Could not parse JSON from ${label}: ${trimmed.slice(0, 300)}`);
  }
}

export async function checkLocalPrerequisites({
  swampRoot = REPO_ROOT,
  swampCommand = 'swamp',
  exec = execFileAsync,
} = {}) {
  const probe = async (cmd, args) => {
    try {
      const { stdout } = await exec(cmd, args, { cwd: swampRoot, timeout: 10_000, windowsHide: true });
      return { ok: true, output: stdout.trim() };
    } catch (err) {
      return { ok: false, output: (err?.stderr || err?.message || '').toString().trim() };
    }
  };

  const [gitRes, bdRes, swampRes] = await Promise.all([
    probe('git', ['--version']),
    probe('bd', ['--version']),
    probe(swampCommand, ['--version']),
  ]);

  let swampAuth = { authenticated: false, username: null };
  if (swampRes.ok) {
    const whoami = await probe(swampCommand, ['auth', 'whoami', '--json']);
    if (whoami.ok) {
      try {
        const parsed = parseJsonOutput(whoami.output, 'swamp auth whoami');
        swampAuth = {
          authenticated: Boolean(parsed.authenticated),
          username: parsed.username || null,
        };
      } catch {
        swampAuth = { authenticated: false, username: null };
      }
    }
  }

  const missing = [];
  if (!gitRes.ok) missing.push('git');
  if (!bdRes.ok) missing.push('bd (Beads)');
  if (!swampRes.ok) missing.push('swamp');

  let message;
  const ready = missing.length === 0 && swampAuth.authenticated;
  if (missing.length > 0) {
    message = `Missing required CLI tool(s): ${missing.join(', ')}.`;
  } else if (!swampAuth.authenticated) {
    message = 'Swamp CLI is installed, but not signed in. Run "swamp auth login" first.';
  } else {
    message = `Ready: git, bd, and Swamp signed in${swampAuth.username ? ` as ${swampAuth.username}` : ''}.`;
  }

  return {
    ready,
    git: gitRes.ok,
    bd: bdRes.ok,
    swamp: swampRes.ok,
    swampAuth,
    message,
  };
}

function spawnSwamp({ swampCommand, args, cwd, stdinText, onStderrLine, signal, timeoutMs = 180_000 }) {
  return new Promise((resolvePromise, rejectPromise) => {
    if (signal?.aborted) {
      rejectPromise(Object.assign(new Error('Run cancelled.'), { code: 'ABORT_ERR' }));
      return;
    }

    const child = spawn(swampCommand, args, {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let stderrBuf = '';
    let settled = false;

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (err) rejectPromise(err);
      else resolvePromise(result);
    };

    const killChild = () => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    };

    const onAbort = () => {
      killChild();
      finish(Object.assign(new Error('Run cancelled.'), { code: 'ABORT_ERR' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      killChild();
      finish(new Error(`swamp ${args.slice(0, 2).join(' ')} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (onStderrLine) {
        stderrBuf += text;
        const lines = stderrBuf.split(/\r?\n/);
        stderrBuf = lines.pop() ?? '';
        for (const line of lines) onStderrLine(line);
      }
    });

    child.on('error', (err) => finish(err));
    child.on('close', (code) => {
      if (onStderrLine && stderrBuf) onStderrLine(stderrBuf);
      if (code !== 0) {
        let detail = (stderr || stdout).trim();
        try {
          const parsed = parseJsonOutput(stdout, 'swamp');
          const failedSteps = (parsed?.jobs || [])
            .flatMap((j) => j.steps || [])
            .filter((s) => s.status === 'failed')
            .map((s) => `${s.name}: ${s.error || s.errorMessage || 'failed'}`);
          if (failedSteps.length > 0) detail = failedSteps.join('; ');
        } catch { /* fall back to raw output */ }
        finish(new Error(`swamp ${args.slice(0, 2).join(' ')} failed (exit ${code}): ${detail.slice(0, 1200)}`));
        return;
      }
      finish(null, { stdout, stderr });
    });

    if (stdinText !== undefined) {
      child.stdin.end(stdinText, 'utf8');
    } else {
      child.stdin.end();
    }
  });
}

function extractFirstDataContent(queryOutput) {
  const items = Array.isArray(queryOutput)
    ? queryOutput
    : Array.isArray(queryOutput?.results)
      ? queryOutput.results
      : Array.isArray(queryOutput?.items)
        ? queryOutput.items
        : [];
  if (items.length === 0) return null;
  const first = items[0];
  return first?.content?.attributes ?? first?.attributes ?? first?.content ?? first;
}

export async function runLocalSeeps({
  repoPath,
  prompt = DEFAULT_PROMPT,
  questionTimeoutSeconds = 15,
  swampRoot = REPO_ROOT,
  swampCommand = 'swamp',
  onStage = () => {},
  signal,
  exec = execFileAsync,
} = {}) {
  const cleanPrompt = String(prompt ?? '').trim() || DEFAULT_PROMPT;
  if (cleanPrompt.length > 2000) {
    throw new Error('Prompt must be 2000 characters or fewer.');
  }
  const timeoutSec = Number(questionTimeoutSeconds);
  if (!Number.isInteger(timeoutSec) || timeoutSec < 1 || timeoutSec > 60) {
    throw new Error('questionTimeoutSeconds must be an integer between 1 and 60.');
  }

  const { repoRoot } = await preflightLocalRepo(repoPath, { exec });
  const release = acquireWorkspaceLock(swampRoot);

  try {
    onStage({ state: 'reading', message: `Validating workflow and scanning ${repoRoot}...` });

    await spawnSwamp({
      swampCommand,
      args: ['workflow', 'validate', 'seeps-local', '--json'],
      cwd: swampRoot,
      signal,
      timeoutMs: 60_000,
    });

    let emittedPlanting = false;
    let sawRememberedLog = false;
    const inputPayload = JSON.stringify({
      repoPath: repoRoot,
      prompt: cleanPrompt,
      questionTimeoutSeconds: timeoutSec,
    });

    const runResultRaw = await spawnSwamp({
      swampCommand,
      args: ['workflow', 'run', 'seeps-local', '--stdin', '--json', '--log'],
      cwd: swampRoot,
      stdinText: inputPayload,
      signal,
      timeoutMs: 180_000,
      onStderrLine: (line) => {
        if (!emittedPlanting && /Scanned local repo|plant-bead|ensureLocalCompost/i.test(line)) {
          emittedPlanting = true;
          onStage({ state: 'planting', message: 'Planting Bead in target repository...' });
        }
        if (/The bog remembers:/i.test(line)) {
          sawRememberedLog = true;
        }
      },
    });

    const runResult = parseJsonOutput(runResultRaw.stdout, 'swamp workflow run');
    if (runResult?.status && runResult.status !== 'succeeded') {
      throw new Error(`Workflow run ${runResult.id || ''} ended with status: ${runResult.status}`);
    }
    const runId = runResult.runId || runResult.id || runResult.workflowRunId || '';

    if (!emittedPlanting) {
      emittedPlanting = true;
      onStage({ state: 'planting', message: 'Recording Swamp evidence and Bead reference...' });
    }

    const scanExpr = runId
      ? `workflowRunId == "${runId}" && stepName == "read-and-decide" && name == "scan" && version >= 0`
      : 'model("seeps-local") && name == "scan"';
    const beadExpr = runId
      ? `workflowRunId == "${runId}" && stepName == "plant-bead" && version >= 0`
      : 'model("seeps-beads") && specName == "issue"';

    const [scanQueryRaw, beadQueryRaw, logsRaw] = await Promise.all([
      spawnSwamp({
        swampCommand,
        args: ['data', 'query', scanExpr, '--select', 'content', '--json'],
        cwd: swampRoot,
        signal,
        timeoutMs: 30_000,
      }),
      spawnSwamp({
        swampCommand,
        args: ['data', 'query', beadExpr, '--select', 'content', '--json'],
        cwd: swampRoot,
        signal,
        timeoutMs: 30_000,
      }),
      runId
        ? spawnSwamp({
            swampCommand,
            args: ['workflow', 'history', 'logs', runId, '--json'],
            cwd: swampRoot,
            signal,
            timeoutMs: 30_000,
          }).catch(() => ({ stdout: '' }))
        : Promise.resolve({ stdout: '' }),
    ]);

    const scan = extractFirstDataContent(parseJsonOutput(scanQueryRaw.stdout, 'swamp data query (scan)'));
    const bead = extractFirstDataContent(parseJsonOutput(beadQueryRaw.stdout, 'swamp data query (issue)'));
    if (!scan || !bead) {
      throw new Error('Workflow succeeded but Swamp data query did not return both scan and Bead records.');
    }

    const logsText = logsRaw.stdout || '';
    let reused = sawRememberedLog || logsText.includes('The bog remembers:');
    if (!reused && !logsText.includes('Planted Bead ')) {
      const createdMs = Date.parse(bead.createdAt || '');
      const observedMs = Date.parse(scan.observedAt || '');
      if (Number.isFinite(createdMs) && Number.isFinite(observedMs) && createdMs < observedMs - 1000) {
        reused = true;
      }
    }

    return {
      runId,
      reused,
      scan,
      bead: {
        id: bead.id,
        title: bead.title,
        status: bead.status,
        priority: bead.priority,
        labels: bead.labels || [],
        createdAt: bead.createdAt,
        externalRef: scan.task?.externalRef || null,
      },
    };
  } finally {
    release();
  }
}

export function recordQuestionAnswer(questionId, answerText, { swampRoot = REPO_ROOT } = {}) {
  const id = String(questionId ?? '').trim();
  if (!UUID_RE.test(id)) {
    throw new Error('QUESTION_ID must be a valid UUID.');
  }
  const answer = String(answerText ?? '');
  if (!answer.trim() || answer.length > 2000) {
    throw new Error('Answer must contain 1..2000 characters.');
  }
  const directory = join(swampRoot, '.seeps-answers');
  const questionFile = join(directory, `${id}.json`);
  if (!existsSync(questionFile)) {
    throw new Error(`No active question found for ID ${id}.`);
  }
  const question = JSON.parse(readFileSync(questionFile, 'utf8'));
  if (Date.now() >= question.deadline) {
    throw new Error('Question deadline expired; no answer recorded.');
  }
  mkdirSync(directory, { recursive: true });
  const target = join(directory, `${id}.txt`);
  const fd = openSync(target, 'wx');
  try {
    writeFileSync(fd, answer, 'utf8');
  } finally {
    closeSync(fd);
  }
  return 'Context recorded. This does not authorize a public write.';
}

function parseCliArgs(argv) {
  const opts = {
    help: false,
    json: false,
    prompt: DEFAULT_PROMPT,
    questionTimeout: 15,
    positionals: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--prompt' || arg === '-p') {
      if (i + 1 >= argv.length) throw new Error(`${arg} requires a value`);
      opts.prompt = argv[++i];
    } else if (arg === '--question-timeout') {
      if (i + 1 >= argv.length) throw new Error('--question-timeout requires an integer 1..60');
      opts.questionTimeout = Number(argv[++i]);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      opts.positionals.push(arg);
    }
  }
  return opts;
}

function printHelp() {
  console.log([
    'Usage:',
    '  node scripts/seeps-local.mjs <path-to-repo> [--prompt "..."] [--question-timeout 15] [--json]',
    '  node scripts/seeps-local.mjs answer <QUESTION_UUID> "<material description>"',
    '',
    'Runs the real Swamp `seeps-local` workflow against a local git repo that has',
    'Beads initialized (.beads/). Reads the repo read-only, records Swamp evidence,',
    'and plants at most one idempotent Bead in the target repo.',
  ].join('\n'));
}

function formatHumanSummary(result) {
  const { runId, reused, scan, bead } = result;
  const sig = scan.signals || {};
  const lines = [
    '',
    reused
      ? `The bog remembers: reused existing Bead ${bead.id} (${bead.status}).`
      : `Planted Bead ${bead.id} (${bead.status}) in ${scan.repoName}.`,
    '',
    `  Repository : ${scan.repoName} (${scan.branch} @ ${scan.headSha})`,
    `  Path       : ${scan.repoPath}`,
    `  Swamp run  : ${runId || '(recorded in Swamp)'}`,
    `  Category   : ${scan.category}`,
    `  Bead ID    : ${bead.id}`,
    `  Title      : ${bead.title}`,
    `  Replay ref : ${bead.externalRef}`,
    `  Signals    : ${sig.readmeStubs?.length ?? 0} README stub(s), ${sig.dirtyCount ?? 0} uncommitted, ${sig.stashCount ?? 0} stash(es), ${sig.unmergedBranchCount ?? 0} unmerged branch(es), ${sig.markerCount ?? 0} TODO/FIXME`,
    '',
    `Why: ${scan.rationale}`,
  ];
  if (scan.questionOutcome && scan.questionOutcome !== 'not-needed') {
    lines.push('');
    lines.push(`Question (${scan.questionOutcome}): ${scan.skippedAction}`);
  }
  lines.push('');
  lines.push(`Inspect in Beads : cd "${scan.repoPath}" && bd show ${bead.id}`);
  lines.push(`Inspect in Swamp : swamp workflow history get seeps-local --json`);
  lines.push(`Test replay      : node scripts/seeps-local.mjs "${scan.repoPath}"`);
  return lines.join('\n');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.help || opts.positionals.length === 0) {
      printHelp();
      process.exit(opts.help ? 0 : 1);
    }
    if (opts.positionals[0] === 'answer') {
      if (opts.positionals.length !== 3) {
        throw new Error('answer requires QUESTION_UUID and "material description"');
      }
      console.log(recordQuestionAnswer(opts.positionals[1], opts.positionals[2]));
      process.exit(0);
    }
    if (opts.positionals.length > 1) {
      throw new Error('Pass one repository path; quote any prompt using --prompt "..."');
    }

    const result = await runLocalSeeps({
      repoPath: opts.positionals[0],
      prompt: opts.prompt,
      questionTimeoutSeconds: opts.questionTimeout,
      onStage: opts.json ? () => {} : ({ message }) => console.error(`[seeps] ${message}`),
    });

    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatHumanSummary(result));
    }
  } catch (err) {
    console.error(`Seeps stopped: ${err.message}`);
    process.exit(1);
  }
}
