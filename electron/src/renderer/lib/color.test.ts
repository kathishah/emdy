import { describe, it, expect } from 'vitest';
import { normalizeColor, parseRgba, toHex } from './color';

describe('parseRgba', () => {
  it('reads every hex length, with and without alpha', () => {
    expect(parseRgba('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseRgba('#0f08')).toEqual({ r: 0, g: 255, b: 0, a: 136 / 255 });
    expect(parseRgba('#D47418')).toEqual({ r: 212, g: 116, b: 24, a: 1 });
    expect(parseRgba('#B020E040')).toEqual({ r: 176, g: 32, b: 224, a: 64 / 255 });
  });

  it('reads comma and space rgb()/rgba() syntax, including percentages', () => {
    expect(parseRgba('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseRgba('rgb(10 20 30 / 50%)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseRgba('rgb(100% 0% 0%)')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
  });

  it('reads the CSS named colors in any case, and transparent', () => {
    expect(parseRgba('white')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseRgba('WHITE')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseRgba('rebeccapurple')).toEqual({ r: 102, g: 51, b: 153, a: 1 });
    expect(parseRgba('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });

  it('reads hsl()/hsla() in the space and the comma syntax, with channels left unrounded', () => {
    expect(parseRgba('hsl(0 100% 50%)')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(parseRgba('hsl(120, 100%, 25%)')).toEqual({ r: 0, g: 127.5, b: 0, a: 1 });
    expect(parseRgba('hsla(240 100% 50% / 0.5)')).toEqual({ r: 0, g: 0, b: 255, a: 0.5 });
    expect(parseRgba('hsla(240deg, 100%, 50%, 50%)')).toEqual({ r: 0, g: 0, b: 255, a: 0.5 });
    expect(parseRgba('hsl(-120 100% 50%)')).toEqual({ r: 0, g: 0, b: 255, a: 1 });
    expect(parseRgba('hsl(0 150% 50%)')).toEqual(parseRgba('hsl(0 100% 50%)'));
  });

  it('returns null for forms it does not handle', () => {
    expect(parseRgba('#12345')).toBeNull();
    expect(parseRgba('oklch(60% 0.1 30)')).toBeNull();
    expect(parseRgba('hsl(1turn 100% 50%)')).toBeNull();
    expect(parseRgba('hsl(120 100 50)')).toBeNull();
    for (const word of ['whiet', 'none', 'inherit', 'constructor']) expect(parseRgba(word), word).toBeNull();
  });

  it('reads a channel or an alpha only as a whole number, between separators of one kind', () => {
    expect(parseRgba('rgb(1, 2, 3, 0.5x)')).toBeNull();
    expect(parseRgba('hsl(120 100%, 50%)')).toBeNull();
    expect(parseRgba('rgb(10px 20 30)')).toBeNull();
    expect(parseRgba('rgb(1 2 3 4)')).toBeNull();
    expect(parseRgba('rgba(1, 2, 3 / 0.5)')).toBeNull();
  });
});

describe('normalizeColor', () => {
  it('writes an opaque color as #rrggbb and any other as rgba() with whole channels', () => {
    expect(normalizeColor('WHITE')).toBe('#ffffff');
    expect(normalizeColor('hsl(0 100% 50%)')).toBe('#ff0000');
    expect(normalizeColor('hsl(120, 100%, 25%)')).toBe('#008000');
    expect(normalizeColor('rgba(1,2,3,0.5)')).toBe('rgba(1, 2, 3, 0.5)');
    expect(normalizeColor('transparent')).toBe('rgba(0, 0, 0, 0)');
    expect(normalizeColor('#0f08')).toBe('rgba(0, 255, 0, 0.533)');
  });

  it('returns null for what parseRgba refuses', () => {
    expect(normalizeColor('hsla(240,100%,50%,0.5x)')).toBeNull();
    expect(normalizeColor('none')).toBeNull();
  });
});

describe('toHex', () => {
  it('rounds and clamps channels', () => {
    expect(toHex(127.5, 300, -4)).toBe('#80ff00');
  });
});
