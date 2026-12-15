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
function readTextInside(configPath, docRoot2) {
  let real;
  try {
    real = fs.realpathSync(configPath);
    const relative = path.relative(fs.realpathSync(docRoot2), real);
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
function targetInsideDocRoot(target, docRoot2) {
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
    const relative = path.relative(fs.realpathSync(docRoot2), resolve(target));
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
function findDocRoot(startDir2) {
  const start = realpathOrSelf(path.resolve(startDir2 ?? process.cwd()));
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
function normalizeSeparators(value) {
  return value.replace(/\\/g, "/");
}
function looksAbsolute(value) {
  return path.isAbsolute(value) || /^[A-Za-z]:\//.test(value) || value.startsWith("//");
}
function resolveConfiguredPath(docRoot2, raw, label, warnings) {
  if (typeof raw !== "string" || raw.trim() === "") {
    warnings.push(`${label} \u304C\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u3067\u306A\u3044\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`);
    return null;
  }
  const value = normalizeSeparators(raw);
  if (looksAbsolute(value)) {
    warnings.push(`${label} \u304C\u7D76\u5BFE\u30D1\u30B9(${raw})\u306E\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`);
    return null;
  }
  const absolute = path.resolve(docRoot2, value);
  const relative = path.relative(docRoot2, absolute);
  const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  if (escapes) {
    warnings.push(
      `${label} \u304C\u30EB\u30FC\u30C8\u5916(${raw})\u3092\u6307\u3059\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`
    );
    return null;
  }
  return absolute;
}
function resolveFolderArchitectures(docRoot2, raw, warnings) {
  if (raw === void 0) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const root = path.resolve(docRoot2, ARCHITECTURE_PATH);
  const result = [];
  items.forEach((item, index) => {
    const label = Array.isArray(raw) ? `paths.architecture[${index}]` : "paths.architecture";
    const absolute = resolveConfiguredPath(docRoot2, item, label, warnings);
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
function renamedFolders(docRoot2, raw) {
  if (raw === void 0) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const result = [];
  for (const item of items) {
    const absolute = resolveConfiguredPath(docRoot2, item, "", []);
    if (absolute === null) continue;
    if (path.basename(absolute) === ARCHITECTURE_PATH) continue;
    if (!result.includes(absolute)) result.push(absolute);
  }
  return result;
}
function migrationWarning(docRoot2, folders, warnings, renamed = []) {
  const root = path.resolve(docRoot2, ARCHITECTURE_PATH);
  const legacy = path.resolve(docRoot2, LEGACY_ARCHITECTURE_PATH);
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
  const names = candidates.map((p) => path.relative(docRoot2, p).split(path.sep).join("/")).join("\u30FB");
  warnings.push(
    `ARCHITECTURE \u306E\u6B63\u672C\u306F ${ARCHITECTURE_PATH} \u3067\u3059\u3002${names} \u3092 /metatron:update \u3067 ${ARCHITECTURE_PATH} \u3078\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
  );
}
function fallbackDocRoot(startDir2) {
  try {
    return path.resolve(startDir2 ?? process.cwd());
  } catch {
    return startDir2 ?? ".";
  }
}
function loadPathsConfig(startDir2) {
  const warnings = [];
  let docRoot2;
  try {
    docRoot2 = findDocRoot(startDir2);
  } catch {
    docRoot2 = fallbackDocRoot(startDir2);
  }
  const configPath = path.join(docRoot2, DOC_CONFIG_FILENAME);
  let parsed;
  let parseOk = false;
  try {
    let isLink = false;
    try {
      isLink = fs.lstatSync(configPath).isSymbolicLink();
    } catch {
    }
    const outside = isLink && !targetInsideDocRoot(configPath, docRoot2);
    if (outside || existsSafe(configPath)) {
      const text = outside ? null : readTextInside(configPath, docRoot2);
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
  return { docRoot: docRoot2, paths, warnings };
}
function resolveDocPaths(startDir2) {
  const { docRoot: docRoot2, paths, warnings } = loadPathsConfig(startDir2);
  const folders = resolveFolderArchitectures(
    docRoot2,
    paths?.architecture,
    warnings
  );
  migrationWarning(
    docRoot2,
    folders,
    warnings,
    renamedFolders(docRoot2, paths?.architecture)
  );
  return {
    docRoot: docRoot2,
    architecture: path.resolve(docRoot2, ARCHITECTURE_PATH),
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
function readDomainsResult(startDir2) {
  try {
    const { docRoot: docRoot2, architecture } = resolveDocPaths(startDir2);
    if (!targetInsideDocRoot(architecture, docRoot2))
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
    const text = readTextInside(architecture, docRoot2);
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
    const domains2 = validateDomainsValue(parsed);
    return {
      domains: domains2,
      warnings,
      unreadable: domains2 === null ? "invalid_shape" : null
    };
  } catch {
    return { domains: null, warnings: [], unreadable: "read_error" };
  }
}

// src/check-intent-env.ts
var GIT_TIMEOUT_MS = 5e3;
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
  if (!value) return null;
  try {
    const host = value.includes("://") ? new URL(value).host : value.split("/")[0];
    return host ? host.toLowerCase() : null;
  } catch {
    return null;
  }
}
function parseArgs(argv) {
  let projectDir2;
  let githubHostArg2 = null;
  let gitlabHostArg2 = null;
  let backlogHostArg2 = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--github-host" || a === "--gitlab-host" || a === "--backlog-host") {
      const value = argv[i + 1]?.startsWith("--") ? void 0 : argv[++i];
      if (a === "--github-host") githubHostArg2 = normalizeHost(value);
      else if (a === "--gitlab-host") gitlabHostArg2 = normalizeHost(value);
      else backlogHostArg2 = normalizeHost(value);
    } else if (!a.startsWith("--") && projectDir2 === void 0) projectDir2 = a;
  }
  return { projectDir: projectDir2, githubHostArg: githubHostArg2, gitlabHostArg: gitlabHostArg2, backlogHostArg: backlogHostArg2 };
}
var { projectDir, githubHostArg, gitlabHostArg, backlogHostArg } = parseArgs(
  process.argv.slice(2)
);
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
    if (res.status !== 0) return null;
    const out = res.stdout?.trim();
    return out ? out : null;
  } catch {
    return null;
  }
}
var isGitRepo = git("rev-parse", "--is-inside-work-tree") === "true";
var gitToplevel2 = git("rev-parse", "--show-toplevel");
var repoRoot = isGitRepo && gitToplevel2 ? path2.resolve(gitToplevel2) : null;
var remoteUrl = isGitRepo ? git("remote", "get-url", "origin")?.replace(
  /^(https?:\/\/)[^/]*@/i,
  "$1"
) ?? null : null;
var remoteMatch = remoteUrl?.match(
  /^(?:git@|ssh:\/\/git@|https?:\/\/)([^/:]+)[/:]([^/]+\/[^/]+?)(?:\.git)?\/?$/
);
var remoteHost = remoteMatch?.[1] ?? null;
var isGithubHost = remoteHost !== null && /^(?:github\.com|[^./]+\.ghe\.com)$/.test(remoteHost);
var repoSlug = isGithubHost ? remoteMatch?.[2] ?? null : null;
function parseRemote(url) {
  if (!url) return null;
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
    if (!m) return null;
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
  if (!r) return { service: null, path: null, host: null };
  const is = (arg) => arg !== null && (r.host === arg || r.hostname === arg || !r.web && r.hostname === arg.replace(/:\d+$/, ""));
  let service = null;
  if (r.hostname === "gitlab.com" || is(gitlabHostArg)) service = "gitlab";
  else if (BACKLOG_HOST.test(r.hostname) || is(backlogHostArg))
    service = "backlog";
  else if (ARTIFACTS_HOST.test(r.hostname)) service = "artifacts";
  if (!service) return { service: null, path: null, host: null };
  let p = r.path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  if (r.web && service !== "gitlab") p = p.replace(/^git\//, "");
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
var ghAuthenticated = ghInstalled && ghExitZero(
  ghHost ? ["auth", "status", "--hostname", ghHost] : ["auth", "status"]
);
function ghVersionOf() {
  if (!ghInstalled) return null;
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
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return true;
}
var ghAttachSupported = ghVersion !== null && versionGte(ghVersion, "2.99.0") && isGithubHost;
var CLI_TIMEOUT_MS = 1e4;
function runCli(cmd, args) {
  try {
    const res = spawnSync2(cmd, args, {
      cwd: isDir(startDir) ? startDir : void 0,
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
var glab = cliState(
  "glab",
  gitlabHostArg !== null || remoteService === "gitlab",
  ["auth", "status", "--hostname", glabHost]
);
var bee = cliState(
  "bee",
  backlogHostArg !== null || remoteService === "backlog",
  [
    "user",
    "me",
    "--json",
    "id",
    ...backlogHost ? ["--space", backlogHost] : []
  ]
);
var unquote = (v) => v.replace(/^(["'])(.*)\1$/, "$2");
function parseTopLevel(src) {
  const top = {};
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!m) continue;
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
  templates = files.filter((f) => /\.(md|ya?ml)$/.test(f) && f !== "config.yml").map((f) => ({ f, content: read(f) })).filter(
    (entry) => entry.content !== null
  ).map(({ f, content }) => parseTemplate(f, content));
  const configRaw = files.includes("config.yml") ? read("config.yml") : null;
  if (configRaw !== null) {
    const config = parseTopLevel(configRaw);
    if (config.blank_issues_enabled !== void 0) {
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
  for (const line of block.split("\n")) {
    const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (m) top[m[1]] = m[2].trim();
  }
  return top;
}
function parseIntentDoc(file, content) {
  const block = content.match(
    /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
  )?.[1];
  if (block === void 0) return null;
  const top = parseIntentTopLevel(block.replace(/\r/g, ""));
  if (top.intent === void 0) return null;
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
    if (!name.endsWith(".md")) continue;
    const content = readFileSafe(path2.join(intentsDir, name));
    if (content === null) continue;
    const parsed = parseIntentDoc(name, content);
    if (parsed) existingIntents.push(parsed);
  }
}
var contextDocs = [
  path2.join(docRoot, "CLAUDE.md"),
  path2.join(docRoot, "README.md")
].filter((p) => isFile(p));
console.log(
  JSON.stringify(
    {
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
    },
    null,
    2
  )
);
