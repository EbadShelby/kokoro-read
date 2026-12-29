import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type {
  DocumentBookmark,
  ReaderPreferences,
  SavedDocument,
  TtsRequest,
  VoicesResponse,
} from '../shared/types.js';
import {
  checkKokoroHealth,
  fetchKokoroVoices,
  resolveKokoroUrl,
  synthesizeSpeech,
} from './kokoro.js';
import { LocalSyncStore } from './store.js';

const app = new Hono();
const syncStore = new LocalSyncStore();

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

// Cross-device Sync API (preferences, library summaries, documents, progress, bookmarks)
app.get('/api/sync/state', async (c) => {
  try {
    const state = await syncStore.getState();
    return c.json(state);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load sync state';
    return c.json({ error: message }, 500);
  }
});

app.put('/api/sync/preferences', async (c) => {
  try {
    const body = await c.req.json<{
      preferences?: ReaderPreferences;
      updatedAt?: number;
      live?: boolean;
    }>();
    if (!body.preferences || typeof body.preferences !== 'object') {
      return c.json({ error: 'Field "preferences" is required' }, 400);
    }
    const saved = await syncStore.savePreferences(
      body.preferences,
      typeof body.updatedAt === 'number' ? body.updatedAt : Date.now(),
      { live: Boolean(body.live) },
    );
    return c.json(saved);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save preferences';
    return c.json({ error: message }, 500);
  }
});

app.get('/api/sync/documents/:id', async (c) => {
  try {
    const doc = await syncStore.getDocument(c.req.param('id'));
    if (!doc) return c.json({ error: 'Document not found' }, 404);
    return c.json(doc);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid document ID';
    return c.json({ error: message }, 400);
  }
});

app.put('/api/sync/documents/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const doc = await c.req.json<SavedDocument>();
    if (!doc || !Array.isArray(doc.chapters)) {
      return c.json({ error: 'Valid document with chapters is required' }, 400);
    }
    const summary = await syncStore.upsertDocument({ ...doc, id });
    return c.json(summary);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save document';
    return c.json({ error: message }, 400);
  }
});

app.patch('/api/sync/documents/:id/progress', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json<{
      chapterIndex?: number;
      wordIndex?: number;
      updatedAt?: number;
      live?: boolean;
      clientId?: string;
    }>();
    if (
      typeof body.chapterIndex !== 'number' ||
      typeof body.wordIndex !== 'number'
    ) {
      return c.json({ error: 'chapterIndex and wordIndex are required' }, 400);
    }
    const summary = await syncStore.updateProgress(
      id,
      body.chapterIndex,
      body.wordIndex,
      typeof body.updatedAt === 'number' ? body.updatedAt : Date.now(),
      {
        live: Boolean(body.live),
        clientId: typeof body.clientId === 'string' ? body.clientId : undefined,
      },
    );
    if (!summary) return c.json({ error: 'Document not found' }, 404);
    return c.json(summary);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update progress';
    return c.json({ error: message }, 400);
  }
});

app.patch('/api/sync/documents/:id/bookmarks', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json<{
      bookmarks?: DocumentBookmark[];
      updatedAt?: number;
      live?: boolean;
    }>();
    if (!Array.isArray(body.bookmarks)) {
      return c.json({ error: 'bookmarks array is required' }, 400);
    }
    const summary = await syncStore.updateBookmarks(
      id,
      body.bookmarks,
      typeof body.updatedAt === 'number' ? body.updatedAt : Date.now(),
      { live: Boolean(body.live) },
    );
    if (!summary) return c.json({ error: 'Document not found' }, 404);
    return c.json(summary);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update bookmarks';
    return c.json({ error: message }, 400);
  }
});

app.delete('/api/sync/documents/:id', async (c) => {
  try {
    await syncStore.deleteDocument(c.req.param('id'));
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to delete document';
    return c.json({ error: message }, 400);
  }
});

app.delete('/api/sync/documents', async (c) => {
  try {
    await syncStore.clearDocuments();
    return c.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to clear documents';
    return c.json({ error: message }, 500);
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
