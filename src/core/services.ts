import { phoneService } from '@/core/phone/service';
import { sendFeedback } from '@/core/feedback/client';
import { awaitSmsCode } from '@/core/campus/sms';
import { appearanceService } from '@/core/appearance-service';
import { askClickWord } from '@/core/captcha/prompt';
import * as Crypto from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import * as WebBrowser from 'expo-web-browser';
import { router } from 'expo-router';
import { z } from 'zod';
import { Linking } from 'react-native';

import '@/core/campus/adapters';
import { campusAccount, campusHandoff, pluginCampusRequest } from '@/core/campus/account';
import { ongoingService } from '@/core/cloud/ongoing';
import { bindFinish, bindStart, currentCodeAsync, otpStatus, unbindLocal } from '@/core/campus/otp';
import { resolveWidgetState } from '@/core/dashboard/resolve';
import { widgetStore } from '@/core/dashboard/store';
import { deliveryReadiness, getNotificationPermission, openBatteryOptimizationSettings, openNotificationSettings, requestExactAlarmPermission, requestNotificationPermission } from '@/core/notify';
import { docPlugins } from '@/core/runtime/doc-plugins';
import { services } from '@/core/runtime/invoke';
import { pluginDescription, pluginName, toolTitle, widgetText } from '@/core/runtime/localize';
import { marketplaceFeed, rankMarketplace } from '@/core/runtime/market-search';
import { resolveDynamic } from '@/core/runtime/types';
import { toModelName } from '@/core/agent/tools';
import { pluginSettings } from '@/core/runtime/plugin-settings';
import { effectOf, remotePlugins } from '@/core/runtime/remote';
import { registry } from '@/core/runtime/registry';
import type { HostServices, PluginInfo } from '@/core/runtime/types';
import { createJob, deleteJob, runCheck, updateJob } from '@/core/scheduler/engine';
import { jobStore } from '@/core/scheduler/store';
import { timetable } from '@/core/timetable/store';
import { addTodo, deleteTodo, setTodoDone, todoStore, updateTodo } from '@/core/todo';
import { describeCatalog } from '@/genui/catalog';
import { checkSpec } from '@/genui/check';
import { getLocale, t } from '@/i18n';
import { documentsService } from '@/core/files/service';
import { settingsRegistry } from '@/core/settings/registry';

/**
 * The harness side of the plugin contract: every service a plugin may use, implemented on the
 * app's stores. Plugins (pkuinfo/pku-harness-plugins) see only this object via `ctx.services`.
 */
const host: HostServices = {
  phone: phoneService,
  settings: settingsRegistry,
  browser: {
    // Custom Tabs / SFSafariViewController: the page runs in the system browser, isolated from the
    // app, and the browser itself hands weixin:// / alipays:// links to those apps.
    open: async (url) => {
      if (!/^https:\/\//i.test(url)) throw new Error('只能打开 https 网页');
      // createTask: false keeps the tab in the app's task, so Back returns to the conversation.
      await WebBrowser.openBrowserAsync(url, { showTitle: true, enableBarCollapsing: true, createTask: false });
      return { opened: true };
    },
  },
  files: {
    // Documents attached in the chat (files.list / read / search).
    ...documentsService,
    // System document picker (expo-document-picker, SDK 58). Copies go to the app cache so the
    // native uploader can stream them (modules/campus-http accepts file:// only inside the app's
    // own storage). Plugins get references, never file bytes.
    pick: async (opts) => {
      const res = await DocumentPicker.getDocumentAsync({
        type: opts?.types?.length ? opts.types : '*/*',
        multiple: opts?.multiple ?? false,
        copyToCacheDirectory: true,
      });
      if (res.canceled) return [];
      return res.assets.map((a) => ({ name: a.name, mime: a.mimeType || 'application/octet-stream', size: a.size ?? null, uri: a.uri }));
    },
  },
  // Click-word captchas (sdk captcha.ts): the user taps the words in the app's sheet
  // (components/captcha-prompt.tsx); the answer is built from those taps only.
  captcha: {
    clickWord: (req) => askClickWord(req),
  },
  // The app's own look (sdk appearance.ts): the theme plugin and Settings change it.
  appearance: appearanceService,
  // Feedback to the maintainers, signed by this install's attested key (core/feedback/client.ts).
  feedback: { send: (input) => sendFeedback(input) },
  crypto: {
    sha256: (text) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text, { encoding: Crypto.CryptoEncoding.HEX }),
  },
  registry: {
    plugins: (): PluginInfo[] =>
      registry.list().map((p) => {
        const s = pluginSettings.get(p.id);
        return {
          id: p.id,
          name: pluginName(p),
          kind: p.core ? 'system' : p.remote ? 'remote' : 'builtin',
          enabled: s.enabled && !registry.unavailable(p.id),
          modes: s.modes,
          tools: Object.entries(p.tools).map(([name, tool]) => ({ id: `${p.id}.${name}`, title: toolTitle(p, name, tool.title), effect: tool.effect })),
        };
      }),
    tool: (id) => {
      const e = registry.tool(id);
      return e ? { id: e.id, pluginId: e.pluginId, title: toolTitle(registry.get(e.pluginId), e.name, e.def.title), effect: e.def.effect } : undefined;
    },
    describe: (id) => {
      const p = registry.get(id);
      if (!p) return null;
      return {
        id: p.id,
        name: pluginName(p),
        description: pluginDescription(p),
        core: !!p.core,
        enabled: pluginSettings.get(p.id).enabled,
        unavailable: registry.unavailable(p.id),
        instructions: p.instructions ? resolveDynamic(p.instructions, host) : undefined,
        tools: Object.entries(p.tools ?? {})
          .filter(([, tool]) => !tool.userOnly)
          .map(([name, tool]) => ({ name: toModelName(`${p.id}.${name}`), title: toolTitle(p, name, tool.title), effect: tool.effect })),
        ...(p.skill ? { skill: true } : {}),
      };
    },
    marketplace: async (query) =>
      rankMarketplace(await marketplaceFeed(), query, new Set(registry.list().map((p) => p.id)), getLocale() === 'en' ? 'en' : 'zh-Hans'),
  },
  docs: {
    review: async ({ link, files }) => {
      if (files) router.push({ pathname: '/plugins/add', params: { draft: docPlugins.parkDraft(files) } });
      else if (link) router.push({ pathname: '/plugins/add', params: { link } });
      return { opened: true };
    },
    source: (id) => {
      const d = docPlugins.get(id);
      return d ? { link: d.link, version: d.version, files: d.files } : null;
    },
  },
  skills: {
    list: () => docPlugins.skills.list(),
    save: (input) => docPlugins.skills.save(input),
    remove: (id) => docPlugins.skills.remove(id),
    review: (id, approve) => docPlugins.skills.review(id, approve),
    rollback: (id) => docPlugins.skills.rollback(id),
    used: (id) => docPlugins.skills.used(id),
  },
  remote: {
    install: async (input) => {
      const m = await remotePlugins.install(input);
      return { id: m.id, name: m.name, tools: m.tools.map((t) => ({ name: t.name, effect: effectOf(t) })) };
    },
    uninstall: (id) => remotePlugins.uninstall(id),
    has: (id) => !!remotePlugins.get(id),
  },
  genui: { describeCatalog, checkSpec },
  sms: {
    awaitCode: () => awaitSmsCode(),
  },
  notify: {
    readiness: deliveryReadiness,
    fix: async (kind) => {
      if (kind === 'notifications') {
        // Once denied for good the system no longer prompts: only its settings screen can help.
        if ((await getNotificationPermission()) === 'denied') await openNotificationSettings();
        else await requestNotificationPermission();
      } else if (kind === 'exactAlarms') await requestExactAlarmPermission();
      else await openBatteryOptimizationSettings();
      return deliveryReadiness();
    },
  },
  scheduler: {
    create: createJob,
    update: updateJob,
    remove: deleteJob,
    get: (id) => jobStore.get(id),
    list: () => jobStore.list(),
    runCheck: async (id) => {
      const job = jobStore.get(id);
      if (!job) throw new Error(t('app.schedule.noJob', { id }));
      return runCheck(job, Date.now(), { manual: true });
    },
  },
  widgets: {
    list: () => widgetStore.list(),
    get: (id) => widgetStore.get(id),
    newId: () => widgetStore.newId(),
    put: (w) => widgetStore.put(w),
    remove: (id) => widgetStore.remove(id),
    reorder: (ids) => widgetStore.reorder(ids),
    preview: (w) => resolveWidgetState(w, true),
    resolve: (w, force) => resolveWidgetState(w, force ?? false),
    catalog: () =>
      registry.list().flatMap((p) => {
        if (!pluginSettings.get(p.id).enabled || registry.unavailable(p.id)) return [];
        return Object.entries(p.contributes?.widgets ?? {}).map(([widget, c]) => {
          const sizes = c.sizes?.length ? c.sizes : (['sm', 'md', 'lg'] as const).slice();
          const text = widgetText(p, widget, c);
          return {
            plugin: p.id,
            pluginName: pluginName(p),
            widget,
            title: text.title,
            description: text.description ?? c.description,
            sizes,
            defaultSize: c.defaultSize ?? sizes[0],
            config: c.configSchema ? (z.toJSONSchema(c.configSchema) as Record<string, unknown>) : undefined,
          };
        });
      }),
  },
  todos: {
    list: () => todoStore.list(),
    get: (id) => todoStore.get(id),
    add: (input, source) => addTodo({ ...input, source }),
    update: updateTodo,
    setDone: setTodoDone,
    remove: deleteTodo,
  },
  campus: {
    status: () => {
      const s = campusAccount.get();
      return { signedIn: s.signedIn, username: s.username, name: s.name ?? null };
    },
    request: async (service, req) => {
      if (!campusAccount.get().signedIn) throw new Error(t('app.campus.errors.notSignedIn'));
      const res = await pluginCampusRequest(service, req);
      return { status: res.status, url: res.url, headers: res.headers, body: res.body };
    },
    // 手机令牌 (src/core/campus/otp.ts). `services` is one shared object without caller identity,
    // so these can't check which plugin calls; the boundary is that only plugins compiled into the
    // app (reviewed in the plugins repo) ever receive `services` — remote MCP plugins run elsewhere
    // and only see tool calls. None of these return the secret.
    otp: async () => {
      const { signedIn, username } = campusAccount.get();
      if (!signedIn || !username) return null;
      return currentCodeAsync(username);
    },
    otpStatus,
    otpBindStart: async () => {
      if (!campusAccount.get().signedIn) throw new Error(t('app.campus.errors.notSignedIn'));
      return bindStart();
    },
    otpBindFinish: (smsCode) => bindFinish(smsCode),
    otpUnbindLocal: unbindLocal,
    openSignedIn: async (service, opts) => {
      if (!campusAccount.get().signedIn) throw new Error(t('app.campus.errors.notSignedIn'));
      let url = await campusHandoff(service, opts);
      // A payment app's link for the order (cwpay → WeChat Pay); without WeChat, the signed-in site.
      if (/^weixin:\/\/wap\/pay\?/.test(url)) {
        try {
          await Linking.openURL(url);
          return { opened: true, via: 'wechat' };
        } catch {
          url = await campusHandoff(service);
        }
      }
      if (!/^https:\/\//i.test(url)) throw new Error('无法打开该校园服务');
      await WebBrowser.openBrowserAsync(url, { showTitle: true, enableBarCollapsing: true, createTask: false });
      return { opened: true, via: 'site' };
    },
  },
  // Android foreground service for long background activities (capability 'ongoing').
  ongoing: ongoingService,
  timetable: {
    get: () => timetable.get(),
    newId: () => timetable.newId(),
    upsert: (c) => timetable.upsert(c),
    remove: (id) => timetable.remove(id),
    setReminderMinutes: (m) => timetable.setReminderMinutes(m),
    reloadSemester: () => timetable.reloadSemester(),
  },
};

/** Install host services before any tool runs. */
export function installServices() {
  Object.assign(services, host);
}
