import type { ChatMessage } from '@/core/agent/session/chat-store';
import { getDb } from '@/core/store/db';
import { kv } from '@/core/store/kv';

import { deleteSessionTurns, deleteTurnsByMessage, recordTurns, turnsOf } from './turns';

/** Everything here is best effort: recall never breaks a chat. */
const warn = (what: string) => (e: unknown) => console.warn(`session recall: ${what} failed`, e);

/** Store the user's and the assistant's text of a turn that just finished. */
export function recordFinishedTurn(sessionId: string, messages: readonly ChatMessage[], userId: string, assistantId: string): void {
  const wanted = messages.filter((m) => m.id === userId || m.id === assistantId);
  getDb()
    .then((db) => recordTurns(db, sessionId, turnsOf(wanted)))
    .catch(warn('record'));
}

/** Messages cut from a chat (编辑) leave recall too. */
export function forgetMessages(sessionId: string, dropped: readonly ChatMessage[]): void {
  if (!dropped.length) return;
  getDb()
    .then((db) => deleteTurnsByMessage(db, sessionId, dropped.map((m) => m.id)))
    .catch(warn('forget messages'));
}

/** A deleted chat leaves recall (awaited by the caller: deletion must not leave text behind). */
export async function forgetSession(sessionId: string): Promise<void> {
  const db = await getDb();
  await deleteSessionTurns(db, sessionId);
}

const BACKFILL_LIMIT = 200;
const flag = kv('recall');

/**
 * Once: index the 200 most recent stored chats. Idempotent (rows are keyed by session and message,
 * and the flag is only set after a full pass), runs in the background after boot.
 */
export async function backfillTurns(): Promise<void> {
  if (await flag.get<boolean>('backfilled')) return;
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string }>('SELECT id FROM sessions ORDER BY updated_at DESC LIMIT ?', BACKFILL_LIMIT);
  const records = kv('session');
  for (const { id } of rows) {
    const rec = await records.get<{ messages?: ChatMessage[] }>(id);
    const turns = turnsOf(rec?.messages ?? []);
    if (turns.length) await db.withTransactionAsync(() => recordTurns(db, id, turns));
    // Yield between chats so the UI thread stays free.
    await new Promise((r) => setTimeout(r, 0));
  }
  await flag.set('backfilled', true);
}

export function startBackfill(): void {
  backfillTurns().catch(warn('backfill'));
}
