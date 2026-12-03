import { isContextOverflowError } from './context/compaction-core';
import { isNetworkError } from './network-retry';

/**
 * What kind of failure ended a turn, so the chat can say what happened in plain words and offer
 * the right way out (retry, settings, feedback) instead of a raw provider message.
 */
export type ErrorKind = 'network' | 'auth' | 'quota' | 'rateLimit' | 'model' | 'overflow' | 'server' | 'setup' | 'unknown';

type Walked = { status?: number; texts: string[] };

function walk(e: unknown): Walked {
  const out: Walked = { texts: [] };
  const seen = new Set<unknown>();
  const visit = (x: unknown, depth: number) => {
    if (!x || depth > 5 || seen.has(x)) return;
    seen.add(x);
    if (typeof x === 'string') return void out.texts.push(x);
    if (typeof x !== 'object') return;
    const o = x as Record<string, unknown>;
    if (typeof o.statusCode === 'number') out.status ??= o.statusCode;
    if (typeof o.status === 'number') out.status ??= o.status;
    for (const k of ['message', 'responseBody', 'code', 'type']) if (typeof o[k] === 'string') out.texts.push(o[k] as string);
    visit(o.data, depth + 1);
    visit(o.cause, depth + 1);
    visit(o.lastError, depth + 1);
    if (Array.isArray(o.errors)) for (const x2 of o.errors) visit(x2, depth + 1);
  };
  visit(e, 0);
  return out;
}

/** Classify a turn's failure. `setup` = the app refused before calling the model (no key, no model). */
export function errorKind(e: unknown, opts: { setup?: boolean } = {}): ErrorKind {
  if (opts.setup) return 'setup';
  if (isContextOverflowError(e)) return 'overflow';
  const { status, texts } = walk(e);
  const text = texts.join(' ');
  if (status === 401 || status === 403 || /invalid[_ ]api[_ ]key|incorrect api key|unauthori[sz]ed|authentication|api key/i.test(text)) return 'auth';
  if (status === 402 || /insufficient[_ ]?(balance|quota|funds)|余额不足|billing|payment required|exceeded your current quota/i.test(text)) return 'quota';
  if (status === 429 || /rate[ _-]?limit|too many requests/i.test(text)) return 'rateLimit';
  if (status === 404 || /model[_ ]not[_ ]found|does not exist|no such model|unknown model/i.test(text)) return 'model';
  if (status !== undefined && status >= 500) return 'server';
  if (isNetworkError(e)) return 'network';
  return 'unknown';
}

/** Which actions the error card offers for a kind (retry is always there). */
export function errorActions(kind: ErrorKind): { settings: boolean; feedback: boolean } {
  return {
    settings: kind === 'auth' || kind === 'quota' || kind === 'model' || kind === 'setup',
    feedback: kind !== 'setup' && kind !== 'quota',
  };
}
