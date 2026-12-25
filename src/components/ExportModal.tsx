import { CheckCircle2, Download, Loader2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ChapterContent, KokoroVoiceInfo, ReaderPreferences } from '../../shared/types';
import { hasCachedChunkAudio } from '../lib/audioCache';
import {
  exportChapterAudio,
  triggerBlobDownload,
  type ExportProgress,
  type SubtitleFormat,
} from '../lib/exportAudio';
import { buildVoiceSpec } from '../lib/storage';
import { formatVoiceLabel } from '../lib/voices';

interface ExportModalProps {
  chapter: ChapterContent;
  prefs: ReaderPreferences;
  voices: KokoroVoiceInfo[];
  onClose: () => void;
}

export function ExportModal({ chapter, prefs, voices, onClose }: ExportModalProps) {
  const [subtitleFormat, setSubtitleFormat] = useState<SubtitleFormat>('none');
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

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let hits = 0;
      for (const c of chapter.chunks) {
        if (await hasCachedChunkAudio(c.ttsText, voiceSpec)) hits++;
      }
      if (!cancelled) setCachedCount(hits);
    })();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [chapter, voiceSpec]);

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

    try {
      const result = await exportChapterAudio({
        chapter,
        voiceSpec,
        kokoroBaseUrl: prefs.kokoroBaseUrl,
        subtitleFormat,
        signal: controller.signal,
        onProgress: setProgress,
      });

      triggerBlobDownload(result.mp3Blob, `${result.baseFileName}.mp3`);

      if (result.subtitleText && result.subtitleFormat !== 'none') {
        const subMime =
          result.subtitleFormat === 'vtt' ? 'text/vtt;charset=utf-8' : 'text/plain;charset=utf-8';
        const subBlob = new Blob([result.subtitleText], { type: subMime });
        setTimeout(() => {
          triggerBlobDownload(subBlob, `${result.baseFileName}.${result.subtitleFormat}`);
        }, 250);
      }

      const mins = Math.floor(result.totalDurationSeconds / 60);
      const secs = Math.round(result.totalDurationSeconds % 60);
      setDoneMessage(
        `Exported ${mins}m ${String(secs).padStart(2, '0')}s MP3${
          result.subtitleFormat !== 'none' ? ` + .${result.subtitleFormat}` : ''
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-xs"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.58)' }}
      onClick={() => {
        if (!exporting) onClose();
      }}
    >
      <div
        className="animate-popover-in w-full max-w-md rounded-3xl border p-5 sm:p-6"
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
            <h2 className="text-base font-semibold tracking-tight">Export Audio</h2>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/10 disabled:opacity-30"
            style={{ color: 'var(--text-muted)' }}
            aria-label="Close export dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 text-sm">
          <div
            className="rounded-2xl border p-3.5 text-xs"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="truncate text-sm font-medium">{chapter.title}</div>
            <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1" style={{ color: 'var(--text-muted)' }}>
              <span>Voice: {voiceDisplay}</span>
              <span>·</span>
              <span>{chapter.chunks.length} segments</span>
              {cachedCount !== null && (
                <>
                  <span>·</span>
                  <span style={{ color: 'var(--accent)' }}>
                    {cachedCount}/{chapter.chunks.length} cached
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Subtitle format selector */}
          <div>
            <div className="mb-1.5 text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
              Synchronized subtitles
            </div>
            <div
              className="grid grid-cols-3 gap-1 rounded-xl p-1"
              style={{ backgroundColor: 'var(--bg-canvas)' }}
            >
              {(
                [
                  { id: 'none', label: 'MP3 only' },
                  { id: 'srt', label: 'MP3 + .srt' },
                  { id: 'vtt', label: 'MP3 + .vtt' },
                ] as const
              ).map((opt) => {
                const active = subtitleFormat === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={exporting}
                    onClick={() => setSubtitleFormat(opt.id)}
                    className="rounded-lg py-1.5 text-xs font-medium transition disabled:opacity-50"
                    style={{
                      backgroundColor: active ? 'var(--bg-surface-hover)' : 'transparent',
                      color: active ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Progress */}
          {exporting && progress && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: 'var(--accent)' }} />
                  Preparing segment {progress.completed} of {progress.total}…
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
                Cancel export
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
                  <span>Download MP3</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
