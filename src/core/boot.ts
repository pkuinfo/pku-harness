import { aiConfig } from '@/core/agent/provider';
import { campusAccount } from '@/core/campus/account';
import { chatStore } from '@/core/agent/session/chat-store';
import { initCloud } from '@/core/cloud/runtime';
import { installLogScrubber } from '@/core/cloud/secret-link';
import { seedStarterWidgets } from '@/core/dashboard/starter';
import { widgetStore } from '@/core/dashboard/store';
import { initNotifications } from '@/core/notify';
import { installApprovalHandler } from '@/core/runtime/approvals';
import { duplicatePluginWidgets, migrateJob, migrateWidget } from '@/core/runtime/legacy';
import { pluginSettings } from '@/core/runtime/plugin-settings';
import { registry } from '@/core/runtime/registry';
import { docPlugins } from '@/core/runtime/doc-plugins';
import { remotePlugins } from '@/core/runtime/remote';
import { startScheduler } from '@/core/scheduler/engine';
import { installServices } from '@/core/services';
import { jobStore } from '@/core/scheduler/store';
import { timetable } from '@/core/timetable/store';
import { todoStore } from '@/core/todo/store';
import { kv } from '@/core/store/kv';
import { loadTimezonePreference, persistTimezonePreference } from '@/core/clock/preference';
import { sessionsPlugin } from '@/core/agent/recall/plugin';
import { startBackfill } from '@/core/agent/recall';
import { builtinPlugins } from '@pku-harness/plugins';
import { getLocalePreference, setLocalePreference, subscribeLocale, type LocalePreference } from '@/i18n';
import { getAppearance, getThemePreference, setAppearance, setThemePreference, subscribeAppearance, subscribeThemePreference, type Appearance, type ThemePreference } from '@/theme';
import { hapticsEnabled, setHapticsEnabled, subscribeHaptics } from '@/utils/haptics';
import { startPerfMonitor } from '@/core/perf/monitor';
import { startApprovalNotice } from '@/core/runtime/approval-notice';
import { mirrorsApproval } from '@/core/phone/use-overlay-approvals';

let core: Promise<void> | null = null;
let onboarded = true;

/** Whether the first-run welcome has been completed (read during boot). */
export const isOnboarded = () => onboarded;
export const markOnboarded = () => {
  onboarded = true;
};
/** After a data reset: the next screen is the welcome again. */
export const markNotOnboarded = () => {
  onboarded = false;
};

/**
 * First-run setup progress (src/screens/welcome/flow.ts owns its shape): saved after every step
 * so killing the app mid-setup resumes at the same step. Cleared once onboarding completes.
 */
const ONBOARDING_KEY = 'onboarding';
let onboarding: unknown = null;

export const onboardingProgress = {
  get: () => onboarding,
  async set(value: unknown) {
    onboarding = value;
    await kv('prefs').set(ONBOARDING_KEY, value);
  },
  async clear() {
    onboarding = null;
    await kv('prefs').delete(ONBOARDING_KEY);
  },
};

/** End of the first run: remember it, drop the saved progress, let the tabs through. */
export async function completeOnboarding() {
  markOnboarded();
  await kv('prefs').set('onboarded', true);
  await onboardingProgress.clear();
}
let app: Promise<void> | null = null;

/**
 * Rewrite stored ids of replaced plugins (PluginDef.legacy, e.g. campus-card → wallet) in
 * dashboard widgets and scheduled checks. Lookups resolve old ids anyway (registry aliases); this
 * keeps cache keys and write invalidation on the new ids. Idempotent: rewritten rows no longer match.
 */
async function migrateLegacyIds() {
  const aliases = registry.aliases();
  if (!aliases.tools.size && !aliases.widgets.size) return;
  for (const w of widgetStore.list()) {
    const next = migrateWidget(w, aliases);
    if (next) await widgetStore.put(next);
  }
  // An old widget and its successor both on the dashboard become two identical cards: keep one.
  for (const id of duplicatePluginWidgets(widgetStore.list())) await widgetStore.remove(id);
  for (const j of jobStore.list()) {
    const next = migrateJob(j, aliases);
    if (next) await jobStore.put(next);
  }
}

/** Runtime without UI: plugins, settings, AI config, jobs. Used by background tasks too. */
export function bootCore(): Promise<void> {
  if (!core) {
    core = (async () => {
      installLogScrubber();
      installServices();
      // Set the clock zone before anything loads time-bucketed data (jobs, timetable, ledger),
      // so every layer — including background tasks that only call bootCore — agrees from the start.
      await loadTimezonePreference().catch((e) => console.warn('timezone preference failed to load', e));
      for (const p of builtinPlugins) registry.register(p);
      registry.register(sessionsPlugin);
      await remotePlugins.load().catch((e) => console.warn('remote plugins failed to load', e));
      // Plugin documents (PLUGIN.md): bundled ones, then installed ones; they replace same-id TS plugins.
      await docPlugins.load().catch((e) => console.warn('plugin documents failed to load', e));
      await Promise.all([pluginSettings.load(), aiConfig.load(), jobStore.load(), widgetStore.load(), todoStore.load(), timetable.load(), campusAccount.load()]);
      await migrateLegacyIds().catch((e) => console.warn('legacy id migration failed', e));
      // Cloud provider + plugin bindings (no network until something needs it).
      await initCloud().catch((e) => console.warn('cloud init failed', e));
    })();
  }
  return core;
}

/** Full app boot: core + UI preferences, chat, notifications, scheduler. Idempotent. */
export function boot(): Promise<void> {
  if (!app) {
    app = (async () => {
      startPerfMonitor();
      await bootCore();
      installApprovalHandler();
      startApprovalNotice(mirrorsApproval);
      const prefs = kv('prefs');
      onboarded = !!(await prefs.get<boolean>('onboarded'));
      onboarding = onboarded ? null : ((await prefs.get<unknown>(ONBOARDING_KEY)) ?? null);
      const theme = await prefs.get<ThemePreference>('theme');
      if (theme) setThemePreference(theme);
      subscribeThemePreference(() => prefs.set('theme', getThemePreference()));
      // The user's own colours and backdrop (src/theme/appearance.ts); a saved one that no longer
      // passes the checks is dropped rather than applied.
      const appearance = await prefs.get<Appearance>('appearance');
      if (appearance) {
        try { setAppearance(appearance); } catch (e) { console.warn('saved appearance dropped', e); }
      }
      subscribeAppearance(() => prefs.set('appearance', getAppearance()));
      const locale = await prefs.get<LocalePreference>('locale');
      if (locale) setLocalePreference(locale);
      subscribeLocale(() => prefs.set('locale', getLocalePreference()));
      persistTimezonePreference();
      if ((await prefs.get<boolean>('haptics')) === false) setHapticsEnabled(false);
      subscribeHaptics(() => prefs.set('haptics', hapticsEnabled()));
      await Promise.all([chatStore.load(), seedStarterWidgets()]);
      startBackfill();
      // Linked plugin documents update as data (at most daily; wider access waits for the user).
      docPlugins.checkUpdates().catch((e) => console.warn('plugin document update check failed', e));
      initNotifications()
        .then(startScheduler)
        .catch((e) => console.warn('scheduler start failed', e));
    })();
  }
  return app;
}
