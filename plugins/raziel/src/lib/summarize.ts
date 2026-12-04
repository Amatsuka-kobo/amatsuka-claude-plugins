import { readFileSync } from "node:fs"
import type { Source } from "./hook-sources.js"
import { normalizeInstructionPath, type Project } from "./locate.js"
import {
  digest,
  excerptOf,
  isCommandLabel,
  isObj,
  isStr,
  isStrArray,
  KNOWN_ATTACHMENT_TYPES,
  KNOWN_TOP_TYPES,
  measure,
  type Obj,
  readJsonl
} from "./records.js"

export type Scope = "main" | "subagent"

export interface SkillContext {
  // 有効なプラグインの名前(name@marketplace の name)
  pluginNames: Set<string>
  // 接頭辞の無いスキル名のうち、利用者が置いたものの置き場所
  origins: Map<string, "user" | "project">
}

// mcp__plugin_<plugin>_<server>__<tool> と mcp__<server>__<tool> を分ける。
// プラグイン名に _ が入り得るので、有効なプラグインの名前と最長一致で照らす。
// どれにも当たらなければ、最初の _ までをプラグイン名とみなす。
export function mcpServerOf(
  tool: string,
  pluginNames: Iterable<string> = []
): { plugin: string | null; server: string } | null {
  if (tool.startsWith("mcp__plugin_")) {
    const rest = tool.slice("mcp__plugin_".length)
    const known = [...pluginNames]
      .filter((p) => rest.startsWith(`${p}_`))
      .sort((a, b) => b.length - a.length)[0]
    const plugin = known ?? rest.split("_")[0]
    const server = rest.slice(plugin.length + 1).split("__")[0]
    if (server) return { plugin, server }
  }
  const s = tool.match(/^mcp__(.+?)__/)
  return s ? { plugin: null, server: s[1] } : null
}

export interface Attributor {
  byCommand(event: string, command: string): Source
  byContent(text: string, hookKind?: string, candidates?: string[]): Source
}

export interface Range {
  since: number
  until: number
}

interface Tokens {
  input: number
  output: number
  cacheCreation: number
  cacheRead: number
}

const zeroTokens = (): Tokens => ({
  input: 0,
  output: 0,
  cacheCreation: 0,
  cacheRead: 0
})

export interface HookRow {
  scope: Scope
  event: string
  record: "hook_success" | "hook_blocking_error" | "hook_additional_context"
  command: string | null
  source: Source
  excerpt: string | null
  recorded: number
  chars: number
  bytes: number
  oversized: number
  distinctContents: number | null
  sameEveryTime: boolean | null
}

interface HookGroup
  extends Omit<HookRow, "distinctContents" | "sameEveryTime"> {
  hashes: Set<string>
  labeled: boolean
}

interface Injection {
  event: string
  record: HookRow["record"]
  command: string | null
  text: string
  hookKind?: string
}

const OVERSIZED = 10_000

// additionalContext を JSON の stdout から取り出す。JSON でなければ undefined。
// JSON のオブジェクトでない stdout(`123` のようなスカラーを含む)は undefined を返す。
function additionalContextOf(stdout: string): string | null | undefined {
  let json: unknown
  try {
    json = JSON.parse(stdout)
  } catch {
    return undefined
  }
  if (!isObj(json)) return undefined
  const ctx = isObj(json.hookSpecificOutput)
    ? json.hookSpecificOutput.additionalContext
    : undefined
  return isStr(ctx) ? ctx : null
}

const num = (v: unknown): number => (typeof v === "number" ? v : 0)

export class Summary {
  readonly skipped = {
    unparseableLines: 0,
    malformedRecords: {} as Record<string, number>,
    unknownTypes: {} as Record<string, number>
  }
  oldestRecord: number | null = null
  private hooks = new Map<string, HookGroup>()
  private skillsListed = new Set<string>()
  private skillsListedMax = 0
  private skillsInvoked = new Map<string, number>()
  private slashCommands: { scope: Scope; name: string }[] = []
  private agentsListed = new Set<string>()
  private agentsInvoked = new Map<string, number>()
  private instructions = new Map<
    string,
    {
      scope: Scope
      path: string
      kind: string
      isRule: boolean
      sessions: Set<string>
      chars: number
      bytes: number
      at: number
    }
  >()
  private messageIds = new Set<string>()
  private tokens = new Map<
    string,
    { start: number; main: Tokens; subagent: Tokens; advisor: Tokens }
  >()
  private sessionIds = new Set<string>()
  private uuids = new Set<string>()
  subagentFiles = 0

  private mcpTools = new Map<string, number>()

  constructor(
    private project: Project,
    private range: Range,
    private sources: Attributor,
    // スラッシュ起動を数えるための、有効なプラグインの名前と、利用者が置いたスキル
    private skillContext: SkillContext = {
      pluginNames: new Set(),
      origins: new Map()
    }
  ) {}

  private malformed(kind: string): void {
    this.skipped.malformedRecords[kind] =
      (this.skipped.malformedRecords[kind] ?? 0) + 1
  }

  private unknownType(kind: string): void {
    this.skipped.unknownTypes[kind] = (this.skipped.unknownTypes[kind] ?? 0) + 1
  }

  // 最後の書き込みが期間より前のファイルは、集計に使うレコードを持たない。
  // 記録は時刻の順に追記されるので、最初の timestamp だけを読んで最古の記録に反映する。
  async noteOldest(file: string): Promise<void> {
    for await (const line of readJsonl(file)) {
      if (!line.ok || !isObj(line.value) || !isStr(line.value.timestamp))
        continue
      const at = Date.parse(line.value.timestamp)
      if (Number.isNaN(at)) continue
      if (this.oldestRecord === null || at < this.oldestRecord)
        this.oldestRecord = at
      return
    }
  }

  // 1 ファイル(主要の記録か、サブエージェントの記録 1 件)を読む。
  async addFile(file: string, scope: Scope, workflow = false): Promise<void> {
    // timestamp が期間内のレコードを 1 件でも持つファイルだけを、セッションとして数える
    let inRange = false
    let fileSessionId: string | undefined
    const injections: Injection[] = []
    const additional: Injection[] = []
    const successTexts = new Map<string, string[]>()
    let agentList = new Set<string>()

    for await (const line of readJsonl(file)) {
      if (!line.ok) {
        this.skipped.unparseableLines++
        continue
      }
      const rec = line.value
      if (!isObj(rec) || !isStr(rec.type)) {
        this.malformed("record")
        continue
      }
      if (!KNOWN_TOP_TYPES.has(rec.type)) {
        this.unknownType(rec.type)
        continue
      }
      // 同じセッションの記録が 2 つのディレクトリにあっても、レコードを二重に数えない
      if (isStr(rec.uuid)) {
        if (this.uuids.has(rec.uuid)) continue
        this.uuids.add(rec.uuid)
      }
      const at = isStr(rec.timestamp) ? Date.parse(rec.timestamp) : Number.NaN
      if (!Number.isNaN(at)) {
        if (this.oldestRecord === null || at < this.oldestRecord)
          this.oldestRecord = at
        if (at < this.range.since || at > this.range.until) continue
        inRange = true
      }
      const sessionId = isStr(rec.sessionId) ? rec.sessionId : undefined
      fileSessionId ??= sessionId

      if (rec.type === "attachment") {
        const a = rec.attachment
        if (!isObj(a) || !isStr(a.type)) {
          this.malformed("attachment")
          continue
        }
        if (!KNOWN_ATTACHMENT_TYPES.has(a.type)) {
          this.unknownType(`attachment:${a.type}`)
          continue
        }
        this.addAttachment(a, scope, sessionId, at, {
          injections,
          additional,
          successTexts,
          agentList: () => agentList,
          resetAgentList: () => {
            agentList = new Set()
          }
        })
      } else if (rec.type === "assistant") {
        this.addAssistant(rec, scope, sessionId, at)
      } else if (rec.type === "user") {
        this.addUser(rec, scope)
      }
    }

    // SessionStart などの本文は hook_success と hook_additional_context の両方に残る。
    // 同じファイルで同じイベントの hook_success の注入文に含まれる本文は、二重に数えない。
    for (const inj of additional)
      if (!successTexts.get(inj.event)?.some((t) => t.includes(inj.text)))
        injections.push(inj)
    for (const inj of injections) this.addInjection(inj, scope)
    for (const t of agentList) this.agentsListed.add(t)
    if (!inRange) return
    if (scope === "main") {
      if (fileSessionId) this.sessionIds.add(fileSessionId)
    } else {
      this.subagentFiles++
      if (workflow) this.countWorkflowAgent(file)
    }
  }

  private addAttachment(
    a: Obj,
    scope: Scope,
    sessionId: string | undefined,
    at: number,
    ctx: {
      injections: Injection[]
      additional: Injection[]
      successTexts: Map<string, string[]>
      agentList: () => Set<string>
      resetAgentList: () => void
    }
  ): void {
    switch (a.type) {
      case "hook_success": {
        if (!isStr(a.hookEvent) || !isStr(a.command)) {
          this.malformed("hook_success")
          return
        }
        const stdout = isStr(a.stdout) ? a.stdout : ""
        let text = additionalContextOf(stdout)
        if (
          text === undefined &&
          (a.hookEvent === "SessionStart" || a.hookEvent === "UserPromptSubmit")
        )
          text = isStr(a.content) && a.content ? a.content : stdout
        if (text) {
          ctx.injections.push({
            event: a.hookEvent,
            record: "hook_success",
            command: a.command,
            text
          })
          const texts = ctx.successTexts.get(a.hookEvent) ?? []
          texts.push(text)
          ctx.successTexts.set(a.hookEvent, texts)
        }
        return
      }
      case "hook_blocking_error": {
        const be = a.blockingError
        if (!isStr(a.hookEvent) || !isObj(be) || !isStr(be.blockingError)) {
          this.malformed("hook_blocking_error")
          return
        }
        ctx.injections.push({
          event: a.hookEvent,
          record: "hook_blocking_error",
          command: isStr(be.command) ? be.command : null,
          text: be.blockingError
        })
        return
      }
      case "hook_additional_context": {
        if (!isStr(a.hookEvent) || !isStrArray(a.content)) {
          this.malformed("hook_additional_context")
          return
        }
        const kinds = isStrArray(a.hookKinds) ? a.hookKinds : []
        a.content.forEach((text, i) => {
          if (!text) return
          ctx.additional.push({
            event: a.hookEvent as string,
            record: "hook_additional_context",
            command: null,
            text,
            // hookKinds は本文と数が同じときだけ添字で対応させる
            hookKind:
              kinds.length === (a.content as string[]).length
                ? kinds[i]
                : undefined
          })
        })
        return
      }
      case "skill_listing": {
        if (!isStrArray(a.names)) {
          this.malformed("skill_listing")
          return
        }
        for (const n of a.names) this.skillsListed.add(n)
        if (a.isInitial === true)
          this.skillsListedMax = Math.max(
            this.skillsListedMax,
            num(a.skillCount) || a.names.length
          )
        return
      }
      case "agent_listing_delta": {
        const added = a.addedTypes ?? []
        const removed = a.removedTypes ?? []
        const builtIn = a.builtInTypes ?? []
        if (
          !isStrArray(added) ||
          !isStrArray(removed) ||
          !isStrArray(builtIn)
        ) {
          this.malformed("agent_listing_delta")
          return
        }
        if (a.isInitial === true) {
          for (const t of ctx.agentList()) this.agentsListed.add(t)
          ctx.resetAgentList()
        }
        const list = ctx.agentList()
        for (const t of [...added, ...builtIn]) list.add(t)
        for (const t of removed) list.delete(t)
        return
      }
      case "instructions": {
        const files = a.files
        if (
          !Array.isArray(files) ||
          !files.every((f) => isObj(f) && isStr(f.path) && isStr(f.content))
        ) {
          this.malformed("instructions")
          return
        }
        for (const f of files as Obj[])
          this.addInstruction(
            scope,
            sessionId,
            at,
            f.path as string,
            isStr(f.type) ? f.type : "unknown",
            false,
            f.content as string
          )
        return
      }
      case "nested_memory": {
        const c = a.content
        if (!isObj(c) || !isStr(c.path) || !isStr(c.content)) {
          this.malformed("nested_memory")
          return
        }
        this.addInstruction(
          scope,
          sessionId,
          at,
          c.path,
          isStr(c.type) ? c.type : "unknown",
          c.isRule === true,
          c.content
        )
        return
      }
    }
  }

  private addInstruction(
    scope: Scope,
    sessionId: string | undefined,
    at: number,
    rawPath: string,
    kind: string,
    isRule: boolean,
    content: string
  ): void {
    const p = normalizeInstructionPath(rawPath, this.project)
    const key = `${scope}\0${p}`
    const size = measure(content)
    let row = this.instructions.get(key)
    if (!row) {
      row = {
        scope,
        path: p,
        kind,
        isRule,
        sessions: new Set(),
        chars: size.chars,
        bytes: size.bytes,
        at
      }
      this.instructions.set(key, row)
    } else if (!(at < row.at)) {
      Object.assign(row, { kind, isRule, at, ...size })
    }
    if (sessionId) row.sessions.add(sessionId)
  }

  private addAssistant(
    rec: Obj,
    scope: Scope,
    sessionId: string | undefined,
    at: number
  ): void {
    const m = rec.message
    if (!isObj(m)) return
    if (Array.isArray(m.content))
      for (const part of m.content) {
        if (!isObj(part) || part.type !== "tool_use") continue
        if (!isStr(part.name) || !isObj(part.input)) {
          this.malformed("tool_use")
          continue
        }
        if (part.name === "Skill" && isStr(part.input.skill))
          this.bump(this.skillsInvoked, `${scope}\0${part.input.skill}`)
        if (part.name === "Agent" || part.name === "Task") {
          const type = isStr(part.input.subagent_type)
            ? part.input.subagent_type
            : "general-purpose"
          this.bump(this.agentsInvoked, `${scope}\0tool_use\0${type}`)
        }
        const mcp = mcpServerOf(part.name, this.skillContext.pluginNames)
        if (mcp)
          this.bump(
            this.mcpTools,
            `${scope}\0${mcp.plugin ?? ""}\0${mcp.server}`
          )
      }
    if (!("usage" in m)) return
    const usage = m.usage
    if (!isStr(m.id) || !isObj(usage)) {
      this.malformed("assistant")
      return
    }
    if (m.model === "<synthetic>" || this.messageIds.has(m.id)) return
    this.messageIds.add(m.id)
    const key = sessionId ?? "unknown"
    let t = this.tokens.get(key)
    if (!t) {
      t = {
        start: at,
        main: zeroTokens(),
        subagent: zeroTokens(),
        advisor: zeroTokens()
      }
      this.tokens.set(key, t)
    }
    if (!Number.isNaN(at) && (Number.isNaN(t.start) || at < t.start))
      t.start = at
    addTokens(t[scope], usage)
    if (Array.isArray(usage.iterations))
      for (const it of usage.iterations)
        if (isObj(it) && it.type === "advisor_message") addTokens(t.advisor, it)
  }

  // スラッシュ起動の名前を集める。組み込みコマンドとの区別は一覧が揃った後に行う。
  private addUser(rec: Obj, scope: Scope): void {
    const m = rec.message
    if (!isObj(m) || !isStr(m.content)) return
    for (const match of m.content.matchAll(
      /<command-name>\/?([^<\s]+)<\/command-name>/g
    ))
      this.slashCommands.push({ scope, name: match[1] })
  }

  private countWorkflowAgent(file: string): void {
    let type = "unknown"
    try {
      const meta = JSON.parse(
        readFileSync(file.replace(/\.jsonl$/, ".meta.json"), "utf8")
      )
      if (isObj(meta) && isStr(meta.agentType)) type = meta.agentType
    } catch {}
    this.bump(this.agentsInvoked, `main\0workflow\0${type}`)
  }

  private addInjection(inj: Injection, scope: Scope): void {
    let source =
      inj.command !== null
        ? this.sources.byCommand(inj.event, inj.command)
        : this.sources.byContent(inj.text, inj.hookKind)
    // 同じコマンドを複数のプラグインが定義しているときは、本文で候補の中から絞る。
    if (source.attribution === "ambiguous") {
      const narrowed = this.sources.byContent(
        inj.text,
        undefined,
        source.candidates
      )
      if (narrowed.attribution === "inferred") source = narrowed
    }
    const hash = digest(inj.text)
    // 本文でしか見分けられない注入文で、出どころが 1 つに決まらなかったものだけ、
    // 本文ごとに行を分けて先頭を載せる。出どころの決まった行は本文の違いを
    // distinctContents に数え、毎回同じ内容かを示せるようにする。
    const unresolved =
      inj.record === "hook_additional_context" &&
      (source.attribution === "unknown" || source.attribution === "ambiguous")
    const excerpt = unresolved ? excerptOf(inj.text) : null
    const key = [
      scope,
      inj.event,
      inj.record,
      inj.command ?? "",
      source.kind,
      source.name ?? "",
      source.attribution,
      source.candidates.join(","),
      unresolved ? hash : ""
    ].join("\0")
    let g = this.hooks.get(key)
    if (!g) {
      g = {
        scope,
        event: inj.event,
        record: inj.record,
        command: inj.command,
        source,
        excerpt,
        recorded: 0,
        chars: 0,
        bytes: 0,
        oversized: 0,
        hashes: new Set(),
        labeled: inj.command !== null && isCommandLabel(inj.command)
      }
      this.hooks.set(key, g)
    }
    const size = measure(inj.text)
    g.recorded++
    g.chars += size.chars
    g.bytes += size.bytes
    if (size.chars > OVERSIZED) g.oversized++
    g.hashes.add(hash)
    if (this.captured) {
      const texts = this.captured.get(key) ?? new Map<string, string>()
      texts.set(hash, inj.text)
      this.captured.set(key, texts)
    }
  }

  // 衝突の検出のため、hook の行ごとに異なる本文を残す。集計だけのときは残さない。
  private captured: Map<string, Map<string, string>> | null = null

  captureTexts(): void {
    this.captured = new Map()
  }

  // captureTexts の後に読んだ記録の、hook の行と、その行の異なる本文。
  capturedInjections(): (HookRow & { texts: string[] })[] {
    return [...this.hooks.entries()].map(([key, g]) => ({
      ...toHookRow(g),
      texts: [...(this.captured?.get(key)?.values() ?? [])]
    }))
  }

  private bump(map: Map<string, number>, key: string): void {
    map.set(key, (map.get(key) ?? 0) + 1)
  }

  result() {
    // 一覧に載らないスキル(disable-model-invocation: true)のスラッシュ起動も数える。
    // 組み込みコマンド(/model など)は、プラグインの接頭辞も利用者のスキルの名前も持たない。
    const { pluginNames, origins } = this.skillContext
    for (const { scope, name } of this.slashCommands)
      if (
        this.skillsListed.has(name) ||
        origins.has(name) ||
        (name.includes(":") && pluginNames.has(name.split(":")[0]))
      )
        this.bump(this.skillsInvoked, `${scope}\0${name}`)
    this.slashCommands = []

    const invokedNames = new Set(
      [...this.skillsInvoked.keys()].map((k) => k.split("\0")[1])
    )
    const hooks: HookRow[] = [...this.hooks.values()]
      .map(toHookRow)
      .sort((a, b) => b.chars - a.chars)
    return {
      sessions: {
        count: this.sessionIds.size,
        subagentFiles: this.subagentFiles
      },
      skipped: this.skipped,
      hooks,
      skills: {
        listedMax: this.skillsListedMax,
        listed: [...this.skillsListed].sort(),
        invoked: [...this.skillsInvoked]
          .map(([k, count]) => {
            const [scope, name] = k.split("\0")
            return { scope, name, count }
          })
          .sort((a, b) => b.count - a.count),
        neverInvoked: [...this.skillsListed]
          .filter((n) => !invokedNames.has(n))
          .sort(),
        origins: Object.fromEntries([...origins].sort())
      },
      mcpTools: [...this.mcpTools]
        .map(([k, count]) => {
          const [scope, plugin, server] = k.split("\0")
          return { scope, plugin: plugin || null, server, count }
        })
        .sort((a, b) => b.count - a.count),
      agents: {
        listed: [...this.agentsListed].sort(),
        invoked: [...this.agentsInvoked]
          .map(([k, count]) => {
            const [scope, via, type] = k.split("\0")
            return { scope, via, type, count }
          })
          .sort((a, b) => b.count - a.count)
      },
      instructions: [...this.instructions.values()]
        .map(({ sessions, at: _at, ...r }) => ({
          ...r,
          sessions: sessions.size
        }))
        .sort((a, b) => b.bytes - a.bytes),
      tokens: [...this.tokens]
        .map(([sessionId, t]) => ({
          sessionId,
          start: Number.isNaN(t.start) ? null : new Date(t.start).toISOString(),
          main: t.main,
          subagent: t.subagent,
          advisor: t.advisor
        }))
        .sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""))
    }
  }
}

function toHookRow({ hashes, labeled, ...g }: HookGroup): HookRow {
  return {
    ...g,
    distinctContents: labeled ? null : hashes.size,
    sameEveryTime: labeled ? null : g.recorded >= 2 && hashes.size === 1
  }
}

function addTokens(t: Tokens, u: Obj): void {
  t.input += num(u.input_tokens)
  t.output += num(u.output_tokens)
  t.cacheCreation += num(u.cache_creation_input_tokens)
  t.cacheRead += num(u.cache_read_input_tokens)
}
