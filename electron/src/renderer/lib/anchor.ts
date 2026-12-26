// Anchor lookup tolerant of slug dialects. Heading ids are GitHub-style
// (slugifyHeading in MarkdownView), but a hand-written or generated TOC can
// use a different dialect — collapsed dashes ("a-b" for "a--b"), encoded
// characters, or its own dedup numbering. Exact ids win first; the fallback
// compares slugs with their dash runs collapsed.

export function normalizeAnchorId(id: string): string {
  return id.toLowerCase().replace(/-+/g, '-').replace(/^-|-$/g, '');
}

export function findAnchorTarget(root: ParentNode, id: string): HTMLElement | null {
  const doc = root instanceof Document ? root : root.ownerDocument ?? document;
  const ids = [id];
  try {
    // A footnote's id is percent-encoded like its link, so the id as written
    // is looked for first, then the decoded form.
    const decoded = decodeURIComponent(id);
    if (decoded !== id) ids.push(decoded);
  } catch {
    // A % that isn't an escape: only the id as written.
  }
  for (const candidate of ids) {
    const el = doc.getElementById(candidate) ?? doc.getElementById(candidate.toLowerCase());
    if (el) return el;
  }
  const want = normalizeAnchorId(ids[ids.length - 1]);
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[id]'))) {
    if (normalizeAnchorId(el.id) === want) return el;
  }
  return null;
}
