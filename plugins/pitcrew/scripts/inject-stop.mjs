#!/usr/bin/env node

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

// src/lib/hook-io.ts
import fs2 from "node:fs";
import path3 from "node:path";
function readStdinSync() {
  try {
    return JSON.parse(fs2.readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}
function resolveProjectDir(input) {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
}
function logError(projectDir, context, err) {
  try {
    const logDir = path3.join(pitcrewDir(projectDir), "log");
    fs2.mkdirSync(logDir, { recursive: true });
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    fs2.appendFileSync(path3.join(logDir, "errors.log"), `${new Date().toISOString()} [${context}] ${message}
`);
  } catch {}
}

// src/hooks/inject-stop.ts
var MAX_INJECT_CHARS = 9000;
var input = readStdinSync();
if (!input)
  process.exit(0);
var projectDir = resolveProjectDir(input);
try {
  if (input.stop_hook_active !== true) {
    const claimed = listComments(projectDir).filter((c) => claimComment(projectDir, c.name));
    if (claimed.length > 0) {
      console.log(JSON.stringify({
        decision: "block",
        reason: renderInjection(claimed, MAX_INJECT_CHARS)
      }));
    }
  }
} catch (err) {
  logError(projectDir, "inject-stop", err);
}
process.exit(0);
