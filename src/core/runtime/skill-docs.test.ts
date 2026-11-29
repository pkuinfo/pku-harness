import { describe, expect, test } from 'bun:test';
import { skillFiles } from '@pku-harness/sdk';

import { countUse, reviewSkill, rollbackSkill, saveSkill, skillInfo, type SkillDoc, type SkillVersion } from './skill-docs';

const DAY = 86_400_000;
const decl = { campus: [], network: [], abilities: [], requires: [], effects: [] } as unknown as SkillVersion['decl'];
const version = (body: string, v: string): SkillVersion => ({
  files: skillFiles({ id: 'skill-gpa', name: '成绩对比', description: '查成绩并对比', body, version: v, createdAt: 0 }),
  hash: `${v}:${body}`,
  version: v,
  decl,
});
const save = (cur: SkillDoc | undefined, body: string, v: string, status: 'active' | 'pending', now = 1) =>
  saveSkill<SkillDoc>(cur, version(body, v), { id: 'skill-gpa', status, now, base: {} });

describe('learned skill documents', () => {
  test('a new skill starts with no uses; info reads name, description and body from PLUGIN.md', () => {
    const d = save(undefined, '先查成绩\n再算 GPA', '1.0.0', 'active');
    expect(skillInfo(d, 2)).toMatchObject({ id: 'skill-gpa', name: '成绩对比', description: '查成绩并对比', body: '先查成绩\n再算 GPA', status: 'active', uses: 0, version: '1.0.0' });
  });

  test('refining keeps one previous version; rollback swaps back', () => {
    const v1 = save(undefined, 'one', '1.0.0', 'active');
    const v2 = save(v1, 'two', '1.0.1', 'active');
    const v3 = save(v2, 'three', '1.0.2', 'active');
    expect(skillInfo(v3, 2)).toMatchObject({ body: 'three', previousVersion: '1.0.1' });
    const back = rollbackSkill(v3, 3);
    expect(skillInfo(back, 3)).toMatchObject({ body: 'two', version: '1.0.1', previousVersion: '1.0.2' });
  });

  test('a pending change leaves the active text in effect until approved', () => {
    const v1 = save(undefined, 'one', '1.0.0', 'active');
    const p = save(v1, 'two', '1.0.1', 'pending');
    expect(skillInfo(p, 2)).toMatchObject({ status: 'active', body: 'one', pendingBody: 'two' });
    expect(skillInfo(reviewSkill(p, false, 3)!, 3)).toMatchObject({ body: 'one' });
    expect(skillInfo(reviewSkill(p, false, 3)!, 3)?.pendingBody).toBeUndefined();
    expect(skillInfo(reviewSkill(p, true, 3)!, 3)).toMatchObject({ body: 'two', version: '1.0.1', previousVersion: '1.0.0' });
  });

  test('a pending new skill is dropped on reject, active on approve', () => {
    const p = save(undefined, 'one', '1.0.0', 'pending');
    expect(skillInfo(p, 2)?.status).toBe('pending');
    expect(reviewSkill(p, false, 3)).toBeNull();
    expect(skillInfo(reviewSkill(p, true, 3)!, 3)?.status).toBe('active');
  });

  test('uses count each load; 90 days without one is stale', () => {
    let d = save(undefined, 'one', '1.0.0', 'active', 0);
    expect(skillInfo(d, 91 * DAY)?.status).toBe('stale');
    d = countUse(countUse(d, 5 * DAY), 10 * DAY);
    expect(skillInfo(d, 91 * DAY)).toMatchObject({ status: 'active', uses: 2, lastUsedAt: 10 * DAY });
    expect(skillInfo(d, 101 * DAY)?.status).toBe('stale');
  });
});
