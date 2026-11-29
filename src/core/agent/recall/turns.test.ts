import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';

import type { ChatMessage } from '@/core/agent/session/chat-store';
import { migrations } from '@/core/store/migrations';

import { clearTurns, deleteSessionTurns, deleteTurnsByMessage, ensureSearchIndex, recordTurns, searchTurns, turnsOf, type RecallDb } from './turns';

/** The app's real migrations on bun:sqlite, behind the same async surface as expo-sqlite. */
function open(): { db: RecallDb; raw: Database } {
  const raw = new Database(':memory:');
  for (const m of migrations) raw.exec(m.sql);
  const db: RecallDb = {
    execAsync: async (sql) => void raw.exec(sql),
    runAsync: async (sql, ...p) => raw.query(sql).run(...p),
    getAllAsync: async <T>(sql: string, ...p: (string | number)[]) => raw.query(sql).all(...p) as T[],
    getFirstAsync: async <T>(sql: string, ...p: (string | number)[]) => (raw.query(sql).get(...p) as T | null) ?? null,
    withTransactionAsync: async (task) => {
      raw.exec('BEGIN');
      try {
        await task();
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return { db, raw };
}

const msg = (id: string, role: ChatMessage['role'], parts: ChatMessage['parts'], createdAt = 1): ChatMessage => ({ id, role, parts, createdAt });
const text = (t: string) => ({ type: 'text' as const, text: t });

describe('turnsOf', () => {
  test('keeps user and assistant text only; tool parts, events, attachments and empties are left out', () => {
    const rows = turnsOf([
      msg('u1', 'user', [text('帮我查余额')], 10),
      msg('a1', 'assistant', [
        { type: 'tool', callId: 'c', toolId: 'wallet.cardBalance', status: 'done', input: { secret: 'INPUT-TEXT' }, output: { balance: 'OUTPUT-TEXT' } },
        text('余额是 12 元'),
      ], 11),
      msg('e1', 'event', [{ type: 'notice', tone: 'info', text: 'NOTICE' }]),
      msg('u2', 'user', [{ type: 'attachment', id: 'x', kind: 'text', name: 'n', mime: 'text/plain', size: 3, text: 'ATTACHED' }]),
      msg('a2', 'assistant', []),
    ]);
    expect(rows).toEqual([
      { msgId: 'u1', at: 10, role: 'user', text: '帮我查余额' },
      { msgId: 'a1', at: 11, role: 'assistant', text: '余额是 12 元' },
    ]);
  });
});

describe('storage and search', () => {
  const seed = async (db: RecallDb, raw: Database) => {
    raw.exec("INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('s1', '选课聊天', 1, 1), ('s2', '天气', 1, 1), ('cur', '当前', 1, 1)");
    await recordTurns(db, 's1', [
      { msgId: 'm1', at: 100, role: 'user', text: '我想了解一下选课的退课截止时间' },
      { msgId: 'm2', at: 101, role: 'assistant', text: '退课截止时间是第八周周五' },
    ]);
    await recordTurns(db, 's2', [{ msgId: 'm3', at: 200, role: 'user', text: '明天燕园天气怎么样' }]);
    await recordTurns(db, 'cur', [{ msgId: 'm4', at: 300, role: 'user', text: '退课截止时间再说一遍' }]);
  };

  for (const mode of ['like', 'fts'] as const) {
    describe(mode, () => {
      const setup = async () => {
        const { db, raw } = open();
        if (mode === 'fts') {
          const got = await ensureSearchIndex(db);
          if (got !== 'fts') return null; // this SQLite has no FTS5 trigram: covered by the 'like' run
        }
        await seed(db, raw);
        return { db, raw };
      };

      test('finds CJK words, excludes the current session, one hit per chat', async () => {
        const env = await setup();
        if (!env) return;
        const hits = await searchTurns(env.db, '退课截止', { exclude: 'cur' });
        expect(hits.map((h) => h.sessionId)).toEqual(['s1']);
        expect(hits[0].title).toBe('选课聊天');
        expect(hits[0].snippet).toContain('退课');
      });

      test('ranks the better match first, then the newer', async () => {
        const env = await setup();
        if (!env) return;
        const hits = await searchTurns(env.db, '退课截止时间', { limit: 5 });
        expect(hits.map((h) => h.sessionId)).toEqual(['cur', 's1']); // equal scores: newer first
        expect((await searchTurns(env.db, '燕园 天气')).map((h) => h.sessionId)).toEqual(['s2']);
        await recordTurns(env.db, 's2', [{ msgId: 'm5', at: 50, role: 'user', text: '退课截止时间 退课截止时间 退课截止时间' }]);
        expect((await searchTurns(env.db, '退课截止时间', { limit: 5 }))[0].sessionId).toBe('s2');
        expect(await searchTurns(env.db, '不存在的东西')).toEqual([]);
      });

      test('short words work', async () => {
        const env = await setup();
        if (!env) return;
        expect((await searchTurns(env.db, '选课')).map((h) => h.sessionId)).toEqual(['s1']);
        expect((await searchTurns(env.db, '雨')).length).toBe(0);
      });

      test('deleting a session or messages removes them from search', async () => {
        const env = await setup();
        if (!env) return;
        await deleteSessionTurns(env.db, 's1');
        expect(await searchTurns(env.db, '选课')).toEqual([]);
        expect(env.raw.query('SELECT COUNT(*) AS n FROM turns WHERE session_id = ?').get('s1')).toEqual({ n: 0 });
        await deleteTurnsByMessage(env.db, 's2', ['m3']);
        expect(await searchTurns(env.db, '燕园')).toEqual([]);
        await clearTurns(env.db);
        expect(await searchTurns(env.db, '退课')).toEqual([]);
        expect(env.raw.query('SELECT COUNT(*) AS n FROM turns').get()).toEqual({ n: 0 });
      });
    });
  }

  test('recording twice is idempotent', async () => {
    const { db, raw } = open();
    const row = { msgId: 'm', at: 1, role: 'user' as const, text: '你好' };
    await recordTurns(db, 's', [row]);
    await recordTurns(db, 's', [row]);
    expect(raw.query('SELECT COUNT(*) AS n FROM turns').get()).toEqual({ n: 1 });
  });
});
