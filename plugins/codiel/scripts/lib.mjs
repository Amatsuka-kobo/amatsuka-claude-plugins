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
function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
        if (glob[i + 1] === "/") i++;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}
var DOC_CONFIG_FILENAME = "metatron.config.json";
var DOC_CONFIG_SUPPORTED_VERSION = 1;
var ARCHITECTURE_PATH = "ARCHITECTURE.md";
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
    if (!fs.statSync(real).isFile()) return null;
  } catch {
    return null;
  }
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  let fd;
  try {
    fd = fs.openSync(real, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0));
  } catch (error) {
    if (error.code === "ELOOP") return null;
    throw error;
  }
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!opened.isFile() || !isOpenedAt(real, fd, opened)) return null;
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}
function isOpenedAt(real, fd, opened) {
  try {
    const now = fs.statSync(real, { bigint: true });
    return now.dev === opened.dev && now.ino === opened.ino && fs.realpathSync(real) === real && // 上の2つは別々の時点のパスを見る。間で親のディレクトリを戻されると両方を通る。
    (process.platform !== "linux" || fs.readlinkSync(`/proc/self/fd/${fd}`) === real);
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
      if (segment === "" || segment === ".") continue;
      if (segment === "..") {
        if (missing) throw new Error("ENOENT");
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
      if (links > 40) throw new Error("ELOOP");
      const link = fs.readlinkSync(next);
      const linkRoot = path.parse(link).root;
      if (linkRoot !== "") resolved = path.resolve(linkRoot);
      const parts = link.slice(linkRoot.length).split(LINK_SEPARATOR);
      for (let k = parts.length - 1; k >= 0; k--)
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
function findDocRoot(startDir) {
  const start = realpathOrSelf(path.resolve(startDir ?? process.cwd()));
  if (hasDocConfig(start)) return start;
  const top = gitToplevel(start);
  let dir = start;
  while (true) {
    if (hasDocConfig(dir)) return dir;
    if (top ? dir === top : existsGit(dir)) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (top) return top;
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
    warnings.push(`${label} \u304C\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u3067\u306A\u3044\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`);
    return null;
  }
  const value = normalizeSeparators(raw);
  if (looksAbsolute(value)) {
    warnings.push(`${label} \u304C\u7D76\u5BFE\u30D1\u30B9(${raw})\u306E\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`);
    return null;
  }
  const absolute = path.resolve(docRoot, value);
  const relative = path.relative(docRoot, absolute);
  const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  if (escapes) {
    warnings.push(
      `${label} \u304C\u30EB\u30FC\u30C8\u5916(${raw})\u3092\u6307\u3059\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`
    );
    return null;
  }
  return absolute;
}
function resolveFolderArchitectures(docRoot, raw, warnings) {
  if (raw === void 0) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const root = path.resolve(docRoot, ARCHITECTURE_PATH);
  const result = [];
  items.forEach((item, index) => {
    const label = Array.isArray(raw) ? `paths.architecture[${index}]` : "paths.architecture";
    const absolute = resolveConfiguredPath(docRoot, item, label, warnings);
    if (absolute === null) return;
    if (path.basename(absolute) !== ARCHITECTURE_PATH) {
      warnings.push(
        `${label} \u306E\u30D5\u30A1\u30A4\u30EB\u540D\u304C ${ARCHITECTURE_PATH} \u3067\u306A\u3044(${String(item)})\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`
      );
      return;
    }
    if (absolute === root || result.includes(absolute)) return;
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
  if (raw === void 0) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const result = [];
  for (const item of items) {
    const absolute = resolveConfiguredPath(docRoot, item, "", []);
    if (absolute === null) continue;
    if (path.basename(absolute) === ARCHITECTURE_PATH) continue;
    if (!result.includes(absolute)) result.push(absolute);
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
  if (candidates.length === 0) return;
  const names = candidates.map((p) => path.relative(docRoot, p).split(path.sep).join("/")).join("\u30FB");
  warnings.push(
    `ARCHITECTURE \u306E\u6B63\u672C\u306F ${ARCHITECTURE_PATH} \u3067\u3059\u3002${names} \u3092 /metatron:update \u3067 ${ARCHITECTURE_PATH} \u3078\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
  );
}
function fallbackDocRoot(startDir) {
  try {
    return path.resolve(startDir ?? process.cwd());
  } catch {
    return startDir ?? ".";
  }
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
    } catch {
    }
    const outside = isLink && !targetInsideDocRoot(configPath, docRoot);
    if (outside || existsSafe(configPath)) {
      const text = outside ? null : readTextInside(configPath, docRoot);
      if (text === null) {
        warnings.push(
          "\u8A2D\u5B9A\u30D5\u30A1\u30A4\u30EB\u306E\u5B9F\u4F53\u304C\u3001\u305D\u306E\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u306B\u3042\u308B\u304B\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306A\u3044\u305F\u3081\u3001\u8AAD\u307E\u305A\u306B\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002"
        );
      } else {
        parsed = JSON.parse(text);
        parseOk = true;
      }
    }
  } catch {
    warnings.push("\u8A2D\u5B9A\u3092\u8AAD\u3081\u306A\u304B\u3063\u305F\u305F\u3081\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002");
  }
  let source;
  if (parseOk) {
    if (isPlainObject(parsed)) {
      source = parsed;
    } else {
      warnings.push(
        "\u8A2D\u5B9A\u306E\u30C8\u30C3\u30D7\u30EC\u30D9\u30EB\u304C\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u306A\u3044\u305F\u3081\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002"
      );
    }
  }
  if (source !== void 0) {
    const version = source.version;
    if (version !== void 0 && version !== DOC_CONFIG_SUPPORTED_VERSION) {
      warnings.push(
        `\u8A2D\u5B9A\u306E version(${JSON.stringify(version)})\u304C\u672A\u77E5\u306E\u305F\u3081\u3001\u5168\u9805\u76EE\u306B\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002`
      );
      source = void 0;
    }
  }
  const pathsRaw = source?.paths;
  const paths = isPlainObject(pathsRaw) ? pathsRaw : void 0;
  if (pathsRaw !== void 0 && paths === void 0) {
    warnings.push(
      "paths \u304C\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u306A\u3044\u305F\u3081\u3001\u6587\u66F8\u30D1\u30B9\u306B\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002"
    );
  }
  const injection = source?.injection;
  if (isPlainObject(injection) && injection.excludeAgentTypes !== void 0) {
    const raw = injection.excludeAgentTypes;
    if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string" || v.trim() === "")) {
      warnings.push(
        "injection.excludeAgentTypes \u304C\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u306E\u914D\u5217\u3067\u306A\u3044\u305F\u3081\u3001\u7121\u8996\u3057\u307E\u3059\u3002"
      );
    }
  }
  return { docRoot, paths, warnings };
}
function resolveDocPaths(startDir) {
  const { docRoot, paths, warnings } = loadPathsConfig(startDir);
  const folders = resolveFolderArchitectures(
    docRoot,
    paths?.architecture,
    warnings
  );
  migrationWarning(
    docRoot,
    folders,
    warnings,
    renamedFolders(docRoot, paths?.architecture)
  );
  return {
    docRoot,
    architecture: path.resolve(docRoot, ARCHITECTURE_PATH),
    warnings
  };
}
var DOMAINS_MARKER = "metatron:domains";
var FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
var FENCE_CLOSE_RE = /^ {0,3}(`+|~+)[ \t]*$/;
function isDomainsInfo(info) {
  const tokens = info.trim().split(/[ \t]+/).filter(Boolean);
  return tokens.length === 2 && tokens[0] === "json" && tokens[1] === DOMAINS_MARKER;
}
function findDomainsBlocks(text) {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  const blocks = [];
  const warnings = [];
  let fence = null;
  let isTarget = false;
  let openIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i];
    if (fence) {
      const m = FENCE_CLOSE_RE.exec(t);
      if (m && m[1][0] === fence.char && m[1].length >= fence.count) {
        if (isTarget)
          blocks.push({
            content: lines.slice(openIndex + 1, i).join("\n"),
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
      content: lines.slice(openIndex + 1).join("\n"),
      closed: false
    });
  if (blocks.length > 1)
    warnings.push(
      `\`${DOMAINS_MARKER}\` \u30D6\u30ED\u30C3\u30AF\u304C ${blocks.length} \u500B\u3042\u308A\u307E\u3059\u3002\u6700\u521D\u306E\u3082\u306E\u3060\u3051\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002`
    );
  if (blocks.length > 0 && !blocks[0].closed)
    warnings.push(
      `\`${DOMAINS_MARKER}\` \u30D6\u30ED\u30C3\u30AF\u304C\u9589\u3058\u3066\u3044\u307E\u305B\u3093\u3002\u30D5\u30A1\u30A4\u30EB\u7D42\u7AEF\u307E\u3067\u3092\u5185\u5BB9\u3068\u3057\u3066\u6271\u3044\u307E\u3057\u305F\u3002`
    );
  else if (fence !== null)
    warnings.push(
      `\`${DOMAINS_MARKER}\` \u306E\u8D70\u67FB\u4E2D\u306B\u9589\u3058\u3066\u3044\u306A\u3044\u30B3\u30FC\u30C9\u30D5\u30A7\u30F3\u30B9\u3092\u691C\u51FA\u3057\u307E\u3057\u305F\u3002\u30DE\u30FC\u30AB\u30FC\u304C\u30D5\u30A7\u30F3\u30B9\u5185\u306B\u53D6\u308A\u8FBC\u307E\u308C\u3066\u3044\u306A\u3044\u304B\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    );
  return { block: blocks[0] ?? null, warnings };
}
function validateDomainsValue(value) {
  if (!isPlainObject(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0) return null;
  for (const [, globs] of entries) {
    if (!Array.isArray(globs) || globs.length === 0) return null;
    if (globs.some((g) => typeof g !== "string")) return null;
  }
  return value;
}
var OUTSIDE_ARCHITECTURE_WARNING = "ARCHITECTURE.md \u306E\u5B9F\u4F53\u304C\u3001metatron.config.json \u306E\u3042\u308B\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u306B\u3042\u308B\u304B\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306A\u3044\u305F\u3081\u3001\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7\u3092\u8AAD\u307F\u307E\u305B\u3093\u3067\u3057\u305F\u3002";
function readDomainsResult(startDir) {
  try {
    const { docRoot, architecture } = resolveDocPaths(startDir);
    if (!targetInsideDocRoot(architecture, docRoot))
      return {
        domains: null,
        warnings: [OUTSIDE_ARCHITECTURE_WARNING],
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
        warnings: [OUTSIDE_ARCHITECTURE_WARNING],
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
export {
  ARCHITECTURE_PATH,
  DOC_CONFIG_FILENAME,
  DOC_CONFIG_SUPPORTED_VERSION,
  DOMAINS_MARKER,
  LEGACY_ARCHITECTURE_PATH,
  emit,
  findDocRoot,
  findMainRoot,
  findProjectRoot,
  findRepoRoot,
  ghPostPhaseProblem,
  gitToplevel,
  globToRegExp,
  pass,
  pushPhaseProblem,
  readDomains,
  readDomainsResult,
  readStdin,
  resolveDocPaths,
  resolvePhysicalPath,
  subForPath
};
