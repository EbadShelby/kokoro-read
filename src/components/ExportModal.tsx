import { CheckCircle2, Download, Loader2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChapterContent, KokoroVoiceInfo, ReaderPreferences } from '../../shared/types';
import { hasCachedChunkAudio } from '../lib/audioCache';
import {
  exportChapterAudio,
  triggerBlobDownload,
  type ExportProgress,
  type SubtitleFormat,
} from '../lib/exportAudio';
import { prepareChunkForTts } from '../lib/pronunciation';
import { buildVoiceSpec } from '../lib/storage';
import { formatVoiceLabel } from '../lib/voices';
import { ToggleSwitch } from './ToggleSwitch';

interface ExportModalProps {
  chapter: ChapterContent;
  prefs: ReaderPreferences;
  voices: KokoroVoiceInfo[];
  onClose: () => void;
}

export function ExportModal({ chapter, prefs, voices, onClose }: ExportModalProps) {
  const [includeSubtitles, setIncludeSubtitles] = useState(false);
  const [captionType, setCaptionType] = useState<'srt' | 'vtt'>('srt');
  const [cachedCount, setCachedCount] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const voiceSpec = buildVoiceSpec(prefs);
  const primaryObj =
    voices.find((v) => v.id === prefs.voice) ?? { id: prefs.voice, name: prefs.voice };
  const blendObj =
    voices.find((v) => v.id === prefs.blendVoice) ?? {
      id: prefs.blendVoice,
      name: prefs.blendVoice,
    };
  const voiceDisplay = prefs.blendEnabled
    ? `${formatVoiceLabel(primaryObj, false)} + ${formatVoiceLabel(blendObj, false)}`
    : formatVoiceLabel(primaryObj, false);

  const estMinutes = Math.max(1, Math.round(chapter.totalWords / 165));
  const fullyCached =
    cachedCount !== null &&
    chapter.chunks.length > 0 &&
    cachedCount >= chapter.chunks.length;

  const audioOnlyRules = useMemo(
    () => (prefs.pronunciationRules ?? []).filter((r) => !r.replaceDisplay),
    [prefs.pronunciationRules],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let hits = 0;
      for (const c of chapter.chunks) {
        const prepared = prepareChunkForTts(c, audioOnlyRules, {
          ignoreSymbols: prefs.ignoreSymbols,
        });
        if (prepared.isSilent || (await hasCachedChunkAudio(prepared.ttsText, voiceSpec))) {
          hits++;
        }
      }
      if (!cancelled) setCachedCount(hits);
    })();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [audioOnlyRules, chapter, prefs.ignoreSymbols, voiceSpec]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [exporting, onClose]);

  const handleStartExport = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setExporting(true);
    setError(null);
    setDoneMessage(null);
    setProgress({ completed: 0, total: chapter.chunks.length, cachedHits: 0 });

    const subtitleFormat: SubtitleFormat = includeSubtitles ? captionType : 'none';

    try {
      const result = await exportChapterAudio({
        chapter,
        voiceSpec,
        kokoroBaseUrl: prefs.kokoroBaseUrl,
        subtitleFormat,
        pronunciationRules: audioOnlyRules,
        ignoreSymbols: prefs.ignoreSymbols,
        signal: controller.signal,
        onProgress: setProgress,
      });

      triggerBlobDownload(result.mp3Blob, `${result.baseFileName}.mp3`);

      if (result.subtitleText && result.subtitleFormat !== 'none') {
        const subMime =
          result.subtitleFormat === 'vtt'
            ? 'text/vtt;charset=utf-8'
            : 'text/plain;charset=utf-8';
        const subBlob = new Blob([result.subtitleText], { type: subMime });
        setTimeout(() => {
          triggerBlobDownload(subBlob, `${result.baseFileName}.${result.subtitleFormat}`);
        }, 250);
      }

      const mins = Math.floor(result.totalDurationSeconds / 60);
      const secs = Math.round(result.totalDurationSeconds % 60);
      setDoneMessage(
        `Saved ${mins}m ${String(secs).padStart(2, '0')}s audio${
          result.subtitleFormat !== 'none' ? ' + captions' : ''
        }`,
      );
      setCachedCount(chapter.chunks.length);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Export cancelled.');
      } else {
        setError(err instanceof Error ? err.message : 'Export failed.');
      }
    } finally {
      setExporting(false);
      abortRef.current = null;
    }
  };

  const pct =
    progress && progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 backdrop-blur-xs sm:p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.58)' }}
      onClick={() => {
        if (!exporting) onClose();
      }}
    >
      <div
        className="animate-popover-in max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border p-5 sm:rounded-3xl sm:p-6"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-popover)',
          color: 'var(--text-ui)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="mb-4 flex items-center justify-between border-b pb-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <Download className="h-5 w-5" style={{ color: 'var(--accent)' }} />
            <h2 className="text-base font-semibold tracking-tight">Download Audio</h2>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/10 disabled:opacity-30"
            style={{ color: 'var(--text-muted)' }}
            aria-label="Close download dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 text-sm">
          {/* Chapter Summary */}
          <div
            className="rounded-2xl border p-3.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="truncate text-sm font-medium">{chapter.title}</div>
            <div
              className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1"
              style={{ color: 'var(--text-muted)' }}
            >
              <span>Voice: {voiceDisplay}</span>
              <span>·</span>
              <span>~{estMinutes} min MP3</span>
              {fullyCached && (
                <>
                  <span>·</span>
                  <span style={{ color: 'var(--accent)' }}>Ready instantly</span>
                </>
              )}
            </div>
          </div>

          {/* Friendly Optional Subtitles Toggle */}
          <div
            className="rounded-2xl border p-3.5"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium">Include subtitles</div>
                <div className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  Also download a captions file so media players can show text as it plays
                </div>
              </div>
              <ToggleSwitch
                checked={includeSubtitles}
                onChange={(checked) => {
                  if (!exporting) setIncludeSubtitles(checked);
                }}
                ariaLabel="Include subtitles"
              />
            </div>

            {includeSubtitles && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => setCaptionType('srt')}
                  className="rounded-xl border p-2.5 text-left transition disabled:opacity-50"
                  style={{
                    backgroundColor:
                      captionType === 'srt' ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    borderColor:
                      captionType === 'srt' ? 'var(--accent)' : 'var(--border-subtle)',
                  }}
                >
                  <div
                    className="text-xs font-semibold"
                    style={{
                      color: captionType === 'srt' ? 'var(--accent)' : 'var(--text-ui)',
                    }}
                  >
                    Standard (.srt)
                  </div>
                  <div
                    className="mt-0.5 text-[11px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Best for VLC, phones &amp; video apps
                  </div>
                </button>

                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => setCaptionType('vtt')}
                  className="rounded-xl border p-2.5 text-left transition disabled:opacity-50"
                  style={{
                    backgroundColor:
                      captionType === 'vtt' ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    borderColor:
                      captionType === 'vtt' ? 'var(--accent)' : 'var(--border-subtle)',
                  }}
                >
                  <div
                    className="text-xs font-semibold"
                    style={{
                      color: captionType === 'vtt' ? 'var(--accent)' : 'var(--text-ui)',
                    }}
                  >
                    Web (.vtt)
                  </div>
                  <div
                    className="mt-0.5 text-[11px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Best for browsers &amp; web players
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* Progress */}
          {exporting && progress && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-xs">
                <span
                  className="inline-flex items-center gap-1.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin"
                    style={{ color: 'var(--accent)' }}
                  />
                  Generating audio…
                </span>
                <span className="font-mono">{pct}%</span>
              </div>
              <div
                className="h-1.5 overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--bg-canvas)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{
                    width: `${pct}%`,
                    backgroundColor: 'var(--accent)',
                  }}
                />
              </div>
            </div>
          )}

          {doneMessage && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{doneMessage}</span>
            </div>
          )}

          {error && <div className="text-xs text-red-400">{error}</div>}

          <div className="flex justify-end gap-2 pt-1">
            {exporting ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="rounded-full border px-4 py-2 text-xs font-medium text-red-400 transition hover:bg-red-500/10"
                style={{ borderColor: 'rgba(239, 68, 68, 0.35)' }}
              >
                Cancel
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-full border px-4 py-2 text-xs font-medium transition hover:opacity-85"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-ui)',
                  }}
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => void handleStartExport()}
                  className="inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-medium transition hover:brightness-110"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-contrast)',
                  }}
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{includeSubtitles ? 'Download MP3 + Subtitles' : 'Download MP3'}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
