import { describe, expect, it } from 'vitest';
import {
  parseCaptionedBody,
  parseVoicesPayload,
  resolveKokoroUrl,
} from '../kokoro.js';

describe('resolveKokoroUrl', () => {
  it('uses Docker KOKORO_BASE_URL when browser sends default localhost:8880, while honoring custom URLs', () => {
    const prev = process.env.KOKORO_BASE_URL;
    try {
      process.env.KOKORO_BASE_URL = 'http://kokoro-tts:8880';
      expect(resolveKokoroUrl('')).toBe('http://kokoro-tts:8880');
      expect(resolveKokoroUrl('http://localhost:8880')).toBe('http://kokoro-tts:8880');
      expect(resolveKokoroUrl('http://192.168.1.50:8881/')).toBe('http://192.168.1.50:8881');
    } finally {
      if (prev === undefined) delete process.env.KOKORO_BASE_URL;
      else process.env.KOKORO_BASE_URL = prev;
    }
  });
});

describe('parseVoicesPayload', () => {
  it('parses Kokoro-FastAPI rich voice objects and prioritizes English voices', () => {
    const payload = {
      voices: [
        { id: 'zf_xiaobei', name: 'zf_xiaobei', overall_grade: 'D' },
        { id: 'am_adam', name: 'am_adam', overall_grade: 'F+' },
        { id: 'af_heart', name: 'af_heart', overall_grade: 'A' },
        { id: 'am_michael', name: 'am_michael', overall_grade: 'C+' },
      ],
      default_voice: 'af_heart',
    };

    const parsed = parseVoicesPayload(payload);
    expect(parsed.defaultVoice).toBe('af_heart');
    expect(parsed.voices.map((v) => v.id)).toEqual([
      'af_heart',
      'am_michael',
      'am_adam',
      'zf_xiaobei',
    ]);
    expect(parsed.voices[0].overallGrade).toBe('A');
  });

  it('also supports plain string arrays for backward compatibility', () => {
    const parsed = parseVoicesPayload({ voices: ['bm_george', 'af_bella'] });
    expect(parsed.voices.map((v) => v.id)).toEqual(['af_bella', 'bm_george']);
  });
});

describe('parseCaptionedBody', () => {
  it('parses standard Kokoro-FastAPI JSON response', () => {
    const audioBytes = Buffer.from('fake-mp3-data').toString('base64');
    const body = JSON.stringify({
      audio: audioBytes,
      timestamps: [
        { word: 'Hello', start_time: 0.05, end_time: 0.35 },
        { word: '', start_time: 0.35, end_time: 0.5 },
        { word: 'world', start_time: 0.5, end_time: 0.9 },
      ],
    });

    const parsed = parseCaptionedBody(body);
    expect(parsed.audioBase64).toBe(audioBytes);
    expect(parsed.timestamps).toEqual([
      { word: 'Hello', start: 0.05, end: 0.35 },
      { word: 'world', start: 0.5, end: 0.9 },
    ]);
  });

  it('merges NDJSON multi-chunk audio and offsets per-chunk timestamps', () => {
    const line1 = JSON.stringify({
      audio_base64: Buffer.from('AAA').toString('base64'),
      timestamps: [{ word: 'First', start_time: 0.0, end_time: 0.5 }],
    });
    const line2 = JSON.stringify({
      audio_base64: Buffer.from('BBB').toString('base64'),
      timestamps: [{ word: 'Second', start_time: 0.0, end_time: 0.4 }],
    });

    const parsed = parseCaptionedBody(`${line1}\n${line2}`);
    expect(Buffer.from(parsed.audioBase64, 'base64').toString('utf8')).toBe('AAABBB');
    expect(parsed.timestamps).toEqual([
      { word: 'First', start: 0.0, end: 0.5 },
      { word: 'Second', start: 0.5, end: 0.9 },
    ]);
  });
});
