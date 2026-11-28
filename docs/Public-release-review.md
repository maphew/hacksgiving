# Public release review

Reviewed 2026-11-26 for `maphew/hacksgiving`, starting at `7959422`.
Work: `hacksgiving-fok.13`; remaining release decisions: `hacksgiving-fok.14`,
which gates publication task `hacksgiving-fok.7`.

The public README is ready for review. This audit does **not** clear the
entire repository and its history for publication. GitHub still reports the
repository as private. No push, visibility change, history rewrite, deployment,
or credential rotation was performed.

## Changes made

- Replaced the operator-oriented README with a public introduction, accurate
  implementation status, local cue instructions, and links to the runbooks.
- Used the newer wider-frame avatar already committed in `assets/`.
- Preserved the old README in [Dev notes](Dev-notes.md), adjusting relative
  links and replacing the literal voice ID with configuration instructions.
- Moved the selected voice ID into ignored root `.env` files in the original
  checkout and review worktree. Added a blank `.env.example`; removed the
  literal from current tracked README and voice-direction text. There is no
  ElevenLabs API consumer yet, so no runtime loader was added.

## Findings and release decisions

| Finding | Evidence | Assessment and next action |
| --- | --- | --- |
| Historical voice choice remains | `f763cf3` introduces the literal in README and voice-direction notes. | Moving the value to `.env` protects future configuration, not prior commits. A voice ID is not an API credential. Decide whether historical disclosure is acceptable; any removal from history needs a separately authorized rewrite. |
| Real deployment identifiers are published by the source | [Bootstrap proof](Sprite-demo-bootstrap.md#verified-connector-proof-2026-11-26) records Sprite and Connector IDs; `extensions/models/seeps_compost.ts` hard-codes the live gateway. Introduced in `007d5a1` and `754ad35`. | These are identifiers, not discovered provider credentials. The configured policy restricts reads to the intended Sprite and repository paths. Decide whether to retain this owner-specific example or generalize configuration before publishing; removing current text alone cannot erase history. No unauthorized access test was attempted. |
| Beads is another publication surface | `git ls-remote origin` shows `refs/dolt/data` and `refs/heads/__dolt_remote_info__` as well as `main`. Local `bd list --all --json` contains 20 records at review time; `bd memories` reports none. | Do not assume making only the source README public leaves project planning private. Review the remote tracker history, comments, events, identity fields, and auxiliary branch before changing visibility. This audit inventoried local tasks but did not exhaustively review the remote Dolt history. This remains a release gate. |
| Personal identity and operational notes are intentional-looking but public on release | Git authors, MIT copyright, org/Sprite names in runbooks and `scripts/install-seeps.py`, planning notes under `plans/`. | No password was found in these identifiers. Review whether the existing attribution and account details are intended for public distribution. Moving material to Dev notes does not make it private. |
| Image metadata and provenance exist | Both JPEGs have EXIF dates, image IDs and Artist `Picasa`; XMP creator is also `Picasa`. Neither has a GPS IFD. PNGs contain provenance metadata. | No person or location was identified in the inspected JPEG fields. Metadata presence alone is not a credential leak. Retain provenance unless there is a reason to remove it; confirm artwork provenance and publication permissions. The repository contains an MIT license but no separate artwork provenance statement. |
| Voice recordings need their own release check | Voice notes describe a selected ElevenLabs voice; current rehearsal uses Windows TTS. No generated audio is tracked. | Confirm the intended voice/audio can be published when preparing the recording. No new speech was generated or published in this session. |
| Deployment instructions are owner-specific | `scripts/install-seeps.py` targets the existing named Sprite; Connector gateway and repository are fixed. | Public readers can run the local cue without accounts. They should not interpret the operator runbooks as a reusable installer for their own account. The new README makes that boundary explicit. |

## Automated evidence

- `node --test demo/bog/cue.test.mjs`: **5 passed, 0 failed**.
- `npx --yes deno test --allow-read --allow-write --allow-env --allow-run extensions/models/seeps_compost_test.ts extensions/models/seeps_bd_integration_test.ts`:
  **7 passed, 0 failed**, including `REAL_BD_REPLAY=PASS` in a disposable test database.
- A Deno evaluation passed the actual rewritten README through `chooseTask`:
  `PUBLIC_README_SELECTOR=PASS`. The `**Status:**` evidence contract is preserved.
- Python checked relative Markdown/image paths in README, Dev notes, and voice
  direction: **23 resolved**. It checked that the locally configured voice ID
  is absent from current tracked text and that the example value is blank.
- `git check-ignore .env .env.local` matched both; `.env.example` was not ignored.
- `git diff --check` passed after normalizing the edited notes to LF.
- A read-only scan of tracked non-task text across the 15 locally reachable
  starting commits found no matching provider-key/private-key credential
  patterns. This was pattern-based inspection, not an exhaustive secret scan.
- GitHub metadata queries reported `visibility: private`, MIT license, no wiki
  or Pages, no Actions secrets and no Actions variables. Open PR and issue
  queries returned empty lists. Existing local unpushed work was preserved.

## Inspection limits

The tracked local-encryption vault YAML contains configuration with automatic
key generation, not key material. Local Swamp runtime data and credentials
were not read or exported. Launch briefs under `tasks/` were not read, per
repository guidance; `tasks/README.md` was therefore excluded from the text
audit. Binary assets received limited metadata inspection, not exhaustive
content forensics. Remote tracker history and GitHub account/organization
settings were not exhaustively audited. There was no live Sprite/Connector
test, new Swamp execution, or public deployment test in this session.

The source changes and review can be committed locally. Keep publication
gated on the remaining disclosure review and the repository's explicit
requirement to ask before making it public.

## Pre-publication re-audit, 2026-11-28

Re-audited `main` at `dec0d48` before flipping visibility to public:

- **Secrets and credentials:** scanned all 108 tracked files, 729 KB of git patch
  history across reachable commits, and all 25 exported Beads issues plus 3
  memories. `ELEVENLABS_API_KEY` is absent from tracked files, git history, and
  Beads. Only synthetic test fixtures matched credential patterns.
- **Links and demo readiness:** fixed the broken `README.md` hero portrait path
  to `assets/seeps-boggin-portrait-02.png` after the Hacksgiving screencast was
  recorded, added cross-platform local-server instructions, ignored generated
  `demo/bog/audio/*-stage-*.mp3` cache clips, and generalized the `demo/bog/index.html`
  path placeholder.
- **Owner sign-off (`hacksgiving-fok.14`):** Matt approved publishing with the
  documented historical voice ID, Sprite/Connector IDs, Beads `refs/dolt/data`
  history, committed audition clips, and portrait artwork.
