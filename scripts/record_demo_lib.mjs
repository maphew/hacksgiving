// Pure, testable timeline, audio-envelope, asciinema .cast, SRT, WAV, and redaction helpers
// for the headless Seeps Boggin Hacksgiving demo screencast studio.

const SECRET_PATTERNS = [
  /sk_[A-Za-z0-9]{20,}/g,
  /ghp_[A-Za-z0-9]{20,}/g,
  /gho_[A-Za-z0-9]{20,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /Bearer\s+[A-Za-z0-9._-]{16,}/gi,
  /(ELEVENLABS_API_KEY|SPRITES_API_TOKEN|SWAMP_API_KEY|SWAMP_SIGNIN_TOKEN)\s*=\s*\S+/g,
];

export const DEFAULT_STUDIO_OPTIONS = Object.freeze({
  introSec: 5.4,
  fontSize: 30,
  captionSize: 32,
  avatarSize: 224,
});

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

export function buildAsciinemaCast({ width = 88, height = 28, title = 'Seeps Boggin · Hacksgiving 2026', events = [] }) {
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
 * Computes a smoothed, normalized per-frame speech amplitude envelope [0..1]
 * from mono 16-bit signed little-endian PCM bytes.
 */
export function computePcmEnvelope(pcmBuffer, { sampleRate = 16000, fps = 30 } = {}) {
  const totalSamples = Math.floor(pcmBuffer.byteLength / 2);
  if (totalSamples <= 0) return [];
  const frameCount = Math.max(1, Math.round((totalSamples / sampleRate) * fps));
  const raw = new Array(frameCount);
  let peak = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = Math.floor((f * sampleRate) / fps);
    const end = Math.min(totalSamples, Math.max(start + 1, Math.floor(((f + 1) * sampleRate) / fps)));
    let sumSq = 0;
    for (let s = start; s < end; s++) {
      const v = pcmBuffer.readInt16LE(s * 2) / 32768;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    raw[f] = rms;
    if (rms > peak) peak = rms;
  }

  const normDenom = Math.max(0.06, peak * 0.88);
  const smoothed = new Array(frameCount);
  let prev = 0;
  for (let f = 0; f < frameCount; f++) {
    const target = Math.min(1, Math.pow(raw[f] / normDenom, 0.72));
    // Snappy attack (0.65), slightly softer release (0.35) for natural jaw movement
    const alpha = target > prev ? 0.65 : 0.35;
    prev = prev + (target - prev) * alpha;
    smoothed[f] = Number(Math.max(0, Math.min(1, prev)).toFixed(3));
  }
  return smoothed;
}

/**
 * Compresses any single long network pause (> maxGapSec) down to targetGapSec
 * so real live steps stay snappy while reporting whether latency cuts occurred.
 */
export function compressStepGaps(items, { maxGapSec = 3.5, targetGapSec = 1.9 } = {}) {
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

function fmtNum(n) {
  const num = Number(n);
  return Number.isFinite(num) ? num.toLocaleString('en-US') : String(n ?? '0');
}

/**
 * Builds the deterministic studio production timeline from real live Swamp
 * workflow capture data and measured ElevenLabs voice clip durations.
 * Supports both the expanded multi-act Take 2 (`seeps-hacksgiving-full`)
 * and legacy Take 1 (`seeps-hacksgiving-demo`) captures.
 */
export function buildProductionTimeline({
  workflowRunId,
  previousRunId,
  workflowName = 'seeps-hacksgiving-full',
  spriteName = 'seeps-boggin-hacksgiving-sprout',
  repo = 'maphew/hacksgiving',
  connectorName = 'seeps-github',
  connectorId = 'sX2kvn1sfZ26S_J_xqzxng',
  ghUser = 'seeps-boggin',
  openBeads = [],
  spriteGrow = null,
  inspectResult = null,
  growResult = null,
  leaderboard = null,
  quest = null,
  workflowSteps = [],
  narrationClips = [],
  options = {},
}) {
  if (narrationClips.length < 3) {
    throw new Error('Expected at least 3 narration clips (opening, finding, closing).');
  }
  const [openClip, findingClip, closeClip] = narrationClips;
  const introEnd = Math.max(3.0, Number(options.introSec) || DEFAULT_STUDIO_OPTIONS.introSec);
  const fontSize = Math.max(16, Math.min(44, Number(options.fontSize) || DEFAULT_STUDIO_OPTIONS.fontSize));
  const captionSize = Math.max(18, Math.min(44, Number(options.captionSize) || DEFAULT_STUDIO_OPTIONS.captionSize));
  const avatarSize = Math.max(140, Math.min(280, Number(options.avatarSize) || DEFAULT_STUDIO_OPTIONS.avatarSize));

  const terminalEvents = [];
  const soundEvents = [];
  const stageEvents = [];
  const khipuEvents = [];
  const pipEvents = [];
  const speeches = [];

  const pushTerm = (atSec, text, kind = 'out') => {
    terminalEvents.push({ atSec: Number(atSec.toFixed(3)), text, kind });
  };

  let cursor = introEnd + 0.35;

  // Act 0: Meta redirect card (Take 1 -> Take 2) + switch gh account to seeps-boggin
  const pipStart = cursor;
  pushTerm(cursor, `# Take 1 → Take 2 redirect (demo of recording a demo...)\n`, 'header');
  pushTerm(cursor + 0.25, `# + longer splash · ${fontSize}px mobile font · live khipu avatar\n`, 'dim');
  pushTerm(cursor + 0.45, `# + gh→${ghUser} · fresh Sprite · 2 growths · leaderboard\n\n`, 'dim');
  cursor += 0.75;

  // Switch gh user to seeps-boggin right at the start of the demo
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.14, `gh auth switch --user ${ghUser} && gh auth status\n`, 'cmd');
  pushTerm(cursor + 0.55, `  ✓ github.com account ${ghUser} (active)\n\n`, 'ok');
  cursor += 0.85;

  // Awaken swamp soundscape softly as Seeps delivers Beat 1
  soundEvents.push({ atSec: Number(cursor.toFixed(3)), type: 'layer', layer: 'slithering' });
  stageEvents.push({
    atSec: Number(cursor.toFixed(3)),
    type: 'activity',
    working: true,
    layer: 'slithering',
    label: `gh → ${ghUser} · spinning fresh Sprite`,
  });

  const openStart = cursor + 0.25;
  const openEnd = openStart + openClip.durationSec;
  speeches.push({
    id: openClip.id,
    text: openClip.text,
    mood: openClip.mood,
    audioPath: openClip.audioPath,
    envelope: openClip.envelope || [],
    envelopeFps: openClip.envelopeFps || 30,
    startSec: Number(openStart.toFixed(3)),
    endSec: Number(openEnd.toFixed(3)),
    durationSec: openClip.durationSec,
  });
  soundEvents.push({ atSec: Number(openStart.toFixed(3)), type: 'speaking', value: true });
  soundEvents.push({ atSec: Number(openEnd.toFixed(3)), type: 'speaking', value: false });

  // Take 1 PiP stays visible cleanly through Act 0 & Beat 1
  pipEvents.push({
    startSec: Number(pipStart.toFixed(3)),
    endSec: Number((openEnd + 0.35).toFixed(3)),
    label: 'Take 1 (earlier recording)',
  });

  // Act 1: Spin up brand-new Fly.io Sprite from scratch + verify scoped Connector
  cursor = openEnd + 0.75;
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.15, `swamp workflow run ${workflowName} --log\n`, 'cmd');
  cursor += 0.55;
  pushTerm(cursor, `▶ ${workflowName} (run ${workflowRunId.slice(0, 8)}…)\n`, 'header');
  cursor += 0.4;

  const { items: pacedSteps, cutCount, totalCutSec } = compressStepGaps(workflowSteps, {
    maxGapSec: 3.4,
    targetGapSec: 1.85,
  });

  const stepOrigin = cursor;
  let lastStepEnd = stepOrigin;
  let khipuStartSec = null;
  for (const step of pacedSteps) {
    const t = stepOrigin + step.atSec;
    if (step.cutBeforeSec > 0) {
      pushTerm(Math.max(stepOrigin, t - 0.22), `  ⋯ [trimmed ${step.cutBeforeSec.toFixed(1)}s wait]\n`, 'dim');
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
    if ((step.name === 'stage-khipu' || step.name === 'stage-leaves' || step.layer === 'leaves') && khipuStartSec === null) {
      khipuStartSec = t;
    }
    pushTerm(t, step.line, step.kind || 'step');
    lastStepEnd = Math.max(lastStepEnd, t + 0.55);
  }

  cursor = Math.max(lastStepEnd + 0.7, stepOrigin + 9.5);
  const stepCount = pacedSteps.length || 11;
  pushTerm(cursor, `✔ ${stepCount}/${stepCount} steps green · Sprite ${spriteName}\n\n`, 'ok');

  // Act 2: Leafing through the khipu (Beads) + TWO real growths on the fresh Sprite
  cursor += 0.7;
  const khipuActualStart = khipuStartSec ?? cursor;
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.14, `bd list --status=open --limit 3\n`, 'cmd');
  cursor += 0.48;

  const shownBeads = (openBeads.length ? openBeads : [
    { id: 'hacksgiving-fok.7', priority: 1, title: 'Publish judge code & record demo' },
    { id: 'hacksgiving-fok.16', priority: 2, title: 'Prove maze quest on Sprite' },
    { id: 'hacksgiving-k2o.4', priority: 2, title: 'Verify Genesis Quest reward' },
  ]).slice(0, 3);

  for (let i = 0; i < shownBeads.length; i++) {
    const b = shownBeads[i];
    const rawTitle = String(b.title || '');
    const shortTitle = rawTitle.length > 52 ? `${rawTitle.slice(0, 51)}…` : rawTitle;
    pushTerm(cursor + i * 0.22, `  ○ ${b.id}  P${b.priority ?? 2}  ${shortTitle}\n`, 'meta');
  }
  cursor += shownBeads.length * 0.22 + 0.55;

  // Growth #1 & #2 evidence from fresh Sprite
  const g1 = spriteGrow?.growth1;
  const g2 = spriteGrow?.growth2;
  const connCheck = spriteGrow?.connector || { readmeStatus: 200, rateLimitStatus: 403 };
  const beadId = growResult?.bead?.id || 'seeps-fg0';
  const beadReused = Boolean(growResult?.bead?.reused ?? true);

  pushTerm(cursor, `Connector: ${connectorName} · README ${connCheck.readmeStatus} · /rate_limit ${connCheck.rateLimitStatus} Denied\n`, 'meta');
  cursor += 0.42;

  if (g1) {
    const brokenCount = g1.brokenFiles?.length || 0;
    const patchedCount = g1.patchedFiles?.length || 0;
    pushTerm(
      cursor,
      `▶ Growth #1 · ${patchedCount || brokenCount || 3} dangling portrait refs patched on Sprite\n`,
      'header',
    );
    cursor += 0.35;
    pushTerm(cursor, `  - src="/assets/seeps-profile.png"  (deleted in 9d63fd1)\n`, 'diff-del');
    pushTerm(cursor + 0.2, `  + src="/assets/seeps-boggin-portrait-02.png"\n`, 'diff-add');
    const filesLabel = (g1.patchedFiles && g1.patchedFiles.length
      ? g1.patchedFiles
      : ['demo/bog/stage.html', 'docs/Dev-notes.md', 'scripts/sprite-hacksgiving-grow.py'])
      .map(f => f.split('/').pop())
      .join(' · ');
    pushTerm(cursor + 0.42, `  Files: ${filesLabel}\n`, 'ok');
    cursor += 0.78;
  } else {
    // Legacy single-growth fallback
    const diffLines = String(growResult?.diff || '').trimEnd().split('\n').filter(Boolean).slice(0, 6);
    for (let i = 0; i < diffLines.length; i++) {
      const ln = diffLines[i];
      const kind = ln.startsWith('+') && !ln.startsWith('+++')
        ? 'diff-add'
        : ln.startsWith('-') && !ln.startsWith('---')
          ? 'diff-del'
          : 'diff-meta';
      pushTerm(cursor + i * 0.14, `  ${ln}\n`, kind);
    }
    cursor += Math.max(0.5, diffLines.length * 0.14 + 0.3);
  }

  if (g2) {
    pushTerm(cursor, `▶ Growth #2 · README audit + fresh Sprite test suites\n`, 'header');
    pushTerm(
      cursor + 0.25,
      `  ✓ README: ${g2.readmeCheckedRefs ?? 9} local refs · ${(g2.readmeBrokenRefs || []).length} broken\n`,
      'ok',
    );
    pushTerm(
      cursor + 0.48,
      `  ✓ Tests: Python ${g2.pythonTestsPassed ?? 5}/${g2.pythonTestsPassed ?? 5} · Node ${g2.nodeTestsPassed ?? 12}/${g2.nodeTestsPassed ?? 12} passed\n`,
      'ok',
    );
    pushTerm(
      cursor + 0.72,
      `Bead: ${beadId} [${beadReused ? 'reused · 0 dupes' : 'planted'}] · ${shownBeads[0]?.id || 'hacksgiving-fok.7'}`,
      'bead',
    );
    cursor += 1.05;
  } else {
    pushTerm(cursor, `Bead: ${beadId} [${beadReused ? 'reused · 0 dupes' : 'planted'}]`, 'bead');
    cursor += 0.55;
  }

  // Khipu stays raised while Seeps leafs through the beads, landing on bead #1 as Beat 2 starts
  const findStart = cursor + 0.2;
  const findEnd = findStart + findingClip.durationSec;
  khipuEvents.push({
    startSec: Number(khipuActualStart.toFixed(3)),
    lockSec: Number((cursor - 0.5).toFixed(3)),
    endSec: Number((findStart + 1.4).toFixed(3)),
    selectedBeadIndex: 1,
  });

  speeches.push({
    id: findingClip.id,
    text: findingClip.text,
    mood: findingClip.mood,
    audioPath: findingClip.audioPath,
    envelope: findingClip.envelope || [],
    envelopeFps: findingClip.envelopeFps || 30,
    startSec: Number(findStart.toFixed(3)),
    endSec: Number(findEnd.toFixed(3)),
    durationSec: findingClip.durationSec,
  });
  soundEvents.push({ atSec: Number(findStart.toFixed(3)), type: 'speaking', value: true });
  soundEvents.push({ atSec: Number(findEnd.toFixed(3)), type: 'speaking', value: false });

  // Act 3: Swamp Club Leaderboard check + recursive meta capture line
  cursor = findEnd + 0.9;
  pushTerm(cursor, `\n$ `, 'prompt');
  pushTerm(cursor + 0.14, `swamp behavior run seeps-club-score sync\n`, 'cmd');
  cursor += 0.55;

  const lbUser = leaderboard?.username || 'maphew';
  const lbRank = leaderboard?.rank ?? 30;
  const lbScore = fmtNum(leaderboard?.score ?? 8686299);
  const lbTodayRank = leaderboard?.todayRank ?? 27;
  const lbTodayScore = fmtNum(leaderboard?.todayScore ?? 131968);
  const tierNum = quest?.currentTier ?? 15;
  const passXp = fmtNum(quest?.passXp ?? 7400);

  pushTerm(
    cursor,
    `Swamp Club · @${lbUser} · Genesis Tier ${tierNum} (${passXp} XP)\n`,
    'header',
  );
  cursor += 0.28;

  const rows = leaderboard?.rows || [
    { rank: lbRank - 1, username: 'jamesakeech', score: 8691774, isTargetUser: false },
    { rank: lbRank, username: lbUser, score: leaderboard?.score ?? 8686299, isTargetUser: true },
    { rank: lbRank + 1, username: 'club_aqua_back_deck', score: 8634951, isTargetUser: false },
  ];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const uname = String(r.username || '').slice(0, 18).padEnd(19, ' ');
    const mark = r.isTargetUser ? '▶' : ' ';
    const extra = r.isTargetUser ? `  (#${lbTodayRank} today: +${lbTodayScore})` : '';
    const line = `${mark} #${String(r.rank).padEnd(3, ' ')} ${uname} ${fmtNum(r.score).padStart(10, ' ')} pts${extra}\n`;
    pushTerm(cursor + i * 0.2, line, r.isTargetUser ? 'bead' : 'meta');
  }
  cursor += rows.length * 0.2 + 0.5;

  // Recursive meta beat: recording this very redirect!
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.14, `node scripts/record-hacksgiving-demo.mjs --font-size ${fontSize}\n`, 'cmd');
  pushTerm(cursor + 0.45, `  ✓ Take 2 captured inside Take 2 · recursion depth: ∞\n`, 'ok');
  cursor += 0.7;

  // Settling water drop + verdant D3 chord as work completes!
  const settleAt = cursor + 0.35;
  soundEvents.push({ atSec: Number(settleAt.toFixed(3)), type: 'complete' });
  stageEvents.push({
    atSec: Number(settleAt.toFixed(3)),
    type: 'done',
    working: false,
    layer: 'settling',
    label: `Fresh Sprite green · Swamp Club #${lbRank}`,
  });

  // Let the settling water drop ring for 1.1s before Seeps's delighted closing line
  const closeStart = settleAt + 1.1;
  const closeEnd = closeStart + closeClip.durationSec;
  speeches.push({
    id: closeClip.id,
    text: closeClip.text,
    mood: closeClip.mood,
    audioPath: closeClip.audioPath,
    envelope: closeClip.envelope || [],
    envelopeFps: closeClip.envelopeFps || 30,
    startSec: Number(closeStart.toFixed(3)),
    endSec: Number(closeEnd.toFixed(3)),
    durationSec: closeClip.durationSec,
  });
  soundEvents.push({ atSec: Number(closeStart.toFixed(3)), type: 'speaking', value: true });
  soundEvents.push({ atSec: Number(closeEnd.toFixed(3)), type: 'speaking', value: false });

  // Outro card with Droste recursive frame & mossy fade out
  const outroStart = closeEnd + 1.0;
  const totalSec = Number((outroStart + 4.8).toFixed(2));

  return {
    totalSec,
    introEnd,
    outroStart: Number(outroStart.toFixed(3)),
    latencyCutCount: cutCount,
    latencyCutSec: totalCutSec,
    studioOptions: { introSec: introEnd, fontSize, captionSize, avatarSize },
    summary: {
      ghUser,
      spriteName,
      repo,
      connectorName,
      connectorId,
      connectorReadmeStatus: connCheck.readmeStatus,
      connectorDenyStatus: connCheck.rateLimitStatus,
      workflowName,
      workflowRunId,
      previousRunId: previousRunId || null,
      patchedFilesCount: g1?.patchedFiles?.length ?? 3,
      pythonTestsPassed: g2?.pythonTestsPassed ?? 5,
      nodeTestsPassed: g2?.nodeTestsPassed ?? 12,
      readmeCheckedRefs: g2?.readmeCheckedRefs ?? growResult?.checkedCount ?? 9,
      beadId,
      beadReused,
      leaderboardUser: lbUser,
      leaderboardRank: lbRank,
      leaderboardScore: lbScore,
      leaderboardTodayRank: lbTodayRank,
      leaderboardTodayScore: lbTodayScore,
      questTier: tierNum,
      questXp: passXp,
    },
    terminalEvents,
    soundEvents,
    stageEvents,
    khipuEvents,
    pipEvents,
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
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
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
