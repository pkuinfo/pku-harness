import type { ChatMessage } from '@/core/agent/session/chat-store';
import { textOf } from '@/core/agent/session/session-utils';

import { buildPlan, indexGrams, MAX_TURN_CHARS, rank, type Hit, type Row } from './grams';

/**
 * Session recall storage (docs/SELF-EVOLVING.md §4.4): the user's and the assistant's text of each
 * finished turn (never tool inputs or outputs) in the `turns` table, searched without a model
 * call. Every function takes the database, so tests can run them on bun:sqlite.
 */
export type RecallDb = {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: (string | number)[]): Promise<unknown>;
  getAllAsync<T>(sql: string, ...params: (string | number)[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, ...params: (string | number)[]): Promise<T | null>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
};

export type TurnRow = { msgId: string; at: number; role: 'user' | 'assistant'; text: string };

/** User and assistant messages as turn rows: text parts only (tool parts, notices and attachments are left out). */
export function turnsOf(messages: readonly ChatMessage[]): TurnRow[] {
  const out: TurnRow[] = [];
  for (const m of messages) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const text = textOf(m).trim();
    if (text) out.push({ msgId: m.id, at: m.createdAt, role: m.role, text: text.slice(0, MAX_TURN_CHARS) });
  }
  return out;
}

/** Idempotent per (session, message). */
export async function recordTurns(db: RecallDb, sessionId: string, rows: readonly TurnRow[]): Promise<void> {
  for (const r of rows) {
    await db.runAsync(
      'INSERT OR IGNORE INTO turns (session_id, msg_id, at, role, text, grams) VALUES (?, ?, ?, ?, ?, ?)',
      sessionId,
      r.msgId,
      r.at,
      r.role,
      r.text,
      indexGrams(r.text),
    );
  }
}

export const deleteSessionTurns = (db: RecallDb, sessionId: string) => db.runAsync('DELETE FROM turns WHERE session_id = ?', sessionId);

export const clearTurns = (db: RecallDb) => db.runAsync('DELETE FROM turns');

/** Rows of messages that were cut from a chat (编辑 truncates it). */
export async function deleteTurnsByMessage(db: RecallDb, sessionId: string, msgIds: readonly string[]): Promise<void> {
  for (const id of msgIds) await db.runAsync('DELETE FROM turns WHERE session_id = ? AND msg_id = ?', sessionId, id);
}

const hasFts = async (db: RecallDb) => !!(await db.getFirstAsync('SELECT 1 AS x FROM sqlite_master WHERE name = ?', 'turns_fts'));

/**
 * Full-text search when this SQLite build has FTS5 with the trigram tokenizer (CJK has no word
 * breaks, so trigrams are the tokenizer that works for it); otherwise a LIKE over a bigram
 * column. Decided from `PRAGMA compile_options` plus a trial `CREATE`, once; the table's
 * existence is the answer afterwards. Returns which one is in use.
 */
export async function ensureSearchIndex(db: RecallDb): Promise<'fts' | 'like'> {
  if (await hasFts(db)) return 'fts';
  const opts = await db.getAllAsync<{ compile_options: string }>('PRAGMA compile_options');
  if (!opts.some((o) => o.compile_options.includes('ENABLE_FTS5'))) return 'like';
  try {
    await db.execAsync(`
      CREATE VIRTUAL TABLE turns_fts USING fts5(text, content='turns', content_rowid='id', tokenize='trigram');
      CREATE TRIGGER turns_fts_ai AFTER INSERT ON turns BEGIN
        INSERT INTO turns_fts(rowid, text) VALUES (new.id, new.text);
      END;
      CREATE TRIGGER turns_fts_ad AFTER DELETE ON turns BEGIN
        INSERT INTO turns_fts(turns_fts, rowid, text) VALUES ('delete', old.id, old.text);
      END;
      INSERT INTO turns_fts(turns_fts) VALUES ('rebuild');
    `);
    return 'fts';
  } catch {
    // No trigram tokenizer (SQLite < 3.34) or a half-built index: back to the bigram column.
    await db.execAsync('DROP TRIGGER IF EXISTS turns_fts_ai; DROP TRIGGER IF EXISTS turns_fts_ad; DROP TABLE IF EXISTS turns_fts;').catch(() => {});
    return 'like';
  }
}

/** The best turn of up to `limit` other sessions that mention every word of `query`. */
export async function searchTurns(db: RecallDb, query: string, opts: { limit?: number; exclude?: string } = {}): Promise<Hit[]> {
  const plan = buildPlan(query, { fts: await hasFts(db), exclude: opts.exclude });
  if (!plan) return [];
  const rows = await db.getAllAsync<Row>(plan.sql, ...plan.params);
  return rank(rows, query, opts.limit ?? 3);
}
