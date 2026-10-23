import { parse as parseYaml } from 'yaml';

// Mermaid's Gantt axis picks its dates for the chart's width, and at the
// reading column's width they can run into each other (a month of daily
// YYYY-MM-DD dates). When the author set no interval, mermaid-render.ts
// measures the drawn labels and, if they crowd, draws once more with the
// shortest interval on this ladder whose labels fit.

/** Tick intervals to choose from, in Mermaid's own spelling. */
export const GANTT_TICK_LADDER: readonly string[] = [
  '1hour', '2hour', '3hour', '6hour', '12hour', '1day', '2day',
  '1week', '2week', '1month', '3month', '6month', '12month',
];

/** Where the ladder is climbed from, a drawing at a time, when Mermaid can't
 * give the chart's dates. */
export const FALLBACK_TICK_INTERVAL = '1week';

/** The least space between two axis labels for them to read as apart. */
export const MIN_LABEL_GAP_PX = 4;

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const UNIT_MS: Record<string, number> = { hour: HOUR_MS, day: DAY_MS, week: 7 * DAY_MS, month: 30 * DAY_MS };

// Mermaid's lexer takes `tickInterval` followed by a space at the start of a
// statement, in any case.
const TICK_INTERVAL_LINE = /^[ \t]*tickInterval[ \t]/im;
// Mermaid's directive pattern and init test, as in diagram-directives.ts.
const DIRECTIVE = /%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\r?\n)*))?\s*(?:}%{2})?/gi;
const INIT_TYPE = /(?:init\b)|(?:initialize\b)/;
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/;
const MAX_FRONT_MATTER_CHARS = 100 * 1024;

// The keyword Mermaid's Gantt detector looks for, at the start of the text.
const GANTT_KEYWORD = /gantt\b/y;
const WHITESPACE = /\s/;
// DIRECTIVE, matched only where it's asked to start.
const DIRECTIVE_AT = new RegExp(DIRECTIVE.source, 'iy');

/** Whether Mermaid reads the fence as a Gantt chart: `gantt` first, after the
 * front matter, init blocks and comments, which Mermaid skips the same way.
 * Only a Gantt chart takes its width from the column it's drawn in. */
export function isGanttSource(source: string): boolean {
  let at = FRONT_MATTER.exec(source)?.[0].length ?? 0;
  for (;;) {
    while (at < source.length && WHITESPACE.test(source[at])) at++;
    if (!source.startsWith('%%', at)) break;
    // A directive can run over lines and have text after it on its line.
    DIRECTIVE_AT.lastIndex = at;
    if (source[at + 2] === '{' && DIRECTIVE_AT.test(source)) {
      at = DIRECTIVE_AT.lastIndex;
      continue;
    }
    const lineEnd = source.indexOf('\n', at);
    if (lineEnd === -1) return false;
    at = lineEnd + 1;
  }
  GANTT_KEYWORD.lastIndex = at;
  return GANTT_KEYWORD.test(source);
}

/** Whether the author chose the axis interval, in the diagram text, a kept init
 * block or front matter's config. Mermaid lets any of those beat Emdy's, valid
 * or not, so a chart that has one is left as drawn. */
export function authorSetTickInterval(liftedSource: string): boolean {
  if (TICK_INTERVAL_LINE.test(liftedSource)) return true;
  const front = FRONT_MATTER.exec(liftedSource);
  if (front && front[1].length <= MAX_FRONT_MATTER_CHARS) {
    try {
      if (hasGanttInterval((parseYaml(front[1]) as { config?: unknown } | null)?.config)) return true;
    } catch {
      // Mermaid can't read it either.
    }
  }
  let found = false;
  for (const match of liftedSource.matchAll(DIRECTIVE)) {
    const args = match[4];
    if (!INIT_TYPE.test(match[1] ?? match[2] ?? '') || !args) continue;
    try {
      if (hasGanttInterval(JSON.parse(args.trim().replace(/'/g, '"')))) found = true;
    } catch {
      // One block that doesn't parse makes Mermaid ignore them all.
      return false;
    }
  }
  return found;
}

function hasGanttInterval(config: unknown): boolean {
  if (!config || typeof config !== 'object') return false;
  const gantt = (config as { gantt?: unknown }).gantt;
  return !!gantt && typeof gantt === 'object' && 'tickInterval' in gantt;
}

/** Whether any two labels on one axis come closer than `gap`. */
export function labelsOverlap(spans: ReadonlyArray<{ left: number; right: number }>, gap = MIN_LABEL_GAP_PX): boolean {
  const sorted = [...spans].sort((a, b) => a.left - b.left);
  let right = -Infinity;
  for (const span of sorted) {
    if (span.left < right + gap) return true;
    right = Math.max(right, span.right);
  }
  return false;
}

/** Whether Mermaid drew a Gantt chart, from the root's role. */
export function isGanttSvg(svg: string): boolean {
  const root = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';
  return /\saria-roledescription="gantt"/i.test(root);
}

/** How many labels as wide as the widest, with the gap after each, fit on the axis. */
export function labelsThatFit(axisWidth: number, widestLabel: number, gap = MIN_LABEL_GAP_PX): number {
  return Math.floor(axisWidth / (widestLabel + gap));
}

// A month counts as 30 days and a year (twelve months) as 365.
function intervalMs(interval: string): number {
  const [, count, unit] = /^(\d+)(\w+)$/.exec(interval) ?? [];
  const n = Number(count);
  return unit === 'month' && n % 12 === 0 ? (n / 12) * 365 * DAY_MS : n * UNIT_MS[unit];
}

/** The shortest interval on the ladder that puts at most `fit` ticks on a chart
 * spanning `spanMs`, counting a tick at each end; the longest when none does. */
export function pickTickInterval(spanMs: number, fit: number): string {
  const found = GANTT_TICK_LADDER.find((interval) => Math.floor(spanMs / intervalMs(interval)) + 1 <= fit);
  return found ?? GANTT_TICK_LADDER[GANTT_TICK_LADDER.length - 1];
}

/** The time from the earliest task's start to the latest task's end, from the
 * tasks Mermaid's Gantt parser compiled, or null without any dates. */
export function ganttSpanMs(tasks: unknown): number | null {
  if (!Array.isArray(tasks)) return null;
  let start = Infinity;
  let end = -Infinity;
  for (const task of tasks as Array<{ startTime?: unknown; endTime?: unknown }>) {
    if (task?.startTime instanceof Date) start = Math.min(start, task.startTime.getTime());
    if (task?.endTime instanceof Date) end = Math.max(end, task.endTime.getTime());
  }
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
}
