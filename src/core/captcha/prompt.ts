import { useSyncExternalStore } from 'react';

import type { ClickWordAnswer, ClickWordRequest } from '@/core/runtime/types';

/**
 * Click-word captchas waiting for the user (host service `captcha.clickWord`). The root layout
 * renders the sheet (components/captcha-prompt.tsx); the plugin's run waits for the answer. Same
 * shape as the IAAA code prompt (core/campus/verify.ts). One captcha is shown at a time.
 */

export type CaptchaRequest = ClickWordRequest & { id: number };

let queue: CaptchaRequest[] = [];
const resolvers = new Map<number, (answer: ClickWordAnswer | null) => void>();
const listeners = new Set<() => void>();
let nextId = 1;
let uiReady = false;
const emit = () => listeners.forEach((l) => l());

export const captchaPrompt = {
  current: () => queue[0] ?? null,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Answer the front request (null = the user cancelled). */
  answer(id: number, answer: ClickWordAnswer | null) {
    queue = queue.filter((r) => r.id !== id);
    emit();
    resolvers.get(id)?.(answer);
    resolvers.delete(id);
  },
};

/** Called by the root layout once the sheet is mounted. */
export function installCaptchaPrompt() {
  uiReady = true;
}

/** Show a click-word captcha and wait for the user's taps; null when they cancel. */
export function askClickWord(req: ClickWordRequest): Promise<ClickWordAnswer | null> {
  if (!uiReady) return Promise.reject(new Error('验证码只能在应用界面里完成'));
  return new Promise((resolve) => {
    const id = nextId++;
    resolvers.set(id, resolve);
    queue = [...queue, { ...req, id }];
    emit();
  });
}

export function useCaptchaRequest(): CaptchaRequest | null {
  return useSyncExternalStore(captchaPrompt.subscribe, captchaPrompt.current);
}
