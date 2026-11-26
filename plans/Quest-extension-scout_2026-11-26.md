# Quest extension scouting

Work: `hacksgiving-fok.15`. Registry inspected November 26, 2026, using
`swamp extension search` and `swamp extension info <package> --json`.
These are publisher metadata claims, not executed capability tests.

## The strongest lead: an actual puzzle

`@wendy/ascii-maze` version `2026.04.11.1` advertises `generate`, `render`,
`solve`, `print`, and `batch`. Its stored `maze` resource contains a cell grid,
entrance/exit and optional solution path; `maze_text` is a text file output.
It declares Linux x86_64 support and no extension dependencies. Its description
lists multiple algorithms, rooms, braiding and wall styles. Argument metadata
is empty, so exact controls and seed support need installed-schema inspection.
No player-route validator was found in the advertised methods.

Design inference: generate one map, let the participant solve it or spend a
hint, then reveal the solution for that same stored map. Avoid `print` for
this route because its description says it stores no state. This gives a
repeatable quest a real puzzle rather than renamed administrative steps.

Source: `swamp extension info @wendy/ascii-maze --json`.

## A reveal, a map, and an observatory

- `@zts/cataas` version `2026.10.25.2`: `random` records a `cat` resource;
  description lists cat ID, tags, image URL, MIME type and creation time.
  No global arguments or extension dependencies advertised. Design inference:
  a surprise pantry guardian at the end, using the returned picture. Metadata
  explicitly accepts the new behavior spelling, so compatibility with the old
  local CLI must be checked before installation. It is not a Sprite Connector.
  Source: `swamp extension info @zts/cataas --json`.
- `@bixu/fanboat` version `2026.10.22.1`: `map(path?)` records a repo graph and
  a self-contained HTML D3 view. Linux x86_64 support and no extension
  dependencies advertised. Design inference: an experienced-user expedition
  to find a broken connection in a curated demo repo. This maps repo structure,
  not a fantasy world. Source: `swamp extension info @bixu/fanboat --json`.
- `@hmcrum/nasa-neows` version `2026.09.17.1`: `feed` returns asteroid
  close-approach data. Publisher describes public `DEMO_KEY` access with small
  quotas and explicit error records on degraded service. Design inference:
  find the closest visitor in a date window to decode an observatory clue.
  “Potentially hazardous” is a classification, not a prediction of impact.
  Empty/error results cannot satisfy a clue. Source:
  `swamp extension info @hmcrum/nasa-neows --json`.
- `@4chems/chemonym` version `2026.08.18.1`: `generate` stores chemistry-based
  names in history and a stable `current` handle. Design inference: give each
  expedition a strange codename. It generates hostnames, not validated potion
  ingredients. Source: `swamp extension info @4chems/chemonym --json`.

## Scope and next evidence

The catalogue's first-page metadata reported 1,997 extensions. Targeted scans
covered weather, game, puzzle, image, audio, maps, NASA, and random, plus the
scout's additional searches recorded below. This was not an exhaustive review.
Broad search matches can be misleading: `audio` also returns audit packages.
Prefer specific services and inspect metadata before recommending use.

For Hacksgiving, choose maze plus the existing Connector-backed Seeps loop;
make the cat optional. Establish the maze's installed arguments, generate and
solve one map on the Sprite, and record output identities before treating it
as ready. No packages were pulled, external API methods run, or credentials
changed during this scan. Registry examples are not verified commands.

The current loop still supplies the real Sprite Connector integration;
adding an unrelated public API call does not satisfy that requirement by
itself. Keep its deterministic selection policy explicit.
