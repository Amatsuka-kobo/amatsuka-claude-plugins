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
function windowsCanonicalPath(abs) {
  const p = abs.replace(/^[/\\]{2}[?.][/\\](?=[a-z]:)/i, "");
  const { root } = path.parse(p);
  const rest = p.slice(root.length).replace(/[^/\\]+/g, (seg) => {
    if (seg === "." || seg === "..")
      return seg;
    return seg.replace(/:.*$/s, "").replace(/[. ]+$/, "").replace(/^state~\d+\.jso$/i, "state.json").replace(/^codiel~\d+$/i, ".codiel").replace(/~\d+\.jso$/i, ".json");
  });
  return root + rest;
}
function isUnder(p, dir) {
  const rel = path.relative(dir, p);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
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
var NOTIFY_HUMAN = "人に知らせてください(委譲先の担当とサブは、報告で返してください)";
function ghPostPhaseProblem(state) {
  const phase = state.phase;
  if (state.adjust)
    return `adjust の間は PR を作成できません。adjust で入れたコミットを adjust-end の検査の前に PR へ出さないためです。adjust-end は人が行うので、PR が要るなら、${NOTIFY_HUMAN}`;
  const testLoopPassed = state.phases["test-loop"]?.status === "passed";
  return phase === "pr" && testLoopPassed ? null : `PR 作成は pr フェーズかつ test-loop 合格後のみ可能です(現在: ${phase}, test-loop passed: ${testLoopPassed})。PR は pr フェーズで作成してください。今のフェーズで PR が要るなら、${NOTIFY_HUMAN}`;
}
var PUSH_FALSE_POSITIVE_HINT = "push のつもりが無いのに拒まれたとき(引用符で囲まない引数や、xargs・find -exec の後ろの語に git と push が並ぶとき、同じコマンドで alias を定義して未知のサブコマンドを呼ぶとき)は、検索の語や引数の値を引用符で囲むか、alias の定義と使用、xargs・find -exec とその前のコマンドを、別の Bash の呼び出しに分けて書き直してください";
function pushPhaseProblem(state) {
  if (state.adjust)
    return `adjust の間は push できません。adjust で入れたコミットを adjust-end の検査の前に PR へ出さないためです。adjust-end は人が行うので、push が要るなら、${NOTIFY_HUMAN}。${PUSH_FALSE_POSITIVE_HINT}`;
  const phase = state.phase;
  return ["pr", "fix-loop", "triage", "finalize"].includes(phase) && state.phases["test-loop"]?.status === "passed" ? null : `push は pr・fix-loop・triage・finalize のフェーズで、test-loop の合格の後にだけ実行できます(現在: ${phase})。今のフェーズで push が要るなら、${NOTIFY_HUMAN}。${PUSH_FALSE_POSITIVE_HINT}`;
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
var ARCHITECTURE_PATH = "ARCHITECTURE.md";
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function realpathOrSelf(dir) {
  try {
    return fs.realpathSync(dir);
  } catch {
    return dir;
  }
}
function pathKey() {
  return Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
}
function withPath(value) {
  return { ...process.env, [pathKey()]: value };
}
function gitToplevel(cwd) {
  return gitRevParse(cwd, ["--show-toplevel"]);
}
function gitMainToplevel(cwd) {
  const out = gitRevParse(cwd, ["--git-common-dir"]);
  const common = out ? path.resolve(cwd, out) : null;
  return common && path.basename(common) === ".git" ? path.dirname(common) : null;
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
function resolveDocPaths(startDir) {
  const docRoot = findRepoRoot(startDir);
  const architecture = path.join(docRoot, ARCHITECTURE_PATH);
  try {
    fs.lstatSync(architecture);
  } catch {
    return { docRoot, architecture: null, warnings: [] };
  }
  try {
    const real = fs.realpathSync(architecture);
    if (isUnder(real, docRoot) && fs.statSync(real).isFile())
      return { docRoot, architecture, warnings: [] };
  } catch {}
  return {
    docRoot,
    architecture: null,
    warnings: [
      `${ARCHITECTURE_PATH} の実体が、リポジトリの外にあるか通常のファイルでないため、読みません。`
    ]
  };
}
function readConfigObject(codielRoot) {
  const file = path.join(codielRoot, ".codiel", "config.json");
  if (!fs.existsSync(file))
    return {};
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} を JSON として読めません`);
  }
  if (!isPlainObject(cfg))
    throw new Error(`${file} は JSON のオブジェクトにしてください`);
  return cfg;
}
function isDomains(value) {
  if (!isPlainObject(value))
    return false;
  const globs = Object.values(value);
  return globs.length > 0 && globs.every((g) => Array.isArray(g) && g.length > 0 && g.every((item) => typeof item === "string"));
}
function readDomainsResult(startDir) {
  let domains;
  try {
    domains = readConfigObject(findProjectRoot(path.resolve(startDir))).domains;
  } catch {
    return { domains: null, unreadable: "read_error" };
  }
  if (domains === undefined)
    return { domains: null, unreadable: "domains_missing" };
  return isDomains(domains) ? { domains, unreadable: null } : { domains: null, unreadable: "invalid_shape" };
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
export {
  ARCHITECTURE_PATH,
  NOTIFY_HUMAN,
  STATE_JSON_PATH_RE,
  emit,
  findMainRoot,
  findProjectRoot,
  findRepoRoot,
  ghPostPhaseProblem,
  gitMainToplevel,
  gitToplevel,
  hasDanglingLink,
  isUnder,
  pass,
  pushPhaseProblem,
  readConfigObject,
  readDomainsResult,
  readStdin,
  resolveDocPaths,
  resolvePhysicalPath,
  subForPath,
  windowsCanonicalPath
};
