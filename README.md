# Seeps Boggin

<img src="assets/Seeps%20Boggin%20in%20a%20wider%20swamp%20frame.png" width="320" height="320" alt="Seeps Boggin, a leafy bog creature with a curling root and a knowing smile">

**Compost your abandoned side projects. Grow one useful thing by morning.**

Seeps Boggin is a personal agent experiment for [Fly.io Hacksgiving 2026](https://fly.io/hacksgiving/). Give them a loose end and a bounded patch to work in. They gather evidence, plant a next action where it can be found again, and remember what they already planted.

The demo, **Breakfast from the Bog**, runs on a Sprite. A Sprites Connector provides scoped GitHub reads, Swamp records evidence and runs the steps, and Beads keeps the resulting task. Repeating the same run reuses the task. If a request needs publication scope and nobody answers before the deadline, Seeps records the skipped action and continues the independent work.

**Status:** the scoped Connector read path and automated policy tests have passed. The first end-to-end Swamp run is still pending Sprite sign-in. This version uses a deterministic README-backed selection policy; it does not yet rank arbitrary issues with an LLM. See the [runbook and executed evidence](docs/Seeps-agent-loop.md).

## Explore the demo

- [Breakfast from the Bog](docs/Hacksgiving-quest.md): five checkpoints, commands, replay rules, and a recording route.
- [Agent loop](docs/Seeps-agent-loop.md): implementation, scope, installation, and test evidence.
- [Sprite bootstrap](docs/Sprite-demo-bootstrap.md): the existing demo infrastructure and Connector setup. These are operator instructions for the owner's deployment, not a one-command installer for a new account.
- [Voice and sound direction](plans/Breakfast-from-the-bog.md): the character's voice and a local activity-cue rehearsal.

The loop can read only the configured repository paths and write tasks in its demo Beads database. It has no public-write capability. Running it requires an authorized Sprite, Connector access, and a Swamp session; cloning this repository supplies none of those credentials.

## Try the local cue

The browser rehearsal simulates activity and does not contact the agent or require an account. With Python 3 installed, run from the repository root:

```bash
python -m http.server 8076 --bind 127.0.0.1 --directory demo/bog
```

Open <http://127.0.0.1:8076/> and try **Start → Plant → Complete**. Ambience is opt-in. Voice clips are optional and generated locally on Windows using `scripts/New-BogAuditions.ps1`; see the [rehearsal notes](plans/Breakfast-from-the-bog.md#rehearse-locally).

With Node.js installed, check the cue's state and audio lifecycle:

```bash
node --test demo/bog/cue.test.mjs
```

## Voice configuration

Copy [`.env.example`](.env.example) to `.env` at the repository root and set `ELEVENLABS_VOICE_ID` to your chosen ElevenLabs voice. Keep `.env` local and untracked. The selected voice ID belongs there, rather than in documentation or source.

This setting records the voice choice for recording work. The current loop and browser rehearsal do not call ElevenLabs or load `.env`; the rehearsal uses locally generated Windows TTS clips. Any future speech integration must explicitly load the setting and keep API credentials out of browser code. Voice playback and ElevenLabs access are not required to run the local cue.

## Development

[Dev notes](docs/Dev-notes.md) preserve the original setup and cross-machine recovery notes. [Tool coexistence](docs/coexistence.md) explains the Swamp/Beads boundary; [AGENTS.md](AGENTS.md) defines contributor and agent conventions. Project work is tracked in Beads.

Built from [maphew/swamp-beads-starter](https://github.com/maphew/swamp-beads-starter). Code is available under the [MIT License](LICENSE).
