import { useEffect, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { FadeIn, FadeOut, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { awaitSmsCode, cancelSmsWait, smsAutofillAvailable } from '@/core/campus/sms';
import { installVerificationPrompt, useVerificationRequest, verification, type VerificationRequest } from '@/core/campus/verify';
import { useT } from '@/i18n';
import { shadows, spacing, useTheme } from '@/theme';
import { haptics } from '@/utils/haptics';

import { Button } from './button';
import { Field, SecretField } from './field';
import { Icon } from './icon';
import { Text } from './text';
import { transitions } from '@/theme/transitions';

const TITLE = { sms: 'chat.verification.titleSms', email: 'chat.verification.titleEmail', otp: 'chat.verification.titleOtp', password: 'chat.verification.titlePassword' } as const satisfies Record<VerificationRequest['mode'], string>;

/**
 * Asks for the second-factor code IAAA wants (any campus login, including background session
 * refreshes). The code goes straight to IAAA and is never stored. `password` mode asks for a
 * service's own password instead (student mail); the adapter keeps that one in SecureStore.
 */
export function VerificationPrompt() {
  const req = useVerificationRequest();
  useEffect(() => installVerificationPrompt(), []);
  return req ? <Card key={req.id} req={req} /> : null;
}

function Card({ req }: { req: VerificationRequest }) {
  const c = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState(req.sentTo);
  // `sendFirst`: nothing has gone out yet; the code field only appears after the user taps send.
  const [sent, setSent] = useState(!req.sendFirst);
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(req.resend && !req.sendFirst ? 60 : 0);
  const [error, setError] = useState<string | null>(null);
  // SMS codes: Android asks the user to allow reading the one incoming message, then the code
  // fills in and is submitted — the app takes over the code with that single tap.
  const [autofilled, setAutofilled] = useState(false);
  useEffect(() => {
    if (req.mode !== 'sms' || !smsAutofillAvailable || !sent) return;
    let live = true;
    void awaitSmsCode().then((found) => {
      if (!live || !found) return;
      setCode(found);
      setAutofilled(true);
      haptics.success();
      verification.answer(req.id, found);
    });
    return () => {
      live = false;
      cancelSmsWait();
    };
  }, [req.id, req.mode, sent]);
  // Android Back cancels the prompt, rather than moving the screen underneath it.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      verification.answer(req.id, null);
      return true;
    });
    return () => sub.remove();
  }, [req.id]);
  // Ride the keyboard so the code field stays visible.
  const keyboard = useReanimatedKeyboardAnimation();
  const lift = useAnimatedStyle(() => ({ transform: [{ translateY: Math.min(0, keyboard.height.get()) }] }));

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const resend = async () => {
    if (!req.resend) return;
    setError(null);
    setSending(true);
    try {
      setSentTo((await req.resend()) ?? sentTo);
      setSent(true);
      setWait(60);
      haptics.tap();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const password = req.mode === 'password';
  const valid = password ? code.length > 0 : /^\d{4,8}$/.test(code.trim());
  return (
    <View className="absolute inset-0" pointerEvents="box-none">
      <Animated.View entering={FadeIn} exiting={FadeOut} className="absolute inset-0" style={{ backgroundColor: c.scrim }} />
      <Animated.View style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, top: 0 }, lift]} pointerEvents="box-none">
      <Animated.View
        entering={transitions.sheetIn}
        exiting={transitions.sheetOut}
        accessibilityViewIsModal
        className="absolute bottom-2 left-2 right-2 gap-3 rounded-xl bg-elevated p-4"
        style={{ borderCurve: 'continuous', paddingBottom: Math.max(insets.bottom, spacing.lg), boxShadow: shadows.overlay }}>
        <View className="flex-row items-center gap-3">
          <View className="h-10 w-10 items-center justify-center rounded-md bg-accent-muted" style={{ borderCurve: 'continuous' }}>
            <Icon name="shield" size={20} color={c.accent} />
          </View>
          <View className="flex-1 gap-0.5">
            <Text variant="micro" tone="faint">
              {t(password ? 'chat.verification.passwordEyebrow' : 'chat.verification.eyebrow', { service: req.service })}
            </Text>
            <Text variant="headline">{t(TITLE[req.mode])}</Text>
          </View>
        </View>
        <Text variant="callout" tone="muted">
          {password ? t('chat.verification.passwordHint', { to: sentTo ?? '' }) : !sent ? (sentTo ? t('chat.verification.sendHintTo', { to: sentTo }) : t('chat.verification.sendHint')) : req.mode === 'otp' ? t('chat.verification.otpHint') : sentTo ? t('chat.verification.sentTo', { to: sentTo }) : t('chat.verification.sentToPhone')}
        </Text>
        {!sent ? (
          <>
            {error ? (
              <Text variant="caption" tone="down">
                {error}
              </Text>
            ) : null}
            <View className="flex-row gap-2">
              <Button title={t('core.common.cancel')} variant="secondary" onPress={() => verification.answer(req.id, null)} className="flex-1" />
              <Button title={t('chat.verification.send')} loading={sending} disabled={sending} onPress={() => void resend()} className="flex-2" />
            </View>
          </>
        ) : null}
        {password ? <SecretField value={code} onChangeText={setCode} placeholder={t('chat.verification.passwordPlaceholder')} autoFocus autoComplete="password" textContentType="password" error={error ?? undefined} /> : null}
        {sent && !password ? <Field value={code} onChangeText={setCode} keyboardType="number-pad" placeholder={t(req.mode === 'otp' ? 'chat.verification.otpPlaceholder' : 'chat.verification.codePlaceholder')} autoFocus textContentType="oneTimeCode" autoComplete="sms-otp" error={error ?? undefined} /> : null}
        {sent && req.mode === 'sms' && smsAutofillAvailable ? (
          <View className="flex-row items-center gap-1.5">
            <Icon name={autofilled ? 'check' : 'sparkles'} size={13} color={autofilled ? c.up : c.textMuted} />
            <Text variant="caption" tone={autofilled ? 'up' : 'muted'} className="flex-1">
              {autofilled ? t('chat.verification.autofilled') : t('chat.verification.autofillHint')}
            </Text>
          </View>
        ) : null}
        {sent && req.resend ? (
          <Button title={wait > 0 ? t('chat.verification.resendIn', { count: wait }) : t('chat.verification.resend')} size="sm" variant="ghost" disabled={wait > 0} onPress={() => void resend()} className="self-start" />
        ) : null}
        {sent ? (
        <View className="flex-row gap-2">
          <Button title={t('core.common.cancel')} variant="secondary" onPress={() => verification.answer(req.id, null)} className="flex-1" />
          <Button
            title={t('chat.verification.verify')}
            disabled={!valid}
            onPress={() => {
              haptics.success();
              verification.answer(req.id, password ? code : code.trim());
            }}
            className="flex-2"
          />
        </View>
        ) : null}
      </Animated.View>
      </Animated.View>
    </View>
  );
}
