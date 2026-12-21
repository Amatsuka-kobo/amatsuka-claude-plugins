#!/usr/bin/env node

// src/hooks/capture-subagent-stop.ts
import path8 from "node:path";

// src/lib/config.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/lib/atomic.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// src/lib/frontmatter.ts
function quote(v) {
  return /[:#"[\],]|^[\s\d]|\s$|^$/.test(v) ? JSON.stringify(v) : v;
}
function unquote(v) {
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  return v;
}
function serializeFrontmatter(data) {
  const lines = ["---"];
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      lines.push(`${key}: [${value.map(quote).join(", ")}]`);
    } else {
      lines.push(`${key}: ${quote(String(value))}`);
    }
  }
  lines.push("---");
  return lines.join(`
`);
}
function parseFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m)
    return { data: {}, body: text };
  const data = {};
  for (const line of m[1].split(`
`)) {
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (!kv)
      continue;
    const [, key, raw] = kv;
    const value = raw.trimEnd();
    if (value.startsWith("[") && value.endsWith("]")) {
      const inner = value.slice(1, -1).trim();
      data[key] = inner === "" ? [] : inner.split(",").map((s) => unquote(s.trim()));
    } else {
      data[key] = unquote(value);
    }
  }
  return { data, body: text.slice(m[0].length) };
}

// src/lib/config.ts
var DEFAULT_ARTIFACT_GLOBS = ["docs/**/*.md"];
var DEFAULT_PORT = 7373;
function defaults() {
  return {
    viewer: "files",
    captureTargets: { diff: true, artifact: true, test: true },
    artifactGlobs: [...DEFAULT_ARTIFACT_GLOBS],
    testCommands: [],
    injectionTiming: "hybrid",
    theme: "device",
    port: DEFAULT_PORT
  };
}
function configPath(projectDir) {
  return path2.join(projectDir, ".claude", "pitcrew.local.md");
}
function oneOf(value, allowed) {
  return typeof value === "string" && allowed.includes(value) ? value : null;
}
function asArray(value) {
  return Array.isArray(value) ? value.filter((v) => v !== "") : null;
}
function loadConfig(projectDir) {
  const cfg = defaults();
  let raw;
  try {
    raw = fs2.readFileSync(configPath(projectDir), "utf8");
  } catch {
    return cfg;
  }
  const { data } = parseFrontmatter(raw);
  const viewer = oneOf(data.viewer, ["browser", "tui", "files"]);
  if (viewer)
    cfg.viewer = viewer;
  const targets = asArray(data.capture_targets);
  if (targets)
    cfg.captureTargets = {
      diff: targets.includes("diff"),
      artifact: targets.includes("artifact"),
      test: targets.includes("test")
    };
  const globs = asArray(data.artifact_globs);
  if (globs && globs.length > 0)
    cfg.artifactGlobs = globs;
  const commands = asArray(data.test_commands);
  if (commands)
    cfg.testCommands = commands;
  const timing = oneOf(data.injection_timing, [
    "hybrid",
    "turn-boundary",
    "immediate"
  ]);
  if (timing)
    cfg.injectionTiming = timing;
  const theme = oneOf(data.theme, ["device", "light", "dark"]);
  if (theme)
    cfg.theme = theme;
  if (typeof data.port === "string" && /^\d+$/.test(data.port)) {
    const port = Number(data.port);
    if (port >= 1 && port <= 65535)
      cfg.port = port;
  }
  return cfg;
}

// src/lib/git.ts
import { execFileSync } from "node:child_process";
import fs3 from "node:fs";
import os from "node:os";
import path3 from "node:path";
function pathKey() {
  return Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
}
function git(projectDir, args, env) {
  const gitPath = (process.env[pathKey()] ?? "").split(path3.delimiter).filter((e) => path3.isAbsolute(e)).join(path3.delimiter);
  if (gitPath === "")
    throw new Error("git を探す PATH が空");
  return execFileSync("git", args, {
    cwd: projectDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, ...env, [pathKey()]: gitPath }
  });
}
function snapshotWorktree(projectDir) {
  const tmpIndex = path3.join(os.tmpdir(), `pitcrew-index-${process.pid}-${Date.now()}`);
  try {
    const env = { GIT_INDEX_FILE: tmpIndex };
    try {
      git(projectDir, ["read-tree", "HEAD"], env);
    } catch {
      git(projectDir, ["read-tree", "--empty"], env);
    }
    git(projectDir, ["add", "-A", "--", "."], env);
    git(projectDir, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", ".pitcrew"], env);
    return git(projectDir, ["write-tree"], env).trim();
  } catch {
    return null;
  } finally {
    fs3.rmSync(tmpIndex, { force: true });
  }
}
function diffBetween(projectDir, baseTree, headTree) {
  const diff = git(projectDir, [
    "diff",
    "--no-color",
    "--no-ext-diff",
    baseTree,
    headTree
  ]);
  const nameOnly = git(projectDir, ["diff", "--name-only", baseTree, headTree]);
  return {
    diff,
    paths: nameOnly.split(`
`).filter((p) => p.trim() !== "")
  };
}
function baselineTree(projectDir) {
  try {
    return git(projectDir, ["rev-parse", "HEAD^{tree}"]).trim();
  } catch {
    try {
      return git(projectDir, ["hash-object", "-t", "tree", "/dev/null"]).trim();
    } catch {
      return null;
    }
  }
}

// src/lib/hook-io.ts
import fs5 from "node:fs";
import path5 from "node:path";

// src/lib/run.ts
import fs4 from "node:fs";
import path4 from "node:path";
function pitcrewDir(projectDir) {
  return path4.join(projectDir, ".pitcrew");
}
function initialRun() {
  return {
    startedAt: new Date().toISOString(),
    lastCaptureCommit: null,
    lastCaptureAt: null,
    nextReviewId: 1
  };
}
function loadRun(projectDir) {
  const file = path4.join(pitcrewDir(projectDir), "run.json");
  let raw;
  try {
    raw = fs4.readFileSync(file, "utf8");
  } catch {
    return initialRun();
  }
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || typeof parsed.nextReviewId !== "number" || !Number.isInteger(parsed.nextReviewId) || parsed.nextReviewId < 1)
      return initialRun();
    return {
      startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : new Date().toISOString(),
      lastCaptureCommit: typeof parsed.lastCaptureCommit === "string" ? parsed.lastCaptureCommit : null,
      lastCaptureAt: typeof parsed.lastCaptureAt === "string" ? parsed.lastCaptureAt : null,
      nextReviewId: parsed.nextReviewId,
      ...typeof parsed.phase === "string" ? { phase: parsed.phase } : {}
    };
  } catch {
    return initialRun();
  }
}
function saveRun(projectDir, run) {
  writeFileAtomic(path4.join(pitcrewDir(projectDir), "run.json"), `${JSON.stringify(run, null, 2)}
`);
}

// src/lib/hook-io.ts
function readStdinSync() {
  try {
    return JSON.parse(fs5.readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}
function resolveProjectDir(input) {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
}
function logError(projectDir, context, err) {
  try {
    const logDir = path5.join(pitcrewDir(projectDir), "log");
    fs5.mkdirSync(logDir, { recursive: true });
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    fs5.appendFileSync(path5.join(logDir, "errors.log"), `${new Date().toISOString()} [${context}] ${message}
`);
  } catch {}
}

// src/lib/lock.ts
import fs6 from "node:fs";
import path6 from "node:path";
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function tryAcquire(lockFile) {
  try {
    const fd = fs6.openSync(lockFile, "wx");
    fs6.writeSync(fd, JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() }));
    fs6.closeSync(fd);
    return true;
  } catch {
    return false;
  }
}
function isEnoent(error) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
function acquire(lockFile, opts) {
  const deadline = Date.now() + opts.waitBudgetMs;
  for (;; ) {
    if (Date.now() >= deadline)
      return false;
    if (tryAcquire(lockFile))
      return true;
    try {
      const st = fs6.statSync(lockFile);
      if (Date.now() - st.mtimeMs > opts.staleMs) {
        try {
          fs6.rmSync(lockFile, { force: true });
          continue;
        } catch (error) {
          if (isEnoent(error))
            continue;
        }
      }
    } catch (error) {
      if (isEnoent(error))
        continue;
    }
    sleepSync(opts.retryIntervalMs);
  }
}
function withRunLock(projectDir, fn, opts = {}) {
  const resolved = {
    waitBudgetMs: opts.waitBudgetMs ?? 3000,
    staleMs: opts.staleMs ?? 1e4,
    retryIntervalMs: opts.retryIntervalMs ?? 50
  };
  const lockFile = path6.join(pitcrewDir(projectDir), "run.lock");
  let acquired = false;
  try {
    fs6.mkdirSync(path6.dirname(lockFile), { recursive: true });
    acquired = acquire(lockFile, resolved);
  } catch {
    acquired = false;
  }
  if (!acquired)
    logError(projectDir, "with-run-lock", new Error("run.lock を取得できないためロックなしで続行"));
  try {
    return fn();
  } finally {
    if (acquired)
      fs6.rmSync(lockFile, { force: true });
  }
}

// src/lib/review.ts
import path7 from "node:path";
var MAX_BODY_LINES = 600;
function slugify(text) {
  const s = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return s || "item";
}
function truncateBody(body) {
  const lines = body.split(`
`);
  if (lines.length <= MAX_BODY_LINES)
    return body;
  return [
    ...lines.slice(0, MAX_BODY_LINES),
    "",
    `> (以降 ${lines.length - MAX_BODY_LINES} 行を省略。全文は作業ツリーの対象ファイルを参照)`
  ].join(`
`);
}
function commentTemplate(id, item) {
  const fm = serializeFrontmatter({
    urgency: "normal",
    paths: item.paths,
    reviewId: id,
    ...item.base ? { base: item.base } : {}
  });
  return [
    "---",
    "",
    "## コメントする場合",
    "",
    "以下を `.pitcrew/comments/c-<連番>.md` として保存してください" + "(urgency は urgent | normal)。",
    "",
    "```markdown",
    fm,
    "(ここにコメント本文)",
    "```"
  ].join(`
`);
}
function renderReviewItem(id, item, now) {
  const fm = {
    id,
    type: item.type,
    agent: item.agent,
    created: now.toISOString(),
    ...item.base ? { base: item.base } : {},
    ...item.head ? { head: item.head } : {},
    paths: item.paths
  };
  return [
    serializeFrontmatter(fm),
    `# ${item.title}`,
    "",
    truncateBody(item.body).trimEnd(),
    "",
    commentTemplate(id, item),
    ""
  ].join(`
`);
}
function writeReviewItem(projectDir, run, item) {
  const id = String(run.nextReviewId).padStart(3, "0");
  const slugSource = item.paths[0] ? path7.basename(item.paths[0]) : item.title;
  const file = path7.join(pitcrewDir(projectDir), "review", `${id}-${item.type}-${slugify(slugSource)}.md`);
  writeFileAtomic(file, renderReviewItem(id, item, new Date));
  return { file, id, run: { ...run, nextReviewId: run.nextReviewId + 1 } };
}

// src/hooks/capture-subagent-stop.ts
var input = readStdinSync();
if (!input)
  process.exit(0);
var projectDir = resolveProjectDir(input);
try {
  if (!loadConfig(projectDir).captureTargets.diff)
    process.exit(0);
  const head = snapshotWorktree(projectDir);
  if (!head)
    process.exit(0);
  withRunLock(projectDir, () => {
    const run = loadRun(projectDir);
    const base = run.lastCaptureCommit ?? baselineTree(projectDir);
    const now = new Date().toISOString();
    if (!base || base === head) {
      saveRun(projectDir, {
        ...run,
        lastCaptureCommit: head,
        lastCaptureAt: now
      });
      return;
    }
    const { diff, paths } = diffBetween(projectDir, base, head);
    if (paths.length === 0) {
      saveRun(projectDir, {
        ...run,
        lastCaptureCommit: head,
        lastCaptureAt: now
      });
      return;
    }
    const first = path8.basename(paths[0]);
    const title = paths.length === 1 ? `${first} の diff` : `${first} ほか ${paths.length - 1} ファイルの diff`;
    const item = {
      type: "diff",
      title,
      agent: input.agent_type ?? input.agent_id ?? "subagent",
      paths,
      base: base.slice(0, 7),
      head: head.slice(0, 7),
      body: `\`\`\`diff
${diff.trimEnd()}
\`\`\`
`
    };
    const res = writeReviewItem(projectDir, run, item);
    saveRun(projectDir, {
      ...res.run,
      lastCaptureCommit: head,
      lastCaptureAt: now
    });
  });
} catch (err) {
  logError(projectDir, "capture-subagent-stop", err);
}
process.exit(0);
