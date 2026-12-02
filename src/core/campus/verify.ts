import { useSyncExternalStore } from 'react';

import { t } from '@/i18n';

/**
 * Second-factor codes IAAA asks for (SMS, email or 手机令牌 OTP). Any campus login, including
 * background session refreshes, can need one; the root layout renders the prompt and the login
 * waits for the user's answer. Without the UI (headless background tasks) it fails clearly.
 */

export type VerificationRequest = {
  id: number;
  /** `password`: a service with its own password (student mail), asked once when the campus one is refused. */
  mode: 'sms' | 'email' | 'otp' | 'password';
  /** Where the code went, e.g. "138****1234" (sms / email); the account name for `password`. */
  sentTo?: string;
  /** Which service is signing in, for the prompt. */
  service: string;
  /** Send (or resend) the SMS/email code (not for OTP). */
  resend?: () => Promise<string | undefined>;
  /**
   * Nothing has been sent yet: the prompt shows a send button and `resend` runs only when the user
   * taps it. Used where a message costs the user something and must never go out on its own.
   */
  sendFirst?: boolean;
};

let queue: VerificationRequest[] = [];
const resolvers = new Map<number, (code: string | null) => void>();
const listeners = new Set<() => void>();
let nextId = 1;
let uiReady = false;
const emit = () => listeners.forEach((l) => l());

export const verification = {
  current: () => queue[0] ?? null,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Answer the front request with a code, or null to cancel. */
  answer(id: number, code: string | null) {
    queue = queue.filter((r) => r.id !== id);
    emit();
    resolvers.get(id)?.(code);
    resolvers.delete(id);
  },
};

/** Called by the root layout once the prompt is mounted. */
export function installVerificationPrompt() {
  uiReady = true;
}

export class VerificationUnavailable extends Error {}

/** Ask the user for a code; resolves null if they cancel. */
export function askVerification(req: Omit<VerificationRequest, 'id'>): Promise<string | null> {
  if (!uiReady) return Promise.reject(new VerificationUnavailable(t('app.campus.errors.verifyInApp')));
  return new Promise((resolve) => {
    const id = nextId++;
    resolvers.set(id, resolve);
    queue = [...queue, { ...req, id }];
    emit();
  });
}

export function useVerificationRequest(): VerificationRequest | null {
  return useSyncExternalStore(verification.subscribe, verification.current);
}
