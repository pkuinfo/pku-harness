import { describe, expect, mock, test } from 'bun:test';

mock.module('uniwind', () => ({ Uniwind: { updateCSSVariables: () => {}, setTheme: () => {} } }));

const { checkAppearance, contrast, cssVariables, parseColor } = await import('./appearance');
const { PRESETS } = await import('../../plugins/plugins/theme/src/presets');

describe('colours', () => {
  test('parses hex and rgba', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('rgba(240, 96, 107, 0.14)')).toEqual({ r: 240, g: 96, b: 107, a: 0.14 });
    expect(parseColor('red')).toBeNull();
    expect(parseColor('rgb(300, 0, 0)')).toBeNull();
  });

  test('contrast follows WCAG', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
    expect(contrast('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });
});

describe('checkAppearance', () => {
  test('the built-in look passes', () => expect(checkAppearance({})).toEqual([]));

  test('refuses unreadable text, unknown tokens and non-colours', () => {
    expect(checkAppearance({ colors: { dark: { text: '#202020' } } }).some((p) => p.token === 'text')).toBe(true);
    expect(checkAppearance({ colors: { light: { nope: '#000' } as never } })[0].problem).toBe('unknown token');
    expect(checkAppearance({ colors: { light: { accent: 'blue' } } })[0].problem).toContain('not a colour');
    expect(checkAppearance({ backdrop: { dark: { kind: 'gradient', colors: ['#000'] } } })).toHaveLength(1);
    expect(checkAppearance({ backdrop: { dark: { kind: 'image', uri: 'https://example.com/x.jpg' } } })).toHaveLength(1);
  });

  test('every ready-made look is readable', () => {
    for (const [id, p] of Object.entries(PRESETS)) expect([id, checkAppearance(p.appearance as never)]).toEqual([id, []]);
  });

  test('overrides reach the CSS variables', () => {
    expect(cssVariables('dark', { accent: '#5AA9E6' })['--color-accent']).toBe('#5AA9E6');
    expect(cssVariables('light')['--color-bg']).toBe('#FAFAF9');
  });
});
