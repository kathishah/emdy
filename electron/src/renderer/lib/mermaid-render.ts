// Renders Mermaid source to SVG markup.
//
// - Mermaid is large (several MB across its chunks), so it is imported on
//   first use: documents without diagrams never load it.
// - Mermaid's config is global, so each initialize() + render() pair runs in a
//   queue; otherwise a render could pick up another diagram's theme.
// - A Gantt whose axis dates crowd each other is drawn again with a tick
//   interval whose labels fit (gantt-ticks.ts), or, when the author chose the
//   interval, wider, to be scaled down to the column; only the last drawing is kept.
// - Only a Gantt chart takes its width from the column, so only a Gantt is
//   drawn at the measured width; everything else is drawn at the default
//   column's, and a zoom step or a resize doesn't redraw it.
// - Results are cached by (theme, export font, width, source). Rendering is
//   async, and without the cache every live reload or theme flip back would
//   redraw every diagram, changing the page height under the reader's scroll
//   position.

import { planDiagramRender, resolveThemeSurface } from './diagram-config';
import { liftDiagramStyles } from './diagram-directives';
import {
  authorSetTickInterval,
  type AxisLabels,
  FALLBACK_TICK_INTERVAL,
  GANTT_TICK_LADDER,
  ganttSpanMs,
  isGanttSource,
  isGanttSvg,
  labelsOverlap,
  labelsThatFit,
  pickTickInterval,
  widthForLabels,
} from './gantt-ticks';
import { DIAGRAM_FONT_FAMILY, type DiagramTheme } from './mermaid-theme';
import { CONTENT_WIDTHS } from './types';

export type DiagramResult =
  | {
      ok: true;
      id: string;
      svg: string;
      width: number;
      height: number;
      /** The opaque color the diagram is drawn on. */
      surface: string;
      /** The font its labels were measured in. */
      fontFamily: string;
      /** Whether the fence brought styles of its own. */
      authored: boolean;
    }
  | { ok: false; error: string };

export type RenderedDiagram = Extract<DiagramResult, { ok: true }>;

type Mermaid = typeof import('mermaid').default;

// Enough for a diagram-heavy document in a couple of themes plus its print
// renders, so flipping back to a theme repaints from cache.
const MAX_CACHED = 160;
const cache = new Map<string, DiagramResult>();
const inflight = new Map<string, Promise<DiagramResult>>();
let queue: Promise<unknown> = Promise.resolve();
let renderCount = 0;
let loader: Promise<Mermaid> | null = null;

function loadMermaid(): Promise<Mermaid> {
  if (!loader) {
    loader = import('mermaid').then((m) => m.default);
    // A failed chunk load shouldn't poison every later attempt.
    loader.catch(() => {
      loader = null;
    });
  }
  return loader;
}

// The source settles the styles a fence brings, so the key needn't hold them,
// and a lookup (MermaidBlock makes one on every render) lifts and plans nothing.
function cacheKey(source: string, theme: DiagramTheme, columnWidth: number, exportFont?: string): string {
  return `${theme.key}\u0000${exportFont ?? ''}\u0000${columnWidth}\u0000${source}`;
}

/** The width a diagram is drawn at: the column's for a Gantt chart, else a
 * constant, since no other diagram reads it. */
function drawingWidth(source: string, columnWidth: number): number {
  return isGanttSource(source) ? columnWidth : CONTENT_WIDTHS.default;
}

function remember(key: string, result: DiagramResult): void {
  cache.delete(key);
  cache.set(key, result);
  while (cache.size > MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function lookup(key: string): DiagramResult | undefined {
  const hit = cache.get(key);
  if (hit) remember(key, hit);
  return hit;
}

/** Synchronous cache lookup, so a remounted block can paint its diagram on the
 * first frame instead of flashing a placeholder. */
export function getCachedDiagram(
  source: string,
  theme: DiagramTheme,
  columnWidth: number,
  exportFont?: string
): DiagramResult | undefined {
  return lookup(cacheKey(source, theme, drawingWidth(source, columnWidth), exportFont));
}

/** `columnWidth` is the reading column's width in CSS px, which a Gantt chart
 * takes as its own; other diagrams ignore it. `exportFont` replaces the theme's font for a diagram that
 * names none, for renders that leave the app. */
export function renderDiagram(
  source: string,
  theme: DiagramTheme,
  columnWidth: number,
  exportFont?: string
): Promise<DiagramResult> {
  const width = drawingWidth(source, columnWidth);
  const key = cacheKey(source, theme, width, exportFont);
  const hit = lookup(key);
  if (hit) return Promise.resolve(hit);
  const pending = inflight.get(key);
  if (pending) return pending;

  const task = queue
    .then(() => renderNow(source, theme, width, exportFont))
    .then((result) => {
      remember(key, result);
      return result;
    })
    .finally(() => inflight.delete(key));
  queue = task.catch(() => undefined);
  inflight.set(key, task);
  return task;
}

async function fontsReady(fontFamily: string): Promise<void> {
  // Mermaid sizes boxes from measured text; measuring before the bundled font
  // loads leaves labels clipped once it arrives.
  if (fontFamily !== DIAGRAM_FONT_FAMILY || typeof document === 'undefined' || !document.fonts) return;
  try {
    await Promise.all(
      ['16px "IBM Plex Sans"', 'bold 16px "IBM Plex Sans"', 'italic 16px "IBM Plex Sans"'].map((font) =>
        document.fonts.load(font)
      )
    );
  } catch {
    // Render with whatever is available rather than not at all.
  }
}

/** Natural size of a rendered diagram, from its viewBox. Without one (Mermaid's
 * `info` diagram) it falls back to numeric size attributes, then the inline
 * max-width; a dimension that can't be found is 0. */
export function measureSvg(svg: string): { width: number; height: number } {
  const root = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';
  const viewBox = /\sviewBox="([^"]+)"/i.exec(root)?.[1];
  if (viewBox) {
    const [, , w, h] = viewBox.trim().split(/[\s,]+/).map(Number);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  const attr = (name: string) => Number(new RegExp(`\\s${name}="([\\d.]+)"`, 'i').exec(root)?.[1]) || 0;
  const maxWidth = Number(/max-width:\s*([\d.]+)px/i.exec(root)?.[1]) || 0;
  return { width: attr('width') || maxWidth, height: attr('height') };
}

/** A successful render with a usable size: what an image can be made from. */
export function hasSize(result: DiagramResult | null | undefined): result is RenderedDiagram {
  return !!result && result.ok && result.width > 0 && result.height > 0;
}

/** Mermaid's classic look hard-codes white fills on ER "zero" cardinality
 * markers, which shows up as solid dots on dark themes. They're meant to read
 * as hollow, so give them the surface the diagram is drawn on. */
export function fillMarkersWith(svg: string, surface: string): string {
  return svg.replace(/<marker\b[\s\S]*?<\/marker>/gi, (marker) => marker.replace(/fill="white"/gi, `fill="${surface}"`));
}

/** Adds the author's declarations for the SVG root (themeCSS's bare ones and
 * `& { … }` bodies) to the root's style attribute, after Mermaid's inline
 * max-width. They're escaped, so the page reads exactly what the lift kept: a
 * quote can't end the attribute, nor a character reference turn into a `;` and
 * bring in another property. */
export function applyRootCss(svg: string, css: string | undefined): string {
  if (!css) return svg;
  const declarations = css.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return svg.replace(/<svg\b[^>]*>/i, (root) => {
    const style = /\sstyle="([^"]*)"/i.exec(root);
    if (!style) return `${root.slice(0, 4)} style="${declarations}"${root.slice(4)}`;
    const own = style[1].trimEnd();
    const merged = own ? `${own}${own.endsWith(';') ? '' : ';'} ${declarations}` : declarations;
    return `${root.slice(0, style.index)} style="${merged}"${root.slice(style.index + style[0].length)}`;
  });
}

export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.trim() || 'Unknown error';
}

/** The offscreen element Mermaid draws in. It is as wide as the diagram is
 * drawn (a Gantt chart takes its parent's width), and has the diagram's font and
 * the text settings .mermaid-diagram shows it with, so labels are measured as
 * they'll appear. */
function renderContainer(columnWidth: number, fontFamily: string): HTMLDivElement {
  const container = document.createElement('div');
  container.style.cssText =
    'position: absolute; left: -99999px; top: 0; visibility: hidden; line-height: 1.5; white-space: normal';
  container.style.width = `${columnWidth}px`;
  container.style.fontFamily = fontFamily;
  return container;
}

/** Puts the drawing in the container and measures each axis (a Gantt can have
 * one above as well as below), returning those whose labels run into each other. */
function crowdedAxes(container: HTMLElement, svg: string): AxisLabels[] {
  container.innerHTML = svg;
  try {
    const crowded: AxisLabels[] = [];
    for (const axis of Array.from(container.querySelectorAll('.grid'))) {
      const spans = Array.from(axis.querySelectorAll('.tick text'), (label) => label.getBoundingClientRect())
        // An empty label takes no room.
        .filter((box) => box.right > box.left);
      if (!labelsOverlap(spans)) continue;
      // The axis line runs the chart's whole time range; the labels' own
      // extent stands in for it if there's none.
      const line = axis.querySelector('.domain')?.getBoundingClientRect();
      const width =
        line && line.right > line.left
          ? line.right - line.left
          : Math.max(...spans.map((box) => box.right)) - Math.min(...spans.map((box) => box.left));
      crowded.push({ width, spans });
    }
    return crowded;
  } finally {
    container.replaceChildren();
  }
}

/** How many labels fit on the most crowded axis, or null when none is crowded. */
function crowdedAxisFit(container: HTMLElement, svg: string): number | null {
  const crowded = crowdedAxes(container, svg);
  if (!crowded.length) return null;
  return Math.min(
    ...crowded.map(({ width, spans }) => labelsThatFit(width, Math.max(...spans.map((box) => box.right - box.left))))
  );
}

/** The chart's time range, from Mermaid's own parse of it (no drawing). */
async function ganttSpan(mermaid: Mermaid, source: string): Promise<number | null> {
  try {
    const diagram = await mermaid.mermaidAPI.getDiagramFromText(source);
    return ganttSpanMs((diagram.db as { getTasks?: () => unknown }).getTasks?.());
  } catch {
    return null;
  }
}

async function renderNow(
  source: string,
  theme: DiagramTheme,
  columnWidth: number,
  exportFont: string | undefined
): Promise<DiagramResult> {
  const mermaid = await loadMermaid();
  const lifted = liftDiagramStyles(source);
  const plan = planDiagramRender(theme, lifted.styles, exportFont);
  await fontsReady(plan.fontFamily);
  const id = `emdy-mermaid-${++renderCount}`;
  const container = renderContainer(columnWidth, plan.fontFamily);
  try {
    // Mermaid's color math throws on some authored theme values; inside the
    // try, that shows as the diagram's error, as a parse error does.
    const config = {
      ...plan.config,
      // After the plan, so nothing in it can replace them.
      startOnLoad: false,
      // Emdy opens arbitrary files: no click handlers, sanitized labels.
      // Mermaid also refuses to let a diagram's own directives loosen this.
      securityLevel: 'strict' as const,
      suppressErrorRendering: true,
    };
    mermaid.initialize(config);
    const surface =
      plan.surface.kind === 'theme'
        ? resolveThemeSurface(mermaid.mermaidAPI.getConfig().themeVariables, theme.variants, plan.surface.variables)
        : plan.surface.color;
    document.body.appendChild(container);
    const draw = async () =>
      fillMarkersWith(applyRootCss((await mermaid.render(id, lifted.source, container)).svg, plan.rootCss), surface);
    let svg = await draw();
    // Mermaid's Gantt axis can crowd its dates at the column's width. An
    // author's interval stays: the chart is drawn once more, wide enough for
    // its labels, and the block scales it down to the column. Otherwise it is
    // drawn again with an interval whose labels fit.
    if (isGanttSvg(svg) && authorSetTickInterval(lifted.source)) {
      const crowded = crowdedAxes(container, svg);
      if (crowded.length) {
        container.style.width = `${widthForLabels(columnWidth, crowded)}px`;
        svg = await draw();
      }
    } else if (isGanttSvg(svg)) {
      const fit = crowdedAxisFit(container, svg);
      if (fit !== null) {
        const span = await ganttSpan(mermaid, lifted.source);
        const first = span === null ? FALLBACK_TICK_INTERVAL : pickTickInterval(span, fit);
        // Day ticks restart on each month's 1st (d3's timeDay.every), so an
        // interval that fits on average can still put the 31st beside the
        // 1st: climb on, a drawing at a time, until the labels are apart.
        for (const tickInterval of GANTT_TICK_LADDER.slice(GANTT_TICK_LADDER.indexOf(first))) {
          mermaid.initialize({ ...config, gantt: { ...plan.config.gantt, tickInterval } });
          svg = await draw();
          if (crowdedAxisFit(container, svg) === null) break;
        }
      }
    }
    return { ok: true, id, svg, ...measureSvg(svg), surface, fontFamily: plan.fontFamily, authored: plan.authored };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  } finally {
    // Mermaid draws in a scratch element inside the container; make sure both
    // are gone even on error paths.
    container.remove();
    document.getElementById(`d${id}`)?.remove();
  }
}

/** Test hook: forget cached renders and the loaded module. */
export function resetMermaidForTests(): void {
  cache.clear();
  inflight.clear();
  queue = Promise.resolve();
  loader = null;
}
