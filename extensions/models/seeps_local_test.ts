import { join } from "node:path";
import {
  chooseLocalTask,
  deriveRepoIdentity,
  findCodeMarkers,
  findReadmeStubs,
  inspectLocalRepo,
  model,
  type RepoSnapshot,
} from "./seeps_local.ts";
import { ensureLocalTask } from "./seeps_bd.ts";

function assert(value: unknown, message = "assertion failed"): asserts value {
  if (!value) throw new Error(message);
}

async function rejects(fn: () => unknown | Promise<unknown>, pattern: RegExp) {
  try {
    await fn();
  } catch (error) {
    assert(pattern.test(String(error)), `expected ${pattern}, got: ${error}`);
    return;
  }
  throw new Error("expected rejection");
}

function baseSnapshot(overrides: Partial<RepoSnapshot["signals"]> = {}): RepoSnapshot {
  return {
    repoPath: "/tmp/example-repo",
    repoName: "alice/example-repo",
    repoSlug: "alice-example-repo",
    branch: "main",
    headSha: "abc1234",
    lastCommitSubject: "Initial commit",
    lastCommitDate: "2026-11-20",
    signals: {
      dirtyCount: 0,
      dirtySample: [],
      stashCount: 0,
      stashSample: [],
      unmergedBranchCount: 0,
      unmergedBranches: [],
      readmeFile: "README.md",
      readmeStubs: [],
      markerCount: 0,
      sampleMarkers: [],
      scannedFiles: 12,
      trackedFiles: 12,
      ...overrides,
    },
  };
}

Deno.test("deriveRepoIdentity parses SSH, HTTPS, and local folder names", () => {
  assert(deriveRepoIdentity("/work/my-app", "https://github.com/maphew/hacksgiving.git").repoName === "maphew/hacksgiving");
  assert(deriveRepoIdentity("/work/my-app", "git@github.com:maphew/hacksgiving.git").repoSlug === "maphew-hacksgiving");
  assert(deriveRepoIdentity("/work/My Side Project", null).repoSlug === "my-side-project");
});

Deno.test("findReadmeStubs detects stubs under headings and ignores fenced code", () => {
  const md = [
    "# Demo",
    "```md",
    "*...stub...*",
    "```",
    "## Try local with your repo",
    "Run for real on a repo you have commit access to",
    "",
    "*...stub...*",
  ].join("\n");
  const stubs = findReadmeStubs("Readme.md", md);
  assert(stubs.length === 1);
  assert(stubs[0].heading === "Try local with your repo");
  assert(stubs[0].line === 8);
});

Deno.test("findCodeMarkers parses comment markers cleanly", () => {
  const src = [
    "// TODO: wire local runner",
    "const note = 'TODO inside a string is ignored';",
    "# FIXME handle empty input",
  ].join("\n");
  const markers = findCodeMarkers("src/app.ts", src);
  assert(markers.length === 2);
  assert(markers[0].tag === "TODO" && markers[0].text === "wire local runner");
  assert(markers[1].tag === "FIXME" && markers[1].text === "handle empty input");
});

Deno.test("chooseLocalTask enforces deterministic priority from README stub down to clean checkpoint", () => {
  const stub = { file: "Readme.md", line: 33, tag: "STUB" as const, text: "*...stub...*", heading: "Try local" };
  const branch = { name: "feat/old-idea", committedAt: "2026-09-01", subject: "WIP experiment" };
  const marker = { file: "src/index.ts", line: 10, tag: "FIXME" as const, text: "handle timeout" };

  // 1. README stub beats everything else
  const p1 = chooseLocalTask(baseSnapshot({
    readmeStubs: [stub],
    dirtyCount: 2,
    dirtySample: [" M a.ts", "?? b.ts"],
    stashCount: 1,
    stashSample: ["stash@{0}: WIP"],
    unmergedBranchCount: 1,
    unmergedBranches: [branch],
    markerCount: 1,
    sampleMarkers: [marker],
  }));
  assert(p1.category === "readme-stub");
  assert(p1.task.externalRef === "seeps:local:alice-example-repo:readme-stub:try-local:v1");

  // 2. Uncommitted WIP beats stash/branch/marker
  const p2 = chooseLocalTask(baseSnapshot({
    dirtyCount: 2,
    dirtySample: [" M a.ts", "?? b.ts"],
    stashCount: 1,
    stashSample: ["stash@{0}: WIP"],
  }));
  assert(p2.category === "uncommitted-wip");
  assert(p2.task.externalRef === "seeps:local:alice-example-repo:uncommitted-wip:main:v1");

  // 3. Stash beats unmerged branch
  const p3 = chooseLocalTask(baseSnapshot({
    stashCount: 1,
    stashSample: ["stash@{0}: On main: rough notes"],
    unmergedBranchCount: 1,
    unmergedBranches: [branch],
  }));
  assert(p3.category === "stash");

  // 4. Unmerged branch beats marker
  const p4 = chooseLocalTask(baseSnapshot({
    unmergedBranchCount: 1,
    unmergedBranches: [branch],
    markerCount: 1,
    sampleMarkers: [marker],
  }));
  assert(p4.category === "unmerged-branch");
  assert(p4.task.externalRef === "seeps:local:alice-example-repo:unmerged-branch:feat-old-idea:v1");

  // 5. Marker beats clean fallback
  const p5 = chooseLocalTask(baseSnapshot({
    markerCount: 1,
    sampleMarkers: [marker],
  }));
  assert(p5.category === "marker");

  // 6. Missing README
  const p6 = chooseLocalTask(baseSnapshot({ readmeFile: null }));
  assert(p6.category === "missing-readme");

  // 7. Clean repo checkpoint
  const p7 = chooseLocalTask(baseSnapshot());
  assert(p7.category === "checkpoint");
  assert(p7.task.externalRef === "seeps:local:alice-example-repo:checkpoint:abc1234:v1");
});

Deno.test("ensureLocalTask enforces seeps:local: prefix, idempotent replay, and closed-task reuse", async () => {
  const localTask = chooseLocalTask(baseSnapshot()).task;
  const issue = {
    id: "proj-1",
    title: localTask.title,
    description: localTask.description,
    external_ref: localTask.externalRef,
    status: "open",
    priority: 2,
    issue_type: "task",
    created_at: "2026-11-26T00:00:00Z",
    updated_at: "2026-11-26T00:00:00Z",
  };
  let stored: unknown[] = [];
  const call = async (args: string[]) => {
    if (args[0] === "list") return stored;
    stored = [issue];
    return issue;
  };
  const first = await ensureLocalTask(localTask, call);
  assert(!first.reused && first.issue.id === "proj-1");
  const second = await ensureLocalTask(localTask, call);
  assert(second.reused && second.issue.id === "proj-1");
  stored = [{ ...issue, status: "closed" }];
  const closed = await ensureLocalTask(localTask, call);
  assert(closed.reused && closed.issue.status === "closed");

  await rejects(
    () => ensureLocalTask({ ...localTask, externalRef: "seeps:maphew/hacksgiving:wrong:v1" }, call),
    /seeps:local:/,
  );
});

async function runGit(cwd: string, args: string[]) {
  const out = await new Deno.Command("git", { args, cwd, stdout: "piped", stderr: "piped" }).output();
  if (!out.success) throw new Error(new TextDecoder().decode(out.stderr));
}

Deno.test("inspectLocalRepo refuses uninitialized repos and scans real local git + .beads repos", async () => {
  const dir = await Deno.makeTempDir({ prefix: "seeps-local-test-" });
  const originalCwd = Deno.cwd();
  const workDir = await Deno.makeTempDir({ prefix: "seeps-local-work-" });
  try {
    await rejects(() => inspectLocalRepo(join(dir, "missing")), /does not exist/);
    await rejects(() => inspectLocalRepo(dir), /Not a git repository/);

    await runGit(dir, ["init", "-b", "main"]);
    await runGit(dir, ["config", "user.email", "test@example.com"]);
    await runGit(dir, ["config", "user.name", "Test User"]);
    await Deno.writeTextFile(join(dir, "README.md"), "# Side Project\n\n## Next steps\n\n*...stub...*\n");
    await Deno.writeTextFile(join(dir, "app.ts"), "// TODO: finish parser\nexport const x = 1;\n");
    await runGit(dir, ["add", "README.md", "app.ts"]);
    await runGit(dir, ["commit", "-m", "Initial side project"]);

    // Still missing .beads/ -> must refuse cleanly
    await rejects(() => inspectLocalRepo(dir), /bd init/);

    // Add .beads directory and scan
    await Deno.mkdir(join(dir, ".beads"), { recursive: true });
    const snapshot = await inspectLocalRepo(dir);
    assert(snapshot.branch === "main");
    assert(snapshot.signals.readmeStubs.length === 1);
    assert(snapshot.signals.markerCount === 1);

    // Run full scan method (both ordinary and publication-timeout prompt)
    Deno.chdir(workDir);
    const writes: Record<string, unknown>[] = [];
    const ctx = {
      writeResource: async (spec: string, name: string, data: Record<string, unknown>) => {
        assert(spec === "scan" && name === "scan");
        model.resources.scan.schema.parse(data);
        writes.push(data);
        return { name };
      },
    };
    await model.methods.scan.execute({ repoPath: dir, prompt: "Compost this repo", questionTimeoutSeconds: 1 }, ctx);
    assert(writes[0].category === "readme-stub");
    assert(writes[0].questionOutcome === "not-needed");

    await model.methods.scan.execute(
      { repoPath: dir, prompt: "Compost this repo and prepare public material", questionTimeoutSeconds: 1 },
      ctx,
    );
    assert(writes[1].questionOutcome === "timed-out");
    assert(Boolean(writes[1].skippedAction));
  } finally {
    Deno.chdir(originalCwd);
    await Deno.remove(dir, { recursive: true });
    await Deno.remove(workDir, { recursive: true });
  }
});
