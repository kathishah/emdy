import { describe, it, expect } from 'vitest';
import { themes } from './color-themes';
import { planDiagramRender, resolveThemeSurface } from './diagram-config';
import { liftDiagramStyles } from './diagram-directives';
import { buildDiagramTheme, flatten, SYSTEM_FONT_FAMILY } from './mermaid-theme';

const warmDark = buildDiagramTheme(themes.warm.dark, undefined, { variants: themes.warm });
it('an unstyled diagram gets exactly today\'s config and Emdy\'s surface', () => {
  const plan = planDiagramRender(warmDark, { kind: 'none' });
  expect(plan.config).toEqual({ theme: 'base', look: 'classic', fontFamily: warmDark.fontFamily, themeVariables: warmDark.variables });
  expect(plan).toMatchObject({ fontFamily: warmDark.fontFamily, surface: { kind: 'fixed', color: warmDark.background }, authored: false });
});
it('a font alone keeps Emdy\'s palette and swaps the font everywhere', () => {
  const plan = planDiagramRender(warmDark, { kind: 'partial', fontFamily: 'Arial, sans-serif' });
  expect(plan.config.fontFamily).toBe('Arial, sans-serif');
  expect(plan.config.themeVariables).toMatchObject({ ...warmDark.variables, fontFamily: 'Arial, sans-serif' });
  expect(plan.fontFamily).toBe('Arial, sans-serif');
  expect(plan.authored).toBe(true);
});
it('a white background in dark mode rebuilds the palette from the light variant on white', () => {
  const plan = planDiagramRender(warmDark, { kind: 'partial', background: '#FFFFFF' });
  const light = buildDiagramTheme(themes.warm.light, warmDark.fontFamily, { surface: '#ffffff', variants: themes.warm });
  expect(plan.config.themeVariables).toEqual(light.variables);
  expect(plan.surface).toEqual({ kind: 'fixed', color: '#ffffff' });
});
it('a semi-transparent background is flattened over Emdy\'s surface first', () => {
  const plan = planDiagramRender(warmDark, { kind: 'partial', background: 'rgba(255,255,255,0.5)' });
  expect(plan.surface).toEqual({ kind: 'fixed', color: flatten('rgba(255,255,255,0.5)', warmDark.background) });
});
it('a themed diagram carries only the author\'s variables, Emdy\'s font as fallback, and no look unless authored', () => {
  const plan = planDiagramRender(warmDark, { kind: 'themed', theme: 'dark', themeVariables: { primaryColor: '#123' } });
  expect(plan.config).toEqual({ theme: 'dark', themeVariables: { primaryColor: '#123', fontFamily: warmDark.fontFamily }, fontFamily: warmDark.fontFamily });
  // The author's variables go along for the readability guard.
  expect(plan.surface).toEqual({ kind: 'theme', variables: { primaryColor: '#123' } });
  expect(planDiagramRender(warmDark, { kind: 'themed', look: 'handDrawn' }).config).toMatchObject({ theme: 'base', look: 'handDrawn' });
});
it('export paths use the export font as the no-author default', () => {
  expect(planDiagramRender(warmDark, { kind: 'themed', theme: 'forest' }, SYSTEM_FONT_FAMILY).config.fontFamily).toBe(SYSTEM_FONT_FAMILY);
});
it('never forwards security keys, and carries no key of its own', () => {
  const a = planDiagramRender(warmDark, { kind: 'themed', theme: 'dark' });
  expect(a.config).not.toHaveProperty('securityLevel');
  expect(a).not.toHaveProperty('key');
});
describe('resolveThemeSurface', () => {
  it('uses the theme background when its text reads on it', () => {
    expect(resolveThemeSurface({ background: 'white', textColor: '#333' }, themes.warm)).toBe('white');
  });
  it('falls back to the better Emdy code surface when the text would not read (darkMode on a light base)', () => {
    expect(resolveThemeSurface({ background: '#f4f4f4', textColor: '#eee' }, themes.warm)).toBe(flatten(themes.warm.dark.bgCode, '#ffffff'));
  });
  it('uses the light code surface with nothing resolved', () => {
    expect(resolveThemeSurface(undefined, themes.cool)).toBe(flatten(themes.cool.light.bgCode, '#ffffff'));
  });
});

describe('planDiagramRender at the edges', () => {
  const warmLight = buildDiagramTheme(themes.warm.light, undefined, { variants: themes.warm });

  it('a themeCSS-only diagram keeps Emdy\'s palette and surface and passes the CSS on', () => {
    const themeCSS = '.grid path.domain { stroke: #FFFFFF !important; }';
    const plan = planDiagramRender(warmDark, { kind: 'partial', themeCSS });
    expect(plan.config).toEqual({ theme: 'base', look: 'classic', fontFamily: warmDark.fontFamily, themeVariables: warmDark.variables, themeCSS });
    expect(plan).toMatchObject({ fontFamily: warmDark.fontFamily, surface: { kind: 'fixed', color: warmDark.background }, authored: true });
  });

  it('a background that is no color gives Emdy\'s surface and the variant for it, in either appearance', () => {
    for (const theme of [warmDark, warmLight]) {
      const plan = planDiagramRender(theme, { kind: 'partial', background: 'none' });
      expect(plan.surface).toEqual({ kind: 'fixed', color: theme.background });
      expect(plan.config.themeVariables).toEqual(theme.variables);
    }
  });

  it('a dark background in light mode rebuilds the palette from the dark variant', () => {
    const plan = planDiagramRender(warmLight, { kind: 'partial', background: '#222' });
    const dark = buildDiagramTheme(themes.warm.dark, warmLight.fontFamily, { surface: '#222222', variants: themes.warm });
    expect(plan.config.themeVariables).toEqual(dark.variables);
    expect(plan.surface).toEqual({ kind: 'fixed', color: '#222222' });
  });

  it('an authored size goes into the variables, never the top-level fontSize', () => {
    const plan = planDiagramRender(warmDark, { kind: 'partial', fontFamily: 'Inter', fontSize: '14px', background: '#fff' });
    expect(plan.config.themeVariables).toMatchObject({ fontFamily: 'Inter', fontSize: '14px', background: '#ffffff' });
    expect(plan.config.fontFamily).toBe('Inter');
    expect(plan.config).not.toHaveProperty('fontSize');
    expect(planDiagramRender(warmDark, { kind: 'themed', theme: 'dark', fontSize: '14px' }).config.themeVariables).toMatchObject({ fontSize: '14px' });
  });

  it('a word that is no color never reaches a plan: the lift drops it', () => {
    const { styles } = liftDiagramStyles('%%{init: {"theme": "base", "themeVariables": {"background": "none"}}}%%\ngraph TD; A-->B');
    expect(styles).not.toHaveProperty('background');
    const plan = planDiagramRender(warmDark, styles);
    expect(plan.config.themeVariables).not.toHaveProperty('background');
    expect(plan.surface).toEqual({ kind: 'theme' });
  });

  it('a lifted color reaches the plan in its canonical form', () => {
    const { styles } = liftDiagramStyles('%%{init: {"theme": "default", "themeCSS": "& { background: rgba(255,255,255,0.05) }"}}%%\ngraph TD; A-->B');
    expect(styles.background).toBe('rgba(255, 255, 255, 0.05)');
    const plan = planDiagramRender(warmDark, styles);
    expect(plan.config.themeVariables.background).toBe('#221f1b');
    expect(plan.surface).toEqual({ kind: 'theme' });
  });

  it('a themed background with no alpha counts as unset', () => {
    for (const background of ['transparent', 'rgba(255, 255, 255, 0)']) {
      const plan = planDiagramRender(warmDark, { kind: 'themed', theme: 'default', background });
      expect(plan.config.themeVariables, background).not.toHaveProperty('background');
      expect(plan.surface, background).toEqual({ kind: 'theme' });
    }
  });

  it('a translucent themed background reaches Mermaid flattened, and the guard judges it', () => {
    const plan = planDiagramRender(warmDark, { kind: 'themed', theme: 'default', background: 'rgba(255,255,255,0.05)' });
    expect(plan.config.themeVariables.background).toBe('#221f1b');
    expect(plan.surface).toEqual({ kind: 'theme' });
  });

  it('an opaque themed background is the surface, unguarded', () => {
    const plan = planDiagramRender(warmDark, { kind: 'themed', theme: 'default', background: '#fff' });
    expect(plan.config.themeVariables.background).toBe('#ffffff');
    expect(plan.surface).toEqual({ kind: 'fixed', color: '#ffffff' });
  });

  it('a named or hsl() background is honored like hex', () => {
    const plan = planDiagramRender(warmDark, { kind: 'partial', background: 'white' });
    const light = buildDiagramTheme(themes.warm.light, warmDark.fontFamily, { surface: '#ffffff', variants: themes.warm });
    expect(plan.surface).toEqual({ kind: 'fixed', color: '#ffffff' });
    expect(plan.config.themeVariables).toEqual(light.variables);
    const themed = planDiagramRender(warmDark, { kind: 'themed', theme: 'forest', background: 'hsl(0 0% 100%)' });
    expect(themed.surface).toEqual({ kind: 'fixed', color: '#ffffff' });
  });

  it('carries root CSS for the svg root, and nothing when there is none', () => {
    expect(planDiagramRender(warmDark, { kind: 'partial', rootCss: 'border: 1px solid #000' }).rootCss).toBe('border: 1px solid #000');
    expect(planDiagramRender(warmDark, { kind: 'none' })).not.toHaveProperty('rootCss');
  });

  it('the export font is every no-author default, and an authored font still wins', () => {
    const none = planDiagramRender(warmDark, { kind: 'none' }, SYSTEM_FONT_FAMILY);
    expect(none.fontFamily).toBe(SYSTEM_FONT_FAMILY);
    expect(none.config).toMatchObject({ fontFamily: SYSTEM_FONT_FAMILY, themeVariables: { fontFamily: SYSTEM_FONT_FAMILY } });
    expect(planDiagramRender(warmDark, { kind: 'themed', theme: 'forest', fontFamily: 'Inter' }, SYSTEM_FONT_FAMILY).fontFamily).toBe('Inter');
  });
});

describe('resolveThemeSurface with Mermaid 12.1.0\'s own themes', () => {
  // What getConfig().themeVariables reports after initialize({ theme }).
  const OWN = [
    ['base', '#f4f4f4', '#333'], ['default', 'white', '#333'], ['dark', '#333', '#ccc'], ['forest', 'white', '#000000'],
    ['neutral', '#ffffff', '#000000'], ['neo', '#ffffff', '#333'], ['neo-dark', '#333', '#ccc'],
    ['redux', '#ffffff', '#28253D'], ['redux-dark', '#333', '#ccc'], ['redux-color', '#ffffff', '#28253D'],
    ['redux-dark-color', '#333', '#ccc'],
  ];
  it.each(OWN)('%s keeps its own surface', (_theme, background, textColor) => {
    expect(resolveThemeSurface({ background, textColor }, themes.cool)).toBe(background);
  });

  // With darkMode: true these keep a light surface but turn their text light.
  it.each(['#f4f4f4', '#ffffff'])('darkMode text on %s moves to the dark code surface', (background) => {
    expect(resolveThemeSurface({ background, textColor: '#eee' }, themes.cool)).toBe(flatten(themes.cool.dark.bgCode, '#ffffff'));
  });

  it('reads named colors on either side of the guard', () => {
    expect(resolveThemeSurface({ background: 'white', textColor: '#333' }, themes.cool)).toBe('white');
    expect(resolveThemeSurface({ background: 'white', textColor: 'black' }, themes.cool)).toBe('white');
    expect(resolveThemeSurface({ background: '#f4f4f4', textColor: 'black' }, themes.cool)).toBe('#f4f4f4');
  });

  it('treats text it can\'t read as unset: a number, or a word that is no color', () => {
    const resolved = { background: '#f4f4f4', textColor: 5 } as unknown as { background: string; textColor: string };
    expect(resolveThemeSurface(resolved, themes.cool)).toBe('#f4f4f4');
    expect(resolveThemeSurface({ background: '#f4f4f4', textColor: 'whiet' }, themes.cool)).toBe('#f4f4f4');
  });

  it('never returns a background that is no color, and reads missing text as black', () => {
    expect(resolveThemeSurface({ background: 'none', textColor: '#333' }, themes.warm)).toBe(flatten(themes.warm.light.bgCode, '#ffffff'));
    expect(resolveThemeSurface({ background: 'url(x)', textColor: '#333' }, themes.cool)).toBe(flatten(themes.cool.light.bgCode, '#ffffff'));
    expect(resolveThemeSurface({ background: '#333' }, themes.cool)).toBe(flatten(themes.cool.light.bgCode, '#ffffff'));
  });
});

describe('resolveThemeSurface with the author\'s foreground colors', () => {
  const dark = (variants: typeof themes.warm) => flatten(variants.dark.bgCode, '#ffffff');

  it.each([['warm', themes.warm], ['cool', themes.cool]] as const)('white lines on neutral (R003) move to the dark code surface in %s', (_name, variants) => {
    expect(resolveThemeSurface({ background: '#ffffff', textColor: '#000000' }, variants, { lineColor: '#ffffff' })).toBe(dark(variants));
  });

  it('a white quadrant title on base (R004) moves to the dark code surface', () => {
    expect(resolveThemeSurface({ background: '#f4f4f4', textColor: '#333' }, themes.warm, { quadrantTitleFill: '#ffffff' })).toBe(dark(themes.warm));
  });

  it('judges colors inside a group, and only colors Mermaid draws on the surface', () => {
    expect(resolveThemeSurface({ background: '#ffffff', textColor: '#333' }, themes.cool, { xyChart: { titleColor: '#ffffff' } })).toBe(dark(themes.cool));
    expect(resolveThemeSurface({ background: '#ffffff', textColor: '#333' }, themes.cool, { radar: { axisColor: '#ffffff' } })).toBe(dark(themes.cool));
    expect(resolveThemeSurface({ background: '#ffffff', textColor: '#333' }, themes.cool, { transitionColor: '#ffffff' })).toBe(dark(themes.cool));
    // A group named like an object's own method is no group of Mermaid's.
    expect(resolveThemeSurface({ background: '#ffffff', textColor: '#333' }, themes.cool, { toString: { titleColor: '#ffffff' } })).toBe('#ffffff');
    expect(resolveThemeSurface({ background: '#ffffff', textColor: '#333' }, themes.cool, { primaryColor: '#ffffff', fontSize: '16px' })).toBe('#ffffff');
  });

  it('never judges a background color, so a white edge-label box keeps a light theme on its surface', () => {
    const own = { background: '#ffffff', textColor: '#333' };
    expect(resolveThemeSurface(own, themes.warm, { edgeLabelBackground: '#ffffff', lineColor: '#4472C4' })).toBe('#ffffff');
    expect(resolveThemeSurface({ background: '#f4f4f4', textColor: '#111111' }, themes.warm, { edgeLabelBackground: '#FFFFFF', labelBoxBkgColor: '#ffffff' })).toBe('#f4f4f4');
  });

  it('judges lines at 1.5:1 and text at 3:1', () => {
    // W005: green lines (2.2:1 on base's #f4f4f4) read as lines, so base keeps its surface.
    const base = { background: '#f4f4f4', textColor: '#1b5e20' };
    expect(resolveThemeSurface(base, themes.warm, { primaryTextColor: '#1b5e20', lineColor: '#66bb6a' })).toBe('#f4f4f4');
    expect(resolveThemeSurface(base, themes.warm, { xyChart: { xAxisLineColor: '#66bb6a', yAxisTickColor: '#66bb6a' } })).toBe('#f4f4f4');
    // The same green as text is too faint.
    expect(resolveThemeSurface(base, themes.warm, { pieTitleTextColor: '#66bb6a' })).not.toBe('#f4f4f4');
  });

  it('never judges text drawn on the author\'s own fills', () => {
    // Dark nodes with white text on default's white page: its lines and text stay #333.
    expect(resolveThemeSurface({ background: 'white', textColor: '#333' }, themes.warm, { primaryColor: '#1f2937', primaryTextColor: '#fff' })).toBe('white');
    expect(resolveThemeSurface({ background: '#333', textColor: '#ccc' }, themes.warm, { primaryColor: '#eee', primaryTextColor: '#000', nodeTextColor: '#000' })).toBe('#333');
    expect(resolveThemeSurface({ background: 'white', textColor: '#333' }, themes.warm, { actorTextColor: '#fff', taskTextColor: '#fff', quadrantPointTextFill: '#fff' })).toBe('white');
  });

  it('counts an author\'s textColor once', () => {
    // Every surface fails one color; twice-counted text would hand it to the light one, where the white line is lost.
    const resolved = { background: '#333', textColor: '#555555' };
    expect(resolveThemeSurface(resolved, themes.warm, { textColor: '#555555', lineColor: '#ffffff' })).toBe(dark(themes.warm));
  });

  it('a dark theme keeps its surface with light lines, and forest with its own colors', () => {
    expect(resolveThemeSurface({ background: '#333', textColor: '#ccc' }, themes.warm, { lineColor: '#ffffff' })).toBe('#333');
    expect(resolveThemeSurface({ background: 'white', textColor: '#000000' }, themes.warm, {})).toBe('white');
  });

  it('darkMode text on a light theme still moves to the dark code surface', () => {
    expect(resolveThemeSurface({ background: '#f4f4f4', textColor: '#eee' }, themes.warm, { primaryColor: '#123' })).toBe(dark(themes.warm));
  });

  it('weighs the author\'s colors before Mermaid\'s text', () => {
    // On the light code surface only the author's line fails; on the dark one
    // only Mermaid's black text does. The author's choice wins.
    expect(resolveThemeSurface({ background: '#ffffff', textColor: '#000000' }, themes.neutral, { lineColor: '#ffffff' })).toBe(dark(themes.neutral));
  });

  it('an explicit opaque background is the surface, whatever the author\'s colors', () => {
    const plan = planDiagramRender(warmDark, { kind: 'themed', theme: 'neutral', background: '#ffffff', themeVariables: { lineColor: '#ffffff' } });
    expect(plan.surface).toEqual({ kind: 'fixed', color: '#ffffff' });
  });
});
