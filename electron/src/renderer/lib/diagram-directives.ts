import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { normalizeColor, parseRgba } from './color';

// A Mermaid fence can carry its own styles in `%%{init: …}%%` blocks and in
// front matter. Mermaid reads those through its directive sanitizer, which
// blanks every real font stack, and it drops a bare themeCSS declaration. So
// Emdy lifts the styling keys out and validates them itself, for initialize()
// (which Mermaid doesn't sanitize) and for the SVG root. Every other key is
// written back where it was, for Mermaid to read as before.

export type DiagramStyleKind = 'none' | 'partial' | 'themed';

export interface DiagramStyles {
  kind: DiagramStyleKind;
  theme?: string;
  look?: string;
  /** fontFamily or themeVariables.fontFamily, else a font-family from the root
   * CSS; fontSize likewise. */
  fontFamily?: string;
  fontSize?: string;
  /** themeVariables.background, else a background or background-color from the
   * root CSS, written as normalizeColor writes it. */
  background?: string;
  /** The author's other theme variables, with Mermaid's groups of them (xyChart,
   * radar) one level deep. A color among them is written as normalizeColor writes it. */
  themeVariables?: Record<string, ThemeVariable | Record<string, ThemeVariable>>;
  /** themeCSS's ordinary rules, for Mermaid. */
  themeCSS?: string;
  /** themeCSS's bare declarations and `& { … }` bodies, for the SVG root, in
   * properties that style it where it stands. */
  rootCss?: string;
}

export type ThemeVariable = string | number | boolean;

export interface LiftedDiagram {
  /** The diagram text with the styling keys taken out. */
  source: string;
  styles: DiagramStyles;
}

/** The themes and looks Mermaid 12.1.0 knows. */
export const MERMAID_THEMES: readonly string[] = [
  'base', 'default', 'dark', 'forest', 'neutral', 'neo', 'neo-dark',
  'redux', 'redux-dark', 'redux-color', 'redux-dark-color',
];
export const MERMAID_LOOKS: readonly string[] = ['classic', 'handDrawn', 'neo'];

// Mermaid's own directive pattern and its test for an init block, so Emdy finds
// a block exactly where Mermaid does.
const DIRECTIVE = /%{2}{\s*(?:(\w+)\s*:|(\w+))\s*(?:(\w+)|((?:(?!}%{2}).|\r?\n)*))?\s*(?:}%{2})?/gi;
const INIT_TYPE = /(?:init\b)|(?:initialize\b)/;

// Front matter at the very start of the diagram text. Mermaid reads `title`,
// `displayMode` and `config` from it; only `config` holds styles.
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/;
// The same ceiling as front-matter.ts: parseYaml can block for minutes on megabytes.
const MAX_FRONT_MATTER_CHARS = 100 * 1024;

const LIFTED_KEYS = new Set(['theme', 'look', 'fontFamily', 'fontSize', 'themeVariables', 'themeCSS']);
// Keys Mermaid's sanitizer deletes from a directive; initialize() would keep them.
const UNSAFE_KEY = /^__|proto|constr/;
// Every theme variable Mermaid has is named like this; another name (a CSS
// property such as `text-align`) styles nothing and is dropped.
const VARIABLE_NAME = /^[A-Za-z][A-Za-z0-9]*$/;

// Mermaid's allowlist for directive values, plus the single quote and the
// hyphen that real font stacks need, minus the semicolon.
const SAFE_VALUE = /^[\w\s"'#%(),.-]+$/;
// One family in a font list: quoted, or words of letters, digits and hyphens.
const FONT_FAMILY = /^(?:"[^"]+"|'[^']+'|[A-Za-z0-9-]+(?: +[A-Za-z0-9-]+)*)$/;
const CSS_LENGTH = /^(?:\d+(?:\.\d+)?|\.\d+)(?:px|pt|pc|em|rem|ex|ch|vw|vh|vmin|vmax|cm|mm|in|%)$/i;
// The characters a color is written with, the slash before an alpha among
// them. A color is lifted in normalizeColor's form, so none of this text
// reaches Mermaid as written.
const COLOR_CHARS = /^[\w\s#%(),./+-]+$/;

// CSS that loads something or runs script.
const LOADS = /url\(|image-set\(|expression\(/i;
// themeCSS is dropped whole for any of that, for @import or markup, for an
// escape, which can spell any of them past these patterns, or for a character
// reference (`&#x7d;`, `&rcub;`), which the page decodes inside the SVG's
// <style> into a brace that ends Mermaid's scope. `&` alone, the root
// selector, stays.
const UNSAFE_CSS = /url\(|image-set\(|expression\(|@import|[<>\\]|&[#a-z]/i;
// An unclosed comment runs to the end, as in CSS.
const CSS_COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/g;
// Root CSS lands on the SVG element in the page, so it keeps to properties that
// change how the diagram looks and can't move it out of its place. A root font
// family or size becomes the diagram's font instead (stylesOf), since Mermaid
// measures labels in that; a weight or style it never measured would clip them.
const ROOT_PROPERTIES = new Set([
  'background', 'background-color', 'color', 'fill', 'stroke', 'opacity',
  'font-family', 'font-size',
  'border', 'border-color', 'border-width', 'border-style', 'border-radius', 'padding',
]);
// A plain number, which a root font size reads as px, as Mermaid's config does.
const PLAIN_NUMBER = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

interface SplitCss {
  root: string[];
  rules: string[];
}

/** What the lifted blocks set, the later block winning. */
interface Found {
  theme?: string;
  look?: string;
  fontFamily?: string;
  fontSize?: string;
  background?: string;
  variables: Record<string, ThemeVariable | Record<string, ThemeVariable>>;
  css?: SplitCss;
}

export function liftDiagramStyles(source: string): LiftedDiagram {
  const found: Found = { variables: {} };
  // Mermaid applies front matter first and init blocks over it.
  const front = FRONT_MATTER.exec(source);
  const frontText = front?.[0] ?? '';
  const head = front ? liftFrontMatter(front[1], found) ?? frontText : '';
  const body = liftInitBlocks(source.slice(frontText.length), found);
  return { source: head + body, styles: stylesOf(found) };
}

/** A comma-separated list of font families, each quoted or made of letters,
 * digits, spaces and hyphens. */
export function isFontList(value: unknown): value is string {
  if (typeof value !== 'string' || !SAFE_VALUE.test(value)) return false;
  const families: string[] = [];
  let quote = '';
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ',') {
      families.push(value.slice(start, i));
      start = i + 1;
    }
  }
  families.push(value.slice(start));
  return !quote && families.every((family) => FONT_FAMILY.test(family.trim()));
}

export function isCssLength(value: unknown): value is string {
  return typeof value === 'string' && CSS_LENGTH.test(value);
}

/** A color parseRgba reads (hex, rgb(), hsl(), a named color or transparent),
 * written with the characters a color uses. The diagram code judges colors with
 * parseRgba too, so a word that isn't one (`none`, `inherit`, a typo) is
 * dropped here rather than reaching a render. */
export function isColor(value: unknown): value is string {
  return typeof value === 'string' && COLOR_CHARS.test(value) && parseRgba(value) !== null;
}

/** A color as it's lifted: in normalizeColor's one form, so only what parseRgba
 * read reaches Mermaid, never the text the author wrote around it. */
function liftedColor(value: unknown): string | undefined {
  return isColor(value) ? normalizeColor(value) ?? undefined : undefined;
}

/** A string within the allowlist, a boolean or a finite number. */
export function isSafeValue(value: unknown): boolean {
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && SAFE_VALUE.test(value);
}

// Mermaid's own config gives a font size as a number of px.
function isPixelSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Whether a theme variable holds a font list, CSS length or color where its
 * name says so, and otherwise a color or a value within the allowlist that
 * loads nothing. A color is judged on its own terms, since a slash alpha is
 * outside the allowlist. */
function isValidVariable(name: string, value: unknown): value is ThemeVariable {
  if (name === 'fontFamily') return isFontList(value);
  if (name === 'fontSize') return isCssLength(value) || isPixelSize(value);
  if (name === 'background') return isColor(value);
  return isColor(value) || (isSafeValue(value) && !(typeof value === 'string' && LOADS.test(value)));
}

/** A valid variable's value as it's lifted: a color in normalizeColor's form,
 * anything else as written. A font family is never read as a color, so a font
 * named like one (`Tan`) stays a font. */
function liftedValue(name: string, value: ThemeVariable): ThemeVariable {
  return name === 'fontFamily' ? value : liftedColor(value) ?? value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The front matter with the styling keys taken out of its `config`, '' when
 * nothing is left, or null to keep it as written. */
function liftFrontMatter(yaml: string, found: Found): string | null {
  if (yaml.length > MAX_FRONT_MATTER_CHARS) return null;
  let data: unknown;
  try {
    data = parseYaml(yaml);
  } catch {
    return null;
  }
  if (!isPlainObject(data) || !isPlainObject(data.config)) return null;
  const config = liftConfig(data.config, found);
  if (!config) return null;
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key !== 'config') rest[key] = value;
    else if (Object.keys(config).length) rest[key] = config;
  }
  return Object.keys(rest).length ? `---\n${stringifyYaml(rest, { lineWidth: 0 })}---\n` : '';
}

function liftInitBlocks(text: string, found: Found): string {
  const blocks: { start: number; end: number; config: Record<string, unknown> }[] = [];
  for (const match of text.matchAll(DIRECTIVE)) {
    const args = match[4];
    if (!INIT_TYPE.test(match[1] ?? match[2] ?? '') || !args) continue;
    let config: unknown;
    try {
      // Parsed as Mermaid does: every quote becomes a double quote, then JSON.
      config = JSON.parse(args.trim().replace(/'/g, '"'));
    } catch {
      // Mermaid then ignores every init block in the diagram, so they all stay as written.
      return text;
    }
    if (isPlainObject(config)) blocks.push({ start: match.index, end: match.index + match[0].length, config });
  }

  let out = '';
  let at = 0;
  for (const { start, end, config } of blocks) {
    const rest = liftConfig(config, found);
    if (!rest) continue;
    out += text.slice(at, start);
    at = end;
    if (Object.keys(rest).length) {
      // Mermaid would turn an apostrophe into a double quote and break the JSON.
      out += `%%{init: ${JSON.stringify(rest).replace(/'/g, '\\u0027')}}%%`;
      continue;
    }
    // An emptied block at the start of its line takes its line break along.
    // Anywhere else only the block goes, as in Mermaid's own removal, so lines
    // never join and indentation never moves (a mindmap nests by it).
    if (start > 0 && text[start - 1] !== '\n') continue;
    if (text.startsWith('\r\n', end)) at += 2;
    else if (text[end] === '\n') at += 1;
  }
  return out + text.slice(at);
}

/** Takes the styling keys out of one block's settings, valid or not, and
 * returns what's left, or null when there was nothing to take. */
function liftConfig(config: Record<string, unknown>, found: Found): Record<string, unknown> | null {
  const rest: Record<string, unknown> = {};
  let lifted = false;
  for (const [key, value] of Object.entries(config)) {
    if (LIFTED_KEYS.has(key)) {
      lifted = true;
      liftKey(key, value, found);
    } else if (isPlainObject(value) && (Object.hasOwn(value, 'theme') || Object.hasOwn(value, 'look'))) {
      // A diagram type's own section can set a theme and look as well.
      lifted = true;
      const { theme, look, ...section } = value;
      if (Object.hasOwn(value, 'theme')) liftKey('theme', theme, found);
      if (Object.hasOwn(value, 'look')) liftKey('look', look, found);
      if (Object.keys(section).length) rest[key] = section;
    } else {
      rest[key] = value;
    }
  }
  return lifted ? rest : null;
}

/** Records a valid value; an invalid one is dropped. */
function liftKey(key: string, value: unknown, found: Found): void {
  switch (key) {
    case 'theme':
      if (typeof value === 'string' && MERMAID_THEMES.includes(value)) found.theme = value;
      break;
    case 'look':
      if (typeof value === 'string' && MERMAID_LOOKS.includes(value)) found.look = value;
      break;
    case 'fontFamily':
      if (isFontList(value)) found.fontFamily = value;
      break;
    case 'fontSize':
      if (isCssLength(value)) found.fontSize = value;
      else if (isPixelSize(value)) found.fontSize = `${value}px`;
      break;
    case 'themeVariables':
      if (!isPlainObject(value)) break;
      for (const [name, variable] of Object.entries(value)) {
        if (UNSAFE_KEY.test(name) || !VARIABLE_NAME.test(name)) continue;
        if (name === 'fontFamily' || name === 'fontSize') {
          liftKey(name, variable, found);
        } else if (name === 'background') {
          const color = liftedColor(variable);
          if (color) found.background = color;
        } else if (isPlainObject(variable)) {
          liftGroup(name, variable, found);
        } else if (isValidVariable(name, variable)) {
          found.variables[name] = liftedValue(name, variable);
        }
      }
      break;
    case 'themeCSS': {
      const css = typeof value === 'string' ? splitThemeCss(value) : null;
      if (css) found.css = css;
      break;
    }
  }
}

/** Mermaid keeps some theme variables in groups one level deep (xyChart,
 * radar). A group's values are checked as the top-level ones are and anything
 * nested deeper is dropped; a later block's values join an earlier block's, as
 * Mermaid merges directives. */
function liftGroup(name: string, group: Record<string, unknown>, found: Found): void {
  const valid: Record<string, ThemeVariable> = {};
  for (const [key, value] of Object.entries(group)) {
    if (!UNSAFE_KEY.test(key) && VARIABLE_NAME.test(key) && isValidVariable(key, value)) valid[key] = liftedValue(key, value);
  }
  if (!Object.keys(valid).length) return;
  const previous = found.variables[name];
  found.variables[name] = { ...(typeof previous === 'object' ? previous : {}), ...valid };
}

/** themeCSS split at its top level into declarations for the SVG root (the
 * bare ones, and the body of a rule whose selector is `&`, in the properties
 * ROOT_PROPERTIES allows) and ordinary rules, or null when it's unsafe or its
 * braces or quotes don't pair up. */
function splitThemeCss(css: string): SplitCss | null {
  // Comments go first, so a brace or quote inside one can't mislead the scan.
  const text = css.replace(CSS_COMMENT, ' ');
  if (UNSAFE_CSS.test(text)) return null;
  const root: string[] = [];
  const rules: string[] = [];
  // At the top level, a declaration is for the root; anything else stays a rule.
  const statement = (piece: string, ended: boolean) => {
    const trimmed = piece.trim();
    if (trimmed.includes(':')) {
      if (isRootDeclaration(trimmed)) root.push(trimmed);
    } else if (trimmed) {
      rules.push(ended ? `${trimmed};` : trimmed);
    }
  };
  let depth = 0;
  let start = 0; // where the current top-level piece starts
  let open = 0; // the `{` of the current top-level rule
  let nested = false; // whether that rule holds a rule
  let cuts: number[] = []; // its `;`s
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      // A string can't hold a line break in CSS, and without escapes it ends
      // at the next quote of its kind.
      const end = text.indexOf(c, i + 1);
      if (end === -1 || /[\n\r\f]/.test(text.slice(i, end))) return null;
      i = end;
    } else if (c === '{') {
      if (depth === 0) {
        open = i;
        nested = false;
        cuts = [];
      } else {
        nested = true;
      }
      depth++;
    } else if (c === '}') {
      if (--depth < 0) return null;
      if (depth === 0) {
        if (!nested && text.slice(start, open).trim() === '&') root.push(...declarations(text, open + 1, i, cuts));
        else rules.push(text.slice(start, i + 1).trim());
        start = i + 1;
      }
    } else if (c === ';') {
      if (depth === 0) {
        statement(text.slice(start, i), true);
        start = i + 1;
      } else if (depth === 1) {
        cuts.push(i);
      }
    }
  }
  if (depth !== 0) return null;
  statement(text.slice(start), false);
  return { root, rules };
}

function declarations(text: string, from: number, to: number, cuts: number[]): string[] {
  const pieces: string[] = [];
  let at = from;
  for (const cut of [...cuts, to]) {
    pieces.push(text.slice(at, cut).trim());
    at = cut + 1;
  }
  return pieces.filter((piece) => piece.includes(':') && isRootDeclaration(piece));
}

function propertyOf(declaration: string): string {
  return declaration.slice(0, declaration.indexOf(':')).trim().toLowerCase();
}

function isRootDeclaration(declaration: string): boolean {
  return ROOT_PROPERTIES.has(propertyOf(declaration));
}

/** A declaration's value, without !important. */
function valueOf(declaration: string): string {
  return declaration.slice(declaration.indexOf(':') + 1).replace(/!\s*important\s*$/i, '').trim();
}

/** The value of a background or background-color declaration, without !important. */
function backgroundOf(declaration: string): string | undefined {
  const property = propertyOf(declaration);
  if (property !== 'background' && property !== 'background-color') return undefined;
  return valueOf(declaration);
}

function stylesOf(found: Found): DiagramStyles {
  // A root font family or size is the diagram's font unless the author set one
  // elsewhere; either way it leaves the root, where Mermaid never measured it.
  let fontFamily = found.fontFamily;
  let fontSize = found.fontSize;
  let rootFamily: string | undefined;
  let rootSize: string | undefined;
  let root = (found.css?.root ?? []).filter((declaration) => {
    const property = propertyOf(declaration);
    if (property === 'font-family') {
      const value = valueOf(declaration);
      if (isFontList(value)) rootFamily = value;
      return false;
    }
    if (property === 'font-size') {
      const value = valueOf(declaration);
      if (isCssLength(value)) rootSize = value;
      else if (PLAIN_NUMBER.test(value) && Number(value) > 0) rootSize = `${value}px`;
      return false;
    }
    return true;
  });
  fontFamily ??= rootFamily;
  fontSize ??= rootSize;
  let background = found.background;
  if (background !== undefined) {
    // One source for the surface: an explicit variable wins over the CSS.
    root = root.filter((declaration) => backgroundOf(declaration) === undefined);
  } else {
    for (const declaration of root) {
      const color = liftedColor(backgroundOf(declaration));
      if (color) background = color;
    }
  }
  const variables = Object.keys(found.variables).length ? found.variables : undefined;
  const themeCSS = found.css?.rules.length ? found.css.rules.join(' ') : undefined;
  const rootCss = root.length ? root.join('; ') : undefined;
  const themed = found.theme !== undefined || found.look !== undefined || variables !== undefined;
  // Anything else lifted is partial: `none` means nothing was.
  const partial = [fontFamily, fontSize, background, themeCSS, rootCss].some((value) => value !== undefined);

  const styles: DiagramStyles = { kind: themed ? 'themed' : partial ? 'partial' : 'none' };
  if (found.theme) styles.theme = found.theme;
  if (found.look) styles.look = found.look;
  if (fontFamily) styles.fontFamily = fontFamily;
  if (fontSize) styles.fontSize = fontSize;
  if (background) styles.background = background;
  if (variables) styles.themeVariables = variables;
  if (themeCSS) styles.themeCSS = themeCSS;
  if (rootCss) styles.rootCss = rootCss;
  return styles;
}
