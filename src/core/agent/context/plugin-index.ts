/**
 * The `<可加载插件>` index (docs/ARCHITECTURE.md §5.2): one line per plugin that loads on demand.
 * A plugin is listed when it has tools, or when it is a learned skill (instructions only,
 * docs/SELF-EVOLVING.md §4.3) that was used in the last 90 days; a stale skill stays loadable
 * through plugins.search but costs no prompt line.
 */
export function loadableIndex(
  plugins: readonly { id: string; name: string; description: string; core?: boolean; skill?: boolean; tools?: Record<string, unknown> }[],
  staleSkills: ReadonlySet<string>,
): string {
  return plugins
    .filter((p) => !p.core && (Object.keys(p.tools ?? {}).length > 0 || (p.skill && !staleSkills.has(p.id))))
    .map((p) => `- ${p.id}：${p.name}，${p.description}`)
    .join('\n');
}
