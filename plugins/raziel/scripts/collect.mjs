#!/usr/bin/env node

// src/collect.ts
import { existsSync as existsSync4 } from "node:fs";
import { parseArgs } from "node:util";

// src/lib/aggregate.ts
import { existsSync as existsSync3, readdirSync as readdirSync3, realpathSync, statSync as statSync3 } from "node:fs";
import path3 from "node:path";
import { fileURLToPath } from "node:url";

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
var isEntry = (moduleUrl) => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
};

// src/lib/collect.ts
import { statSync as statSync4 } from "node:fs";
import path4 from "node:path";
var ORDER = [
  "毎ターン",
  "毎セッション",
  "ツールの実行ごと",
  "サブエージェント"
];
var ITEM_MAX = 8000;
var TOTAL_MAX = 80000;
var PAGE_MAX = 25000;
var MIN_CHARS = 20;
var count = (s) => [...s].length;
var normalize = (s) => s.split(`
`).map((l) => l.trimEnd()).join(`
`).trim();
var oneLine = (s) => s.replace(/\s*\n\s*/g, " ").trim();
function pickSession(sessions, id) {
  if (id)
    return sessions.find((s) => path4.basename(s.sessionFile, ".jsonl") === id);
  return [...sessions].sort((a, b) => statSync4(b.sessionFile).mtimeMs - statSync4(a.sessionFile).mtimeMs)[0];
}
var TOOL_EVENTS = new Set([
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PostToolBatch"
]);
function hookFrequency(h) {
  if (h.scope === "subagent")
    return "サブエージェント";
  if (h.event === "UserPromptSubmit" || h.event === "Stop")
    return "毎ターン";
  if (h.event === "SessionStart")
    return "毎セッション";
  if (TOOL_EVENTS.has(h.event))
    return "ツールの実行ごと";
  return "毎セッション";
}
function hookLabel(h) {
  const s = h.source;
  const name = s.attribution === "ambiguous" ? `候補: ${s.candidates.join(", ")}` : s.attribution === "inferred" ? `${s.name}(推定)` : s.kind === "settings" ? `設定 ${s.name}` : `${s.name}`;
  return oneLine(`hook / ${h.event} / ${name}`);
}
async function readSessionState(file, project, at) {
  let style = null;
  const files = new Map;
  const mcp = new Map;
  for await (const line of readJsonl(file)) {
    if (!line.ok || !isObj(line.value))
      continue;
    if (afterCutoff(line.value, at))
      continue;
    const a = line.value.attachment;
    if (line.value.type !== "attachment" || !isObj(a))
      continue;
    if (a.type === "output_style_instructions") {
      let s = a.style;
      if (isStr(s)) {
        try {
          s = JSON.parse(s);
        } catch {
          continue;
        }
      }
      style = isObj(s) && isStr(s.prompt) ? { name: isStr(s.name) ? s.name : "不明", prompt: s.prompt } : null;
    } else if (a.type === "instructions" && Array.isArray(a.files)) {
      for (const f of a.files)
        if (isObj(f) && isStr(f.path) && isStr(f.content))
          files.set(normalizeInstructionPath(f.path, project), f.content);
      if (isStrArray(a.removed))
        for (const p of a.removed)
          files.delete(normalizeInstructionPath(p, project));
    } else if (a.type === "nested_memory") {
      const c = a.content;
      if (isObj(c) && isStr(c.path) && isStr(c.content))
        files.set(normalizeInstructionPath(c.path, project), c.content);
    } else if (a.type === "mcp_instructions_delta") {
      const names = isStrArray(a.addedNames) ? a.addedNames : [];
      const blocks = isStrArray(a.addedBlocks) ? a.addedBlocks : [];
      names.forEach((n, i) => {
        if (isStr(blocks[i]))
          mcp.set(n, blocks[i]);
      });
      if (isStrArray(a.removedNames))
        for (const n of a.removedNames)
          mcp.delete(n);
    }
  }
  const raws = [];
  if (style)
    raws.push({
      frequency: "毎セッション",
      label: oneLine(`output style / ${style.name}`),
      text: style.prompt
    });
  for (const [p, text] of files)
    raws.push({
      frequency: "毎セッション",
      label: oneLine(`指示書 / ${p}`),
      text
    });
  for (const [n, text] of mcp)
    raws.push({
      frequency: "毎セッション",
      label: oneLine(`MCP サーバーの指示 / ${n}`),
      text
    });
  return raws;
}
var afterCutoff = (rec, at) => {
  if (!isStr(rec.timestamp))
    return false;
  const t = Date.parse(rec.timestamp);
  return !Number.isNaN(t) && t > at;
};
var rowKey = (h) => [
  h.scope,
  h.event,
  h.record,
  h.command ?? "",
  h.source.kind,
  h.source.name ?? ""
].join("\x00");
function dynamicRowKeys(rows) {
  const sums = new Map;
  for (const h of rows) {
    if (h.distinctContents === null)
      continue;
    const k = rowKey(h);
    const s = sums.get(k) ?? { recorded: 0, distinct: 0 };
    s.recorded += h.recorded;
    s.distinct += h.distinctContents;
    sums.set(k, s);
  }
  return new Set([...sums].filter(([, s]) => s.recorded >= 3 && s.distinct === s.recorded).map(([k]) => k));
}
function hookRaws(rows, dynamicKeys = new Set, excluded = { blocking: 0, unknown: 0, dynamic: 0 }) {
  const local = dynamicRowKeys(rows);
  return rows.filter((h) => {
    if (h.record === "hook_blocking_error")
      excluded.blocking++;
    else if (h.source.attribution === "unknown")
      excluded.unknown++;
    else if (local.has(rowKey(h)) || dynamicKeys.has(rowKey(h)))
      excluded.dynamic++;
    else
      return true;
    return false;
  }).flatMap((h) => h.texts.map((text) => ({
    frequency: hookFrequency(h),
    label: hookLabel(h),
    text
  })));
}
function buildItems(raws) {
  const merged = new Map;
  let short = 0;
  for (const r of raws) {
    const text = normalize(r.text);
    if (count(text) < MIN_CHARS) {
      short++;
      continue;
    }
    const m = merged.get(text);
    if (!m)
      merged.set(text, { ...r, text, labels: [r.label] });
    else {
      if (!m.labels.includes(r.label))
        m.labels.push(r.label);
      if (ORDER.indexOf(r.frequency) < ORDER.indexOf(m.frequency))
        m.frequency = r.frequency;
    }
  }
  const sorted = [...merged.values()].sort((a, b) => ORDER.indexOf(a.frequency) - ORDER.indexOf(b.frequency) || count(b.text) - count(a.text));
  const items = [];
  let total = 0;
  let omitted = 0;
  for (const m of sorted) {
    const room = Math.min(ITEM_MAX, TOTAL_MAX - total);
    if (room < 200) {
      omitted++;
      continue;
    }
    const chars = [...m.text];
    const truncated = chars.length > room;
    const text = truncated ? chars.slice(0, room).join("") : m.text;
    total += count(text);
    items.push({
      id: `I${items.length + 1}`,
      frequency: m.frequency,
      labels: m.labels,
      text,
      chars: chars.length,
      truncated
    });
  }
  return { items, omitted, short };
}
var fenceFor = (text) => {
  const longest = Math.max(3, ...[...text.matchAll(/~{3,}/g)].map((m) => m[0].length));
  return "~".repeat(Math.max(4, longest + 1));
};
var itemBlock = (it) => {
  const fence = fenceFor(it.text);
  const head = `## ${it.id} ${it.labels.join("、")} / ${it.frequency}`;
  const note = it.truncated ? `

本文は ${it.chars.toLocaleString("en-US")}字のうち先頭だけを載せた。` : "";
  return `${head}${note}

${fence}text
${it.text}
${fence}`;
};
function paginate(items) {
  const pages = [];
  let page = [];
  let size = 0;
  for (const it of items) {
    const s = count(itemBlock(it));
    if (page.length && size + s > PAGE_MAX) {
      pages.push(page);
      page = [];
      size = 0;
    }
    page.push(it);
    size += s;
  }
  if (page.length)
    pages.push(page);
  return pages;
}
var DYNAMIC_WINDOW_DAYS = 7;
async function dynamicKeys(project, sessions, sources, skillContext, at) {
  const summary = new Summary(project, { since: at - DYNAMIC_WINDOW_DAYS * 86400000, until: at }, sources, skillContext);
  for (const s of sessions) {
    await summary.addFile(s.sessionFile, "main");
    for (const f of s.subagentFiles)
      await summary.addFile(f, "subagent");
  }
  return dynamicRowKeys(summary.result().hooks);
}
async function collect(project, session, sessions, sources, skillContext, at) {
  const summary = new Summary(project, { since: Number.NEGATIVE_INFINITY, until: at }, sources, skillContext);
  summary.captureTexts();
  await summary.addFile(session.sessionFile, "main");
  for (const f of session.subagentFiles)
    await summary.addFile(f, "subagent");
  const excluded = { blocking: 0, unknown: 0, dynamic: 0 };
  const raws = [
    ...hookRaws(summary.capturedInjections(), await dynamicKeys(project, sessions, sources, skillContext, at), excluded),
    ...await readSessionState(session.sessionFile, project, at)
  ];
  const { items, omitted, short } = buildItems(raws);
  return {
    sessionId: path4.basename(session.sessionFile, ".jsonl"),
    at,
    subagentFiles: session.subagentFiles.length,
    items,
    pages: paginate(items),
    omitted,
    excluded: { ...excluded, short }
  };
}
function renderIndex(c) {
  const lines = [
    "# 判定の入力の目次",
    "",
    `- 元のセッション: ${c.sessionId}(サブエージェントの記録 ${c.subagentFiles}件)`,
    `- 読んだ記録の時点: ${new Date(c.at).toISOString()}(--at ${c.at})`
  ];
  const ex = c.excluded;
  const parts = [
    ex.blocking ? `検査の結果を返す hook ${ex.blocking}行` : "",
    ex.dynamic ? `本文が毎回変わる hook ${ex.dynamic}行` : "",
    ex.unknown ? `出どころを割り出せない hook ${ex.unknown}行` : "",
    ex.short ? `20字未満の本文 ${ex.short}件` : ""
  ].filter(Boolean);
  if (parts.length)
    lines.push(`- 入力から外したもの: ${parts.join("、")}`);
  if (!c.items.length) {
    lines.push("- 判定の入力が無い。元のセッションに、比べられる指示の本文が記録されていない。");
    return `${lines.join(`
`)}
`;
  }
  const total = c.items.reduce((s, it) => s + count(it.text), 0);
  lines.push(`- 件数: ${c.items.length}件 / 合計 ${total.toLocaleString("en-US")}字 / ページ: ${c.pages.length}`);
  if (c.omitted)
    lines.push(`- 全体の上限(${TOTAL_MAX.toLocaleString("en-US")}字)を超えたため、${c.omitted}件を入力から外した。`);
  if (c.items.some((it) => it.truncated))
    lines.push("- 本文が長い件は、先頭だけを入力にした。");
  lines.push("", "| ID | 出どころ | 頻度 | 文字数 | ページ |", "| --- | --- | --- | --- | --- |");
  c.pages.forEach((page, p) => {
    for (const it of page)
      lines.push(`| ${it.id} | ${it.labels.join("、").replaceAll("|", "\\|")} | ${it.frequency} | ${it.chars.toLocaleString("en-US")} | ${p + 1} |`);
  });
  return `${lines.join(`
`)}
`;
}
function renderPage(c, n) {
  const page = c.pages[n - 1];
  if (!page)
    return `ページ ${n} は無い。ページは 1 から ${c.pages.length} までである。
`;
  return `# 判定の入力 ページ ${n}/${c.pages.length}(元のセッション: ${c.sessionId}、--at ${c.at})

${page.map(itemBlock).join(`

`)}
`;
}

// src/collect.ts
var fail = (message) => `本文を集められなかった: ${message}
`;
var positiveInt = (v) => {
  if (v === undefined)
    return;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? n : null;
};
async function run(argv, env = process.env, now = Date.now()) {
  let values;
  try {
    values = parseArgs({
      args: argv,
      options: {
        project: { type: "string" },
        session: { type: "string" },
        page: { type: "string" },
        at: { type: "string" }
      },
      strict: true
    }).values;
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  const page = positiveInt(values.page);
  if (page === null)
    return fail(`--page は 1 以上の整数で指定する: ${values.page}`);
  const at = positiveInt(values.at);
  if (at === null)
    return fail(`--at はエポックミリ秒の整数で指定する: ${values.at}`);
  if (values.project !== undefined && !existsSync4(values.project))
    return fail(`--project のパスが無い: ${values.project}`);
  const project = resolveProject(values.project ?? process.cwd());
  const config = configDir(env);
  const { sources, settings } = HookSources.load(config, project.root);
  const { sessions } = await findSessions(project, config);
  const session = pickSession(sessions, values.session);
  if (!session)
    return values.session ? fail(`セッション ${values.session} の記録が無い。セッションの記録は最初のやり取りが終わるまで作られないので、最初のプロンプトでは実行できない。一度やり取りしてから実行し直す。`) : fail("このプロジェクトの記録が見つからない。");
  const collected = await collect(project, session, sessions, sources, {
    pluginNames: new Set(settings.plugins.map((p) => p.name)),
    origins: skillOrigins(config, project.root)
  }, at ?? now);
  return page === undefined ? renderIndex(collected) : renderPage(collected, page);
}
if (isEntry(import.meta.url)) {
  try {
    process.stdout.write(await run(process.argv.slice(2)));
  } catch (e) {
    process.stdout.write(fail(e instanceof Error ? e.message : String(e)));
  }
}
export {
  run
};
