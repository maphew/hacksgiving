export const BOG_LINES = Object.freeze({
  prompt: {
    label: 'Breakfast prompt',
    text: 'Compost this repo. Grow something we can breakfast on in the morning.',
    v3Text: '[calm, conversational] Compost this repo. Grow something we can breakfast on in the morning.',
  },
  growing: {
    label: 'Found something worth growing',
    text: 'I found something worth growing.',
    v3Text: '[dryly, unhurried] I found something worth growing.',
  },
  reply: {
    label: 'The bog remembers (dry, unhurried)',
    text: 'The bog remembers.',
    v3Text: '[dryly, low, unhurried] The bog remembers.',
  },
  'reply-delight': {
    label: 'The bog remembers (quiet burst of delight)',
    text: 'The bog remembers.',
    v3Text: '[warmly, brief quiet chuckle, then settling back down] The bog remembers.',
    stabilityDelta: -0.1,
    style: 0.25,
  },
});

export const PREMADE_VOICES = Object.freeze([
  Object.freeze({
    slug: 'callum',
    id: 'N2lVS1w4EtoT3dr4eOWO',
    name: 'Callum',
    note: 'Husky, gravelly trickster (ElevenLabs premade)',
    group: 'premade',
    stability: 0.42,
    similarity_boost: 0.78,
  }),
  Object.freeze({
    slug: 'lily',
    id: 'pFZP5JQG7iQjIQuC4Bku',
    name: 'Lily',
    note: 'Hushed, atmospheric storyteller (ElevenLabs premade)',
    group: 'premade',
    stability: 0.42,
    similarity_boost: 0.78,
    previewUrl: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/pFZP5JQG7iQjIQuC4Bku/89b68b35-b3dd-4348-a84a-a3c13a3c2b30.mp3',
  }),
  Object.freeze({
    slug: 'bill',
    id: 'pqHfZKP75CvOlQylNhV4',
    name: 'Bill',
    note: 'Weathered, unhurried elder (ElevenLabs premade)',
    group: 'premade',
    stability: 0.4,
    similarity_boost: 0.78,
    previewUrl: 'https://storage.googleapis.com/eleven-public-prod/premade/voices/pqHfZKP75CvOlQylNhV4/d782b3ff-84ba-4029-848c-acf01285524d.mp3',
  }),
]);

export const LOCAL_VOICES = Object.freeze([
  Object.freeze({
    slug: 'david',
    name: 'David',
    note: 'Windows SAPI placeholder',
    group: 'local',
    lines: Object.freeze(['prompt', 'reply']),
  }),
  Object.freeze({
    slug: 'zira',
    name: 'Zira',
    note: 'Windows SAPI placeholder',
    group: 'local',
    lines: Object.freeze(['prompt', 'reply']),
  }),
]);

export const COMMUNITY_QUERIES = Object.freeze([
  'Grandpa Georg',
  'Frederick',
  'Spuds Oxley',
  'Squeegal',
  'gravelly',
  'weathered',
  'eccentric',
  'hermit',
]);

export const DEFAULT_MODEL_ID = 'eleven_multilingual_v2';
export const MAX_LINE_CHARS = 140;
export const MAX_STAGE_LINE_CHARS = 220;

export const STAGE_MOODS = Object.freeze({
  dry: Object.freeze({ v3Tag: '[dryly, low, unhurried]', stabilityDelta: 0, style: 0.12 }),
  delight: Object.freeze({ v3Tag: '[warmly, brief quiet chuckle, then settling back down]', stabilityDelta: -0.1, style: 0.26 }),
  hushed: Object.freeze({ v3Tag: '[hushed, close-mic, calm]', stabilityDelta: 0.06, style: 0.08 }),
  warn: Object.freeze({ v3Tag: '[measured, dryly cautious]', stabilityDelta: 0.04, style: 0.16 }),
});

export function normalizeLineText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

export function hashLineText(text) {
  const bytes = new TextEncoder().encode(normalizeLineText(text));
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function lineCacheId(lineKey, customText = '') {
  const line = BOG_LINES[lineKey];
  const normalized = normalizeLineText(customText);
  if (!normalized || (line && normalized === normalizeLineText(line.text))) {
    return lineKey;
  }
  return `${lineKey}-t${hashLineText(normalized)}`;
}

export function parseDotEnv(source) {
  const result = {};
  for (const rawLine of String(source ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

export function safeSlug(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'voice';
}

export function buildTtsPayload(lineKey, voice = {}, modelId = DEFAULT_MODEL_ID, customText = '') {
  const line = BOG_LINES[lineKey];
  if (!line) throw new Error(`Unknown line: ${lineKey}`);
  const normalized = normalizeLineText(customText);
  if (normalized.length > MAX_LINE_CHARS) {
    throw new Error(`Line text must be ${MAX_LINE_CHARS} characters or fewer.`);
  }
  const isCustom = Boolean(normalized) && normalized !== normalizeLineText(line.text);
  const effectiveModel = modelId || DEFAULT_MODEL_ID;
  const isV3 = effectiveModel === 'eleven_v3';
  const baseStability = typeof voice.stability === 'number' ? voice.stability : 0.42;
  const stability = Math.max(0.2, Math.min(0.95, baseStability + (line.stabilityDelta ?? 0)));
  const voiceSettings = {
    stability: Number(stability.toFixed(2)),
    similarity_boost: typeof voice.similarity_boost === 'number' ? voice.similarity_boost : 0.78,
  };
  if (!isV3) {
    voiceSettings.style = line.style ?? 0.12;
    voiceSettings.use_speaker_boost = true;
  }
  return {
    text: isCustom ? normalized : (isV3 ? line.v3Text : line.text),
    model_id: effectiveModel,
    voice_settings: voiceSettings,
  };
}

export function stageLineCacheKey(text, mood = 'dry') {
  const safeMood = STAGE_MOODS[mood] ? mood : 'dry';
  return `stage-${safeMood}-t${hashLineText(`${safeMood}:${normalizeLineText(text)}`)}`;
}

export function buildStageTtsPayload(text, mood = 'dry', voice = {}, modelId = DEFAULT_MODEL_ID) {
  const normalized = normalizeLineText(text);
  if (!normalized) throw new Error('Stage narration text cannot be empty.');
  if (normalized.length > MAX_STAGE_LINE_CHARS) {
    throw new Error(`Stage narration text must be ${MAX_STAGE_LINE_CHARS} characters or fewer.`);
  }
  const moodSpec = STAGE_MOODS[mood] || STAGE_MOODS.dry;
  const effectiveModel = modelId || DEFAULT_MODEL_ID;
  const isV3 = effectiveModel === 'eleven_v3';
  const baseStability = typeof voice.stability === 'number' ? voice.stability : 0.42;
  const stability = Math.max(0.2, Math.min(0.95, baseStability + moodSpec.stabilityDelta));
  const voiceSettings = {
    stability: Number(stability.toFixed(2)),
    similarity_boost: typeof voice.similarity_boost === 'number' ? voice.similarity_boost : 0.78,
  };
  if (!isV3) {
    voiceSettings.style = moodSpec.style;
    voiceSettings.use_speaker_boost = true;
  }
  return {
    text: isV3 ? `${moodSpec.v3Tag} ${normalized}` : normalized,
    model_id: effectiveModel,
    voice_settings: voiceSettings,
  };
}
