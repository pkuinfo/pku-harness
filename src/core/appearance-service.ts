import type { AppearanceService, AppearanceValue } from '@pku-harness/sdk';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Appearance as SystemAppearance } from 'react-native';

import {
  APPEARANCE_TOKENS,
  getAppearance,
  getThemePreference,
  setAppearance,
  setThemePreference,
  themes,
  type Appearance,
} from '@/theme';
import { newId } from '@/core/agent/session/chat-store';

/** Longest side of a backdrop picture: sharp on a phone, small on disk. */
const BACKDROP_MAX_PX = 2400;

const backdropDir = () => new Directory(Paths.document, 'backdrops');

/**
 * The `appearance` host service (sdk appearance.ts) over the app's appearance store
 * (src/theme/appearance.ts). Backdrop pictures live in documents/backdrops; the ones no longer
 * used are deleted whenever a new appearance is set.
 */
export const appearanceService: AppearanceService = {
  get: async () => {
    const pref = getThemePreference();
    return {
      appearance: getAppearance() as AppearanceValue,
      showing: pref === 'system' ? (SystemAppearance.getColorScheme() === 'light' ? 'light' : 'dark') : pref,
      tokens: { ...APPEARANCE_TOKENS },
      defaults: { light: { ...themes.light }, dark: { ...themes.dark } },
    };
  },
  set: async (next) => {
    setAppearance(next as Appearance);
    pruneBackdrops(next as Appearance);
    return { applied: true };
  },
  reset: async () => resetAppearance(),
  pickBackdropImage: async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, exif: false });
    if (res.canceled || !res.assets[0]) return null;
    const asset = res.assets[0];
    const ctx = ImageManipulator.manipulate(asset.uri);
    const scale = BACKDROP_MAX_PX / Math.max(asset.width, asset.height);
    if (scale < 1) ctx.resize({ width: Math.round(asset.width * scale), height: Math.round(asset.height * scale) });
    const saved = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
    const dir = backdropDir();
    dir.create({ idempotent: true, intermediates: true });
    const out = new File(dir, `${newId()}.jpg`);
    new File(saved.uri).moveSync(out);
    return { uri: out.uri };
  },
};

/**
 * Back to the default look, whatever was changed: built-in colours, no backdrop, light/dark
 * following the system. The recovery for a broken or ugly theme (theme__reset, /reset-look);
 * needs no model, so it works even when the theme makes the chat hard to read.
 */
export function resetAppearance(): { reset: true } {
  setAppearance({});
  setThemePreference('system');
  pruneBackdrops({});
  return { reset: true };
}

/** Delete backdrop pictures that [kept] no longer shows. */
function pruneBackdrops(kept: Appearance) {
  try {
    const used = new Set(Object.values(kept.backdrop ?? {}).flatMap((b) => (b?.kind === 'image' ? [b.uri] : [])));
    const dir = backdropDir();
    if (!dir.exists) return;
    for (const f of dir.list()) if (f instanceof File && !used.has(f.uri)) f.delete();
  } catch (e) {
    console.warn('backdrop cleanup failed', e);
  }
}
