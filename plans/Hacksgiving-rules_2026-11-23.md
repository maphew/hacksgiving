# Hacksgiving rules and demo recommendation

Checked November 23, 2026. Work: `hacksgiving-fok.2` (rules), `hacksgiving-fok.3` (organizer follow-up), `hacksgiving-k2o.2` (Quest XP route).

**Recommendation:** Ship one small personal agent on a real Sprite, record one useful run, and submit judge-accessible source. Don't spend the week building a public app or grinding Quest XP to make the demo work.

## What Fly requires

- **Source claim — [official rules](https://fly.io/hacksgiving/):** Build a personal agent during November 23–29, 2026. It must run on Fly.io Sprites and use at least one Sprites Connector. A Fly.io account is required and each developer may submit one entry. That rules out a local-only demo or a Sprite run without a Connector. No task whitelist or required UI is stated.
- **Source claim — [official rules](https://fly.io/hacksgiving/) and [submission form](https://docs.google.com/forms/d/e/1FAIpQLSfZ_xearoDOSRXI3VjAbM4BJlObUdxSFO0SDwyZ8G6M2lapRQ/viewform):** Post a short demo on X, Bluesky, LinkedIn, or Reddit and tag `@flydotio`. Then send the form by **11:59 p.m. Pacific on Sunday, November 29**. The form requires name, contact email, agent name, short description, Connector name(s), code link, demo link, and tagged-post link. It also asks for the Fly account email if different.
- **Fact — same primary sources:** Neither requires a live public URL, GitHub specifically, an installable release, or a video. Fly explicitly says a video doesn't affect the score. **Inference:** A short screencast of the real terminal or UI run plus accessible source is the lowest-risk package. A repo alone is not a substitute for the demo; a live app alone is not a substitute for the code link.
- **Fact — [X thread](https://x.com/flydotio/status/2124901641631551773):** The public thread showed the demo-format question and no organizer answer visible on first check. Recheck independently; don't block the build on an answer.

## A demo worth watching

**Candidate, not a requirement:** *Seeps Boggin*, a bog artist who ties off loose ends and makes things grow in curves and spirals. Ask, “What’s the one loose end in this repo I should deal with today?” On the Sprite, Seeps reads an opt-in repo through the [GitHub Connector](https://fly.io/connectors/), uses Swamp to gather and record the run’s evidence, and automatically files the next action in Beads. Full auto is the default inside the configured scope; GitHub stays read-only for the demo. If Seeps needs an answer, it asks with a deadline. On timeout it reports why it skipped the action and continues independent work. Show the original mess, the chosen result and why, then ask again to show it remembers instead of filing a duplicate. Use non-sensitive demo data and give judges a short runbook, but don't require OAuth just to watch the result.

## Swamp Quest is a separate track

- **Fact — [Swamp Club signup](https://swamp-club.com/signup):** The public signup page advertises Google, GitHub, Discord, and Microsoft sign-in, not email-only signup. A Relay address is only useful if the selected identity provider accepts it. Complete the separate profile’s OAuth interactively and confirm which account the CLI is using before earning XP.
- **Source claim — [Swamp Quest](https://swamp-club.com/quest):** Genesis is tier 15 at 7,000 XP; completion grants a shirt and sticker. The public challenge list includes firsts, repeat milestones, published extensions, a shipped Lab issue, and an accepted invite.
- **Inference — sum of displayed awards:** 7,050 base XP if every listed award stacks; 6,050 without the 1,000-point accepted invite. That leaves just 50 points of slack on the full displayed route, assuming no bonuses or other awards. Check the signed-in track and actual award behavior before committing to repeat counts. If the route needs an invite, use a genuine participant rather than a self-referral; earn XP through real work rather than farming the leaderboard.
