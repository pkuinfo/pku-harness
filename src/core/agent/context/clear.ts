/**
 * Clear context (/clear, the sessions__clear tool): the model forgets the chat so far, the user
 * still sees it. The model history empties and a 'cleared' marker goes at the end of the UI list,
 * so the next message starts fresh in the same chat. Asked for during a turn (by the agent), it
 * applies when that turn ends, below the reply that announced it.
 */
import { newId, sessionStore } from '@/core/agent/session/chat-store';

import { clearedData } from './clear-core';

const pending = new Set<string>();

function apply(sessionId: string): boolean {
  const s = sessionStore.get(sessionId);
  const next = s && clearedData(s, newId(), Date.now());
  if (!next) return false;
  sessionStore.patch(sessionId, next);
  sessionStore.touch(sessionId);
  return true;
}

/** 'cleared' now, 'later' (a turn is running: when it ends), or 'empty' (nothing to forget). */
export function clearContext(sessionId: string): 'cleared' | 'later' | 'empty' {
  const s = sessionStore.get(sessionId);
  if (s?.status === 'streaming') {
    pending.add(sessionId);
    return 'later';
  }
  return apply(sessionId) ? 'cleared' : 'empty';
}

/** Called by the run loop when a turn ends. */
export function applyPendingClear(sessionId: string) {
  if (pending.delete(sessionId)) apply(sessionId);
}
