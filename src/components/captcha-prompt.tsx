import { RNHostView } from '@expo/ui';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { clickWordAnswer, CLICK_WORD_BOX, toReferencePoints, type Point } from '@/core/captcha/click-word';
import { captchaPrompt, installCaptchaPrompt, useCaptchaRequest, type CaptchaRequest } from '@/core/captcha/prompt';
import { useT } from '@/i18n';
import { spacing, useTheme } from '@/theme';
import { transitions } from '@/theme/transitions';
import { cx } from '@/utils/cx';
import { haptics } from '@/utils/haptics';

import { Button } from './button';
import { Icon } from './icon';
import { NativeSheet } from './native-sheet';
import { Text } from './text';

const CURVE = { borderCurve: 'continuous' } as const;
/** Material 3's maximum bottom-sheet width (dp), as the other sheets. */
const SHEET_MAX_WIDTH = 640;
/** Side padding of the sheet's content (px-6). */
const GUTTER = spacing.xl;
/** The picture is never shown larger than this (dp), so the sheet stays short on tablets. */
const IMAGE_MAX_WIDTH = 480;
const MARKER = 26;

/**
 * A click-word captcha (AJ-Captcha, e.g. 智慧场馆 booking) as a native bottom sheet: the picture,
 * the words to tap in order, numbered markers where the user tapped, undo / start over, confirm.
 * The user solves it; the app only converts the taps (core/captcha/click-word.ts). Closing the
 * sheet (drag, Back, 取消) answers null.
 */
export function CaptchaPrompt() {
  const req = useCaptchaRequest();
  useEffect(() => installCaptchaPrompt(), []);
  const c = useTheme();
  // Keep the last request on screen while the sheet slides away.
  const [shown, setShown] = useState<CaptchaRequest | null>(req);
  if (req && req.id !== shown?.id) setShown(req);
  return (
    <NativeSheet open={!!req} onDismiss={() => req && captchaPrompt.answer(req.id, null)} color={c.elevated}>
      <RNHostView matchContents>{shown ? <Body key={shown.id} req={shown} live={req?.id === shown.id} /> : <View />}</RNHostView>
    </NativeSheet>
  );
}

function Body({ req, live }: { req: CaptchaRequest; live: boolean }) {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  // The native sheet measures its React content without a width limit: give it one.
  const width = Math.min(useWindowDimensions().width, SHEET_MAX_WIDTH);
  const box = req.size ?? CLICK_WORD_BOX;
  const imageW = Math.min(width - GUTTER * 2, IMAGE_MAX_WIDTH);
  const imageH = Math.round((imageW * box.height) / box.width);
  const [taps, setTaps] = useState<Point[]>([]);
  const done = taps.length >= req.words.length;

  const tap = (e: GestureResponderEvent) => {
    if (!live || done) return;
    // locationX/Y are relative to the picture (markers don't take touches).
    const x = Math.min(Math.max(e.nativeEvent.locationX, 0), imageW);
    const y = Math.min(Math.max(e.nativeEvent.locationY, 0), imageH);
    haptics.tap();
    setTaps((p) => (p.length >= req.words.length ? p : [...p, { x, y }]));
  };
  const confirm = () => {
    if (!live || !done) return;
    haptics.success();
    const points = toReferencePoints(taps.slice(0, req.words.length), { width: imageW, height: imageH }, box);
    captchaPrompt.answer(req.id, clickWordAnswer(points, req.token, req.secretKey));
  };

  return (
    <View className="gap-4 pt-1" style={{ width, paddingHorizontal: GUTTER, paddingBottom: Math.max(insets.bottom, spacing.lg) + spacing.sm }}>
      <View className="flex-row items-center gap-3">
        <View className="size-10 items-center justify-center rounded-md bg-accent-muted" style={CURVE}>
          <Icon name="shield" size={20} color={c.accent} />
        </View>
        <View className="flex-1 gap-0.5">
          <Text variant="micro" tone="faint" numberOfLines={2}>
            {req.title ?? t('chat.captcha.eyebrow')}
          </Text>
          <Text variant="headline">{t('chat.captcha.title')}</Text>
        </View>
      </View>

      {/* The words, in order: the next one is highlighted, tapped ones are ticked. */}
      <View className="flex-row flex-wrap gap-2" accessibilityRole="text" accessibilityLabel={t('chat.captcha.wordsLabel', { words: req.words.join('、') })}>
        {req.words.map((w, i) => {
          const tapped = i < taps.length;
          const next = i === taps.length;
          return (
            <View key={`${i}-${w}`} className={cx('min-w-11 flex-row items-center justify-center gap-1 rounded-sm px-2.5 py-1.5', next ? 'bg-accent-muted' : 'bg-surface')} style={CURVE}>
              <Text variant="micro" tone={next ? 'accent' : 'faint'}>
                {i + 1}
              </Text>
              <Text variant="bodyStrong" tone={tapped ? 'muted' : next ? 'accent' : 'default'}>
                {w}
              </Text>
              {tapped ? <Icon name="check" size={12} color={c.textMuted} /> : null}
            </View>
          );
        })}
      </View>

      <Pressable
        onPress={tap}
        disabled={!live || done}
        accessibilityRole="image"
        accessibilityLabel={t('chat.captcha.imageLabel')}
        className="self-center overflow-hidden rounded-md bg-surface"
        style={[{ width: imageW, height: imageH }, CURVE]}>
        <Image source={{ uri: `data:image/png;base64,${req.image}` }} style={{ width: imageW, height: imageH }} contentFit="fill" transition={0} accessible={false} />
        {taps.map((p, i) => (
          <Animated.View
            key={i}
            entering={transitions.enter}
            exiting={transitions.exit}
            pointerEvents="none"
            className="absolute items-center justify-center rounded-full bg-accent"
            style={{ left: p.x - MARKER / 2, top: p.y - MARKER / 2, width: MARKER, height: MARKER, borderWidth: 2, borderColor: c.onAccent }}>
            <Text variant="micro" tone="onAccent">
              {i + 1}
            </Text>
          </Animated.View>
        ))}
      </Pressable>

      <View className="flex-row items-center gap-2">
        <Text variant="caption" tone="muted" className="flex-1">
          {done ? t('chat.captcha.ready') : t('chat.captcha.next', { word: req.words[taps.length] ?? '', done: taps.length, total: req.words.length })}
        </Text>
        <Button title={t('chat.captcha.undo')} icon="undo" size="sm" variant="ghost" disabled={!taps.length} onPress={() => setTaps((p) => p.slice(0, -1))} />
        <Button title={t('chat.captcha.reset')} icon="refresh" size="sm" variant="ghost" disabled={!taps.length} onPress={() => setTaps([])} />
      </View>

      <Text variant="caption" tone="faint">
        {t('chat.captcha.note')}
      </Text>

      <View className="flex-row gap-2">
        <Button title={t('core.common.cancel')} variant="secondary" onPress={() => live && captchaPrompt.answer(req.id, null)} className="flex-1" />
        <Button title={t('chat.captcha.confirm')} disabled={!done || !live} onPress={confirm} className="flex-2" />
      </View>
    </View>
  );
}
