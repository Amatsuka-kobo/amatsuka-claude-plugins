#!/usr/bin/env node

// src/hooks/allow-run-write.ts
import path3 from "node:path";

// src/codiel-state.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/hooks/lib.ts
import fs from "node:fs";
import path from "node:path";
async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin)
    data += chunk;
  return JSON.parse(data);
}
function pass() {
  process.exit(0);
}
function hasDanglingLink(abs) {
  let cur = abs;
  for (;; ) {
    try {
      if (!fs.lstatSync(cur).isSymbolicLink())
        return false;
      try {
        fs.realpathSync(cur);
        return false;
      } catch {
        return true;
      }
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur)
        return false;
      cur = parent;
    }
  }
}
var STATE_JSON_PATH_RE = /[/\\]\.codiel[/\\]runs[/\\].+[/\\](state\.json|archive[/\\][^/\\]+\.json)$/iu;
function isUnder(p, dir) {
  const rel = path.relative(dir, p);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}
function resolvePhysicalPath(base, p) {
  const joined = path.isAbsolute(p) ? p : `${base}${path.sep}${p}`;
  const { root } = path.parse(joined);
  let cur = path.resolve(base, root);
  for (const seg of joined.slice(root.length).split(/[/\\]+/)) {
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
var LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/;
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
var isUnfinished = (st) => st.status === "active" || st.status === "awaiting_human";
function isForeignRun(root, state) {
  if (typeof state.worktreeRoot !== "string")
    return false;
  const same = (a, b) => {
    const [x, y] = [a, b].map((p) => fs2.statSync(p, { bigint: true }));
    return x.dev === y.dev && x.ino === y.ino;
  };
  const runsOf = (dir) => path2.join(dir, ".codiel", "runs");
  try {
    return !same(path2.join(state.worktreeRoot, ".codiel"), path2.join(root, ".codiel")) && same(runsOf(state.worktreeRoot), runsOf(root));
  } catch {
    return false;
  }
}
function findActiveRun(root) {
  let best = null;
  for (const r of allRuns(root)) {
    const st = r.state;
    if (r.legacy)
      continue;
    if (!isUnfinished(st) || isForeignRun(root, st))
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
var ADJUST_ALLOWED = new Set([
  "get",
  "subs",
  "sub-reset",
  "sub-drop",
  "sub-update",
  "stop",
  "adjust-end",
  "wait-clear",
  "claim",
  "set-integration",
  "clear-test-edit"
]);

// src/hooks/allow-run-write.ts
try {
  const input = await readStdin();
  const filePath = input.tool_input?.file_path;
  if (input.tool_name !== "Write" && input.tool_name !== "Edit")
    pass();
  if (input.permission_mode === "plan" || !filePath)
    pass();
  if (!path3.isAbsolute(filePath) || /(^|[/\\])\.\.([/\\]|$)/.test(filePath))
    pass();
  const cwd = input.cwd ?? process.cwd();
  if (path3.sep === "/" && `${cwd}${filePath}`.includes("\\"))
    pass();
  const mainRoot = findMainRoot(cwd);
  const run = findActiveRun(mainRoot);
  if (!run)
    pass();
  const recordDir = path3.join(".codiel", "runs", path3.basename(run.dir));
  const runDir = resolvePhysicalPath(mainRoot, run.dir);
  const abs = path3.normalize(filePath);
  const real = resolvePhysicalPath(cwd, abs);
  const allowed = runDir.endsWith(path3.sep + recordDir) && abs.includes(path3.sep + recordDir + path3.sep) && real !== runDir && isUnder(real, runDir) && !STATE_JSON_PATH_RE.test(real) && !/:|~\d|[. ]([/\\]|$)/.test(path3.relative(runDir, real)) && !hasDanglingLink(real);
  if (allowed)
    process.stdout.write(`${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: { behavior: "allow" }
      }
    })}
`);
} catch {
  pass();
}
