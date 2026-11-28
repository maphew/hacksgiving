# Dev notes

<img src="../assets/seeps-boggin-portrait-02.png" width="160" height="160" alt="Seeps Boggin, the Leafy One">

[Avatar and portrait PNG](../assets/seeps-boggin-portrait-02.png) · [Favicon PNG](../assets/seeps-favicon.png)

Seeps ties off loose ends and makes things grow in curves and spirals. They work autonomously within scope and only ask when they can't proceed safely. If nobody answers in time, Seeps records the blockage, skips that action, and keeps going where possible.

**ElevenLabs voice:** set `ELEVENLABS_VOICE_ID` in the gitignored root `.env`. See [voice direction and sound notes](../plans/Breakfast-from-the-bog.md#voice-and-sound).

A personal agent entry for [Fly.io Hacksgiving 2026](https://fly.io/hacksgiving/), built on a Sprite with a Sprites Connector, Swamp for automation, and Beads for durable tasks. Bootstrapped from [maphew/swamp-beads-starter](https://github.com/maphew/swamp-beads-starter).

**Repeatable demo quest:** [Breakfast from the Bog](Hacksgiving-quest.md)
provides five story checkpoints using the existing account and Seeps loop,
with exact commands, replay rules, and a short recording route. Its live
rehearsal still needs the Sprite sign-in described below.

**Status:** private demo Sprite provisioned; the first scoped agent loop is implemented and tested, with live Swamp execution waiting for Sprite sign-in. See the [loop runbook and executed evidence](Seeps-agent-loop.md), [replayable Sprite bootstrap](Sprite-demo-bootstrap.md), and [rules and demo notes](../plans/Hacksgiving-rules_2026-11-23.md). Beads tracks the entry (`hacksgiving-fok`) and the separate Swamp Quest (`hacksgiving-k2o`).

```bash
bash scripts/setup.sh --profile conservative
bd ready
```

## Resume on another machine

With GitHub access and Beads installed, clone the private repo and restore its tracker:

```bash
gh auth setup-git
gh repo clone maphew/hacksgiving
cd hacksgiving
bd bootstrap --yes
bd ready
```

If Windows reports `Filename too long` during bootstrap, retry in Git Bash with `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.longpaths GIT_CONFIG_VALUE_0=true bd bootstrap --yes`. This also applies to the Git process Beads launches for its remote cache.

These recovery notes describe the private development setup. For the public overview, see [README](../README.md).

Git source lives on `main`; Beads history lives separately at `refs/dolt/data` on the same private remote. `git push` updates source; use `bd sync` for an authorized Beads sync. Neither restores machine-local credentials or a Swamp session. See [tool coexistence](coexistence.md) for how the starter separates Swamp and Beads.
