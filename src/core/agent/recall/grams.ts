/**
 * Pure text helpers for session recall (docs/SELF-EVOLVING.md §4.4): splitting text into words,
 * character bigrams for the LIKE fallback, the search SQL, and snippets around a match. No
 * database here.
 */

/** Characters that separate words: ASCII and CJK punctuation, symbols and whitespace (no \p{…}: Hermes). */
const SEPARATOR = /[\s\u0000-/:-@[-`{-¿ -⁯　-〿＀-／：-＠［-｀｛-･]+/;

/** A turn's text is stored (and indexed) up to this many characters. */
export const MAX_TURN_CHARS = 4000;
export const MAX_SNIPPET = 200;
const MAX_TOKENS = 8;
const MAX_GRAMS_PER_TOKEN = 12;

const chars = (s: string) => Array.from(s);

/** Lower-cased words of `text` (NFKC: full-width letters and punctuation fold to ASCII). */
export function words(text: string): string[] {
  return text.normalize('NFKC').toLowerCase().split(SEPARATOR).filter(Boolean);
}

/** Overlapping character pairs of one word ("课程表" → 课程 程表). Words of one character have none. */
export function bigrams(word: string): string[] {
  const c = chars(word);
  const out: string[] = [];
  for (let i = 0; i + 1 < c.length; i++) out.push(c[i] + c[i + 1]);
  return out;
}

/** The searchable column: every distinct bigram of the text, space-separated and space-padded. */
export function indexGrams(text: string): string {
  const seen = new Set<string>();
  for (const w of words(text.slice(0, MAX_TURN_CHARS))) for (const g of bigrams(w)) seen.add(g);
  return seen.size ? ` ${[...seen].join(' ')} ` : ' ';
}

/** The distinct words of a search query (the pieces that must all appear), capped. */
export function queryTokens(query: string): string[] {
  return [...new Set(words(query))].slice(0, MAX_TOKENS);
}

/** FTS5's trigram tokenizer finds nothing for fewer than three characters. */
export const trigramOk = (tokens: string[]) => tokens.length > 0 && tokens.every((t) => chars(t).length >= 3);

export type Plan = { mode: 'fts' | 'like'; sql: string; params: (string | number)[] };

/** How many rows the database returns before the precise filter and ranking in JS. */
export const CANDIDATES = 60;

/**
 * The SQL for a search. `fts`: trigram MATCH over the whole text, best match first. Otherwise
 * every bigram of every word must be in the `grams` column (one-character words: a substring
 * test on the text). Both over-match a little (words need not be adjacent); `rank` fixes that.
 */
export function buildPlan(query: string, opts: { fts: boolean; exclude?: string }): Plan | null {
  const tokens = queryTokens(query);
  if (!tokens.length) return null;
  const select = 'SELECT t.session_id AS sessionId, t.at AS at, t.role AS role, t.text AS text, s.title AS title, s.preview AS preview';
  const params: (string | number)[] = [];
  const where: string[] = [];
  let from: string;
  let order: string;
  const useFts = opts.fts && trigramOk(tokens);
  if (useFts) {
    from = 'FROM turns_fts JOIN turns t ON t.id = turns_fts.rowid LEFT JOIN sessions s ON s.id = t.session_id';
    where.push('turns_fts MATCH ?');
    params.push(tokens.map((t) => `"${t}"`).join(' AND '));
    order = 'ORDER BY bm25(turns_fts), t.at DESC';
  } else {
    from = 'FROM turns t LEFT JOIN sessions s ON s.id = t.session_id';
    for (const token of tokens) {
      const grams = [...new Set(bigrams(token))].slice(0, MAX_GRAMS_PER_TOKEN);
      if (grams.length) {
        for (const g of grams) {
          where.push('t.grams LIKE ?');
          params.push(`% ${g} %`);
        }
      } else {
        where.push('t.text LIKE ?');
        params.push(`%${token}%`);
      }
    }
    order = 'ORDER BY t.at DESC';
  }
  if (opts.exclude) {
    where.push('t.session_id <> ?');
    params.push(opts.exclude);
  }
  return { mode: useFts ? 'fts' : 'like', sql: `${select} ${from} WHERE ${where.join(' AND ')} ${order} LIMIT ${CANDIDATES}`, params };
}

/** At most `max` characters of `text` around the first of `needles` it contains, with … where cut. */
export function snippet(text: string, needles: string[], max = MAX_SNIPPET): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const lower = flat.toLowerCase();
  let at = -1;
  let len = 0;
  for (const n of needles) {
    const i = lower.indexOf(n);
    if (i >= 0 && (at < 0 || i < at)) {
      at = i;
      len = n.length;
    }
  }
  if (at < 0) at = 0;
  // UTF-16 units throughout, backing off a split surrogate pair; two units are kept for the ellipses.
  const room = max - 2;
  let start = Math.max(0, at - Math.floor((room - len) / 3));
  const end0 = Math.min(flat.length, start + room);
  start = Math.max(0, end0 - room);
  let end = end0;
  if (start > 0 && /[\udc00-\udfff]/.test(flat[start])) start++;
  if (end < flat.length && /[\ud800-\udbff]/.test(flat[end - 1])) end--;
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

export type Row = { sessionId: string; at: number; role: string; text: string; title: string | null; preview: string | null };
export type Hit = { sessionId: string; title: string; at: number; snippet: string };

/**
 * Keep rows that really contain every word, score them (more occurrences, the whole phrase
 * adjacent), keep each session's best turn, and order: best score first, newest among equals.
 */
export function rank(rows: Row[], query: string, limit: number): Hit[] {
  const tokens = queryTokens(query);
  if (!tokens.length) return [];
  const phrase = tokens.join(' ');
  const best = new Map<string, { row: Row; score: number }>();
  for (const row of rows) {
    const norm = words(row.text).join(' ');
    if (!tokens.every((t) => norm.includes(t))) continue;
    let score = 0;
    for (const t of tokens) score += Math.min(3, norm.split(t).length - 1);
    if (tokens.length > 1 && norm.includes(phrase)) score += 3;
    const cur = best.get(row.sessionId);
    if (!cur || score > cur.score || (score === cur.score && row.at > cur.row.at)) best.set(row.sessionId, { row, score });
  }
  return [...best.values()]
    .sort((a, b) => b.score - a.score || b.row.at - a.row.at)
    .slice(0, limit)
    .map(({ row }) => ({ sessionId: row.sessionId, title: row.title || row.preview || '', at: row.at, snippet: snippet(row.text, tokens) }));
}
