#!/usr/bin/env node

// src/check-intent-env.ts
import { spawnSync as spawnSync2 } from "node:child_process";
import fs2 from "node:fs";
import path2 from "node:path";

// src/hooks/lib.ts
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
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

// src/check-intent-env.ts
var GIT_TIMEOUT_MS = 5000;
function isFile(target) {
  try {
    return fs2.statSync(target).isFile();
  } catch {
    return false;
  }
}
function isDir(target) {
  try {
    return fs2.statSync(target).isDirectory();
  } catch {
    return false;
  }
}
function readFileSafe(target) {
  try {
    return fs2.readFileSync(target, "utf8");
  } catch {
    return null;
  }
}
function readdirSafe(target) {
  try {
    return fs2.readdirSync(target).sort();
  } catch {
    return [];
  }
}
function normalizeHost(value) {
  if (!value)
    return null;
  try {
    const host = value.includes("://") ? new URL(value).host : value.split("/")[0];
    return host ? host.toLowerCase() : null;
  } catch {
    return null;
  }
}
function parseArgs(argv) {
  let projectDir;
  let githubHostArg = null;
  let gitlabHostArg = null;
  let backlogHostArg = null;
  for (let i = 0;i < argv.length; i++) {
    const a = argv[i];
    if (a === "--github-host" || a === "--gitlab-host" || a === "--backlog-host") {
      const value = argv[i + 1]?.startsWith("--") ? undefined : argv[++i];
      if (a === "--github-host")
        githubHostArg = normalizeHost(value);
      else if (a === "--gitlab-host")
        gitlabHostArg = normalizeHost(value);
      else
        backlogHostArg = normalizeHost(value);
    } else if (!a.startsWith("--") && projectDir === undefined)
      projectDir = a;
  }
  return { projectDir, githubHostArg, gitlabHostArg, backlogHostArg };
}
var { projectDir, githubHostArg, gitlabHostArg, backlogHostArg } = parseArgs(process.argv.slice(2));
function resolveStartDir() {
  try {
    return path2.resolve(projectDir ?? process.cwd());
  } catch {
    return projectDir ?? ".";
  }
}
var startDir = resolveStartDir();
function git(...args) {
  try {
    const res = spawnSync2("git", args, {
      cwd: startDir,
      encoding: "utf8",
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true
    });
    if (res.status !== 0)
      return null;
    const out = res.stdout?.trim();
    return out ? out : null;
  } catch {
    return null;
  }
}
var isGitRepo = git("rev-parse", "--is-inside-work-tree") === "true";
var gitToplevel2 = git("rev-parse", "--show-toplevel");
var repoRoot = isGitRepo && gitToplevel2 ? path2.resolve(gitToplevel2) : null;
var remoteUrl = isGitRepo ? git("remote", "get-url", "origin")?.replace(/^(https?:\/\/)[^/]*@/i, "$1") ?? null : null;
var remoteMatch = remoteUrl?.match(/^(?:git@|ssh:\/\/git@|https?:\/\/)([^/:]+)[/:]([^/]+\/[^/]+?)(?:\.git)?\/?$/);
var remoteHost = remoteMatch?.[1] ?? null;
var isGithubHost = remoteHost !== null && /^(?:github\.com|[^./]+\.ghe\.com)$/.test(remoteHost);
var repoSlug = isGithubHost ? remoteMatch?.[2] ?? null : null;
function parseRemote(url) {
  if (!url)
    return null;
  try {
    if (url.includes("://")) {
      const u = new URL(url);
      const web = u.protocol === "http:" || u.protocol === "https:";
      return {
        host: (web ? u.host : u.hostname).toLowerCase(),
        hostname: u.hostname.toLowerCase(),
        path: u.pathname,
        web
      };
    }
    const m = url.match(/^(?:[^@/]+@)?([^/:@]+):(.+)$/);
    if (!m)
      return null;
    const h = m[1].toLowerCase();
    return { host: h, hostname: h, path: m[2], web: false };
  } catch {
    return null;
  }
}
var BACKLOG_HOST = /^[^./]+\.(?:git\.)?backlog\.(?:com|jp)$/;
var ARTIFACTS_HOST = /^[^./]+\.artifacts\.cloudflare\.net$/;
function detectRemote() {
  const r = parseRemote(remoteUrl);
  if (isGithubHost)
    return { service: "github", path: repoSlug, host: r?.host ?? null };
  if (!r)
    return { service: null, path: null, host: null };
  const is = (arg) => arg !== null && (r.host === arg || r.hostname === arg || !r.web && r.hostname === arg.replace(/:\d+$/, ""));
  let service = null;
  if (r.hostname === "gitlab.com" || is(gitlabHostArg))
    service = "gitlab";
  else if (BACKLOG_HOST.test(r.hostname) || is(backlogHostArg))
    service = "backlog";
  else if (ARTIFACTS_HOST.test(r.hostname))
    service = "artifacts";
  if (!service)
    return { service: null, path: null, host: null };
  let p = r.path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  if (r.web && service !== "gitlab")
    p = p.replace(/^git\//, "");
  const segments = p.split("/");
  const valid = segments.every(Boolean) && (service === "gitlab" ? segments.length >= 2 : segments.length === 2);
  return { service, path: valid ? p : null, host: r.host };
}
var remote = detectRemote();
var remoteService = remote.service;
var remotePath = remote.path;
function ghExitZero(args) {
  try {
    return spawnSync2("gh", args, { encoding: "utf8" }).status === 0;
  } catch {
    return false;
  }
}
var ghInstalled = ghExitZero(["--version"]);
var ghHost = githubHostArg ?? remoteHost;
var ghAuthenticated = ghInstalled && ghExitZero(ghHost ? ["auth", "status", "--hostname", ghHost] : ["auth", "status"]);
function ghVersionOf() {
  if (!ghInstalled)
    return null;
  try {
    const res = spawnSync2("gh", ["--version"], { encoding: "utf8" });
    return res.stdout?.match(/gh version (\d+\.\d+\.\d+)/)?.[1] ?? null;
  } catch {
    return null;
  }
}
var ghVersion = ghVersionOf();
function versionGte(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0;i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0)
      return diff > 0;
  }
  return true;
}
var ghAttachSupported = ghVersion !== null && versionGte(ghVersion, "2.99.0") && isGithubHost;
var CLI_TIMEOUT_MS = 1e4;
function runCli(cmd, args) {
  try {
    const res = spawnSync2(cmd, args, {
      cwd: isDir(startDir) ? startDir : undefined,
      encoding: "utf8",
      timeout: CLI_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true
    });
    return { ok: res.status === 0, stdout: res.stdout ?? "" };
  } catch {
    return { ok: false, stdout: "" };
  }
}
function cliState(cmd, relevant, authArgs) {
  const v = runCli(cmd, ["--version"]);
  if (!v.ok)
    return {
      installed: false,
      version: null,
      authenticated: relevant ? false : null
    };
  return {
    installed: true,
    version: v.stdout.match(/(\d+\.\d+\.\d+)/)?.[1] ?? null,
    authenticated: relevant ? runCli(cmd, authArgs).ok : null
  };
}
var glabHost = gitlabHostArg ?? (remoteService === "gitlab" ? remote.host : null) ?? "gitlab.com";
var backlogHost = (backlogHostArg ?? (remoteService === "backlog" ? remote.host : null))?.replace(/^([^./]+)\.git\.(backlog\.(?:com|jp))$/, "$1.$2");
var glab = cliState("glab", gitlabHostArg !== null || remoteService === "gitlab", ["auth", "status", "--hostname", glabHost]);
var bee = cliState("bee", backlogHostArg !== null || remoteService === "backlog", [
  "user",
  "me",
  "--json",
  "id",
  ...backlogHost ? ["--space", backlogHost] : []
]);
var unquote = (v) => v.replace(/^(["'])(.*)\1$/, "$2");
function parseTopLevel(src) {
  const top = {};
  const lines = src.split(`
`);
  for (let i = 0;i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!m)
      continue;
    let value = m[2].trim();
    if (!value) {
      const items = [];
      while (i + 1 < lines.length && /^\s+-\s+/.test(lines[i + 1])) {
        items.push(lines[++i].replace(/^\s+-\s+/, "").trim());
      }
      value = items.join(",");
    }
    top[m[1]] = value;
  }
  return top;
}
function parseTemplate(file, content) {
  let src = content;
  if (file.endsWith(".md")) {
    src = content.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  }
  const top = parseTopLevel(src);
  const labelsRaw = top.labels?.match(/^\[(.*)\]$/)?.[1] ?? top.labels ?? "";
  return {
    file,
    name: unquote(top.name ?? ""),
    about: unquote(top.description ?? top.about ?? ""),
    title: unquote(top.title ?? ""),
    labels: labelsRaw.split(",").map((s) => unquote(s.trim())).filter(Boolean)
  };
}
var templates = [];
var blankIssuesEnabled = true;
var tplDir = repoRoot ? path2.join(repoRoot, ".github", "ISSUE_TEMPLATE") : null;
if (tplDir) {
  const files = readdirSafe(tplDir);
  const read = (f) => readFileSafe(path2.join(tplDir, f));
  templates = files.filter((f) => /\.(md|ya?ml)$/.test(f) && f !== "config.yml").map((f) => ({ f, content: read(f) })).filter((entry) => entry.content !== null).map(({ f, content }) => parseTemplate(f, content));
  const configRaw = files.includes("config.yml") ? read("config.yml") : null;
  if (configRaw !== null) {
    const config = parseTopLevel(configRaw);
    if (config.blank_issues_enabled !== undefined) {
      blankIssuesEnabled = config.blank_issues_enabled !== "false";
    }
  }
}
var docPaths = resolveDocPaths(startDir);
var docRoot = docPaths.docRoot;
var domains = readDomainsResult(startDir);
var architecturePath = isFile(docPaths.architecture) && domains.unreadable !== "outside_root" ? docPaths.architecture : null;
var metatronConfig = isFile(path2.join(docRoot, DOC_CONFIG_FILENAME));
var configWarnings = [...docPaths.warnings, ...domains.warnings];
var intentsDirPath = repoRoot ? path2.join(repoRoot, "docs", "intents") : null;
var intentsDir = intentsDirPath && isDir(intentsDirPath) ? intentsDirPath : null;
function parseIntentTopLevel(block) {
  const top = {};
  for (const line of block.split(`
`)) {
    const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (m)
      top[m[1]] = m[2].trim();
  }
  return top;
}
function parseIntentDoc(file, content) {
  const block = content.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)?.[1];
  if (block === undefined)
    return null;
  const top = parseIntentTopLevel(block.replace(/\r/g, ""));
  if (top.intent === undefined)
    return null;
  const title = content.match(/^# intent:\s*(.*)$/m)?.[1]?.trim() ?? null;
  return {
    file,
    title: title === "" ? null : title,
    slug: top.slug ?? "",
    status: top.status ?? "",
    issue: top.issue ?? "",
    intent: top.intent
  };
}
var existingIntents = [];
if (intentsDir) {
  for (const name of readdirSafe(intentsDir)) {
    if (!name.endsWith(".md"))
      continue;
    const content = readFileSafe(path2.join(intentsDir, name));
    if (content === null)
      continue;
    const parsed = parseIntentDoc(name, content);
    if (parsed)
      existingIntents.push(parsed);
  }
}
var contextDocs = [
  path2.join(docRoot, "CLAUDE.md"),
  path2.join(docRoot, "README.md")
].filter((p) => isFile(p));
console.log(JSON.stringify({
  isGitRepo,
  repoRoot,
  remoteUrl,
  remoteHost,
  repoSlug,
  remoteService,
  remotePath,
  ghInstalled,
  ghVersion,
  ghAuthenticated,
  ghAttachSupported,
  glab,
  bee,
  templates,
  blankIssuesEnabled,
  docRoot,
  configWarnings,
  projectDocs: {
    architecture: architecturePath,
    metatronConfig,
    domainsReadable: domains.domains !== null,
    domainCount: domains.domains ? Object.keys(domains.domains).length : 0
  },
  intentsDir,
  existingIntents,
  contextDocs
}, null, 2));
