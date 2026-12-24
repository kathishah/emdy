// Pure markdown editing transforms on a flat text buffer. The edit toolbar
// applies these through the CodeMirror selection; keeping them string-in,
// string-out makes every case unit-testable without an editor.

export interface EditResult {
  text: string;
  selStart: number;
  selEnd: number;
}

const edit = (text: string, selStart: number, selEnd: number): EditResult => ({ text, selStart, selEnd });

// An empty selection wraps the word under the caret, so clicking Bold with
// nothing selected does what a person expects.
function expandToWord(text: string, start: number, end: number): [number, number] {
  if (start !== end) return [start, end];
  const isWord = (ch: string) => /[\p{L}\p{N}_]/u.test(ch);
  let s = start;
  let e = end;
  while (s > 0 && isWord(text[s - 1])) s--;
  while (e < text.length && isWord(text[e])) e++;
  return [s, e];
}

// Bold, italic, strikethrough, inline code: marker on both ends of the
// selection; applied again it comes off.
export function toggleInline(text: string, selStart: number, selEnd: number, marker: string): EditResult {
  const [start, end] = expandToWord(text, selStart, selEnd);
  const m = marker.length;
  if (
    start >= m &&
    end + m <= text.length &&
    text.slice(start - m, start) === marker &&
    text.slice(end, end + m) === marker
  ) {
    const next = text.slice(0, start - m) + text.slice(start, end) + text.slice(end + m);
    return edit(next, start - m, end - m);
  }
  const selected = text.slice(start, end);
  const next = text.slice(0, start) + marker + selected + marker + text.slice(end);
  return edit(next, start + m, end + m);
}

function lineRange(text: string, start: number, end: number): [number, number] {
  const ls = text.lastIndexOf('\n', start - 1) + 1;
  let le = text.indexOf('\n', end);
  if (le === -1) le = text.length;
  return [ls, le];
}

const HEADING_RE = /^#{1,6}\s+/;

// Heading level applied to every selected line; lines already at that level
// lose the prefix, mixed lines all become that level.
export function toggleHeading(text: string, selStart: number, selEnd: number, level: 1 | 2 | 3): EditResult {
  const [ls, le] = lineRange(text, selStart, selEnd);
  const prefix = `${'#'.repeat(level)} `;
  const lines = text.slice(ls, le).split('\n');
  const allAtLevel = lines.every((line) => line.startsWith(prefix));
  const next = lines
    .map((line) => {
      const bare = line.replace(HEADING_RE, '');
      if (allAtLevel || bare === '') return bare;
      return prefix + bare;
    })
    .join('\n');
  const nextText = text.slice(0, ls) + next + text.slice(le);
  return edit(nextText, ls, ls + next.length);
}

// Bullet, task list, quote: a leading marker on every selected line; when
// every non-empty line already has it, it comes off.
export function togglePrefix(text: string, selStart: number, selEnd: number, prefix: string): EditResult {
  const [ls, le] = lineRange(text, selStart, selEnd);
  const lines = text.slice(ls, le).split('\n');
  const content = lines.filter((line) => line.trim() !== '');
  const allMarked = content.length > 0 && content.every((line) => line.startsWith(prefix));
  const next = lines
    .map((line) => {
      if (allMarked || line.startsWith(prefix)) return allMarked ? line.slice(prefix.length) : line;
      return line.trim() === '' ? line : prefix + line;
    })
    .join('\n');
  const nextText = text.slice(0, ls) + next + text.slice(le);
  return edit(nextText, ls, ls + next.length);
}

// Blocks land on their own lines, surrounded by blank lines so they don't fuse
// with the paragraph around the caret.
export function insertBlock(text: string, selStart: number, selEnd: number, block: string): EditResult {
  const selected = text.slice(selStart, selEnd);
  const body = block.replace('{{sel}}', selected);
  // Whitespace right at the cut points belongs to the blank-line separators,
  // not to the paragraph, or a caret mid-gap leaves stray spaces behind.
  const before = text.slice(0, selStart).replace(/[ \t]+$/, '');
  const after = text.slice(selEnd).replace(/^[ \t]+/, '');
  const lead = before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = after === '' || after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const nextText = before + lead + body + trail + after;
  const caret = before.length + lead.length + body.length;
  return edit(nextText, caret, caret);
}

export const CODE_BLOCK = '```\n{{sel}}\n```';
export const MERMAID_BLOCK = '```mermaid\n{{sel}}flowchart TD\n    A[Start] --> B[End]\n```';
export const TABLE_BLOCK = '| Column 1 | Column 2 |\n| --- | --- |\n| {{sel}} |  |';
export const HORIZONTAL_RULE = '{{sel}}\n---\n';

// A link wraps the selection as its text; with nothing selected the person
// gets placeholders with "title" selected to type over.
export function insertLink(text: string, selStart: number, selEnd: number, image: boolean): EditResult {
  const selected = text.slice(selStart, selEnd);
  const mark = image ? '!' : '';
  if (selected !== '') {
    const snippet = `${mark}[${selected}](url)`;
    const nextText = text.slice(0, selStart) + snippet + text.slice(selEnd);
    const urlStart = selStart + mark.length + 1 + selected.length + 2;
    return edit(nextText, urlStart, urlStart + 3);
  }
  const snippet = `${mark}[title](url)`;
  const nextText = text.slice(0, selStart) + snippet + text.slice(selEnd);
  return edit(nextText, selStart + mark.length + 1, selStart + mark.length + 6);
}
