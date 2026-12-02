import * as Application from 'expo-application';
import * as Device from 'expo-device';
import * as Updates from 'expo-updates';

import DeviceAttest from '../../../modules/device-attest';

import { secrets } from '@/core/store/secrets';
import { getLocale } from '@/i18n';

/**
 * Feedback to the PKU harness maintainers (pkuharness.com /api/feedback, protocol in the website's
 * src/lib/feedback/service.ts). Only a genuine install can send: once per install the app makes a
 * hardware-backed key with Android key attestation (modules/device-attest) and registers the
 * chain, which names this app and its release signing certificate; every feedback is then signed
 * with that key over a single-use server challenge. No campus identity is sent.
 */

const BASE = 'https://pkuharness.com';
const DEVICE_SECRET = 'feedback.deviceId' as const;
const SIGN_PREFIX = 'pkuharness-feedback-v1';

export type FeedbackInput = { category: 'bug' | 'idea' | 'question' | 'other'; message: string; contact?: string };

class ServerError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('连不上 pkuharness.com，请检查网络后再试');
  }
  const json = (await res.json().catch(() => null)) as (T & { error?: { code: string; message: string } }) | null;
  if (!res.ok) throw new ServerError(res.status, json?.error?.code ?? 'http', json?.error?.message ?? `HTTP ${res.status}`);
  return json as T;
}

const challenge = (purpose: 'register' | 'submit') => post<{ challenge: string }>('/api/feedback/challenge', { purpose }).then((r) => r.challenge);

async function register(): Promise<string> {
  if (!DeviceAttest) throw new Error('这个版本的 PKU harness 还不能发送反馈，请更新到最新版');
  const c = await challenge('register');
  let chain: string[];
  try {
    chain = (await DeviceAttest.attest(c)).chain;
  } catch (e) {
    throw new Error(`这台手机不支持发送反馈需要的硬件密钥（${e instanceof Error ? e.message : String(e)}）`);
  }
  const { deviceId } = await post<{ deviceId: string }>('/api/feedback/register', { challenge: c, chain });
  await secrets.set(DEVICE_SECRET, deviceId);
  return deviceId;
}

async function deviceId(): Promise<string> {
  const saved = await secrets.get(DEVICE_SECRET).catch(() => null);
  return saved && DeviceAttest?.hasKey() ? saved : register();
}

function payload(input: FeedbackInput): string {
  return JSON.stringify({
    category: input.category,
    message: input.message.trim(),
    ...(input.contact?.trim() ? { contact: input.contact.trim() } : {}),
    app: {
      version: `${Application.nativeApplicationVersion ?? '?'} (${Application.nativeBuildVersion ?? '?'})`,
      ...(Updates.runtimeVersion ? { runtime: Updates.runtimeVersion.slice(0, 80) } : {}),
      ...(Updates.updateId && !Updates.isEmbeddedLaunch ? { update: Updates.updateId } : {}),
    },
    device: { ...(Device.modelName ? { model: Device.modelName.slice(0, 80) } : {}), ...(Device.osVersion ? { os: `Android ${Device.osVersion}`.slice(0, 40) } : {}) },
    locale: getLocale(),
  });
}

const friendly = (e: ServerError) => {
  switch (e.code) {
    case 'rate-limited':
      return `发送太频繁了：${e.message}`;
    case 'duplicate':
      return '这条反馈已经发过了';
    case 'not-attested':
      return `服务器没有认可这台设备（${e.message}）。只有从官方渠道安装的 PKU harness 才能发送反馈`;
    case 'banned':
      return '这台设备已被停止发送反馈';
    default:
      return `反馈没有发出去：${e.message}`;
  }
};

/** Register if needed, then send one signed feedback. */
export async function sendFeedback(input: FeedbackInput, retried = false): Promise<{ id: string; receivedAt: number }> {
  try {
    const id = await deviceId();
    const c = await challenge('submit');
    const body = payload(input);
    const sig = await DeviceAttest!.sign(`${SIGN_PREFIX}\n${c}\n${body}`);
    return await post<{ id: string; receivedAt: number }>('/api/feedback', { deviceId: id, challenge: c, payload: body, sig });
  } catch (e) {
    // The server forgot this device (or the key was lost): register again once.
    if (e instanceof ServerError && (e.code === 'unknown-device' || e.code === 'bad-signature') && !retried) {
      await secrets.delete(DEVICE_SECRET).catch(() => {});
      return sendFeedback(input, true);
    }
    throw e instanceof ServerError ? new Error(friendly(e)) : e;
  }
}
