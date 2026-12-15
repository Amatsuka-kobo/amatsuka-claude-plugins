#!/usr/bin/env node

// src/codiel-state.ts
import fs3 from "node:fs";
import path3 from "node:path";

// src/hooks/lib.ts
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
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
var EVALUATIONS_FILE = "evaluations.jsonl";
var OUTCOMES_FILE = "outcomes.jsonl";
var VERDICT_FILE = "verdict.json";
var CODE_PHASES = /* @__PURE__ */ new Set([
  "workflow",
  "test-code",
  "implement",
  "test-loop",
  "fix-loop"
]);
var DOC_PHASES = /* @__PURE__ */ new Set([
  "design",
  "test-spec",
  "dev-plan",
  "intent-sync"
]);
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
function readJsonl(file) {
  if (!fs2.existsSync(file)) return [];
  const rows = [];
  fs2.readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    try {
      rows.push(JSON.parse(line));
    } catch {
      throw new Error(`Raguel \u306E\u8A18\u9332\u306E\u884C\u304C\u8AAD\u3081\u307E\u305B\u3093: ${file}:${i + 1}`);
    }
  });
  return rows;
}
function readEvaluationIndex(store) {
  return readJsonl(path2.join(store.projectDir, EVALUATIONS_FILE));
}
function readOutcomes(store) {
  const map = /* @__PURE__ */ new Map();
  for (const r of readJsonl(
    path2.join(store.projectDir, OUTCOMES_FILE)
  ))
    map.set(r.evaluationId, r);
  return map;
}
function readVerdictRecord(casePath) {
  try {
    const v = JSON.parse(
      fs2.readFileSync(path2.join(casePath, VERDICT_FILE), "utf8")
    );
    return isObject(v) ? v : void 0;
  } catch {
    return void 0;
  }
}
function findEvaluation(index, evaluationId) {
  return index.findLast((e) => e.evaluationId === evaluationId);
}
function gitHead(dir) {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return null;
  }
}
function gitBranchExists(dir, name) {
  try {
    execFileSync(
      "git",
      ["-C", dir, "show-ref", "--verify", "--quiet", `refs/heads/${name}`],
      { stdio: "ignore" }
    );
    return true;
  } catch {
    return false;
  }
}
function gitMergeBase(dir, a, b) {
  try {
    return execFileSync("git", ["-C", dir, "merge-base", a, b], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return null;
  }
}
function isAncestor(dir, ancestor, descendant) {
  try {
    execFileSync(
      "git",
      ["-C", dir, "merge-base", "--is-ancestor", ancestor, descendant],
      { stdio: "ignore" }
    );
    return true;
  } catch {
    return false;
  }
}
function ownCommitsSince(dir, from, exclude) {
  try {
    return execFileSync(
      "git",
      ["-C", dir, "rev-list", "--no-merges", `${from}..HEAD`, "--not", exclude],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    ).split("\n").filter(Boolean);
  } catch {
    return null;
  }
}
function rawDiff(dir, from, to) {
  try {
    return execFileSync(
      "git",
      [
        "-C",
        dir,
        "diff",
        "--raw",
        "--no-abbrev",
        "--no-renames",
        // サブモジュールを無視する設定があっても、参照の差し替えを差分に出す
        "--ignore-submodules=none",
        "-z",
        from,
        to
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    );
  } catch {
    return null;
  }
}
function mergesSince(dir, from, branchHead) {
  try {
    return execFileSync(
      "git",
      [
        "-C",
        dir,
        "rev-list",
        "--merges",
        "--parents",
        `${from}..HEAD`,
        "--not",
        branchHead
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    ).split("\n").filter(Boolean).map((line) => {
      const [commit, ...parents] = line.split(" ");
      return { commit, parents };
    });
  } catch {
    return null;
  }
}
function gitBranchHead(dir, branch) {
  try {
    return execFileSync(
      "git",
      [
        "-C",
        dir,
        "rev-parse",
        "--verify",
        "-q",
        `refs/heads/${branch}^{commit}`
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    ).trim();
  } catch {
    return null;
  }
}
function gitCurrentBranch(dir) {
  try {
    const out = execFileSync("git", ["-C", dir, "branch", "--show-current"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    return out === "" ? null : out;
  } catch {
    return null;
  }
}
function gitDirtyPaths(dir) {
  try {
    const out = execFileSync(
      "git",
      ["-C", dir, "status", "--porcelain=v1", "-z", "--untracked-files=all"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    );
    const paths = [];
    const parts = out.split("\0");
    for (let i = 0; i < parts.length; i++) {
      const entry = parts[i];
      if (entry.length < 4) continue;
      paths.push(entry.slice(3));
      if (/^[RC]/.test(entry) && i + 1 < parts.length) paths.push(parts[++i]);
    }
    return paths;
  } catch {
    return null;
  }
}
function gitTreeFingerprint(dir, skip) {
  try {
    const git = (args) => execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    });
    const top = git(["rev-parse", "--show-toplevel"]).trim();
    const out = git([
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--no-renames"
    ]);
    const hash = createHash("sha256");
    for (const entry of out.split("\0")) {
      if (entry.length < 4) continue;
      const rel = entry.slice(3);
      const abs = path2.join(top, rel);
      const fromDir = path2.relative(
        realpathOrResolve(dir),
        path2.join(realpathOrResolve(top), rel)
      );
      const relDir = fromDir === ".." || fromDir.startsWith(`..${path2.sep}`) ? null : fromDir.split(path2.sep).join("/");
      if (skip(rel, relDir)) continue;
      const xy = entry.slice(0, 2);
      hash.update(`${xy} ${rel}\0`);
      try {
        const stat = fs2.lstatSync(abs);
        hash.update(
          stat.isSymbolicLink() ? `link:${fs2.readlinkSync(abs)}` : stat.isFile() ? createHash("sha256").update(fs2.readFileSync(abs)).digest("hex") : "other"
        );
      } catch {
        hash.update("absent");
      }
      if (xy[0] !== " " && xy[0] !== "?")
        hash.update(
          `\0index:${execFileSync("git", ["-C", top, "ls-files", "-s", "-z", "--", rel], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })}`
        );
      hash.update("\0");
    }
    return hash.digest("hex");
  } catch {
    return null;
  }
}
function changedPathsSince(dir, base) {
  try {
    return execFileSync(
      "git",
      ["-C", dir, "diff", "--name-only", "--no-renames", "-z", base, "HEAD"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    ).split("\0").filter(Boolean);
  } catch {
    return null;
  }
}
function evaluatedFiles(store, evaluationId) {
  const row = findEvaluation(readEvaluationIndex(store), evaluationId);
  const v = row && readVerdictRecord(row.casePath);
  if (!v || !isObject(v.subject) || !Array.isArray(v.subject.files)) return null;
  return v.subject.files.map((f) => path2.posix.normalize(f.path));
}
function sha256OfFile(file) {
  try {
    return createHash("sha256").update(fs2.readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
}
function missingExpectedDoc(input, files) {
  const paths = files.map((f) => path2.posix.normalize(f.path));
  const listed = paths.length > 0 ? paths.join(", ") : "\u306A\u3057";
  const need = (expected, found) => found ? null : `${input.phase} \u306E\u8A55\u4FA1\u306B ${expected} \u304C\u542B\u307E\u308C\u3066\u3044\u307E\u305B\u3093(\u8A55\u4FA1\u3057\u305F\u30D5\u30A1\u30A4\u30EB: ${listed})\u3002${expected} \u3092 paths \u306B\u5165\u308C\u3066\u8A55\u4FA1\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`;
  if (input.phase === "design" || input.phase === "dev-plan") {
    const expected = path2.posix.join(input.runDocsDir, `${input.phase}.md`);
    return need(expected, paths.includes(expected));
  }
  if (input.phase === "test-spec") {
    const underTests = (p) => input.testsDir === "." || p.startsWith(`${input.testsDir}/`);
    return need(
      `${input.testsDir}/ \u914D\u4E0B\u306E spec.md \u304B cases.md`,
      paths.some(
        (p) => underTests(p) && ["spec.md", "cases.md"].includes(path2.posix.basename(p))
      )
    );
  }
  return null;
}
function checkEvaluationRow(row, input) {
  if (!row)
    return `Raguel \u306E\u8A55\u4FA1\u306E\u7D22\u5F15\u306B evaluationId ${input.evaluationId} \u306E\u884C\u304C\u3042\u308A\u307E\u305B\u3093(\u8A55\u4FA1\u306E\u8A18\u9332\u304C\u7121\u3044\u3002\u6383\u9664\u6E08\u307F\u304B\u3001\u5B58\u5728\u3057\u306A\u3044)`;
  if (row.runId !== input.runId || row.phase !== input.phase)
    return `evaluationId ${input.evaluationId} \u306F\u5225\u306E run \u304B\u30D5\u30A7\u30FC\u30BA\u306E\u8A55\u4FA1\u3067\u3059(\u7D22\u5F15: runId ${row.runId}\u30FBphase ${row.phase}\u3001\u3053\u306E run: runId ${input.runId}\u30FBphase ${input.phase})`;
  if (row.verdict !== input.verdict)
    return `--verdict ${input.verdict} \u304C Raguel \u306E\u8A55\u4FA1\u306E verdict ${row.verdict} \u3068\u5408\u3044\u307E\u305B\u3093(evaluationId: ${input.evaluationId})`;
  return null;
}
function checkGate(input) {
  const index = readEvaluationIndex(input.store);
  const row = findEvaluation(index, input.evaluationId);
  const rowProblem = checkEvaluationRow(row, input);
  if (rowProblem || !row) return rowProblem;
  const last = index.findLast(
    (e) => e.runId === input.runId && e.phase === input.phase
  );
  if (last && last.evaluationId !== input.evaluationId)
    return `evaluationId ${input.evaluationId} \u306F ${input.phase} \u306E\u6700\u65B0\u306E\u8A55\u4FA1\u3067\u306F\u3042\u308A\u307E\u305B\u3093(\u6700\u65B0: ${last.evaluationId}\u3001verdict: ${last.verdict})`;
  const v = readVerdictRecord(row.casePath);
  if (!v) return `verdict.json \u3092\u8AAD\u3081\u307E\u305B\u3093: ${row.casePath}`;
  for (const key of ["evaluationId", "runId", "phase", "verdict"])
    if (v[key] !== row[key])
      return `verdict.json \u306E ${key}(${String(v[key])})\u304C\u8A55\u4FA1\u306E\u7D22\u5F15(${row[key]})\u3068\u5408\u3044\u307E\u305B\u3093: ${row.casePath}`;
  if (input.jevApproved) {
    const outcome = readOutcomes(input.store).get(input.evaluationId);
    if (!outcome)
      return `--jev-approved \u306B\u306F Raguel \u306E\u88C1\u5B9A\u306E\u8A18\u9332\u304C\u8981\u308A\u307E\u3059(evaluationId ${input.evaluationId} \u306E\u884C\u304C\u3042\u308A\u307E\u305B\u3093)\u3002record_outcome \u3067 Jev \u306E\u88C1\u5B9A(ruling jev-as-is)\u3092\u8A18\u9332\u3057\u3066\u304F\u3060\u3055\u3044`;
    if (outcome.ruling !== "jev-as-is")
      return `ASK \u3092 --jev-approved \u3067\u901A\u3059\u306B\u306F\u88C1\u5B9A\u306E ruling \u304C jev-as-is \u3067\u3042\u308B\u3053\u3068\u304C\u8981\u308A\u307E\u3059(\u8A18\u9332: ${outcome.ruling})`;
  }
  if (input.humanApproved) {
    const outcome = readOutcomes(input.store).get(input.evaluationId);
    if (!outcome)
      return `--human-approved \u306B\u306F Raguel \u306E\u88C1\u5B9A\u306E\u8A18\u9332\u304C\u8981\u308A\u307E\u3059(evaluationId ${input.evaluationId} \u306E\u884C\u304C\u3042\u308A\u307E\u305B\u3093)\u3002record_outcome \u3067\u4EBA\u306E\u88C1\u5B9A\u3092\u8A18\u9332\u3057\u3066\u304F\u3060\u3055\u3044`;
    const want = row.verdict === "ASK" ? ["as-is", "false-positive"] : row.verdict === "STOP" ? ["false-positive"] : null;
    if (want && !want.includes(String(outcome.ruling)))
      return `${row.verdict} \u3092 --human-approved \u3067\u901A\u3059\u306B\u306F\u88C1\u5B9A\u306E ruling \u304C ${want.join(" \u304B ")} \u3067\u3042\u308B\u3053\u3068\u304C\u8981\u308A\u307E\u3059(\u8A18\u9332: ${outcome.ruling})`;
  }
  const subject = isObject(v.subject) ? v.subject : void 0;
  if (!subject) return `verdict.json \u306B subject \u304C\u3042\u308A\u307E\u305B\u3093: ${row.casePath}`;
  if (CODE_PHASES.has(input.phase)) {
    const head = gitHead(input.root);
    if (!head || subject.head !== head)
      return `\u8A55\u4FA1\u3057\u305F HEAD(${subject.head})\u304C\u73FE\u5728\u306E HEAD(${head})\u3068\u5408\u3044\u307E\u305B\u3093\u3002\u4ECA\u306E HEAD \u3067\u8A55\u4FA1\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`;
    if (!input.startHead || subject.base !== input.startHead)
      return `\u8A55\u4FA1\u306E\u8D77\u70B9(${subject.base})\u304C\u30D5\u30A7\u30FC\u30BA\u306E\u958B\u59CB\u306E HEAD(${input.startHead ?? "\u8A18\u9332\u306A\u3057"})\u3068\u5408\u3044\u307E\u305B\u3093\u3002baseRef \u306B\u30D5\u30A7\u30FC\u30BA\u306E\u958B\u59CB\u306E HEAD \u3092\u6E21\u3057\u3066\u8A55\u4FA1\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`;
    if (subject.paths !== void 0)
      return `\u8A55\u4FA1\u306E\u7BC4\u56F2\u304C paths(${JSON.stringify(subject.paths)})\u3067\u7D5E\u3089\u308C\u3066\u3044\u307E\u3059\u3002code \u7CFB\u30D5\u30A7\u30FC\u30BA\u306F paths \u3092\u6E21\u3055\u305A\u306B\u3001\u30D5\u30A7\u30FC\u30BA\u306E\u5DEE\u5206\u306E\u5168\u4F53\u3092\u8A55\u4FA1\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`;
  }
  if (DOC_PHASES.has(input.phase)) {
    const files = Array.isArray(subject.files) ? subject.files : [];
    for (const f of files) {
      const now = sha256OfFile(path2.join(input.root, f.path));
      if (now !== f.sha256)
        return `${f.path} \u304C\u8A55\u4FA1\u306E\u5F8C\u306B\u5909\u308F\u3063\u3066\u3044\u307E\u3059(\u8A18\u9332: ${f.sha256}\u3001\u73FE\u5728: ${now})\u3002\u4ECA\u306E\u4E2D\u8EAB\u3067\u8A55\u4FA1\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`;
    }
    return missingExpectedDoc(input, files);
  }
  return null;
}
function phaseStops(index, runId, phase) {
  return index.filter(
    (e) => e.runId === runId && e.phase === phase && e.verdict === "STOP"
  );
}
function isOpenStop(e, outcomes) {
  return e.verdict === "STOP" && e.judgeStatus === "ok" && outcomes.get(e.evaluationId)?.ruling !== "false-positive";
}
function openPhaseStops(store, runId, phase, approved = []) {
  const outcomes = readOutcomes(store);
  return phaseStops(readEvaluationIndex(store), runId, phase).filter(
    (e) => isOpenStop(e, outcomes) && !approved.includes(e.evaluationId)
  );
}
function unresolvedStops(store, runId, approved = []) {
  const outcomes = readOutcomes(store);
  return readEvaluationIndex(store).filter(
    (e) => e.runId === runId && isOpenStop(e, outcomes) && !approved.includes(e.evaluationId)
  ).map((e) => e.evaluationId);
}
function unresolvedAsks(store, runId, approved = []) {
  const outcomes = readOutcomes(store);
  return readEvaluationIndex(store).filter(
    (e) => e.runId === runId && e.verdict === "ASK" && !outcomes.get(e.evaluationId)?.ruling && !approved.includes(e.evaluationId)
  );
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
var GATED = /* @__PURE__ */ new Set([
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
var SKIPPABLE = /* @__PURE__ */ new Set(["discuss", "design", "fix-loop"]);
var LIGHT_ONLY_SKIPPABLE = /* @__PURE__ */ new Set(["discuss", "design"]);
var MODE_SKIPPED = {
  standard: ["workflow"],
  workflow: ["design", "test-spec", "dev-plan", "test-code", "implement"],
  // サブの state は、親 run が受け持つフェーズを持たない
  sub: [
    "intent",
    "discuss",
    "workflow",
    "intent-sync",
    "triage",
    "adjust",
    "finalize"
  ]
};
var modeOf = (st) => st.mode ?? "standard";
var isModeSkipped = (st, name) => (
  // 一覧に無い mode(先のバージョンが書いた state)では、どのフェーズも当てない
  (MODE_SKIPPED[modeOf(st)] ?? []).includes(name) && st.phases[name]?.verdict === "SKIPPED"
);
var TERMINAL = /* @__PURE__ */ new Set([
  "stopped",
  "awaiting_outcome",
  "completed",
  "rejected"
]);
var SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
var SLUG_MAX = 40;
var V1_RUN_RE = /^issue-\d+$/;
var INTENT_PATH_RE = /^docs\/intents\/[^/]+\.md$/;
var INTEGRATIONS = ["github", "local"];
var VERDICTS = ["PROCEED", "ASK", "STOP"];
var BOOL_FLAGS = [
  "active",
  "human-approved",
  "jev-approved",
  "intent-only",
  "final",
  "abandon-waits",
  "merged"
];
var SUB_COMMANDS = /* @__PURE__ */ new Set([
  "get",
  "start-phase",
  "skip-phase",
  "complete-phase",
  "pass-gate",
  "mark-ask",
  "resume",
  "set-domain",
  "clear-domain",
  "step-add",
  "step-update",
  "waves",
  "record-attempt",
  "set-test-edit",
  "clear-test-edit"
]);
var SUB_TABLE_COMMANDS = /* @__PURE__ */ new Set([
  "sub-add",
  "sub-update",
  "sub-reset",
  "sub-drop"
]);
var RAGUEL_RUN_ID_MAX = 64;
var SUB_RESET_FROM = ["design", "implement", "fix-loop"];
var LOCKFILES = /* @__PURE__ */ new Set([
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
var PARALLEL_MAX = 4;
var STEP_STATUSES = [
  "pending",
  "running",
  "reviewing",
  "merged",
  "failed"
];
var STEP_TRANSITIONS = {
  "pending>running": ["worktree", "branch", "base"],
  "running>reviewing": [],
  "reviewing>merged": ["head"],
  "running>failed": [],
  "reviewing>failed": [],
  "failed>pending": []
};
var STEP_RECORD_FLAGS = ["worktree", "branch", "base", "head"];
var STEP_KINDS = ["step", "test-code", "test-loop"];
var SPEC_ID_RE = /^(units\/.+|e2e\/backend\/.+|e2e\/(frontend|cli)\/[^/]+)$/;
var DEFAULT_TESTS_DIR = "docs/codiel/tests";
var DEFAULT_RUNS_DIR = "docs/codiel/runs";
var fail = (msg, code = 1) => {
  process.stderr.write(`${msg}
`);
  process.exit(code);
};
var ok = (obj) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}
`);
  return void 0;
};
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
function writeState(p, state) {
  state.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  const tmp = `${p}.tmp`;
  fs3.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}
`);
  fs3.renameSync(tmp, p);
}
function runDir(root, slug) {
  return path3.join(root, ".codiel", "runs", slug);
}
function runStatePath(root, slug) {
  return path3.join(runDir(root, slug), "state.json");
}
function hasLegacyTries(root, slug) {
  const dir = runDir(root, slug);
  if (!fs3.existsSync(dir)) return false;
  return fs3.readdirSync(dir).some((d) => /^try-\d+$/.test(d));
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
function stoppedAdjustRuns(root) {
  const broken = [];
  const runs = allRuns(root, broken).flatMap(
    (r) => !r.legacy && r.state.status === "stopped" && r.state.adjustBaseHead ? [{ runId: r.state.runId }] : []
  );
  return [...runs, ...broken.map((runId) => ({ runId }))];
}
var STOPPED_ADJUST_GUIDE = "\u81EA\u5206\u3067 codiel-state reopen \u3092\u547C\u3070\u305A\u306B\u3001\u4EBA\u3078\u4F1D\u3048\u3066\u304F\u3060\u3055\u3044\u3002\u89E3\u9664\u3059\u308B\u306B\u306F\u3001\u4EBA\u304C\u305D\u306E run \u306E intent \u306E\u30D1\u30B9\u3067 /codiel:run \u3092\u5B9F\u884C\u3057\u3066\u518D\u958B\u3057(\u623B\u308A\u5148\u306F\u4EBA\u304C\u6C7A\u3081\u308B)\u3001adjust-end \u3067 adjust \u3092\u7D42\u3048\u307E\u3059\u3002adjust \u306E\u9014\u4E2D\u3067 stop \u3059\u308B\u3068\u3001\u307E\u305F\u540C\u3058\u62D2\u5426\u306B\u623B\u308A\u307E\u3059\u3002\u305D\u306E run \u3092\u518D\u958B\u305B\u305A\u306B\u6368\u3066\u308B\u3068\u304D\u306F\u3001codiel-state reopen --slug <slug> --to <adjust \u4EE5\u5916\u306E\u30D5\u30A7\u30FC\u30BA> \u306E\u5F8C\u306B stop \u3067\u6B62\u3081\u307E\u3059(adjustBaseHead \u304C\u6D88\u3048\u308B)\u3002\u6B62\u3081\u305F adjust \u306E run \u304C2\u3064\u4EE5\u4E0A\u3042\u308B\u3068\u304D\u306F\u30011\u3064\u305A\u3064\u3053\u306E\u3069\u3061\u3089\u304B\u3067\u7247\u4ED8\u3051\u307E\u3059\u3002state.json \u3092\u8AAD\u3081\u306A\u3044 run \u3082\u3001\u6B62\u3081\u305F adjust \u306E run \u304B\u3092\u78BA\u304B\u3081\u3089\u308C\u306A\u3044\u306E\u3067\u6570\u3048\u307E\u3059\u3002\u305D\u306E run \u306E state \u3092\u4EBA\u304C\u76F4\u3059\u304B\u3001run \u306E\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u3092\u4EBA\u304C\u7247\u4ED8\u3051\u308B\u307E\u3067\u62D2\u307F\u307E\u3059";
function stoppedAdjustProblem(root, slug, verb) {
  const stopped = stoppedAdjustRuns(root).filter((r) => r.runId !== slug);
  if (stopped.length > 0)
    fail(
      `adjust \u306E\u9014\u4E2D\u3067\u6B62\u3081\u305F run \u304C\u3042\u308A\u307E\u3059: ${stopped.map((r) => r.runId).join(", ")}\u3002\u3053\u306E run \u304C\u3042\u308B\u3046\u3061\u306F push \u3068 PR \u306E\u4F5C\u6210\u304C\u6B62\u307E\u308B\u306E\u3067\u3001\u3053\u306E run \u3092${verb}\u3067\u304D\u307E\u305B\u3093\u3002${STOPPED_ADJUST_GUIDE}`
    );
}
function legacyMessage(slug, st) {
  return `codiel: .codiel/runs/${slug} \u306F 1.2 \u4EE5\u524D\u306E codiel \u3067\u59CB\u3081\u305F run(status: ${st.status})\u3067\u3042\u308A\u30011.3 \u3067\u306F\u7D9A\u3051\u3089\u308C\u306A\u3044\u30021.2 \u306E\u3046\u3061\u306B\u7D42\u3048\u308B\u304B\u3001\`codiel-state stop --slug ${slug} --reason migrate\` \u3067\u6B62\u3081\u3066\u304B\u3089\u3001intent \u306E\u30D5\u30A1\u30A4\u30EB\u540D\u3068 frontmatter \u306E run \u3092\u65B0\u3057\u3044 slug \u306B\u4ED8\u3051\u76F4\u3057\u3066 \`/codiel:run\` \u3067\u59CB\u3081\u308B\u3002`;
}
function readCodielConfig(codielRoot) {
  const file = path3.join(codielRoot, ".codiel", "config.json");
  if (!fs3.existsSync(file))
    return { testsDir: DEFAULT_TESTS_DIR, runsDir: DEFAULT_RUNS_DIR };
  let cfg;
  try {
    cfg = JSON.parse(fs3.readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} \u3092 JSON \u3068\u3057\u3066\u8AAD\u3081\u307E\u305B\u3093`);
  }
  if (typeof cfg !== "object" || cfg === null || Array.isArray(cfg))
    throw new Error(`${file} \u306F JSON \u306E\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u306B\u3057\u3066\u304F\u3060\u3055\u3044`);
  const obj = cfg;
  return {
    testsDir: configDir(obj, "testsDir", DEFAULT_TESTS_DIR),
    runsDir: configDir(obj, "runsDir", DEFAULT_RUNS_DIR)
  };
}
function configDir(cfg, key, fallback) {
  if (!(key in cfg)) return fallback;
  const v = cfg[key];
  if (typeof v !== "string") throw new Error(`${key} \u306F\u6587\u5B57\u5217\u306B\u3057\u3066\u304F\u3060\u3055\u3044`);
  if (v === "") throw new Error(`${key} \u306B\u7A7A\u6587\u5B57\u5217\u306F\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093`);
  if (path3.posix.isAbsolute(v) || path3.win32.isAbsolute(v))
    throw new Error(`${key} \u306B\u306F repoRoot \u76F8\u5BFE\u306E\u30D1\u30B9\u3092\u66F8\u3044\u3066\u304F\u3060\u3055\u3044: ${v}`);
  if (v.split(/[/\\]/).includes(".."))
    throw new Error(`${key} \u306B .. \u306E\u30BB\u30B0\u30E1\u30F3\u30C8\u306F\u4F7F\u3048\u307E\u305B\u3093: ${v}`);
  return normalizeRel(v);
}
function gitignoreLines(testsDir) {
  const base = normalizeRel(testsDir);
  const prefix = base === "." ? "" : `${base}/`;
  const reports = `${prefix}e2e/**/reports/[0-9]*-*`;
  return [
    ".codiel/runs/",
    ".codiel/reports/",
    `${reports}/**`,
    `!${reports}/results.json`,
    `!${reports}/summary.md`,
    `!${reports}/failure.md`
  ];
}
function missingGitignoreLines(codielRoot, required) {
  const file = path3.join(codielRoot, ".gitignore");
  const present = new Set(
    fs3.existsSync(file) ? fs3.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#")) : []
  );
  return required.filter((l) => !present.has(l));
}
function parseArgs(argv) {
  const pos = [];
  const flags = {};
  const bools = /* @__PURE__ */ new Set();
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].slice(2);
    if (!argv[i].startsWith("--")) pos.push(argv[i]);
    else if (BOOL_FLAGS.includes(name)) bools.add(name);
    else {
      flags[name] = argv[i + 1];
      i++;
    }
  }
  return { pos, flags, bools };
}
function expandBraces(glob) {
  const open = glob.indexOf("{");
  if (open === -1) return [glob];
  const cuts = [];
  let depth = 0;
  for (let i = open; i < glob.length; i++) {
    const c = glob[i];
    if (c === "{") depth++;
    else if (c === "," && depth === 1) cuts.push(i);
    else if (c === "}" && --depth === 0) {
      const head = glob.slice(0, open);
      const tail = glob.slice(i + 1);
      const alts = [];
      let from = open + 1;
      for (const cut of [...cuts, i]) {
        alts.push(glob.slice(from, cut));
        from = cut + 1;
      }
      return alts.flatMap((alt) => expandBraces(head + alt + tail));
    }
  }
  return [glob];
}
function fixedSegments(glob) {
  const segs = glob.split("/").filter((s) => s !== "" && s !== ".");
  const i = segs.findIndex((s) => /[*?[{]/.test(s));
  return i === -1 ? segs : segs.slice(0, i);
}
function globsOverlap(a, b) {
  for (const x of expandBraces(a).map(fixedSegments))
    for (const y of expandBraces(b).map(fixedSegments)) {
      const n = Math.min(x.length, y.length);
      if (x.slice(0, n).every((s, i) => s === y[i])) return true;
    }
  return false;
}
function touchesLockfile(files) {
  return files.flatMap(expandBraces).some((f) => LOCKFILES.has(f.split("/").pop() ?? ""));
}
function planWaves(steps) {
  const ids = Object.keys(steps);
  for (const id of ids)
    for (const d of steps[id].deps) {
      if (!(d in steps))
        throw new Error(
          `\u30B9\u30C6\u30C3\u30D7 ${id} \u306E\u524D\u63D0\u30B9\u30C6\u30C3\u30D7 ${d} \u306F\u767B\u9332\u3055\u308C\u3066\u3044\u307E\u305B\u3093`
        );
      if (steps[d].final && !steps[id].final)
        throw new Error(
          `\u30B9\u30C6\u30C3\u30D7 ${id} \u306F\u6700\u7D42\u30B9\u30C6\u30C3\u30D7 ${d} \u3092\u524D\u63D0\u306B\u3067\u304D\u307E\u305B\u3093(\u6700\u7D42\u30B9\u30C6\u30C3\u30D7\u306F\u5168\u30B0\u30EB\u30FC\u30D7\u306E\u5F8C\u306B\u5B9F\u884C\u3059\u308B)`
        );
    }
  const placed = /* @__PURE__ */ new Set();
  const readyOf = (rest2) => {
    const ready = rest2.filter(
      (id) => steps[id].deps.every((d) => placed.has(d))
    );
    if (ready.length === 0)
      throw new Error(`\u5FAA\u74B0\u4F9D\u5B58\u304C\u3042\u308A\u307E\u3059: ${rest2.join(", ")}`);
    return ready;
  };
  const groups = [];
  let rest = ids.filter((id) => !steps[id].final);
  while (rest.length > 0) {
    const ready = readyOf(rest);
    const group = touchesLockfile(steps[ready[0]].files) ? { steps: [ready[0]], mode: "serial" } : { steps: [], mode: "parallel" };
    if (group.mode === "parallel")
      for (const id of ready) {
        if (group.steps.length === PARALLEL_MAX) break;
        const { files } = steps[id];
        if (touchesLockfile(files)) continue;
        const clash = group.steps.some(
          (m) => steps[m].files.some((a) => files.some((b) => globsOverlap(a, b)))
        );
        if (!clash) group.steps.push(id);
      }
    for (const id of group.steps) placed.add(id);
    rest = rest.filter((id) => !placed.has(id));
    groups.push(group);
  }
  const final = [];
  let finals = ids.filter((id) => steps[id].final);
  while (finals.length > 0) {
    const id = readyOf(finals)[0];
    final.push(id);
    placed.add(id);
    finals = finals.filter((f) => f !== id);
  }
  return { groups, final };
}
function oneOf(flags, name, values) {
  const v = flags[name];
  if (v === void 0) fail(`--${name} \u304C\u5FC5\u8981\u3067\u3059`);
  if (!values.includes(v))
    fail(`\u4E0D\u6B63\u306A --${name}: ${v}\u3002\u8A31\u3055\u308C\u308B\u5024\u306F ${values.join(", ")} \u3067\u3059`);
  return v;
}
function imageUpload(flags, integration) {
  const v = oneOf(flags, "image-upload", [
    "gh-attach",
    "browser",
    "gh-attach,browser",
    "none"
  ]);
  const github = integration === "github";
  return {
    ghAttach: github && v.includes("gh-attach"),
    browser: github && v.includes("browser")
  };
}
function jsonList(flags, name, required) {
  const raw = flags[name];
  if (raw === void 0) {
    if (required) fail(`--${name} \u304C\u5FC5\u8981\u3067\u3059`);
    return [];
  }
  let v = null;
  try {
    v = JSON.parse(raw);
  } catch {
    fail(`--${name} \u306F JSON \u306E\u914D\u5217\u3067\u6E21\u3057\u3066\u304F\u3060\u3055\u3044: ${raw}`);
  }
  if (!Array.isArray(v) || !v.every((s) => typeof s === "string" && s !== ""))
    fail(`--${name} \u306F\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u306E JSON \u914D\u5217\u3067\u6E21\u3057\u3066\u304F\u3060\u3055\u3044: ${raw}`);
  return v;
}
function stepKind(flags) {
  return "kind" in flags ? oneOf(flags, "kind", STEP_KINDS) : "step";
}
function stepTable(st, kind) {
  if (kind === "test-code") {
    st.testCode ??= { units: {} };
    return st.testCode.units;
  }
  if (kind === "test-loop") {
    st.testLoop ??= { units: {} };
    return st.testLoop.units;
  }
  st.implement ??= { steps: {} };
  return st.implement.steps;
}
function isSpecDirId(id) {
  return SPEC_ID_RE.test(id) && !/[:\\]/.test(id) && id.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}
function normalizeRel(p) {
  return path3.posix.normalize(p.replaceAll("\\", "/")).replace(/\/+$/, "");
}
function newState(slug, fields, mode) {
  const phases = {};
  for (const ph of PHASES)
    phases[ph] = {
      status: "pending",
      attempts: 0,
      evaluationId: null,
      verdict: null,
      note: null
    };
  for (const ph of MODE_SKIPPED[mode])
    Object.assign(phases[ph], {
      status: "passed",
      verdict: "SKIPPED",
      note: `mode: ${mode}`
    });
  const now = (/* @__PURE__ */ new Date()).toISOString();
  return {
    version: 2,
    runId: slug,
    ...fields,
    mode,
    raguelRunId: slug,
    status: "active",
    phase: null,
    phases,
    pr: { url: null },
    stopReason: null,
    incidents: [],
    createdAt: now,
    updatedAt: now,
    raguelContract: 2
  };
}
function raguelStore(root) {
  try {
    return resolveRaguelStore(findMainRoot(root));
  } catch (e) {
    return fail(`Raguel \u306E\u8A18\u9332\u3092\u8AAD\u3081\u307E\u305B\u3093: ${e.message}`);
  }
}
function oldContractMessage(st) {
  return `codiel: \u3053\u306E run \u306F Raguel \u306E\u8A18\u9332\u306E\u5F62\u5F0F\u304C\u53E4\u3044(raguelContract \u306A\u3057)\u305F\u3081\u3001\u3053\u306E\u30D0\u30FC\u30B8\u30E7\u30F3\u3067\u306F\u30B2\u30FC\u30C8\u3092\u901A\u305B\u306A\u3044\u3002\`codiel-state stop --slug ${st.runId} --reason migrate\` \u3067\u6B62\u3081\u3066\u304B\u3089\u3001\u65B0\u3057\u3044 slug \u306E intent \u3067\u59CB\u3081\u308B\u3002`;
}
function workflowStartProblem(root, st, passedHead, head) {
  if (!isAncestor(root, passedHead, head))
    return `\u76F4\u524D\u306E\u30B2\u30FC\u30C8\u3092\u901A\u3057\u305F HEAD(${passedHead})\u304C\u3001\u4ECA\u306E HEAD(${head})\u306E\u7956\u5148\u3067\u306F\u3042\u308A\u307E\u305B\u3093`;
  let runsDir;
  try {
    runsDir = readCodielConfig(findMainRoot(root)).runsDir;
  } catch (e) {
    return `.codiel/config.json \u3092\u8AAD\u3081\u307E\u305B\u3093: ${e.message}`;
  }
  const allowed = /* @__PURE__ */ new Set([
    path3.posix.join(runsDir, st.runId, "agenda.md"),
    path3.posix.join(runsDir, st.runId, "discussion.md"),
    st.intent,
    ...(st.subs ?? []).map((sub) => sub.intent)
  ]);
  const changed = changedPathsSince(root, passedHead);
  if (!changed)
    return `\u76F4\u524D\u306E\u30B2\u30FC\u30C8\u306E\u5F8C\u306E\u5909\u66F4\u3092\u8AAD\u3081\u307E\u305B\u3093(git diff ${passedHead} HEAD \u304C\u5931\u6557\u3057\u305F)`;
  const extra = changed.filter((p) => !allowed.has(p));
  return extra.length === 0 ? null : `\u76F4\u524D\u306E\u30B2\u30FC\u30C8\u306E\u5F8C\u306B\u3001discuss \u306E\u6587\u66F8\u3068 intent \u6587\u66F8\u306E\u307B\u304B\u306E\u30D5\u30A1\u30A4\u30EB\u306E\u30B3\u30DF\u30C3\u30C8\u304C\u3042\u308B(${passedHead}..${head}: ${extra.join(", ")})`;
}
function continuityProblem(root, st, phase, head) {
  const stageIdx = STAGES.findIndex((s) => s.includes(phase));
  for (let i = stageIdx - 1; i >= 0; i--) {
    const gated = STAGES[i].filter((p) => GATED.has(p));
    if (gated.length === 0) continue;
    if (gated.every((p) => isModeSkipped(st, p))) continue;
    const found = gated.flatMap((p) => {
      const h = st.phases[p].passedHead;
      return h ? [{ phase: p, passedHead: h }] : [];
    });
    if (found.length === 0 && phase === "workflow") continue;
    if (found.length === 0) return null;
    if (phase === "workflow")
      return workflowStartProblem(
        root,
        st,
        st.rebaseHead ?? found[0].passedHead,
        head
      );
    const names = found.map((c) => c.phase).join("\u30FB");
    if (found.some((c) => CODE_PHASES.has(c.phase))) {
      const passedHead = st.rebaseHead ?? found[0].passedHead;
      return passedHead === head ? null : `\u8A55\u4FA1\u306E\u5F8C\u306B\u30B3\u30DF\u30C3\u30C8\u304C\u3042\u308B(${passedHead}..${head})\u3002${names} \u3092\u8A55\u4FA1\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`;
    }
    const base = found.find(
      (c) => found.every((o) => isAncestor(root, c.passedHead, o.passedHead))
    ) ?? found[0];
    const allowed = /* @__PURE__ */ new Set();
    for (const c of found) {
      const files = evaluatedFiles(
        raguelStore(root),
        st.phases[c.phase].evaluationId ?? ""
      );
      if (!files)
        return `${c.phase} \u306E\u8A55\u4FA1\u306E\u8A18\u9332(evaluationId: ${st.phases[c.phase].evaluationId})\u304B\u3089\u8A55\u4FA1\u3057\u305F\u6587\u66F8\u3092\u8AAD\u3081\u307E\u305B\u3093`;
      for (const f of files) allowed.add(f);
    }
    const since = st.rebaseHead ?? base.passedHead;
    const changed = changedPathsSince(root, since);
    if (!changed)
      return `\u8A55\u4FA1\u306E\u5F8C\u306E\u5909\u66F4\u3092\u8AAD\u3081\u307E\u305B\u3093(git diff ${since} HEAD \u304C\u5931\u6557\u3057\u305F)`;
    const extra = changed.filter((p) => !allowed.has(p));
    return extra.length === 0 ? null : `\u8A55\u4FA1\u306E\u5F8C\u306B\u3001\u8A55\u4FA1\u3057\u305F\u6587\u66F8\u306E\u307B\u304B\u306E\u30D5\u30A1\u30A4\u30EB\u306E\u30B3\u30DF\u30C3\u30C8\u304C\u3042\u308B(${since}..${head}: ${extra.join(", ")})\u3002${names} \u3092\u8A55\u4FA1\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`;
  }
  if (phase === "workflow")
    return "workflow \u3092\u958B\u59CB\u3067\u304D\u307E\u305B\u3093\u3002HEAD \u3092\u8A18\u9332\u3057\u3066\u901A\u3057\u305F\u30B2\u30FC\u30C8\u304C\u3042\u308A\u307E\u305B\u3093(\u30B3\u30DF\u30C3\u30C8\u306E\u7121\u3044\u30EA\u30DD\u30B8\u30C8\u30EA\u3067 intent \u3092\u901A\u3057\u305F run \u306F\u3001\u6B62\u3081\u3066\u304B\u3089 reopen --to intent \u3067 intent \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044)";
  return null;
}
function loadRun(root, flags, allowLegacy = false) {
  const slug = flags.slug;
  if (!slug) fail("--slug \u304C\u5FC5\u8981\u3067\u3059");
  if (!SLUG_RE.test(slug)) fail(`\u4E0D\u6B63\u306A --slug: ${slug}`);
  const loaded = readRun(root, slug);
  if (!loaded) fail(`run \u304C\u5B58\u5728\u3057\u307E\u305B\u3093: ${slug}`);
  if (loaded.legacy && !allowLegacy) fail(legacyMessage(slug, loaded.state));
  return loaded;
}
function newSubState(parent, entry) {
  const pst = parent.state;
  const st = newState(
    pst.runId,
    {
      issue: entry.issue,
      intent: entry.intent,
      branch: entry.branch,
      integration: pst.integration,
      scale: entry.scale,
      imageUpload: pst.imageUpload,
      knowledgeTarget: pst.knowledgeTarget
    },
    "sub"
  );
  st.raguelRunId = entry.raguelRunId;
  st.baseBranch = `codiel/${pst.runId}`;
  if (entry.scale === "light")
    Object.assign(st.phases.design, {
      status: "passed",
      verdict: "SKIPPED",
      note: "scale: light"
    });
  return st;
}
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
function findSub(parent, sub) {
  if (!sub) return fail("--sub \u304C\u5FC5\u8981\u3067\u3059");
  if (!SLUG_RE.test(sub) || sub.length > SLUG_MAX)
    return fail(`\u4E0D\u6B63\u306A --sub: ${sub}`);
  if (modeOf(parent.state) !== "workflow")
    return fail(
      `--sub \u306F mode \u304C workflow \u306E run \u3067\u3060\u3051\u4F7F\u3048\u307E\u3059(mode: ${modeOf(parent.state)})`
    );
  const entry = (parent.state.subs ?? []).find((e) => e.slug === sub);
  if (!entry) return fail(`\u30B5\u30D6 intent \u304C\u767B\u9332\u3055\u308C\u3066\u3044\u307E\u305B\u3093: ${sub}`);
  return entry;
}
function isSubStateShape(st) {
  if (typeof st !== "object" || st === null || Array.isArray(st)) return false;
  const phases = st.phases;
  if (typeof phases !== "object" || phases === null) return false;
  return PHASES.every(
    (ph) => typeof phases[ph] === "object" && phases[ph] !== null
  );
}
function subWorktreeProblem(gitRoot) {
  let real;
  try {
    if (fs3.lstatSync(gitRoot).isSymbolicLink())
      return `\u30B5\u30D6\u306E worktree \u304C symlink \u3067\u3059: ${gitRoot}`;
    real = fs3.realpathSync(gitRoot);
  } catch {
    return `\u30B5\u30D6\u306E worktree \u304C\u3042\u308A\u307E\u305B\u3093: ${gitRoot}`;
  }
  const top = gitToplevel(gitRoot);
  if (!top || fs3.realpathSync(top) !== real)
    return `\u30B5\u30D6\u306E worktree \u304C git \u306E\u4F5C\u696D\u30C4\u30EA\u30FC\u3067\u306F\u3042\u308A\u307E\u305B\u3093: ${gitRoot}\u3002git worktree add \u3067\u4F5C\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`;
  return null;
}
function resolveSub(root, flags, cmd) {
  const parent = loadRun(root, flags, cmd === "get");
  const entry = findSub(parent, flags.sub);
  const statePath = path3.join(subDir(parent, entry.slug), "state.json");
  const readOnly = cmd === "get";
  if (!readOnly && TERMINAL.has(parent.state.status))
    fail(
      `\u89AA\u306E run \u304C\u7D42\u7AEF\u72B6\u614B\u3067\u3059(${parent.state.status})\u3002\u30B5\u30D6 intent \u306E state \u306F\u9032\u3081\u3089\u308C\u307E\u305B\u3093`
    );
  const adjusting = adjustProblem(parent.state, cmd);
  if (adjusting) fail(adjusting);
  if (!readOnly && entry.merged)
    fail(`\u30B5\u30D6 intent ${entry.slug} \u306F\u30DE\u30FC\u30B8\u6E08\u307F\u3067\u3059`);
  if (!readOnly && entry.dropped)
    fail(`\u30B5\u30D6 intent ${entry.slug} \u306F sub-drop \u3067\u5916\u3057\u3066\u3044\u307E\u3059`);
  if (!fs3.existsSync(statePath))
    fail(`\u30B5\u30D6 intent ${entry.slug} \u306F state \u3092\u6301\u3061\u307E\u305B\u3093: ${statePath}`);
  let state;
  try {
    state = readSubState(parent, entry.slug);
  } catch (e) {
    return fail(
      `\u30B5\u30D6\u306E state \u3092\u8AAD\u3081\u307E\u305B\u3093: ${statePath}(${e.message})`
    );
  }
  if (!isSubStateShape(state))
    fail(`\u30B5\u30D6\u306E state \u3092\u8AAD\u3081\u307E\u305B\u3093: ${statePath}(\u30D5\u30A7\u30FC\u30BA\u304C\u6B20\u3051\u3066\u3044\u307E\u3059)`);
  if (readOnly)
    return {
      parent,
      entry,
      latest: { statePath, state },
      gitRoot: root
    };
  if (!entry.worktree)
    fail(
      `\u30B5\u30D6 intent ${entry.slug} \u306E worktree \u304C\u8A18\u9332\u3055\u308C\u3066\u3044\u307E\u305B\u3093\u3002sub-update --worktree \u3067\u8A18\u9332\u3057\u3066\u304F\u3060\u3055\u3044`
    );
  const gitRoot = path3.join(root, entry.worktree);
  const problem = subWorktreeProblem(gitRoot);
  if (problem) fail(problem);
  return {
    parent,
    entry,
    latest: { statePath, state },
    gitRoot
  };
}
function subStageOf(parent, entry) {
  if (entry.dropped) return { stage: "dropped", awaiting: false, prUrl: null };
  let st;
  try {
    st = readSubState(parent, entry.slug);
    if (!isSubStateShape(st)) throw new Error("phases");
  } catch {
    return {
      stage: entry.merged ? "merged" : "broken",
      awaiting: false,
      prUrl: null
    };
  }
  const prUrl = st.pr?.url ?? null;
  if (entry.merged) return { stage: "merged", awaiting: false, prUrl };
  const awaiting = Object.values(st.phases).some(
    (ph) => ph.status === "awaiting_human"
  );
  if (st.phases.pr.status !== "passed")
    return { stage: "implement", awaiting, prUrl };
  return {
    stage: st.phases["fix-loop"].status === "passed" ? "merge" : "review-fix",
    awaiting,
    prUrl
  };
}
function nextResetOf(parent, sub) {
  const dir = path3.join(subDir(parent, sub), "archive");
  if (!fs3.existsSync(dir)) return 1;
  const m = fs3.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).length + 1;
  if (m === 1) return m;
  const last = path3.join(dir, `${m - 1}.json`);
  const cur = path3.join(subDir(parent, sub), "state.json");
  try {
    const now = fs3.existsSync(cur) ? fs3.readFileSync(cur, "utf8") : "{}\n";
    return fs3.readFileSync(last, "utf8") === now ? m - 1 : m;
  } catch {
    return m;
  }
}
function subRaguelRunIds(parent, entry) {
  const base = `${parent.state.runId}.s${entry.k}`;
  const resets = nextResetOf(parent, entry.slug) - 1;
  const ids = [base];
  for (let m = 1; m <= resets; m++) ids.push(`${base}.r${m}`);
  return [.../* @__PURE__ */ new Set([...ids, entry.raguelRunId])];
}
var COMMIT_ID_RE = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
function openStops(st, store, approved = []) {
  const index = readEvaluationIndex(store);
  return Object.entries(st.phases ?? {}).flatMap(([name, ph]) => {
    if (ph?.verdict !== "STOP" || ph.humanApproved || ph.evaluationId && approved.includes(ph.evaluationId) || ruledFalsePositive(store, ph, st.raguelRunId, name))
      return [];
    const row = ph.evaluationId ? findEvaluation(index, ph.evaluationId) : void 0;
    const evaluated = row?.runId === st.raguelRunId && row.phase === name && row.verdict === "STOP";
    return [
      evaluated ? { id: ph.evaluationId, evaluated: true } : { id: ph.evaluationId ?? `${name} \u306E STOP`, evaluated: false }
    ];
  });
}
function addStops(into, more) {
  for (const s of more) if (!into.some((t) => t.id === s.id)) into.push(s);
}
function readSubStateForGate(parent, entry) {
  if (!fs3.existsSync(path3.join(subDir(parent, entry.slug), "state.json")))
    return { old: null, broken: false };
  try {
    const st = readSubState(parent, entry.slug);
    return isSubStateShape(st) ? { old: st, broken: false } : { old: null, broken: true };
  } catch {
    return { old: null, broken: true };
  }
}
function subStopGate(root, parent, entry, old, humanApproved, action) {
  const approved = entry.approvedStops ?? [];
  let stops = [];
  try {
    const store = raguelStore(root);
    if (old) addStops(stops, openStops(old, store, approved));
    for (const id of subRaguelRunIds(parent, entry)) {
      addStops(
        stops,
        unresolvedStops(store, id, approved).map((ev) => ({
          id: ev,
          evaluated: true
        }))
      );
      addStops(
        stops,
        unresolvedAsks(store, id, approved).map((e) => ({
          id: e.evaluationId,
          evaluated: true
        }))
      );
    }
  } catch (e) {
    if (!humanApproved)
      fail(`Raguel \u306E\u8A18\u9332\u3092\u8AAD\u3081\u307E\u305B\u3093: ${e.message}`);
    stops = [];
  }
  if (humanApproved) {
    entry.approvedStops = [
      .../* @__PURE__ */ new Set([
        ...approved,
        ...stops.filter((s) => s.evaluated).map((s) => s.id)
      ])
    ];
    return;
  }
  const pending = old ? Object.entries(old.phases).filter(
    ([, ph]) => ph?.status === "awaiting_human" && !(ph.verdict === "STOP" && ph.evaluationId && approved.includes(ph.evaluationId))
  ).map(([name]) => name) : [];
  if (pending.length > 0 || stops.length > 0)
    fail(
      `\u30B5\u30D6 intent ${entry.slug} \u306B\u306F\u3001\u4EBA\u306E\u88C1\u5B9A\u3092\u5F85\u3064\u30D5\u30A7\u30FC\u30BA(${pending.join(", ") || "\u306A\u3057"})\u304B\u3001\u8AA4\u691C\u77E5\u306E\u88C1\u5B9A\u306E\u7121\u3044 Raguel \u306E STOP \u304B\u88C1\u5B9A\u306E\u7121\u3044 ASK(evaluationId: ${stops.map((s) => s.id).join(", ") || "\u306A\u3057"})\u304C\u3042\u308A\u307E\u3059\u3002${action}\u3088\u3044\u304B\u4EBA\u306B\u78BA\u304B\u3081\u3001\u627F\u8A8D\u3055\u308C\u305F\u3089 --human-approved \u3092\u4ED8\u3051\u3066\u547C\u3073\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
    );
}
function ruledFalsePositive(store, ph, runId, phase) {
  if (!ph.evaluationId) return false;
  const row = findEvaluation(readEvaluationIndex(store), ph.evaluationId);
  if (row?.runId !== runId || row.phase !== phase || row.verdict !== "STOP")
    return false;
  return readOutcomes(store).get(ph.evaluationId)?.ruling === "false-positive";
}
function archivedSubStates(parent, sub) {
  const dir = path3.join(subDir(parent, sub), "archive");
  let names = [];
  try {
    names = fs3.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f) || f === "dropped.json");
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    try {
      const st = readState(path3.join(dir, name));
      return typeof st === "object" && st !== null ? [st] : [];
    } catch {
      return [];
    }
  });
}
function waitReport(latest, id) {
  return path3.join(path3.dirname(latest.statePath), "waits", `${id}.md`);
}
function requireStepFile(root, latest, value, spec) {
  const steps = path3.join(path3.dirname(latest.statePath), "steps");
  const place = `${path3.relative(root, steps)}/${spec.unit ?? "<\u5358\u4F4D\u306E\u540D\u524D>"}/${spec.file}`;
  const hint = `${spec.what}\u3092 ${place} \u306B\u66F8\u3044\u3066\u304B\u3089\u3001--${spec.flag} <\u305D\u306E\u30D1\u30B9> \u3092\u4ED8\u3051\u3066\u547C\u3093\u3067\u304F\u3060\u3055\u3044`;
  if (!value) return fail(`--${spec.flag} \u304C\u5FC5\u8981\u3067\u3059\u3002${hint}`);
  const abs = path3.resolve(root, value);
  const parts = path3.relative(steps, abs).split(path3.sep);
  if (!abs.startsWith(steps + path3.sep) || parts.length !== 2 || spec.unit !== null && parts[0] !== spec.unit || !spec.pattern.test(parts[1] ?? ""))
    fail(`--${spec.flag} \u306E\u7F6E\u304D\u5834\u304C\u9055\u3044\u307E\u3059: ${value}\u3002${hint}`);
  let body = "";
  try {
    body = fs3.readFileSync(abs, "utf8");
  } catch {
    fail(`--${spec.flag} \u306E\u30D5\u30A1\u30A4\u30EB\u304C\u3042\u308A\u307E\u305B\u3093: ${value}\u3002${hint}`);
  }
  if (body.trim() === "")
    fail(`--${spec.flag} \u306E\u30D5\u30A1\u30A4\u30EB\u304C\u7A7A\u3067\u3059: ${value}\u3002${hint}`);
  return void 0;
}
var CODE_WRITING_PHASES = ["workflow", "implement", "test-loop", "fix-loop"];
var STEP_DIR_PREFIXES = {
  implement: ["step-", "merge-"],
  "test-spec": ["test-spec-"],
  "test-code": ["test-code-"],
  "test-loop": ["test-loop-"]
};
var CODIEL_LOCAL_DIRS = [
  ".codiel/runs/",
  ".codiel/reports/",
  ".codiel/worktrees/"
];
var ADJUST_ALLOWED = /* @__PURE__ */ new Set([
  "get",
  "subs",
  "sub-reset",
  "sub-drop",
  "sub-update",
  "stop",
  "adjust-end",
  "clear-domain",
  "wait-clear",
  "set-integration",
  // clear-test-edit は、テストの保護を外したまま残さないための解除で、clear-domain と同じく状態を問わず通す
  "clear-test-edit"
]);
function adjustProblem(st, cmd) {
  return st.adjust && !ADJUST_ALLOWED.has(cmd) ? `adjust \u306E\u9593\u306F ${cmd} \u3092\u4F7F\u3048\u307E\u305B\u3093\u3002codiel-state adjust-end --slug ${st.runId} --to <\u30D5\u30A7\u30FC\u30BA|continue> \u3067 adjust \u3092\u7D42\u3048\u3066\u304B\u3089\u547C\u3093\u3067\u304F\u3060\u3055\u3044` : null;
}
function intentDocsOf(st) {
  return /* @__PURE__ */ new Set([st.intent, ...(st.subs ?? []).map((e) => e.intent)]);
}
function adjustSkips(st) {
  const docs = intentDocsOf(st);
  return (relTop, relDir) => docs.has(relTop) || relDir !== null && CODIEL_LOCAL_DIRS.some((d) => relDir.startsWith(d));
}
function beginAdjust(root, st, startHead) {
  const stage = st.phases.triage?.status === "passed" && st.phases.adjust?.status === "pending";
  const from = stage ? "adjust" : st.phase ?? "intent";
  const head = gitHead(root);
  if (!head)
    fail("adjust \u306E\u8D77\u70B9\u306E HEAD \u3092\u8AAD\u3081\u307E\u305B\u3093(git rev-parse HEAD \u304C\u5931\u6557\u3057\u305F)");
  const tree = gitTreeFingerprint(root, adjustSkips(st));
  if (tree === null) fail("\u4F5C\u696D\u30C4\u30EA\u30FC\u306E\u72B6\u614B\u3092\u8AAD\u3081\u307E\u305B\u3093(git status \u304C\u5931\u6557\u3057\u305F)");
  st.adjust = {
    from,
    fromRunStatus: st.status === "awaiting_human" ? "awaiting_human" : "active",
    fromPhaseStatus: st.phases[from]?.status ?? "pending",
    startHead: startHead ?? head,
    startTree: tree,
    at: (/* @__PURE__ */ new Date()).toISOString()
  };
  if (stage) {
    st.phases.adjust.status = "in_progress";
    st.phase = "adjust";
  }
  st.status = "awaiting_human";
}
function adjustContinueProblem(root, st, adjust) {
  const head = gitHead(root);
  if (!head) return "HEAD \u3092\u8AAD\u3081\u307E\u305B\u3093(git rev-parse HEAD \u304C\u5931\u6557\u3057\u305F)";
  if (!isAncestor(root, adjust.startHead, head))
    return `\u8D77\u70B9\u306E HEAD(${adjust.startHead})\u304C\u3001\u4ECA\u306E HEAD(${head})\u306E\u7956\u5148\u3067\u306F\u3042\u308A\u307E\u305B\u3093`;
  const changed = changedPathsSince(root, adjust.startHead);
  if (!changed)
    return `\u8D77\u70B9\u306E\u5F8C\u306E\u5909\u66F4\u3092\u8AAD\u3081\u307E\u305B\u3093(git diff ${adjust.startHead} HEAD \u304C\u5931\u6557\u3057\u305F)`;
  const docs = intentDocsOf(st);
  const extra = changed.filter((p) => !docs.has(p));
  if (extra.length > 0)
    return `\u8D77\u70B9\u306E\u5F8C\u306B\u3001intent \u6587\u66F8\u306E\u307B\u304B\u306E\u30D5\u30A1\u30A4\u30EB\u306E\u30B3\u30DF\u30C3\u30C8\u304C\u3042\u308A\u307E\u3059(${adjust.startHead}..${head}: ${extra.join(", ")})`;
  if (st.branch !== null) {
    const current = gitCurrentBranch(root);
    if (current !== st.branch)
      return `\u4ECA\u306E\u30D6\u30E9\u30F3\u30C1(${current ?? "\u306A\u3057"})\u304C run \u306E\u30D6\u30E9\u30F3\u30C1(${st.branch})\u3068\u9055\u3044\u307E\u3059`;
  }
  if (gitTreeFingerprint(root, adjustSkips(st)) !== adjust.startTree)
    return "\u4F5C\u696D\u30C4\u30EA\u30FC\u304C\u3001\u8D77\u70B9\u304B\u3089 intent \u6587\u66F8\u306E\u307B\u304B\u3082\u5909\u308F\u3063\u3066\u3044\u307E\u3059";
  return null;
}
function dropSubState(parent, entry) {
  const dir = subDir(parent, entry.slug);
  const cur = path3.join(dir, "state.json");
  fs3.mkdirSync(path3.join(dir, "archive"), { recursive: true });
  if (fs3.existsSync(cur))
    fs3.renameSync(cur, path3.join(dir, "archive", "dropped.json"));
  entry.dropped = true;
}
function adjustChangedProduct(root, st, startHead) {
  const changed = changedPathsSince(root, startHead);
  if (!changed) return true;
  let dirs = [];
  try {
    const cfg = readCodielConfig(root);
    dirs = [cfg.runsDir, cfg.testsDir];
  } catch {
    dirs = [];
  }
  const docs = intentDocsOf(st);
  return changed.some(
    (p) => !docs.has(p) && !INTENT_PATH_RE.test(p) && !dirs.some((d) => d === "." || p === d || p.startsWith(`${d}/`))
  );
}
function rewindRun(root, run, to, humanApproved, opts) {
  const st = run.state;
  if (!PHASES.includes(to)) fail(`\u4E0D\u6B63\u306A --to: ${to}`);
  if (to === "finalize") fail("--to \u306B finalize \u306F\u6E21\u305B\u307E\u305B\u3093");
  if ((MODE_SKIPPED[modeOf(st)] ?? []).includes(to))
    fail(`--to ${to} \u306F mode: ${modeOf(st)} \u306E run \u304C\u6301\u305F\u306A\u3044\u30D5\u30A7\u30FC\u30BA\u3067\u3059`);
  const firstOpen = PHASES.find((ph) => st.phases[ph]?.status !== "passed");
  if (firstOpen && PHASES.indexOf(to) > PHASES.indexOf(firstOpen))
    fail(
      `--to \u306B\u306F\u3001\u6700\u521D\u306E passed \u3067\u306A\u3044\u30D5\u30A7\u30FC\u30BA(${firstOpen})\u304B\u3001\u305D\u308C\u3088\u308A\u524D\u306E\u30D5\u30A7\u30FC\u30BA\u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044: ${to}`
    );
  const waits = st.waits ?? [];
  if (waits.length > 0)
    fail(
      `\u5F85\u3061\u304C\u6B8B\u3063\u3066\u3044\u307E\u3059: ${waits.map((w) => w.id).join(", ")}\u3002\u59D4\u8B72\u3092\u6B62\u3081\u308B\u304B\u5B8C\u4E86\u3092\u5F85\u3063\u3066\u7247\u4ED8\u3051\u3066\u304B\u3089\u547C\u3093\u3067\u304F\u3060\u3055\u3044`
    );
  if (st.branch !== null && !opts.allowOffBranch) {
    const current = gitCurrentBranch(root);
    if (current !== st.branch)
      fail(
        `\u4ECA\u306E\u30D6\u30E9\u30F3\u30C1(${current ?? "\u306A\u3057"})\u304C run \u306E\u30D6\u30E9\u30F3\u30C1(${st.branch})\u3068\u9055\u3044\u307E\u3059\u3002git switch ${st.branch} \u3057\u3066\u304B\u3089\u547C\u3093\u3067\u304F\u3060\u3055\u3044`
      );
  }
  const dirty = gitDirtyPaths(root);
  if (dirty === null)
    fail("\u30B3\u30DF\u30C3\u30C8\u3057\u3066\u3044\u306A\u3044\u5909\u66F4\u3092\u8AAD\u3081\u307E\u305B\u3093(git status \u304C\u5931\u6557\u3057\u305F)");
  const extra = (dirty ?? []).filter(
    (p) => !CODIEL_LOCAL_DIRS.some((d) => p.startsWith(d)) && !opts.ignorePaths.includes(p)
  );
  if (extra.length > 0)
    fail(
      `\u30B3\u30DF\u30C3\u30C8\u3057\u3066\u3044\u306A\u3044\u5909\u66F4\u304C\u3042\u308A\u307E\u3059: ${extra.join(", ")}\u3002\u30B3\u30DF\u30C3\u30C8\u3059\u308B\u304B\u7247\u4ED8\u3051\u3066\u304B\u3089\u547C\u3093\u3067\u304F\u3060\u3055\u3044`
    );
  const stageIdx = STAGES.findIndex((s) => s.includes(to));
  const rewound = STAGES.slice(stageIdx).flat().filter((ph) => !isModeSkipped(st, ph));
  const kept = PHASES.filter((ph) => !rewound.includes(ph));
  const tables = [
    ["implement", st.implement?.steps],
    ["test-code", st.testCode?.units],
    ["test-loop", st.testLoop?.units]
  ];
  const leftovers = tables.flatMap(
    ([ph, table]) => rewound.includes(ph) ? Object.values(table ?? {}).flatMap(
      (e) => e.worktree && fs3.existsSync(path3.join(root, e.worktree)) ? [e.worktree] : []
    ) : []
  );
  if (leftovers.length > 0)
    fail(
      `\u623B\u3059\u30D5\u30A7\u30FC\u30BA\u306E\u5358\u4F4D\u306E worktree \u304C\u6B8B\u3063\u3066\u3044\u307E\u3059: ${leftovers.join(", ")}\u3002worktree \u3068\u30D6\u30E9\u30F3\u30C1\u3092\u6D88\u3057\u3066\u304B\u3089\u547C\u3093\u3067\u304F\u3060\u3055\u3044`
    );
  const head = gitHead(root);
  for (const ph of kept) {
    const h = st.phases[ph]?.passedHead;
    if (h && (!head || !isAncestor(root, h, head)))
      fail(
        `\u623B\u3055\u306A\u3044 ${ph} \u306E\u30B2\u30FC\u30C8\u3092\u901A\u3057\u305F HEAD(${h})\u304C\u3001\u4ECA\u306E HEAD(${head ?? "\u306A\u3057"})\u306E\u7956\u5148\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002--to ${ph} \u304B\u3001\u305D\u308C\u3088\u308A\u524D\u306E\u30D5\u30A7\u30FC\u30BA\u304B\u3089\u623B\u3057\u3066\u304F\u3060\u3055\u3044`
      );
  }
  const owned = [];
  const add = (sub, stops) => {
    for (const stop of stops)
      if (!owned.some((o) => o.stop.id === stop.id)) owned.push({ stop, sub });
  };
  let asks = [];
  let lost = [];
  let rewoundEvaluations = [];
  const broken = [];
  try {
    const store = raguelStore(root);
    const index = readEvaluationIndex(store);
    rewoundEvaluations = index.filter((e) => e.runId === st.raguelRunId && rewound.includes(e.phase)).map((e) => e.evaluationId);
    asks = unresolvedAsks(store, st.raguelRunId, st.approvedStops ?? []).filter((e) => rewound.includes(e.phase)).map((e) => e.evaluationId);
    lost = kept.filter((ph) => {
      const p = st.phases[ph];
      return !!p?.evaluationId && p.verdict !== "SKIPPED" && !findEvaluation(index, p.evaluationId);
    });
    const approved = st.approvedStops ?? [];
    add(
      null,
      unresolvedStops(store, st.raguelRunId, approved).map((id) => ({
        id,
        evaluated: true
      }))
    );
    add(null, openStops(st, store, approved));
    for (const sub of st.subs ?? []) {
      const subApproved = sub.approvedStops ?? [];
      for (const id of subRaguelRunIds(run, sub))
        add(
          sub,
          unresolvedStops(store, id, subApproved).map((ev) => ({
            id: ev,
            evaluated: true
          }))
        );
      if (fs3.existsSync(path3.join(subDir(run, sub.slug), "state.json"))) {
        let subState = null;
        try {
          subState = readSubState(run, sub.slug);
        } catch {
          subState = null;
        }
        if (subState && isSubStateShape(subState))
          add(sub, openStops(subState, store, subApproved));
        else broken.push(sub.slug);
      }
      for (const old of archivedSubStates(run, sub.slug))
        add(sub, openStops(old, store, subApproved));
    }
  } catch (e) {
    fail(`Raguel \u306E\u8A18\u9332\u3092\u8AAD\u3081\u307E\u305B\u3093: ${e.message}`);
  }
  if (broken.length > 0 && !humanApproved)
    fail(
      `\u30B5\u30D6\u306E state \u3092\u8AAD\u3081\u306A\u3044\u306E\u3067\u3001\u6B8B\u308B STOP \u3092\u78BA\u304B\u3081\u3089\u308C\u307E\u305B\u3093: ${broken.join(", ")}\u3002\u623B\u3057\u3066\u3088\u3044\u304B\u4EBA\u306B\u78BA\u304B\u3081\u3001\u627F\u8A8D\u3055\u308C\u305F\u3089 --human-approved \u3092\u4ED8\u3051\u3066\u547C\u3073\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
    );
  if (lost.length > 0 && to !== "adjust")
    fail(
      `\u623B\u3055\u306A\u3044 ${lost.join("\u30FB")} \u306E\u8A55\u4FA1\u304C Raguel \u306E\u8A18\u9332\u306B\u3042\u308A\u307E\u305B\u3093(\u4FDD\u6301\u671F\u9593\u3092\u904E\u304E\u3066\u6D88\u3048\u305F)\u3002--to intent \u304B\u3089\u623B\u3057\u3066\u304F\u3060\u3055\u3044`
    );
  if (!opts.allowStops && owned.length > 0)
    fail(
      `\u8AA4\u691C\u77E5\u306E\u88C1\u5B9A\u306E\u7121\u3044 Raguel \u306E STOP(evaluationId: ${owned.map((o) => o.stop.id).join(", ")})\u304C\u3042\u308A\u307E\u3059\u3002adjust-end \u3067\u306F\u623B\u305B\u307E\u305B\u3093\u3002codiel-state stop \u3067\u6B62\u3081\u3001\u4EBA\u306E\u88C1\u5B9A\u306E\u5F8C\u306B codiel-state reopen --human-approved \u3067\u518D\u958B\u3057\u3066\u304F\u3060\u3055\u3044`
    );
  if (!humanApproved && (asks.length > 0 || owned.length > 0))
    fail(
      `\u4EBA\u306E\u88C1\u5B9A\u306E\u7121\u3044 ASK(evaluationId: ${asks.join(", ") || "\u306A\u3057"})\u304B\u3001\u8AA4\u691C\u77E5\u306E\u88C1\u5B9A\u306E\u7121\u3044 Raguel \u306E STOP(evaluationId: ${owned.map((o) => o.stop.id).join(", ") || "\u306A\u3057"})\u304C\u3042\u308A\u307E\u3059\u3002\u623B\u3057\u3066\u3088\u3044\u304B\u4EBA\u306B\u78BA\u304B\u3081\u3001\u627F\u8A8D\u3055\u308C\u305F\u3089 --human-approved \u3092\u4ED8\u3051\u3066\u547C\u3073\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
    );
  if (asks.length > 0)
    st.approvedStops = [.../* @__PURE__ */ new Set([...st.approvedStops ?? [], ...asks])];
  for (const { stop, sub } of owned) {
    if (!stop.evaluated) continue;
    const holder = sub ?? st;
    holder.approvedStops = [
      .../* @__PURE__ */ new Set([...holder.approvedStops ?? [], stop.id])
    ];
  }
  try {
    const dir = path3.dirname(run.statePath);
    const rewindsDir = path3.join(dir, "rewinds");
    const m = (fs3.existsSync(rewindsDir) ? fs3.readdirSync(rewindsDir).filter((d) => /^\d+$/.test(d)).length : 0) + 1;
    const dest = path3.join(rewindsDir, String(m));
    fs3.mkdirSync(dest, { recursive: true });
    fs3.copyFileSync(run.statePath, path3.join(dest, "state.json"));
    const waitsDir = path3.join(dir, "waits");
    if (fs3.existsSync(waitsDir))
      fs3.renameSync(waitsDir, path3.join(dest, "waits"));
    const stepsDir = path3.join(dir, "steps");
    if (fs3.existsSync(stepsDir)) {
      const prefixes = rewound.flatMap((ph) => STEP_DIR_PREFIXES[ph] ?? []);
      for (const name of fs3.readdirSync(stepsDir)) {
        const move = prefixes.some((p) => name.startsWith(p)) || name === "intent-sync" && rewound.includes("intent-sync");
        if (!move) continue;
        fs3.mkdirSync(path3.join(dest, "steps"), { recursive: true });
        fs3.renameSync(path3.join(stepsDir, name), path3.join(dest, "steps", name));
      }
    }
  } catch (e) {
    fail(
      `\u30D5\u30A7\u30FC\u30BA\u3092\u623B\u3059\u524D\u306E\u8A18\u9332\u3092 rewinds/ \u306B\u79FB\u305B\u307E\u305B\u3093: ${e.message}\u3002${path3.dirname(run.statePath)} \u306E rewinds/ \u3092\u78BA\u304B\u3081\u3066\u304B\u3089\u547C\u3073\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
    );
  }
  if (rewoundEvaluations.length > 0)
    st.rewoundEvaluations = [
      .../* @__PURE__ */ new Set([...st.rewoundEvaluations ?? [], ...rewoundEvaluations])
    ];
  if (CODE_WRITING_PHASES.some((ph) => st.phases[ph]?.startHead) || opts.adjustStartHead && adjustChangedProduct(root, st, opts.adjustStartHead))
    st.implementedBeforeRewind = true;
  for (const ph of rewound)
    st.phases[ph] = {
      status: "pending",
      attempts: 0,
      evaluationId: null,
      verdict: null,
      note: null
    };
  if (rewound.includes("implement")) delete st.implement;
  if (rewound.includes("test-code")) delete st.testCode;
  if (rewound.includes("test-loop")) delete st.testLoop;
  delete st.testEdit;
  st.domain = null;
  if (head) st.rebaseHead = head;
  else delete st.rebaseHead;
  st.status = "active";
  st.phase = to;
  st.stopReason = null;
}
function main(argv, root = process.cwd()) {
  const { pos, flags, bools } = parseArgs(argv);
  const cmd = pos[0];
  if ("sub" in flags && !SUB_COMMANDS.has(cmd) && !SUB_TABLE_COMMANDS.has(cmd))
    fail(`${cmd ?? "(\u30B3\u30DE\u30F3\u30C9\u306A\u3057)"} \u306F --sub \u3092\u53D7\u3051\u307E\u305B\u3093`);
  const subTarget = "sub" in flags && SUB_COMMANDS.has(cmd) ? resolveSub(root, flags, cmd) : null;
  const gitRoot = subTarget ? subTarget.gitRoot : root;
  const load = (allowLegacy = false) => {
    const r = subTarget ? subTarget.latest : loadRun(root, flags, allowLegacy);
    const problem = adjustProblem(r.state, cmd);
    if (problem) fail(problem);
    return r;
  };
  if (cmd === "init") {
    const slug = flags.slug;
    if (!slug) fail("--slug \u304C\u5FC5\u8981\u3067\u3059");
    if (!SLUG_RE.test(slug) || slug.length > SLUG_MAX)
      fail(
        `\u4E0D\u6B63\u306A --slug: ${slug}\u3002\u82F1\u5C0F\u6587\u5B57\u3068\u6570\u5B57\u3092\u30CF\u30A4\u30D5\u30F3\u3067\u3064\u306A\u3044\u3060 ${SLUG_MAX} \u6587\u5B57\u4EE5\u5185\u306B\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    if (V1_RUN_RE.test(slug))
      fail(
        `--slug \u306B issue-<N> \u306E\u5F62\u306F\u4F7F\u3048\u307E\u305B\u3093(codiel 0.x \u306E run \u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u3068\u91CD\u306A\u308B\u305F\u3081): ${slug}`
      );
    const rawIntent = flags.intent;
    if (!rawIntent) fail("--intent \u304C\u5FC5\u8981\u3067\u3059");
    if (path3.isAbsolute(rawIntent))
      fail(`--intent \u306B\u306F repoRoot \u76F8\u5BFE\u306E\u30D1\u30B9\u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044: ${rawIntent}`);
    const intent = path3.posix.normalize(rawIntent.replaceAll("\\", "/"));
    if (!INTENT_PATH_RE.test(intent))
      fail(
        `--intent \u306B\u306F docs/intents/ \u76F4\u4E0B\u306E .md \u3092 repoRoot \u76F8\u5BFE\u3067\u6E21\u3057\u3066\u304F\u3060\u3055\u3044: ${rawIntent}`
      );
    if ("issue" in flags && !/^[1-9]\d*$/.test(flags.issue ?? ""))
      fail(`\u4E0D\u6B63\u306A --issue: ${flags.issue}`);
    const integration = oneOf(flags, "integration", INTEGRATIONS);
    const scale = oneOf(flags, "scale", ["standard", "light"]);
    const knowledgeTarget = oneOf(flags, "knowledge-target", [
      "metatron",
      "intents"
    ]);
    const upload = imageUpload(flags, integration);
    const domainMode = "domain-mode" in flags ? oneOf(flags, "domain-mode", ["mapped", "unscoped"]) : void 0;
    if (/-try-\d+(-|$)/.test(slug))
      fail(
        `--slug \u306B -try-<\u6570\u5B57> \u3092\u542B\u3080\u5F62\u306F\u4F7F\u3048\u307E\u305B\u3093(1.2 \u306E Raguel \u306E run ID \u3068\u91CD\u306A\u308B\u305F\u3081): ${slug}`
      );
    const mode = "mode" in flags ? oneOf(flags, "mode", ["standard", "workflow"]) : "standard";
    if (mode === "workflow" && scale === "light")
      fail("--mode workflow \u306E run \u306F --scale standard \u3067\u4F5C\u3063\u3066\u304F\u3060\u3055\u3044");
    if (hasLegacyTries(root, slug))
      fail(
        `slug ${slug} \u306F 1.2 \u4EE5\u524D\u306E codiel \u3067\u59CB\u3081\u305F run(.codiel/runs/${slug}/try-<n>/)\u3067\u3059\u30021.3 \u3067\u306F\u7D9A\u3051\u3089\u308C\u307E\u305B\u3093\u3002intent \u306E\u30D5\u30A1\u30A4\u30EB\u540D\u3068 frontmatter \u306E run \u3092\u65B0\u3057\u3044 slug \u306B\u4ED8\u3051\u76F4\u3057\u3066\u304B\u3089 init \u3057\u3066\u304F\u3060\u3055\u3044`
      );
    if (fs3.existsSync(runStatePath(root, slug)))
      fail(
        `slug ${slug} \u306E run \u306F\u65E2\u306B\u3042\u308A\u307E\u3059\u3002\u6B62\u307E\u3063\u305F run \u306F codiel-state reopen --slug ${slug} \u3067\u518D\u958B\u3057\u3001\u65B0\u3057\u304F\u59CB\u3081\u308B\u306A\u3089\u5225\u306E slug \u3092\u9078\u3093\u3067\u304F\u3060\u3055\u3044`
      );
    const others = allRuns(root).filter(
      (r) => !r.legacy && r.state.runId !== slug && (r.state.status === "active" || r.state.status === "awaiting_human")
    );
    if (others.length > 0)
      fail(
        `\u5225\u306E slug \u306B\u672A\u5B8C\u4E86\u306E run \u304C\u3042\u308A\u307E\u3059: ${others.map((r) => `${r.state.runId}(status: ${r.state.status})`).join(", ")}\u3002\u540C\u6642\u306B\u9032\u3081\u3089\u308C\u308B run \u306F 1 \u3064\u3060\u3051\u3067\u3059\u3002\u518D\u958B\u3057\u306A\u3044 run \u3092 finalize \u304B codiel-state stop --slug <slug> --reason <\u7406\u7531> \u3067\u7D42\u7AEF\u306B\u3057\u3066\u304B\u3089 init \u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044(orchestrating-runs \u306E \xA71)`
      );
    stoppedAdjustProblem(root, slug, "\u958B\u59CB");
    if (gitBranchExists(root, `codiel/${slug}`))
      fail(
        `\u30D6\u30E9\u30F3\u30C1 codiel/${slug} \u304C\u65E2\u306B\u3042\u308A\u307E\u3059\u304C\u3001slug ${slug} \u306E run \u306F\u3042\u308A\u307E\u305B\u3093\u3002\u30D6\u30E9\u30F3\u30C1\u3092\u6D88\u3059\u304B\u3001\u5225\u306E slug \u3092\u9078\u3093\u3067\u304F\u3060\u3055\u3044`
      );
    const dir = runDir(root, slug);
    fs3.mkdirSync(path3.join(dir, "reports"), { recursive: true });
    const state = newState(
      slug,
      {
        issue: "issue" in flags ? Number(flags.issue) : null,
        intent,
        branch: bools.has("intent-only") ? null : `codiel/${slug}`,
        integration,
        scale,
        imageUpload: upload,
        knowledgeTarget
      },
      mode
    );
    if (flags["base-branch"]) state.baseBranch = flags["base-branch"];
    if (domainMode) state.domainMode = domainMode;
    const p = runStatePath(root, slug);
    writeState(p, state);
    return ok({ statePath: p, state });
  }
  if (cmd === "sub-add") {
    const parent = loadRun(root, flags);
    const pst = parent.state;
    const adjusting = adjustProblem(pst, cmd);
    if (adjusting) fail(adjusting);
    if (modeOf(pst) !== "workflow")
      fail(
        `sub-add \u306F mode \u304C workflow \u306E run \u3067\u3060\u3051\u4F7F\u3048\u307E\u3059(mode: ${modeOf(pst)})`
      );
    if (TERMINAL.has(pst.status)) fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${pst.status}`);
    if (pst.phases.workflow.status !== "pending")
      fail(
        `sub-add \u306F workflow \u30D5\u30A7\u30FC\u30BA\u3092\u59CB\u3081\u308B\u524D\u306B\u3060\u3051\u4F7F\u3048\u307E\u3059(workflow: ${pst.phases.workflow.status})`
      );
    const sub = flags.sub;
    if (!sub) fail("--sub \u304C\u5FC5\u8981\u3067\u3059");
    if (!SLUG_RE.test(sub) || sub.length > SLUG_MAX)
      fail(
        `\u4E0D\u6B63\u306A --sub: ${sub}\u3002\u82F1\u5C0F\u6587\u5B57\u3068\u6570\u5B57\u3092\u30CF\u30A4\u30D5\u30F3\u3067\u3064\u306A\u3044\u3060 ${SLUG_MAX} \u6587\u5B57\u4EE5\u5185\u306B\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    if (bools.has("merged"))
      fail(
        "sub-add \u306E --merged \u306F 1.3 \u3067\u7121\u304F\u306A\u308A\u307E\u3057\u305F\u3002\u9032\u307F\u306E\u8868\u306F run \u306E state \u306B\u6B8B\u308A\u7D9A\u3051\u308B\u306E\u3067\u3001\u767B\u9332\u3057\u76F4\u3055\u305A\u306B\u4F7F\u3063\u3066\u304F\u3060\u3055\u3044"
      );
    const subs = pst.subs ?? [];
    const same = subs.find((e) => e.slug === sub);
    if (same?.dropped)
      fail(
        `\u30B5\u30D6 intent ${sub} \u306F sub-drop \u3067\u5916\u3057\u3066\u3044\u307E\u3059\u3002\u5916\u3057\u305F slug \u306F\u4F7F\u3044\u76F4\u305B\u306A\u3044\u306E\u3067\u3001\u5225\u306E slug \u3067\u767B\u9332\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    if (same) fail(`\u30B5\u30D6 intent \u306F\u767B\u9332\u6E08\u307F\u3067\u3059: ${sub}`);
    const rawIntent = flags.intent;
    if (!rawIntent) fail("--intent \u304C\u5FC5\u8981\u3067\u3059");
    const intent = path3.posix.normalize(rawIntent.replaceAll("\\", "/"));
    if (!INTENT_PATH_RE.test(intent))
      fail(
        `--intent \u306B\u306F docs/intents/ \u76F4\u4E0B\u306E .md \u3092 repoRoot \u76F8\u5BFE\u3067\u6E21\u3057\u3066\u304F\u3060\u3055\u3044: ${rawIntent}`
      );
    if (intent === pst.intent || subs.some((e) => !e.dropped && e.intent === intent))
      fail(
        `--intent \u304C\u3001\u89AA\u306E intent \u304B\u767B\u9332\u6E08\u307F\u306E\u30B5\u30D6 intent \u3068\u540C\u3058\u3067\u3059: ${intent}`
      );
    if ("issue" in flags && (!/^[1-9]\d*$/.test(flags.issue ?? "") || !Number.isSafeInteger(Number(flags.issue))))
      fail(`\u4E0D\u6B63\u306A --issue: ${flags.issue}`);
    const scale = oneOf(flags, "scale", ["standard", "light"]);
    const depends = (flags.depends ?? "").split(",").map((d) => d.trim()).filter((d) => d !== "");
    for (const d of depends)
      if (!subs.some((e) => e.slug === d && !e.dropped))
        fail(
          `--depends \u306E\u30B5\u30D6 intent \u304C\u767B\u9332\u3055\u308C\u3066\u3044\u307E\u305B\u3093: ${d}\u3002\u4F9D\u5B58\u5148\u304B\u3089\u9806\u306B sub-add \u3057\u3066\u304F\u3060\u3055\u3044`
        );
    const k = Math.max(0, ...subs.map((e) => e.k)) + 1;
    const entry = {
      k,
      slug: sub,
      intent,
      issue: "issue" in flags ? Number(flags.issue) : null,
      scale,
      depends,
      branch: `codiel/${pst.runId}--${sub}`,
      raguelRunId: `${pst.runId}.s${k}`,
      merged: false,
      round: 1,
      failures: 0
    };
    const st = newSubState(parent, entry);
    const dir = subDir(parent, sub);
    fs3.mkdirSync(path3.join(dir, "reports"), { recursive: true });
    const subStatePath = path3.join(dir, "state.json");
    writeState(subStatePath, st);
    pst.subs = [...subs, entry];
    writeState(parent.statePath, pst);
    return ok({ statePath: parent.statePath, subStatePath, sub: entry });
  }
  if (cmd === "sub-update") {
    const parent = loadRun(root, flags);
    const entry = findSub(parent, flags.sub);
    if (TERMINAL.has(parent.state.status))
      fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${parent.state.status}`);
    if (entry.dropped)
      fail(`\u30B5\u30D6 intent ${entry.slug} \u306F sub-drop \u3067\u5916\u3057\u3066\u3044\u307E\u3059`);
    if (bools.has("merged") && !entry.merged) {
      let fixLoop;
      try {
        fixLoop = readSubState(parent, entry.slug).phases?.["fix-loop"]?.status;
      } catch {
        fixLoop = void 0;
      }
      if (fixLoop !== "passed")
        fail(
          `--merged \u306F\u3001fix-loop \u304C passed \u306E\u30B5\u30D6 intent \u306B\u3060\u3051\u4ED8\u3051\u3089\u308C\u307E\u3059(fix-loop: ${fixLoop ?? "state \u3092\u8AAD\u3081\u307E\u305B\u3093"})`
        );
      entry.merged = true;
    }
    if ("worktree" in flags) {
      const wt = normalizeRel(flags.worktree ?? "");
      if (wt !== `.codiel/worktrees/${parent.state.runId}/${entry.slug}`)
        fail(
          `--worktree \u306F .codiel/worktrees/${parent.state.runId}/${entry.slug} \u306B\u3057\u3066\u304F\u3060\u3055\u3044: ${flags.worktree}`
        );
      entry.worktree = wt;
    }
    if ("branch" in flags) {
      const prefix = `codiel/${parent.state.runId}--${entry.slug}`;
      if (!new RegExp(`^${prefix}(\\.r[1-9]\\d*)?$`).test(flags.branch ?? ""))
        fail(
          `--branch \u306F ${prefix} \u304B\u3001\u305D\u306E\u672B\u5C3E\u306B .r<\u756A\u53F7> \u3092\u4ED8\u3051\u305F\u540D\u524D\u306B\u3057\u3066\u304F\u3060\u3055\u3044: ${flags.branch}`
        );
      entry.branch = flags.branch;
    }
    if ("base" in flags) {
      if (!COMMIT_ID_RE.test(flags.base ?? ""))
        fail(
          `--base \u306B\u306F\u30B3\u30DF\u30C3\u30C8\u306E ID(40 \u6841\u304B 64 \u6841\u306E 16 \u9032\u6570)\u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044: ${flags.base}`
        );
      entry.base = flags.base;
    }
    for (const name of ["round", "failures"])
      if (name in flags) {
        const min = name === "round" ? 1 : 0;
        if (!/^\d+$/.test(flags[name] ?? "") || !Number.isSafeInteger(Number(flags[name])) || Number(flags[name]) < min)
          fail(`\u4E0D\u6B63\u306A --${name}: ${flags[name]}`);
        entry[name] = Number(flags[name]);
      }
    for (const name of ["delegation", "ask"])
      if (name in flags) {
        if (flags[name] === void 0) fail(`--${name} \u306B\u5024\u304C\u5FC5\u8981\u3067\u3059`);
        if (flags[name] === "") {
          delete entry[name];
          continue;
        }
        let value;
        try {
          value = JSON.parse(flags[name]);
        } catch {
          fail(`--${name} \u304C JSON \u3067\u306F\u3042\u308A\u307E\u305B\u3093: ${flags[name]}`);
        }
        if (typeof value !== "object" || value === null || Array.isArray(value))
          fail(
            `--${name} \u306B\u306F JSON \u306E\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044: ${flags[name]}`
          );
        entry[name] = value;
      }
    if ("ruling" in flags) {
      if (flags.ruling === void 0) fail("--ruling \u306B\u5024\u304C\u5FC5\u8981\u3067\u3059");
      if (flags.ruling) entry.ruling = flags.ruling;
      else delete entry.ruling;
    }
    if ("applied-wait" in flags) {
      if (!flags["applied-wait"]) fail("--applied-wait \u304C\u7A7A\u3067\u3059");
      entry.appliedWait = flags["applied-wait"];
    }
    writeState(parent.statePath, parent.state);
    return ok({ statePath: parent.statePath, sub: entry });
  }
  if (cmd === "sub-reset") {
    const parent = loadRun(root, flags);
    const entry = findSub(parent, flags.sub);
    const pst = parent.state;
    if (TERMINAL.has(pst.status))
      fail(
        `\u89AA\u306E run \u304C\u7D42\u7AEF\u72B6\u614B\u3067\u3059(${pst.status})\u3002\u30B5\u30D6 intent \u306E state \u306F\u4F5C\u308A\u76F4\u305B\u307E\u305B\u3093`
      );
    if (entry.merged) fail(`\u30B5\u30D6 intent ${entry.slug} \u306F\u30DE\u30FC\u30B8\u6E08\u307F\u3067\u3059`);
    if (entry.dropped)
      fail(`\u30B5\u30D6 intent ${entry.slug} \u306F sub-drop \u3067\u5916\u3057\u3066\u3044\u307E\u3059`);
    const from = flags.from;
    if (!from || !SUB_RESET_FROM.includes(from))
      fail(
        `--from \u306B\u306F\u30B5\u30D6\u304C\u9032\u3081\u308B\u30D5\u30A7\u30FC\u30BA\u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044(${SUB_RESET_FROM.join("\u30FB")}): ${from}`
      );
    let m = 0;
    try {
      m = nextResetOf(parent, entry.slug);
    } catch (e) {
      fail(`\u30B5\u30D6\u306E archive \u3092\u8AAD\u3081\u307E\u305B\u3093: ${e.message}`);
    }
    const raguelRunId = `${pst.runId}.s${entry.k}.r${m}`;
    if (raguelRunId.length > RAGUEL_RUN_ID_MAX)
      fail(
        `raguelRunId \u304C ${RAGUEL_RUN_ID_MAX} \u6587\u5B57\u3092\u8D85\u3048\u307E\u3059(${raguelRunId.length} \u6587\u5B57): ${raguelRunId}`
      );
    if (!entry.worktree)
      fail(
        `\u30B5\u30D6 intent ${entry.slug} \u306E worktree \u304C\u8A18\u9332\u3055\u308C\u3066\u3044\u307E\u305B\u3093\u3002sub-update --worktree \u3067\u8A18\u9332\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    const wt = path3.join(root, entry.worktree);
    const problem = subWorktreeProblem(wt);
    if (problem) fail(problem);
    const common = gitCommonDir(root);
    if (!common || gitCommonDir(wt) !== common)
      fail(
        `\u30B5\u30D6\u306E worktree \u304C\u3001\u30E1\u30A4\u30F3\u306E\u4F5C\u696D\u30C4\u30EA\u30FC\u3068\u540C\u3058\u30EA\u30DD\u30B8\u30C8\u30EA\u306E worktree \u3067\u306F\u3042\u308A\u307E\u305B\u3093: ${wt}\u3002git worktree add \u3067\u4F5C\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    const head = gitHead(wt);
    if (!head)
      fail(
        `\u30B5\u30D6\u306E worktree \u306E HEAD \u3092\u8AAD\u3081\u307E\u305B\u3093(git rev-parse HEAD \u304C\u5931\u6557\u3057\u305F): ${wt}`
      );
    const current = gitCurrentBranch(wt);
    if (current !== entry.branch)
      fail(
        `\u30B5\u30D6\u306E worktree \u306E\u30D6\u30E9\u30F3\u30C1(${current ?? "\u306A\u3057"})\u304C\u3001\u9032\u307F\u306E\u8868\u306E branch(${entry.branch})\u3068\u9055\u3044\u307E\u3059\u3002sub-update --branch \u3067\u8A18\u9332\u3057\u3066\u304B\u3089\u547C\u3093\u3067\u304F\u3060\u3055\u3044`
      );
    const dir = subDir(parent, entry.slug);
    const subStatePath = path3.join(dir, "state.json");
    let old = null;
    try {
      const st2 = readSubState(parent, entry.slug);
      if (isSubStateShape(st2)) old = st2;
    } catch {
      old = null;
    }
    if (!old && from !== "design")
      fail(
        `\u30B5\u30D6\u306E state \u3092\u8AAD\u3081\u307E\u305B\u3093: ${subStatePath}\u3002\u58CA\u308C\u305F state \u306F --from design \u3067\u3060\u3051\u4F5C\u308A\u76F4\u305B\u307E\u3059`
      );
    if (old && old.raguelRunId !== entry.raguelRunId) {
      const next = PHASES.find((ph) => old?.phases[ph]?.status !== "passed");
      const between = PHASES.slice(
        PHASES.indexOf(from),
        next ? PHASES.indexOf(next) : PHASES.length
      );
      const same = PHASES.indexOf(from) <= (next ? PHASES.indexOf(next) : PHASES.length) && between.every((ph) => old?.phases[ph]?.verdict === "SKIPPED");
      if (old.rebaseHead && !same)
        fail(
          `\u524D\u306E sub-reset \u306F --from ${next} \u3067\u4F5C\u308A\u76F4\u3057\u305F\u5F8C\u3001\u9032\u307F\u306E\u8868\u3092\u66F8\u304F\u524D\u306B\u6B62\u307E\u3063\u3066\u3044\u307E\u3059\u3002\u540C\u3058 --from ${next} \u3067\u547C\u3073\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
        );
      entry.raguelRunId = old.raguelRunId;
      writeState(parent.statePath, pst);
      return ok({
        statePath: parent.statePath,
        subStatePath,
        archive: null,
        repaired: true,
        from: next ?? null,
        sub: entry
      });
    }
    const parentBranch = `codiel/${pst.runId}`;
    const parentHead = gitBranchHead(root, parentBranch);
    if (!parentHead) fail(`\u89AA\u30D6\u30E9\u30F3\u30C1 ${parentBranch} \u3092\u8AAD\u3081\u307E\u305B\u3093`);
    if (from !== "fix-loop") {
      if (!entry.base || !COMMIT_ID_RE.test(entry.base))
        fail(
          `\u9032\u307F\u306E\u8868\u306E base \u304C\u30B3\u30DF\u30C3\u30C8\u306E ID \u3067\u306F\u3042\u308A\u307E\u305B\u3093: ${entry.base ?? "\u306A\u3057"}`
        );
      if (!isAncestor(wt, entry.base, parentHead))
        fail(
          `\u9032\u307F\u306E\u8868\u306E base(${entry.base})\u304C\u3001\u89AA\u30D6\u30E9\u30F3\u30C1 ${parentBranch} \u306E\u4E0A\u306E\u30B3\u30DF\u30C3\u30C8\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002\u89AA\u30D6\u30E9\u30F3\u30C1\u306E HEAD \u304B\u3089\u30D6\u30E9\u30F3\u30C1\u3092\u4F5C\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
        );
    }
    if (from === "design") {
      if (!entry.base || head !== entry.base)
        fail(
          `--from design \u306F\u3001\u89AA\u30D6\u30E9\u30F3\u30C1\u306E HEAD \u304B\u3089\u4F5C\u308A\u76F4\u3057\u305F\u30D6\u30E9\u30F3\u30C1\u3067\u3060\u3051\u4F7F\u3048\u307E\u3059(worktree \u306E HEAD: ${head}\u3001\u9032\u307F\u306E\u8868\u306E base: ${entry.base ?? "\u306A\u3057"})`
        );
    } else if (from === "implement") {
      const testCode = old?.phases["test-code"];
      if (testCode?.status !== "passed" || !testCode.passedHead)
        fail(
          "--from implement \u306F\u3001test-code \u3092\u901A\u3057\u305F\u30B5\u30D6\u3067\u3060\u3051\u4F7F\u3048\u307E\u3059\u3002--from design \u3067\u4F5C\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044"
        );
      const oldHead = testCode?.passedHead;
      if (!entry.base || !isAncestor(wt, entry.base, head))
        fail(
          `\u9032\u307F\u306E\u8868\u306E base(${entry.base ?? "\u306A\u3057"})\u304C\u3001worktree \u306E HEAD(${head})\u306E\u7956\u5148\u3067\u306F\u3042\u308A\u307E\u305B\u3093`
        );
      const base = entry.base;
      const oldBase = gitMergeBase(wt, oldHead, base);
      const before = oldBase ? rawDiff(wt, oldBase, oldHead) : null;
      const after = rawDiff(wt, base, head);
      if (before === null || after === null)
        fail(
          `\u524D\u306E\u56DE\u306E test-code \u307E\u3067\u306E\u5909\u66F4(${oldHead})\u3068\u3001\u7A4D\u307F\u76F4\u3057\u305F\u5909\u66F4\u3092\u6BD4\u3079\u3089\u308C\u307E\u305B\u3093\u3002--from design \u3067\u4F5C\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
        );
      if (before !== after)
        fail(
          `\u7A4D\u307F\u76F4\u3057\u305F\u5909\u66F4(${base}..${head})\u304C\u3001\u524D\u306E\u56DE\u306E test-code \u307E\u3067\u306E\u5909\u66F4\u3068\u9055\u3044\u307E\u3059\u3002test-code \u307E\u3067\u306E\u30B3\u30DF\u30C3\u30C8\u3060\u3051\u3092 cherry-pick \u3057\u3066\u304F\u3060\u3055\u3044\u3002\u89AA\u30D6\u30E9\u30F3\u30C1\u304C\u540C\u3058\u30D5\u30A1\u30A4\u30EB\u3092\u5909\u3048\u3066\u3044\u308B\u3068\u304D\u306F\u3001--from design \u3067\u4F5C\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
        );
    } else {
      if (old?.phases.review?.status !== "passed")
        fail(
          "--from fix-loop \u306F\u3001review \u3092\u7D42\u3048\u305F\u30B5\u30D6\u3067\u3060\u3051\u4F7F\u3048\u307E\u3059\u3002--from implement \u304B --from design \u3067\u4F5C\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044"
        );
      const gate = old?.phases["fix-loop"]?.passedHead ?? old?.rebaseHead ?? old?.phases["test-loop"]?.passedHead;
      if (!gate)
        fail("--from fix-loop \u306F\u3001test-loop \u3092\u901A\u3057\u305F\u30B5\u30D6\u3067\u3060\u3051\u4F7F\u3048\u307E\u3059");
      const gateHead = gate;
      if (!isAncestor(wt, gateHead, head))
        fail(
          `\u524D\u306E\u56DE\u306E\u30B2\u30FC\u30C8\u306E HEAD(${gateHead})\u304C\u3001worktree \u306E HEAD(${head})\u306E\u7956\u5148\u3067\u306F\u3042\u308A\u307E\u305B\u3093`
        );
      const own = ownCommitsSince(wt, gateHead, parentHead);
      if (!own)
        fail(
          `\u524D\u306E\u56DE\u306E\u30B2\u30FC\u30C8\u306E\u5F8C\u306E\u30B3\u30DF\u30C3\u30C8\u3092\u8AAD\u3081\u307E\u305B\u3093(git rev-list ${gateHead}..HEAD --not ${parentBranch} \u304C\u5931\u6557\u3057\u305F)`
        );
      const merges = mergesSince(wt, gateHead, parentHead);
      if (!merges) fail("\u524D\u306E\u56DE\u306E\u30B2\u30FC\u30C8\u306E\u5F8C\u306E\u30DE\u30FC\u30B8\u30B3\u30DF\u30C3\u30C8\u3092\u8AAD\u3081\u307E\u305B\u3093");
      const fake = (merges ?? []).filter(
        (mc) => !mc.parents.some(
          (p) => isAncestor(wt, p, parentHead) && !isAncestor(wt, p, gateHead)
        )
      );
      if (fake.length > 0)
        fail(
          `\u524D\u306E\u56DE\u306E\u30B2\u30FC\u30C8\u306E\u5F8C\u306B\u3001\u89AA\u30D6\u30E9\u30F3\u30C1\u306E\u53D6\u308A\u8FBC\u307F\u3067\u306A\u3044\u30DE\u30FC\u30B8\u30B3\u30DF\u30C3\u30C8\u304C\u3042\u308A\u307E\u3059(${fake.map((mc) => mc.commit).join(", ")})\u3002\u8A55\u4FA1\u3057\u3066\u3044\u306A\u3044\u5909\u66F4\u3092 fix-loop \u306E\u8D77\u70B9\u306B\u542B\u3081\u3089\u308C\u307E\u305B\u3093`
        );
      if ((own ?? []).length > 0)
        fail(
          `\u524D\u306E\u56DE\u306E\u30B2\u30FC\u30C8\u306E\u5F8C\u306B\u3001\u89AA\u30D6\u30E9\u30F3\u30C1\u306E\u53D6\u308A\u8FBC\u307F\u306E\u307B\u304B\u306E\u30B3\u30DF\u30C3\u30C8\u304C\u3042\u308A\u307E\u3059(${(own ?? []).join(", ")})\u3002\u8A55\u4FA1\u3057\u3066\u3044\u306A\u3044\u5909\u66F4\u3092 fix-loop \u306E\u8D77\u70B9\u306B\u542B\u3081\u3089\u308C\u307E\u305B\u3093`
        );
    }
    subStopGate(
      root,
      parent,
      entry,
      old,
      bools.has("human-approved"),
      "\u4F5C\u308A\u76F4\u3057\u3066"
    );
    entry.raguelRunId = raguelRunId;
    const st = newSubState(parent, entry);
    st.rebaseHead = head;
    const fromIdx = PHASES.indexOf(from);
    const copied = /* @__PURE__ */ new Set();
    for (const ph of PHASES.slice(0, fromIdx)) {
      const prev = old?.phases[ph];
      if (st.phases[ph].status === "passed" || prev?.status !== "passed")
        continue;
      st.phases[ph] = structuredClone(prev);
      copied.add(ph);
    }
    if (old) {
      if (copied.has("implement") && old.implement) st.implement = old.implement;
      if (copied.has("test-code") && old.testCode) st.testCode = old.testCode;
      if (copied.has("test-loop") && old.testLoop) st.testLoop = old.testLoop;
      if (copied.has("pr")) st.pr = old.pr;
    }
    st.phase = PHASES.findLast((ph) => copied.has(ph)) ?? null;
    const archive = path3.join(dir, "archive");
    try {
      fs3.mkdirSync(archive, { recursive: true });
      if (fs3.existsSync(subStatePath))
        fs3.copyFileSync(subStatePath, path3.join(archive, `${m}.json`));
      else fs3.writeFileSync(path3.join(archive, `${m}.json`), "{}\n");
      if (from === "implement" || from === "design")
        for (const name of ["reports", "steps"]) {
          if (!fs3.existsSync(path3.join(dir, name))) continue;
          if (fs3.existsSync(path3.join(archive, String(m), name))) continue;
          fs3.mkdirSync(path3.join(archive, String(m)), { recursive: true });
          fs3.renameSync(
            path3.join(dir, name),
            path3.join(archive, String(m), name)
          );
        }
      fs3.mkdirSync(path3.join(dir, "reports"), { recursive: true });
      writeState(subStatePath, st);
      writeState(parent.statePath, pst);
    } catch (e) {
      fail(
        `\u30B5\u30D6\u306E state \u3092\u4F5C\u308A\u76F4\u305B\u307E\u305B\u3093: ${e.message}\u3002\u540C\u3058 --from \u3067\u547C\u3073\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    }
    return ok({
      statePath: parent.statePath,
      subStatePath,
      archive: path3.join(archive, `${m}.json`),
      sub: entry
    });
  }
  if (cmd === "sub-drop") {
    const parent = loadRun(root, flags);
    const entry = findSub(parent, flags.sub);
    const pst = parent.state;
    if (TERMINAL.has(pst.status)) fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${pst.status}`);
    if (entry.merged)
      fail(`\u30B5\u30D6 intent ${entry.slug} \u306F\u30DE\u30FC\u30B8\u6E08\u307F\u306A\u306E\u3067\u5916\u305B\u307E\u305B\u3093`);
    if (entry.dropped) fail(`\u30B5\u30D6 intent ${entry.slug} \u306F\u5916\u3057\u6E08\u307F\u3067\u3059`);
    const workflow = pst.phases.workflow.status;
    if (!pst.adjust && workflow !== "pending" && workflow !== "in_progress")
      fail(
        `sub-drop \u306F adjust \u306E\u9593\u304B\u3001workflow \u304C pending \u304B in_progress \u306E\u3068\u304D\u3060\u3051\u4F7F\u3048\u307E\u3059(workflow: ${workflow})`
      );
    const dependents = (pst.subs ?? []).filter(
      (e) => !e.dropped && e.depends.includes(entry.slug)
    );
    if (dependents.length > 0)
      fail(
        `\u30B5\u30D6 intent ${entry.slug} \u306B\u4F9D\u5B58\u3059\u308B\u30B5\u30D6\u304C\u3042\u308A\u307E\u3059: ${dependents.map((e) => e.slug).join(", ")}\u3002\u4F9D\u5B58\u3059\u308B\u30B5\u30D6\u3092\u5148\u306B\u5916\u3059\u304B\u3001\u4F9D\u5B58\u3092\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    const { old, broken } = readSubStateForGate(parent, entry);
    if (broken && !bools.has("human-approved"))
      fail(
        `\u30B5\u30D6 intent ${entry.slug} \u306E state \u3092\u8AAD\u3081\u306A\u3044\u306E\u3067\u3001\u6B8B\u308B STOP \u3092\u78BA\u304B\u3081\u3089\u308C\u307E\u305B\u3093\u3002\u5916\u3057\u3066\u3088\u3044\u304B\u4EBA\u306B\u78BA\u304B\u3081\u3001\u627F\u8A8D\u3055\u308C\u305F\u3089 --human-approved \u3092\u4ED8\u3051\u3066\u547C\u3073\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    subStopGate(root, parent, entry, old, bools.has("human-approved"), "\u5916\u3057\u3066");
    try {
      dropSubState(parent, entry);
    } catch (e) {
      fail(`\u30B5\u30D6\u306E state \u3092\u79FB\u305B\u307E\u305B\u3093: ${e.message}`);
    }
    writeState(parent.statePath, pst);
    return ok({ statePath: parent.statePath, sub: entry });
  }
  if (cmd === "reopen") {
    const latest = loadRun(root, flags);
    const st = latest.state;
    const slug = flags.slug;
    const humanApproved = bools.has("human-approved");
    let to = flags.to;
    let intentOnly = false;
    const baseHead = st.adjustBaseHead;
    const fromOutcome = st.status === "awaiting_outcome";
    if (st.status === "stopped") {
      if (baseHead && !to)
        fail(
          `adjust \u306E\u9014\u4E2D\u3067\u6B62\u3081\u305F run \u306E reopen \u306B\u306F --to \u304C\u5FC5\u8981\u3067\u3059\u3002adjustBaseHead(${baseHead})..HEAD \u306E\u5909\u66F4\u306B\u3001adjust \u3067\u5909\u3048\u305F\u3082\u306E\u3092\u6700\u3082\u65E9\u304F\u4F5C\u3063\u305F\u30D5\u30A7\u30FC\u30BA\u3092\u623B\u308A\u5148\u3068\u3057\u3066\u3001\u4EBA\u306B\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044`
        );
      if (!to) {
        const open = PHASES.find((ph) => st.phases[ph].status !== "passed");
        to = open === void 0 || open === "finalize" ? "adjust" : open;
      }
    } else if (fromOutcome) {
      if (to !== "adjust")
        fail(
          "PR \u306E\u7D50\u672B\u3092\u5F85\u3064 run \u306F --to adjust \u3067\u3060\u3051\u518D\u958B\u3067\u304D\u307E\u3059\u3002\u76F4\u3059\u5185\u5BB9\u3092 adjust \u3067\u4EBA\u3068\u6C7A\u3081\u3066\u304F\u3060\u3055\u3044"
        );
    } else if (st.status === "completed" && st.branch === null) {
      if (to !== void 0 && to !== "intent")
        fail(`intent \u3060\u3051\u306E run \u306F --to intent \u3067\u3060\u3051\u518D\u958B\u3067\u304D\u307E\u3059: ${to}`);
      if (gitBranchExists(root, `codiel/${slug}`))
        fail(
          `\u30D6\u30E9\u30F3\u30C1 codiel/${slug} \u304C\u65E2\u306B\u3042\u308A\u307E\u3059\u3002\u30D6\u30E9\u30F3\u30C1\u3092\u6D88\u3059\u304B\u3001\u5225\u306E slug \u3092\u9078\u3093\u3067\u304F\u3060\u3055\u3044`
        );
      to = "intent";
      intentOnly = true;
    } else if (st.status === "completed" || st.status === "rejected")
      fail(
        `${st.status} \u306E run \u306F\u518D\u958B\u3067\u304D\u307E\u305B\u3093\u3002\u65B0\u3057\u3044 slug \u306E intent \u3067\u59CB\u3081\u3066\u304F\u3060\u3055\u3044`
      );
    else
      fail(
        st.adjust ? `adjust \u306E\u9593\u306E run \u306F reopen \u3067\u304D\u307E\u305B\u3093\u3002adjust-end \u3067 adjust \u3092\u7D42\u3048\u308B\u304B\u3001stop \u3067\u6B62\u3081\u3066\u304F\u3060\u3055\u3044` : `\u6B62\u307E\u3063\u3066\u3044\u306A\u3044 run \u306F reopen \u3067\u304D\u307E\u305B\u3093(status: ${st.status})\u3002resume \u304B stop \u3092\u4F7F\u3063\u3066\u304F\u3060\u3055\u3044`
      );
    const target = to;
    if (("scale" in flags || "mode" in flags) && target !== "intent")
      fail("--scale \u3068 --mode \u306F --to intent \u306E\u3068\u304D\u3060\u3051\u6E21\u305B\u307E\u3059");
    const scale = "scale" in flags ? oneOf(flags, "scale", ["standard", "light"]) : st.scale;
    const mode = "mode" in flags ? oneOf(flags, "mode", ["standard", "workflow"]) : modeOf(st);
    if (mode === "workflow" && scale !== "standard")
      fail("--mode workflow \u306E run \u306F scale \u3092 standard \u306B\u3057\u3066\u304F\u3060\u3055\u3044");
    const others = allRuns(root).filter(
      (r) => !r.legacy && r.state.runId !== slug && (r.state.status === "active" || r.state.status === "awaiting_human")
    );
    if (others.length > 0)
      fail(
        `\u5225\u306E slug \u306B\u672A\u5B8C\u4E86\u306E run \u304C\u3042\u308A\u307E\u3059: ${others.map((r) => `${r.state.runId}(status: ${r.state.status})`).join(", ")}\u3002\u7D42\u7AEF\u306B\u3057\u3066\u304B\u3089 reopen \u3057\u3066\u304F\u3060\u3055\u3044`
      );
    if (!(st.status === "stopped" && baseHead))
      stoppedAdjustProblem(root, slug, "\u518D\u958B");
    if (st.stopReason === "raguel-stop" && !humanApproved)
      fail(
        "\u3053\u306E run \u306F Raguel \u306E STOP \u3067\u6B62\u307E\u3063\u3066\u3044\u307E\u3059(stopReason: raguel-stop)\u3002\u518D\u958B\u3057\u3066\u3088\u3044\u304B\u4EBA\u306B\u78BA\u304B\u3081\u3001\u627F\u8A8D\u3055\u308C\u305F\u3089 --human-approved \u3092\u4ED8\u3051\u3066\u547C\u3073\u76F4\u3057\u3066\u304F\u3060\u3055\u3044"
      );
    const toDrop = modeOf(st) === "workflow" && mode === "standard" ? (st.subs ?? []).filter((e) => !e.merged && !e.dropped) : [];
    for (const sub of toDrop) {
      const { old, broken } = readSubStateForGate(latest, sub);
      if (broken && !humanApproved)
        fail(
          `\u30B5\u30D6 intent ${sub.slug} \u306E state \u3092\u8AAD\u3081\u306A\u3044\u306E\u3067\u3001\u6B8B\u308B STOP \u3092\u78BA\u304B\u3081\u3089\u308C\u307E\u305B\u3093\u3002\u5916\u3057\u3066\u3088\u3044\u304B\u4EBA\u306B\u78BA\u304B\u3081\u3001\u627F\u8A8D\u3055\u308C\u305F\u3089 --human-approved \u3092\u4ED8\u3051\u3066\u547C\u3073\u76F4\u3057\u3066\u304F\u3060\u3055\u3044`
        );
      subStopGate(root, latest, sub, old, humanApproved, "\u5916\u3057\u3066");
    }
    const beforeIntent = target === "intent" && st.phases.intent.status !== "passed";
    if (target === "adjust") {
      if (!gitHead(root))
        fail("adjust \u306E\u8D77\u70B9\u306E HEAD \u3092\u8AAD\u3081\u307E\u305B\u3093(git rev-parse HEAD \u304C\u5931\u6557\u3057\u305F)");
      if (gitTreeFingerprint(root, adjustSkips(st)) === null)
        fail("\u4F5C\u696D\u30C4\u30EA\u30FC\u306E\u72B6\u614B\u3092\u8AAD\u3081\u307E\u305B\u3093(git status \u304C\u5931\u6557\u3057\u305F)");
    }
    rewindRun(root, latest, target, humanApproved, {
      allowOffBranch: st.branch === null || beforeIntent,
      ignorePaths: beforeIntent ? [st.intent] : [],
      allowStops: true,
      adjustStartHead: baseHead
    });
    if (target === "adjust") {
      beginAdjust(root, st, baseHead);
      if (fromOutcome) st.adjustBaseHead = st.adjust?.startHead;
    } else delete st.adjustBaseHead;
    if (intentOnly) st.branch = `codiel/${slug}`;
    st.scale = scale;
    const oldMode = modeOf(st);
    if (mode !== oldMode) {
      for (const ph of MODE_SKIPPED[oldMode])
        st.phases[ph] = {
          status: "pending",
          attempts: 0,
          evaluationId: null,
          verdict: null,
          note: null
        };
      for (const ph of MODE_SKIPPED[mode])
        st.phases[ph] = {
          status: "passed",
          attempts: 0,
          evaluationId: null,
          verdict: "SKIPPED",
          note: `mode: ${mode}`
        };
      try {
        for (const sub of toDrop) dropSubState(latest, sub);
      } catch (e) {
        writeState(latest.statePath, st);
        fail(
          `\u30B5\u30D6\u306E state \u3092\u79FB\u305B\u307E\u305B\u3093: ${e.message}\u3002\u5916\u3057\u7D42\u3048\u3066\u3044\u306A\u3044\u30B5\u30D6\u3092 sub-drop \u3067\u5916\u3057\u3066\u304F\u3060\u3055\u3044`
        );
      }
      st.mode = mode;
    }
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "adjust-start") {
    const latest = load();
    const st = latest.state;
    if (TERMINAL.has(st.status)) fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${st.status}`);
    if (st.branch === null)
      fail("branch \u304C null \u306E run(init --intent-only)\u3067\u306F adjust \u306B\u5165\u308C\u307E\u305B\u3093");
    const waits = st.waits ?? [];
    if (waits.length > 0)
      fail(
        `\u5F85\u3061\u304C\u6B8B\u3063\u3066\u3044\u307E\u3059: ${waits.map((w) => w.id).join(", ")}\u3002\u5B8C\u4E86\u3092\u5F85\u3064\u304B\u3001\u59D4\u8B72\u3092\u6B62\u3081\u3066\u5F85\u3061\u3092\u7247\u4ED8\u3051\u3066\u304B\u3089\u547C\u3093\u3067\u304F\u3060\u3055\u3044`
      );
    beginAdjust(root, st);
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "adjust-end") {
    const to = flags.to;
    if (!to) fail("--to \u304C\u5FC5\u8981\u3067\u3059(\u623B\u308A\u5148\u306E\u30D5\u30A7\u30FC\u30BA\u304B continue)");
    const latest = load();
    const st = latest.state;
    const adjust = st.adjust;
    if (!adjust) fail(`adjust \u306E\u9593\u3067\u306F\u3042\u308A\u307E\u305B\u3093(status: ${st.status})`);
    const a = adjust;
    if (to === "continue") {
      const problem = adjustContinueProblem(root, st, a);
      if (problem)
        fail(
          `${problem}\u3002adjust \u3067\u5909\u3048\u305F\u3082\u306E\u3092\u6700\u3082\u65E9\u304F\u4F5C\u3063\u305F\u30D5\u30A7\u30FC\u30BA\u3092\u623B\u308A\u5148\u3068\u3057\u3066\u4EBA\u306B\u78BA\u304B\u3081\u3001--to \u306B\u6E21\u3057\u3066\u304F\u3060\u3055\u3044`
        );
      if (a.from === "adjust") {
        st.phases.adjust.status = "passed";
        st.status = "active";
        st.phase = "finalize";
      } else st.status = a.fromRunStatus;
    } else {
      if (to === "adjust")
        fail(
          "adjust-end \u306F --to adjust \u3092\u53D7\u3051\u307E\u305B\u3093\u3002adjust \u3092\u7D9A\u3051\u308B\u306A\u3089 adjust-end \u3092\u547C\u3070\u305A\u306B\u4F1A\u8A71\u3092\u7D9A\u3051\u3066\u304F\u3060\u3055\u3044"
        );
      rewindRun(root, latest, to, bools.has("human-approved"), {
        allowOffBranch: false,
        ignorePaths: [],
        allowStops: false,
        adjustStartHead: a.startHead
      });
    }
    delete st.adjust;
    delete st.adjustBaseHead;
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "subs") {
    if ("try" in flags)
      fail(
        "subs \u306E --try \u306F 1.3 \u3067\u7121\u304F\u306A\u308A\u307E\u3057\u305F\u3002run \u306F state \u3092 1 \u3064\u3060\u3051\u6301\u3064\u306E\u3067\u3001--slug \u3060\u3051\u3067\u8AAD\u3093\u3067\u304F\u3060\u3055\u3044"
      );
    const parent = loadRun(root, flags, true);
    const entries = parent.state.subs ?? [];
    const stages = new Map(
      entries.map((e) => [e.slug, subStageOf(parent, e)])
    );
    const subs = entries.map((e) => {
      const { stage, awaiting, prUrl } = stages.get(e.slug);
      const needsHuman = e.ask !== void 0 || awaiting;
      const depsMerged = (e.depends ?? []).every(
        (d) => stages.get(d)?.stage === "merged"
      );
      let raguelRunId = e.raguelRunId;
      try {
        if (!e.merged && !e.dropped)
          raguelRunId = readSubState(parent, e.slug).raguelRunId ?? raguelRunId;
      } catch {
      }
      return {
        ...e,
        raguelRunId,
        stage,
        // サブ PR の URL。サブの state の pr フェーズが持つ値
        prUrl,
        needsHuman,
        ready: depsMerged && !needsHuman && stage !== "merged" && stage !== "broken" && stage !== "dropped",
        nextReset: e.merged || e.dropped ? null : nextResetOf(parent, e.slug)
      };
    });
    return ok({ statePath: parent.statePath, mode: modeOf(parent.state), subs });
  }
  if (cmd === "get") {
    if (bools.has("active")) {
      const runs = [];
      const legacyRuns = [];
      const unreadableRuns = [];
      const all = allRuns(root, unreadableRuns);
      for (const r of all) {
        const { statePath, state } = r;
        if (r.legacy)
          legacyRuns.push({
            slug: path3.basename(path3.dirname(path3.dirname(statePath))),
            statePath,
            status: state.status
          });
        if (["completed", "rejected", "stopped"].includes(state.status))
          continue;
        if (!r.legacy || state.status === "awaiting_outcome")
          runs.push({ statePath, state });
      }
      const stoppedAdjust = all.flatMap(
        (r) => !r.legacy && r.state.status === "stopped" && r.state.adjustBaseHead ? [
          {
            slug: r.state.runId,
            intent: r.state.intent,
            branch: r.state.branch,
            phase: r.state.phase
          }
        ] : []
      );
      return ok({
        runs,
        legacyRuns,
        stoppedAdjustRuns: stoppedAdjust,
        unreadableRuns
      });
    }
    const latest = load(true);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "stop") {
    const latest = load(true);
    if (TERMINAL.has(latest.state.status))
      fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${latest.state.status}`);
    const waits = latest.state.waits ?? [];
    if (waits.length > 0 && !bools.has("abandon-waits"))
      fail(
        `\u5F85\u3061\u304C\u6B8B\u3063\u3066\u3044\u307E\u3059: ${waits.map((w) => w.id).join(", ")}\u3002\u59D4\u8B72\u3092\u6B62\u3081\u308B\u304B\u5B8C\u4E86\u3092\u5F85\u3063\u3066\u7247\u4ED8\u3051\u3066\u304F\u3060\u3055\u3044\u3002\u6B62\u3081\u3089\u308C\u305A\u5F85\u3066\u306A\u3044\u3068\u304D\u3060\u3051\u3001\u4EBA\u306B\u78BA\u304B\u3081\u3066\u304B\u3089 --abandon-waits \u3092\u4ED8\u3051\u307E\u3059`
      );
    if (bools.has("abandon-waits")) delete latest.state.waits;
    if (latest.state.adjust) {
      latest.state.adjustBaseHead = latest.state.adjust.startHead;
      delete latest.state.adjust;
    }
    latest.state.status = "stopped";
    latest.state.stopReason = flags.reason ?? null;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "start-phase") {
    const phase = pos[1];
    if (!PHASES.includes(phase)) fail(`\u4E0D\u6B63\u306A\u30D5\u30A7\u30FC\u30BA: ${phase}`);
    if (phase === "adjust")
      fail(
        `adjust \u306F start-phase \u3067\u59CB\u3081\u3089\u308C\u307E\u305B\u3093\u3002triage \u306E\u5F8C\u306F codiel-state adjust-start --slug ${flags.slug ?? "<slug>"} \u3067\u5165\u308A\u3001codiel-state adjust-end \u3067\u51FA\u307E\u3059`
      );
    const latest = load();
    const st = latest.state;
    if (st.status !== "active")
      fail(`run \u304C active \u3067\u306F\u3042\u308A\u307E\u305B\u3093(${st.status})\u3002resume \u3057\u3066\u304F\u3060\u3055\u3044`);
    if (st.branch === null && phase !== "intent")
      fail(
        `branch \u304C null \u306E run(init --intent-only)\u3067\u306F intent \u4EE5\u5916\u306E\u30D5\u30A7\u30FC\u30BA\u3092\u958B\u59CB\u3067\u304D\u307E\u305B\u3093: ${phase}`
      );
    const stageIdx = STAGES.findIndex((s) => s.includes(phase));
    for (let i = 0; i < stageIdx; i++)
      for (const prev of STAGES[i])
        if (st.phases[prev].status !== "passed")
          fail(`\u524D\u30D5\u30A7\u30FC\u30BA\u304C\u672A\u5B8C\u4E86\u3067\u3059: ${prev}(${st.phases[prev].status})`);
    if (!["pending", "in_progress"].includes(st.phases[phase].status))
      fail(
        `\u30D5\u30A7\u30FC\u30BA ${phase} \u306F ${st.phases[phase].status} \u306E\u305F\u3081\u958B\u59CB\u3067\u304D\u307E\u305B\u3093`
      );
    if (phase === "workflow" && !st.subs?.some((e) => !e.dropped))
      fail(
        "workflow \u3092\u958B\u59CB\u3067\u304D\u307E\u305B\u3093\u3002\u5916\u3057\u3066\u3044\u306A\u3044\u30B5\u30D6 intent \u304C 1 \u4EF6\u3082\u767B\u9332\u3055\u308C\u3066\u3044\u307E\u305B\u3093"
      );
    if (CODE_PHASES.has(phase) && !st.phases[phase].startHead) {
      const head = gitHead(gitRoot);
      if (!head)
        fail(
          `\u30D5\u30A7\u30FC\u30BA ${phase} \u306E\u958B\u59CB\u306E HEAD \u3092\u8AAD\u3081\u307E\u305B\u3093(git rev-parse HEAD \u304C\u5931\u6557\u3057\u305F): ${gitRoot}`
        );
      const problem = continuityProblem(gitRoot, st, phase, head);
      if (problem) fail(problem);
      st.phases[phase].startHead = head;
    }
    st.phases[phase].status = "in_progress";
    st.phase = phase;
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "skip-phase") {
    const phase = pos[1];
    if (!PHASES.includes(phase)) fail(`\u4E0D\u6B63\u306A\u30D5\u30A7\u30FC\u30BA: ${phase}`);
    if (phase === "adjust")
      fail(
        `adjust \u306F skip-phase \u3067\u98DB\u3070\u305B\u307E\u305B\u3093\u3002triage \u306E\u5F8C\u306F codiel-state adjust-start --slug ${flags.slug ?? "<slug>"} \u3067\u5165\u308A\u3001codiel-state adjust-end \u3067\u51FA\u307E\u3059`
      );
    if (!SKIPPABLE.has(phase))
      fail(
        `${phase} \u306F\u30B9\u30AD\u30C3\u30D7\u3067\u304D\u307E\u305B\u3093(skip-phase \u306F discuss\u30FBdesign\u30FBfix-loop \u306E\u307F\u5BFE\u5FDC)`
      );
    if (!flags.reason) fail("--reason \u304C\u5FC5\u8981\u3067\u3059");
    const latest = load();
    const st = latest.state;
    if (st.status !== "active")
      fail(`run \u304C active \u3067\u306F\u3042\u308A\u307E\u305B\u3093(${st.status})\u3002resume \u3057\u3066\u304F\u3060\u3055\u3044`);
    if (st.branch === null)
      fail(
        `branch \u304C null \u306E run(init --intent-only)\u3067\u306F ${phase} \u3092\u30B9\u30AD\u30C3\u30D7\u3067\u304D\u307E\u305B\u3093`
      );
    if (LIGHT_ONLY_SKIPPABLE.has(phase) && st.scale !== "light")
      fail(
        `${phase} \u3092\u30B9\u30AD\u30C3\u30D7\u3067\u304D\u308B\u306E\u306F scale \u304C light \u306E run \u3060\u3051\u3067\u3059(scale: ${st.scale})`
      );
    const ph = st.phases[phase];
    if (ph.status !== "pending")
      fail(
        `\u30D5\u30A7\u30FC\u30BA ${phase} \u306F ${ph.status} \u306E\u305F\u3081\u30B9\u30AD\u30C3\u30D7\u3067\u304D\u307E\u305B\u3093(\u958B\u59CB\u6E08\u307F\u306E\u30EB\u30FC\u30D7\u306F pass-gate \u3067\u901A\u904E\u3059\u308B)`
      );
    const stageIdx = STAGES.findIndex((s) => s.includes(phase));
    for (let i = 0; i < stageIdx; i++)
      for (const prev of STAGES[i])
        if (st.phases[prev].status !== "passed")
          fail(`\u524D\u30D5\u30A7\u30FC\u30BA\u304C\u672A\u5B8C\u4E86\u3067\u3059: ${prev}(${st.phases[prev].status})`);
    if (flags.sub && CODE_PHASES.has(phase)) {
      const head = gitHead(gitRoot);
      if (!head)
        fail(`HEAD \u3092\u8AAD\u3081\u307E\u305B\u3093(git rev-parse HEAD \u304C\u5931\u6557\u3057\u305F): ${gitRoot}`);
      const problem = continuityProblem(gitRoot, st, phase, head);
      if (problem) fail(problem);
      ph.passedHead = head;
    }
    ph.status = "passed";
    ph.verdict = "SKIPPED";
    ph.note = flags.reason;
    st.phase = phase;
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "pass-gate") {
    const phase = pos[1];
    if (!GATED.has(phase))
      fail(`${phase} \u306F\u30B2\u30FC\u30C8\u5BFE\u8C61\u30D5\u30A7\u30FC\u30BA\u3067\u306F\u3042\u308A\u307E\u305B\u3093(complete-phase \u3092\u4F7F\u7528)`);
    const latest = load();
    if (latest.state.raguelContract !== 2)
      fail(oldContractMessage(latest.state));
    if (phase === "workflow") {
      const open = (latest.state.subs ?? []).filter(
        (e) => !e.merged && !e.dropped
      );
      if (open.length > 0)
        fail(
          `\u30DE\u30FC\u30B8\u3057\u3066\u3044\u306A\u3044\u30B5\u30D6 intent \u304C\u3042\u308A\u307E\u3059: ${open.map((e) => e.slug).join(", ")}`
        );
      if (!(latest.state.subs ?? []).some((e) => e.merged && !e.dropped))
        fail(
          "workflow \u3092\u901A\u305B\u307E\u305B\u3093\u3002\u30DE\u30FC\u30B8\u3057\u305F(\u5916\u3057\u3066\u3044\u306A\u3044)\u30B5\u30D6 intent \u304C 1 \u4EF6\u3082\u3042\u308A\u307E\u305B\u3093"
        );
    }
    const ph = latest.state.phases[phase];
    if (ph.status !== "in_progress")
      fail(`\u30D5\u30A7\u30FC\u30BA ${phase} \u306F in_progress \u3067\u306F\u3042\u308A\u307E\u305B\u3093(${ph.status})`);
    if (!flags["evaluation-id"]) fail("--evaluation-id \u304C\u5FC5\u8981\u3067\u3059");
    const humanApproved = bools.has("human-approved");
    const jevApproved = bools.has("jev-approved");
    if (jevApproved && humanApproved)
      fail("--jev-approved \u3068 --human-approved \u306F\u540C\u6642\u306B\u4ED8\u3051\u3089\u308C\u307E\u305B\u3093");
    if (jevApproved && flags.verdict !== "ASK")
      fail(
        `--jev-approved \u306F --verdict ASK \u306E\u3068\u304D\u3060\u3051\u53D7\u3051\u4ED8\u3051\u307E\u3059(--verdict ${flags.verdict ?? "\u306A\u3057"})`
      );
    let stops = [];
    try {
      const approved = subTarget ? subTarget.entry.approvedStops ?? [] : latest.state.approvedStops ?? [];
      stops = openPhaseStops(
        raguelStore(root),
        latest.state.raguelRunId,
        phase,
        approved
      );
    } catch (e) {
      fail(`Raguel \u306E\u8A18\u9332\u3092\u8AAD\u3081\u307E\u305B\u3093: ${e.message}`);
    }
    let stateStop = ph.verdict === "STOP";
    try {
      stateStop = stateStop && !ruledFalsePositive(
        raguelStore(root),
        ph,
        latest.state.raguelRunId,
        phase
      );
    } catch (e) {
      fail(`Raguel \u306E\u8A18\u9332\u3092\u8AAD\u3081\u307E\u305B\u3093: ${e.message}`);
    }
    const blockedByStop = (stops.length > 0 || stateStop) && !humanApproved;
    const stopMessage = `\u30D5\u30A7\u30FC\u30BA ${phase} \u306B\u306F Raguel \u306E STOP \u304C\u8A18\u9332\u3055\u308C\u3066\u3044\u307E\u3059\u3002\u4EBA\u304C\u8AA4\u691C\u77E5\u3068\u88C1\u5B9A\u3057\u305F\u3068\u304D\u3060\u3051 --verdict STOP --human-approved \u3067\u901A\u3057\u3066\u304F\u3060\u3055\u3044`;
    if (blockedByStop && stateStop) fail(stopMessage);
    if (jevApproved) {
    } else if (humanApproved) {
      if (!VERDICTS.includes(flags.verdict))
        fail(
          `\u4E0D\u6B63\u306A --verdict: ${flags.verdict}\u3002\u8A31\u3055\u308C\u308B\u5024\u306F ${VERDICTS.join(", ")} \u3067\u3059`
        );
    } else if (flags.verdict !== "PROCEED")
      fail(
        `verdict \u304C PROCEED \u3067\u306F\u3042\u308A\u307E\u305B\u3093: ${flags.verdict}\u3002ASK \u3068 STOP \u306F mark-ask(STOP \u306F --verdict STOP \u3092\u4ED8\u3051\u308B)\u3067\u4EBA\u306E\u88C1\u5B9A\u306B\u304B\u3051\u3066\u304F\u3060\u3055\u3044`
      );
    if (blockedByStop) fail(stopMessage);
    let dirs = { testsDir: "", runsDir: "" };
    try {
      dirs = readCodielConfig(root);
    } catch (e) {
      fail(e.message);
    }
    let problem = null;
    try {
      problem = checkGate({
        store: raguelStore(root),
        root: gitRoot,
        runId: latest.state.raguelRunId,
        phase,
        evaluationId: flags["evaluation-id"],
        verdict: flags.verdict,
        humanApproved,
        jevApproved,
        startHead: ph.startHead,
        // サブの文書は、親の run の文書の置き場の下の <サブ slug>/ に置く
        runDocsDir: subTarget ? path3.posix.join(
          dirs.runsDir,
          latest.state.runId,
          subTarget.entry.slug
        ) : path3.posix.join(dirs.runsDir, latest.state.runId),
        testsDir: dirs.testsDir
      });
    } catch (e) {
      problem = `Raguel \u306E\u8A18\u9332\u3092\u8AAD\u3081\u307E\u305B\u3093: ${e.message}`;
    }
    if (problem) fail(problem);
    ph.status = "passed";
    ph.evaluationId = flags["evaluation-id"];
    ph.verdict = flags.verdict;
    if (humanApproved) ph.humanApproved = true;
    if (jevApproved) ph.jevApproved = true;
    const passedHead = gitHead(gitRoot);
    if (passedHead) ph.passedHead = passedHead;
    delete latest.state.rebaseHead;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "complete-phase") {
    const phase = pos[1];
    if (!PHASES.includes(phase)) fail(`\u4E0D\u6B63\u306A\u30D5\u30A7\u30FC\u30BA: ${phase}`);
    if (phase === "adjust")
      fail(
        `adjust \u306F complete-phase \u3067\u5B8C\u4E86\u3067\u304D\u307E\u305B\u3093\u3002codiel-state adjust-end --slug ${flags.slug ?? "<slug>"} --to continue \u3067\u7D42\u3048\u3066\u304F\u3060\u3055\u3044`
      );
    if (GATED.has(phase))
      fail(`${phase} \u306F\u30B2\u30FC\u30C8\u5BFE\u8C61\u30D5\u30A7\u30FC\u30BA\u3067\u3059(pass-gate \u3092\u4F7F\u7528)`);
    const latest = load();
    const ph = latest.state.phases[phase];
    if (ph.status !== "in_progress")
      fail(`\u30D5\u30A7\u30FC\u30BA ${phase} \u306F in_progress \u3067\u306F\u3042\u308A\u307E\u305B\u3093(${ph.status})`);
    if (phase === "pr" && latest.state.integration === "github") {
      if (!flags["pr-url"])
        fail(
          "integration \u304C github \u306E run \u306E pr \u30D5\u30A7\u30FC\u30BA\u306B\u306F --pr-url \u304C\u5FC5\u8981\u3067\u3059"
        );
      latest.state.pr.url = flags["pr-url"];
    }
    ph.status = "passed";
    ph.note = flags.note ?? null;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "mark-ask") {
    const phase = pos[1];
    if (!PHASES.includes(phase)) fail(`\u4E0D\u6B63\u306A\u30D5\u30A7\u30FC\u30BA: ${phase}`);
    const askKind = "kind" in flags ? oneOf(flags, "kind", ["raguel", "confirm"]) : "raguel";
    const verdict = "verdict" in flags ? oneOf(flags, "verdict", VERDICTS) : "ASK";
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${latest.state.status}`);
    const ph = latest.state.phases[phase];
    if (ph.status === "passed")
      fail(`\u30D5\u30A7\u30FC\u30BA ${phase} \u306F passed \u306E\u305F\u3081 mark-ask \u3067\u304D\u307E\u305B\u3093`);
    if (ph.status === "pending" && phase !== "finalize")
      fail(
        `\u30D5\u30A7\u30FC\u30BA ${phase} \u306F pending \u306E\u305F\u3081 mark-ask \u3067\u304D\u307E\u305B\u3093\u3002start-phase \u3057\u3066\u304B\u3089\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    if (askKind === "raguel") {
      const evaluationId = flags["evaluation-id"];
      if (!evaluationId) fail("--kind raguel \u306B\u306F --evaluation-id \u304C\u5FC5\u8981\u3067\u3059");
      let problem = null;
      try {
        problem = checkEvaluationRow(
          findEvaluation(readEvaluationIndex(raguelStore(root)), evaluationId),
          {
            evaluationId,
            runId: latest.state.raguelRunId,
            phase,
            verdict
          }
        );
      } catch (e) {
        problem = `Raguel \u306E\u8A18\u9332\u3092\u8AAD\u3081\u307E\u305B\u3093: ${e.message}`;
      }
      if (problem) fail(problem);
    }
    ph.status = "awaiting_human";
    let ruled = false;
    try {
      ruled = ruledFalsePositive(
        raguelStore(root),
        ph,
        latest.state.raguelRunId,
        phase
      );
    } catch {
    }
    if (ph.verdict !== "STOP" || ruled) {
      ph.evaluationId = flags["evaluation-id"] ?? null;
      ph.verdict = verdict;
    }
    ph.askKind = askKind;
    latest.state.status = "awaiting_human";
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "resume") {
    const latest = load();
    if (latest.state.status !== "awaiting_human")
      fail(`awaiting_human \u3067\u306F\u3042\u308A\u307E\u305B\u3093(${latest.state.status})`);
    latest.state.status = "active";
    for (const ph of Object.values(latest.state.phases))
      if (ph.status === "awaiting_human") ph.status = "in_progress";
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "set-domain") {
    const raw = flags.domain;
    if (raw === void 0) fail("--domain \u304C\u5FC5\u8981\u3067\u3059");
    const domain = (raw ?? "").trim();
    if (domain === "")
      fail("--domain \u306B\u7A7A\u6587\u5B57\u5217\u306F\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093(\u89E3\u9664\u306F clear-domain \u3092\u4F7F\u7528)");
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${latest.state.status}`);
    latest.state.domain = domain;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "clear-domain") {
    const latest = load();
    latest.state.domain = null;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "wait-add") {
    const id = flags.id;
    if (!id) fail("--id \u304C\u5FC5\u8981\u3067\u3059");
    if (!SLUG_RE.test(id) || id.length > 100)
      fail(
        `\u4E0D\u6B63\u306A --id: ${id}\u3002\u82F1\u5C0F\u6587\u5B57\u3068\u6570\u5B57\u3092\u30CF\u30A4\u30D5\u30F3\u3067\u3064\u306A\u304E\u3001100 \u6587\u5B57\u4EE5\u5185\u306B\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    const purpose = (flags.purpose ?? "").trim();
    if (purpose === "") fail("--purpose \u304C\u5FC5\u8981\u3067\u3059");
    const latest = load();
    const st = latest.state;
    if (TERMINAL.has(st.status)) fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${st.status}`);
    if ((st.waits ?? []).some((w) => w.id === id))
      fail(`\u5F85\u3061 ${id} \u306F\u3059\u3067\u306B\u6B8B\u3063\u3066\u3044\u307E\u3059`);
    if (fs3.existsSync(waitReport(latest, id)))
      fail(
        `${waitReport(latest, id)} \u304C\u3059\u3067\u306B\u3042\u308A\u307E\u3059(id \u306F run \u306E\u4E2D\u3067\u4F7F\u3044\u56DE\u3055\u306A\u3044)`
      );
    const wait = {
      id,
      purpose,
      phase: st.phase ?? "",
      startedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (flags["task-id"]) wait.taskId = flags["task-id"];
    st.waits = [...st.waits ?? [], wait];
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "wait-done") {
    const id = flags.id;
    if (!id) fail("--id \u304C\u5FC5\u8981\u3067\u3059");
    if (!SLUG_RE.test(id)) fail(`\u4E0D\u6B63\u306A --id: ${id}`);
    const latest = load();
    const st = latest.state;
    const waits = st.waits ?? [];
    if (!waits.some((w) => w.id === id)) fail(`\u5F85\u3061 ${id} \u306F\u3042\u308A\u307E\u305B\u3093`);
    if (!fs3.existsSync(waitReport(latest, id)))
      fail(
        `${waitReport(latest, id)} \u304C\u3042\u308A\u307E\u305B\u3093\u3002\u8FD4\u7B54\u306E\u672C\u6587\u3092\u66F8\u3044\u3066\u304B\u3089 wait-done \u3057\u3066\u304F\u3060\u3055\u3044`
      );
    st.waits = waits.filter((w) => w.id !== id);
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "wait-clear") {
    const latest = load();
    const cleared = latest.state.waits ?? [];
    latest.state.waits = [];
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state, cleared });
  }
  if (cmd === "set-integration") {
    const integration = oneOf(flags, "integration", INTEGRATIONS);
    const upload = imageUpload(flags, integration);
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${latest.state.status}`);
    latest.state.integration = integration;
    latest.state.imageUpload = upload;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "record-attempt") {
    const phase = pos[1];
    if (!PHASES.includes(phase)) fail(`\u4E0D\u6B63\u306A\u30D5\u30A7\u30FC\u30BA: ${phase}`);
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${latest.state.status}`);
    const ph = latest.state.phases[phase];
    ph.attempts = (ph.attempts ?? 0) + 1;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "close") {
    const latest = load();
    const st = latest.state;
    if (TERMINAL.has(st.status)) fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${st.status}`);
    if (st.branch !== null)
      fail(
        `close \u306F branch \u304C null \u306E run(init --intent-only)\u3067\u3060\u3051\u4F7F\u3048\u307E\u3059(branch: ${st.branch})`
      );
    if (st.phases.intent.status !== "passed")
      fail(`intent \u304C passed \u3067\u306F\u3042\u308A\u307E\u305B\u3093(${st.phases.intent.status})`);
    for (const [name, ph] of Object.entries(st.phases))
      if (name !== "intent" && ph.status !== "pending" && !isModeSkipped(st, name))
        fail(`\u30D5\u30A7\u30FC\u30BA ${name} \u304C pending \u3067\u306F\u3042\u308A\u307E\u305B\u3093(${ph.status})`);
    st.status = "completed";
    st.stopReason = flags.reason ?? null;
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "finalize") {
    const latest = load();
    for (const [name, ph] of Object.entries(latest.state.phases)) {
      if (name === "finalize") continue;
      if (ph.status !== "passed")
        fail(
          name === "adjust" ? `adjust \u304C\u672A\u5B8C\u4E86\u3067\u3059(${ph.status})\u3002codiel-state adjust-start --slug ${latest.state.runId} \u3067 adjust \u306B\u5165\u308A\u3001\u4EBA\u3068\u4F1A\u8A71\u3057\u3066\u304B\u3089 codiel-state adjust-end --to continue \u3067\u7D42\u3048\u3066\u304F\u3060\u3055\u3044` : `\u30D5\u30A7\u30FC\u30BA ${name} \u304C\u672A\u5B8C\u4E86\u3067\u3059(${ph.status})`
        );
    }
    latest.state.phases.finalize.status = "passed";
    latest.state.status = "awaiting_outcome";
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "record-outcome") {
    const latest = load(true);
    const outcome = flags.outcome;
    if (!["approved", "rejected", "incident"].includes(outcome))
      fail(`\u4E0D\u6B63\u306A outcome: ${outcome}`);
    if (latest.legacy) {
      const st = latest.state.status;
      const terminalIncident = outcome === "incident" && (st === "completed" || st === "rejected");
      if (st !== "awaiting_outcome" && !terminalIncident)
        fail(legacyMessage(flags.slug, latest.state));
    }
    if (!["awaiting_outcome", "completed", "rejected"].includes(
      latest.state.status
    ))
      fail(`outcome \u3092\u8A18\u9332\u3067\u304D\u308B\u72B6\u614B\u3067\u306F\u3042\u308A\u307E\u305B\u3093(${latest.state.status})`);
    if (outcome === "approved") latest.state.status = "completed";
    if (outcome === "rejected") latest.state.status = "rejected";
    if (outcome === "incident")
      latest.state.incidents.push({
        at: (/* @__PURE__ */ new Date()).toISOString(),
        note: flags.note ?? null
      });
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "step-add") {
    const kind = stepKind(flags);
    const isStep = kind === "step";
    const id = flags.id;
    if (!id) fail("--id \u304C\u5FC5\u8981\u3067\u3059");
    if (isStep && !SLUG_RE.test(id)) fail(`\u4E0D\u6B63\u306A --id: ${id}`);
    if (!isStep && !isSpecDirId(id))
      fail(
        `\u4E0D\u6B63\u306A --id: ${id}\u3002${kind} \u306B\u306F units/\u30FBe2e/frontend/\u30FBe2e/backend/\u30FBe2e/cli/ \u3067\u59CB\u307E\u308B\u4ED5\u69D8\u306E\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u306E ID \u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044`
      );
    if (!isStep && ("deps" in flags || bools.has("final")))
      fail(`${kind} \u306B\u306F --deps \u3068 --final \u3092\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093`);
    const files = jsonList(flags, "files", isStep);
    if (isStep && files.length === 0)
      fail("--files \u306B\u306F\u89E6\u308B\u30D5\u30A1\u30A4\u30EB\u3092 1 \u3064\u4EE5\u4E0A\u6E21\u3057\u3066\u304F\u3060\u3055\u3044");
    for (const f of files)
      if (f.startsWith("/") || f.split("/").includes(".."))
        fail(`--files \u306B\u306F repoRoot \u76F8\u5BFE\u306E glob \u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044: ${f}`);
    const deps = jsonList(flags, "deps", isStep);
    const final = bools.has("final");
    let domain = null;
    if ("domain" in flags) {
      domain = (flags.domain ?? "").trim();
      if (domain === "") fail("--domain \u306B\u7A7A\u6587\u5B57\u5217\u306F\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093");
    }
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${latest.state.status}`);
    const table = stepTable(latest.state, kind);
    const prev = table[id];
    const reAddable = prev?.status === "pending" || kind === "test-loop" && prev?.status === "merged";
    if (prev && !reAddable)
      fail(`${kind} ${id} \u306F ${prev.status} \u306E\u305F\u3081\u767B\u9332\u3057\u76F4\u305B\u307E\u305B\u3093`);
    table[id] = {
      status: "pending",
      files,
      deps,
      final,
      group: null,
      worktree: null,
      branch: null,
      commits: { base: null, head: null },
      attempts: 0,
      domain
    };
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "step-update") {
    const kind = stepKind(flags);
    const id = flags.id;
    if (!id) fail("--id \u304C\u5FC5\u8981\u3067\u3059");
    const to = oneOf(flags, "status", STEP_STATUSES);
    for (const old of ["review", "review-summary"])
      if (old in flags)
        fail(
          `--${old} \u306F 1.3 \u3067\u5EC3\u6B62\u3057\u307E\u3057\u305F\u3002\u5358\u4F4D\u3054\u3068\u306E\u30BF\u30B9\u30AF\u30EC\u30D3\u30E5\u30FC\u306F\u7121\u304F\u306A\u3063\u305F\u306E\u3067\u3001\u4ED8\u3051\u305A\u306B\u547C\u3093\u3067\u304F\u3060\u3055\u3044`
        );
    const latest = load();
    const st = latest.state;
    if (TERMINAL.has(st.status)) fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${st.status}`);
    const step = stepTable(st, kind)[id];
    if (!step) fail(`${kind} ${id} \u306F\u767B\u9332\u3055\u308C\u3066\u3044\u307E\u305B\u3093`);
    const accepts = STEP_TRANSITIONS[`${step.status}>${to}`];
    if (!accepts)
      fail(`${kind} ${id} \u306F ${step.status} \u304B\u3089 ${to} \u3078\u9077\u79FB\u3067\u304D\u307E\u305B\u3093`);
    const unit = step.worktree === null ? null : path3.posix.basename(normalizeRel(step.worktree));
    const wantsSummary = subTarget !== null && step.status === "running" && to === "reviewing";
    if (subTarget && "report" in flags)
      fail(
        "--sub \u3092\u4ED8\u3051\u305F step-update \u3067\u306F --report \u3092\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093\u3002\u5831\u544A\u306F --summary <\u8981\u7D04> \u3067\u6E21\u3057\u3066\u304F\u3060\u3055\u3044"
      );
    if ("summary" in flags && !wantsSummary)
      fail(
        subTarget ? `--summary \u306F\u3001${kind} ${id} \u306E ${step.status} \u304B\u3089 ${to} \u3078\u306E\u9077\u79FB\u3067\u306F\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093` : "--summary \u306F --sub \u3092\u4ED8\u3051\u305F step-update \u3067\u3060\u3051\u6307\u5B9A\u3067\u304D\u307E\u3059"
      );
    if (wantsSummary) {
      const text = (flags.summary ?? "").trim();
      if (text === "")
        fail(
          `--summary \u304C\u5FC5\u8981\u3067\u3059\u3002${kind} ${id} \u306E\u5831\u544A\u306E\u8981\u7D04\u30921\u6587\u4EE5\u4E0A\u3067\u6E21\u3057\u3066\u304F\u3060\u3055\u3044`
        );
      step.summary = text;
    }
    if (!subTarget && step.status === "running" && to === "reviewing")
      requireStepFile(root, latest, flags.report, {
        flag: "report",
        file: "report.md",
        pattern: /^report\.md$/,
        what: `${kind} ${id} \u306E\u5831\u544A`,
        unit
      });
    const record = {};
    for (const name of STEP_RECORD_FLAGS) {
      if (!(name in flags)) continue;
      if (subTarget)
        fail(`--${name} \u306F --sub \u3092\u4ED8\u3051\u305F step-update \u3067\u306F\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093`);
      if (!accepts.includes(name))
        fail(
          `--${name} \u306F ${step.status} \u304B\u3089 ${to} \u3078\u306E\u9077\u79FB\u3067\u306F\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093`
        );
      if (!flags[name]) fail(`--${name} \u306B\u5024\u304C\u5FC5\u8981\u3067\u3059`);
      record[name] = flags[name];
    }
    if (record.worktree && path3.isAbsolute(record.worktree))
      fail(
        `--worktree \u306B\u306F repoRoot \u76F8\u5BFE\u306E\u30D1\u30B9\u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044: ${record.worktree}`
      );
    if (record.worktree) {
      const wt = normalizeRel(record.worktree);
      const tables = {
        step: st.implement?.steps,
        "test-code": st.testCode?.units,
        "test-loop": st.testLoop?.units
      };
      for (const [k, table] of Object.entries(tables))
        for (const [otherId, other] of Object.entries(table ?? {}))
          if (other !== step && other.worktree !== null && normalizeRel(other.worktree) === wt)
            fail(
              `--worktree ${record.worktree} \u306F ${k} ${otherId} \u304C\u3059\u3067\u306B\u8A18\u9332\u3057\u3066\u3044\u307E\u3059`
            );
    }
    if (step.status === "failed" && to === "pending") {
      step.worktree = null;
      step.branch = null;
      step.commits = { base: null, head: null };
      delete step.summary;
    }
    if (record.worktree) step.worktree = record.worktree;
    if (record.branch) step.branch = record.branch;
    if (record.base) step.commits.base = record.base;
    if (record.head) step.commits.head = record.head;
    step.status = to;
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "waves") {
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${latest.state.status}`);
    const steps = latest.state.implement?.steps ?? {};
    let plan = { groups: [], final: [] };
    try {
      plan = planWaves(steps);
    } catch (e) {
      fail(e.message);
    }
    plan.groups.forEach((g, index) => {
      for (const id of g.steps) steps[id].group = { index, mode: g.mode };
    });
    plan.final.forEach((id, index) => {
      steps[id].group = { index, mode: "final" };
    });
    if (latest.state.implement) writeState(latest.statePath, latest.state);
    return ok(plan);
  }
  if (cmd === "config") {
    try {
      return ok(readCodielConfig(root));
    } catch (e) {
      fail(e.message);
    }
  }
  if (cmd === "gitignore") {
    let testsDir = "";
    try {
      testsDir = readCodielConfig(root).testsDir;
    } catch (e) {
      fail(e.message);
    }
    const required = gitignoreLines(testsDir);
    return ok({
      path: ".gitignore",
      required,
      missing: missingGitignoreLines(root, required)
    });
  }
  if (cmd === "set-test-edit") {
    const latest = load();
    const st = latest.state;
    if (TERMINAL.has(st.status)) fail(`\u3059\u3067\u306B\u7D42\u7AEF\u72B6\u614B\u3067\u3059: ${st.status}`);
    const fixLoop = st.phases["fix-loop"].status;
    if (st.phase !== "fix-loop" || fixLoop !== "in_progress")
      fail(
        `set-test-edit \u306F fix-loop \u304C in_progress \u306E\u3068\u304D\u3060\u3051\u4F7F\u3048\u307E\u3059(phase: ${st.phase}\u3001fix-loop: ${fixLoop})`
      );
    st.testEdit = true;
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "clear-test-edit") {
    const latest = load();
    delete latest.state.testEdit;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  fail(`\u4E0D\u660E\u306A\u30B3\u30DE\u30F3\u30C9: ${cmd}`);
}

// src/codiel-state-cli.ts
main(process.argv.slice(2), findMainRoot(process.cwd()));
