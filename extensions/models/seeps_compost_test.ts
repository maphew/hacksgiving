import { chooseTask, findBrokenReadmeRefs, findReadmeStubs, GATEWAY, model, readConnector, REPO } from "./seeps_compost.ts";
import { ensureTask } from "./seeps_bd.ts";

function assert(value: unknown, message = "assertion failed"): asserts value {
  if (!value) throw new Error(message);
}

async function rejects(fn: () => unknown | Promise<unknown>, pattern: RegExp) {
  try {
    await fn();
  } catch (error) {
    assert(pattern.test(String(error)), String(error));
    return;
  }
  throw new Error("expected rejection");
}

function encodeReadme(content: string, sha = "a".repeat(40)) {
  const bytes = new TextEncoder().encode(content);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { path: "README.md", sha, encoding: "base64", content: btoa(binary) };
}

const metadata = { full_name: REPO, html_url: `https://github.com/${REPO}` };
const cleanReadme = encodeReadme("# Project\n\nA working summary with [license](LICENSE) and https://example.com.\n");
const healthSelection = chooseTask(metadata, [], cleanReadme);
const task = healthSelection.task;
const issue = {
  id: "seeps-123",
  title: task.title,
  description: task.description,
  external_ref: task.externalRef,
  status: "open",
  priority: 2,
  issue_type: "task",
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z",
};

Deno.test("Connector is fixed to GET, has no credential header and refuses unlisted paths", async () => {
  let calls = 0;
  const fake: typeof fetch = async (input, init) => {
    calls++;
    assert(input === `${GATEWAY}/repos/${REPO}`);
    assert(init?.method === "GET" && init.redirect === "error");
    assert(!new Headers(init.headers).has("Authorization"));
    return new Response(JSON.stringify(metadata));
  };
  await readConnector(`/repos/${REPO}`, fake);
  await rejects(() => readConnector("/rate_limit", fake), /outside configured/);
  assert(calls === 1);
  await rejects(() => readConnector(`/repos/${REPO}`, async () => new Response("denied", { status: 403 })), /HTTP 403/);
});

Deno.test("structural policy handles clean READMEs without hardcoded status text and rejects invalid inputs", async () => {
  assert(healthSelection.category === "health-audit");
  assert(task.externalRef === `seeps:${REPO}:readme-health-audit:v1`);
  assert(healthSelection.issueCount === 0);
  assert(!healthSelection.truncated);

  await rejects(() => chooseTask({ ...metadata, full_name: "someone/else" }, [], cleanReadme), /Invalid/);
  await rejects(() => chooseTask(metadata, [], encodeReadme("   \n\t  ")), /empty/);
});

Deno.test("broken-readme-ref detects empty targets, missing paths, and current repo portrait drift", async () => {
  const emptySrc = encodeReadme('# App\n<img src="" alt="broken">\n[Docs](docs/ok.md)\n');
  const emptyChoice = chooseTask(metadata, [], emptySrc);
  assert(emptyChoice.category === "broken-readme-ref");
  assert(emptyChoice.task.externalRef.startsWith(`seeps:${REPO}:readme-broken-ref:`));
  assert(emptyChoice.task.description.includes("empty target"));

  const realReadme = await Deno.readTextFile("README.md");
  const knownPaths = new Set([
    "assets/seeps-boggin-portrait-02.png",
    "docs/Hacksgiving-quest.md",
    "docs/Seeps-agent-loop.md",
    "docs/Sprite-demo-bootstrap.md",
    "docs/Dev-notes.md",
    "docs/coexistence.md",
    ".env.example",
    "AGENTS.md",
    "LICENSE",
  ]);
  const realChoice = chooseTask(metadata, [], encodeReadme(realReadme), { knownPaths });
  assert(realChoice.category === "broken-readme-ref");
  assert(realChoice.task.description.includes("Seeps%20Boggin%20in%20a%20wider%20swamp%20frame.png"));

  assert(findBrokenReadmeRefs("```md\n![x](TODO)\n<img src=\"\">\n```", knownPaths).length === 0);
});

Deno.test("readme-stub detects placeholders outside fences and open-issue selects lowest open non-PR issue", () => {
  const stubMd = [
    "# App",
    "```md",
    "TODO: ignored inside fenced code",
    "```",
    "## Getting Started",
    "*...stub...*",
  ].join("\n");
  assert(findReadmeStubs(stubMd).length === 1);
  const stubChoice = chooseTask(metadata, [{ number: 5, title: "Open bug", state: "open" }], encodeReadme(stubMd));
  assert(stubChoice.category === "readme-stub");
  assert(stubChoice.task.externalRef === `seeps:${REPO}:readme-stub:getting-started:v1`);
  assert(stubChoice.task.title.includes("Getting Started"));

  const mixedIssues = [
    { number: 1, title: "Closed item", state: "closed" },
    { number: 2, title: "Open PR", state: "open", pull_request: {} },
    { number: 9, title: "Later issue", state: "open" },
    { number: 4, title: "Control\nchars\there", state: "open" },
  ];
  const issueChoice = chooseTask(metadata, mixedIssues, cleanReadme);
  assert(issueChoice.category === "open-issue");
  assert(issueChoice.issueCount === 2);
  assert(!issueChoice.truncated);
  assert(issueChoice.task.externalRef === `seeps:${REPO}:issue-4:v1`);
  assert(issueChoice.task.title === "Triage open GitHub issue #4: Control chars here");

  const thirtyItems = Array.from({ length: 30 }, (_, n) => ({ number: n + 1, title: "candidate", state: "open" }));
  const cappedChoice = chooseTask(metadata, thirtyItems, cleanReadme);
  assert(cappedChoice.category === "open-issue");
  assert(cappedChoice.truncated);
});

Deno.test("replay reuses both open and closed Beads without create", async () => {
  for (const status of ["open", "closed"]) {
    const result = await ensureTask(task, async (args) => {
      assert(args[0] === "list");
      assert(args.includes("--all") && args.includes(task.externalRef));
      return [{ ...issue, status }];
    });
    assert(result.reused && result.issue.id === issue.id);
  }
});

Deno.test("create, crash recovery, duplicates and lookup failures", async () => {
  let stored: unknown[] = [];
  let creates = 0;
  const call = async (args: string[]) => {
    if (args[0] === "list") return stored;
    creates++;
    assert(args[args.indexOf("--external-ref") + 1] === task.externalRef);
    stored = [issue];
    return issue;
  };
  assert(!(await ensureTask(task, call)).reused);
  // Same durable lookup works even if the original resource write never happened.
  assert((await ensureTask(task, call)).reused && creates === 1);
  await rejects(() => ensureTask(task, async () => [issue, issue]), /Duplicate external/);
  await rejects(() => ensureTask(task, async () => {
    throw new Error("DB unavailable");
  }), /DB unavailable/);
});

async function scan(prompt: string, answer: boolean) {
  const originalFetch = globalThis.fetch;
  const originalCwd = Deno.cwd();
  const directory = await Deno.makeTempDir();
  Deno.chdir(directory);
  const writes: Record<string, unknown>[] = [];
  globalThis.fetch = async (url) => new Response(JSON.stringify(
    String(url).endsWith("README.md") ? cleanReadme : String(url).endsWith("issues") ? [] : metadata,
  ));
  let done = false;
  const reply = (async () => {
    while (answer && !done) {
      try {
        for await (const file of Deno.readDir(".seeps-answers")) {
          if (file.name.endsWith(".json")) {
            await Deno.writeTextFile(`.seeps-answers/${file.name.replace(".json", ".txt")}`, "Only the non-sensitive runbook");
            return;
          }
        }
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  })();
  try {
    await model.methods.scan.execute({ prompt, questionTimeoutSeconds: 1 }, {
      writeResource: async (spec, name, data) => {
        assert(spec === "scan" && name === "scan");
        model.resources.scan.schema.parse(data);
        writes.push(data);
        return { name };
      },
    });
    return writes[0];
  } finally {
    done = true;
    await reply;
    globalThis.fetch = originalFetch;
    Deno.chdir(originalCwd);
    await Deno.remove(directory, { recursive: true });
  }
}

Deno.test("ordinary prompt needs no approval; timeout still yields independent task", async () => {
  assert((await scan("Compost this repo", false)).questionOutcome === "not-needed");
  const started = Date.now();
  const result = await scan("Compost this repo and prepare public material", false);
  assert(Date.now() - started >= 950 && Date.now() - started < 2500);
  assert(result.questionOutcome === "timed-out" && result.skippedAction);
  const independent = result.task as typeof task;
  assert(independent.externalRef === task.externalRef && independent.title === task.title);
  assert(independent.description === task.description);
});

Deno.test("fresh operator reply is recorded, without granting publication", async () => {
  const result = await scan("Prepare publication material", true);
  assert(result.questionOutcome === "answered");
  assert(result.answer === "Only the non-sensitive runbook");
  assert(String(result.skippedAction).includes("no publication capability"));
});
