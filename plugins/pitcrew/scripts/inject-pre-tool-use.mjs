#!/usr/bin/env node

// src/hooks/inject-pre-tool-use.ts
import path6 from "node:path";

// src/lib/comments.ts
import fs from "node:fs";
import path2 from "node:path";

// src/lib/frontmatter.ts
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

// src/lib/run.ts
import path from "node:path";
function pitcrewDir(projectDir) {
  return path.join(projectDir, ".pitcrew");
}

// src/lib/comments.ts
function commentsDir(projectDir) {
  return path2.join(pitcrewDir(projectDir), "comments");
}
function processedDir(projectDir) {
  return path2.join(commentsDir(projectDir), "processed");
}
function asPaths(value) {
  if (Array.isArray(value))
    return value;
  if (typeof value === "string" && value !== "")
    return [value];
  return [];
}
function asString(value) {
  return typeof value === "string" && value !== "" ? value : null;
}
function listComments(projectDir) {
  const dir = commentsDir(projectDir);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const comments = [];
  for (const name of names.sort()) {
    if (!name.endsWith(".md"))
      continue;
    const file = path2.join(dir, name);
    let raw;
    try {
      if (!fs.statSync(file).isFile())
        continue;
      raw = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const { data, body } = parseFrontmatter(raw);
    comments.push({
      name,
      file,
      urgency: data.urgency === "urgent" ? "urgent" : "normal",
      paths: asPaths(data.paths),
      reviewId: asString(data.reviewId),
      base: asString(data.base),
      body: body.trim()
    });
  }
  return comments;
}
function pathMatchesComment(commentPath, targetRel) {
  const cp = commentPath.replaceAll("\\", "/").replace(/\/+$/, "");
  if (cp === "")
    return false;
  const target = targetRel.replaceAll("\\", "/");
  return target === cp || target.startsWith(`${cp}/`);
}
function claimComment(projectDir, name) {
  try {
    fs.mkdirSync(processedDir(projectDir), { recursive: true });
    fs.renameSync(path2.join(commentsDir(projectDir), name), path2.join(processedDir(projectDir), name));
    return true;
  } catch {
    return false;
  }
}
function renderInjection(comments, maxChars) {
  const head = `[pitcrew] 人間レビュアーからのコメント(${comments.length} 件)。` + "内容を確認し、作業に反映してください。" + "base はコメント時点の commit を指すため、対象箇所が既に変わっている場合は" + "現状と照合して自分で判断してください。";
  const sections = comments.map((c) => {
    const meta = [
      `urgency: ${c.urgency}`,
      c.paths.length > 0 ? `paths: ${c.paths.join(", ")}` : null,
      c.base ? `base: ${c.base}` : null,
      c.reviewId ? `reviewId: ${c.reviewId}` : null
    ].filter((part) => part !== null).join(" / ");
    return `## ${c.name}(${meta})

${c.body}`;
  });
  const text = [head, ...sections].join(`

`);
  if (text.length <= maxChars)
    return text;
  const note = `

> (上限により切り詰め。全文: .pitcrew/comments/processed/ 配下の ` + `${comments.map((c) => c.name).join(", ")})`;
  return (text.slice(0, Math.max(0, maxChars - note.length)) + note).slice(0, maxChars);
}

// src/lib/config.ts
import fs2 from "node:fs";
import path3 from "node:path";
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
  return path3.join(projectDir, ".claude", "pitcrew.local.md");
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

// src/lib/hook-io.ts
import fs3 from "node:fs";
import path4 from "node:path";
function readStdinSync() {
  try {
    return JSON.parse(fs3.readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}
function resolveProjectDir(input) {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
}
function logError(projectDir, context, err) {
  try {
    const logDir = path4.join(pitcrewDir(projectDir), "log");
    fs3.mkdirSync(logDir, { recursive: true });
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    fs3.appendFileSync(path4.join(logDir, "errors.log"), `${new Date().toISOString()} [${context}] ${message}
`);
  } catch {}
}

// src/lib/tools.ts
import path5 from "node:path";
var WHOLE_TOOLS = new Set(["Write", "write"]);
var EDIT_TOOLS = new Set(["Edit", "search_replace"]);
var SHELL_TOOLS = new Set(["Bash", "run_terminal_command"]);
var PATCH_FILE = /^\*\*\* (Add|Update) File: (.+)$/;
var PATCH_MOVE = /^\*\*\* Move to: (.+)$/;
function patchTargets(patch, cwd) {
  const targets = [];
  for (const line of patch.split(/\r?\n/)) {
    const file = PATCH_FILE.exec(line);
    if (file) {
      targets.push({
        filePath: path5.resolve(cwd, file[2].trim()),
        whole: file[1] === "Add"
      });
      continue;
    }
    const moved = PATCH_MOVE.exec(line);
    const last = targets.at(-1);
    if (moved && last)
      last.filePath = path5.resolve(cwd, moved[1].trim());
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
      filePath: path5.resolve(cwd, filePath),
      whole: WHOLE_TOOLS.has(name),
      ...typeof oldString === "string" && typeof newString === "string" ? { oldString, newString } : {}
    }
  ];
}

// src/hooks/inject-pre-tool-use.ts
var MAX_INJECT_CHARS = 9000;
var input = readStdinSync();
if (!input)
  process.exit(0);
var projectDir = resolveProjectDir(input);
try {
  const timing = loadConfig(projectDir).injectionTiming;
  if (timing !== "turn-boundary") {
    const rels = writeTargets(input, projectDir).map((target) => path6.relative(projectDir, target.filePath).replaceAll("\\", "/")).filter((rel) => !rel.startsWith("..") && !path6.isAbsolute(rel));
    if (rels.length > 0) {
      const matched = listComments(projectDir).filter((c) => (timing === "immediate" || c.urgency === "urgent") && c.paths.some((p) => rels.some((rel) => pathMatchesComment(p, rel))));
      const claimed = matched.filter((c) => claimComment(projectDir, c.name));
      if (claimed.length > 0) {
        console.log(JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            additionalContext: renderInjection(claimed, MAX_INJECT_CHARS)
          }
        }));
      }
    }
  }
} catch (err) {
  logError(projectDir, "inject-pre-tool-use", err);
}
process.exit(0);
