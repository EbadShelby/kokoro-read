import { requestTtsChunk } from './api';
import {
  base64ToArrayBuffer,
  getCachedChunkAudio,
  putCachedChunkAudio,
} from './audioCache';

const PREVIEW_TEXT =
  'The quiet morning light drifted across the open pages as the story began.';

export type PreviewStatus = 'idle' | 'loading' | 'playing';

let activeAudio: HTMLAudioElement | null = null;
let activeUrl: string | null = null;
let activeAbort: AbortController | null = null;
let activeListener: ((status: PreviewStatus) => void) | null = null;

export function stopVoicePreview(): void {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  if (activeAudio) {
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio.pause();
    activeAudio.removeAttribute('src');
    activeAudio = null;
  }
  if (activeUrl) {
    URL.revokeObjectURL(activeUrl);
    activeUrl = null;
  }
  if (activeListener) {
    activeListener('idle');
    activeListener = null;
  }
}

export async function playVoicePreview(options: {
  voiceSpec: string;
  speed: number;
  kokoroBaseUrl: string;
  text?: string;
  onStatusChange: (status: PreviewStatus) => void;
  onError?: (message: string) => void;
}): Promise<void> {
  stopVoicePreview();

  const sampleText = options.text?.trim() || PREVIEW_TEXT;
  const controller = new AbortController();
  activeAbort = controller;
  activeListener = options.onStatusChange;
  options.onStatusChange('loading');

  try {
    let audioBytes: ArrayBuffer;
    let mimeType = 'audio/mpeg';

    const cached = await getCachedChunkAudio(sampleText, options.voiceSpec);
    if (cached) {
      audioBytes = cached.audioBytes;
      mimeType = cached.mimeType;
    } else {
      const res = await requestTtsChunk(
        {
          text: sampleText,
          voice: options.voiceSpec,
          speed: 1.0,
          format: 'mp3',
        },
        options.kokoroBaseUrl,
        controller.signal,
      );
      audioBytes = base64ToArrayBuffer(res.audioBase64);
      mimeType = res.mimeType;
      void putCachedChunkAudio(sampleText, options.voiceSpec, {
        audioBytes,
        mimeType: res.mimeType,
        timestamps: res.timestamps,
        timingSource: res.timingSource,
      });
    }

    if (controller.signal.aborted) return;

    const blob = new Blob([audioBytes], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.playbackRate = Math.min(2.0, Math.max(0.7, options.speed));

    const ext = audio as HTMLAudioElement & { preservesPitch?: boolean };
    if ('preservesPitch' in ext) ext.preservesPitch = true;

    activeAudio = audio;
    activeUrl = url;

    audio.onended = () => stopVoicePreview();
    audio.onerror = () => {
      options.onError?.('Could not play voice preview.');
      stopVoicePreview();
    };

    await audio.play();
    if (!controller.signal.aborted) {
      options.onStatusChange('playing');
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    options.onError?.(
      err instanceof Error ? err.message : 'Could not reach Kokoro-FastAPI for preview.',
    );
    stopVoicePreview();
  }
}
