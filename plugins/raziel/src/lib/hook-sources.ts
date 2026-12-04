import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { isCommandLabel, isObj, isStr, type Obj } from "./records.js"

export type Attribution = "exact" | "ambiguous" | "inferred" | "unknown"

export interface Source {
  kind: "plugin" | "settings" | "unknown"
  name: string | null
  attribution: Attribution
  candidates: string[]
}

interface Owner {
  kind: "plugin" | "settings"
  name: string
}

export interface HookDef {
  event: string
  // command と statusMessage。記録の command 欄にはどちらかが入る。
  keys: string[]
  owner: Owner
  // false は、キャッシュに残る古いバージョンだけが持つ定義
  current: boolean
}

export interface PluginInstall {
  name: string
  // 今のバージョンを含む、キャッシュに残る全バージョンのディレクトリ
  versionDirs: string[]
}

export type SettingsScope = "user" | "project" | "local"

export interface EnabledPlugin {
  // name@marketplace
  key: string
  name: string
  // 最後に有効にした settings ファイル。user < project < local の順に後が勝つ
  settingsFile: string
  scope: SettingsScope
}

export interface Settings {
  enabledPlugins: string[]
  plugins: EnabledPlugin[]
  cleanupPeriodDays: number
  defs: HookDef[]
}

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, "utf8"))
  } catch {
    return undefined
  }
}

// hooks の定義 { Event: [{ matcher, hooks: [{ command, statusMessage }] }] } を平たくする。
function defsFromMap(map: unknown, owner: Owner, current: boolean): HookDef[] {
  if (!isObj(map)) return []
  const defs: HookDef[] = []
  for (const [event, entries] of Object.entries(map)) {
    if (!Array.isArray(entries)) continue
    for (const entry of entries) {
      if (!isObj(entry) || !Array.isArray(entry.hooks)) continue
      for (const h of entry.hooks) {
        if (!isObj(h)) continue
        const keys = [h.command, h.statusMessage].filter(isStr)
        if (keys.length) defs.push({ event, keys, owner, current })
      }
    }
  }
  return defs
}

const hooksOf = (json: unknown): unknown =>
  isObj(json) && "hooks" in json ? json.hooks : json

// プラグインの hooks/hooks.json と plugin.json の hooks を読む。
// plugin.json の hooks はオブジェクトのほか、ファイルのパスの文字列かその配列のことがある。
function pluginDefs(dir: string, owner: Owner, current: boolean): HookDef[] {
  const maps: unknown[] = []
  const files = new Set<string>()
  const defaultFile = path.join(dir, "hooks", "hooks.json")
  if (existsSync(defaultFile)) files.add(defaultFile)
  const manifest = readJson(path.join(dir, ".claude-plugin", "plugin.json"))
  const declared = isObj(manifest) ? manifest.hooks : undefined
  if (isObj(declared)) maps.push(hooksOf(declared))
  for (const p of [declared].flat().filter(isStr))
    files.add(path.resolve(dir, p))
  for (const f of files) maps.push(hooksOf(readJson(f)))
  return maps.flatMap((m) => defsFromMap(m, owner, current))
}

export function loadSettings(config: string, root: string): Settings {
  const files: [SettingsScope, string][] = [
    ["user", path.join(config, "settings.json")],
    ["project", path.join(root, ".claude", "settings.json")],
    ["local", path.join(root, ".claude", "settings.local.json")]
  ]
  const enabled = new Map<
    string,
    { on: boolean; file: string; scope: SettingsScope }
  >()
  let cleanupPeriodDays = 30
  const defs: HookDef[] = []
  for (const [scope, file] of files) {
    const json = readJson(file)
    if (!isObj(json)) continue
    if (isObj(json.enabledPlugins))
      for (const [k, v] of Object.entries(json.enabledPlugins))
        enabled.set(k, { on: v === true, file, scope })
    if (typeof json.cleanupPeriodDays === "number")
      cleanupPeriodDays = json.cleanupPeriodDays
    defs.push(
      ...defsFromMap(json.hooks, { kind: "settings", name: file }, true)
    )
  }
  const plugins = [...enabled]
    .filter(([, v]) => v.on)
    .map(([key, v]) => ({
      key,
      name: key.split("@")[0],
      settingsFile: v.file,
      scope: v.scope
    }))
  return {
    enabledPlugins: plugins.map((p) => p.key),
    plugins,
    cleanupPeriodDays,
    defs
  }
}

// 有効なプラグインの導入先を installed_plugins.json から選ぶ。
// project・local でルートのものを優先し、無ければ user のものを使う。
export function loadPlugins(
  config: string,
  root: string,
  enabledPlugins: string[]
): { installs: PluginInstall[]; defs: HookDef[] } {
  const json = readJson(path.join(config, "plugins", "installed_plugins.json"))
  const table = isObj(json) && isObj(json.plugins) ? json.plugins : {}
  const installs: PluginInstall[] = []
  const defs: HookDef[] = []
  for (const key of enabledPlugins) {
    const entries = (Array.isArray(table[key]) ? table[key] : []).filter(isObj)
    const entry =
      entries.find(
        (e: Obj) =>
          (e.scope === "project" || e.scope === "local") &&
          e.projectPath === root
      ) ?? entries.find((e: Obj) => e.scope === "user")
    if (!entry || !isStr(entry.installPath)) continue
    const current = entry.installPath
    const name = key.split("@")[0]
    // cache/<marketplace>/<name>/<version> の形のときだけ、兄弟を古いバージョンとみなす。
    // ローカルのパスを直接指す導入先では、兄弟は無関係なディレクトリである。
    const parent = path.dirname(current)
    const others =
      path.basename(parent) === name && existsSync(parent)
        ? readdirSync(parent)
            .map((d) => path.join(parent, d))
            .filter((d) => d !== current && statSync(d).isDirectory())
        : []
    const owner: Owner = { kind: "plugin", name }
    installs.push({ name, versionDirs: [current, ...others] })
    defs.push(...pluginDefs(current, owner, true))
    for (const d of others) defs.push(...pluginDefs(d, owner, false))
  }
  return { installs, defs }
}

const TEXT_EXT = new Set([
  ".mjs",
  ".js",
  ".cjs",
  ".ts",
  ".sh",
  ".py",
  ".md",
  ".json"
])
const MAX_FILE = 1024 * 1024

function readTexts(dir: string, out: string[]): void {
  if (!existsSync(dir)) return
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === ".git") continue
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) readTexts(p, out)
    else if (
      ent.isFile() &&
      TEXT_EXT.has(path.extname(ent.name)) &&
      statSync(p).size <= MAX_FILE
    )
      out.push(readFileSync(p, "utf8"))
  }
}

const MIN_FRAGMENT = 6

// 本文の最初の行を、括弧・引用符・空白・句読点で区間に切り、長い順に並べる。
export function fragmentsOf(text: string): string[] {
  const first = text.split("\n").find((l) => l.trim()) ?? ""
  return first
    .split(/[\s()（）「」『』"'`[\]【】<>、。,:：]+/)
    .filter((s) => [...s].length >= MIN_FRAGMENT)
    .sort((a, b) => [...b].length - [...a].length)
}

const unknownSource = (candidates: string[] = []): Source => ({
  kind: "unknown",
  name: null,
  attribution: "unknown",
  candidates
})

export class HookSources {
  private corpus = new Map<string, string[]>()
  private contentCache = new Map<string, Source>()

  constructor(
    private defs: HookDef[],
    private installs: PluginInstall[]
  ) {}

  static load(
    config: string,
    root: string
  ): { sources: HookSources; settings: Settings } {
    const settings = loadSettings(config, root)
    const plugins = loadPlugins(config, root, settings.enabledPlugins)
    return {
      sources: new HookSources(
        [...settings.defs, ...plugins.defs],
        plugins.installs
      ),
      settings
    }
  }

  // hook_success・hook_blocking_error の command 欄から出どころを割り出す。
  byCommand(event: string, command: string): Source {
    if (isCommandLabel(command)) return unknownSource()
    const match = (current: boolean): Owner[] => {
      const owners = new Map<string, Owner>()
      for (const d of this.defs)
        if (
          d.current === current &&
          d.event === event &&
          d.keys.includes(command)
        )
          owners.set(`${d.owner.kind}:${d.owner.name}`, d.owner)
      return [...owners.values()]
    }
    const now = match(true)
    if (now.length === 1)
      return { ...now[0], attribution: "exact", candidates: [] }
    if (now.length > 1)
      return {
        kind: "unknown",
        name: null,
        attribution: "ambiguous",
        candidates: now.map((o) => o.name)
      }
    const old = match(false)
    if (old.length === 1)
      return { ...old[0], attribution: "inferred", candidates: [] }
    return unknownSource(old.map((o) => o.name))
  }

  // 本文から出どころを推定する。candidates を渡すと、その中だけから選ぶ。
  // 長い区間から順に照らし、複数に当たったら以後はその中だけで絞る。
  // 短い区間で別のプラグインに当たって、誤った 1 つに決まるのを防ぐ。
  // 同じ本文は注入のたびに現れるので、結果を本文ごとに覚える。
  byContent(text: string, hookKind?: string, candidates?: string[]): Source {
    const key = `${hookKind ?? ""}\0${candidates?.join(",") ?? ""}\0${text}`
    let source = this.contentCache.get(key)
    if (!source) {
      source = this.matchContent(text, hookKind, candidates)
      this.contentCache.set(key, source)
    }
    return source
  }

  private matchContent(
    text: string,
    hookKind?: string,
    candidates?: string[]
  ): Source {
    const named = hookKind?.match(/(\S+)@\S+$/)
    if (named)
      return {
        kind: "plugin",
        name: named[1],
        attribution: "inferred",
        candidates: []
      }
    let pool = this.installs.filter(
      (p) => !candidates || candidates.includes(p.name)
    )
    let narrowed = false
    for (const frag of fragmentsOf(text)) {
      const hits = pool.filter((p) =>
        this.texts(p).some((t) => t.includes(frag))
      )
      if (hits.length === 1)
        return {
          kind: "plugin",
          name: hits[0].name,
          attribution: "inferred",
          candidates: []
        }
      if (hits.length > 1) {
        pool = hits
        narrowed = true
      }
    }
    if (narrowed)
      return {
        kind: "unknown",
        name: null,
        attribution: "ambiguous",
        candidates: pool.map((p) => p.name)
      }
    return unknownSource()
  }

  private texts(p: PluginInstall): string[] {
    let t = this.corpus.get(p.name)
    if (!t) {
      t = []
      for (const d of p.versionDirs) readTexts(d, t)
      this.corpus.set(p.name, t)
    }
    return t
  }
}
