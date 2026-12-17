#!/usr/bin/env node

// src/hooks/guard-write.ts
import fs3 from "node:fs";
import path3 from "node:path";

// src/codiel-state.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/hooks/lib.ts
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return JSON.parse(data);
}
function emit(decision, reason) {
  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: reason
      }
    })}
`
  );
  process.exit(0);
}
function pass() {
  process.exit(0);
}
function realOrAncestor(p) {
  let cur = path.resolve(p);
  const rest = [];
  for (; ; ) {
    try {
      return path.join(fs.realpathSync(cur), ...rest);
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return path.resolve(p);
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}
function subForPath(state, mainRoot, abs) {
  if (state.mode !== "workflow") return null;
  const target = realOrAncestor(abs);
  for (const sub of state.subs ?? []) {
    if (sub.merged || sub.dropped || !sub.worktree) continue;
    const wt = realOrAncestor(path.join(mainRoot, sub.worktree));
    const rel = path.relative(wt, target);
    if (rel === "" || rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
      return sub;
  }
  return null;
}
function resolvePhysicalPath(base, p) {
  const joined = path.isAbsolute(p) ? p : `${base}${path.sep}${p}`;
  let cur = path.parse(path.resolve(base)).root;
  for (const seg of joined.split(/[/\\]+/)) {
    if (seg === "" || seg === ".") continue;
    const next = seg === ".." ? path.dirname(cur) : path.join(cur, seg);
    try {
      cur = fs.realpathSync(next);
    } catch {
      cur = next;
    }
  }
  return cur;
}
function realpathOrSelf(dir) {
  try {
    return fs.realpathSync(dir);
  } catch {
    return dir;
  }
}
var LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/;
function gitToplevel(cwd) {
  try {
    const res = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
      timeout: 5e3,
      windowsHide: true
    });
    if (res.status !== 0) return null;
    const out = res.stdout?.trim();
    if (!out) return null;
    return path.resolve(out);
  } catch {
    return null;
  }
}
function findRepoRoot(startDir) {
  const start = realpathOrSelf(path.resolve(startDir));
  return gitToplevel(start) ?? start;
}
function findProjectRoot(startDir) {
  let dir = startDir;
  while (true) {
    if (fs.existsSync(path.join(dir, ".codiel"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return startDir;
    dir = parent;
  }
}
var CODIEL_WORKTREES_RE = /[/\\]\.codiel[/\\]worktrees[/\\]/;
function findMainRoot(startDir) {
  const m = CODIEL_WORKTREES_RE.exec(startDir);
  if (m) return startDir.slice(0, m.index) || startDir.slice(0, 1);
  return findProjectRoot(startDir);
}

// src/codiel-state.ts
var STAGES = [
  ["intent"],
  ["discuss"],
  ["workflow"],
  ["design"],
  ["test-spec", "dev-plan"],
  ["test-code"],
  ["implement"],
  ["test-loop"],
  ["intent-sync"],
  ["pr"],
  ["review"],
  ["fix-loop"],
  ["triage"],
  ["adjust"],
  ["finalize"]
];
var PHASES = STAGES.flat();
var DEFAULT_TESTS_DIR = "docs/codiel/tests";
var DEFAULT_RUNS_DIR = "docs/codiel/runs";
var DEFAULT_BASIC_DESIGN_DIR = "docs/design";
var TICKET_SERVICES = ["auto", "github", "gitlab", "backlog", "none"];
var VCS_SERVICES = [
  "auto",
  "github",
  "gitlab",
  "backlog",
  "artifacts",
  "none"
];
var STATE_TICKETS = TICKET_SERVICES.filter((s) => s !== "auto");
var STATE_VCS = VCS_SERVICES.filter((s) => s !== "auto");
function readState(p) {
  const st = JSON.parse(fs2.readFileSync(p, "utf8"));
  if (st.version === 2 && st.phases && !("workflow" in st.phases))
    st.phases.workflow = {
      status: "passed",
      attempts: 0,
      verdict: "SKIPPED",
      note: "workflow \u30D5\u30A7\u30FC\u30BA\u306E\u5C0E\u5165\u524D\u306E run"
    };
  if (st.version === 2 && st.phases && !("adjust" in st.phases))
    st.phases.adjust = st.mode === "sub" || st.phases.finalize?.status === "passed" ? {
      status: "passed",
      attempts: 0,
      verdict: "SKIPPED",
      note: "adjust \u30D5\u30A7\u30FC\u30BA\u306E\u5C0E\u5165\u524D\u306E run"
    } : {
      status: "pending",
      attempts: 0,
      verdict: null,
      note: null
    };
  const old = st;
  if (old?.version === 2) {
    const service = old.integration === "local" ? "none" : "github";
    st.ticket = old.ticket ?? service;
    st.vcs = old.vcs ?? service;
    delete old.integration;
  }
  return st;
}
function runDir(root, slug) {
  return path2.join(root, ".codiel", "runs", slug);
}
function runStatePath(root, slug) {
  return path2.join(runDir(root, slug), "state.json");
}
function legacyRun(root, slug) {
  const dir = runDir(root, slug);
  if (!fs2.existsSync(dir)) return null;
  const ns = fs2.readdirSync(dir).filter((d) => /^try-\d+$/.test(d)).map((d) => Number(d.slice(4))).sort((a, b) => b - a);
  for (const n of ns) {
    const p = path2.join(dir, `try-${n}`, "state.json");
    if (fs2.existsSync(p))
      return { statePath: p, state: readState(p), legacy: true };
  }
  return null;
}
function readRun(root, slug) {
  const p = runStatePath(root, slug);
  if (fs2.existsSync(p)) return { statePath: p, state: readState(p) };
  return legacyRun(root, slug);
}
function allRuns(root, broken = []) {
  const runsRoot = path2.join(root, ".codiel", "runs");
  if (!fs2.existsSync(runsRoot)) return [];
  const found = [];
  for (const d of fs2.readdirSync(runsRoot, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    let r = null;
    let isBroken = false;
    try {
      r = readRun(root, d.name);
      isBroken = r !== null && (typeof r.state.phases !== "object" || !r.state.phases);
    } catch {
      isBroken = true;
    }
    const direct = fs2.existsSync(path2.join(runsRoot, d.name, "state.json"));
    if (isBroken) {
      process.stderr.write(
        `codiel: \u58CA\u308C\u305F state \u306E run \u3092\u98DB\u3070\u3057\u307E\u3057\u305F: ${d.name}
`
      );
      if (direct) broken.push(d.name);
      continue;
    }
    if (r) found.push(r);
  }
  return found;
}
function findActiveRun(root) {
  let best = null;
  for (const r of allRuns(root)) {
    const st = r.state;
    if (r.legacy) continue;
    if (st.status !== "active" && st.status !== "awaiting_human") continue;
    if (!best || st.updatedAt > best.state.updatedAt)
      best = {
        dir: path2.dirname(r.statePath),
        statePath: r.statePath,
        state: st
      };
  }
  return best;
}
function readCodielDirs(codielRoot) {
  const { testsDir, runsDir } = readConfigDirs(codielRoot, false);
  return { testsDir, runsDir };
}
function readConfigObject(codielRoot) {
  const file = path2.join(codielRoot, ".codiel", "config.json");
  if (!fs2.existsSync(file)) return {};
  let cfg;
  try {
    cfg = JSON.parse(fs2.readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} \u3092 JSON \u3068\u3057\u3066\u8AAD\u3081\u307E\u305B\u3093`);
  }
  if (typeof cfg !== "object" || cfg === null || Array.isArray(cfg))
    throw new Error(`${file} \u306F JSON \u306E\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u306B\u3057\u3066\u304F\u3060\u3055\u3044`);
  return cfg;
}
function readConfigDirs(codielRoot, withBasic) {
  const obj = readConfigObject(codielRoot);
  return {
    testsDir: configDir(obj, "testsDir", DEFAULT_TESTS_DIR),
    runsDir: configDir(obj, "runsDir", DEFAULT_RUNS_DIR),
    basicDesignDir: withBasic ? configDir(obj, "basicDesignDir", DEFAULT_BASIC_DESIGN_DIR) : DEFAULT_BASIC_DESIGN_DIR
  };
}
function configDir(cfg, key, fallback) {
  if (!(key in cfg)) return fallback;
  const v = cfg[key];
  if (typeof v !== "string") throw new Error(`${key} \u306F\u6587\u5B57\u5217\u306B\u3057\u3066\u304F\u3060\u3055\u3044`);
  if (v === "") throw new Error(`${key} \u306B\u7A7A\u6587\u5B57\u5217\u306F\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093`);
  if (path2.posix.isAbsolute(v) || path2.win32.isAbsolute(v))
    throw new Error(`${key} \u306B\u306F repoRoot \u76F8\u5BFE\u306E\u30D1\u30B9\u3092\u66F8\u3044\u3066\u304F\u3060\u3055\u3044: ${v}`);
  if (v.split(/[/\\]/).includes(".."))
    throw new Error(`${key} \u306B .. \u306E\u30BB\u30B0\u30E1\u30F3\u30C8\u306F\u4F7F\u3048\u307E\u305B\u3093: ${v}`);
  return normalizeRel(v);
}
function normalizeRel(p) {
  return path2.posix.normalize(p.replaceAll("\\", "/")).replace(/\/+$/, "");
}
function subDir(parent, sub) {
  return path2.join(path2.dirname(parent.statePath), "subs", sub);
}
function readSubState(parent, sub) {
  const st = readState(path2.join(subDir(parent, sub), "state.json"));
  st.ticket = parent.state.ticket;
  st.vcs = parent.state.vcs;
  st.ticketProject = parent.state.ticketProject;
  st.ticketHost = parent.state.ticketHost;
  st.imageUpload = parent.state.imageUpload;
  st.knowledgeTarget = parent.state.knowledgeTarget;
  if (parent.state.domainMode) st.domainMode = parent.state.domainMode;
  else delete st.domainMode;
  return st;
}

// src/hooks/guard-write.ts
var DOC_PHASES = /* @__PURE__ */ new Set([
  "intent",
  "discuss",
  "design",
  "test-spec",
  "dev-plan",
  "intent-sync"
]);
var CODE_PHASES = /* @__PURE__ */ new Set([
  "workflow",
  "test-code",
  "implement",
  "test-loop",
  "fix-loop"
]);
var TEST_GUARD_PHASES = /* @__PURE__ */ new Set([
  "workflow",
  "implement",
  "test-loop",
  "fix-loop"
]);
var WORKTREE_REL_RE = /^(\.codiel\/worktrees\/[^/]+\/[^/]+)(?:\/(.*))?$/;
var INTENT_DOC_RE = /^docs\/intents\/[^/]+\.md$/i;
var INTENT_DOC_PHASES = /* @__PURE__ */ new Set([
  null,
  "intent",
  "intent-sync",
  "triage",
  // adjust の後の finalize も、triage の作業中と同じ intent 文書の書き込みを受ける
  "finalize"
]);
var INTENT_DOMAIN_RE = /^docs\/intents\/domains\/.+/i;
var INTENT_DESIGN_RE = /^docs\/intents\/design\/.+/i;
function hasDanglingLink(abs) {
  let cur = abs;
  for (; ; ) {
    try {
      if (!fs3.lstatSync(cur).isSymbolicLink()) return false;
      try {
        fs3.realpathSync(cur);
        return false;
      } catch {
        return true;
      }
    } catch {
      const parent = path3.dirname(cur);
      if (parent === cur) return false;
      cur = parent;
    }
  }
}
function realpathOrAncestor(abs) {
  let dir = abs;
  let rest = "";
  while (true) {
    try {
      return path3.join(fs3.realpathSync(dir), rest);
    } catch {
      const parent = path3.dirname(dir);
      if (parent === dir) return abs;
      rest = path3.join(path3.basename(dir), rest);
      dir = parent;
    }
  }
}
function toPosix(p) {
  return p.replaceAll("\\", "/");
}
function normalizeRel2(p) {
  return path3.posix.normalize(toPosix(p)).replace(/\/+$/, "");
}
function underDir(repoRel, dir) {
  return dir === "." || repoRel.startsWith(`${dir}/`);
}
function isE2eReport(repoRel, testsDir) {
  if (!underDir(repoRel, testsDir)) return false;
  const rest = testsDir === "." ? repoRel : repoRel.slice(testsDir.length + 1);
  return /(^|\/)reports\//.test(rest);
}
function frontmatterTests(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return [];
  const unquote = (s) => s.trim().replace(/^(["'])(.*)\1$/, "$2");
  const tests = [];
  let inTests = false;
  for (const line of lines.slice(1)) {
    if (line.trim() === "---") break;
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (inTests && (item || line.trim() === "")) {
      if (item) tests.push(unquote(item[1]));
      continue;
    }
    const key = /^tests:\s*(.*)$/.exec(line);
    inTests = key !== null;
    const flow = key && /^\[(.*)\]$/.exec(key[1].trim());
    if (flow) tests.push(...flow[1].split(",").map(unquote).filter(Boolean));
  }
  return tests;
}
function recordedTests(testsRoot) {
  const found = /* @__PURE__ */ new Set();
  const walk = (dir) => {
    if (!fs3.existsSync(dir)) return;
    for (const e of fs3.readdirSync(dir, { withFileTypes: true })) {
      const p = path3.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "spec.md")
        for (const t of frontmatterTests(fs3.readFileSync(p, "utf8")))
          found.add(normalizeRel2(t));
    }
  };
  walk(testsRoot);
  return found;
}
function intentParent(abs, content) {
  let text = "";
  try {
    text = fs3.readFileSync(abs, "utf8");
  } catch {
    text = typeof content === "string" ? content : "";
  }
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return null;
  for (const line of lines.slice(1)) {
    if (line.trim() === "---") break;
    const m = /^parent:\s*(.+?)\s*$/.exec(line);
    if (m) return m[1].replace(/^(['"])(.*)\1$/, "$2");
  }
  return null;
}
function isUnder(p, dir) {
  const rel = path3.relative(dir, p);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${path3.sep}`) && !path3.isAbsolute(rel);
}
var CODIEL_CONFIG_RE = /[/\\]\.codiel[/\\]config\.json$/i;
try {
  const input = await readStdin();
  const cwd = input.cwd ?? process.cwd();
  const filePath = input.tool_input?.file_path;
  if (!filePath) pass();
  const abs = path3.resolve(cwd, filePath);
  const STATE_JSON_PATH_RE = /[/\\]\.codiel[/\\]runs[/\\].+[/\\](state\.json|archive[/\\][^/\\]+\.json)$/i;
  const isStateFile = (p) => path3.basename(p) === "state.json" || path3.basename(path3.dirname(p)) === "archive" && p.endsWith(".json");
  const mainRoot = findMainRoot(cwd);
  const runsDirs = [
    path3.join(mainRoot, ".codiel", "runs"),
    resolvePhysicalPath(mainRoot, path3.join(".codiel", "runs"))
  ];
  if ([
    abs,
    resolvePhysicalPath(cwd, filePath),
    resolvePhysicalPath(cwd, abs)
  ].some(
    (p) => STATE_JSON_PATH_RE.test(p) || isStateFile(p) && runsDirs.some((d) => p !== d && isUnder(p, d))
  ))
    emit(
      "deny",
      "state.json \u3068\u30B5\u30D6\u306E archive/*.json \u306F codiel-state \u30B9\u30AF\u30EA\u30D7\u30C8\u7D4C\u7531\u3067\u306E\u307F\u5909\u66F4\u3067\u304D\u307E\u3059(\u30D5\u30A7\u30FC\u30BA\u98DB\u3070\u3057\u30FB\u30B2\u30FC\u30C8\u507D\u88C5\u306E\u9632\u6B62)"
    );
  const run = findActiveRun(mainRoot);
  if (run && (CODIEL_CONFIG_RE.test(abs) || CODIEL_CONFIG_RE.test(realpathOrAncestor(abs))))
    emit(
      "deny",
      ".codiel/config.json \u306F\u66F8\u304D\u63DB\u3048\u3089\u308C\u307E\u305B\u3093\u3002run \u304C active\u30FBawaiting_human \u306E\u9593\u3001testsDir \u3068 runsDir \u3092\u66F8\u304D\u63DB\u3048\u3066\u3001\u30C6\u30B9\u30C8\u306E\u4FDD\u8B77\u3068 run \u306E\u6587\u66F8\u306E\u78BA\u8A8D\u3092\u5916\u3059\u306E\u3092\u9632\u3050\u305F\u3081\u3067\u3059\u3002\u5909\u66F4\u3059\u308B\u3068\u304D\u306F\u3001\u5229\u7528\u8005\u304C\u81EA\u5206\u3067\u5909\u66F4\u3057\u3066\u304F\u3060\u3055\u3044"
    );
  if (!run) pass();
  const sub = subForPath(run.state, mainRoot, abs);
  if (run.state.status !== "active" && !sub) pass();
  let st = run.state;
  if (sub) {
    try {
      st = readSubState(
        { statePath: run.statePath, state: run.state },
        sub.slug
      );
    } catch (e) {
      emit(
        "ask",
        `\u30B5\u30D6 intent ${sub.slug} \u306E state \u3092\u8AAD\u3081\u306A\u3044\u305F\u3081\u3001\u66F8\u304D\u8FBC\u307F\u3092\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093(${e.message})\u3002state \u3092\u76F4\u3055\u305A\u306B\u3001\u4EBA\u306B state \u306E\u4E0D\u5177\u5408\u3068\u3057\u3066\u77E5\u3089\u305B\u3066\u304F\u3060\u3055\u3044`
      );
    }
    if (typeof st !== "object" || st === null || typeof st.phases !== "object" || st.phases === null || st.phase !== null && typeof st.phases[st.phase] !== "object")
      emit(
        "ask",
        `\u30B5\u30D6 intent ${sub.slug} \u306E state \u306E\u5F62\u304C\u6B20\u3051\u3066\u3044\u308B\u305F\u3081\u3001\u66F8\u304D\u8FBC\u307F\u3092\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093\u3002state \u3092\u76F4\u3055\u305A\u306B\u3001\u4EBA\u306B state \u306E\u4E0D\u5177\u5408\u3068\u3057\u3066\u77E5\u3089\u305B\u3066\u304F\u3060\u3055\u3044`
      );
    if (st.status !== "active")
      emit(
        "ask",
        `\u30B5\u30D6 intent ${sub.slug} \u306F\u9032\u884C\u4E2D\u3067\u306F\u3042\u308A\u307E\u305B\u3093(status: ${st.status})\u3002\u4EBA\u306E\u5224\u65AD\u3092\u5F85\u3063\u3066\u304F\u3060\u3055\u3044\u3002worktree \u3078\u306E\u66F8\u304D\u8FBC\u307F\u306F\u3001<plugin-root>/skills/orchestrating-runs/references/phase-workflow.md \u306E\u300C\u4EBA\u3078\u306E\u78BA\u8A8D\u300D\u3067 resume --sub \u3092\u547C\u3093\u3060\u5F8C\u306B\u884C\u3044\u307E\u3059`
      );
  }
  const phase = st.phase;
  const repoRoot = findRepoRoot(mainRoot);
  const mainReal = realpathOrAncestor(mainRoot);
  const absReal = realpathOrAncestor(abs);
  const fold = (p) => p.normalize("NFC").toLowerCase();
  const roots = [
    mainRoot,
    mainReal,
    repoRoot,
    realpathOrAncestor(repoRoot),
    realpathOrAncestor(path3.join(mainRoot, ".codiel", "worktrees"))
  ].map(fold);
  const physical = resolvePhysicalPath(cwd, filePath);
  const inside = [abs, absReal, physical].some(
    (t) => roots.some((r) => isUnder(fold(t), r))
  );
  const hardLinked = (() => {
    try {
      const s = fs3.statSync(abs);
      return s.isFile() && s.nlink > 1;
    } catch {
      return false;
    }
  })();
  if (!inside && !sub && !/(^|[\\/])\.\.([\\/]|$)/.test(filePath) && !hasDanglingLink(abs) && !hasDanglingLink(physical) && !hardLinked)
    pass();
  const worktreesReal = realpathOrAncestor(
    path3.join(mainRoot, ".codiel", "worktrees")
  );
  const relWorktrees = toPosix(path3.relative(worktreesReal, absReal));
  const viaWorktrees = relWorktrees !== ".." && !relWorktrees.startsWith("../") && !path3.isAbsolute(relWorktrees);
  const wt = WORKTREE_REL_RE.exec(toPosix(path3.relative(mainReal, absReal))) ?? (viaWorktrees ? WORKTREE_REL_RE.exec(`.codiel/worktrees/${relWorktrees}`) : null);
  const worktreeRoot = wt ? isUnder(absReal, path3.join(mainReal, wt[1])) ? path3.join(mainReal, wt[1]) : path3.join(worktreesReal, wt[1].slice(".codiel/worktrees/".length)) : null;
  const codielRel = wt ? wt[2] ?? "" : toPosix(path3.relative(mainRoot, abs));
  const repoRel = wt ? wt[2] ?? "" : toPosix(path3.relative(repoRoot, absReal));
  if (sub && phase === null)
    emit(
      "ask",
      `\u30B5\u30D6 intent ${sub.slug} \u306F\u3001\u307E\u3060\u30D5\u30A7\u30FC\u30BA\u3092\u59CB\u3081\u3066\u3044\u307E\u305B\u3093\u3002worktree \u3078\u306E\u66F8\u304D\u8FBC\u307F\u306F\u3001start-phase \u306E\u5F8C\u306B\u884C\u3044\u307E\u3059`
    );
  if (!sub && run.state.intent === repoRel) pass();
  if (run.state.mode === "workflow") {
    if ((run.state.subs ?? []).some((e) => e.intent === repoRel)) pass();
    if (!sub && (run.state.phase === "intent" || run.state.phase === "discuss") && /^docs\/intents\/[^/]+\.md$/.test(repoRel) && intentParent(abs, input.tool_input?.content) === run.state.runId)
      pass();
  }
  let config = null;
  let configError = "";
  try {
    config = readCodielDirs(mainRoot);
  } catch (e) {
    configError = e.message;
  }
  if (INTENT_DESIGN_RE.test(repoRel)) {
    if (phase === "intent-sync") pass();
    emit(
      "ask",
      `\u8A2D\u8A08\u8CC7\u6599(${repoRel})\u3078\u306E\u66F8\u304D\u8FBC\u307F\u306F intent-sync \u30D5\u30A7\u30FC\u30BA\u306E\u62C5\u5F53\u3067\u3059(\u73FE\u5728\u306E\u30D5\u30A7\u30FC\u30BA: ${phase})`
    );
  }
  if (INTENT_DOMAIN_RE.test(repoRel)) {
    if (phase === "intent-sync") pass();
    if (st.phases.triage?.status === "passed" && !sub) pass();
    emit(
      "ask",
      `\u6301\u7D9A\u5C64(${repoRel})\u3078\u306E\u66F8\u304D\u8FBC\u307F\u306F intent-sync \u30D5\u30A7\u30FC\u30BA\u306E\u62C5\u5F53\u3067\u3059(\u73FE\u5728\u306E\u30D5\u30A7\u30FC\u30BA: ${phase})`
    );
  }
  if (INTENT_DOC_RE.test(repoRel)) {
    if (INTENT_DOC_PHASES.has(phase)) pass();
    emit(
      "ask",
      `intent \u6587\u66F8(${repoRel})\u3078\u306E\u66F8\u304D\u8FBC\u307F\u306F\u3053\u306E\u30D5\u30A7\u30FC\u30BA\u3067\u306F\u60F3\u5B9A\u3057\u3066\u3044\u307E\u305B\u3093(\u73FE\u5728\u306E\u30D5\u30A7\u30FC\u30BA: ${phase})\u3002${sub ? "\u30B5\u30D6\u3067\u306F\u66F8\u304B\u305A\u306B\u3001\u5831\u544A\u3067\u8FD4\u3057\u3066\u304F\u3060\u3055\u3044" : "run \u306E\u5916\u306E intent \u6587\u66F8\u3092\u66F8\u3051\u308B\u306E\u306F\u3001\u30D5\u30A7\u30FC\u30BA\u3092\u59CB\u3081\u308B\u524D\u3068 intent\u30FBintent-sync\u30FBtriage\u30FBfinalize \u3067\u3059"}`
    );
  }
  if (phase === null || DOC_PHASES.has(phase) && phase !== "intent-sync")
    pass();
  if (phase === "intent-sync") {
    if (codielRel.startsWith(".codiel/") || codielRel.startsWith("docs/"))
      pass();
    if (config && (underDir(repoRel, config.testsDir) || underDir(repoRel, config.runsDir)))
      pass();
    emit(
      "ask",
      `\u6587\u66F8\u30D5\u30A7\u30FC\u30BA(${phase})\u4E2D\u306B\u30B3\u30FC\u30C9\u9818\u57DF ${codielRel} \u3078\u66F8\u304D\u8FBC\u3082\u3046\u3068\u3057\u3066\u3044\u307E\u3059\u3002intent-sync \u306F test-loop \u306E\u5F8C\u306A\u306E\u3067\u3001\u3053\u3053\u3067\u5909\u3048\u305F\u30B3\u30FC\u30C9\u306F\u30C6\u30B9\u30C8\u3092\u7D4C\u305A\u306B PR \u3078\u51FA\u307E\u3059\u3002\u66F8\u304B\u305A\u306B\u3001\u4EBA\u306B\u77E5\u3089\u305B\u3066\u304F\u3060\u3055\u3044\u3002\u30B3\u30FC\u30C9\u306E\u5909\u66F4\u306A\u3089\u3001\u3069\u306E\u30D5\u30A7\u30FC\u30BA\u3078\u623B\u3059\u304B\u306F\u4EBA\u304C\u6C7A\u3081\u307E\u3059`
    );
  }
  if (CODE_PHASES.has(phase)) {
    if (TEST_GUARD_PHASES.has(phase)) {
      if (!config)
        emit(
          "ask",
          `.codiel/config.json \u304C\u4E0D\u6B63\u306A\u305F\u3081\u3001${phase} \u4E2D\u306E\u66F8\u304D\u8FBC\u307F\u304C\u30C6\u30B9\u30C8\u306E\u4FDD\u8B77\u306B\u5F53\u305F\u308B\u304B\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093(${configError})\u3002run \u306E\u9593\u306F AI \u304C config.json \u3092\u66F8\u304D\u63DB\u3048\u3089\u308C\u306A\u3044\u306E\u3067\u3001\u4EBA\u306B\u76F4\u3057\u3066\u3082\u3089\u3063\u3066\u304F\u3060\u3055\u3044`
        );
      const testsDir = config.testsDir;
      const testEdit = phase === "fix-loop" && st.testEdit === true;
      if (!testEdit && (underDir(repoRel, testsDir) && /(^|\/)(spec|cases)\.md$/.test(repoRel) || // サブの test-code が記録したテストは、マージの前はサブの worktree にしか無い
      recordedTests(
        path3.join(sub && worktreeRoot ? worktreeRoot : repoRoot, testsDir)
      ).has(repoRel)))
        emit(
          "ask",
          `\u30C6\u30B9\u30C8(${repoRel})\u306E\u5909\u66F4\u306F test-spec \u3068 test-code \u30D5\u30A7\u30FC\u30BA\u306E\u62C5\u5F53\u3067\u3059(${phase} \u4E2D\u306E\u5909\u66F4\u306F\u6539\u7AC4\u306E\u7591\u3044)\u3002\u30C6\u30B9\u30C8\u3092\u5909\u3048\u305A\u306B\u5B9F\u88C5\u3092\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002\u30C6\u30B9\u30C8\u306E\u8AA4\u308A\u304C\u7591\u308F\u308C\u308B\u3068\u304D\u306F\u3001\u66F8\u304D\u63DB\u3048\u305A\u306B\u4EBA\u306B\u77E5\u3089\u305B\u3066\u304F\u3060\u3055\u3044\u3002fix-loop \u3067\u6240\u898B\u304C\u30C6\u30B9\u30C8\u306B\u5411\u304F\u3068\u304D\u306F\u3001set-test-edit \u3067\u4FDD\u8B77\u3092\u5916\u3057\u3066\u304B\u3089\u66F8\u304D\u3001\u66F8\u304D\u7D42\u3048\u305F\u3089 clear-test-edit \u3067\u623B\u3057\u307E\u3059`
        );
    }
    if (!config)
      emit(
        "ask",
        `.codiel/config.json \u304C\u4E0D\u6B63\u306A\u305F\u3081\u3001${phase} \u4E2D\u306E\u66F8\u304D\u8FBC\u307F\u304C run \u306E\u6587\u66F8(runsDir)\u306B\u5F53\u305F\u308B\u304B\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093(${configError})\u3002run \u306E\u9593\u306F AI \u304C config.json \u3092\u66F8\u304D\u63DB\u3048\u3089\u308C\u306A\u3044\u306E\u3067\u3001\u4EBA\u306B\u76F4\u3057\u3066\u3082\u3089\u3063\u3066\u304F\u3060\u3055\u3044`
      );
    if (underDir(repoRel, config.runsDir) && !isE2eReport(repoRel, config.testsDir))
      emit(
        "ask",
        `run \u306E\u6587\u66F8(${repoRel})\u306F\u6587\u66F8\u30D5\u30A7\u30FC\u30BA\u3067\u66F8\u304D\u307E\u3059(${phase} \u4E2D\u306E\u5909\u66F4\u306F\u60F3\u5B9A\u5916)\u3002run \u306E\u6587\u66F8\u306F\u66F8\u304D\u63DB\u3048\u305A\u306B\u3001\u8AA4\u308A\u3092\u4EBA\u306B\u77E5\u3089\u305B\u3066\u304F\u3060\u3055\u3044\u3002\u59D4\u8B72\u5148\u306E\u62C5\u5F53\u306F\u3001\u5831\u544A\u3067\u8FD4\u3057\u307E\u3059`
      );
    pass();
  }
  if (codielRel.startsWith(".codiel/")) pass();
  emit(
    "ask",
    `\u30D5\u30A7\u30FC\u30BA ${phase} \u4E2D\u306E ${codielRel} \u3078\u306E\u66F8\u304D\u8FBC\u307F\u306F\u60F3\u5B9A\u5916\u3067\u3059\u3002test-loop \u3068 review \u3092\u7D4C\u305A\u306B PR \u3078\u51FA\u308B\u5909\u66F4\u306B\u306A\u308A\u307E\u3059\u3002pr\u30FBreview \u3067\u306F fix-loop \u306E\u6240\u898B\u3068\u3057\u3066\u76F4\u3057\u3001triage\u30FBfinalize \u3067\u306F\u4EBA\u306B\u4F1D\u3048\u3066 adjust \u3067\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
  );
} catch (e) {
  emit(
    "ask",
    `guard-write \u306E\u5185\u90E8\u30A8\u30E9\u30FC(\u30D5\u30A7\u30A4\u30EB\u30AF\u30ED\u30FC\u30BA\u30C9): ${e.message}\u3002hook \u306E\u4E0D\u5177\u5408\u3068\u3057\u3066\u4EBA\u306B\u77E5\u3089\u305B\u3066\u304F\u3060\u3055\u3044`
  );
}
export {
  isE2eReport
};
