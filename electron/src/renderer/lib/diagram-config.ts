// Turns Emdy's palette and the styles a fence brings (diagram-directives.ts)
// into what one render needs: the config for mermaid.initialize, the font the
// labels are measured and shown in, and the surface behind the diagram.
//
// A fence with no styles gets exactly the config Emdy has always used. A font,
// a size, a background or CSS of its own leaves Emdy's palette coloring the
// diagram, rebuilt over the author's background when there is one. A theme, a
// look or color variables hand the colors to the author and Mermaid's own
// theme math, on the theme's own background unless the author's is opaque.

import type { MermaidConfig } from 'mermaid';
import { parseRgba } from './color';
import type { ColorScale } from './color-themes';
import type { DiagramStyles } from './diagram-directives';
import {
  buildDiagramTheme,
  contrast,
  DARK_SURFACE_LUMINANCE,
  flatten,
  luminance,
  type DiagramTheme,
  type ThemeVariableValue,
} from './mermaid-theme';

export type SurfaceRule =
  | { kind: 'fixed'; color: string }
  /** The author's theme variables come along for the readability guard. */
  | { kind: 'theme'; variables?: AuthorVariables };

type AuthorVariables = NonNullable<DiagramStyles['themeVariables']>;

export interface DiagramRenderPlan {
  /** Everything for initialize except startOnLoad, securityLevel and
   * suppressErrorRendering, which the renderer adds. */
  config: MermaidConfig;
  /** What goes on the measuring container and the block. */
  fontFamily: string;
  /** `theme` means: read the resolved theme background after initialize. */
  surface: SurfaceRule;
  /** Declarations for the root <svg>'s style attribute. */
  rootCss?: string;
  /** Whether the fence brought styles of its own. */
  authored: boolean;
}

/** The least contrast a theme's text, and each text or title color the author
 * set, needs on the theme's own background before Emdy looks at its code
 * surfaces too. */
export const MIN_SURFACE_CONTRAST = 3;
/** The same for an author's line and graphic colors, which read as lines at
 * far less contrast than text needs. */
export const MIN_LINE_CONTRAST = 1.5;

export function planDiagramRender(theme: DiagramTheme, styles: DiagramStyles, exportFont?: string): DiagramRenderPlan {
  // The export paths draw in a system font wherever the author named none.
  const defaultFont = exportFont ?? theme.fontFamily;
  const fontFamily = styles.fontFamily ?? defaultFont;
  // An authored background (diagram-directives only lifts colors parseRgba
  // reads) is flattened over Emdy's surface, so the block always gets an
  // opaque color and Mermaid's color math never a translucent one.
  const background = styles.background === undefined ? undefined : flatten(styles.background, theme.background);
  const alpha = styles.background === undefined ? 0 : (parseRgba(styles.background)?.a ?? 0);
  const rootCss = styles.rootCss ? { rootCss: styles.rootCss } : {};
  const authored = styles.kind !== 'none';

  if (styles.kind === 'themed') {
    // A background with no alpha counts as unset. A translucent one reaches
    // Mermaid, but Emdy's surface shows through it, which the author didn't
    // choose, so the readability guard still judges the surface. Only an
    // opaque one is the surface outright.
    const authoredBackground = background !== undefined && alpha > 0 ? { background } : {};
    const config: MermaidConfig = {
      // diagram-directives only lifts the themes and looks Mermaid knows.
      theme: (styles.theme ?? 'base') as MermaidConfig['theme'],
      themeVariables: {
        ...styles.themeVariables,
        fontFamily,
        ...(styles.fontSize ? { fontSize: styles.fontSize } : {}),
        ...authoredBackground,
      },
      fontFamily,
    };
    // Without a look Mermaid picks its own for the diagram type, as it would anywhere else.
    if (styles.look) config.look = styles.look as MermaidConfig['look'];
    if (styles.themeCSS) config.themeCSS = styles.themeCSS;
    const surface: SurfaceRule =
      background !== undefined && alpha === 1
        ? { kind: 'fixed', color: background }
        : { kind: 'theme', ...(styles.themeVariables ? { variables: styles.themeVariables } : {}) };
    return { config, fontFamily, surface, ...rootCss, authored };
  }

  // Emdy's palette. Over an authored background it is rebuilt from the variant
  // that suits that surface, so a white chart in dark mode gets the light one.
  const palette =
    background === undefined
      ? theme
      : buildDiagramTheme(
          luminance(background) < DARK_SURFACE_LUMINANCE ? theme.variants.dark : theme.variants.light,
          fontFamily,
          { surface: background, variants: theme.variants }
        );
  const config: MermaidConfig = {
    theme: 'base',
    look: 'classic',
    fontFamily,
    themeVariables: withFont(palette.variables, fontFamily, styles.fontSize),
  };
  if (styles.themeCSS) config.themeCSS = styles.themeCSS;
  return { config, fontFamily, surface: { kind: 'fixed', color: palette.background }, ...rootCss, authored };
}

/** The palette in the diagram's font and, when authored, its size. Unchanged,
 * it is the same object, so an unstyled diagram's config is exactly today's. */
function withFont(
  variables: Record<string, ThemeVariableValue>,
  fontFamily: string,
  fontSize: string | undefined
): Record<string, ThemeVariableValue> {
  if (variables.fontFamily === fontFamily && !fontSize) return variables;
  return { ...variables, fontFamily, ...(fontSize ? { fontSize } : {}) };
}

// The theme variables that color something Mermaid draws on the diagram's own
// surface: text, lines, arrows and axes, not text inside a node, slice or box
// the author filled. xyChart and radar keep theirs in a group.
const SURFACE_FOREGROUNDS = new Set([
  'textColor', 'lineColor', 'titleColor', 'arrowheadColor', 'defaultLinkColor', 'signalColor', 'signalTextColor',
  'loopTextColor', 'transitionColor', 'transitionLabelColor', 'relationColor', 'specialStateColor', 'todayLineColor',
  'taskTextOutsideColor', 'gridColor', 'pieTitleTextColor', 'pieLegendTextColor', 'quadrantTitleFill',
  'quadrantXAxisTextFill', 'quadrantYAxisTextFill',
]);
// Those that color lines and graphics rather than text, judged at MIN_LINE_CONTRAST.
const LINE_FOREGROUNDS = new Set([
  'lineColor', 'arrowheadColor', 'defaultLinkColor', 'signalColor', 'transitionColor', 'relationColor',
  'specialStateColor', 'todayLineColor', 'gridColor',
  'xyChart.xAxisLineColor', 'xyChart.yAxisLineColor', 'xyChart.xAxisTickColor', 'xyChart.yAxisTickColor',
  'radar.axisColor',
]);
const GROUP_FOREGROUNDS = new Map<string, ReadonlySet<string>>([
  ['xyChart', new Set([
    'titleColor', 'legendTextColor', 'xAxisTitleColor', 'yAxisTitleColor', 'xAxisLabelColor', 'yAxisLabelColor',
    'xAxisLineColor', 'yAxisLineColor', 'xAxisTickColor', 'yAxisTickColor',
  ])],
  ['radar', new Set(['axisColor'])],
]);

/** The surface for a diagram in its theme's own colors: the background the
 * theme resolved to, while its text and every color the author set for
 * something drawn on the surface read on it (text at MIN_SURFACE_CONTRAST,
 * lines at MIN_LINE_CONTRAST). Otherwise the theme's surface or Emdy's light
 * or dark code surface, whichever leaves the fewest of the author's colors
 * unreadable, then the fewest of all, then reads best (darkMode on a light
 * theme turns the text light and keeps the surface; a white line meant for a
 * dark page wants the dark one). */
export function resolveThemeSurface(
  resolved: { background?: string; textColor?: string } | undefined,
  variants: { light: ColorScale; dark: ColorScale },
  authorVariables?: AuthorVariables
): string {
  const light = flatten(variants.light.bgCode, '#ffffff');
  if (!resolved) return light;
  // Mermaid's config is untyped and an author can set anything, so only colors
  // parseRgba reads are judged: other text counts as unset, and another
  // background is never the surface.
  const text = readsAsColor(resolved.textColor) ? resolved.textColor : '#000';
  const authored = authorForegrounds(authorVariables);
  // An author's textColor is what Mermaid resolved, so it's counted once.
  const all = [{ key: 'textColor', color: text }, ...authored.filter(({ key }) => key !== 'textColor')];
  const judge = (surface: string) => {
    const fails = ({ key, color }: { key: string; color: string }) =>
      contrast(color, surface) < (LINE_FOREGROUNDS.has(key) ? MIN_LINE_CONTRAST : MIN_SURFACE_CONTRAST);
    return {
      surface,
      authorFails: authored.filter(fails).length,
      fails: all.filter(fails).length,
      least: Math.min(...all.map(({ color }) => contrast(color, surface))),
    };
  };
  const own = readsAsColor(resolved.background) ? judge(resolved.background) : undefined;
  if (own && own.fails === 0) return own.surface;
  const candidates = [own, judge(light), judge(flatten(variants.dark.bgCode, '#ffffff'))].filter((c) => c !== undefined);
  return candidates.reduce((best, c) =>
    c.authorFails < best.authorFails ||
    (c.authorFails === best.authorFails && (c.fails < best.fails || (c.fails === best.fails && c.least > best.least)))
      ? c
      : best
  ).surface;
}

/** The colors the author set for things drawn on the surface, groups included. */
function authorForegrounds(variables: AuthorVariables | undefined): Array<{ key: string; color: string }> {
  const colors: Array<{ key: string; color: string }> = [];
  for (const [key, value] of Object.entries(variables ?? {})) {
    if (typeof value === 'object') {
      const keys = GROUP_FOREGROUNDS.get(key);
      for (const [inner, color] of Object.entries(value)) {
        if (keys?.has(inner) && readsAsColor(color)) colors.push({ key: `${key}.${inner}`, color });
      }
    } else if (SURFACE_FOREGROUNDS.has(key) && readsAsColor(value)) {
      colors.push({ key, color: value });
    }
  }
  return colors;
}

/** Whether parseRgba reads it, so a contrast taken on it means something. */
function readsAsColor(value: unknown): value is string {
  return typeof value === 'string' && parseRgba(value) !== null;
}
