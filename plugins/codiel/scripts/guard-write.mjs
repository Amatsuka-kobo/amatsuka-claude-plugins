#!/usr/bin/env node

// src/hooks/guard-write.ts
import fs5 from "node:fs";
import path5 from "node:path";

// src/codiel-state.ts
import fs3 from "node:fs";
import path3 from "node:path";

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
var DEFAULT_TESTS_DIR = "docs/codiel/tests";
var DEFAULT_RUNS_DIR = "docs/codiel/runs";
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
function normalizeRel(p) {
  return path3.posix.normalize(p.replaceAll("\\", "/")).replace(/\/+$/, "");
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

// src/hooks/guard-write.ts
var DOC_PHASES = /* @__PURE__ */ new Set([
  "intent",
  "discuss",
  "design",
  "test-spec",
  "dev-plan",
  "intent-sync"
]);
var CODE_PHASES2 = /* @__PURE__ */ new Set([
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
function toDomainMap(value) {
  if (value === null) return null;
  const map = /* @__PURE__ */ Object.create(null);
  for (const [name, globs] of Object.entries(value)) map[name] = globs;
  return map;
}
function hasDanglingLink(abs) {
  let cur = abs;
  for (; ; ) {
    try {
      if (!fs5.lstatSync(cur).isSymbolicLink()) return false;
      try {
        fs5.realpathSync(cur);
        return false;
      } catch {
        return true;
      }
    } catch {
      const parent = path5.dirname(cur);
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
      return path5.join(fs5.realpathSync(dir), rest);
    } catch {
      const parent = path5.dirname(dir);
      if (parent === dir) return abs;
      rest = path5.join(path5.basename(dir), rest);
      dir = parent;
    }
  }
}
function withDomainWarnings(reason, warnings) {
  if (warnings.length === 0) return reason;
  return `${reason}
[\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7\u306E\u8B66\u544A] ${warnings.join(" / ")}`;
}
function toPosix(p) {
  return p.replaceAll("\\", "/");
}
function normalizeRel2(p) {
  return path5.posix.normalize(toPosix(p)).replace(/\/+$/, "");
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
    if (!fs5.existsSync(dir)) return;
    for (const e of fs5.readdirSync(dir, { withFileTypes: true })) {
      const p = path5.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "spec.md")
        for (const t of frontmatterTests(fs5.readFileSync(p, "utf8")))
          found.add(normalizeRel2(t));
    }
  };
  walk(testsRoot);
  return found;
}
function worktreeElements(st, wtRel) {
  const tables = [
    ["implement.steps", st.implement?.steps],
    ["testCode.units", st.testCode?.units],
    ["testLoop.units", st.testLoop?.units]
  ];
  const hits = [];
  for (const [name, table] of tables)
    for (const [id, step] of Object.entries(table ?? {}))
      if (step.worktree && normalizeRel2(step.worktree) === wtRel)
        hits.push({ label: `${name}[${id}]`, step });
  return hits;
}
function intentParent(abs, content) {
  let text = "";
  try {
    text = fs5.readFileSync(abs, "utf8");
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
var CODIEL_CONFIG_RE = /[/\\]\.codiel[/\\]config\.json$/i;
function isUnder(p, dir) {
  const rel = path5.relative(dir, p);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${path5.sep}`) && !path5.isAbsolute(rel);
}
function raguelTarget(abs, mainRoot, withConfig) {
  const absReal = realpathOrAncestor(abs);
  if (withConfig && (CODIEL_CONFIG_RE.test(abs) || CODIEL_CONFIG_RE.test(absReal)))
    return ".codiel/config.json";
  const env = process.env.RAGUEL_CONFIG;
  if (env && withConfig) {
    const file = path5.resolve(env);
    if (abs === file || absReal === realpathOrAncestor(file))
      return `RAGUEL_CONFIG \u304C\u6307\u3059 ${file}`;
  }
  let casesDir;
  try {
    casesDir = resolveRaguelStore(mainRoot).casesDir;
  } catch {
    return null;
  }
  if (isUnder(abs, casesDir) || isUnder(absReal, realpathOrAncestor(casesDir)))
    return `casesDir ${casesDir} \u306E\u914D\u4E0B`;
  return null;
}
try {
  const input = await readStdin();
  const cwd = input.cwd ?? process.cwd();
  const filePath = input.tool_input?.file_path;
  if (!filePath) pass();
  const abs = path5.resolve(cwd, filePath);
  const STATE_JSON_PATH_RE = /[/\\]\.codiel[/\\]runs[/\\].+[/\\](state\.json|archive[/\\][^/\\]+\.json)$/i;
  const isStateFile = (p) => path5.basename(p) === "state.json" || path5.basename(path5.dirname(p)) === "archive" && p.endsWith(".json");
  const mainRoot = findMainRoot(cwd);
  const runsDirs = [
    path5.join(mainRoot, ".codiel", "runs"),
    resolvePhysicalPath(mainRoot, path5.join(".codiel", "runs"))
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
  if (run || unfinishedRuns(mainRoot).length > 0) {
    const target = raguelTarget(abs, mainRoot, run !== null);
    if (target)
      emit(
        "deny",
        `Raguel \u306E\u8A2D\u5B9A\u3068\u8A18\u9332(${target})\u306F\u66F8\u304D\u63DB\u3048\u3089\u308C\u307E\u305B\u3093\u3002\u8A18\u9332\u306F\u7D42\u308F\u3063\u3066\u3044\u306A\u3044 run(active\u30FBawaiting_human\u30FBawaiting_outcome\u30FBstopped)\u304C\u3042\u308B\u9593\u3001\u8A2D\u5B9A\u306F run \u304C active\u30FBawaiting_human \u306E\u9593\u5B88\u308A\u307E\u3059\u3002\u30B2\u30FC\u30C8\u306E\u507D\u88C5\u3092\u9632\u3050\u305F\u3081\u3067\u3059\u3002\u5909\u66F4\u3059\u308B\u3068\u304D\u306F\u3001\u5229\u7528\u8005\u304C\u81EA\u5206\u3067\u5909\u66F4\u3057\u3066\u304F\u3060\u3055\u3044`
      );
  }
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
        `\u30B5\u30D6 intent ${sub.slug} \u306E state \u3092\u8AAD\u3081\u306A\u3044\u305F\u3081\u3001\u66F8\u304D\u8FBC\u307F\u3092\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093(${e.message})`
      );
    }
    if (typeof st !== "object" || st === null || typeof st.phases !== "object" || st.phases === null || st.phase !== null && typeof st.phases[st.phase] !== "object")
      emit(
        "ask",
        `\u30B5\u30D6 intent ${sub.slug} \u306E state \u306E\u5F62\u304C\u6B20\u3051\u3066\u3044\u308B\u305F\u3081\u3001\u66F8\u304D\u8FBC\u307F\u3092\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093`
      );
    if (st.status !== "active")
      emit(
        "ask",
        `\u30B5\u30D6 intent ${sub.slug} \u306F\u9032\u884C\u4E2D\u3067\u306F\u3042\u308A\u307E\u305B\u3093(status: ${st.status})\u3002worktree \u3078\u306E\u66F8\u304D\u8FBC\u307F\u306F\u3001\u4EBA\u306E\u5224\u65AD\u306E\u5F8C\u306B\u518D\u958B\u3057\u3066\u304B\u3089\u884C\u3044\u307E\u3059`
      );
  }
  const phase = st.phase;
  const repoRoot = findRepoRoot(mainRoot);
  const mainReal = realpathOrAncestor(mainRoot);
  const absReal = realpathOrAncestor(abs);
  const wt = WORKTREE_REL_RE.exec(toPosix(path5.relative(mainReal, absReal)));
  const worktreeRoot = wt ? path5.join(mainReal, wt[1]) : null;
  const codielRel = wt ? wt[2] ?? "" : toPosix(path5.relative(mainRoot, abs));
  const repoRel = wt ? wt[2] ?? "" : toPosix(path5.relative(repoRoot, absReal));
  if (sub && phase === null)
    emit(
      "ask",
      `\u30B5\u30D6 intent ${sub.slug} \u306F\u3001\u307E\u3060\u30D5\u30A7\u30FC\u30BA\u3092\u59CB\u3081\u3066\u3044\u307E\u305B\u3093\u3002worktree \u3078\u306E\u66F8\u304D\u8FBC\u307F\u306F\u3001start-phase \u306E\u5F8C\u306B\u884C\u3044\u307E\u3059`
    );
  if (run.state.mode === "workflow") {
    if (/(^|[\\/])\.\.([\\/]|$)/.test(filePath))
      emit(
        "ask",
        `${filePath} \u306F .. \u3092\u542B\u307F\u307E\u3059\u3002\u66F8\u304D\u8FBC\u307F\u5148\u3092\u5224\u5B9A\u3067\u304D\u306A\u3044\u306E\u3067\u3001.. \u306E\u7121\u3044\u30D1\u30B9\u3067\u66F8\u3044\u3066\u304F\u3060\u3055\u3044`
      );
    if (hasDanglingLink(abs))
      emit(
        "ask",
        `${toPosix(path5.relative(mainRoot, abs))} \u306F\u3001\u6307\u3059\u5148\u306E\u7121\u3044 symlink \u3092\u901A\u308A\u307E\u3059\u3002\u66F8\u304D\u8FBC\u307F\u5148\u3092\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093`
      );
    const logical = WORKTREE_REL_RE.exec(toPosix(path5.relative(mainRoot, abs)));
    if (logical && (!wt || wt[1] !== logical[1]))
      emit(
        "ask",
        `${toPosix(path5.relative(mainRoot, abs))} \u306F\u3001symlink \u3092\u901A\u3057\u3066 worktree \u306E\u5916\u3092\u6307\u3057\u3066\u3044\u307E\u3059`
      );
  }
  if (!sub && run.state.intent === repoRel) pass();
  if (run.state.mode === "workflow") {
    if ((run.state.subs ?? []).some((e) => e.intent === repoRel)) pass();
    if (!sub && (run.state.phase === "intent" || run.state.phase === "discuss") && /^docs\/intents\/[^/]+\.md$/.test(repoRel) && intentParent(abs, input.tool_input?.content) === run.state.runId)
      pass();
    const realRel = toPosix(path5.relative(mainReal, absReal));
    if (!sub && (wt !== null || !realRel.startsWith(".codiel/")) && realRel !== ".." && !realRel.startsWith("../") && !path5.isAbsolute(realRel) && (run.state.waits ?? []).some((w) => w.id.startsWith("workflow-")))
      emit(
        "ask",
        `Workflow \u306E\u5B9F\u884C\u4E2D(\u5F85\u3061: ${(run.state.waits ?? []).map((w) => w.id).join(", ")})\u306B\u3001\u9032\u884C\u4E2D\u306E\u30B5\u30D6 intent \u306E worktree \u306E\u5916\u306E ${realRel} \u3078\u66F8\u304D\u8FBC\u3082\u3046\u3068\u3057\u3066\u3044\u307E\u3059`
      );
  }
  let config = null;
  let configError = "";
  try {
    config = readCodielConfig(mainRoot);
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
      `intent \u6587\u66F8(${repoRel})\u3078\u306E\u66F8\u304D\u8FBC\u307F\u306F\u3053\u306E\u30D5\u30A7\u30FC\u30BA\u3067\u306F\u60F3\u5B9A\u3057\u3066\u3044\u307E\u305B\u3093(\u73FE\u5728\u306E\u30D5\u30A7\u30FC\u30BA: ${phase})`
    );
  }
  if (DOC_PHASES.has(phase)) {
    if (codielRel.startsWith(".codiel/") || codielRel.startsWith("docs/"))
      pass();
    if (config && (underDir(repoRel, config.testsDir) || underDir(repoRel, config.runsDir)))
      pass();
    emit(
      "ask",
      `\u6587\u66F8\u30D5\u30A7\u30FC\u30BA(${phase})\u4E2D\u306B\u30B3\u30FC\u30C9\u9818\u57DF ${codielRel} \u3078\u66F8\u304D\u8FBC\u3082\u3046\u3068\u3057\u3066\u3044\u307E\u3059`
    );
  }
  if (CODE_PHASES2.has(phase)) {
    if (TEST_GUARD_PHASES.has(phase)) {
      if (!config)
        emit(
          "ask",
          `.codiel/config.json \u304C\u4E0D\u6B63\u306A\u305F\u3081\u3001${phase} \u4E2D\u306E\u66F8\u304D\u8FBC\u307F\u304C\u30C6\u30B9\u30C8\u306E\u4FDD\u8B77\u306B\u5F53\u305F\u308B\u304B\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093(${configError})`
        );
      const testsDir = config.testsDir;
      const testEdit = phase === "fix-loop" && st.testEdit === true;
      if (!testEdit && (underDir(repoRel, testsDir) && /(^|\/)(spec|cases)\.md$/.test(repoRel) || // サブの test-code が記録したテストは、マージの前はサブの worktree にしか無い
      recordedTests(
        path5.join(sub && worktreeRoot ? worktreeRoot : repoRoot, testsDir)
      ).has(repoRel)))
        emit(
          "ask",
          `\u30C6\u30B9\u30C8(${repoRel})\u306E\u5909\u66F4\u306F test-spec \u3068 test-code \u30D5\u30A7\u30FC\u30BA\u306E\u62C5\u5F53\u3067\u3059(${phase} \u4E2D\u306E\u5909\u66F4\u306F\u6539\u7AC4\u306E\u7591\u3044)`
        );
    }
    if (!config)
      emit(
        "ask",
        `.codiel/config.json \u304C\u4E0D\u6B63\u306A\u305F\u3081\u3001${phase} \u4E2D\u306E\u66F8\u304D\u8FBC\u307F\u304C run \u306E\u6587\u66F8(runsDir)\u306B\u5F53\u305F\u308B\u304B\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093(${configError})`
      );
    if (underDir(repoRel, config.runsDir) && !isE2eReport(repoRel, config.testsDir))
      emit(
        "ask",
        `run \u306E\u6587\u66F8(${repoRel})\u306F\u6587\u66F8\u30D5\u30A7\u30FC\u30BA\u3067\u66F8\u304D\u307E\u3059(${phase} \u4E2D\u306E\u5909\u66F4\u306F\u60F3\u5B9A\u5916)`
      );
    let domain = st.domain;
    if (worktreeRoot && !sub) {
      const wtRel = normalizeRel2(path5.relative(repoRoot, worktreeRoot));
      const hits = worktreeElements(run.state, wtRel);
      if (hits.length >= 2)
        emit(
          "ask",
          `worktree ${wtRel} \u3092\u8A18\u9332\u3057\u305F\u8981\u7D20\u304C ${hits.length} \u500B\u3042\u308A(${hits.map((h) => h.label).join(", ")})\u3001\u5883\u754C\u306B\u4F7F\u3046\u30C9\u30E1\u30A4\u30F3\u3092 1 \u3064\u306B\u6C7A\u3081\u3089\u308C\u307E\u305B\u3093(worktree \u306E\u30D1\u30B9\u306F run \u306E\u4E2D\u3067\u4E00\u610F\u306E\u306F\u305A\u3067\u3059)`
        );
      domain = hits[0]?.step.domain ?? null;
    }
    if (domain && !codielRel.startsWith(".codiel/") && !isE2eReport(repoRel, config.testsDir)) {
      const cwdWt = WORKTREE_REL_RE.exec(
        toPosix(path5.relative(mainReal, realpathOrAncestor(cwd)))
      );
      const docStart = cwdWt ? path5.join(repoRoot, cwdWt[2] ?? "") : cwd;
      const mainDocRoot = findDocRoot(docStart);
      const docRoot = worktreeRoot ? path5.join(worktreeRoot, path5.relative(repoRoot, mainDocRoot)) : mainDocRoot;
      const docRel = toPosix(path5.relative(docRoot, absReal));
      const {
        domains: rawDomains,
        warnings,
        unreadable
      } = readDomainsResult(docStart);
      if (unreadable === "outside_root")
        emit(
          "ask",
          `\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7\u3092\u8AAD\u3081\u306A\u3044\u305F\u3081\u3001${docRel} \u3078\u306E\u66F8\u304D\u8FBC\u307F\u304C\u62C5\u5F53\u7BC4\u56F2\u5185\u304B\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093(${warnings.join(" ")})`
        );
      const domains = toDomainMap(rawDomains);
      if (domains) {
        const globs = domains[domain];
        if (!globs)
          emit(
            "ask",
            withDomainWarnings(
              `\u30C9\u30E1\u30A4\u30F3 ${domain} \u304C ARCHITECTURE \u306E\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7\u306B\u7121\u3044\u305F\u3081\u3001${docRel} \u3078\u306E\u66F8\u304D\u8FBC\u307F\u304C\u62C5\u5F53\u7BC4\u56F2\u5185\u304B\u5224\u5B9A\u3067\u304D\u307E\u305B\u3093(\u30C9\u30E1\u30A4\u30F3\u540D\u306E\u8AA4\u308A\u3001\u307E\u305F\u306F\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7\u306E\u8A18\u8FF0\u6F0F\u308C)`,
              warnings
            )
          );
        if (!globs.some((g) => globToRegExp(g).test(docRel)))
          emit(
            "ask",
            withDomainWarnings(
              `${docRel} \u306F\u30C9\u30E1\u30A4\u30F3 ${domain} \u306E\u62C5\u5F53\u7BC4\u56F2\u5916\u3067\u3059(${domain} \u306E\u7BC4\u56F2: ${globs.join(", ")})`,
              warnings
            )
          );
      }
    }
    pass();
  }
  if (codielRel.startsWith(".codiel/")) pass();
  emit("ask", `\u30D5\u30A7\u30FC\u30BA ${phase} \u4E2D\u306E ${codielRel} \u3078\u306E\u66F8\u304D\u8FBC\u307F\u306F\u60F3\u5B9A\u5916\u3067\u3059`);
} catch (e) {
  emit(
    "ask",
    `guard-write \u306E\u5185\u90E8\u30A8\u30E9\u30FC(\u30D5\u30A7\u30A4\u30EB\u30AF\u30ED\u30FC\u30BA\u30C9): ${e.message}`
  );
}
export {
  isE2eReport
};
