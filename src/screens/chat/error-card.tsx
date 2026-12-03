import { router } from 'expo-router';

import { ErrorPanel } from '@/components/error-panel';
import type { IconName } from '@/components/icon';
import { errorActions, type ErrorKind } from '@/core/agent/error-kind';
import { regenerateLast } from '@/core/agent/run';
import type { ChatState } from '@/core/agent/session/chat-store';
import { useT } from '@/i18n';

const ICON: Record<ErrorKind, IconName> = {
  network: 'wifi',
  auth: 'key',
  quota: 'wallet',
  rateLimit: 'clock',
  model: 'sparkles',
  overflow: 'compress',
  server: 'server',
  setup: 'key',
  unknown: 'warning',
};

/** A failed turn: what happened, what to do, and retry / AI settings / send to developers. */
export function TurnErrorCard({ chat }: { chat: ChatState }) {
  const t = useT();
  const kind = chat.errorKind ?? 'unknown';
  const actions = errorActions(kind);
  const meta = chat.messages.findLast((m) => m.role === 'assistant')?.meta;
  return (
    <ErrorPanel
      icon={ICON[kind]}
      title={t(`chat.turnError.${kind}.title`)}
      body={t(`chat.turnError.${kind}.body`)}
      details={chat.error}
      onRetry={() => void regenerateLast()}
      secondary={actions.settings ? { label: t('chat.turnError.settings'), icon: 'key', onPress: () => router.push('/ai-settings') } : undefined}
      report={actions.feedback ? t('chat.turnError.report', { kind, provider: meta?.providerId ?? '?', model: meta?.model ?? '?', error: chat.error ?? '' }) : null}
    />
  );
}
