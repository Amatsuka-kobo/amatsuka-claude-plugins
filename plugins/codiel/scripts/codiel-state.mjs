#!/usr/bin/env node

// src/codiel-state.ts
import fs3 from "node:fs";
import path3 from "node:path";

// src/git.ts
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
function realpathOrResolve(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}
function gitCommonDir(dir) {
  try {
    const out = execFileSync("git", ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out ? realpathOrResolve(out) : null;
  } catch {
    return null;
  }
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
    execFileSync("git", ["-C", dir, "show-ref", "--verify", "--quiet", `refs/heads/${name}`], { stdio: "ignore" });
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
    execFileSync("git", ["-C", dir, "merge-base", "--is-ancestor", ancestor, descendant], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
function ownCommitsSince(dir, from, exclude) {
  try {
    return execFileSync("git", ["-C", dir, "rev-list", "--no-merges", `${from}..HEAD`, "--not", exclude], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split(`
`).filter(Boolean);
  } catch {
    return null;
  }
}
function rawDiff(dir, from, to) {
  try {
    return execFileSync("git", [
      "-C",
      dir,
      "diff",
      "--raw",
      "--no-abbrev",
      "--no-renames",
      "--ignore-submodules=none",
      "-z",
      from,
      to
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}
function mergesSince(dir, from, branchHead) {
  try {
    return execFileSync("git", [
      "-C",
      dir,
      "rev-list",
      "--merges",
      "--parents",
      `${from}..HEAD`,
      "--not",
      branchHead
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split(`
`).filter(Boolean).map((line) => {
      const [commit, ...parents] = line.split(" ");
      return { commit, parents };
    });
  } catch {
    return null;
  }
}
function gitBranchHead(dir, branch) {
  try {
    return execFileSync("git", [
      "-C",
      dir,
      "rev-parse",
      "--verify",
      "-q",
      `refs/heads/${branch}^{commit}`
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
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
function gitPrefix(dir) {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--show-prefix"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).replace(/\r?\n$/, "");
  } catch {
    return null;
  }
}
function gitDirtyPaths(dir) {
  try {
    const out = execFileSync("git", ["-C", dir, "status", "--porcelain=v1", "-z", "--untracked-files=all"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const paths = [];
    const parts = out.split("\x00");
    for (let i = 0;i < parts.length; i++) {
      const entry = parts[i];
      if (entry.length < 4)
        continue;
      paths.push(entry.slice(3));
      if (/^[RC]/.test(entry) && i + 1 < parts.length)
        paths.push(parts[++i]);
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
    for (const entry of out.split("\x00")) {
      if (entry.length < 4)
        continue;
      const rel = entry.slice(3);
      const abs = path.join(top, rel);
      const fromDir = path.relative(realpathOrResolve(dir), path.join(realpathOrResolve(top), rel));
      const relDir = fromDir === ".." || fromDir.startsWith(`..${path.sep}`) ? null : fromDir.split(path.sep).join("/");
      if (skip(rel, relDir))
        continue;
      const xy = entry.slice(0, 2);
      hash.update(`${xy} ${rel}\x00`);
      try {
        const stat = fs.lstatSync(abs);
        hash.update(stat.isSymbolicLink() ? `link:${fs.readlinkSync(abs)}` : stat.isFile() ? createHash("sha256").update(fs.readFileSync(abs)).digest("hex") : "other");
      } catch {
        hash.update("absent");
      }
      if (xy[0] !== " " && xy[0] !== "?")
        hash.update(`\x00index:${execFileSync("git", ["-C", top, "ls-files", "-s", "-z", "--", rel], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })}`);
      hash.update("\x00");
    }
    return hash.digest("hex");
  } catch {
    return null;
  }
}
function changedPathsSince(dir, base) {
  try {
    return execFileSync("git", ["-C", dir, "diff", "--name-only", "--no-renames", "-z", base, "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\x00").filter(Boolean);
  } catch {
    return null;
  }
}

// src/hooks/lib.ts
import { spawnSync } from "node:child_process";
import fs2 from "node:fs";
import path2 from "node:path";
var DOC_CONFIG_FILENAME = "metatron.config.json";
var DOC_CONFIG_SUPPORTED_VERSION = 1;
var ARCHITECTURE_PATH = "ARCHITECTURE.md";
var DOCUMENT_NAMES = [
  ARCHITECTURE_PATH,
  "CLAUDE.md",
  "AGENTS.md"
];
var LEGACY_ARCHITECTURE_PATH = "docs/ARCHITECTURE.md";
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function realpathOrSelf(dir) {
  try {
    return fs2.realpathSync(dir);
  } catch {
    return dir;
  }
}
function readTextInside(configPath, docRoot) {
  let real;
  try {
    real = fs2.realpathSync(configPath);
    const relative = path2.relative(fs2.realpathSync(docRoot), real);
    if (relative === "" || relative === ".." || relative.startsWith(`..${path2.sep}`) || path2.isAbsolute(relative)) {
      return null;
    }
    if (!fs2.statSync(real).isFile())
      return null;
  } catch {
    return null;
  }
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs2.constants;
  let fd;
  try {
    fd = fs2.openSync(real, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0));
  } catch (error) {
    if (error.code === "ELOOP")
      return null;
    throw error;
  }
  try {
    const opened = fs2.fstatSync(fd, { bigint: true });
    if (!opened.isFile() || !isOpenedAt(real, fd, opened))
      return null;
    return fs2.readFileSync(fd, "utf8");
  } finally {
    fs2.closeSync(fd);
  }
}
function isOpenedAt(real, fd, opened) {
  try {
    const now = fs2.statSync(real, { bigint: true });
    return now.dev === opened.dev && now.ino === opened.ino && fs2.realpathSync(real) === real && (process.platform !== "linux" || fs2.readlinkSync(`/proc/self/fd/${fd}`) === real);
  } catch {
    return false;
  }
}
var LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/;
function targetInsideDocRoot(target, docRoot) {
  const resolve = (p) => {
    const absolute = path2.resolve(p);
    let resolved = path2.parse(absolute).root;
    const pending = absolute.slice(resolved.length).split(LINK_SEPARATOR).reverse();
    let missing = false;
    let links = 0;
    while (pending.length > 0) {
      const segment = pending.pop();
      if (segment === "" || segment === ".")
        continue;
      if (segment === "..") {
        if (missing)
          throw new Error("ENOENT");
        resolved = path2.dirname(resolved);
        continue;
      }
      const next = path2.join(resolved, segment);
      if (missing) {
        resolved = next;
        continue;
      }
      let stat;
      try {
        stat = fs2.lstatSync(next);
      } catch {
        missing = true;
        resolved = next;
        continue;
      }
      if (!stat.isSymbolicLink()) {
        resolved = next;
        continue;
      }
      links++;
      if (links > 40)
        throw new Error("ELOOP");
      const link = fs2.readlinkSync(next);
      const linkRoot = path2.parse(link).root;
      if (linkRoot !== "")
        resolved = path2.resolve(linkRoot);
      const parts = link.slice(linkRoot.length).split(LINK_SEPARATOR);
      for (let k = parts.length - 1;k >= 0; k--)
        pending.push(parts[k]);
    }
    return resolved;
  };
  try {
    const relative = path2.relative(fs2.realpathSync(docRoot), resolve(target));
    return relative === "" || relative !== ".." && !relative.startsWith(`..${path2.sep}`) && !path2.isAbsolute(relative);
  } catch {
    return false;
  }
}
function existsSafe(target) {
  try {
    return fs2.existsSync(target);
  } catch {
    return false;
  }
}
function hasDocConfig(dir) {
  return existsSafe(path2.join(dir, DOC_CONFIG_FILENAME));
}
function existsGit(dir) {
  return existsSafe(path2.join(dir, ".git"));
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
function gitRevParse(cwd, args) {
  const gitPath = (process.env[pathKey()] ?? "").split(path2.delimiter).filter((e) => path2.isAbsolute(e)).join(path2.delimiter);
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
    return path2.resolve(cwd, out);
  } catch {
    return null;
  }
}
function findDocRoot(startDir) {
  const start = realpathOrSelf(path2.resolve(startDir ?? process.cwd()));
  if (hasDocConfig(start))
    return start;
  const top = gitToplevel(start);
  let dir = start;
  while (true) {
    if (hasDocConfig(dir))
      return dir;
    if (top ? dir === top : existsGit(dir))
      break;
    const parent = path2.dirname(dir);
    if (parent === dir)
      break;
    dir = parent;
  }
  if (top)
    return top;
  return start;
}
function normalizeSeparators(value) {
  return value.replace(/\\/g, "/");
}
function looksAbsolute(value) {
  return path2.isAbsolute(value) || /^[A-Za-z]:\//.test(value) || value.startsWith("//");
}
function resolveConfiguredPath(docRoot, raw, label, warnings) {
  if (typeof raw !== "string" || raw.trim() === "") {
    warnings.push(`${label} が空でない文字列でないため、この要素を無視します。`);
    return null;
  }
  const value = normalizeSeparators(raw);
  if (looksAbsolute(value)) {
    warnings.push(`${label} が絶対パス(${raw})のため、この要素を無視します。`);
    return null;
  }
  const absolute = path2.resolve(docRoot, value);
  const relative = path2.relative(docRoot, absolute);
  const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path2.sep}`) || path2.isAbsolute(relative);
  if (escapes) {
    warnings.push(`${label} がルート外(${raw})を指すため、この要素を無視します。`);
    return null;
  }
  return absolute;
}
function resolveFolderArchitectures(docRoot, raw, warnings) {
  if (raw === undefined)
    return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const root = path2.resolve(docRoot, ARCHITECTURE_PATH);
  const result = [];
  items.forEach((item, index) => {
    const label = Array.isArray(raw) ? `paths.architecture[${index}]` : "paths.architecture";
    const absolute = resolveConfiguredPath(docRoot, item, label, warnings);
    if (absolute === null)
      return;
    if (path2.basename(absolute) !== ARCHITECTURE_PATH) {
      warnings.push(`${label} のファイル名が ${ARCHITECTURE_PATH} でない(${String(item)})ため、この要素を無視します。`);
      return;
    }
    if (absolute === root || result.includes(absolute))
      return;
    result.push(absolute);
  });
  return result;
}
function isFileSafe(target) {
  try {
    return fs2.statSync(target).isFile();
  } catch {
    return false;
  }
}
function sameFile(a, b) {
  try {
    return fs2.realpathSync(a) === fs2.realpathSync(b);
  } catch {
    return false;
  }
}
function renamedFolders(docRoot, raw) {
  if (raw === undefined)
    return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const result = [];
  for (const item of items) {
    const absolute = resolveConfiguredPath(docRoot, item, "", []);
    if (absolute === null)
      continue;
    const name = path2.basename(absolute);
    if (name === ARCHITECTURE_PATH)
      continue;
    if (["claude.md", "agents.md", "claude.local.md"].includes(name.toLowerCase()))
      continue;
    if (!result.includes(absolute))
      result.push(absolute);
  }
  return result;
}
function migrationWarning(docRoot, folders, warnings, renamed = []) {
  const root = path2.resolve(docRoot, ARCHITECTURE_PATH);
  const legacy = path2.resolve(docRoot, LEGACY_ARCHITECTURE_PATH);
  const candidates = [];
  if (isFileSafe(legacy) && !folders.includes(legacy) && ![root, ...folders].some((p) => isFileSafe(p) && sameFile(legacy, p))) {
    candidates.push(legacy);
  }
  if (!isFileSafe(root)) {
    for (const folder of [...folders, ...renamed]) {
      if (isFileSafe(folder) && !candidates.includes(folder))
        candidates.push(folder);
    }
  }
  if (candidates.length === 0)
    return;
  const names = candidates.map((p) => path2.relative(docRoot, p).split(path2.sep).join("/")).join("・");
  warnings.push(`ARCHITECTURE の正本は ${ARCHITECTURE_PATH} です。${names} を /metatron:update で ${ARCHITECTURE_PATH} へ移してください。`);
}
function fallbackDocRoot(startDir) {
  try {
    return path2.resolve(startDir ?? process.cwd());
  } catch {
    return startDir ?? ".";
  }
}
function resolveDocument(raw, warnings) {
  if (raw === undefined)
    return ARCHITECTURE_PATH;
  if (typeof raw === "string" && DOCUMENT_NAMES.includes(raw))
    return raw;
  warnings.push(`document の値(${JSON.stringify(raw)})は ${DOCUMENT_NAMES.join("・")} のどれでもないため、${ARCHITECTURE_PATH} を使います。`);
  return ARCHITECTURE_PATH;
}
function loadPathsConfig(startDir) {
  const warnings = [];
  let docRoot;
  try {
    docRoot = findDocRoot(startDir);
  } catch {
    docRoot = fallbackDocRoot(startDir);
  }
  const configPath = path2.join(docRoot, DOC_CONFIG_FILENAME);
  let parsed;
  let parseOk = false;
  try {
    let isLink = false;
    try {
      isLink = fs2.lstatSync(configPath).isSymbolicLink();
    } catch {}
    const outside = isLink && !targetInsideDocRoot(configPath, docRoot);
    if (outside || existsSafe(configPath)) {
      const text = outside ? null : readTextInside(configPath, docRoot);
      if (text === null) {
        warnings.push("設定ファイルの実体が、そのフォルダの外にあるか通常のファイルでないため、読まずに既定値を使用します。");
      } else {
        parsed = JSON.parse(text);
        parseOk = true;
      }
    }
  } catch {
    warnings.push("設定を読めなかったため既定値を使用します。");
  }
  let source;
  if (parseOk) {
    if (isPlainObject(parsed)) {
      source = parsed;
    } else {
      warnings.push("設定のトップレベルがオブジェクトでないため既定値を使用します。");
    }
  }
  if (source !== undefined) {
    const version = source.version;
    if (version !== undefined && version !== DOC_CONFIG_SUPPORTED_VERSION) {
      warnings.push(`設定の version(${JSON.stringify(version)})が未知のため、全項目に既定値を使用します。`);
      source = undefined;
    }
  }
  const pathsRaw = source?.paths;
  const paths = isPlainObject(pathsRaw) ? pathsRaw : undefined;
  if (pathsRaw !== undefined && paths === undefined) {
    warnings.push("paths がオブジェクトでないため、文書パスに既定値を使用します。");
  }
  const injection = source?.injection;
  if (isPlainObject(injection) && injection.excludeAgentTypes !== undefined) {
    const raw = injection.excludeAgentTypes;
    if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string" || v.trim() === "")) {
      warnings.push("injection.excludeAgentTypes が空でない文字列の配列でないため、無視します。");
    }
  }
  const document = resolveDocument(source?.document, warnings);
  return { docRoot, document, paths, warnings };
}
function resolveDocPaths(startDir) {
  const { docRoot, document, paths, warnings } = loadPathsConfig(startDir);
  const architecture = path2.resolve(docRoot, document);
  if (document !== ARCHITECTURE_PATH) {
    const raw = paths?.architecture;
    const empty = raw === undefined || raw === "" || Array.isArray(raw) && raw.length === 0;
    if (!empty)
      warnings.push(`document が ${document} のため、paths.architecture を無視します。`);
    return { docRoot, architecture, warnings };
  }
  const folders = resolveFolderArchitectures(docRoot, paths?.architecture, warnings);
  migrationWarning(docRoot, folders, warnings, renamedFolders(docRoot, paths?.architecture));
  return { docRoot, architecture, warnings };
}
var DOMAINS_MARKER = "metatron:domains";
var FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
var FENCE_CLOSE_RE = /^ {0,3}(`+|~+)[ \t]*$/;
function isDomainsInfo(info) {
  const tokens = info.trim().split(/[ \t]+/).filter(Boolean);
  return tokens.length === 2 && tokens[0] === "json" && tokens[1] === DOMAINS_MARKER;
}
function findDomainsBlocks(text) {
  const lines = text.split(`
`).map((line) => line.replace(/\r$/, ""));
  const blocks = [];
  const warnings = [];
  let fence = null;
  let isTarget = false;
  let openIndex = -1;
  for (let i = 0;i < lines.length; i++) {
    const t = lines[i];
    if (fence) {
      const m = FENCE_CLOSE_RE.exec(t);
      if (m && m[1][0] === fence.char && m[1].length >= fence.count) {
        if (isTarget)
          blocks.push({
            content: lines.slice(openIndex + 1, i).join(`
`),
            closed: true
          });
        fence = null;
        isTarget = false;
      }
      continue;
    }
    const open = FENCE_OPEN_RE.exec(t);
    if (open) {
      fence = { char: open[1][0], count: open[1].length };
      isTarget = isDomainsInfo(open[2]);
      openIndex = i;
    }
  }
  if (fence && isTarget)
    blocks.push({
      content: lines.slice(openIndex + 1).join(`
`),
      closed: false
    });
  if (blocks.length > 1)
    warnings.push(`\`${DOMAINS_MARKER}\` ブロックが ${blocks.length} 個あります。最初のものだけを使用します。`);
  if (blocks.length > 0 && !blocks[0].closed)
    warnings.push(`\`${DOMAINS_MARKER}\` ブロックが閉じていません。ファイル終端までを内容として扱いました。`);
  else if (fence !== null)
    warnings.push(`\`${DOMAINS_MARKER}\` の走査中に閉じていないコードフェンスを検出しました。マーカーがフェンス内に取り込まれていないか確認してください。`);
  return { block: blocks[0] ?? null, warnings };
}
function validateDomainsValue(value) {
  if (!isPlainObject(value))
    return null;
  const entries = Object.entries(value);
  if (entries.length === 0)
    return null;
  for (const [, globs] of entries) {
    if (!Array.isArray(globs) || globs.length === 0)
      return null;
    if (globs.some((g) => typeof g !== "string"))
      return null;
  }
  return value;
}
function outsideWarning(architecture) {
  return `${path2.basename(architecture)} の実体が、metatron.config.json のあるフォルダの外にあるか通常のファイルでないため、ドメインマップを読みませんでした。`;
}
function readDomainsResult(startDir) {
  try {
    const { docRoot, architecture } = resolveDocPaths(startDir);
    if (!targetInsideDocRoot(architecture, docRoot))
      return {
        domains: null,
        warnings: [outsideWarning(architecture)],
        unreadable: "outside_root"
      };
    if (!fs2.existsSync(architecture))
      return {
        domains: null,
        warnings: [],
        unreadable: "architecture_missing"
      };
    const text = readTextInside(architecture, docRoot);
    if (text === null)
      return {
        domains: null,
        warnings: [outsideWarning(architecture)],
        unreadable: "outside_root"
      };
    const { block, warnings } = findDomainsBlocks(text);
    if (block === null)
      return { domains: null, warnings, unreadable: "block_missing" };
    let parsed;
    try {
      parsed = JSON.parse(block.content);
    } catch {
      return { domains: null, warnings, unreadable: "invalid_json" };
    }
    const domains = validateDomainsValue(parsed);
    return {
      domains,
      warnings,
      unreadable: domains === null ? "invalid_shape" : null
    };
  } catch {
    return { domains: null, warnings: [], unreadable: "read_error" };
  }
}
function findProjectRoot(startDir) {
  let dir = startDir;
  while (true) {
    if (fs2.existsSync(path2.join(dir, ".codiel")))
      return dir;
    const parent = path2.dirname(dir);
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
var MODE_SKIPPED = {
  standard: ["workflow"],
  workflow: ["design", "test-spec", "dev-plan", "test-code", "implement"],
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
var isModeSkipped = (st, name) => (MODE_SKIPPED[modeOf(st)] ?? []).includes(name) && st.phases[name]?.verdict === "SKIPPED";
var TERMINAL = new Set([
  "stopped",
  "awaiting_outcome",
  "completed",
  "rejected"
]);
var SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
var SLUG_MAX = 40;
var V1_RUN_RE = /^issue-\d+$/;
var INTENT_PATH_RE = /^docs\/intents\/[^/]+\.md$/;
var REMOVED_FLAGS = [
  "human-approved",
  "jev-approved",
  "evaluation-id",
  "verdict"
];
var BOOL_FLAGS = ["active", "intent-only", "final", "abandon-waits", "merged"];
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
var SUB_RESET_FROM = ["design", "implement", "fix-loop"];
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
var TICKET_PROJECT_FORMS = {
  github: {
    re: /^(?:\w[\w-]*\.ghe\.com\/)?\w[\w.-]*\/[\w.][\w.-]*$/,
    form: "owner/repo(*.ghe.com は <ホスト>/owner/repo)"
  },
  gitlab: { re: /^\w[\w.-]*(?:\/[\w.][\w.-]*)+$/, form: "group/project" },
  backlog: { re: /^[A-Z][A-Z0-9_]*$/, form: "プロジェクトキー(PROJ など)" }
};
var STATE_TICKETS = TICKET_SERVICES.filter((s) => s !== "auto");
var STATE_VCS = VCS_SERVICES.filter((s) => s !== "auto");
var HOST_SERVICES = ["gitlab", "backlog"];
var fail = (msg, code = 1) => {
  process.stderr.write(`${msg}
`);
  process.exit(code);
};
var ok = (obj) => {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}
`);
  return;
};
function readState(p) {
  const st = JSON.parse(fs3.readFileSync(p, "utf8"));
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
function writeState(p, state) {
  state.updatedAt = new Date().toISOString();
  const tmp = `${p}.tmp`;
  fs3.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}
`);
  fs3.renameSync(tmp, p);
}
function ownRun(root, st) {
  if (st.mode !== "sub")
    st.worktreeRoot = fs3.realpathSync(root);
}
function runDir(root, slug) {
  return path3.join(root, ".codiel", "runs", slug);
}
function runStatePath(root, slug) {
  return path3.join(runDir(root, slug), "state.json");
}
function hasLegacyTries(root, slug) {
  const dir = runDir(root, slug);
  if (!fs3.existsSync(dir))
    return false;
  return fs3.readdirSync(dir).some((d) => /^try-\d+$/.test(d));
}
function legacyRun(root, slug) {
  const dir = runDir(root, slug);
  if (!fs3.existsSync(dir))
    return null;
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
  if (fs3.existsSync(p))
    return { statePath: p, state: readState(p) };
  return legacyRun(root, slug);
}
function allRuns(root, broken = []) {
  const runsRoot = path3.join(root, ".codiel", "runs");
  if (!fs3.existsSync(runsRoot))
    return [];
  const found = [];
  for (const d of fs3.readdirSync(runsRoot, { withFileTypes: true })) {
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
    const direct = fs3.existsSync(path3.join(runsRoot, d.name, "state.json"));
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
    const [x, y] = [a, b].map((p) => fs3.statSync(p, { bigint: true }));
    return x.dev === y.dev && x.ino === y.ino;
  };
  const runsOf = (dir) => path3.join(dir, ".codiel", "runs");
  try {
    return !same(path3.join(state.worktreeRoot, ".codiel"), path3.join(root, ".codiel")) && same(runsOf(state.worktreeRoot), runsOf(root));
  } catch {
    return false;
  }
}
function stoppedAdjustRuns(root, hereOnly = false) {
  const broken = [];
  const runs = allRuns(root, broken).flatMap((r) => !r.legacy && r.state.status === "stopped" && r.state.adjustBaseHead && !(hereOnly && isForeignRun(root, r.state)) ? [{ runId: r.state.runId }] : []);
  return [...runs, ...broken.map((runId) => ({ runId }))];
}
var STOPPED_ADJUST_GUIDE = "自分で codiel-state reopen を呼ばずに、人へ伝えてください。解除するには、人がその run の intent のパスで /codiel:run を実行して再開し(戻り先は人が決める)、adjust-end で adjust を終えます。adjust の途中で stop すると、また同じ拒否に戻ります。その run を再開せずに捨てるときは、codiel-state reopen --slug <slug> --to <adjust 以外のフェーズ> の後に stop で止めます(adjustBaseHead が消える)。止めた adjust の run が2つ以上あるときは、1つずつこのどちらかで片付けます。state.json を読めない run も、止めた adjust の run かを確かめられないので数えます。その run の state を人が直すか、run のディレクトリを人が片付けるまで拒みます";
function stoppedAdjustProblem(root, slug, verb) {
  const stopped = stoppedAdjustRuns(root).filter((r) => r.runId !== slug);
  if (stopped.length > 0)
    fail(`adjust の途中で止めた run があります: ${stopped.map((r) => r.runId).join(", ")}。この run があるうちは push と PR の作成が止まるので、この run を${verb}できません。${STOPPED_ADJUST_GUIDE}`);
}
function legacyMessage(slug, st) {
  return `codiel: .codiel/runs/${slug} は 1.2 以前の codiel で始めた run(status: ${st.status})であり、1.3 では続けられない。` + `1.2 のうちに終えるか、\`codiel-state stop --slug ${slug} --reason migrate\` で止めてから、intent のファイル名と frontmatter の run を新しい slug に付け直して \`/codiel:run\` で始める。`;
}
function readCodielConfig(codielRoot) {
  const dirs = readCodielDirs(codielRoot);
  const obj = readConfigObject(codielRoot);
  const ticket = configService(obj, "ticket", TICKET_SERVICES);
  return {
    ...dirs,
    ticket,
    vcs: configService(obj, "vcs", VCS_SERVICES),
    ticketProject: configTicketProject(obj, ticket),
    hosts: configHosts(obj)
  };
}
function readCodielDirs(codielRoot) {
  const { testsDir, runsDir } = readConfigDirs(codielRoot, false);
  return { testsDir, runsDir };
}
function readConfigObject(codielRoot) {
  const file = path3.join(codielRoot, ".codiel", "config.json");
  if (!fs3.existsSync(file))
    return {};
  let cfg;
  try {
    cfg = JSON.parse(fs3.readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} を JSON として読めません`);
  }
  if (typeof cfg !== "object" || cfg === null || Array.isArray(cfg))
    throw new Error(`${file} は JSON のオブジェクトにしてください`);
  return cfg;
}
function configService(cfg, key, allowed) {
  if (!(key in cfg))
    return "auto";
  const hit = allowed.find((s) => s === cfg[key]);
  if (hit === undefined)
    throw new Error(`${key} には ${allowed.join("・")} のどれかを書いてください`);
  return hit;
}
function configTicketProject(cfg, ticket) {
  const v = cfg.ticketProject ?? null;
  if (v === null)
    return null;
  if (ticket === "auto" || ticket === "none")
    throw new Error("ticketProject は、ticket に github・gitlab・backlog のどれかを書いたときだけ書けます");
  const { re, form } = TICKET_PROJECT_FORMS[ticket];
  if (typeof v !== "string" || !re.test(v) || v.split("/").some((s) => /^\.+$/.test(s)))
    throw new Error(`ticket が ${ticket} のとき、ticketProject には ${form} の形で書いてください`);
  return v;
}
function configHosts(cfg) {
  if (!("hosts" in cfg))
    return {};
  const raw = cfg.hosts;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error("hosts は JSON のオブジェクトにしてください");
  const hosts = {};
  for (const [key, v] of Object.entries(raw)) {
    const service = HOST_SERVICES.find((s) => s === key);
    if (service === undefined)
      throw new Error(`hosts のキーには ${HOST_SERVICES.join("・")} のどれかを書いてください`);
    const url = typeof v === "string" && URL.canParse(v) ? new URL(v) : null;
    if (url === null || !["http:", "https:"].includes(url.protocol) || v.toLowerCase().replace(/\/$/, "") !== url.origin)
      throw new Error(`hosts.${service} には、https://<ホスト> の形の URL を書いてください。パス・認証情報・既定のポートは付けず、日本語のドメインは xn-- の形で書きます(http も使えます)`);
    hosts[service] = url.origin;
  }
  return hosts;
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
  if (path3.posix.isAbsolute(v) || path3.win32.isAbsolute(v))
    throw new Error(`${key} には repoRoot 相対のパスを書いてください: ${v}`);
  if (v.split(/[/\\]/).includes(".."))
    throw new Error(`${key} に .. のセグメントは使えません: ${v}`);
  return normalizeRel(v);
}
var CODIEL_IGNORED = [".codiel/runs", ".codiel/reports"];
function gitignoreLines(testsDir) {
  const base = normalizeRel(testsDir);
  const prefix = base === "." ? "" : `${base}/`;
  const reports = `${prefix}e2e/**/reports/[0-9]*-*`;
  return [
    ...CODIEL_IGNORED,
    `${reports}/**`,
    `!${reports}/results.json`,
    `!${reports}/summary.md`,
    `!${reports}/failure.md`
  ];
}
function missingGitignoreLines(codielRoot, required) {
  const file = path3.join(codielRoot, ".gitignore");
  const present = new Set(fs3.existsSync(file) ? fs3.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#")) : []);
  const isLink = (rel) => fs3.lstatSync(path3.join(codielRoot, rel), { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  return required.filter((l) => !present.has(l) && !(CODIEL_IGNORED.includes(l) && present.has(`${l}/`) && !isLink(l)));
}
function parseArgs(argv) {
  const pos = [];
  const flags = {};
  const bools = new Set;
  for (let i = 0;i < argv.length; i++) {
    const name = argv[i].slice(2);
    if (argv[i].startsWith("--") && REMOVED_FLAGS.includes(name))
      fail(`--${name} は 1.4 で無くなりました(Raguel ゲートの廃止)`);
    if (argv[i] === "--integration")
      fail("--integration は 1.4 で --ticket と --vcs に分かれました");
    if (!argv[i].startsWith("--"))
      pos.push(argv[i]);
    else if (BOOL_FLAGS.includes(name))
      bools.add(name);
    else {
      flags[name] = argv[i + 1];
      i++;
    }
  }
  return { pos, flags, bools };
}
function expandBraces(glob) {
  const open = glob.indexOf("{");
  if (open === -1)
    return [glob];
  const cuts = [];
  let depth = 0;
  for (let i = open;i < glob.length; i++) {
    const c = glob[i];
    if (c === "{")
      depth++;
    else if (c === "," && depth === 1)
      cuts.push(i);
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
      if (x.slice(0, n).every((s, i) => s === y[i]))
        return true;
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
        throw new Error(`ステップ ${id} の前提ステップ ${d} は登録されていません`);
      if (steps[d].final && !steps[id].final)
        throw new Error(`ステップ ${id} は最終ステップ ${d} を前提にできません(最終ステップは全グループの後に実行する)`);
    }
  const placed = new Set;
  const readyOf = (rest) => {
    const ready = rest.filter((id) => steps[id].deps.every((d) => placed.has(d)));
    if (ready.length === 0)
      throw new Error(`循環依存があります: ${rest.join(", ")}`);
    return ready;
  };
  const groups = [];
  let rest = ids.filter((id) => !steps[id].final);
  while (rest.length > 0) {
    const ready = readyOf(rest);
    const group = touchesLockfile(steps[ready[0]].files) ? { steps: [ready[0]], mode: "serial" } : { steps: [], mode: "parallel" };
    if (group.mode === "parallel")
      for (const id of ready) {
        if (group.steps.length === PARALLEL_MAX)
          break;
        const { files } = steps[id];
        if (touchesLockfile(files))
          continue;
        const clash = group.steps.some((m) => steps[m].files.some((a) => files.some((b) => globsOverlap(a, b))));
        if (!clash)
          group.steps.push(id);
      }
    for (const id of group.steps)
      placed.add(id);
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
  if (v === undefined)
    fail(`--${name} が必要です`);
  if (!values.includes(v))
    fail(`不正な --${name}: ${v}。許される値は ${values.join(", ")} です`);
  return v;
}
function hasPullRequests(st) {
  return st.vcs !== "none" && st.vcs !== "artifacts";
}
function servicesOf(flags) {
  return {
    ticket: oneOf(flags, "ticket", STATE_TICKETS),
    vcs: oneOf(flags, "vcs", STATE_VCS)
  };
}
function issueOf(flags, ticket) {
  if (!("issue" in flags))
    return null;
  const v = flags.issue ?? "";
  if (ticket === "backlog") {
    if (!/^[A-Z][A-Z0-9_]*-[1-9]\d*$/.test(v))
      fail(`不正な --issue: ${v}。Backlog の課題キー(PROJ-123 の形)を渡してください`);
    return v;
  }
  if (!/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(Number(v)))
    fail(`不正な --issue: ${v}。ticket が ${ticket} の run では番号を渡してください`);
  return Number(v);
}
function ticketTarget(root, ticket) {
  let cfg;
  try {
    cfg = readCodielConfig(findMainRoot(root));
  } catch (e) {
    return fail(e.message);
  }
  const own = cfg.ticket === ticket;
  return {
    ticketProject: own ? cfg.ticketProject : null,
    ticketHost: own && (ticket === "gitlab" || ticket === "backlog") ? cfg.hosts[ticket] ?? null : null
  };
}
function issueFits(issue, from, to) {
  if (issue === null || from === to || to === "none")
    return true;
  return from === "none" && typeof issue === "string" === (to === "backlog");
}
function imageUpload(flags, services) {
  const v = oneOf(flags, "image-upload", [
    "gh-attach",
    "browser",
    "gh-attach,browser",
    "none"
  ]);
  const github = services.ticket === "github" || services.vcs === "github";
  return {
    ghAttach: github && v.includes("gh-attach"),
    browser: github && v.includes("browser")
  };
}
function jsonList(flags, name, required) {
  const raw = flags[name];
  if (raw === undefined) {
    if (required)
      fail(`--${name} が必要です`);
    return [];
  }
  let v = null;
  try {
    v = JSON.parse(raw);
  } catch {
    fail(`--${name} は JSON の配列で渡してください: ${raw}`);
  }
  if (!Array.isArray(v) || !v.every((s) => typeof s === "string" && s !== ""))
    fail(`--${name} は空でない文字列の JSON 配列で渡してください: ${raw}`);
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
      verdict: null,
      note: null
    };
  for (const ph of MODE_SKIPPED[mode])
    Object.assign(phases[ph], {
      status: "passed",
      verdict: "SKIPPED",
      note: `mode: ${mode}`
    });
  const now = new Date().toISOString();
  return {
    version: 2,
    runId: slug,
    ...fields,
    mode,
    status: "active",
    phase: null,
    phases,
    pr: { url: null },
    stopReason: null,
    incidents: [],
    createdAt: now,
    updatedAt: now
  };
}
function workflowStartProblem(root, st, passedHead, head) {
  if (!isAncestor(root, passedHead, head))
    return `直前のゲートを通した HEAD(${passedHead})が、今の HEAD(${head})の祖先ではありません`;
  let runsDir;
  try {
    runsDir = readCodielDirs(findMainRoot(root)).runsDir;
  } catch (e) {
    return `.codiel/config.json を読めません: ${e.message}`;
  }
  const allowed = new Set([
    path3.posix.join(runsDir, st.runId, "agenda.md"),
    path3.posix.join(runsDir, st.runId, "discussion.md"),
    st.intent,
    ...(st.subs ?? []).map((sub) => sub.intent)
  ]);
  const changed = changedPathsSince(root, passedHead);
  if (!changed)
    return `直前のゲートの後の変更を読めません(git diff ${passedHead} HEAD が失敗した)`;
  const extra = changed.filter((p) => !allowed.has(p));
  return extra.length === 0 ? null : `直前のゲートの後に、discuss の文書と intent 文書のほかのファイルのコミットがある(${passedHead}..${head}: ${extra.join(", ")})`;
}
function docPhasePaths(root, st) {
  let cfg;
  try {
    const main = findMainRoot(root);
    cfg = readConfigDirs(main, true);
  } catch (e) {
    return `.codiel/config.json を読めません: ${e.message}`;
  }
  const dirs = [cfg.runsDir, cfg.testsDir, cfg.basicDesignDir].map((d) => normalizeRel(d));
  const files = new Set([st.intent, ...(st.subs ?? []).map((s) => s.intent)]);
  return (p) => files.has(p) || dirs.some((d) => d === "." || p.startsWith(`${d}/`)) || /^docs\/intents\/(domains|design)\//.test(p);
}
function continuityProblem(root, st, phase, head) {
  const stageIdx = STAGES.findIndex((s) => s.includes(phase));
  for (let i = stageIdx - 1;i >= 0; i--) {
    const gated = STAGES[i].filter((p) => GATED.has(p));
    if (gated.length === 0)
      continue;
    if (gated.every((p) => isModeSkipped(st, p)))
      continue;
    const found = gated.flatMap((p) => {
      const h = st.phases[p].passedHead;
      return h ? [{ phase: p, passedHead: h }] : [];
    });
    if (found.length === 0 && phase === "workflow")
      continue;
    if (found.length === 0)
      return null;
    if (phase === "workflow")
      return workflowStartProblem(root, st, st.rebaseHead ?? found[0].passedHead, head);
    const names = found.map((c) => c.phase).join("・");
    const codePhase = found.find((c) => CODE_PHASES.has(c.phase));
    if (codePhase) {
      const passedHead = st.rebaseHead ?? found[0].passedHead;
      return passedHead === head ? null : `${names} を通した後にコミットがある(${passedHead}..${head})。コミットを残すなら、run を stop してから reopen --to ${codePhase.phase} でそのフェーズをやり直してください。残さないなら、コミットを取り消してから続けてください`;
    }
    const base = found.find((c) => found.every((o) => isAncestor(root, c.passedHead, o.passedHead))) ?? found[0];
    const since = st.rebaseHead ?? base.passedHead;
    if (!isAncestor(root, since, head))
      return `${names} を通したときの HEAD(${since})が、今の HEAD(${head})の祖先ではありません`;
    const isDoc = docPhasePaths(root, st);
    if (typeof isDoc === "string")
      return isDoc;
    const changed = changedPathsSince(root, since);
    if (!changed)
      return `${names} を通した後の変更を読めません(git diff ${since} HEAD が失敗した)`;
    const extra = changed.filter((p) => !isDoc(p));
    return extra.length === 0 ? null : `${names} を通した後に、文書のフェーズの成果物のほかのファイルのコミットがある(${since}..${head}: ${extra.join(", ")})。コミットを残すなら、run を stop してから reopen --to <やり直すフェーズ> でそのフェーズをやり直してください。残さないなら、コミットを取り消してから続けてください`;
  }
  if (phase === "workflow")
    return "workflow を開始できません。HEAD を記録して通したゲートがありません(コミットの無いリポジトリで intent を通した run は、止めてから reopen --to intent で intent からやり直してください)";
  return null;
}
function loadRun(root, flags, allowLegacy = false) {
  const slug = flags.slug;
  if (!slug)
    fail("--slug が必要です");
  if (!SLUG_RE.test(slug))
    fail(`不正な --slug: ${slug}`);
  const loaded = readRun(root, slug);
  if (!loaded)
    fail(`run が存在しません: ${slug}`);
  if (loaded.legacy && !allowLegacy)
    fail(legacyMessage(slug, loaded.state));
  return loaded;
}
function newSubState(parent, entry) {
  const pst = parent.state;
  const st = newState(pst.runId, {
    issue: entry.issue,
    intent: entry.intent,
    branch: entry.branch,
    ticket: pst.ticket,
    vcs: pst.vcs,
    scale: entry.scale,
    imageUpload: pst.imageUpload,
    knowledgeTarget: pst.knowledgeTarget
  }, "sub");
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
function findSub(parent, sub) {
  if (!sub)
    return fail("--sub が必要です");
  if (!SLUG_RE.test(sub) || sub.length > SLUG_MAX)
    return fail(`不正な --sub: ${sub}`);
  if (modeOf(parent.state) !== "workflow")
    return fail(`--sub は mode が workflow の run でだけ使えます(mode: ${modeOf(parent.state)})`);
  const entry = (parent.state.subs ?? []).find((e) => e.slug === sub);
  if (!entry)
    return fail(`サブ intent が登録されていません: ${sub}`);
  return entry;
}
function isSubStateShape(st) {
  if (typeof st !== "object" || st === null || Array.isArray(st))
    return false;
  const phases = st.phases;
  if (typeof phases !== "object" || phases === null)
    return false;
  return PHASES.every((ph) => typeof phases[ph] === "object" && phases[ph] !== null);
}
function subWaitingGate(parent, entry, action) {
  let st;
  try {
    st = readSubState(parent, entry.slug);
  } catch {
    return;
  }
  if (!isSubStateShape(st))
    return;
  const waiting = PHASES.filter((ph) => st.phases[ph].status === "awaiting_human");
  if (waiting.length > 0)
    fail(`サブ intent ${entry.slug} は人の答えを待つフェーズ(${waiting.join(", ")})があるため${action}。resume --slug ${parent.state.runId} --sub ${entry.slug} で待ちを解いてから呼び直してください`);
}
function subWorktreeProblem(gitRoot) {
  let real;
  try {
    if (fs3.lstatSync(gitRoot).isSymbolicLink())
      return `サブの worktree が symlink です: ${gitRoot}`;
    real = fs3.realpathSync(gitRoot);
  } catch {
    return `サブの worktree がありません: ${gitRoot}`;
  }
  const top = gitToplevel(gitRoot);
  if (!top || fs3.realpathSync(top) !== real)
    return `サブの worktree が git の作業ツリーではありません: ${gitRoot}。git worktree add で作り直してください`;
  return null;
}
function resolveSub(root, flags, cmd) {
  const parent = loadRun(root, flags, cmd === "get");
  const entry = findSub(parent, flags.sub);
  const statePath = path3.join(subDir(parent, entry.slug), "state.json");
  const readOnly = cmd === "get";
  const resuming = cmd === "resume" && parent.state.status === "stopped";
  if (!readOnly && !resuming && TERMINAL.has(parent.state.status))
    fail(`親の run が終端状態です(${parent.state.status})。サブ intent の state は進められません`);
  const adjusting = cmd === "resume" ? null : adjustProblem(parent.state, cmd);
  if (adjusting)
    fail(adjusting);
  if (!readOnly && entry.merged)
    fail(`サブ intent ${entry.slug} はマージ済みです`);
  if (!readOnly && entry.dropped)
    fail(`サブ intent ${entry.slug} は sub-drop で外しています`);
  if (!fs3.existsSync(statePath))
    fail(`サブ intent ${entry.slug} は state を持ちません: ${statePath}`);
  let state;
  try {
    state = readSubState(parent, entry.slug);
  } catch (e) {
    return fail(`サブの state を読めません: ${statePath}(${e.message})`);
  }
  if (!isSubStateShape(state))
    fail(`サブの state を読めません: ${statePath}(フェーズが欠けています)`);
  if (readOnly || cmd === "resume")
    return {
      parent,
      entry,
      latest: { statePath, state },
      gitRoot: root
    };
  if (!entry.worktree)
    fail(`サブ intent ${entry.slug} の worktree が記録されていません。sub-update --worktree で記録してください`);
  const gitRoot = path3.join(root, entry.worktree);
  const problem = subWorktreeProblem(gitRoot);
  if (problem)
    fail(problem);
  return {
    parent,
    entry,
    latest: { statePath, state },
    gitRoot
  };
}
function subStageOf(parent, entry) {
  if (entry.dropped)
    return { stage: "dropped", awaiting: false, prUrl: null };
  let st;
  try {
    st = readSubState(parent, entry.slug);
    if (!isSubStateShape(st))
      throw new Error("phases");
  } catch {
    return {
      stage: entry.merged ? "merged" : "broken",
      awaiting: false,
      prUrl: null
    };
  }
  const prUrl = st.pr?.url ?? null;
  if (entry.merged)
    return { stage: "merged", awaiting: false, prUrl };
  const awaiting = Object.values(st.phases).some((ph) => ph.status === "awaiting_human");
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
  if (!fs3.existsSync(dir))
    return 1;
  const m = fs3.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f)).length + 1;
  if (m === 1)
    return m;
  const last = path3.join(dir, `${m - 1}.json`);
  const cur = path3.join(subDir(parent, sub), "state.json");
  try {
    const now = fs3.existsSync(cur) ? fs3.readFileSync(cur, "utf8") : `{}
`;
    return fs3.readFileSync(last, "utf8") === now ? m - 1 : m;
  } catch {
    return m;
  }
}
var COMMIT_ID_RE = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
function waitReport(latest, id) {
  return path3.join(path3.dirname(latest.statePath), "waits", `${id}.md`);
}
function requireStepFile(root, latest, value, spec) {
  const steps = path3.join(path3.dirname(latest.statePath), "steps");
  const place = `${path3.relative(root, steps)}/${spec.unit ?? "<単位の名前>"}/${spec.file}`;
  const hint = `${spec.what}を ${place} に書いてから、--${spec.flag} <そのパス> を付けて呼んでください`;
  if (!value)
    return fail(`--${spec.flag} が必要です。${hint}`);
  const abs = path3.resolve(root, value);
  const parts = path3.relative(steps, abs).split(path3.sep);
  if (!abs.startsWith(steps + path3.sep) || parts.length !== 2 || spec.unit !== null && parts[0] !== spec.unit || !spec.pattern.test(parts[1] ?? ""))
    fail(`--${spec.flag} の置き場が違います: ${value}。${hint}`);
  let body = "";
  try {
    body = fs3.readFileSync(abs, "utf8");
  } catch {
    fail(`--${spec.flag} のファイルがありません: ${value}。${hint}`);
  }
  if (body.trim() === "")
    fail(`--${spec.flag} のファイルが空です: ${value}。${hint}`);
  return;
}
var CODE_WRITING_PHASES = ["workflow", "implement", "test-loop", "fix-loop"];
var STEP_DIR_PREFIXES = {
  design: ["design-review"],
  implement: ["step-", "merge-", "implement-review"],
  "test-spec": ["test-spec-"],
  "test-code": ["test-code-"],
  "test-loop": ["test-loop-"]
};
var UNCOUNTED_DIRS = [
  ".codiel/runs/",
  ".codiel/reports/",
  ".codiel/worktrees/",
  "docs/chat/"
];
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
function adjustProblem(st, cmd) {
  return st.adjust && !ADJUST_ALLOWED.has(cmd) ? `adjust の間は ${cmd} を使えません。codiel-state adjust-end --slug ${st.runId} --to <フェーズ|continue> で adjust を終えてから呼んでください` : null;
}
function intentDocsOf(st) {
  return new Set([st.intent, ...(st.subs ?? []).map((e) => e.intent)]);
}
function adjustSkips(st) {
  const docs = intentDocsOf(st);
  return (relTop, relDir) => docs.has(relTop) || relDir !== null && UNCOUNTED_DIRS.some((d) => relDir.startsWith(d));
}
function beginAdjust(root, st, startHead) {
  const stage = st.phases.triage?.status === "passed" && st.phases.adjust?.status === "pending";
  const from = stage ? "adjust" : st.phase ?? "intent";
  const head = gitHead(root);
  if (!head)
    fail("adjust の起点の HEAD を読めません(git rev-parse HEAD が失敗した)");
  const tree = gitTreeFingerprint(root, adjustSkips(st));
  if (tree === null)
    fail("作業ツリーの状態を読めません(git status が失敗した)");
  st.adjust = {
    from,
    fromRunStatus: st.status === "awaiting_human" ? "awaiting_human" : "active",
    fromPhaseStatus: st.phases[from]?.status ?? "pending",
    startHead: startHead ?? head,
    startTree: tree,
    at: new Date().toISOString()
  };
  if (stage) {
    st.phases.adjust.status = "in_progress";
    st.phase = "adjust";
  }
  st.status = "awaiting_human";
}
function adjustContinueProblem(root, st, adjust) {
  const head = gitHead(root);
  if (!head)
    return "HEAD を読めません(git rev-parse HEAD が失敗した)";
  if (!isAncestor(root, adjust.startHead, head))
    return `起点の HEAD(${adjust.startHead})が、今の HEAD(${head})の祖先ではありません`;
  const changed = changedPathsSince(root, adjust.startHead);
  if (!changed)
    return `起点の後の変更を読めません(git diff ${adjust.startHead} HEAD が失敗した)`;
  const docs = intentDocsOf(st);
  const extra = changed.filter((p) => !docs.has(p));
  if (extra.length > 0)
    return `起点の後に、intent 文書のほかのファイルのコミットがあります(${adjust.startHead}..${head}: ${extra.join(", ")})`;
  if (st.branch !== null) {
    const current = gitCurrentBranch(root);
    if (current !== st.branch)
      return `今のブランチ(${current ?? "なし"})が run のブランチ(${st.branch})と違います`;
  }
  if (gitTreeFingerprint(root, adjustSkips(st)) !== adjust.startTree)
    return "作業ツリーが、起点から intent 文書のほかも変わっています";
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
  if (!changed)
    return true;
  let dirs = [];
  try {
    const cfg = readCodielDirs(root);
    dirs = [cfg.runsDir, cfg.testsDir];
  } catch {
    dirs = [];
  }
  const docs = intentDocsOf(st);
  return changed.some((p) => !docs.has(p) && !INTENT_PATH_RE.test(p) && !dirs.some((d) => d === "." || p === d || p.startsWith(`${d}/`)));
}
function rewindRun(root, run, to, opts) {
  const st = run.state;
  if (!PHASES.includes(to))
    fail(`不正な --to: ${to}`);
  if (to === "finalize")
    fail("--to に finalize は渡せません");
  if ((MODE_SKIPPED[modeOf(st)] ?? []).includes(to))
    fail(`--to ${to} は mode: ${modeOf(st)} の run が持たないフェーズです`);
  const firstOpen = PHASES.find((ph) => st.phases[ph]?.status !== "passed");
  if (firstOpen && PHASES.indexOf(to) > PHASES.indexOf(firstOpen))
    fail(`--to には、最初の passed でないフェーズ(${firstOpen})か、それより前のフェーズを渡してください: ${to}`);
  const waits = st.waits ?? [];
  if (waits.length > 0)
    fail(`待ちが残っています: ${waits.map((w) => w.id).join(", ")}。委譲を止めるか完了を待って片付けてから呼んでください`);
  if (st.branch !== null && !opts.allowOffBranch) {
    const current = gitCurrentBranch(root);
    if (current !== st.branch)
      fail(`今のブランチ(${current ?? "なし"})が run のブランチ(${st.branch})と違います。git switch ${st.branch} してから呼んでください`);
  }
  const dirty = gitDirtyPaths(root);
  const prefix = gitPrefix(root);
  if (dirty === null || prefix === null)
    fail("コミットしていない変更を読めません(git status が失敗した)");
  const extra = (dirty ?? []).filter((p) => !UNCOUNTED_DIRS.some((d) => p.startsWith(`${prefix}${d}`)) && !opts.ignorePaths.includes(p));
  if (extra.length > 0)
    fail(`コミットしていない変更があります: ${extra.join(", ")}。コミットするか片付けてから呼んでください`);
  const stageIdx = STAGES.findIndex((s) => s.includes(to));
  const rewound = STAGES.slice(stageIdx).flat().filter((ph) => !isModeSkipped(st, ph));
  const kept = PHASES.filter((ph) => !rewound.includes(ph));
  const tables = [
    ["implement", st.implement?.steps],
    ["test-code", st.testCode?.units],
    ["test-loop", st.testLoop?.units]
  ];
  const leftovers = tables.flatMap(([ph, table]) => rewound.includes(ph) ? Object.values(table ?? {}).flatMap((e) => e.worktree && fs3.existsSync(path3.join(root, e.worktree)) ? [e.worktree] : []) : []);
  if (leftovers.length > 0)
    fail(`戻すフェーズの単位の worktree が残っています: ${leftovers.join(", ")}。worktree とブランチを消してから呼んでください`);
  const head = gitHead(root);
  for (const ph of kept) {
    const h = st.phases[ph]?.passedHead;
    if (h && (!head || !isAncestor(root, h, head)))
      fail(`戻さない ${ph} のゲートを通した HEAD(${h})が、今の HEAD(${head ?? "なし"})の祖先ではありません。--to ${ph} か、それより前のフェーズから戻してください`);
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
        if (!move)
          continue;
        fs3.mkdirSync(path3.join(dest, "steps"), { recursive: true });
        fs3.renameSync(path3.join(stepsDir, name), path3.join(dest, "steps", name));
      }
    }
  } catch (e) {
    fail(`フェーズを戻す前の記録を rewinds/ に移せません: ${e.message}。${path3.dirname(run.statePath)} の rewinds/ を確かめてから呼び直してください`);
  }
  if (CODE_WRITING_PHASES.some((ph) => st.phases[ph]?.startHead) || opts.adjustStartHead && adjustChangedProduct(root, st, opts.adjustStartHead))
    st.implementedBeforeRewind = true;
  for (const ph of rewound)
    st.phases[ph] = {
      status: "pending",
      attempts: 0,
      verdict: null,
      note: null
    };
  if (rewound.includes("implement"))
    delete st.implement;
  if (rewound.includes("test-code"))
    delete st.testCode;
  if (rewound.includes("test-loop"))
    delete st.testLoop;
  delete st.testEdit;
  delete st.domain;
  if (head)
    st.rebaseHead = head;
  else
    delete st.rebaseHead;
  st.status = "active";
  st.phase = to;
  st.stopReason = null;
}
function main(argv, root = process.cwd()) {
  const { pos, flags, bools } = parseArgs(argv);
  const cmd = pos[0];
  if ("sub" in flags && !SUB_COMMANDS.has(cmd) && !SUB_TABLE_COMMANDS.has(cmd))
    fail(`${cmd ?? "(コマンドなし)"} は --sub を受けません`);
  const subTarget = "sub" in flags && SUB_COMMANDS.has(cmd) ? resolveSub(root, flags, cmd) : null;
  const gitRoot = subTarget ? subTarget.gitRoot : root;
  const load = (allowLegacy = false) => {
    const r = subTarget ? subTarget.latest : loadRun(root, flags, allowLegacy);
    const problem = adjustProblem(r.state, cmd);
    if (problem)
      fail(problem);
    return r;
  };
  if (cmd === "init") {
    const slug = flags.slug;
    if (!slug)
      fail("--slug が必要です");
    if (!SLUG_RE.test(slug) || slug.length > SLUG_MAX)
      fail(`不正な --slug: ${slug}。英小文字と数字をハイフンでつないだ ${SLUG_MAX} 文字以内にしてください`);
    if (V1_RUN_RE.test(slug))
      fail(`--slug に issue-<N> の形は使えません(codiel 0.x の run ディレクトリと重なるため): ${slug}`);
    const rawIntent = flags.intent;
    if (!rawIntent)
      fail("--intent が必要です");
    if (path3.isAbsolute(rawIntent))
      fail(`--intent には repoRoot 相対のパスを渡してください: ${rawIntent}`);
    const intent = path3.posix.normalize(rawIntent.replaceAll("\\", "/"));
    if (!INTENT_PATH_RE.test(intent))
      fail(`--intent には docs/intents/ 直下の .md を repoRoot 相対で渡してください: ${rawIntent}`);
    const services = servicesOf(flags);
    const issue = issueOf(flags, services.ticket);
    const scale = oneOf(flags, "scale", ["standard", "light"]);
    const knowledgeTarget = oneOf(flags, "knowledge-target", [
      "metatron",
      "intents"
    ]);
    const upload = imageUpload(flags, services);
    const domainMode = "domain-mode" in flags ? oneOf(flags, "domain-mode", ["mapped", "unscoped"]) : undefined;
    const mode = "mode" in flags ? oneOf(flags, "mode", ["standard", "workflow"]) : "standard";
    if (mode === "workflow" && scale === "light")
      fail("--mode workflow の run は --scale standard で作ってください");
    if (hasLegacyTries(root, slug))
      fail(`slug ${slug} は 1.2 以前の codiel で始めた run(.codiel/runs/${slug}/try-<n>/)です。1.3 では続けられません。` + "intent のファイル名と frontmatter の run を新しい slug に付け直してから init してください");
    if (fs3.existsSync(runStatePath(root, slug)))
      fail(`slug ${slug} の run は既にあります。止まった run は codiel-state reopen --slug ${slug} で再開し、新しく始めるなら別の slug を選んでください`);
    const others = allRuns(root).filter((r) => !r.legacy && r.state.runId !== slug && (r.state.status === "active" || r.state.status === "awaiting_human"));
    if (others.length > 0)
      fail(`別の slug に未完了の run があります: ${others.map((r) => `${r.state.runId}(status: ${r.state.status})`).join(", ")}。` + "同時に進められる run は 1 つだけです。再開しない run を finalize か codiel-state stop --slug <slug> --reason <理由> で終端にしてから init し直してください(orchestrating-runs の §1)");
    stoppedAdjustProblem(root, slug, "開始");
    if (gitBranchExists(root, `codiel/${slug}`))
      fail(`ブランチ codiel/${slug} が既にありますが、slug ${slug} の run はありません。ブランチを消すか、別の slug を選んでください`);
    const dir = runDir(root, slug);
    fs3.mkdirSync(path3.join(dir, "reports"), { recursive: true });
    const state = newState(slug, {
      issue,
      intent,
      branch: bools.has("intent-only") ? null : `codiel/${slug}`,
      ...services,
      scale,
      imageUpload: upload,
      knowledgeTarget
    }, mode);
    if (flags["base-branch"])
      state.baseBranch = flags["base-branch"];
    Object.assign(state, ticketTarget(root, services.ticket));
    if (domainMode)
      state.domainMode = domainMode;
    state.adjustEnabled = ["1", "true", "on"].includes(process.env.AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE?.trim().toLowerCase() ?? "");
    const p = runStatePath(root, slug);
    ownRun(root, state);
    writeState(p, state);
    return ok({ statePath: p, state });
  }
  if (cmd === "sub-add") {
    const parent = loadRun(root, flags);
    const pst = parent.state;
    const adjusting = adjustProblem(pst, cmd);
    if (adjusting)
      fail(adjusting);
    if (modeOf(pst) !== "workflow")
      fail(`sub-add は mode が workflow の run でだけ使えます(mode: ${modeOf(pst)})`);
    if (TERMINAL.has(pst.status))
      fail(`すでに終端状態です: ${pst.status}`);
    if (pst.phases.workflow.status !== "pending")
      fail(`sub-add は workflow フェーズを始める前にだけ使えます(workflow: ${pst.phases.workflow.status})`);
    const sub = flags.sub;
    if (!sub)
      fail("--sub が必要です");
    if (!SLUG_RE.test(sub) || sub.length > SLUG_MAX)
      fail(`不正な --sub: ${sub}。英小文字と数字をハイフンでつないだ ${SLUG_MAX} 文字以内にしてください`);
    if (bools.has("merged"))
      fail("sub-add の --merged は 1.3 で無くなりました。進みの表は run の state に残り続けるので、登録し直さずに使ってください");
    const subs = pst.subs ?? [];
    const same = subs.find((e) => e.slug === sub);
    if (same?.dropped)
      fail(`サブ intent ${sub} は sub-drop で外しています。外した slug は使い直せないので、別の slug で登録してください`);
    if (same)
      fail(`サブ intent は登録済みです: ${sub}`);
    const rawIntent = flags.intent;
    if (!rawIntent)
      fail("--intent が必要です");
    const intent = path3.posix.normalize(rawIntent.replaceAll("\\", "/"));
    if (!INTENT_PATH_RE.test(intent))
      fail(`--intent には docs/intents/ 直下の .md を repoRoot 相対で渡してください: ${rawIntent}`);
    if (intent === pst.intent || subs.some((e) => !e.dropped && e.intent === intent))
      fail(`--intent が、親の intent か登録済みのサブ intent と同じです: ${intent}`);
    const issue = issueOf(flags, pst.ticket);
    const scale = oneOf(flags, "scale", ["standard", "light"]);
    const depends = (flags.depends ?? "").split(",").map((d) => d.trim()).filter((d) => d !== "");
    for (const d of depends)
      if (!subs.some((e) => e.slug === d && !e.dropped))
        fail(`--depends のサブ intent が登録されていません: ${d}。依存先から順に sub-add してください`);
    const k = Math.max(0, ...subs.map((e) => e.k)) + 1;
    const entry = {
      k,
      slug: sub,
      intent,
      issue,
      scale,
      depends,
      branch: `codiel/${pst.runId}--${sub}`,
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
      fail(`すでに終端状態です: ${parent.state.status}`);
    if (entry.dropped)
      fail(`サブ intent ${entry.slug} は sub-drop で外しています`);
    if (bools.has("merged") && !entry.merged) {
      let fixLoop;
      try {
        fixLoop = readSubState(parent, entry.slug).phases?.["fix-loop"]?.status;
      } catch {
        fixLoop = undefined;
      }
      if (fixLoop !== "passed")
        fail(`--merged は、fix-loop が passed のサブ intent にだけ付けられます(fix-loop: ${fixLoop ?? "state を読めません"})`);
      entry.merged = true;
    }
    if ("worktree" in flags) {
      const wt = normalizeRel(flags.worktree ?? "");
      if (wt !== `.codiel/worktrees/${parent.state.runId}/${entry.slug}`)
        fail(`--worktree は .codiel/worktrees/${parent.state.runId}/${entry.slug} にしてください: ${flags.worktree}`);
      entry.worktree = wt;
    }
    if ("branch" in flags) {
      const prefix = `codiel/${parent.state.runId}--${entry.slug}`;
      if (!new RegExp(`^${prefix}(\\.r[1-9]\\d*)?$`).test(flags.branch ?? ""))
        fail(`--branch は ${prefix} か、その末尾に .r<番号> を付けた名前にしてください: ${flags.branch}`);
      entry.branch = flags.branch;
    }
    if ("base" in flags) {
      if (!COMMIT_ID_RE.test(flags.base ?? ""))
        fail(`--base にはコミットの ID(40 桁か 64 桁の 16 進数)を渡してください: ${flags.base}`);
      entry.base = flags.base;
    }
    for (const name of ["round", "failures"])
      if (name in flags) {
        const min = name === "round" ? 1 : 0;
        if (!/^\d+$/.test(flags[name] ?? "") || !Number.isSafeInteger(Number(flags[name])) || Number(flags[name]) < min)
          fail(`不正な --${name}: ${flags[name]}`);
        entry[name] = Number(flags[name]);
      }
    for (const name of ["delegation", "ask"])
      if (name in flags) {
        if (flags[name] === undefined)
          fail(`--${name} に値が必要です`);
        if (flags[name] === "") {
          delete entry[name];
          continue;
        }
        let value;
        try {
          value = JSON.parse(flags[name]);
        } catch {
          fail(`--${name} が JSON ではありません: ${flags[name]}`);
        }
        if (typeof value !== "object" || value === null || Array.isArray(value))
          fail(`--${name} には JSON のオブジェクトを渡してください: ${flags[name]}`);
        entry[name] = value;
      }
    if ("ruling" in flags) {
      if (flags.ruling === undefined)
        fail("--ruling に値が必要です");
      if (flags.ruling)
        entry.ruling = flags.ruling;
      else
        delete entry.ruling;
    }
    if ("applied-wait" in flags) {
      if (!flags["applied-wait"])
        fail("--applied-wait が空です");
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
      fail(`親の run が終端状態です(${pst.status})。サブ intent の state は作り直せません`);
    if (entry.merged)
      fail(`サブ intent ${entry.slug} はマージ済みです`);
    if (entry.dropped)
      fail(`サブ intent ${entry.slug} は sub-drop で外しています`);
    subWaitingGate(parent, entry, "作り直せません");
    const from = flags.from;
    if (!from || !SUB_RESET_FROM.includes(from))
      fail(`--from にはサブが進めるフェーズを渡してください(${SUB_RESET_FROM.join("・")}): ${from}`);
    let m = 0;
    try {
      m = nextResetOf(parent, entry.slug);
    } catch (e) {
      fail(`サブの archive を読めません: ${e.message}`);
    }
    if (!entry.worktree)
      fail(`サブ intent ${entry.slug} の worktree が記録されていません。sub-update --worktree で記録してください`);
    const wt = path3.join(root, entry.worktree);
    const problem = subWorktreeProblem(wt);
    if (problem)
      fail(problem);
    const common = gitCommonDir(root);
    if (!common || gitCommonDir(wt) !== common)
      fail(`サブの worktree が、メインの作業ツリーと同じリポジトリの worktree ではありません: ${wt}。git worktree add で作り直してください`);
    const head = gitHead(wt);
    if (!head)
      fail(`サブの worktree の HEAD を読めません(git rev-parse HEAD が失敗した): ${wt}`);
    const current = gitCurrentBranch(wt);
    if (current !== entry.branch)
      fail(`サブの worktree のブランチ(${current ?? "なし"})が、進みの表の branch(${entry.branch})と違います。sub-update --branch で記録してから呼んでください`);
    const dir = subDir(parent, entry.slug);
    const subStatePath = path3.join(dir, "state.json");
    let old = null;
    try {
      const st = readSubState(parent, entry.slug);
      if (isSubStateShape(st))
        old = st;
    } catch {
      old = null;
    }
    if (!old && from !== "design")
      fail(`サブの state を読めません: ${subStatePath}。壊れた state は --from design でだけ作り直せます`);
    const parentBranch = `codiel/${pst.runId}`;
    const parentHead = gitBranchHead(root, parentBranch);
    if (!parentHead)
      fail(`親ブランチ ${parentBranch} を読めません`);
    if (from !== "fix-loop") {
      if (!entry.base || !COMMIT_ID_RE.test(entry.base))
        fail(`進みの表の base がコミットの ID ではありません: ${entry.base ?? "なし"}`);
      if (!isAncestor(wt, entry.base, parentHead))
        fail(`進みの表の base(${entry.base})が、親ブランチ ${parentBranch} の上のコミットではありません。親ブランチの HEAD からブランチを作り直してください`);
    }
    if (from === "design") {
      if (!entry.base || head !== entry.base)
        fail(`--from design は、親ブランチの HEAD から作り直したブランチでだけ使えます(worktree の HEAD: ${head}、進みの表の base: ${entry.base ?? "なし"})`);
    } else if (from === "implement") {
      const testCode = old?.phases["test-code"];
      if (testCode?.status !== "passed" || !testCode.passedHead)
        fail("--from implement は、test-code を通したサブでだけ使えます。--from design で作り直してください");
      const oldHead = testCode?.passedHead;
      if (!entry.base || !isAncestor(wt, entry.base, head))
        fail(`進みの表の base(${entry.base ?? "なし"})が、worktree の HEAD(${head})の祖先ではありません`);
      const base = entry.base;
      const oldBase = gitMergeBase(wt, oldHead, base);
      const before = oldBase ? rawDiff(wt, oldBase, oldHead) : null;
      const after = rawDiff(wt, base, head);
      if (before === null || after === null)
        fail(`前の回の test-code までの変更(${oldHead})と、積み直した変更を比べられません。--from design で作り直してください`);
      if (before !== after)
        fail(`積み直した変更(${base}..${head})が、前の回の test-code までの変更と違います。test-code までのコミットだけを cherry-pick してください。親ブランチが同じファイルを変えているときは、--from design で作り直してください`);
    } else {
      if (old?.phases.review?.status !== "passed")
        fail("--from fix-loop は、review を終えたサブでだけ使えます。--from implement か --from design で作り直してください");
      const gate = old?.phases["fix-loop"]?.passedHead ?? old?.rebaseHead ?? old?.phases["test-loop"]?.passedHead;
      if (!gate)
        fail("--from fix-loop は、test-loop を通したサブでだけ使えます");
      const gateHead = gate;
      if (!isAncestor(wt, gateHead, head))
        fail(`前の回のゲートの HEAD(${gateHead})が、worktree の HEAD(${head})の祖先ではありません`);
      const own = ownCommitsSince(wt, gateHead, parentHead);
      if (!own)
        fail(`前の回のゲートの後のコミットを読めません(git rev-list ${gateHead}..HEAD --not ${parentBranch} が失敗した)`);
      const merges = mergesSince(wt, gateHead, parentHead);
      if (!merges)
        fail("前の回のゲートの後のマージコミットを読めません");
      const fake = (merges ?? []).filter((mc) => !mc.parents.some((p) => isAncestor(wt, p, parentHead) && !isAncestor(wt, p, gateHead)));
      if (fake.length > 0)
        fail(`前の回のゲートの後に、親ブランチの取り込みでないマージコミットがあります(${fake.map((mc) => mc.commit).join(", ")})。ゲートを通していない変更を fix-loop の起点に含められません`);
      if ((own ?? []).length > 0)
        fail(`前の回のゲートの後に、親ブランチの取り込みのほかのコミットがあります(${(own ?? []).join(", ")})。ゲートを通していない変更を fix-loop の起点に含められません`);
    }
    const st = newSubState(parent, entry);
    st.rebaseHead = head;
    const fromIdx = PHASES.indexOf(from);
    const copied = new Set;
    for (const ph of PHASES.slice(0, fromIdx)) {
      const prev = old?.phases[ph];
      if (st.phases[ph].status === "passed" || prev?.status !== "passed")
        continue;
      st.phases[ph] = structuredClone(prev);
      copied.add(ph);
    }
    if (old) {
      if (copied.has("implement") && old.implement)
        st.implement = old.implement;
      if (copied.has("test-code") && old.testCode)
        st.testCode = old.testCode;
      if (copied.has("test-loop") && old.testLoop)
        st.testLoop = old.testLoop;
      if (copied.has("pr"))
        st.pr = old.pr;
    }
    st.phase = PHASES.findLast((ph) => copied.has(ph)) ?? null;
    const archive = path3.join(dir, "archive");
    try {
      fs3.mkdirSync(archive, { recursive: true });
      if (fs3.existsSync(subStatePath))
        fs3.copyFileSync(subStatePath, path3.join(archive, `${m}.json`));
      else
        fs3.writeFileSync(path3.join(archive, `${m}.json`), `{}
`);
      if (from === "implement" || from === "design")
        for (const name of ["reports", "steps"]) {
          if (!fs3.existsSync(path3.join(dir, name)))
            continue;
          if (fs3.existsSync(path3.join(archive, String(m), name)))
            continue;
          fs3.mkdirSync(path3.join(archive, String(m)), { recursive: true });
          fs3.renameSync(path3.join(dir, name), path3.join(archive, String(m), name));
        }
      fs3.mkdirSync(path3.join(dir, "reports"), { recursive: true });
      writeState(subStatePath, st);
    } catch (e) {
      fail(`サブの state を作り直せません: ${e.message}。同じ --from で呼び直してください`);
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
    if (TERMINAL.has(pst.status))
      fail(`すでに終端状態です: ${pst.status}`);
    if (entry.merged)
      fail(`サブ intent ${entry.slug} はマージ済みなので外せません`);
    if (entry.dropped)
      fail(`サブ intent ${entry.slug} は外し済みです`);
    const workflow = pst.phases.workflow.status;
    if (!pst.adjust && workflow !== "pending" && workflow !== "in_progress")
      fail(`sub-drop は adjust の間か、workflow が pending か in_progress のときだけ使えます(workflow: ${workflow})`);
    const dependents = (pst.subs ?? []).filter((e) => !e.dropped && e.depends.includes(entry.slug));
    if (dependents.length > 0)
      fail(`サブ intent ${entry.slug} に依存するサブがあります: ${dependents.map((e) => e.slug).join(", ")}。依存するサブを先に外すか、依存を直してください`);
    subWaitingGate(parent, entry, "外せません");
    try {
      dropSubState(parent, entry);
    } catch (e) {
      fail(`サブの state を移せません: ${e.message}`);
    }
    writeState(parent.statePath, pst);
    return ok({ statePath: parent.statePath, sub: entry });
  }
  if (cmd === "reopen") {
    const latest = loadRun(root, flags);
    const st = latest.state;
    const slug = flags.slug;
    let to = flags.to;
    let intentOnly = false;
    const baseHead = st.adjustBaseHead;
    const fromOutcome = st.status === "awaiting_outcome";
    if (st.status === "stopped") {
      if (baseHead && !to)
        fail(`adjust の途中で止めた run の reopen には --to が必要です。adjustBaseHead(${baseHead})..HEAD の変更に、adjust で変えたものを最も早く作ったフェーズを戻り先として、人に確かめてください`);
      if (!to) {
        const open = PHASES.find((ph) => st.phases[ph].status !== "passed");
        to = open === undefined || open === "finalize" ? "adjust" : open;
      }
    } else if (fromOutcome) {
      if (to !== "adjust")
        fail("PR の結末を待つ run は --to adjust でだけ再開できます。直す内容を adjust で人と決めてください");
    } else if (st.status === "completed" && st.branch === null) {
      if (to !== undefined && to !== "intent")
        fail(`intent だけの run は --to intent でだけ再開できます: ${to}`);
      if (gitBranchExists(root, `codiel/${slug}`))
        fail(`ブランチ codiel/${slug} が既にあります。ブランチを消すか、別の slug を選んでください`);
      to = "intent";
      intentOnly = true;
    } else if (st.status === "completed" || st.status === "rejected")
      fail(`${st.status} の run は再開できません。新しい slug の intent で始めてください`);
    else
      fail(st.adjust ? `adjust の間の run は reopen できません。adjust-end で adjust を終えるか、stop で止めてください` : `止まっていない run は reopen できません(status: ${st.status})。resume か stop を使ってください`);
    const target = to;
    if ((("scale" in flags) || ("mode" in flags)) && target !== "intent")
      fail("--scale と --mode は --to intent のときだけ渡せます");
    const scale = "scale" in flags ? oneOf(flags, "scale", ["standard", "light"]) : st.scale;
    const mode = "mode" in flags ? oneOf(flags, "mode", ["standard", "workflow"]) : modeOf(st);
    if (mode === "workflow" && scale !== "standard")
      fail("--mode workflow の run は scale を standard にしてください");
    const others = allRuns(root).filter((r) => !r.legacy && r.state.runId !== slug && (r.state.status === "active" || r.state.status === "awaiting_human"));
    if (others.length > 0)
      fail(`別の slug に未完了の run があります: ${others.map((r) => `${r.state.runId}(status: ${r.state.status})`).join(", ")}。終端にしてから reopen してください`);
    if (!(st.status === "stopped" && baseHead))
      stoppedAdjustProblem(root, slug, "再開");
    const toDrop = modeOf(st) === "workflow" && mode === "standard" ? (st.subs ?? []).filter((e) => !e.merged && !e.dropped) : [];
    for (const sub of toDrop)
      subWaitingGate(latest, sub, "外せません");
    const beforeIntent = target === "intent" && st.phases.intent.status !== "passed";
    if (target === "adjust") {
      if (!gitHead(root))
        fail("adjust の起点の HEAD を読めません(git rev-parse HEAD が失敗した)");
      if (gitTreeFingerprint(root, adjustSkips(st)) === null)
        fail("作業ツリーの状態を読めません(git status が失敗した)");
    }
    rewindRun(root, latest, target, {
      allowOffBranch: st.branch === null || beforeIntent,
      ignorePaths: beforeIntent ? [st.intent] : [],
      adjustStartHead: baseHead
    });
    if (target === "adjust") {
      beginAdjust(root, st, baseHead);
      if (fromOutcome)
        st.adjustBaseHead = st.adjust?.startHead;
    } else
      delete st.adjustBaseHead;
    if (intentOnly)
      st.branch = `codiel/${slug}`;
    st.scale = scale;
    const oldMode = modeOf(st);
    if (mode !== oldMode) {
      for (const ph of MODE_SKIPPED[oldMode])
        st.phases[ph] = {
          status: "pending",
          attempts: 0,
          verdict: null,
          note: null
        };
      for (const ph of MODE_SKIPPED[mode])
        st.phases[ph] = {
          status: "passed",
          attempts: 0,
          verdict: "SKIPPED",
          note: `mode: ${mode}`
        };
      try {
        for (const sub of toDrop)
          dropSubState(latest, sub);
      } catch (e) {
        writeState(latest.statePath, st);
        fail(`サブの state を移せません: ${e.message}。外し終えていないサブを sub-drop で外してください`);
      }
      st.mode = mode;
    }
    ownRun(root, st);
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "adjust-start") {
    const latest = load();
    const st = latest.state;
    if (TERMINAL.has(st.status))
      fail(`すでに終端状態です: ${st.status}`);
    if (st.branch === null)
      fail("branch が null の run(init --intent-only)では adjust に入れません");
    const waits = st.waits ?? [];
    if (waits.length > 0)
      fail(`待ちが残っています: ${waits.map((w) => w.id).join(", ")}。完了を待つか、委譲を止めて待ちを片付けてから呼んでください`);
    beginAdjust(root, st);
    ownRun(root, st);
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "adjust-end") {
    const to = flags.to;
    if (!to)
      fail("--to が必要です(戻り先のフェーズか continue)");
    const latest = load();
    const st = latest.state;
    const adjust = st.adjust;
    if (!adjust)
      fail(`adjust の間ではありません(status: ${st.status})`);
    const a = adjust;
    if (to === "continue") {
      const problem = adjustContinueProblem(root, st, a);
      if (problem)
        fail(`${problem}。adjust で変えたものを最も早く作ったフェーズを戻り先として人に確かめ、--to に渡してください`);
      if (a.from === "adjust") {
        st.phases.adjust.status = "passed";
        st.status = "active";
        st.phase = "finalize";
      } else
        st.status = a.fromRunStatus;
    } else {
      if (to === "adjust")
        fail("adjust-end は --to adjust を受けません。adjust を続けるなら adjust-end を呼ばずに会話を続けてください");
      rewindRun(root, latest, to, {
        allowOffBranch: false,
        ignorePaths: [],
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
      fail("subs の --try は 1.3 で無くなりました。run は state を 1 つだけ持つので、--slug だけで読んでください");
    const parent = loadRun(root, flags, true);
    const entries = parent.state.subs ?? [];
    const stages = new Map(entries.map((e) => [e.slug, subStageOf(parent, e)]));
    const subs = entries.map((e) => {
      const { stage, awaiting, prUrl } = stages.get(e.slug);
      const needsHuman = e.ask !== undefined || awaiting;
      const depsMerged = (e.depends ?? []).every((d) => stages.get(d)?.stage === "merged");
      return {
        ...e,
        stage,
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
      const stoppedAdjust = all.flatMap((r) => !r.legacy && r.state.status === "stopped" && r.state.adjustBaseHead ? [
        {
          slug: r.state.runId,
          intent: r.state.intent,
          branch: r.state.branch,
          phase: r.state.phase
        }
      ] : []);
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
      fail(`すでに終端状態です: ${latest.state.status}`);
    const waits = latest.state.waits ?? [];
    if (waits.length > 0 && !bools.has("abandon-waits"))
      fail(`待ちが残っています: ${waits.map((w) => w.id).join(", ")}。委譲を止めるか完了を待って片付けてください。止められず待てないときだけ、人に確かめてから --abandon-waits を付けます`);
    if (bools.has("abandon-waits"))
      delete latest.state.waits;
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
    if (!PHASES.includes(phase))
      fail(`不正なフェーズ: ${phase}`);
    if (phase === "adjust")
      fail(`adjust は start-phase で始められません。triage の後は codiel-state adjust-start --slug ${flags.slug ?? "<slug>"} で入り、codiel-state adjust-end で出ます。state の adjustEnabled が false の run では、adjust に入らず finalize へ進みます`);
    const latest = load();
    const st = latest.state;
    if (st.status !== "active")
      fail(`run が active ではありません(${st.status})。resume してください`);
    if (st.branch === null && phase !== "intent")
      fail(`branch が null の run(init --intent-only)では intent 以外のフェーズを開始できません: ${phase}`);
    const stageIdx = STAGES.findIndex((s) => s.includes(phase));
    for (let i = 0;i < stageIdx; i++)
      for (const prev of STAGES[i])
        if (st.phases[prev].status !== "passed")
          fail(`前フェーズが未完了です: ${prev}(${st.phases[prev].status})`);
    if (!["pending", "in_progress"].includes(st.phases[phase].status))
      fail(`フェーズ ${phase} は ${st.phases[phase].status} のため開始できません`);
    if (phase === "workflow" && !st.subs?.some((e) => !e.dropped))
      fail("workflow を開始できません。外していないサブ intent が 1 件も登録されていません");
    if (CODE_PHASES.has(phase) && !st.phases[phase].startHead) {
      const head = gitHead(gitRoot);
      if (!head)
        fail(`フェーズ ${phase} の開始の HEAD を読めません(git rev-parse HEAD が失敗した): ${gitRoot}`);
      const problem = continuityProblem(gitRoot, st, phase, head);
      if (problem)
        fail(problem);
      st.phases[phase].startHead = head;
    }
    st.phases[phase].status = "in_progress";
    st.phase = phase;
    delete st.testEdit;
    ownRun(root, st);
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "skip-phase") {
    const phase = pos[1];
    if (!PHASES.includes(phase))
      fail(`不正なフェーズ: ${phase}`);
    if (phase === "adjust")
      fail(`adjust は skip-phase で飛ばせません。triage の後は codiel-state adjust-start --slug ${flags.slug ?? "<slug>"} で入り、codiel-state adjust-end で出ます。state の adjustEnabled が false の run では、adjust に入らず finalize へ進みます`);
    if (!SKIPPABLE.has(phase))
      fail(`${phase} はスキップできません(skip-phase は discuss・design・test-spec・test-code・fix-loop のみ対応)`);
    if (!flags.reason)
      fail("--reason が必要です");
    const latest = load();
    const st = latest.state;
    if (st.status !== "active")
      fail(`run が active ではありません(${st.status})。resume してください`);
    if (st.branch === null)
      fail(`branch が null の run(init --intent-only)では ${phase} をスキップできません`);
    if (LIGHT_ONLY_SKIPPABLE.has(phase) && st.scale !== "light")
      fail(`${phase} をスキップできるのは scale が light の run だけです(scale: ${st.scale})`);
    const ph = st.phases[phase];
    if (ph.status !== "pending")
      fail(`フェーズ ${phase} は ${ph.status} のためスキップできません(skip-phase は start-phase の前にだけ使える。${phase === "fix-loop" ? "開始済みのループは pass-gate で通過する" : "開始済みなら、成果物を作ってから pass-gate で通過する"})`);
    const stageIdx = STAGES.findIndex((s) => s.includes(phase));
    for (let i = 0;i < stageIdx; i++)
      for (const prev of STAGES[i])
        if (st.phases[prev].status !== "passed")
          fail(`前フェーズが未完了です: ${prev}(${st.phases[prev].status})`);
    if (phase === "test-code" || flags.sub && CODE_PHASES.has(phase)) {
      const head = gitHead(gitRoot);
      if (!head)
        fail(`HEAD を読めません(git rev-parse HEAD が失敗した): ${gitRoot}`);
      const problem = continuityProblem(gitRoot, st, phase, head);
      if (problem)
        fail(problem);
      ph.passedHead = head;
      if (phase === "test-code")
        delete st.rebaseHead;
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
      fail(`${phase} はゲート対象フェーズではありません(complete-phase を使用)`);
    const latest = load();
    if (phase === "workflow") {
      const open = (latest.state.subs ?? []).filter((e) => !e.merged && !e.dropped);
      if (open.length > 0)
        fail(`マージしていないサブ intent があります: ${open.map((e) => e.slug).join(", ")}`);
      if (!(latest.state.subs ?? []).some((e) => e.merged && !e.dropped))
        fail("workflow を通せません。マージした(外していない)サブ intent が 1 件もありません");
    }
    const ph = latest.state.phases[phase];
    if (ph.status !== "in_progress")
      fail(`フェーズ ${phase} は in_progress ではありません(${ph.status})`);
    ph.status = "passed";
    ph.verdict = null;
    const passedHead = gitHead(gitRoot);
    if (passedHead)
      ph.passedHead = passedHead;
    delete latest.state.rebaseHead;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "complete-phase") {
    const phase = pos[1];
    if (!PHASES.includes(phase))
      fail(`不正なフェーズ: ${phase}`);
    if (phase === "adjust")
      fail(`adjust は complete-phase で完了できません。codiel-state adjust-end --slug ${flags.slug ?? "<slug>"} --to continue で終えてください`);
    if (GATED.has(phase))
      fail(`${phase} はゲート対象フェーズです(pass-gate を使用)`);
    const latest = load();
    const ph = latest.state.phases[phase];
    if (ph.status !== "in_progress")
      fail(`フェーズ ${phase} は in_progress ではありません(${ph.status})`);
    if (phase === "pr" && hasPullRequests(latest.state)) {
      if (!flags["pr-url"])
        fail(`vcs が ${latest.state.vcs} の run の pr フェーズには --pr-url が必要です`);
      latest.state.pr.url = flags["pr-url"];
    }
    ph.status = "passed";
    ph.note = flags.note ?? null;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "mark-ask") {
    const phase = pos[1];
    if (!PHASES.includes(phase))
      fail(`不正なフェーズ: ${phase}`);
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`);
    const ph = latest.state.phases[phase];
    if (ph.status === "passed")
      fail(`フェーズ ${phase} は passed のため mark-ask できません`);
    if (ph.status === "pending" && phase !== "finalize")
      fail(`フェーズ ${phase} は pending のため mark-ask できません。start-phase してから確認してください`);
    ph.status = "awaiting_human";
    latest.state.status = "awaiting_human";
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "resume") {
    const latest = load();
    if (latest.state.status !== "awaiting_human")
      fail(`awaiting_human ではありません(${latest.state.status})`);
    latest.state.status = "active";
    for (const ph of Object.values(latest.state.phases))
      if (ph.status === "awaiting_human")
        ph.status = "in_progress";
    ownRun(root, latest.state);
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "claim") {
    const latest = load();
    if (!isUnfinished(latest.state))
      fail(`進行中の run ではありません(${latest.state.status})。止まった run は codiel-state reopen で再開してください`);
    ownRun(root, latest.state);
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "wait-add") {
    const id = flags.id;
    if (!id)
      fail("--id が必要です");
    if (!SLUG_RE.test(id) || id.length > 100)
      fail(`不正な --id: ${id}。英小文字と数字をハイフンでつなぎ、100 文字以内にしてください`);
    const purpose = (flags.purpose ?? "").trim();
    if (purpose === "")
      fail("--purpose が必要です");
    const latest = load();
    const st = latest.state;
    if (TERMINAL.has(st.status))
      fail(`すでに終端状態です: ${st.status}`);
    if ((st.waits ?? []).some((w) => w.id === id))
      fail(`待ち ${id} はすでに残っています`);
    if (fs3.existsSync(waitReport(latest, id)))
      fail(`${waitReport(latest, id)} がすでにあります(id は run の中で使い回さない)`);
    const wait = {
      id,
      purpose,
      phase: st.phase ?? "",
      startedAt: new Date().toISOString()
    };
    if (flags["task-id"])
      wait.taskId = flags["task-id"];
    st.waits = [...st.waits ?? [], wait];
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "wait-done") {
    const id = flags.id;
    if (!id)
      fail("--id が必要です");
    if (!SLUG_RE.test(id))
      fail(`不正な --id: ${id}`);
    const latest = load();
    const st = latest.state;
    const waits = st.waits ?? [];
    if (!waits.some((w) => w.id === id))
      fail(`待ち ${id} はありません`);
    if (!fs3.existsSync(waitReport(latest, id)))
      fail(`${waitReport(latest, id)} がありません。返答の本文を書いてから wait-done してください`);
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
    const services = servicesOf(flags);
    const upload = imageUpload(flags, services);
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`);
    const st = latest.state;
    const issues = [
      st.issue,
      ...(st.subs ?? []).filter((e) => !e.dropped).map((e) => e.issue)
    ];
    if (!issues.every((i) => issueFits(i, st.ticket, services.ticket)))
      fail(`ticket を ${st.ticket} から ${services.ticket} に変えられません。記録済みの課題が、変えた後のサービスの課題を指さないためです。ticket を戻して続けるか、run を止めて新しい slug の intent で始めてください`);
    if (services.ticket !== st.ticket || issues.every((i) => i === null))
      Object.assign(st, ticketTarget(root, services.ticket));
    Object.assign(st, services);
    latest.state.imageUpload = upload;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "record-attempt") {
    const phase = pos[1];
    if (!PHASES.includes(phase))
      fail(`不正なフェーズ: ${phase}`);
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`);
    const ph = latest.state.phases[phase];
    ph.attempts = (ph.attempts ?? 0) + 1;
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "close") {
    const latest = load();
    const st = latest.state;
    if (TERMINAL.has(st.status))
      fail(`すでに終端状態です: ${st.status}`);
    if (st.branch !== null)
      fail(`close は branch が null の run(init --intent-only)でだけ使えます(branch: ${st.branch})`);
    if (st.phases.intent.status !== "passed")
      fail(`intent が passed ではありません(${st.phases.intent.status})`);
    for (const [name, ph] of Object.entries(st.phases))
      if (name !== "intent" && ph.status !== "pending" && !isModeSkipped(st, name))
        fail(`フェーズ ${name} が pending ではありません(${ph.status})`);
    st.status = "completed";
    st.stopReason = flags.reason ?? null;
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "finalize") {
    const latest = load();
    const { adjust } = latest.state.phases;
    const skipAdjust = latest.state.adjustEnabled === false && adjust.status === "pending";
    for (const [name, ph] of Object.entries(latest.state.phases)) {
      if (name === "finalize" || name === "adjust" && skipAdjust)
        continue;
      if (ph.status !== "passed")
        fail(name === "adjust" ? `adjust が未完了です(${ph.status})。codiel-state adjust-start --slug ${latest.state.runId} で adjust に入り、人と会話してから codiel-state adjust-end --to continue で終えてください` : `フェーズ ${name} が未完了です(${ph.status})`);
    }
    if (skipAdjust) {
      Object.assign(adjust, {
        status: "passed",
        verdict: "SKIPPED",
        note: "adjust が無効の run"
      });
      latest.state.phase = "finalize";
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
      fail(`不正な outcome: ${outcome}`);
    if (latest.legacy) {
      const st = latest.state.status;
      const terminalIncident = outcome === "incident" && (st === "completed" || st === "rejected");
      if (st !== "awaiting_outcome" && !terminalIncident)
        fail(legacyMessage(flags.slug, latest.state));
    }
    if (!["awaiting_outcome", "completed", "rejected"].includes(latest.state.status))
      fail(`outcome を記録できる状態ではありません(${latest.state.status})`);
    if (outcome === "approved")
      latest.state.status = "completed";
    if (outcome === "rejected")
      latest.state.status = "rejected";
    if (outcome === "incident")
      latest.state.incidents.push({
        at: new Date().toISOString(),
        note: flags.note ?? null
      });
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "step-add") {
    const kind = stepKind(flags);
    const isStep = kind === "step";
    const id = flags.id;
    if (!id)
      fail("--id が必要です");
    if (isStep && !SLUG_RE.test(id))
      fail(`不正な --id: ${id}`);
    if (!isStep && !isSpecDirId(id))
      fail(`不正な --id: ${id}。${kind} には units/・e2e/frontend/・e2e/backend/・e2e/cli/ で始まる仕様のディレクトリの ID を渡してください`);
    if (!isStep && (("deps" in flags) || bools.has("final")))
      fail(`${kind} には --deps と --final を指定できません`);
    const files = jsonList(flags, "files", isStep);
    if (isStep && files.length === 0)
      fail("--files には触るファイルを 1 つ以上渡してください");
    for (const f of files)
      if (f.startsWith("/") || f.split("/").includes(".."))
        fail(`--files には repoRoot 相対の glob を渡してください: ${f}`);
    const deps = jsonList(flags, "deps", isStep);
    const final = bools.has("final");
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`);
    const table = stepTable(latest.state, kind);
    const prev = table[id];
    const reAddable = prev?.status === "pending" || kind === "test-loop" && prev?.status === "merged";
    if (prev && !reAddable)
      fail(`${kind} ${id} は ${prev.status} のため登録し直せません`);
    table[id] = {
      status: "pending",
      files,
      deps,
      final,
      group: null,
      worktree: null,
      branch: null,
      commits: { base: null, head: null },
      attempts: 0
    };
    writeState(latest.statePath, latest.state);
    return ok({ statePath: latest.statePath, state: latest.state });
  }
  if (cmd === "step-update") {
    const kind = stepKind(flags);
    const id = flags.id;
    if (!id)
      fail("--id が必要です");
    const to = oneOf(flags, "status", STEP_STATUSES);
    for (const old of ["review", "review-summary"])
      if (old in flags)
        fail(`--${old} は 1.3 で廃止しました。単位ごとのタスクレビューは無くなったので、付けずに呼んでください`);
    const latest = load();
    const st = latest.state;
    if (TERMINAL.has(st.status))
      fail(`すでに終端状態です: ${st.status}`);
    const step = stepTable(st, kind)[id];
    if (!step)
      fail(`${kind} ${id} は登録されていません`);
    const accepts = STEP_TRANSITIONS[`${step.status}>${to}`];
    if (!accepts)
      fail(`${kind} ${id} は ${step.status} から ${to} へ遷移できません`);
    const unit = step.worktree === null ? null : path3.posix.basename(normalizeRel(step.worktree));
    const wantsSummary = subTarget !== null && step.status === "running" && to === "reviewing";
    if (subTarget && "report" in flags)
      fail("--sub を付けた step-update では --report を指定できません。報告は --summary <要約> で渡してください");
    if ("summary" in flags && !wantsSummary)
      fail(subTarget ? `--summary は、${kind} ${id} の ${step.status} から ${to} への遷移では指定できません` : "--summary は --sub を付けた step-update でだけ指定できます");
    if (wantsSummary) {
      const text = (flags.summary ?? "").trim();
      if (text === "")
        fail(`--summary が必要です。${kind} ${id} の報告の要約を1文以上で渡してください`);
      step.summary = text;
    }
    if (!subTarget && step.status === "running" && to === "reviewing")
      requireStepFile(root, latest, flags.report, {
        flag: "report",
        file: "report.md",
        pattern: /^report\.md$/,
        what: `${kind} ${id} の報告`,
        unit
      });
    const record = {};
    for (const name of STEP_RECORD_FLAGS) {
      if (!(name in flags))
        continue;
      if (subTarget)
        fail(`--${name} は --sub を付けた step-update では指定できません`);
      if (!accepts.includes(name))
        fail(`--${name} は ${step.status} から ${to} への遷移では指定できません`);
      if (!flags[name])
        fail(`--${name} に値が必要です`);
      record[name] = flags[name];
    }
    if (record.worktree && path3.isAbsolute(record.worktree))
      fail(`--worktree には repoRoot 相対のパスを渡してください: ${record.worktree}`);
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
            fail(`--worktree ${record.worktree} は ${k} ${otherId} がすでに記録しています`);
    }
    if (step.status === "failed" && to === "pending") {
      step.worktree = null;
      step.branch = null;
      step.commits = { base: null, head: null };
      delete step.summary;
    }
    if (record.worktree)
      step.worktree = record.worktree;
    if (record.branch)
      step.branch = record.branch;
    if (record.base)
      step.commits.base = record.base;
    if (record.head)
      step.commits.head = record.head;
    step.status = to;
    writeState(latest.statePath, st);
    return ok({ statePath: latest.statePath, state: st });
  }
  if (cmd === "waves") {
    const latest = load();
    if (TERMINAL.has(latest.state.status))
      fail(`すでに終端状態です: ${latest.state.status}`);
    const steps = latest.state.implement?.steps ?? {};
    let plan = { groups: [], final: [] };
    try {
      plan = planWaves(steps);
    } catch (e) {
      fail(e.message);
    }
    plan.groups.forEach((g, index) => {
      for (const id of g.steps)
        steps[id].group = { index, mode: g.mode };
    });
    plan.final.forEach((id, index) => {
      steps[id].group = { index, mode: "final" };
    });
    if (latest.state.implement)
      writeState(latest.statePath, latest.state);
    return ok(plan);
  }
  if (cmd === "doc-paths") {
    const dir = flags.dir ?? process.cwd();
    const p = resolveDocPaths(dir);
    const d = readDomainsResult(dir);
    process.stdout.write(`${JSON.stringify({ architecture: p.architecture, domains: d.domains, unreadable: d.unreadable, warnings: [...p.warnings, ...d.warnings] })}
`);
    return;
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
      testsDir = readCodielDirs(root).testsDir;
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
    if (TERMINAL.has(st.status))
      fail(`すでに終端状態です: ${st.status}`);
    if (st.phase !== "test-loop" && st.phase !== "fix-loop" || st.phases[st.phase].status !== "in_progress")
      fail(`set-test-edit は test-loop か fix-loop が in_progress のときだけ使えます(phase: ${st.phase}、status: ${st.phase ? st.phases[st.phase].status : "-"})`);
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
  fail(`不明なコマンド: ${cmd}`);
}

// src/codiel-state-cli.ts
main(process.argv.slice(2), findMainRoot(process.cwd()));
