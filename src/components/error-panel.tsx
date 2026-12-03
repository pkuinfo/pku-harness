import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { sendFeedback } from '@/core/feedback/client';
import { useT } from '@/i18n';
import { useTheme } from '@/theme';
import { cx } from '@/utils/cx';
import { haptics } from '@/utils/haptics';

import { Button } from './button';
import { Icon, type IconName } from './icon';
import { Text } from './text';

export type ErrorPanelProps = {
  icon: IconName;
  title: string;
  body: string;
  /** The raw message, folded under 详情 (selectable, for a bug report). */
  details?: string;
  onRetry?: () => void;
  retryLabel?: string;
  /** A second way out (open settings, go home…). */
  secondary?: { label: string; icon: IconName; onPress: () => void };
  /** What a feedback report says; null hides the button. */
  report?: string | null;
  className?: string;
};

/**
 * Every failure looks the same: what happened in plain words, what to do, the raw details folded,
 * and the ways out (retry, settings, send to the developers). Used by the chat's error card and
 * the app's crash screen.
 */
export function ErrorPanel({ icon, title, body, details, onRetry, retryLabel, secondary, report, className }: ErrorPanelProps) {
  const t = useT();
  const c = useTheme();
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<'sent' | string | null>(null);

  const feedback = () => {
    if (!report) return;
    Alert.alert(t('core.errors.feedbackTitle'), t('core.errors.feedbackConfirm'), [
      { text: t('core.common.cancel'), style: 'cancel' },
      {
        text: t('core.errors.feedbackSend'),
        onPress: () => {
          setSending(true);
          sendFeedback({ category: 'bug', message: report.slice(0, 3900) })
            .then(() => {
              haptics.success();
              setSent('sent');
            })
            .catch((e: unknown) => setSent(e instanceof Error ? e.message : String(e)))
            .finally(() => setSending(false));
        },
      },
    ]);
  };

  return (
    <View className={cx('gap-3 rounded-lg border-[0.5px] border-edge bg-surface-2 p-4', className)} style={{ borderCurve: 'continuous' }} accessibilityRole="alert">
      <View className="flex-row items-start gap-3">
        <View className="size-9 items-center justify-center rounded-md bg-down-muted" style={{ borderCurve: 'continuous' }}>
          <Icon name={icon} size={18} color={c.down} />
        </View>
        <View className="flex-1 gap-1">
          <Text variant="headline">{title}</Text>
          <Text variant="callout" tone="muted">
            {body}
          </Text>
        </View>
      </View>
      {details ? (
        <View className="gap-1.5">
          <Pressable accessibilityRole="button" onPress={() => setOpen((v) => !v)} hitSlop={8} className="flex-row items-center gap-1 self-start">
            <Text variant="caption" tone="faint">
              {open ? t('core.errors.hideDetails') : t('core.errors.showDetails')}
            </Text>
            <Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} color={c.textFaint} />
          </Pressable>
          {open ? (
            <Text variant="caption" tone="faint" selectable>
              {details}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {onRetry ? <Button title={retryLabel ?? t('core.common.retry')} size="sm" icon="refresh" onPress={onRetry} /> : null}
        {secondary ? <Button title={secondary.label} size="sm" variant="secondary" icon={secondary.icon} onPress={secondary.onPress} /> : null}
        {report && sent !== 'sent' ? <Button title={t('core.errors.feedback')} size="sm" variant="ghost" icon="reply" loading={sending} disabled={sending} onPress={feedback} /> : null}
      </View>
      {sent ? (
        <Text variant="caption" tone={sent === 'sent' ? 'up' : 'down'}>
          {sent === 'sent' ? t('core.errors.feedbackSent') : sent}
        </Text>
      ) : null}
    </View>
  );
}
