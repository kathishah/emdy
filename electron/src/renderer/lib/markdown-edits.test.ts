import { describe, it, expect } from 'vitest';
import {
  toggleInline,
  toggleHeading,
  togglePrefix,
  insertBlock,
  insertLink,
  CODE_BLOCK,
  MERMAID_BLOCK,
  TABLE_BLOCK,
} from './markdown-edits';

const sel = (result: { text: string; selStart: number; selEnd: number }) => result.text.slice(result.selStart, result.selEnd);

describe('toggleInline', () => {
  it('wraps the selection and keeps it selected', () => {
    const r = toggleInline('hello world', 6, 11, '**');
    expect(r.text).toBe('hello **world**');
    expect(sel(r)).toBe('world');
  });

  it('unwraps a selection that already has the marker', () => {
    const r = toggleInline('hello **world**', 8, 13, '**');
    expect(r.text).toBe('hello world');
    expect(sel(r)).toBe('world');
  });

  it('wraps the word under an empty caret', () => {
    const r = toggleInline('hello world', 8, 8, '**');
    expect(r.text).toBe('hello **world**');
  });

  it('wraps the word ending at the caret', () => {
    const r = toggleInline('hello  world', 5, 5, '*');
    expect(r.text).toBe('*hello*  world');
  });

  it('toggles strikethrough and inline code', () => {
    expect(toggleInline('x', 0, 1, '~~').text).toBe('~~x~~');
    expect(toggleInline('~~x~~', 2, 3, '~~').text).toBe('x');
    expect(toggleInline('x', 0, 1, '`').text).toBe('`x`');
    expect(toggleInline('`x`', 1, 2, '`').text).toBe('x');
  });
});

describe('toggleHeading', () => {
  it('marks every selected line at the level', () => {
    const r = toggleHeading('one\ntwo', 0, 7, 2);
    expect(r.text).toBe('## one\n## two');
    expect(sel(r)).toBe('## one\n## two');
  });

  it('removes the prefix from lines already at that level', () => {
    const r = toggleHeading('## one\n## two', 0, 13, 2);
    expect(r.text).toBe('one\ntwo');
  });

  it('changes the level on lines already headed differently', () => {
    const r = toggleHeading('# one\n# two', 0, 11, 3);
    expect(r.text).toBe('### one\n### two');
  });

  it('leaves blank lines bare', () => {
    const r = toggleHeading('one\n\ntwo', 0, 8, 1);
    expect(r.text).toBe('# one\n\n# two');
  });
});

describe('togglePrefix', () => {
  it('adds the marker to every non-empty selected line', () => {
    const r = togglePrefix('one\ntwo', 0, 7, '- ');
    expect(r.text).toBe('- one\n- two');
  });

  it('removes it when every line has it', () => {
    const r = togglePrefix('- one\n- two', 0, 11, '- ');
    expect(r.text).toBe('one\ntwo');
  });

  it('adds it everywhere when only some lines have it', () => {
    const r = togglePrefix('- one\ntwo', 0, 9, '- ');
    expect(r.text).toBe('- one\n- two');
  });

  it('handles task lists and quotes', () => {
    expect(togglePrefix('item', 0, 4, '- [ ] ').text).toBe('- [ ] item');
    expect(togglePrefix('words', 0, 5, '> ').text).toBe('> words');
    expect(togglePrefix('> words', 0, 7, '> ').text).toBe('words');
  });
});

describe('insertBlock', () => {
  it('drops the block between blank lines in the middle of a paragraph', () => {
    const r = insertBlock('before after', 6, 6, 'X');
    expect(r.text).toBe('before\n\nX\n\nafter');
    expect(r.selStart).toBe(r.text.indexOf('X') + 1);
    expect(r.selStart).toBe(r.selEnd);
  });

  it('uses the selection inside the block', () => {
    const r = insertBlock('a code', 2, 6, CODE_BLOCK);
    expect(r.text).toBe('a\n\n```\ncode\n```');
  });

  it('needs no extra blanks at the edges', () => {
    expect(insertBlock('', 0, 0, 'X').text).toBe('X');
    expect(insertBlock('before\n', 7, 7, 'X').text).toBe('before\n\nX');
    expect(insertBlock('\nafter', 0, 0, 'X').text).toBe('X\n\nafter');
  });

  it('ships a mermaid template and a table skeleton', () => {
    expect(insertBlock('', 0, 0, MERMAID_BLOCK).text).toContain('```mermaid\nflowchart TD');
    expect(insertBlock('', 0, 0, TABLE_BLOCK).text).toContain('| --- | --- |');
  });
});

describe('insertLink', () => {
  it('wraps the selection as link text and selects the url', () => {
    const r = insertLink('see docs', 4, 8, false);
    expect(r.text).toBe('see [docs](url)');
    expect(sel(r)).toBe('url');
  });

  it('selects the title placeholder on an empty selection', () => {
    const r = insertLink('text', 4, 4, false);
    expect(r.text).toBe('text[title](url)');
    expect(sel(r)).toBe('title');
  });

  it('prefixes ! for images', () => {
    expect(insertLink('alt', 0, 3, true).text).toBe('![alt](url)');
  });
});
