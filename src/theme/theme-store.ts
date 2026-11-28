import { useSyncExternalStore } from 'react';
import { useColorScheme } from 'react-native';
import { Uniwind } from 'uniwind';

import { useAppearance } from './appearance';
import { courseColors, themes, type ThemeColors, type ThemeName } from './colors';

export type ThemePreference = 'system' | ThemeName;

let preference: ThemePreference = 'system';
const listeners = new Set<() => void>();

/** Set the user's theme preference. Persisted by the settings store (src/core/store). */
export function setThemePreference(next: ThemePreference) {
  preference = next;
  // Keep Uniwind's theme (classNames' dark:/light: variables) in step with ours.
  Uniwind.setTheme(next);
  listeners.forEach((l) => l());
}

export function getThemePreference() {
  return preference;
}

export function subscribeThemePreference(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useThemePreference() {
  return useSyncExternalStore(subscribeThemePreference, getThemePreference);
}

export function useThemeName(): ThemeName {
  const pref = useThemePreference();
  const system = useColorScheme();
  if (pref !== 'system') return pref;
  return system === 'light' ? 'light' : 'dark';
}

/** Active semantic colours: the built-in theme with the user's own colours on top (./appearance.ts). */
export function useTheme(): ThemeColors {
  const name = useThemeName();
  const own = useAppearance().colors?.[name];
  if (!own) return themes[name];
  // One object per override set, so consumers' memo deps stay stable between renders.
  let merged = mergedCache.get(own);
  if (!merged) mergedCache.set(own, (merged = { ...themes[name], ...own }));
  return merged;
}

const mergedCache = new WeakMap<object, ThemeColors>();

/** Timetable course colour for a palette index. */
export function useCourseColor(index: number) {
  const list = courseColors[useThemeName()];
  return list[((index % list.length) + list.length) % list.length];
}
