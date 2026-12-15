#!/usr/bin/env node

// src/inject-context.ts
import fs5 from "node:fs";
import path4 from "node:path";
import { fileURLToPath } from "node:url";

// src/lib/architecture.ts
import fs2 from "node:fs";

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
    return fs.fstatSync(fd).isFile() ? fs.readFileSync(fd) : null;
  } finally {
    fs.closeSync(fd);
  }
}
var LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/;
function outsideRootWarning(relative) {
  return `${relative} \u306E\u5B9F\u4F53\u304C\u3001metatron.config.json \u306E\u3042\u308B\u30D5\u30A9\u30EB\u30C0\u306E\u4E2D\u306E\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306F\u306A\u3044\u305F\u3081\u3001\u6CE8\u5165\u3057\u307E\u305B\u3093\u3002\u305D\u306E\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u3092\u6307\u3059\u30B7\u30F3\u30DC\u30EA\u30C3\u30AF\u30EA\u30F3\u30AF\u306B\u306A\u3063\u3066\u3044\u306A\u3044\u304B\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044\u3002`;
}

// src/lib/architecture.ts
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
function readArchitectureFile(filePath) {
  const warnings = [];
  let text = "";
  let exists = false;
  try {
    text = fs2.readFileSync(filePath, "utf8");
    exists = true;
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
    text,
    doc,
    warnings: [...warnings, ...doc.warnings]
  };
}

// src/lib/claude-md.ts
import fs3 from "node:fs";
import path2 from "node:path";
var CLAUDE_MD_CANDIDATES = ["CLAUDE.md", ".claude/CLAUDE.md"];
function readOrNull(filePath) {
  try {
    return fs3.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}
function mentions(text) {
  const found = /* @__PURE__ */ new Set();
  const withoutComments = text.replace(/^\uFEFF/, "").replace(/`[^`\n]*`|<!--[\s\S]*?-->/g, (m) => m[0] === "`" ? m : " ");
  let fence = null;
  for (const line of withoutComments.split(/\r?\n/)) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (marker) {
      const char = marker[1][0];
      const length = marker[1].length;
      if (fence === null) fence = { char, length };
      else if (char === fence.char && length >= fence.length && line.trim() === marker[1])
        fence = null;
      continue;
    }
    if (fence !== null) continue;
    const outsideCode = line.replace(/`[^`]*`/g, " ");
    for (const match of outsideCode.matchAll(/(?:^|\s)@(\S+)/g)) {
      const token = match[1].replace(/[.,;:)\]、。」]+$/, "");
      if (token !== "") found.add(path2.posix.normalize(token));
    }
  }
  return found;
}
function existingMentions(docRoot) {
  const existing = /* @__PURE__ */ new Set();
  for (const rel of CLAUDE_MD_CANDIDATES) {
    const text = readOrNull(path2.join(docRoot, rel));
    if (text === null) continue;
    for (const m of mentions(text)) {
      existing.add(
        rel === "CLAUDE.md" ? m : path2.posix.normalize(`.claude/${m}`)
      );
    }
  }
  return existing;
}

// src/lib/config.ts
import { spawnSync } from "node:child_process";
import fs4 from "node:fs";
import path3 from "node:path";
var CONFIG_FILENAME = "metatron.config.json";
var SUPPORTED_VERSION = 1;
var ARCHITECTURE_PATH = "ARCHITECTURE.md";
var LEGACY_ARCHITECTURE_PATH = "docs/ARCHITECTURE.md";
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function realpathOrSelf(dir) {
  try {
    return fs4.realpathSync(dir);
  } catch {
    return dir;
  }
}
function hasConfigFile(dir) {
  try {
    return fs4.existsSync(path3.join(dir, CONFIG_FILENAME));
  } catch {
    return false;
  }
}
function existsGit(dir) {
  try {
    return fs4.existsSync(path3.join(dir, ".git"));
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
    return path3.resolve(out);
  } catch {
    return null;
  }
}
function findDocRoot(startDir) {
  const start = realpathOrSelf(path3.resolve(startDir ?? process.cwd()));
  if (hasConfigFile(start)) return start;
  const top = gitToplevel(start);
  let dir = start;
  while (true) {
    if (hasConfigFile(dir)) return dir;
    if (top ? dir === top : existsGit(dir)) break;
    const parent = path3.dirname(dir);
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
  return path3.isAbsolute(value) || /^[A-Za-z]:\//.test(value) || value.startsWith("//");
}
function toPosix(value) {
  return value.split(path3.sep).join("/");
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
  const absolute = path3.resolve(docRoot, value);
  const relative = path3.relative(docRoot, absolute);
  const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path3.sep}`) || path3.isAbsolute(relative);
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
  const root = path3.resolve(docRoot, ARCHITECTURE_PATH);
  const result = [];
  items.forEach((item, index) => {
    const label = Array.isArray(raw) ? `paths.architecture[${index}]` : "paths.architecture";
    const absolute = resolveConfiguredPath(docRoot, item, label, warnings);
    if (absolute === null) return;
    if (path3.basename(absolute) !== ARCHITECTURE_PATH) {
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
    if (path3.basename(absolute) === ARCHITECTURE_PATH) continue;
    if (!result.includes(absolute)) result.push(absolute);
  }
  return result;
}
function isFileSafe(target) {
  try {
    return fs4.statSync(target).isFile();
  } catch {
    return false;
  }
}
function sameFile(a, b) {
  try {
    return fs4.realpathSync(a) === fs4.realpathSync(b);
  } catch {
    return false;
  }
}
function migrationWarning(docRoot, folders, warnings, renamed = []) {
  const root = path3.resolve(docRoot, ARCHITECTURE_PATH);
  const legacy = path3.resolve(docRoot, LEGACY_ARCHITECTURE_PATH);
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
      const names = listed.map((p) => toPosix(path3.relative(docRoot, p))).join("\u30FB");
      parts.push(
        `\u6B63\u672C\u306E ${ARCHITECTURE_PATH} \u304C\u3042\u308A\u307E\u305B\u3093\u3002${names} \u306E\u3046\u3061\u6B63\u672C\u306B\u3059\u308B\u3082\u306E\u3092 /metatron:update \u3067 ${ARCHITECTURE_PATH} \u3078\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
      );
    }
  }
  if (parts.length > 0) warnings.push(parts.join(""));
  return candidates.map((p) => toPosix(path3.relative(docRoot, p)));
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
  const root = path3.resolve(docRoot, ARCHITECTURE_PATH);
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
    path3.join(docRoot, CONFIG_FILENAME),
    false,
    [],
    warnings
  );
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
  const configPath = path3.join(docRoot, CONFIG_FILENAME);
  let configExists = false;
  let parsed;
  let parseOk = false;
  try {
    if (fs4.existsSync(configPath)) {
      configExists = true;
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
      docRoot = path3.resolve(startDir ?? process.cwd());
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
function fitToBudget(guide, relative, absolutePath, doc, max = PLATFORM_MAX_CHARS) {
  const modes = doc.sections.length === 0 ? ["full", "none"] : ARCH_MODES;
  for (const mode of modes) {
    const content = `${guide}

${renderArchitecture(relative, absolutePath, doc, mode)}
`;
    if (content.length <= max) return content;
  }
  return capToBudget(
    `${guide}

${renderArchitecture(relative, absolutePath, doc, "none")}
`,
    max
  );
}
function capToBudget(content, max = PLATFORM_MAX_CHARS) {
  return content.length <= max ? content : `${content.slice(0, max - 1)}
`;
}
var MAX_WARNING_CHARS = 300;
function clipWarning(warning) {
  return warning.length <= MAX_WARNING_CHARS ? warning : `${warning.slice(0, MAX_WARNING_CHARS)}\u2026`;
}

// src/inject-context.ts
var MAX_WARNING_LINES = 3;
var LEGACY_RULES_DIR = ".claude/rules/metatron";
var LEGACY_RULES_FILES = [
  "conventions.md",
  "protected-paths.md",
  "testing-policy.md"
];
function legacyRulesDir(config) {
  try {
    const raw = JSON.parse(
      readConfigText(config.configPath, config.docRoot)
    );
    const dir = raw?.paths?.rulesDir;
    if (typeof dir === "string" && dir.trim() !== "") {
      const value = dir.replace(/\\/g, "/");
      const looksAbsolute2 = path4.isAbsolute(value) || /^[A-Za-z]:\//.test(value) || value.startsWith("//");
      const relative = path4.relative(
        config.docRoot,
        path4.resolve(config.docRoot, value)
      );
      const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path4.sep}`) || path4.isAbsolute(relative);
      if (!looksAbsolute2 && !escapes) return relative.split(path4.sep).join("/");
    }
  } catch {
  }
  return LEGACY_RULES_DIR;
}
function metatronCliPath(env) {
  const fromEnv = env.CLAUDE_PLUGIN_ROOT;
  const root = typeof fromEnv === "string" && fromEnv !== "" ? path4.resolve(fromEnv) : path4.resolve(path4.dirname(fileURLToPath(import.meta.url)), "..");
  return path4.join(root, "scripts", "metatron.mjs");
}
function cliLines(cli) {
  return [
    `\u5168\u6587\u53D6\u5F97\u306F\u6B21\u306E CLI \u3092\u4F7F\u3046(\u7D76\u5BFE\u30D1\u30B9\u3002M = ${cli}):`,
    "  \u8AAD\u3080:     node M get architecture",
    "\u203B\u9577\u3044\u5165\u529B\u306F\u4E00\u6642\u30D5\u30A1\u30A4\u30EB\u3078\u66F8\u304D\u3001--input <path> \u3067\u6E21\u3059(CLI \u306E\u547C\u3073\u51FA\u3057\u898F\u7D04)\u3002"
  ];
}
function updateLines() {
  return [
    "ARCHITECTURE \u306E\u66F4\u65B0\u306F\u3001Skill \u30C4\u30FC\u30EB\u3067 metatron:updating-architecture \u3092\u8D77\u52D5\u3057\u3066\u884C\u3046\u3002",
    "\u8A08\u753B\u66F8\u306B stage-* \u306E\u624B\u9806\u304C\u66F8\u304B\u308C\u3066\u3044\u3066\u3082\u3001\u5148\u306B\u30B9\u30AD\u30EB\u3092\u8D77\u52D5\u3059\u308B\u3002"
  ];
}
var PLACEMENT_LINE = "\u4ECA\u5F8C\u306E\u632F\u308B\u821E\u3044\u3092\u6B8B\u3059\u3068\u304D(\u7F6E\u304D\u5834\u3092\u6307\u5B9A\u3055\u308C\u305F\u3068\u304D\u3092\u9664\u304D\u3001\u983C\u307E\u308C\u305F\u3068\u304D\u3082\u3001\u81EA\u5206\u3067 memory \u306A\u3069\u306B\u6B8B\u305D\u3046\u3068\u3059\u308B\u3068\u304D\u3082)\u306F\u3001\u66F8\u304F\u524D\u306B Skill \u30C4\u30FC\u30EB\u3067 metatron:placing-instructions \u3092\u8D77\u52D5\u3057\u3001\u7F6E\u304D\u5834\u3092\u6C7A\u3081\u308B\u3002";
function migrationLines(config, hasArchitecture) {
  const lines = [];
  const rulesDir = legacyRulesDir(config);
  if (LEGACY_RULES_FILES.some(
    (name) => fs5.existsSync(path4.join(config.docRoot, rulesDir, name))
  )) {
    lines.push(
      `\u5EC3\u6B62\u3057\u305F rules(${rulesDir}/)\u304C\u6B8B\u3063\u3066\u3044\u308B\u3002/metatron:update \u3067 ARCHITECTURE \u3068 CLAUDE.md \u3078\u79FB\u884C\u3059\u308B\u3002`
    );
  }
  if (!hasArchitecture) return { lines, screen: lines };
  const screen = [...lines];
  if (!fs5.existsSync(config.configPath)) {
    lines.push(
      "metatron.config.json \u304C\u7121\u304F\u3001codiel \u304C metatron \u306E\u5229\u7528\u3092\u5224\u5B9A\u3067\u304D\u306A\u3044\u3002/metatron:update \u3067\u4F5C\u308B\u3002"
    );
  }
  const { duplicate, dangling } = staleMentions(config);
  if (duplicate.length > 0) {
    const line = `CLAUDE.md \u306B ${duplicate.map((rel) => `@${rel}`).join("\u30FB")} \u304C\u6B8B\u3063\u3066\u304A\u308A\u3001\u672C\u6587\u304C\u4E8C\u91CD\u306B\u8AAD\u307F\u8FBC\u307E\u308C\u308B\u3002/metatron:update \u3067\u6D88\u3059\u3002`;
    lines.push(line);
    screen.push(line);
  }
  if (dangling.length > 0) {
    const line = `CLAUDE.md \u306E ${dangling.map((rel) => `@${rel}`).join("\u30FB")} \u306F\u6307\u3059\u5148\u304C\u7121\u3044(\u79FB\u3057\u305F\u5F8C\u306E\u6B8B\u308A)\u3002/metatron:update \u3067\u6D88\u3059\u3002`;
    lines.push(line);
    screen.push(line);
  }
  return { lines, screen };
}
function rawArchitecturePaths(config) {
  try {
    const raw = JSON.parse(
      readConfigText(config.configPath, config.docRoot)
    );
    const value = raw?.paths?.architecture;
    const items = Array.isArray(value) ? value : [value];
    return items.filter((v) => typeof v === "string" && v.trim() !== "").map((v) => path4.posix.normalize(v.replace(/\\/g, "/")));
  } catch {
    return [];
  }
}
function staleMentions(config) {
  const mentions2 = [...existingMentions(config.docRoot)];
  const documents = /* @__PURE__ */ new Set([
    LEGACY_ARCHITECTURE_PATH,
    ...rawArchitecturePaths(config)
  ]);
  const duplicate = [];
  const dangling = [];
  for (const rel of mentions2) {
    const absolute = path4.resolve(config.docRoot, rel);
    if (rel === config.architectureRelative) {
      duplicate.push(rel);
      continue;
    }
    const looksLikeArchitecture = documents.has(rel) || path4.basename(rel) === config.architectureRelative;
    if (looksLikeArchitecture && !fs5.existsSync(absolute)) dangling.push(rel);
  }
  return { duplicate, dangling };
}
function readArchitecture(config) {
  let target = config.architecturePath;
  if (fs5.existsSync(target)) {
    const real = realFileInside(target, config.docRoot);
    if (real === null) {
      return {
        doc: null,
        unreadable: true,
        warnings: [outsideRootWarning(config.architectureRelative)]
      };
    }
    target = real;
  }
  const file = readArchitectureFile(target);
  const empty = !file.exists || file.text.trim() === "";
  return {
    doc: empty ? null : file.doc,
    unreadable: !file.exists && file.warnings.length > 0,
    warnings: file.warnings
  };
}
function buildSessionStart(config, env) {
  const cli = metatronCliPath(env);
  const arch = readArchitecture(config);
  const hasArchitecture = arch.doc !== null;
  const lines = ["# metatron: \u6848\u5185", ""];
  if (!hasArchitecture) {
    lines.push(
      arch.unreadable ? `\u6B63\u672C\u306E ${config.architectureRelative} \u3092\u8AAD\u3081\u306A\u3044\u3002\u6A29\u9650\u306A\u3069\u3092\u78BA\u304B\u3081\u308B\u3002**\`/metatron:init\` \u3067\u4F5C\u308A\u76F4\u3055\u306A\u3044\u3002**` : config.migrationCandidates.length > 0 ? `\u6B63\u672C\u306E ${config.architectureRelative} \u304C\u307E\u3060\u7121\u3044\u3002**\u65B0\u3057\u304F\u4F5C\u3089\u305A\u3001${config.migrationCandidates.join("\u30FB")} \u3092 \`/metatron:update\` \u3067\u79FB\u3059\u3002**` : "\u3053\u306E\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8\u306B\u306F\u307E\u3060 ARCHITECTURE \u304C\u7121\u3044\u3002**`/metatron:init` \u3067\u4F5C\u6210\u3059\u308B\u3002**",
      ...cliLines(cli)
    );
  } else {
    lines.push(
      `${config.architectureRelative} \u306F metatron \u306E\u7BA1\u7406\u4E0B\u306B\u3042\u308A\u3001\u672C\u6587(\u4E0A\u9650\u3092\u8D85\u3048\u308B\u3068\u304D\u306F\u77ED\u304F\u3057\u305F\u3082\u306E)\u3092\u3053\u306E\u6848\u5185\u306E\u5F8C\u306B\u8F09\u305B\u308B\u3002**\u76F4\u63A5\u7DE8\u96C6\u306F PreToolUse hook \u304C\u62D2\u5426\u3059\u308B\u3002**`,
      ...cliLines(cli),
      ...updateLines(),
      "\u30B5\u30D6\u30A8\u30FC\u30B8\u30A7\u30F3\u30C8\u306B\u306F SubagentStart hook \u304C\u540C\u3058\u672C\u6587\u3092\u6CE8\u5165\u3059\u308B\u3002\u59D4\u8B72\u306E\u4F9D\u983C\u6587\u306B\u306F\u3001\u6587\u66F8\u306E\u539F\u6587\u3082\u8981\u7D04\u3082\u66F8\u304D\u5199\u3055\u306A\u3044\u3002"
    );
  }
  lines.push(PLACEMENT_LINE);
  const migration = migrationLines(config, hasArchitecture);
  lines.push(...migration.lines);
  const warnings = [...config.warnings, ...arch.warnings].slice(
    0,
    MAX_WARNING_LINES
  );
  for (const warning of warnings) lines.push(`\u203B\u6CE8\u610F: ${clipWarning(warning)}`);
  const guide = lines.join("\n");
  return {
    content: arch.doc === null ? capToBudget(`${guide}
`) : fitToBudget(
      guide,
      config.architectureRelative,
      config.architecturePath,
      arch.doc
    ),
    ...migration.screen.length === 0 ? {} : { systemMessage: `metatron: ${migration.screen.join(" ")}` }
  };
}
function alreadyInjected(env, sessionId, agentId) {
  const data = env.CLAUDE_PLUGIN_DATA;
  if (typeof data !== "string" || data === "") return false;
  if (typeof agentId !== "string" || agentId === "") return false;
  const session = typeof sessionId === "string" ? sessionId : "unknown";
  const name = `${session}__${agentId}`.replace(/[^A-Za-z0-9._-]/g, "_");
  const marker = path4.join(data, "subagent-injected", name);
  try {
    if (fs5.existsSync(marker)) return true;
    fs5.mkdirSync(path4.dirname(marker), { recursive: true });
    fs5.writeFileSync(marker, "");
  } catch {
  }
  return false;
}
function sessionMarker(env, sessionId) {
  const data = env.CLAUDE_PLUGIN_DATA;
  if (typeof data !== "string" || data === "") return null;
  if (typeof sessionId !== "string" || sessionId === "") return null;
  return path4.join(
    data,
    "session-injected",
    sessionId.replace(/[^A-Za-z0-9._-]/g, "_")
  );
}
function claimSession(env, sessionId) {
  const marker = sessionMarker(env, sessionId);
  if (marker === null) return false;
  try {
    fs5.mkdirSync(path4.dirname(marker), { recursive: true });
    fs5.writeFileSync(marker, "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}
function buildSubagentStart(config, input, env) {
  const agentType = input.agent_type;
  if (typeof agentType === "string" && config.excludeAgentTypes.includes(agentType))
    return null;
  const arch = readArchitecture(config);
  if (arch.doc === null) return null;
  if (alreadyInjected(env, input.session_id, input.agent_id)) return null;
  const guide = [
    "# metatron: ARCHITECTURE",
    "",
    "\u4EE5\u4E0B\u306F\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8\u306E\u6280\u8853\u7684\u524D\u63D0\u3067\u3042\u308B\u3002\u524D\u63D0\u3068\u3057\u3066\u8AAD\u3080\u3060\u3051\u306B\u3057\u3001\u76F4\u63A5\u7DE8\u96C6\u3057\u306A\u3044\u3002"
  ].join("\n");
  return fitToBudget(
    guide,
    config.architectureRelative,
    config.architecturePath,
    arch.doc
  );
}
try {
  const hookInput = await readHookInput();
  const startDir = typeof hookInput.cwd === "string" && hookInput.cwd !== "" ? hookInput.cwd : process.cwd();
  const config = loadConfig(startDir);
  const event = process.argv[2] ?? hookInput.hook_event_name;
  if (event === "PostCompact") {
    const marker = sessionMarker(process.env, hookInput.session_id);
    if (marker !== null) fs5.rmSync(marker, { force: true });
  } else if (event === "PreToolUse") {
    if (claimSession(process.env, hookInput.session_id)) {
      const subagentType = hookInput.subagent_type;
      if (typeof subagentType === "string" && subagentType !== "") {
        const content = buildSubagentStart(
          config,
          { ...hookInput, agent_type: subagentType, agent_id: void 0 },
          process.env
        );
        if (content !== null) injectContext(content, void 0, "PreToolUse");
      } else {
        const { content } = buildSessionStart(config, process.env);
        injectContext(content, void 0, "PreToolUse");
      }
    }
  } else if (event === "SubagentStart") {
    const content = buildSubagentStart(config, hookInput, process.env);
    if (content !== null) injectContext(content, void 0, "SubagentStart");
  } else {
    const { content, systemMessage } = buildSessionStart(config, process.env);
    injectContext(content, systemMessage);
  }
} catch {
}
