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
  for await (const chunk of process.stdin)
    data += chunk;
  return JSON.parse(data);
}
function emit(decision, reason) {
  process.stdout.write(`${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: decision,
      permissionDecisionReason: reason
    }
  })}
`);
  process.exit(0);
}
function pass() {
  process.exit(0);
}
function realOrAncestor(p) {
  let cur = path.resolve(p);
  const rest = [];
  for (;; ) {
    try {
      return path.join(fs.realpathSync(cur), ...rest);
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur)
        return path.resolve(p);
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}
function subForPath(state, mainRoot, abs) {
  if (state.mode !== "workflow")
    return null;
  const target = realOrAncestor(abs);
  for (const sub of state.subs ?? []) {
    if (sub.merged || sub.dropped || !sub.worktree)
      continue;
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
    if (seg === "" || seg === ".")
      continue;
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
function pathKey() {
  return Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
}
function withPath(value) {
  return { ...process.env, [pathKey()]: value };
}
function gitToplevel(cwd) {
  return gitRevParse(cwd, ["--show-toplevel"]);
}
function gitRevParse(cwd, args) {
  const gitPath = (process.env[pathKey()] ?? "").split(path.delimiter).filter((e) => path.isAbsolute(e)).join(path.delimiter);
  if (gitPath === "")
    return null;
  try {
    const res = spawnSync("git", ["rev-parse", ...args], {
      cwd,
      env: withPath(gitPath),
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true
    });
    if (res.status !== 0)
      return null;
    const out = res.stdout?.trim();
    if (!out)
      return null;
    return path.resolve(cwd, out);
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
    if (fs.existsSync(path.join(dir, ".codiel")))
      return dir;
    const parent = path.dirname(dir);
    if (parent === dir)
      return startDir;
    dir = parent;
  }
}
var CODIEL_WORKTREES_RE = /[/\\]\.codiel[/\\]worktrees[/\\]/;
function findMainRoot(startDir) {
  const m = CODIEL_WORKTREES_RE.exec(startDir);
  if (m)
    return startDir.slice(0, m.index) || startDir.slice(0, 1);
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
var GATED = new Set([
  "intent",
  "workflow",
  "design",
  "test-spec",
  "dev-plan",
  "test-code",
  "implement",
  "test-loop",
  "intent-sync",
  "fix-loop"
]);
var CODE_PHASES = new Set([
  "workflow",
  "test-code",
  "implement",
  "test-loop",
  "fix-loop"
]);
var SKIPPABLE = new Set([
  "discuss",
  "design",
  "test-spec",
  "test-code",
  "fix-loop"
]);
var LIGHT_ONLY_SKIPPABLE = new Set(["discuss", "design"]);
var TERMINAL = new Set([
  "stopped",
  "awaiting_outcome",
  "completed",
  "rejected"
]);
var SUB_COMMANDS = new Set([
  "get",
  "start-phase",
  "skip-phase",
  "complete-phase",
  "pass-gate",
  "mark-ask",
  "resume",
  "step-add",
  "step-update",
  "waves",
  "record-attempt",
  "set-test-edit",
  "clear-test-edit"
]);
var SUB_TABLE_COMMANDS = new Set([
  "sub-add",
  "sub-update",
  "sub-reset",
  "sub-drop"
]);
var LOCKFILES = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "Cargo.lock",
  "poetry.lock",
  "uv.lock",
  "Gemfile.lock",
  "composer.lock",
  "go.sum"
]);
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
      note: "workflow フェーズの導入前の run"
    };
  if (st.version === 2 && st.phases && !("adjust" in st.phases))
    st.phases.adjust = st.mode === "sub" || st.phases.finalize?.status === "passed" ? {
      status: "passed",
      attempts: 0,
      verdict: "SKIPPED",
      note: "adjust フェーズの導入前の run"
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
  if (!fs2.existsSync(dir))
    return null;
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
  if (fs2.existsSync(p))
    return { statePath: p, state: readState(p) };
  return legacyRun(root, slug);
}
function allRuns(root, broken = []) {
  const runsRoot = path2.join(root, ".codiel", "runs");
  if (!fs2.existsSync(runsRoot))
    return [];
  const found = [];
  for (const d of fs2.readdirSync(runsRoot, { withFileTypes: true })) {
    if (!d.isDirectory())
      continue;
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
      process.stderr.write(`codiel: 壊れた state の run を飛ばしました: ${d.name}
`);
      if (direct)
        broken.push(d.name);
      continue;
    }
    if (r)
      found.push(r);
  }
  return found;
}
function findActiveRun(root) {
  let best = null;
  for (const r of allRuns(root)) {
    const st = r.state;
    if (r.legacy)
      continue;
    if (st.status !== "active" && st.status !== "awaiting_human")
      continue;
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
  if (!fs2.existsSync(file))
    return {};
  let cfg;
  try {
    cfg = JSON.parse(fs2.readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} を JSON として読めません`);
  }
  if (typeof cfg !== "object" || cfg === null || Array.isArray(cfg))
    throw new Error(`${file} は JSON のオブジェクトにしてください`);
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
  if (!(key in cfg))
    return fallback;
  const v = cfg[key];
  if (typeof v !== "string")
    throw new Error(`${key} は文字列にしてください`);
  if (v === "")
    throw new Error(`${key} に空文字列は指定できません`);
  if (path2.posix.isAbsolute(v) || path2.win32.isAbsolute(v))
    throw new Error(`${key} には repoRoot 相対のパスを書いてください: ${v}`);
  if (v.split(/[/\\]/).includes(".."))
    throw new Error(`${key} に .. のセグメントは使えません: ${v}`);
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
  if (parent.state.domainMode)
    st.domainMode = parent.state.domainMode;
  else
    delete st.domainMode;
  return st;
}
var ADJUST_ALLOWED = new Set([
  "get",
  "subs",
  "sub-reset",
  "sub-drop",
  "sub-update",
  "stop",
  "adjust-end",
  "wait-clear",
  "set-integration",
  "clear-test-edit"
]);

// src/hooks/guard-write.ts
var DOC_PHASES = new Set([
  "intent",
  "discuss",
  "design",
  "test-spec",
  "dev-plan",
  "intent-sync"
]);
var CODE_PHASES2 = new Set([
  "workflow",
  "test-code",
  "implement",
  "test-loop",
  "fix-loop"
]);
var TEST_GUARD_PHASES = new Set([
  "workflow",
  "implement",
  "test-loop",
  "fix-loop"
]);
var WORKTREE_REL_RE = /^(\.codiel\/worktrees\/[^/]+\/[^/]+)(?:\/(.*))?$/;
var INTENT_DOC_RE = /^docs\/intents\/[^/]+\.md$/i;
var INTENT_DOC_PHASES = new Set([
  null,
  "intent",
  "intent-sync",
  "triage",
  "finalize"
]);
var INTENT_DOMAIN_RE = /^docs\/intents\/domains\/.+/i;
var INTENT_DESIGN_RE = /^docs\/intents\/design\/.+/i;
function hasDanglingLink(abs) {
  let cur = abs;
  for (;; ) {
    try {
      if (!fs3.lstatSync(cur).isSymbolicLink())
        return false;
      try {
        fs3.realpathSync(cur);
        return false;
      } catch {
        return true;
      }
    } catch {
      const parent = path3.dirname(cur);
      if (parent === cur)
        return false;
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
      if (parent === dir)
        return abs;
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
  if (!underDir(repoRel, testsDir))
    return false;
  const rest = testsDir === "." ? repoRel : repoRel.slice(testsDir.length + 1);
  return /(^|\/)reports\//.test(rest);
}
function frontmatterTests(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---")
    return [];
  const unquote = (s) => s.trim().replace(/^(["'])(.*)\1$/, "$2");
  const tests = [];
  let inTests = false;
  for (const line of lines.slice(1)) {
    if (line.trim() === "---")
      break;
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (inTests && (item || line.trim() === "")) {
      if (item)
        tests.push(unquote(item[1]));
      continue;
    }
    const key = /^tests:\s*(.*)$/.exec(line);
    inTests = key !== null;
    const flow = key && /^\[(.*)\]$/.exec(key[1].trim());
    if (flow)
      tests.push(...flow[1].split(",").map(unquote).filter(Boolean));
  }
  return tests;
}
function recordedTests(testsRoot) {
  const found = new Set;
  const walk = (dir) => {
    if (!fs3.existsSync(dir))
      return;
    for (const e of fs3.readdirSync(dir, { withFileTypes: true })) {
      const p = path3.join(dir, e.name);
      if (e.isDirectory())
        walk(p);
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
  if (lines[0]?.trim() !== "---")
    return null;
  for (const line of lines.slice(1)) {
    if (line.trim() === "---")
      break;
    const m = /^parent:\s*(.+?)\s*$/.exec(line);
    if (m)
      return m[1].replace(/^(['"])(.*)\1$/, "$2");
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
  if (!filePath)
    pass();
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
  ].some((p) => STATE_JSON_PATH_RE.test(p) || isStateFile(p) && runsDirs.some((d) => p !== d && isUnder(p, d))))
    emit("deny", "state.json とサブの archive/*.json は codiel-state スクリプト経由でのみ変更できます(フェーズ飛ばし・ゲート偽装の防止)");
  const run = findActiveRun(mainRoot);
  if (run && (CODIEL_CONFIG_RE.test(abs) || CODIEL_CONFIG_RE.test(realpathOrAncestor(abs))))
    emit("deny", ".codiel/config.json は書き換えられません。run が active・awaiting_human の間、testsDir と runsDir を書き換えて、テストの保護と run の文書の確認を外すのを防ぐためです。変更するときは、利用者が自分で変更してください");
  if (!run)
    pass();
  const sub = subForPath(run.state, mainRoot, abs);
  if (run.state.status !== "active" && !sub)
    pass();
  let st = run.state;
  if (sub) {
    try {
      st = readSubState({ statePath: run.statePath, state: run.state }, sub.slug);
    } catch (e) {
      emit("ask", `サブ intent ${sub.slug} の state を読めないため、書き込みを判定できません(${e.message})。state を直さずに、人に state の不具合として知らせてください`);
    }
    if (typeof st !== "object" || st === null || typeof st.phases !== "object" || st.phases === null || st.phase !== null && typeof st.phases[st.phase] !== "object")
      emit("ask", `サブ intent ${sub.slug} の state の形が欠けているため、書き込みを判定できません。state を直さずに、人に state の不具合として知らせてください`);
    if (st.status !== "active")
      emit("ask", `サブ intent ${sub.slug} は進行中ではありません(status: ${st.status})。人の判断を待ってください。worktree への書き込みは、<plugin-root>/skills/orchestrating-runs/references/phase-workflow.md の「人への確認」で resume --sub を呼んだ後に行います`);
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
  const inside = [abs, absReal, physical].some((t) => roots.some((r) => isUnder(fold(t), r)));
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
  const worktreesReal = realpathOrAncestor(path3.join(mainRoot, ".codiel", "worktrees"));
  const relWorktrees = toPosix(path3.relative(worktreesReal, absReal));
  const viaWorktrees = relWorktrees !== ".." && !relWorktrees.startsWith("../") && !path3.isAbsolute(relWorktrees);
  const wt = WORKTREE_REL_RE.exec(toPosix(path3.relative(mainReal, absReal))) ?? (viaWorktrees ? WORKTREE_REL_RE.exec(`.codiel/worktrees/${relWorktrees}`) : null);
  const worktreeRoot = wt ? isUnder(absReal, path3.join(mainReal, wt[1])) ? path3.join(mainReal, wt[1]) : path3.join(worktreesReal, wt[1].slice(".codiel/worktrees/".length)) : null;
  const codielRel = wt ? wt[2] ?? "" : toPosix(path3.relative(mainRoot, abs));
  const repoRel = wt ? wt[2] ?? "" : toPosix(path3.relative(repoRoot, absReal));
  if (sub && phase === null)
    emit("ask", `サブ intent ${sub.slug} は、まだフェーズを始めていません。worktree への書き込みは、start-phase の後に行います`);
  if (!sub && run.state.intent === repoRel)
    pass();
  if (run.state.mode === "workflow") {
    if ((run.state.subs ?? []).some((e) => e.intent === repoRel))
      pass();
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
    if (phase === "intent-sync")
      pass();
    emit("ask", `設計資料(${repoRel})への書き込みは intent-sync フェーズの担当です(現在のフェーズ: ${phase})`);
  }
  if (INTENT_DOMAIN_RE.test(repoRel)) {
    if (phase === "intent-sync")
      pass();
    if (st.phases.triage?.status === "passed" && !sub)
      pass();
    emit("ask", `持続層(${repoRel})への書き込みは intent-sync フェーズの担当です(現在のフェーズ: ${phase})`);
  }
  if (INTENT_DOC_RE.test(repoRel)) {
    if (INTENT_DOC_PHASES.has(phase))
      pass();
    emit("ask", `intent 文書(${repoRel})への書き込みはこのフェーズでは想定していません(現在のフェーズ: ${phase})。${sub ? "サブでは書かずに、報告で返してください" : "run の外の intent 文書を書けるのは、フェーズを始める前と intent・intent-sync・triage・finalize です"}`);
  }
  if (phase === null || DOC_PHASES.has(phase) && phase !== "intent-sync")
    pass();
  if (phase === "intent-sync") {
    if (codielRel.startsWith(".codiel/") || codielRel.startsWith("docs/"))
      pass();
    if (config && (underDir(repoRel, config.testsDir) || underDir(repoRel, config.runsDir)))
      pass();
    emit("ask", `文書フェーズ(${phase})中にコード領域 ${codielRel} へ書き込もうとしています。intent-sync は test-loop の後なので、ここで変えたコードはテストを経ずに PR へ出ます。書かずに、人に知らせてください。コードの変更なら、どのフェーズへ戻すかは人が決めます`);
  }
  if (CODE_PHASES2.has(phase)) {
    if (TEST_GUARD_PHASES.has(phase)) {
      if (!config)
        emit("ask", `.codiel/config.json が不正なため、${phase} 中の書き込みがテストの保護に当たるか判定できません(${configError})。run の間は AI が config.json を書き換えられないので、人に直してもらってください`);
      const testsDir = config.testsDir;
      const testEdit = (phase === "test-loop" || phase === "fix-loop") && st.testEdit === true;
      if (!testEdit && (underDir(repoRel, testsDir) && /(^|\/)(spec|cases)\.md$/.test(repoRel) || recordedTests(path3.join(sub && worktreeRoot ? worktreeRoot : repoRoot, testsDir)).has(repoRel)))
        emit("ask", `テスト(${repoRel})の変更は test-spec と test-code フェーズの担当です(${phase} 中の変更は改竄の疑い)。テストを変えずに実装を直してください。test-loop で原因がテスト側にあると確かめた broken と、fix-loop でテストに向く所見は、set-test-edit で保護を外してから書き、書き終えたら clear-test-edit で戻します。それ以外でテストの誤りが疑われるときは、書き換えずに人に知らせてください`);
    }
    if (!config)
      emit("ask", `.codiel/config.json が不正なため、${phase} 中の書き込みが run の文書(runsDir)に当たるか判定できません(${configError})。run の間は AI が config.json を書き換えられないので、人に直してもらってください`);
    if (underDir(repoRel, config.runsDir) && !isE2eReport(repoRel, config.testsDir))
      emit("ask", `run の文書(${repoRel})は文書フェーズで書きます(${phase} 中の変更は想定外)。run の文書は書き換えずに、誤りを人に知らせてください。委譲先の担当は、報告で返します`);
    pass();
  }
  if (codielRel.startsWith(".codiel/"))
    pass();
  emit("ask", `フェーズ ${phase} 中の ${codielRel} への書き込みは想定外です。test-loop と review を経ずに PR へ出る変更になります。pr・review では fix-loop の所見として直し、triage・finalize では人に伝えて adjust で直してください`);
} catch (e) {
  emit("ask", `guard-write の内部エラー(フェイルクローズド): ${e.message}。hook の不具合として人に知らせてください`);
}
export {
  isE2eReport
};
