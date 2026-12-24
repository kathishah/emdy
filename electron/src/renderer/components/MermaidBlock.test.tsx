import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { render, waitFor, fireEvent, screen, act, within } from '@testing-library/react';
import { MarkdownView, type HighlightState, type MarkdownViewHandle } from './MarkdownView';
import { warm } from '../lib/color-themes';
import { buildDiagramTheme } from '../lib/mermaid-theme';
import { resetMermaidForTests } from '../lib/mermaid-render';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(),
  // The renderer reads the resolved theme back for fences that pick a Mermaid theme.
  mermaidAPI: { getConfig: vi.fn(() => ({ themeVariables: {} as Record<string, string> })) },
}));
vi.mock('mermaid', () => ({ default: mermaid }));

const image = vi.hoisted(() => ({
  embedBundledFonts: vi.fn(async (svg: string) => svg),
  svgToPng: vi.fn(async () => ({ bytes: new Uint8Array([137, 80, 78, 71]), scale: 2 })),
}));
vi.mock('../lib/diagram-image', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/diagram-image')>()),
  ...image,
}));

const SOURCE = 'graph TD\n  A-->B';
const doc = (source: string) => `Before\n\n\`\`\`mermaid\n${source}\n\`\`\`\n\nAfter`;
const DOC = doc(SOURCE);
const svg = (id: string, size = 'viewBox="0 0 120 80"') =>
  `<svg id="${id}" width="100%" xmlns="http://www.w3.org/2000/svg" style="max-width: 120px;" ${size}><g class="node"></g></svg>`;
const SVG = svg('m');

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const writeText = vi.fn();
const writeClipboardImage = vi.fn(async () => true);
const openExternal = vi.fn(async () => undefined);

beforeEach(() => {
  resetMermaidForTests();
  mermaid.initialize.mockReset();
  mermaid.render.mockReset();
  mermaid.render.mockResolvedValue({ svg: SVG });
  mermaid.mermaidAPI.getConfig.mockReset();
  mermaid.mermaidAPI.getConfig.mockReturnValue({ themeVariables: {} });
  image.svgToPng.mockClear();
  image.embedBundledFonts.mockClear();
  writeText.mockClear();
  writeClipboardImage.mockClear();
  openExternal.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  (window as unknown as { electronAPI: Partial<Window['electronAPI']> }).electronAPI = { writeClipboardImage, openExternal };
});

const pngButton = () => screen.getByRole('button', { name: 'Copy as PNG' }) as HTMLButtonElement;

describe('Mermaid blocks in MarkdownView', () => {
  it('renders a mermaid fence as a diagram in a code-style container', async () => {
    const { container } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);

    await waitFor(() => expect(container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    const block = container.querySelector('.mermaid-block')!;
    expect(block.getAttribute('data-mermaid-source')).toBe(SOURCE);
    expect(block.getAttribute('aria-busy')).toBe('false');
    expect(container.querySelector('pre')).toBeNull();
    // Sized in em so it scales with zoom: 120px at the 16px base.
    expect((container.querySelector('.mermaid-diagram') as HTMLElement).style.width).toBe('7.5em');
    expect(mermaid.render).toHaveBeenCalledWith(expect.any(String), SOURCE, expect.any(HTMLElement));
  });

  it('leaves other code fences alone', () => {
    const { container } = render(<MarkdownView content={'```js\nconst a = 1;\n```'} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    expect(container.querySelector('pre .code-block-wrapper')).not.toBeNull();
    expect(container.querySelector('.mermaid-block')).toBeNull();
    expect(mermaid.render).not.toHaveBeenCalled();
  });

  it('shows the source and the parse error when the diagram does not render', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error on line 2'));
    const { container } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);

    await waitFor(() => expect(container.querySelector('.mermaid-error-block')).not.toBeNull());
    expect(container.querySelector('.mermaid-block')).toBeNull();
    expect(container.querySelector('.mermaid-error-block pre')!.textContent).toContain('A-->B');
    expect(container.querySelector('.mermaid-error-detail')!.textContent).toBe('Parse error on line 2');
  });

  it('labels its buttons Copy code, then Copy as PNG', () => {
    const { container } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    const [first, second] = within(container.querySelector('.mermaid-block') as HTMLElement).getAllByRole('button');
    expect(first).toBe(screen.getByRole('button', { name: 'Copy code' }));
    expect(second).toBe(pngButton());
  });

  it('copies the diagram source', () => {
    render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(writeText).toHaveBeenCalledWith(SOURCE);
  });

  it('shows a check for two seconds after copying the source', () => {
    vi.useFakeTimers();
    try {
      render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
      const button = screen.getByRole('button', { name: 'Copy code' });

      fireEvent.click(button);
      expect(button.querySelector('.lucide-check')).not.toBeNull();

      act(() => vi.advanceTimersByTime(2000));
      expect(button.querySelector('.lucide-check')).toBeNull();
      expect(button.querySelector('.lucide-copy')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a check only once the PNG is on the clipboard', async () => {
    const { container } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    const button = pngButton();

    writeClipboardImage.mockResolvedValueOnce(false);
    fireEvent.click(button);
    await waitFor(() => expect(writeClipboardImage).toHaveBeenCalledTimes(1));
    expect(button.querySelector('.lucide-check')).toBeNull();

    fireEvent.click(button);
    await waitFor(() => expect(button.querySelector('.lucide-check')).not.toBeNull());
  });

  it('copies a 2x PNG on the code-block background through the main process', async () => {
    const { container } = render(<MarkdownView content={DOC} colors={warm.dark} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(container.querySelector('.mermaid-diagram svg')).not.toBeNull());

    fireEvent.click(pngButton());

    await waitFor(() => expect(writeClipboardImage).toHaveBeenCalledWith(new Uint8Array([137, 80, 78, 71]), 2));
    expect(image.embedBundledFonts).toHaveBeenCalledWith(SVG);
    expect(image.svgToPng).toHaveBeenCalledWith(SVG, 120, 80, {
      scale: 2,
      padding: 16,
      background: buildDiagramTheme(warm.dark).background,
    });
  });

  it('cannot copy a PNG of a diagram without a measurable size', async () => {
    mermaid.render.mockResolvedValue({ svg: svg('info', '') });
    const { container } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    expect(pngButton().disabled).toBe(true);
  });

  it('keeps the previous diagram up while the new theme renders', async () => {
    const { container, rerender } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(container.querySelector('#m')).not.toBeNull());
    const block = container.querySelector('.mermaid-block');

    const dark = deferred<{ svg: string }>();
    mermaid.render.mockReturnValue(dark.promise);
    rerender(<MarkdownView content={DOC} colors={warm.dark} palette={warm} contentWidth="default" zoom={1} />);

    // Same block, old diagram still showing, no placeholder, nothing stale to copy.
    await waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(2));
    expect(container.querySelector('.mermaid-block')).toBe(block);
    expect(container.querySelector('#m')).not.toBeNull();
    expect(container.querySelector('.mermaid-loading')).toBeNull();
    expect(block!.getAttribute('aria-busy')).toBe('true');
    expect(pngButton().disabled).toBe(true);
    expect(mermaid.initialize.mock.calls.at(-1)![0].themeVariables.darkMode).toBe(true);

    await act(async () => dark.resolve({ svg: svg('dark') }));
    expect(container.querySelector('#dark')).not.toBeNull();
    expect(container.querySelector('#m')).toBeNull();
    expect(pngButton().disabled).toBe(false);
  });

  it('never shows the previous file\'s diagram in the next file', async () => {
    const { container, rerender } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} filePath="/a.md" />);
    await waitFor(() => expect(container.querySelector('#m')).not.toBeNull());

    mermaid.render.mockReturnValue(deferred<{ svg: string }>().promise);
    rerender(<MarkdownView content={doc('pie\n  "x" : 1')} colors={warm.light} palette={warm} contentWidth="default" zoom={1} filePath="/b.md" />);

    expect(container.querySelector('#m')).toBeNull();
    expect(container.querySelector('.mermaid-loading')).not.toBeNull();
  });

  it('opens diagram links in the browser instead of navigating', async () => {
    mermaid.render.mockResolvedValue({
      svg: '<svg id="l" viewBox="0 0 10 10"><a href="https://example.com/docs"><text id="label">Docs</text></a></svg>',
    });
    const { container } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(container.querySelector('#label')).not.toBeNull());

    const notCancelled = fireEvent.click(container.querySelector('#label')!);

    expect(notCancelled).toBe(false);
    expect(openExternal).toHaveBeenCalledWith('https://example.com/docs');
  });

  it('an unstyled diagram\'s block carries no inline background or font', async () => {
    const { container } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    const block = container.querySelector('.mermaid-block') as HTMLElement;
    expect(block.getAttribute('style')).toBeNull();
    expect((block.querySelector('.mermaid-diagram') as HTMLElement).style.fontFamily).toBe('');
  });

  it('an authored diagram paints its surface and font on the block and the PNG', async () => {
    mermaid.mermaidAPI.getConfig.mockReturnValue({ themeVariables: { background: 'white', textColor: '#333' } });
    const source = '%%{init: {"theme": "forest", "fontFamily": "Arial, sans-serif"}}%%\n' + SOURCE;
    const { container } = render(<MarkdownView content={doc(source)} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    const block = container.querySelector('.mermaid-block') as HTMLElement;
    expect(block.style.background).toBe('white');
    expect((block.querySelector('.mermaid-diagram') as HTMLElement).style.fontFamily).toBe('Arial, sans-serif');

    fireEvent.click(within(block).getByLabelText('Copy as PNG'));
    await waitFor(() =>
      expect(image.svgToPng).toHaveBeenCalledWith(expect.any(String), 120, 80, expect.objectContaining({ background: 'white' }))
    );
  });

  it('paints a cached diagram on the first frame after a remount', async () => {
    const first = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(first.container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    first.unmount();

    const { container } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    expect(container.querySelector('.mermaid-diagram svg')).not.toBeNull();
    expect(container.querySelector('.mermaid-loading')).toBeNull();
    expect(mermaid.render).toHaveBeenCalledTimes(1);
  });
});

describe('Mermaid Gantt charts at the reading column\'s width', () => {
  // Only a Gantt chart takes its width from the column it's drawn in.
  const GANTT_DOC = doc('gantt\n  dateFormat YYYY-MM-DD\n  A :a, 2026-01-01, 30d');
  const widths: string[] = [];
  // Reports a new content width for the article, as the browser's observer does.
  let resize: ((width: number) => void) | null = null;
  let clientWidth: MockInstance<() => number> | null = null;
  // jsdom lays nothing out, so every element measures 0 wide until this says otherwise.
  const setClientWidth = (px: number) => {
    clientWidth ??= vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get');
    clientWidth.mockReturnValue(px);
  };

  beforeEach(() => {
    widths.length = 0;
    resize = null;
    mermaid.render.mockImplementation(async (_id: string, _src: string, container: HTMLElement) => {
      widths.push(container.style.width);
      return { svg: SVG };
    });
    // Like the browser's, it reports once when it starts observing, and a
    // resize reaches every observer (the article's and each diagram's).
    const observers: Array<(entries: { contentRect: { width: number } }[]) => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        callback: (entries: { contentRect: { width: number } }[]) => void;
        constructor(callback: (entries: { contentRect: { width: number } }[]) => void) {
          this.callback = callback;
          observers.push(callback);
          resize = (width) => observers.forEach((cb) => cb([{ contentRect: { width } }]));
        }
        observe(el: HTMLElement) {
          this.callback([{ contentRect: { width: el.clientWidth } }]);
        }
        disconnect = vi.fn();
      }
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    clientWidth?.mockRestore();
    clientWidth = null;
    vi.unstubAllGlobals();
  });

  it('renders in a container of the column width at zoom 1: the setting\'s 680px while the article measures 0', async () => {
    render(<MarkdownView content={GANTT_DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(widths).toEqual(['680px']));
  });

  it('renders each diagram once, at the measured column, never at the setting\'s width first', async () => {
    // A 680px setting at zoom 1: .markdown-view's 32px padding on each side leaves the article 616px.
    setClientWidth(616);
    const two = `${GANTT_DOC}\n\n\`\`\`mermaid\ngantt\n  B :b, 2026-02-01, 3d\n\`\`\``;
    render(<MarkdownView content={two} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(widths).toEqual(['616px', '616px']));
    // The observer's report, once settled, measures the same column: nothing renders again.
    await act(() => new Promise((r) => setTimeout(r, 250)));
    expect(mermaid.render).toHaveBeenCalledTimes(2);
    expect(widths).not.toContain('680px');
  });

  it('divides the measured column by the zoom: a 900px article at zoom 1.5 is a 600px container', async () => {
    setClientWidth(900);
    render(<MarkdownView content={GANTT_DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1.5} />);
    await waitFor(() => expect(widths).toEqual(['600px']));
    await act(() => new Promise((r) => setTimeout(r, 250)));
    expect(widths).toEqual(['600px']);
  });

  it('ignores a report whose width hasn\'t changed, as when a diagram or an image lands', async () => {
    setClientWidth(616);
    const { container } = render(<MarkdownView content={GANTT_DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(container.querySelector('#m')).not.toBeNull());
    await act(() => new Promise((r) => setTimeout(r, 250)));
    const reads = clientWidth?.mock.calls.length ?? 0;

    vi.useFakeTimers();
    act(() => resize?.(616));
    act(() => vi.advanceTimersByTime(200));
    expect(clientWidth?.mock.calls.length).toBe(reads);

    act(() => resize?.(500));
    act(() => vi.advanceTimersByTime(200));
    expect(clientWidth?.mock.calls.length).toBeGreaterThan(reads);
  });

  it('a resize below the column re-renders after it settles and keeps the old render meanwhile', async () => {
    const { container } = render(<MarkdownView content={GANTT_DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(container.querySelector('#m')).not.toBeNull());
    // Let the observer's first report settle; jsdom measures 0, so 680 holds.
    await act(() => new Promise((r) => setTimeout(r, 250)));
    expect(mermaid.render).toHaveBeenCalledTimes(1);

    const narrow = deferred<{ svg: string }>();
    mermaid.render.mockImplementationOnce((_id: string, _src: string, el: HTMLElement) => {
      widths.push(el.style.width);
      return narrow.promise;
    });
    vi.useFakeTimers();
    setClientWidth(520);
    act(() => resize?.(520));
    act(() => vi.advanceTimersByTime(199));
    expect(mermaid.render).toHaveBeenCalledTimes(1);
    expect(container.querySelector('#m')).not.toBeNull();

    act(() => vi.advanceTimersByTime(1));
    vi.useRealTimers();
    await waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(2));
    expect(widths).toEqual(['680px', '520px']);
    // The wider render stays up until the narrower one lands.
    expect(container.querySelector('#m')).not.toBeNull();
    expect(container.querySelector('.mermaid-block')?.getAttribute('aria-busy')).toBe('true');

    await act(async () => narrow.resolve({ svg: svg('narrow') }));
    expect(container.querySelector('#narrow')).not.toBeNull();
    expect(container.querySelector('#m')).toBeNull();
  });

  it('draws any other diagram once, at the default column, through a narrower column and a resize', async () => {
    setClientWidth(616);
    const { container } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    await waitFor(() => expect(container.querySelector('#m')).not.toBeNull());
    await act(() => new Promise((r) => setTimeout(r, 250)));
    setClientWidth(520);
    act(() => resize?.(520));
    await act(() => new Promise((r) => setTimeout(r, 250)));
    expect(widths).toEqual(['680px']);
    expect(container.querySelector('#m')).not.toBeNull();
  });

  it('uses the setting\'s width while the article measures 0, and follows a change of setting at once', async () => {
    const { container, rerender } = render(<MarkdownView content={GANTT_DOC} colors={warm.light} palette={warm} contentWidth="wide" zoom={1} />);
    await waitFor(() => expect(widths).toEqual(['960px']));
    await waitFor(() => expect(container.querySelector('.mermaid-block')?.getAttribute('aria-busy')).toBe('false'));

    rerender(<MarkdownView content={GANTT_DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);
    // Already asking for the 680 render, without waiting for the observer.
    expect(container.querySelector('.mermaid-block')?.getAttribute('aria-busy')).toBe('true');
    await waitFor(() => expect(widths).toEqual(['960px', '680px']));
  });
});

describe('Mermaid blocks and palette line picks', () => {
  const pick: HighlightState = { query: 'r', currentIndex: 0, mode: 'multi-persistent' };

  it('lands on the first match after a diagram for a line inside its fence', async () => {
    const ref = React.createRef<MarkdownViewHandle>();
    const { container } = render(<MarkdownView ref={ref} content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} highlight={pick} />);

    // The fence starts on line 3: marked before the diagram renders, and after.
    expect(container.querySelector('.mermaid-block')?.getAttribute('data-line')).toBe('3');
    await waitFor(() => expect(container.querySelector('.mermaid-diagram svg')).not.toBeNull());
    expect(container.querySelector('.mermaid-block')?.getAttribute('data-line')).toBe('3');
    // "graph TD" is line 4. The matches are the r of "Before" and the r of "After".
    expect(ref.current?.focusMatchAtLine(4)).toBe(1);
  });

  it('marks the line on the error block when the diagram does not render', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error on line 2'));
    const { container } = render(<MarkdownView content={DOC} colors={warm.light} palette={warm} contentWidth="default" zoom={1} />);

    await waitFor(() => expect(container.querySelector('.mermaid-error-block')).not.toBeNull());
    expect(container.querySelector('.mermaid-error-block')?.getAttribute('data-line')).toBe('3');
  });
});
