import { assertEquals, assertRejects, assertThrows } from "jsr:@std/assert@1.0.13";
import {
  CUE_TO_LAYER,
  buildReportMarkdown,
  model,
  postStage,
  validateLoopbackStageUrl,
} from "./seeps_stage.ts";

Deno.test("validateLoopbackStageUrl permits loopback HTTP and rejects remote hosts or HTTPS", () => {
  const ok = validateLoopbackStageUrl("http://127.0.0.1:8076");
  assertEquals(ok.hostname, "127.0.0.1");
  assertEquals(validateLoopbackStageUrl("http://localhost:8076").hostname, "localhost");

  assertThrows(() => validateLoopbackStageUrl("https://127.0.0.1:8076"));
  assertThrows(() => validateLoopbackStageUrl("http://example.com:8076"));
});

Deno.test("postStage succeeds on 200 and returns false gracefully when stage server is offline", async () => {
  let seenUrl = "";
  let seenBody = "";
  const delivered = await postStage(
    "http://127.0.0.1:8076",
    "/api/stage/event",
    { cue: "sprite", layer: "slithering" },
    1000,
    async (input, init) => {
      seenUrl = String(input);
      seenBody = String(init?.body ?? "");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  );
  assertEquals(delivered, true);
  assertEquals(seenUrl, "http://127.0.0.1:8076/api/stage/event");
  assertEquals(JSON.parse(seenBody).cue, "sprite");

  const offline = await postStage(
    "http://127.0.0.1:8076",
    "/api/stage/event",
    { cue: "inspect" },
    500,
    async () => {
      throw new TypeError("Connection refused");
    },
  );
  assertEquals(offline, false);
});

Deno.test("emit, speak, and report write Swamp resources and map cues to sound layers", async () => {
  assertEquals(CUE_TO_LAYER.sprite, "slithering");
  assertEquals(CUE_TO_LAYER.inspect, "dripping");
  assertEquals(CUE_TO_LAYER.branches, "branches");
  assertEquals(CUE_TO_LAYER.leaves, "leaves");
  assertEquals(CUE_TO_LAYER.grow, "growing");

  const written: Array<{ spec: string; name: string; value: Record<string, unknown> }> = [];
  const ctx = {
    globalArgs: { stageUrl: "http://127.0.0.1:1", timeoutMs: 250 },
    async writeResource(spec: string, name: string, value: Record<string, unknown>) {
      written.push({ spec, name, value });
      return { name };
    },
  };

  await model.methods.emit.execute(
    { cue: "grow", behavior: "@josh/sprites/sprite", method: "exec", label: "Growing a fix" },
    ctx,
  );
  assertEquals(written[0].spec, "event");
  assertEquals(written[0].value.layer, "growing");

  await model.methods.speak.execute(
    {
      text: "Slow roots hold best. Let's see what grew.",
      mood: "delight",
      cue: "grow",
      signaturePhrase: "Slow roots hold best.",
      pauseAfterMs: 2000,
    },
    ctx,
  );
  assertEquals(written[1].spec, "narration");
  assertEquals(written[1].value.mood, "delight");
  assertEquals(written[1].value.pauseAfterMs, 2000);

  await model.methods.report.execute(
    {
      spriteName: "seeps-boggin-hacksgiving",
      spriteUrl: "https://seeps-boggin-hacksgiving.sprites.app",
      repo: "maphew/hacksgiving",
      finding: "Stubbed quickstart section",
      actionTaken: "Filled in verified commands",
      verification: "node --test passed (10/10)",
      beadId: "hacksgiving-123",
    },
    ctx,
  );
  assertEquals(written[2].spec, "report");
  const md = buildReportMarkdown({
    spriteName: "seeps-boggin-hacksgiving",
    spriteUrl: "",
    repo: "maphew/hacksgiving",
    finding: "Stubbed section",
    actionTaken: "Grew section",
    verification: "Tests green",
    beadId: "hacksgiving-1",
    notes: "",
  });
  assertEquals(md.includes("## What grew"), true);
  assertEquals(md.includes("hacksgiving-1"), true);

  await assertRejects(async () => {
    await model.methods.speak.execute({ text: "   " }, ctx);
  });
});
