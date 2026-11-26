/** Read the fixed Hacksgiving Connector scope and choose one bounded task. */
import { z } from "npm:zod@4.1.12";

export const REPO = "maphew/hacksgiving";
export const GATEWAY = "https://api.sprites.dev/v1/gateway/custom_api/sX2kvn1sfZ26S_J_xqzxng";
export const TaskSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(12000),
  externalRef: z.string().startsWith(`seeps:${REPO}:`),
}).strict();
const ScanSchema = z.object({
  repository: z.literal(REPO), prompt: z.string(), observedAt: z.string(),
  readmeSha: z.string(), issueCount: z.number().int(), truncated: z.boolean(),
  paths: z.array(z.string()), rationale: z.string(), task: TaskSchema,
  question: z.string().nullable(), questionOutcome: z.enum(["not-needed", "answered", "timed-out"]),
  skippedAction: z.string().nullable(), answer: z.string().nullable(),
  questionId: z.string().nullable(),
}).strict();
const ArgsSchema = z.object({
  prompt: z.string().min(1).max(2000),
  questionTimeoutSeconds: z.number().int().min(1).max(60).default(15),
}).strict();

/** No redirects, provider token, arbitrary endpoint or write method is accepted. */
export async function readConnector(path: string, fetcher = fetch): Promise<unknown> {
  const allowed = [`/repos/${REPO}`, `/repos/${REPO}/issues`, `/repos/${REPO}/contents/README.md`];
  if (!allowed.includes(path)) throw new Error("Path outside configured Connector scope");
  const response = await fetcher(GATEWAY + path, {
    method: "GET", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!response.ok) throw new Error(`Connector GET ${path}: HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > 2_000_000) throw new Error("Connector response exceeds demo limit");
  return JSON.parse(text);
}

const MetadataSchema = z.object({ full_name: z.literal(REPO), html_url: z.string() });
const ReadmeSchema = z.object({ path: z.literal("README.md"), sha: z.string().min(1), encoding: z.literal("base64"), content: z.string() });
const IssueSchema = z.object({ number: z.number().int(), title: z.string(), state: z.string(), pull_request: z.unknown().optional() });

/** Fixed policy, not an LLM: select a README-backed runbook task; report candidates. */
export function chooseTask(metadata: unknown, issueData: unknown, readmeData: unknown) {
  MetadataSchema.parse(metadata);
  const issues = z.array(IssueSchema).parse(issueData);
  const readme = ReadmeSchema.parse(readmeData);
  const bytes = Uint8Array.from(atob(readme.content.replace(/\s/g, "")), (c) => c.charCodeAt(0));
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!/Seeps/i.test(text) || !/Swamp/i.test(text) || !/Beads/i.test(text)) {
    throw new Error("README does not corroborate the configured Seeps demo; no task filed");
  }
  const status = text.split("\n").find((line) => line.startsWith("**Status:**"));
  if (!status) throw new Error("README has no demo status to corroborate; no task filed");
  const issueCount = issues.filter((i) => !i.pull_request && i.state === "open").length;
  const rationale = `README explicitly describes the demo status. A replayable runbook is a bounded next action; ${issueCount} open issues were observed but this policy does not infer their intent.`;
  return {
    readmeSha: readme.sha, issueCount,
    // The allowlisted issues endpoint is one default page, not a complete inventory.
    truncated: issues.length >= 30,
    rationale,
    task: {
      title: "Document a replayable Seeps agent loop and reconcile demo status",
      externalRef: `seeps:${REPO}:readme-agent-loop-runbook:v1`,
      description: `Why: ${rationale}\n\nEvidence: https://github.com/${REPO}/blob/main/README.md\nREADME blob SHA: ${readme.sha}\nObserved status: ${status.slice(0, 1500)}\n\nScope: document the exact on-Sprite prompt, Connector reads, Swamp run ID, durable Bead ID, replay and timeout outcomes. Reconcile README status with those executed results. Do not publish, change permissions, or write to GitHub.\n\nAcceptance: another authorized operator can repeat the run and find the same Bead; documentation distinguishes executed proof from planned work.`,
    },
  };
}

export const model = {
  type: "@maphew/seeps-compost", version: "2026.11.26.1",
  globalArguments: z.object({}).strict(),
  resources: {
    scan: { description: "Connector evidence, bounded decision and question outcome", schema: ScanSchema, lifetime: "infinite", garbageCollection: 30 },
  },
  methods: {
    scan: {
      description: "Read only the configured repo, record evidence, select one scoped task",
      arguments: ArgsSchema,
      execute: async (raw: unknown, context: { writeResource: (spec: string, name: string, value: Record<string, unknown>) => Promise<{ name: string }> }) => {
        const args = ArgsSchema.parse(raw);
        const paths = [`/repos/${REPO}`, `/repos/${REPO}/issues`, `/repos/${REPO}/contents/README.md`];
        const [metadata, issues, readme] = await Promise.all(paths.map((p) => readConnector(p)));
        const selected = chooseTask(metadata, issues, readme);
        const asksPublication = /\b(publish|public|publication)\b/i.test(args.prompt);
        const question = asksPublication ? "Which material may be prepared for publication? Reply with a description; no public write is authorized by this runner." : null;
        let answer: string | null = null;
        const questionId = question ? crypto.randomUUID() : null;
        if (question) {
          const directory = ".seeps-answers";
          await Deno.mkdir(directory, { recursive: true, mode: 0o700 });
          const deadline = Date.now() + args.questionTimeoutSeconds * 1000;
          await Deno.writeTextFile(`${directory}/${questionId}.json`, JSON.stringify({ question, deadline }), { createNew: true, mode: 0o600 });
          console.error(`QUESTION ${questionId} (${args.questionTimeoutSeconds}s deadline): ${question}`);
          console.error(`Answer in another Sprite console: python3 scripts/seeps.py answer ${questionId} 'material description'`);
          while (Date.now() < deadline) {
            try {
              const value = await Deno.readTextFile(`${directory}/${questionId}.txt`);
              if (value.length > 2000) throw new Error("Question answer exceeds 2000 characters");
              if (value.trim() && Date.now() < deadline) { answer = value.trim(); break; }
            } catch (error) { if (!(error instanceof Deno.errors.NotFound)) throw error; }
            await new Promise((resolve) => setTimeout(resolve, Math.min(200, Math.max(0, deadline - Date.now()))));
          }
        }
        const record = ScanSchema.parse({
          repository: REPO, prompt: args.prompt, observedAt: new Date().toISOString(),
          ...selected, paths, question, questionId, answer,
          questionOutcome: question ? (answer ? "answered" : "timed-out") : "not-needed",
          skippedAction: question ? (answer ? "Publication context recorded for follow-up; this runner has no publication capability. Independent runbook task continues." : "Publication preparation skipped: no scoped answer before the deadline. Independent runbook task continues.") : null,
        });
        const handle = await context.writeResource("scan", "scan", record);
        return { dataHandles: [handle] };
      },
    },
  },
};
