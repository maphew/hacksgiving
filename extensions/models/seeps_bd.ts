/** Add stable external-reference replay protection to the existing Beads bridge. */
import { join } from "node:path";
import { z } from "npm:zod@4.1.12";
import { TaskSchema } from "./seeps_compost.ts";

// Swamp merges model globalArguments into method arguments before validation, so do not use .strict() here.
export const LocalEnsureSchema = z.object({
  repoPath: z.string().min(1),
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(12000),
  externalRef: z.string().startsWith("seeps:local:"),
});

type Config = { bdCommand?: string; bdDir?: string };
export async function bdJson(config: Config, args: string[]): Promise<unknown> {
  const result = await new Deno.Command(config.bdCommand ?? "bd", {
    args: [...args, "--json"], cwd: config.bdDir ?? ".", stdout: "piped", stderr: "piped",
    signal: AbortSignal.timeout(30000),
  }).output();
  if (!result.success) throw new Error(`bd ${args[0]} failed (${result.code}): ${new TextDecoder().decode(result.stderr).slice(0, 2000)}`);
  return JSON.parse(new TextDecoder().decode(result.stdout));
}

const RawIssue = z.object({
  id: z.string().min(1), title: z.string(), description: z.string().optional(),
  status: z.string(), priority: z.number().int().min(0).max(4), issue_type: z.string(),
  created_at: z.string(), updated_at: z.string(), created_by: z.string().optional(),
  owner: z.string().optional(), labels: z.array(z.string()).optional(),
  external_ref: z.string().optional(),
  dependency_count: z.number().int().optional(), dependent_count: z.number().int().optional(),
  comment_count: z.number().int().optional(),
});
export type BdCall = (args: string[]) => Promise<unknown>;

async function ensureValidatedTask(
  task: { title: string; description: string; externalRef: string },
  call: BdCall,
) {
  const existing = z.array(RawIssue).parse(await call([
    "list", "--all", "--limit", "0", "--external-ref", task.externalRef,
  ]));
  if (existing.length > 1) throw new Error("Duplicate external references already exist; reconcile them manually");
  if (existing[0]) return { issue: existing[0], reused: true };
  const issue = RawIssue.parse(await call([
    "create", "--title", task.title, "--description", task.description,
    "--type", "task", "--priority", "2", "--labels", "seeps,compost",
    "--external-ref", task.externalRef,
  ]));
  if (issue.external_ref !== task.externalRef) throw new Error("Created issue did not preserve the replay reference");
  return { issue, reused: false };
}

/** Called under the one configured seeps-beads behavior lock. Includes closed work. */
export async function ensureTask(raw: unknown, call: BdCall) {
  return await ensureValidatedTask(TaskSchema.parse(raw), call);
}

/** Local repo variant: ensures one idempotent Bead inside a local repo's .beads/ database. */
export async function ensureLocalTask(raw: unknown, call: BdCall) {
  return await ensureValidatedTask(LocalEnsureSchema.parse(raw), call);
}

function toIssueResource(issue: z.infer<typeof RawIssue>) {
  return {
    id: issue.id, title: issue.title, description: issue.description ?? null,
    status: issue.status, priority: issue.priority, issueType: issue.issue_type,
    owner: issue.owner ?? null, createdAt: issue.created_at,
    createdBy: issue.created_by ?? null, updatedAt: issue.updated_at,
    dependencyCount: issue.dependency_count ?? 0, dependentCount: issue.dependent_count ?? 0,
    commentCount: issue.comment_count ?? 0,
    labels: issue.labels ?? [], truncated: false,
  };
}

export const extension = {
  type: "@maphew/bd",
  methods: [{
    ensureCompost: {
      description: "Ensure the scoped compost task once, including closed tasks on replay",
      arguments: TaskSchema,
      execute: async (raw: unknown, context: {
        globalArgs: Config;
        writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
        logger: { info: (message: string, props: Record<string, unknown>) => void };
      }) => {
        const { issue, reused } = await ensureTask(raw, (args) => bdJson(context.globalArgs, args));
        const handle = await context.writeResource("issue", `issue-${issue.id}`, toIssueResource(issue));
        context.logger.info(reused ? "The bog remembers: {id}" : "Planted Bead {id}", { id: issue.id, reused });
        return { dataHandles: [handle] };
      },
    },
    ensureLocalCompost: {
      description: "Ensure one idempotent compost task in a local repository's .beads/ database",
      arguments: LocalEnsureSchema,
      execute: async (raw: unknown, context: {
        globalArgs: Config;
        writeResource: (spec: string, name: string, data: Record<string, unknown>) => Promise<{ name: string }>;
        logger: { info: (message: string, props: Record<string, unknown>) => void };
      }) => {
        const args = LocalEnsureSchema.parse(raw);
        let hasBeads = false;
        try {
          hasBeads = (await Deno.stat(join(args.repoPath, ".beads"))).isDirectory;
        } catch {
          hasBeads = false;
        }
        if (!hasBeads) {
          throw new Error(
            `Target repository does not have Beads initialized (.beads/ not found in ${args.repoPath}). Run 'bd init' first.`,
          );
        }
        const localConfig: Config = { bdCommand: context.globalArgs.bdCommand, bdDir: args.repoPath };
        const { issue, reused } = await ensureLocalTask(args, (bdArgs) => bdJson(localConfig, bdArgs));
        const handle = await context.writeResource("issue", `issue-${issue.id}`, toIssueResource(issue));
        context.logger.info(reused ? "The bog remembers: {id}" : "Planted Bead {id}", {
          id: issue.id,
          reused,
          repoPath: args.repoPath,
        });
        return { dataHandles: [handle] };
      },
    },
  }],
};
