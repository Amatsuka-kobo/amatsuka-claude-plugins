#!/usr/bin/env node

// src/check-intent-env.ts
import { spawnSync as spawnSync2 } from "node:child_process";
import fs2 from "node:fs";
import path2 from "node:path";

// src/hooks/lib.ts
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
function isUnder(p, dir) {
  const rel = path.relative(dir, p);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}
var ARCHITECTURE_PATH = "ARCHITECTURE.md";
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
function findRepoRoot(startDir) {
  const start = realpathOrSelf(path.resolve(startDir));
  return gitToplevel(start) ?? start;
}
function resolveDocPaths(startDir) {
  const docRoot = findRepoRoot(startDir);
  const architecture = path.join(docRoot, ARCHITECTURE_PATH);
  try {
    fs.lstatSync(architecture);
  } catch {
    return { docRoot, architecture: null, warnings: [] };
  }
  try {
    const real = fs.realpathSync(architecture);
    if (isUnder(real, docRoot) && fs.statSync(real).isFile())
      return { docRoot, architecture, warnings: [] };
  } catch {}
  return {
    docRoot,
    architecture: null,
    warnings: [
      `${ARCHITECTURE_PATH} の実体が、リポジトリの外にあるか通常のファイルでないため、読みません。`
    ]
  };
}
function readConfigObject(codielRoot) {
  const file = path.join(codielRoot, ".codiel", "config.json");
  if (!fs.existsSync(file))
    return {};
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} を JSON として読めません`);
  }
  if (!isPlainObject(cfg))
    throw new Error(`${file} は JSON のオブジェクトにしてください`);
  return cfg;
}
function isDomains(value) {
  if (!isPlainObject(value))
    return false;
  const globs = Object.values(value);
  return globs.length > 0 && globs.every((g) => Array.isArray(g) && g.length > 0 && g.every((item) => typeof item === "string"));
}
function readDomainsResult(startDir) {
  let domains;
  try {
    domains = readConfigObject(findProjectRoot(path.resolve(startDir))).domains;
  } catch {
    return { domains: null, unreadable: "read_error" };
  }
  if (domains === undefined)
    return { domains: null, unreadable: "domains_missing" };
  return isDomains(domains) ? { domains, unreadable: null } : { domains: null, unreadable: "invalid_shape" };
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
var { domains } = readDomainsResult(startDir);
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
  configWarnings: docPaths.warnings,
  projectDocs: {
    architecture: docPaths.architecture,
    domainsReadable: domains !== null,
    domainCount: Object.keys(domains ?? {}).length
  },
  intentsDir,
  existingIntents,
  contextDocs
}, null, 2));
