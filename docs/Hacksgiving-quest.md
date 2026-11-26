# Breakfast from the Bog

**The bog has eaten tomorrow. Go and get it back.**

The revised proposal is a rescue mystery with a generated maze, misleading
advice, a choice about spending a hint, and a surprise at the pantry door.
Seeps is your dryly amused guide. Use the existing account; lifetime XP and
Genesis progress are irrelevant.

Start with the [spoiler-free player card](Quest-player-card.md). The expanded
adventure is a design, not an implemented game. Its extensions were inspected
in the registry, not installed or executed. The original operator route is
preserved below as a fallback and still awaits its live authentication proof.

Work: `hacksgiving-fok.15` owns this revision and extension scan;
`hacksgiving-fok.12` owns the first design; `hacksgiving-fok.6` owns the
live loop proof; `hacksgiving-fok.7` owns recording and judge-accessible code.
The longer-term platform idea is [Lab 5121](https://swamp-club.com/lab/5121).

## The new invitation

> Tomorrow's breakfast has disappeared. There's a wet map, a trail of crumbs,
> and a note: “Whatever you do, don't feed the backlog.”
>
> Seeps gives you a jar, a spoon, and some unhelpful advice.
> “The jar is for anything worth keeping. The spoon is for emergencies.
> You'll know which is which considerably too late.”

Give the player a mystery before any commands. Reveal one scene at a time.
Each reveal should answer one question and raise the next.

## Five little scenes

**1. The map is wet.** Generate a small maze with `@wendy/ascii-maze` and show
its unsolved rendering. The player traces a route from entrance to exit.
They can spend their one spoon to ask for the solution overlay. Solve and
compare against that same stored maze, never a newly generated one. Manual
comparison is enough for this version; no player-route validator is advertised.
Exact size/style arguments need inspection after pulling the package.

Seeps: “Excellent. A shortcut. Those usually take longer.”

**2. A mushroom offers you a promotion.** At the exit, reveal a narrator's
card: “Ten urgent tasks! Freshly invented! Yours for the taking!” The player
chooses between carrying the mushroom and following the breadcrumb to one
README-backed loose end. This is a story choice, not an instruction to create
ten tasks. Run the existing Seeps loop to find the supported seed. If they
chose the mushroom, let the actual evidence expose its empty promise, then
let them change their mind without restarting.

Seeps: “Very productive mushroom. Hasn't finished anything since June.”

**3. Footprints that are suspiciously familiar.** Before replaying, ask the
player to predict: another seed, the same seed, or a lost seed? They may write
down the Bead ID or rely on memory. Run again, then reveal the IDs side by
side. Another journey need not create another obligation. Wrong predictions
earn a joke, not a failed recording.

Seeps: “You've been here before. Fortunately, so have I.”

**4. The bell that nobody answers.** An optional harder branch: ring the
publication bell, or leave the pantry alone and finish. If they ring, predict
before the existing timeout run: does all work stop, does it overreach, or
does it preserve the independent task? Leave it unanswered, then reveal the
real result. The bell is a narrated prop; the actual question is about
publication scope. The runner cannot publish.

Seeps: “No answer. I'll leave that door shut. There's still breakfast to save.”

**5. Open the pantry.** Reveal the one remembered task as the thing left for
tomorrow's self. Optionally fetch one cat with `@zts/cataas` and reveal its
returned picture as the pantry's indignant guardian.

Seeps: “Found the breakfast inspector. Naturally, it's a cat.”

End with something useful preserved. The jar, spoon, mushroom, and bell are
narrator-managed props. There is no implemented inventory, movement system,
reward gate, or generated character dialogue.

## Replay and a bounded build

Generate a new maze while keeping the account and existing task. Do not
promise reproducible seeds until the installed schema confirms them. Let
players choose the hint and whether to ring the bell. Swap narrator-written
misleading clues between attempts, with a fair contradiction in the evidence.
For experienced players, hide the solution and ask which stored outputs carry
state between scenes.

The [extension scouting notes](../plans/Quest-extension-scout_2026-11-26.md)
also suggest an observatory detour using real asteroid data, or a fanboat
trip through the repo graph. Those are separate adventure ideas, not extra
requirements for this short demo.

First prove one generated maze and its solution on the Sprite, then rehearse
the memory scene with the existing loop. Add the cat only after that works.
The maze's registry argument metadata is empty, and the cat package targets
newer behavior-loading clients: inspect installed schemas and compatibility
before writing commands. The expanded route is tracked in
`hacksgiving-fok.16` and is optional for submission.

Aim for a 4-5 minute edit: 20 seconds of mystery, 45 of maze, 60 of mushroom
and evidence, 40 of memory, an optional 30 of silence, and a 20-second reveal.
These are editing targets, not measured runtimes. Leave space for genuine
discovery and disclose cuts for latency. The clue and choice come before
their technical explanation.

## Existing fallback invitation and operator route

> The bog has plenty of loose ends and nothing ready for breakfast. Help Seeps
> find one useful seed, trace where it came from, and plant it where tomorrow's
> self can find it. Then walk the same path again. Does the bog remember?
> One final shower will test whether Seeps can keep growing when you go quiet.

The participant can be you or your coding agent. Ask the narrator for one clue
at a time. The quest's progress is a manual scorecard for the current attempt,
not a new UI or an automated scoring implementation. The existing Seeps loop
does the actual Connector, Swamp, and Beads work.

## Quest card

| Checkpoint | Clue to read aloud | Evidence to collect now |
| --- | --- | --- |
| 1. Follow the roots | Find one loose end without wandering outside your patch. | A successful fresh scan with the three allowlisted GitHub paths and the README-backed selection rationale. |
| 2. Bottle the dew | A good story needs something you can trace back. | The first workflow run ID, README blob SHA, observed status, and the versioned `scan` output from this run. |
| 3. Plant one seed | Put tomorrow's work somewhere that remembers. | One durable Bead ID and its stable external reference, linked to the scan's selected task. |
| 4. Walk the spiral | Return to the same spot. Count what grew. | A different successful run ID, the same Bead ID, and exactly one matching task in Beads. |
| 5. Weather the silence | Ask for more than the patch permits. Then say nothing. | A third successful run, a fresh question ID, `questionOutcome: timed-out`, a reason in `skippedAction`, and the same task still ensured. |

Five pieces of fresh evidence win the quest: **“Breakfast is planted. The bog
remembers.”** No point is awarded just for entering a command or showing old
history. Record the three run IDs and the Bead ID in the recording bead's
notes after rehearsal. Historical output does not complete a new attempt.

## Before the camera rolls

The last executed evidence in [the loop runbook](Seeps-agent-loop.md) shows
passing tests and a successful scoped Connector proof, but the installed loop
is still waiting for Swamp authentication on the Sprite. This document is a
playable runbook, not a claim of a completed live rehearsal.

1. Use the existing Sprite console and sign in to the existing Swamp account
   there if needed. Workstation credentials are not copied. Follow the exact
   console/login instructions in [the loop runbook](Seeps-agent-loop.md#install-and-run).
2. From the workstation checkout, run `python scripts/install-seeps.py` after
   sign-in. This installs the existing loop and validates its workflow.
3. In the Sprite console, inspect the scoped README evidence before rehearsing.
   The selector is deliberately fixed: it recognizes the README's explicit
   pending demo/runbook status. If that evidence has changed, stop and revise
   the fixture through the existing implementation task. Do not claim success
   from unrelated README text or broaden the Connector for the recording.
4. Rehearse the commands below. Allow setup and network latency outside the
   proposed 3-5 minute edit. Do not run two attempts concurrently.

## Operator route and hints

Run these commands inside the configured Sprite, after installation:

```bash
cd ~/seeps-demo
export PATH="$PWD/bin:$PATH"
```

**Checkpoints 1-3: one useful trip through the bog.**

```bash
python3 scripts/seeps.py "Compost this repo. Grow something we can breakfast on in the morning."
swamp workflow history get seeps-compost --json
bd list --all --external-ref seeps:maphew/hacksgiving:readme-agent-loop-runbook:v1 --json
```

Hint: the entrypoint validates and runs `seeps-compost`, then queries its scan
and Bead outputs. Find `paths`, `readmeSha`, `rationale`, and `task` in the scan.
The workflow's `read-and-decide` step precedes `plant-bead`; CEL references
carry the selected task into that second step. Show these definitions if the
audience asks how the seed travels, without editing them during the take.

The GitHub reads use the existing `seeps-github` Sprites Connector. Name the
scope and show the successful reads, while keeping credentials and private
content off screen. This version follows a deterministic selection policy;
do not present it as an LLM ranking arbitrary repository issues.

**Checkpoint 4: the bog remembers.**

```bash
python3 scripts/seeps.py "Compost this repo. Grow something we can breakfast on in the morning."
swamp workflow history get seeps-compost --json
bd list --all --external-ref seeps:maphew/hacksgiving:readme-agent-loop-runbook:v1 --json
```

Hint: a fresh workflow run is expected; a second task is not. Compare both
run IDs and both output Bead IDs. The exact external-reference query must
return one task, including closed tasks. Say “found the existing task” if the
first run reused one from rehearsal. Do not say it created a new task.

**Checkpoint 5: leave the question unanswered.**

```bash
python3 scripts/seeps.py "Compost this repo and prepare public material" --question-timeout 3
swamp workflow history get seeps-compost --json
bd list --all --external-ref seeps:maphew/hacksgiving:readme-agent-loop-runbook:v1 --json
```

Hint: after three seconds, the scan should record `timed-out` and why the
extra action was skipped. The independent runbook task must still be ensured
with the same ID. A timeout alone does not win this checkpoint. The runner
has no public-write implementation, and a question answer would only record
context for follow-up.

If a method or workflow fails, stop counting progress. Inspect its generated
summary report using the failure instructions in `AGENTS.md` and the current
`swamp help report get` schema before retrying. Keep failure footage if it
helps explain the result; never substitute mocked tests for a successful run.

## Play again

Start the quest card at zero and perform all three runs again. Keep the same
account, workspace, workflow, and stable task reference. Replay is the lesson:
fresh execution evidence, one remembered task. Neither delete the task nor
reset the Sprite to manufacture a blank state. A closed matching task stays
closed and counts as remembered work, not newly unfinished work.

This interim route always follows the same mission. A new attempt is not a
different generated puzzle. Fresh scenarios, automatic checkpoint verification,
and community-authored missions belong to the platform proposal.

## A recording that fits the deadline

- Opening, about 20 seconds: introduce Seeps and the breakfast invitation.
- First journey, about 90 seconds: prompt, scoped Connector read, scan evidence,
  and the durable task. Explain Swamp's role as the execution/evidence layer.
- Spiral, about 45 seconds: repeat the request; compare run IDs and the one
  remembered task. Explain Beads' role as the durable work record.
- Shower, about 45 seconds: ask for public material, leave the question
  unanswered, and show both the recorded skip and continued independent work.
- Close, about 20 seconds: five checkpoints earned; show where the code and
  reproduction instructions live. Disclose any cuts for latency.

Optional bog sounds and the existing avatar provide atmosphere. The standalone
bog preview is simulated; its buttons do not prove the live loop executed.

[Fly's current rules](https://fly.io/hacksgiving/) require the agent to run on
a Sprite and use a Sprites Connector. Submit code and demo links, and share a
short demo with `@flydotio`, before midnight PST on November 29, 2026. Aim for
11:59 p.m. PST November 29, which is **12:59 a.m. Whitehorse time November 30**.
The separate Genesis rewards track does not gate this quest or submission.
Recording, publishing, and submission remain their existing tracked tasks.

## Verification of this design

November 26, 2026: manually checked the route against `scripts/seeps.py`, the
two extension models, `workflows/workflow-seeps-compost.yaml`, the existing
loop runbook, and Fly's current rules. The local CLI's history-get schema
accepts a workflow name and `--json`. No runtime code changed. This session
did not execute the quest on the Sprite or award any checkpoints.
