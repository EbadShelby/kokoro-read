import { describe, expect, it } from 'vitest';
import { createDocumentFromPaste, isEpubBoilerplateChapter } from '../parseDocument';

describe('parseDocument & chunker', () => {
  it('skips WebToEpub cover/information/TOC boilerplate while keeping real chapters', () => {
    expect(
      isEpubBoilerplateChapter({
        href: 'Text/0000_Information.xhtml',
        title: 'Information',
        rawText: 'Information\n\nTable of Contents URL: https://example.com/chapters',
        totalWords: 900,
      }),
    ).toBe(true);

    expect(
      isEpubBoilerplateChapter({
        href: 'Text/nav.xhtml',
        properties: 'nav',
        title: 'Table of Contents',
        totalWords: 600,
      }),
    ).toBe(true);

    expect(
      isEpubBoilerplateChapter({
        href: 'Text/0000_Cover.xhtml',
        title: 'Cover',
        totalWords: 5,
      }),
    ).toBe(true);

    // Real chapters should never be skipped
    expect(
      isEpubBoilerplateChapter({
        href: 'Text/0001_Chapter_1.xhtml',
        title: 'Chapter 1: Information Gathering',
        totalWords: 1400,
      }),
    ).toBe(false);

    expect(
      isEpubBoilerplateChapter({
        href: 'Text/0001_Prologue.xhtml',
        title: 'Prologue',
        totalWords: 120,
      }),
    ).toBe(false);
  });
  it('detects headings, preserves dialogue paragraphs, and assigns sequential global indices', () => {
    const text = `Chapter 1: Prologue\n\n"Wait a second," Mr. Vance said. He looked around.\n\nNothing moved.`;
    const doc = createDocumentFromPaste(text);
    const ch = doc.chapters[0];

    expect(ch.blocks).toHaveLength(3);
    expect(ch.blocks[0].kind).toBe('heading1');
    expect(ch.blocks[1].kind).toBe('paragraph');
    expect(ch.blocks[2].kind).toBe('paragraph');

    // Should not split on "Mr."
    expect(ch.chunks[1].ttsText).toContain('Mr. Vance said.');

    // Global word indices should be contiguous 0..totalWords-1
    const allIndices = ch.chunks.flatMap((c) => c.tokens.map((t) => t.globalIndex));
    expect(allIndices).toEqual(Array.from({ length: ch.totalWords }, (_, i) => i));
  });

  it('parses markdown headings, italics, and blockquotes without leaking syntax into TTS', () => {
    const md = `# The Glass Tower\n\n> A *silent* city waited.\n\n**Bold** steps echoed.`;
    const doc = createDocumentFromPaste(md, { sourceType: 'md' });
    const ch = doc.chapters[0];

    expect(ch.blocks.map((b) => b.kind)).toEqual(['heading1', 'quote', 'paragraph']);
    expect(ch.chunks[0].ttsText).toBe('The Glass Tower');
    expect(ch.chunks[1].ttsText).toBe('A silent city waited.');
    expect(ch.chunks[1].tokens[1].italic).toBe(true);
    expect(ch.chunks[2].tokens[0].bold).toBe(true);
  });
});
