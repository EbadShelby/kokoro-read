import type {
  KokoroHealthResponse,
  TtsRequest,
  TtsResponse,
  VoicesResponse,
} from '../../shared/types';

function makeHeaders(kokoroBaseUrl?: string): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (kokoroBaseUrl?.trim()) {
    headers['x-kokoro-url'] = kokoroBaseUrl.trim();
  }
  return headers;
}

export async function fetchHealth(
  kokoroBaseUrl?: string,
  signal?: AbortSignal,
): Promise<KokoroHealthResponse> {
  const url = kokoroBaseUrl?.trim()
    ? `/api/health?url=${encodeURIComponent(kokoroBaseUrl.trim())}`
    : '/api/health';
  const res = await fetch(url, { signal });
  return (await res.json()) as KokoroHealthResponse;
}

export async function fetchVoices(
  kokoroBaseUrl?: string,
  signal?: AbortSignal,
): Promise<VoicesResponse> {
  const url = kokoroBaseUrl?.trim()
    ? `/api/voices?url=${encodeURIComponent(kokoroBaseUrl.trim())}`
    : '/api/voices';
  const res = await fetch(url, { signal });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `Failed to load voices (${res.status})`);
  }
  return (await res.json()) as VoicesResponse;
}

export async function requestTtsChunk(
  req: TtsRequest,
  kokoroBaseUrl?: string,
  signal?: AbortSignal,
): Promise<TtsResponse> {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: makeHeaders(kokoroBaseUrl),
    body: JSON.stringify(req),
    signal,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `TTS synthesis failed (${res.status})`);
  }

  return (await res.json()) as TtsResponse;
}
