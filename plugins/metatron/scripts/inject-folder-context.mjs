#!/usr/bin/env node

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
function outsideRootWarning(relative) {
  return `${relative} \u306E\u5B9F\u4F53\u304C\u3001metatron.config.json \u306E\u3042\u308B\u30D5\u30A9\u30EB\u30C0\u306E\u4E2D\u306E\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306F\u306A\u3044\u305F\u3081\u3001\u6CE8\u5165\u3057\u307E\u305B\u3093\u3002\u305D\u306E\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u3092\u6307\u3059\u30B7\u30F3\u30DC\u30EA\u30C3\u30AF\u30EA\u30F3\u30AF\u306B\u306A\u3063\u3066\u3044\u306A\u3044\u304B\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044\u3002`;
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
function injectContext(content, systemMessage, hookEventName = "SessionStart") {
  process.stdout.write(
    `${JSON.stringify({
      ...systemMessage === void 0 ? {} : { systemMessage },
      hookSpecificOutput: {
        hookEventName,
        additionalContext: content
      }
    })}
`
  );
}

// src/lib/folder-architecture.ts
import { createHash } from "node:crypto";
import fs5 from "node:fs";
import path4 from "node:path";

// src/lib/architecture.ts
import fs3 from "node:fs";
var ARCHITECTURE_TITLE = "# ARCHITECTURE";
var UNCLOSED_FENCE_WARNING = "\u9589\u3058\u3066\u3044\u306A\u3044\u30B3\u30FC\u30C9\u30D5\u30A7\u30F3\u30B9\u304C\u3042\u308A\u307E\u3059\u3002\u672A\u9589\u30D5\u30A7\u30F3\u30B9\u4EE5\u964D\u3092 1 \u30BB\u30AF\u30B7\u30E7\u30F3\u3068\u3057\u3066\u6271\u3044\u307E\u3057\u305F\u3002";
function splitLines(text) {
  if (text === "") return [];
  return text.split(/(?<=\n)/).map((raw) => ({
    raw,
    text: raw.replace(/\n$/, "").replace(/\r$/, "")
  }));
}
function joinRaw(lines, start, end) {
  let out = "";
  for (let i = start; i < end; i++) out += lines[i].raw;
  return out;
}
function detectEol(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}
var FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
var FENCE_CLOSE_RE = /^ {0,3}(`+|~+)[ \t]*$/;
var HEADING_RE = /^ {0,3}## (.*)$/;
function matchFenceOpen(lineText) {
  const m = FENCE_OPEN_RE.exec(lineText);
  if (!m) return null;
  return { char: m[1][0], count: m[1].length, info: m[2] };
}
function isFenceClose(lineText, fence) {
  const m = FENCE_CLOSE_RE.exec(lineText);
  if (!m) return false;
  if (m[1][0] !== fence.char) return false;
  return m[1].length >= fence.count;
}
function scanFences(text) {
  const lines = splitLines(text);
  const insideFence = new Array(lines.length).fill(false);
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text;
    if (fence === null) {
      const open = matchFenceOpen(t);
      if (open !== null) {
        fence = open;
        insideFence[i] = true;
      }
      continue;
    }
    insideFence[i] = true;
    if (isFenceClose(t, fence)) fence = null;
  }
  return { lines, insideFence, unclosed: fence !== null, eol: detectEol(text) };
}
function parseArchitecture(text) {
  const scan = scanFences(text);
  const lines = scan.lines;
  const eol = scan.eol;
  const starts = [];
  const headings = [];
  for (let i = 0; i < lines.length; i++) {
    if (scan.insideFence[i]) continue;
    const heading = HEADING_RE.exec(lines[i].text);
    if (heading) {
      starts.push(i);
      headings.push(heading[1].trim());
    }
  }
  const sections = [];
  for (let s = 0; s < starts.length; s++) {
    const startLine = starts[s];
    const endLine = s + 1 < starts.length ? starts[s + 1] : lines.length;
    let contentEndLine = endLine;
    while (contentEndLine > startLine + 1 && lines[contentEndLine - 1].text.trim() === "") {
      contentEndLine--;
    }
    const body = joinRaw(lines, startLine + 1, endLine);
    sections.push({
      heading: headings[s],
      headingLine: lines[startLine].text,
      startLine,
      contentEndLine,
      endLine,
      body,
      raw: lines[startLine].raw + body
    });
  }
  const preambleEnd = starts.length > 0 ? starts[0] : lines.length;
  const warnings = [];
  let strayLines = 0;
  for (let i = 0; i < preambleEnd; i++) {
    const t = lines[i].text;
    if (t.trim() === "") continue;
    if (/^ {0,3}# /.test(t)) continue;
    strayLines++;
  }
  if (strayLines > 0) {
    warnings.push(
      `${ARCHITECTURE_TITLE} \u3068\u6700\u521D\u306E ## \u898B\u51FA\u3057\u306E\u9593\u306B\u672C\u6587\u304C ${strayLines} \u884C\u3042\u308A\u307E\u3059\u3002\u5192\u982D\u306E\u6982\u8981\u306F \`## \u30B7\u30B9\u30C6\u30E0\u6982\u8981\` \u306B\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    );
  }
  const counts = /* @__PURE__ */ new Map();
  for (const h of headings) counts.set(h, (counts.get(h) ?? 0) + 1);
  for (const [h, n] of counts) {
    if (n > 1) {
      warnings.push(
        `## ${h} \u304C ${n} \u500B\u3042\u308A\u307E\u3059\u3002\u6700\u521D\u306E\u3082\u306E\u3060\u3051\u3092\u5BFE\u8C61\u306B\u3057\u307E\u3059\u3002`
      );
    }
  }
  return {
    text,
    eol,
    preamble: joinRaw(lines, 0, preambleEnd),
    sections,
    error: scan.unclosed ? "unclosed_fence" : null,
    warnings
  };
}
function parseArchitectureForRead(text) {
  const doc = parseArchitecture(text);
  if (doc.error === null) return doc;
  return { ...doc, warnings: [...doc.warnings, UNCLOSED_FENCE_WARNING] };
}
function readArchitectureFile(filePath, root) {
  const warnings = [];
  let text = "";
  let exists = false;
  let outside = false;
  try {
    if (!pathInside(filePath, root)) {
      outside = true;
    } else {
      let real = realFileInside(filePath, root);
      if (real === null) {
        fs3.statSync(filePath);
        real = realFileInside(filePath, root);
      }
      const buf = real === null ? null : readRealFile(real);
      if (buf === null) outside = true;
      else {
        text = buf.toString("utf8");
        exists = true;
      }
    }
  } catch (err) {
    const code = err?.code;
    if (code !== "ENOENT") {
      warnings.push(
        `ARCHITECTURE(${filePath})\u3092\u8AAD\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u672A\u4F5C\u6210\u3068\u3057\u3066\u6271\u3044\u307E\u3059\u3002`
      );
    }
  }
  const doc = parseArchitectureForRead(text);
  return {
    path: filePath,
    exists,
    outside,
    text,
    doc,
    warnings: [...warnings, ...doc.warnings]
  };
}

// src/lib/bash-paths.ts
import fs4 from "node:fs";
import os from "node:os";
import path3 from "node:path";
var MAX_WORD_BYTES = 4096;
var MAX_PATHS = 500;
var KEYWORDS = /* @__PURE__ */ new Set([
  "then",
  "do",
  "else",
  "elif",
  "if",
  "while",
  "until",
  "!",
  "{",
  "time"
]);
function expandHome(word) {
  if (word === "~") return os.homedir();
  if (word.startsWith("~/")) return path3.join(os.homedir(), word.slice(2));
  return word;
}
function usable(word) {
  return word !== "" && !/[$*?[]/.test(word) && Buffer.byteLength(word) <= MAX_WORD_BYTES;
}
function looksLikePath(word, base) {
  if (!usable(word)) return null;
  const expanded = expandHome(word);
  const absolute = path3.resolve(base, expanded);
  if (expanded.includes("/") || fs4.existsSync(absolute)) return absolute;
  return null;
}
function pathsInCommand(command, cwd) {
  const found = /* @__PURE__ */ new Set();
  const bases = [];
  let base = cwd;
  let expectCommand = true;
  let cdPending = false;
  let redirectNext = false;
  let heredocNext = false;
  const heredocs = [];
  let heredocStrip = false;
  let current = "";
  let has = false;
  const add = (absolute) => {
    if (absolute !== null && found.size < MAX_PATHS) found.add(absolute);
  };
  const finishWord = () => {
    if (!has) return;
    const word = current;
    current = "";
    has = false;
    if (heredocNext) {
      heredocs.push({ delimiter: word, strip: heredocStrip });
      heredocNext = false;
      return;
    }
    if (redirectNext) {
      redirectNext = false;
      add(looksLikePath(word, base));
      return;
    }
    if (cdPending) {
      if (word.startsWith("-") && word !== "-") return;
      cdPending = false;
      if (!usable(word)) return;
      const target = path3.resolve(base, expandHome(word));
      add(target);
      base = target;
      return;
    }
    if (expectCommand) {
      if (KEYWORDS.has(word)) return;
      expectCommand = false;
      if (word === "cd") cdPending = true;
      return;
    }
    const value = word.startsWith("-") ? word.includes("=") ? word.slice(word.indexOf("=") + 1) : "" : word;
    add(looksLikePath(value, base));
  };
  const endCommand = () => {
    finishWord();
    expectCommand = true;
    cdPending = false;
    redirectNext = false;
  };
  const skipHeredocs = (from) => {
    let i = from;
    while (heredocs.length > 0) {
      const { delimiter, strip } = heredocs[0];
      const end = command.indexOf("\n", i);
      const line = command.slice(i, end < 0 ? command.length : end);
      i = end < 0 ? command.length : end + 1;
      if ((strip ? line.replace(/^\t+/, "") : line) === delimiter)
        heredocs.shift();
      if (end < 0) break;
    }
    return i;
  };
  for (let i = 0; i < command.length; i++) {
    if (found.size >= MAX_PATHS) break;
    const c = command[i];
    const next = command[i + 1];
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      const stop = end < 0 ? command.length : end;
      current += command.slice(i + 1, stop);
      has = true;
      i = stop;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < command.length && command[j] !== '"') {
        if (command[j] === "\\" && j + 1 < command.length) {
          current += command[j + 1];
          j += 2;
          continue;
        }
        current += command[j];
        j++;
      }
      has = true;
      i = j;
      continue;
    }
    if (c === "\\") {
      if (next === "\n") {
        i++;
        continue;
      }
      if (next !== void 0) {
        current += next;
        has = true;
        i++;
      }
      continue;
    }
    if (c === "#" && !has) {
      const end = command.indexOf("\n", i);
      if (end < 0) break;
      i = end - 1;
      continue;
    }
    if (c === "\n") {
      endCommand();
      if (heredocs.length > 0) i = skipHeredocs(i + 1) - 1;
      continue;
    }
    if (c === " " || c === "	" || c === "\r") {
      finishWord();
      continue;
    }
    if (c === "<" || c === ">") {
      finishWord();
      if (c === "<" && next === "<") {
        heredocNext = true;
        heredocStrip = command[i + 2] === "-";
        i += heredocStrip ? 2 : 1;
        continue;
      }
      if (next === ">" || next === "&") i++;
      if (command[i] === "&" && /\d/.test(command[i + 1] ?? "")) {
        i++;
        continue;
      }
      redirectNext = true;
      continue;
    }
    if (c === "&" && next === ">") {
      finishWord();
      i += command[i + 2] === ">" ? 2 : 1;
      redirectNext = true;
      continue;
    }
    if (c === "(") {
      endCommand();
      bases.push(base);
      continue;
    }
    if (c === ")") {
      endCommand();
      base = bases.pop() ?? base;
      continue;
    }
    if (c === ";" || c === "&" || c === "|" || c === "`") {
      endCommand();
      continue;
    }
    current += c;
    has = true;
  }
  finishWord();
  return [...found];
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

// src/lib/render-architecture.ts
var PLATFORM_MAX_CHARS = 1e4;
function toLf(text) {
  return text.replace(/\r\n/g, "\n");
}
function trimEnd(text) {
  return text.replace(/\s+$/, "");
}
function firstSentence(text) {
  const at = text.indexOf("\u3002");
  if (at >= 0) return text.slice(0, at + 1);
  return text;
}
function isTableDelimiter(line) {
  return line.includes("|") && /^[-\s|:]+$/.test(line);
}
function nextNonEmptyLine(scan, from) {
  for (let i = from; i < scan.lines.length; i++) {
    if (scan.insideFence[i]) return -1;
    if (scan.lines[i].text.trim() !== "") return i;
  }
  return -1;
}
function tableEndLine(scan, from) {
  let i = from;
  while (i < scan.lines.length && !scan.insideFence[i]) {
    const text = scan.lines[i].text.trim();
    if (text === "" || !text.includes("|")) break;
    i++;
  }
  return i - 1;
}
function summarizeSection(section) {
  const scan = scanFences(section.body);
  for (let i = 0; i < scan.lines.length; i++) {
    if (scan.insideFence[i]) continue;
    const line = scan.lines[i].text.trim();
    if (line === "") continue;
    if (/^#{1,6}\s/.test(line)) continue;
    if (line.includes("|")) {
      const delim = nextNonEmptyLine(scan, i + 1);
      if (delim >= 0 && isTableDelimiter(scan.lines[delim].text.trim())) {
        i = tableEndLine(scan, delim + 1);
        continue;
      }
    }
    if (line.startsWith("|")) continue;
    if (/^[-=*_\s|:]+$/.test(line)) continue;
    if (line.startsWith("<!--")) continue;
    const prose = trimEnd(
      line.replace(/^([-*+]|\d+[.)])\s+/, "").replace(/^>\s?/, "")
    ).trim();
    if (prose === "") continue;
    return firstSentence(prose);
  }
  return null;
}
var ARCH_MODES = ["full", "outline", "headings", "none"];
function renderArchitecture(relative, absolutePath, doc, mode) {
  const head = `## \u6280\u8853\u7684\u524D\u63D0(${relative})`;
  const readAll = `\u5168\u6587\u306F ${absolutePath} \u3092 Read \u3059\u308B`;
  if (mode === "none") return `${head}

${readAll}\u3002`;
  if (mode === "headings") {
    return [
      head,
      "",
      `${readAll}(\u4EE5\u4E0B\u306F\u30BB\u30AF\u30B7\u30E7\u30F3\u306E\u4E00\u89A7)\u3002`,
      "",
      ...doc.sections.map((s) => `- ${s.heading}`)
    ].join("\n");
  }
  if (mode === "outline") {
    return [
      head,
      "",
      `${readAll}(\u4EE5\u4E0B\u306F\u30BB\u30AF\u30B7\u30E7\u30F3\u306E\u4E00\u89A7\u3068\u5404\u30BB\u30AF\u30B7\u30E7\u30F3\u306E\u8981\u7D04 1 \u884C)\u3002`,
      "",
      ...doc.sections.map((s) => {
        const summary = summarizeSection(s);
        return summary === null ? `- ${s.heading}` : `- ${s.heading}: ${summary}`;
      })
    ].join("\n");
  }
  const preamble = trimEnd(
    toLf(doc.preamble).replace(/^\s*#\s[^\n]*(\n|$)/, "")
  ).trim();
  const parts = [
    preamble,
    ...doc.sections.map((s) => trimEnd(toLf(s.raw)))
  ].filter((raw) => raw !== "");
  return [head, ...parts].join("\n\n");
}
function fitToBudget(guide2, relative, absolutePath, doc, max = PLATFORM_MAX_CHARS) {
  const modes = doc.sections.length === 0 ? ["full", "none"] : ARCH_MODES;
  for (const mode of modes) {
    const content = `${guide2}

${renderArchitecture(relative, absolutePath, doc, mode)}
`;
    if (content.length <= max) return content;
  }
  return capToBudget(
    `${guide2}

${renderArchitecture(relative, absolutePath, doc, "none")}
`,
    max
  );
}
function capToBudget(content, max = PLATFORM_MAX_CHARS) {
  return content.length <= max ? content : `${content.slice(0, max - 1)}
`;
}

// src/lib/folder-architecture.ts
var MAIN_AGENT = "main";
var SEPARATOR = "\n";
function isInside(dir, target) {
  const rel = path4.relative(dir, target);
  return rel !== ".." && !rel.startsWith(`..${path4.sep}`) && !path4.isAbsolute(rel);
}
function realpathDeepest(absolutePath) {
  const rest = [];
  let current = absolutePath;
  for (; ; ) {
    try {
      return path4.join(fs5.realpathSync(current), ...rest);
    } catch {
      const parent = path4.dirname(current);
      if (parent === current) return absolutePath;
      rest.unshift(path4.basename(current));
      current = parent;
    }
  }
}
function folderArchitecturesFor(config, absolutePath, reals = documentRealpaths(config)) {
  return config.folderArchitecturePaths.filter((doc) => {
    const real = reals.get(doc) ?? doc;
    if (absolutePath === real || absolutePath === doc) return false;
    return isInside(path4.dirname(real), absolutePath) || isInside(path4.dirname(doc), absolutePath);
  }).sort((a, b) => a.length - b.length);
}
function documentRealpaths(config) {
  return new Map(
    config.folderArchitecturePaths.map((doc) => [doc, realpathDeepest(doc)])
  );
}
function markerDir(env, input) {
  const data = env.CLAUDE_PLUGIN_DATA;
  if (typeof data !== "string" || data === "") return null;
  const session = typeof input.session_id === "string" && input.session_id !== "" ? input.session_id : "unknown";
  const agent = typeof input.agent_id === "string" && input.agent_id !== "" ? input.agent_id : MAIN_AGENT;
  const name = `${session}__${agent}`.replace(/[^A-Za-z0-9._-]/g, "_");
  return path4.join(data, "folder-injected", name);
}
function mark(dir, absolute) {
  if (dir === null) return null;
  const name = createHash("sha256").update(absolute).digest("hex").slice(0, 32);
  const marker = path4.join(dir, name);
  try {
    fs5.mkdirSync(dir, { recursive: true });
    fs5.writeFileSync(marker, "", { flag: "wx" });
    return marker;
  } catch (error) {
    if (error.code === "EEXIST") return "injected";
    return null;
  }
}
var SHELL_TOOLS = /* @__PURE__ */ new Set(["Bash", "run_terminal_command"]);
function targetPaths(input, cwd) {
  const toolInput = input.tool_input;
  if (typeof toolInput !== "object" || toolInput === null) return [];
  const { file_path, notebook_path, target_file, command } = toolInput;
  if (typeof input.tool_name === "string" && SHELL_TOOLS.has(input.tool_name)) {
    return typeof command === "string" ? pathsInCommand(command, cwd).map(realpathDeepest) : [];
  }
  if (input.tool_name === "apply_patch") {
    return typeof command === "string" ? patchPaths(command).map((p) => realpathDeepest(path4.resolve(cwd, p))) : [];
  }
  const raw = [file_path, notebook_path, target_file].find(
    (v) => typeof v === "string"
  );
  if (typeof raw !== "string" || raw === "") return [];
  return [realpathDeepest(path4.resolve(cwd, raw))];
}
function buildFolderContext(config, absolutePaths, dir) {
  const reals = documentRealpaths(config);
  const docs = [
    ...new Set(
      absolutePaths.flatMap((p) => folderArchitecturesFor(config, p, reals))
    )
  ].sort((a, b) => a.length - b.length);
  const pending = [];
  const created = [];
  const warnings = [];
  try {
    for (const absolute of docs) {
      const relative = path4.relative(config.docRoot, absolute).split(path4.sep).join("/");
      const file = readArchitectureFile(absolute, config.docRoot);
      if (file.outside) {
        if (mark(dir, `${absolute}\0outside`) !== "injected")
          warnings.push(outsideRootWarning(relative));
        continue;
      }
      if (!file.exists || file.text.trim() === "") continue;
      const marker = mark(dir, absolute);
      if (marker === "injected") continue;
      if (marker !== null) created.push(marker);
      pending.push({ relative, absolute, doc: file.doc });
    }
    return {
      content: pending.length === 0 ? null : render(pending),
      warnings
    };
  } catch (error) {
    for (const marker of created) fs5.rmSync(marker, { force: true });
    throw error;
  }
}
function guide(relative) {
  return [
    `# metatron: ${relative}`,
    "",
    `\u4EE5\u4E0B\u306F ${path4.posix.dirname(relative)}/ \u306E\u6280\u8853\u7684\u524D\u63D0\u3067\u3042\u308B\u3002\u524D\u63D0\u3068\u3057\u3066\u8AAD\u3080\u3060\u3051\u306B\u3057\u3001\u76F4\u63A5\u7DE8\u96C6\u3057\u306A\u3044\u3002`
  ].join("\n");
}
function render(pending) {
  const each = (budget) => pending.map(
    (p) => fitToBudget(guide(p.relative), p.relative, p.absolute, p.doc, budget)
  ).join(SEPARATOR);
  const full = each(PLATFORM_MAX_CHARS);
  if (full.length <= PLATFORM_MAX_CHARS) return full;
  return each(
    Math.floor(
      (PLATFORM_MAX_CHARS - SEPARATOR.length * (pending.length - 1)) / pending.length
    )
  );
}
function forget(dir) {
  if (dir === null) return;
  try {
    fs5.rmSync(dir, { recursive: true, force: true });
  } catch {
  }
}

// src/lib/hook-input.ts
var STDIN_TIMEOUT_MS = 2e3;
function readHookInput() {
  return new Promise((resolve) => {
    let data = "";
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      process.stdin.destroy();
      finish({});
    }, STDIN_TIMEOUT_MS);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => {
      try {
        const parsed = JSON.parse(data);
        finish(
          typeof parsed === "object" && parsed !== null ? parsed : {}
        );
      } catch {
        finish({});
      }
    });
    process.stdin.on("error", () => finish({}));
  });
}

// src/inject-folder-context.ts
try {
  const input = await readHookInput();
  const cwd = typeof input.cwd === "string" && input.cwd !== "" ? input.cwd : process.cwd();
  const event = process.argv[2] ?? input.hook_event_name;
  const dir = markerDir(process.env, input);
  if (event === "PreToolUse") {
    const config = loadConfig(cwd);
    const targets = config.folderArchitecturePaths.length === 0 ? [] : targetPaths(input, cwd);
    if (targets.length > 0) {
      const excluded = typeof input.agent_id === "string" && input.agent_id !== "" && typeof input.agent_type === "string" && config.excludeAgentTypes.includes(input.agent_type);
      if (!excluded) {
        const { content, warnings } = buildFolderContext(config, targets, dir);
        const warning = warnings.map((w) => `metatron: ${w}`).join("\n");
        if (content !== null || warning !== "")
          injectContext(
            content ?? warning,
            warning === "" ? void 0 : warning,
            "PreToolUse"
          );
      }
    }
  } else if (event === "PostCompact" || event === "SessionStart") {
    forget(dir);
  }
} catch {
}
