import { describe, it, expect, vi, beforeEach } from 'vitest';
import { themes } from './color-themes';
import { buildDiagramTheme, flatten, SYSTEM_FONT_FAMILY } from './mermaid-theme';
import { CONTENT_WIDTHS } from './types';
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
  mermaidAPI: { getConfig: vi.fn(() => ({ themeVariables: {} })), getDiagramFromText: vi.fn() },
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
    // Emdy's fixed keys come after the plan's, so nothing in a plan can replace them.
    expect(Object.keys(mermaid.initialize.mock.calls[0][0]).slice(-3)).toEqual(['startOnLoad', 'securityLevel', 'suppressErrorRendering']);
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
  it('renders a Gantt chart again when the column width changes, in a container that wide', async () => {
    const widths: string[] = [];
    mermaid.render.mockImplementation(async (_id: string, _src: string, container: HTMLElement) => {
      widths.push(container.style.width);
      return { svg: svg() };
    });
    const gantt = '%%{init: {"theme": "dark"}}%%\ngantt\n dateFormat YYYY-MM-DD';
    await renderDiagram(gantt, light, 616);
    await renderDiagram(gantt, light, 637);
    expect(widths).toEqual(['616px', '637px']);
  });
  it('renders any other diagram once, at the default column width, whatever the column measures', async () => {
    const widths: string[] = [];
    mermaid.render.mockImplementation(async (_id: string, _src: string, container: HTMLElement) => {
      widths.push(container.style.width);
      return { svg: svg() };
    });
    await renderDiagram('graph TD; A-->B', light, 616);
    await renderDiagram('graph TD; A-->B', light, 637);
    expect(widths).toEqual([`${CONTENT_WIDTHS.default}px`]);
    expect(getCachedDiagram('graph TD; A-->B', light, 616)).toMatchObject({ ok: true });
    expect(getCachedDiagram('graph TD; A-->B', light, 637)).toBe(getCachedDiagram('graph TD; A-->B', light, 616));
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
  it('judges the author\'s foreground colors against the theme surface', async () => {
    mermaid.mermaidAPI.getConfig.mockReturnValue({ themeVariables: { background: '#ffffff', textColor: '#000000', lineColor: '#ffffff' } });
    const warmLight = buildDiagramTheme(themes.warm.light, undefined, { variants: themes.warm });
    const result = await renderDiagram('%%{init: {"theme": "neutral", "themeVariables": {"lineColor": "#ffffff"}}}%%\ngraph LR; A-->B', warmLight, 680);
    expect(result).toMatchObject({ ok: true, surface: flatten(themes.warm.dark.bgCode, '#ffffff') });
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

  it('measures in a root CSS font, a quoted name included, and leaves it off the root', async () => {
    mermaid.render.mockImplementation(async (_id: string, _src: string, container: HTMLElement) => {
      expect(container.style.fontFamily).toBe('"Courier New", monospace');
      return { svg: svg() };
    });
    const result = await renderDiagram(
      '%%{init: {"themeCSS": "& { font-family: \\"Courier New\\", monospace; font-size: 20px }"}}%%\ngraph TD; A-->B',
      light,
      680
    );
    expect(mermaid.initialize).toHaveBeenCalledWith(
      expect.objectContaining({ fontFamily: '"Courier New", monospace', themeVariables: expect.objectContaining({ fontSize: '20px' }) })
    );
    expect(result).toMatchObject({ ok: true, authored: true, fontFamily: '"Courier New", monospace' });
    expect(parseRoot((result as { svg: string }).svg).getAttribute('style')).toBe('max-width: 120px;');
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

describe('crowded Gantt axes', () => {
  // A Gantt SVG whose axis runs over `axis` and whose labels sit at the given
  // spans; the stubbed getBoundingClientRect below reads them back.
  const ganttSvg = (interval: string, spans: Array<[number, number]>, axes = 1, axis: [number, number] = [0, 480]) => {
    const grid = `<g class="grid"><path class="domain" data-left="${axis[0]}" data-right="${axis[1]}"></path>${spans
      .map(([left, right]) => `<g class="tick"><text data-left="${left}" data-right="${right}">x</text></g>`)
      .join('')}</g>`;
    return `<svg id="d" aria-roledescription="gantt" data-interval="${interval}" style="max-width: 680px;" viewBox="0 0 680 200">${grid.repeat(axes)}</svg>`;
  };
  // 60 px labels 40 px apart; with the 4 px gap, 7 fit on a 480 px axis.
  const crowded: Array<[number, number]> = [[0, 60], [40, 100], [80, 140]];
  const spaced: Array<[number, number]> = [[0, 60], [100, 160], [200, 260]];
  const intervalOf = (call: unknown[]) => (call[0] as { gantt?: { tickInterval?: string } }).gantt?.tickInterval;
  const intervals = () => mermaid.initialize.mock.calls.map(intervalOf);
  const lastInterval = () => {
    const call = mermaid.initialize.mock.lastCall;
    return call ? intervalOf(call) : undefined;
  };
  const source = 'gantt\n    dateFormat YYYY-MM-DD\n    A :a, 2026-01-01, 30d';
  const DAY = 24 * 3600 * 1000;
  /** Mermaid's parse of a chart running `days` from `start` (1 January 2026). */
  const spanning = (days: number, start = Date.UTC(2026, 0, 1)) =>
    mermaid.mermaidAPI.getDiagramFromText.mockResolvedValue({
      db: {
        getTasks: () => [
          { startTime: new Date(start), endTime: new Date(start + days * DAY / 2) },
          { startTime: new Date(start + DAY / 4), endTime: new Date(start + days * DAY) },
        ],
      },
    });

  beforeEach(() => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const left = Number(this.getAttribute('data-left') ?? 0);
      const right = Number(this.getAttribute('data-right') ?? 0);
      return { left, right, width: right - left, top: 0, bottom: 10, height: 10, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    mermaid.mermaidAPI.getDiagramFromText.mockReset();
    spanning(30);
    return () => vi.restoreAllMocks();
  });

  /** Mermaid draws crowded labels until it's given one of `fits`. */
  const drawFitting = (...fits: string[]) =>
    mermaid.render.mockImplementation(async () => {
      const interval = lastInterval() ?? 'auto';
      return { svg: ganttSvg(interval, fits.includes(interval) ? spaced : crowded) };
    });

  it('redraws a crowded one-month chart once, a week apart, and caches the second drawing', async () => {
    drawFitting('1week');
    const result = await renderDiagram(source, light, 680);
    expect(mermaid.render).toHaveBeenCalledTimes(2);
    expect(mermaid.mermaidAPI.getDiagramFromText).toHaveBeenCalledWith(source);
    expect(mermaid.initialize.mock.calls[1][0]).toEqual({ ...mermaid.initialize.mock.calls[0][0], gantt: { tickInterval: '1week' } });
    expect(result).toMatchObject({ ok: true, svg: expect.stringContaining('data-interval="1week"') });
    expect(getCachedDiagram(source, light, 680)).toBe(result);
  });

  it('gives a crowded two-day chart hours apart, not a week', async () => {
    spanning(2);
    drawFitting('12hour');
    await renderDiagram(source, light, 680);
    expect(intervals()).toEqual([undefined, '12hour']);
    expect(mermaid.render).toHaveBeenCalledTimes(2);
  });

  it('gives a crowded ten-year chart months apart in two drawings', async () => {
    spanning(3652);
    drawFitting('12month');
    await renderDiagram(source, light, 680);
    expect(intervals()).toEqual([undefined, '12month']);
    expect(mermaid.render).toHaveBeenCalledTimes(2);
  });

  it('fits the labels of the most crowded axis', async () => {
    // The top axis is half as wide: 3 labels fit, so a month's ticks are two weeks apart.
    mermaid.render.mockImplementation(async () => {
      const labels = lastInterval() === '2week' ? spaced : crowded;
      return {
        svg: ganttSvg('auto', labels, 1).replace('</svg>', '') + ganttSvg('auto', labels, 1, [0, 200]).replace(/^<svg[^>]*>/, ''),
      };
    });
    await renderDiagram(source, light, 680);
    expect(intervals()).toEqual([undefined, '2week']);
  });

  it('climbs on from the picked interval while its labels still crowd, as at a month end', async () => {
    // 20 days from 20 January: 7 labels fit, so 3 days apart. d3 restarts day
    // ticks on the 1st, so the 31st and the 1st land a day apart and crowd.
    spanning(20, Date.UTC(2026, 0, 20));
    drawFitting('4day');
    const result = await renderDiagram(source, light, 680);
    expect(intervals()).toEqual([undefined, '3day', '4day']);
    expect(result).toMatchObject({ ok: true, svg: expect.stringContaining('data-interval="4day"') });
  });

  it('climbs from a week when Mermaid can\'t give the dates', async () => {
    mermaid.mermaidAPI.getDiagramFromText.mockRejectedValue(new Error('no parse'));
    drawFitting('2week');
    const result = await renderDiagram(source, light, 680);
    expect(intervals()).toEqual([undefined, '1week', '2week']);
    expect(result).toMatchObject({ ok: true, svg: expect.stringContaining('data-interval="2week"') });
  });

  it('climbs from a week for a chart without tasks', async () => {
    mermaid.mermaidAPI.getDiagramFromText.mockResolvedValue({ db: { getTasks: () => [] } });
    drawFitting('1week');
    await renderDiagram(source, light, 680);
    expect(intervals()).toEqual([undefined, '1week']);
  });

  it('draws a Gantt that fits once, without parsing it again', async () => {
    drawFitting('auto');
    await renderDiagram(source, light, 680);
    expect(mermaid.render).toHaveBeenCalledTimes(1);
    expect(mermaid.mermaidAPI.getDiagramFromText).not.toHaveBeenCalled();
  });

  it('measures the top and bottom axes apart', async () => {
    mermaid.render.mockImplementation(async () => ({ svg: ganttSvg('auto', spaced, 2) }));
    await renderDiagram(source, light, 680);
    expect(mermaid.render).toHaveBeenCalledTimes(1);
  });

  describe('an author\'s own interval', () => {
    const authored = 'gantt\n    tickInterval 1day\n    A :a, 2026-01-01, 30d';
    // Ten 60 px labels 40 px apart on a 400 px axis need 10 × 64 = 640 px.
    const dense = Array.from({ length: 10 }, (_, i): [number, number] => [i * 40, i * 40 + 60]);
    const widths: string[] = [];
    const drawWith = (spans: Array<[number, number]>) =>
      mermaid.render.mockImplementation(async (_id: string, _src: string, container: HTMLElement) => {
        widths.push(container.style.width);
        return { svg: ganttSvg('author', spans, 1, [0, 400]) };
      });
    beforeEach(() => {
      widths.length = 0;
    });

    it('draws a crowded chart once more, wide enough for its labels, and keeps the interval', async () => {
      drawWith(dense);
      const result = await renderDiagram(authored, light, 680);
      expect(widths).toEqual(['680px', `${Math.ceil((640 / 400) * 680)}px`]);
      // Drawn with the config it had: Mermaid reads the author's interval from the source.
      expect(intervals()).toEqual([undefined]);
      expect(mermaid.mermaidAPI.getDiagramFromText).not.toHaveBeenCalled();
      expect(getCachedDiagram(authored, light, 680)).toBe(result);
    });

    it('draws wider when one pair overlaps though the labels would fit on average', async () => {
      // 4 × 64 = 256 px fits the 400 px axis, but two centres are 50 px apart.
      drawWith([[0, 60], [100, 160], [150, 210], [300, 360]]);
      await renderDiagram(authored, light, 680);
      expect(widths).toEqual(['680px', `${Math.ceil((64 / 50) * 680)}px`]);
    });

    it('draws one whose labels fit once', async () => {
      drawWith(spaced);
      await renderDiagram(authored, light, 680);
      expect(widths).toEqual(['680px']);
    });
  });

  it('draws a flowchart once, with no gantt settings', async () => {
    mermaid.render.mockImplementation(async () => ({ svg: ganttSvg('auto', crowded).replace('"gantt"', '"flowchart-v2"') }));
    await renderDiagram('graph TD; A-->B', light, 680);
    expect(mermaid.render).toHaveBeenCalledTimes(1);
    expect(mermaid.initialize.mock.calls[0][0]).not.toHaveProperty('gantt');
  });

  it('removes the container after measuring', async () => {
    drawFitting();
    await renderDiagram(source, light, 680);
    expect(document.body.children.length).toBe(0);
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
