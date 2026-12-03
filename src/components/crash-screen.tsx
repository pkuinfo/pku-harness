import type { ErrorBoundaryProps } from 'expo-router';
import { router } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useT } from '@/i18n';
import { spacing } from '@/theme';

import { ErrorPanel } from './error-panel';

/**
 * The app's last line of defence (expo-router `ErrorBoundary`, exported from the root layout): a
 * screen that crashed while rendering shows this instead of a blank or red screen, with retry,
 * a way home and the details for the developers.
 */
export function CrashScreen({ error, retry }: ErrorBoundaryProps) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const stack = error.stack?.split('\n').slice(0, 8).join('\n');
  return (
    <ScrollView className="flex-1 bg-bg" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: spacing.lg, paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg }}>
      <View className="w-full max-w-xl self-center">
        <ErrorPanel
          icon="warning"
          title={t('core.errors.crashTitle')}
          body={t('core.errors.crashBody')}
          details={stack ?? error.message}
          onRetry={() => void retry()}
          retryLabel={t('core.errors.crashRetry')}
          secondary={{ label: t('core.errors.goHome'), icon: 'house', onPress: () => router.replace('/') }}
          report={`App crash: ${error.name}: ${error.message}\n${stack ?? ''}`}
        />
      </View>
    </ScrollView>
  );
}
