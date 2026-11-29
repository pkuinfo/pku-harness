import { z } from 'zod';

import { definePlugin, defineTool } from '@/core/runtime/types';
import { getDb } from '@/core/store/db';

import { searchTurns } from './turns';

/**
 * Past conversations as a core tool (docs/SELF-EVOLVING.md §4.4): a plain database search over
 * what the user and the assistant said, no model call, nothing leaves the device. It is a host
 * plugin (it reads the app's own chat database, which plugins can't), registered at boot.
 */
export const sessionsPlugin = definePlugin({
  id: 'sessions',
  name: '历史对话',
  description: '在本机搜索以前的对话内容，不联网、不调用模型。',
  version: '0.1.0',
  i18n: {
    en: {
      name: 'Past chats',
      description: 'Search what was said in earlier chats, on this device only, without calling a model.',
      tools: { search: { title: 'Search past chats' } },
    },
  },
  icon: 'search',
  core: true,
  scopes: [],
  instructions: '用户提到以前聊过的事而你不记得时，先 sessions__search 再问。',
  tools: {
    search: defineTool({
      title: '搜索历史对话',
      description:
        'Search earlier chats (what the user and you said; not tool results) for words, best match first, one hit per chat, the current chat excluded. Returns sessionId, title, at (ms) and a snippet around the match. Use short keywords, not a sentence.',
      input: z.object({
        query: z.string().min(1).max(100),
        limit: z.number().int().min(1).max(5).optional(),
      }),
      effect: 'read',
      execute: async ({ query, limit }, ctx) => searchTurns(await getDb(), query, { limit: limit ?? 3, exclude: ctx.turn?.sessionId }),
    }),
  },
});
