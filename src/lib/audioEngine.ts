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
  hasCachedChunkAudio,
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
  onBufferedChange?: (bufferedEndWordIndex: number | null) => void;
}

// Tier 1 (Hot): immediate playback buffer kept in RAM + preloaded in standby <audio>
const HOT_PREFETCH_MIN_CHUNKS = 4;
const HOT_PREFETCH_MAX_CHUNKS = 8;
const HOT_PREFETCH_TARGET_CHARS = 1200;

// Tier 2 (Warm): YouTube-style bounded background runway saved straight to IndexedDB only
export const WARM_PREFETCH_MAX_CHUNKS = 36;
export const WARM_PREFETCH_TARGET_CHARS = 5500;
const WARM_PREFETCH_DELAY_MS = 180;
const RAM_CACHE_KEEP_BEHIND = 3;
const VISUAL_LEAD_SECONDS = 0.025;

/**
 * Compute the furthest contiguous endWordIndex reachable from `fromChunkIndex`
 * using chunks that are either cached or silent dividers.
 */
export function computeContiguousBufferedEndWord(
  chunks: TextChunk[],
  fromChunkIndex: number,
  isChunkBuffered: (chunk: TextChunk) => boolean,
  isChunkSilent: (chunk: TextChunk) => boolean,
): number | null {
  if (chunks.length === 0 || fromChunkIndex < 0 || fromChunkIndex >= chunks.length) {
    return null;
  }

  let furthestWord: number | null = null;
  for (let idx = fromChunkIndex; idx < chunks.length; idx++) {
    const chunk = chunks[idx];
    if (isChunkSilent(chunk)) {
      if (furthestWord !== null) {
        furthestWord = Math.max(furthestWord, chunk.endWordIndex);
      }
      continue;
    }
    if (!isChunkBuffered(chunk)) {
      break;
    }
    furthestWord = chunk.endWordIndex;
  }
  return furthestWord;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
  private cacheChunkIndexByKey = new Map<string, number>();
  private knownCachedChunkIds = new Set<number>();
  private inFlight = new Map<string, Promise<CachedChunkAudio>>();
  private warmInFlight = new Map<string, Promise<void>>();
  private abortControllers = new Map<string, AbortController>();

  private status: PlaybackStatus = 'idle';
  private disposed = false;
  private generation = 0;
  private prefetchRunId = 0;
  private hydrateRunId = 0;
  private currentChunkIndex = 0;
  private currentWordIndex = 0;
  private currentEntry: CachedChunkAudio | null = null;
  private lastReportedWordIndex = -1;
  private lastReportedBufferedWord: number | null | undefined = undefined;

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

    // Check IndexedDB for already-cached runway ahead of initial position
    this.hydrateBufferedState(this.currentChunkIndex);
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

  public getBufferedEndWordIndex(): number | null {
    return this.lastReportedBufferedWord ?? null;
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

  private resetAudioConfigState(): void {
    this.abortAllInFlight();
    this.knownCachedChunkIds.clear();
    this.stopPlayersOnly();
    this.players[0].removeAttribute('src');
    this.players[1].removeAttribute('src');
    this.preloadedSlotUrl = [null, null];
    for (const entry of this.cache.values()) {
      URL.revokeObjectURL(entry.objectUrl);
    }
    this.cache.clear();
    this.cacheChunkIndexByKey.clear();
    this.currentEntry = null;
    this.reportBufferedEnd(null, true);
  }

  public setVoiceConfig(voiceSpec: string, kokoroBaseUrl: string): void {
    if (voiceSpec === this.voiceSpec && kokoroBaseUrl === this.kokoroBaseUrl) return;
    const wasPlaying = this.status === 'playing' || this.status === 'buffering';
    const resumeWord = this.currentWordIndex;

    this.voiceSpec = voiceSpec;
    this.kokoroBaseUrl = kokoroBaseUrl;
    this.resetAudioConfigState();

    if (wasPlaying) {
      void this.playFromWord(resumeWord);
    } else {
      this.hydrateBufferedState(this.currentChunkIndex);
      if (this.status !== 'idle') {
        this.setStatus('paused');
      }
    }
  }

  public setPronunciationRules(rules: PronunciationRule[]): void {
    const nextSig = serializePronunciationRules(rules);
    if (nextSig === this.rulesSignature) return;
    const wasPlaying = this.status === 'playing' || this.status === 'buffering';
    const resumeWord = this.currentWordIndex;

    this.pronunciationRules = rules;
    this.rulesSignature = nextSig;
    this.resetAudioConfigState();

    if (wasPlaying) {
      void this.playFromWord(resumeWord);
    } else {
      this.hydrateBufferedState(this.currentChunkIndex);
      if (this.status !== 'idle') {
        this.setStatus('paused');
      }
    }
  }

  public setIgnoreSymbols(enabled: boolean): void {
    if (enabled === this.ignoreSymbols) return;
    const wasPlaying = this.status === 'playing' || this.status === 'buffering';
    const resumeWord = this.currentWordIndex;

    this.ignoreSymbols = enabled;
    this.resetAudioConfigState();

    if (wasPlaying) {
      void this.playFromWord(resumeWord);
    } else {
      this.hydrateBufferedState(this.currentChunkIndex);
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
    this.recomputeBufferedEnd();
    this.hydrateBufferedState(chunkIdx);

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
    this.recomputeBufferedEnd();
    this.hydrateBufferedState(chunkIdx);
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
    this.pruneMemoryCache(chunkIndex);
    this.recomputeBufferedEnd();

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

  private reportBufferedEnd(wordIndex: number | null, force: boolean): void {
    if (!force && wordIndex === this.lastReportedBufferedWord) return;
    this.lastReportedBufferedWord = wordIndex;
    this.callbacks.onBufferedChange?.(wordIndex);
  }

  private recomputeBufferedEnd(): void {
    const endWord = computeContiguousBufferedEndWord(
      this.chapter.chunks,
      this.currentChunkIndex,
      (chunk) =>
        this.knownCachedChunkIds.has(chunk.id) ||
        this.cache.has(this.chunkKey(chunk.id)),
      (chunk) =>
        prepareChunkForTts(chunk, this.pronunciationRules, {
          ignoreSymbols: this.ignoreSymbols,
        }).isSilent,
    );
    this.reportBufferedEnd(endWord, false);
  }

  private hydrateBufferedState(fromChunkIndex: number): void {
    const runId = ++this.hydrateRunId;
    const voiceAtStart = this.voiceSpec;
    const rulesAtStart = this.rulesSignature;
    const ignoreAtStart = this.ignoreSymbols;

    void (async () => {
      const maxEnd = Math.min(
        this.chapter.chunks.length - 1,
        fromChunkIndex + WARM_PREFETCH_MAX_CHUNKS,
      );
      for (let idx = fromChunkIndex; idx <= maxEnd; idx++) {
        if (
          this.disposed ||
          runId !== this.hydrateRunId ||
          voiceAtStart !== this.voiceSpec ||
          rulesAtStart !== this.rulesSignature ||
          ignoreAtStart !== this.ignoreSymbols
        ) {
          return;
        }
        const chunk = this.chapter.chunks[idx];
        if (!chunk) break;
        if (
          this.knownCachedChunkIds.has(chunk.id) ||
          this.cache.has(this.chunkKey(chunk.id))
        ) {
          continue;
        }
        const prepared = prepareChunkForTts(chunk, this.pronunciationRules, {
          ignoreSymbols: this.ignoreSymbols,
        });
        if (prepared.isSilent) continue;

        const exists = await hasCachedChunkAudio(prepared.ttsText, voiceAtStart);
        if (
          this.disposed ||
          runId !== this.hydrateRunId ||
          voiceAtStart !== this.voiceSpec ||
          rulesAtStart !== this.rulesSignature ||
          ignoreAtStart !== this.ignoreSymbols
        ) {
          return;
        }
        if (!exists) break;
        this.knownCachedChunkIds.add(chunk.id);
        this.recomputeBufferedEnd();
      }
      if (!this.disposed && runId === this.hydrateRunId) {
        this.recomputeBufferedEnd();
      }
    })();
  }

  private pruneMemoryCache(activeChunkIndex: number): void {
    const minKeep = activeChunkIndex - RAM_CACHE_KEEP_BEHIND;
    const maxKeep = activeChunkIndex + HOT_PREFETCH_MAX_CHUNKS + 2;
    const inUseUrls = new Set<string>(
      [
        this.players[0].src,
        this.players[1].src,
        this.preloadedSlotUrl[0],
        this.preloadedSlotUrl[1],
        this.currentEntry?.objectUrl,
      ].filter((u): u is string => Boolean(u)),
    );

    for (const [key, entry] of this.cache.entries()) {
      const idx = this.cacheChunkIndexByKey.get(key);
      if (idx === undefined) continue;
      if (idx < minKeep || idx > maxKeep) {
        if (inUseUrls.has(entry.objectUrl)) continue;
        URL.revokeObjectURL(entry.objectUrl);
        this.cache.delete(key);
        this.cacheChunkIndexByKey.delete(key);
      }
    }
  }

  private prefetchAhead(startChunkIndex: number): void {
    const runId = ++this.prefetchRunId;
    const gen = this.generation;

    // Two-tier sequential prefetch:
    // Tier 1 (Hot): 4–8 chunks (~1,200 chars) into RAM + standby <audio> at full priority.
    // Tier 2 (Warm): YouTube-style bounded runway (up to ~36 chunks / ~5,500 chars) saved
    // straight to IndexedDB without holding ObjectURLs in RAM, paced gently so seeks stay snappy.
    void (async () => {
      const hotMaxEnd = Math.min(
        this.chapter.chunks.length - 1,
        startChunkIndex + HOT_PREFETCH_MAX_CHUNKS - 1,
      );

      let hotFetchedCount = 0;
      let totalBufferedChars = 0;
      let preloadedNextSpoken = false;
      let warmStartIdx = hotMaxEnd + 1;

      // --- Tier 1: Hot playback buffer (RAM + standby player) ---
      for (let idx = startChunkIndex; idx <= hotMaxEnd; idx++) {
        if (this.disposed || runId !== this.prefetchRunId || gen !== this.generation) return;
        const chunk = this.chapter.chunks[idx];
        if (!chunk) continue;

        const prepared = prepareChunkForTts(chunk, this.pronunciationRules, {
          ignoreSymbols: this.ignoreSymbols,
        });
        if (prepared.isSilent) continue;

        if (
          hotFetchedCount >= HOT_PREFETCH_MIN_CHUNKS &&
          totalBufferedChars >= HOT_PREFETCH_TARGET_CHARS
        ) {
          warmStartIdx = idx;
          break;
        }

        try {
          const entry = await this.ensureChunkAudio(chunk, idx);
          if (this.disposed || runId !== this.prefetchRunId || gen !== this.generation) return;

          hotFetchedCount++;
          totalBufferedChars += prepared.ttsText.length;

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
          if (this.disposed || runId !== this.prefetchRunId || gen !== this.generation) return;
          return;
        }
      }

      // --- Tier 2: Warm IndexedDB-only runway ---
      const warmMaxEnd = Math.min(
        this.chapter.chunks.length - 1,
        startChunkIndex + WARM_PREFETCH_MAX_CHUNKS - 1,
      );

      for (let idx = warmStartIdx; idx <= warmMaxEnd; idx++) {
        if (this.disposed || runId !== this.prefetchRunId || gen !== this.generation) return;
        if (totalBufferedChars >= WARM_PREFETCH_TARGET_CHARS) break;

        const chunk = this.chapter.chunks[idx];
        if (!chunk) continue;

        const prepared = prepareChunkForTts(chunk, this.pronunciationRules, {
          ignoreSymbols: this.ignoreSymbols,
        });
        if (prepared.isSilent) continue;

        const key = this.chunkKey(chunk.id);
        if (this.knownCachedChunkIds.has(chunk.id) || this.cache.has(key)) {
          totalBufferedChars += prepared.ttsText.length;
          continue;
        }

        try {
          const freshlySynthesized = await this.warmCacheChunkToDisk(chunk);
          if (this.disposed || runId !== this.prefetchRunId || gen !== this.generation) return;
          totalBufferedChars += prepared.ttsText.length;

          if (freshlySynthesized) {
            await waitMs(WARM_PREFETCH_DELAY_MS);
          }
        } catch {
          // Stop warm prefetching on network/server failure so we don't spam retries
          return;
        }
      }
    })();
  }

  private warmCacheChunkToDisk(chunk: TextChunk): Promise<boolean> {
    const key = this.chunkKey(chunk.id);
    if (this.knownCachedChunkIds.has(chunk.id) || this.cache.has(key)) {
      return Promise.resolve(false);
    }

    const existingWarm = this.warmInFlight.get(key);
    if (existingWarm) {
      return existingWarm.then(() => false);
    }

    const prepared = prepareChunkForTts(chunk, this.pronunciationRules, {
      ignoreSymbols: this.ignoreSymbols,
    });
    if (prepared.isSilent) return Promise.resolve(false);

    const voiceAtStart = this.voiceSpec;
    const rulesAtStart = this.rulesSignature;
    const ignoreAtStart = this.ignoreSymbols;

    const controller = new AbortController();
    const abortKey = `warm:${key}`;
    this.abortControllers.set(abortKey, controller);

    let freshlySynthesized = false;
    const promise = (async (): Promise<void> => {
      const alreadyStored = await hasCachedChunkAudio(prepared.ttsText, voiceAtStart);
      if (controller.signal.aborted || this.disposed) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (alreadyStored) {
        if (
          voiceAtStart === this.voiceSpec &&
          rulesAtStart === this.rulesSignature &&
          ignoreAtStart === this.ignoreSymbols
        ) {
          this.knownCachedChunkIds.add(chunk.id);
          this.recomputeBufferedEnd();
        }
        return;
      }

      const res = await requestTtsChunk(
        {
          text: prepared.ttsText,
          voice: voiceAtStart,
          speed: 1.0,
          format: 'mp3',
        },
        this.kokoroBaseUrl,
        controller.signal,
      );

      if (controller.signal.aborted || this.disposed) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const audioBytes = base64ToArrayBuffer(res.audioBase64);
      await putCachedChunkAudio(prepared.ttsText, voiceAtStart, {
        audioBytes,
        mimeType: res.mimeType,
        timestamps: res.timestamps,
        timingSource: res.timingSource,
      });
      freshlySynthesized = true;

      if (
        !this.disposed &&
        voiceAtStart === this.voiceSpec &&
        rulesAtStart === this.rulesSignature &&
        ignoreAtStart === this.ignoreSymbols
      ) {
        this.knownCachedChunkIds.add(chunk.id);
        this.recomputeBufferedEnd();
      }
    })().finally(() => {
      this.warmInFlight.delete(key);
      this.abortControllers.delete(abortKey);
    });

    this.warmInFlight.set(key, promise);
    return promise.then(() => freshlySynthesized);
  }

  private ensureChunkAudio(chunk: TextChunk, knownChunkIndex?: number): Promise<CachedChunkAudio> {
    const key = this.chunkKey(chunk.id);
    const cached = this.cache.get(key);
    if (cached) {
      this.knownCachedChunkIds.add(chunk.id);
      return Promise.resolve(cached);
    }

    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const chunkIdx = knownChunkIndex ?? this.findChunkIndexForWord(chunk.startWordIndex);
    const controller = new AbortController();
    this.abortControllers.set(key, controller);
    const prepared = prepareChunkForTts(chunk, this.pronunciationRules, {
      ignoreSymbols: this.ignoreSymbols,
    });
    const voiceAtStart = this.voiceSpec;
    const rulesAtStart = this.rulesSignature;
    const ignoreAtStart = this.ignoreSymbols;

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

    const storeMemoryEntry = (entry: CachedChunkAudio): CachedChunkAudio => {
      if (this.disposed) {
        URL.revokeObjectURL(entry.objectUrl);
        throw new DOMException('Aborted', 'AbortError');
      }
      this.cache.set(key, entry);
      this.cacheChunkIndexByKey.set(key, chunkIdx);
      if (
        voiceAtStart === this.voiceSpec &&
        rulesAtStart === this.rulesSignature &&
        ignoreAtStart === this.ignoreSymbols
      ) {
        this.knownCachedChunkIds.add(chunk.id);
        this.recomputeBufferedEnd();
      }
      return entry;
    };

    const promise = (async (): Promise<CachedChunkAudio> => {
      // If Tier 2 is already fetching this exact chunk to IndexedDB, reuse it
      const pendingWarm = this.warmInFlight.get(key);
      if (pendingWarm) {
        try {
          await pendingWarm;
        } catch {
          // Fall through cleanly if warm fetch aborted or failed
        }
        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
      }

      // 1. Check persistent IndexedDB cache first (instant 0ms hit)
      const persisted = await getCachedChunkAudio(prepared.ttsText, voiceAtStart);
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
        return storeMemoryEntry(entry);
      }

      // 2. Synthesize via Kokoro-FastAPI and persist into IndexedDB LRU cache
      const res = await requestTtsChunk(
        {
          text: prepared.ttsText,
          voice: voiceAtStart,
          speed: 1.0,
          format: 'mp3',
        },
        this.kokoroBaseUrl,
        controller.signal,
      );

      const audioBytes = base64ToArrayBuffer(res.audioBase64);
      void putCachedChunkAudio(prepared.ttsText, voiceAtStart, {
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
      return storeMemoryEntry(entry);
    })().finally(() => {
      this.inFlight.delete(key);
      this.abortControllers.delete(key);
    });

    this.inFlight.set(key, promise);
    return promise;
  }

  private abortNonEssentialPrefetches(targetChunkIdx: number): void {
    const keepKeys = new Set<string>();
    for (let i = targetChunkIdx; i <= targetChunkIdx + HOT_PREFETCH_MAX_CHUNKS; i++) {
      const c = this.chapter.chunks[i];
      if (c) {
        const k = this.chunkKey(c.id);
        keepKeys.add(k);
        keepKeys.add(`warm:${k}`);
      }
    }
    for (const [key, ctrl] of this.abortControllers.entries()) {
      if (!keepKeys.has(key)) {
        ctrl.abort();
        this.abortControllers.delete(key);
        this.inFlight.delete(key);
        if (key.startsWith('warm:')) {
          this.warmInFlight.delete(key.slice(5));
        }
      }
    }
  }

  private abortAllInFlight(): void {
    for (const ctrl of this.abortControllers.values()) {
      ctrl.abort();
    }
    this.abortControllers.clear();
    this.inFlight.clear();
    this.warmInFlight.clear();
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
    this.disposed = true;
    this.generation++;
    this.prefetchRunId++;
    this.hydrateRunId++;
    this.clearTimersAndRaf();
    this.abortAllInFlight();
    this.stopPlayersOnly();
    this.players[0].removeAttribute('src');
    this.players[1].removeAttribute('src');
    this.preloadedSlotUrl = [null, null];
    for (const entry of this.cache.values()) {
      URL.revokeObjectURL(entry.objectUrl);
    }
    this.cache.clear();
    this.cacheChunkIndexByKey.clear();
    this.knownCachedChunkIds.clear();
  }
}
