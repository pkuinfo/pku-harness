import { describe, expect, test } from 'bun:test';

import { loadableIndex } from './plugin-index';

const tool = { t: {} };

describe('loadable plugin index', () => {
  const plugins = [
    { id: 'memory', name: '记忆', description: 'core', core: true, tools: tool },
    { id: 'wallet', name: '钱包', description: '校园卡余额', tools: tool },
    { id: 'empty', name: '空', description: '没有工具也不是技能' },
    { id: 'skill-gpa-compare', name: '成绩对比', description: '查成绩并与上学期对比', skill: true, tools: {} },
    { id: 'skill-old', name: '旧技能', description: '很久没用', skill: true },
  ];

  test('each active skill adds exactly one line, without tools', () => {
    expect(loadableIndex(plugins, new Set()).split('\n')).toEqual([
      '- wallet：钱包，校园卡余额',
      '- skill-gpa-compare：成绩对比，查成绩并与上学期对比',
      '- skill-old：旧技能，很久没用',
    ]);
  });

  test('a stale skill has no line', () => {
    const index = loadableIndex(plugins, new Set(['skill-old']));
    expect(index).not.toContain('skill-old');
    expect(index).toContain('skill-gpa-compare');
  });
});
