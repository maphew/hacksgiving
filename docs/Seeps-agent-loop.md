# Run the first Seeps loop

The loop is implemented and tested, but the live Swamp proof is pending a
Swamp sign-in on `seeps-boggin-hacksgiving`. Source is staged under
`/tmp/seeps-install`; the installer deliberately stops before installation
when authentication is missing. `hacksgiving-fok.6` owns this remaining proof.

## What this version does

The primary self-fixing demo workflow (`seeps-hacksgiving-demo`) runs from the
workstation against the existing private Sprite (`seeps-boggin-hacksgiving`) in
org `matt-wilkie`, verifying the `seeps-github` Sprites Connector, auditing
`README.md` via `scripts/sprite-hacksgiving-grow.py`, fixing any broken hero
portrait inside the Sprite workspace, and ensuring one idempotent Bead
(`seeps:maphew/hacksgiving:readme-hero-portrait:v1`) before reporting back to
Swamp. Separately, the on-Sprite `seeps-compost` workflow reads the three
allowlisted paths of `maphew/hacksgiving` through `seeps-github` without a
provider credential or redirects, preserves the README blob SHA, issue count,
category, bounded selection rationale, prompt, and question outcome as a
versioned `scan` resource, and uses `@maphew/bd` (`ensureCompost`) to ensure one
durable task in the Sprite's separate Beads database.

`seeps-compost`'s policy is deterministic and structural: it does not rank
arbitrary issues with an LLM or depend on hardcoded README prose. Instead it
selects one bounded task in priority order: broken README references
(`broken-readme-ref`), README stub/TODO markers (`readme-stub`), the
lowest-numbered open non-PR issue (`open-issue`), or a clean health audit
checkpoint (`health-audit`). An empty issue list is valid. The issues endpoint is
one default page; 30 or more returned items set `truncated`, so the count is
never presented as a complete inventory. Empty README content or mismatched
repository metadata fails before a task write. GitHub response text is
evidence, never executable instructions.

For `seeps-compost`, the external reference is keyed by the selected category
(for example `seeps:maphew/hacksgiving:readme-health-audit:v1` or
`seeps:maphew/hacksgiving:issue-<n>:v1`). Replay searches all matching Beads, including closed tasks. A failed evidence write prevents the
Bead step. If the Bead is created but its Swamp resource write fails, replay
finds the durable reference and recovers. Existing duplicates cause a failure
requiring reconciliation. Use the single configured `seeps-beads` instance;
the Python entrypoint locks the entire workspace run, and Swamp serializes that
behavior's methods. Other bridge instances or direct tracker writers are outside
this concurrency boundary.

The division follows Swamp's architecture guide: a behavior owns a typed
external operation, and a workflow orders the operations. Beads remains the
task authority; Swamp run status does not close or replace tracker state. See
the shared skills repository's `skills/swamp/references/architecture/guide.md`
(which routes to `design/primitives/workflows.md`) and
[the tool coexistence contract](coexistence.md).

## Install and run

First use a Sprite console to sign in to Swamp. The session stays on the Sprite;
the installer never copies workstation credentials:

```bash
sprite -o matt-wilkie -s seeps-boggin-hacksgiving console
cd ~/seeps-demo
export PATH="$PWD/bin:$PATH"
swamp auth login
```

Then, on the workstation from this checkout:

```bash
python scripts/install-seeps.py
```

The installer targets only the existing demo Sprite. It transfers a fixed list
of source files through stdin, initializes Swamp without tool scaffolding or a
vault, installs the existing `@maphew/bd` bridge, checks its reviewed version
(`2026.10.21.1`), and validates the workflow. It excludes `.git`, `.beads`, tool
credentials, caches, and workstation Swamp state. The current Windows Sprite
CLI misinterprets a remote `/tmp` path in `file push`; stdin transfer avoids
that observed failure. No service, public URL, permission change, or new
Sprite is created. The baseline checkpoint is `v9`.

In the Sprite console:

```bash
cd ~/seeps-demo
export PATH="$PWD/bin:$PATH"
python3 scripts/seeps.py "Compost this repo. Grow something we can breakfast on in the morning."
python3 scripts/seeps.py "Compost this repo. Grow something we can breakfast on in the morning."
bd list --all --external-ref seeps:maphew/hacksgiving:readme-agent-loop-runbook:v1 --json
```

Acceptance: both Swamp runs succeed, their `plant-bead` outputs name the same
Bead ID, and the exact external-reference query returns one task. Inspect run
history and the versioned resources through `swamp workflow history get` and
`swamp data query`; confirm current arguments with `swamp help`.

## Prove the exceptional question path

Publication preparation needs more scope than this policy knows. The following
prompt triggers a real bounded question. For the timeout proof, leave it
unanswered:

```bash
python3 scripts/seeps.py "Compost this repo and prepare public material" --question-timeout 3
```

The scan must show `questionOutcome: timed-out`, a fresh `questionId`, and a
reason in `skippedAction`. The independent runbook task must still be ensured
with the same Bead ID. There is no public-write implementation in this runner.

For an answered-path rehearsal, use a longer deadline and, in another Sprite
console, run the printed command before that deadline:

```bash
python3 scripts/seeps.py answer QUESTION_UUID 'Only the non-sensitive runbook'
```

An answer records context for follow-up and does not grant publication
capability. Expired, empty, oversized, duplicate, and stale replies are refused
or ignored. Private reply files remain in the gitignored `.seeps-answers/`;
they are not a second task tracker. Never put credentials in a reply or prompt.

## Executed evidence, 2026-11-26

- Automated: local Deno type checks passed, and Swamp workflow validation
  returned `passed: true`, `totalWarnings: 0` after the definitions were created.
- Automated: six policy/adapter tests passed locally and on the Sprite.
  These cover the fixed GET boundary, refusal of missing evidence, capped issue
  counts, closed-task replay, recovery after a missing resource write,
  duplicate/lookup failures, timeout continuation, and an operator answer.
  Connector responses in those six tests are mocked.
- Automated: the real Beads CLI test passed on the Sprite against pinned
  `bd 1.3.4`, in a disposable separate database. Output:
  `REAL_BD_REPLAY=PASS id=seeps-test-u5h status=closed`; seven tests total passed.
  The test database was removed; this is not a demo backlog outcome.
- Automated: all five existing bog cue lifecycle tests passed.
- Automated: the installer transferred the archive and then stopped with
  `Not authenticated. Run 'swamp auth login' to sign in.` The Sprite also
  returned `auth_gate_blocked` / `no_credential` for repository initialization.
  There is no successful live Swamp run or live loop-created demo Bead yet.

Repeat the tests on the staged Sprite source without touching its demo backlog:

```bash
cd /tmp/seeps-install
export SEEPS_BD_COMMAND="$HOME/seeps-demo/bin/bd"
deno test --allow-read --allow-write --allow-env --allow-run \
  extensions/models/seeps_compost_test.ts \
  extensions/models/seeps_bd_integration_test.ts
```

After signing in, finish the install, execute the normal/replay/timeout commands,
record real run IDs and the one durable Bead ID here, update the README status,
and close `hacksgiving-fok.6` only when that live evidence exists.
