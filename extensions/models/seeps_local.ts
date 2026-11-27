/** Read a local git repository deterministically and choose one bounded compost task. */
import { basename, join, resolve } from "node:path";
import { z } from "npm:zod@4.1.12";

export const LocalTaskSchema = z.object({
  repoPath: z.string().min(1),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(12000),
  externalRef: z.string().startsWith("seeps:local:"),
}).strict();

const MarkerSchema = z.object({
  file: z.string(),
  line: z.number().int().min(1),
  tag: z.enum(["STUB", "FIXME", "TODO", "XXX", "HACK"]),
  text: z.string(),
  heading: z.string().optional(),
}).strict();

const UnmergedBranchSchema = z.object({
  name: z.string(),
  committedAt: z.string(),
  subject: z.string(),
}).strict();

const SignalsSchema = z.object({
  dirtyCount: z.number().int().min(0),
  dirtySample: z.array(z.string()),
  stashCount: z.number().int().min(0),
  stashSample: z.array(z.string()),
  unmergedBranchCount: z.number().int().min(0),
  unmergedBranches: z.array(UnmergedBranchSchema),
  readmeFile: z.string().nullable(),
  readmeStubs: z.array(MarkerSchema),
  markerCount: z.number().int().min(0),
  sampleMarkers: z.array(MarkerSchema),
  scannedFiles: z.number().int().min(0),
  trackedFiles: z.number().int().min(0),
}).strict();

export const LocalScanSchema = z.object({
  repoPath: z.string().min(1),
  repoName: z.string().min(1),
  repoSlug: z.string().min(1),
  branch: z.string().min(1),
  headSha: z.string().min(1),
  lastCommitSubject: z.string(),
  lastCommitDate: z.string(),
  prompt: z.string(),
  observedAt: z.string(),
  category: z.enum([
    "readme-stub",
    "uncommitted-wip",
    "stash",
    "unmerged-branch",
    "marker",
    "missing-readme",
    "checkpoint",
  ]),
  signals: SignalsSchema,
  rationale: z.string(),
  task: LocalTaskSchema,
  question: z.string().nullable(),
  questionOutcome: z.enum(["not-needed", "answered", "timed-out"]),
  skippedAction: z.string().nullable(),
  answer: z.string().nullable(),
  questionId: z.string().nullable(),
}).strict();

const ArgsSchema = z.object({
  repoPath: z.string().min(1).max(1000),
  prompt: z.string().min(1).max(2000).default(
    "Compost this repo. Grow something we can breakfast on in the morning.",
  ),
  questionTimeoutSeconds: z.number().int().min(1).max(60).default(15),
}).strict();

export type Marker = z.infer<typeof MarkerSchema>;
export type UnmergedBranch = z.infer<typeof UnmergedBranchSchema>;
export type LocalSignals = z.infer<typeof SignalsSchema>;
export type RepoSnapshot = {
  repoPath: string;
  repoName: string;
  repoSlug: string;
  branch: string;
  headSha: string;
  lastCommitSubject: string;
  lastCommitDate: string;
  signals: LocalSignals;
};

const SKIP_PREFIXES = [".beads/", ".swamp/", "node_modules/", "dist/", "build/", "vendor/", ".git/"];
const SKIP_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg", ".pdf", ".wav", ".mp3", ".ogg",
  ".zip", ".tar", ".gz", ".tgz", ".7z", ".exe", ".dll", ".so", ".dylib", ".wasm", ".bin",
  ".lock", ".ttf", ".otf", ".woff", ".woff2", ".db", ".sqlite",
]);
const SKIP_BASENAMES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "deno.lock"]);
const MAX_SCAN_FILES = 200;
const MAX_FILE_BYTES = 200_000;

export function slugify(input: string, maxLen = 48): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen)
    .replace(/-+$/g, "");
  return cleaned || "item";
}

export function deriveRepoIdentity(repoRoot: string, originUrl: string | null): { repoName: string; repoSlug: string } {
  if (originUrl) {
    const trimmed = originUrl.trim().replace(/\.git$/i, "");
    const match = trimmed.match(/[:/]([^/:]+\/[^/:]+)$/);
    if (match) {
      const repoName = match[1];
      return { repoName, repoSlug: slugify(repoName, 64) };
    }
  }
  const folder = basename(repoRoot) || "repo";
  return { repoName: folder, repoSlug: slugify(folder, 64) };
}

export function findReadmeStubs(relPath: string, content: string): Marker[] {
  const results: Marker[] = [];
  const lines = content.split(/\r?\n/);
  let currentHeading: string | undefined;
  let inCodeFence = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    const headingMatch = trimmed.match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (headingMatch) {
      currentHeading = headingMatch[1].trim();
      continue;
    }
    if (/^[*_`~\s]*\.{2,3}\s*stub\s*\.{2,3}[*_`~\s]*$/i.test(trimmed) ||
      /^[*_`~\s]*(TODO|TBD)\b[:\s-]*(.*)$/i.test(trimmed)) {
      results.push({
        file: relPath,
        line: i + 1,
        tag: "STUB",
        text: trimmed.slice(0, 160),
        ...(currentHeading ? { heading: currentHeading.slice(0, 100) } : {}),
      });
    }
  }
  return results;
}

export function findCodeMarkers(relPath: string, content: string): Marker[] {
  const results: Marker[] = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^\s*(?:\/\/|#|<!--|\*|\/\*|--)\s*(FIXME|TODO|XXX|HACK)\b[:\s-]*(.*)$/);
    if (!match) continue;
    const tag = match[1] as "FIXME" | "TODO" | "XXX" | "HACK";
    const text = match[2].replace(/-->\s*$/, "").replace(/\*\/\s*$/, "").trim();
    if (!text) continue;
    results.push({
      file: relPath,
      line: i + 1,
      tag,
      text: text.slice(0, 160),
    });
    if (results.length >= 25) break;
  }
  return results;
}

function otherSignalSummary(signals: LocalSignals, chosen: string): string {
  const parts: string[] = [];
  if (chosen !== "readme-stub" && signals.readmeStubs.length > 0) parts.push(`${signals.readmeStubs.length} README stub(s)`);
  if (chosen !== "uncommitted-wip" && signals.dirtyCount > 0) parts.push(`${signals.dirtyCount} uncommitted change(s)`);
  if (chosen !== "stash" && signals.stashCount > 0) parts.push(`${signals.stashCount} stash(es)`);
  if (chosen !== "unmerged-branch" && signals.unmergedBranchCount > 0) parts.push(`${signals.unmergedBranchCount} unmerged branch(es)`);
  if (chosen !== "marker" && signals.markerCount > 0) parts.push(`${signals.markerCount} code marker(s)`);
  return parts.length > 0 ? `Other signals left in the muck: ${parts.join(", ")}.` : "No other loose-end signals were detected.";
}

function truncateTitle(title: string): string {
  return title.length <= 180 ? title : `${title.slice(0, 177)}...`;
}

/** Deterministic local policy, no LLM: pick one bounded loose end with provenance. */
export function chooseLocalTask(snapshot: RepoSnapshot): {
  category: z.infer<typeof LocalScanSchema>["category"];
  rationale: string;
  task: z.infer<typeof LocalTaskSchema>;
} {
  const { repoPath, repoName, repoSlug, branch, headSha, lastCommitSubject, lastCommitDate, signals } = snapshot;

  if (signals.readmeStubs.length > 0) {
    const stub = signals.readmeStubs[0];
    const section = stub.heading ?? `${stub.file}:${stub.line}`;
    const others = otherSignalSummary(signals, "readme-stub");
    const rationale = `${stub.file} contains an explicit placeholder ("${stub.text}") under "${section}". Turning a documented stub into a real capability is a clear, bounded next action. ${others}`;
    return {
      category: "readme-stub",
      rationale,
      task: LocalTaskSchema.parse({
        repoPath,
        title: truncateTitle(`Finish stubbed README section: ${section}`),
        externalRef: `seeps:local:${repoSlug}:readme-stub:${slugify(section)}:v1`,
        description: [
          `Why: ${rationale}`,
          "",
          `Evidence:`,
          `- Repository: ${repoName} (${branch} @ ${headSha})`,
          `- File: ${stub.file}:${stub.line}`,
          `- Heading: ${section}`,
          `- Marker: ${stub.text}`,
          "",
          `Scope: implement or document the missing "${section}" section in ${stub.file} with verified local steps. Keep changes bounded to this loose end; do not push or publish.`,
          "",
          `Acceptance: the stub placeholder at ${stub.file}:${stub.line} is replaced with working, verified instructions or code.`,
        ].join("\n"),
      }),
    };
  }

  if (signals.dirtyCount > 0) {
    const others = otherSignalSummary(signals, "uncommitted-wip");
    const rationale = `Working tree on ${branch} has ${signals.dirtyCount} uncommitted change(s). Tying off in-flight work prevents accidental loss before starting anything new. ${others}`;
    const sampleLines = signals.dirtySample.map((entry) => `- ${entry}`);
    if (signals.dirtyCount > signals.dirtySample.length) {
      sampleLines.push(`- ...and ${signals.dirtyCount - signals.dirtySample.length} more`);
    }
    return {
      category: "uncommitted-wip",
      rationale,
      task: LocalTaskSchema.parse({
        repoPath,
        title: truncateTitle(`Review and commit or discard ${signals.dirtyCount} uncommitted change(s) on ${branch}`),
        externalRef: `seeps:local:${repoSlug}:uncommitted-wip:${slugify(branch)}:v1`,
        description: [
          `Why: ${rationale}`,
          "",
          `Evidence:`,
          `- Repository: ${repoName} (${branch} @ ${headSha})`,
          `- Uncommitted entries (${signals.dirtyCount}):`,
          ...sampleLines,
          "",
          `Scope: inspect git diff/status on ${branch}, keep what belongs in a coherent commit, and discard or stash accidental scratch changes. Do not push or rewrite history.`,
          "",
          `Acceptance: working tree on ${branch} is clean or intentionally split into tracked follow-ups.`,
        ].join("\n"),
      }),
    };
  }

  if (signals.stashCount > 0) {
    const top = signals.stashSample[0] ?? "stash@{0}";
    const others = otherSignalSummary(signals, "stash");
    const rationale = `${signals.stashCount} git stash entry/entries are sitting in ${repoName} (top: ${top}). Reconciling forgotten stashes recovers stranded work or clears dead weight. ${others}`;
    return {
      category: "stash",
      rationale,
      task: LocalTaskSchema.parse({
        repoPath,
        title: truncateTitle(`Reconcile stashed work (${signals.stashCount}): ${top}`),
        externalRef: `seeps:local:${repoSlug}:stash:${slugify(top)}:v1`,
        description: [
          `Why: ${rationale}`,
          "",
          `Evidence:`,
          `- Repository: ${repoName} (${branch} @ ${headSha})`,
          `- Stashes (${signals.stashCount}):`,
          ...signals.stashSample.map((s) => `- ${s}`),
          "",
          `Scope: inspect the top stash with git stash show -p, apply and commit anything still useful, or drop it if superseded. Do not push.`,
          "",
          `Acceptance: top stash is either landed cleanly or deliberately dropped.`,
        ].join("\n"),
      }),
    };
  }

  if (signals.unmergedBranches.length > 0) {
    const target = signals.unmergedBranches[0];
    const others = otherSignalSummary(signals, "unmerged-branch");
    const rationale = `Branch "${target.name}" has commits not merged into ${branch} (last commit ${target.committedAt}: "${target.subject}"). Merging or retiring one stalled branch clears real work. ${others}`;
    return {
      category: "unmerged-branch",
      rationale,
      task: LocalTaskSchema.parse({
        repoPath,
        title: truncateTitle(`Merge or retire unmerged branch: ${target.name}`),
        externalRef: `seeps:local:${repoSlug}:unmerged-branch:${slugify(target.name)}:v1`,
        description: [
          `Why: ${rationale}`,
          "",
          `Evidence:`,
          `- Repository: ${repoName} (HEAD: ${branch} @ ${headSha})`,
          `- Unmerged branch: ${target.name}`,
          `- Last commit: ${target.committedAt} - ${target.subject}`,
          `- Total unmerged branches observed: ${signals.unmergedBranchCount}`,
          "",
          `Scope: review git log ${branch}..${target.name}, merge or cherry-pick what is still valuable, or delete the branch if obsolete. Do not push.`,
          "",
          `Acceptance: "${target.name}" is merged into ${branch} or removed with a note explaining why.`,
        ].join("\n"),
      }),
    };
  }

  if (signals.sampleMarkers.length > 0) {
    const marker = signals.sampleMarkers[0];
    const others = otherSignalSummary(signals, "marker");
    const rationale = `Tracked file ${marker.file}:${marker.line} has an explicit ${marker.tag} note ("${marker.text}"). ${signals.markerCount} total marker(s) were found across ${signals.scannedFiles} scanned file(s); picking one avoids backlog sprawl. ${others}`;
    return {
      category: "marker",
      rationale,
      task: LocalTaskSchema.parse({
        repoPath,
        title: truncateTitle(`Resolve ${marker.tag} in ${marker.file}: ${marker.text}`),
        externalRef: `seeps:local:${repoSlug}:marker:${slugify(marker.file, 28)}:${slugify(marker.text, 28)}:v1`,
        description: [
          `Why: ${rationale}`,
          "",
          `Evidence:`,
          `- Repository: ${repoName} (${branch} @ ${headSha})`,
          `- Location: ${marker.file}:${marker.line}`,
          `- Marker: ${marker.tag}: ${marker.text}`,
          `- Total markers observed: ${signals.markerCount}`,
          "",
          `Scope: address the ${marker.tag} at ${marker.file}:${marker.line} with a focused change and test, or remove it if no longer needed. Do not push.`,
          "",
          `Acceptance: the ${marker.tag} at ${marker.file}:${marker.line} is resolved and verified.`,
        ].join("\n"),
      }),
    };
  }

  if (!signals.readmeFile) {
    const rationale = `${repoName} has no README at repository root (${signals.trackedFiles} tracked file(s)). Adding a short overview and local run command makes the project resumable after time away.`;
    return {
      category: "missing-readme",
      rationale,
      task: LocalTaskSchema.parse({
        repoPath,
        title: truncateTitle(`Add a README with project overview and local run steps for ${repoName}`),
        externalRef: `seeps:local:${repoSlug}:missing-readme:v1`,
        description: [
          `Why: ${rationale}`,
          "",
          `Evidence:`,
          `- Repository: ${repoName} (${branch} @ ${headSha})`,
          `- Tracked files: ${signals.trackedFiles}`,
          `- Last commit: ${lastCommitDate || "none"} - ${lastCommitSubject || "no commits yet"}`,
          "",
          `Scope: write a concise README.md explaining what ${repoName} does, how to run it locally, and how to test it.`,
          "",
          `Acceptance: README.md exists at repo root and its documented local command succeeds.`,
        ].join("\n"),
      }),
    };
  }

  const rationale = `${repoName} looks clean on ${branch} @ ${headSha} (no stubs, uncommitted changes, stashes, unmerged branches, or TODO/FIXME markers in ${signals.scannedFiles} scanned file(s)). A bounded review checkpoint keeps momentum without inventing busywork.`;
  return {
    category: "checkpoint",
    rationale,
    task: LocalTaskSchema.parse({
      repoPath,
      title: truncateTitle(`Review ${repoName} after "${lastCommitSubject || headSha}" and choose the next milestone`),
      externalRef: `seeps:local:${repoSlug}:checkpoint:${slugify(headSha, 16)}:v1`,
      description: [
        `Why: ${rationale}`,
        "",
        `Evidence:`,
        `- Repository: ${repoName} (${branch} @ ${headSha})`,
        `- README: ${signals.readmeFile}`,
        `- Last commit: ${lastCommitDate || "unknown"} - ${lastCommitSubject || "none"}`,
        `- Tracked files scanned: ${signals.scannedFiles}/${signals.trackedFiles}`,
        "",
        `Scope: run the project's test suite, check open Beads, and pick one concrete next milestone.`,
        "",
        `Acceptance: existing checks pass and the next concrete task is recorded in Beads.`,
      ].join("\n"),
    }),
  };
}

async function runGit(cwd: string, args: string[], allowFail = false): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  const result = await new Deno.Command("git", {
    args,
    cwd,
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(15000),
  }).output();
  const stdout = new TextDecoder().decode(result.stdout);
  const stderr = new TextDecoder().decode(result.stderr);
  if (!result.success && !allowFail) {
    throw new Error(`git ${args[0]} failed (${result.code}): ${stderr.trim().slice(0, 500)}`);
  }
  return { ok: result.success, stdout, stderr };
}

function shouldSkipPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, "/");
  for (const prefix of SKIP_PREFIXES) {
    if (norm.startsWith(prefix) || norm.includes(`/${prefix}`)) return true;
  }
  const base = norm.split("/").pop() ?? norm;
  if (SKIP_BASENAMES.has(base.toLowerCase())) return true;
  const dot = base.lastIndexOf(".");
  if (dot >= 0 && SKIP_EXTENSIONS.has(base.slice(dot).toLowerCase())) return true;
  return false;
}

export async function inspectLocalRepo(rawRepoPath: string): Promise<RepoSnapshot> {
  const candidate = resolve(rawRepoPath);
  let realCandidate: string;
  try {
    realCandidate = await Deno.realPath(candidate);
  } catch {
    throw new Error(`Target repository path does not exist: ${candidate}`);
  }
  const stat = await Deno.stat(realCandidate);
  if (!stat.isDirectory) {
    throw new Error(`Target repository path is not a directory: ${realCandidate}`);
  }

  const topLevel = await runGit(realCandidate, ["rev-parse", "--show-toplevel"], true);
  if (!topLevel.ok || !topLevel.stdout.trim()) {
    throw new Error(`Not a git repository: ${realCandidate}`);
  }
  const repoPath = await Deno.realPath(topLevel.stdout.trim());

  let hasBeads = false;
  try {
    hasBeads = (await Deno.stat(join(repoPath, ".beads"))).isDirectory;
  } catch {
    hasBeads = false;
  }
  if (!hasBeads) {
    throw new Error(
      `Target repository does not have Beads initialized (.beads/ not found in ${repoPath}). Run 'bd init' in that repo first.`,
    );
  }

  const originRes = await runGit(repoPath, ["remote", "get-url", "origin"], true);
  const { repoName, repoSlug } = deriveRepoIdentity(repoPath, originRes.ok ? originRes.stdout : null);

  const branchRes = await runGit(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"], true);
  const branch = branchRes.ok && branchRes.stdout.trim() ? branchRes.stdout.trim() : "HEAD";

  const shaRes = await runGit(repoPath, ["rev-parse", "--short", "HEAD"], true);
  const headSha = shaRes.ok && shaRes.stdout.trim() ? shaRes.stdout.trim() : "unborn";

  let lastCommitSubject = "";
  let lastCommitDate = "";
  if (headSha !== "unborn") {
    const logRes = await runGit(repoPath, ["log", "-1", "--format=%cs%x00%s"], true);
    if (logRes.ok) {
      const [datePart, subjectPart] = logRes.stdout.trim().split("\0");
      lastCommitDate = (datePart ?? "").trim();
      lastCommitSubject = (subjectPart ?? "").trim().slice(0, 140);
    }
  }

  const statusRes = await runGit(repoPath, ["status", "--porcelain=v1"], true);
  const dirtyLines = statusRes.ok
    ? statusRes.stdout.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean)
    : [];
  const dirtySample = dirtyLines.slice(0, 10);

  const stashRes = await runGit(repoPath, ["stash", "list", "--format=%gd: %gs"], true);
  const stashLines = stashRes.ok
    ? stashRes.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    : [];
  const stashSample = stashLines.slice(0, 5);

  const unmergedBranches: UnmergedBranch[] = [];
  if (headSha !== "unborn") {
    const brRes = await runGit(
      repoPath,
      ["branch", "--no-merged", "HEAD", "--sort=committerdate", "--format=%(refname:short)%00%(committerdate:short)%00%(subject)"],
      true,
    );
    if (brRes.ok) {
      for (const line of brRes.stdout.split(/\r?\n/).filter(Boolean)) {
        const [name, committedAt, subject] = line.split("\0");
        if (name && name !== branch) {
          unmergedBranches.push({
            name: name.trim(),
            committedAt: (committedAt ?? "").trim(),
            subject: (subject ?? "").trim().slice(0, 120),
          });
        }
      }
    }
  }

  const filesRes = await runGit(repoPath, ["ls-files", "-z"], true);
  const tracked = filesRes.ok
    ? filesRes.stdout.split("\0").filter(Boolean)
    : [];

  const readmeFile = tracked.find((f) => /^readme(\.[^/]+)?$/i.test(f)) ?? null;
  const readmeStubs: Marker[] = [];
  const allMarkers: Marker[] = [];
  let scannedFiles = 0;

  if (readmeFile) {
    try {
      const info = await Deno.stat(join(repoPath, readmeFile));
      if (info.isFile && info.size <= MAX_FILE_BYTES) {
        const content = await Deno.readTextFile(join(repoPath, readmeFile));
        readmeStubs.push(...findReadmeStubs(readmeFile, content));
      }
    } catch {
      // Unreadable or deleted working copy; dirty status already reports it.
    }
  }

  for (const relPath of tracked) {
    if (scannedFiles >= MAX_SCAN_FILES) break;
    if (shouldSkipPath(relPath)) continue;
    try {
      const fullPath = join(repoPath, relPath);
      const info = await Deno.stat(fullPath);
      if (!info.isFile || info.size > MAX_FILE_BYTES) continue;
      const bytes = await Deno.readFile(fullPath);
      if (bytes.includes(0)) continue; // binary file
      const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      scannedFiles++;
      allMarkers.push(...findCodeMarkers(relPath, text));
    } catch {
      // Skip deleted/unreadable working-tree files.
    }
  }

  const tagRank: Record<string, number> = { FIXME: 0, TODO: 1, XXX: 2, HACK: 3 };
  allMarkers.sort((a, b) =>
    (tagRank[a.tag] ?? 9) - (tagRank[b.tag] ?? 9) ||
    a.file.localeCompare(b.file) ||
    a.line - b.line
  );

  return {
    repoPath,
    repoName,
    repoSlug,
    branch,
    headSha,
    lastCommitSubject,
    lastCommitDate,
    signals: {
      dirtyCount: dirtyLines.length,
      dirtySample,
      stashCount: stashLines.length,
      stashSample,
      unmergedBranchCount: unmergedBranches.length,
      unmergedBranches: unmergedBranches.slice(0, 5),
      readmeFile,
      readmeStubs: readmeStubs.slice(0, 5),
      markerCount: allMarkers.length,
      sampleMarkers: allMarkers.slice(0, 10),
      scannedFiles,
      trackedFiles: tracked.length,
    },
  };
}

export const model = {
  type: "@maphew/seeps-local",
  version: "2026.11.26.1",
  globalArguments: z.object({}).strict(),
  resources: {
    scan: {
      description: "Local repository compost scan evidence, bounded decision, and question outcome",
      schema: LocalScanSchema,
      lifetime: "infinite",
      garbageCollection: 30,
    },
  },
  methods: {
    scan: {
      description: "Inspect a local git repository read-only, record evidence, and pick one bounded loose end",
      arguments: ArgsSchema,
      execute: async (
        raw: unknown,
        context: {
          writeResource: (spec: string, name: string, value: Record<string, unknown>) => Promise<{ name: string }>;
          logger?: { info: (message: string, props: Record<string, unknown>) => void };
        },
      ) => {
        const args = ArgsSchema.parse(raw);
        const snapshot = await inspectLocalRepo(args.repoPath);
        const selected = chooseLocalTask(snapshot);

        const asksPublication = /\b(publish|public|publication)\b/i.test(args.prompt);
        const question = asksPublication
          ? "Which material may be prepared for publication? Reply with a description; no public write is authorized by this runner."
          : null;
        let answer: string | null = null;
        const questionId = question ? crypto.randomUUID() : null;
        if (question && questionId) {
          const directory = ".seeps-answers";
          await Deno.mkdir(directory, { recursive: true, mode: 0o700 });
          const deadline = Date.now() + args.questionTimeoutSeconds * 1000;
          await Deno.writeTextFile(
            `${directory}/${questionId}.json`,
            JSON.stringify({ question, deadline }),
            { createNew: true, mode: 0o600 },
          );
          console.error(`QUESTION ${questionId} (${args.questionTimeoutSeconds}s deadline): ${question}`);
          console.error(`Answer in another terminal: node scripts/seeps-local.mjs answer ${questionId} 'material description'`);
          while (Date.now() < deadline) {
            try {
              const value = await Deno.readTextFile(`${directory}/${questionId}.txt`);
              if (value.length > 2000) throw new Error("Question answer exceeds 2000 characters");
              if (value.trim() && Date.now() < deadline) {
                answer = value.trim();
                break;
              }
            } catch (error) {
              if (!(error instanceof Deno.errors.NotFound)) throw error;
            }
            await new Promise((resolveDelay) => setTimeout(resolveDelay, Math.min(200, Math.max(0, deadline - Date.now()))));
          }
        }

        const record = LocalScanSchema.parse({
          repoPath: snapshot.repoPath,
          repoName: snapshot.repoName,
          repoSlug: snapshot.repoSlug,
          branch: snapshot.branch,
          headSha: snapshot.headSha,
          lastCommitSubject: snapshot.lastCommitSubject,
          lastCommitDate: snapshot.lastCommitDate,
          prompt: args.prompt,
          observedAt: new Date().toISOString(),
          category: selected.category,
          signals: snapshot.signals,
          rationale: selected.rationale,
          task: selected.task,
          question,
          questionId,
          answer,
          questionOutcome: question ? (answer ? "answered" : "timed-out") : "not-needed",
          skippedAction: question
            ? (answer
              ? "Publication context recorded for follow-up; this runner has no publication capability. Independent local compost task continues."
              : "Publication preparation skipped: no scoped answer before the deadline. Independent local compost task continues.")
            : null,
        });

        context.logger?.info("Scanned local repo {repoName}: {category}", {
          repoName: record.repoName,
          category: record.category,
          externalRef: record.task.externalRef,
        });
        const handle = await context.writeResource("scan", "scan", record);
        return { dataHandles: [handle] };
      },
    },
  },
};
