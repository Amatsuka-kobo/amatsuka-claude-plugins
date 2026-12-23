#!/usr/bin/env node

// src/inject-context.ts
import fs4 from "node:fs";
import path3 from "node:path";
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
function outsideRootWarning(relative) {
  return `${relative} の実体が、metatron.config.json のあるフォルダの中の通常のファイルではないため、注入しません。そのフォルダの外を指すシンボリックリンクになっていないか確かめてください。`;
}

// src/lib/checks.ts
var ECMASCRIPT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs"
]);
var SKIPPED_DIRECTORIES = new Set(["node_modules", ".git"]);

// src/lib/architecture.ts
var UNCLOSED_FENCE_WARNING = "閉じていないコードフェンスがあります。未閉フェンス以降を 1 セクションとして扱いました。";
function splitLines(text) {
  if (text === "")
    return [];
  return text.split(/(?<=\n)/).map((raw) => ({
    raw,
    text: raw.replace(/\n$/, "").replace(/\r$/, "")
  }));
}
function joinRaw(lines, start, end) {
  let out = "";
  for (let i = start;i < end; i++)
    out += lines[i].raw;
  return out;
}
function detectEol(text) {
  return text.includes(`\r
`) ? `\r
` : `
`;
}
var FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
var FENCE_CLOSE_RE = /^ {0,3}(`+|~+)[ \t]*$/;
var HEADING_RE = /^ {0,3}## (.*)$/;
function matchFenceOpen(lineText) {
  const m = FENCE_OPEN_RE.exec(lineText);
  if (!m)
    return null;
  return { char: m[1][0], count: m[1].length, info: m[2] };
}
function isFenceClose(lineText, fence) {
  const m = FENCE_CLOSE_RE.exec(lineText);
  if (!m)
    return false;
  if (m[1][0] !== fence.char)
    return false;
  return m[1].length >= fence.count;
}
function scanFences(text) {
  const lines = splitLines(text);
  const insideFence = new Array(lines.length).fill(false);
  let fence = null;
  for (let i = 0;i < lines.length; i++) {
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
    if (isFenceClose(t, fence))
      fence = null;
  }
  return { lines, insideFence, unclosed: fence !== null, eol: detectEol(text) };
}
function parseArchitecture(text) {
  const scan = scanFences(text);
  const lines = scan.lines;
  const eol = scan.eol;
  const starts = [];
  const headings = [];
  for (let i = 0;i < lines.length; i++) {
    if (scan.insideFence[i])
      continue;
    const heading = HEADING_RE.exec(lines[i].text);
    if (heading) {
      starts.push(i);
      headings.push(heading[1].trim());
    }
  }
  const sections = [];
  for (let s = 0;s < starts.length; s++) {
    const startLine = starts[s];
    const endLine = s + 1 < starts.length ? starts[s + 1] : lines.length;
    const body = joinRaw(lines, startLine + 1, endLine);
    sections.push({
      heading: headings[s],
      headingLine: lines[startLine].text,
      startLine,
      endLine,
      body,
      raw: lines[startLine].raw + body
    });
  }
  const preambleEnd = starts.length > 0 ? starts[0] : lines.length;
  return {
    text,
    eol,
    preamble: joinRaw(lines, 0, preambleEnd),
    sections,
    error: scan.unclosed ? "unclosed_fence" : null,
    warnings: []
  };
}
function parseArchitectureForRead(text) {
  const doc = parseArchitecture(text);
  if (doc.error === null)
    return doc;
  return { ...doc, warnings: [UNCLOSED_FENCE_WARNING] };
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
        fs2.statSync(filePath);
        real = realFileInside(filePath, root);
      }
      const buf = real === null ? null : readRealFile(real);
      if (buf === null)
        outside = true;
      else {
        text = buf.toString("utf8");
        exists = true;
      }
    }
  } catch (err) {
    const code = err?.code;
    if (code !== "ENOENT") {
      warnings.push(`ARCHITECTURE(${filePath})を読めませんでした。未作成として扱います。`);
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

// src/lib/config.ts
import { spawnSync } from "node:child_process";
import fs3 from "node:fs";
import path2 from "node:path";
var CONFIG_FILENAME = "metatron.config.json";
var SUPPORTED_VERSION = 1;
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
    return fs3.realpathSync(dir);
  } catch {
    return dir;
  }
}
function hasConfigFile(dir) {
  try {
    return fs3.existsSync(path2.join(dir, CONFIG_FILENAME));
  } catch {
    return false;
  }
}
function existsGit(dir) {
  try {
    return fs3.existsSync(path2.join(dir, ".git"));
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
function isDocumentName(value) {
  return DOCUMENT_NAMES.includes(value);
}
function resolveDocument(raw, warnings) {
  if (raw === undefined)
    return ARCHITECTURE_PATH;
  if (isDocumentName(raw))
    return raw;
  warnings.push(`document の値(${JSON.stringify(raw)})は ${DOCUMENT_NAMES.join("・")} のどれでもないため、${ARCHITECTURE_PATH} を使います。`);
  return ARCHITECTURE_PATH;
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
function isFileSafe(target) {
  try {
    return fs3.statSync(target).isFile();
  } catch {
    return false;
  }
}
function sameFile(a, b) {
  try {
    return fs3.realpathSync(a) === fs3.realpathSync(b);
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
function buildConfig(docRoot, configPath, configExists, folders, warnings, excludeAgentTypes = [], renamed = [], document = ARCHITECTURE_PATH) {
  const migrationCandidates = document === ARCHITECTURE_PATH ? migrationWarning(docRoot, folders, warnings, renamed) : [];
  return {
    docRoot,
    configPath,
    configExists,
    document,
    architecturePath: path2.resolve(docRoot, document),
    architectureRelative: document,
    folderArchitecturePaths: folders,
    migrationCandidates,
    excludeAgentTypes,
    warnings
  };
}
function defaultsFor(docRoot, warnings) {
  return buildConfig(docRoot, path2.join(docRoot, CONFIG_FILENAME), false, [], warnings);
}
function isSymlink(p) {
  try {
    return fs3.lstatSync(p).isSymbolicLink();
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
    if (outside || fs3.existsSync(configPath)) {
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
  const document = resolveDocument(source?.document, warnings);
  let foldersRaw = paths?.architecture;
  if (document !== ARCHITECTURE_PATH) {
    const empty = foldersRaw === undefined || foldersRaw === "" || Array.isArray(foldersRaw) && foldersRaw.length === 0;
    if (!empty)
      warnings.push(`document が ${document} のため、paths.architecture を無視します。`);
    foldersRaw = undefined;
  }
  const folders = resolveFolderArchitectures(docRoot, foldersRaw, warnings);
  const excludeAgentTypes = resolveExcludeAgentTypes(source, warnings);
  return buildConfig(docRoot, configPath, configExists, folders, warnings, excludeAgentTypes, renamedFolders(docRoot, foldersRaw), document);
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
function injectContext(content, systemMessage, hookEventName = "SessionStart") {
  process.stdout.write(`${JSON.stringify({
    ...systemMessage === undefined ? {} : { systemMessage },
    hookSpecificOutput: {
      hookEventName,
      additionalContext: content
    }
  })}
`);
}

// src/lib/hook-input.ts
var STDIN_TIMEOUT_MS = 2000;
function readHookInput() {
  return new Promise((resolve) => {
    let data = "";
    let settled = false;
    const finish = (value) => {
      if (settled)
        return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      process.stdin.destroy();
      process.exit(0);
    }, STDIN_TIMEOUT_MS);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => {
      try {
        const parsed = JSON.parse(data);
        finish(typeof parsed === "object" && parsed !== null ? parsed : {});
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
  return text.replace(/\r\n/g, `
`);
}
function trimEnd(text) {
  return text.replace(/\s+$/, "");
}
var SENTENCE_END = /。|(?<!\b(?:e\.g|i\.e|etc|vs|cf))\.\s/i;
var MAX_SENTENCE_LINES = 5;
function firstSentence(scan, from, first) {
  let text = first;
  for (let i = from + 1;; i++) {
    const at = `${text} `.search(SENTENCE_END);
    if (at >= 0)
      return text.slice(0, at + 1);
    if (i >= scan.lines.length || i > from + MAX_SENTENCE_LINES)
      return first;
    const next = scan.lines[i].text.trim();
    if (scan.insideFence[i] || next === "" || /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||<!--|`{3,}|~{3,})/.test(next)) {
      return first;
    }
    text += /[^\x20-\x7e]$/.test(text) ? next : ` ${next}`;
  }
}
function isTableDelimiter(line) {
  return line.includes("|") && /^[-\s|:]+$/.test(line);
}
function nextNonEmptyLine(scan, from) {
  for (let i = from;i < scan.lines.length; i++) {
    if (scan.insideFence[i])
      return -1;
    if (scan.lines[i].text.trim() !== "")
      return i;
  }
  return -1;
}
function tableEndLine(scan, from) {
  let i = from;
  while (i < scan.lines.length && !scan.insideFence[i]) {
    const text = scan.lines[i].text.trim();
    if (text === "" || !text.includes("|"))
      break;
    i++;
  }
  return i - 1;
}
function summarizeSection(section) {
  const scan = scanFences(section.body);
  for (let i = 0;i < scan.lines.length; i++) {
    if (scan.insideFence[i])
      continue;
    const line = scan.lines[i].text.trim();
    if (line === "")
      continue;
    if (/^#{1,6}\s/.test(line))
      continue;
    if (line.includes("|")) {
      const delim = nextNonEmptyLine(scan, i + 1);
      if (delim >= 0 && isTableDelimiter(scan.lines[delim].text.trim())) {
        i = tableEndLine(scan, delim + 1);
        continue;
      }
    }
    if (line.startsWith("|"))
      continue;
    if (/^[-=*_\s|:]+$/.test(line))
      continue;
    if (line.startsWith("<!--"))
      continue;
    const prose = trimEnd(line.replace(/^([-*+]|\d+[.)])\s+/, "").replace(/^>\s?/, "")).trim();
    if (prose === "")
      continue;
    return firstSentence(scan, i, prose);
  }
  return null;
}
var ARCH_MODES = ["full", "outline", "headings", "none"];
function renderArchitecture(relative, absolutePath, doc, mode) {
  const head = `## 技術的前提(${relative})`;
  const readAll = `全文は ${absolutePath} を Read する`;
  const preamble = trimEnd(toLf(doc.preamble).replace(/^\s*#\s[^\n]*(\n|$)/, "")).trim();
  const preambleBody = toLf(doc.preamble).replace(/^---\n[\s\S]*?\n---(\n|$)/, "").replace(/^\s*#\s[^\n]*(\n|$)/, "").trim();
  const notice = preambleBody === "" || doc.sections.length === 0 ? [] : ["最初の ## 見出しより前にも本文がある。", ""];
  if (mode === "none") {
    return trimEnd([head, "", `${readAll}。`, "", ...notice].join(`
`));
  }
  if (mode === "headings") {
    return [
      head,
      "",
      `${readAll}(以下はセクションの一覧)。`,
      "",
      ...notice,
      ...doc.sections.map((s) => `- ${s.heading}`)
    ].join(`
`);
  }
  if (mode === "outline") {
    return [
      head,
      "",
      `${readAll}(以下はセクションの一覧と各セクションの要約 1 行)。`,
      "",
      ...notice,
      ...doc.sections.map((s) => {
        const summary = summarizeSection(s);
        return summary === null ? `- ${s.heading}` : `- ${s.heading}: ${summary}`;
      })
    ].join(`
`);
  }
  const parts = [
    preamble,
    ...doc.sections.map((s) => trimEnd(toLf(s.raw)))
  ].filter((raw) => raw !== "");
  return [head, ...parts].join(`

`);
}
function fitToBudget(guide, relative, absolutePath, doc, max = PLATFORM_MAX_CHARS) {
  const modes = doc.sections.length === 0 ? ["full", "none"] : ARCH_MODES;
  for (const mode of modes) {
    const content = `${guide}

${renderArchitecture(relative, absolutePath, doc, mode)}
`;
    if (content.length <= max)
      return content;
  }
  return capToBudget(`${guide}

${renderArchitecture(relative, absolutePath, doc, "none")}
`, max);
}
function capToBudget(content, max = PLATFORM_MAX_CHARS) {
  return content.length <= max ? content : `${content.slice(0, max - 1)}
`;
}
var MAX_WARNING_CHARS = 300;
function clipWarning(warning) {
  return warning.length <= MAX_WARNING_CHARS ? warning : `${warning.slice(0, MAX_WARNING_CHARS)}…`;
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
    const raw = JSON.parse(readConfigText(config.configPath, config.docRoot));
    const dir = raw?.paths?.rulesDir;
    if (typeof dir === "string" && dir.trim() !== "") {
      const value = dir.replace(/\\/g, "/");
      const looksAbsolute = path3.isAbsolute(value) || /^[A-Za-z]:\//.test(value) || value.startsWith("//");
      const relative = path3.relative(config.docRoot, path3.resolve(config.docRoot, value));
      const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path3.sep}`) || path3.isAbsolute(relative);
      if (!looksAbsolute && !escapes)
        return relative.split(path3.sep).join("/");
    }
  } catch {}
  return LEGACY_RULES_DIR;
}
function metatronCliPath(env) {
  const fromEnv = env.CLAUDE_PLUGIN_ROOT;
  const root = typeof fromEnv === "string" && fromEnv !== "" ? path3.resolve(fromEnv) : path3.resolve(path3.dirname(fileURLToPath(import.meta.url)), "..");
  return path3.join(root, "scripts", "metatron.mjs");
}
function cliLines(cli) {
  return [
    "全文取得は次の CLI を使う:",
    "  読む:     metatron-run metatron.mjs get architecture",
    `metatron-run が見つからないときは、node "${cli}" get architecture で呼ぶ。`
  ];
}
function updateLines(hasFolders) {
  return [
    "ARCHITECTURE の更新は、Skill ツールで metatron:updating-architecture を起動して行う。",
    ...hasFolders ? [
      "`paths.architecture` に挙げたフォルダの文書の更新も、同じスキルで行う。"
    ] : [],
    "計画書に ARCHITECTURE を直す手順が書かれていても、先にスキルを起動する。"
  ];
}
var PLACEMENT_LINE = "今後の振る舞いを残すとき(置き場を指定されたときを除き、頼まれたときも、自分で memory などに残そうとするときも)は、書く前に Skill ツールで metatron:placing-instructions を起動し、置き場を決める。";
function migrationLines(config, hasArchitecture) {
  const lines = [];
  const rulesDir = legacyRulesDir(config);
  if (LEGACY_RULES_FILES.some((name) => fs4.existsSync(path3.join(config.docRoot, rulesDir, name)))) {
    lines.push(`廃止した rules(${rulesDir}/)が残っている。/metatron:update で ${config.document === ARCHITECTURE_PATH ? "ARCHITECTURE と CLAUDE.md" : config.document} へ移行する。`);
  }
  if (!hasArchitecture)
    return { lines, screen: lines };
  const screen = [...lines];
  if (!fs4.existsSync(config.configPath)) {
    lines.push("metatron.config.json が無く、codiel が metatron の利用を判定できない。/metatron:update で作る。");
  }
  return { lines, screen };
}
function readArchitecture(config) {
  const file = readArchitectureFile(config.architecturePath, config.docRoot);
  if (file.outside) {
    return {
      doc: null,
      unreadable: true,
      warnings: [outsideRootWarning(config.architectureRelative)]
    };
  }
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
  const injectsBody = config.document === ARCHITECTURE_PATH;
  const lines = ["# metatron: 案内", ""];
  if (!hasArchitecture) {
    lines.push(arch.unreadable ? `正本の ${config.architectureRelative} を読めない。権限などを確かめる。**\`/metatron:init\` で作り直さない。**` : config.migrationCandidates.length > 0 ? `正本の ${config.architectureRelative} がまだ無い。**新しく作らず、${config.migrationCandidates.join("・")} を \`/metatron:update\` で移す。**` : !injectsBody && realFileInside(path3.join(config.docRoot, ARCHITECTURE_PATH), config.docRoot) !== null ? `管理する文書の ${config.document} がまだ無い。**新しく作らず、残っている ${ARCHITECTURE_PATH} を \`/metatron:update\` で移す。**` : `このプロジェクトにはまだ ${injectsBody ? "ARCHITECTURE" : config.document} が無い。**\`/metatron:init\` で作成する。**`, ...cliLines(cli));
  } else if (!injectsBody) {
    lines.push(`metatron が管理する文書は ${config.document} である。この文書は、自由に直接編集してよい。`, "構成や決まりを実装と突き合わせて直すよう利用者が頼んだときは、Skill ツールで metatron:updating-architecture を起動する。", ...cliLines(cli));
  } else {
    lines.push(`${config.architectureRelative} は metatron の管理下にあり、本文(上限を超えるときは短くしたもの)をこの案内の後に載せる。`, ...cliLines(cli), ...updateLines(config.folderArchitecturePaths.length > 0), "サブエージェントには SubagentStart hook が同じ本文を注入する。委譲の依頼文には、文書の原文も要約も書き写さない。");
  }
  lines.push(PLACEMENT_LINE);
  const migration = migrationLines(config, hasArchitecture);
  lines.push(...migration.lines);
  const warnings = [...config.warnings, ...arch.warnings].slice(0, MAX_WARNING_LINES);
  for (const warning of warnings)
    lines.push(`※注意: ${clipWarning(warning)}`);
  const guide = lines.join(`
`);
  return {
    content: arch.doc === null || !injectsBody ? capToBudget(`${guide}
`) : fitToBudget(guide, config.architectureRelative, config.architecturePath, arch.doc),
    ...migration.screen.length === 0 ? {} : { systemMessage: `metatron: ${migration.screen.join(" ")}` }
  };
}
function alreadyInjected(env, sessionId, agentId) {
  const data = env.CLAUDE_PLUGIN_DATA;
  if (typeof data !== "string" || data === "")
    return false;
  if (typeof agentId !== "string" || agentId === "")
    return false;
  const session = typeof sessionId === "string" ? sessionId : "unknown";
  const name = `${session}__${agentId}`.replace(/[^A-Za-z0-9._-]/g, "_");
  const marker = path3.join(data, "subagent-injected", name);
  try {
    if (fs4.existsSync(marker))
      return true;
    fs4.mkdirSync(path3.dirname(marker), { recursive: true });
    fs4.writeFileSync(marker, "");
  } catch {}
  return false;
}
function sessionMarker(env, sessionId) {
  const data = env.CLAUDE_PLUGIN_DATA;
  if (typeof data !== "string" || data === "")
    return null;
  if (typeof sessionId !== "string" || sessionId === "")
    return null;
  return path3.join(data, "session-injected", sessionId.replace(/[^A-Za-z0-9._-]/g, "_"));
}
function claimSession(env, sessionId) {
  const marker = sessionMarker(env, sessionId);
  if (marker === null)
    return false;
  try {
    fs4.mkdirSync(path3.dirname(marker), { recursive: true });
    fs4.writeFileSync(marker, "", { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}
function buildSubagentStart(config, input, env) {
  if (config.document !== ARCHITECTURE_PATH)
    return null;
  const agentType = input.agent_type;
  if (typeof agentType === "string" && config.excludeAgentTypes.includes(agentType))
    return null;
  const arch = readArchitecture(config);
  if (arch.doc === null)
    return null;
  if (alreadyInjected(env, input.session_id, input.agent_id))
    return null;
  const guide = [
    "# metatron: ARCHITECTURE",
    "",
    "以下はプロジェクトの技術的前提である。前提として読み、更新が必要なら依頼元に報告する。"
  ].join(`
`);
  return fitToBudget(guide, config.architectureRelative, config.architecturePath, arch.doc);
}
try {
  const hookInput = await readHookInput();
  const startDir = typeof hookInput.cwd === "string" && hookInput.cwd !== "" ? hookInput.cwd : process.cwd();
  const config = loadConfig(startDir);
  const event = process.argv[2] ?? hookInput.hook_event_name;
  if (event === "PostCompact") {
    const marker = sessionMarker(process.env, hookInput.session_id);
    if (marker !== null)
      fs4.rmSync(marker, { force: true });
  } else if (event === "PreToolUse") {
    if (claimSession(process.env, hookInput.session_id)) {
      const subagentType = hookInput.subagent_type;
      if (typeof subagentType === "string" && subagentType !== "") {
        const content = buildSubagentStart(config, { ...hookInput, agent_type: subagentType, agent_id: undefined }, process.env);
        if (content !== null)
          injectContext(content, undefined, "PreToolUse");
      } else {
        const { content } = buildSessionStart(config, process.env);
        injectContext(content, undefined, "PreToolUse");
      }
    }
  } else if (event === "SubagentStart") {
    const content = buildSubagentStart(config, hookInput, process.env);
    if (content !== null)
      injectContext(content, undefined, "SubagentStart");
  } else {
    const { content, systemMessage } = buildSessionStart(config, process.env);
    injectContext(content, systemMessage);
  }
} catch {}
