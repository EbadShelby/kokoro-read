import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { TtsRequest, VoicesResponse } from '../shared/types.js';
import {
  checkKokoroHealth,
  fetchKokoroVoices,
  resolveKokoroUrl,
  synthesizeSpeech,
} from './kokoro.js';

const app = new Hono();

app.use('/api/*', cors());

app.get('/api/health', async (c) => {
  const baseUrl = resolveKokoroUrl(c.req.header('x-kokoro-url') ?? c.req.query('url'));
  const health = await checkKokoroHealth(baseUrl);
  return c.json(health, health.ok ? 200 : 503);
});

app.get('/api/voices', async (c) => {
  const baseUrl = resolveKokoroUrl(c.req.header('x-kokoro-url') ?? c.req.query('url'));
  try {
    const { voices, defaultVoice } = await fetchKokoroVoices(baseUrl);
    const body: VoicesResponse = { voices, defaultVoice, baseUrl };
    return c.json(body);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch voices';
    return c.json({ error: message, baseUrl, voices: [] }, 502);
  }
});

app.post('/api/tts', async (c) => {
  const baseUrl = resolveKokoroUrl(c.req.header('x-kokoro-url'));
  let body: Partial<TtsRequest>;
  try {
    body = await c.req.json<Partial<TtsRequest>>();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const text = (body.text ?? '').trim();
  if (!text) {
    return c.json({ error: 'Field "text" is required' }, 400);
  }

  try {
    const result = await synthesizeSpeech(baseUrl, {
      text,
      voice: body.voice || 'af_heart',
      speed: typeof body.speed === 'number' ? body.speed : 1.0,
      format: body.format ?? 'mp3',
    });
    return c.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'TTS synthesis failed';
    return c.json({ error: message }, 502);
  }
});

// Serve built SPA in production
if (process.env.NODE_ENV === 'production') {
  app.use('/sw.js', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-cache');
  });
  app.use('/manifest.webmanifest', async (c, next) => {
    await next();
    c.header('Content-Type', 'application/manifest+json; charset=utf-8');
  });
  app.use('/*', serveStatic({ root: './dist' }));
  app.get('*', serveStatic({ path: './dist/index.html' }));
}

const port = Number(process.env.PORT || 3001);

serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(
      `[kokoro-read] API listening on http://localhost:${info.port} (Kokoro: ${resolveKokoroUrl()})`,
    );
  },
);
