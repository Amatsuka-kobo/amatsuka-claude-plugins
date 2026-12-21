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
      if (!line.trim())
        continue;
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
var KNOWN_TOP_TYPES = new Set([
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
var KNOWN_ATTACHMENT_TYPES = new Set([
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
    return;
  }
};
function defsFromMap(map, owner, current) {
  if (!isObj(map))
    return [];
  const defs = [];
  for (const [event, entries] of Object.entries(map)) {
    if (!Array.isArray(entries))
      continue;
    for (const entry of entries) {
      if (!isObj(entry) || !Array.isArray(entry.hooks))
        continue;
      for (const h of entry.hooks) {
        if (!isObj(h))
          continue;
        const keys = [h.command, h.statusMessage].filter(isStr);
        if (keys.length)
          defs.push({ event, keys, owner, current });
      }
    }
  }
  return defs;
}
var hooksOf = (json) => isObj(json) && ("hooks" in json) ? json.hooks : json;
function pluginDefs(dir, owner, current) {
  const maps = [];
  const files = new Set;
  const defaultFile = path.join(dir, "hooks", "hooks.json");
  if (existsSync(defaultFile))
    files.add(defaultFile);
  const manifest = readJson(path.join(dir, ".claude-plugin", "plugin.json"));
  const declared = isObj(manifest) ? manifest.hooks : undefined;
  if (isObj(declared))
    maps.push(hooksOf(declared));
  for (const p of [declared].flat().filter(isStr))
    files.add(path.resolve(dir, p));
  for (const f of files)
    maps.push(hooksOf(readJson(f)));
  return maps.flatMap((m) => defsFromMap(m, owner, current));
}
function loadSettings(config, root) {
  const files = [
    ["user", path.join(config, "settings.json")],
    ["project", path.join(root, ".claude", "settings.json")],
    ["local", path.join(root, ".claude", "settings.local.json")]
  ];
  const enabled = new Map;
  let cleanupPeriodDays = 30;
  const defs = [];
  for (const [scope, file] of files) {
    const json = readJson(file);
    if (!isObj(json))
      continue;
    if (isObj(json.enabledPlugins))
      for (const [k, v] of Object.entries(json.enabledPlugins))
        enabled.set(k, { on: v === true, file, scope });
    if (typeof json.cleanupPeriodDays === "number")
      cleanupPeriodDays = json.cleanupPeriodDays;
    defs.push(...defsFromMap(json.hooks, { kind: "settings", name: file }, true));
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
  const table = isObj(json) && isObj(json.plugins) ? json.plugins : {};
  const installs = [];
  const defs = [];
  for (const key of enabledPlugins) {
    const entries = (Array.isArray(table[key]) ? table[key] : []).filter(isObj);
    const entry = entries.find((e) => (e.scope === "project" || e.scope === "local") && e.projectPath === root) ?? entries.find((e) => e.scope === "user");
    if (!entry || !isStr(entry.installPath))
      continue;
    const current = entry.installPath;
    const name = key.split("@")[0];
    const parent = path.dirname(current);
    const others = path.basename(parent) === name && existsSync(parent) ? readdirSync(parent).map((d) => path.join(parent, d)).filter((d) => d !== current && statSync(d).isDirectory()) : [];
    const owner = { kind: "plugin", name };
    installs.push({ name, versionDirs: [current, ...others] });
    defs.push(...pluginDefs(current, owner, true));
    for (const d of others)
      defs.push(...pluginDefs(d, owner, false));
  }
  return { installs, defs };
}
var TEXT_EXT = new Set([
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
  if (!existsSync(dir))
    return;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name === ".git")
      continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory())
      readTexts(p, out);
    else if (ent.isFile() && TEXT_EXT.has(path.extname(ent.name)) && statSync(p).size <= MAX_FILE)
      out.push(readFileSync(p, "utf8"));
  }
}
var MIN_FRAGMENT = 6;
function fragmentsOf(text) {
  const first = text.split(`
`).find((l) => l.trim()) ?? "";
  return first.split(/[\s()（）「」『』"'`[\]【】<>、。,:：]+/).filter((s) => [...s].length >= MIN_FRAGMENT).sort((a, b) => [...b].length - [...a].length);
}
var unknownSource = (candidates = []) => ({
  kind: "unknown",
  name: null,
  attribution: "unknown",
  candidates
});

class HookSources {
  defs;
  installs;
  corpus = new Map;
  contentCache = new Map;
  constructor(defs, installs) {
    this.defs = defs;
    this.installs = installs;
  }
  static load(config, root) {
    const settings = loadSettings(config, root);
    const plugins = loadPlugins(config, root, settings.enabledPlugins);
    return {
      sources: new HookSources([...settings.defs, ...plugins.defs], plugins.installs),
      settings
    };
  }
  byCommand(event, command) {
    if (isCommandLabel(command))
      return unknownSource();
    const match = (current) => {
      const owners = new Map;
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
  byContent(text, hookKind, candidates) {
    const key = `${hookKind ?? ""}\x00${candidates?.join(",") ?? ""}\x00${text}`;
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
    let pool = this.installs.filter((p) => !candidates || candidates.includes(p.name));
    let narrowed = false;
    for (const frag of fragmentsOf(text)) {
      const hits = pool.filter((p) => this.texts(p).some((t) => t.includes(frag)));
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
      for (const d of p.versionDirs)
        readTexts(d, t);
      this.corpus.set(p.name, t);
    }
    return t;
  }
}

// src/lib/locate.ts
import { execFileSync } from "node:child_process";
import { existsSync as existsSync2, readdirSync as readdirSync2, statSync as statSync2 } from "node:fs";
import { homedir } from "node:os";
import path2 from "node:path";
var configDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || path2.join(homedir(), ".claude");
var encodePath = (p) => p.replace(/[^A-Za-z0-9]/g, "-");
var git = (cwd, args) => {
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const gitPath = (process.env[key] ?? "").split(path2.delimiter).filter((e) => path2.isAbsolute(e)).join(path2.delimiter);
  if (gitPath === "")
    return;
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      env: { ...process.env, [key]: gitPath },
      stdio: ["ignore", "pipe", "ignore"]
    });
  } catch {
    return;
  }
};
function resolveProject(project) {
  const abs = path2.resolve(project);
  const common = git(abs, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir"
  ])?.trim();
  if (!common)
    return { root: abs, worktrees: [] };
  const root = path2.dirname(common);
  const worktrees = (git(abs, ["worktree", "list", "--porcelain"]) ?? "").split(`
`).filter((l) => l.startsWith("worktree ")).map((l) => l.slice("worktree ".length)).filter((p) => p !== root);
  return { root, worktrees };
}
var isInside = (p, base) => p === base || p.startsWith(`${base}/`);
var belongs = (p, project) => [project.root, ...project.worktrees].some((b) => isInside(p, b));
async function sessionBelongs(file, project) {
  for await (const line of readJsonl(file)) {
    if (!line.ok || !isObj(line.value))
      continue;
    const rec = line.value;
    const ws = rec.worktreeSession;
    if (isObj(ws) && isStr(ws.originalCwd) && belongs(ws.originalCwd, project))
      return true;
    if (isStr(rec.cwd))
      return belongs(rec.cwd, project);
  }
  return false;
}
function listSubagentFiles(sessionDir) {
  const base = path2.join(sessionDir, "subagents");
  if (!existsSync2(base))
    return [];
  return readdirSync2(base, { recursive: true }).filter((f) => /(^|\/)agent-[^/]*\.jsonl$/.test(f)).map((f) => path2.join(base, f)).sort();
}
async function findSessions(project, config) {
  const projectsDir = path2.join(config, "projects");
  if (!existsSync2(projectsDir))
    return { dirs: [], sessions: [] };
  const prefix = encodePath(project.root);
  const exact = new Set(project.worktrees.map(encodePath));
  const dirs = readdirSync2(projectsDir).filter((d) => d.startsWith(prefix) || exact.has(d)).map((d) => path2.join(projectsDir, d)).filter((d) => statSync2(d).isDirectory()).sort();
  const sessions = [];
  for (const dir of dirs) {
    for (const name of readdirSync2(dir).sort()) {
      if (!name.endsWith(".jsonl"))
        continue;
      const sessionFile = path2.join(dir, name);
      if (!await sessionBelongs(sessionFile, project))
        continue;
      sessions.push({
        dir,
        sessionFile,
        subagentFiles: listSubagentFiles(path2.join(dir, name.slice(0, -".jsonl".length)))
      });
    }
  }
  return {
    dirs: [...new Set(sessions.map((s) => s.dir))],
    sessions
  };
}
function normalizeInstructionPath(p, project) {
  const wt = p.match(new RegExp(`^${escapeRe(project.root)}/\\.claude/worktrees/[^/]+/(.+)$`));
  if (wt)
    return wt[1];
  for (const base of [...project.worktrees].sort((a, b) => b.length - a.length))
    if (p.startsWith(`${base}/`))
      return p.slice(base.length + 1);
  if (p.startsWith(`${project.root}/`))
    return p.slice(project.root.length + 1);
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
    if (server)
      return { plugin, server };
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
    return;
  }
  if (!isObj(json))
    return;
  const ctx = isObj(json.hookSpecificOutput) ? json.hookSpecificOutput.additionalContext : undefined;
  return isStr(ctx) ? ctx : null;
}
var num = (v) => typeof v === "number" ? v : 0;

class Summary {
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
  hooks = new Map;
  skillsListed = new Set;
  skillsListedMax = 0;
  skillsInvoked = new Map;
  slashCommands = [];
  agentsListed = new Set;
  agentsInvoked = new Map;
  instructions = new Map;
  messageIds = new Set;
  tokens = new Map;
  sessionIds = new Set;
  uuids = new Set;
  subagentFiles = 0;
  mcpTools = new Map;
  constructor(project, range, sources, skillContext = {
    pluginNames: new Set,
    origins: new Map
  }) {
    this.project = project;
    this.range = range;
    this.sources = sources;
    this.skillContext = skillContext;
  }
  malformed(kind) {
    this.skipped.malformedRecords[kind] = (this.skipped.malformedRecords[kind] ?? 0) + 1;
  }
  unknownType(kind) {
    this.skipped.unknownTypes[kind] = (this.skipped.unknownTypes[kind] ?? 0) + 1;
  }
  async noteOldest(file) {
    for await (const line of readJsonl(file)) {
      if (!line.ok || !isObj(line.value) || !isStr(line.value.timestamp))
        continue;
      const at = Date.parse(line.value.timestamp);
      if (Number.isNaN(at))
        continue;
      if (this.oldestRecord === null || at < this.oldestRecord)
        this.oldestRecord = at;
      return;
    }
  }
  async addFile(file, scope, workflow = false) {
    let inRange = false;
    let fileSessionId;
    const injections = [];
    const additional = [];
    const successTexts = new Map;
    let agentList = new Set;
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
        if (this.uuids.has(rec.uuid))
          continue;
        this.uuids.add(rec.uuid);
      }
      const at = isStr(rec.timestamp) ? Date.parse(rec.timestamp) : Number.NaN;
      if (!Number.isNaN(at)) {
        if (this.oldestRecord === null || at < this.oldestRecord)
          this.oldestRecord = at;
        if (at < this.range.since || at > this.range.until)
          continue;
        inRange = true;
      }
      const sessionId = isStr(rec.sessionId) ? rec.sessionId : undefined;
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
            agentList = new Set;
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
    for (const inj of injections)
      this.addInjection(inj, scope);
    for (const t of agentList)
      this.agentsListed.add(t);
    if (!inRange)
      return;
    if (scope === "main") {
      if (fileSessionId)
        this.sessionIds.add(fileSessionId);
    } else {
      this.subagentFiles++;
      if (workflow)
        this.countWorkflowAgent(file);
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
        if (text === undefined && (a.hookEvent === "SessionStart" || a.hookEvent === "UserPromptSubmit"))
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
          if (!text)
            return;
          ctx.additional.push({
            event: a.hookEvent,
            record: "hook_additional_context",
            command: null,
            text,
            hookKind: kinds.length === a.content.length ? kinds[i] : undefined
          });
        });
        return;
      }
      case "skill_listing": {
        if (!isStrArray(a.names)) {
          this.malformed("skill_listing");
          return;
        }
        for (const n of a.names)
          this.skillsListed.add(n);
        if (a.isInitial === true)
          this.skillsListedMax = Math.max(this.skillsListedMax, num(a.skillCount) || a.names.length);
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
          for (const t of ctx.agentList())
            this.agentsListed.add(t);
          ctx.resetAgentList();
        }
        const list = ctx.agentList();
        for (const t of [...added, ...builtIn])
          list.add(t);
        for (const t of removed)
          list.delete(t);
        return;
      }
      case "instructions": {
        const files = a.files;
        if (!Array.isArray(files) || !files.every((f) => isObj(f) && isStr(f.path) && isStr(f.content))) {
          this.malformed("instructions");
          return;
        }
        for (const f of files)
          this.addInstruction(scope, sessionId, at, f.path, isStr(f.type) ? f.type : "unknown", false, f.content);
        return;
      }
      case "nested_memory": {
        const c = a.content;
        if (!isObj(c) || !isStr(c.path) || !isStr(c.content)) {
          this.malformed("nested_memory");
          return;
        }
        this.addInstruction(scope, sessionId, at, c.path, isStr(c.type) ? c.type : "unknown", c.isRule === true, c.content);
        return;
      }
    }
  }
  addInstruction(scope, sessionId, at, rawPath, kind, isRule, content) {
    const p = normalizeInstructionPath(rawPath, this.project);
    const key = `${scope}\x00${p}`;
    const size = measure(content);
    let row = this.instructions.get(key);
    if (!row) {
      row = {
        scope,
        path: p,
        kind,
        isRule,
        sessions: new Set,
        chars: size.chars,
        bytes: size.bytes,
        at
      };
      this.instructions.set(key, row);
    } else if (!(at < row.at)) {
      Object.assign(row, { kind, isRule, at, ...size });
    }
    if (sessionId)
      row.sessions.add(sessionId);
  }
  addAssistant(rec, scope, sessionId, at) {
    const m = rec.message;
    if (!isObj(m))
      return;
    if (Array.isArray(m.content))
      for (const part of m.content) {
        if (!isObj(part) || part.type !== "tool_use")
          continue;
        if (!isStr(part.name) || !isObj(part.input)) {
          this.malformed("tool_use");
          continue;
        }
        if (part.name === "Skill" && isStr(part.input.skill))
          this.bump(this.skillsInvoked, `${scope}\x00${part.input.skill}`);
        if (part.name === "Agent" || part.name === "Task") {
          const type = isStr(part.input.subagent_type) ? part.input.subagent_type : "general-purpose";
          this.bump(this.agentsInvoked, `${scope}\x00tool_use\x00${type}`);
        }
        const mcp = mcpServerOf(part.name, this.skillContext.pluginNames);
        if (mcp)
          this.bump(this.mcpTools, `${scope}\x00${mcp.plugin ?? ""}\x00${mcp.server}`);
      }
    if (!("usage" in m))
      return;
    const usage = m.usage;
    if (!isStr(m.id) || !isObj(usage)) {
      this.malformed("assistant");
      return;
    }
    if (m.model === "<synthetic>" || this.messageIds.has(m.id))
      return;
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
        if (isObj(it) && it.type === "advisor_message")
          addTokens(t.advisor, it);
    }
  }
  addUser(rec, scope) {
    const m = rec.message;
    if (!isObj(m) || !isStr(m.content))
      return;
    for (const match of m.content.matchAll(/<command-name>\/?([^<\s]+)<\/command-name>/g))
      this.slashCommands.push({ scope, name: match[1] });
  }
  countWorkflowAgent(file) {
    let type = "unknown";
    try {
      const meta = JSON.parse(readFileSync2(file.replace(/\.jsonl$/, ".meta.json"), "utf8"));
      if (isObj(meta) && isStr(meta.agentType))
        type = meta.agentType;
    } catch {}
    this.bump(this.agentsInvoked, `main\x00workflow\x00${type}`);
  }
  addInjection(inj, scope) {
    let source = inj.command !== null ? this.sources.byCommand(inj.event, inj.command) : this.sources.byContent(inj.text, inj.hookKind);
    if (source.attribution === "ambiguous") {
      const narrowed = this.sources.byContent(inj.text, undefined, source.candidates);
      if (narrowed.attribution === "inferred")
        source = narrowed;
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
    ].join("\x00");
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
        hashes: new Set,
        labeled: inj.command !== null && isCommandLabel(inj.command)
      };
      this.hooks.set(key, g);
    }
    const size = measure(inj.text);
    g.recorded++;
    g.chars += size.chars;
    g.bytes += size.bytes;
    if (size.chars > OVERSIZED)
      g.oversized++;
    g.hashes.add(hash);
    if (this.captured) {
      const texts = this.captured.get(key) ?? new Map;
      texts.set(hash, inj.text);
      this.captured.set(key, texts);
    }
  }
  captured = null;
  captureTexts() {
    this.captured = new Map;
  }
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
        this.bump(this.skillsInvoked, `${scope}\x00${name}`);
    this.slashCommands = [];
    const invokedNames = new Set([...this.skillsInvoked.keys()].map((k) => k.split("\x00")[1]));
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
          const [scope, name] = k.split("\x00");
          return { scope, name, count };
        }).sort((a, b) => b.count - a.count),
        neverInvoked: [...this.skillsListed].filter((n) => !invokedNames.has(n)).sort(),
        origins: Object.fromEntries([...origins].sort())
      },
      mcpTools: [...this.mcpTools].map(([k, count]) => {
        const [scope, plugin, server] = k.split("\x00");
        return { scope, plugin: plugin || null, server, count };
      }).sort((a, b) => b.count - a.count),
      agents: {
        listed: [...this.agentsListed].sort(),
        invoked: [...this.agentsInvoked].map(([k, count]) => {
          const [scope, via, type] = k.split("\x00");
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
}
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
class ArgError extends Error {
}
var DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
function localDay(s, name) {
  const m = s.match(DAY);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  if (!d || d.getMonth() !== Number(m?.[2]) - 1 || d.getDate() !== Number(m?.[3]))
    throw new ArgError(`${name} は YYYY-MM-DD で指定する: ${s}`);
  return d;
}
function skillOrigins(config, root) {
  const origins = new Map;
  const dirs = [
    ["user", path3.join(config, "skills")],
    ["project", path3.join(root, ".claude", "skills")]
  ];
  for (const [origin, dir] of dirs) {
    if (!existsSync3(dir))
      continue;
    for (const name of readdirSync3(dir))
      if (existsSync3(path3.join(dir, name, "SKILL.md")))
        origins.set(name, origin);
  }
  return origins;
}
var addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
function parseRange(values, now = new Date) {
  if (values.days !== undefined && values.since !== undefined)
    throw new ArgError("--days と --since は同時に指定できない");
  const untilDay = values.until ? localDay(values.until, "--until") : new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let sinceDay;
  if (values.since) {
    sinceDay = localDay(values.since, "--since");
  } else {
    const days = values.days === undefined ? 30 : Number(values.days);
    if (!Number.isInteger(days) || days < 1)
      throw new ArgError(`--days は 1 以上の整数で指定する: ${values.days}`);
    sinceDay = addDays(untilDay, -(days - 1));
  }
  if (!Number.isFinite(sinceDay.getTime()))
    throw new ArgError(`--days が大きすぎる: ${values.days}`);
  if (sinceDay > untilDay)
    throw new ArgError("--since が --until より後になっている");
  return {
    since: sinceDay.getTime(),
    until: addDays(untilDay, 1).getTime() - 1
  };
}
async function aggregate(argv, env = process.env, now = new Date) {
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
    if (values.project !== undefined && !existsSync3(values.project))
      throw new ArgError(`--project のパスが無い: ${values.project}`);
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
    if (stale(s.sessionFile))
      await summary.noteOldest(s.sessionFile);
    else
      await summary.addFile(s.sessionFile, "main");
    for (const f of s.subagentFiles)
      if (stale(f))
        await summary.noteOldest(f);
      else
        await summary.addFile(f, "subagent", f.includes("/subagents/workflows/"));
  }
  const warnings = [];
  if (env.CLAUDE_CODE_PROJECT_DIR_NAME)
    warnings.push("CLAUDE_CODE_PROJECT_DIR_NAME が設定されている。記録のディレクトリ名が変わるので、集計から漏れる記録がある");
  if (sessions.length === 0)
    warnings.push("このプロジェクトの記録が見つからない");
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
var cell = (s) => s.replaceAll("|", "\\|").replaceAll(`
`, " ").replaceAll("`", "'");
var code = (s) => `\`${cell(s)}\``;
var MAX_ROWS = 30;
var table = (head, rows) => {
  const shown = rows.slice(0, MAX_ROWS);
  const lines = [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...shown.map((r) => `| ${r.join(" | ")} |`)
  ].join(`
`);
  const rest = rows.length - shown.length;
  return rest > 0 ? `${lines}

ほか ${n(rest)}件は省いた。集計の JSON(\`scripts/aggregate.mjs\`)で確かめられる。` : lines;
};
var HINT_MAX = 80;
var clip = (s) => [...s].length > HINT_MAX ? `${[...s].slice(0, HINT_MAX).join("")}…` : s;
var day = (iso, timezone) => new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(new Date(iso));
function sourceLabel(h) {
  const s = h.source;
  switch (s.attribution) {
    case "exact":
      return s.kind === "settings" ? `設定 ${code(s.name ?? "")}` : cell(s.name ?? "");
    case "inferred":
      return `${cell(s.name ?? "")}(推定)`;
    case "ambiguous":
      return `候補: ${cell(s.candidates.join(", "))}`;
    default: {
      const hint = h.command ?? h.excerpt;
      return hint ? `不明 ${code(clip(hint))}` : "不明";
    }
  }
}
var HOOK_HEAD = [
  "出どころ",
  "イベント",
  "回数",
  "文字数",
  "1回あたり",
  "本文の種類"
];
function hookTable(rows) {
  if (!rows.length)
    return "記録されていない。";
  return table(HOOK_HEAD, rows.map((h) => [
    sourceLabel(h),
    cell(h.event),
    n(h.recorded),
    n(h.chars),
    n(Math.round(h.chars / h.recorded)),
    h.distinctContents === null ? "-" : n(h.distinctContents)
  ]));
}
var UNKNOWN_NOTE = "出どころが「不明」の行は、キャッシュからも消えたプラグインの hook か、Claude Code 2.1.319 の記録(コマンドの代わりに番号が残る)である。";
var EVERY_TURN = new Set(["UserPromptSubmit", "Stop"]);
var TOOL_EVENTS = new Set([
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PostToolBatch"
]);
var repeatsSameText = (h) => h.distinctContents !== null && h.recorded >= 2 && h.distinctContents * 2 <= h.recorded;
var prefixOf = (name) => name.includes(":") ? name.split(":")[0] : null;
var SCOPE_LABEL = {
  user: "ユーザー",
  project: "プロジェクト(共有)",
  local: "手元"
};
var PLUGIN_METHOD = '無効にするには `/plugin` を使うか、`claude plugin disable <プラグイン>` を実行する。有効にしている設定が「プロジェクト(共有)」のものを手元だけで外すなら、`.claude/settings.local.json` の `enabledPlugins` で `"<プラグイン>": false` にする。';
var SKILL_METHOD = '無効にするには、置き場所に合う settings ファイルの `skillOverrides` でスキル名に `"off"` を指定する。ユーザーのスキルは `~/.claude/settings.json`、プロジェクトのスキルは `.claude/settings.json`(共有)か `.claude/settings.local.json`(手元だけ)に書く。`/名前` での起動を残すなら `"user-invocable-only"`、説明だけを外すなら `"name-only"` にする。';
var HOOK_METHOD = "プラグインの hook だけを止める設定は無いので、止めるにはプラグインごと無効にする。settings ファイルの hook は、そのファイルの `hooks` から外す。";
function hookStop(h) {
  if (h.source.kind === "settings")
    return `${code(h.source.name ?? "")} から外す`;
  if (h.source.kind === "plugin")
    return "プラグインを無効にする";
  return "-";
}
function renderReport(r) {
  const out = ["# raziel 利用実績の報告"];
  const tz = r.range.timezone;
  const spanDays = Math.round((Date.parse(r.range.until) - Date.parse(r.range.since)) / 86400000);
  const scope = [
    `- 期間: ${day(r.range.since, tz)} 〜 ${day(r.range.until, tz)}(${tz}、${spanDays}日)`,
    `- セッション: ${n(r.sessions.count)}件(サブエージェントの記録 ${n(r.sessions.subagentFiles)}件)`
  ];
  const malformed = Object.entries(r.skipped.malformedRecords);
  const unknown = Object.entries(r.skipped.unknownTypes);
  const skippedParts = [
    r.skipped.unparseableLines ? `JSON として読めない行 ${n(r.skipped.unparseableLines)}件` : "",
    ...malformed.map(([k, v]) => `形の合わない ${k} ${n(v)}件`),
    ...unknown.map(([k, v]) => `知らない種類 ${k} ${n(v)}件`)
  ].filter(Boolean);
  scope.push(`- 読み飛ばした記録: ${skippedParts.length ? skippedParts.join("、") : "なし"}`);
  if (r.retention.rangeStartsBeforeOldest && r.retention.oldestRecord)
    scope.push(`- 期間の始まりが最古の記録(${day(r.retention.oldestRecord, tz)})より前である。保持期間(${r.retention.cleanupPeriodDays}日)を過ぎて消えた記録か、その頃にセッションが無かった。`);
  for (const w of r.warnings)
    scope.push(`- 警告: ${w}`);
  out.push("## 集計の範囲", scope.join(`
`));
  if (r.sessions.count === 0)
    return `${out.join(`

`)}
`;
  const main = r.hooks.filter((h) => h.scope === "main");
  const sub = r.hooks.filter((h) => h.scope === "subagent");
  const instr = r.instructions.filter((i) => i.scope === "main");
  out.push("## 毎セッション読み込まれるもの", "### 指示書", instr.length ? table(["パス", "種類", "文字数", "読み込まれたセッション"], instr.map((i) => [
    code(i.path),
    i.isRule ? `${i.kind}(paths 付きの rules)` : i.kind,
    n(i.chars),
    n(i.sessions)
  ])) : "記録されていない。", "### SessionStart の hook の注入", hookTable(main.filter((h) => h.event === "SessionStart")), "### スキルの一覧", `1つのセッションの一覧は最大 ${n(r.skills.listedMax)}件。期間中に一覧に載った名前は ${n(r.skills.listed.length)}件。`);
  const others = main.filter((h) => h.event !== "SessionStart" && !EVERY_TURN.has(h.event) && !TOOL_EVENTS.has(h.event));
  out.push("## 毎ターン注入されるもの", hookTable(main.filter((h) => EVERY_TURN.has(h.event))), "## ツールの実行ごとに注入されるもの", hookTable(main.filter((h) => TOOL_EVENTS.has(h.event))), ...others.length ? ["## その他のイベントで注入されるもの", hookTable(others)] : [], "## サブエージェントで注入されるもの", hookTable(sub), `サブエージェントの記録で読み込まれた指示書は ${n(r.instructions.filter((i) => i.scope === "subagent").length)}件。`);
  if (r.hooks.some((h) => h.source.attribution === "unknown"))
    out.push(UNKNOWN_NOTE);
  const invokedNames = new Set(r.skills.invoked.map((s) => s.name));
  const plugins = new Set(r.plugins.map((p) => p.name));
  const groupOf = (name) => {
    const p = prefixOf(name);
    if (p)
      return plugins.has(p) ? p : `${p}(導入済みのプラグインに無い)`;
    const origin = r.skills.origins[name];
    if (origin)
      return origin === "user" ? "ユーザーのスキル" : "プロジェクトのスキル";
    return "同梱か同期のスキル";
  };
  const groups = new Map;
  for (const name of r.skills.listed) {
    const g = groups.get(groupOf(name)) ?? { listed: 0, unused: 0 };
    g.listed++;
    if (!invokedNames.has(name))
      g.unused++;
    groups.set(groupOf(name), g);
  }
  out.push("## 使われた実績", "### スキル", r.skills.invoked.length ? table(["スキル", "記録", "起動の回数"], r.skills.invoked.map((s) => [
    code(s.name),
    s.scope === "main" ? "主要" : "サブエージェント",
    n(s.count)
  ])) : "起動されたスキルは無い。", "一覧に載ったスキルを出どころごとに数えると、次のとおり。プラグインのスキルは1つずつ無効にできないので、起動されなかった数は参考として示す。", groups.size ? table(["出どころ", "一覧に載った", "起動されなかった"], [...groups].sort((a, b) => b[1].listed - a[1].listed).map(([g, v]) => [cell(g), n(v.listed), n(v.unused)])) : "スキルの一覧は記録されていない。", "### エージェント", `期間中に一覧に載った種類は ${n(r.agents.listed.length)}件。`, r.agents.invoked.length ? table(["種類", "記録", "経路", "起動の回数"], r.agents.invoked.map((a) => [
    code(a.type),
    a.scope === "main" ? "主要" : "サブエージェント",
    a.via === "workflow" ? "Workflow" : "Agent ツール",
    n(a.count)
  ])) : "起動されたエージェントは無い。", "### MCP のツール", r.mcpTools.length ? table(["サーバー", "プラグイン", "記録", "使用の回数"], r.mcpTools.map((m) => [
    code(m.server),
    cell(m.plugin ?? "-"),
    m.scope === "main" ? "主要" : "サブエージェント",
    n(m.count)
  ])) : "使われた MCP のツールは無い。");
  const used = (p) => r.skills.invoked.some((s) => prefixOf(s.name) === p) || r.agents.invoked.some((a) => prefixOf(a.type) === p) || r.mcpTools.some((m) => m.plugin === p);
  const hookCharsOf = (p) => r.hooks.filter((h) => h.source.kind === "plugin" && h.source.name === p).reduce((sum, h) => sum + h.chars, 0);
  const pluginRows = r.plugins.map((p) => ({
    p,
    skills: r.skills.listed.filter((s) => prefixOf(s) === p.name).length,
    hookChars: hookCharsOf(p.name)
  })).filter((x) => !used(x.p.name) && (x.skills > 0 || x.hookChars > 0)).sort((a, b) => b.hookChars - a.hookChars || b.skills - a.skills);
  const skillRows = Object.entries(r.skills.origins).filter(([name]) => r.skills.listed.includes(name) && !invokedNames.has(name));
  const hookRows = r.hooks.filter(repeatsSameText);
  const cautions = [
    "使われなかったのは、期間中に使う機会が無かっただけのこともある。候補は外すかを検討する材料で、不要と判断したものではない。設定は変えていない。"
  ];
  if (spanDays < 14)
    cautions.push(`期間が${spanDays}日と短いので、ふだん使うものも候補に挙がりやすい。`);
  out.push("## 無効にする候補", cautions.join(""), "### プラグイン", "期間中に、スキル・エージェント・MCP のツールのどれも使われなかったプラグイン。外すと、そのプラグインの hook も止まる。", ...pluginRows.length ? [
    PLUGIN_METHOD,
    table([
      "プラグイン",
      "一覧に載るスキル",
      "hook の注入の文字数",
      "有効にしている設定"
    ], pluginRows.map((x) => [
      code(x.p.key),
      n(x.skills),
      n(x.hookChars),
      SCOPE_LABEL[x.p.scope]
    ]))
  ] : ["該当なし。"], "### ユーザーとプロジェクトのスキル", ...skillRows.length ? [
    SKILL_METHOD,
    table(["スキル", "置き場所"], skillRows.map(([name, origin]) => [
      code(name),
      origin === "user" ? "ユーザー" : "プロジェクト"
    ]))
  ] : ["該当なし。"], "### 同じ本文を繰り返し注入している hook", "本文の種類が回数の半分以下の hook。毎回同じ文でも規律として必要なことがあるので、量と回数を示すにとどめる。", ...hookRows.length ? [
    HOOK_METHOD,
    table([
      "出どころ",
      "記録",
      "イベント",
      "回数",
      "本文の種類",
      "文字数",
      "止める方法"
    ], hookRows.map((h) => [
      sourceLabel(h),
      h.scope === "main" ? "主要" : "サブエージェント",
      cell(h.event),
      n(h.recorded),
      n(h.distinctContents ?? 0),
      n(h.chars),
      hookStop(h)
    ]))
  ] : ["該当なし。"]);
  return `${out.join(`

`)}
`;
}

// src/report.ts
async function report(argv, env = process.env, now = new Date) {
  try {
    const { output } = await aggregate(argv, env, now);
    if (!output.ok)
      return `集計できなかった: ${output.message}
`;
    return renderReport(output);
  } catch (e) {
    return `集計できなかった: ${e instanceof Error ? e.message : String(e)}
`;
  }
}
if (isEntry(import.meta.url))
  process.stdout.write(await report(process.argv.slice(2)));
export {
  report
};
