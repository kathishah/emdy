import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Image as ImageIcon } from 'lucide-react';
import { errorMessage, getCachedDiagram, hasSize, renderDiagram, type DiagramResult } from '../lib/mermaid-render';
import { DIAGRAM_FONT_SIZE, type DiagramTheme } from '../lib/mermaid-theme';
import { embedBundledFonts, svgToPng } from '../lib/diagram-image';
import { DIAGRAM_BLOCK_CLASS, DIAGRAM_ERROR_CLASS, DIAGRAM_SOURCE_ATTR } from '../lib/diagram-export';

interface MermaidBlockProps {
  source: string;
  theme: DiagramTheme;
  /** The reading column's width in CSS px at zoom 1, which Mermaid lays a
   * Gantt chart out in. Null until the view has measured it: nothing renders before. */
  columnWidth: number | null;
  /** The line the fence starts on, which palette picks look for. */
  line?: number;
  /** Shown in place of the diagram when the source doesn't render. */
  fallback: React.ReactNode;
}

type Copied = 'source' | 'image' | null;

const COPIED_FEEDBACK_MS = 2000;

export function MermaidBlock({ source, theme, columnWidth, line, fallback }: MermaidBlockProps) {
  // The render for exactly this source, theme and width, if it has been drawn
  // before. Looked up while rendering, so a cached diagram paints on the first
  // frame.
  const current = columnWidth === null ? undefined : getCachedDiagram(source, theme, columnWidth);
  // The last result shown. While a new render is pending (theme change, a
  // resized column, or an edit picked up by live reload) it stays up instead
  // of a placeholder, so the page doesn't collapse and jump under the reader.
  const [latest, setLatest] = useState<DiagramResult | null>(current ?? null);
  if (current && current !== latest) setLatest(current);
  const result = current ?? latest;

  const [copied, setCopied] = useState<Copied>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (columnWidth === null || getCachedDiagram(source, theme, columnWidth)) return;
    let cancelled = false;
    renderDiagram(source, theme, columnWidth).then(
      (next) => {
        if (!cancelled) setLatest(next);
      },
      (err) => {
        if (!cancelled) setLatest({ ok: false, error: errorMessage(err) });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [source, theme, columnWidth]);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  const showCopied = useCallback((what: Copied) => {
    setCopied(what);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(null), COPIED_FEEDBACK_MS);
  }, []);

  const handleCopySource = useCallback(() => {
    navigator.clipboard.writeText(source);
    showCopied('source');
  }, [source, showCopied]);

  const handleCopyImage = useCallback(async () => {
    // Only the current render: a stale one is from the previous theme.
    if (!hasSize(current)) return;
    try {
      const svg = await embedBundledFonts(current.svg);
      const png = await svgToPng(svg, current.width, current.height, {
        scale: 2,
        padding: 16,
        background: current.surface,
      });
      if (await window.electronAPI.writeClipboardImage(png.bytes, png.scale)) showCopied('image');
    } catch (err) {
      console.error('Copying diagram as image failed:', err);
    }
  }, [current, showCopied]);

  // Diagram links (`click A href "…"`) would try to navigate the window, which
  // the app blocks. Open them in the browser, like Markdown links.
  const handleDiagramClick = useCallback((e: React.MouseEvent) => {
    const link = (e.target as Element).closest('a');
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute('href') ?? link.getAttribute('xlink:href');
    if (href) window.electronAPI.openExternal(href);
  }, []);

  if (result && !result.ok) {
    return (
      <div className="mermaid-error-block" data-line={line}>
        {fallback}
        <div className={DIAGRAM_ERROR_CLASS} role="note">
          <div className="mermaid-error-title">Couldn’t render this Mermaid diagram</div>
          <div className="mermaid-error-detail">{result.error}</div>
        </div>
      </div>
    );
  }

  const blockProps = { className: DIAGRAM_BLOCK_CLASS, [DIAGRAM_SOURCE_ATTR]: source, 'aria-busy': !current, 'data-line': line };

  return (
    // A diagram that brings its own styles is drawn on its own surface and in
    // its own font; any other keeps the code-block look from the stylesheet.
    <div {...blockProps} style={result?.authored ? { background: result.surface } : undefined}>
      <div className="code-block-actions">
        <button className="code-block-copy" onClick={handleCopySource} data-tooltip="Copy code" aria-label="Copy code">
          {copied === 'source' ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
        </button>
        <button
          className="code-block-copy"
          onClick={handleCopyImage}
          disabled={!hasSize(current)}
          data-tooltip="Copy as PNG"
          data-tooltip-placement="end"
          aria-label="Copy as PNG"
        >
          {copied === 'image' ? <Check size={14} strokeWidth={1.5} /> : <ImageIcon size={14} strokeWidth={1.5} />}
        </button>
      </div>
      {result ? (
        // Keyed per render so a new diagram swaps in an element, not just
        // innerHTML: the minimap only resyncs when HTML elements are added.
        <div
          key={result.id}
          className="mermaid-diagram"
          // Width in em so the diagram scales with zoom like the text around
          // it. Capped at the column's zoom-1 width, so a diagram fits the
          // window without scrolling at 100% and genuinely grows past it at
          // higher zoom, where the block scrolls horizontally. The font is the
          // one Mermaid measured the labels in.
          style={{
            ...(result.width > 0
              ? { width: `${Math.min(result.width, columnWidth ?? result.width) / DIAGRAM_FONT_SIZE}em` }
              : {}),
            ...(result.authored ? { fontFamily: result.fontFamily } : {}),
          }}
          onClick={handleDiagramClick}
          dangerouslySetInnerHTML={{ __html: result.svg }}
        />
      ) : (
        <div className="mermaid-loading" />
      )}
    </div>
  );
}
