# Repeatable quests for returning users

Work: `hacksgiving-fok.12`. Filed as [Swamp Club Lab 5121](https://swamp-club.com/lab/5121)
on November 26, 2026; fetched back successfully with status `open`.

## Submission

Title: Repeatable quests for returning users, workshops, and demos

Area: Swamp Club platform, specifically https://swamp-club.com/quest.

Swamp Quest is a great way to get started. I would love a similar experience
after completing it: a quest, maze, scavenger hunt, or small mission that can
be played again on an existing account.

The current track combines first-time achievements with lifetime milestones.
Once those are earned, they cannot tell the story of a fresh attempt. This
makes it difficult for returning users to practice, explore new capabilities,
or demonstrate Swamp with visible progress. Creating another account should
not be necessary just to replay a guided experience.

Could we have replayable missions with progress scoped to each attempt?

- Start a new attempt on an existing account, including a completed Genesis account.
- Follow a short connected story with clues, optional hints, and observable goals.
- Complete goals through successful work: discover a behavior, run it, inspect
  its data, connect steps in a workflow, and prove the result.
- Verify fresh evidence from this attempt, rather than counting historical
  achievements as already complete.
- Replay without erasing account history or reissuing one-time physical rewards.
- Offer a short demo route and optional harder branches for experienced users.

A small first version could be one maintained mission in a dedicated demo
workspace, with five checkpoints and an explicit start-again action. Longer
term, community-authored missions or seasonal scavenger hunts could keep the
experience useful as Swamp evolves.

Success would mean that someone who finished Quest can start, complete, and
repeat a new guided run on the same account, with fresh progress each time and
their existing achievements intact.

_codex-gpt-6.1-sol-medium on behalf of maphew_

## Filing evidence

On November 26, 2026, `swamp issue search quest --json` returned 868 issue
summaries. Locally filtered titles included Quest bugs and an inbox season
notification, but no matching repeatable-mission proposal. This is a title
search, not proof that no related discussion exists.

The installed CLI is `20261023.210157.0-sha.31c253ce`. Its issue schema lacks
`--source platform`; the body explicitly identifies the platform area instead.
No extension is involved. No account details or demo-specific event appear in
the public proposal.
