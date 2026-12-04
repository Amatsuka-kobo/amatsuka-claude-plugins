#!/usr/bin/env node

// src/lib/aggregate.ts
import { existsSync as existsSync3, readdirSync as readdirSync3, realpathSync, statSync as statSync3 } from "node:fs";
import path3 from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// src/lib/hook-sources.ts
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// src/lib/records.ts
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
async function* readJsonl(file) {
  const input = createReadStream(file, { encoding: "utf8" });
  const rl = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
  try {
    for await (const line of rl) {
      if (!line.trim()) continue;
      try {
        yield { ok: true, value: JSON.parse(line) };
      } catch {
        yield { ok: false };
      }
    }
  } finally {
    rl.close();
    input.destroy();
  }
}
var KNOWN_TOP_TYPES = /* @__PURE__ */ new Set([
  "attachment",
  "assistant",
  "user",
  "system",
  "api-request",
  "api-request-blob",
  "api-request-shape",
  "last-prompt",
  "atis-latch",
  "mode",
  "session-owner",
  "permission-mode",
  "ai-title",
  "data-flow-records",
  "queue-operation",
  "worktree-state",
  "relocated",
  "pr-link",
  "tools-used",
  "file-history-delta",
  "file-history-snapshot",
  "bridge-session",
  "cost-state",
  "custom-title",
  "agent-name",
  "derived-from",
  "started",
  "result",
  "launched",
  "summary"
]);
var KNOWN_ATTACHMENT_TYPES = /* @__PURE__ */ new Set([
  "hook_success",
  "hook_additional_context",
  "hook_blocking_error",
  "hook_system_message",
  "hook_non_blocking_error",
  "skill_listing",
  "agent_listing_delta",
  "instructions",
  "nested_memory",
  "invoked_skills",
  "command_permissions",
  "output_style",
  "output_style_instructions",
  "mcp_instructions_delta",
  "deferred_tools_delta",
  "deferred_tools_record",
  "prompt_snapshot",
  "environment",
  "date",
  "model",
  "language",
  "advisor_tool",
  "session_context",
  "credential_org",
  "remote_session_change",
  "queued_command",
  "total_tokens_reminder",
  "silent_turn_reminder",
  "edited_text_file",
  "goal_status",
  "batching_reminder_sent",
  "bash_output_audience_note",
  "read_truncation_notice",
  "file",
  "compact_file_reference",
  "thinking_drop",
  "task_reminder",
  "task_status",
  "structured_output",
  "auto_mode",
  "diagnostics"
]);
var isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var isStr = (v) => typeof v === "string";
var isStrArray = (v) => Array.isArray(v) && v.every(isStr);
function measure(text) {
  return { chars: [...text].length, bytes: Buffer.byteLength(text, "utf8") };
}
var digest = (text) => createHash("sha256").update(text).digest("hex").slice(0, 12);
var excerptOf = (text) => [...text].slice(0, 40).join("");
var isCommandLabel = (command) => /^command hook( \d+)?$/.test(command);

// src/lib/hook-sources.ts
var readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return void 0;
  }
};
function defsFromMap(map, owner, current) {
  if (!isObj(map)) return [];
  const defs = [];
  for (const [event, entries] of Object.entries(map)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!isObj(entry) || !Array.isArray(entry.hooks)) continue;
      for (const h of entry.hooks) {
        if (!isObj(h)) continue;
        const keys = [h.command, h.statusMessage].filter(isStr);
        if (keys.length) defs.push({ event, keys, owner, current });
      }
    }
  }
  return defs;
}
var hooksOf = (json) => isObj(json) && "hooks" in json ? json.hooks : json;
function pluginDefs(dir, owner, current) {
  const maps = [];
  const files = /* @__PURE__ */ new Set();
  const defaultFile = path.join(dir, "hooks", "hooks.json");
  if (existsSync(defaultFile)) files.add(defaultFile);
  const manifest = readJson(path.join(dir, ".claude-plugin", "plugin.json"));
  const declared = isObj(manifest) ? manifest.hooks : void 0;
  if (isObj(declared)) maps.push(hooksOf(declared));
  for (const p of [declared].flat().filter(isStr))
    files.add(path.resolve(dir, p));
  for (const f of files) maps.push(hooksOf(readJson(f)));
  return maps.flatMap((m) => defsFromMap(m, owner, current));
}
function loadSettings(config, root) {
  const files = [
    ["user", path.join(config, "settings.json")],
    ["project", path.join(root, ".claude", "settings.json")],
    ["local", path.join(root, ".claude", "settings.local.json")]
  ];
  const enabled = /* @__PURE__ */ new Map();
  let cleanupPeriodDays = 30;
  const defs = [];
  for (const [scope, file] of files) {
    const json = readJson(file);
    if (!isObj(json)) continue;
    if (isObj(json.enabledPlugins))
      for (const [k, v] of Object.entries(json.enabledPlugins))
        enabled.set(k, { on: v === true, file, scope });
    if (typeof json.cleanupPeriodDays === "number")
      cleanupPeriodDays = json.cleanupPeriodDays;
    defs.push(
      ...defsFromMap(json.hooks, { kind: "settings", name: file }, true)
    );
  }
  const plugins = [...enabled].filter(([, v]) => v.on).map(([key, v]) => ({
    key,
    name: key.split("@")[0],
    settingsFile: v.file,
    scope: v.scope
  }));
  return {
    enabledPlugins: plugins.map((p) => p.key),
    plugins,
    cleanupPeriodDays,
    defs
  };
}
function loadPlugins(config, root, enabledPlugins) {
  const json = readJson(path.join(config, "plugins", "installed_plugins.json"));
  const table2 = isObj(json) && isObj(json.plugins) ? json.plugins : {};
  const installs = [];
  const defs = [];
  for (const key of enabledPlugins) {
    const entries = (Array.isArray(table2[key]) ? table2[key] : []).filter(isObj);
    const entry = entries.find(
      (e) => (e.scope === "project" || e.scope === "local") && e.projectPath === root
    ) ?? entries.find((e) => e.scope === "user");
    if (!entry || !isStr(entry.installPath)) continue;
    const current = entry.installPath;
    const name = key.split("@")[0];
    const parent = path.dirname(current);
    const others = path.basename(parent) === name && existsSync(parent) ? readdirSync(parent).map((d) => path.join(parent, d)).filter((d) => d !== current && statSync(d).isDirectory()) : [];
    const owner = { kind: "plugin", name };
    installs.push({ name, versionDirs: [current, ...others] });
    defs.push(...pluginDefs(current, owner, true));
    for (const d of others) defs.push(...pluginDefs(d, owner, false));
  }
  return { installs, defs };
}
var TEXT_EXT = /* @__PURE__ */ new Set([
  ".mjs",
  ".js",
  ".cjs",
  ".ts",
  ".sh",
  ".py",
  ".md",
  ".json"
]);
var MAX_FILE = 1024 * 1024;
function readTexts(dir, out) {
  if (!existsSync(dir)) return;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === ".git") continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) readTexts(p, out);
    else if (ent.isFile() && TEXT_EXT.has(path.extname(ent.name)) && statSync(p).size <= MAX_FILE)
      out.push(readFileSync(p, "utf8"));
  }
}
var MIN_FRAGMENT = 6;
function fragmentsOf(text) {
  const first = text.split("\n").find((l) => l.trim()) ?? "";
  return first.split(/[\s()（）「」『』"'`[\]【】<>、。,:：]+/).filter((s) => [...s].length >= MIN_FRAGMENT).sort((a, b) => [...b].length - [...a].length);
}
var unknownSource = (candidates = []) => ({
  kind: "unknown",
  name: null,
  attribution: "unknown",
  candidates
});
var HookSources = class _HookSources {
  constructor(defs, installs) {
    this.defs = defs;
    this.installs = installs;
  }
  defs;
  installs;
  corpus = /* @__PURE__ */ new Map();
  contentCache = /* @__PURE__ */ new Map();
  static load(config, root) {
    const settings = loadSettings(config, root);
    const plugins = loadPlugins(config, root, settings.enabledPlugins);
    return {
      sources: new _HookSources(
        [...settings.defs, ...plugins.defs],
        plugins.installs
      ),
      settings
    };
  }
  // hook_success・hook_blocking_error の command 欄から出どころを割り出す。
  byCommand(event, command) {
    if (isCommandLabel(command)) return unknownSource();
    const match = (current) => {
      const owners = /* @__PURE__ */ new Map();
      for (const d of this.defs)
        if (d.current === current && d.event === event && d.keys.includes(command))
          owners.set(`${d.owner.kind}:${d.owner.name}`, d.owner);
      return [...owners.values()];
    };
    const now = match(true);
    if (now.length === 1)
      return { ...now[0], attribution: "exact", candidates: [] };
    if (now.length > 1)
      return {
        kind: "unknown",
        name: null,
        attribution: "ambiguous",
        candidates: now.map((o) => o.name)
      };
    const old = match(false);
    if (old.length === 1)
      return { ...old[0], attribution: "inferred", candidates: [] };
    return unknownSource(old.map((o) => o.name));
  }
  // 本文から出どころを推定する。candidates を渡すと、その中だけから選ぶ。
  // 長い区間から順に照らし、複数に当たったら以後はその中だけで絞る。
  // 短い区間で別のプラグインに当たって、誤った 1 つに決まるのを防ぐ。
  // 同じ本文は注入のたびに現れるので、結果を本文ごとに覚える。
  byContent(text, hookKind, candidates) {
    const key = `${hookKind ?? ""}\0${candidates?.join(",") ?? ""}\0${text}`;
    let source = this.contentCache.get(key);
    if (!source) {
      source = this.matchContent(text, hookKind, candidates);
      this.contentCache.set(key, source);
    }
    return source;
  }
  matchContent(text, hookKind, candidates) {
    const named = hookKind?.match(/(\S+)@\S+$/);
    if (named)
      return {
        kind: "plugin",
        name: named[1],
        attribution: "inferred",
        candidates: []
      };
    let pool = this.installs.filter(
      (p) => !candidates || candidates.includes(p.name)
    );
    let narrowed = false;
    for (const frag of fragmentsOf(text)) {
      const hits = pool.filter(
        (p) => this.texts(p).some((t) => t.includes(frag))
      );
      if (hits.length === 1)
        return {
          kind: "plugin",
          name: hits[0].name,
          attribution: "inferred",
          candidates: []
        };
      if (hits.length > 1) {
        pool = hits;
        narrowed = true;
      }
    }
    if (narrowed)
      return {
        kind: "unknown",
        name: null,
        attribution: "ambiguous",
        candidates: pool.map((p) => p.name)
      };
    return unknownSource();
  }
  texts(p) {
    let t = this.corpus.get(p.name);
    if (!t) {
      t = [];
      for (const d of p.versionDirs) readTexts(d, t);
      this.corpus.set(p.name, t);
    }
    return t;
  }
};

// src/lib/locate.ts
import { execFileSync } from "node:child_process";
import { existsSync as existsSync2, readdirSync as readdirSync2, statSync as statSync2 } from "node:fs";
import { homedir } from "node:os";
import path2 from "node:path";
var configDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || path2.join(homedir(), ".claude");
var encodePath = (p) => p.replace(/[^A-Za-z0-9]/g, "-");
var git = (cwd, args) => {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    });
  } catch {
    return void 0;
  }
};
function resolveProject(project) {
  const abs = path2.resolve(project);
  const common = git(abs, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir"
  ])?.trim();
  if (!common) return { root: abs, worktrees: [] };
  const root = path2.dirname(common);
  const worktrees = (git(abs, ["worktree", "list", "--porcelain"]) ?? "").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice("worktree ".length)).filter((p) => p !== root);
  return { root, worktrees };
}
var isInside = (p, base) => p === base || p.startsWith(`${base}/`);
var belongs = (p, project) => [project.root, ...project.worktrees].some((b) => isInside(p, b));
async function sessionBelongs(file, project) {
  for await (const line of readJsonl(file)) {
    if (!line.ok || !isObj(line.value)) continue;
    const rec = line.value;
    const ws = rec.worktreeSession;
    if (isObj(ws) && isStr(ws.originalCwd) && belongs(ws.originalCwd, project))
      return true;
    if (isStr(rec.cwd)) return belongs(rec.cwd, project);
  }
  return false;
}
function listSubagentFiles(sessionDir) {
  const base = path2.join(sessionDir, "subagents");
  if (!existsSync2(base)) return [];
  return readdirSync2(base, { recursive: true }).filter((f) => /(^|\/)agent-[^/]*\.jsonl$/.test(f)).map((f) => path2.join(base, f)).sort();
}
async function findSessions(project, config) {
  const projectsDir = path2.join(config, "projects");
  if (!existsSync2(projectsDir)) return { dirs: [], sessions: [] };
  const prefix = encodePath(project.root);
  const exact = new Set(project.worktrees.map(encodePath));
  const dirs = readdirSync2(projectsDir).filter((d) => d.startsWith(prefix) || exact.has(d)).map((d) => path2.join(projectsDir, d)).filter((d) => statSync2(d).isDirectory()).sort();
  const sessions = [];
  for (const dir of dirs) {
    for (const name of readdirSync2(dir).sort()) {
      if (!name.endsWith(".jsonl")) continue;
      const sessionFile = path2.join(dir, name);
      if (!await sessionBelongs(sessionFile, project)) continue;
      sessions.push({
        dir,
        sessionFile,
        subagentFiles: listSubagentFiles(
          path2.join(dir, name.slice(0, -".jsonl".length))
        )
      });
    }
  }
  return {
    dirs: [...new Set(sessions.map((s) => s.dir))],
    sessions
  };
}
function normalizeInstructionPath(p, project) {
  const wt = p.match(
    new RegExp(`^${escapeRe(project.root)}/\\.claude/worktrees/[^/]+/(.+)$`)
  );
  if (wt) return wt[1];
  for (const base of [...project.worktrees].sort((a, b) => b.length - a.length))
    if (p.startsWith(`${base}/`)) return p.slice(base.length + 1);
  if (p.startsWith(`${project.root}/`)) return p.slice(project.root.length + 1);
  return p;
}
var escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// src/lib/summarize.ts
import { readFileSync as readFileSync2 } from "node:fs";
function mcpServerOf(tool, pluginNames = []) {
  if (tool.startsWith("mcp__plugin_")) {
    const rest = tool.slice("mcp__plugin_".length);
    const known = [...pluginNames].filter((p) => rest.startsWith(`${p}_`)).sort((a, b) => b.length - a.length)[0];
    const plugin = known ?? rest.split("_")[0];
    const server = rest.slice(plugin.length + 1).split("__")[0];
    if (server) return { plugin, server };
  }
  const s = tool.match(/^mcp__(.+?)__/);
  return s ? { plugin: null, server: s[1] } : null;
}
var zeroTokens = () => ({
  input: 0,
  output: 0,
  cacheCreation: 0,
  cacheRead: 0
});
var OVERSIZED = 1e4;
function additionalContextOf(stdout) {
  let json;
  try {
    json = JSON.parse(stdout);
  } catch {
    return void 0;
  }
  if (!isObj(json)) return void 0;
  const ctx = isObj(json.hookSpecificOutput) ? json.hookSpecificOutput.additionalContext : void 0;
  return isStr(ctx) ? ctx : null;
}
var num = (v) => typeof v === "number" ? v : 0;
var Summary = class {
  constructor(project, range, sources, skillContext = {
    pluginNames: /* @__PURE__ */ new Set(),
    origins: /* @__PURE__ */ new Map()
  }) {
    this.project = project;
    this.range = range;
    this.sources = sources;
    this.skillContext = skillContext;
  }
  project;
  range;
  sources;
  skillContext;
  skipped = {
    unparseableLines: 0,
    malformedRecords: {},
    unknownTypes: {}
  };
  oldestRecord = null;
  hooks = /* @__PURE__ */ new Map();
  skillsListed = /* @__PURE__ */ new Set();
  skillsListedMax = 0;
  skillsInvoked = /* @__PURE__ */ new Map();
  slashCommands = [];
  agentsListed = /* @__PURE__ */ new Set();
  agentsInvoked = /* @__PURE__ */ new Map();
  instructions = /* @__PURE__ */ new Map();
  messageIds = /* @__PURE__ */ new Set();
  tokens = /* @__PURE__ */ new Map();
  sessionIds = /* @__PURE__ */ new Set();
  uuids = /* @__PURE__ */ new Set();
  subagentFiles = 0;
  mcpTools = /* @__PURE__ */ new Map();
  malformed(kind) {
    this.skipped.malformedRecords[kind] = (this.skipped.malformedRecords[kind] ?? 0) + 1;
  }
  unknownType(kind) {
    this.skipped.unknownTypes[kind] = (this.skipped.unknownTypes[kind] ?? 0) + 1;
  }
  // 最後の書き込みが期間より前のファイルは、集計に使うレコードを持たない。
  // 記録は時刻の順に追記されるので、最初の timestamp だけを読んで最古の記録に反映する。
  async noteOldest(file) {
    for await (const line of readJsonl(file)) {
      if (!line.ok || !isObj(line.value) || !isStr(line.value.timestamp))
        continue;
      const at = Date.parse(line.value.timestamp);
      if (Number.isNaN(at)) continue;
      if (this.oldestRecord === null || at < this.oldestRecord)
        this.oldestRecord = at;
      return;
    }
  }
  // 1 ファイル(主要の記録か、サブエージェントの記録 1 件)を読む。
  async addFile(file, scope, workflow = false) {
    let inRange = false;
    let fileSessionId;
    const injections = [];
    const additional = [];
    const successTexts = /* @__PURE__ */ new Map();
    let agentList = /* @__PURE__ */ new Set();
    for await (const line of readJsonl(file)) {
      if (!line.ok) {
        this.skipped.unparseableLines++;
        continue;
      }
      const rec = line.value;
      if (!isObj(rec) || !isStr(rec.type)) {
        this.malformed("record");
        continue;
      }
      if (!KNOWN_TOP_TYPES.has(rec.type)) {
        this.unknownType(rec.type);
        continue;
      }
      if (isStr(rec.uuid)) {
        if (this.uuids.has(rec.uuid)) continue;
        this.uuids.add(rec.uuid);
      }
      const at = isStr(rec.timestamp) ? Date.parse(rec.timestamp) : Number.NaN;
      if (!Number.isNaN(at)) {
        if (this.oldestRecord === null || at < this.oldestRecord)
          this.oldestRecord = at;
        if (at < this.range.since || at > this.range.until) continue;
        inRange = true;
      }
      const sessionId = isStr(rec.sessionId) ? rec.sessionId : void 0;
      fileSessionId ??= sessionId;
      if (rec.type === "attachment") {
        const a = rec.attachment;
        if (!isObj(a) || !isStr(a.type)) {
          this.malformed("attachment");
          continue;
        }
        if (!KNOWN_ATTACHMENT_TYPES.has(a.type)) {
          this.unknownType(`attachment:${a.type}`);
          continue;
        }
        this.addAttachment(a, scope, sessionId, at, {
          injections,
          additional,
          successTexts,
          agentList: () => agentList,
          resetAgentList: () => {
            agentList = /* @__PURE__ */ new Set();
          }
        });
      } else if (rec.type === "assistant") {
        this.addAssistant(rec, scope, sessionId, at);
      } else if (rec.type === "user") {
        this.addUser(rec, scope);
      }
    }
    for (const inj of additional)
      if (!successTexts.get(inj.event)?.some((t) => t.includes(inj.text)))
        injections.push(inj);
    for (const inj of injections) this.addInjection(inj, scope);
    for (const t of agentList) this.agentsListed.add(t);
    if (!inRange) return;
    if (scope === "main") {
      if (fileSessionId) this.sessionIds.add(fileSessionId);
    } else {
      this.subagentFiles++;
      if (workflow) this.countWorkflowAgent(file);
    }
  }
  addAttachment(a, scope, sessionId, at, ctx) {
    switch (a.type) {
      case "hook_success": {
        if (!isStr(a.hookEvent) || !isStr(a.command)) {
          this.malformed("hook_success");
          return;
        }
        const stdout = isStr(a.stdout) ? a.stdout : "";
        let text = additionalContextOf(stdout);
        if (text === void 0 && (a.hookEvent === "SessionStart" || a.hookEvent === "UserPromptSubmit"))
          text = isStr(a.content) && a.content ? a.content : stdout;
        if (text) {
          ctx.injections.push({
            event: a.hookEvent,
            record: "hook_success",
            command: a.command,
            text
          });
          const texts = ctx.successTexts.get(a.hookEvent) ?? [];
          texts.push(text);
          ctx.successTexts.set(a.hookEvent, texts);
        }
        return;
      }
      case "hook_blocking_error": {
        const be = a.blockingError;
        if (!isStr(a.hookEvent) || !isObj(be) || !isStr(be.blockingError)) {
          this.malformed("hook_blocking_error");
          return;
        }
        ctx.injections.push({
          event: a.hookEvent,
          record: "hook_blocking_error",
          command: isStr(be.command) ? be.command : null,
          text: be.blockingError
        });
        return;
      }
      case "hook_additional_context": {
        if (!isStr(a.hookEvent) || !isStrArray(a.content)) {
          this.malformed("hook_additional_context");
          return;
        }
        const kinds = isStrArray(a.hookKinds) ? a.hookKinds : [];
        a.content.forEach((text, i) => {
          if (!text) return;
          ctx.additional.push({
            event: a.hookEvent,
            record: "hook_additional_context",
            command: null,
            text,
            // hookKinds は本文と数が同じときだけ添字で対応させる
            hookKind: kinds.length === a.content.length ? kinds[i] : void 0
          });
        });
        return;
      }
      case "skill_listing": {
        if (!isStrArray(a.names)) {
          this.malformed("skill_listing");
          return;
        }
        for (const n2 of a.names) this.skillsListed.add(n2);
        if (a.isInitial === true)
          this.skillsListedMax = Math.max(
            this.skillsListedMax,
            num(a.skillCount) || a.names.length
          );
        return;
      }
      case "agent_listing_delta": {
        const added = a.addedTypes ?? [];
        const removed = a.removedTypes ?? [];
        const builtIn = a.builtInTypes ?? [];
        if (!isStrArray(added) || !isStrArray(removed) || !isStrArray(builtIn)) {
          this.malformed("agent_listing_delta");
          return;
        }
        if (a.isInitial === true) {
          for (const t of ctx.agentList()) this.agentsListed.add(t);
          ctx.resetAgentList();
        }
        const list = ctx.agentList();
        for (const t of [...added, ...builtIn]) list.add(t);
        for (const t of removed) list.delete(t);
        return;
      }
      case "instructions": {
        const files = a.files;
        if (!Array.isArray(files) || !files.every((f) => isObj(f) && isStr(f.path) && isStr(f.content))) {
          this.malformed("instructions");
          return;
        }
        for (const f of files)
          this.addInstruction(
            scope,
            sessionId,
            at,
            f.path,
            isStr(f.type) ? f.type : "unknown",
            false,
            f.content
          );
        return;
      }
      case "nested_memory": {
        const c = a.content;
        if (!isObj(c) || !isStr(c.path) || !isStr(c.content)) {
          this.malformed("nested_memory");
          return;
        }
        this.addInstruction(
          scope,
          sessionId,
          at,
          c.path,
          isStr(c.type) ? c.type : "unknown",
          c.isRule === true,
          c.content
        );
        return;
      }
    }
  }
  addInstruction(scope, sessionId, at, rawPath, kind, isRule, content) {
    const p = normalizeInstructionPath(rawPath, this.project);
    const key = `${scope}\0${p}`;
    const size = measure(content);
    let row = this.instructions.get(key);
    if (!row) {
      row = {
        scope,
        path: p,
        kind,
        isRule,
        sessions: /* @__PURE__ */ new Set(),
        chars: size.chars,
        bytes: size.bytes,
        at
      };
      this.instructions.set(key, row);
    } else if (!(at < row.at)) {
      Object.assign(row, { kind, isRule, at, ...size });
    }
    if (sessionId) row.sessions.add(sessionId);
  }
  addAssistant(rec, scope, sessionId, at) {
    const m = rec.message;
    if (!isObj(m)) return;
    if (Array.isArray(m.content))
      for (const part of m.content) {
        if (!isObj(part) || part.type !== "tool_use") continue;
        if (!isStr(part.name) || !isObj(part.input)) {
          this.malformed("tool_use");
          continue;
        }
        if (part.name === "Skill" && isStr(part.input.skill))
          this.bump(this.skillsInvoked, `${scope}\0${part.input.skill}`);
        if (part.name === "Agent" || part.name === "Task") {
          const type = isStr(part.input.subagent_type) ? part.input.subagent_type : "general-purpose";
          this.bump(this.agentsInvoked, `${scope}\0tool_use\0${type}`);
        }
        const mcp = mcpServerOf(part.name, this.skillContext.pluginNames);
        if (mcp)
          this.bump(
            this.mcpTools,
            `${scope}\0${mcp.plugin ?? ""}\0${mcp.server}`
          );
      }
    if (!("usage" in m)) return;
    const usage = m.usage;
    if (!isStr(m.id) || !isObj(usage)) {
      this.malformed("assistant");
      return;
    }
    if (m.model === "<synthetic>" || this.messageIds.has(m.id)) return;
    this.messageIds.add(m.id);
    const key = sessionId ?? "unknown";
    let t = this.tokens.get(key);
    if (!t) {
      t = {
        start: at,
        main: zeroTokens(),
        subagent: zeroTokens(),
        advisor: zeroTokens()
      };
      this.tokens.set(key, t);
    }
    if (!Number.isNaN(at) && (Number.isNaN(t.start) || at < t.start))
      t.start = at;
    addTokens(t[scope], usage);
    if (Array.isArray(usage.iterations)) {
      for (const it of usage.iterations)
        if (isObj(it) && it.type === "advisor_message") addTokens(t.advisor, it);
    }
  }
  // スラッシュ起動の名前を集める。組み込みコマンドとの区別は一覧が揃った後に行う。
  addUser(rec, scope) {
    const m = rec.message;
    if (!isObj(m) || !isStr(m.content)) return;
    for (const match of m.content.matchAll(
      /<command-name>\/?([^<\s]+)<\/command-name>/g
    ))
      this.slashCommands.push({ scope, name: match[1] });
  }
  countWorkflowAgent(file) {
    let type = "unknown";
    try {
      const meta = JSON.parse(
        readFileSync2(file.replace(/\.jsonl$/, ".meta.json"), "utf8")
      );
      if (isObj(meta) && isStr(meta.agentType)) type = meta.agentType;
    } catch {
    }
    this.bump(this.agentsInvoked, `main\0workflow\0${type}`);
  }
  addInjection(inj, scope) {
    let source = inj.command !== null ? this.sources.byCommand(inj.event, inj.command) : this.sources.byContent(inj.text, inj.hookKind);
    if (source.attribution === "ambiguous") {
      const narrowed = this.sources.byContent(
        inj.text,
        void 0,
        source.candidates
      );
      if (narrowed.attribution === "inferred") source = narrowed;
    }
    const hash = digest(inj.text);
    const unresolved = inj.record === "hook_additional_context" && (source.attribution === "unknown" || source.attribution === "ambiguous");
    const excerpt = unresolved ? excerptOf(inj.text) : null;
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
    ].join("\0");
    let g = this.hooks.get(key);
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
        hashes: /* @__PURE__ */ new Set(),
        labeled: inj.command !== null && isCommandLabel(inj.command)
      };
      this.hooks.set(key, g);
    }
    const size = measure(inj.text);
    g.recorded++;
    g.chars += size.chars;
    g.bytes += size.bytes;
    if (size.chars > OVERSIZED) g.oversized++;
    g.hashes.add(hash);
    if (this.captured) {
      const texts = this.captured.get(key) ?? /* @__PURE__ */ new Map();
      texts.set(hash, inj.text);
      this.captured.set(key, texts);
    }
  }
  // 衝突の検出のため、hook の行ごとに異なる本文を残す。集計だけのときは残さない。
  captured = null;
  captureTexts() {
    this.captured = /* @__PURE__ */ new Map();
  }
  // captureTexts の後に読んだ記録の、hook の行と、その行の異なる本文。
  capturedInjections() {
    return [...this.hooks.entries()].map(([key, g]) => ({
      ...toHookRow(g),
      texts: [...this.captured?.get(key)?.values() ?? []]
    }));
  }
  bump(map, key) {
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  result() {
    const { pluginNames, origins } = this.skillContext;
    for (const { scope, name } of this.slashCommands)
      if (this.skillsListed.has(name) || origins.has(name) || name.includes(":") && pluginNames.has(name.split(":")[0]))
        this.bump(this.skillsInvoked, `${scope}\0${name}`);
    this.slashCommands = [];
    const invokedNames = new Set(
      [...this.skillsInvoked.keys()].map((k) => k.split("\0")[1])
    );
    const hooks = [...this.hooks.values()].map(toHookRow).sort((a, b) => b.chars - a.chars);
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
        invoked: [...this.skillsInvoked].map(([k, count]) => {
          const [scope, name] = k.split("\0");
          return { scope, name, count };
        }).sort((a, b) => b.count - a.count),
        neverInvoked: [...this.skillsListed].filter((n2) => !invokedNames.has(n2)).sort(),
        origins: Object.fromEntries([...origins].sort())
      },
      mcpTools: [...this.mcpTools].map(([k, count]) => {
        const [scope, plugin, server] = k.split("\0");
        return { scope, plugin: plugin || null, server, count };
      }).sort((a, b) => b.count - a.count),
      agents: {
        listed: [...this.agentsListed].sort(),
        invoked: [...this.agentsInvoked].map(([k, count]) => {
          const [scope, via, type] = k.split("\0");
          return { scope, via, type, count };
        }).sort((a, b) => b.count - a.count)
      },
      instructions: [...this.instructions.values()].map(({ sessions, at: _at, ...r }) => ({
        ...r,
        sessions: sessions.size
      })).sort((a, b) => b.bytes - a.bytes),
      tokens: [...this.tokens].map(([sessionId, t]) => ({
        sessionId,
        start: Number.isNaN(t.start) ? null : new Date(t.start).toISOString(),
        main: t.main,
        subagent: t.subagent,
        advisor: t.advisor
      })).sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""))
    };
  }
};
function toHookRow({ hashes, labeled, ...g }) {
  return {
    ...g,
    distinctContents: labeled ? null : hashes.size,
    sameEveryTime: labeled ? null : g.recorded >= 2 && hashes.size === 1
  };
}
function addTokens(t, u) {
  t.input += num(u.input_tokens);
  t.output += num(u.output_tokens);
  t.cacheCreation += num(u.cache_creation_input_tokens);
  t.cacheRead += num(u.cache_read_input_tokens);
}

// src/lib/aggregate.ts
var ArgError = class extends Error {
};
var DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
function localDay(s, name) {
  const m = s.match(DAY);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  if (!d || d.getMonth() !== Number(m?.[2]) - 1 || d.getDate() !== Number(m?.[3]))
    throw new ArgError(`${name} \u306F YYYY-MM-DD \u3067\u6307\u5B9A\u3059\u308B: ${s}`);
  return d;
}
function skillOrigins(config, root) {
  const origins = /* @__PURE__ */ new Map();
  const dirs = [
    ["user", path3.join(config, "skills")],
    ["project", path3.join(root, ".claude", "skills")]
  ];
  for (const [origin, dir] of dirs) {
    if (!existsSync3(dir)) continue;
    for (const name of readdirSync3(dir))
      if (existsSync3(path3.join(dir, name, "SKILL.md")))
        origins.set(name, origin);
  }
  return origins;
}
var addDays = (d, n2) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n2);
function parseRange(values, now = /* @__PURE__ */ new Date()) {
  if (values.days !== void 0 && values.since !== void 0)
    throw new ArgError("--days \u3068 --since \u306F\u540C\u6642\u306B\u6307\u5B9A\u3067\u304D\u306A\u3044");
  const untilDay = values.until ? localDay(values.until, "--until") : new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let sinceDay;
  if (values.since) {
    sinceDay = localDay(values.since, "--since");
  } else {
    const days = values.days === void 0 ? 30 : Number(values.days);
    if (!Number.isInteger(days) || days < 1)
      throw new ArgError(`--days \u306F 1 \u4EE5\u4E0A\u306E\u6574\u6570\u3067\u6307\u5B9A\u3059\u308B: ${values.days}`);
    sinceDay = addDays(untilDay, -(days - 1));
  }
  if (!Number.isFinite(sinceDay.getTime()))
    throw new ArgError(`--days \u304C\u5927\u304D\u3059\u304E\u308B: ${values.days}`);
  if (sinceDay > untilDay)
    throw new ArgError("--since \u304C --until \u3088\u308A\u5F8C\u306B\u306A\u3063\u3066\u3044\u308B");
  return {
    since: sinceDay.getTime(),
    until: addDays(untilDay, 1).getTime() - 1
  };
}
async function aggregate(argv, env = process.env, now = /* @__PURE__ */ new Date()) {
  let values;
  let range;
  try {
    values = parseArgs({
      args: argv,
      options: {
        days: { type: "string" },
        since: { type: "string" },
        until: { type: "string" },
        project: { type: "string" }
      },
      strict: true
    }).values;
    range = parseRange(values, now);
    if (values.project !== void 0 && !existsSync3(values.project))
      throw new ArgError(`--project \u306E\u30D1\u30B9\u304C\u7121\u3044: ${values.project}`);
  } catch (e) {
    return {
      code: 1,
      output: {
        ok: false,
        error: "invalid-args",
        message: e instanceof Error ? e.message : String(e)
      }
    };
  }
  const project = resolveProject(values.project ?? process.cwd());
  const config = configDir(env);
  const { sources, settings } = HookSources.load(config, project.root);
  const { dirs, sessions } = await findSessions(project, config);
  const summary = new Summary(project, range, sources, {
    pluginNames: new Set(settings.plugins.map((p) => p.name)),
    origins: skillOrigins(config, project.root)
  });
  const stale = (f) => statSync3(f).mtimeMs < range.since;
  for (const s of sessions) {
    if (stale(s.sessionFile)) await summary.noteOldest(s.sessionFile);
    else await summary.addFile(s.sessionFile, "main");
    for (const f of s.subagentFiles)
      if (stale(f)) await summary.noteOldest(f);
      else
        await summary.addFile(
          f,
          "subagent",
          f.includes("/subagents/workflows/")
        );
  }
  const warnings = [];
  if (env.CLAUDE_CODE_PROJECT_DIR_NAME)
    warnings.push(
      "CLAUDE_CODE_PROJECT_DIR_NAME \u304C\u8A2D\u5B9A\u3055\u308C\u3066\u3044\u308B\u3002\u8A18\u9332\u306E\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u540D\u304C\u5909\u308F\u308B\u306E\u3067\u3001\u96C6\u8A08\u304B\u3089\u6F0F\u308C\u308B\u8A18\u9332\u304C\u3042\u308B"
    );
  if (sessions.length === 0)
    warnings.push("\u3053\u306E\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8\u306E\u8A18\u9332\u304C\u898B\u3064\u304B\u3089\u306A\u3044");
  const oldest = summary.oldestRecord;
  return {
    code: 0,
    output: {
      ok: true,
      range: {
        since: new Date(range.since).toISOString(),
        until: new Date(range.until).toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
      },
      project: { root: project.root, recordDirs: dirs },
      plugins: settings.plugins,
      retention: {
        cleanupPeriodDays: settings.cleanupPeriodDays,
        oldestRecord: oldest === null ? null : new Date(oldest).toISOString(),
        rangeStartsBeforeOldest: oldest === null || range.since < oldest
      },
      warnings,
      ...summary.result()
    }
  };
}
var isEntry = (moduleUrl) => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
};

// src/lib/render.ts
var n = (v) => v.toLocaleString("en-US");
var cell = (s) => s.replaceAll("|", "\\|").replaceAll("\n", " ").replaceAll("`", "'");
var code = (s) => `\`${cell(s)}\``;
var MAX_ROWS = 30;
var table = (head, rows) => {
  const shown = rows.slice(0, MAX_ROWS);
  const lines = [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...shown.map((r) => `| ${r.join(" | ")} |`)
  ].join("\n");
  const rest = rows.length - shown.length;
  return rest > 0 ? `${lines}

\u307B\u304B ${n(rest)}\u4EF6\u306F\u7701\u3044\u305F\u3002\u96C6\u8A08\u306E JSON(\`scripts/aggregate.mjs\`)\u3067\u78BA\u304B\u3081\u3089\u308C\u308B\u3002` : lines;
};
var HINT_MAX = 80;
var clip = (s) => [...s].length > HINT_MAX ? `${[...s].slice(0, HINT_MAX).join("")}\u2026` : s;
var day = (iso, timezone) => new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(new Date(iso));
function sourceLabel(h) {
  const s = h.source;
  switch (s.attribution) {
    case "exact":
      return s.kind === "settings" ? `\u8A2D\u5B9A ${code(s.name ?? "")}` : cell(s.name ?? "");
    case "inferred":
      return `${cell(s.name ?? "")}(\u63A8\u5B9A)`;
    case "ambiguous":
      return `\u5019\u88DC: ${cell(s.candidates.join(", "))}`;
    default: {
      const hint = h.command ?? h.excerpt;
      return hint ? `\u4E0D\u660E ${code(clip(hint))}` : "\u4E0D\u660E";
    }
  }
}
var HOOK_HEAD = [
  "\u51FA\u3069\u3053\u308D",
  "\u30A4\u30D9\u30F3\u30C8",
  "\u56DE\u6570",
  "\u6587\u5B57\u6570",
  "1\u56DE\u3042\u305F\u308A",
  "\u672C\u6587\u306E\u7A2E\u985E"
];
function hookTable(rows) {
  if (!rows.length) return "\u8A18\u9332\u3055\u308C\u3066\u3044\u306A\u3044\u3002";
  return table(
    HOOK_HEAD,
    rows.map((h) => [
      sourceLabel(h),
      cell(h.event),
      n(h.recorded),
      n(h.chars),
      n(Math.round(h.chars / h.recorded)),
      h.distinctContents === null ? "-" : n(h.distinctContents)
    ])
  );
}
var UNKNOWN_NOTE = "\u51FA\u3069\u3053\u308D\u304C\u300C\u4E0D\u660E\u300D\u306E\u884C\u306F\u3001\u30AD\u30E3\u30C3\u30B7\u30E5\u304B\u3089\u3082\u6D88\u3048\u305F\u30D7\u30E9\u30B0\u30A4\u30F3\u306E hook \u304B\u3001Claude Code 2.1.319 \u306E\u8A18\u9332(\u30B3\u30DE\u30F3\u30C9\u306E\u4EE3\u308F\u308A\u306B\u756A\u53F7\u304C\u6B8B\u308B)\u3067\u3042\u308B\u3002";
var EVERY_TURN = /* @__PURE__ */ new Set(["UserPromptSubmit", "Stop"]);
var TOOL_EVENTS = /* @__PURE__ */ new Set([
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PostToolBatch"
]);
var repeatsSameText = (h) => h.distinctContents !== null && h.recorded >= 2 && h.distinctContents * 2 <= h.recorded;
var prefixOf = (name) => name.includes(":") ? name.split(":")[0] : null;
var SCOPE_LABEL = {
  user: "\u30E6\u30FC\u30B6\u30FC",
  project: "\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8(\u5171\u6709)",
  local: "\u624B\u5143"
};
var PLUGIN_METHOD = '\u7121\u52B9\u306B\u3059\u308B\u306B\u306F `/plugin` \u3092\u4F7F\u3046\u304B\u3001`claude plugin disable <\u30D7\u30E9\u30B0\u30A4\u30F3>` \u3092\u5B9F\u884C\u3059\u308B\u3002\u6709\u52B9\u306B\u3057\u3066\u3044\u308B\u8A2D\u5B9A\u304C\u300C\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8(\u5171\u6709)\u300D\u306E\u3082\u306E\u3092\u624B\u5143\u3060\u3051\u3067\u5916\u3059\u306A\u3089\u3001`.claude/settings.local.json` \u306E `enabledPlugins` \u3067 `"<\u30D7\u30E9\u30B0\u30A4\u30F3>": false` \u306B\u3059\u308B\u3002';
var SKILL_METHOD = '\u7121\u52B9\u306B\u3059\u308B\u306B\u306F\u3001\u7F6E\u304D\u5834\u6240\u306B\u5408\u3046 settings \u30D5\u30A1\u30A4\u30EB\u306E `skillOverrides` \u3067\u30B9\u30AD\u30EB\u540D\u306B `"off"` \u3092\u6307\u5B9A\u3059\u308B\u3002\u30E6\u30FC\u30B6\u30FC\u306E\u30B9\u30AD\u30EB\u306F `~/.claude/settings.json`\u3001\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8\u306E\u30B9\u30AD\u30EB\u306F `.claude/settings.json`(\u5171\u6709)\u304B `.claude/settings.local.json`(\u624B\u5143\u3060\u3051)\u306B\u66F8\u304F\u3002`/\u540D\u524D` \u3067\u306E\u8D77\u52D5\u3092\u6B8B\u3059\u306A\u3089 `"user-invocable-only"`\u3001\u8AAC\u660E\u3060\u3051\u3092\u5916\u3059\u306A\u3089 `"name-only"` \u306B\u3059\u308B\u3002';
var HOOK_METHOD = "\u30D7\u30E9\u30B0\u30A4\u30F3\u306E hook \u3060\u3051\u3092\u6B62\u3081\u308B\u8A2D\u5B9A\u306F\u7121\u3044\u306E\u3067\u3001\u6B62\u3081\u308B\u306B\u306F\u30D7\u30E9\u30B0\u30A4\u30F3\u3054\u3068\u7121\u52B9\u306B\u3059\u308B\u3002settings \u30D5\u30A1\u30A4\u30EB\u306E hook \u306F\u3001\u305D\u306E\u30D5\u30A1\u30A4\u30EB\u306E `hooks` \u304B\u3089\u5916\u3059\u3002";
function hookStop(h) {
  if (h.source.kind === "settings")
    return `${code(h.source.name ?? "")} \u304B\u3089\u5916\u3059`;
  if (h.source.kind === "plugin") return "\u30D7\u30E9\u30B0\u30A4\u30F3\u3092\u7121\u52B9\u306B\u3059\u308B";
  return "-";
}
function renderReport(r) {
  const out = ["# raziel \u5229\u7528\u5B9F\u7E3E\u306E\u5831\u544A"];
  const tz = r.range.timezone;
  const spanDays = Math.round(
    (Date.parse(r.range.until) - Date.parse(r.range.since)) / 864e5
  );
  const scope = [
    `- \u671F\u9593: ${day(r.range.since, tz)} \u301C ${day(r.range.until, tz)}(${tz}\u3001${spanDays}\u65E5)`,
    `- \u30BB\u30C3\u30B7\u30E7\u30F3: ${n(r.sessions.count)}\u4EF6(\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8\u306E\u8A18\u9332 ${n(r.sessions.subagentFiles)}\u4EF6)`
  ];
  const malformed = Object.entries(r.skipped.malformedRecords);
  const unknown = Object.entries(r.skipped.unknownTypes);
  const skippedParts = [
    r.skipped.unparseableLines ? `JSON \u3068\u3057\u3066\u8AAD\u3081\u306A\u3044\u884C ${n(r.skipped.unparseableLines)}\u4EF6` : "",
    ...malformed.map(([k, v]) => `\u5F62\u306E\u5408\u308F\u306A\u3044 ${k} ${n(v)}\u4EF6`),
    ...unknown.map(([k, v]) => `\u77E5\u3089\u306A\u3044\u7A2E\u985E ${k} ${n(v)}\u4EF6`)
  ].filter(Boolean);
  scope.push(
    `- \u8AAD\u307F\u98DB\u3070\u3057\u305F\u8A18\u9332: ${skippedParts.length ? skippedParts.join("\u3001") : "\u306A\u3057"}`
  );
  if (r.retention.rangeStartsBeforeOldest && r.retention.oldestRecord)
    scope.push(
      `- \u671F\u9593\u306E\u59CB\u307E\u308A\u304C\u6700\u53E4\u306E\u8A18\u9332(${day(r.retention.oldestRecord, tz)})\u3088\u308A\u524D\u3067\u3042\u308B\u3002\u4FDD\u6301\u671F\u9593(${r.retention.cleanupPeriodDays}\u65E5)\u3092\u904E\u304E\u3066\u6D88\u3048\u305F\u8A18\u9332\u304B\u3001\u305D\u306E\u9803\u306B\u30BB\u30C3\u30B7\u30E7\u30F3\u304C\u7121\u304B\u3063\u305F\u3002`
    );
  for (const w of r.warnings) scope.push(`- \u8B66\u544A: ${w}`);
  out.push("## \u96C6\u8A08\u306E\u7BC4\u56F2", scope.join("\n"));
  if (r.sessions.count === 0) return `${out.join("\n\n")}
`;
  const main = r.hooks.filter((h) => h.scope === "main");
  const sub = r.hooks.filter((h) => h.scope === "subagent");
  const instr = r.instructions.filter((i) => i.scope === "main");
  out.push(
    "## \u6BCE\u30BB\u30C3\u30B7\u30E7\u30F3\u8AAD\u307F\u8FBC\u307E\u308C\u308B\u3082\u306E",
    "### \u6307\u793A\u66F8",
    instr.length ? table(
      ["\u30D1\u30B9", "\u7A2E\u985E", "\u6587\u5B57\u6570", "\u8AAD\u307F\u8FBC\u307E\u308C\u305F\u30BB\u30C3\u30B7\u30E7\u30F3"],
      instr.map((i) => [
        code(i.path),
        i.isRule ? `${i.kind}(paths \u4ED8\u304D\u306E rules)` : i.kind,
        n(i.chars),
        n(i.sessions)
      ])
    ) : "\u8A18\u9332\u3055\u308C\u3066\u3044\u306A\u3044\u3002",
    "### SessionStart \u306E hook \u306E\u6CE8\u5165",
    hookTable(main.filter((h) => h.event === "SessionStart")),
    "### \u30B9\u30AD\u30EB\u306E\u4E00\u89A7",
    `1\u3064\u306E\u30BB\u30C3\u30B7\u30E7\u30F3\u306E\u4E00\u89A7\u306F\u6700\u5927 ${n(r.skills.listedMax)}\u4EF6\u3002\u671F\u9593\u4E2D\u306B\u4E00\u89A7\u306B\u8F09\u3063\u305F\u540D\u524D\u306F ${n(r.skills.listed.length)}\u4EF6\u3002`
  );
  const others = main.filter(
    (h) => h.event !== "SessionStart" && !EVERY_TURN.has(h.event) && !TOOL_EVENTS.has(h.event)
  );
  out.push(
    "## \u6BCE\u30BF\u30FC\u30F3\u6CE8\u5165\u3055\u308C\u308B\u3082\u306E",
    hookTable(main.filter((h) => EVERY_TURN.has(h.event))),
    "## \u30C4\u30FC\u30EB\u306E\u5B9F\u884C\u3054\u3068\u306B\u6CE8\u5165\u3055\u308C\u308B\u3082\u306E",
    hookTable(main.filter((h) => TOOL_EVENTS.has(h.event))),
    ...others.length ? ["## \u305D\u306E\u4ED6\u306E\u30A4\u30D9\u30F3\u30C8\u3067\u6CE8\u5165\u3055\u308C\u308B\u3082\u306E", hookTable(others)] : [],
    "## \u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8\u3067\u6CE8\u5165\u3055\u308C\u308B\u3082\u306E",
    hookTable(sub),
    `\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8\u306E\u8A18\u9332\u3067\u8AAD\u307F\u8FBC\u307E\u308C\u305F\u6307\u793A\u66F8\u306F ${n(r.instructions.filter((i) => i.scope === "subagent").length)}\u4EF6\u3002`
  );
  if (r.hooks.some((h) => h.source.attribution === "unknown"))
    out.push(UNKNOWN_NOTE);
  const invokedNames = new Set(r.skills.invoked.map((s) => s.name));
  const plugins = new Set(r.plugins.map((p) => p.name));
  const groupOf = (name) => {
    const p = prefixOf(name);
    if (p) return plugins.has(p) ? p : `${p}(\u5C0E\u5165\u6E08\u307F\u306E\u30D7\u30E9\u30B0\u30A4\u30F3\u306B\u7121\u3044)`;
    const origin = r.skills.origins[name];
    if (origin)
      return origin === "user" ? "\u30E6\u30FC\u30B6\u30FC\u306E\u30B9\u30AD\u30EB" : "\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8\u306E\u30B9\u30AD\u30EB";
    return "\u540C\u68B1\u304B\u540C\u671F\u306E\u30B9\u30AD\u30EB";
  };
  const groups = /* @__PURE__ */ new Map();
  for (const name of r.skills.listed) {
    const g = groups.get(groupOf(name)) ?? { listed: 0, unused: 0 };
    g.listed++;
    if (!invokedNames.has(name)) g.unused++;
    groups.set(groupOf(name), g);
  }
  out.push(
    "## \u4F7F\u308F\u308C\u305F\u5B9F\u7E3E",
    "### \u30B9\u30AD\u30EB",
    r.skills.invoked.length ? table(
      ["\u30B9\u30AD\u30EB", "\u8A18\u9332", "\u8D77\u52D5\u306E\u56DE\u6570"],
      r.skills.invoked.map((s) => [
        code(s.name),
        s.scope === "main" ? "\u4E3B\u8981" : "\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8",
        n(s.count)
      ])
    ) : "\u8D77\u52D5\u3055\u308C\u305F\u30B9\u30AD\u30EB\u306F\u7121\u3044\u3002",
    "\u4E00\u89A7\u306B\u8F09\u3063\u305F\u30B9\u30AD\u30EB\u3092\u51FA\u3069\u3053\u308D\u3054\u3068\u306B\u6570\u3048\u308B\u3068\u3001\u6B21\u306E\u3068\u304A\u308A\u3002\u30D7\u30E9\u30B0\u30A4\u30F3\u306E\u30B9\u30AD\u30EB\u306F1\u3064\u305A\u3064\u7121\u52B9\u306B\u3067\u304D\u306A\u3044\u306E\u3067\u3001\u8D77\u52D5\u3055\u308C\u306A\u304B\u3063\u305F\u6570\u306F\u53C2\u8003\u3068\u3057\u3066\u793A\u3059\u3002",
    groups.size ? table(
      ["\u51FA\u3069\u3053\u308D", "\u4E00\u89A7\u306B\u8F09\u3063\u305F", "\u8D77\u52D5\u3055\u308C\u306A\u304B\u3063\u305F"],
      [...groups].sort((a, b) => b[1].listed - a[1].listed).map(([g, v]) => [cell(g), n(v.listed), n(v.unused)])
    ) : "\u30B9\u30AD\u30EB\u306E\u4E00\u89A7\u306F\u8A18\u9332\u3055\u308C\u3066\u3044\u306A\u3044\u3002",
    "### \u30A8\u30FC\u30B8\u30A7\u30F3\u30C8",
    `\u671F\u9593\u4E2D\u306B\u4E00\u89A7\u306B\u8F09\u3063\u305F\u7A2E\u985E\u306F ${n(r.agents.listed.length)}\u4EF6\u3002`,
    r.agents.invoked.length ? table(
      ["\u7A2E\u985E", "\u8A18\u9332", "\u7D4C\u8DEF", "\u8D77\u52D5\u306E\u56DE\u6570"],
      r.agents.invoked.map((a) => [
        code(a.type),
        a.scope === "main" ? "\u4E3B\u8981" : "\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8",
        a.via === "workflow" ? "Workflow" : "Agent \u30C4\u30FC\u30EB",
        n(a.count)
      ])
    ) : "\u8D77\u52D5\u3055\u308C\u305F\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8\u306F\u7121\u3044\u3002",
    "### MCP \u306E\u30C4\u30FC\u30EB",
    r.mcpTools.length ? table(
      ["\u30B5\u30FC\u30D0\u30FC", "\u30D7\u30E9\u30B0\u30A4\u30F3", "\u8A18\u9332", "\u4F7F\u7528\u306E\u56DE\u6570"],
      r.mcpTools.map((m) => [
        code(m.server),
        cell(m.plugin ?? "-"),
        m.scope === "main" ? "\u4E3B\u8981" : "\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8",
        n(m.count)
      ])
    ) : "\u4F7F\u308F\u308C\u305F MCP \u306E\u30C4\u30FC\u30EB\u306F\u7121\u3044\u3002"
  );
  const used = (p) => r.skills.invoked.some((s) => prefixOf(s.name) === p) || r.agents.invoked.some((a) => prefixOf(a.type) === p) || r.mcpTools.some((m) => m.plugin === p);
  const hookCharsOf = (p) => r.hooks.filter((h) => h.source.kind === "plugin" && h.source.name === p).reduce((sum, h) => sum + h.chars, 0);
  const pluginRows = r.plugins.map((p) => ({
    p,
    skills: r.skills.listed.filter((s) => prefixOf(s) === p.name).length,
    hookChars: hookCharsOf(p.name)
  })).filter((x) => !used(x.p.name) && (x.skills > 0 || x.hookChars > 0)).sort((a, b) => b.hookChars - a.hookChars || b.skills - a.skills);
  const skillRows = Object.entries(r.skills.origins).filter(
    ([name]) => r.skills.listed.includes(name) && !invokedNames.has(name)
  );
  const hookRows = r.hooks.filter(repeatsSameText);
  const cautions = [
    "\u4F7F\u308F\u308C\u306A\u304B\u3063\u305F\u306E\u306F\u3001\u671F\u9593\u4E2D\u306B\u4F7F\u3046\u6A5F\u4F1A\u304C\u7121\u304B\u3063\u305F\u3060\u3051\u306E\u3053\u3068\u3082\u3042\u308B\u3002\u5019\u88DC\u306F\u5916\u3059\u304B\u3092\u691C\u8A0E\u3059\u308B\u6750\u6599\u3067\u3001\u4E0D\u8981\u3068\u5224\u65AD\u3057\u305F\u3082\u306E\u3067\u306F\u306A\u3044\u3002\u8A2D\u5B9A\u306F\u5909\u3048\u3066\u3044\u306A\u3044\u3002"
  ];
  if (spanDays < 14)
    cautions.push(
      `\u671F\u9593\u304C${spanDays}\u65E5\u3068\u77ED\u3044\u306E\u3067\u3001\u3075\u3060\u3093\u4F7F\u3046\u3082\u306E\u3082\u5019\u88DC\u306B\u6319\u304C\u308A\u3084\u3059\u3044\u3002`
    );
  out.push(
    "## \u7121\u52B9\u306B\u3059\u308B\u5019\u88DC",
    cautions.join(""),
    "### \u30D7\u30E9\u30B0\u30A4\u30F3",
    "\u671F\u9593\u4E2D\u306B\u3001\u30B9\u30AD\u30EB\u30FB\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8\u30FBMCP \u306E\u30C4\u30FC\u30EB\u306E\u3069\u308C\u3082\u4F7F\u308F\u308C\u306A\u304B\u3063\u305F\u30D7\u30E9\u30B0\u30A4\u30F3\u3002\u5916\u3059\u3068\u3001\u305D\u306E\u30D7\u30E9\u30B0\u30A4\u30F3\u306E hook \u3082\u6B62\u307E\u308B\u3002",
    ...pluginRows.length ? [
      PLUGIN_METHOD,
      table(
        [
          "\u30D7\u30E9\u30B0\u30A4\u30F3",
          "\u4E00\u89A7\u306B\u8F09\u308B\u30B9\u30AD\u30EB",
          "hook \u306E\u6CE8\u5165\u306E\u6587\u5B57\u6570",
          "\u6709\u52B9\u306B\u3057\u3066\u3044\u308B\u8A2D\u5B9A"
        ],
        pluginRows.map((x) => [
          code(x.p.key),
          n(x.skills),
          n(x.hookChars),
          SCOPE_LABEL[x.p.scope]
        ])
      )
    ] : ["\u8A72\u5F53\u306A\u3057\u3002"],
    "### \u30E6\u30FC\u30B6\u30FC\u3068\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8\u306E\u30B9\u30AD\u30EB",
    ...skillRows.length ? [
      SKILL_METHOD,
      table(
        ["\u30B9\u30AD\u30EB", "\u7F6E\u304D\u5834\u6240"],
        skillRows.map(([name, origin]) => [
          code(name),
          origin === "user" ? "\u30E6\u30FC\u30B6\u30FC" : "\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8"
        ])
      )
    ] : ["\u8A72\u5F53\u306A\u3057\u3002"],
    "### \u540C\u3058\u672C\u6587\u3092\u7E70\u308A\u8FD4\u3057\u6CE8\u5165\u3057\u3066\u3044\u308B hook",
    "\u672C\u6587\u306E\u7A2E\u985E\u304C\u56DE\u6570\u306E\u534A\u5206\u4EE5\u4E0B\u306E hook\u3002\u6BCE\u56DE\u540C\u3058\u6587\u3067\u3082\u898F\u5F8B\u3068\u3057\u3066\u5FC5\u8981\u306A\u3053\u3068\u304C\u3042\u308B\u306E\u3067\u3001\u91CF\u3068\u56DE\u6570\u3092\u793A\u3059\u306B\u3068\u3069\u3081\u308B\u3002",
    ...hookRows.length ? [
      HOOK_METHOD,
      table(
        [
          "\u51FA\u3069\u3053\u308D",
          "\u8A18\u9332",
          "\u30A4\u30D9\u30F3\u30C8",
          "\u56DE\u6570",
          "\u672C\u6587\u306E\u7A2E\u985E",
          "\u6587\u5B57\u6570",
          "\u6B62\u3081\u308B\u65B9\u6CD5"
        ],
        hookRows.map((h) => [
          sourceLabel(h),
          h.scope === "main" ? "\u4E3B\u8981" : "\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8",
          cell(h.event),
          n(h.recorded),
          n(h.distinctContents ?? 0),
          n(h.chars),
          hookStop(h)
        ])
      )
    ] : ["\u8A72\u5F53\u306A\u3057\u3002"]
  );
  return `${out.join("\n\n")}
`;
}

// src/report.ts
async function report(argv, env = process.env, now = /* @__PURE__ */ new Date()) {
  try {
    const { output } = await aggregate(argv, env, now);
    if (!output.ok) return `\u96C6\u8A08\u3067\u304D\u306A\u304B\u3063\u305F: ${output.message}
`;
    return renderReport(output);
  } catch (e) {
    return `\u96C6\u8A08\u3067\u304D\u306A\u304B\u3063\u305F: ${e instanceof Error ? e.message : String(e)}
`;
  }
}
if (isEntry(import.meta.url))
  process.stdout.write(await report(process.argv.slice(2)));
export {
  report
};
