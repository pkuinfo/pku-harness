import { describe, expect, it } from 'bun:test';

import type { ChatMessage } from '@/core/agent/session/chat-store';

import { clearedData } from './clear-core';

const msg = (id: string, role: ChatMessage['role'], parts: ChatMessage['parts'] = [{ type: 'text', text: id }]): ChatMessage => ({ id, role, parts, createdAt: 0 });

describe('clearedData', () => {
  it('empties the history and appends a marker counting the messages since the last clear', () => {
    const messages = [msg('u1', 'user'), msg('a1', 'assistant'), msg('c', 'event', [{ type: 'cleared', clearedMessages: 2 }]), msg('u2', 'user'), msg('n', 'event', [{ type: 'notice', tone: 'info', text: 'x' }]), msg('a2', 'assistant')];
    const out = clearedData({ messages, history: [{ role: 'user', content: 'u2' }] }, 'm', 5)!;
    expect(out.history).toEqual([]);
    expect(out.messages.slice(0, -1)).toEqual(messages);
    expect(out.messages.at(-1)).toEqual({ id: 'm', role: 'event', parts: [{ type: 'cleared', clearedMessages: 2 }], createdAt: 5 });
  });

  it('does nothing when the model has nothing to forget', () => {
    expect(clearedData({ messages: [msg('u1', 'user')], history: [] }, 'm', 5)).toBeNull();
  });
});
