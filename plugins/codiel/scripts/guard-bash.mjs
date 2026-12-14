#!/usr/bin/env node

// src/hooks/guard-bash.ts
import { spawnSync } from "node:child_process";
import fs5 from "node:fs";
import os2 from "node:os";
import path5 from "node:path";

// src/codiel-state.ts
import fs3 from "node:fs";
import path3 from "node:path";

// src/hooks/lib.ts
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
function ghPostPhaseProblem(kind, state) {
  const phase = state.phase;
  if (kind === "issue")
    return phase === "triage" || state.adjust ? null : `Issue \u306E\u4F5C\u6210\u306F triage \u30D5\u30A7\u30FC\u30BA\u304B adjust \u306E\u9593\u3067\u306E\u307F\u5B9F\u884C\u3067\u304D\u307E\u3059(\u73FE\u5728: ${phase})`;
  if (state.adjust)
    return "adjust \u306E\u9593\u306F PR \u3092\u4F5C\u6210\u3067\u304D\u307E\u305B\u3093\u3002adjust \u3067\u5165\u308C\u305F\u30B3\u30DF\u30C3\u30C8\u3092 adjust-end \u306E\u691C\u67FB\u306E\u524D\u306B PR \u3078\u51FA\u3055\u306A\u3044\u305F\u3081\u3067\u3059\u3002adjust-end \u3067 adjust \u3092\u7D42\u3048\u3066\u304B\u3089\u4F5C\u6210\u3057\u3066\u304F\u3060\u3055\u3044";
  const testLoopPassed = state.phases["test-loop"]?.status === "passed";
  return phase === "pr" && testLoopPassed ? null : `PR \u4F5C\u6210\u306F pr \u30D5\u30A7\u30FC\u30BA\u304B\u3064 test-loop \u5408\u683C\u5F8C\u306E\u307F\u53EF\u80FD\u3067\u3059(\u73FE\u5728: ${phase}, test-loop passed: ${testLoopPassed})`;
}
var PUSH_FALSE_POSITIVE_HINT = 'push \u306E\u3064\u3082\u308A\u304C\u7121\u3044\u306E\u306B\u62D2\u307E\u308C\u305F\u3068\u304D(\u30B3\u30DF\u30C3\u30C8\u30E1\u30C3\u30BB\u30FC\u30B8\u30FB\u691C\u7D22\u306E\u8A9E\u30FB\u5F15\u6570\u306E\u5024\u306B git \u3068 push \u304C\u4E26\u3076\u3068\u304D\u3001\u8A9E\u306B git-push \u3092\u542B\u3080\u3068\u304D)\u306F\u3001\u30E1\u30C3\u30BB\u30FC\u30B8\u3092 Write \u30C4\u30FC\u30EB\u3067\u30D5\u30A1\u30A4\u30EB\u306B\u66F8\u3044\u3066 -F \u3067\u6E21\u3059\u304B\u3001\u691C\u7D22\u306E\u8A9E\u3092\u5206\u3051\u3066(`grep "git[ ]push"` \u306A\u3069)\u66F8\u304D\u76F4\u3059\u304B\u3001\u5F15\u6570\u306E\u5024\u3084\u30D6\u30E9\u30F3\u30C1\u540D\u304B\u3089 git \u3068 push \u306E\u4E26\u3073\u3092\u5916\u3057\u3066\u304F\u3060\u3055\u3044';
function pushPhaseProblem(state) {
  if (state.adjust)
    return `adjust \u306E\u9593\u306F push \u3067\u304D\u307E\u305B\u3093\u3002adjust \u3067\u5165\u308C\u305F\u30B3\u30DF\u30C3\u30C8\u3092 adjust-end \u306E\u691C\u67FB\u306E\u524D\u306B PR \u3078\u51FA\u3055\u306A\u3044\u305F\u3081\u3067\u3059\u3002adjust-end \u3067 adjust \u3092\u7D42\u3048\u3066\u304B\u3089 push \u3057\u3066\u304F\u3060\u3055\u3044\u3002${PUSH_FALSE_POSITIVE_HINT}`;
  const phase = state.phase;
  return ["pr", "fix-loop", "triage", "finalize"].includes(phase) && state.phases["test-loop"]?.status === "passed" ? null : `push \u306F pr\u30FBfix-loop\u30FBtriage\u30FBfinalize \u306E\u30D5\u30A7\u30FC\u30BA\u3067\u3001test-loop \u306E\u5408\u683C\u306E\u5F8C\u306B\u3060\u3051\u5B9F\u884C\u3067\u304D\u307E\u3059(\u73FE\u5728: ${phase})\u3002${PUSH_FALSE_POSITIVE_HINT}`;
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

// src/raguel-records.ts
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
var DEFAULT_CASES_DIR = "~/.raguel";
function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function readJsonObject(file) {
  let parsed;
  try {
    parsed = JSON.parse(fs2.readFileSync(file, "utf8"));
  } catch {
    throw new Error(`Raguel \u306E\u8A2D\u5B9A ${file} \u3092 JSON \u3068\u3057\u3066\u8AAD\u3081\u307E\u305B\u3093`);
  }
  if (!isObject(parsed))
    throw new Error(
      `Raguel \u306E\u8A2D\u5B9A ${file} \u306F JSON \u306E\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u306B\u3057\u3066\u304F\u3060\u3055\u3044`
    );
  return parsed;
}
function readStorage(mainRoot) {
  let raguel;
  const env = process.env.RAGUEL_CONFIG;
  if (env) raguel = readJsonObject(env);
  else {
    const file = path2.join(mainRoot, ".codiel", "config.json");
    if (!fs2.existsSync(file)) return {};
    raguel = readJsonObject(file).raguel;
    if (raguel === void 0) return {};
    if (!isObject(raguel))
      throw new Error(`${file} \u306E raguel \u306F JSON \u306E\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u306B\u3057\u3066\u304F\u3060\u3055\u3044`);
  }
  const storage = raguel.storage;
  if (storage === void 0) return {};
  if (!isObject(storage))
    throw new Error("raguel.storage \u306F JSON \u306E\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u306B\u3057\u3066\u304F\u3060\u3055\u3044");
  const text = (key) => {
    const v = storage[key];
    if (v === void 0) return void 0;
    if (typeof v !== "string")
      throw new Error(`raguel.storage.${key} \u306F\u6587\u5B57\u5217\u306B\u3057\u3066\u304F\u3060\u3055\u3044`);
    return v;
  };
  return { casesDir: text("casesDir"), projectId: text("projectId") };
}
function resolveCasesDir(mainRoot, configured) {
  const dir = configured || DEFAULT_CASES_DIR;
  if (dir === "~") return path2.resolve(os.homedir());
  if (dir.startsWith("~/") || dir.startsWith("~\\"))
    return path2.resolve(os.homedir(), dir.slice(2));
  return path2.resolve(mainRoot, dir);
}
function realpathOrResolve(p) {
  try {
    return fs2.realpathSync(p);
  } catch {
    return path2.resolve(p);
  }
}
function gitCommonDir(dir) {
  try {
    const out = execFileSync(
      "git",
      ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    ).trim();
    return out ? realpathOrResolve(out) : null;
  } catch {
    return null;
  }
}
function resolveProjectId(projectRoot, storageProjectId) {
  if (storageProjectId) return storageProjectId;
  const common = gitCommonDir(projectRoot);
  const base = common ?? realpathOrResolve(projectRoot);
  let name;
  if (common === null) name = path2.basename(base);
  else if (path2.basename(base) === ".git")
    name = path2.basename(path2.dirname(base));
  else name = path2.basename(base).replace(/\.git$/, "");
  const hash = createHash("sha256").update(base).digest("hex").slice(0, 12);
  return `${name}-${hash}`;
}
function resolveRaguelStore(mainRoot) {
  const storage = readStorage(mainRoot);
  const casesDir = resolveCasesDir(mainRoot, storage.casesDir);
  const projectId = resolveProjectId(mainRoot, storage.projectId);
  return {
    casesDir,
    projectId,
    projectDir: path2.join(casesDir, "cases", projectId)
  };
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
function readState(p) {
  const st = JSON.parse(fs3.readFileSync(p, "utf8"));
  if (st.version === 2 && st.phases && !("workflow" in st.phases))
    st.phases.workflow = {
      status: "passed",
      attempts: 0,
      evaluationId: null,
      verdict: "SKIPPED",
      note: "workflow \u30D5\u30A7\u30FC\u30BA\u306E\u5C0E\u5165\u524D\u306E run"
    };
  if (st.version === 2 && st.phases && !("adjust" in st.phases))
    st.phases.adjust = st.mode === "sub" || st.phases.finalize?.status === "passed" ? {
      status: "passed",
      attempts: 0,
      evaluationId: null,
      verdict: "SKIPPED",
      note: "adjust \u30D5\u30A7\u30FC\u30BA\u306E\u5C0E\u5165\u524D\u306E run"
    } : {
      status: "pending",
      attempts: 0,
      evaluationId: null,
      verdict: null,
      note: null
    };
  return st;
}
function runDir(root, slug) {
  return path3.join(root, ".codiel", "runs", slug);
}
function runStatePath(root, slug) {
  return path3.join(runDir(root, slug), "state.json");
}
function legacyRun(root, slug) {
  const dir = runDir(root, slug);
  if (!fs3.existsSync(dir)) return null;
  const ns = fs3.readdirSync(dir).filter((d) => /^try-\d+$/.test(d)).map((d) => Number(d.slice(4))).sort((a, b) => b - a);
  for (const n of ns) {
    const p = path3.join(dir, `try-${n}`, "state.json");
    if (fs3.existsSync(p))
      return { statePath: p, state: readState(p), legacy: true };
  }
  return null;
}
function readRun(root, slug) {
  const p = runStatePath(root, slug);
  if (fs3.existsSync(p)) return { statePath: p, state: readState(p) };
  return legacyRun(root, slug);
}
function allRuns(root, broken = []) {
  const runsRoot = path3.join(root, ".codiel", "runs");
  if (!fs3.existsSync(runsRoot)) return [];
  const found = [];
  for (const d of fs3.readdirSync(runsRoot, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    let r = null;
    let isBroken = false;
    try {
      r = readRun(root, d.name);
      isBroken = r !== null && (typeof r.state.phases !== "object" || !r.state.phases);
    } catch {
      isBroken = true;
    }
    const direct = fs3.existsSync(path3.join(runsRoot, d.name, "state.json"));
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
        dir: path3.dirname(r.statePath),
        statePath: r.statePath,
        state: st
      };
  }
  return best;
}
function stoppedAdjustRuns(root) {
  const broken = [];
  const runs = allRuns(root, broken).flatMap(
    (r) => !r.legacy && r.state.status === "stopped" && r.state.adjustBaseHead ? [{ runId: r.state.runId }] : []
  );
  return [...runs, ...broken.map((runId) => ({ runId }))];
}
var STOPPED_ADJUST_GUIDE = "\u81EA\u5206\u3067 codiel-state reopen \u3092\u547C\u3070\u305A\u306B\u3001\u4EBA\u3078\u4F1D\u3048\u3066\u304F\u3060\u3055\u3044\u3002\u89E3\u9664\u3059\u308B\u306B\u306F\u3001\u4EBA\u304C\u305D\u306E run \u306E intent \u306E\u30D1\u30B9\u3067 /codiel:run \u3092\u5B9F\u884C\u3057\u3066\u518D\u958B\u3057(\u623B\u308A\u5148\u306F\u4EBA\u304C\u6C7A\u3081\u308B)\u3001adjust-end \u3067 adjust \u3092\u7D42\u3048\u307E\u3059\u3002adjust \u306E\u9014\u4E2D\u3067 stop \u3059\u308B\u3068\u3001\u307E\u305F\u540C\u3058\u62D2\u5426\u306B\u623B\u308A\u307E\u3059\u3002\u305D\u306E run \u3092\u518D\u958B\u305B\u305A\u306B\u6368\u3066\u308B\u3068\u304D\u306F\u3001codiel-state reopen --slug <slug> --to <adjust \u4EE5\u5916\u306E\u30D5\u30A7\u30FC\u30BA> \u306E\u5F8C\u306B stop \u3067\u6B62\u3081\u307E\u3059(adjustBaseHead \u304C\u6D88\u3048\u308B)\u3002\u6B62\u3081\u305F adjust \u306E run \u304C2\u3064\u4EE5\u4E0A\u3042\u308B\u3068\u304D\u306F\u30011\u3064\u305A\u3064\u3053\u306E\u3069\u3061\u3089\u304B\u3067\u7247\u4ED8\u3051\u307E\u3059\u3002state.json \u3092\u8AAD\u3081\u306A\u3044 run \u3082\u3001\u6B62\u3081\u305F adjust \u306E run \u304B\u3092\u78BA\u304B\u3081\u3089\u308C\u306A\u3044\u306E\u3067\u6570\u3048\u307E\u3059\u3002\u305D\u306E run \u306E state \u3092\u4EBA\u304C\u76F4\u3059\u304B\u3001run \u306E\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u3092\u4EBA\u304C\u7247\u4ED8\u3051\u308B\u307E\u3067\u62D2\u307F\u307E\u3059";
function subDir(parent, sub) {
  return path3.join(path3.dirname(parent.statePath), "subs", sub);
}
function readSubState(parent, sub) {
  const st = readState(path3.join(subDir(parent, sub), "state.json"));
  st.integration = parent.state.integration;
  st.imageUpload = parent.state.imageUpload;
  st.knowledgeTarget = parent.state.knowledgeTarget;
  if (parent.state.domainMode) st.domainMode = parent.state.domainMode;
  else delete st.domainMode;
  return st;
}

// src/hooks/heredoc.ts
var ANY_HEREDOC_RE = /(?<!<)<<(?!<)(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|(\\)?([A-Za-z_]\w*))/g;
function isInertHeredoc(line, before, after, next) {
  if (/[;&|]/.test(after) || [...line.matchAll(ANY_HEREDOC_RE)].length !== 1)
    return false;
  if (/\\\s*$/.test(line) || /\\\s*$/.test(next ?? "")) return false;
  const m = before.match(/^\s*(?:git\s+add(?:\s+[\w./-]+)*\s*&&\s*)?(.*)$/s);
  const receiver = m?.[1] ?? "";
  const core = receiver.replace(
    /\s(?:-m|--message|--body)(?:\s+|=)"?\$\(\s*cat\s+$/,
    " "
  );
  if (/[;&|#\\'"`]|\$\(/.test(core)) return false;
  const head = receiver.trim().split(/\s+/);
  if (!(head[0] === "git" && ["commit", "tag"].includes(head[1] ?? "") || head[0] === "gh"))
    return false;
  if (/^\s*git\s+commit\b.*\s(?:-F|--file)(?:\s+|=)(?:-|\/dev\/stdin)(?=\s|$)/.test(
    receiver
  ))
    return after.trim() === "";
  if (/^\s*(?:git\s+(?:commit|tag)\b|gh\s).*\s(?:-m|--message|--body)(?:\s+|=)"?\$\(\s*cat\s+$/.test(
    receiver
  ))
    return after.trim() === "" && /^\s*\)"?\s*(?:$|(?:&&|;|\|\|)[^)"'`]*$)/.test(next ?? "");
  return false;
}
function withoutInertBodies(cmd) {
  const lines = cmd.split("\n");
  const firstLine = lines.findIndex((l) => l.trim() !== "");
  for (let i = 0; i < lines.length; i++) {
    const ms = [...lines[i].matchAll(ANY_HEREDOC_RE)];
    if (ms.length === 0) continue;
    let k = i;
    for (const m2 of ms) {
      const word = m2[2] ?? m2[3] ?? m2[5];
      const from = k;
      k = lines.findIndex(
        (l, j) => j > from && (m2[1] === "-" ? l.replace(/^\t+/, "") : l) === word
      );
      if (k === -1) return lines.join("\n");
    }
    const m = ms[0];
    const at = m.index ?? 0;
    const quoted = (m[2] !== void 0 || m[3] !== void 0 || m[4] !== void 0) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(m[2] ?? m[3] ?? m[5] ?? "");
    if (i === firstLine && quoted && ms.length === 1 && isInertHeredoc(
      lines[i],
      lines[i].slice(0, at),
      lines[i].slice(at + m[0].length),
      lines[k + 1]
    ))
      for (let j = i + 1; j < k; j++) lines[j] = "";
    i = k;
  }
  return lines.join("\n");
}

// src/hooks/runs.ts
import fs4 from "node:fs";
import path4 from "node:path";
var UNFINISHED = /* @__PURE__ */ new Set([
  "active",
  "awaiting_human",
  "awaiting_outcome",
  "stopped"
]);
function unfinishedRuns(root) {
  const runsRoot = path4.join(root, ".codiel", "runs");
  let dirs;
  try {
    dirs = fs4.readdirSync(runsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  return dirs.flatMap((d) => {
    if (!d.isDirectory()) return [];
    const direct = fs4.existsSync(path4.join(runsRoot, d.name, "state.json"));
    try {
      const r = readRun(root, d.name);
      if (r === null || r.legacy) return [];
      if (typeof r.state.phases !== "object" || r.state.phases === null)
        return direct ? [d.name] : [];
      return UNFINISHED.has(r.state.status) ? [d.name] : [];
    } catch {
      return direct ? [d.name] : [];
    }
  });
}

// src/hooks/guard-bash.ts
var SEGMENT_SPLIT_RE = /;|&&|&|\|\||\||\n/;
function joinContinuedLines(cmd) {
  return cmd.replace(/(?<!\\)((?:\\\\)*)\\\n/g, "$1");
}
var VALUE_TAKING_OPTS = [
  "-C",
  "--git-dir",
  "--work-tree",
  "-c",
  "--namespace",
  "--config-env",
  "--attr-source",
  "--super-prefix"
];
function isGitToken(tok) {
  const stripped = tok.replace(/^\(+/, "");
  return ["git", "hub"].includes(path5.basename(stripped));
}
function gitCommandsByTokens(cmd) {
  return parseCommands(cmd) ?? splitLoosely(cmd);
}
function gitCommandsByLines(cmd) {
  return joinContinuedLines(cmd).split(SEGMENT_SPLIT_RE).map(
    (segment) => segment.split(/\s+/).map(
      (tok) => tok.replace(/^<<<(?=.)/, "").replace(/^[("'`$]+|["'`)]+$/g, "")
    ).filter(Boolean)
  );
}
function findGitInvocations(commands) {
  const invocations = [];
  for (const tokens of commands) {
    let gitIdx = tokens.findIndex((tok) => isGitToken(tok));
    while (gitIdx !== -1) {
      let idx = gitIdx + 1;
      while (idx < tokens.length) {
        const tok = tokens[idx];
        if (!tok.startsWith("-")) break;
        const isValueOpt = VALUE_TAKING_OPTS.includes(tok) || VALUE_TAKING_OPTS.some((o) => tok.startsWith(`${o}=`));
        idx += isValueOpt && !tok.includes("=") ? 2 : 1;
      }
      const subcommand = tokens[idx];
      if (subcommand !== void 0) {
        invocations.push({ tokens, gitIdx, subIdx: idx, subcommand });
      }
      const rest = tokens.slice(gitIdx + 1).findIndex((tok) => isGitToken(tok));
      gitIdx = rest === -1 ? -1 : gitIdx + 1 + rest;
    }
  }
  return invocations;
}
function pushArgs(inv) {
  return inv.tokens.slice(inv.subIdx + 1);
}
function ghPrCreateTokens(cmd) {
  const out = [];
  for (const words of parseCommands(cmd) ?? splitLoosely(cmd)) {
    const start = words.findIndex((w) => w === "gh" || w.endsWith("/gh"));
    if (start === -1) continue;
    const tokens = expandShortFlags(
      words.slice(start),
      GH_POST_COMMANDS["pr create"]
    );
    const skip = (from) => {
      let idx = from;
      while (idx < tokens.length && tokens[idx].startsWith("-"))
        idx += GH_VALUE_OPTS.includes(tokens[idx]) ? 2 : 1;
      return idx;
    };
    const objIdx = skip(1);
    if (tokens[objIdx] === "pr" && ["create", "new"].includes(tokens[skip(objIdx + 1)]))
      out.push(tokens);
  }
  return out;
}
var FORCE_TOKENS = [
  "--force",
  "-f",
  "--force-with-lease",
  "--force-if-includes"
];
function isForceToken(tok) {
  return FORCE_TOKENS.includes(tok) || tok.startsWith("--force-with-lease=") || /^-[A-Za-z]*f[A-Za-z]*$/.test(tok) || tok.startsWith("+");
}
function hasForcePush(invocations) {
  return invocations.some(
    (inv) => inv.subcommand === "push" && pushArgs(inv).some(isForceToken)
  );
}
function isProtectedBranchDest(token) {
  const stripped = token.startsWith("+") ? token.slice(1) : token;
  const lastColon = stripped.lastIndexOf(":");
  const dest = lastColon === -1 ? stripped : stripped.slice(lastColon + 1);
  return dest === "main" || dest === "master" || dest === "refs/heads/main" || dest === "refs/heads/master";
}
function pushesToProtectedBranch(invocations) {
  return invocations.some(
    (inv) => inv.subcommand === "push" && pushArgs(inv).some((t) => !t.startsWith("-") && isProtectedBranchDest(t))
  );
}
var GENERATED_MARKER = "<!-- codiel:generated -->";
var GH_POST_COMMANDS = {
  "issue create": "abFlmpTtR",
  "issue comment": "bFR",
  "issue edit": "bFmtR",
  "pr create": "aBbFHlmprTtR",
  "pr comment": "bFR",
  "pr edit": "BbFmtR",
  "pr review": "bFR",
  api: "FHXfpqt"
};
var FILL_FLAGS = ["--fill", "-f", "--fill-first", "--fill-verbose"];
var TEMPLATE_FLAGS = ["--template", "-T"];
var AUTO_BODY_FLAGS = {
  "pr create": [...FILL_FLAGS, ...TEMPLATE_FLAGS],
  "issue create": TEMPLATE_FLAGS
};
var WEB_FLAGS = ["--web", "-w"];
function hasFlag(tokens, names) {
  return tokens.some(
    (tok) => names.some(
      (n) => tok === n || tok.startsWith(`${n}=`) || /^-[^-]$/.test(n) && tok.startsWith(n) && tok.length > 2
    )
  );
}
var GH_VALUE_OPTS = ["-R", "--repo"];
var HEREDOC_RE = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n\\$`]+)"|(\\?)([A-Za-z_]\w*))(?=[\s;&|)<>]|$)/;
var SHELLS = ["bash", "sh", "zsh", "dash", "ksh"];
function parseCommands(text) {
  const commands = [];
  const pending = [];
  let i = 0;
  let inArith = false;
  let unclosed = false;
  const readSubst = () => {
    const start = i;
    const backquote = text[i] === "`";
    const outer = inArith;
    inArith = text.startsWith("$((", i);
    i += backquote ? 1 : 2;
    parseList(backquote ? "`" : ")");
    inArith = outer;
    return text.slice(start, i);
  };
  const readDouble = () => {
    let out = "";
    i++;
    while (i < text.length && text[i] !== '"') {
      const c = text[i];
      if (c === "\\") {
        const next = text[i + 1] ?? "";
        if (next !== "\n") out += '$`"\\'.includes(next) ? next : c + next;
        i += 2;
      } else if (c === "`" || text.startsWith("$(", i)) out += readSubst();
      else {
        out += c;
        i++;
      }
    }
    if (i >= text.length) unclosed = true;
    i++;
    return out;
  };
  const readWord = (close) => {
    let out = "";
    while (i < text.length) {
      const c = text[i];
      const afterRedirect = /[<>]/.test(text[i - 1] ?? "") && !/["'\\]/.test(text[i - 2] ?? "");
      if (c === "&" && (afterRedirect || text[i + 1] === ">")) {
        out += c;
        i++;
        continue;
      }
      if (" 	\n;&|()".includes(c) || c === "`" && close === "`") break;
      if (c === "\\") {
        if (text[i + 1] !== "\n") out += text[i + 1] ?? "";
        i += 2;
      } else if (c === "'" || text.startsWith("$'", i)) {
        const from = c === "'" ? i + 1 : i + 2;
        let end = from;
        while (end < text.length && text[end] !== "'")
          end += c === "$" && text[end] === "\\" ? 2 : 1;
        if (end >= text.length) unclosed = true;
        out += text.slice(from, end);
        i = end + 1;
      } else if (c === '"') out += readDouble();
      else if (c === "`" || text.startsWith("$(", i)) out += readSubst();
      else {
        const m = c === "<" && !inArith && !/[\d)<]/.test(text[i - 1] ?? "") ? text.slice(i).match(HEREDOC_RE) : null;
        if (m)
          pending.push({
            word: m[2] ?? m[3] ?? m[5],
            dash: m[1] === "-",
            quoted: m[5] === void 0 || m[4] === "\\"
          });
        const s = m ? m[0] : c;
        out += s;
        i += s.length;
      }
    }
    return out;
  };
  const skipHeredocBodies = () => {
    for (const { word, dash, quoted } of pending.splice(0)) {
      const lines = text.slice(i).split("\n");
      const k = lines.findIndex(
        (l) => (dash ? l.replace(/^\t+/, "") : l) === word
      );
      if (k === -1) return;
      let bodyEnd = i;
      for (const l of lines.slice(0, k)) bodyEnd += l.length + 1;
      while (!quoted && i < bodyEnd) {
        if (text[i] === "\\") i += 2;
        else if (text[i] === "`" || text.startsWith("$(", i)) readSubst();
        else i++;
      }
      i = Math.max(i, bodyEnd + lines[k].length + 1);
    }
  };
  const parseList = (close) => {
    let words = [];
    let depth = 0;
    let closed = false;
    const flush = () => {
      if (words.length > 0) commands.push(words);
      words = [];
    };
    while (i < text.length) {
      const c = text[i];
      if (c === close && (close === "`" || depth === 0)) {
        closed = true;
        i++;
        break;
      }
      if (c === "\\" && text[i + 1] === "\n") i += 2;
      else if (c === " " || c === "	") i++;
      else if (c === "&" && text[i + 1] === ">") words.push(readWord(close));
      else if (";&|()\n".includes(c)) {
        flush();
        if (c === "(") depth++;
        if (c === ")") depth--;
        i++;
        if (c === "\n") skipHeredocBodies();
      } else if (c === "#") {
        const eol = text.indexOf("\n", i);
        i = eol === -1 ? text.length : eol;
      } else words.push(readWord(close));
    }
    flush();
    if (close !== void 0 && !closed) unclosed = true;
  };
  parseList();
  if (unclosed) return void 0;
  for (const words of [...commands]) {
    const shellAt = words.findIndex((w) => SHELLS.includes(path5.basename(w)));
    const envAt = words.findIndex((w) => path5.basename(w) === "env");
    for (let k = 1; k < words.length; k++) {
      const prev = words[k - 1];
      if (envAt !== -1 && envAt < k) {
        const split = ["-S", "--split-string"].includes(prev) ? words[k] : /^(--split-string=|-S)(.+)$/.exec(words[k])?.[2];
        if (split !== void 0) {
          const inner2 = parseCommands(split);
          if (inner2 === void 0) return void 0;
          commands.push(...inner2);
          continue;
        }
      }
      if (prev !== "eval" && !(shellAt !== -1 && shellAt < k - 1 && /^-\w*c$/.test(prev)))
        continue;
      const inner = parseCommands(words[k]);
      if (inner === void 0) return void 0;
      commands.push(...inner);
    }
  }
  return commands;
}
function splitLoosely(cmd) {
  const commands = [];
  for (const segment of joinContinuedLines(cmd).split(SEGMENT_SPLIT_RE)) {
    let words = [];
    for (const tok of segment.split(/\s+/)) {
      const bare = tok.replace(/^[("'`$]+|["'`)]+$/g, "");
      const ghWord = bare.replace(/^[A-Za-z_]\w*\+?=[("'`$]*/, "");
      if (ghWord === "gh" || ghWord.endsWith("/gh")) {
        commands.push(words);
        words = [ghWord];
        continue;
      }
      if (bare !== "") words.push(bare);
    }
    commands.push(words);
  }
  return commands;
}
function expandShortFlags(tokens, valueShorts) {
  return tokens.flatMap((tok) => {
    if (!/^-[A-Za-z]./.test(tok)) return [tok];
    const out = [];
    for (let i = 1; i < tok.length; i++) {
      if (!/[A-Za-z]/.test(tok[i])) {
        out[out.length - 1] += tok.slice(i);
        break;
      }
      if (valueShorts.includes(tok[i])) {
        out.push(`-${tok.slice(i)}`);
        break;
      }
      out.push(`-${tok[i]}`);
    }
    return out;
  });
}
function findGhInvocations(cmd) {
  return ghInvocationsOf(parseCommands(cmd) ?? splitLoosely(cmd));
}
function ghInvocationsOf(commands) {
  const invocations = [];
  for (const words of commands) {
    const start = words.findIndex((w) => w === "gh" || w.endsWith("/gh"));
    if (start === -1) continue;
    const tokens = words.slice(start);
    const skipOptions = (from) => {
      let idx = from;
      while (idx < tokens.length && tokens[idx].startsWith("-"))
        idx += GH_VALUE_OPTS.includes(tokens[idx]) ? 2 : 1;
      return idx;
    };
    const objIdx = skipOptions(1);
    const object = tokens[objIdx];
    const command = object === "api" ? "api" : `${object} ${tokens[skipOptions(objIdx + 1)]}`;
    const valueShorts = GH_POST_COMMANDS[command];
    if (valueShorts !== void 0)
      invocations.push({
        command,
        tokens: expandShortFlags(tokens, valueShorts)
      });
  }
  return invocations;
}
function flagAt(tokens, i, names) {
  const tok = tokens[i];
  for (const n of names) {
    if (tok === n) return tokens[i + 1] ?? "";
    if (tok.startsWith(`${n}=`)) return tok.slice(n.length + 1);
    if (/^-[^-]$/.test(n) && tok.startsWith(n) && tok.length > 2)
      return tok.slice(2);
  }
  return void 0;
}
function flagValues(tokens, names) {
  const values = [];
  for (let i = 0; i < tokens.length; i++) {
    const value = flagAt(tokens, i, names);
    if (value === void 0) continue;
    values.push(value);
    if (names.includes(tokens[i])) i++;
  }
  return values;
}
function hasCodielLabel({ tokens }) {
  return flagValues(tokens, ["--label", "-l"]).flatMap((v) => v.split(",")).some((v) => v.trim() === "codiel");
}
function readBodyFile(flag, file, cwd) {
  if (file === "-")
    emit(
      "deny",
      `${flag} \u306B - (\u6A19\u6E96\u5165\u529B)\u306F\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093\u3002\u672C\u6587\u3092\u30D5\u30A1\u30A4\u30EB\u306B\u66F8\u304D\u3001\u30D1\u30B9\u3067\u6E21\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
    );
  try {
    return fs5.readFileSync(path5.resolve(cwd, file), "utf8");
  } catch {
    return emit("deny", `${flag} \u306E\u30D5\u30A1\u30A4\u30EB\u3092\u8AAD\u307F\u8FBC\u3081\u307E\u305B\u3093: ${file}`);
  }
}
function denyMissingMarker(command, rawFileRef = false) {
  const hint = rawFileRef ? "\u3002`-f` \u306F\u5024\u3092\u305D\u306E\u307E\u307E\u9001\u308A\u307E\u3059\u3002\u30D5\u30A1\u30A4\u30EB\u306E\u4E2D\u8EAB\u3092\u672C\u6587\u306B\u3059\u308B\u306B\u306F `-F body=@<\u30D1\u30B9>` \u3092\u4F7F\u3063\u3066\u304F\u3060\u3055\u3044" : "";
  return emit(
    "deny",
    `gh ${command} \u306E\u672C\u6587\u306B \`${GENERATED_MARKER}\` \u3092\u542B\u3081\u3066\u6295\u7A3F\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044${hint}`
  );
}
function readGhPost({ command, tokens }) {
  if ((command === "pr create" || command === "issue create") && hasFlag(tokens, WEB_FLAGS))
    emit(
      "deny",
      `gh ${command} \u306E --web / -w \u306F\u4F7F\u3048\u307E\u305B\u3093\u3002Web \u306E\u4F5C\u6210\u753B\u9762\u3067\u306E\u6295\u7A3F\u306F\u672C\u6587\u3092\u691C\u67FB\u3067\u304D\u306A\u3044\u305F\u3081\u3067\u3059\u3002\u30DE\u30FC\u30AB\u30FC\u4ED8\u304D\u306E\u672C\u6587\u3092 --body-file \u3067\u6E21\u3057\u3066\u4F5C\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
    );
  const inline = flagValues(tokens, ["--body", "-b"]);
  const files = flagValues(tokens, ["--body-file", "-F"]).map((p) => ({
    flag: "--body-file",
    path: p
  }));
  if (inline.length === 0 && files.length === 0) {
    const autoFlags = AUTO_BODY_FLAGS[command];
    if (autoFlags && hasFlag(tokens, autoFlags))
      emit(
        "deny",
        `gh ${command} \u306E --fill \u7CFB\u30FB--template/-T \u306F\u672C\u6587\u3092\u691C\u67FB\u3067\u304D\u307E\u305B\u3093\u3002\u30DE\u30FC\u30AB\u30FC\u4ED8\u304D\u306E\u672C\u6587\u3092 --body-file \u3067\u6E21\u3057\u3066\u4F5C\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    return void 0;
  }
  return { command, inline, files };
}
function ghApiMethod(tokens) {
  const explicit = flagValues(tokens, ["--method", "-X"]).at(-1);
  if (explicit !== void 0) return explicit.toUpperCase();
  return flagValues(tokens, ["--raw-field", "-f", "--field", "-F", "--input"]).length > 0 ? "POST" : "GET";
}
function readGhApiPost(tokens) {
  const method = ghApiMethod(tokens);
  if (!["POST", "PATCH", "PUT"].includes(method)) return void 0;
  const fields = [
    ...flagValues(tokens, ["--raw-field", "-f"]).map((value) => ({
      typed: false,
      value
    })),
    ...flagValues(tokens, ["--field", "-F"]).map((value) => ({
      typed: true,
      value
    }))
  ];
  const inputs = flagValues(tokens, ["--input"]);
  const post = { command: "api", inline: [], files: [] };
  for (const { typed, value } of fields) {
    const eq = value.indexOf("=");
    const key = eq === -1 ? value : value.slice(0, eq);
    if (key !== "body" && !key.endsWith("[body]")) continue;
    const val = value.slice(eq + 1);
    if (typed && val.startsWith("@"))
      post.files.push({ flag: "-F", path: val.slice(1) });
    else post.inline.push(val);
  }
  for (const input of inputs) post.files.push({ flag: "--input", path: input });
  return post.inline.length > 0 || post.files.length > 0 ? post : void 0;
}
function denyRewrittenBodyFile(posts, text) {
  const paths = posts.flatMap((p) => p.files.map((f) => f.path)).filter((p) => p !== "" && p !== "-");
  for (const p of new Set(paths))
    if (text.split(p).length - 1 > paths.filter((x) => x === p).length)
      emit(
        "deny",
        `\u672C\u6587\u30D5\u30A1\u30A4\u30EB ${p} \u306E\u30D1\u30B9\u304C\u3001\u540C\u3058\u30B3\u30DE\u30F3\u30C9\u306E\u4E2D\u3067\u672C\u6587\u306E\u30D5\u30E9\u30B0\u306E\u5024\u4EE5\u5916\u306B\u3082\u73FE\u308C\u307E\u3059\u3002\u30D5\u30C3\u30AF\u306F\u5B9F\u884C\u524D\u306E\u30D5\u30A1\u30A4\u30EB\u3092\u691C\u67FB\u3059\u308B\u306E\u3067\u3001\u672C\u6587\u306F Write \u30C4\u30FC\u30EB\u3067\u5225\u540D\u306E\u30D5\u30A1\u30A4\u30EB\u306B\u66F8\u304D\u3001\u5225\u306E Bash \u547C\u3073\u51FA\u3057\u3067 --body-file \u3067\u6E21\u3057\u3066\u304F\u3060\u3055\u3044`
      );
}
function checkGeneratedMarker(invocations, cmd, cwd) {
  const posts = [];
  for (const inv of invocations) {
    const post = inv.command === "api" ? readGhApiPost(inv.tokens) : readGhPost(inv);
    if (post) posts.push(post);
  }
  if (posts.length >= 2 && posts.some((p) => p.inline.length > 0))
    emit(
      "deny",
      "1 \u3064\u306E\u30B3\u30DE\u30F3\u30C9\u306B\u672C\u6587\u4ED8\u304D\u306E\u6295\u7A3F\u304C\u8907\u6570\u3042\u308A\u3001\u672C\u6587\u3092\u5F15\u6570\u3067\u6E21\u3059\u3082\u306E\u304C\u3042\u308A\u307E\u3059\u3002\u30DE\u30FC\u30AB\u30FC\u306F\u30B3\u30DE\u30F3\u30C9\u5168\u4F53\u3067\u63A2\u3059\u306E\u3067\u3001\u6295\u7A3F\u306F 1 \u56DE\u306E Bash \u547C\u3073\u51FA\u3057\u306B 1 \u3064\u306B\u3057\u3066\u304F\u3060\u3055\u3044\u3002\u672C\u6587\u306F Write \u30C4\u30FC\u30EB\u3067\u66F8\u3044\u305F\u30D5\u30A1\u30A4\u30EB\u3092 --body-file(gh api \u3067\u306F -F body=@<\u30D1\u30B9>)\u3067\u6E21\u3057\u3066\u304F\u3060\u3055\u3044"
    );
  denyRewrittenBodyFile(posts, joinContinuedLines(cmd));
  for (const { command, inline, files } of posts) {
    const missing = inline.length + files.length >= 2 ? inline.some((body) => !body.includes(GENERATED_MARKER)) : inline.length === 1 && !cmd.includes(GENERATED_MARKER);
    if (missing)
      denyMissingMarker(
        command,
        command === "api" && inline.some((body) => body.startsWith("@"))
      );
    for (const { flag, path: file } of files) {
      const content = readBodyFile(flag, file, cwd);
      const needsMarker = flag !== "--input" || /"body"\s*:/.test(content);
      if (needsMarker && !content.includes(GENERATED_MARKER))
        denyMissingMarker(command);
    }
  }
}
function redirectsTo(commands, ci, hit) {
  const words = commands[ci];
  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi];
    for (let p = w.indexOf(">"); p !== -1; ) {
      const from = p + (w[p + 1] === ">" ? 2 : 1);
      const dest = w.slice(from).split(/[<>]/)[0];
      const target = dest !== "" ? dest : wi + 1 < words.length ? words[wi + 1] : commands[ci + 1]?.[0];
      if (hit(target)) return true;
      p = w.indexOf(">", from);
    }
  }
  return false;
}
function teeOrSedWrites(words, hit) {
  const args = [];
  for (let k = 0; k < words.length; k++) {
    const op = words[k].search(/[<>]/);
    if (op === -1) args.push(words[k]);
    else if (op > 0) args.push(words[k].slice(0, op));
    else if (/^[<>]+$/.test(words[k])) k++;
  }
  const after = (name) => {
    const at = args.findIndex((a) => path5.basename(a) === name);
    return at === -1 ? [] : args.slice(at + 1);
  };
  const sedArgs = after("sed");
  return after("tee").some(hit) || sedArgs.some((a) => /^(-[A-Za-z]*i|--in-place)/.test(a)) && sedArgs.some(hit);
}
var STATE_JSON_RE = /\.codiel\/runs\/\S*(state\.json|\/archive\/[^/\s]+\.json)/;
var STATE_FILE_COMMANDS = ["rm", "mv", "cp", "ln", "install", "dd"];
var MAX_CWD_CANDIDATES = 256;
function cdTargets(commands) {
  return commands.flatMap((words) => {
    if (!["cd", "pushd"].includes(words[0])) return [];
    const dir = words.slice(1).find((w) => !w.startsWith("-"));
    return dir === void 0 ? [] : [dir];
  });
}
function cwdCandidatesOf(commands, cwd) {
  const out = /* @__PURE__ */ new Set([cwd]);
  for (const dir of cdTargets(commands)) {
    for (const c of [...out]) {
      out.add(path5.resolve(c, expandHome(dir)));
      out.add(resolvePhysicalPath(c, expandHome(dir)));
      if (out.size > MAX_CWD_CANDIDATES) return null;
    }
  }
  return [...out];
}
function cwdCandidates(tokenCommands, lineCommands, cwd) {
  const a = cwdCandidatesOf(tokenCommands, cwd);
  const b = cwdCandidatesOf(lineCommands, cwd);
  return a && b ? [.../* @__PURE__ */ new Set([...a, ...b])] : null;
}
function stateJsonProblem(cmd, cwd) {
  const tokenCommands = (parseCommands(cmd) ?? splitLoosely(cmd)).map(
    withoutMessageValues
  );
  const lineCommands = gitCommandsByLines(withoutInertBodies(cmd));
  const root = findMainRoot(cwd);
  const runsDirs = [
    path5.join(root, ".codiel", "runs"),
    resolvePhysicalPath(root, path5.join(".codiel", "runs"))
  ];
  const underRuns = (p) => runsDirs.some((d) => isUnder(p, d));
  const cwds = cwdCandidates(tokenCommands, lineCommands, cwd);
  if (cwds === null) return "cd \u304C\u591A\u3059\u304E\u3066\u66F8\u304D\u8FBC\u307F\u5148\u3092\u5224\u5B9A\u3067\u304D\u306A\u3044";
  const resolved = (word) => cwds.flatMap((c) => {
    const lexical = path5.resolve(c, expandHome(word));
    return [
      lexical,
      resolvePhysicalPath(c, expandHome(word)),
      resolvePhysicalPath(c, lexical)
    ];
  });
  const isStateFile = (word) => word !== void 0 && word !== "" && (STATE_JSON_RE.test(word) || resolved(word).some(
    (p) => (path5.basename(p) === "state.json" || path5.basename(path5.dirname(p)) === "archive" && p.endsWith(".json")) && underRuns(p)
  ));
  const holdsState = (word) => resolved(word).some(
    (p) => runsDirs.some((d) => isUnder(d, p)) || underRuns(p) && !isRegularFile(p)
  );
  const touchesRuns = (word) => resolved(word).some(
    (p) => underRuns(p) || runsDirs.some((d) => isUnder(d, p))
  );
  const fileOpWrites = (words, at) => {
    if (at < 0 || at >= words.length) return false;
    const name = path5.basename(words[at]);
    if (!STATE_FILE_COMMANDS.includes(name)) return false;
    const args = [];
    let targetDir;
    let noTargetDir = false;
    let parents = false;
    const rest = words.slice(at + 1);
    for (let k = 0; k < rest.length; k++) {
      const a = rest[k];
      if (name === "dd") {
        if (a.startsWith("of=")) args.push(a.slice(3));
      } else if (isTargetDirectoryOption(a))
        targetDir = a.includes("=") ? a.slice(a.indexOf("=") + 1) : rest[++k];
      else if (/^-[A-Za-z]*t$/.test(a)) targetDir = rest[++k];
      else if (/^-[A-Za-z]*t./.test(a) && !a.startsWith("--"))
        targetDir = a.slice(a.indexOf("t") + 1);
      else if (isNoTargetDirectoryOption(a) || /^-[A-Za-z]*T[A-Za-z]*$/.test(a))
        noTargetDir = true;
      else if (isParentsOption(a)) parents = true;
      else if (!a.startsWith("-") && a !== "") args.push(a);
    }
    if (args.some(isStateFile)) return true;
    if (name === "rm") return args.some(holdsState);
    if (name === "dd") return false;
    const lnImplicit = name === "ln" && targetDir === void 0 && args.length === 1;
    const dest = targetDir ?? (lnImplicit ? "." : args.length >= 2 ? args.at(-1) : void 0);
    const sources = targetDir !== void 0 || lnImplicit ? args : args.slice(0, Math.max(args.length - 1, 0));
    if (dest !== void 0) {
      if (parents && touchesRuns(dest)) return true;
      for (const src of sources) {
        if (touchesRuns(noTargetDir ? dest : `${dest}/${path5.basename(src)}`))
          return true;
        if (parents && [src, expandHome(src)].some(
          (s) => touchesRuns(`${dest}/${s.replace(/^\/+/, "")}`)
        ))
          return true;
      }
    }
    if (name === "mv" && sources.some(holdsState)) return true;
    return name === "ln" && args.some(touchesRuns);
  };
  const byTokens = tokenCommands.some(
    (words, ci) => redirectsTo(tokenCommands, ci, isStateFile) || teeOrSedWrites(words, isStateFile) || fileOpWrites(
      words,
      words.findIndex((w) => STATE_FILE_COMMANDS.includes(path5.basename(w)))
    )
  );
  const byLines = lineCommands.some(
    (words, ci) => redirectsTo(lineCommands, ci, isStateFile) || teeOrSedWrites(words, isStateFile) || words.some(
      (_, k) => (k === 0 || words[k - 1] === "<<<" || /^-\w*c$/.test(words[k - 1]) && words.slice(0, k - 1).some((w) => SHELLS.includes(path5.basename(w)))) && fileOpWrites(words, k)
    )
  );
  return byTokens || byLines ? "state.json \u3078\u306E\u30B7\u30A7\u30EB\u7D4C\u7531\u306E\u66F8\u304D\u8FBC\u307F\u304B\u524A\u9664" : void 0;
}
function withoutMessageValues(words) {
  const at = words.findIndex((w) => !/^[A-Za-z_]\w*=/.test(w));
  const head = words[at];
  if (at === -1 || !(head === "git" && ["commit", "tag"].includes(words[at + 1] ?? "") || head === "gh"))
    return words;
  return words.filter((w, k) => {
    if (k <= at || !w.includes("\n")) return true;
    const prev = words[k - 1];
    const inline = /^(?:--message|--body)=/.test(w) || /^-m./.test(w);
    return !(["-m", "--message", "--body"].includes(prev) || inline);
  });
}
function isTargetDirectoryOption(a) {
  const name = a.split("=")[0];
  return name.length >= 3 && "--target-directory".startsWith(name);
}
function isNoTargetDirectoryOption(a) {
  return a.length >= 6 && "--no-target-directory".startsWith(a);
}
function isParentsOption(a) {
  return a.length >= 4 && "--parents".startsWith(a);
}
function isRegularFile(p) {
  try {
    return fs5.statSync(p).isFile();
  } catch {
    return false;
  }
}
var FILE_COMMANDS = ["cp", "mv", "rm", "dd", "install"];
var CODIEL_CONFIG_RE = /[/\\]\.codiel[/\\]config\.json$/i;
function isUnder(p, dir) {
  const rel = path5.relative(dir, p);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${path5.sep}`) && !path5.isAbsolute(rel);
}
function raguelTargets(root, withConfig) {
  const files = withConfig ? [path5.join(root, ".codiel", "config.json")] : [];
  const env = process.env.RAGUEL_CONFIG;
  if (env && withConfig) files.push(path5.resolve(env));
  let casesDir = null;
  try {
    casesDir = resolveRaguelStore(root).casesDir;
  } catch {
  }
  return { files, casesDir };
}
function expandHome(word) {
  return word.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, os2.homedir());
}
function wordPath(word, cwd) {
  return path5.resolve(cwd, expandHome(word));
}
function writesRaguelFiles(cmd, cwd, t) {
  const isTarget = (abs) => t.files.length > 0 && CODIEL_CONFIG_RE.test(abs) || t.files.includes(abs) || t.casesDir !== null && isUnder(abs, t.casesDir);
  const contains = (abs) => t.files.some((f) => isUnder(f, abs)) || t.casesDir !== null && isUnder(t.casesDir, abs);
  const isParent = (abs, args) => t.files.some(
    (f) => path5.dirname(f) === abs && args.some((a) => path5.basename(a) === path5.basename(f))
  );
  const commands = parseCommands(cmd) ?? splitLoosely(cmd);
  const cwds = cwdCandidatesOf(commands, cwd) ?? [cwd];
  const paths = (word) => cwds.map((c) => wordPath(word, c));
  let found;
  const hit = (word) => {
    if (word === void 0 || word === "") return false;
    if (!paths(word).some(isTarget)) return false;
    found = word;
    return true;
  };
  for (let ci = 0; ci < commands.length; ci++) {
    const words = commands[ci];
    if (redirectsTo(commands, ci, hit) || teeOrSedWrites(words, hit))
      return found;
    const at = words.findIndex((w) => FILE_COMMANDS.includes(path5.basename(w)));
    if (at === -1) continue;
    const name = path5.basename(words[at]);
    const args = [];
    for (const a of words.slice(at + 1)) {
      if (name === "dd") {
        if (a.startsWith("of=")) args.push(a.slice(3));
      } else if (a.startsWith("--target-directory="))
        args.push(a.slice("--target-directory=".length));
      else if (!a.startsWith("-") && a !== "") args.push(a);
    }
    for (const [k, a] of args.entries()) {
      const moved = name === "rm" || name === "mv" && k < args.length - 1;
      if (paths(a).some(
        (abs) => isTarget(abs) || moved && contains(abs) || name !== "rm" && name !== "dd" && isParent(abs, args)
      ))
        return a;
    }
  }
  return void 0;
}
var STRICT_WORD_CHAR = /[A-Za-z0-9_./:=@%+,-]/;
function strictCommands(cmd) {
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(cmd)) return null;
  const out = [];
  const n = cmd.length;
  let words = [];
  let sep = "";
  let i = 0;
  let quoted = false;
  const skipBlank = () => {
    for (; ; ) {
      if (cmd[i] === " " || cmd[i] === "	") i++;
      else if (cmd[i] === "\\" && cmd[i + 1] === "\n") i += 2;
      else break;
    }
  };
  const readWord = () => {
    let w = "";
    let any = false;
    quoted = false;
    while (i < n) {
      const ch = cmd[i];
      if (ch === "\\" && cmd[i + 1] === "\n") {
        i += 2;
      } else if (ch === "'" || ch === '"') {
        const end = cmd.indexOf(ch, i + 1);
        if (end === -1) return null;
        const body = cmd.slice(i + 1, end);
        if (/[\n\t\\]/.test(body) || ch === '"' && /[$`]/.test(body))
          return null;
        w += body;
        i = end + 1;
        any = quoted = true;
      } else if (STRICT_WORD_CHAR.test(ch)) {
        w += ch;
        i++;
        any = true;
      } else break;
    }
    return any ? w : null;
  };
  const endCommand = (next) => {
    if (words.length === 0) return false;
    out.push({ words, sep });
    words = [];
    sep = next;
    return true;
  };
  while (i < n) {
    skipBlank();
    if (i >= n) break;
    const rest = cmd.slice(i, i + 3);
    if (cmd[i] === "\n") {
      if (words.length > 0) endCommand("\n");
      i++;
    } else if (rest.startsWith("&&") || rest.startsWith("||")) {
      if (!endCommand(rest.slice(0, 2))) return null;
      i += 2;
    } else if (cmd[i] === ";") {
      if (!endCommand(";")) return null;
      i++;
    } else if (cmd[i] === "|") {
      if (cmd[i + 1] === "&" || !endCommand("|")) return null;
      i++;
    } else {
      const op = /^(&>>|&>|>>|>&|>|<)/.exec(rest);
      if (op) {
        i += op[1].length;
        if (/[<>&(|]/.test(cmd[i] ?? "")) return null;
        skipBlank();
        const target = readWord();
        if (target !== "/dev/null" && !(op[1] === ">&" && /^(\d{1,2}-?|-)$/.test(target ?? "")))
          return null;
        continue;
      }
      const w = readWord();
      if (w === null) return null;
      if (!quoted && /^\d+$/.test(w) && (cmd[i] === "<" || cmd[i] === ">")) {
        if (w.length > 2) return null;
        continue;
      }
      words.push(w);
    }
  }
  if (words.length > 0) out.push({ words, sep });
  return out;
}
var GH_STATE_COMMANDS = ["pr create", "pr edit", "issue create"];
var PUSH_OPTIONS_ALLOWED = [
  "-u",
  "--set-upstream",
  "-q",
  "--quiet",
  "-v",
  "--verbose",
  "--progress",
  "--no-progress"
];
var PIPE_FILTERS = /* @__PURE__ */ new Set(["tail", "head", "grep", "cat", "wc", "jq"]);
var PR_VALUE_FLAGS = new Set(
  "--title -t --body -b --body-file -F --attach --recover --label -l --assignee -a --reviewer -r --milestone -m --project -p --repo -R --template -T --head -H --base -B --add-label --remove-label --add-assignee --remove-assignee --add-reviewer --remove-reviewer --add-project --remove-project".split(
    " "
  )
);
function pushShape(words) {
  if (words[0] !== "git") return null;
  const dirs = [];
  let i = 1;
  while (words[i] === "-C" && words[i + 1] !== void 0) {
    dirs.push(words[i + 1]);
    i += 2;
  }
  return words[i] === "push" ? { dirs, args: words.slice(i + 1) } : null;
}
function ghAction(words) {
  if (words[0] !== "gh") return null;
  let odd = false;
  const skip = (from) => {
    let idx = from;
    while (idx < words.length && words[idx].startsWith("-")) {
      if (GH_VALUE_OPTS.includes(words[idx])) idx += 2;
      else if (/^(--repo=|-R).+/.test(words[idx])) idx += 1;
      else {
        odd = true;
        break;
      }
    }
    return idx;
  };
  const objIdx = skip(1);
  const object = words[objIdx] ?? "";
  const action = words[skip(objIdx + 1)] ?? "";
  return { object, action, odd };
}
function hasRiskyGitGlobal(words) {
  if (words[0] !== "git") return false;
  for (let i = 1; i < words.length && words[i].startsWith("-"); i++) {
    if (words[i] === "-C") i++;
    else if (GIT_RISKY_GLOBAL_RE.test(words[i])) return true;
  }
  return false;
}
function embedsPushOrPrOp(words) {
  const git = words.indexOf("git", 1);
  if (git !== -1 && words.indexOf("push", git) !== -1) return true;
  const gh = words.indexOf("gh", 1);
  if (gh === -1) return false;
  const rest = words.slice(gh);
  const has = (w) => rest.includes(w);
  return has("pr") && (has("create") || has("edit") || has("new")) || has("issue") && (has("create") || has("new"));
}
var PATH_SHAPED_RE = /^[A-Za-z0-9_./:=@%+,-]*$/;
var PUSH_OR_PR_TEXT_RE = /\bgit\b[^\n;|&]*\bpush\b|\bgh\b[^\n;|&]*\bpr\b[^\n;|&]*\b(create|edit|new)\b|\bgh\b[^\n;|&]*\bissue\b[^\n;|&]*\b(create|new)\b/;
var GIT_RISKY_GLOBAL_RE = /^(-c|--config-env|--namespace|--git-dir|--work-tree|--exec-path|--attr-source|--super-prefix)(=|$)/;
function hasDotSegment(p) {
  return p.split("/").some((seg) => seg === "." || seg === "..");
}
function isDirectory(p) {
  try {
    return fs5.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function cdPrefixLength(commands) {
  let k = 0;
  while (k < commands.length - 1 && commands[k].words[0] === "cd" && commands[k].words.length === 2 && path5.isAbsolute(commands[k].words[1]) && !hasDotSegment(commands[k].words[1]) && isDirectory(commands[k].words[1]) && (k === 0 || commands[k].sep === "&&") && commands[k + 1].sep === "&&")
    k++;
  return k;
}
function lineProblem(commands) {
  const start = cdPrefixLength(commands);
  for (const c of commands.slice(start)) {
    const head = c.words[0];
    if (start > 0 && c.sep !== "&&" && c.sep !== "|")
      return `cd \u306E\u4E26\u3073\u306E\u5F8C\u308D\u306E ${c.sep === "\n" ? "\u6539\u884C" : c.sep}`;
    if (c.sep === "|") {
      if (PIPE_FILTERS.has(head)) continue;
      return head;
    }
    const shape = pushShape(c.words);
    if (shape?.dirs.some(hasDotSegment)) return "git -C(. \u304B .. \u3092\u542B\u3080\u30D1\u30B9)";
    if (shape || head === "echo") continue;
    if (head === "gh") {
      if (ghAction(c.words)?.odd) return "gh(\u64CD\u4F5C\u306E\u8A9E\u306E\u524D\u306E\u30AA\u30D7\u30B7\u30E7\u30F3)";
      continue;
    }
    return head;
  }
  return null;
}
function postCommandDirs(commands, cwd) {
  const start = cdPrefixLength(commands);
  const cur = start > 0 ? commands[start - 1].words[1] : cwd;
  const dirs = [];
  for (const c of commands.slice(start)) {
    const shape = pushShape(c.words);
    if (shape) dirs.push(shape.dirs.reduce((d, x) => path5.resolve(d, x), cur));
    const gh = ghAction(c.words);
    if (gh && GH_STATE_COMMANDS.includes(`${gh.object} ${gh.action}`))
      dirs.push(cur);
  }
  return dirs;
}
function pushesOnly(commands, branch) {
  const shapes = commands.flatMap((c) => pushShape(c.words) ?? []);
  return shapes.length > 0 && shapes.every((shape) => {
    const options = shape.args.filter((t) => t.startsWith("-"));
    if (!options.every((t) => PUSH_OPTIONS_ALLOWED.includes(t))) return false;
    const [remote, ...refs] = shape.args.filter((t) => !t.startsWith("-"));
    return remote === "origin" && refs.length > 0 && refs.every((r) => r === branch || r === `${branch}:${branch}`);
  });
}
var GIT_BUILTINS = new Set(
  "add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit commit-graph commit-tree config count-objects credential describe diff diff-files diff-index diff-tree difftool fetch fetch-pack fmt-merge-msg for-each-ref for-each-repo format-patch fsck gc get-tar-commit-id grep gui hash-object help index-pack init init-db instaweb interpret-trailers log ls-files ls-remote ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-index merge-tree mktag mktree multi-pack-index mv name-rev notes pack-objects pack-refs patch-id prune prune-packed pull range-diff read-tree rebase reflog remote repack replace request-pull rerere reset restore rev-list rev-parse revert rm shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info var verify-commit verify-pack verify-tag version whatchanged worktree write-tree mergetool filter-branch send-email gitk".split(
    " "
  )
);
var GIT_PUSH_SUBCOMMANDS = ["push", "send-pack", "http-push"];
var GIT_PUSH_BINARY_RE = /^git-(push|send-pack|http-push)$/;
var GH_BUILTINS = new Set(
  "accessibility agent-task alias api attestation auth browse cache codespace completion config copilot extension ext gist gpg-key help issue label licenses org pr preview project release repo ruleset run search secret ssh-key status variable version workflow".split(
    " "
  )
);
var GIT_PUSH_TEXT_RE = /\bgit\b[^\n;|&]*\b(push|send-pack)\b/;
var GH_PR_TEXT_RE = /\bgh\b[^\n;|&]*\bpr\b[^\n;|&]*\b(create|new)\b/;
var INTERPRETER_RE = /^(python[\d.]*|node|nodejs|perl|ruby|deno|bun|php)$/;
var CODE_OPTION_RE = /^(-[A-Za-z]*[ceEpr]|--eval|--print)$/;
var API_REPO = String.raw`(^|/)repos/[^/\s]+/[^/\s]+/`;
var API_PULLS_RE = new RegExp(`${API_REPO}pulls/?(\\?|$)`, "i");
var API_PUSH_ENDPOINTS = [
  [new RegExp(`${API_REPO}contents/`, "i"), ["PUT", "DELETE"]],
  [new RegExp(`${API_REPO}git/refs/?(\\?|$)`, "i"), ["POST"]],
  [new RegExp(`${API_REPO}git/refs/`, "i"), ["PATCH"]],
  [new RegExp(`${API_REPO}merges/?(\\?|$)`, "i"), ["POST"]],
  [new RegExp(`${API_REPO}merge-upstream/?(\\?|$)`, "i"), ["POST"]],
  [new RegExp(`${API_REPO}pulls/\\d+/update-branch/?(\\?|$)`, "i"), ["PUT"]],
  [new RegExp(`${API_REPO}branches/[^\\s?]+/rename/?(\\?|$)`, "i"), ["POST"]]
];
var API_GRAPHQL_RE = /(^|\/)graphql\/?$/i;
var GRAPHQL_PR_RE = /\bcreatePullRequest\b/;
var GRAPHQL_PUSH_RE = /\b(createCommitOnBranch|createRef|updateRef|updateRefs|mergeBranch|updatePullRequestBranch)\b/;
var GITHUB_HOST_RE = /api\.github\.com|\/api\/(v3|graphql)\b/i;
function payloadOf(literals, files, cwd) {
  let unreadable = false;
  const read = (file) => {
    try {
      if (file === "-") throw new Error("stdin");
      return fs5.readFileSync(path5.resolve(cwd, file), "utf8");
    } catch {
      unreadable = true;
      return "";
    }
  };
  return { text: [...literals, ...files.map(read)].join("\n"), unreadable };
}
function classifyApi(method, words, payload) {
  if (words.some((w) => API_GRAPHQL_RE.test(w.split("?")[0]))) {
    if (payload.unreadable) return { push: true, pr: true };
    return {
      pr: GRAPHQL_PR_RE.test(payload.text),
      push: GRAPHQL_PUSH_RE.test(payload.text)
    };
  }
  return {
    pr: method === "POST" && words.some((w) => API_PULLS_RE.test(w)),
    push: API_PUSH_ENDPOINTS.some(
      ([re, methods]) => methods.includes(method) && words.some((w) => re.test(w))
    )
  };
}
function ghApiWrites(tokens, cwd) {
  const t = expandShortFlags(tokens, GH_POST_COMMANDS.api);
  const literals = flagValues(t, ["--raw-field", "-f"]);
  const files = flagValues(t, ["--input"]);
  for (const v of flagValues(t, ["--field", "-F"])) {
    const value = v.replace(/^[^=]*=/, "");
    if (value.startsWith("@")) files.push(value.slice(1));
    else literals.push(v);
  }
  return classifyApi(ghApiMethod(t), t, payloadOf(literals, files, cwd));
}
var CURL_VALUE_SHORTS = "XdFTHoAbcDEeKmrUuwxYyzCtPQ";
var CURL_DATA_OPTS = [
  "-d",
  "--data",
  "--data-ascii",
  "--data-binary",
  "--json"
];
function curlWrites(words, cwd) {
  const w = expandShortFlags(words, CURL_VALUE_SHORTS);
  const has = (names) => flagValues(w, names).length > 0;
  const literals = flagValues(w, ["--data-raw", "--post-data", "--body-data"]);
  const files = flagValues(w, [
    "-T",
    "--upload-file",
    "--post-file",
    "--body-file"
  ]);
  for (const v of flagValues(w, CURL_DATA_OPTS)) {
    if (v.startsWith("@")) files.push(v.slice(1));
    else literals.push(v);
  }
  for (const v of flagValues(w, ["-F", "--form"])) {
    const value = v.replace(/^[^=]*=/, "");
    if (/^[@<]/.test(value)) files.push(value.slice(1));
    else literals.push(v);
  }
  const explicit = flagValues(w, ["-X", "--request", "--method"]).at(-1);
  const method = explicit?.toUpperCase() ?? (w.some((x) => x === "-G" || x === "--get") ? "GET" : w.some((x) => x === "-I" || x === "--head") ? "HEAD" : has(["-T", "--upload-file"]) ? "PUT" : literals.length + files.length > 0 ? "POST" : "GET");
  return classifyApi(method, w, payloadOf(literals, files, cwd));
}
function aliasPushes(name, aliases, depth = 0) {
  const body = aliases.get(name);
  if (body === void 0 || depth > 8) return false;
  if (body.startsWith("!")) return GIT_PUSH_TEXT_RE.test(body);
  const [first, ...rest] = body.trim().split(/\s+/);
  return GIT_PUSH_SUBCOMMANDS.includes(first) || first === "subtree" && rest.includes("push") || aliasPushes(first, aliases, depth + 1);
}
function readAliases(cmd, args, cwd, sep) {
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    timeout: 5e3
  });
  const out = /* @__PURE__ */ new Map();
  for (const line of (r.stdout ?? "").split("\n")) {
    const m = sep.exec(line);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}
var CONFIG_RELOCATION_RE = /(^|[^\w.-])(cd|pushd)([\s;&|)]|$)|(^|\s)(-C|-D|--chdir|--git-dir|--work-tree|--exec-path)(\s|=|$)|\b(GIT_DIR|GIT_COMMON_DIR|GIT_CONFIG(?!_NOSYSTEM)\w*|GIT_WORK_TREE|GIT_EXEC_PATH)\b|\b(HOME|XDG_CONFIG_HOME|PATH)\+?=|\b(read|mapfile|readarray|export|declare|typeset|local|readonly|printf|for)\b[^;&|\n]*\b(HOME|XDG_CONFIG_HOME|PATH)\b|\.git\/config|gitconfig|\[alias\]/;
var GH_CONFIG_RELOCATION_RE = /\b(GH_CONFIG_DIR|AppData)\b|\b(XDG_CONFIG_HOME|XDG_DATA_HOME|HOME|PATH)\+?=|\b(read|mapfile|readarray|export|declare|typeset|local|readonly|printf|for)\b[^;&|\n]*\b(XDG_CONFIG_HOME|XDG_DATA_HOME|HOME|PATH)\b|gh\/config\.yml/;
var ARG_READERS = new Set(
  "grep egrep fgrep rg ag ack echo printf cat head tail less more ls wc file stat diff which man".split(
    " "
  )
);
var EXEC_OPTIONS = /* @__PURE__ */ new Set(["-exec", "-execdir", "-ok", "-okdir"]);
var XARGS_VALUE_OPTS = new Set(
  "-a -d -E -I -L -n -P -s --arg-file --delimiter --eof --replace --max-lines --max-args --max-procs --max-chars".split(
    " "
  )
);
function commandWordPositions(tokens) {
  const out = /* @__PURE__ */ new Set();
  let j = 0;
  while (j < tokens.length && isPrefixWord(tokens, j)) j++;
  out.add(j);
  for (let k = 0; k < tokens.length; k++) {
    if (EXEC_OPTIONS.has(tokens[k])) out.add(k + 1);
    if (path5.basename(tokens[k]) !== "xargs") continue;
    let n = k + 1;
    while (n < tokens.length && tokens[n].startsWith("-"))
      n += XARGS_VALUE_OPTS.has(tokens[n]) ? 2 : 1;
    out.add(n);
  }
  return out;
}
function gitIsReaderArg(tokens, gitIdx) {
  const positions = commandWordPositions(tokens);
  if (positions.has(gitIdx)) return false;
  const nearest = Math.max(...[...positions].filter((p) => p < gitIdx));
  return Number.isFinite(nearest) && ARG_READERS.has(path5.basename(tokens[nearest]));
}
var gitLfsInstalled;
function hasGitLfs() {
  gitLfsInstalled ??= spawnSync("git-lfs", ["version"], { timeout: 5e3 }).status === 0;
  return gitLfsInstalled;
}
var ASSIGN_PREFIXES = new Set(
  "export declare typeset local readonly env sudo command builtin exec time nice nohup timeout { ! if then else elif do while until".split(
    " "
  )
);
var PREFIX_VALUE_OPTS = new Set(
  "-C -u -s -k -n -g --chdir --unset --signal --kill-after --adjustment --user --group".split(
    " "
  )
);
function isPrefixWord(words, j) {
  const p = words[j];
  return /^[A-Za-z_]\w*\+?=/.test(p) || ASSIGN_PREFIXES.has(path5.basename(p)) || p.startsWith("-") || /^\d+[smhd]?$/.test(p) || PREFIX_VALUE_OPTS.has(words[j - 1] ?? "");
}
function inAssignPosition(words, k) {
  for (let j = 0; j < k; j++) if (!isPrefixWord(words, j)) return false;
  return true;
}
function remoteWrites(cmd, cwd) {
  const res = { push: false, pr: false };
  const add = (w) => {
    res.push ||= w.push;
    res.pr ||= w.pr;
  };
  const commands = gitCommandsByTokens(cmd);
  const invocations = findGitInvocations(commands);
  const definesAlias = invocations.some(
    (inv) => inv.tokens.some(
      (t) => /(^|=)(alias|include|includeif)\./i.test(t) || t.startsWith("--config-env")
    )
  );
  const relocates = CONFIG_RELOCATION_RE.test(cmd) || commands.some(
    (words) => CONFIG_RELOCATION_RE.test(
      words.map((w) => w.includes("/") ? path5.normalize(w) : w).join(" ")
    )
  );
  let gitAliases;
  for (const inv of invocations) {
    let subIdx = inv.subIdx;
    while (/^(\d*|&)[<>]/.test(inv.tokens[subIdx] ?? ""))
      subIdx += /^(\d*|&)[<>]+&?$/.test(inv.tokens[subIdx]) ? 2 : 1;
    const sub = inv.tokens[subIdx];
    if (sub === void 0 || sub === "push") continue;
    if (sub === "pull-request") res.pr = true;
    else if (GIT_PUSH_SUBCOMMANDS.includes(sub) || sub === "subtree" && inv.tokens.slice(inv.subIdx + 1).includes("push") || /[$`]/.test(sub))
      res.push = true;
    else if (!GIT_BUILTINS.has(sub)) {
      if (definesAlias || relocates && !gitIsReaderArg(inv.tokens, inv.gitIdx) && !(sub === "lfs" && hasGitLfs()))
        res.push = true;
      else {
        gitAliases ??= readAliases(
          "git",
          ["config", "--get-regexp", "^alias\\."],
          cwd,
          /^alias\.(\S+) (.*)$/
        );
        if (aliasPushes(sub, gitAliases)) res.push = true;
      }
    }
  }
  let ghAliases;
  const definesGhAlias = /\bgh\b[^\n;|&]*\balias\s+(set|import)\b/.test(cmd) || GH_CONFIG_RELOCATION_RE.test(cmd) || commands.some((words) => GH_CONFIG_RELOCATION_RE.test(words.join(" ")));
  for (const words of commands) {
    if (words.some((w) => GIT_PUSH_BINARY_RE.test(path5.basename(w))))
      res.push = true;
    const interp = words.findIndex((w) => INTERPRETER_RE.test(path5.basename(w)));
    if (interp !== -1) {
      for (let k = interp + 1; k < words.length - 1; k++)
        if (CODE_OPTION_RE.test(words[k]))
          add({
            push: GIT_PUSH_TEXT_RE.test(words[k + 1]),
            pr: GH_PR_TEXT_RE.test(words[k + 1])
          });
    }
    for (let at = 0; at < words.length; at++) {
      if (!["gh", "curl", "wget"].includes(path5.basename(words[at]))) continue;
      const name = path5.basename(words[at]);
      const rest = words.slice(at + 1);
      if (name === "curl" || name === "wget") {
        if (rest.some((w) => GITHUB_HOST_RE.test(w))) add(curlWrites(rest, cwd));
        continue;
      }
      const ghTokens = [words[at], ...rest];
      const skip = (from) => {
        let idx = from;
        while (idx < ghTokens.length && ghTokens[idx].startsWith("-"))
          idx += GH_VALUE_OPTS.includes(ghTokens[idx]) ? 2 : 1;
        return idx;
      };
      const objIdx = skip(1);
      const object = ghTokens[objIdx];
      if (object === void 0) continue;
      if (object === "api") add(ghApiWrites(ghTokens, cwd));
      else if (!GH_BUILTINS.has(object)) {
        if (definesGhAlias) add({ push: true, pr: true });
        else {
          ghAliases ??= readAliases(
            "gh",
            ["alias", "list"],
            cwd,
            /^(\S+):\s+(.*)$/
          );
          const body = ghAliases.get(object);
          if (body === void 0) continue;
          if (/^\s*api\b/.test(body))
            add(
              ghApiWrites(
                [
                  "gh",
                  ...body.trim().split(/\s+/),
                  ...ghTokens.slice(objIdx + 1)
                ],
                cwd
              )
            );
          else
            add({
              push: GIT_PUSH_TEXT_RE.test(body),
              pr: /^\s*pr\s+(create|new)\b/.test(body) || GH_PR_TEXT_RE.test(body)
            });
        }
      }
    }
  }
  return res;
}
function swapsRaguelConfig(cmd) {
  const tokens = parseCommands(cmd) ?? splitLoosely(cmd);
  for (const words of [
    ...tokens,
    ...gitCommandsByLines(withoutInertBodies(cmd))
  ])
    for (const [k, w] of words.entries()) {
      if (/^RAGUEL_CONFIG\+?=/.test(w) && inAssignPosition(words, k))
        return true;
      if (/^(-u|--unset=)RAGUEL_CONFIG$/.test(w)) return true;
      if (w === "RAGUEL_CONFIG" && (["-u", "--unset"].includes(words[k - 1] ?? "") || words.slice(0, k).includes("unset")))
        return true;
    }
  for (const words of tokens) {
    const envAt = words.findIndex(
      (w, k) => path5.basename(w) === "env" && inAssignPosition(words, k)
    );
    if (envAt === -1) continue;
    for (const w of words.slice(envAt + 1)) {
      if (!w.startsWith("-")) break;
      if (w === "-" || w === "--ignore-environment" || /^-[A-Za-z]*i/.test(w))
        return true;
    }
  }
  return false;
}
function targetDirs(cmd, cwd) {
  const commands = parseCommands(cmd) ?? splitLoosely(cmd);
  const dirs = cdTargets(commands);
  for (const words of commands)
    for (const [k, w] of words.entries()) {
      if ((w === "-C" || w === "--chdir") && words[k + 1])
        dirs.push(words[k + 1]);
      else if (w.startsWith("--chdir=")) dirs.push(w.slice("--chdir=".length));
    }
  return dirs.map((d) => path5.resolve(cwd, expandHome(d)));
}
try {
  const input = await readStdin();
  const cmd = input.tool_input?.command ?? "";
  const pushCandidates = [
    ...findGitInvocations(gitCommandsByTokens(cmd)),
    ...findGitInvocations(gitCommandsByLines(cmd))
  ];
  const isGitPush = pushCandidates.some((inv) => inv.subcommand === "push");
  const cwd = input.cwd ?? process.cwd();
  const stateProblem = stateJsonProblem(cmd, cwd);
  const ALWAYS_DENY = [
    [
      /\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)[a-zA-Z]*\s+(\/(?!tmp)|~)/.test(
        cmd
      ),
      "\u4F5C\u696D\u30C4\u30EA\u30FC\u5916\u3078\u306E rm -rf"
    ],
    [
      /\b(curl|wget)\b[^|;&]*\|\s*(ba|z)?sh\b/.test(cmd),
      "\u30C0\u30A6\u30F3\u30ED\u30FC\u30C9\u3057\u305F\u30B9\u30AF\u30EA\u30D7\u30C8\u306E\u76F4\u63A5\u5B9F\u884C(curl | sh)"
    ],
    [hasForcePush(pushCandidates), "force push"],
    [
      pushesToProtectedBranch(pushCandidates),
      "\u4FDD\u8B77\u30D6\u30E9\u30F3\u30C1(main/master)\u3078\u306E push"
    ],
    [stateProblem !== void 0, stateProblem ?? ""]
  ];
  for (const [triggered, why] of ALWAYS_DENY)
    if (triggered) emit("deny", `\u7981\u6B62\u30B3\u30DE\u30F3\u30C9: ${why}`);
  const roots = [
    ...new Set([cwd, ...targetDirs(cmd, cwd)].map((d) => findMainRoot(d)))
  ].filter((r) => fs5.existsSync(path5.join(r, ".codiel", "runs")));
  if (roots.length === 0) pass();
  const actives = roots.flatMap((r) => {
    const run = findActiveRun(r);
    return run ? [{ root: r, run }] : [];
  });
  for (const r of roots) {
    const active = actives.some((a) => a.root === r);
    if (!active && unfinishedRuns(r).length === 0) continue;
    const raguelWord = writesRaguelFiles(cmd, cwd, raguelTargets(r, active));
    if (raguelWord !== void 0)
      emit(
        "deny",
        `Raguel \u306E\u8A2D\u5B9A\u3068\u8A18\u9332(${raguelWord})\u306F\u30B7\u30A7\u30EB\u3067\u66F8\u304D\u63DB\u3048\u3089\u308C\u307E\u305B\u3093\u3002\u8A18\u9332\u306F\u7D42\u308F\u3063\u3066\u3044\u306A\u3044 run(active\u30FBawaiting_human\u30FBawaiting_outcome\u30FBstopped)\u304C\u3042\u308B\u9593\u3001\u8A2D\u5B9A\u306F run \u304C active\u30FBawaiting_human \u306E\u9593\u5B88\u308A\u307E\u3059\u3002\u30B2\u30FC\u30C8\u306E\u507D\u88C5\u3092\u9632\u3050\u305F\u3081\u3067\u3059\u3002\u5909\u66F4\u3059\u308B\u3068\u304D\u306F\u3001\u5229\u7528\u8005\u304C\u81EA\u5206\u3067\u5909\u66F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002\u6B62\u3081\u305F run \u3092\u7247\u4ED8\u3051\u308B(\u4EBA\u304C\u518D\u958B\u3057\u3066\u7D42\u3048\u308B\u304B\u3001run \u306E\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u3092\u6D88\u3059)\u3068\u3001\u8A18\u9332\u306E\u4FDD\u8B77\u306F\u5916\u308C\u307E\u3059`
      );
    if (active && swapsRaguelConfig(cmd))
      emit(
        "deny",
        "run \u304C active\u30FBawaiting_human \u306E\u9593\u306F\u3001RAGUEL_CONFIG \u3092\u4EE3\u5165\u30FB\u524A\u9664\u3059\u308B\u30B3\u30DE\u30F3\u30C9\u3068 env -i \u3092\u4F7F\u3048\u307E\u305B\u3093\u3002Raguel \u306E\u8A18\u9332\u306E\u7F6E\u304D\u5834\u3092\u5DEE\u3057\u66FF\u3048\u308B\u3068\u3001codiel-state \u304C\u88C1\u5B9A\u306E\u7121\u3044 ASK \u3068 STOP \u3092\u6570\u3048\u305A\u306B\u30D5\u30A7\u30FC\u30BA\u3092\u623B\u305B\u308B\u305F\u3081\u3067\u3059"
      );
  }
  const extra = remoteWrites(cmd, cwd);
  const pushLike = isGitPush || extra.push;
  for (const { root, run } of actives) {
    const parentBranch = `codiel/${run.state.runId}`;
    const inWorkflow = run.state.mode === "workflow" && run.state.phase === "workflow";
    const strict = inWorkflow ? strictCommands(cmd) : null;
    const looseGh = findGhInvocations(cmd);
    const strictGh = strict ? ghInvocationsOf(strict.map((c) => c.words)) : [];
    const strictPush = (strict ?? []).some((c) => pushShape(c.words) !== null);
    const strictActions = (strict ?? []).flatMap((c) => ghAction(c.words) ?? []);
    const guarded = inWorkflow && (pushLike || extra.pr || strictPush || looseGh.some((inv) => GH_STATE_COMMANDS.includes(inv.command)) || strictActions.some(
      (a) => a.odd || a.object === "pr" && ["create", "edit", "new"].includes(a.action) || a.object === "issue" && ["create", "new"].includes(a.action)
    ) || (strict ?? []).some(
      (c) => hasRiskyGitGlobal(c.words) || embedsPushOrPrOp(c.words) || // `bash -c '…'`・`node -e '…'` のように、1 語の中にコマンドを書く形。
      // コマンドの名前では絞らない。git・gh・echo の引数(コミットメッセージや PR の題)は
      // 実行されないので見ない。パスやファイルの名前の形の語も見ない
      !["git", "gh", "echo"].includes(c.words[0]) && c.words.some(
        (w) => !PATH_SHAPED_RE.test(w) && PUSH_OR_PR_TEXT_RE.test(w)
      )
    ) || // 読めない行は、字面で見分ける。ヒアドキュメントの本文は除く
    strict === null && PUSH_OR_PR_TEXT_RE.test(withoutInertBodies(cmd)));
    let sub = null;
    if (guarded) {
      const offending = strict ? lineProblem(strict) : null;
      if (strict === null || offending !== null)
        emit(
          "ask",
          `workflow \u30D5\u30A7\u30FC\u30BA\u306E\u9593\u306F\u3001push \u3068 PR \u306E\u64CD\u4F5C\u3092\u3001\u6C7A\u307E\u3063\u305F\u5F62\u306E\u30B3\u30DE\u30F3\u30C9\u3060\u3051\u306E\u884C\u3067\u5B9F\u884C\u3057\u3066\u304F\u3060\u3055\u3044${offending ? `(\u53D7\u3051\u306A\u3044\u30B3\u30DE\u30F3\u30C9: ${offending})` : ""}\u3002\u53D7\u3051\u308B\u306E\u306F\u3001\u5148\u982D\u306E cd <\u7D76\u5BFE\u30D1\u30B9> &&\u3001git [-C <dir>] push\u3001gh\u3001\u30D1\u30A4\u30D7\u306E\u5F8C\u308D\u306E tail\u30FBhead\u30FBgrep\u30FBcat\u30FBwc\u30FBjq\u3001echo \u3067\u3059\u3002\u5909\u6570\u30FB\u30B3\u30DE\u30F3\u30C9\u7F6E\u63DB\u30FB\u30B5\u30D6\u30B7\u30A7\u30EB\u30FB\u30D2\u30A2\u30C9\u30AD\u30E5\u30E1\u30F3\u30C8\u30FB\u30D0\u30C3\u30AF\u30B9\u30E9\u30C3\u30B7\u30E5\u306F\u4F7F\u3048\u307E\u305B\u3093\u3002\u307B\u304B\u306E\u64CD\u4F5C\u306F\u3001\u5225\u306E Bash \u306E\u547C\u3073\u51FA\u3057\u306B\u5206\u3051\u3066\u304F\u3060\u3055\u3044`
        );
      const subjects = /* @__PURE__ */ new Map();
      for (const dir of postCommandDirs(strict ?? [], cwd)) {
        const hit = subForPath(run.state, root, dir);
        subjects.set(hit ? hit.slug : "", hit);
      }
      if (subjects.size > 1)
        emit(
          "ask",
          `1 \u3064\u306E\u30B3\u30DE\u30F3\u30C9\u306E push \u3068 gh \u304C\u3001\u8907\u6570\u306E\u4F5C\u696D\u30C4\u30EA\u30FC(${[...subjects.keys()].map((k) => k || "\u89AA run").join("\u3001")})\u306B\u307E\u305F\u304C\u3063\u3066\u3044\u307E\u3059\u3002\u4F5C\u696D\u30C4\u30EA\u30FC\u3054\u3068\u306B\u30B3\u30DE\u30F3\u30C9\u3092\u5206\u3051\u3066\u304F\u3060\u3055\u3044`
        );
      sub = [...subjects.values()][0] ?? null;
    }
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
          `\u30B5\u30D6 intent ${sub.slug} \u306E state \u3092\u8AAD\u3081\u306A\u3044\u305F\u3081\u3001\u30B3\u30DE\u30F3\u30C9\u3092\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093(${e.message})`
        );
      }
    }
    const phase = st.phase;
    const testLoopPassed = st.phases["test-loop"]?.status === "passed";
    const seen = new Set(looseGh.map((inv) => JSON.stringify(inv)));
    const ghInvocations = guarded ? [
      ...looseGh,
      ...strictGh.filter((inv) => !seen.has(JSON.stringify(inv)))
    ] : looseGh;
    const invokes = (command) => ghInvocations.some((inv) => inv.command === command);
    for (const [command, kind] of [
      ["issue create", "issue"],
      ["pr create", "pr"]
    ]) {
      const problem = invokes(command) && ghPostPhaseProblem(kind, { ...st, adjust: run.state.adjust });
      if (problem) emit("deny", problem);
    }
    if (extra.pr) {
      const problem = ghPostPhaseProblem("pr", {
        ...st,
        adjust: run.state.adjust
      });
      emit(
        "deny",
        problem ?? "gh pr create \u306E\u307B\u304B\u306E\u65B9\u6CD5(gh api\u30FBcurl\u30FBhub \u306A\u3069)\u3067\u4F5C\u308B PR \u306B\u306F\u3001codiel \u306E\u30E9\u30D9\u30EB\u3092\u4ED8\u3051\u3089\u308C\u307E\u305B\u3093\u3002run \u4E2D\u306E PR \u306F `gh pr create --label codiel` \u3067\u4F5C\u6210\u3057\u3066\u304F\u3060\u3055\u3044"
      );
    }
    if (run.state.adjust && (pushLike || strictPush))
      emit("deny", pushPhaseProblem(run.state) ?? "");
    if (guarded && strict) {
      if (strictActions.some(
        (a) => ["pr", "issue"].includes(a.object) && a.action === "new"
      ))
        emit(
          "deny",
          "workflow \u30D5\u30A7\u30FC\u30BA\u306E\u9593\u306F\u3001gh pr new\u30FBgh issue new \u3067\u306A\u304F\u3001gh pr create\u30FBgh issue create \u3092\u4F7F\u3063\u3066\u304F\u3060\u3055\u3044"
        );
      const prOps = strictGh.filter(
        (inv) => inv.command === "pr create" || inv.command === "pr edit"
      );
      for (const inv of prOps) {
        if (inv.tokens.some(
          (t, k) => PR_VALUE_FLAGS.has(t) && (inv.tokens[k + 1] ?? "-").startsWith("-")
        ))
          emit(
            "deny",
            "gh pr create\u30FBgh pr edit \u306E\u3001\u5024\u3092\u53D6\u308B\u30D5\u30E9\u30B0\u306E\u5024\u304C\u6B20\u3051\u3066\u3044\u308B\u304B\u3001- \u3067\u59CB\u307E\u3063\u3066\u3044\u307E\u3059\u3002hook \u304C\u30D5\u30E9\u30B0\u306E\u5024\u3092\u53D6\u308A\u9055\u3048\u308B\u306E\u3067\u3001\u5024\u3092\u66F8\u304D\u76F4\u3057\u3066\u304F\u3060\u3055\u3044"
          );
        const bases = flagValues(inv.tokens, ["--base", "-B"]);
        const heads = flagValues(inv.tokens, ["--head", "-H"]);
        if (!bases.every((b) => b === parentBranch))
          emit(
            "deny",
            `workflow \u30D5\u30A7\u30FC\u30BA\u306E\u9593\u306F\u3001PR \u306E base \u3092\u89AA\u30D6\u30E9\u30F3\u30C1(${parentBranch})\u306E\u307B\u304B\u306B\u3067\u304D\u307E\u305B\u3093`
          );
        if (!sub) continue;
        if (inv.command === "pr create" && bases.length === 0)
          emit(
            "deny",
            `\u30B5\u30D6 intent \u306E PR \u306F\u3001\u89AA\u30D6\u30E9\u30F3\u30C1\u306B\u5411\u3051\u3066\u4F5C\u3063\u3066\u304F\u3060\u3055\u3044(--base ${parentBranch})`
          );
        if (!heads.every((h) => h === sub?.branch))
          emit(
            "deny",
            `\u30B5\u30D6 intent \u306E PR \u306E head \u306F\u3001\u30B5\u30D6\u306E\u30D6\u30E9\u30F3\u30C1\u306B\u3057\u3066\u304F\u3060\u3055\u3044(--head ${sub.branch})`
          );
      }
      if (extra.push)
        emit(
          "deny",
          "workflow \u30D5\u30A7\u30FC\u30BA\u306E\u9593\u306F\u3001gh api\u30FBcurl \u306A\u3069\u3067\u30D6\u30E9\u30F3\u30C1\u3078\u66F8\u304D\u8FBC\u3081\u307E\u305B\u3093\u3002push \u306F git push \u3067\u884C\u3063\u3066\u304F\u3060\u3055\u3044"
        );
      if (isGitPush || strictPush) {
        if (sub && !testLoopPassed)
          emit(
            "deny",
            `\u30B5\u30D6 intent ${sub.slug} \u306E push \u306F\u3001test-loop \u306E\u5408\u683C\u306E\u5F8C\u306B\u3060\u3051\u5B9F\u884C\u3067\u304D\u307E\u3059(\u73FE\u5728: ${phase})`
          );
        const branch = sub ? sub.branch : parentBranch;
        if (!pushesOnly(strict, branch))
          emit(
            "deny",
            `workflow \u30D5\u30A7\u30FC\u30BA\u306E\u9593\u306E push \u306F\u3001origin \u3078 ${branch} \u3060\u3051\u3092\u9001\u308B\u5F62\u306B\u3057\u3066\u304F\u3060\u3055\u3044(git push -u origin ${branch})\u3002\u4ED8\u3051\u3089\u308C\u308B\u30AA\u30D7\u30B7\u30E7\u30F3\u306F ${PUSH_OPTIONS_ALLOWED.join("\u30FB")} \u3060\u3051\u3067\u3059`
          );
      }
    } else if (pushLike) {
      const problem = pushPhaseProblem({ phase, phases: st.phases });
      if (problem) emit("deny", problem);
    }
    checkGeneratedMarker(ghInvocations, cmd, cwd);
    if (ghInvocations.some(
      (inv) => inv.command === "pr create" && !hasCodielLabel(inv)
    ))
      emit("deny", "run \u4E2D\u306E PR \u306B\u306F `--label codiel` \u3092\u4ED8\u3051\u3066\u304F\u3060\u3055\u3044");
  }
  if (pushLike || extra.pr || ghPrCreateTokens(cmd).length > 0) {
    const stopped = roots.flatMap((r) => stoppedAdjustRuns(r));
    if (stopped.length > 0)
      emit(
        "deny",
        `adjust \u306E\u9014\u4E2D\u3067\u6B62\u3081\u305F run(${stopped.map((r) => r.runId).join(", ")})\u304C\u3042\u308B\u306E\u3067\u3001push \u3068 PR \u306E\u4F5C\u6210\u306F\u62D2\u307F\u307E\u3059\u3002${STOPPED_ADJUST_GUIDE}`
      );
  }
  pass();
} catch (e) {
  emit(
    "ask",
    `guard-bash \u306E\u5185\u90E8\u30A8\u30E9\u30FC(\u30D5\u30A7\u30A4\u30EB\u30AF\u30ED\u30FC\u30BA\u30C9): ${e.message}`
  );
}
