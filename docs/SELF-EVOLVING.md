# Self-evolving agent: principles and implementation plan

Design spec, 2026-11-29. Owner: agent core + copilot/memory plugins. Related:
[AGENT-HARNESS.md](AGENT-HARNESS.md) §5 (context assembly, §5.7 memory), [COPILOT.md](COPILOT.md)
(phone control, payment boundary), [PLUGIN-LANGUAGE.md](PLUGIN-LANGUAGE.md) (shareable documents),
[ARCHITECTURE.md](ARCHITECTURE.md) §5.2 (the agent finds its own plugins). Reference studied:
Hermes Agent (NousResearch, "the agent that grows with you"), paths below are relative to its repo.

The goal in one sentence: the agent remembers what the student did and likes, and every repeated
task gets faster, cheaper and quieter, without a server, without extra model calls the user didn't
ask for, and without anything learned from untrusted content ever becoming an instruction.

**Priority (project owner, 2026-11-29): learning from Copilot sessions is Phase 1.** A Copilot
task today is the most expensive thing the app does (15–40 model steps, each with a screen read),
and the most repetitive (the same drink from the same shop, the same mini program path). Phases 2–5
cover user facts, learned skills, session recall and consolidation.

---

## 1. Principles

1. **Procedures first, facts second.** What makes the agent faster is a remembered *way to do a
   task* (taps, tool sequences, choices), not a longer list of facts; facts only make it more
   personal. (Hermes routes task knowledge to skills before memory for the same reason.)
2. **Learning is a by-product of doing, never a separate model call.** Every run already produces a
   trace (tool calls, screens, results); the harness compiles that trace deterministically. The
   model is asked at most for a name and a one-line choice summary, inside the turn it is already
   running. No background "review" forks: each one would cost the user a full-context request.
3. **Replay is code, exploring is the model.** A learned procedure runs as a host-side executor
   (one tool call), the model is called only where the procedure stops: a choice that changed, a
   screen that no longer matches, or a step only a human may do. Fewer model steps is the metric.
4. **Verify, then act, then learn from the diff.** A replayed step is matched against the live
   screen before it is tapped; a mismatch returns control to the model instead of guessing; the
   steps the model then takes become the next version of the procedure.
5. **Learned content is data with provenance, never an instruction.** Labels, choices, facts and
   skills pass the memory gate (one clean line, no secrets, no imperative text); anything written
   after the agent read third-party content in the turn is pending until the user approves it
   (OWASP ASI06), except what the user's own message asked for.
6. **Learned procedures can only remove exploration, never confirmation.** Replay runs through the
   same `assessTap` policy as the model: a money or submit button stops it; a payment, password,
   course drop or post always ends in the existing handoff or approval. "Faster" means fewer
   screen reads, not fewer human decisions.
7. **Ask lightly, once, with the answer prefilled.** When a repeat task has saved choices and the
   request leaves them open, one question: "跟上次一样：蜜雪冰城中关村店，冰鲜柠檬水大杯少冰？" If the
   request already states the choices, or says 老样子/same as usual, no question.
8. **Bounded in tokens, items and time.** Hard caps per store, snapshot-once-per-chat plus deltas
   (AGENT-HARNESS §5.1), one index line per learned skill, decay by non-use; nothing grows without
   the user noticing.
9. **One place, one switch.** Everything learned (memories, Copilot routes, skills) is listed,
   editable and deletable on the existing AI 记忆 screen; one switch 从使用中学习 turns all learning
   off. Settings stays minimal: no per-feature knobs.
10. **Everything learned is a plugin artefact.** Routes live in the Copilot plugin, facts in the
    memory plugin, skills are local plugin documents (`PLUGIN.md`), so they install, export, share
    and version like everything else; the human and the agent operate them through the same tools.

### What is learned, from which signals, when, and how it feeds back

| Learned | Signals | When written | Feeds back as |
|---|---|---|---|
| **Copilot playbook** (per app × task: steps, dead ends, choices) | tool trace of a Copilot run; success = handoff reached or `end(learned.outcome: done)`; user's choices stated in the message; what the user changed during a handover (native, Phase 1b) | at `copilot.end` (deterministic compile), in the same turn | `copilot.status` lists matching playbooks; `copilot.replay` executes one; the model fills the gaps |
| **Preferences / facts** about the user | explicit statements, corrections ("不是…，是…"), repeated choices the user stated themselves | in-turn (`memory.remember`), `/learn`, a cheap nudge line every 8 turns | first-turn snapshot + deltas (unchanged, §5.7) |
| **Skill** (a procedure over campus tools) | the same multi-tool task done twice, a difficult task that succeeded, the user saying "下次也这样" | in-turn, by the agent, as a local `PLUGIN.md` instruction document | one index line in `<可加载插件>`; `plugins.use` loads the body |
| **Past conversations** | nothing written: the stored sessions are the store | — | `sessions.search` (FTS, no model call) |
| **Failures to avoid** | dead ends in a trace, a replay step that stopped matching | in the playbook's `avoid` list, never as a memory fact | replay skips them; the model sees them in the playbook it loads |
| **Speed** | tool calls, observes, wall time, model steps per run | every Copilot run | playbook stats; usage screen tile; the row "27 次调用 → 6 次" |

---

## 2. Hermes Agent: what we take, adapt, reject

| Hermes mechanism (file) | Decision | Why |
|---|---|---|
| Two small capped memory files, `memory_char_limit` 2200 / `user_char_limit` 1375, written only through a `memory` tool, snapshot frozen at session start so the prefix cache holds (`tools/memory_tool.py`, `tools/memory_tool_store.py`, `agent/system_prompt.py::_memory_parts`, `hermes_cli/config_defaults.py`) | **Already have, keep** | Our memory plugin already does the same with items (≤ 30 / 1,500 chars snapshot, deltas after). We keep items, not files: per-item provenance and approval need them. |
| "Skills come first: when you learn something while doing a task" (`agent/prompt_builder.py::build_memory_guidance`, `SKILLS_GUIDANCE`) | **Take** as principle 1 | Procedures are what make repeats fast. |
| `skill_manage` create / patch with read-before-write, `MAX_SKILL_CONTENT_CHARS` 100k, 60-char index descriptions (`tools/skill_manager_tool.py`, `tools/skill_manager_guards.py`, `agent/skill_utils.py`) | **Adapt**: a learned skill = a local `PLUGIN.md` document (instructions only), ≤ 2,000 chars, one index line; edit = `plugins.source` → new version | We already have the document format, loader, index line and on-demand loading (ARCHITECTURE §5.2). No second skill system. |
| Background review fork after a reply every 10 user turns / 10 tool iterations, `_REVIEW_MAX_ITERATIONS` 16, "Be ACTIVE — most sessions produce at least one skill update" (`agent/turn_finalizer.py::_mirror_turn_to_memory`, `agent/background_review.py`, `agent/review_signals.py`) | **Reject** the fork; **adapt** the cadence | A fork is a full-context request the user pays for (BYO key). We compile Copilot traces deterministically and add a ~30-token nudge line to the next `<context>` block every 8 turns without a write (§4.3). |
| `_DO_NOT_CAPTURE_BLOCK`: no environment failures, no "negative claims about tools", no unresolved dead ends as lessons (`agent/background_review.py`) | **Take** | Dead ends go into a playbook's `avoid` list only; never into memory facts or skills. |
| Skills guard: scanner with trust levels, agent-created skills scanned in unattended forks (`tools/skills_guard.py`, `tools/threat_patterns.py`), write approval staging (`tools/write_approval.py`) | **Take** | Our gate (`policy.ts`) extends to labels and skill bodies; a skill may declare no `campus`/`network`/`abilities`; anything written in a tainted turn is pending. |
| Threat scan at memory load, `[BLOCKED: …]` placeholder in the snapshot (`tools/memory_tool_store.py`) | **Take** | `parseItems` already drops broken items; add the instruction/secret check at load, so an old or hand-edited item can't inject. |
| `session_search` over FTS5 + trigram (CJK), raw messages, no LLM, 3–10 results, `_READ_MAX_CONTENT` 2000 (`tools/session_search_tool.py`, `persistence/sqlite/_schema_ddl.py`) | **Take** (Phase 4) | Cheapest recall there is; our sessions are already in SQLite. |
| Curator: idle-only, every 168 h, stale 14 d, archive 30 d, never deletes, LLM consolidation opt-in (`agent/curator.py`) | **Adapt** | Deterministic decay/archive on foreground when idle (§4.6); LLM consolidation only when the user taps 整理. |
| Skill usage telemetry `.usage.json` (`tools/skill_usage.py`) | **Take** as playbook/skill `stats` | Needed for "getting faster" and for decay. |
| Honcho dialectic user model, cadence/depth/char knobs (`website/docs/user-guide/features/honcho.md`, `agent/memory_provider.py`) | **Reject** | Needs a server and extra model calls per turn. Our user model is the memory items plus the user's own pinned "about me" line. |
| `SOUL.md` persona file (`agent/prompt_builder.py::load_soul_md`) | **Reject** | Persona changes rewrite the system prompt (cache miss); a pinned memory ("用户希望回答简短") is the per-user layer. |
| `/learn`, `/refine` commands (`agent/learn_prompt.py`, `hermes_cli/commands.py`) | **Take** `/learn` (Phase 2) | One explicit, cache-friendly side request on the session prefix; results are pending items the user approves. |
| Compression keeps verbatim user messages and reloads memory from disk (`agent/context_compressor.py`) | **Already have** | Our compaction summary has `## 用户的目标与偏好`; memory re-enters as deltas. |

---

## 3. Audit: what PKU harness already has, and the gaps

**Have**

- **Memory plugin** (`plugins/plugins/memory/src`): items with kind/pinned/status/source, `remember`
  with `similar`/`replaces`, `recall` by bigram overlap (`rank.ts`), write gate (`policy.ts`:
  `cleanText`, `containsSecret`, `isInstruction`, taint `admission`), retraction log, deterministic
  snapshot via `context()`, pending approvals, full manage screen, 自动记住 switch, export, clear.
  Caps: 300 items, 120 chars (route 400), 30 pending.
- **Copilot route memory** is only a *convention*: `memory` kind `route`, free text
  `"<app>·<task>: step → step → …"`, written and read by the model following the Copilot
  instructions (`plugins/plugins/copilot/src/index.ts` instructions paragraph "Routes, so a task you
  have done before goes fast"); `admission()` lets a route through the taint gate while 自动记住 is
  on. The model must call `memory__recall` itself, follow the text itself, and rewrite it itself.
  There are no stats, no versioning, no choices, no dead ends, and following a route still costs one
  model step per tap.
- **`replayRestore`** (`plugins/plugins/copilot/src/restore.ts`): a host-side, model-free executor
  that taps a list of labels back after a mini-program reload: `findLabel` (exact, then prefix,
  clickable first), furthest-label-first, cart fallback, add-to-cart never repeated, `assessTap`
  must return `write`, waits for loading pages. ~1.5 s vs 13 s for the model. This is the seed of
  the replay engine.
- **Action policy** (native, `modules/phone-control/android/.../policy/PhoneActionPolicy.kt`,
  `core/PhoneEngine.kt` lines ~190–243): MONEY on submit/pay/payment sheets → `HANDOFF` failure;
  `opensOrderPage` buttons are ordinary taps. Replay inherits this for free.
- **Handoff round trip** (`handoffAndWait`): returns the screen after the user's Done. It does not
  report what the user tapped meanwhile.
- **Trace material**: every Copilot tool result is a `PhoneSnapshot` (package, elements with
  `text`, `resourceId`, `role`, `bounds`, `clickable`) or `{ ok, changed, error, screen }`;
  `usage` records `tools: ToolCallUsage[]` per model step (`src/core/usage/types.ts`), so model
  steps per task are already measurable.
- **Taint plumbing**: `TurnInfo` (`tainted`, `userAsked`, `sessionId`) reaches every tool via
  `ctx.turn`; `asksToRemember` in `assembly.ts`.
- **Context assembly**: `PluginDef.context()` per plugin, `newFacts` dedupe, retraction marks.
- **Plugin documents**: local drafts (`src/core/runtime/doc-plugins.ts`, `source: 'local'`),
  authoring tools `plugins.reference/validate/tryTool/source/install`, `HostServices.docs.review`.
- **On-demand plugins**: `<可加载插件>` index line + `plugins.use` (`loaded-plugins.ts`).
- **Scheduler `agent` action** (`src/core/scheduler/agent-run.ts`): read-only, fresh session,
  `AGENT_MAX_STEPS`; and `compactIfIdle` at the end of a turn (`run.ts`) is the existing
  "after the reply, in the background" hook.
- **Settings registry** (`src/core/settings/registry.ts`): one typed list the agent and the UI share.

**Gaps**

1. No structured record of a Copilot run; routes are model prose, no stats, no versions, no choices.
2. Replay exists only for the reload case; nothing replays a whole task, and the model is still in
   the loop for every tap of a "known" route.
3. Nothing captures what the user did during a handover (which shop they switched to, which size).
4. No measure of "faster" shown anywhere.
5. No learned procedures outside Copilot (multi-tool campus tasks are re-planned every time).
6. No recall across sessions.
7. No global learning switch; learned things live in two plugins' KV without one list.
8. No decay: 300 memories then `full`.

---

## 4. Design

### 4.1 Copilot playbooks (Phase 1, the centre)

A **playbook** is what the Copilot plugin learns from one or more runs of the same kind of task in
one app: the taps that worked, the choices made, the dead ends, how the run ended, and how fast it
was. It replaces `memory` kind `route` (kept readable for migration, §5 Phase 1).

#### 4.1.1 Trace: what is recorded per run

Recording is done inside the Copilot plugin by wrapping every phone tool's `execute`
(`plugins/plugins/copilot/src/trace.ts`, `TraceRecorder`). One recorder per `sessionId`, kept in
module memory for the run and flushed to KV `trace:<sessionId>` after every step (an app kill
mid-task keeps the partial trace; stale traces older than 24 h are dropped at next start).

```ts
// plugins/plugins/copilot/src/trace.ts (zod, exported for tests)
export const traceStep = z.object({
  i: z.number().int(),                       // step index in the run
  at: z.number(),                            // ms
  op: z.enum(['launch', 'tap', 'type', 'submit', 'scroll', 'back', 'wait', 'observe', 'look', 'tapAt', 'typeAt', 'setProgress', 'handoff', 'replay']),
  app: z.string().nullable(),                // packageName of the screen the op acted on
  target: z.object({                         // for tap/type/submit/setProgress; from the snapshot the model acted on
    label: z.string().max(40),               // element text, scrubbed (§4.1.6); '' when none
    resourceId: z.string().max(60).nullable(),
    role: z.string().max(30),
    siblings: z.array(z.string().max(40)).max(8).optional(), // texts of clickable neighbours in the same row/group: tells a choice from a navigation tap
  }).optional(),
  text: z.object({ kind: z.enum(['search', 'note', 'other']), value: z.string().max(60) }).optional(), // typed text; never from a field with secret=true; never for typeAt
  value: z.number().optional(),              // setProgress
  before: z.string().max(80),                // screen signature before: `${app}|${top 3 texts or resourceIds}` (§4.1.6)
  after: z.string().max(80).nullable(),      // screen signature after (null on error)
  ok: z.boolean(),
  changed: z.boolean().nullable(),
  error: z.string().max(60).optional(),      // STALE, HANDOFF, LOCKED… (code only)
  effect: z.enum(['write', 'public', 'money']).optional(),
});
export const trace = z.object({
  sessionId: z.string().uuid(),
  startedAt: z.number(),
  chatSessionId: z.string().optional(),
  apps: z.array(z.string()),
  steps: z.array(traceStep).max(400),
  handoffs: z.array(z.object({
    atStep: z.number().int(),
    note: z.string().max(120),
    orderPage: z.array(z.string().max(40)).max(24).optional(), // scrubbed texts of the page handed over (merchant, items, options); no amounts, addresses, phones
    afterDone: z.string().max(80).nullable(),                  // signature after Done
    userActions: z.array(z.string().max(40)).max(30).optional(), // Phase 1b (native): labels the user tapped while handed over
  })),
  replayed: z.object({ playbookId: z.string(), reached: z.number(), of: z.number() }).optional(),
  ended: z.enum(['done', 'handedOff', 'failed', 'abandoned', 'stopped']).optional(),
});
```

What counts as a **dead end** (computed at compile time, not recorded as a flag): a `tap` whose
`after` signature is left by a `back` within the next 2 steps without a `tap` on a target that
reappears later; a `tap` with `changed: false` or `error: STALE` followed by a different tap on the
same `before`; a `scroll` run of ≥ 3 with no tap after it. These become `avoid` entries, never steps.

What counts as a **choice**: a `tap` whose `target.siblings` has ≥ 2 entries that look like options
(same role, short texts, one of them marked selected in the next snapshot) or whose label matches
the option lexicon (`大杯|中杯|小杯|少冰|去冰|常温|热|无糖|少糖|半糖|标准糖|多糖|自取|外送|堂食|打包|Large|Medium|Small|Less ice|No ice|…`,
extendable list in `choices.ts`). The choice records `{ group: siblings, picked: label }`.

#### 4.1.2 Compile: trace → playbook (deterministic, in the `end` tool)

`compileTrace(trace, learned)` (pure, tested) runs when the agent calls `copilot.end` or the host
releases the run (`PhoneSessionLease` → the plugin's lease callback), **only when learning is on
(`ai.learning`) and the run reached a goal** (`ended` is `done` or `handedOff`, or `handoffs.length > 0`):

1. Drop `observe`, `wait`, `look`, failed steps and dead ends; collapse repeated `scroll`s into one
   `scroll` step with a `until` label (the label tapped right after).
2. Keep the ordered **steps**: `launch`, `tap` (label + resourceId + siblings when a choice), `type`
   (search/note text; `other` texts are dropped), `submit`, `scroll`, `setProgress`. A step that
   `assessTap` judged `money` or that ended in `HANDOFF` becomes a terminal `handoff` step.
3. Mark **choices** (§4.1.1) with `source: 'user'` when the picked label (or its number/size word)
   occurs in the user's message of the turn (`learned.userText`, passed by the model; the plugin
   matches tokens), else `'agent'`.
4. **Avoid** list: ≤ 8 entries `{ at: before-signature, label, reason: 'back' | 'noChange' | 'stale' }`.
5. **Stats** for this run: `toolCalls`, `observes`, `ms`, `replayedSteps`.
6. Name: `learned.task` from the model (≤ 24 chars, scrubbed; e.g. `点单 蜜雪冰城`), app = the
   package most steps acted in, `title` = `<app label>·<task>`.
7. Upsert: find the existing playbook with the same `app` and `similarity(taskKey) ≥ 0.6`
   (`rank.ts` tokens, moved to the SDK §5). If found and this run **replayed** it: patch only the
   steps after `replayed.reached` (the deviation) and bump `version`; keep the previous steps as
   `history[0]` (≤ 3 kept). If found and not replayed: replace steps when the new run has fewer
   steps or the old one has `uiChanged ≥ 2`, else merge choices and stats only. If not found: create.

```ts
// plugins/plugins/copilot/src/playbooks.ts
export const playbookStep = z.discriminatedUnion('op', [
  z.object({ op: z.literal('launch'), app: z.string() }),
  z.object({ op: z.literal('tap'), label: z.string().max(40), resourceId: z.string().max(60).nullable(), choice: z.object({ group: z.array(z.string().max(40)).max(8), picked: z.string().max(40), source: z.enum(['user', 'agent']) }).optional() }),
  z.object({ op: z.literal('type'), kind: z.enum(['search', 'note']), value: z.string().max(60), then: z.enum(['submit', 'none']) }),
  z.object({ op: z.literal('scroll'), direction: z.enum(['up', 'down']), until: z.string().max(40) }),
  z.object({ op: z.literal('setProgress'), label: z.string().max(40), value: z.number() }),
  z.object({ op: z.literal('handoff'), note: z.string().max(120) }),   // always terminal; replay never executes it
]);
export const playbook = z.object({
  id: z.string(),                 // `pb<base36>`
  app: z.string(),                // packageName
  appLabel: z.string().max(40),
  task: z.string().max(24),       // model-named, scrubbed
  taskKey: z.string(),            // normalized `${appLabel} ${task}` for ranking
  title: z.string().max(60),
  steps: z.array(playbookStep).max(40),
  avoid: z.array(z.object({ at: z.string().max(80), label: z.string().max(40), reason: z.enum(['back', 'noChange', 'stale']) })).max(8),
  version: z.number().int(),
  history: z.array(z.object({ version: z.number().int(), steps: z.array(playbookStep), at: z.number() })).max(3),
  status: z.enum(['active', 'pending']),  // pending: learning was on but the run's choices came from a tainted source and the user has to approve (§4.1.6)
  stats: z.object({
    runs: z.number().int(), successes: z.number().int(), uiChanged: z.number().int(),
    first: z.object({ toolCalls: z.number(), ms: z.number() }),        // the run that created it
    last: z.object({ toolCalls: z.number(), ms: z.number(), replayedSteps: z.number(), at: z.number() }),
    best: z.object({ toolCalls: z.number(), ms: z.number() }),
  }),
  createdAt: z.number(), updatedAt: z.number(), lastUsedAt: z.number().nullable(),
  source: z.object({ chatSessionId: z.string().optional() }),
});
```

Caps: ≤ 60 playbooks per device (at the cap, the least recently used unpinned-by-use one is
archived to `history`-less `archived:<id>` for 30 days, then dropped; the user sees archived ones
greyed on the screen); steps ≤ 40; KV ≤ 256 KB (plugin limit) is enough: a playbook is ~2 KB.

#### 4.1.3 Recall: the model learns about a playbook for free

`copilot.status` (already the first call of every Copilot task) returns, in addition,
`playbooks: [{ id, title, app, choices: ['冰鲜柠檬水', '大杯', '少冰'], lastUsedAt, savedCalls }]`
for the top 8 by `lastUsedAt` (≈ 250 tokens; titles and choice labels only, no steps). A new tool
`copilot.recall({ goal, app? })` ranks all active playbooks by `similarity(goal, taskKey)` +
recency and returns ≤ 5 with their steps (for a long tail, and for the model to read `avoid`).

The Copilot instructions replace the "Routes…" paragraph with:

> Playbooks: `status.playbooks` lists tasks done before in each app, with the choices made last
> time. When the user's request matches one (same app, same kind of task), do not explore: call
> `replay` with its id and the choices for this time (`choices: { "大杯": "中杯" }` to swap an
> option; omit to keep last time's). If the request leaves a saved choice open (no shop, size or
> option named) and it is not "老样子/same as usual", ask one short question first with last time's
> values prefilled: "跟上次一样：蜜雪冰城中关村店，冰鲜柠檬水大杯少冰？"; one question, never a
> list of questions. `replay` returns where it stopped and that screen: continue from there as
> usual (a choice that is not on the screen, a changed page, or the handoff step, which you do
> yourself as always). When the task ends, call `end` with `learned: { task, outcome, userText }`
> so the run is saved as a playbook; name the task as the user would (e.g. "点单 蜜雪冰城"), never
> with prices, addresses, names or codes. Don't mention playbooks unless the user asks.

#### 4.1.4 Replay: fast, verified, model-free until it isn't

`copilot.replay({ sessionId, playbookId, choices?: Record<string,string>, stopBefore?: 'handoff' | 'choice' | 'none' })`
(`effect: 'write'`, `serial`, `untrusted` like the taps it makes) runs `replayPlaybook` in
`plugins/plugins/copilot/src/replay.ts`, a generalisation of `replayRestore`:

1. `launch` the app (restart: false). Wait for a non-splash screen (≤ 3 × `wait 5000`, as the
   instructions tell the model to).
2. For each step, `findStep(screen, step)`: by `resourceId` when set and present, else by label
   (`findLabel`: exact → prefix → `squash`ed contains), clickable first. For a `choice` step the
   label is `choices[step.choice.picked] ?? step.choice.picked`; if the swap target is not in
   `step.choice.group` and not on screen, stop with `reason: 'choice'`.
3. Before tapping: `assessTap` must return `write`. `money` or `public` → stop with
   `reason: 'needsModel'` (the model decides and the policy still gates it). A `handoff` step →
   stop with `reason: 'handoff'`, always; `stopBefore: 'none'` does not change this.
4. After tapping: the result screen is the next `screen`; `changed === false` twice on the same
   step → stop `reason: 'noChange'`. If the next step's target is not found within
   `STEP_WAIT_MS` (8 s, as restore), try `avoid`-aware recovery once: if the current signature
   matches a known `avoid.at`, don't tap its label; else stop `reason: 'uiChanged'` with the live
   screen.
5. `type` steps paste the stored text (`search`, `note`) then `submit` when `then: 'submit'`.
6. Every executed step is also recorded in the run's trace with `op: 'replay'` wrapper so the
   compile step knows what was replayed.

Result (zod): `{ reached: number, of: number, stopped: 'done' | 'handoff' | 'choice' | 'uiChanged' | 'noChange' | 'needsModel' | 'error', screen: PhoneSnapshot, note: string }`.
The note is model-facing and specific: "Stopped before step 7 (tap 去结算): not on this screen.
Find your way from here; the run will be saved as a new version." Replay never calls `handoff`,
`end`, `requestApp`, `tapAt`/`typeAt`, never launches a second app, and never types into a field
with `secret: true`.

**Direct deep jumps.** Android deep links would skip whole paths, but `LinkPolicy.kt` blocks
`intent:` URIs and WeChat mini programs have no public scheme; replay therefore stays
tap-by-tap but skips every model step and every `observe` (each action returns its screen).
Measured expectation from `replayRestore`: ~1.5 s per step vs ~13 s per model step on the emulator.
A later native addition (Phase 1b) may let `launch` take an `https://` link for apps that accept
app links (Meituan, Eleme); the playbook then stores `{ op: 'launch', app, link? }`, and the
model never sees the link (it is data in the plugin's KV, scrubbed of query parameters that look
like ids or tokens).

#### 4.1.5 Degradation when the UI changed

- A stop with `uiChanged`/`noChange` increments `stats.uiChanged` and hands the model the live
  screen; the model explores from there with the normal tools.
- At `end`, compile sees `replayed.reached < of` and patches steps from `reached` on; `version++`,
  old steps to `history`. If a playbook's last 2 runs both stopped before step 3, it is marked
  `stale: true` and `status.playbooks` shows it with `stale` so the model treats it as a hint, not
  a route (replay still allowed).
- A user's 删除 on the screen, or `copilot.forgetPlaybook`, removes it; `history` lets the user
  (and the agent, `copilot.recall` returns `history.length`) roll back with `copilot.restorePlaybook({ id, version })`.

#### 4.1.6 Learning from the user's own actions during a handover

- **JS-only (Phase 1):** before `handoff`, the plugin stores the scrubbed texts of the page it
  hands over (`handoffs[].orderPage`: merchant, item names, option words; amounts, addresses,
  phone numbers and anything `containsSecret` are dropped). After Done, the returned screen's
  signature is stored. Choices on the order page that the model did not tap itself (the user
  changed size in the cart, say) are matched against the option lexicon and recorded as choices
  with `source: 'user'`, which win over `'agent'` choices on the next compile.
- **Native (Phase 1b, APK):** while a session is handed over, the Harness accessibility service
  already receives events for the app on the user's screen. `HandoffTrace` (Kotlin,
  `modules/phone-control/.../core/`) collects `TYPE_VIEW_CLICKED` labels (text or content
  description, ≤ 40 chars, ≤ 30 events) for packages in the session scope only, never text
  changes, never on `FLAG_SECURE`/password screens, never after a payment sheet is detected
  (`PhoneActionPolicy` MONEY), and `handoffAndWait` returns them as `userActions`. The SDK type
  gets `userActions?: string[]` now (optional), so an OTA'd JS works with older APKs.
  Compile treats `userActions` like the model's taps: choice words become `source: 'user'`
  choices; navigation taps are appended only when the task was `handedOff` before the goal
  (the user finished the path themselves) and only up to the first MONEY label.

#### 4.1.7 Safety gate for playbooks

- Every label, text, task name and note goes through `cleanText` + `containsSecret` +
  `isInstruction` (moved to the SDK, §5 Phase 1); a failing label is replaced by its `resourceId`
  or dropped; a failing task name rejects `learned` with the same `REJECTION_MESSAGE`.
- Playbook steps are *data the executor matches against the screen*, never text the model is told
  to obey; the model sees titles, choice labels and `avoid` reasons, each one clean line.
- Taint: screen text is untrusted by definition (every phone tool is `untrusted`), so the old
  route exception in `admission()` carries over: playbooks are `active` when `ai.learning` is on
  and 自动记住 is on; with 自动记住 off they are `pending` (approve on the memory screen). A
  `choice.source === 'user'` is set only from the user's own message text (`learned.userText`,
  which the host verifies equals the turn's user message: `TurnInfo.userText`, new field) or from
  native `userActions`.
- Replay cannot widen anything: scope is the session's, effects are assessed per tap, `money`
  stops it, `handoff` is the model's call and the user's tap. "Same as last time" never includes
  paying.

#### 4.1.8 Light confirmation

Rule (in the instructions, §4.1.3) plus a tiny deterministic helper the model can call:
`copilot.recall` returns `openChoices: string[]`, the choice groups whose picked value is **not**
mentioned in the user's message (`learned`-style token match in the plugin, given `goal`). If
`openChoices` is empty or the message contains 老样子/一样/same/usual, the model goes straight to
`replay`. Otherwise one sentence with the prefilled values; a plain "好/yes/嗯" means replay with
last time's choices. Never a form for a repeat task.

#### 4.1.9 Metrics: "getting faster"

Per run (trace → stats): `toolCalls`, `observes`, `ms`, `replayedSteps`; from `usage` records,
model steps whose tools are all `copilot__*` for the turn (`turnId`), aggregated in
`src/core/usage/aggregate.ts` as `copilotSteps`. Shown:

- Playbook row: `上次 6 次操作 · 21 s（第一次 27 次 · 94 s）`.
- Usage screen, 插件与工具 section: a Copilot tile `平均每个任务的模型步数` with a 30-day trend.
- Memory screen header for routes: `学到 7 条操作路线，平均省 68% 的步骤`.

Target for Phase 1 acceptance: a repeated "order the same drink" task on the emulator test app
uses ≤ 4 model steps (status → recall/ask → replay → handoff) instead of ≥ 12.

### 4.2 User facts and preferences (Phase 2)

The memory plugin stays as is, plus:

- **Preferences from Copilot choices**: when a compile produces a `choice.source === 'user'`
  that repeats (same picked value in ≥ 2 runs), the Copilot plugin writes one memory
  `用户在<app>点单常选：蜜雪冰城 冰鲜柠檬水 大杯 少冰` with `kind: 'preference'`, `userSaid: true`,
  `replaces` the previous one for that app. Repeated user choices are the user's words, so this
  passes the gate as `user_said`. Agent-picked defaults never become memories.
- **Nudge line, no extra call**: the host counts user turns since the last `memory.*` write in the
  session (`TurnInfo.turnsSinceMemoryWrite`, from the history: a `memory__remember` tool part
  resets it). Every 8th such turn the memory plugin's `context()` adds one line
  `- （若本次对话出现了用户以后还会用到的偏好或事实而尚未记录，用 memory__remember 记一条）`. It
  is a context fact, so `newFacts` sends it once per 8 turns and never twice in a row.
- **`/learn`** (built-in command, `src/core/commands/builtins.ts`): one side request on the
  session's prefix (cache hit, `purpose: 'learn'`, no tools, ≤ 300 output tokens): "列出这段对话里
  关于用户的、以后还会用到的 ≤3 条事实或偏好，每条一行第三人称…" → each line goes through
  `memory.remember` as `pending` (status chip 待确认) unless the user's `/learn` text names it.
  Notice: "整理出 3 条待确认的记忆 · 查看".
- **Corrections**: the instruction already covers `replaces`; add to the memory instructions: a
  user message starting with 不是/不对/错了 about something the agent said from memory →
  `remember` with `replaces` in the same turn.
- **Load-time scan** (Hermes `[BLOCKED]`): `parseItems` drops items failing `isInstruction` or
  `containsSecret` instead of loading them; the screen shows a one-line count of dropped items.

### 4.3 Learned skills as local plugin documents (Phase 3)

A **skill** is a procedure over campus tools that the agent found worth keeping: "每周一导出课表到
日历", "查成绩 → 算 GPA → 和上学期比较". It is a local plugin document (`PLUGIN.md`, spec 1) with
**instructions only**: no `tools`, no `campus`, `network` or `abilities`, so it asks for no access
and needs no permission sheet. It is listed in `<可加载插件>` as one index line and loaded with
`plugins.use` like any plugin, so the prompt grows by one line per skill.

```markdown
---
spec: 1
id: skill-gpa-compare          # ^skill-[a-z0-9-]{2,30}$
name: 成绩对比
description: 查成绩并与上学期对比，算加权 GPA。
version: 1.2.0
author: agent
skill: { createdAt: 1764400000000, uses: 4, lastUsedAt: 1764450000000 }
---
When the user asks how their grades compare: 1. `grades.list` for the current and previous
semester… 2. weights by credits… 3. show a `Chart` (column) and one line of change. Last time the
user wanted 专业课 only.
```

- Tools (core `plugins` plugin, `onDemand: false` since they're the learning surface):
  `plugins.learnSkill({ id, name, description, body })` (`effect: 'write'`): validates
  (`manifestSchema` with the `skill` block, body ≤ 2,000 chars, `cleanText` per line, `containsSecret`,
  no `tools/campus/network/abilities` keys), writes a local document (`doc-plugins.ts`,
  `source: 'local'`, `kind: 'skill'`), status `active` only in an untainted turn or when the
  user's message asked ("记住这个做法/下次也这样"), else `pending` (shown on the memory screen).
  `plugins.refineSkill({ id, body, note })`: read-before-write (the agent must have called
  `plugins.source(id)` in this turn: checked from `TurnInfo` tool parts), version bump, previous
  body kept (one). `plugins.forgetSkill({ id })`. The user edits/deletes on the memory screen.
- Caps: ≤ 30 skills; body ≤ 2,000 chars; unused for 90 days → `stale` (index line omitted;
  still loadable by `plugins.search`).
- Instructions (core `plugins` plugin): "After a task that took several tools and a correction
  from the user, or that the user says they'll want again, save the way as a skill with
  `plugins.learnSkill`; when an existing skill's steps proved wrong, `plugins.source` then
  `plugins.refineSkill`. Write lessons, not logs: the order of tools, the inputs that worked, the
  user's preferences for the result; never campus content, prices or ids."
- `stats.uses` increments when `plugins.use` loads it (`loaded-plugins.ts` tells the registry).

### 4.4 Session recall (Phase 4)

`sessions.search({ query, limit?: 1–5 })` (core `sessions` tool in the harness, `effect: 'read'`):
FTS5 over a new `turns` table (migration: `session_id, at, role, text`) filled from each finished
turn's user text and assistant text (tool outputs excluded, as Hermes excludes CJK trigram for
tool rows). CJK: index character bigrams in `text_bi` with the `trigram` tokenizer if expo-sqlite's
SQLite has it (check `PRAGMA compile_options` at migration time), else our own bigram string in a
second column searched with `LIKE`. Returns `[{ sessionId, title, at, snippet (≤ 200 chars) }]`,
no model call. Instruction line: "用户提到以前聊过的事而你不记得时，先 sessions__search 再问。"

### 4.5 Learning switch and the one place (all phases)

- Setting `ai.learning` (boolean, default on) in `src/core/settings/registry.ts`, group AI; shown
  as the first row of the AI 记忆 screen: **从使用中学习** with subtitle "记住偏好、学会重复任务的
  操作路线". Off: no trace recording, no playbook/skill/memory writes by the agent (`remember`
  returns `pending` as today with 自动记住 off; `learnSkill` and `end.learned` return
  `{ status: 'off' }`), no nudge line, no `/learn`. Existing items stay usable until deleted
  (a 清空全部 row below clears memories, playbooks and skills together after one confirmation).
  自动记住 remains the finer switch (approve-everything mode).
- The AI 记忆 screen gains three groups above the kinds: **操作路线**（Copilot, N 条, each row: title,
  choices chips, "6 次 · 21 s", tap → detail with steps, versions, 删除 / 回退）, **技能**（N 条, tap →
  the plugin source screen, editable, 删除）, 待确认 keeps pending playbooks and skills next to
  pending memories. Data comes through `invoke('copilot.playbooks')`, `invoke('plugins.skills')`:
  screens already get `invoke` with the agent's permissions.
- Export (existing share sheet) includes playbooks and skills as JSON/Markdown.

### 4.6 Decay and consolidation (Phase 5)

Deterministic, on app foreground when no session is streaming, at most once a day (`boot.ts`):

- Playbooks: `lastUsedAt` > 90 days → archived (30 days) → dropped; `stale` if last 2 runs failed
  early (§4.1.5).
- Skills: 90 days unused → `stale` (no index line).
- Memories: no automatic deletion (user data). At `SOFT_LIMIT` (250) the memory screen shows a
  整理 row; tapping it runs **one** request (`purpose: 'consolidate'`, system prompt + the memory
  list only, no tools): "合并重复、改写过时…输出 JSON { merge: [[ids], text], delete: [ids] }";
  the result is shown as a diff the user approves. Never automatic, never in the background.

### 4.7 Token budget

| Source | Per request | Bound |
|---|---|---|
| Memory snapshot | first turn only | 30 items / 1,500 chars, then deltas |
| Nudge line | 1 line every 8 turns | ~30 tokens |
| Playbooks in `status` | one tool result per Copilot task | ≤ 8 × ~30 tokens |
| `copilot.recall` | on demand | ≤ 5 × ~120 tokens |
| Skill index lines | system prompt (stable, cached) | ≤ 30 × ~20 tokens; stale ones omitted |
| `sessions.search` | on demand | ≤ 5 × 200 chars |

The system prompt changes only when a skill is added or removed (as installing a plugin does
today): acceptable, and `byStability` puts local documents in tier 1.

---

## 5. Phased implementation plan

Each phase ships on its own. **JS** = TypeScript in the app or the plugins submodule, ships via OTA;
**Native** = Kotlin in `modules/phone-control`, needs an APK. Plugins repo changes are committed
there first, then the submodule is bumped (AGENTS.md). Run `bun run verify` before any push.

### Phase 1: Copilot playbooks (JS, the centre)

**SDK (`plugins/packages/sdk/src`)**
- `memory-text.ts` (new): move `cleanText`, `containsSecret`, `isInstruction`, `checkText`,
  `REJECTION_MESSAGE` from `plugins/plugins/memory/src/policy.ts`; memory re-exports them.
  `recall.ts` (new): move `tokens`, `similarity` from `memory/src/rank.ts`; memory imports them.
  Tests move with them.
- `phone.ts`: `handoffAndWait` result gains `userActions?: string[]` (optional, native fills it
  in Phase 1b). `plugin.ts`: `TurnInfo` gains `userText?: string` (the user's message, set in
  `run.ts` next to `userAsked`).
- `settings.ts`: nothing new; the plugin reads `services.settings.get('ai.learning')`.

**App**
- `src/core/settings/registry.ts`: add `ai.learning` (boolean, default true, group AI, title
  从使用中学习). `src/core/agent/run.ts`: `taint.userText = text`.
- `src/core/usage/aggregate.ts`: `copilotSteps(range)`: model steps whose `tools` are all
  `copilot.*`, grouped by `turnId`; `src/screens/usage/*`: one tile.

**Copilot plugin (`plugins/plugins/copilot/src`)**
- `trace.ts` (new): `TraceRecorder` (`record(op, input, result, assessment?)`, `flush(kv)`,
  `load(kv, sessionId)`), `signature(screen)`, `siblingsOf(screen, ref)`, `isDeadEnd`,
  `compileTrace(trace, learned, existing?)`. Pure except flush/load.
- `choices.ts` (new): option lexicon, `detectChoice(step, nextScreen)`, `openChoices(playbook, goal)`,
  `mentions(text, label)`.
- `playbooks.ts` (new): schemas above, `loadPlaybooks(kv)`, `upsert`, `rank(goal, app?)`,
  `archiveExpired(now)`, `restoreVersion`, `view()` (model-facing: no history, no signatures).
- `replay.ts` (new): `replayPlaybook(phone, sessionId, playbook, choices, recorder, signal)`;
  `restore.ts` keeps `replayRestore` but shares `findLabel`/`findStep` from `replay.ts`.
- `scrub.ts` (new): `scrubLabel`, `scrubPage(texts)` using the SDK gate + an amount/address regex
  (`¥?\d+(\.\d+)?元?`, `路|号|栋|室|楼\d`).
- `index.ts`: wrap every phone tool's `execute` with the recorder (one helper `recorded(op, fn)`);
  `status` adds `playbooks`; new tools `recall`, `replay`, `playbooks` (read, lists for the
  screen), `forgetPlaybook` (write), `restorePlaybook` (write); `end` input gains
  `learned: { task: z.string().max(24), outcome: z.enum(['done','handedOff','failed','abandoned']), userText: z.string().max(400).optional() }.optional()`;
  `handoff` records `orderPage` before and `afterDone` after. Instructions: replace the Routes
  paragraph (§4.1.3). Lease release (`src/core/phone/service.ts` → plugin): compile with
  `ended: 'stopped'` → no playbook, trace kept 24 h.
- `playbooks-screen.tsx` (new): list + detail (steps as a vertical path, choices as chips,
  versions, 删除/回退); route `/p/copilot/playbooks`, modal detail.
- Migration: existing `memory` items of kind `route` are parsed once
  (`"<app>·<task>: a → b → c"` → steps of `tap` labels, `version: 0`, `stats.first` unknown) into
  playbooks and deleted from memory with a change log entry; `kind: 'route'` stays in the schema
  for parsing but `remember` rejects new routes with a hint to use `end.learned`.

**Memory plugin**
- `screen.tsx`: top row 从使用中学习 (`settings.change ai.learning`); groups 操作路线 and 待确认
  playbooks via `invoke('copilot.playbooks')`; header stat line. `policy.ts`: import from the SDK;
  `admission()` route branch removed (playbooks have their own gate).

**Tests (bun, colocated)**
- `trace.test.ts`: a recorded Meituan-like run (fixture of snapshots) compiles to the expected
  steps; dead ends (tap → back) excluded; scroll runs collapsed; choice detection with siblings;
  `source: 'user'` when the label is in `userText`; secrets/amounts never in labels.
- `playbooks.test.ts`: upsert rules (replayed patch vs replace vs merge), caps and archiving,
  rank by goal, version history ≤ 3, `view()` has no signatures.
- `replay.test.ts`: fake `PhoneService` with scripted screens: full replay; stop at `handoff`;
  stop at `money` assessment; choice swap within group; swap outside group → `choice`; label
  missing → `uiChanged` with the live screen; `type` never into `secret` fields; `avoid` honoured.
- `choices.test.ts`: `openChoices` for "来杯柠檬水" (size/ice open) vs "老样子" (none) vs
  "大杯冰鲜柠檬水少冰" (none).
- `scrub.test.ts`; SDK `memory-text.test.ts`, `recall.test.ts` (moved).
- App: `aggregate.test.ts` for `copilotSteps`; `assembly.test.ts` unchanged.

**Emulator verification (emulator-5554, plain `adb`, not mobile-mcp: it unbinds accessibility)**
1. Install the dev build; Copilot set up; a shop-like test app (the existing probe activity with
   a 2-level menu and option buttons, or Settings as a stand-in: "open Sound → set Media volume").
2. Task 1 by chat: "在设置里把媒体音量调到 80%". Check `/p/copilot/playbooks` shows one playbook,
   steps and `first.toolCalls`; AI 记忆 shows it under 操作路线.
3. Task 2, same words: expect `status.playbooks` in the tool part, then `replay` reaching the
   slider, then one `setProgress`; model steps ≤ 4; row shows "x 次 → y 次".
4. Change the UI (open a different Settings page first / rename): expect `replay` to stop with
   `uiChanged`, the model to finish, and the playbook `version` 2 with history 1.
5. Choice flow with the probe app: "点一杯柠檬水" → one prefilled question → "好" → replay →
   stops at the fake 提交订单 (money) → handoff prompt; confirm the submit button was never tapped
   by replay (tool parts) and `orderPage` holds items but no amount.
6. Turn 从使用中学习 off → run a task → no new playbook; existing still replays. 清空全部 removes all.
7. Dark and light theme screenshots of the new screens (DESIGN.md checklist).

### Phase 1b: handover trace (Native + JS)

- Kotlin `core/HandoffTrace.kt` + wiring in `PhoneEngine.handoff`/`handoffAndWait` and the Expo
  bridge: collect clicked labels on the user's screen for scope packages only while handed over;
  stop at the first MONEY classification; never on secure/password screens; cap 30. Unit tests in
  `android/src/test` (policy stop, cap, scope filter).
- `src/core/phone/service.ts`: pass `userActions` through; `trace.ts` compile uses them (§4.1.6).
- Optional: `launch` accepts `link?: string` (https app links only, through `LinkPolicy`), playbook
  `launch.link`; replay uses it when the app opened the same page last time (signature match).
- Verify on the emulator with the probe app: change size during the handover → next compile shows
  the choice with `source: 'user'`; on a real phone check WeChat's FLAG_SECURE pages yield nothing.

### Phase 2: user facts (JS)

- `src/core/agent/run.ts`/`request-context.ts`: `TurnInfo.turnsSinceMemoryWrite` from the
  history; memory `context()` adds the nudge line every 8 turns.
- `src/core/commands/builtins.ts`: `/learn` (aliases 学习 总结记忆); `src/core/agent/context/request.ts`
  side request `purpose: 'learn'` (add to `UsagePurpose`); results → `memory.remember` pending.
- Copilot `trace.ts` compile → `memory.remember` for repeated user choices (through
  `services.registry`? No: plugins can't call other plugins' tools from `execute` today. Add
  `HostServices.memory?: { remember(input): Promise<...> }` bound by the host to the memory
  plugin's tool with the Copilot plugin's `ctx.turn` (so the gate applies), optional in the SDK.)
- Memory `parseItems` load-time scan. Instructions: corrections rule.
- Tests: nudge cadence (`assembly.test.ts`), `/learn` parsing and pending status, load-time drop.
- Verify: 9 chat turns without a write show the line once in the tool/context view (`/context`
  sheet shows 插件上下文 size); `/learn` creates pending items; approve on the screen.

### Phase 3: learned skills (JS)

- SDK `lang/schema.ts`: optional `skill` block in `manifestSchema`; `load.ts` accepts a document
  with no tools. App `doc-plugins.ts`: `kind: 'skill'`, `stale`, `uses`; `loaded-plugins.ts`
  reports loads to the registry; `system-prompt.ts` omits stale skills' index lines.
- Core `plugins` plugin: `learnSkill`, `refineSkill`, `forgetSkill`, `skills` (read, for the
  screen); read-before-write check; instructions paragraph. Memory screen: 技能 group.
- Tests: `authoring.test.ts` (validation, gate, pending in tainted turn, caps, refine requires
  source), `loaded-plugins.test.ts`, `system-prompt.test.ts` (index lines, stale omitted).
- Verify: a two-tool task twice; the agent saves a skill; next session's system prompt (context
  sheet) lists it; `plugins.use` loads it; edit on the screen; delete.

### Phase 4: session recall (JS)

- Migration N: `turns` table + FTS5 (`PRAGMA compile_options` check; `LIKE` fallback);
  `chat-store.ts` writes finished turns (`finishTurn`); backfill from existing session records
  once, in the background, ≤ 200 sessions.
- Core tool `sessions.search` (new tiny core plugin `sessions` or inside the harness as a core
  tool); instruction line.
- Tests: tokenizer fallback, snippet bounds, exclusion of tool text.
- Verify: ask about something from a week-old session; the tool part shows ≤ 5 hits; answer uses it.

### Phase 5: decay and consolidation (JS)

- `boot.ts` daily tick: `archiveExpired` for playbooks, `stale` for skills.
- Memory screen 整理 row at `SOFT_LIMIT`: one `purpose: 'consolidate'` request, diff sheet, apply
  through `update`/`forget` with change log entries.
- Tests: decay dates, consolidation diff application, nothing deleted without approval.

### Out of scope (decided)

Background model calls of any kind; server-side user models; persona files; deep links via
`intent:`; replaying across apps; any replay of money, submit, password or verification steps.
