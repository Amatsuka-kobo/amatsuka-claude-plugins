#!/usr/bin/env node

// src/guard-docs.ts
import fs3 from "node:fs";
import path3 from "node:path";
import { fileURLToPath } from "node:url";

// src/lib/config.ts
import { spawnSync } from "node:child_process";
import fs2 from "node:fs";
import path2 from "node:path";

// src/lib/inside-root.ts
import fs from "node:fs";
import path from "node:path";
function realFileInside(file, root) {
  try {
    const real = fs.realpathSync(file);
    const relative = path.relative(fs.realpathSync(root), real);
    const inside = fs.statSync(real).isFile() && relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    return inside ? real : null;
  } catch {
    return null;
  }
}
function readRealFile(real) {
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
    return fs.readFileSync(fd);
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
function errno(code, message) {
  const err = new Error(`${code}: ${message}`);
  err.code = code;
  return err;
}
var LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/;
function resolveLoose(p) {
  const absolute = path.resolve(p);
  let resolved = path.parse(absolute).root;
  const pending = absolute.slice(resolved.length).split(LINK_SEPARATOR).reverse();
  let missing = false;
  let links = 0;
  while (pending.length > 0) {
    const segment = pending.pop();
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (missing) {
        throw errno("ENOENT", `no such directory before '..', '${resolved}'`);
      }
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
    if (links > 40) {
      throw errno("ELOOP", `too many symbolic links encountered, '${p}'`);
    }
    const link = fs.readlinkSync(next);
    const linkRoot = path.parse(link).root;
    if (linkRoot !== "") resolved = path.resolve(linkRoot);
    const parts = link.slice(linkRoot.length).split(LINK_SEPARATOR);
    for (let k = parts.length - 1; k >= 0; k--) pending.push(parts[k]);
  }
  return resolved;
}
function pathInside(p, root) {
  try {
    const relative = path.relative(fs.realpathSync(root), resolveLoose(p));
    return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}

// src/lib/config.ts
var CONFIG_FILENAME = "metatron.config.json";
var SUPPORTED_VERSION = 1;
var ARCHITECTURE_PATH = "ARCHITECTURE.md";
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
function hasConfigFile(dir) {
  try {
    return fs2.existsSync(path2.join(dir, CONFIG_FILENAME));
  } catch {
    return false;
  }
}
function existsGit(dir) {
  try {
    return fs2.existsSync(path2.join(dir, ".git"));
  } catch {
    return false;
  }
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
    return path2.resolve(out);
  } catch {
    return null;
  }
}
function findDocRoot(startDir) {
  const start = realpathOrSelf(path2.resolve(startDir ?? process.cwd()));
  if (hasConfigFile(start)) return start;
  const top = gitToplevel(start);
  let dir = start;
  while (true) {
    if (hasConfigFile(dir)) return dir;
    if (top ? dir === top : existsGit(dir)) break;
    const parent = path2.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (top) return top;
  return start;
}
function normalizeSeparators(value) {
  return value.replace(/\\/g, "/");
}
function looksAbsolute(value) {
  return path2.isAbsolute(value) || /^[A-Za-z]:\//.test(value) || value.startsWith("//");
}
function toPosix(value) {
  return value.split(path2.sep).join("/");
}
function resolveConfiguredPath(docRoot, raw, label, warnings) {
  if (typeof raw !== "string" || raw.trim() === "") {
    warnings.push(`${label} \u304C\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u3067\u306A\u3044\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`);
    return null;
  }
  const value = normalizeSeparators(raw);
  if (looksAbsolute(value)) {
    warnings.push(
      `${label} \u304C\u7D76\u5BFE\u30D1\u30B9(${raw})\u306E\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002\u30DE\u30B7\u30F3\u56FA\u6709\u306E\u7D76\u5BFE\u30D1\u30B9\u306F\u30EA\u30DD\u30B8\u30C8\u30EA\u306E\u53EF\u642C\u6027\u3092\u5931\u308F\u305B\u308B\u305F\u3081\u53D7\u3051\u4ED8\u3051\u307E\u305B\u3093\u3002`
    );
    return null;
  }
  const absolute = path2.resolve(docRoot, value);
  const relative = path2.relative(docRoot, absolute);
  const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path2.sep}`) || path2.isAbsolute(relative);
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
  const root = path2.resolve(docRoot, ARCHITECTURE_PATH);
  const result = [];
  items.forEach((item, index) => {
    const label = Array.isArray(raw) ? `paths.architecture[${index}]` : "paths.architecture";
    const absolute = resolveConfiguredPath(docRoot, item, label, warnings);
    if (absolute === null) return;
    if (path2.basename(absolute) !== ARCHITECTURE_PATH) {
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
function renamedFolders(docRoot, raw) {
  if (raw === void 0) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const result = [];
  for (const item of items) {
    const absolute = resolveConfiguredPath(docRoot, item, "", []);
    if (absolute === null) continue;
    if (path2.basename(absolute) === ARCHITECTURE_PATH) continue;
    if (!result.includes(absolute)) result.push(absolute);
  }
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
function migrationWarning(docRoot, folders, warnings, renamed = []) {
  const root = path2.resolve(docRoot, ARCHITECTURE_PATH);
  const legacy = path2.resolve(docRoot, LEGACY_ARCHITECTURE_PATH);
  const rootExists = isFileSafe(root);
  const parts = [];
  const candidates = [];
  if (isFileSafe(legacy) && !folders.includes(legacy) && ![root, ...folders].some((p) => isFileSafe(p) && sameFile(legacy, p))) {
    candidates.push(legacy);
    parts.push(
      `${LEGACY_ARCHITECTURE_PATH} \u3092 /metatron:update \u3067 ${ARCHITECTURE_PATH} \u3078\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002docs/ \u306E\u30D5\u30A9\u30EB\u30C0\u306E\u6587\u66F8\u3068\u3057\u3066\u6B8B\u3059\u306A\u3089 metatron.config.json \u306E paths.architecture \u306B\u6319\u3052\u307E\u3059\u3002`
    );
  }
  if (!rootExists) {
    const listed = [...folders, ...renamed].filter((p) => isFileSafe(p));
    if (listed.length > 0) {
      candidates.push(...listed);
      const names = listed.map((p) => toPosix(path2.relative(docRoot, p))).join("\u30FB");
      parts.push(
        `\u6B63\u672C\u306E ${ARCHITECTURE_PATH} \u304C\u3042\u308A\u307E\u305B\u3093\u3002${names} \u306E\u3046\u3061\u6B63\u672C\u306B\u3059\u308B\u3082\u306E\u3092 /metatron:update \u3067 ${ARCHITECTURE_PATH} \u3078\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
      );
    }
  }
  if (parts.length > 0) warnings.push(parts.join(""));
  return candidates.map((p) => toPosix(path2.relative(docRoot, p)));
}
function resolveExcludeAgentTypes(source, warnings) {
  const injection = source?.injection;
  if (!isPlainObject(injection)) return [];
  const raw = injection.excludeAgentTypes;
  if (raw === void 0) return [];
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string" || v.trim() === "")) {
    warnings.push(
      "injection.excludeAgentTypes \u304C\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u306E\u914D\u5217\u3067\u306A\u3044\u305F\u3081\u3001\u7121\u8996\u3057\u307E\u3059\u3002"
    );
    return [];
  }
  return [...new Set(raw.map((v) => v.trim()))];
}
function buildConfig(docRoot, configPath, configExists, folders, warnings, excludeAgentTypes = [], renamed = []) {
  const root = path2.resolve(docRoot, ARCHITECTURE_PATH);
  const migrationCandidates = migrationWarning(
    docRoot,
    folders,
    warnings,
    renamed
  );
  return {
    docRoot,
    configPath,
    configExists,
    architecturePath: root,
    architectureRelative: ARCHITECTURE_PATH,
    folderArchitecturePaths: folders,
    migrationCandidates,
    excludeAgentTypes,
    protectedPaths: [root, ...folders],
    warnings
  };
}
function defaultsFor(docRoot, warnings) {
  return buildConfig(
    docRoot,
    path2.join(docRoot, CONFIG_FILENAME),
    false,
    [],
    warnings
  );
}
function isSymlink(p) {
  try {
    return fs2.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}
var OutsideConfigError = class extends Error {
};
function readConfigText(configPath, docRoot) {
  const real = realFileInside(configPath, docRoot);
  const buf = real === null ? null : readRealFile(real);
  if (buf === null) throw new OutsideConfigError(configPath);
  return buf.toString("utf8");
}
function loadConfigInner(startDir) {
  const warnings = [];
  const docRoot = findDocRoot(startDir);
  const configPath = path2.join(docRoot, CONFIG_FILENAME);
  let configExists = false;
  let parsed;
  let parseOk = false;
  try {
    const outside = isSymlink(configPath) && !pathInside(configPath, docRoot);
    if (outside || fs2.existsSync(configPath)) {
      configExists = true;
      if (outside) throw new OutsideConfigError(configPath);
      parsed = JSON.parse(readConfigText(configPath, docRoot));
      parseOk = true;
    }
  } catch (error) {
    warnings.push(
      error instanceof OutsideConfigError ? "\u8A2D\u5B9A\u30D5\u30A1\u30A4\u30EB\u306E\u5B9F\u4F53\u304C\u3001\u305D\u306E\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u306B\u3042\u308B\u304B\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306A\u3044\u305F\u3081\u3001\u8AAD\u307E\u305A\u306B\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002" : "\u8A2D\u5B9A\u3092\u8AAD\u3081\u306A\u304B\u3063\u305F\u305F\u3081\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002"
    );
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
    if (version !== void 0 && version !== SUPPORTED_VERSION) {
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
  const folders = resolveFolderArchitectures(
    docRoot,
    paths?.architecture,
    warnings
  );
  const excludeAgentTypes = resolveExcludeAgentTypes(source, warnings);
  return buildConfig(
    docRoot,
    configPath,
    configExists,
    folders,
    warnings,
    excludeAgentTypes,
    renamedFolders(docRoot, paths?.architecture)
  );
}
function loadConfig(startDir) {
  try {
    return loadConfigInner(startDir);
  } catch {
    let docRoot;
    try {
      docRoot = path2.resolve(startDir ?? process.cwd());
    } catch {
      docRoot = startDir ?? ".";
    }
    return defaultsFor(docRoot, [
      "\u8A2D\u5B9A\u306E\u89E3\u6C7A\u306B\u5931\u6557\u3057\u305F\u305F\u3081\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002"
    ]);
  }
}

// src/lib/emit.ts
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

// src/lib/patch-paths.ts
var TARGET = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/;
function patchPaths(patch) {
  const paths = [];
  for (const line of patch.split(/\r?\n/)) {
    const hit = TARGET.exec(line);
    if (hit) paths.push(hit[1].trim());
  }
  return paths.filter((p) => p !== "");
}

// src/guard-docs.ts
function metatronCliPath() {
  const self = fileURLToPath(import.meta.url);
  return path3.join(path3.dirname(path3.dirname(self)), "scripts", "metatron.mjs");
}
function toSlash(value) {
  return value.replace(/\\/g, "/");
}
function realpathDeepest(raw) {
  const { root } = path3.parse(raw);
  let current;
  try {
    current = fs3.realpathSync(root);
  } catch {
    return path3.resolve(raw);
  }
  const segments = raw.slice(root.length).split(/[\\/]/).filter((s) => s !== "" && s !== ".");
  for (let i = 0; i < segments.length; i++) {
    if (segments[i] === "..") {
      current = path3.dirname(current);
      continue;
    }
    const next = path3.join(current, segments[i]);
    try {
      current = fs3.realpathSync(next);
    } catch {
      return path3.join(next, ...segments.slice(i + 1));
    }
  }
  return current;
}
var MAX_SYMLINK_HOPS = 40;
function followDanglingLink(abs) {
  let current = abs;
  for (let hop = 0; hop <= MAX_SYMLINK_HOPS; hop++) {
    let isLink;
    try {
      isLink = fs3.lstatSync(current).isSymbolicLink();
    } catch {
      return current;
    }
    if (!isLink) return current;
    if (hop === MAX_SYMLINK_HOPS) return abs;
    let target;
    try {
      target = fs3.readlinkSync(current);
    } catch {
      return current;
    }
    current = realpathDeepest(
      path3.isAbsolute(target) ? target : `${path3.dirname(current)}${path3.sep}${target}`
    );
  }
  return abs;
}
function flipCase(value) {
  return value.replace(
    /[A-Za-z]/g,
    (c) => c >= "a" && c <= "z" ? c.toUpperCase() : c.toLowerCase()
  );
}
function deepestExisting(abs) {
  let dir = abs;
  for (; ; ) {
    if (fs3.existsSync(dir)) return dir;
    const parent = path3.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
function isCaseInsensitiveFs(probe) {
  if (process.platform === "win32") return true;
  let dir = deepestExisting(probe);
  while (dir !== null) {
    const base = path3.basename(dir);
    const flipped = flipCase(base);
    if (flipped !== base) {
      try {
        const a = fs3.statSync(dir);
        const b = fs3.statSync(path3.join(path3.dirname(dir), flipped));
        return a.ino === b.ino && a.dev === b.dev;
      } catch {
        return false;
      }
    }
    const parent = path3.dirname(dir);
    dir = parent === dir ? null : parent;
  }
  return false;
}
function comparisonKey(abs, caseInsensitive) {
  const resolved = followDanglingLink(realpathDeepest(abs));
  const key = toSlash(resolved).normalize("NFC");
  return caseInsensitive ? key.toLowerCase() : key;
}
var SKILL_LINE = "\u66F4\u65B0\u306F Skill \u30C4\u30FC\u30EB\u3067 metatron:updating-architecture \u3092\u8D77\u52D5\u3057\u3001\u305D\u306E\u624B\u9806\u3067\u884C\u3063\u3066\u304F\u3060\u3055\u3044\u3002";
function architectureReason(hit, config, cli) {
  const cliLine = `CLI \u306E\u7D76\u5BFE\u30D1\u30B9\u3068\u5165\u529B\u306E\u66F8\u5F0F: node ${cli} get config`;
  if (hit !== config.architectureRelative) {
    const quoted = `'${hit.replace(/'/g, "'\\''")}'`;
    return [
      `${hit} \u306F paths.architecture \u306B\u6319\u3052\u305F\u30D5\u30A9\u30EB\u30C0\u3054\u3068\u306E ARCHITECTURE \u3067\u3001metatron \u306E\u7BA1\u7406\u4E0B\u306B\u3042\u308A\u76F4\u63A5\u7DE8\u96C6\u3067\u304D\u307E\u305B\u3093\u3002`,
      config.migrationCandidates.includes(hit) ? `\u30EB\u30FC\u30C8\u306E ARCHITECTURE.md \u304C\u307E\u3060\u7121\u3044\u306E\u3067\u3001${hit} \u306F\u6B63\u672C\u3078\u79FB\u3059\u5019\u88DC\u3067\u3059\u3002/metatron:update \u3067\u30EB\u30FC\u30C8\u306E ARCHITECTURE.md \u3078\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002` : !fs3.existsSync(config.architecturePath) ? `\u30EB\u30FC\u30C8\u306E ARCHITECTURE.md \u304C\u307E\u3060\u7121\u3044\u306E\u3067\u3001${hit} \u306F\u4F5C\u308C\u307E\u305B\u3093\u3002\u5148\u306B\u30EB\u30FC\u30C8\u306E ARCHITECTURE.md \u3092\u7528\u610F\u3057\u3066\u304F\u3060\u3055\u3044(\u79FB\u3059\u5019\u88DC\u304C\u3042\u308C\u3070 /metatron:update\u3001\u7121\u3051\u308C\u3070 /metatron:init)\u3002` : fs3.existsSync(path3.join(config.docRoot, hit)) ? `${SKILL_LINE} \u5BFE\u8C61\u306E\u6587\u66F8\u306B\u306F ${hit} \u3092\u9078\u3073\u3001CLI \u306B\u306F --architecture ${quoted} \u3092\u6E21\u3057\u307E\u3059\u3002` : fs3.existsSync(path3.join(config.docRoot, path3.posix.dirname(hit))) ? `\u307E\u3060\u7121\u3044\u3068\u304D\u306F\u3001${path3.posix.dirname(hit)}/ \u3067 Claude Code \u3092\u8D77\u52D5\u3057\u3066 /metatron:init \u3067\u4F5C\u6210\u3057\u3066\u304F\u3060\u3055\u3044\u3002init \u304C\u305D\u306E\u30D5\u30A9\u30EB\u30C0\u3092\u72EC\u7ACB\u3057\u305F docRoot \u306B\u3059\u308B\u304B\u3092\u5C0B\u306D\u308B\u306E\u3067\u3001\u72EC\u7ACB\u3055\u305B\u308B\u6848\u3092\u9078\u3076\u3088\u3046\u5229\u7528\u8005\u306B\u4F1D\u3048\u3066\u304F\u3060\u3055\u3044\u3002` : `${path3.posix.dirname(hit)}/ \u304C\u3042\u308A\u307E\u305B\u3093\u3002paths.architecture \u306E\u30D5\u30A9\u30EB\u30C0\u540D\u304C\u6B63\u3057\u3044\u304B\u3092\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044\u3002`,
      cliLine
    ].join("\n");
  }
  return [
    `${hit} \u306F metatron \u306E\u7BA1\u7406\u4E0B\u306B\u3042\u308A\u3001\u76F4\u63A5\u7DE8\u96C6\u3067\u304D\u307E\u305B\u3093(\u30BB\u30AF\u30B7\u30E7\u30F3\u5358\u4F4D\u306E\u5DEE\u5206\u78BA\u8A8D\u3068\u66F8\u5F0F\u691C\u8A3C\u306E\u305F\u3081)\u3002`,
    // 移す候補があるときに init を案内すると、正本を一から起こして文書が 2 つになる。
    config.migrationCandidates.length > 0 ? `\u6B63\u672C\u304C\u307E\u3060\u7121\u3044\u3068\u304D\u306F\u3001\u65B0\u3057\u304F\u4F5C\u3089\u305A\u306B ${config.migrationCandidates.join("\u30FB")} \u3092 /metatron:update \u3067\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002` : "ARCHITECTURE \u304C\u307E\u3060\u7121\u3044\u3068\u304D\u306F /metatron:init \u3067\u4F5C\u6210\u3057\u3066\u304F\u3060\u3055\u3044\u3002",
    SKILL_LINE,
    cliLine
  ].join("\n");
}
try {
  const input = await readStdin();
  const patched = input.tool_name === "apply_patch" && typeof input.tool_input?.command === "string" ? patchPaths(input.tool_input.command) : [];
  const candidates = [
    input.tool_input?.file_path,
    input.tool_input?.notebook_path,
    // Grok Build は読み取りのツールでこの名前を使う。書き込みのツールが使っても見逃さない。
    input.tool_input?.target_file,
    ...patched
  ].filter(
    (value) => typeof value === "string" && value !== ""
  );
  if (candidates.length === 0) pass();
  const cwd = input.cwd ?? process.cwd();
  const config = loadConfig(cwd);
  const caseInsensitive = isCaseInsensitiveFs(config.docRoot);
  const protectedKeys = new Map(
    config.protectedPaths.map((p) => [comparisonKey(p, caseInsensitive), p])
  );
  const cli = metatronCliPath();
  let hitPath = null;
  for (const raw of candidates) {
    const slashed = toSlash(raw);
    const joined = path3.isAbsolute(slashed) ? slashed : `${cwd}/${slashed}`;
    const keys = [
      comparisonKey(joined, caseInsensitive),
      comparisonKey(path3.resolve(cwd, slashed), caseInsensitive)
    ];
    for (const key of keys) {
      const hit = protectedKeys.get(key);
      if (hit !== void 0 && hitPath === null) hitPath = hit;
    }
  }
  if (hitPath !== null)
    emit(
      "deny",
      architectureReason(
        toSlash(path3.relative(config.docRoot, hitPath)),
        config,
        cli
      )
    );
  pass();
} catch {
  pass();
}
