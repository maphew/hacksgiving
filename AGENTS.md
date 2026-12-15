<!-- BEGIN swamp managed section - DO NOT EDIT -->
# Swamp

This repository is managed with [swamp](https://github.com/swamp-club/swamp).

## Rules

1. **Search before you build.** To use a behavior the repo already has, run it — `swamp behavior list <keyword> --json` shows its methods and arguments. When building new automation for AWS, APIs, or any external service: (a) search community extensions with `swamp extension search <query>` — prefer `@swamp/*` official extensions first, (b) search local/installed types with `swamp behavior type search <query>`, (c) if a community extension exists, install it with `swamp extension pull <package>` instead of building from scratch, (d) extend an existing type if it covers the domain but lacks the method you need, (e) only create a custom extension behavior in `extensions/models/` as a last resort. Use the `swamp` skill for guidance. The `command/shell` behavior is ONLY for ad-hoc one-off shell commands, NEVER for wrapping CLI tools or building integrations.
2. **Extend, don't be clever.** When a behavior covers the domain but lacks the method you need, extend it with `export const extension` — don't bypass it with shell scripts, CLI tools, or multi-step hacks. One method, one purpose. Use `swamp behavior type describe <type> --json` to check available methods.
3. **Use the data model.** Once data exists in a behavior (via `lookup`, `start`, `sync`, etc.), reference it with CEL expressions. Don't re-fetch data that's already available.
4. **CEL expressions everywhere.** Wire behaviors together with CEL expressions. Always prefer `data.latest("<name>", "<dataName>").attributes.<field>` over the deprecated `model.<name>.resource.<spec>.<instance>.attributes.<field>` pattern.
5. **Verify before destructive operations.** Always `swamp behavior get <name> --json` and verify resource IDs before running delete/stop/destroy methods.
6. **Prefer fan-out methods over loops.** When operating on multiple targets, use a single method that handles all targets internally (factory pattern) rather than looping N separate `swamp behavior run` calls against the same behavior. Multiple parallel calls against the same behavior contend on the per-behavior lock, causing timeouts. A single fan-out method acquires the lock once and produces all outputs in one execution. Check `swamp behavior type describe` for methods that accept filters or produce multiple outputs.
7. **Extension npm deps are bundled; pin them.** Swamp's bundler inlines all npm packages (except zod) into extension bundles at bundle time. When the extension has a `deno.json`, the `deno.lock` beside it decides which versions are bundled; otherwise the registry's current release does. Always pin explicit versions in `npm:` and `jsr:` import specifiers (e.g., `npm:lodash-es@4.17.21`) — `swamp extension push` warns on unpinned and range specifiers.
8. **Reports for reusable data pipelines.** When the task involves building a repeatable pipeline to transform, aggregate, or analyze behavior output (security reports, cost analysis, compliance checks, summaries), create a report extension. Use the `swamp` skill for guidance.
9. **"Workflow" means a swamp workflow.** In this repository the word "workflow" (and "create/run/execute/validate/debug workflow", "automate", "orchestrate", "automated/nightly job") refers to a swamp workflow — a declarative YAML DAG of behavior-method steps authored via `swamp workflow create`. Load and follow the `swamp` skill for these requests. Do NOT interpret these as a request to build an agent task list, spin up worktrees, or schedule a cron/remote agent. Only use those orchestration mechanisms when the user explicitly names one (e.g. "task list", "subagent", "worktree", "cron", "remote agent") or explicitly asks you to do the work yourself step by step rather than author a swamp workflow.
10. **Use swamp, don't bypass it.** Always work through swamp commands — don't go around them with raw shell tools. Use `swamp data query` to find data, not `grep`/`find` on `.swamp/` files. Use behavior methods to interact with resources, not `curl`/`aws`/`gcloud`/`kubectl` when a behavior type already wraps that API — check with `swamp behavior type search`. Learn a behavior's methods and arguments from `swamp behavior list <keyword> --json` or `swamp behavior type describe <type> --compact --json`; use `swamp help` for a flag you have not seen or when a command is rejected, not guesswork. Composing with swamp output is fine (e.g. piping `--json` through `jq`) — the anti-pattern is bypassing swamp entirely.
11. **Inspect reports after failures.** When a behavior method or workflow run fails, inspect its generated reports before retrying or changing definitions. Reports run even on failure and capture structured diagnostics — error messages, execution status, arguments, and data output pointers. Use `swamp report get @swamp/method-summary --model <model> --json` for method failures or `swamp report get @swamp/workflow-summary --workflow <workflow> --json` for workflow failures. Run `swamp help report get` to confirm current retrieval syntax.

## Skills

**IMPORTANT:** Always load swamp skills, even when in plan mode. The skills provide
essential context for working with this repository.

- `swamp` - Swamp CLI — behaviors, workflows, data, vaults, extensions, publishing, repos, reports, issues, and troubleshooting
- `swamp-getting-started` - Interactive onboarding for new swamp users

## Getting Started

If you were asked to read a task brief under `tasks/` (a file whose first
line is `<!-- swamp start brief v1 -->`), read that brief, then invoke the
`swamp-getting-started` skill and follow it from its brief entry point.

If the user is new to swamp or asks to get started, or a swamp command you
run shows this repository has no behaviors yet, invoke the
`swamp-getting-started` skill. It checks for existing behaviors itself and walks
new users through an interactive onboarding tutorial.

Otherwise, use the `swamp` skill to work with swamp behaviors.

## Commands

Use `swamp --help` to see available commands. For a machine-readable JSON
schema of the CLI (commands, options, arguments) intended for agent
consumption, run `swamp help [<command>...]` — e.g. `swamp help` returns
the full tree, and `swamp help behavior run` scopes to a subtree.

Behaviors (formerly models) are managed with `swamp behavior` — e.g.
`swamp behavior run <name> <method>` (or
`swamp behavior run @<type> <method> <name>` to run against a type
directly). Every `swamp model …` spelling remains supported.
<!-- END swamp managed section -->

# Agent Instructions

This repository is a **starter layout for running `bd` (beads) and `swamp`
side by side**. The two tools overlap in exactly one place — "what is the work
and who is doing it" — and this file is where that boundary is declared.

> **Reading order**: this section (the contract) → the managed Beads block below
> → `README.md` → `docs/coexistence.md`.
> For swamp behaviour, run `swamp --help` / `swamp help <cmd>` or load the
> `swamp` skill. For beads, run `bd prime`.
>
> **This is the only instruction file in the repo.** `CLAUDE.md` is a one-line
> `@AGENTS.md` include and nothing else; other tools read `AGENTS.md` directly.
> Don't add rules to `CLAUDE.md`, and don't duplicate this file's text anywhere.
> swamp is enrolled as `--tool codex` for exactly this reason: it writes its
> managed block here, not into `CLAUDE.md`.

## The contract (unmanaged — humans and agents may edit this section)

Apply this before acting on either tool's generated block (swamp's sits above,
beads' below). When they disagree, this section wins; when this section is
silent, the managed blocks apply.

1. **Task tracking: `bd`.** Every unit of work is a bead. `bd ready` to find
   work, `bd update <id> --claim` to take it, `bd close <id>` when done,
   `bd create` for follow-ups discovered mid-flight. Do **not** keep a
   markdown TODO list, and do **not** use agent-internal task lists (TodoWrite,
   TaskCreate) for project work that outlives the session.
2. **Automation: `swamp`.** Behaviors (typed resources + methods), workflows
   (YAML DAGs), data (versioned snapshots), vaults (secrets). "Workflow",
   "automate", "orchestrate", "nightly job" all mean a **swamp workflow** —
   not an agent task list, not a cron agent, not a worktree.
3. **`tasks/` is swamp's, `plans/` is ours.** A file under `tasks/` whose first
   line is exactly `<!-- swamp start brief v1 -->` was written by `swamp start`
   and is a **launch brief for one agent session**, not a backlog item. Read the
   brief you were named and no other file in `tasks/`. Human planning docs,
   design notes, and scratch space go in `plans/`.
4. **No duplicate tracking.** If work is in a bead, do not also open a swamp
   task brief for it, and vice versa. A brief exists only because someone ran
   `swamp start` to launch an agent *for that bead's work*.
5. **Secrets: `swamp vault`, never `bd remember`.** `bd remember` and
   `bd memories` are for durable project knowledge (conventions, gotchas,
   decisions). Credentials, tokens, and anything sensitive go in the swamp
   `default` vault via `swamp vault put`. Never in a bead, a brief, a memory,
   or a commit.
6. **Git and Beads sync authority.** Always commit and push in-scope project
   changes before handing off, even if the bead remains open (fast-forward only;
   never force-push), and run `bd sync` automatically to sync Beads updates to
   `refs/dolt/data`. Ask before making the repo public.
7. **Session close.** Close completed beads, file follow-ups, run relevant checks,
   run `bd sync`, and report the commit, `git status`, and blockers.
8. **swamp needs an account.** Every `swamp` command is gated on swamp-club
   sign-in (`swamp auth login`, or `SWAMP_API_KEY` + `SWAMP_SIGNIN_TOKEN` in
   CI). `bd` works offline. Never put a `bd` call inside a headless swamp
   workflow step that cannot authenticate.
9. **Don't tune swamp by disabling it.** Prefer `swamp behavior`/`swamp workflow`
   over raw `curl`/`aws`/`gcloud` when a behavior type covers the API. If you
   must bypass, say so in a note on the bead.
10. **One instruction file.** Rules live in this file only. `CLAUDE.md` is the
    `@AGENTS.md` include; generated blocks (`swamp managed section`,
    `BEADS INTEGRATION`) belong to their tools — edit outside them, never inside.
    Re-normalize with `scripts/setup.sh` if a tool adds a second block.
11. **GitHub CLI account: `seeps-boggin`.** Run all `gh` actions in this repo
    under the `seeps-boggin` account unless otherwise specified. Do **not** run
    `gh auth switch --user seeps-boggin` (that flips the global active account
    and breaks other repos). Instead, scope `GH_TOKEN` per command or shell
    session: `GH_TOKEN=$(gh auth token --user seeps-boggin) gh ...` in bash, or
    `$env:GH_TOKEN = gh auth token --user seeps-boggin` in PowerShell.
12. **Screencast dailies for every work session.** All substantive work on
    Hacksgiving must leave post-production screencast material. Full studio
    renders (`scripts/record-hacksgiving-demo.mjs`, with narration and swamp
    ambience) are **Master Takes**. Routine coding sessions do not need a full
    narrated render; instead, capture lightweight **Session Dailies** via
    `scripts/capture-daily.mjs` (a redacted `.cast` terminal reel, 2-5 key
    stills, and a `daily.json` beat sheet tied to the bead under
    `recordings/dailies/<slug>/`, with lightweight previews registered in
    `site/takes.json`). That way any session can be cut into a full video in
    post-production later.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:1105d646 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/core-concepts/sync-concepts.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->
