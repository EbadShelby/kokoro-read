import JSZip from 'jszip';
import type { ChapterContent, PronunciationRule } from '../../shared/types';
import { requestTtsChunk } from './api';
import {
  base64ToArrayBuffer,
  getCachedChunkAudio,
  putCachedChunkAudio,
} from './audioCache';
import { alignPreparedChunkTimings, prepareChunkForTts } from './pronunciation';

export type SubtitleFormat = 'none' | 'srt' | 'vtt';
export type BatchExportMode = 'combined' | 'zip';

export interface ExportProgress {
  completed: number;
  total: number;
  cachedHits: number;
  chapterCurrent?: number;
  chapterTotal?: number;
  chapterTitle?: string;
}

export interface BatchExportResult {
  fileBlob: Blob;
  fileName: string;
  subtitleText: string | null;
  subtitleFileName: string | null;
  totalDurationSeconds: number;
  chaptersCount: number;
}

export interface ExportResult {
  mp3Blob: Blob;
  subtitleText: string | null;
  subtitleFormat: SubtitleFormat;
  totalDurationSeconds: number;
  baseFileName: string;
}

// MPEG Layer III bitrate & sample-rate tables (MPEG-1, MPEG-2, MPEG-2.5)
const BITRATES_V1_L3 = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
];
const BITRATES_V2_L3 = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
];
const SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000, 0], // MPEG-1
  2: [22050, 24000, 16000, 0], // MPEG-2 (Kokoro-FastAPI uses 24kHz)
  0: [11025, 12000, 8000, 0], // MPEG-2.5
};

function hasAsciiMarker(bytes: Uint8Array, start: number, end: number, marker: string): boolean {
  const limit = Math.min(end, bytes.length) - marker.length;
  for (let i = start; i <= limit; i++) {
    let matched = true;
    for (let j = 0; j < marker.length; j++) {
      if (bytes[i + j] !== marker.charCodeAt(j)) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

/**
 * Extracts raw playable MPEG Layer III audio frames from an MP3 buffer while
 * stripping ID3v2 headers, ID3v1 trailers, and Xing/Info/VBRI duration frames
 * so concatenated chunks report accurate total duration in media players.
 */
export function stripMp3MetadataAndMeasure(buffer: ArrayBuffer): {
  frames: Uint8Array;
  durationSeconds: number;
  frameCount: number;
} {
  const bytes = new Uint8Array(buffer);
  let offset = 0;
  let end = bytes.length;

  // Strip ID3v2 tag header at beginning
  if (
    end >= 10 &&
    bytes[0] === 0x49 &&
    bytes[1] === 0x44 &&
    bytes[2] === 0x33
  ) {
    const flags = bytes[5];
    const tagSize =
      ((bytes[6] & 0x7f) << 21) |
      ((bytes[7] & 0x7f) << 14) |
      ((bytes[8] & 0x7f) << 7) |
      (bytes[9] & 0x7f);
    offset = 10 + tagSize + (flags & 0x10 ? 10 : 0);
  }

  // Strip trailing ID3v1 tag ("TAG" 128 bytes from end)
  if (
    end - offset >= 128 &&
    bytes[end - 128] === 0x54 &&
    bytes[end - 127] === 0x41 &&
    bytes[end - 126] === 0x47
  ) {
    end -= 128;
  }

  const slices: Uint8Array[] = [];
  let totalDuration = 0;
  let frameCount = 0;
  let sawFirstFrame = false;

  while (offset + 4 <= end) {
    // Check 11-bit MPEG frame sync (0xFF followed by 0xE0+)
    if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) {
      offset++;
      continue;
    }

    const versionBits = (bytes[offset + 1] >> 3) & 0x03;
    const layerBits = (bytes[offset + 1] >> 1) & 0x03;
    const bitrateIdx = (bytes[offset + 2] >> 4) & 0x0f;
    const sampleRateIdx = (bytes[offset + 2] >> 2) & 0x03;
    const padding = (bytes[offset + 2] >> 1) & 0x01;

    // Layer III only (layerBits === 1), valid version (not 1)
    if (versionBits === 1 || layerBits !== 1) {
      offset++;
      continue;
    }

    const sampleRate = SAMPLE_RATES[versionBits]?.[sampleRateIdx] ?? 0;
    const bitrateKbps =
      versionBits === 3 ? BITRATES_V1_L3[bitrateIdx] : BITRATES_V2_L3[bitrateIdx];

    if (!sampleRate || !bitrateKbps) {
      offset++;
      continue;
    }

    const samplesPerFrame = versionBits === 3 ? 1152 : 576;
    const frameLength =
      Math.floor(((samplesPerFrame / 8) * (bitrateKbps * 1000)) / sampleRate) +
      padding;

    if (frameLength < 4 || offset + frameLength > end) {
      break;
    }

    // Drop Xing / Info / VBRI metadata frame if it is the very first frame
    if (!sawFirstFrame) {
      sawFirstFrame = true;
      const scanEnd = Math.min(offset + frameLength, offset + 64);
      if (
        hasAsciiMarker(bytes, offset + 4, scanEnd, 'Xing') ||
        hasAsciiMarker(bytes, offset + 4, scanEnd, 'Info') ||
        hasAsciiMarker(bytes, offset + 4, scanEnd, 'VBRI')
      ) {
        offset += frameLength;
        continue;
      }
    }

    slices.push(bytes.subarray(offset, offset + frameLength));
    totalDuration += samplesPerFrame / sampleRate;
    frameCount++;
    offset += frameLength;
  }

  if (frameCount === 0) {
    return { frames: bytes, durationSeconds: 0, frameCount: 0 };
  }

  const totalBytes = slices.reduce((sum, s) => sum + s.byteLength, 0);
  const combined = new Uint8Array(totalBytes);
  let cursor = 0;
  for (const s of slices) {
    combined.set(s, cursor);
    cursor += s.byteLength;
  }

  return {
    frames: combined,
    durationSeconds: totalDuration,
    frameCount,
  };
}

export function formatSubtitleTimestamp(seconds: number, format: 'srt' | 'vtt'): string {
  const safe = Math.max(0, seconds);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hr = Math.floor(totalMin / 60);

  const sep = format === 'srt' ? ',' : '.';
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return `${pad2(hr)}:${pad2(min)}:${pad2(sec)}${sep}${pad3(ms)}`;
}

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export function buildSubtitles(cues: SubtitleCue[], format: 'srt' | 'vtt'): string {
  const lines: string[] = [];
  if (format === 'vtt') {
    lines.push('WEBVTT', '');
  }

  cues.forEach((cue, idx) => {
    const startStr = formatSubtitleTimestamp(cue.start, format);
    const endStr = formatSubtitleTimestamp(Math.max(cue.start + 0.05, cue.end), format);
    if (format === 'srt') {
      lines.push(String(idx + 1));
    }
    lines.push(`${startStr} --> ${endStr}`);
    lines.push(cue.text);
    lines.push('');
  });

  return lines.join('\n');
}

export function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 80);
  return cleaned || 'kokoro-read-chapter';
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportChapterAudio(options: {
  chapter: ChapterContent;
  voiceSpec: string;
  kokoroBaseUrl: string;
  subtitleFormat: SubtitleFormat;
  pronunciationRules?: PronunciationRule[];
  ignoreSymbols?: boolean;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}): Promise<ExportResult> {
  const {
    chapter,
    voiceSpec,
    kokoroBaseUrl,
    subtitleFormat,
    pronunciationRules = [],
    ignoreSymbols = true,
    signal,
    onProgress,
  } = options;
  const total = chapter.chunks.length;
  const mp3Parts: Uint8Array[] = [];
  const cues: SubtitleCue[] = [];

  let cumulativeTime = 0;
  let cachedHits = 0;

  for (let i = 0; i < total; i++) {
    if (signal.aborted) {
      throw new DOMException('Export cancelled', 'AbortError');
    }

    const chunk = chapter.chunks[i];
    const prepared = prepareChunkForTts(chunk, pronunciationRules, {
      ignoreSymbols,
    });
    if (prepared.isSilent) {
      onProgress({ completed: i + 1, total, cachedHits });
      continue;
    }
    let audioBytes: ArrayBuffer;
    let timestamps;
    let timingSource: 'kokoro' | 'estimated';

    const cached = await getCachedChunkAudio(prepared.ttsText, voiceSpec);
    if (cached) {
      cachedHits++;
      audioBytes = cached.audioBytes;
      timestamps = cached.timestamps;
      timingSource = cached.timingSource;
    } else {
      const res = await requestTtsChunk(
        {
          text: prepared.ttsText,
          voice: voiceSpec,
          speed: 1.0,
          format: 'mp3',
        },
        kokoroBaseUrl,
        signal,
      );
      audioBytes = base64ToArrayBuffer(res.audioBase64);
      timestamps = res.timestamps;
      timingSource = res.timingSource;
      void putCachedChunkAudio(prepared.ttsText, voiceSpec, {
        audioBytes,
        mimeType: res.mimeType,
        timestamps,
        timingSource,
      });
    }

    const { frames, durationSeconds } = stripMp3MetadataAndMeasure(audioBytes);
    mp3Parts.push(frames);

    const aligned = alignPreparedChunkTimings(
      chunk,
      prepared,
      timestamps,
      timingSource,
      durationSeconds || Math.max(0.5, chunk.tokens.length * 0.32),
    );

    const chunkDuration =
      durationSeconds > 0
        ? durationSeconds
        : aligned[aligned.length - 1]?.end ?? 0.5;

    if (subtitleFormat !== 'none' && aligned.length > 0) {
      // Split long chunks into readable ~10-word subtitle cues for clean viewing
      const WORDS_PER_CUE = 10;
      for (let w = 0; w < chunk.tokens.length; w += WORDS_PER_CUE) {
        const sliceTokens = chunk.tokens.slice(w, w + WORDS_PER_CUE);
        const firstTiming = aligned[w];
        const lastTiming = aligned[Math.min(aligned.length - 1, w + sliceTokens.length - 1)];
        const cueStart = cumulativeTime + (firstTiming?.start ?? 0);
        const cueEnd = cumulativeTime + (lastTiming?.end ?? chunkDuration);
        const cueText = sliceTokens
          .map((t) => t.text)
          .join(' ')
          .trim();
        if (cueText) {
          cues.push({ start: cueStart, end: cueEnd, text: cueText });
        }
      }
    }

    cumulativeTime += chunkDuration;
    onProgress({ completed: i + 1, total, cachedHits });
  }

  const totalByteLength = mp3Parts.reduce((sum, p) => sum + p.byteLength, 0);
  const merged = new Uint8Array(totalByteLength);
  let cursor = 0;
  for (const part of mp3Parts) {
    merged.set(part, cursor);
    cursor += part.byteLength;
  }

  const mp3Blob = new Blob([merged], { type: 'audio/mpeg' });
  const subtitleText =
    subtitleFormat === 'none' ? null : buildSubtitles(cues, subtitleFormat);

  return {
    mp3Blob,
    subtitleText,
    subtitleFormat,
    totalDurationSeconds: cumulativeTime,
    baseFileName: sanitizeFileName(chapter.title),
  };
}

function concatByteArrays(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const totalLen = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const merged = new Uint8Array(new ArrayBuffer(totalLen));
  let cursor = 0;
  for (const part of parts) {
    merged.set(part, cursor);
    cursor += part.byteLength;
  }
  return merged;
}

/**
 * Exports a range of chapters either as one continuous combined MP3
 * (with optional combined subtitles) or as a ZIP bundle containing one
 * numbered MP3 (+ optional subtitle) per chapter.
 */
export async function exportChaptersBatch(options: {
  bookTitle: string;
  chapters: ChapterContent[];
  startChapterNumber: number; // 1-indexed for clean file naming
  mode: BatchExportMode;
  voiceSpec: string;
  kokoroBaseUrl: string;
  subtitleFormat: SubtitleFormat;
  pronunciationRules?: PronunciationRule[];
  ignoreSymbols?: boolean;
  signal: AbortSignal;
  onProgress: (progress: ExportProgress) => void;
}): Promise<BatchExportResult> {
  const {
    bookTitle,
    chapters,
    startChapterNumber,
    mode,
    voiceSpec,
    kokoroBaseUrl,
    subtitleFormat,
    pronunciationRules = [],
    ignoreSymbols = true,
    signal,
    onProgress,
  } = options;

  const totalChunks = chapters.reduce((sum, ch) => sum + ch.chunks.length, 0);
  let completedChunks = 0;
  let cachedHits = 0;
  let totalDuration = 0;

  const combinedMp3Parts: Uint8Array[] = [];
  const combinedCues: SubtitleCue[] = [];
  const zip = mode === 'zip' ? new JSZip() : null;
  const padDigits = Math.max(2, String(startChapterNumber + chapters.length - 1).length);

  for (let cIdx = 0; cIdx < chapters.length; cIdx++) {
    const chapter = chapters[cIdx];
    const chapterNum = startChapterNumber + cIdx;
    const chapterParts: Uint8Array[] = [];
    const chapterCues: SubtitleCue[] = [];
    let chapterTime = 0;

    for (let i = 0; i < chapter.chunks.length; i++) {
      if (signal.aborted) {
        throw new DOMException('Export cancelled', 'AbortError');
      }

      const chunk = chapter.chunks[i];
      const prepared = prepareChunkForTts(chunk, pronunciationRules, {
        ignoreSymbols,
      });

      if (prepared.isSilent) {
        completedChunks++;
        onProgress({
          completed: completedChunks,
          total: totalChunks,
          cachedHits,
          chapterCurrent: cIdx + 1,
          chapterTotal: chapters.length,
          chapterTitle: chapter.title,
        });
        continue;
      }

      let audioBytes: ArrayBuffer;
      let timestamps;
      let timingSource: 'kokoro' | 'estimated';

      const cached = await getCachedChunkAudio(prepared.ttsText, voiceSpec);
      if (cached) {
        cachedHits++;
        audioBytes = cached.audioBytes;
        timestamps = cached.timestamps;
        timingSource = cached.timingSource;
      } else {
        const res = await requestTtsChunk(
          {
            text: prepared.ttsText,
            voice: voiceSpec,
            speed: 1.0,
            format: 'mp3',
          },
          kokoroBaseUrl,
          signal,
        );
        audioBytes = base64ToArrayBuffer(res.audioBase64);
        timestamps = res.timestamps;
        timingSource = res.timingSource;
        void putCachedChunkAudio(prepared.ttsText, voiceSpec, {
          audioBytes,
          mimeType: res.mimeType,
          timestamps,
          timingSource,
        });
      }

      const { frames, durationSeconds } = stripMp3MetadataAndMeasure(audioBytes);
      if (mode === 'combined') {
        combinedMp3Parts.push(frames);
      } else {
        chapterParts.push(frames);
      }

      const aligned = alignPreparedChunkTimings(
        chunk,
        prepared,
        timestamps,
        timingSource,
        durationSeconds || Math.max(0.5, chunk.tokens.length * 0.32),
      );

      const chunkDuration =
        durationSeconds > 0
          ? durationSeconds
          : aligned[aligned.length - 1]?.end ?? 0.5;

      if (subtitleFormat !== 'none' && aligned.length > 0) {
        const WORDS_PER_CUE = 10;
        const baseOffset = mode === 'combined' ? totalDuration : chapterTime;
        const targetCues = mode === 'combined' ? combinedCues : chapterCues;
        for (let w = 0; w < chunk.tokens.length; w += WORDS_PER_CUE) {
          const sliceTokens = chunk.tokens.slice(w, w + WORDS_PER_CUE);
          const firstTiming = aligned[w];
          const lastTiming =
            aligned[Math.min(aligned.length - 1, w + sliceTokens.length - 1)];
          const cueStart = baseOffset + (firstTiming?.start ?? 0);
          const cueEnd = baseOffset + (lastTiming?.end ?? chunkDuration);
          const cueText = sliceTokens
            .map((t) => t.text)
            .join(' ')
            .trim();
          if (cueText) {
            targetCues.push({ start: cueStart, end: cueEnd, text: cueText });
          }
        }
      }

      chapterTime += chunkDuration;
      totalDuration += chunkDuration;
      completedChunks++;

      onProgress({
        completed: completedChunks,
        total: totalChunks,
        cachedHits,
        chapterCurrent: cIdx + 1,
        chapterTotal: chapters.length,
        chapterTitle: chapter.title,
      });
    }

    if (zip) {
      const prefix = String(chapterNum).padStart(padDigits, '0');
      const chFileName = `${prefix}-${sanitizeFileName(chapter.title)}`;
      zip.file(`${chFileName}.mp3`, concatByteArrays(chapterParts));
      if (subtitleFormat !== 'none' && chapterCues.length > 0) {
        zip.file(
          `${chFileName}.${subtitleFormat}`,
          buildSubtitles(chapterCues, subtitleFormat),
        );
      }
    }
  }

  const endChapterNumber = startChapterNumber + chapters.length - 1;
  const rangeBase = `${sanitizeFileName(bookTitle)}-ch${startChapterNumber}-${endChapterNumber}`;

  if (mode === 'zip' && zip) {
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    return {
      fileBlob: zipBlob,
      fileName: `${rangeBase}.zip`,
      subtitleText: null,
      subtitleFileName: null,
      totalDurationSeconds: totalDuration,
      chaptersCount: chapters.length,
    };
  }

  const mp3Blob = new Blob([concatByteArrays(combinedMp3Parts)], {
    type: 'audio/mpeg',
  });
  const subtitleText =
    subtitleFormat === 'none' ? null : buildSubtitles(combinedCues, subtitleFormat);

  return {
    fileBlob: mp3Blob,
    fileName: `${rangeBase}.mp3`,
    subtitleText,
    subtitleFileName:
      subtitleFormat === 'none' ? null : `${rangeBase}.${subtitleFormat}`,
    totalDurationSeconds: totalDuration,
    chaptersCount: chapters.length,
  };
}
