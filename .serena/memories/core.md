## What this repo is

`amatsuka-claude-plugins` — a Claude Code plugin **marketplace** (not an app), plus the TypeScript
sources that build each plugin's bundled scripts.

Technical preconditions are canonical in
`harness-docs/ARCHITECTURE.md`, which was added in 2026-08. The root `CLAUDE.md` reads it through
its `@harness-docs/ARCHITECTURE.md` line (metatron does not inject the text). Since 2026-11-28
(#54) ARCHITECTURE holds artifact rules and `CLAUDE.md` holds how the AI works.

- `.claude-plugin/marketplace.json` — marketplace manifest; a plugin is only distributable once
  listed here (name/source/description). 14 entries (better-agentics added 2026-10-26; the former upstream intent
  plugin was absorbed into codiel on 2026-09-27), matching the root `README.md` table 1:1.
- `plugins/<name>/` — one dir per plugin. All 14 are pnpm workspace packages (better-agentics added 2026-10-26). Layout + bundle
  conventions: `mem:conventions`. Toolchain: `mem:tech_stack`.
- **mdbase / typed-markdown frontmatter checking is gone** (commit 9ed55dd, 2026-08): `mdbase.yaml`,
  `_types/{agent,command,skill,antibody}.md` and `scripts/install-mdbase.sh` were deleted from their
  working locations and re-added as an archive under `docs/old/mdbase-record/`; `mdbase-lsp` was
  dropped from `enabledPlugins`. **There is now no schema check of any frontmatter anywhere** —
  do not cite `_types/` or the LSP as a validation step. (`plugins/raphael/src/lib/frontmatter.ts`
  validates only Raphael antibodies and is unrelated.)
- Root `.mcp.json` — two servers: `github` (http, `https://api.githubcopilot.com/mcp/`, bearer from
  env `GITHUB_PERSONAL_ACCESS_TOKEN`) and `serena` (stdio, `uvx --from git+…/serena
  start-mcp-server`, context `claude-code`, dashboard off). The root `CLAUDE.md` 「探索と編集」 records
  the Context7 requirement for library documentation and Serena for codebase exploration + TS/MD
  editing.
- `.claude/settings.json` (tracked) — model `claude-opus-5[1m]`, `outputStyle: EnhancedClaude5`,
  `env.ANTHROPIC_DEFAULT_FABLE_MODEL = claude-fable-5[1m]`, permissions lists, **no `hooks` key**,
  and 11 `enabledPlugins`: the four local ones (agent-policy, chat-history, prompt-smith, raphael)
  plus context7, claude-security, explanatory-output-style, security-guidance, superpowers,
  genshijin, codex. `plugin-dev`, `mcp-server-dev`, the official `skill-creator` and `mdbase-lsp`
  have all been removed over 2026-08 — none of them is available as a validation step.
- `.claude/settings.local.json` (gitignored, per-user) carries the switches that actually drive this
  session: `env.AMATSUKA_AGENT_AUTO_INJECTION` (currently `claude` — selects the agent-policy skill,
  see `mem:agent_policy/core`), `env.GENSHIJIN_DEFAULT_MODE`, `enabledMcpjsonServers: [serena,
  context7]` and `disabledMcpjsonServers: [github]` — so the root `.mcp.json` github server is off
  in practice. Look here, not in the tracked settings, when behaviour seems unexplained.

## docs/ vs harness-docs/ — split 2026-08-14 (commits 113481f, 561dc48)

Human-read material stays in `docs/`; AI-read material moved to `harness-docs/`.

- `docs/` now holds only: `chat/` (session archive), `development/cliproxyapi-setup.md`,
  `agents-{claude-only,with-codex}-old.md`, `ONBOARDING.md` (**moved down from the repo root**), and
  `old/` — the retirement shelf, currently `old/mdbase-record/`, `old/optimize-agents-record/` and `old/metatron/` (the ADR list `ADR.md` and the GOTCHAS ledger `GOTCHAS.md`, moved 2026-11-27, PR #66; AI does not read them, and memory references to ADR-NNN / GOTCHA-NNN point there).
- `harness-docs/ARCHITECTURE.md` is the repository's technical source of truth. The directory also
  holds `design/` (72 files), `plans/` (46), `handover/`, and `superpowers/{specs,plans}` — every
  design specification and implementation plan. Its documentation-operation facts supersede the
  former root `CLAUDE.md` text. `design/2026-08-16-file-contract-freeze.md` は設計書ではなく
  metatron / codiel / gh-utility が実装中に直接読む**凍結された契約**である(2026-09-27 の codiel への統合に伴う上書きは
  `harness-docs/design/2026-09-27-codiel-intent-driven-design.md` §7.5 に記録)
  (`mem:file_contract`)。
- Consequence: any doc citing `docs/design/…`, `docs/plans/…`, `docs/superpowers/…` for a *repo*
  design spec is stale. Two look-alikes that must NOT be rewritten: basic-design's skills write
  their deliverables to `docs/design/<kind>/` of the **target** project, and
  `plugins/pitcrew/src/lib/__test__/capture-rules.test.ts:10` asserts `docs/superpowers/specs/x.md`
  matches the default artifact glob `docs/**/*.md`.
- `docs/chat/<year>/<mmdd>/<author>/*.md` + `docs/chat/INDEX.md` —
  `harness-docs/ARCHITECTURE.md` restricts reading these to the chat-recorder / chat-reader agent or
  an explicit user request; use `chat-history:recall`.
- `TERMS.md` — Japanese ToS; notably forbids using this service to generate illustration/Live2D/
  3D-model assets.

## Distributed plugins (14 incl. better-agentics since 2026-10-26, see `.claude-plugin/marketplace.json`)

Only **codiel (1.1.7)** and **chat-history (0.8.5)** are released; every other plugin is `-dev`.
Manifest and sibling `package.json` versions were all in sync as of 2026-11-27.

**metatron / codiel の連携** — 願い → intent → 実装という一続きの流れは codiel が受け持ち
(2026-09-27 に上流の intent 用プラグインを吸収)、metatron がプロジェクトの前提(ARCHITECTURE)を供給する。**互いに独立して動く。**
codiel は metatron が無くても単体で完結し、ドメインマップが無い場合も `unscoped` モードで run を
開始できる。metatron は単体で記録として価値がある。

**連携手段はファイル契約(ARCHITECTURE / intent 文書の書式)とモデルコンテキストの
2 つだけ。** プラグイン間の依存宣言も、互いのインストール位置の参照も一切無い。したがって同じ規則が
2 実装に独立に写されており、一致の担保は 2 者比較テストしかない — 詳細は `mem:file_contract`。
2026-08-17 に外部の独立レビュー指摘(致命 2・重大 2・契約の割れ 4)を修正し、3 プラグインの
パッチバージョンを上げた(コミット a345f82 / f394cd0 / b468c5e、契約と設計書の追随は 10a5866)。

- **codiel** (1.1.7) — intent-driven orchestrator gated by the bundled `raguel` MCP
  server. Largest/most complex. 2026-09-27 に上流の intent 用プラグインを吸収し、run の起点を intent 文書に替え、同梱 Agent を無くした。 2026-08-16 に ARCHITECTURE の管理を metatron へ移し、
  `/codiel:init` の散文インタビューを廃止、guard-write にドメイン境界を配線した。
  Details: `mem:codiel/core`; MCP internals: `mem:codiel/raguel_mcp`.
- **metatron** (0.6.4-dev) — ARCHITECTURE を独立資産として記録・更新する。文書は CLAUDE.md の @メンションで読み込ませ、hook で本文を注入しない。ADR 機能と GOTCHAS 機能は 0.6.1-dev(2026-11-27、Issue #46)で削除した。このリポジトリの ADR 一覧と GOTCHAS の台帳は `docs/old/metatron/` にあり、AI は読まない。
  共有ライブラリ + CLI + hook(SessionStart の案内と PreToolUse の deny)の構成で常駐プロセスを持たず、真の強制点は PreToolUse deny hook だけ。
  Details: `mem:metatron/core`.
- **basic-design** (0.6.4-dev) — brainstorm-driven basic-design deliverables via spec-JSON →
  .drawio + HTML. Details: `mem:basic_design/core`.
- **pitcrew** (0.10.2-dev) — hooks-driven parallel-review layer: captures orchestration artifacts to
  `.pitcrew/review/` and injects human comments back into the session. Details: `mem:pitcrew/core`.
- **raphael** (0.2.1-dev) — failure-immunity: detects failure signals into `.raphael/infections/`,
  distills them into antibodies (38 committed under `.raphael/antibodies/` as of 2026-08-17), and
  re-injects only on deterministic `PreToolUse` match. Details: `mem:raphael/core`.
- **guidepost** (0.1.1-dev) — turns a commit range / PR diff into an AI-guided code-reading tour in
  a browser viewer, with reader questions injected back into the session.
  Details: `mem:guidepost/core`.
- **chat-history** (0.8.5) — chat logging / recall / resume skills + chat-recorder & chat-reader
  agents. The record format flipped from summary to **verbatim** on 2026-08-16, so records are
  bimodal and readers must branch on the date. Details: `mem:chat_history/core`.
- **gh-utility** (0.5.3-dev) — GitHub issue skills (`issue-craft` / `issue-split` / `issue-triage`)
  sharing `references/github-issue-common.md`; scripts (`check-issue-env`, `list-issues`,
  `link-sub-issue`) wrap `gh`/REST, skills own the judgement. `issue-craft` は 2026-08-16 に
  **持ち込みモード**を得た: 固定開始句「持ち込みモード: 以下の完成済み本文で起票」で起動されたときだけ
  入り、渡された `title` / `body` を一切書き換えず(誤字修正・整形・要約・見出し並べ替えもしない)
  ブレインストーミングを飛ばして起票する。全文提示 → 明示承認のゲートは省略しない。判定は固定句の
  一致だけで行い推測で入らない。仕様の正本は `mem:file_contract` §10。
- **agent-policy** (0.21.10-dev) — the model-tiering / orchestration discipline this repo itself runs
  under. Since 2026-08-25 it **injects the
  policy skill and a 役割 → Agent 名 table from a `SessionStart` hook, and offers one `setup-agents`
  wizard that generates definitions into the project's `.claude/agents/`**; it ships no Agent definitions itself (since 0.14.0-dev) (the old `setup-gpt` / `setup-grok` pair was merged into it; the 2026-08-16 "7 definitions,
  hook writes files" model is gone). Details: `mem:agent_policy/core`.
- **prompt-smith** (0.5.2-dev) — standards for AI-facing instruction docs (`prompt-smith`), agent
  definitions (`agent-creator`) and skill authoring + description eval loop (`skill-creator`, a
  TypeScript port of Anthropic's official skill-creator). Details: `mem:agent_policy/core`.
- **jevriel** (0.2.0-dev, added 2026-09-25) — MCP server (`.mcp.json` → `dist/server.mjs`) that
  calls TypeSafe AI's judgement model Jev via `@typesafe-ai/sdk` 0.6.0: 5 judging tools, 3 browser
  tools (Playwright resolved at runtime, never bundled), 3 API tools, plus skill `judging`.
  Requires `TYPESAFE_API_KEY` (a paid external API allowed by ADR-005 — see the invariant section). Details:
  `mem:jevriel/core`.
- **better-agentics** (0.0.6-dev, added 2026-10-26; launch-mode rework 2026-11-11; Jev opt-in 2026-11-18) — lightweight
  claude-only alternative to agent-policy: the orchestrator does research/design/implementation itself
  and delegates only for review / split / stuck. `TYPESAFE_API_KEY` is optional: without it,
  `review`/`split` with 2+ candidates skip Jev and return `options` (`{role, criteria}` only; split
  tasks get `mode: choose`); the orchestrator picks, then re-calls with the other roles in
  `excludeRoles` to get the delegate via the single-candidate path. With the key, `scripts/pick-delegate.mjs` asks Jev
  (`@typesafe-ai/sdk` 0.6.0, own client, no jevriel import) to choose among every role of the reason
  that is not disabled in `.claude/better-agentics/config.json` (`disabledRoles`, written only by the
  setup CLI `--write-config`) or by the call's `excludeRoles`. `review` never offers
  knowledge-elicitation to Jev; reason `design-plan-review` (design/plan document files only) skips Jev and returns
  design-review + knowledge-elicitation. Choice keys are role IDs. A role with a
  `.claude/agents/*.md` carrying `better-agentics-role` uses that body's `## When to invoke` and
  returns `mode: custom` (`agentType` = definition name); a role without one uses the bundled en
  fragment's criteria and returns `mode: standard` (`general-purpose` + `roles.ts` model/effort +
  `preamble` built by `src/lib/preamble.ts`). Split tasks with `needsContext` return `mode: fork`
  (complex-impl/normal-impl/general when the role model equals `parentModel`) or `mode: self`.
  With the key, the orchestrator never reads the criteria. Hooks: SessionStart (enabled by
  `AMATSUKA_AGENT_ENABLE_ORCHESTRATION`; refuses and warns when `AMATSUKA_AGENT_AUTO_INJECTION` or the
  delegation gate is on; injects regardless of `TYPESAFE_API_KEY`; adds setup/migration notices and warnings
  for env vars overriding role model/effort/cache TTL) and SubagentStart (injects
  `references/subagent-policy.md` prefixed with the definition's role ID). Designs:
  `harness-docs/design/2026-10-26-better-agentics-design.md`,
  `harness-docs/design/2026-11-10-better-agentics-launch-modes-and-subagent-performance-design.md`.
- **native-japanese** (0.2.17-dev) — 日本語の出力の規律の全文を SessionStart と SubagentStart で注入し、毎ターン要約(400 字以内)を注入し、
  コメントと文書は書き込んだ後に hook で検査して直させる。形態素解析の実行物と辞書は初回に取得する(ADR-010)。
  文書のファイルを Read か MCP の read_file で読んだ後には、`references/after-read.md` を注入する。
  Details: `plugins/native-japanese/README.md`.
- **prefetch** (0.2.1-dev) — speculative background prefetch just before a user-input wait; single
  `UserPromptSubmit` hook (`check-prefetch-manifest.mjs`) nagging only when `.prefetch/` holds
  uncollected results.

## 2026-08 plugin split — resolved

`task-utility` → `chat-history` + `gh-utility`, and `optimize-agents` → `agent-policy` +
`prompt-smith` (commit 849d3c7). Identifier rename pass landed 2026-08-05; the state-dir migration
(`~/.claude/task-utility/chat-recorder/` → `~/.claude/chat-history/chat-recorder/`) shipped in
chat-history 0.6.0 with a read-side fallback so a failed rename never looks like empty state.

Deliberately still on the old name — do not "fix" these:

- Tests asserting `task-utility:chat-recorder` in `chat-history/src/hooks/__test__/` guard the
  `hasRunningRecorder` normalization (last-`:`-segment match), i.e. backward compatibility.
- The env var `TASK_UTILITY_CHAT_STATE_DIR` keeps its name — renaming it would silently drop any
  existing override, and setting it opts out of migration entirely.
- `docs/old/optimize-agents-record/` and `docs/agents-*-old.md` keep the old names as historical
  record.

## Project-wide invariant — no Anthropic API usage

Everything LLM-related must work **without `ANTHROPIC_API_KEY`**: it goes through Claude Code
itself (main session / subagents) or a headless `claude` CLI subprocess (subscription auth).
Never add an Anthropic API client, and never design a flow that requires the user to run a bundled
CLI/script by hand — the user-facing surface is Claude Code skills/commands only. Documented as
「最重要」 in `plugins/codiel/docs/DESIGN.md` §0 and `harness-docs/ARCHITECTURE.md`; it binds every
plugin here.
(prompt-smith's eval loop shells out to `claude -p` for this reason. raguel-mcp's LLM panel used to as well, but was removed on 2026-10-01 in favor of Jev, an external non-Anthropic API allowed by ADR-005.)
This bans the Anthropic API only. Since ADR-005 (2026-09-26) a plugin may take a non-Anthropic
external API that needs the user's API key as a required dependency: key via env var, only the
features needing it error when unset, no fallback path. **jevriel** (Jev, `TYPESAFE_API_KEY`) is the
first such plugin.

## Per-user files and gitignore (not misconfiguration)

`.gitignore`: `node_modules`, `.superpowers/`, `.pitcrew/`, `.prefetch/`, `static/management.html`,
`cliproxyapi.config.yaml`, `.claude/agents`, `.claude/context-maps`, `.raphael/{infections/,
state.json,log/}`, `.claude/raphael.local.md`, `private/`, `*.local.*` — with the single negation
`!CLAUDE.local.example.md`. `.worktreeinclude` mirrors that list minus the CLIProxyAPI entries and
the negation, to carry per-user state into `git worktree` checkouts.

- **`CLAUDE.md` is git-tracked**; there is no `CLAUDE.example.md` any more. Per-user notes live in
  the gitignored `CLAUDE.local.md`, seeded from the tracked `CLAUDE.local.example.md`. Which agent
  policy applies is now set by `AMATSUKA_AGENT_AUTO_INJECTION` in `.claude/settings.local.json`,
  not by prose in CLAUDE.local.md. `docs/ONBOARDING.md` still references the removed
  `CLAUDE.example.md` — stale.
- **`.claude/agents/` holds this repo's own custom-profile setup** — 13 definitions after the
  agent-policy 0.21.0-dev regeneration (2026-09-30), each carrying an `agent-policy-role` marker and
  (except haiku) an `effort`. They keep their own names (user decision; not the
  `<model-id>-<default-name>` default): `lead-implementer` (complex-impl, opus), `general-implementer`
  (normal-impl, sonnet), `light-implementer` (light-impl, gpt-luna, new in 0.21), `technical-leader`
  (escalation, gpt-astra), `general-worker` (general, sonnet), `general-explore` (explore, sonnet),
  `realtime-researcher` (realtime-research, grok), `e2e-tester` (e2e-verify, sonnet), `docs-reviewer`
  (design-review, gpt-sol), `knowledge-elicitationer` (knowledge-elicitation, haiku), `code-reviewer`
  (code-review, sonnet), `complex-reviewer` (complex-review, gpt-astra), `adversarial-reviewer`
  (adversarial-review, gpt-sol). None has `Agent` in `tools`. `system-planner` and the two advisers
  were deleted with the `design-plan` / `advisor` roles. Regenerate them with the
  individual `setup-agents` path and pass `--mcp-deny` (the old GOTCHA-001, now in `docs/old/metatron/GOTCHAS.md`, records why). SessionStart reads them
  into the marker table it injects; **the hook writes nothing**. The agent-policy plugin itself ships **no** agent definitions since
  0.14.0-dev, and the `AMATSUKA_AGENT_*_ALIAS` env vars are no longer read.
- What to check when `CLAUDE.md` changes is defined in `harness-docs/ARCHITECTURE.md` 「変更時の追随」.
- `private/` holds the user's own scratch (`context-map/`, story drafts); `.superpowers/sdd/` holds
  hundreds of historical task briefs/reports/review diffs. Both are noise for code work.
