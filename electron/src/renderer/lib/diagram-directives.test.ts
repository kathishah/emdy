import { describe, it, expect } from 'vitest';
import { liftDiagramStyles, isFontList, isColor, isCssLength, isSafeValue, MERMAID_THEMES, MERMAID_LOOKS } from './diagram-directives';

const GANTT = 'gantt\n    dateFormat YYYY-MM-DD\n    section Example\n    Task A :2026-01-01, 2026-01-15\n';

describe('liftDiagramStyles', () => {
  it('returns the source untouched with kind none when nothing is authored', () => {
    expect(liftDiagramStyles(GANTT)).toEqual({ source: GANTT, styles: { kind: 'none' } });
  });
  it('lifts the report\'s directive: font, base theme and a root background from themeCSS', () => {
    const src = `%%{init: {"theme": "base", "themeVariables": {"fontFamily": "Arial, Helvetica, sans-serif"}, "themeCSS": "& { background-color: #FFFFFF; }"}}%%\n${GANTT}`;
    const out = liftDiagramStyles(src);
    expect(out.source).toBe(GANTT);
    expect(out.styles).toEqual({ kind: 'themed', theme: 'base', fontFamily: 'Arial, Helvetica, sans-serif', background: '#ffffff', rootCss: 'background-color: #FFFFFF' });
  });
  it('a font alone is partial and keeps hyphenated families', () => {
    const out = liftDiagramStyles(`%%{init: {'fontFamily': 'Courier New, -apple-system, monospace'}}%%\n${GANTT}`);
    expect(out.styles).toEqual({ kind: 'partial', fontFamily: 'Courier New, -apple-system, monospace' });
    expect(out.source).toBe(GANTT);
  });
  it('front matter can carry a single-quoted family, which an init block cannot (Mermaid turns every quote into a double quote before parsing)', () => {
    const out = liftDiagramStyles(`---\nconfig:\n  fontFamily: "'Courier New', monospace"\n---\n${GANTT}`);
    expect(out.styles).toEqual({ kind: 'partial', fontFamily: "'Courier New', monospace" });
    expect(out.source).toBe(GANTT);
  });
  it('leaves geometry keys in the block and only removes the lifted ones', () => {
    const out = liftDiagramStyles(`%%{init: {"gantt": {"useWidth": 720}, "theme": "dark"}}%%\n${GANTT}`);
    expect(out.source).toBe(`%%{init: {"gantt":{"useWidth":720}}}%%\n${GANTT}`);
    expect(out.styles).toEqual({ kind: 'themed', theme: 'dark' });
  });
  it('lifts a theme and look set inside a diagram section and keeps the section\'s other keys', () => {
    const out = liftDiagramStyles(`%%{init: {"flowchart": {"theme": "neo-dark", "look": "neo", "curve": "basis"}}}%%\ngraph TD; A-->B`);
    expect(out.source).toBe(`%%{init: {"flowchart":{"curve":"basis"}}}%%\ngraph TD; A-->B`);
    expect(out.styles).toMatchObject({ kind: 'themed', theme: 'neo-dark', look: 'neo' });
  });
  it('merges two blocks, later wins, and writes both back', () => {
    const out = liftDiagramStyles(`%%{init: {"theme": "forest", "sequence": {"mirrorActors": false}}}%%\n%%{init: {"theme": "neutral", "fontSize": "14px"}}%%\nsequenceDiagram\n  A->>B: hi`);
    expect(out.styles).toMatchObject({ theme: 'neutral', fontSize: '14px' });
    expect(out.source).toBe(`%%{init: {"sequence":{"mirrorActors":false}}}%%\nsequenceDiagram\n  A->>B: hi`);
  });
  it('leaves a block Mermaid could not parse untouched', () => {
    const src = `%%{init: {"theme": "dark",}}%%\n${GANTT}`;
    expect(liftDiagramStyles(src)).toEqual({ source: src, styles: { kind: 'none' } });
  });
  it('lifts styling keys from front matter config and keeps title and the rest', () => {
    const src = `---\ntitle: Plan\nconfig:\n  theme: dark\n  gantt:\n    barHeight: 30\n---\n${GANTT}`;
    const out = liftDiagramStyles(src);
    expect(out.styles).toEqual({ kind: 'themed', theme: 'dark' });
    expect(out.source).toBe(`---\ntitle: Plan\nconfig:\n  gantt:\n    barHeight: 30\n---\n${GANTT}`);
  });
  it('drops invalid values silently and does not lift them', () => {
    const out = liftDiagramStyles(`%%{init: {"theme": "midnight", "look": "sketchy", "fontFamily": "x; } body { color: red", "themeVariables": {"primaryColor": "url(x)", "lineColor": "#abc"}}}%%\ngraph TD; A-->B`);
    expect(out.styles).toEqual({ kind: 'themed', themeVariables: { lineColor: '#aabbcc' } });
  });
  it('splits themeCSS into root declarations and ordinary rules, and drops dangerous CSS whole', () => {
    const out = liftDiagramStyles(`%%{init: {"themeCSS": "background: #fff; .node rect { fill: #eee } & { color: #111 }"}}%%\ngraph TD; A-->B`);
    expect(out.styles).toEqual({ kind: 'partial', background: '#ffffff', rootCss: 'background: #fff; color: #111', themeCSS: '.node rect { fill: #eee }' });
    expect(liftDiagramStyles(`%%{init: {"themeCSS": "@import url(x); text { fill: red }"}}%%\ngraph TD; A-->B`).styles).toEqual({ kind: 'none' });
  });
  it('an explicit themeVariables.background beats one from themeCSS, whose background declaration is then dropped', () => {
    const out = liftDiagramStyles(`%%{init: {"themeVariables": {"background": "#222"}, "themeCSS": "& { background: #fff; color: #111 }"}}%%\ngraph TD; A-->B`);
    expect(out.styles).toEqual({ kind: 'partial', background: '#222222', rootCss: 'color: #111' });
  });
});

describe('validators', () => {
  it.each(['Arial, Helvetica, sans-serif', "'Courier New', monospace", '"IBM Plex Sans", -apple-system', 'system-ui'])('accepts font list %s', (v) => expect(isFontList(v)).toBe(true));
  it.each(['x; } body {', 'url(a)', 'Arial <b>', '', 42])('rejects font list %s', (v) => expect(isFontList(v)).toBe(false));
  it.each(['#fff', '#FFFFFF', '#ffffff80', 'rgb(1, 2, 3)', 'rgba(1,2,3,0.5)', 'hsl(210 50% 50%)', 'white', 'transparent', 'rgb(0 0 0 / 50%)', 'hsl(240 100% 50% / 0.5)'])('accepts color %s', (v) => expect(isColor(v)).toBe(true));
  it.each(['#ggg', 'var(--x)', 'url(x)', 'red;', 'rgb(1,2,3) }', 'none', 'inherit', 'whiet', 'rgba(1,2,3,0.5x)', 'rgb(10;}a{b:c 20 30)', 'rgb(0 0 0 / 50%;}'])('rejects color %s', (v) => expect(isColor(v)).toBe(false));
  it.each(['14px', '1.2em', '110%', '12pt'])('accepts length %s', (v) => expect(isCssLength(v)).toBe(true));
  it.each(['14', 'px', '1em;', 'calc(1px)'])('rejects length %s', (v) => expect(isCssLength(v)).toBe(false));
  it('isSafeValue is Mermaid\'s allowlist plus quote and hyphen, minus semicolon, and passes booleans and numbers', () => {
    expect(isSafeValue("'a' b-c")).toBe(true);
    expect(isSafeValue('a;b')).toBe(false);
    expect(isSafeValue(true)).toBe(true);
    expect(isSafeValue(16)).toBe(true);
    expect(isSafeValue('a{b}')).toBe(false);
  });
  it('knows the eleven themes and three looks', () => {
    expect(MERMAID_THEMES).toHaveLength(11);
    expect(MERMAID_LOOKS).toEqual(['classic', 'handDrawn', 'neo']);
  });
});

describe('liftDiagramStyles at the edges', () => {
  it('leaves a block with nothing to lift exactly as written', () => {
    const src = `%%{init: {'gantt': {'useWidth': 720}}}%%\n${GANTT}`;
    expect(liftDiagramStyles(src)).toEqual({ source: src, styles: { kind: 'none' } });
  });
  it('lifts from no block when Mermaid could not parse one of them, since Mermaid then ignores them all', () => {
    const src = `%%{init: {"theme": "dark"}}%%\n%%{init: {"fontSize": "14px",}}%%\n${GANTT}`;
    expect(liftDiagramStyles(src)).toEqual({ source: src, styles: { kind: 'none' } });
  });
  it('keeps the line break after an emptied block that shares its line, as Mermaid does', () => {
    expect(liftDiagramStyles('graph TD %%{init: {"theme": "dark"}}%%\n  A-->B\n').source).toBe('graph TD \n  A-->B\n');
  });
  it('keeps two sequence messages apart when an emptied block ends the first', () => {
    expect(liftDiagramStyles('sequenceDiagram\n  A->>B: hi %%{init: {"theme": "dark"}}%%\n  B->>A: ok').source).toBe('sequenceDiagram\n  A->>B: hi \n  B->>A: ok');
  });
  it('leaves the indentation and line break of an indented emptied block, as Mermaid does', () => {
    expect(liftDiagramStyles('graph TD\n    %%{init: {"theme": "dark"}}%%\n    A-->B').source).toBe('graph TD\n    \n    A-->B');
  });
  it('keeps a mindmap\'s nesting when an emptied block sits between siblings', () => {
    expect(liftDiagramStyles('mindmap\n  root\n    A\n    %%{init: {"theme": "dark"}}%%\n    B').source).toBe('mindmap\n  root\n    A\n    \n    B');
  });
  it('lifts a line packed with emptied blocks in well under a second', () => {
    const src = `graph TD; A-->B ${'%%{init: {"theme": "dark"}}%%'.repeat(20000)}`;
    const started = performance.now();
    const out = liftDiagramStyles(src);
    expect(performance.now() - started).toBeLessThan(1000);
    expect(out.source).toBe('graph TD; A-->B ');
  });
  it('removes an emptied block at the very end of the text', () => {
    expect(liftDiagramStyles('graph TD; A-->B\n%%{init: {"theme": "dark"}}%%')).toEqual({ source: 'graph TD; A-->B\n', styles: { kind: 'themed', theme: 'dark' } });
  });
  it('reads front matter with Windows line endings', () => {
    expect(liftDiagramStyles(`---\r\nconfig:\r\n  theme: dark\r\n---\r\n${GANTT}`)).toEqual({ source: GANTT, styles: { kind: 'themed', theme: 'dark' } });
  });
  it('writes an apostrophe back escaped, since Mermaid would turn it into a double quote', () => {
    const out = liftDiagramStyles(`%%{init: {"theme": "dark", "gantt": {"axisFormat": "\\u0027%y"}}}%%\n${GANTT}`);
    expect(out.source).toBe(`%%{init: {"gantt":{"axisFormat":"\\u0027%y"}}}%%\n${GANTT}`);
  });
  it('reads a root background marked !important, and through comments', () => {
    const out = liftDiagramStyles('%%{init: {"themeCSS": "/* white */ & { background-color: #fff !important /* } */ }"}}%%\ngraph TD; A-->B');
    expect(out.styles).toEqual({ kind: 'partial', background: '#ffffff', rootCss: 'background-color: #fff !important' });
  });
  it('lifts every color in one form, and drops one with characters after it', () => {
    const variables = { background: 'WHITE', primaryColor: 'hsl(0 100% 50%)', lineColor: 'rgba(1,2,3,0.5)', nodeBorder: 'transparent', xyChart: { titleColor: 'red' } };
    expect(liftDiagramStyles(`%%{init: {"themeVariables": ${JSON.stringify(variables)}}}%%\ngraph TD; A-->B`).styles).toEqual({
      kind: 'themed',
      background: '#ffffff',
      themeVariables: { primaryColor: '#ff0000', lineColor: 'rgba(1, 2, 3, 0.5)', nodeBorder: 'rgba(0, 0, 0, 0)', xyChart: { titleColor: '#ff0000' } },
    });
    expect(liftDiagramStyles('%%{init: {"themeVariables": {"background": "hsla(240,100%,50%,0.5x)"}}}%%\ngraph TD; A-->B').styles).toEqual({ kind: 'none' });
    expect(liftDiagramStyles('%%{init: {"themeCSS": "& { background: rgba(255,255,255,0.05) }"}}%%\ngraph TD; A-->B').styles).toEqual({
      kind: 'partial',
      background: 'rgba(255, 255, 255, 0.05)',
      rootCss: 'background: rgba(255,255,255,0.05)',
    });
  });
  it('lifts a slash alpha in rgba() form, from the variables and from the root CSS', () => {
    const variables = { background: 'rgb(0 0 0 / 50%)', primaryColor: 'hsl(240 100% 50% / 0.5)' };
    expect(liftDiagramStyles(`%%{init: {"themeVariables": ${JSON.stringify(variables)}}}%%\ngraph TD; A-->B`).styles).toEqual({
      kind: 'themed',
      background: 'rgba(0, 0, 0, 0.5)',
      themeVariables: { primaryColor: 'rgba(0, 0, 255, 0.5)' },
    });
    expect(liftDiagramStyles('%%{init: {"themeCSS": "& { background: hsl(240 100% 50% / 0.5) }"}}%%\ngraph TD; A-->B').styles).toEqual({
      kind: 'partial',
      background: 'rgba(0, 0, 255, 0.5)',
      rootCss: 'background: hsl(240 100% 50% / 0.5)',
    });
  });
  it('never reads a font family as a color, even one named like a color', () => {
    const variables = { xyChart: { fontFamily: 'Tan', titleColor: 'tan' } };
    expect(liftDiagramStyles(`%%{init: {"themeVariables": ${JSON.stringify(variables)}}}%%\ngraph TD; A-->B`).styles.themeVariables).toEqual({
      xyChart: { fontFamily: 'Tan', titleColor: '#d2b48c' },
    });
  });
  it('drops a background that is no color, from the variables and from the root CSS', () => {
    expect(liftDiagramStyles('%%{init: {"themeVariables": {"background": "none"}}}%%\ngraph TD; A-->B')).toEqual({ source: 'graph TD; A-->B', styles: { kind: 'none' } });
    expect(liftDiagramStyles('%%{init: {"themeCSS": "& { background: none; color: #111 }"}}%%\ngraph TD; A-->B').styles).toEqual({ kind: 'partial', rootCss: 'background: none; color: #111' });
  });
  it('keeps strings, parentheses, at-rules and an & rule holding a rule in the CSS for Mermaid', () => {
    const css = '@media print { .a:not(.b) { fill: rgb(1, 2, 3) } } text { font-family: "Courier New", monospace } & { .x { fill: blue } }';
    const out = liftDiagramStyles(`%%{init: {"themeCSS": ${JSON.stringify(css)}}}%%\ngraph TD; A-->B`);
    expect(out.styles.themeCSS).toBe(css);
    expect(out.styles.rootCss).toBeUndefined();
  });
  it('themeCSS or root CSS alone is partial', () => {
    expect(liftDiagramStyles('%%{init: {"themeCSS": ".node rect { fill: #eee }"}}%%\ngraph TD; A-->B').styles).toEqual({ kind: 'partial', themeCSS: '.node rect { fill: #eee }' });
    expect(liftDiagramStyles('%%{init: {"themeCSS": "& { color: #111 }"}}%%\ngraph TD; A-->B').styles).toEqual({ kind: 'partial', rootCss: 'color: #111' });
  });
  it('passes the report\'s stroke workaround to Mermaid as written', () => {
    const css = '.grid path.domain { stroke: #FFFFFF !important; stroke-width: 2000px !important; stroke-linecap: square !important; }';
    expect(liftDiagramStyles(`%%{init: {"themeCSS": ${JSON.stringify(css)}}}%%\n${GANTT}`)).toEqual({ source: GANTT, styles: { kind: 'partial', themeCSS: css } });
  });
  it('lifts a root font size as the authored size, out of the root CSS', () => {
    expect(liftDiagramStyles('%%{init: {"themeCSS": "& { font-size: 20px; background: #fff }"}}%%\ngraph TD; A-->B').styles).toEqual({
      kind: 'partial',
      fontSize: '20px',
      background: '#ffffff',
      rootCss: 'background: #fff',
    });
    expect(liftDiagramStyles('%%{init: {"themeCSS": "font-size: 18"}}%%\ngraph TD; A-->B').styles).toEqual({ kind: 'partial', fontSize: '18px' });
  });
  it('lifts a root font family as the authored font, out of the root CSS', () => {
    expect(liftDiagramStyles('%%{init: {"themeCSS": "& { font-family: Arial, sans-serif }"}}%%\ngraph TD; A-->B').styles).toEqual({
      kind: 'partial',
      fontFamily: 'Arial, sans-serif',
    });
    expect(liftDiagramStyles('%%{init: {"themeCSS": "font-family: \\"Courier New\\", monospace !important"}}%%\ngraph TD; A-->B').styles).toEqual({
      kind: 'partial',
      fontFamily: '"Courier New", monospace',
    });
  });
  it('an explicit font wins over the root CSS one, which is dropped', () => {
    const src = '%%{init: {"themeVariables": {"fontFamily": "Inter", "fontSize": "14px"}, "themeCSS": "& { font-family: Arial; font-size: 20px; color: #111 }"}}%%\ngraph TD; A-->B';
    expect(liftDiagramStyles(src).styles).toEqual({ kind: 'partial', fontFamily: 'Inter', fontSize: '14px', rootCss: 'color: #111' });
  });
  it('drops root font declarations Mermaid could not measure', () => {
    expect(liftDiagramStyles('%%{init: {"themeCSS": "& { font-weight: bold; font-style: italic; font-family: url-ish(x); font-size: huge }"}}%%\ngraph TD; A-->B')).toEqual({
      source: 'graph TD; A-->B',
      styles: { kind: 'none' },
    });
  });
  it('keeps only presentational properties for the SVG root', () => {
    expect(liftDiagramStyles('%%{init: {"themeCSS": "& { position: fixed; background: #fff }"}}%%\ngraph TD; A-->B').styles).toEqual({ kind: 'partial', background: '#ffffff', rootCss: 'background: #fff' });
    const out = liftDiagramStyles('%%{init: {"themeCSS": "z-index: 9; & { position: fixed; transform: scale(9); width: 100vw; height: 100vh }"}}%%\ngraph TD; A-->B');
    expect(out).toEqual({ source: 'graph TD; A-->B', styles: { kind: 'none' } });
  });
  it('keeps Mermaid\'s variable groups one level deep, each value checked like the rest', () => {
    const variables = {
      xyChart: { backgroundColor: '#000', plotColorPalette: '#f00, #0f0', titleColor: 'url(x)', fontFamily: 'x; y' },
      radar: { axisLabelFontSize: 14, curveOpacity: 0.5, ticks: { color: '#fff' } },
      deeper: { only: { color: '#fff' } },
    };
    const out = liftDiagramStyles(`%%{init: {"themeVariables": ${JSON.stringify(variables)}}}%%\ngraph TD; A-->B`);
    expect(out.styles).toEqual({
      kind: 'themed',
      themeVariables: { xyChart: { backgroundColor: '#000000', plotColorPalette: '#f00, #0f0' }, radar: { axisLabelFontSize: 14, curveOpacity: 0.5 } },
    });
  });
  it('ignores theme variables whose names Mermaid can\'t have, so they don\'t make a fence themed', () => {
    expect(liftDiagramStyles(`%%{init: {"themeVariables": {"text-align": "center"}}}%%\n${GANTT}`)).toEqual({ source: GANTT, styles: { kind: 'none' } });
    expect(liftDiagramStyles(`%%{init: {"themeVariables": {"primaryColor": "#123", "text-align": "x"}}}%%\n${GANTT}`).styles).toEqual({
      kind: 'themed',
      themeVariables: { primaryColor: '#112233' },
    });
    expect(liftDiagramStyles(`%%{init: {"themeVariables": {"xyChart": {"title-color": "#123", "titleColor": "#456"}, "x-chart": {"a": "#fff"}}}}%%\n${GANTT}`).styles).toEqual({
      kind: 'themed',
      themeVariables: { xyChart: { titleColor: '#445566' } },
    });
  });
  it('merges a variable group across blocks, the later block winning', () => {
    const out = liftDiagramStyles('%%{init: {"themeVariables": {"xyChart": {"titleColor": "#111", "backgroundColor": "#000"}}}}%%\n%%{init: {"themeVariables": {"xyChart": {"titleColor": "#222"}}}}%%\ngraph TD; A-->B');
    expect(out.styles.themeVariables).toEqual({ xyChart: { titleColor: '#222222', backgroundColor: '#000000' } });
  });
  it('lifts a font size given as a number as px, as Mermaid\'s own config writes it', () => {
    expect(liftDiagramStyles(`%%{init: {"fontSize": 14}}%%\n${GANTT}`)).toEqual({ source: GANTT, styles: { kind: 'partial', fontSize: '14px' } });
    expect(liftDiagramStyles(`%%{init: {"themeVariables": {"fontSize": 13.5}}}%%\n${GANTT}`).styles).toEqual({ kind: 'partial', fontSize: '13.5px' });
    expect(liftDiagramStyles(`%%{init: {"fontSize": 0}}%%\n${GANTT}`).styles).toEqual({ kind: 'none' });
  });
  it.each([
    ['an unbalanced brace', '} body { display: none }'],
    ['an unterminated string', '.a { font-family: "Inter }'],
    ['a string broken across lines', '& { font-family: "a\n; b" }'],
    ['an escape, which could spell url(', '.a { fill: u\\72l(x) }'],
    ['an image-set, which loads a URL from a string', '.a { background: image-set("x.png" 1x) }'],
    ['a hex character reference, which the page reads as a brace', 'text { fill: red } &#x7d; body { display: none }'],
    ['a decimal character reference', 'text { fill: red } &#125; body { display: none }'],
    ['a named character reference', 'text { fill: red } &rcub; body { display: none }'],
    ['a character reference inside a declaration', '.x { fill: red &#x7d body &#x7b display: none &#x7d }'],
    ['a character reference in a root declaration', '& { fill: red&#x3b position: fixed }'],
  ])('drops themeCSS with %s whole', (_, css) => {
    const out = liftDiagramStyles(`%%{init: {"themeCSS": ${JSON.stringify(css)}}}%%\ngraph TD; A-->B`);
    expect(out).toEqual({ source: 'graph TD; A-->B', styles: { kind: 'none' } });
  });
  it('still reads an ampersand as the root selector, or before a pseudo-class', () => {
    const lift = (css: string) => liftDiagramStyles(`%%{init: {"themeCSS": ${JSON.stringify(css)}}}%%\ngraph TD; A-->B`).styles;
    expect(lift('& { color: #111 }')).toEqual({ kind: 'partial', rootCss: 'color: #111' });
    expect(lift('.a { fill: red; &:hover { fill: blue } }')).toEqual({ kind: 'partial', themeCSS: '.a { fill: red; &:hover { fill: blue } }' });
  });
});
