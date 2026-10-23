import { describe, it, expect, vi, beforeEach } from 'vitest';
import { themes } from './color-themes';
import { buildDiagramTheme, SYSTEM_FONT_FAMILY } from './mermaid-theme';
import {
  applyRootCss,
  fillMarkersWith,
  getCachedDiagram,
  measureSvg,
  renderDiagram,
  resetMermaidForTests,
} from './mermaid-render';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
  mermaidAPI: { getConfig: vi.fn(() => ({ themeVariables: {} })) },
}));
vi.mock('mermaid', () => ({ default: mermaid }));

const light = buildDiagramTheme(themes.warm.light);
const dark = buildDiagramTheme(themes.warm.dark);

const svg = (width = 120, height = 80) =>
  `<svg id="d" width="100%" xmlns="http://www.w3.org/2000/svg" style="max-width: ${width}px;" viewBox="0 0 ${width} ${height}"><g></g></svg>`;

/** The root <svg> as the page parses it. */
const parseRoot = (markup: string) => new DOMParser().parseFromString(markup, 'text/html').querySelector('svg') as SVGSVGElement;

beforeEach(() => {
  resetMermaidForTests();
  mermaid.initialize.mockReset();
  mermaid.render.mockReset();
  mermaid.render.mockImplementation(async () => ({ svg: svg() }));
  // Back to the empty resolved theme it was created with.
  mermaid.mermaidAPI.getConfig.mockReset();
});

describe('renderDiagram', () => {
  it('reports the natural size, the surface and the font', async () => {
    const result = await renderDiagram('graph TD; A-->B', light, 680);

    expect(result).toEqual({
      ok: true,
      id: expect.stringMatching(/^emdy-mermaid-\d+$/),
      svg: svg(),
      width: 120,
      height: 80,
      surface: light.background,
      fontFamily: light.fontFamily,
      authored: false,
    });
  });

  it('caches by source and theme', async () => {
    await renderDiagram('graph TD; A-->B', light, 680);
    await renderDiagram('graph TD; A-->B', light, 680);
    expect(mermaid.render).toHaveBeenCalledTimes(1);
    expect(getCachedDiagram('graph TD; A-->B', light, 680)).toMatchObject({ ok: true });

    expect(getCachedDiagram('graph TD; A-->B', dark, 680)).toBeUndefined();
    await renderDiagram('graph TD; A-->B', dark, 680);
    expect(mermaid.render).toHaveBeenCalledTimes(2);
  });

  it('shares one render between concurrent requests for the same diagram', async () => {
    const [a, b] = await Promise.all([renderDiagram('pie', light, 680), renderDiagram('pie', light, 680)]);
    expect(a).toBe(b);
    expect(mermaid.render).toHaveBeenCalledTimes(1);
  });

  it('never lets one diagram render with another diagram\'s theme', async () => {
    const calls: string[] = [];
    mermaid.initialize.mockImplementation((config: { themeVariables: { darkMode: boolean } }) => {
      calls.push(`init dark=${config.themeVariables.darkMode}`);
    });
    mermaid.render.mockImplementation(async () => {
      calls.push('render start');
      await new Promise((resolve) => setTimeout(resolve, 5));
      calls.push('render end');
      return { svg: svg() };
    });

    await Promise.all([renderDiagram('a', light, 680), renderDiagram('b', dark, 680)]);

    expect(calls).toEqual([
      'init dark=false', 'render start', 'render end',
      'init dark=true', 'render start', 'render end',
    ]);
  });

  it('turns a parse error into a cached error result', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error on line 1'));
    expect(await renderDiagram('nonsense', light, 680)).toEqual({ ok: false, error: 'Parse error on line 1' });
    await renderDiagram('nonsense', light, 680);
    expect(mermaid.render).toHaveBeenCalledTimes(1);
  });

  it('removes a scratch element Mermaid leaves behind on error', async () => {
    mermaid.render.mockImplementation(async (id: string) => {
      const scratch = document.createElement('div');
      scratch.id = `d${id}`;
      document.body.appendChild(scratch);
      throw new Error('boom');
    });
    await renderDiagram('broken', light, 680);
    expect(document.querySelector('[id^="demdy-mermaid-"]')).toBeNull();
  });

  it('gives hard-coded white marker fills the diagram background', async () => {
    mermaid.render.mockResolvedValue({
      svg: '<svg viewBox="0 0 10 10"><marker id="m"><circle fill="white"></circle></marker><rect fill="white"></rect></svg>',
    });
    const result = await renderDiagram('erDiagram', dark, 680);
    expect(result.ok && result.svg).toContain(`<circle fill="${dark.background}">`);
    expect(result.ok && result.svg).toContain('<rect fill="white">');
  });

  it('an unstyled diagram initializes exactly as before, renders in a 680px container and reports Emdy\'s surface', async () => {
    mermaid.render.mockImplementation(async (_id: string, _src: string, container: HTMLElement) => {
      expect(container.isConnected).toBe(true);
      expect(container.style.width).toBe('680px');
      expect(container.style.fontFamily).toBe(light.fontFamily);
      return { svg: svg() };
    });
    const result = await renderDiagram('graph TD; A-->B', light, 680);
    expect(mermaid.initialize).toHaveBeenCalledWith({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: 'base', look: 'classic', fontFamily: light.fontFamily, themeVariables: light.variables });
    expect(result).toMatchObject({ ok: true, surface: light.background, fontFamily: light.fontFamily, authored: false });
    expect(document.querySelectorAll('body > div').length).toBe(0);
  });
  it('the container is removed when Mermaid throws', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error'));
    await renderDiagram('bad', light, 680);
    expect(document.body.children.length).toBe(0);
  });
  it('caches per column width', async () => {
    await renderDiagram('gantt\n dateFormat YYYY-MM-DD', light, 680);
    await renderDiagram('gantt\n dateFormat YYYY-MM-DD', light, 520);
    expect(mermaid.render).toHaveBeenCalledTimes(2);
    expect(getCachedDiagram('gantt\n dateFormat YYYY-MM-DD', light, 520)).toBeDefined();
  });
  it('a different export font is a different entry', async () => {
    await renderDiagram('pie', light, 680);
    await renderDiagram('pie', light, 680, SYSTEM_FONT_FAMILY);
    expect(mermaid.render).toHaveBeenCalledTimes(2);
    expect(getCachedDiagram('pie', light, 680)).not.toBe(getCachedDiagram('pie', light, 680, SYSTEM_FONT_FAMILY));
  });
  it('passes the lifted source and the author\'s theme to Mermaid and reads the theme surface back', async () => {
    mermaid.mermaidAPI.getConfig.mockReturnValue({ themeVariables: { background: 'white', textColor: '#333' } });
    const src = '%%{init: {"theme": "forest"}}%%\ngraph TD; A-->B';
    const result = await renderDiagram(src, light, 680);
    expect(mermaid.render).toHaveBeenCalledWith(expect.any(String), 'graph TD; A-->B', expect.any(HTMLElement));
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ theme: 'forest' }));
    expect(result).toMatchObject({ ok: true, surface: 'white', authored: true });
  });
  it('applies root CSS to the svg root and keeps Mermaid\'s inline max-width', async () => {
    const result = await renderDiagram('%%{init: {"themeCSS": "& { background-color: #fff }"}}%%\ngraph TD; A-->B', light, 680);
    expect(result).toMatchObject({ ok: true, surface: '#ffffff' });
    expect((result as { svg: string }).svg).toMatch(/<svg[^>]*style="max-width: 120px; background-color: #fff;?"/);
  });
  it('fills ER markers with the resolved surface', async () => {
    mermaid.render.mockResolvedValue({ svg: svg().replace('<g></g>', '<marker id="m"><path fill="white"/></marker>') });
    const result = await renderDiagram('%%{init: {"themeVariables": {"background": "#222"}}}%%\nerDiagram', light, 680);
    expect((result as { svg: string }).svg).toContain('fill="#222222"');
  });

  it('puts root CSS with a quoted font name on the root as written', async () => {
    const result = await renderDiagram(
      '%%{init: {"themeCSS": "& { font-family: \\"Courier New\\", monospace }"}}%%\ngraph TD; A-->B',
      light,
      680
    );
    expect(result).toMatchObject({ ok: true, authored: true });
    const root = parseRoot((result as { svg: string }).svg);
    expect(root.getAttribute('style')).toBe('max-width: 120px; font-family: "Courier New", monospace');
    expect(root.style.fontFamily).toBe('"Courier New", monospace');
  });

  it('shows an authored theme Mermaid can\'t compute as the diagram\'s error, leaving nothing on the page', async () => {
    mermaid.initialize.mockImplementation(() => {
      throw new Error('Unsupported color format: "nope"');
    });
    const result = await renderDiagram('%%{init: {"theme": "dark"}}%%\ngraph TD; A-->B', light, 680);
    expect(result).toEqual({ ok: false, error: 'Unsupported color format: "nope"' });
    expect(mermaid.render).not.toHaveBeenCalled();
    expect(document.body.children.length).toBe(0);
  });

  it('leaves the rest of a directive, such as gantt.useWidth, in the source Mermaid reads', async () => {
    await renderDiagram('%%{init: {"theme": "forest", "gantt": {"useWidth": 720}}}%%\ngantt', light, 680);
    expect(mermaid.render).toHaveBeenCalledWith(
      expect.any(String),
      '%%{init: {"gantt":{"useWidth":720}}}%%\ngantt',
      expect.any(HTMLElement)
    );
  });

  it('draws in the export font where the author named none, cached apart from the on-screen render', async () => {
    mermaid.render.mockImplementation(async (_id: string, _src: string, container: HTMLElement) => {
      expect(container.style.fontFamily).toBe(SYSTEM_FONT_FAMILY);
      return { svg: svg() };
    });
    const result = await renderDiagram('pie', light, 680, SYSTEM_FONT_FAMILY);
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ fontFamily: SYSTEM_FONT_FAMILY }));
    expect(result).toMatchObject({ ok: true, fontFamily: SYSTEM_FONT_FAMILY, authored: false });
    expect(getCachedDiagram('pie', light, 680, SYSTEM_FONT_FAMILY)).toBe(result);
    expect(getCachedDiagram('pie', light, 680)).toBeUndefined();
  });
});

describe('applyRootCss', () => {
  it('adds a style to a root without one and leaves the rest of the markup alone', () => {
    expect(applyRootCss('<svg viewBox="0 0 1 1"><g style="fill: red"></g></svg>', 'color: #111')).toBe(
      '<svg style="color: #111" viewBox="0 0 1 1"><g style="fill: red"></g></svg>'
    );
  });

  it('starts a new declaration after a style that has no closing semicolon', () => {
    expect(applyRootCss('<svg style="max-width: 10px"></svg>', 'color: #111')).toBe(
      '<svg style="max-width: 10px; color: #111"></svg>'
    );
  });

  it('escapes the declarations, so the page reads them exactly as lifted', () => {
    // Unescaped, the character reference would read as a semicolon and bring
    // in a property the lift leaves out, and `$&` would repeat the root tag.
    const css = 'font-family: "Courier New", "$&"; fill: red&#x3b position: fixed';
    const root = parseRoot(applyRootCss(svg(), css));
    expect(root.getAttribute('style')).toBe(`max-width: 120px; ${css}`);
    expect(root.style.position).toBe('');
  });

  it('changes nothing without root CSS', () => {
    expect(applyRootCss(svg(), undefined)).toBe(svg());
  });
});

describe('fillMarkersWith', () => {
  it('only touches fills inside <marker> elements', () => {
    const input = '<svg><marker><path fill="white"/></marker><g fill="white"/><marker><circle fill="white"/></marker></svg>';
    expect(fillMarkersWith(input, '#123456')).toBe(
      '<svg><marker><path fill="#123456"/></marker><g fill="white"/><marker><circle fill="#123456"/></marker></svg>'
    );
  });
});

describe('measureSvg', () => {
  it('reads the size from the viewBox', () => {
    expect(measureSvg('<svg viewBox="-50 -10 594 455.5" style="max-width: 594px;">')).toEqual({ width: 594, height: 455.5 });
  });

  it('falls back to the inline max-width', () => {
    expect(measureSvg('<svg width="100%" style="max-width: 300px;">')).toEqual({ width: 300, height: 0 });
  });

  it('reports zero when the size is unknown', () => {
    expect(measureSvg('<svg width="100%">')).toEqual({ width: 0, height: 0 });
  });
});
