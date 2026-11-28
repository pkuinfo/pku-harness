import { useSyncExternalStore } from 'react';
import { Uniwind } from 'uniwind';

import { themes, type ThemeColors, type ThemeName } from './colors';

/**
 * The user's own look, made by them or by the agent (the theme plugin, plugins/plugins/theme):
 * colour overrides per light/dark theme and a backdrop behind every tab. Layered over the
 * built-in tokens (src/theme/colors.ts), checked for contrast before it applies, reset in one
 * call. Applied to both the JS tokens (`useTheme`) and Uniwind's classNames (CSS variables).
 * Persisted by src/core/boot.ts.
 */

/** Tokens a theme may set, with what each colours (the agent reads this list). */
export const APPEARANCE_TOKENS = {
  bg: 'page background behind everything',
  surface: 'cards and list rows',
  surface2: 'raised parts inside a card, inputs',
  surface3: 'pressed states, highest surface',
  elevated: 'sheets, menus, the tab bar (opaque)',
  border: 'hairlines and card edges',
  text: 'main text',
  textMuted: 'secondary text',
  textFaint: 'captions, placeholders',
  accent: 'links, selected states, highlights',
  accentMuted: 'tinted background of accent chips',
  onAccent: 'text on accent fills',
  brand: 'filled primary buttons',
  onBrand: 'text on primary buttons',
  up: 'success, gains',
  upMuted: 'tinted success background',
  down: 'errors, losses',
  downMuted: 'tinted error background',
  warn: 'warnings',
  warnMuted: 'tinted warning background',
  info: 'information',
  infoMuted: 'tinted information background',
  glow: 'soft glow behind the active task',
  scrim: 'dim layer behind sheets',
} as const satisfies Record<keyof ThemeColors, string>;

export type AppearanceToken = keyof typeof APPEARANCE_TOKENS;
export type ColorOverrides = Partial<Record<AppearanceToken, string>>;

export type Backdrop =
  | { kind: 'color'; color: string }
  /** Two to four stops, top to bottom unless `angle` (degrees, CSS convention) says otherwise. */
  | { kind: 'gradient'; colors: string[]; angle?: number }
  /** A picture the user chose, copied into the app's documents; `dim` (0–0.8) darkens it for legibility. */
  | { kind: 'image'; uri: string; dim?: number };

export type Appearance = {
  /** What the user or agent called it ("未名湖", "Midnight"). */
  name?: string;
  colors?: Partial<Record<ThemeName, ColorOverrides>>;
  backdrop?: Partial<Record<ThemeName, Backdrop>>;
};

/** Uniwind's CSS variable for each token that classNames use (src/global.css). */
const CSS_VARS: Partial<Record<AppearanceToken, string>> = {
  bg: '--color-bg',
  surface: '--color-surface',
  surface2: '--color-surface-2',
  surface3: '--color-surface-3',
  elevated: '--color-elevated',
  border: '--color-edge',
  text: '--color-fg',
  textMuted: '--color-fg-muted',
  textFaint: '--color-fg-faint',
  accent: '--color-accent',
  accentMuted: '--color-accent-muted',
  brand: '--color-brand',
  onBrand: '--color-on-brand',
  up: '--color-up',
  upMuted: '--color-up-muted',
  down: '--color-down',
  downMuted: '--color-down-muted',
  warn: '--color-warn',
  warnMuted: '--color-warn-muted',
  info: '--color-info',
  infoMuted: '--color-info-muted',
};

// ---------- colours ----------

type Rgba = { r: number; g: number; b: number; a: number };

/** #rgb, #rrggbb, #rrggbbaa, rgb(r, g, b) or rgba(r, g, b, a); null otherwise. */
export function parseColor(value: string): Rgba | null {
  const v = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(v);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  const fn = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d+|1\.0+))?\s*\)$/.exec(v);
  if (fn) {
    const [r, g, b] = [fn[1], fn[2], fn[3]].map(Number);
    if ([r, g, b].some((c) => c > 255)) return null;
    return { r, g, b, a: fn[4] === undefined ? 1 : Number(fn[4]) };
  }
  return null;
}

/** [fg] painted over [bg] (alpha compositing), opaque. */
function over(fg: Rgba, bg: Rgba): Rgba {
  const mix = (f: number, b: number) => f * fg.a + b * (1 - fg.a);
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a: 1 };
}

function luminance({ r, g, b }: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio of [fg] on [bg] (bg made opaque over [base]). */
export function contrast(fg: string, bg: string, base = '#000000'): number {
  const f = parseColor(fg);
  const b0 = parseColor(bg);
  const root = parseColor(base);
  if (!f || !b0 || !root) return 0;
  const b = over(b0, root);
  const [l1, l2] = [luminance(over(f, b)), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Pairs that must stay readable: [text token, background token, minimum ratio]. */
const READABLE: [AppearanceToken, AppearanceToken, number][] = [
  ['text', 'bg', 4.5],
  ['text', 'surface', 4.5],
  ['textMuted', 'bg', 3],
  ['onBrand', 'brand', 4.5],
  ['onAccent', 'accent', 3],
  ['accent', 'bg', 3],
];

/** The built-in colours of [theme] with [overrides] on top. */
export function mergeColors(theme: ThemeName, overrides?: ColorOverrides): ThemeColors {
  return { ...themes[theme], ...(overrides ?? {}) };
}

export type AppearanceProblem = { theme?: ThemeName; token?: string; problem: string };

/** What is wrong with [a]; empty when it can be applied. */
export function checkAppearance(a: Appearance): AppearanceProblem[] {
  const problems: AppearanceProblem[] = [];
  for (const theme of ['light', 'dark'] as ThemeName[]) {
    const o = a.colors?.[theme];
    for (const [token, value] of Object.entries(o ?? {})) {
      if (!(token in APPEARANCE_TOKENS)) problems.push({ theme, token, problem: 'unknown token' });
      else if (typeof value !== 'string' || !parseColor(value)) problems.push({ theme, token, problem: `not a colour: ${value} (use #rrggbb or rgba())` });
    }
    if (problems.length) continue;
    const c = mergeColors(theme, o);
    for (const [fg, bg, min] of READABLE) {
      const ratio = contrast(c[fg], c[bg], c.bg);
      if (ratio < min) problems.push({ theme, token: fg, problem: `${fg} on ${bg} has contrast ${ratio.toFixed(2)}, needs ${min}` });
    }
    const d = a.backdrop?.[theme];
    if (d?.kind === 'color' && !parseColor(d.color)) problems.push({ theme, token: 'backdrop', problem: `not a colour: ${d.color}` });
    if (d?.kind === 'gradient' && (d.colors.length < 2 || d.colors.length > 4 || d.colors.some((x) => !parseColor(x))))
      problems.push({ theme, token: 'backdrop', problem: 'a gradient needs 2–4 colours (#rrggbb or rgba())' });
    if (d?.kind === 'image' && (!d.uri.startsWith('file://') || (d.dim ?? 0) < 0 || (d.dim ?? 0) > 0.8))
      problems.push({ theme, token: 'backdrop', problem: 'an image backdrop is a file the user picked; dim is 0–0.8' });
  }
  return problems;
}

/** CSS variables for Uniwind: [theme]'s built-in values with [overrides] on top. */
export function cssVariables(theme: ThemeName, overrides?: ColorOverrides): Record<string, string> {
  const c = mergeColors(theme, overrides);
  const vars: Record<string, string> = {};
  for (const [token, name] of Object.entries(CSS_VARS)) vars[name!] = c[token as AppearanceToken];
  return vars;
}

/** The CSS gradient string for a backdrop gradient (React Native's `experimental_backgroundImage`). */
export function gradientCss(d: Extract<Backdrop, { kind: 'gradient' }>): string {
  return `linear-gradient(${d.angle ?? 180}deg, ${d.colors.join(', ')})`;
}

// ---------- store ----------

let current: Appearance = {};
const listeners = new Set<() => void>();

function applyCss(a: Appearance) {
  for (const theme of ['light', 'dark'] as ThemeName[]) Uniwind.updateCSSVariables(theme, cssVariables(theme, a.colors?.[theme]));
}

/**
 * Apply [next] (replaces the whole appearance; pass {} for the built-in look). Throws with the
 * problems when it isn't readable, and nothing changes then.
 */
export function setAppearance(next: Appearance) {
  const problems = checkAppearance(next);
  if (problems.length) throw new AppearanceError(problems);
  current = next;
  applyCss(next);
  listeners.forEach((l) => l());
}

export class AppearanceError extends Error {
  constructor(readonly problems: AppearanceProblem[]) {
    super(problems.map((p) => `${p.theme ? `${p.theme}: ` : ''}${p.problem}`).join('; '));
  }
}

export const getAppearance = () => current;

export function subscribeAppearance(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useAppearance = () => useSyncExternalStore(subscribeAppearance, getAppearance);
