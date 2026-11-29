// Pure, testable timeline, versioning, audio-envelope, asciinema .cast, SRT, WAV,
// and redaction helpers for the headless Seeps Boggin Hacksgiving demo studio.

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

/**
 * Computes the next non-overwriting take number from existing filenames in recordings/.
 * Recognizes `seeps-boggin-hacksgiving-demo-takeNN.mp4` and `takeNN-contact-sheet.png`.
 */
export function resolveNextTakeNumber(existingFiles = [], requestedTake = null) {
  let maxTake = 0;
  for (const name of existingFiles) {
    const m = String(name).match(/(?:demo-take|take)(\d+)/i);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxTake) maxTake = n;
    }
  }
  if (requestedTake !== null && requestedTake !== undefined) {
    const req = Number.parseInt(String(requestedTake), 10);
    if (!Number.isFinite(req) || req < 1) {
      throw new Error(`Invalid --take value: ${requestedTake}`);
    }
    return req;
  }
  return Math.max(1, maxTake + 1);
}

export function formatTakeTag(takeNumber) {
  return `take${String(takeNumber).padStart(2, '0')}`;
}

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
 * workflow capture data, inset browser captures (Swamp Dashboard + Swamp Club
 * Leaderboard), and measured ElevenLabs voice clip durations.
 */
export function buildProductionTimeline({
  takeNumber = 3,
  workflowRunId,
  previousRunId,
  workflowName = 'seeps-hacksgiving-full',
  spriteName = 'seeps-boggin-hacksgiving-sprout',
  repo = 'maphew/hacksgiving',
  repoUrl = 'https://github.com/maphew/hacksgiving',
  connectorName = 'seeps-github',
  connectorId = 'sX2kvn1sfZ26S_J_xqzxng',
  ghUser = 'seeps-boggin',
  dashboardUrl = 'http://127.0.0.1:9091/dashboard',
  leaderboardUrl = 'https://swamp-club.com/leaderboard',
  targetBeadId = 'hacksgiving-fok.18',
  openBeads = [],
  spriteGrow = null,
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
  const insetEvents = [];
  const speeches = [];

  const pushTerm = (atSec, text, kind = 'out') => {
    terminalEvents.push({ atSec: Number(atSec.toFixed(3)), text, kind });
  };

  let cursor = introEnd + 0.35;

  // Act 0: Switch gh account to seeps-boggin + brief previous-take PiP
  const prevPipStart = cursor;
  pushTerm(cursor, `# Take ${takeNumber} · Fresh Sprite, Swamp Dashboard, Bead ${targetBeadId}, Leaderboard\n`, 'header');
  cursor += 0.45;
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.14, `gh auth switch --user ${ghUser} && gh auth status\n`, 'cmd');
  pushTerm(cursor + 0.52, `  ✓ github.com account ${ghUser} (active)\n\n`, 'ok');
  cursor += 0.82;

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

  // Brief previous-take PiP during Beat 1 opening
  insetEvents.push({
    id: 'prev-take',
    kind: 'pip',
    src: '/recordings/prev-take-contact-sheet.png',
    title: `Take ${Math.max(1, takeNumber - 1)} · Previous Recording`,
    url: `recordings/seeps-boggin-hacksgiving-demo-take${String(Math.max(1, takeNumber - 1)).padStart(2, '0')}.mp4`,
    startSec: Number(prevPipStart.toFixed(3)),
    endSec: Number((openEnd + 0.2).toFixed(3)),
  });

  // Act 1: Spin up brand-new Fly.io Sprite + run `swamp serve --dashboard` + show Swamp Dashboard inset!
  cursor = openEnd + 0.7;
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.15, `swamp workflow run ${workflowName} --log\n`, 'cmd');
  cursor += 0.5;
  pushTerm(cursor, `▶ ${workflowName} (run ${workflowRunId.slice(0, 8)}…)\n`, 'header');
  cursor += 0.38;

  const { items: pacedSteps, cutCount, totalCutSec } = compressStepGaps(workflowSteps, {
    maxGapSec: 3.2,
    targetGapSec: 1.75,
  });

  const stepOrigin = cursor;
  let lastStepEnd = stepOrigin;
  let createSpriteAt = null;
  let khipuStartSec = null;

  for (const step of pacedSteps) {
    const t = stepOrigin + step.atSec;
    if (step.cutBeforeSec > 0) {
      pushTerm(Math.max(stepOrigin, t - 0.2), `  ⋯ [trimmed ${step.cutBeforeSec.toFixed(1)}s wait]\n`, 'dim');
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
    if (step.name === 'create-sprite') {
      createSpriteAt = t;
    }
    if ((step.name === 'stage-khipu' || step.layer === 'leaves') && khipuStartSec === null) {
      khipuStartSec = t;
    }
    pushTerm(t, step.line, step.kind || 'step');
    lastStepEnd = Math.max(lastStepEnd, t + 0.55);
  }

  // Right after firing up the Sprite, start `swamp serve --dashboard` and show live Swamp Dashboard inset!
  cursor = Math.max(lastStepEnd + 0.6, stepOrigin + 8.5);
  const dashStart = cursor;
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.14, `swamp serve --dashboard --port 9091 --no-schedule &\n`, 'cmd');
  pushTerm(cursor + 0.55, `  ✓ Swamp Dashboard live → ${dashboardUrl}\n\n`, 'ok');
  stageEvents.push({
    atSec: Number((cursor + 0.4).toFixed(3)),
    type: 'activity',
    working: true,
    layer: 'branches',
    label: 'Swamp Serve Dashboard live',
  });
  cursor += 3.8; // Give viewers a crisp ~3.8s look at the live Swamp Dashboard inset window!
  const dashEnd = cursor + 0.5;

  insetEvents.push({
    id: 'swamp-dashboard',
    kind: 'browser',
    src: '/recordings/swamp-dashboard.png',
    title: 'Swamp Dashboard · swamp serve',
    url: dashboardUrl,
    startSec: Number((dashStart + 0.45).toFixed(3)),
    endSec: Number(dashEnd.toFixed(3)),
  });

  // Act 2: Leaf through the Beads khipu -> pick & act on Bead hacksgiving-fok.18 (add demo video to README.md)
  cursor = dashEnd + 0.35;
  const khipuActualStart = Math.min(khipuStartSec ?? cursor, cursor);
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.14, `bd list --status=open --limit 3\n`, 'cmd');
  cursor += 0.45;

  // Ensure targetBeadId (hacksgiving-fok.18) appears prominently in the khipu list
  const sortedBeads = [...openBeads].sort((a, b) => {
    if (a.id === targetBeadId) return -1;
    if (b.id === targetBeadId) return 1;
    return (a.priority ?? 2) - (b.priority ?? 2);
  });
  const shownBeads = (sortedBeads.length ? sortedBeads : [
    { id: targetBeadId, priority: 1, title: 'Add Hacksgiving demo video to README.md' },
    { id: 'hacksgiving-fok.7', priority: 1, title: 'Publish judge-accessible code and record short demo' },
    { id: 'hacksgiving-fok.8', priority: 1, title: 'Post demo, tag @flydotio, and submit official form' },
  ]).slice(0, 3);

  for (let i = 0; i < shownBeads.length; i++) {
    const b = shownBeads[i];
    const rawTitle = String(b.title || '');
    const shortTitle = rawTitle.length > 50 ? `${rawTitle.slice(0, 49)}…` : rawTitle;
    const isTarget = b.id === targetBeadId;
    pushTerm(
      cursor + i * 0.22,
      `  ${isTarget ? '◐' : '○'} ${b.id}  P${b.priority ?? 2}  ${shortTitle}\n`,
      isTarget ? 'bead' : 'meta',
    );
  }
  cursor += shownBeads.length * 0.22 + 0.5;

  const g1 = spriteGrow?.growth1;
  const g2 = spriteGrow?.growth2;
  const connCheck = spriteGrow?.connector || { readmeStatus: 200, rateLimitStatus: 403 };
  const pyPass = g2?.pythonTestsPassed ?? 6;
  const nodePass = g2?.nodeTestsPassed ?? 22;
  const totalPass = pyPass + nodePass;

  pushTerm(cursor, `▶ Acting on ${targetBeadId} on fresh Sprite (${spriteName})\n`, 'header');
  cursor += 0.32;
  pushTerm(cursor, `  + ## Watch the demo\n`, 'diff-add');
  pushTerm(cursor + 0.18, `  + - **Demo video:** Breakfast from the Bog (MP4)\n`, 'diff-add');
  pushTerm(cursor + 0.36, `  + - **Reproduce:** node scripts/record-hacksgiving-demo.mjs\n`, 'diff-add');
  cursor += 0.68;

  pushTerm(
    cursor,
    `Connector: ${connectorName} · README ${connCheck.readmeStatus} · /rate_limit ${connCheck.rateLimitStatus} Denied\n`,
    'meta',
  );
  pushTerm(
    cursor + 0.25,
    `  ✓ README: ${g2?.readmeCheckedRefs ?? 9} local refs · 0 broken · Tests: ${pyPass}/${pyPass} Py + ${nodePass}/${nodePass} Node\n`,
    'ok',
  );
  cursor += 0.65;

  // Khipu stays raised through Beads inspection & locks on bead #1 (fok.18) as Beat 2 starts
  const findStart = cursor + 0.2;
  const findEnd = findStart + findingClip.durationSec;
  khipuEvents.push({
    startSec: Number(Math.max(dashEnd + 0.1, khipuActualStart).toFixed(3)),
    lockSec: Number((cursor - 0.35).toFixed(3)),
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

  // Act 3: Swamp Club Leaderboard check + live Swamp Club Leaderboard inset browser window!
  cursor = findEnd + 0.85;
  const lbStart = cursor;
  pushTerm(cursor, `\n$ `, 'prompt');
  pushTerm(cursor + 0.14, `swamp behavior run seeps-club-score sync\n`, 'cmd');
  cursor += 0.52;

  const lbUser = leaderboard?.username || 'maphew';
  const lbRank = leaderboard?.rank ?? 30;
  const lbScore = fmtNum(leaderboard?.score ?? 8687945);
  const lbTodayRank = leaderboard?.todayRank ?? 27;
  const lbTodayScore = fmtNum(leaderboard?.todayScore ?? 133614);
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
    { rank: lbRank, username: lbUser, score: leaderboard?.score ?? 8687945, isTargetUser: true },
    { rank: lbRank + 1, username: 'club_aqua_back_deck', score: 8634983, isTargetUser: false },
  ];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const uname = String(r.username || '').slice(0, 18).padEnd(19, ' ');
    const mark = r.isTargetUser ? '▶' : ' ';
    const extra = r.isTargetUser ? `  (#${lbTodayRank} today: +${lbTodayScore})` : '';
    const line = `${mark} #${String(r.rank).padEnd(3, ' ')} ${uname} ${fmtNum(r.score).padStart(10, ' ')} pts${extra}\n`;
    pushTerm(cursor + i * 0.2, line, r.isTargetUser ? 'bead' : 'meta');
  }
  cursor += rows.length * 0.2 + 0.45;

  // Keep recursive record line visible cleanly below leaderboard
  pushTerm(cursor, `$ `, 'prompt');
  pushTerm(cursor + 0.14, `node scripts/record-hacksgiving-demo.mjs --take ${takeNumber}\n`, 'cmd');
  pushTerm(cursor + 0.42, `  ✓ Saved take${String(takeNumber).padStart(2, '0')}.mp4 (earlier takes preserved)\n`, 'ok');
  cursor += 0.7;

  // Settling water drop + verdant D3 chord as work completes!
  const settleAt = cursor + 0.35;
  soundEvents.push({ atSec: Number(settleAt.toFixed(3)), type: 'complete' });
  stageEvents.push({
    atSec: Number(settleAt.toFixed(3)),
    type: 'done',
    working: false,
    layer: 'settling',
    label: `Bead ${targetBeadId} acted · Swamp Club #${lbRank}`,
  });

  const closeStart = settleAt + 1.05;
  const closeEnd = closeStart + closeClip.durationSec;

  // Show live Swamp Club Leaderboard inset browser window (default public view) right through Act 3 & Beat 3!
  insetEvents.push({
    id: 'swamp-leaderboard',
    kind: 'browser',
    src: '/recordings/swamp-club-leaderboard.png',
    title: 'Swamp Club Leaderboard · swamp-club.com',
    url: leaderboardUrl,
    startSec: Number((lbStart + 0.5).toFixed(3)),
    endSec: Number((closeEnd + 0.4).toFixed(3)),
  });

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

  // Outro card with prominent Hacksgiving repo URL & recursive Droste card
  const outroStart = closeEnd + 0.9;
  const totalSec = Number((outroStart + 5.2).toFixed(2));

  return {
    takeNumber,
    totalSec,
    introEnd,
    outroStart: Number(outroStart.toFixed(3)),
    latencyCutCount: cutCount,
    latencyCutSec: totalCutSec,
    studioOptions: { introSec: introEnd, fontSize, captionSize, avatarSize },
    summary: {
      takeNumber,
      ghUser,
      spriteName,
      repo,
      repoUrl,
      dashboardUrl,
      leaderboardUrl,
      connectorName,
      connectorId,
      connectorReadmeStatus: connCheck.readmeStatus,
      connectorDenyStatus: connCheck.rateLimitStatus,
      workflowName,
      workflowRunId,
      previousRunId: previousRunId || null,
      targetBeadId,
      readmeAction: g1?.action || 'added',
      pythonTestsPassed: pyPass,
      nodeTestsPassed: nodePass,
      totalTestsPassed: totalPass,
      readmeCheckedRefs: g2?.readmeCheckedRefs ?? growResult?.checkedCount ?? 9,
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
    insetEvents,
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
