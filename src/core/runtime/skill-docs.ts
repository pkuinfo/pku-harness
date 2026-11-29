import { isStaleSkill, splitFrontmatter, type declarations, type SkillInfo } from '@pku-harness/sdk';

/**
 * Learned skills (docs/SELF-EVOLVING.md §4.3) are local plugin documents with a `skill` record
 * beside them: status, use counter, the agent's last note. Pure state changes, so doc-plugins.ts
 * only stores and registers; unit-tested here.
 */

export type SkillVersion = { files: Record<string, string>; hash: string; version: string; decl: ReturnType<typeof declarations> };

const versionOf = (d: SkillVersion): SkillVersion => ({ files: d.files, hash: d.hash, version: d.version, decl: d.decl });

export type SkillMeta = {
  /** pending: a new skill waiting for the user's approval (not registered, not loadable). */
  status: 'active' | 'pending';
  uses: number;
  lastUsedAt?: number;
  createdAt: number;
  note?: string;
};

export type SkillDoc = SkillVersion & {
  id: string;
  updatedAt: number;
  skill?: SkillMeta;
  previous?: SkillVersion;
  /** A change to an active skill waiting for the user's approval. */
  pending?: SkillVersion;
};

const bodyOf = (files: Record<string, string>) => splitFrontmatter(files['PLUGIN.md'] ?? '').body.trim();
const field = (files: Record<string, string>, key: string) => {
  const m = new RegExp(`^${key}: (.*)$`, 'm').exec(splitFrontmatter(files['PLUGIN.md'] ?? '').yaml);
  if (!m) return '';
  try {
    return String(JSON.parse(m[1]!));
  } catch {
    return m[1]!.trim();
  }
};

/** Write a version: new skill, replacement of the active text (kept as `previous`), or a pending change. */
export function saveSkill<D extends SkillDoc>(cur: D | undefined, next: SkillVersion, opts: { id: string; status: 'active' | 'pending'; note?: string; now: number; base: Omit<D, keyof SkillDoc> }): D {
  const { id, status, note, now } = opts;
  if (!cur) {
    return { ...opts.base, ...next, id, updatedAt: now, skill: { status, uses: 0, createdAt: now, ...(note ? { note } : {}) } } as D;
  }
  const meta: SkillMeta = { ...(cur.skill ?? { status: 'active', uses: 0, createdAt: now }), ...(note ? { note } : {}) };
  // A pending new skill stays pending, its text replaced; an active one keeps working until a
  // pending change is approved.
  if (status === 'pending' && meta.status === 'active') return { ...cur, skill: meta, pending: next, updatedAt: now };
  const previous = meta.status === 'active' && cur.hash !== next.hash ? versionOf(cur) : cur.previous;
  return { ...cur, ...next, previous, pending: undefined, skill: { ...meta, status: meta.status === 'pending' ? status : 'active' }, updatedAt: now };
}

/** The user approves or rejects what is pending. null: the (new) skill is gone. */
export function reviewSkill<D extends SkillDoc>(cur: D, approve: boolean, now: number): D | null {
  if (cur.skill?.status === 'pending') return approve ? { ...cur, skill: { ...cur.skill, status: 'active' }, updatedAt: now } : null;
  if (!cur.pending) return cur;
  if (!approve) return { ...cur, pending: undefined, updatedAt: now };
  return { ...cur, ...cur.pending, previous: versionOf(cur), pending: undefined, updatedAt: now };
}

export function rollbackSkill<D extends SkillDoc>(cur: D, now: number): D {
  if (!cur.previous) return cur;
  return { ...cur, ...cur.previous, previous: versionOf(cur), updatedAt: now };
}

/** `plugins.use` loaded it. */
export function countUse<D extends SkillDoc>(cur: D, now: number): D {
  if (!cur.skill) return cur;
  return { ...cur, skill: { ...cur.skill, uses: cur.skill.uses + 1, lastUsedAt: now } };
}

export function skillInfo(d: SkillDoc, now: number): SkillInfo | null {
  const m = d.skill;
  if (!m) return null;
  return {
    id: d.id,
    name: field(d.files, 'name') || d.id,
    description: field(d.files, 'description'),
    version: d.version,
    body: bodyOf(d.files),
    status: m.status === 'pending' ? 'pending' : isStaleSkill(m, now) ? 'stale' : 'active',
    uses: m.uses,
    ...(m.lastUsedAt ? { lastUsedAt: m.lastUsedAt } : {}),
    createdAt: m.createdAt,
    updatedAt: d.updatedAt,
    ...(m.note ? { note: m.note } : {}),
    ...(d.pending ? { pendingBody: bodyOf(d.pending.files) } : {}),
    ...(d.previous ? { previousVersion: d.previous.version } : {}),
  };
}
