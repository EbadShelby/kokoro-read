import type {
  KokoroHealthResponse,
  KokoroVoiceInfo,
  KokoroWordTimestamp,
  TtsRequest,
  TtsResponse,
} from '../shared/types.js';

const LOCAL_FALLBACK_URL = 'http://localhost:8880';

export function resolveKokoroUrl(override?: string | null): string {
  const envDefault = (process.env.KOKORO_BASE_URL || LOCAL_FALLBACK_URL)
    .trim()
    .replace(/\/+$/, '');
  const candidate = (override || '').trim().replace(/\/+$/, '');

  // When running inside Docker (KOKORO_BASE_URL=http://kokoro-tts:8880), treat the
  // browser's default "http://localhost:8880" as "use server default" so 1-command
  // Docker Compose works out of the box without users having to change Settings.
  if (
    !candidate ||
    (candidate === LOCAL_FALLBACK_URL && envDefault !== LOCAL_FALLBACK_URL)
  ) {
    return envDefault;
  }
  return candidate;
}

function getMimeType(format: TtsRequest['format']): string {
  switch (format) {
    case 'wav':
      return 'audio/wav';
    case 'opus':
      return 'audio/ogg';
    case 'mp3':
    default:
      return 'audio/mpeg';
  }
}

interface RawTimestampItem {
  word?: string;
  text?: string;
  start_time?: number;
  end_time?: number;
  start?: number;
  end?: number;
}

function normalizeTimestampList(raw: unknown): KokoroWordTimestamp[] {
  if (!Array.isArray(raw)) return [];
  const result: KokoroWordTimestamp[] = [];
  for (const item of raw as RawTimestampItem[]) {
    if (!item || typeof item !== 'object') continue;
    const word = String(item.word ?? item.text ?? '').trim();
    const start = Number(item.start_time ?? item.start);
    const end = Number(item.end_time ?? item.end);
    if (!word || !Number.isFinite(start) || !Number.isFinite(end)) continue;
    result.push({
      word,
      start: Math.max(0, start),
      end: Math.max(start, end),
    });
  }
  return result;
}

interface RawCaptionedPayload {
  audio?: string;
  audio_base64?: string;
  b64_json?: string;
  timestamps?: unknown;
  word_timestamps?: unknown;
}

export function parseCaptionedBody(bodyText: string): {
  audioBase64: string;
  timestamps: KokoroWordTimestamp[];
} {
  const trimmed = bodyText.trim();
  if (!trimmed) {
    throw new Error('Kokoro returned an empty response body.');
  }

  // Case 1: Single JSON object
  try {
    const parsed = JSON.parse(trimmed) as RawCaptionedPayload;
    const audioBase64 = parsed.audio || parsed.audio_base64 || parsed.b64_json || '';
    const timestamps = normalizeTimestampList(parsed.timestamps ?? parsed.word_timestamps);
    if (audioBase64) {
      return { audioBase64, timestamps };
    }
  } catch {
    // Fall through to NDJSON parsing
  }

  // Case 2: NDJSON (multiple JSON objects separated by newlines)
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const audioChunks: Buffer[] = [];
  const allTimestamps: KokoroWordTimestamp[] = [];
  let timeOffset = 0;

  for (const line of lines) {
    const parsed = JSON.parse(line) as RawCaptionedPayload;
    const b64 = parsed.audio || parsed.audio_base64 || parsed.b64_json;
    if (b64) {
      audioChunks.push(Buffer.from(b64, 'base64'));
    }
    const chunkTimestamps = normalizeTimestampList(
      parsed.timestamps ?? parsed.word_timestamps,
    );
    if (chunkTimestamps.length > 0) {
      // Detect whether timestamps are already cumulative or reset per chunk
      const firstStart = chunkTimestamps[0].start;
      const shouldOffset = allTimestamps.length > 0 && firstStart < timeOffset - 0.05;
      const offset = shouldOffset ? timeOffset : 0;
      for (const ts of chunkTimestamps) {
        allTimestamps.push({
          word: ts.word,
          start: ts.start + offset,
          end: ts.end + offset,
        });
      }
      const last = allTimestamps[allTimestamps.length - 1];
      if (last) timeOffset = Math.max(timeOffset, last.end);
    }
  }

  if (audioChunks.length === 0) {
    throw new Error('Could not find audio payload in Kokoro captioned_speech response.');
  }

  return {
    audioBase64: Buffer.concat(audioChunks).toString('base64'),
    timestamps: allTimestamps,
  };
}

interface RawVoiceEntry {
  id?: string;
  name?: string;
  overall_grade?: string | null;
  target_quality?: string | null;
  training_duration?: string | null;
}

export function parseVoicesPayload(data: unknown): {
  voices: KokoroVoiceInfo[];
  defaultVoice?: string;
} {
  let rawList: unknown[] = [];
  let defaultVoice: string | undefined;

  if (Array.isArray(data)) {
    rawList = data;
  } else if (data && typeof data === 'object') {
    const obj = data as { voices?: unknown; default_voice?: unknown };
    if (Array.isArray(obj.voices)) rawList = obj.voices;
    if (typeof obj.default_voice === 'string' && obj.default_voice.trim()) {
      defaultVoice = obj.default_voice.trim();
    }
  }

  const seen = new Set<string>();
  const normalized: KokoroVoiceInfo[] = [];

  for (const item of rawList) {
    if (typeof item === 'string') {
      const id = item.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      normalized.push({ id, name: id });
      continue;
    }

    if (item && typeof item === 'object') {
      const v = item as RawVoiceEntry;
      const id = String(v.id ?? v.name ?? '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      normalized.push({
        id,
        name: String(v.name ?? id).trim() || id,
        ...(typeof v.overall_grade === 'string' && v.overall_grade
          ? { overallGrade: v.overall_grade }
          : {}),
        ...(typeof v.target_quality === 'string' && v.target_quality
          ? { targetQuality: v.target_quality }
          : {}),
        ...(typeof v.training_duration === 'string' && v.training_duration
          ? { trainingDuration: v.training_duration }
          : {}),
      });
    }
  }

  // Sort English Kokoro voices (af_, am_, bf_, bm_) first for convenience
  const rank = (id: string): number => {
    if (id === 'af_heart') return 0;
    if (id === 'af_bella') return 1;
    if (id.startsWith('af_')) return 2;
    if (id === 'am_michael') return 3;
    if (id === 'am_adam') return 4;
    if (id.startsWith('am_')) return 5;
    if (id.startsWith('bf_')) return 6;
    if (id.startsWith('bm_')) return 7;
    return 10;
  };

  normalized.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
  return { voices: normalized, defaultVoice };
}

export async function fetchKokoroVoices(
  baseUrl: string,
): Promise<{ voices: KokoroVoiceInfo[]; defaultVoice?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(`${baseUrl}/v1/audio/voices`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Voices request failed (${res.status} ${res.statusText})`);
    }
    const data = await res.json();
    return parseVoicesPayload(data);
  } finally {
    clearTimeout(timeout);
  }
}

export async function checkKokoroHealth(baseUrl: string): Promise<KokoroHealthResponse> {
  try {
    const { voices } = await fetchKokoroVoices(baseUrl);
    return {
      ok: true,
      baseUrl,
      voicesCount: voices.length,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to reach Kokoro-FastAPI';
    return {
      ok: false,
      baseUrl,
      error: message,
    };
  }
}

export async function synthesizeSpeech(
  baseUrl: string,
  req: TtsRequest,
): Promise<TtsResponse> {
  const format = req.format ?? 'mp3';
  const mimeType = getMimeType(format);
  const clampedSpeed = Math.min(2.5, Math.max(0.5, Number(req.speed) || 1.0));

  const payload = {
    model: 'kokoro',
    input: req.text,
    voice: req.voice || 'af_heart',
    speed: clampedSpeed,
    response_format: format,
    stream: false,
    return_timestamps: true,
  };

  // Primary: /dev/captioned_speech (returns audio + native word-level timestamps)
  const captionedRes = await fetch(`${baseUrl}/dev/captioned_speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (captionedRes.ok) {
    const contentType = captionedRes.headers.get('content-type') || '';
    if (contentType.includes('audio/')) {
      // Edge case: server returned raw audio bytes directly
      const buf = Buffer.from(await captionedRes.arrayBuffer());
      return {
        audioBase64: buf.toString('base64'),
        mimeType: contentType.split(';')[0] || mimeType,
        timestamps: [],
        timingSource: 'estimated',
      };
    }

    const bodyText = await captionedRes.text();
    const { audioBase64, timestamps } = parseCaptionedBody(bodyText);
    return {
      audioBase64,
      mimeType,
      timestamps,
      timingSource: timestamps.length > 0 ? 'kokoro' : 'estimated',
    };
  }

  // Fallback for standard OpenAI-compatible TTS endpoints without /dev/captioned_speech
  if ([404, 405, 501].includes(captionedRes.status)) {
    const fallbackRes = await fetch(`${baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'kokoro',
        input: req.text,
        voice: req.voice || 'af_heart',
        speed: clampedSpeed,
        response_format: format,
      }),
    });

    if (!fallbackRes.ok) {
      const detail = await fallbackRes.text().catch(() => fallbackRes.statusText);
      throw new Error(`Kokoro fallback TTS failed (${fallbackRes.status}): ${detail}`);
    }

    const buf = Buffer.from(await fallbackRes.arrayBuffer());
    return {
      audioBase64: buf.toString('base64'),
      mimeType,
      timestamps: [],
      timingSource: 'estimated',
    };
  }

  const errDetail = await captionedRes.text().catch(() => captionedRes.statusText);
  throw new Error(`Kokoro TTS failed (${captionedRes.status}): ${errDetail}`);
}
