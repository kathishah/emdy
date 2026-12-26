// Anchor lookup tolerant of slug dialects — and scoped. Heading ids are
// GitHub-style (stamped by rehypeHeadingIds), but a hand-written or
// generated TOC can use a different dialect — collapsed dashes ("a-b" for
// "a--b"), encoded characters, or its own dedup numbering. The minimap
// deep-clones the document, ids included, so lookups must stay inside the
// document root: an unscoped getElementById can land on the hidden clone and
// scroll a copy the user can't see.

// GitHub-style slugs: what markdown-toc and hand-written tables of contents
// link to. Lowercase; letters, marks, numbers, "_" and "-" kept; other
// punctuation dropped; each space becomes its own "-" ("A & B" -> "a--b").
export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\s-]/gu, '')
    .replace(/\s/g, '-');
}

export function normalizeAnchorId(id: string): string {
  return id.toLowerCase().replace(/-+/g, '-').replace(/^-|-$/g, '');
}

export function findAnchorTarget(root: ParentNode, id: string): HTMLElement | null {
  const ids = [id];
  try {
    // A footnote's id is percent-encoded like its link, so the id as written
    // is looked for first, then the decoded form.
    const decoded = decodeURIComponent(id);
    if (decoded !== id) ids.push(decoded);
  } catch {
    // A % that isn't an escape: only the id as written.
  }
  const elements = Array.from(root.querySelectorAll<HTMLElement>('[id]'));
  for (const candidate of ids) {
    const el = elements.find((e) => e.id === candidate) ?? elements.find((e) => e.id === candidate.toLowerCase());
    if (el) return el;
  }
  const want = normalizeAnchorId(ids[ids.length - 1]);
  return elements.find((el) => normalizeAnchorId(el.id) === want) ?? null;
}
