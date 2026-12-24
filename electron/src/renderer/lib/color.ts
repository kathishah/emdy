// Color string parsing shared by the clipboard export (copy-html) and the
// Mermaid diagram code, so both accept the same forms: hex, rgb(), hsl() and
// the CSS named colors.

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Parse an authored color string into r/g/b/a. It covers only the sRGB forms
 * it can do correctly: `#rgb`/`#rgba`/`#rrggbb`/`#rrggbbaa`;
 * `rgb()`/`rgba()` — including percent channels (`50%` → 127.5), percent
 * alpha (`50%` → 0.5), and either comma separation or space separation with
 * the slash alpha (`rgb(10 20 30 / .5)`), never a mix; `hsl()`/`hsla()` in the
 * same two syntaxes, with the hue in degrees (bare or `deg`) and saturation
 * and lightness as percentages; and the CSS named colors and `transparent`, in
 * any case. Every channel and alpha must be a whole number, so `0.5x` isn't
 * read as 0.5. Channels are left unrounded (`hsl(120, 100%, 25%)` → g 127.5)
 * for toHex to round. Alpha is clamped to [0,1]. Returns null for oklch/lab and
 * anything else; callers that need those resolve them through a canvas first
 * (see copy-html's normalizeViaCanvas). */
export function parseRgba(value: string): Rgba | null {
  const s = value.trim();

  const hex = /^#([0-9a-fA-F]+)$/.exec(s);
  if (hex) {
    const h = hex[1];
    const dbl = (c: string) => parseInt(c + c, 16);
    if (h.length === 3) return { r: dbl(h[0]), g: dbl(h[1]), b: dbl(h[2]), a: 1 };
    if (h.length === 4) return { r: dbl(h[0]), g: dbl(h[1]), b: dbl(h[2]), a: dbl(h[3]) / 255 };
    if (h.length === 6)
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: 1,
      };
    if (h.length === 8)
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: parseInt(h.slice(6, 8), 16) / 255,
      };
    return null;
  }

  const rgb = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (rgb) {
    const args = splitArgs(rgb[1]);
    if (!args || !args.values.every((v) => NUMBER.test(v))) return null;
    // A channel is either 0-255 or a percentage of 255.
    const [r, g, b] = args.values.map((p) => (p.endsWith('%') ? (parseFloat(p) / 100) * 255 : parseFloat(p)));
    const a = alphaOf(args.alpha);
    return a === null ? null : { r, g, b, a };
  }

  const hsl = /^hsla?\(([^)]+)\)$/i.exec(s);
  if (hsl) return parseHsl(hsl[1]);

  const name = s.toLowerCase();
  if (name === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const named = NAMED_COLORS.get(name);
  if (named !== undefined) return { r: named >> 16, g: (named >> 8) & 0xff, b: named & 0xff, a: 1 };

  return null;
}

// A whole CSS number, which is what a channel or an alpha must be (a
// percentage where `%` is allowed): a value that only starts like one, such as
// `0.5x`, isn't read as one.
const NUMBER_TEXT = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?`;
const NUMBER = new RegExp(`^${NUMBER_TEXT}%?$`, 'i');
// A hue in degrees, bare or with `deg`; saturation and lightness as percentages.
const HUE = new RegExp(`^(${NUMBER_TEXT})(?:deg)?$`, 'i');
const PERCENT = new RegExp(`^(${NUMBER_TEXT})%$`, 'i');

/** A color function's arguments: three separated by commas with an optional
 * fourth for the alpha, or three separated by spaces with an optional
 * `/ alpha`. Null for mixed separators or the wrong count. */
function splitArgs(args: string): { values: string[]; alpha?: string } | null {
  const [body, slashAlpha, ...extra] = args.split('/');
  if (extra.length) return null;
  if (body.includes(',')) {
    const values = body.split(',').map((v) => v.trim());
    if (slashAlpha !== undefined || values.length < 3 || values.length > 4) return null;
    if (values.some((v) => !v || /\s/.test(v))) return null;
    return { values: values.slice(0, 3), alpha: values[3] };
  }
  const values = body.trim().split(/\s+/);
  return values.length === 3 ? { values, alpha: slashAlpha?.trim() } : null;
}

/** The alpha in [0,1]: 1 when there is none, null when it isn't a whole number
 * or percentage. */
function alphaOf(alpha: string | undefined): number | null {
  if (alpha === undefined) return 1;
  if (!NUMBER.test(alpha)) return null;
  const a = alpha.endsWith('%') ? parseFloat(alpha) / 100 : parseFloat(alpha);
  return Math.max(0, Math.min(1, a)); // clamp alpha to [0,1]
}

/** hsl()'s arguments: the hue in degrees, saturation and lightness as
 * percentages, and the alpha as in rgb(). */
function parseHsl(args: string): Rgba | null {
  const split = splitArgs(args);
  if (!split) return null;
  const hue = HUE.exec(split.values[0]);
  const saturation = PERCENT.exec(split.values[1]);
  const lightness = PERCENT.exec(split.values[2]);
  const a = alphaOf(split.alpha);
  if (!hue || !saturation || !lightness || a === null) return null;
  const { r, g, b } = hslToRgb(parseFloat(hue[1]), parseFloat(saturation[1]) / 100, parseFloat(lightness[1]) / 100);
  // A hue too large to turn into degrees comes out as NaN.
  if ([r, g, b].some((n) => Number.isNaN(n))) return null;
  return { r, g, b, a };
}

/** CSS Color 4's conversion: the hue in degrees, saturation and lightness as
 * 0..1 (clamped, as CSS does), channels as 0..255. */
function hslToRgb(hue: number, saturation: number, lightness: number): { r: number; g: number; b: number } {
  const s = Math.max(0, Math.min(1, saturation));
  const l = Math.max(0, Math.min(1, lightness));
  const h = ((hue % 360) + 360) % 360;
  const amount = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return (l - amount * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
  };
  return { r: channel(0), g: channel(8), b: channel(4) };
}

export function toHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const h = (n: number) => clamp(n).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** A color parseRgba reads, written one way: `#rrggbb` when it's opaque, else
 * `rgba(r, g, b, a)` with whole channels and the alpha to three decimals. Null
 * for anything parseRgba can't read. */
export function normalizeColor(value: string): string | null {
  const color = parseRgba(value);
  if (!color) return null;
  const a = Math.round(color.a * 1000) / 1000;
  if (a === 1) return toHex(color.r, color.g, color.b);
  const channel = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `rgba(${channel(color.r)}, ${channel(color.g)}, ${channel(color.b)}, ${a})`;
}

// CSS Color Level 4's named colors, as 0xRRGGBB. A Map, so a word like
// `constructor` finds nothing instead of a property every object has.
const NAMED_COLORS = new Map<string, number>(
  Object.entries({
    aliceblue: 0xf0f8ff, antiquewhite: 0xfaebd7, aqua: 0x00ffff, aquamarine: 0x7fffd4, azure: 0xf0ffff,
    beige: 0xf5f5dc, bisque: 0xffe4c4, black: 0x000000, blanchedalmond: 0xffebcd, blue: 0x0000ff,
    blueviolet: 0x8a2be2, brown: 0xa52a2a, burlywood: 0xdeb887, cadetblue: 0x5f9ea0,
    chartreuse: 0x7fff00, chocolate: 0xd2691e, coral: 0xff7f50, cornflowerblue: 0x6495ed,
    cornsilk: 0xfff8dc, crimson: 0xdc143c, cyan: 0x00ffff, darkblue: 0x00008b, darkcyan: 0x008b8b,
    darkgoldenrod: 0xb8860b, darkgray: 0xa9a9a9, darkgreen: 0x006400, darkgrey: 0xa9a9a9,
    darkkhaki: 0xbdb76b, darkmagenta: 0x8b008b, darkolivegreen: 0x556b2f, darkorange: 0xff8c00,
    darkorchid: 0x9932cc, darkred: 0x8b0000, darksalmon: 0xe9967a, darkseagreen: 0x8fbc8f,
    darkslateblue: 0x483d8b, darkslategray: 0x2f4f4f, darkslategrey: 0x2f4f4f, darkturquoise: 0x00ced1,
    darkviolet: 0x9400d3, deeppink: 0xff1493, deepskyblue: 0x00bfff, dimgray: 0x696969,
    dimgrey: 0x696969, dodgerblue: 0x1e90ff, firebrick: 0xb22222, floralwhite: 0xfffaf0,
    forestgreen: 0x228b22, fuchsia: 0xff00ff, gainsboro: 0xdcdcdc, ghostwhite: 0xf8f8ff,
    gold: 0xffd700, goldenrod: 0xdaa520, gray: 0x808080, green: 0x008000, greenyellow: 0xadff2f,
    grey: 0x808080, honeydew: 0xf0fff0, hotpink: 0xff69b4, indianred: 0xcd5c5c, indigo: 0x4b0082,
    ivory: 0xfffff0, khaki: 0xf0e68c, lavender: 0xe6e6fa, lavenderblush: 0xfff0f5, lawngreen: 0x7cfc00,
    lemonchiffon: 0xfffacd, lightblue: 0xadd8e6, lightcoral: 0xf08080, lightcyan: 0xe0ffff,
    lightgoldenrodyellow: 0xfafad2, lightgray: 0xd3d3d3, lightgreen: 0x90ee90, lightgrey: 0xd3d3d3,
    lightpink: 0xffb6c1, lightsalmon: 0xffa07a, lightseagreen: 0x20b2aa, lightskyblue: 0x87cefa,
    lightslategray: 0x778899, lightslategrey: 0x778899, lightsteelblue: 0xb0c4de,
    lightyellow: 0xffffe0, lime: 0x00ff00, limegreen: 0x32cd32, linen: 0xfaf0e6, magenta: 0xff00ff,
    maroon: 0x800000, mediumaquamarine: 0x66cdaa, mediumblue: 0x0000cd, mediumorchid: 0xba55d3,
    mediumpurple: 0x9370db, mediumseagreen: 0x3cb371, mediumslateblue: 0x7b68ee,
    mediumspringgreen: 0x00fa9a, mediumturquoise: 0x48d1cc, mediumvioletred: 0xc71585,
    midnightblue: 0x191970, mintcream: 0xf5fffa, mistyrose: 0xffe4e1, moccasin: 0xffe4b5,
    navajowhite: 0xffdead, navy: 0x000080, oldlace: 0xfdf5e6, olive: 0x808000, olivedrab: 0x6b8e23,
    orange: 0xffa500, orangered: 0xff4500, orchid: 0xda70d6, palegoldenrod: 0xeee8aa,
    palegreen: 0x98fb98, paleturquoise: 0xafeeee, palevioletred: 0xdb7093, papayawhip: 0xffefd5,
    peachpuff: 0xffdab9, peru: 0xcd853f, pink: 0xffc0cb, plum: 0xdda0dd, powderblue: 0xb0e0e6,
    purple: 0x800080, rebeccapurple: 0x663399, red: 0xff0000, rosybrown: 0xbc8f8f, royalblue: 0x4169e1,
    saddlebrown: 0x8b4513, salmon: 0xfa8072, sandybrown: 0xf4a460, seagreen: 0x2e8b57,
    seashell: 0xfff5ee, sienna: 0xa0522d, silver: 0xc0c0c0, skyblue: 0x87ceeb, slateblue: 0x6a5acd,
    slategray: 0x708090, slategrey: 0x708090, snow: 0xfffafa, springgreen: 0x00ff7f,
    steelblue: 0x4682b4, tan: 0xd2b48c, teal: 0x008080, thistle: 0xd8bfd8, tomato: 0xff6347,
    turquoise: 0x40e0d0, violet: 0xee82ee, wheat: 0xf5deb3, white: 0xffffff, whitesmoke: 0xf5f5f5,
    yellow: 0xffff00, yellowgreen: 0x9acd32,
  })
);
