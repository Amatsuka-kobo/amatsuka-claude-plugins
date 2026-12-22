#!/usr/bin/env node

// src/hooks/capture-post-tool-use.ts
import fs7 from "node:fs";
import path10 from "node:path";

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

// src/lib/capture-rules.ts
import fs4 from "node:fs";
import path4 from "node:path";

// src/lib/config.ts
import fs2 from "node:fs";
import path2 from "node:path";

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

// src/lib/run.ts
import fs3 from "node:fs";
import path3 from "node:path";
function pitcrewDir(projectDir) {
  return path3.join(projectDir, ".pitcrew");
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
  const file = path3.join(pitcrewDir(projectDir), "run.json");
  let raw;
  try {
    raw = fs3.readFileSync(file, "utf8");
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
  writeFileAtomic(path3.join(pitcrewDir(projectDir), "run.json"), `${JSON.stringify(run, null, 2)}
`);
}

// src/lib/capture-rules.ts
function isArtifactPath(relPath, globs = DEFAULT_ARTIFACT_GLOBS) {
  const p = relPath.replaceAll("\\", "/");
  if (p.startsWith("docs/chat/"))
    return false;
  return globs.some((g) => path4.matchesGlob(p, g));
}
function findReviewItemForPath(projectDir, type, relPath) {
  const reviewDir = path4.join(pitcrewDir(projectDir), "review");
  let names;
  try {
    names = fs4.readdirSync(reviewDir);
  } catch {
    return null;
  }
  for (const name of names.sort()) {
    if (!name.endsWith(".md"))
      continue;
    const file = path4.join(reviewDir, name);
    let data;
    try {
      data = parseFrontmatter(fs4.readFileSync(file, "utf8")).data;
    } catch {
      continue;
    }
    const paths = data.paths;
    if (data.type === type && typeof data.id === "string" && Array.isArray(paths) && paths.length === 1 && paths[0] === relPath)
      return { file, id: data.id };
  }
  return null;
}
var TEST_COMMAND_PREFIXES = [
  "pnpm test",
  "pnpm build",
  "pnpm typecheck",
  "pnpm lint",
  "pnpm vitest",
  "npm test",
  "npm run test",
  "npm run build",
  "yarn test",
  "yarn build",
  "npx vitest",
  "vitest",
  "pytest",
  "go test",
  "cargo test",
  "make test",
  "make build"
];
function matchTestCommand(command, extraPrefixes = []) {
  const trimmed = command.trimStart();
  for (const prefix of [...TEST_COMMAND_PREFIXES, ...extraPrefixes]) {
    if (trimmed === prefix || trimmed.startsWith(`${prefix} `))
      return prefix;
  }
  return null;
}
function extractBashResult(toolResponse) {
  let output = "";
  if (typeof toolResponse === "string") {
    output = toolResponse;
  } else if (toolResponse && typeof toolResponse === "object") {
    const r = toolResponse;
    const parts = [];
    if (typeof r.stdout === "string" && r.stdout !== "")
      parts.push(r.stdout);
    if (typeof r.stderr === "string" && r.stderr !== "")
      parts.push(r.stderr);
    if (parts.length === 0 && typeof r.output_for_prompt === "string")
      parts.push(r.output_for_prompt);
    output = parts.join(`
`);
    if (typeof r.exit_code === "number")
      return { output, failed: r.exit_code !== 0 };
  }
  const failed = /\b(fail(?:ed)?|errors?)\b/i.test(output.slice(-2000));
  return { output, failed };
}
function summarizeOutput(output, maxLines = 120) {
  const lines = output.split(`
`);
  if (lines.length <= maxLines)
    return output;
  return [
    `> (先頭 ${lines.length - maxLines} 行を省略)`,
    ...lines.slice(-maxLines)
  ].join(`
`);
}

// src/lib/git.ts
import { execFileSync } from "node:child_process";
import path5 from "node:path";
function pathKey() {
  return Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
}
function git(projectDir, args, env) {
  const gitPath = (process.env[pathKey()] ?? "").split(path5.delimiter).filter((e) => path5.isAbsolute(e)).join(path5.delimiter);
  if (gitPath === "")
    throw new Error("git を探す PATH が空");
  return execFileSync("git", args, {
    cwd: projectDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, ...env, [pathKey()]: gitPath }
  });
}
function headCommit(projectDir) {
  try {
    return git(projectDir, ["rev-parse", "--short", "HEAD"]).trim();
  } catch {
    return null;
  }
}

// src/lib/hook-io.ts
import fs5 from "node:fs";
import path6 from "node:path";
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
    const logDir = path6.join(pitcrewDir(projectDir), "log");
    fs5.mkdirSync(logDir, { recursive: true });
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    fs5.appendFileSync(path6.join(logDir, "errors.log"), `${new Date().toISOString()} [${context}] ${message}
`);
  } catch {}
}

// src/lib/lock.ts
import fs6 from "node:fs";
import path7 from "node:path";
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
  const lockFile = path7.join(pitcrewDir(projectDir), "run.lock");
  let acquired = false;
  try {
    fs6.mkdirSync(path7.dirname(lockFile), { recursive: true });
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
import path8 from "node:path";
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
  const slugSource = item.paths[0] ? path8.basename(item.paths[0]) : item.title;
  const file = path8.join(pitcrewDir(projectDir), "review", `${id}-${item.type}-${slugify(slugSource)}.md`);
  writeFileAtomic(file, renderReviewItem(id, item, new Date));
  return { file, id, run: { ...run, nextReviewId: run.nextReviewId + 1 } };
}

// src/lib/tools.ts
import path9 from "node:path";
var WHOLE_TOOLS = new Set(["Write", "write"]);
var EDIT_TOOLS = new Set(["Edit", "search_replace"]);
var SHELL_TOOLS = new Set(["Bash", "run_terminal_command"]);
var PATCH_FILE = /^\*\*\* (Add|Update) File: (.+)$/;
var PATCH_MOVE = /^\*\*\* Move to: (.+)$/;
function isShellTool(toolName) {
  return typeof toolName === "string" && SHELL_TOOLS.has(toolName);
}
function patchTargets(patch, cwd) {
  const targets = [];
  for (const line of patch.split(/\r?\n/)) {
    const file = PATCH_FILE.exec(line);
    if (file) {
      targets.push({
        filePath: path9.resolve(cwd, file[2].trim()),
        whole: file[1] === "Add"
      });
      continue;
    }
    const moved = PATCH_MOVE.exec(line);
    const last = targets.at(-1);
    if (moved && last)
      last.filePath = path9.resolve(cwd, moved[1].trim());
  }
  return targets;
}
function writeTargets(input, projectDir) {
  const name = input.tool_name;
  const toolInput = input.tool_input;
  if (typeof name !== "string" || !toolInput)
    return [];
  const cwd = typeof input.cwd === "string" && input.cwd !== "" ? input.cwd : projectDir;
  if (name === "apply_patch")
    return typeof toolInput.command === "string" ? patchTargets(toolInput.command, cwd) : [];
  if (!WHOLE_TOOLS.has(name) && !EDIT_TOOLS.has(name))
    return [];
  const filePath = toolInput.file_path;
  if (typeof filePath !== "string" || filePath === "")
    return [];
  const oldString = toolInput.old_string;
  const newString = toolInput.new_string;
  return [
    {
      filePath: path9.resolve(cwd, filePath),
      whole: WHOLE_TOOLS.has(name),
      ...typeof oldString === "string" && typeof newString === "string" ? { oldString, newString } : {}
    }
  ];
}

// src/hooks/capture-post-tool-use.ts
function captureArtifact(projectDir, input, config, target) {
  const filePath = target.filePath;
  const rel = path10.relative(projectDir, filePath).replaceAll("\\", "/");
  if (rel.startsWith("..") || path10.isAbsolute(rel))
    return;
  if (!isArtifactPath(rel, config.artifactGlobs))
    return;
  let content;
  try {
    content = fs7.readFileSync(filePath, "utf8");
  } catch {
    return;
  }
  const sections = [`\`\`\`\`markdown
${content.trimEnd()}
\`\`\`\``];
  const oldStr = target.oldString;
  const newStr = target.newString;
  if (typeof oldStr === "string" && typeof newStr === "string") {
    sections.push([
      "## 変更概要",
      "",
      "変更前:",
      `\`\`\`\`
${oldStr}
\`\`\`\``,
      "変更後:",
      `\`\`\`\`
${newStr}
\`\`\`\``
    ].join(`
`));
  }
  const item = {
    type: "artifact",
    title: `${rel} の${target.whole ? "作成・更新" : "更新"}`,
    agent: input.agent_type ?? "session",
    paths: [rel],
    base: null,
    head: headCommit(projectDir),
    body: sections.join(`

`)
  };
  const existing = findReviewItemForPath(projectDir, "artifact", rel);
  if (existing) {
    writeFileAtomic(existing.file, renderReviewItem(existing.id, item, new Date));
    return;
  }
  withRunLock(projectDir, () => {
    const run = loadRun(projectDir);
    const res = writeReviewItem(projectDir, run, item);
    saveRun(projectDir, res.run);
  });
}
function captureTestResult(projectDir, input, config) {
  const command = input.tool_input?.command;
  if (typeof command !== "string")
    return;
  const matched = matchTestCommand(command, config.testCommands);
  if (!matched)
    return;
  const result = extractBashResult(input.tool_response);
  const failureEvent = input.hook_event_name === "PostToolUseFailure";
  const output = [
    result.output,
    typeof input.error === "string" ? input.error : ""
  ].filter((part) => part !== "").join(`
`);
  const status = failureEvent ? "失敗" : result.failed ? "失敗の疑い" : "成功";
  const reason = failureEvent ? "PostToolUseFailure イベント" : "出力からの機械的推定";
  const body = [
    `- コマンド: \`${command}\``,
    `- 結果: ${status}(${reason})`,
    "",
    "## 出力(末尾)",
    "",
    `\`\`\`
${summarizeOutput(output).trimEnd()}
\`\`\``
  ].join(`
`);
  const item = {
    type: "test",
    title: `${matched} の実行結果: ${status}`,
    agent: input.agent_type ?? "session",
    paths: [],
    base: null,
    head: headCommit(projectDir),
    body
  };
  withRunLock(projectDir, () => {
    const run = loadRun(projectDir);
    const res = writeReviewItem(projectDir, run, item);
    saveRun(projectDir, res.run);
  });
}
var input = readStdinSync();
if (!input)
  process.exit(0);
var projectDir = resolveProjectDir(input);
try {
  const config = loadConfig(projectDir);
  const targets = writeTargets(input, projectDir);
  if (targets.length > 0) {
    if (config.captureTargets.artifact)
      for (const target of targets)
        captureArtifact(projectDir, input, config, target);
  } else if (isShellTool(input.tool_name)) {
    if (config.captureTargets.test)
      captureTestResult(projectDir, input, config);
  }
} catch (err) {
  logError(projectDir, "capture-post-tool-use", err);
}
process.exit(0);
