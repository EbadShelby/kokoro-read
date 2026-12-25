import JSZip from 'jszip';
import type {
  ChapterContent,
  DocumentBlockKind,
  SavedDocument,
  SourceType,
} from '../../shared/types';
import { buildChapterFromBlocks, type RawBlock, type StyledRun } from './chunker';

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `doc_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function parseInlineMarkdown(line: string): StyledRun[] {
  // Strip markdown links [label](url) -> label and inline images
  const cleaned = line
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1');

  const runs: StyledRun[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: cleaned.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else {
      runs.push({ text: token.slice(1, -1), italic: true });
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < cleaned.length) {
    runs.push({ text: cleaned.slice(lastIndex) });
  }

  return runs.length > 0 ? runs : [{ text: cleaned }];
}

function looksLikeChapterHeading(line: string, isFirstBlock: boolean): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 85) return false;
  if (/^(chapter|prologue|epilogue|interlude|part|act|book|volume)\b/i.test(trimmed)) {
    return true;
  }
  if (isFirstBlock && trimmed.length <= 65 && !/[.!?]$/.test(trimmed)) {
    return true;
  }
  return false;
}

export function parseTextOrMarkdownToBlocks(
  rawText: string,
  treatAsMarkdown: boolean,
): { title: string; blocks: RawBlock[] } {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) {
    return { title: 'Untitled', blocks: [] };
  }

  // Strip fenced code blocks from markdown gracefully so TTS doesn't read raw fence syntax
  const withoutCodeFences = treatAsMarkdown
    ? normalized.replace(/^```[\s\S]*?^```/gm, '')
    : normalized;

  const lines = withoutCodeFences.split('\n');
  const blocks: RawBlock[] = [];
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const joined = paragraphLines.join(' ').replace(/\s+/g, ' ').trim();
    paragraphLines = [];
    if (!joined) return;

    const isFirst = blocks.length === 0;
    const kind: DocumentBlockKind = looksLikeChapterHeading(joined, isFirst)
      ? 'heading1'
      : 'paragraph';

    blocks.push({
      kind,
      runs: treatAsMarkdown ? parseInlineMarkdown(joined) : [{ text: joined }],
    });
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    // Skip horizontal rules
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushParagraph();
      continue;
    }

    if (treatAsMarkdown) {
      const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        flushParagraph();
        const level = headingMatch[1].length;
        const kind: DocumentBlockKind =
          level === 1 ? 'heading1' : level === 2 ? 'heading2' : 'heading3';
        blocks.push({
          kind,
          runs: parseInlineMarkdown(headingMatch[2].trim()),
        });
        continue;
      }

      if (trimmed.startsWith('>')) {
        flushParagraph();
        const quoteText = trimmed.replace(/^>+\s*/, '').trim();
        if (quoteText) {
          blocks.push({
            kind: 'quote',
            runs: parseInlineMarkdown(quoteText),
          });
        }
        continue;
      }

      const listMatch = trimmed.match(/^[-*+]\s+(.+)$/);
      if (listMatch) {
        flushParagraph();
        blocks.push({
          kind: 'paragraph',
          runs: parseInlineMarkdown(listMatch[1].trim()),
        });
        continue;
      }
    }

    // In pasted web novels, short single lines starting with quotes or headings are separate paragraphs
    if (
      paragraphLines.length === 0 &&
      looksLikeChapterHeading(trimmed, blocks.length === 0)
    ) {
      blocks.push({
        kind: 'heading1',
        runs: treatAsMarkdown ? parseInlineMarkdown(trimmed) : [{ text: trimmed }],
      });
      continue;
    }

    paragraphLines.push(trimmed);
  }

  flushParagraph();

  const firstText = blocks[0]?.runs.map((r) => r.text).join('').trim() || 'Untitled';
  const title =
    firstText.length > 72 ? `${firstText.slice(0, 69).trimEnd()}…` : firstText;

  return { title, blocks };
}

function detectMarkdown(text: string): boolean {
  return /(^#{1,3}\s+|\*\*[^*]+\*\*|^>\s+)/m.test(text);
}

export function createDocumentFromPaste(
  rawText: string,
  options?: { title?: string; sourceType?: SourceType; fileName?: string },
): SavedDocument {
  const isMd = options?.sourceType === 'md' || detectMarkdown(rawText);
  const { title: inferredTitle, blocks } = parseTextOrMarkdownToBlocks(rawText, isMd);
  const title = options?.title?.trim() || inferredTitle;
  const chapter = buildChapterFromBlocks('ch-0', title, rawText, blocks);
  const now = Date.now();

  return {
    id: createId(),
    title,
    sourceType: options?.sourceType ?? (isMd ? 'md' : 'paste'),
    fileName: options?.fileName,
    createdAt: now,
    updatedAt: now,
    chapters: [chapter],
    currentChapterIndex: 0,
    currentWordIndex: 0,
  };
}

function extractStyledRunsFromDom(
  node: Node,
  state: { italic: boolean; bold: boolean } = { italic: false, bold: false },
): StyledRun[] {
  const runs: StyledRun[] = [];
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent || '';
    if (text) {
      runs.push({
        text,
        ...(state.italic ? { italic: true } : {}),
        ...(state.bold ? { bold: true } : {}),
      });
    }
    return runs;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return runs;
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (tag === 'script' || tag === 'style' || tag === 'nav' || tag === 'svg') {
    return runs;
  }
  if (tag === 'br') {
    runs.push({ text: ' ' });
    return runs;
  }

  const nextState = {
    italic: state.italic || tag === 'em' || tag === 'i',
    bold: state.bold || tag === 'strong' || tag === 'b',
  };

  for (const child of Array.from(el.childNodes)) {
    runs.push(...extractStyledRunsFromDom(child, nextState));
  }

  return runs;
}

function extractBlocksFromXhtml(xhtml: string): { title: string; blocks: RawBlock[] } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xhtml, 'application/xhtml+xml');
  const root =
    doc.querySelector('parsererror') !== null
      ? parser.parseFromString(xhtml, 'text/html').body
      : doc.body || doc.documentElement;

  const blocks: RawBlock[] = [];
  const blockSelector = 'h1, h2, h3, h4, p, blockquote, li';
  const elements = Array.from(root.querySelectorAll(blockSelector));

  // Filter out nested block elements (e.g. <p> inside <blockquote>) to avoid duplicates
  const leafBlocks = elements.filter((el) => {
    let parent = el.parentElement;
    while (parent && parent !== root) {
      if (parent.matches(blockSelector)) return false;
      parent = parent.parentElement;
    }
    return true;
  });

  for (const el of leafBlocks) {
    const runs = extractStyledRunsFromDom(el);
    const plain = runs.map((r) => r.text).join('').replace(/\s+/g, ' ').trim();
    if (!plain) continue;

    const tag = el.tagName.toLowerCase();
    let kind: DocumentBlockKind = 'paragraph';
    if (tag === 'h1') kind = 'heading1';
    else if (tag === 'h2') kind = 'heading2';
    else if (tag === 'h3' || tag === 'h4') kind = 'heading3';
    else if (tag === 'blockquote') kind = 'quote';

    blocks.push({ kind, runs });
  }

  // Fallback if chapter used plain <div>s without <p> tags
  if (blocks.length === 0) {
    const fallbackText = (root.textContent || '').trim();
    if (fallbackText) {
      return parseTextOrMarkdownToBlocks(fallbackText, false);
    }
  }

  const heading = blocks.find((b) => b.kind.startsWith('heading'));
  const titleText =
    heading?.runs.map((r) => r.text).join('').trim() ||
    doc.querySelector('title')?.textContent?.trim() ||
    'Chapter';

  return { title: titleText, blocks };
}

function resolveZipPath(baseDir: string, relativePath: string): string {
  const cleanRel = decodeURIComponent(relativePath.split('#')[0]);
  const combined = baseDir ? `${baseDir}/${cleanRel}` : cleanRel;
  const parts: string[] = [];
  for (const segment of combined.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') parts.pop();
    else parts.push(segment);
  }
  return parts.join('/');
}

const EPUB_BOILERPLATE_BASENAME =
  /^(cover|cover[-_]?page|title[-_]?page|toc|nav|navigation|information|info|copyright|colophon|half[-_]?title|front[-_]?matter)$/i;

const EPUB_BOILERPLATE_TITLES = new Set([
  'cover',
  'cover page',
  'title page',
  'table of contents',
  'contents',
  'information',
  'book information',
  'copyright',
  'navigation',
]);

export function isEpubBoilerplateChapter(meta: {
  href: string;
  properties?: string;
  title: string;
  rawText?: string;
  totalWords: number;
}): boolean {
  const props = (meta.properties || '').toLowerCase().split(/\s+/);
  if (props.includes('nav')) return true;

  const fileName = meta.href.split('/').pop() || '';
  const baseNoExt = fileName.replace(/\.[^.]+$/, '');
  // WebToEpub prefixes spine files like "0000_Information.xhtml" or "0000_Cover.xhtml"
  const strippedBase = baseNoExt.replace(/^\d+[-_.]*/, '');
  const normalizedTitle = meta.title.trim().toLowerCase();

  // WebToEpub's Information page lists every chapter link (can be 800+ words on 50+ chapter EPUBs)
  if (
    EPUB_BOILERPLATE_BASENAME.test(strippedBase) ||
    EPUB_BOILERPLATE_TITLES.has(normalizedTitle)
  ) {
    return true;
  }

  // Fallback check for WebToEpub metadata pages regardless of filename/title
  const headText = (meta.rawText || '').slice(0, 300);
  if (/table of contents url:/i.test(headText)) {
    return true;
  }

  return false;
}

async function parseEpubFile(file: File): Promise<SavedDocument> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const containerXml = await zip.file('META-INF/container.xml')?.async('string');
  if (!containerXml) {
    throw new Error('Invalid EPUB: missing META-INF/container.xml');
  }

  const parser = new DOMParser();
  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  const rootfilePath = containerDoc
    .querySelector('rootfile')
    ?.getAttribute('full-path');
  if (!rootfilePath) {
    throw new Error('Invalid EPUB: missing OPF rootfile path');
  }

  const opfXml = await zip.file(rootfilePath)?.async('string');
  if (!opfXml) {
    throw new Error(`Invalid EPUB: missing OPF file at ${rootfilePath}`);
  }

  const opfDoc = parser.parseFromString(opfXml, 'application/xml');
  const bookTitle =
    opfDoc.querySelector('metadata title, dc\\:title, title')?.textContent?.trim() ||
    file.name.replace(/\.epub$/i, '');

  const opfDir = rootfilePath.includes('/')
    ? rootfilePath.slice(0, rootfilePath.lastIndexOf('/'))
    : '';

  const manifest = new Map<
    string,
    { href: string; mediaType: string; properties: string }
  >();
  for (const item of Array.from(opfDoc.querySelectorAll('manifest > item'))) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    const mediaType = item.getAttribute('media-type') || '';
    const properties = item.getAttribute('properties') || '';
    if (id && href) manifest.set(id, { href, mediaType, properties });
  }

  const spineIds = Array.from(opfDoc.querySelectorAll('spine > itemref'))
    .map((el) => el.getAttribute('idref'))
    .filter((id): id is string => Boolean(id));

  const chapters: ChapterContent[] = [];
  const allNonEmptyChapters: ChapterContent[] = [];

  for (let i = 0; i < spineIds.length; i++) {
    const entry = manifest.get(spineIds[i]);
    if (!entry) continue;
    if (
      entry.mediaType &&
      !entry.mediaType.includes('html') &&
      !entry.mediaType.includes('xml')
    ) {
      continue;
    }

    const chapterPath = resolveZipPath(opfDir, entry.href);
    const xhtml = await zip.file(chapterPath)?.async('string');
    if (!xhtml) continue;

    const { title, blocks } = extractBlocksFromXhtml(xhtml);
    const chapter = buildChapterFromBlocks(
      `epub-ch-${allNonEmptyChapters.length}`,
      title || `Chapter ${allNonEmptyChapters.length + 1}`,
      blocks.map((b) => b.runs.map((r) => r.text).join('')).join('\n\n'),
      blocks,
    );

    if (chapter.totalWords < 3) continue;
    allNonEmptyChapters.push(chapter);

    // Yield periodically so large 50+ chapter EPUBs keep the browser UI responsive
    if (i > 0 && i % 8 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    if (
      isEpubBoilerplateChapter({
        href: entry.href,
        properties: entry.properties,
        title: chapter.title,
        rawText: chapter.rawText,
        totalWords: chapter.totalWords,
      })
    ) {
      continue;
    }

    chapters.push(chapter);
  }

  const finalChapters = chapters.length > 0 ? chapters : allNonEmptyChapters;

  if (finalChapters.length === 0) {
    throw new Error('No readable text chapters were found in this EPUB.');
  }

  const now = Date.now();
  return {
    id: createId(),
    title: bookTitle,
    sourceType: 'epub',
    fileName: file.name,
    createdAt: now,
    updatedAt: now,
    chapters: finalChapters,
    currentChapterIndex: 0,
    currentWordIndex: 0,
  };
}

async function parsePdfFile(file: File): Promise<SavedDocument> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();

  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data }).promise;

  const pageParagraphs: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();

    type LineBucket = { y: number; text: string };
    const lines: LineBucket[] = [];

    for (const rawItem of textContent.items) {
      if (!('str' in rawItem)) continue;
      const str = rawItem.str;
      if (!str) continue;
      const y = Array.isArray(rawItem.transform) ? rawItem.transform[5] : 0;

      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - y) < 4) {
        const needsSpace =
          last.text.length > 0 &&
          !last.text.endsWith(' ') &&
          !str.startsWith(' ') &&
          !last.text.endsWith('-');
        last.text += (needsSpace ? ' ' : '') + str;
      } else {
        lines.push({ y, text: str });
      }
    }

    let currentPara = '';
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i].text.trim();
      if (!lineText) continue;

      const prevLine = i > 0 ? lines[i - 1] : null;
      const verticalGap = prevLine ? Math.abs(prevLine.y - lines[i].y) : 0;

      if (currentPara && verticalGap > 20) {
        pageParagraphs.push(currentPara.trim());
        currentPara = lineText;
      } else if (currentPara.endsWith('-')) {
        // Rejoin hyphenated line breaks cleanly
        currentPara = currentPara.slice(0, -1) + lineText;
      } else {
        currentPara = currentPara ? `${currentPara} ${lineText}` : lineText;
      }
    }

    if (currentPara.trim()) {
      pageParagraphs.push(currentPara.trim());
    }
  }

  const rawText = pageParagraphs.join('\n\n');
  if (!rawText.trim()) {
    throw new Error('Could not extract readable text from this PDF (it may be scanned images).');
  }

  const baseTitle = file.name.replace(/\.pdf$/i, '');
  return createDocumentFromPaste(rawText, {
    title: baseTitle,
    sourceType: 'pdf',
    fileName: file.name,
  });
}

export async function parseUploadedFile(file: File): Promise<SavedDocument> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.epub')) {
    return parseEpubFile(file);
  }

  if (lower.endsWith('.pdf')) {
    return parsePdfFile(file);
  }

  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    const text = await file.text();
    return createDocumentFromPaste(text, {
      title: file.name.replace(/\.(md|markdown)$/i, ''),
      sourceType: 'md',
      fileName: file.name,
    });
  }

  if (lower.endsWith('.txt') || file.type.startsWith('text/')) {
    const text = await file.text();
    return createDocumentFromPaste(text, {
      title: file.name.replace(/\.[^.]+$/, ''),
      sourceType: 'txt',
      fileName: file.name,
    });
  }

  throw new Error(
    `Unsupported file type "${file.name}". Supported formats: .txt, .md, .epub, .pdf`,
  );
}
