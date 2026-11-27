/** Swamp-native stage narrator, soundscape cue emitter, and demo run reporter for Seeps Boggin. */
import { z } from "npm:zod@4.1.12";

export const CUE_TYPES = [
  "sprite",
  "inspect",
  "branches",
  "leaves",
  "grow",
  "plant",
  "report",
  "done",
  "fail",
  "cancel",
] as const;

export const SOUND_LAYERS = [
  "dripping",
  "slithering",
  "branches",
  "leaves",
  "growing",
  "settling",
] as const;

export const MOODS = ["dry", "delight", "hushed", "warn"] as const;

export type CueType = (typeof CUE_TYPES)[number];
export type SoundLayer = (typeof SOUND_LAYERS)[number];
export type Mood = (typeof MOODS)[number];

export const CUE_TO_LAYER: Record<CueType, SoundLayer> = {
  sprite: "slithering",
  inspect: "dripping",
  branches: "branches",
  leaves: "leaves",
  grow: "growing",
  plant: "growing",
  report: "settling",
  done: "settling",
  fail: "settling",
  cancel: "settling",
};

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function validateLoopbackStageUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:") {
    throw new Error(`stageUrl must use http:// on loopback (got ${url.protocol})`);
  }
  if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error(`stageUrl must target loopback only (got ${url.hostname})`);
  }
  return url;
}

const GlobalArgsSchema = z.object({
  stageUrl: z.string().default("http://127.0.0.1:8076"),
  timeoutMs: z.number().int().min(200).max(15000).default(3000),
});

// Swamp merges globalArguments into method arguments before validation, so do not use .strict() on method schemas.
const EmitArgsSchema = z.object({
  cue: z.enum(CUE_TYPES),
  behavior: z.string().min(1).max(120).default("swamp"),
  method: z.string().min(1).max(120).default("step"),
  label: z.string().min(1).max(160),
  detail: z.string().max(500).optional(),
  layer: z.enum(SOUND_LAYERS).optional(),
  workflowRunId: z.string().max(120).optional(),
});

const SpeakArgsSchema = z.object({
  text: z.string().trim().min(1).max(220),
  mood: z.enum(MOODS).default("dry"),
  cue: z.enum(CUE_TYPES).optional(),
  signaturePhrase: z.string().max(120).optional(),
  pauseAfterMs: z.number().int().min(0).max(15000).default(1800),
});

const ReportArgsSchema = z.object({
  spriteName: z.string().min(1).max(120),
  spriteUrl: z.string().max(300).default(""),
  repo: z.string().min(1).max(240),
  finding: z.string().min(1).max(1000),
  actionTaken: z.string().min(1).max(1500),
  verification: z.string().min(1).max(1500),
  beadId: z.string().max(120).default(""),
  notes: z.string().max(2000).default(""),
});

const EventResourceSchema = z.object({
  cue: z.enum(CUE_TYPES),
  layer: z.enum(SOUND_LAYERS),
  behavior: z.string(),
  method: z.string(),
  label: z.string(),
  detail: z.string().nullable(),
  workflowRunId: z.string().nullable(),
  emittedAt: z.string(),
  delivered: z.boolean(),
}).strict();

const NarrationResourceSchema = z.object({
  text: z.string(),
  mood: z.enum(MOODS),
  cue: z.enum(CUE_TYPES).nullable(),
  signaturePhrase: z.string().nullable(),
  pauseAfterMs: z.number().int(),
  spokenAt: z.string(),
  delivered: z.boolean(),
}).strict();

const ReportResourceSchema = z.object({
  spriteName: z.string(),
  spriteUrl: z.string(),
  repo: z.string(),
  finding: z.string(),
  actionTaken: z.string(),
  verification: z.string(),
  beadId: z.string().nullable(),
  notes: z.string().nullable(),
  summaryMarkdown: z.string(),
  reportedAt: z.string(),
  delivered: z.boolean(),
}).strict();

export async function postStage(
  stageUrl: string,
  path: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const base = validateLoopbackStageUrl(stageUrl);
  const target = new URL(path, base);
  try {
    const res = await fetcher(target.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    // Stage overlay may not be open during headless or CI runs; never block workflow execution.
    return false;
  }
}

export function buildReportMarkdown(args: z.infer<typeof ReportArgsSchema>): string {
  const lines = [
    `# Seeps Boggin · Demo Report`,
    "",
    `- **Sprite:** \`${args.spriteName}\`${args.spriteUrl ? ` (${args.spriteUrl})` : ""}`,
    `- **Repository:** \`${args.repo}\``,
    ...(args.beadId ? [`- **Bead:** \`${args.beadId}\``] : []),
    "",
    `## What needed growing`,
    args.finding,
    "",
    `## What grew`,
    args.actionTaken,
    "",
    `## Verification`,
    args.verification,
  ];
  if (args.notes.trim()) {
    lines.push("", "## Notes", args.notes.trim());
  }
  return lines.join("\n");
}

type StageContext = {
  globalArgs: z.output<typeof GlobalArgsSchema>;
  writeResource: (spec: string, name: string, value: Record<string, unknown>) => Promise<{ name: string }>;
  logger?: { info: (message: string, props: Record<string, unknown>) => void };
};

export const model = {
  type: "@maphew/seeps-stage",
  version: "2026.11.27.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    event: {
      description: "Swamp behavior activation event forwarded to the Seeps stage soundscape",
      schema: EventResourceSchema,
      lifetime: "7d",
      garbageCollection: 40,
    },
    narration: {
      description: "Generated in-character Seeps Boggin line delivered to the floating stage narrator",
      schema: NarrationResourceSchema,
      lifetime: "7d",
      garbageCollection: 40,
    },
    report: {
      description: "Structured summary of Sprite inspection, growth/fix, and verification results",
      schema: ReportResourceSchema,
      lifetime: "infinite",
      garbageCollection: 30,
    },
  },
  methods: {
    emit: {
      description: "Record a Swamp behavior activation and integrate its sound layer on the live Seeps stage",
      arguments: EmitArgsSchema,
      execute: async (raw: unknown, context: StageContext) => {
        const args = EmitArgsSchema.parse(raw);
        const cfg = GlobalArgsSchema.parse(context.globalArgs ?? {});
        const layer = args.layer ?? CUE_TO_LAYER[args.cue];
        const emittedAt = new Date().toISOString();
        const payload = {
          type: "behavior",
          cue: args.cue,
          layer,
          behavior: args.behavior,
          method: args.method,
          label: args.label,
          detail: args.detail ?? null,
          workflowRunId: args.workflowRunId ?? null,
          emittedAt,
        };
        const delivered = await postStage(cfg.stageUrl, "/api/stage/event", payload, cfg.timeoutMs);
        const record = EventResourceSchema.parse({
          cue: args.cue,
          layer,
          behavior: args.behavior,
          method: args.method,
          label: args.label,
          detail: args.detail ?? null,
          workflowRunId: args.workflowRunId ?? null,
          emittedAt,
          delivered,
        });
        context.logger?.info("Stage cue {cue} ({layer}): {label}", {
          cue: record.cue,
          layer: record.layer,
          label: record.label,
          delivered,
        });
        const handle = await context.writeResource("event", "latest-event", record);
        return { dataHandles: [handle] };
      },
    },
    speak: {
      description: "Speak a fresh in-character Seeps Boggin line on the floating stage overlay with natural pacing",
      arguments: SpeakArgsSchema,
      execute: async (raw: unknown, context: StageContext) => {
        const args = SpeakArgsSchema.parse(raw);
        const cfg = GlobalArgsSchema.parse(context.globalArgs ?? {});
        const spokenAt = new Date().toISOString();
        const payload = {
          text: args.text,
          mood: args.mood,
          cue: args.cue ?? null,
          signaturePhrase: args.signaturePhrase ?? null,
          pauseAfterMs: args.pauseAfterMs,
          spokenAt,
        };
        const delivered = await postStage(cfg.stageUrl, "/api/stage/speak", payload, cfg.timeoutMs);
        const record = NarrationResourceSchema.parse({
          text: args.text,
          mood: args.mood,
          cue: args.cue ?? null,
          signaturePhrase: args.signaturePhrase ?? null,
          pauseAfterMs: args.pauseAfterMs,
          spokenAt,
          delivered,
        });
        context.logger?.info("Seeps ({mood}): {text}", {
          mood: record.mood,
          text: record.text,
          delivered,
        });
        const handle = await context.writeResource("narration", "latest-narration", record);
        return { dataHandles: [handle] };
      },
    },
    report: {
      description: "Record the demo run report and signal completion to the Seeps stage",
      arguments: ReportArgsSchema,
      execute: async (raw: unknown, context: StageContext) => {
        const args = ReportArgsSchema.parse(raw);
        const cfg = GlobalArgsSchema.parse(context.globalArgs ?? {});
        const reportedAt = new Date().toISOString();
        const summaryMarkdown = buildReportMarkdown(args);
        const delivered = await postStage(
          cfg.stageUrl,
          "/api/stage/event",
          {
            type: "report",
            cue: "done",
            layer: "settling",
            behavior: "@maphew/seeps-stage",
            method: "report",
            label: `Finished growing in ${args.repo}`,
            detail: args.actionTaken,
            report: {
              spriteName: args.spriteName,
              spriteUrl: args.spriteUrl,
              repo: args.repo,
              finding: args.finding,
              actionTaken: args.actionTaken,
              verification: args.verification,
              beadId: args.beadId || null,
            },
            emittedAt: reportedAt,
          },
          cfg.timeoutMs,
        );
        const record = ReportResourceSchema.parse({
          spriteName: args.spriteName,
          spriteUrl: args.spriteUrl,
          repo: args.repo,
          finding: args.finding,
          actionTaken: args.actionTaken,
          verification: args.verification,
          beadId: args.beadId || null,
          notes: args.notes || null,
          summaryMarkdown,
          reportedAt,
          delivered,
        });
        context.logger?.info("Seeps report recorded for {repo} on {spriteName}", {
          repo: record.repo,
          spriteName: record.spriteName,
          beadId: record.beadId,
          delivered,
        });
        const handle = await context.writeResource("report", "latest-report", record);
        return { dataHandles: [handle] };
      },
    },
  },
};
