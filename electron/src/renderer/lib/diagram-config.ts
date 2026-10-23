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

export type SurfaceRule = { kind: 'fixed'; color: string } | { kind: 'theme' };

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
  /** Stable per (theme.key, styles). It leaves out what theme.key covers, so a
   * cache key needs both. */
  key: string;
}

/** The least contrast a theme's text needs on the theme's own background
 * before Emdy puts the diagram on one of its code surfaces instead. */
export const MIN_SURFACE_CONTRAST = 3;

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
  // theme.key covers the palette, its variants and its font.
  const key = JSON.stringify([defaultFont, styles]);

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
      background !== undefined && alpha === 1 ? { kind: 'fixed', color: background } : { kind: 'theme' };
    return { config, fontFamily, surface, ...rootCss, authored, key };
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
  return { config, fontFamily, surface: { kind: 'fixed', color: palette.background }, ...rootCss, authored, key };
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

/** The surface for a diagram in its theme's own colors: the background the
 * theme resolved to, unless the theme's text wouldn't read on it (darkMode on a
 * light theme turns the text light and keeps the surface). Then Emdy's light or
 * dark code surface, whichever suits the text. */
export function resolveThemeSurface(
  resolved: { background?: string; textColor?: string } | undefined,
  variants: { light: ColorScale; dark: ColorScale }
): string {
  const light = flatten(variants.light.bgCode, '#ffffff');
  if (!resolved) return light;
  // Mermaid's config is untyped and an author can set anything, so only colors
  // parseRgba reads are judged: other text counts as unset, and another
  // background is never the surface.
  const text = readsAsColor(resolved.textColor) ? resolved.textColor : '#000';
  const { background } = resolved;
  if (readsAsColor(background) && contrast(text, background) >= MIN_SURFACE_CONTRAST) return background;
  const dark = flatten(variants.dark.bgCode, '#ffffff');
  return contrast(text, dark) > contrast(text, light) ? dark : light;
}

/** Whether parseRgba reads it, so a contrast taken on it means something. */
function readsAsColor(value: unknown): value is string {
  return typeof value === 'string' && parseRgba(value) !== null;
}
