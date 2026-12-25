import { describe, expect, it } from 'vitest';
import { formatBytes, makeAudioCacheKey } from '../audioCache';
import {
  buildSubtitles,
  formatSubtitleTimestamp,
  sanitizeFileName,
  stripMp3MetadataAndMeasure,
} from '../exportAudio';

/**
 * Constructs a valid MPEG-2 Layer III frame (24kHz, 48kbps, mono, no padding).
 * Frame length = floor((576 / 8) * 48000 / 24000) = 144 bytes.
 * Frame duration = 576 / 24000 = 0.024 seconds.
 */
function makeMpeg2Frame(marker?: string): Uint8Array {
  const frame = new Uint8Array(144);
  // Sync (11 bits = 1), Version MPEG-2 (10), Layer III (01), No CRC (1) => 0xFF 0xF3
  frame[0] = 0xff;
  frame[1] = 0xf3;
  // Bitrate index 6 (48 kbps for MPEG-2 L3) => 0x60, Sample rate index 1 (24000Hz) => 0x04
  frame[2] = 0x64;
  frame[3] = 0xc4;
  if (marker) {
    for (let i = 0; i < marker.length; i++) {
      frame[21 + i] = marker.charCodeAt(i);
    }
  }
  return frame;
}

describe('exportAudio utilities', () => {
  it('strips ID3v2 header, Xing metadata frame, and ID3v1 trailer and measures true duration', () => {
    const id3v2 = new Uint8Array(20);
    id3v2.set([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0a]); // 10-byte header + 10-byte body

    const xingFrame = makeMpeg2Frame('Xing');
    const audioFrame1 = makeMpeg2Frame();
    const audioFrame2 = makeMpeg2Frame();

    const id3v1 = new Uint8Array(128);
    id3v1.set([0x54, 0x41, 0x47]); // "TAG"

    const total = new Uint8Array(
      id3v2.length + xingFrame.length + audioFrame1.length + audioFrame2.length + id3v1.length,
    );
    let offset = 0;
    for (const part of [id3v2, xingFrame, audioFrame1, audioFrame2, id3v1]) {
      total.set(part, offset);
      offset += part.length;
    }

    const result = stripMp3MetadataAndMeasure(total.buffer);
    expect(result.frameCount).toBe(2);
    expect(result.frames.byteLength).toBe(288);
    expect(result.durationSeconds).toBeCloseTo(0.048, 5);
  });

  it('formats SRT and WebVTT timestamps and cues accurately', () => {
    expect(formatSubtitleTimestamp(65.432, 'srt')).toBe('00:01:05,432');
    expect(formatSubtitleTimestamp(65.432, 'vtt')).toBe('00:01:05.432');

    const srt = buildSubtitles(
      [{ start: 0.1, end: 2.5, text: 'Hello world.' }],
      'srt',
    );
    expect(srt).toContain('1\n00:00:00,100 --> 00:00:02,500\nHello world.');

    const vtt = buildSubtitles(
      [{ start: 0.1, end: 2.5, text: 'Hello world.' }],
      'vtt',
    );
    expect(vtt.startsWith('WEBVTT\n\n00:00:00.100 --> 00:00:02.500\nHello world.')).toBe(
      true,
    );
  });

  it('sanitizes filenames and computes deterministic cache keys', () => {
    expect(sanitizeFileName('Chapter 4: Vanitas / Astrea?')).toBe(
      'Chapter-4-Vanitas-Astrea',
    );
    expect(makeAudioCacheKey('Hello world.', 'am_adam')).toBe(
      makeAudioCacheKey('  Hello world.  ', 'am_adam'),
    );
    expect(makeAudioCacheKey('Hello world.', 'am_adam')).not.toBe(
      makeAudioCacheKey('Hello world.', 'am_michael'),
    );
    expect(formatBytes(150 * 1024 * 1024)).toBe('150.0 MB');
  });
});
