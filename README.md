# Seeps Boggin

<img src="assets/seeps-boggin-portrait-02.png" width="320" height="320" alt="Seeps Boggin, a leafy bog creature with a curling root and a knowing smile">

**Compost your abandoned side projects. Grow one useful thing by the morning.**

Seeps Boggin is a personal agent experiment for [Fly.io Hacksgiving 2026](https://fly.io/hacksgiving/). Give them a loose end and a bounded patch to work in. They gather evidence, plant a next action where it can be found again, and remember what they already planted.

The demo, **Breakfast from the Bog**, runs on a Sprite. A Sprites Connector provides scoped GitHub reads, Swamp records evidence and runs the steps, and Beads keeps the resulting task. Repeating the same run reuses the task. If a request needs publication scope and nobody answers before the deadline, Seeps records the skipped action and continues the independent work.

## Watch the demo

Record or replay the headless Hacksgiving screencast (`scripts/record-hacksgiving-demo.mjs`), which spins up a fresh Fly.io Sprite, proves the scoped Sprites Connector boundary (`200` allow / `403` deny), opens the live Swamp Serve dashboard, acts on Beads in the khipu, and checks the Swamp Club leaderboard:

- **Live demo showcase (GitHub Pages):** [maphew.github.io/hacksgiving](https://maphew.github.io/hacksgiving/)
- **Demo repository & release MP4s:** [github.com/maphew/hacksgiving](https://github.com/maphew/hacksgiving) ([`demo-takes` release](https://github.com/maphew/hacksgiving/releases/tag/demo-takes))
- **Reproduce locally (keeps every take as `*-takeNN.mp4`):**
  ```bash
  node scripts/record-hacksgiving-demo.mjs
  ```

# Explore the demo

- [Breakfast from the Bog](docs/Hacksgiving-quest.md): five checkpoints, commands, replay rules, and a recording route.
- [Agent loop](docs/Seeps-agent-loop.md): implementation, scope, installation, and test evidence.
- [Sprite bootstrap](docs/Sprite-demo-bootstrap.md): the existing demo infrastructure and Connector setup. These are operator instructions for the owner's deployment, not a one-command installer for a new account.
  
  

## Try local simulated

The browser rehearsal simulates activity and does not contact the agent or require an account. Run from repository root:

```bash
node demo/bog/server.mjs --port 8076 --open
# Or on Windows PowerShell:
.\run.ps1
```

It will open <http://127.0.0.1:8076/> and try **Start → Plant → Complete**. Ambience is opt-in and voice clips are optional.

## Try local with your repo

Run the real `seeps-local` Swamp workflow against any local Git repository you own that has Beads initialized (`.beads/`). Seeps reads your repository read-only (no LLM key required), picks one deterministic loose end (README stubs, uncommitted changes, stashes, unmerged branches, or `FIXME`/`TODO` markers), records evidence in Swamp, and plants at most one idempotent Bead in your target repo. It never edits files, commits, pushes, or publishes.

**Prerequisites:** `git`, Node.js, Beads (`bd`), and the Swamp CLI signed in (`swamp auth login`). If your target repository does not use Beads yet, run `bd init` inside it first; Seeps refuses to write without `.beads/`.

### From the CLI

From this repository root:

```bash
node scripts/seeps-local.mjs /path/to/your-repo
```

Run the same command a second time to test replay: Swamp records a new workflow run ID while Beads reuses the exact same task (`The bog remembers`).

Inspect the recorded evidence and planted task:

```bash
swamp workflow history get seeps-local --json
cd /path/to/your-repo && bd list --label seeps
```

To test the bounded publication-scope timeout path (records `questionOutcome: timed-out` and `skippedAction`, while still ensuring the independent local task):

```bash
node scripts/seeps-local.mjs /path/to/your-repo --prompt "Compost this repo and prepare public material" --question-timeout 3
```

### From the browser UI

Start the local server (`.\run.ps1` on Windows, or `node demo/bog/server.mjs --port 8076 --open`), open <http://127.0.0.1:8076/>, enter your local repository path under **Run on a local repo**, and click **Compost repo**. The root spiral, stage labels, and optional bog ambience react to the live Swamp + Beads run, and **Run again (test replay)** proves idempotent reuse.



## Voice configuration

Copy [`.env.example`](.env.example) to `.env` at the repository root and optionally set `ELEVENLABS_API_KEY` (enables live ElevenLabs premade auditions and Community Voice Library search in the local rehearsal) and `ELEVENLABS_VOICE_ID` (your chosen voice). Keep `.env` local and untracked. Credentials and selected voice IDs belong there rather than in documentation or source.

`demo/bog/server.mjs` (launched by `run.ps1`) reads `.env` on the server side only and never sends `ELEVENLABS_API_KEY` or raw `ELEVENLABS_VOICE_ID` to browser code. Voice playback and ElevenLabs access are not required to run the local cue.

## Development

[Dev notes](docs/Dev-notes.md) preserve the original setup and cross-machine recovery notes. [Tool coexistence](docs/coexistence.md) explains the Swamp/Beads boundary; [AGENTS.md](AGENTS.md) defines contributor and agent conventions. Project work is tracked in Beads.

Built from [maphew/swamp-beads-starter](https://github.com/maphew/swamp-beads-starter). Code is available under the [MIT License](LICENSE).
