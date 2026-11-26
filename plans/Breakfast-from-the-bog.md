# Breakfast from the bog

**Pitch:** “Seeps Boggin composts your abandoned side projects. It pulls one useful thing out of the muck and leaves the rest to rot.”

Find the shot where a forgotten snippet, report, or comment becomes something the owner can actually finish. Keep the swamp in the framing, not in place of evidence. Work lives in `hacksgiving-fok.4` (find the example), `hacksgiving-fok.7` (record the submission), and `hacksgiving-fok.10` (sound and voice).

## Screencast beats

1. Show the Leafy One and three loose ends. The human says: “Compost this repo. Grow something we can breakfast on in the morning.”
2. On a real Sprite, Seeps reads through the GitHub Connector. A root curls while work is active; the progress label names the real stage, such as `Reading threads` or `Planting a Bead`.
3. Show the Swamp run and the evidence that makes the chosen loose end worth acting on. Seeps files the next action in Beads within scope, with no approval prompt.
4. Replay. Same Bead, no duplicate. Seeps: “The bog remembers.”

## Voice and sound

**Selected voice:** Seeps Boggin on ElevenLabs, configured with `ELEVENLABS_VOICE_ID` in the gitignored root `.env` (see [configuration](../README.md#voice-configuration)).

**Voice audition:** The local rehearsal below has two Windows TTS reads (David and Zira) for both lines. They are timing and intelligibility references, not selected voices. For the screencast, typing the prompt and recording the two voices separately is enough. Try an original human read before paying for [OpenAI expressive TTS](https://developers.openai.com/api/docs/guides/text-to-speech) or [ElevenLabs Voice Design](https://elevenlabs.io/docs/eleven-creative/voices/voice-design). Use an original performance or confirm usage rights before posting synthesized speech.

**Direction:** An old cypress root with dry humor. Close-mic, low and unhurried, weathered but clear. Secretly delighted that something will grow. No monster growl, cartoon accent, or impression of a real person. Audition “I found something worth growing” and “The bog remembers.” Read the reply twice: dry and unhurried throughout, then with one quick burst of delight before settling back down. Keep the clearest read, not the deepest one.

**Activity cue:** A root grows into an uneven spiral, with a little ripple on entry. Use a quiet trickle under active work, one dry twig scrape at a meaningful stage change, and a single water drop followed by silence when the Bead lands. No metronomic loop or jump scare. Duck sound under speech; stop it on error, timeout, or cancellation too. Keep visible stage text and a muted/reduced-motion path. In the screencast, use a few seconds of the cue, then cut to the result rather than making viewers sit through latency.

## Rehearse locally

From the repo root, generate the disposable WAVs with Windows PowerShell 5.1, then serve **only** the demo directory with Python 3:

```bash
powershell.exe -NoProfile -File scripts/New-BogAuditions.ps1
python -m http.server 8076 --bind 127.0.0.1 --directory demo/bog
```

Open <http://127.0.0.1:8076/>. The visual cue works without the WAVs. **Start → Plant → Complete** rehearses the three stage labels and, if ambience is enabled, the trickle, twig, and final drop. **Fail**, **Cancel**, or waiting 25 seconds ends the run without a drop. Play a voice clip mid-run to hear the ambience cut out while speech plays; it returns only if the run is still active. The buttons simulate events and do not contact the Sprite, Swamp, or Beads.

Before recording, play both lines without reading the captions. Pick or rerecord a voice if either line is unclear, and check the ambience level on headphones and laptop speakers. Use the on-screen text as the transcript for the final screencast captions. The preview and its tests do not establish intelligibility or publish captions.

State and audio lifecycle tests: `node --test demo/bog/cue.test.mjs`.
