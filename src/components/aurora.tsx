import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import { gradientCss, useAppearance, useTheme, useThemeName } from '@/theme';

/** Compatibility hooks for callers that previously kept the decorative backdrop awake. */
export function wakeAurora() {}
export function useAuroraAwake(_active: boolean) {}

/**
 * The canvas behind every tab: the theme's background, or the user's own backdrop (a colour, a
 * gradient or a picture they chose; src/theme/appearance.ts) when they set one.
 */
export function Aurora(_props: { shift?: SharedValue<number> } = {}) {
  const c = useTheme();
  const name = useThemeName();
  const backdrop = useAppearance().backdrop?.[name];
  if (backdrop?.kind === 'gradient') {
    return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, experimental_backgroundImage: gradientCss(backdrop) }]} />;
  }
  if (backdrop?.kind === 'image') {
    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
        <Image source={{ uri: backdrop.uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} />
        {backdrop.dim ? <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, opacity: backdrop.dim }]} /> : null}
      </View>
    );
  }
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: backdrop?.kind === 'color' ? backdrop.color : c.bg }]} />;
}
