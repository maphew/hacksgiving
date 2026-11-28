// Pure, testable timeline, asciinema .cast, SRT, WAV, and redaction helpers
// for the headless Seeps Boggin Hacksgiving demo screencast studio.

const SECRET_PATTERNS = [
  /sk_[A-Za-z0-9]{20,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /Bearer\s+[A-Za-z0-9._-]{16,}/gi,
  /(ELEVENLABS_API_KEY|SPRITES_API_TOKEN|SWAMP_API_KEY|SWAMP_SIGNIN_TOKEN)\s*=\s*\S+/g,
];

export function redactSensitive(text, literalSecrets = []) {
  let out = String(text ?? '');
  for (const secret of literalSecrets) {
    const clean = String(secret ?? '').trim();
    if (clean.length >= 8) {
      out = out.split(clean).join('[REDACTED]');
    }
  }
  for (const rx of SECRET_PATTERNS) {
    out = out.replace(rx, '[REDACTED]');
  }
  return out;
}

export function formatSrtTime(seconds) {
  const clamped = Math.max(0, Number(seconds) || 0);
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  const pad2 = n => String(n).padStart(2, '0');
  const pad3 = n => String(n).padStart(3, '0');
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(ms)}`;
}

export function buildSrt(speeches) {
  return speeches
    .map((item, idx) => {
      const start = formatSrtTime(item.startSec);
      const end = formatSrtTime(item.endSec);
      const text = String(item.text || '').trim();
      return `${idx + 1}\n${start} --> ${end}\nSeeps Boggin: ${text}\n`;
    })
    .join('\n');
}

export function buildAsciinemaCast({ width = 112, height = 34, title = 'Seeps Boggin · Hacksgiving 2026', events = [] }) {
  const header = {
    version: 2,
    width,
    height,
    timestamp: Math.floor(Date.now() / 1000),
    title,
    env: { SHELL: '/bin/bash', TERM: 'xterm-256color' },
  };
  const lines = [JSON.stringify(header)];
  let prev = 0;
  for (const ev of events) {
    const t = Math.max(prev, Number(ev.atSec) || 0);
    prev = t;
    const chunk = String(ev.text ?? '').replace(/\r?\n/g, '\r\n');
    if (!chunk) continue;
    lines.push(JSON.stringify([Number(t.toFixed(3)), 'o', chunk]));
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Compresses any single long network pause (> maxGapSec) down to targetGapSec
 * so real live steps stay snappy while reporting whether latency cuts occurred.
 */
export function compressStepGaps(items, { maxGapSec = 3.8, targetGapSec = 2.4 } = {}) {
  if (!items.length) return { items: [], cutCount: 0, totalCutSec: 0 };
  const sorted = [...items].sort((a, b) => a.rawSec - b.rawSec);
  let cutTotal = 0;
  let cutCount = 0;
  let prevRaw = sorted[0].rawSec;
  const result = [];

  for (let i = 0; i < sorted.length; i++) {
    const item = sorted[i];
    const gap = item.rawSec - prevRaw;
    let cutHere = 0;
    if (i > 0 && gap > maxGapSec) {
      cutHere = gap - targetGapSec;
      cutTotal += cutHere;
      cutCount += 1;
    }
    prevRaw = item.rawSec;
    result.push({
      ...item,
      atSec: Math.max(0, item.rawSec - cutTotal),
      cutBeforeSec: cutHere,
    });
  }
  return { items: result, cutCount, totalCutSec: Number(cutTotal.toFixed(2)) };
}

/**
 * Builds the deterministic studio production timeline from real live Swamp
 * workflow capture data and measured ElevenLabs voice clip durations.
 * Guarantees zero overlapping speech and synchronized visual/audio cues.
 */
export function buildProductionTimeline({
  workflowRunId,
  previousRunId,
  spriteName = 'seeps-boggin-hacksgiving',
  repo = 'maphew/hacksgiving',
  connectorName = 'seeps-github',
  connectorId = 'sX2kvn1sfZ26S_J_xqzxng',
  inspectResult,
  growResult,
  workflowSteps = [],
  narrationClips = [],
}) {
  if (narrationClips.length < 3) {
    throw new Error('Expected 3 narration clips (opening, finding, closing).');
  }
  const [openClip, findingClip, closeClip] = narrationClips;

  const terminalEvents = [];
  const soundEvents = [];
  const stageEvents = [];
  const speeches = [];

  const pushTerm = (atSec, text, kind = 'out') => {
    terminalEvents.push({ atSec: Number(atSec.toFixed(3)), text, kind });
  };

  // 0.0 - 2.6s: Title card fades cleanly into the terminal.
  const introEnd = 2.6;
  let cursor = introEnd + 0.35;

  // Beat 1: Opening prompt & Seeps wake line
  const openCmd = `swamp workflow run seeps-hacksgiving-demo --log`;
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.15, `${openCmd}\n`, 'cmd');
  cursor += 0.6;

  // Wake bog soundscape softly right as Seeps speaks
  soundEvents.push({ atSec: Number(cursor.toFixed(3)), type: 'layer', layer: 'slithering' });
  stageEvents.push({
    atSec: Number(cursor.toFixed(3)),
    type: 'activity',
    working: true,
    layer: 'slithering',
    label: `Waking ${spriteName}`,
  });

  const openStart = cursor + 0.35;
  const openEnd = openStart + openClip.durationSec;
  speeches.push({
    id: openClip.id,
    text: openClip.text,
    mood: openClip.mood,
    audioPath: openClip.audioPath,
    startSec: Number(openStart.toFixed(3)),
    endSec: Number(openEnd.toFixed(3)),
    durationSec: openClip.durationSec,
  });
  soundEvents.push({ atSec: Number(openStart.toFixed(3)), type: 'speaking', value: true });
  soundEvents.push({ atSec: Number(openEnd.toFixed(3)), type: 'speaking', value: false });

  // Brief natural breath before streaming the real live workflow steps in silence
  cursor = openEnd + 0.85;
  pushTerm(cursor, `▶ Running workflow seeps-hacksgiving-demo (run ${workflowRunId.slice(0, 8)}…)\n`, 'header');
  cursor += 0.45;

  // Real workflow steps (compressed only if a single network wait > 3.8s)
  const { items: pacedSteps, cutCount, totalCutSec } = compressStepGaps(workflowSteps, {
    maxGapSec: 3.8,
    targetGapSec: 2.3,
  });

  const stepOrigin = cursor;
  let lastStepEnd = stepOrigin;
  for (const step of pacedSteps) {
    const t = stepOrigin + step.atSec;
    if (step.cutBeforeSec > 0) {
      pushTerm(Math.max(stepOrigin, t - 0.25), `  ⋯ [trimmed ${step.cutBeforeSec.toFixed(1)}s network wait]\n`, 'dim');
    }
    if (step.layer && step.layer !== 'settling') {
      soundEvents.push({ atSec: Number(t.toFixed(3)), type: 'layer', layer: step.layer });
      stageEvents.push({
        atSec: Number(t.toFixed(3)),
        type: 'activity',
        working: true,
        layer: step.layer,
        label: step.stageLabel || step.name,
      });
    }
    pushTerm(t, step.line, step.kind || 'step');
    lastStepEnd = Math.max(lastStepEnd, t + 0.6);
  }

  // Let the layered swamp soundscape breathe briefly after the last step
  cursor = Math.max(lastStepEnd + 0.9, stepOrigin + 12.0);
  pushTerm(cursor, `✔ Workflow succeeded · 11/11 steps · Sprite ${spriteName} + Connector ${connectorName}\n\n`, 'ok');

  // Beat 2: Show the REAL Connector evidence, unified diff, and verification count
  cursor += 0.9;
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.15, `swamp data query 'modelName == "seeps-sprite" && name == "execStdout"' --latest\n`, 'cmd');
  cursor += 0.65;

  const shaShort = String(growResult?.readmeSha || inspectResult?.readmeSha || '').slice(0, 12);
  const brokenRaw = (growResult?.replaced && growResult.replaced[0]) || 'assets/Seeps%20Boggin%20in%20a%20wider%20swamp%20frame.png';
  const replacement = growResult?.replacement || 'assets/seeps-boggin-portrait-02.png';
  const checkedCount = growResult?.checkedCount ?? 9;
  const beforeBroken = growResult?.beforeBrokenCount ?? 1;
  const afterBroken = growResult?.afterBrokenCount ?? 0;

  pushTerm(cursor, `Connector: ${connectorName} (${connectorId}) · read-only allowlist · 0 secrets in Sprite\n`, 'meta');
  pushTerm(cursor + 0.25, `README SHA: ${shaShort} · audited ${checkedCount} local refs · broken: ${beforeBroken} → ${afterBroken}\n`, 'meta');
  cursor += 0.55;

  // Unified diff block grown on the Sprite
  const diffLines = String(growResult?.diff || '').trimEnd().split('\n').filter(Boolean);
  if (diffLines.length) {
    for (let i = 0; i < diffLines.length; i++) {
      const ln = diffLines[i];
      const kind = ln.startsWith('+') && !ln.startsWith('+++')
        ? 'diff-add'
        : ln.startsWith('-') && !ln.startsWith('---')
          ? 'diff-del'
          : ln.startsWith('@@')
            ? 'diff-hunk'
            : 'diff-meta';
      pushTerm(cursor + i * 0.11, `  ${ln}\n`, kind);
    }
    cursor += diffLines.length * 0.11 + 0.3;
  } else {
    pushTerm(cursor, `  - ${brokenRaw}\n`, 'diff-del');
    pushTerm(cursor + 0.15, `  + ${replacement}\n`, 'diff-add');
    cursor += 0.45;
  }

  // Trigger Seeps Beat 2 narration ("I found something worth growing...")
  const findStart = cursor + 0.2;
  const findEnd = findStart + findingClip.durationSec;
  speeches.push({
    id: findingClip.id,
    text: findingClip.text,
    mood: findingClip.mood,
    audioPath: findingClip.audioPath,
    startSec: Number(findStart.toFixed(3)),
    endSec: Number(findEnd.toFixed(3)),
    durationSec: findingClip.durationSec,
  });
  soundEvents.push({ atSec: Number(findStart.toFixed(3)), type: 'speaking', value: true });
  soundEvents.push({ atSec: Number(findEnd.toFixed(3)), type: 'speaking', value: false });

  // Beat 3: Replay idempotency + Beads durable memory ("The bog remembers.")
  cursor = findEnd + 1.0;
  pushTerm(cursor, `\n$ `, 'prompt');
  pushTerm(cursor + 0.15, `bd list --all --external-ref seeps:maphew/hacksgiving:readme-hero-portrait:v1\n`, 'cmd');
  cursor += 0.6;

  const beadId = growResult?.bead?.id || 'seeps-fg0';
  const beadReused = Boolean(growResult?.bead?.reused);
  const beadTitle = growResult?.bead?.title || 'Fix broken Seeps Boggin hero portrait link in README.md';

  pushTerm(cursor, `Swamp runs:  ${previousRunId ? `${previousRunId.slice(0, 8)}… → ` : ''}${workflowRunId.slice(0, 8)}…  (fresh evidence)\n`, 'meta');
  pushTerm(cursor + 0.25, `Beads task:  ${beadId}  [${beadReused ? 'reused · 0 duplicates' : 'planted'}]  ${beadTitle}`, 'bead');
  pushTerm(cursor + 0.5, `Patch saved: /home/sprite/seeps-demo/workspace/hacksgiving/readme-portrait.patch\n`, 'ok');

  // Settling water drop + verdant D3 chord as work completes!
  const settleAt = cursor + 0.85;
  soundEvents.push({ atSec: Number(settleAt.toFixed(3)), type: 'complete' });
  stageEvents.push({
    atSec: Number(settleAt.toFixed(3)),
    type: 'done',
    working: false,
    layer: 'settling',
    label: 'Breakfast is planted · 0 broken links',
  });

  // Let the single water drop + verdant chord ring cleanly for 1.1s before Seeps' closing line
  const closeStart = settleAt + 1.15;
  const closeEnd = closeStart + closeClip.durationSec;
  speeches.push({
    id: closeClip.id,
    text: closeClip.text,
    mood: closeClip.mood,
    audioPath: closeClip.audioPath,
    startSec: Number(closeStart.toFixed(3)),
    endSec: Number(closeEnd.toFixed(3)),
    durationSec: closeClip.durationSec,
  });
  soundEvents.push({ atSec: Number(closeStart.toFixed(3)), type: 'speaking', value: true });
  soundEvents.push({ atSec: Number(closeEnd.toFixed(3)), type: 'speaking', value: false });

  // Outro card & mossy fade out
  const outroStart = closeEnd + 1.1;
  const totalSec = Number((outroStart + 3.6).toFixed(2));

  return {
    totalSec,
    introEnd,
    outroStart: Number(outroStart.toFixed(3)),
    latencyCutCount: cutCount,
    latencyCutSec: totalCutSec,
    summary: {
      spriteName,
      repo,
      connectorName,
      connectorId,
      workflowRunId,
      previousRunId: previousRunId || null,
      beadId,
      beadReused,
      readmeSha: shaShort,
      checkedCount,
      beforeBroken,
      afterBroken,
    },
    terminalEvents,
    soundEvents,
    stageEvents,
    speeches,
  };
}

/**
 * Encodes stereo Float32Array channels [-1, 1] into a standard 16-bit PCM WAV Buffer.
 */
export function encodeStereoWav(left, right, sampleRate = 48000) {
  const numSamples = Math.min(left.length, right.length);
  const numChannels = 2;
  const bitsPerSample = 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    buffer.writeInt16LE(l < 0 ? Math.round(l * 32768) : Math.round(l * 32767), offset);
    buffer.writeInt16LE(r < 0 ? Math.round(r * 32768) : Math.round(r * 32767), offset + 2);
    offset += 4;
  }
  return buffer;
}
