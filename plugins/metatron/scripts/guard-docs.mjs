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
    if (error.code === "ELOOP")
      return null;
    throw error;
  }
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!opened.isFile() || !isOpenedAt(real, fd, opened))
      return null;
    return fs.readFileSync(fd);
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
    if (segment === "" || segment === ".")
      continue;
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
    if (linkRoot !== "")
      resolved = path.resolve(linkRoot);
    const parts = link.slice(linkRoot.length).split(LINK_SEPARATOR);
    for (let k = parts.length - 1;k >= 0; k--)
      pending.push(parts[k]);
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
function gitSpawnEnv(base = process.env) {
  const key = Object.keys(base).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const gitPath = (base[key] ?? "").split(path2.delimiter).filter((e) => path2.isAbsolute(e)).join(path2.delimiter);
  return gitPath === "" ? null : { ...base, [key]: gitPath };
}
function gitToplevel(cwd) {
  const env = gitSpawnEnv();
  if (env === null)
    return null;
  try {
    const res = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true
    });
    if (res.status !== 0)
      return null;
    const out = res.stdout?.trim();
    if (!out)
      return null;
    return path2.resolve(out);
  } catch {
    return null;
  }
}
function findDocRoot(startDir) {
  const start = realpathOrSelf(path2.resolve(startDir ?? process.cwd()));
  if (hasConfigFile(start))
    return start;
  const top = gitToplevel(start);
  let dir = start;
  while (true) {
    if (hasConfigFile(dir))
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
function toPosix(value) {
  return value.split(path2.sep).join("/");
}
function resolveConfiguredPath(docRoot, raw, label, warnings) {
  if (typeof raw !== "string" || raw.trim() === "") {
    warnings.push(`${label} が空でない文字列でないため、この要素を無視します。`);
    return null;
  }
  const value = normalizeSeparators(raw);
  if (looksAbsolute(value)) {
    warnings.push(`${label} が絶対パス(${raw})のため、この要素を無視します。` + `マシン固有の絶対パスはリポジトリの可搬性を失わせるため受け付けません。`);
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
function renamedFolders(docRoot, raw) {
  if (raw === undefined)
    return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const result = [];
  for (const item of items) {
    const absolute = resolveConfiguredPath(docRoot, item, "", []);
    if (absolute === null)
      continue;
    if (path2.basename(absolute) === ARCHITECTURE_PATH)
      continue;
    if (!result.includes(absolute))
      result.push(absolute);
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
    parts.push(`${LEGACY_ARCHITECTURE_PATH} を /metatron:update で ${ARCHITECTURE_PATH} へ移してください。docs/ のフォルダの文書として残すなら metatron.config.json の paths.architecture に挙げます。`);
  }
  if (!rootExists) {
    const listed = [...folders, ...renamed].filter((p) => isFileSafe(p));
    if (listed.length > 0) {
      candidates.push(...listed);
      const names = listed.map((p) => toPosix(path2.relative(docRoot, p))).join("・");
      parts.push(`正本の ${ARCHITECTURE_PATH} がありません。${names} のうち正本にするものを /metatron:update で ${ARCHITECTURE_PATH} へ移してください。`);
    }
  }
  if (parts.length > 0)
    warnings.push(parts.join(""));
  return candidates.map((p) => toPosix(path2.relative(docRoot, p)));
}
function resolveExcludeAgentTypes(source, warnings) {
  const injection = source?.injection;
  if (!isPlainObject(injection))
    return [];
  const raw = injection.excludeAgentTypes;
  if (raw === undefined)
    return [];
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string" || v.trim() === "")) {
    warnings.push("injection.excludeAgentTypes が空でない文字列の配列でないため、無視します。");
    return [];
  }
  return [...new Set(raw.map((v) => v.trim()))];
}
function buildConfig(docRoot, configPath, configExists, folders, warnings, excludeAgentTypes = [], renamed = []) {
  const root = path2.resolve(docRoot, ARCHITECTURE_PATH);
  const migrationCandidates = migrationWarning(docRoot, folders, warnings, renamed);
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
  return buildConfig(docRoot, path2.join(docRoot, CONFIG_FILENAME), false, [], warnings);
}
function isSymlink(p) {
  try {
    return fs2.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

class OutsideConfigError extends Error {
}
function readConfigText(configPath, docRoot) {
  const real = realFileInside(configPath, docRoot);
  const buf = real === null ? null : readRealFile(real);
  if (buf === null)
    throw new OutsideConfigError(configPath);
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
      if (outside)
        throw new OutsideConfigError(configPath);
      parsed = JSON.parse(readConfigText(configPath, docRoot));
      parseOk = true;
    }
  } catch (error) {
    warnings.push(error instanceof OutsideConfigError ? "設定ファイルの実体が、そのフォルダの外にあるか通常のファイルでないため、読まずに既定値を使用します。" : "設定を読めなかったため既定値を使用します。");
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
    if (version !== undefined && version !== SUPPORTED_VERSION) {
      warnings.push(`設定の version(${JSON.stringify(version)})が未知のため、全項目に既定値を使用します。`);
      source = undefined;
    }
  }
  const pathsRaw = source?.paths;
  const paths = isPlainObject(pathsRaw) ? pathsRaw : undefined;
  if (pathsRaw !== undefined && paths === undefined) {
    warnings.push("paths がオブジェクトでないため、文書パスに既定値を使用します。");
  }
  const folders = resolveFolderArchitectures(docRoot, paths?.architecture, warnings);
  const excludeAgentTypes = resolveExcludeAgentTypes(source, warnings);
  return buildConfig(docRoot, configPath, configExists, folders, warnings, excludeAgentTypes, renamedFolders(docRoot, paths?.architecture));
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
      "設定の解決に失敗したため既定値を使用します。"
    ]);
  }
}

// src/lib/emit.ts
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

// src/lib/patch-paths.ts
var TARGET = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/;
function patchPaths(patch) {
  const paths = [];
  for (const line of patch.split(/\r?\n/)) {
    const hit = TARGET.exec(line);
    if (hit)
      paths.push(hit[1].trim());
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
  for (let i = 0;i < segments.length; i++) {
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
  for (let hop = 0;hop <= MAX_SYMLINK_HOPS; hop++) {
    let isLink;
    try {
      isLink = fs3.lstatSync(current).isSymbolicLink();
    } catch {
      return current;
    }
    if (!isLink)
      return current;
    if (hop === MAX_SYMLINK_HOPS)
      return abs;
    let target;
    try {
      target = fs3.readlinkSync(current);
    } catch {
      return current;
    }
    current = realpathDeepest(path3.isAbsolute(target) ? target : `${path3.dirname(current)}${path3.sep}${target}`);
  }
  return abs;
}
function flipCase(value) {
  return value.replace(/[A-Za-z]/g, (c) => c >= "a" && c <= "z" ? c.toUpperCase() : c.toLowerCase());
}
function deepestExisting(abs) {
  let dir = abs;
  for (;; ) {
    if (fs3.existsSync(dir))
      return dir;
    const parent = path3.dirname(dir);
    if (parent === dir)
      return null;
    dir = parent;
  }
}
function isCaseInsensitiveFs(probe) {
  if (process.platform === "win32")
    return true;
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
var SKILL_LINE = "更新は Skill ツールで metatron:updating-architecture を起動し、その手順で行ってください。";
function architectureReason(hit, config, cli) {
  const cliLine = `CLI の入力の書式: metatron-run metatron.mjs get config(metatron-run が見つからないときは node "${cli}" get config)`;
  if (hit !== config.architectureRelative) {
    const quoted = `'${hit.replace(/'/g, "'\\''")}'`;
    return [
      `${hit} は paths.architecture に挙げたフォルダごとの ARCHITECTURE で、metatron の管理下にあり直接編集できません。`,
      config.migrationCandidates.includes(hit) ? `ルートの ARCHITECTURE.md がまだ無いので、${hit} は正本へ移す候補です。/metatron:update でルートの ARCHITECTURE.md へ移してください。` : !fs3.existsSync(config.architecturePath) ? `ルートの ARCHITECTURE.md がまだ無いので、${hit} は作れません。先にルートの ARCHITECTURE.md を用意してください(移す候補があれば /metatron:update、無ければ /metatron:init)。` : fs3.existsSync(path3.join(config.docRoot, hit)) ? `${SKILL_LINE} 対象の文書には ${hit} を選び、CLI には --architecture ${quoted} を渡します。` : fs3.existsSync(path3.join(config.docRoot, path3.posix.dirname(hit))) ? `まだ無いときは、${path3.posix.dirname(hit)}/ で Claude Code を起動して /metatron:init で作成してください。init がそのフォルダを独立した docRoot にするかを尋ねるので、独立させる案を選ぶよう利用者に伝えてください。` : `${path3.posix.dirname(hit)}/ がありません。paths.architecture のフォルダ名が正しいかを確かめてください。`,
      cliLine
    ].join(`
`);
  }
  return [
    `${hit} は metatron の管理下にあり、直接編集できません(セクション単位の差分確認と書式検証のため)。`,
    config.migrationCandidates.length > 0 ? `正本がまだ無いときは、新しく作らずに ${config.migrationCandidates.join("・")} を /metatron:update で移してください。` : "ARCHITECTURE がまだ無いときは /metatron:init で作成してください。",
    SKILL_LINE,
    cliLine
  ].join(`
`);
}
try {
  const input = await readStdin();
  const patched = input.tool_name === "apply_patch" && typeof input.tool_input?.command === "string" ? patchPaths(input.tool_input.command) : [];
  const candidates = [
    input.tool_input?.file_path,
    input.tool_input?.notebook_path,
    input.tool_input?.target_file,
    ...patched
  ].filter((value) => typeof value === "string" && value !== "");
  if (candidates.length === 0)
    pass();
  const cwd = input.cwd ?? process.cwd();
  const config = loadConfig(cwd);
  const caseInsensitive = isCaseInsensitiveFs(config.docRoot);
  const protectedKeys = new Map(config.protectedPaths.map((p) => [comparisonKey(p, caseInsensitive), p]));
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
      if (hit !== undefined && hitPath === null)
        hitPath = hit;
    }
  }
  if (hitPath !== null)
    emit("deny", architectureReason(toSlash(path3.relative(config.docRoot, hitPath)), config, cli));
  pass();
} catch {
  pass();
}
