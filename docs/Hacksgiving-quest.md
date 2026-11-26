# Breakfast from the Bog

**A repeatable five-checkpoint scavenger hunt with Seeps Boggin.**
Aim for a 3-5 minute recorded run after setup and rehearsal. Use the existing
Swamp account and existing demo Sprite. Each attempt earns its own five pieces
of evidence; lifetime XP and Genesis progress are irrelevant.

Work: `hacksgiving-fok.12` owns this quest design; `hacksgiving-fok.6` owns the
live loop proof; `hacksgiving-fok.7` owns recording and judge-accessible code.
The longer-term platform idea is [Lab 5121](https://swamp-club.com/lab/5121).

## The invitation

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
