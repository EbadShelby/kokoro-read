import { Eraser, Pencil, X } from 'lucide-react';
import { useEffect, useState } from 'react';

interface EditChapterModalProps {
  initialTitle: string;
  initialText: string;
  isMultiChapter: boolean;
  onSave: (title: string, rawText: string) => void;
  onClose: () => void;
}

const BOILERPLATE_LINE_PATTERNS = [
  /^(previous|prev)\s+chapter\b/i,
  /^next\s+chapter\b/i,
  /^table\s+of\s+contents$/i,
  /^advertisement$/i,
  /^sponsored\s+content$/i,
  /^(prev|previous)\s*[|·•/-]\s*(toc|index|contents)\s*[|·•/-]\s*next$/i,
];

function cleanWebNovelText(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const kept: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (BOILERPLATE_LINE_PATTERNS.some((re) => re.test(trimmed))) {
      continue;
    }
    kept.push(trimmed);
  }

  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function EditChapterModal({
  initialTitle,
  initialText,
  isMultiChapter,
  onSave,
  onClose,
}: EditChapterModalProps) {
  const [title, setTitle] = useState(initialTitle);
  const [rawText, setRawText] = useState(initialText);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const wordCount = rawText.trim() ? rawText.trim().split(/\s+/).length : 0;

  const handleSave = () => {
    if (!rawText.trim()) return;
    onSave(title.trim() || 'Untitled', rawText);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 backdrop-blur-xs sm:p-4"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.58)' }}
      onClick={onClose}
    >
      <div
        className="animate-popover-in flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border sm:max-h-[88dvh] sm:rounded-3xl"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-popover)',
          color: 'var(--text-ui)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <Pencil className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <h2 className="text-base font-semibold tracking-tight">
              {isMultiChapter ? 'Edit Chapter' : 'Edit & Rename'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/10"
            style={{ color: 'var(--text-muted)' }}
            aria-label="Close editor"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form */}
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div>
            <label
              htmlFor="edit-chapter-title"
              className="mb-1.5 block text-xs font-medium"
              style={{ color: 'var(--text-muted)' }}
            >
              Title
            </label>
            <input
              id="edit-chapter-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title"
              className="w-full rounded-xl border px-3.5 py-2 text-sm outline-none transition focus:border-[var(--accent)]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-ui)',
              }}
            />
          </div>

          <div className="flex flex-1 flex-col">
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="edit-chapter-body"
                className="text-xs font-medium"
                style={{ color: 'var(--text-muted)' }}
              >
                Text
              </label>
              <button
                type="button"
                onClick={() => setRawText((prev) => cleanWebNovelText(prev))}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition hover:bg-white/10"
                style={{ color: 'var(--accent)' }}
                title="Remove stray navigation lines and collapse excessive blank lines"
              >
                <Eraser className="h-3.5 w-3.5" />
                <span>Clean up text</span>
              </button>
            </div>
            <textarea
              id="edit-chapter-body"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={13}
              className="reader-scroll min-h-[240px] flex-1 resize-y rounded-2xl border p-3.5 text-sm leading-relaxed outline-none transition focus:border-[var(--accent)]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-ui)',
              }}
            />
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between border-t px-5 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {wordCount.toLocaleString()} words
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border px-4 py-1.5 text-xs font-medium transition hover:opacity-85"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-ui)',
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!rawText.trim()}
              onClick={handleSave}
              className="rounded-full px-5 py-1.5 text-xs font-medium transition hover:brightness-110 disabled:opacity-40"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--accent-contrast)',
              }}
            >
              Save changes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
