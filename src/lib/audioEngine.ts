import type {
  AlignedWordTiming,
  ChapterContent,
  PronunciationRule,
  TextChunk,
} from '../../shared/types';
import { estimateTimingsFromDuration } from './aligner';
import { requestTtsChunk } from './api';
import {
  base64ToArrayBuffer,
  getCachedChunkAudio,
  putCachedChunkAudio,
} from './audioCache';
import {
  alignPreparedChunkTimings,
  prepareChunkForTts,
  serializePronunciationRules,
} from './pronunciation';

export type PlaybackStatus = 'idle' | 'buffering' | 'playing' | 'paused' | 'ended' | 'error';

interface CachedChunkAudio {
  objectUrl: string;
  timings: AlignedWordTiming[];
  timingSource: 'kokoro' | 'estimated';
  duration: number;
}

export interface AudioEngineCallbacks {
  onStatusChange: (status: PlaybackStatus, errorMessage?: string) => void;
  onWordChange: (globalWordIndex: number, chunkId: number) => void;
  onBufferStateChange?: (bufferingChunkId: number | null) => void;
}

const PREFETCH_MIN_CHUNKS = 4;
const PREFETCH_MAX_CHUNKS = 8;
const PREFETCH_TARGET_CHARS = 1200;
const VISUAL_LEAD_SECONDS = 0.025;

function bufferToObjectUrl(audioBytes: ArrayBuffer, mimeType: string): string {
  const blob = new Blob([audioBytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

function setPreservesPitch(audio: HTMLAudioElement): void {
  const extended = audio as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ('preservesPitch' in extended) extended.preservesPitch = true;
  if ('mozPreservesPitch' in extended) extended.mozPreservesPitch = true;
  if ('webkitPreservesPitch' in extended) extended.webkitPreservesPitch = true;
}

export class KokoroAudioEngine {
  private chapter: ChapterContent;
  private voiceSpec: string;
  private kokoroBaseUrl: string;
  private playbackRate: number;
  private paragraphPauseMs: number;
  private pronunciationRules: PronunciationRule[];
  private rulesSignature: string;
  private ignoreSymbols: boolean;
  private callbacks: AudioEngineCallbacks;

  private players: [HTMLAudioElement, HTMLAudioElement];
  private activeSlot: 0 | 1 = 0;
  private preloadedSlotUrl: [string | null, string | null] = [null, null];

  private cache = new Map<string, CachedChunkAudio>();
  private inFlight = new Map<string, Promise<CachedChunkAudio>>();
  private abortControllers = new Map<string, AbortController>();

  private status: PlaybackStatus = 'idle';
  private generation = 0;
  private prefetchRunId = 0;
  private currentChunkIndex = 0;
  private currentWordIndex = 0;
  private currentEntry: CachedChunkAudio | null = null;
  private lastReportedWordIndex = -1;

  private rafId: number | null = null;
  private pauseTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    chapter: ChapterContent;
    voiceSpec: string;
    kokoroBaseUrl: string;
    speed: number;
    paragraphPauseMs: number;
    pronunciationRules?: PronunciationRule[];
    ignoreSymbols?: boolean;
    initialWordIndex?: number;
    callbacks: AudioEngineCallbacks;
  }) {
    this.chapter = options.chapter;
    this.voiceSpec = options.voiceSpec;
    this.kokoroBaseUrl = options.kokoroBaseUrl;
    this.playbackRate = options.speed;
    this.paragraphPauseMs = options.paragraphPauseMs;
    this.pronunciationRules = options.pronunciationRules ?? [];
    this.rulesSignature = serializePronunciationRules(this.pronunciationRules);
    this.ignoreSymbols = options.ignoreSymbols ?? true;
    this.callbacks = options.callbacks;

    const a = new Audio();
    const b = new Audio();
    a.preload = 'auto';
    b.preload = 'auto';
    setPreservesPitch(a);
    setPreservesPitch(b);
    this.players = [a, b];

    if (typeof options.initialWordIndex === 'number' && options.initialWordIndex > 0) {
      const clamped = Math.min(
        Math.max(0, options.initialWordIndex),
        Math.max(0, this.chapter.totalWords - 1),
      );
      this.currentWordIndex = clamped;
      this.currentChunkIndex = this.findChunkIndexForWord(clamped);
    }
  }

  private get activePlayer(): HTMLAudioElement {
    return this.players[this.activeSlot];
  }

  private get standbySlot(): 0 | 1 {
    return this.activeSlot === 0 ? 1 : 0;
  }

  private get standbyPlayer(): HTMLAudioElement {
    return this.players[this.standbySlot];
  }

  private chunkKey(chunkId: number): string {
    return `${this.chapter.id}:${chunkId}:${this.voiceSpec}:${this.kokoroBaseUrl}:${this.rulesSignature}:${this.ignoreSymbols ? '1' : '0'}`;
  }

  private setStatus(status: PlaybackStatus, errorMessage?: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, errorMessage);
  }

  public getStatus(): PlaybackStatus {
    return this.status;
  }

  public getCurrentChunkIndex(): number {
    return this.currentChunkIndex;
  }

  public getCurrentWordIndex(): number {
    return this.currentWordIndex;
  }

  public findChunkIndexForWord(wordIndex: number): number {
    const chunks = this.chapter.chunks;
    if (chunks.length === 0) return 0;
    let lo = 0;
    let hi = chunks.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const c = chunks[mid];
      if (wordIndex < c.startWordIndex) hi = mid - 1;
      else if (wordIndex > c.endWordIndex) lo = mid + 1;
      else return mid;
    }
    return Math.max(0, Math.min(chunks.length - 1, lo));
  }

  public setSpeed(speed: number): void {
    const clamped = Math.min(2.5, Math.max(0.5, speed));
    this.playbackRate = clamped;
    this.players[0].playbackRate = clamped;
    this.players[1].playbackRate = clamped;
  }

  public setParagraphPauseMs(ms: number): void {
    this.paragraphPauseMs = Math.max(0, ms);
  }

  public setVoiceConfig(voiceSpec: string, kokoroBaseUrl: string): void {
    if (voiceSpec === this.voiceSpec && kokoroBaseUrl === this.kokoroBaseUrl) return;
    const wasPlaying = this.status === 'playing' || this.status === 'buffering';
    const resumeWord = this.currentWordIndex;

    this.abortAllInFlight();
    this.voiceSpec = voiceSpec;
    this.kokoroBaseUrl = kokoroBaseUrl;

    if (wasPlaying) {
      void this.playFromWord(resumeWord);
    } else {
      this.stopPlayersOnly();
      this.currentEntry = null;
      this.setStatus('paused');
    }
  }

  public setPronunciationRules(rules: PronunciationRule[]): void {
    const nextSig = serializePronunciationRules(rules);
    if (nextSig === this.rulesSignature) return;
    const wasPlaying = this.status === 'playing' || this.status === 'buffering';
    const resumeWord = this.currentWordIndex;

    this.abortAllInFlight();
    this.pronunciationRules = rules;
    this.rulesSignature = nextSig;

    if (wasPlaying) {
      void this.playFromWord(resumeWord);
    } else {
      this.stopPlayersOnly();
      this.currentEntry = null;
      if (this.status !== 'idle') {
        this.setStatus('paused');
      }
    }
  }

  public setIgnoreSymbols(enabled: boolean): void {
    if (enabled === this.ignoreSymbols) return;
    const wasPlaying = this.status === 'playing' || this.status === 'buffering';
    const resumeWord = this.currentWordIndex;

    this.abortAllInFlight();
    this.ignoreSymbols = enabled;

    if (wasPlaying) {
      void this.playFromWord(resumeWord);
    } else {
      this.stopPlayersOnly();
      this.currentEntry = null;
      if (this.status !== 'idle') {
        this.setStatus('paused');
      }
    }
  }

  public async play(): Promise<void> {
    if (this.chapter.chunks.length === 0) return;

    // Resume directly if paused mid-chunk and voice/rules haven't changed
    if (
      this.status === 'paused' &&
      this.currentEntry &&
      this.activePlayer.src === this.currentEntry.objectUrl
    ) {
      // If paused during an inter-paragraph pause after a chunk already ended, advance cleanly
      if (this.activePlayer.ended) {
        const nextIdx = this.currentChunkIndex + 1;
        if (nextIdx < this.chapter.chunks.length) {
          const gen = ++this.generation;
          await this.startChunk(nextIdx, null, gen);
          return;
        }
        this.setStatus('ended');
        return;
      }

      const player = this.activePlayer;
      const gen = ++this.generation;
      const chunkIndex = this.currentChunkIndex;

      setPreservesPitch(player);
      player.playbackRate = this.playbackRate;
      player.onended = () => {
        if (gen !== this.generation) return;
        this.handleChunkEnded(chunkIndex, gen);
      };
      player.onerror = () => {
        if (gen !== this.generation) return;
        this.setStatus('error', 'Browser failed to decode synthesized audio.');
      };

      try {
        await player.play();
        if (gen !== this.generation) {
          player.pause();
          return;
        }
        this.setStatus('playing');
        this.startRafLoop();
        this.prefetchAhead(chunkIndex + 1);
        return;
      } catch {
        // Fall through to full playFromWord
      }
    }

    const startWord =
      this.status === 'ended' ? 0 : this.currentWordIndex;
    await this.playFromWord(startWord);
  }

  public pause(): void {
    this.generation++;
    this.prefetchRunId++;
    this.clearTimersAndRaf();
    this.players[0].pause();
    this.players[1].pause();
    this.callbacks.onBufferStateChange?.(null);
    if (this.status === 'playing' || this.status === 'buffering') {
      this.setStatus('paused');
    }
  }

  public async togglePlay(): Promise<void> {
    if (this.status === 'playing' || this.status === 'buffering') {
      this.pause();
    } else {
      await this.play();
    }
  }

  public async playFromWord(globalWordIndex: number): Promise<void> {
    if (this.chapter.chunks.length === 0) return;

    const clampedWord = Math.min(
      Math.max(0, globalWordIndex),
      Math.max(0, this.chapter.totalWords - 1),
    );
    const chunkIdx = this.findChunkIndexForWord(clampedWord);

    this.generation++;
    this.prefetchRunId++;
    const gen = this.generation;
    this.clearTimersAndRaf();
    this.stopPlayersOnly();
    this.abortNonEssentialPrefetches(chunkIdx);

    this.currentChunkIndex = chunkIdx;
    this.currentWordIndex = clampedWord;
    this.reportWord(clampedWord, chunkIdx, true);

    await this.startChunk(chunkIdx, clampedWord, gen);
  }

  public seekToWord(globalWordIndex: number): void {
    if (this.chapter.chunks.length === 0) return;
    const clampedWord = Math.min(
      Math.max(0, globalWordIndex),
      Math.max(0, this.chapter.totalWords - 1),
    );
    const chunkIdx = this.findChunkIndexForWord(clampedWord);

    this.generation++;
    this.prefetchRunId++;
    this.clearTimersAndRaf();
    this.stopPlayersOnly();
    this.currentEntry = null;
    this.currentChunkIndex = chunkIdx;
    this.currentWordIndex = clampedWord;
    this.reportWord(clampedWord, chunkIdx, true);
    if (this.status === 'playing' || this.status === 'buffering' || this.status === 'ended') {
      this.setStatus('paused');
    }
  }

  public async skipChunk(delta: -1 | 1): Promise<void> {
    if (this.chapter.chunks.length === 0) return;
    const nextIdx = Math.min(
      this.chapter.chunks.length - 1,
      Math.max(0, this.currentChunkIndex + delta),
    );
    const targetWord = this.chapter.chunks[nextIdx].startWordIndex;
    const shouldAutoPlay =
      this.status === 'playing' || this.status === 'buffering';

    if (shouldAutoPlay) {
      await this.playFromWord(targetWord);
    } else {
      this.currentChunkIndex = nextIdx;
      this.currentWordIndex = targetWord;
      this.currentEntry = null;
      this.reportWord(targetWord, nextIdx, true);
    }
  }

  private async startChunk(
    chunkIndex: number,
    seekToWordIndex: number | null,
    gen: number,
  ): Promise<void> {
    if (gen !== this.generation) return;
    const chunk = this.chapter.chunks[chunkIndex];
    if (!chunk) {
      this.setStatus('ended');
      return;
    }

    // Smoothly glide past pure-symbol divider chunks (e.g. "========") without calling Kokoro
    const preparedCheck = prepareChunkForTts(chunk, this.pronunciationRules, {
      ignoreSymbols: this.ignoreSymbols,
    });
    if (preparedCheck.isSilent) {
      this.currentChunkIndex = chunkIndex;
      this.currentEntry = null;
      this.currentWordIndex = chunk.endWordIndex;
      this.reportWord(chunk.endWordIndex, chunkIndex, true);
      const nextIndex = chunkIndex + 1;
      if (nextIndex >= this.chapter.chunks.length) {
        this.setStatus('ended');
      } else {
        this.pauseTimer = setTimeout(() => {
          if (gen !== this.generation) return;
          void this.startChunk(nextIndex, null, gen);
        }, 60);
      }
      return;
    }

    const key = this.chunkKey(chunk.id);
    if (!this.cache.has(key)) {
      this.setStatus('buffering');
      this.callbacks.onBufferStateChange?.(chunk.id);
    }

    let entry: CachedChunkAudio;
    try {
      entry = await this.ensureChunkAudio(chunk);
    } catch (err) {
      if (gen !== this.generation) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const msg =
        err instanceof Error ? err.message : 'Failed to synthesize audio';
      this.callbacks.onBufferStateChange?.(null);
      this.setStatus('error', msg);
      return;
    }

    if (gen !== this.generation) return;
    this.callbacks.onBufferStateChange?.(null);

    // Start prefetching ahead immediately while the active audio element prepares to play
    this.prefetchAhead(chunkIndex + 1);

    // Pick the player that already preloaded this URL if available
    if (this.preloadedSlotUrl[this.standbySlot] === entry.objectUrl) {
      this.activeSlot = this.standbySlot;
    }

    const player = this.activePlayer;
    if (player.src !== entry.objectUrl) {
      player.src = entry.objectUrl;
      this.preloadedSlotUrl[this.activeSlot] = entry.objectUrl;
    }
    setPreservesPitch(player);
    player.playbackRate = this.playbackRate;

    // Wait for duration metadata if needed for estimated timings or word seeking
    if (!Number.isFinite(player.duration) || player.duration === 0) {
      await new Promise<void>((resolve) => {
        const done = () => {
          player.removeEventListener('loadedmetadata', done);
          player.removeEventListener('canplay', done);
          player.removeEventListener('error', done);
          resolve();
        };
        player.addEventListener('loadedmetadata', done, { once: true });
        player.addEventListener('canplay', done, { once: true });
        player.addEventListener('error', done, { once: true });
        if (player.readyState >= 1) done();
      });
    }

    if (gen !== this.generation) return;

    // Refine estimated timings once true audio duration is known
    if (
      entry.timingSource === 'estimated' &&
      Number.isFinite(player.duration) &&
      player.duration > 0 &&
      Math.abs(entry.duration - player.duration) > 0.05
    ) {
      entry.duration = player.duration;
      entry.timings = estimateTimingsFromDuration(chunk.tokens, player.duration);
    }

    // Calculate seek offset if jumping to a mid-chunk word
    let startTime = 0;
    if (seekToWordIndex !== null && seekToWordIndex > chunk.startWordIndex) {
      const targetTiming = entry.timings.find(
        (t) => t.globalIndex === seekToWordIndex,
      );
      if (targetTiming) {
        const maxTime = Number.isFinite(player.duration)
          ? Math.max(0, player.duration - 0.05)
          : targetTiming.start;
        startTime = Math.min(maxTime, Math.max(0, targetTiming.start));
      }
    }

    player.currentTime = startTime;
    this.currentChunkIndex = chunkIndex;
    this.currentEntry = entry;
    const initialWord = seekToWordIndex ?? chunk.startWordIndex;
    this.currentWordIndex = initialWord;
    this.reportWord(initialWord, chunkIndex, true);

    player.onended = () => {
      if (gen !== this.generation) return;
      this.handleChunkEnded(chunkIndex, gen);
    };

    player.onerror = () => {
      if (gen !== this.generation) return;
      this.setStatus('error', 'Browser failed to decode synthesized audio.');
    };

    try {
      await player.play();
    } catch (err) {
      if (gen !== this.generation) return;
      const msg =
        err instanceof Error ? err.message : 'Playback blocked by browser.';
      this.setStatus('error', msg);
      return;
    }

    if (gen !== this.generation) {
      player.pause();
      return;
    }

    this.setStatus('playing');
    this.startRafLoop();
  }

  private handleChunkEnded(finishedChunkIndex: number, gen: number): void {
    this.clearTimersAndRaf();
    const finishedChunk = this.chapter.chunks[finishedChunkIndex];
    if (finishedChunk) {
      this.currentWordIndex = finishedChunk.endWordIndex;
      this.reportWord(finishedChunk.endWordIndex, finishedChunkIndex, false);
    }

    const nextIndex = finishedChunkIndex + 1;
    if (nextIndex >= this.chapter.chunks.length) {
      this.setStatus('ended');
      return;
    }

    const rawPause = finishedChunk?.pauseAfterMs ?? 0;
    const scaledPause =
      rawPause > 0 ? Math.round((rawPause / 340) * this.paragraphPauseMs) : 0;

    if (scaledPause > 15) {
      this.pauseTimer = setTimeout(() => {
        if (gen !== this.generation) return;
        void this.startChunk(nextIndex, null, gen);
      }, scaledPause);
    } else {
      void this.startChunk(nextIndex, null, gen);
    }
  }

  private startRafLoop(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);

    const tick = () => {
      if (this.status !== 'playing' || !this.currentEntry) {
        this.rafId = null;
        return;
      }

      const t = this.activePlayer.currentTime + VISUAL_LEAD_SECONDS;
      const timings = this.currentEntry.timings;

      if (timings.length > 0) {
        // Binary search for the latest token whose start <= t
        let lo = 0;
        let hi = timings.length - 1;
        let matchedIdx = 0;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (timings[mid].start <= t) {
            matchedIdx = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
        const wordIdx = timings[matchedIdx].globalIndex;
        this.currentWordIndex = wordIdx;
        this.reportWord(wordIdx, this.currentChunkIndex, false);
      }

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private reportWord(wordIndex: number, chunkIndex: number, force: boolean): void {
    if (!force && wordIndex === this.lastReportedWordIndex) return;
    this.lastReportedWordIndex = wordIndex;
    this.callbacks.onWordChange(wordIndex, chunkIndex);
  }

  private prefetchAhead(startChunkIndex: number): void {
    const runId = ++this.prefetchRunId;
    const gen = this.generation;

    // Fetch sequentially (N+1 -> N+2 -> ...) so the immediate next chunk always gets
    // 100% CPU priority while building a ~1,200-char (4 to 8 chunk) buffer for smooth
    // playback across fast dialogue bursts and occasional CPU/Wi-Fi spikes.
    void (async () => {
      const maxEnd = Math.min(
        this.chapter.chunks.length - 1,
        startChunkIndex + PREFETCH_MAX_CHUNKS - 1,
      );

      let fetchedCount = 0;
      let bufferedChars = 0;
      let preloadedNextSpoken = false;

      for (let idx = startChunkIndex; idx <= maxEnd; idx++) {
        if (runId !== this.prefetchRunId || gen !== this.generation) return;
        const chunk = this.chapter.chunks[idx];
        if (!chunk) continue;

        const prepared = prepareChunkForTts(chunk, this.pronunciationRules, {
          ignoreSymbols: this.ignoreSymbols,
        });
        if (prepared.isSilent) continue;

        if (
          fetchedCount >= PREFETCH_MIN_CHUNKS &&
          bufferedChars >= PREFETCH_TARGET_CHARS
        ) {
          break;
        }

        try {
          const entry = await this.ensureChunkAudio(chunk);
          if (runId !== this.prefetchRunId || gen !== this.generation) return;

          fetchedCount++;
          bufferedChars += prepared.ttsText.length;

          // Preload the first upcoming spoken chunk into standby <audio> for gapless handoff
          if (
            !preloadedNextSpoken &&
            idx > this.currentChunkIndex &&
            this.preloadedSlotUrl[this.standbySlot] !== entry.objectUrl
          ) {
            preloadedNextSpoken = true;
            const standby = this.standbyPlayer;
            standby.src = entry.objectUrl;
            standby.load();
            this.preloadedSlotUrl[this.standbySlot] = entry.objectUrl;
          } else if (idx > this.currentChunkIndex) {
            preloadedNextSpoken = true;
          }
        } catch {
          // Prefetch errors will surface only if playback actually reaches this chunk
          if (runId !== this.prefetchRunId || gen !== this.generation) return;
        }
      }
    })();
  }

  private ensureChunkAudio(chunk: TextChunk): Promise<CachedChunkAudio> {
    const key = this.chunkKey(chunk.id);
    const cached = this.cache.get(key);
    if (cached) return Promise.resolve(cached);

    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const controller = new AbortController();
    this.abortControllers.set(key, controller);
    const prepared = prepareChunkForTts(chunk, this.pronunciationRules, {
      ignoreSymbols: this.ignoreSymbols,
    });

    const buildEntry = (
      audioBytes: ArrayBuffer,
      mimeType: string,
      timestamps: Parameters<typeof alignPreparedChunkTimings>[2],
      timingSource: 'kokoro' | 'estimated',
    ): CachedChunkAudio => {
      const objectUrl = bufferToObjectUrl(audioBytes, mimeType);
      const estimatedFallbackDur = Math.max(0.4, chunk.tokens.length * 0.32);
      const timings = alignPreparedChunkTimings(
        chunk,
        prepared,
        timestamps,
        timingSource,
        estimatedFallbackDur,
      );

      const lastEnd =
        timings.length > 0 ? timings[timings.length - 1].end : estimatedFallbackDur;

      return {
        objectUrl,
        timings,
        timingSource,
        duration: lastEnd,
      };
    };

    const promise = (async (): Promise<CachedChunkAudio> => {
      // 1. Check persistent IndexedDB cache first (instant 0ms hit)
      const persisted = await getCachedChunkAudio(prepared.ttsText, this.voiceSpec);
      if (persisted) {
        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const entry = buildEntry(
          persisted.audioBytes,
          persisted.mimeType,
          persisted.timestamps,
          persisted.timingSource,
        );
        this.cache.set(key, entry);
        return entry;
      }

      // 2. Synthesize via Kokoro-FastAPI and persist into IndexedDB LRU cache
      const res = await requestTtsChunk(
        {
          text: prepared.ttsText,
          voice: this.voiceSpec,
          speed: 1.0,
          format: 'mp3',
        },
        this.kokoroBaseUrl,
        controller.signal,
      );

      const audioBytes = base64ToArrayBuffer(res.audioBase64);
      void putCachedChunkAudio(prepared.ttsText, this.voiceSpec, {
        audioBytes,
        mimeType: res.mimeType,
        timestamps: res.timestamps,
        timingSource: res.timingSource,
      });

      const entry = buildEntry(
        audioBytes,
        res.mimeType,
        res.timestamps,
        res.timingSource,
      );
      this.cache.set(key, entry);
      return entry;
    })().finally(() => {
      this.inFlight.delete(key);
      this.abortControllers.delete(key);
    });

    this.inFlight.set(key, promise);
    return promise;
  }

  private abortNonEssentialPrefetches(targetChunkIdx: number): void {
    const keepKeys = new Set<string>();
    for (let i = targetChunkIdx; i <= targetChunkIdx + PREFETCH_MAX_CHUNKS; i++) {
      const c = this.chapter.chunks[i];
      if (c) keepKeys.add(this.chunkKey(c.id));
    }
    for (const [key, ctrl] of this.abortControllers.entries()) {
      if (!keepKeys.has(key)) {
        ctrl.abort();
        this.abortControllers.delete(key);
        this.inFlight.delete(key);
      }
    }
  }

  private abortAllInFlight(): void {
    for (const ctrl of this.abortControllers.values()) {
      ctrl.abort();
    }
    this.abortControllers.clear();
    this.inFlight.clear();
  }

  private stopPlayersOnly(): void {
    for (const p of this.players) {
      p.onended = null;
      p.onerror = null;
      p.pause();
    }
  }

  private clearTimersAndRaf(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.pauseTimer !== null) {
      clearTimeout(this.pauseTimer);
      this.pauseTimer = null;
    }
  }

  public dispose(): void {
    this.generation++;
    this.prefetchRunId++;
    this.clearTimersAndRaf();
    this.abortAllInFlight();
    this.stopPlayersOnly();
    this.players[0].removeAttribute('src');
    this.players[1].removeAttribute('src');
    for (const entry of this.cache.values()) {
      URL.revokeObjectURL(entry.objectUrl);
    }
    this.cache.clear();
  }
}
