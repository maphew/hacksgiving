# Seeps Boggin

<img src="assets/seeps-boggin-portrait-02.png" width="220" height="220" alt="Seeps Boggin, a leafy bog creature with a curling root and a knowing smile">

**A safe, repeatable maintenance agent for neglected Git repositories.**

Point Seeps Boggin at an abandoned or half-finished repo. It inspects the repo read-only, picks **one** concrete loose end (a broken doc link, stub, uncommitted change, stale branch, or open issue), logs the evidence, and records **one** tracked task so you know exactly where to pick up next.

Built for [Fly.io Hacksgiving 2026](https://fly.io/hacksgiving/).

## Why it is worth a look

- **Safe by construction:** Reads repos locally or through an allowlisted API gateway that rejects everything else with HTTP `403` and keeps credentials out of the sandbox. Never edits files, commits, pushes, or publishes.
- **No backlog spam:** Re-running logs a fresh audit run and reuses the exact same tracked task instead of creating duplicates.
- **Stops cleanly at permission boundaries:** Ask for something out of bounds (like preparing public material) and it asks with a short timeout; if nobody answers, it records the skipped request and still completes the safe work.

## Watch the demo

- **Interactive showcase (74-second video, terminal replay, screenshots):** [maphew.github.io/hacksgiving](https://maphew.github.io/hacksgiving/)
- **Direct MP4 downloads:** [`demo-takes` release](https://github.com/maphew/hacksgiving/releases/tag/demo-takes)
- **Re-record the live cloud demo locally:**
  ```bash
  node scripts/record-hacksgiving-demo.mjs
  ```

## Try it yourself

### 1. 30-second browser preview (Node.js only, no accounts)

Opens a simulated local UI at <http://127.0.0.1:8076/> without touching any repo or requiring sign-in:

```bash
node demo/bog/server.mjs --port 8076 --open
# Windows PowerShell:
.\run.ps1
```

### 2. Run on one of your own local Git repos

Inspects any local Git repo read-only (no LLM API key required), logs an audit record, and files at most one task in that repo's tracker.

**Prerequisites:** `git`, Node.js, [Beads](https://github.com/gastownhall/beads) initialized in the target repo (`bd init`), and the [Swamp CLI](https://github.com/swamp-club/swamp) signed in (`swamp auth login`).

```bash
node scripts/seeps-local.mjs /path/to/your-repo
```

Run the same command twice to verify idempotent replay (new run ID, same task). To test the permission-boundary timeout:

```bash
node scripts/seeps-local.mjs /path/to/your-repo --prompt "Check this repo and prepare public material" --question-timeout 3
```

Inspect the saved audit log and task:

```bash
swamp workflow history get seeps-local --json
cd /path/to/your-repo && bd list --label seeps
```

You can also trigger the same local run from the browser UI at <http://127.0.0.1:8076/> under **Run on a local repo**.

## How it is built

| Role | Tool | What it does here |
| --- | --- | --- |
| Cloud sandbox | **Fly.io Sprites** | Runs the agent in an isolated Linux VM with no host credentials. |
| Scoped API proxy | **Sprites Connectors** | Allows read-only `GET` on three GitHub paths (`200`) and denies everything else (`403`) without placing tokens in the VM. |
| Workflow & audit log | **Swamp** | Executes deterministic scan-and-record steps and stores versioned run evidence. |
| Persistent task memory | **Beads (`bd`)** | Tracks the single resulting task in Git so repeat runs reuse the same item. |

## Go deeper

- [Staged demo walkthrough](docs/Hacksgiving-quest.md) - the theatrical runbook ("Breakfast from the Bog"), checkpoints, and replay rules.
- [Agent loop & tests](docs/Seeps-agent-loop.md) - deterministic task selection, timeout path, and test evidence.
- [Cloud sandbox setup](docs/Sprite-demo-bootstrap.md) - operator instructions for the Fly.io Sprite and Connector deployment.
- [Tool coexistence](docs/coexistence.md), [AGENTS.md](AGENTS.md), and [dev notes](docs/Dev-notes.md) - how Swamp and Beads share one repo, contributor conventions, and recovery notes.
- **Optional voice playback:** copy [`.env.example`](.env.example) to an untracked `.env` to add ElevenLabs keys for the local browser server (read server-side only; not required).

Built from [maphew/swamp-beads-starter](https://github.com/maphew/swamp-beads-starter). Code is available under the [MIT License](LICENSE).
