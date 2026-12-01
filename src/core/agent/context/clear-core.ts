/** Pure part of clear.ts (tested without React Native). */
import type { ModelMessage } from 'ai';

import type { ChatMessage } from '@/core/agent/session/chat-store';

type Data = { messages: ChatMessage[]; history: ModelMessage[] };

const isCleared = (m: ChatMessage) => m.role === 'event' && m.parts.some((p) => p.type === 'cleared');

/** The session after a clear, or null when the model has nothing to forget. Pure. */
export function clearedData(data: Data, id: string, now: number): Data | null {
  if (!data.history.length) return null;
  let count = 0;
  for (let i = data.messages.length - 1; i >= 0 && !isCleared(data.messages[i]); i--) if (data.messages[i].role !== 'event') count++;
  const marker: ChatMessage = { id, role: 'event', parts: [{ type: 'cleared', clearedMessages: count }], createdAt: now };
  return { messages: [...data.messages, marker], history: [] };
}
