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
    return fs.realpathSync(dir);
  } catch {
    return dir;
  }
}
function readTextInside(configPath, docRoot) {
  let real;
  try {
    real = fs.realpathSync(configPath);
    const relative = path.relative(fs.realpathSync(docRoot), real);
    if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      return null;
    }
    if (!fs.statSync(real).isFile())
      return null;
  } catch {
    return null;
  }
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  let fd;
  try {
    fd = fs.openSync(real, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0));
  } catch (error) {
    if (error.code === "ELOOP")
      return null;
    throw error;
  }
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!opened.isFile() || !isOpenedAt(real, fd, opened))
      return null;
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}
function isOpenedAt(real, fd, opened) {
  try {
    const now = fs.statSync(real, { bigint: true });
    return now.dev === opened.dev && now.ino === opened.ino && fs.realpathSync(real) === real && (process.platform !== "linux" || fs.readlinkSync(`/proc/self/fd/${fd}`) === real);
  } catch {
    return false;
  }
}
var LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/;
function targetInsideDocRoot(target, docRoot) {
  const resolve = (p) => {
    const absolute = path.resolve(p);
    let resolved = path.parse(absolute).root;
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
        resolved = path.dirname(resolved);
        continue;
      }
      const next = path.join(resolved, segment);
      if (missing) {
        resolved = next;
        continue;
      }
      let stat;
      try {
        stat = fs.lstatSync(next);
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
      const link = fs.readlinkSync(next);
      const linkRoot = path.parse(link).root;
      if (linkRoot !== "")
        resolved = path.resolve(linkRoot);
      const parts = link.slice(linkRoot.length).split(LINK_SEPARATOR);
      for (let k = parts.length - 1;k >= 0; k--)
        pending.push(parts[k]);
    }
    return resolved;
  };
  try {
    const relative = path.relative(fs.realpathSync(docRoot), resolve(target));
    return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}
function existsSafe(target) {
  try {
    return fs.existsSync(target);
  } catch {
    return false;
  }
}
function hasDocConfig(dir) {
  return existsSafe(path.join(dir, DOC_CONFIG_FILENAME));
}
function existsGit(dir) {
  return existsSafe(path.join(dir, ".git"));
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
function findDocRoot(startDir) {
  const start = realpathOrSelf(path.resolve(startDir ?? process.cwd()));
  if (hasDocConfig(start))
    return start;
  const top = gitToplevel(start);
  let dir = start;
  while (true) {
    if (hasDocConfig(dir))
      return dir;
    if (top ? dir === top : existsGit(dir))
      break;
    const parent = path.dirname(dir);
    if (parent === dir)
      break;
    dir = parent;
  }
  if (top)
    return top;
  return start;
}
function findRepoRoot(startDir) {
  const start = realpathOrSelf(path.resolve(startDir));
  return gitToplevel(start) ?? start;
}
function normalizeSeparators(value) {
  return value.replace(/\\/g, "/");
}
function looksAbsolute(value) {
  return path.isAbsolute(value) || /^[A-Za-z]:\//.test(value) || value.startsWith("//");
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
  const absolute = path.resolve(docRoot, value);
  const relative = path.relative(docRoot, absolute);
  const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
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
  const root = path.resolve(docRoot, ARCHITECTURE_PATH);
  const result = [];
  items.forEach((item, index) => {
    const label = Array.isArray(raw) ? `paths.architecture[${index}]` : "paths.architecture";
    const absolute = resolveConfiguredPath(docRoot, item, label, warnings);
    if (absolute === null)
      return;
    if (path.basename(absolute) !== ARCHITECTURE_PATH) {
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
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}
function sameFile(a, b) {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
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
    const name = path.basename(absolute);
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
  const root = path.resolve(docRoot, ARCHITECTURE_PATH);
  const legacy = path.resolve(docRoot, LEGACY_ARCHITECTURE_PATH);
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
  const names = candidates.map((p) => path.relative(docRoot, p).split(path.sep).join("/")).join("・");
  warnings.push(`ARCHITECTURE の正本は ${ARCHITECTURE_PATH} です。${names} を /metatron:update で ${ARCHITECTURE_PATH} へ移してください。`);
}
function fallbackDocRoot(startDir) {
  try {
    return path.resolve(startDir ?? process.cwd());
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
  const configPath = path.join(docRoot, DOC_CONFIG_FILENAME);
  let parsed;
  let parseOk = false;
  try {
    let isLink = false;
    try {
      isLink = fs.lstatSync(configPath).isSymbolicLink();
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
  const architecture = path.resolve(docRoot, document);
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
  return `${path.basename(architecture)} の実体が、metatron.config.json のあるフォルダの外にあるか通常のファイルでないため、ドメインマップを読みませんでした。`;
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
    if (!fs.existsSync(architecture))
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
function readDomains(startDir) {
  return readDomainsResult(startDir).domains;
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
  DOC_CONFIG_FILENAME,
  DOC_CONFIG_SUPPORTED_VERSION,
  DOMAINS_MARKER,
  LEGACY_ARCHITECTURE_PATH,
  NOTIFY_HUMAN,
  STATE_JSON_PATH_RE,
  emit,
  findDocRoot,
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
  readDomains,
  readDomainsResult,
  readStdin,
  resolveDocPaths,
  resolvePhysicalPath,
  subForPath
};
