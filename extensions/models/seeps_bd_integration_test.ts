/** Real bd CLI contract in a disposable, separate database. No Swamp-run claim. */
import { bdJson, ensureTask } from "./seeps_bd.ts";

Deno.test("real bd: create once, replay once, and reuse after close", async () => {
  const directory = await Deno.makeTempDir({ prefix: "seeps-bd-test-" });
  const command = Deno.env.get("SEEPS_BD_COMMAND") ?? "bd";
  try {
    const init = await new Deno.Command(command, {
      args: ["init", "--prefix", "seeps-test", "--skip-agents", "--skip-hooks", "--quiet"],
      cwd: directory, stdout: "piped", stderr: "piped",
    }).output();
    if (!init.success) throw new Error(new TextDecoder().decode(init.stderr));
    const call = (args: string[]) => bdJson({ bdCommand: command, bdDir: directory }, args);
    const task = {
      title: "Disposable loop contract test",
      description: "Only in an isolated test database; never a project backlog item.",
      externalRef: "seeps:maphew/hacksgiving:integration-test:v1",
    };
    const first = await ensureTask(task, call);
    const second = await ensureTask(task, call);
    if (first.reused || !second.reused || first.issue.id !== second.issue.id) throw new Error("replay created a duplicate");
    await call(["close", first.issue.id, "--reason", "Contract test"]);
    const closed = await ensureTask(task, call);
    if (!closed.reused || closed.issue.status !== "closed" || closed.issue.id !== first.issue.id) throw new Error("closed-task replay failed");
    console.log(`REAL_BD_REPLAY=PASS id=${first.issue.id} status=${closed.issue.status}`);
  } finally {
    // directory is the exact test-created temporary directory, never a repo/worktree.
    await Deno.remove(directory, { recursive: true });
  }
});
