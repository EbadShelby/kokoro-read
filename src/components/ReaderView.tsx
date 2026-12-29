import {
  AlertCircle,
  ArrowDown,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Pause,
  Pencil,
  Play,
  Settings,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DocumentBookmark,
  KokoroVoiceInfo,
  ReaderPreferences,
  SavedDocument,
} from '../../shared/types';
import { KokoroAudioEngine, type PlaybackStatus } from '../lib/audioEngine';
import { rebalanceChapterOrphans } from '../lib/chunker';
import { getFontCssFamily } from '../lib/fonts';
import { applyDisplayRulesToChapter } from '../lib/pronunciation';
import { buildVoiceSpec } from '../lib/storage';
import { BookmarksPopover } from './BookmarksPopover';
import { EditChapterModal } from './EditChapterModal';
import { ExportModal } from './ExportModal';
import {
  MAX_SLEEP_MINUTES,
  SettingsPopover,
  type SleepTimerMode,
} from './SettingsPopover';
import { TypographyPopover } from './TypographyPopover';

export interface RemoteSyncPosition {
  chapterIndex: number;
  wordIndex: number;
  updatedAt: number;
}

interface ReaderViewProps {
  document: SavedDocument;
  prefs: ReaderPreferences;
  voices: KokoroVoiceInfo[];
  autoStart?: boolean;
  remoteSyncPosition?: RemoteSyncPosition | null;
  onUpdatePrefs: (patch: Partial<ReaderPreferences>) => void;
  onProgressChange: (chapterIndex: number, wordIndex: number) => void;
  onUpdateBookmarks: (bookmarks: DocumentBookmark[]) => void;
  onEditChapter: (chapterIndex: number, title: string, rawText: string) => void;
  onPasteNextChapter: (rawText: string) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

const BASE_WPM = 165;

function formatRemainingRead(remainingWords: number, speed: number): string {
  if (remainingWords <= 0) return 'Done';
  const effectiveWpm = BASE_WPM * Math.max(0.5, speed);
  const minutes = remainingWords / effectiveWpm;
  if (minutes < 0.9) return '< 1 min read';
  return `${Math.round(minutes)} min read`;
}

export function ReaderView({
  document: doc,
  prefs,
  voices,
  autoStart = false,
  remoteSyncPosition = null,
  onUpdatePrefs,
  onProgressChange,
  onUpdateBookmarks,
  onEditChapter,
  onPasteNextChapter,
  onOpenSettings,
  onClose,
}: ReaderViewProps) {
  const [chapterIndex, setChapterIndex] = useState(
    Math.min(Math.max(0, doc.currentChapterIndex), Math.max(0, doc.chapters.length - 1)),
  );
  const rawChapter = doc.chapters[chapterIndex] ?? doc.chapters[0];
  const chapter = useMemo(() => {
    const withDisplayRules = applyDisplayRulesToChapter(
      rawChapter,
      prefs.pronunciationRules,
      doc.sourceType === 'md',
    );
    return rebalanceChapterOrphans(withDisplayRules);
  }, [doc.sourceType, prefs.pronunciationRules, rawChapter]);
  // Display rules are already reflected in `chapter`; only audio-only rules run at TTS time
  const audioOnlyRules = useMemo(
    () => (prefs.pronunciationRules ?? []).filter((r) => !r.replaceDisplay),
    [prefs.pronunciationRules],
  );

  const [status, setStatus] = useState<PlaybackStatus>('idle');
  const [endedChapterIndex, setEndedChapterIndex] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activePopover, setActivePopover] = useState<
    'settings' | 'typography' | 'bookmarks' | null
  >(null);
  const [immersive, setImmersive] = useState(false);
  const [quickToast, setQuickToast] = useState<string | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [showManualPasteBox, setShowManualPasteBox] = useState(false);
  const [sleepTimer, setSleepTimer] = useState<{
    mode: SleepTimerMode;
    endsAt: number | null;
  }>({ mode: 'off', endsAt: null });
  const sleepTimerMode = sleepTimer.mode;
  const sleepEndsAt = sleepTimer.endsAt;
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [currentWordDisplay, setCurrentWordDisplay] = useState<number>(
    chapterIndex === doc.currentChapterIndex ? doc.currentWordIndex : 0,
  );
  const [bufferedEndWord, setBufferedEndWord] = useState<number | null>(null);
  const [isFollowing, setIsFollowing] = useState(true);

  const engineRef = useRef<KokoroAudioEngine | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const wordElsRef = useRef<Array<HTMLSpanElement | null>>([]);
  const lastHighlightedWordRef = useRef<number>(-1);
  const lastHighlightedChunkRef = useRef<number>(-1);
  const isProgrammaticScrollRef = useRef<boolean>(false);
  const autoScrollEnabledRef = useRef<boolean>(prefs.autoScroll);
  const isFollowingRef = useRef<boolean>(true);
  const pendingAutoStartRef = useRef<boolean>(autoStart);
  const pendingJumpWordRef = useRef<number | null>(null);
  const initialResumeConsumedRef = useRef<boolean>(false);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasUnsavedProgressRef = useRef<boolean>(false);
  const suppressNextWordSaveRef = useRef<boolean>(false);
  const lastAppliedRemoteTsRef = useRef<number>(doc.updatedAt || 0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bookmarks = doc.bookmarks ?? [];
  const hasBookmarkNearCurrent = useMemo(
    () =>
      bookmarks.some(
        (b) =>
          b.chapterIndex === chapterIndex &&
          Math.abs(b.wordIndex - currentWordDisplay) <= 12,
      ),
    [bookmarks, chapterIndex, currentWordDisplay],
  );

  const showToast = useCallback((msg: string) => {
    setQuickToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setQuickToast(null), 1600);
  }, []);

  autoScrollEnabledRef.current = prefs.autoScroll;
  isFollowingRef.current = isFollowing;

  // Map chunkId -> TextChunk quickly
  const chunkMap = useMemo(() => {
    const m = new Map<number, (typeof chapter.chunks)[number]>();
    for (const c of chapter.chunks) m.set(c.id, c);
    return m;
  }, [chapter]);

  // Imperative O(1) DOM highlight updater (zero React re-renders per word)
  const paintHighlights = useCallback(
    (wordIndex: number, chunkIndex: number, fullRepaint = false) => {
      const els = wordElsRef.current;
      const total = chapter.totalWords;
      if (total === 0) return;

      const prevWord = lastHighlightedWordRef.current;
      const prevChunk = lastHighlightedChunkRef.current;
      const activeChunk = chapter.chunks[chunkIndex];

      if (fullRepaint || prevWord < 0 || Math.abs(wordIndex - prevWord) > 12) {
        for (let i = 0; i < total; i++) {
          const el = els[i];
          if (!el) continue;
          el.dataset.state =
            i < wordIndex ? 'read' : i === wordIndex ? 'active' : 'unread';
          el.dataset.chunkActive =
            activeChunk &&
            i >= activeChunk.startWordIndex &&
            i <= activeChunk.endWordIndex
              ? 'true'
              : 'false';
        }
      } else {
        // Incremental update for smooth sequential progression
        const start = Math.min(prevWord, wordIndex);
        const end = Math.max(prevWord, wordIndex);
        for (let i = start; i <= end; i++) {
          const el = els[i];
          if (!el) continue;
          el.dataset.state =
            i < wordIndex ? 'read' : i === wordIndex ? 'active' : 'unread';
        }

        if (prevChunk !== chunkIndex) {
          const oldChunk = chapter.chunks[prevChunk];
          if (oldChunk) {
            for (let i = oldChunk.startWordIndex; i <= oldChunk.endWordIndex; i++) {
              const el = els[i];
              if (el) el.dataset.chunkActive = 'false';
            }
          }
          if (activeChunk) {
            for (let i = activeChunk.startWordIndex; i <= activeChunk.endWordIndex; i++) {
              const el = els[i];
              if (el) el.dataset.chunkActive = 'true';
            }
          }
        }
      }

      lastHighlightedWordRef.current = wordIndex;
      lastHighlightedChunkRef.current = chunkIndex;
    },
    [chapter],
  );

  const scrollToWord = useCallback((wordIndex: number, behavior: ScrollBehavior = 'smooth') => {
    const container = scrollContainerRef.current;
    const wordEl = wordElsRef.current[wordIndex];
    if (!container || !wordEl) return;

    const cRect = container.getBoundingClientRect();
    const wRect = wordEl.getBoundingClientRect();
    const relativeTop = wRect.top - cRect.top;
    const viewportH = cRect.height;

    // Only scroll when active line moves outside the comfortable central band
    if (behavior === 'smooth' && relativeTop > viewportH * 0.22 && relativeTop < viewportH * 0.56) {
      return;
    }

    const targetTop = container.scrollTop + relativeTop - viewportH * 0.36;
    isProgrammaticScrollRef.current = true;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior,
    });
    window.setTimeout(() => {
      isProgrammaticScrollRef.current = false;
    }, 450);
  }, []);

  // Initialize / recreate AudioEngine when chapter changes
  useEffect(() => {
    const initialWord =
      pendingJumpWordRef.current !== null
        ? Math.min(Math.max(0, pendingJumpWordRef.current), Math.max(0, chapter.totalWords - 1))
        : !initialResumeConsumedRef.current && chapterIndex === doc.currentChapterIndex
          ? Math.min(doc.currentWordIndex, Math.max(0, chapter.totalWords - 1))
          : 0;
    pendingJumpWordRef.current = null;
    initialResumeConsumedRef.current = true;

    // Collect freshly mounted word spans directly from the DOM (immune to React ref/reuse timing)
    const collected = new Array<HTMLSpanElement | null>(chapter.totalWords).fill(null);
    if (articleRef.current) {
      const spans = articleRef.current.querySelectorAll<HTMLSpanElement>('[data-word-idx]');
      for (const span of spans) {
        const idx = Number(span.dataset.wordIdx);
        if (Number.isInteger(idx) && idx >= 0 && idx < collected.length) {
          collected[idx] = span;
        }
      }
    }
    wordElsRef.current = collected;
    lastHighlightedWordRef.current = -1;
    lastHighlightedChunkRef.current = -1;
    setStatus('idle');
    setEndedChapterIndex(null);
    setCurrentWordDisplay(initialWord);
    setBufferedEndWord(null);
    setErrorMsg(null);
    setIsFollowing(true);
    hasUnsavedProgressRef.current = false;

    const engine = new KokoroAudioEngine({
      chapter,
      voiceSpec: buildVoiceSpec(prefs),
      kokoroBaseUrl: prefs.kokoroBaseUrl,
      speed: prefs.speed,
      paragraphPauseMs: prefs.paragraphPauseMs,
      pronunciationRules: audioOnlyRules,
      ignoreSymbols: prefs.ignoreSymbols,
      initialWordIndex: initialWord,
      callbacks: {
        onStatusChange: (nextStatus, err) => {
          setStatus(nextStatus);
          setEndedChapterIndex(nextStatus === 'ended' ? chapterIndex : null);
          if (err) setErrorMsg(err);
          else if (nextStatus === 'playing' || nextStatus === 'buffering') {
            setErrorMsg(null);
          }
          // Flush pending progress immediately when pausing or reaching chapter end
          // so switching to another device right away always sees the exact word.
          if (
            (nextStatus === 'paused' || nextStatus === 'ended') &&
            hasUnsavedProgressRef.current
          ) {
            if (saveTimeoutRef.current) {
              clearTimeout(saveTimeoutRef.current);
              saveTimeoutRef.current = null;
            }
            hasUnsavedProgressRef.current = false;
            onProgressChange(chapterIndex, engine.getCurrentWordIndex());
          }
        },
        onWordChange: (wordIdx, chunkIdx) => {
          paintHighlights(wordIdx, chunkIdx, false);
          if (autoScrollEnabledRef.current && isFollowingRef.current) {
            scrollToWord(wordIdx, 'smooth');
          }

          // Throttle React state update for read-time pill & persistence
          setCurrentWordDisplay((prev) =>
            Math.abs(wordIdx - prev) >= 4 || wordIdx === 0 || wordIdx >= chapter.totalWords - 1
              ? wordIdx
              : prev,
          );

          if (suppressNextWordSaveRef.current) return;
          hasUnsavedProgressRef.current = true;
          if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = setTimeout(() => {
            saveTimeoutRef.current = null;
            hasUnsavedProgressRef.current = false;
            onProgressChange(chapterIndex, wordIdx);
          }, 900);
        },
        onBufferedChange: (bufferedWordIdx) => {
          setBufferedEndWord(bufferedWordIdx);
        },
      },
    });

    engineRef.current = engine;

    // Immediately paint clean initial highlights for this chapter
    const startChunk = engine.findChunkIndexForWord(initialWord);
    paintHighlights(initialWord, startChunk, true);

    // Start playback immediately (NOT inside requestAnimationFrame, which browsers freeze in background tabs)
    if (pendingAutoStartRef.current) {
      pendingAutoStartRef.current = false;
      void engine.play();
    }

    const raf = requestAnimationFrame(() => {
      if (initialWord > 0) {
        scrollToWord(initialWord, 'instant');
      } else {
        scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'instant' });
      }
    });

    return () => {
      cancelAnimationFrame(raf);
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      // Only flush on unmount if playback/seeking actually moved progress here;
      // otherwise closing a stale tab would overwrite newer progress from another device.
      if (hasUnsavedProgressRef.current) {
        hasUnsavedProgressRef.current = false;
        onProgressChange(chapterIndex, engine.getCurrentWordIndex());
      }
      engine.dispose();
      engineRef.current = null;
    };
    // Recreate engine when document, chapter, or edited chapter text changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, chapterIndex, chapter.rawText]);

  // OS Media Session API (MPRIS / Hyprland Waybar / hardware media keys)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;

    try {
      ms.metadata = new MediaMetadata({
        title: chapter.title || doc.title,
        artist: doc.chapters.length > 1 ? doc.title : 'Kokoro Read',
        album: 'Kokoro Read',
      });
    } catch {
      // MediaMetadata may not be constructed in restricted contexts
    }

    const bind = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Unsupported action in this browser
      }
    };

    bind('play', () => {
      void engineRef.current?.play();
    });
    bind('pause', () => {
      engineRef.current?.pause();
    });
    bind('stop', () => {
      engineRef.current?.pause();
    });
    bind('previoustrack', () => {
      void engineRef.current?.skipChunk(-1);
    });
    bind('nexttrack', () => {
      void engineRef.current?.skipChunk(1);
    });
    bind('seekbackward', () => {
      void engineRef.current?.skipChunk(-1);
    });
    bind('seekforward', () => {
      void engineRef.current?.skipChunk(1);
    });

    return () => {
      bind('play', null);
      bind('pause', null);
      bind('stop', null);
      bind('previoustrack', null);
      bind('nexttrack', null);
      bind('seekbackward', null);
      bind('seekforward', null);
      ms.playbackState = 'none';
    };
  }, [chapter.title, doc.chapters.length, doc.title]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState =
      status === 'playing' || status === 'buffering' ? 'playing' : 'paused';
  }, [status]);

  // Screen Wake Lock: keep screen awake on mobile/desktop while actively reading
  useEffect(() => {
    const shouldHoldLock = status === 'playing' || status === 'buffering';
    const nav = navigator as Navigator & {
      wakeLock?: {
        request: (type: 'screen') => Promise<{ release: () => Promise<void> }>;
      };
    };
    if (!shouldHoldLock || !nav.wakeLock) return;

    let sentinel: { release: () => Promise<void> } | null = null;
    let cancelled = false;

    const acquire = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        sentinel = await nav.wakeLock!.request('screen');
        if (cancelled) {
          await sentinel.release();
          sentinel = null;
        }
      } catch {
        // Ignore browser battery-saver / permission rejections
      }
    };

    void acquire();
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !sentinel) {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel) {
        void sentinel.release().catch(() => {});
        sentinel = null;
      }
    };
  }, [status]);

  // Timed Sleep Timer countdown
  useEffect(() => {
    if (!sleepEndsAt) {
      setSleepRemainingSec(null);
      return;
    }

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((sleepEndsAt - Date.now()) / 1000));
      setSleepRemainingSec(remaining);
      if (remaining <= 0) {
        engineRef.current?.pause();
        setSleepTimer({ mode: 'off', endsAt: null });
      }
    };

    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [sleepEndsAt]);

  const handleSleepTimerChange = useCallback(
    (mode: Exclude<SleepTimerMode, 'custom'>) => {
      if (mode === '15' || mode === '30' || mode === '60') {
        const mins = Number(mode);
        setSleepTimer({ mode, endsAt: Date.now() + mins * 60 * 1000 });
      } else {
        setSleepTimer({ mode, endsAt: null });
      }
    },
    [],
  );

  const handleAdjustSleepTimer = useCallback((deltaMinutes: number) => {
    setSleepTimer((prev) => {
      const now = Date.now();
      const currentRemainingMs =
        prev.endsAt !== null && prev.endsAt > now ? prev.endsAt - now : 0;

      if (deltaMinutes < 0 && currentRemainingMs === 0) {
        return { mode: 'off', endsAt: null };
      }

      const nextRemainingMs = currentRemainingMs + deltaMinutes * 60 * 1000;
      if (nextRemainingMs < 60 * 1000) {
        return { mode: 'off', endsAt: null };
      }

      const clampedMs = Math.min(MAX_SLEEP_MINUTES * 60 * 1000, nextRemainingMs);
      const roundedMins = Math.round(clampedMs / 60_000);
      const mode: SleepTimerMode =
        roundedMins === 15
          ? '15'
          : roundedMins === 30
            ? '30'
            : roundedMins === 60
              ? '60'
              : 'custom';

      return { mode, endsAt: now + clampedMs };
    });
  }, []);

  const sleepRemainingLabel = useMemo(() => {
    if (sleepTimerMode === 'chapter') return 'End of chapter';
    if (sleepRemainingSec === null) return null;
    const hrs = Math.floor(sleepRemainingSec / 3600);
    const mins = Math.floor((sleepRemainingSec % 3600) / 60);
    const secs = sleepRemainingSec % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }, [sleepRemainingSec, sleepTimerMode]);

  // Re-sync highlight and scroll position when returning from another window or app
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const engine = engineRef.current;
      if (!engine) return;
      const wordIdx = engine.getCurrentWordIndex();
      const chunkIdx = engine.getCurrentChunkIndex();
      paintHighlights(wordIdx, chunkIdx, true);
      if (autoScrollEnabledRef.current && isFollowingRef.current) {
        scrollToWord(wordIdx, 'instant');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [paintHighlights, scrollToWord]);

  // Auto-advance to the next chapter in multi-chapter EPUBs (unless sleep timer stops at chapter end)
  useEffect(() => {
    if (status !== 'ended' || endedChapterIndex !== chapterIndex) return;

    if (sleepTimerMode === 'chapter') {
      setSleepTimer({ mode: 'off', endsAt: null });
      setEndedChapterIndex(null);
      return;
    }

    if (!prefs.autoAdvanceChapter || chapterIndex >= doc.chapters.length - 1) {
      return;
    }
    const timer = setTimeout(() => {
      setEndedChapterIndex(null);
      pendingAutoStartRef.current = true;
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      hasUnsavedProgressRef.current = false;
      setChapterIndex((prev) => {
        const next = Math.min(doc.chapters.length - 1, prev + 1);
        onProgressChange(next, 0);
        return next;
      });
    }, 900);
    return () => clearTimeout(timer);
  }, [
    chapterIndex,
    doc.chapters.length,
    endedChapterIndex,
    onProgressChange,
    prefs.autoAdvanceChapter,
    sleepTimerMode,
    status,
  ]);

  // Apply newer reading position synced from another device while this reader is paused/idle
  useEffect(() => {
    if (!remoteSyncPosition) return;
    if (remoteSyncPosition.updatedAt <= lastAppliedRemoteTsRef.current) return;
    lastAppliedRemoteTsRef.current = remoteSyncPosition.updatedAt;
    if (status === 'playing' || status === 'buffering') return;

    const targetChapter = Math.min(
      Math.max(0, remoteSyncPosition.chapterIndex),
      Math.max(0, doc.chapters.length - 1),
    );
    const targetChapterObj = doc.chapters[targetChapter];
    const targetWord = Math.min(
      Math.max(0, remoteSyncPosition.wordIndex),
      Math.max(0, (targetChapterObj?.totalWords ?? 1) - 1),
    );
    const currentWord = engineRef.current?.getCurrentWordIndex() ?? currentWordDisplay;
    if (targetChapter === chapterIndex && Math.abs(targetWord - currentWord) <= 1) {
      return;
    }

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    hasUnsavedProgressRef.current = false;

    if (targetChapter !== chapterIndex) {
      pendingAutoStartRef.current = false;
      pendingJumpWordRef.current = targetWord;
      setChapterIndex(targetChapter);
    } else {
      suppressNextWordSaveRef.current = true;
      engineRef.current?.seekToWord(targetWord);
      suppressNextWordSaveRef.current = false;
      setCurrentWordDisplay(targetWord);
      scrollToWord(targetWord, 'instant');
    }
    showToast('Synced position from other device');
  }, [
    chapterIndex,
    currentWordDisplay,
    doc.chapters,
    remoteSyncPosition,
    scrollToWord,
    showToast,
    status,
  ]);

  // Sync live speed changes without recreating engine or re-fetching chunks
  useEffect(() => {
    engineRef.current?.setSpeed(prefs.speed);
  }, [prefs.speed]);

  // Sync paragraph pause
  useEffect(() => {
    engineRef.current?.setParagraphPauseMs(prefs.paragraphPauseMs);
  }, [prefs.paragraphPauseMs]);

  // Sync voice / blend / Kokoro URL changes
  const voiceSpec = buildVoiceSpec(prefs);
  useEffect(() => {
    engineRef.current?.setVoiceConfig(voiceSpec, prefs.kokoroBaseUrl);
  }, [voiceSpec, prefs.kokoroBaseUrl]);

  // Sync audio-only pronunciation rules live without recreating engine
  useEffect(() => {
    engineRef.current?.setPronunciationRules(audioOnlyRules);
  }, [audioOnlyRules]);

  // Sync decorative-symbol filter live without recreating engine
  useEffect(() => {
    engineRef.current?.setIgnoreSymbols(prefs.ignoreSymbols);
  }, [prefs.ignoreSymbols]);

  // Detect user manual scroll to pause auto-follow cleanly
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const handleUserScrollIntent = () => {
      if (!isProgrammaticScrollRef.current && (status === 'playing' || status === 'buffering')) {
        setIsFollowing(false);
      }
    };
    el.addEventListener('wheel', handleUserScrollIntent, { passive: true });
    el.addEventListener('touchmove', handleUserScrollIntent, { passive: true });
    return () => {
      el.removeEventListener('wheel', handleUserScrollIntent);
      el.removeEventListener('touchmove', handleUserScrollIntent);
    };
  }, [status]);

  const handleAddBookmark = useCallback(() => {
    const wordIdx = engineRef.current?.getCurrentWordIndex() ?? currentWordDisplay;
    const allTokens = chapter.chunks.flatMap((c) => c.tokens);
    const start = Math.max(0, wordIdx - 3);
    const end = Math.min(allTokens.length, wordIdx + 10);
    const snippet = allTokens
      .slice(start, end)
      .map((t) => t.text)
      .join(' ')
      .trim();

    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `bm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const nextBookmark: DocumentBookmark = {
      id,
      chapterIndex,
      chapterTitle: chapter.title || doc.title,
      wordIndex: wordIdx,
      snippet: snippet || chapter.title || doc.title,
      createdAt: Date.now(),
    };

    onUpdateBookmarks([nextBookmark, ...bookmarks]);
    showToast('Bookmark saved');
  }, [
    bookmarks,
    chapter.chunks,
    chapter.title,
    chapterIndex,
    currentWordDisplay,
    doc.title,
    onUpdateBookmarks,
    showToast,
  ]);

  const handleDeleteBookmark = useCallback(
    (id: string) => {
      onUpdateBookmarks(bookmarks.filter((b) => b.id !== id));
    },
    [bookmarks, onUpdateBookmarks],
  );

  const handleJumpToBookmark = useCallback(
    (bm: DocumentBookmark) => {
      setActivePopover(null);
      setIsFollowing(true);

      if (bm.chapterIndex === chapterIndex) {
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = null;
        }
        hasUnsavedProgressRef.current = false;
        setCurrentWordDisplay(bm.wordIndex);
        onProgressChange(chapterIndex, bm.wordIndex);
        if (status === 'playing' || status === 'buffering') {
          void engineRef.current?.playFromWord(bm.wordIndex);
        } else {
          suppressNextWordSaveRef.current = true;
          engineRef.current?.seekToWord(bm.wordIndex);
          suppressNextWordSaveRef.current = false;
          scrollToWord(bm.wordIndex, 'smooth');
        }
        return;
      }

      if (bm.chapterIndex >= 0 && bm.chapterIndex < doc.chapters.length) {
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = null;
        }
        hasUnsavedProgressRef.current = false;
        pendingJumpWordRef.current = bm.wordIndex;
        pendingAutoStartRef.current = status === 'playing' || status === 'buffering';
        setChapterIndex(bm.chapterIndex);
        onProgressChange(bm.chapterIndex, bm.wordIndex);
      }
    },
    [chapterIndex, doc.chapters.length, onProgressChange, scrollToWord, status],
  );

  // Desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        void engineRef.current?.togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void engineRef.current?.skipChunk(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        void engineRef.current?.skipChunk(1);
      } else if (e.key === '[') {
        e.preventDefault();
        onUpdatePrefs({ speed: Math.max(0.7, Number((prefs.speed - 0.1).toFixed(2))) });
      } else if (e.key === ']') {
        e.preventDefault();
        onUpdatePrefs({ speed: Math.min(2.0, Number((prefs.speed + 0.1).toFixed(2))) });
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setActivePopover(null);
        setImmersive((prev) => !prev);
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        handleAddBookmark();
      } else if (e.key === 'Escape') {
        if (activePopover) setActivePopover(null);
        else if (immersive) setImmersive(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePopover, handleAddBookmark, immersive, onUpdatePrefs, prefs.speed]);

  const remainingWords =
    status === 'ended' ? 0 : Math.max(0, chapter.totalWords - currentWordDisplay);
  const readTimeLabel = formatRemainingRead(remainingWords, prefs.speed);
  const progressPct =
    chapter.totalWords <= 1
      ? status === 'ended'
        ? 100
        : 0
      : status === 'ended'
        ? 100
        : Math.min(
            100,
            Number(((currentWordDisplay / (chapter.totalWords - 1)) * 100).toFixed(2)),
          );
  const bufferedPct =
    status === 'ended'
      ? 100
      : bufferedEndWord === null
        ? progressPct
        : chapter.totalWords <= 1
          ? 100
          : Math.min(
              100,
              Math.max(
                progressPct,
                Number(((bufferedEndWord / (chapter.totalWords - 1)) * 100).toFixed(2)),
              ),
            );
  const bufferedAheadPct = Math.max(0, Number((bufferedPct - progressPct).toFixed(2)));
  const isPlaying = status === 'playing';
  const isBuffering = status === 'buffering';

  const handleWordClick = (globalIndex: number) => {
    setActivePopover(null);
    setIsFollowing(true);
    setCurrentWordDisplay(globalIndex);
    void engineRef.current?.playFromWord(globalIndex);
  };

  const handleResumeFollow = () => {
    setIsFollowing(true);
    const idx = engineRef.current?.getCurrentWordIndex() ?? currentWordDisplay;
    scrollToWord(idx, 'smooth');
  };

  const switchChapter = (nextIdx: number, shouldPlay = false) => {
    if (nextIdx < 0 || nextIdx >= doc.chapters.length) return;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    hasUnsavedProgressRef.current = false;
    pendingAutoStartRef.current =
      shouldPlay || status === 'playing' || status === 'buffering';
    setChapterIndex(nextIdx);
    onProgressChange(nextIdx, 0);
  };

  const submitNextChapterText = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setPasteNotice('Clipboard is empty. Copy some text first.');
      return;
    }
    if (trimmed === chapter.rawText.trim()) {
      setPasteNotice('Clipboard already matches this text. Copy something new first.');
      return;
    }
    setPasteNotice(null);
    setShowManualPasteBox(false);
    onPasteNextChapter(trimmed);
  };

  const handlePasteNextChapter = async () => {
    setPasteNotice(null);
    try {
      const clip = await navigator.clipboard.readText();
      submitNextChapterText(clip);
    } catch {
      setShowManualPasteBox(true);
      setPasteNotice('Clipboard permission blocked. Press Ctrl+V below.');
    }
  };

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-ui)' }}
      onClick={() => {
        if (activePopover) setActivePopover(null);
      }}
    >
      {/* Hairline top progress & buffered audio runway in Immersive Mode */}
      {immersive && (
        <div className="pointer-events-none fixed inset-x-0 top-0 z-30 h-[2px] bg-transparent">
          <div
            className="absolute inset-y-0 transition-[left,width,opacity] duration-300 ease-out"
            style={{
              left: `${progressPct}%`,
              width: `${bufferedAheadPct}%`,
              backgroundColor: 'var(--text-muted)',
              opacity: bufferedAheadPct > 0 ? 0.36 : 0,
            }}
          />
          <div
            className="absolute inset-y-0 left-0 transition-[width,opacity] duration-300 ease-out"
            style={{
              width: `${progressPct}%`,
              backgroundColor: 'var(--accent)',
              opacity: progressPct > 0 ? 0.8 : 0,
            }}
          />
        </div>
      )}

      {/* Top Bar (hidden cleanly in Immersive Mode) */}
      {!immersive && (
      <header
        className="relative z-20 shrink-0 border-b px-4 py-3 sm:px-8 sm:py-3.5"
        style={{
          backgroundColor: 'var(--bg-header)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div
          className="mx-auto flex items-center justify-between gap-2 sm:gap-3"
          style={{ maxWidth: `${Math.max(prefs.maxWidth + 80, 720)}px` }}
        >
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            {/* Read-time blue outline pill matching screenshot */}
            <span
              className="shrink-0 rounded-full border-[1.5px] px-3 py-0.5 text-xs font-medium tracking-tight sm:px-3.5 sm:py-1 sm:text-sm"
              style={{
                borderColor: 'var(--accent)',
                color: 'var(--accent)',
              }}
            >
              {readTimeLabel}
            </span>

            {sleepRemainingLabel && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSleepTimerChange('off');
                }}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium transition hover:opacity-80"
                style={{
                  borderColor: 'var(--border-strong)',
                  backgroundColor: 'var(--bg-canvas)',
                  color: 'var(--accent)',
                }}
                title="Sleep timer active (click to turn off)"
              >
                <Moon className="h-3 w-3" />
                <span>{sleepTimerMode === 'chapter' ? 'Ch. end' : sleepRemainingLabel}</span>
              </button>
            )}

            {doc.chapters.length > 1 ? (
              <div className="hidden min-w-0 items-center gap-1 sm:flex">
                <button
                  type="button"
                  disabled={chapterIndex <= 0}
                  onClick={() => switchChapter(chapterIndex - 1)}
                  className="rounded-lg p-1 transition hover:opacity-80 disabled:opacity-30"
                  aria-label="Previous chapter"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <select
                  value={chapterIndex}
                  onChange={(e) => switchChapter(Number(e.target.value))}
                  className="max-w-[260px] truncate rounded-lg border px-2 py-1 text-xs outline-none md:max-w-[320px]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-ui)',
                  }}
                >
                  {doc.chapters.map((ch, i) => (
                    <option key={ch.id} value={i}>
                      {i + 1}. {ch.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={chapterIndex >= doc.chapters.length - 1}
                  onClick={() => switchChapter(chapterIndex + 1)}
                  className="rounded-lg p-1 transition hover:opacity-80 disabled:opacity-30"
                  aria-label="Next chapter"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <span
                className="hidden truncate text-xs sm:inline"
                style={{ color: 'var(--text-muted)' }}
                title={doc.title}
              >
                {doc.title}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActivePopover((p) => (p === 'bookmarks' ? null : 'bookmarks'));
              }}
              className="relative flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/10"
              style={{
                color:
                  activePopover === 'bookmarks' || hasBookmarkNearCurrent
                    ? 'var(--accent)'
                    : 'var(--text-muted)',
              }}
              aria-label="Bookmarks"
              title="Bookmarks (B to save)"
            >
              <Bookmark
                className={`h-4 w-4 ${hasBookmarkNearCurrent ? 'fill-current' : ''}`}
              />
              {bookmarks.length > 0 && (
                <span
                  className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--accent)' }}
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setActivePopover(null);
                setImmersive(true);
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/10"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Immersive full-screen reading"
              title="Hide controls (F)"
            >
              <Maximize2 className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setActivePopover(null);
                engineRef.current?.pause();
                setEditModalOpen(true);
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/10"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Edit text or rename title"
              title="Edit text & title"
            >
              <Pencil className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setActivePopover(null);
                setExportModalOpen(true);
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/10"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Export audio"
              title="Download audio"
            >
              <Download className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/10"
              style={{ color: 'var(--text-ui)' }}
              aria-label="Close reader"
              title="Back to Paste / Library"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Compact mobile chapter switcher row for multi-chapter EPUBs */}
        {doc.chapters.length > 1 && (
          <div className="mt-2.5 flex items-center gap-1.5 sm:hidden">
            <button
              type="button"
              disabled={chapterIndex <= 0}
              onClick={() => switchChapter(chapterIndex - 1)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition hover:opacity-80 disabled:opacity-30"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
              aria-label="Previous chapter"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <select
              value={chapterIndex}
              onChange={(e) => switchChapter(Number(e.target.value))}
              className="min-w-0 flex-1 truncate rounded-lg border px-2.5 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-ui)',
              }}
            >
              {doc.chapters.map((ch, i) => (
                <option key={ch.id} value={i}>
                  {i + 1}. {ch.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={chapterIndex >= doc.chapters.length - 1}
              onClick={() => switchChapter(chapterIndex + 1)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition hover:opacity-80 disabled:opacity-30"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
              }}
              aria-label="Next chapter"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Reading progress bar with YouTube-style buffered audio runway */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[3px] bg-transparent">
          <div
            className="absolute inset-y-0 transition-[left,width,opacity] duration-300 ease-out"
            style={{
              left: `${progressPct}%`,
              width: `${bufferedAheadPct}%`,
              backgroundColor: 'var(--text-muted)',
              opacity: bufferedAheadPct > 0 ? 0.38 : 0,
            }}
          />
          <div
            className="absolute inset-y-0 left-0 transition-[width,opacity] duration-300 ease-out"
            style={{
              width: `${progressPct}%`,
              backgroundColor: 'var(--accent)',
              opacity: progressPct > 0 ? 0.85 : 0,
            }}
          />
        </div>
      </header>
      )}

      {/* Subtle quick toast (e.g. "Bookmark saved") */}
      {quickToast && (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-50 flex justify-center">
          <div
            className="animate-popover-in rounded-full border px-3.5 py-1.5 text-xs font-medium shadow-lg"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--accent)',
              color: 'var(--accent)',
            }}
          >
            {quickToast}
          </div>
        </div>
      )}

      {/* Error Toast if Kokoro isn't reachable */}
      {errorMsg && (
        <div className="z-30 mx-auto mt-3 w-full max-w-xl px-4">
          <div
            className="flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs"
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              borderColor: 'rgba(239, 68, 68, 0.35)',
              color: 'var(--text-ui)',
            }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <div className="flex-1">
              <div className="font-medium text-red-300">{errorMsg}</div>
              <div className="mt-0.5 opacity-80">
                Make sure Kokoro-FastAPI is running (<code className="font-mono">docker compose up -d</code>) at{' '}
                <code className="font-mono">{prefs.kokoroBaseUrl}</code>.
              </div>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Scrollable Reading Canvas */}
      <main
        ref={scrollContainerRef}
        data-highlight-mode={prefs.highlightMode}
        onClick={(e) => {
          if (!immersive) return;
          const target = e.target as HTMLElement | null;
          // Tap empty margins or space between paragraphs to reveal controls without conflicting with word clicks
          if (target && !target.closest('.reader-word, button, textarea, a')) {
            setImmersive(false);
          }
        }}
        className={`reader-scroll relative flex-1 overflow-x-hidden overflow-y-auto px-5 sm:px-10 ${
          immersive ? 'pb-24 pt-8 sm:pt-12' : 'pb-36 pt-7 sm:pb-40 sm:pt-10'
        }`}
        style={{ fontFamily: getFontCssFamily(prefs.fontFamily) }}
      >
        <article
          key={`${doc.id}-${chapterIndex}-${chapter.totalWords}-${chapter.rawText.length}`}
          ref={articleRef}
          className="mx-auto space-y-6 break-words"
          style={{
            maxWidth: `${prefs.maxWidth}px`,
            fontSize: `${prefs.fontSize}px`,
            lineHeight: prefs.lineHeight,
          }}
        >
          {chapter.blocks.map((block) => {
            const blockTokens = block.chunkIds.flatMap(
              (cid) => chunkMap.get(cid)?.tokens ?? [],
            );

            const content = blockTokens.map((token) => (
              <span key={token.globalIndex}>
                <span
                  data-word-idx={token.globalIndex}
                  onClick={() => handleWordClick(token.globalIndex)}
                  className={`reader-word ${token.italic ? 'italic' : ''} ${
                    token.bold ? 'font-semibold' : ''
                  }`}
                >
                  {token.text}
                </span>
                {token.trailingSpace}
              </span>
            ));

            if (block.kind === 'heading1') {
              return (
                <h1
                  key={block.index}
                  className="pt-2 font-medium tracking-tight"
                  style={{ fontSize: '1.18em', lineHeight: 1.35 }}
                >
                  {content}
                </h1>
              );
            }

            if (block.kind === 'heading2') {
              return (
                <h2
                  key={block.index}
                  className="pt-2 font-medium"
                  style={{ fontSize: '1.1em', lineHeight: 1.4 }}
                >
                  {content}
                </h2>
              );
            }

            if (block.kind === 'heading3') {
              return (
                <h3
                  key={block.index}
                  className="pt-1 font-medium"
                  style={{ fontSize: '1.03em', lineHeight: 1.45 }}
                >
                  {content}
                </h3>
              );
            }

            if (block.kind === 'quote') {
              return (
                <blockquote
                  key={block.index}
                  className="border-l-2 pl-5 italic"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  {content}
                </blockquote>
              );
            }

            return <p key={block.index}>{content}</p>;
          })}

          {/* End of chapter action */}
          <div
            className="pt-10 text-center"
            style={{ fontFamily: '"Inter", system-ui, sans-serif' }}
          >
            {chapterIndex < doc.chapters.length - 1 ? (
              <button
                type="button"
                onClick={() => switchChapter(chapterIndex + 1, true)}
                className="inline-flex max-w-full items-center gap-2 rounded-full border px-5 py-2.5 text-sm font-medium transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                style={{
                  borderColor: 'var(--border-strong)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-ui)',
                }}
              >
                <span className="truncate">
                  Next chapter: {doc.chapters[chapterIndex + 1].title}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0" />
              </button>
            ) : (
              <div className="flex flex-col items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handlePasteNextChapter()}
                  className="inline-flex items-center gap-2 rounded-full border px-5 py-2.5 text-sm font-medium transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  style={{
                    borderColor: 'var(--border-strong)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--text-ui)',
                  }}
                >
                  <ClipboardPaste className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                  <span>Paste new text</span>
                </button>

                {showManualPasteBox && (
                  <textarea
                    autoFocus
                    rows={2}
                    placeholder="Paste text here to load and read..."
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData('text/plain');
                      if (pasted.trim()) {
                        e.preventDefault();
                        submitNextChapterText(pasted);
                      }
                    }}
                    className="w-full max-w-md resize-none rounded-xl border px-3 py-2 text-xs outline-none focus:border-[var(--accent)]"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-ui)',
                    }}
                  />
                )}

                {pasteNotice && (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {pasteNotice}
                  </p>
                )}
              </div>
            )}
          </div>
        </article>
      </main>

      {/* Floating "Follow reading" pill when user scrolls manually during playback */}
      {!isFollowing && (isPlaying || isBuffering) && (
        <div
          className={`pointer-events-none fixed inset-x-0 z-30 flex justify-center ${
            immersive ? 'bottom-6' : 'bottom-24'
          }`}
        >
          <button
            type="button"
            onClick={handleResumeFollow}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium shadow-lg transition hover:scale-[1.02]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--accent)',
              color: 'var(--accent)',
            }}
          >
            <ArrowDown className="h-3.5 w-3.5" />
            <span>Follow reading</span>
          </button>
        </div>
      )}

      {/* Subtle corner controls in Immersive Mode (Play/Pause + Exit) */}
      {immersive && (
        <div
          className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-30 flex items-center gap-1 rounded-full border p-1 opacity-75 shadow-lg backdrop-blur-xs transition hover:opacity-100"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <button
            type="button"
            onClick={() => void engineRef.current?.togglePlay()}
            className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/10"
            style={{
              backgroundColor: 'var(--bg-surface)',
              color: isPlaying || isBuffering ? 'var(--accent)' : 'var(--text-ui)',
            }}
            aria-label={isPlaying ? 'Pause reading' : 'Start reading'}
            title="Play / Pause (Space)"
          >
            {isBuffering ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="ml-0.5 h-4 w-4 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setImmersive(false)}
            className="flex h-9 w-9 items-center justify-center rounded-full transition hover:bg-white/10"
            style={{
              backgroundColor: 'var(--bg-surface)',
              color: 'var(--text-muted)',
            }}
            aria-label="Show reading controls"
            title="Show controls (F or Esc)"
          >
            <Minimize2 className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Bottom Vignette Fade Mask (recreates soft text dissolve from screenshot) */}
      {!immersive && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-[76px] z-10 h-24"
          style={{
            background:
              'linear-gradient(to bottom, transparent 0%, var(--bg-canvas) 92%)',
          }}
        />
      )}

      {/* Mobile Backdrop for Bottom Sheets */}
      {activePopover && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] sm:hidden"
          onClick={() => setActivePopover(null)}
          aria-hidden="true"
        />
      )}

      {/* Popovers (Bottom Sheets on mobile, Floating Popovers on desktop) */}
      {activePopover === 'settings' && (
        <div className="fixed inset-x-0 bottom-0 z-50 sm:inset-x-auto sm:bottom-24 sm:left-1/2 sm:z-40 sm:-translate-x-[260px]">
          <SettingsPopover
            prefs={prefs}
            voices={voices}
            sleepTimerMode={sleepTimerMode}
            sleepRemainingSec={sleepRemainingSec}
            sleepRemainingLabel={sleepRemainingLabel}
            onSleepTimerChange={handleSleepTimerChange}
            onAdjustSleepTimer={handleAdjustSleepTimer}
            onChange={onUpdatePrefs}
            onOpenFullSettings={() => {
              setActivePopover(null);
              onOpenSettings();
            }}
            onClose={() => setActivePopover(null)}
          />
        </div>
      )}

      {activePopover === 'typography' && (
        <div className="fixed inset-x-0 bottom-0 z-50 sm:inset-x-auto sm:bottom-24 sm:left-1/2 sm:z-40 sm:-translate-x-[60px]">
          <TypographyPopover
            prefs={prefs}
            onChange={onUpdatePrefs}
            onClose={() => setActivePopover(null)}
          />
        </div>
      )}

      {activePopover === 'bookmarks' && (
        <div className="fixed inset-x-0 bottom-0 z-50 sm:inset-x-auto sm:bottom-auto sm:right-8 sm:top-16 sm:z-40">
          <BookmarksPopover
            bookmarks={bookmarks}
            isMultiChapter={doc.chapters.length > 1}
            currentChapterIndex={chapterIndex}
            currentWordIndex={currentWordDisplay}
            onAddBookmark={handleAddBookmark}
            onJumpToBookmark={handleJumpToBookmark}
            onDeleteBookmark={handleDeleteBookmark}
            onClose={() => setActivePopover(null)}
          />
        </div>
      )}

      {editModalOpen && (
        <EditChapterModal
          initialTitle={doc.chapters.length > 1 ? rawChapter.title : doc.title}
          initialText={rawChapter.rawText}
          isMultiChapter={doc.chapters.length > 1}
          onSave={(newTitle, newRawText) => {
            setEditModalOpen(false);
            onEditChapter(chapterIndex, newTitle, newRawText);
          }}
          onClose={() => setEditModalOpen(false)}
        />
      )}

      {exportModalOpen && (
        <ExportModal
          bookTitle={doc.title}
          chapters={doc.chapters}
          currentChapterIndex={chapterIndex}
          isMarkdown={doc.sourceType === 'md'}
          prefs={prefs}
          voices={voices}
          onClose={() => setExportModalOpen(false)}
        />
      )}

      {/* Bottom 3-Button Google Reading Mode Dock */}
      {!immersive && (
      <footer
        className="z-20 shrink-0 px-4 pb-[max(1.1rem,env(safe-area-inset-bottom))] pt-2 sm:px-6 sm:pb-5"
        style={{ backgroundColor: 'var(--bg-canvas)' }}
      >
        <div className="mx-auto grid max-w-md grid-cols-[1fr_auto_1fr] items-center">
          {/* Left: Audio & Voice Settings (Gear) */}
          <div className="flex justify-start">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActivePopover((p) => (p === 'settings' ? null : 'settings'));
              }}
              className="flex items-center gap-1 rounded-full px-2 py-2 transition hover:bg-white/10 sm:gap-1.5 sm:p-2.5"
              style={{
                color:
                  activePopover === 'settings' ? 'var(--accent)' : 'var(--text-unread)',
              }}
              aria-label="Voice and playback settings"
              title="Voice, speed & highlight settings"
            >
              <Settings className="h-6 w-6 stroke-[1.75]" />
              <span className="font-mono text-[11px] sm:text-xs">
                {prefs.speed.toFixed(prefs.speed % 1 === 0 ? 0 : 2)}×
              </span>
            </button>
          </div>

          {/* Center: Prev · Play/Pause Circle · Next */}
          <div className="flex items-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={() => void engineRef.current?.skipChunk(-1)}
              className="rounded-full p-2.5 transition hover:bg-white/10 sm:p-2"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Previous sentence"
              title="Previous sentence (←)"
            >
              <SkipBack className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => void engineRef.current?.togglePlay()}
              className="relative flex h-13 w-13 items-center justify-center rounded-full border-2 transition hover:scale-105 active:scale-95"
              style={{
                borderColor:
                  isPlaying || isBuffering ? 'var(--accent)' : 'var(--text-unread)',
                color: isPlaying || isBuffering ? 'var(--accent)' : 'var(--text-ui)',
              }}
              aria-label={isPlaying ? 'Pause reading' : 'Start reading'}
              title="Play / Pause (Space)"
            >
              {isBuffering ? (
                <Loader2 className="h-6 w-6 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-6 w-6 fill-current" />
              ) : (
                <Play className="ml-0.5 h-6 w-6 fill-current" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void engineRef.current?.skipChunk(1)}
              className="rounded-full p-2.5 transition hover:bg-white/10 sm:p-2"
              style={{ color: 'var(--text-muted)' }}
              aria-label="Next sentence"
              title="Next sentence (→)"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>

          {/* Right: Typography (Tt) */}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActivePopover((p) => (p === 'typography' ? null : 'typography'));
              }}
              className="flex h-11 w-11 items-center justify-center rounded-full text-xl font-semibold tracking-tight transition hover:bg-white/10"
              style={{
                color:
                  activePopover === 'typography' ? 'var(--accent)' : 'var(--text-unread)',
              }}
              aria-label="Typography and theme settings"
              title="Theme, font & spacing"
            >
              Tt
            </button>
          </div>
        </div>
      </footer>
      )}
    </div>
  );
}
