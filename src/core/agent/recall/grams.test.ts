import { describe, expect, test } from 'bun:test';

import { bigrams, buildPlan, indexGrams, queryTokens, rank, snippet, trigramOk, words, type Row } from './grams';

describe('words and bigrams', () => {
  test('split on ASCII and CJK punctuation, fold case and full-width', () => {
    expect(words('Hello, World！课程表（第二周）')).toEqual(['hello', 'world', '课程表', '第二周']);
    expect(words('ＡＢＣ　ｄｅｆ')).toEqual(['abc', 'def']);
  });
  test('bigrams slide over characters; one character has none', () => {
    expect(bigrams('课程表')).toEqual(['课程', '程表']);
    expect(bigrams('课')).toEqual([]);
    expect(bigrams('a😀b')).toEqual(['a😀', '😀b']);
  });
  test('indexGrams is padded and deduplicated', () => {
    expect(indexGrams('课程 课程表')).toBe(' 课程 程表 ');
    expect(indexGrams('a')).toBe(' ');
  });
  test('queryTokens dedupes and caps', () => {
    expect(queryTokens('选课 选课 退课')).toEqual(['选课', '退课']);
    expect(queryTokens('a b c d e f g h i j')).toHaveLength(8);
  });
  test('trigram needs three characters per word', () => {
    expect(trigramOk(['课程表'])).toBe(true);
    expect(trigramOk(['课程'])).toBe(false);
    expect(trigramOk([])).toBe(false);
  });
});

describe('buildPlan', () => {
  test('empty query has no plan', () => {
    expect(buildPlan('  ，。 ', { fts: true })).toBeNull();
  });
  test('fts plan MATCHes quoted words and excludes the session', () => {
    const p = buildPlan('课程表 deadline', { fts: true, exclude: 's1' })!;
    expect(p.mode).toBe('fts');
    expect(p.params).toEqual(['"课程表" AND "deadline"', 's1']);
    expect(p.sql).toContain('bm25');
  });
  test('short words fall back to bigram LIKE even with fts', () => {
    const p = buildPlan('选课', { fts: true })!;
    expect(p.mode).toBe('like');
    expect(p.params).toEqual(['% 选课 %']);
  });
  test('one-character words test the text', () => {
    const p = buildPlan('课', { fts: false })!;
    expect(p.sql).toContain('t.text LIKE ?');
    expect(p.params).toEqual(['%课%']);
  });
});

describe('snippet', () => {
  test('short text is returned whole, whitespace squashed', () => {
    expect(snippet('a  b\n c', ['b'])).toBe('a b c');
  });
  test('never exceeds the bound and centres the match', () => {
    const text = `${'前'.repeat(500)}目标词${'后'.repeat(500)}`;
    const s = snippet(text, ['目标词']);
    expect(s.length).toBeLessThanOrEqual(200);
    expect(s).toContain('目标词');
    expect(s.startsWith('…') && s.endsWith('…')).toBe(true);
  });
  test('match at the start has no leading ellipsis; at the end no trailing one', () => {
    const head = snippet(`开头${'x'.repeat(500)}`, ['开头']);
    expect(head.startsWith('…')).toBe(false);
    expect(head.length).toBeLessThanOrEqual(200);
    const tail = snippet(`${'x'.repeat(500)}结尾`, ['结尾']);
    expect(tail.endsWith('…')).toBe(false);
    expect(tail).toContain('结尾');
  });
  test('does not split a surrogate pair', () => {
    const s = snippet('😀'.repeat(300), ['x']);
    expect(s.length).toBeLessThanOrEqual(200);
    expect(/[\ud800-\udbff]…$|^…[\udc00-\udfff]/.test(s)).toBe(false);
  });
});

describe('rank', () => {
  const row = (sessionId: string, at: number, text: string): Row => ({ sessionId, at, role: 'user', text, title: `t-${sessionId}`, preview: null });
  test('drops rows that do not contain every word (bigram over-match)', () => {
    expect(rank([row('a', 1, '课表 程课')], '课程', 3)).toEqual([]);
  });
  test('one hit per session, higher score first, newer among equals', () => {
    const hits = rank([row('a', 1, '选课'), row('b', 5, '选课 选课 选课'), row('c', 9, '选课'), row('a', 3, '选课')], '选课', 5);
    expect(hits.map((h) => h.sessionId)).toEqual(['b', 'c', 'a']);
    expect(hits.find((h) => h.sessionId === 'a')!.at).toBe(3);
  });
  test('limit and title fallback', () => {
    const rows = [row('a', 1, '雨'), { ...row('b', 2, '雨'), title: null, preview: '预览' }];
    const hits = rank(rows, '雨', 1);
    expect(hits).toHaveLength(1);
    expect(rank(rows, '雨', 5).find((h) => h.sessionId === 'b')!.title).toBe('预览');
  });
});
