#!/usr/bin/env node

// src/lib/hook-io.ts
import fs from "node:fs";
import path2 from "node:path";

// src/lib/paths.ts
import path from "node:path";
function guidepostDir(projectDir) {
  return path.join(projectDir, ".guidepost");
}
function toursDir(projectDir) {
  return path.join(guidepostDir(projectDir), "tours");
}
function tourDir(projectDir, tourId) {
  return path.join(toursDir(projectDir), tourId);
}
function answersDir(projectDir, tourId) {
  return path.join(tourDir(projectDir, tourId), "answers");
}
function questionsDir(projectDir) {
  return path.join(guidepostDir(projectDir), "queue", "questions");
}
function processedDir(projectDir) {
  return path.join(questionsDir(projectDir), "processed");
}

// src/lib/hook-io.ts
function readStdinSync() {
  try {
    return JSON.parse(fs.readFileSync(0, "utf8"));
  } catch {
    return null;
  }
}
function resolveProjectDir(input) {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
}
function logError(projectDir, context, err) {
  try {
    const logDir = path2.join(guidepostDir(projectDir), "log");
    fs.mkdirSync(logDir, { recursive: true });
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    fs.appendFileSync(path2.join(logDir, "errors.log"), `${new Date().toISOString()} [${context}] ${message}
`);
  } catch {}
}

// src/lib/injection.ts
import path4 from "node:path";

// src/lib/tour-store.ts
import path3 from "node:path";
var TOUR_ID_PATTERN = /^[A-Za-z0-9-]+$/;
var STOP_ID_PATTERN = /^stop-\d{2}$/;
function isSafeTourId(tourId) {
  return TOUR_ID_PATTERN.test(tourId);
}
function answerPath(projectDir, tourId, stopId, ts) {
  if (!isSafeTourId(tourId) || !STOP_ID_PATTERN.test(stopId) || !/^[A-Za-z0-9-]+$/.test(ts)) {
    throw new Error("回答パスに使用できない識別子が含まれています");
  }
  return path3.join(answersDir(projectDir, tourId), `${stopId}-${ts}.md`);
}

// src/lib/injection.ts
var MAX_INJECT_CHARS = 9000;
var UNKNOWN_QUESTION_INSTRUCTION = "どのツアー・どのストップへの質問か特定できないため、" + "セッション内で回答のみ行い answers/ への書き込みは不要です。";
function questionTimestamp(name) {
  return name.endsWith(".md") ? name.slice(0, -3) : name;
}
function renderQuestion(question, projectDir) {
  const metadata = [
    `tourId: ${question.tourId ?? "不明"}`,
    `stopId: ${question.stopId ?? "不明"}`
  ].join(" / ");
  if (question.tourId === null || question.stopId === null) {
    return `## ${question.name} (${metadata})

${question.body}

${UNKNOWN_QUESTION_INSTRUCTION}`;
  }
  const ts = questionTimestamp(question.name);
  let destination;
  try {
    destination = answerPath(projectDir, question.tourId, question.stopId, ts);
  } catch {
    return `## ${question.name} (${metadata})

${question.body}

${UNKNOWN_QUESTION_INSTRUCTION}`;
  }
  const tourFile = path4.join(projectDir, ".guidepost", "tours", question.tourId, "tour.json");
  return [
    `## ${question.name} (${metadata})`,
    question.body,
    `該当ストップの文脈は \`.guidepost/tours/${question.tourId}/tour.json\` の該当エントリを読んでください。`,
    `参照する tour.json の絶対パス: ${tourFile}`,
    `回答の書き込み先: ${destination}`,
    `回答は \`answers/${question.stopId}-${ts}.md\` に新規ファイルとして書いてください。既存ファイルへの追記はしないでください。`
  ].join(`

`);
}
function renderInjection(questions, projectDir, maxChars) {
  const head = `[guidepost] ツアー閲覧者からの質問(${questions.length} 件)。` + "質問ごとに指定されたツアーとストップの文脈を確認し、回答してください。";
  const text = [
    head,
    ...questions.map((question) => renderQuestion(question, projectDir))
  ].join(`

`);
  if (text.length <= maxChars)
    return text;
  const note = `

> (上限により切り詰め。全文: ` + ".guidepost/queue/questions/processed/ 配下の " + `${questions.map((question) => question.name).join(", ")})`;
  return (text.slice(0, Math.max(0, maxChars - note.length)) + note).slice(0, maxChars);
}

// src/lib/queue.ts
import fs2 from "node:fs";
import path5 from "node:path";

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

// src/lib/queue.ts
function asString(value) {
  return typeof value === "string" && value !== "" ? value : null;
}
function listQuestions(projectDir) {
  const dir = questionsDir(projectDir);
  let names;
  try {
    names = fs2.readdirSync(dir);
  } catch {
    return [];
  }
  const questions = [];
  for (const name of names.sort()) {
    if (!name.endsWith(".md"))
      continue;
    const file = path5.join(dir, name);
    let raw;
    try {
      if (!fs2.statSync(file).isFile())
        continue;
      raw = fs2.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const { data, body } = parseFrontmatter(raw);
    questions.push({
      name,
      tourId: asString(data.tourId),
      stopId: asString(data.stopId),
      createdAt: asString(data.createdAt),
      body: body.trim()
    });
  }
  return questions;
}
function claimQuestion(projectDir, name) {
  try {
    fs2.mkdirSync(processedDir(projectDir), { recursive: true });
    fs2.renameSync(path5.join(questionsDir(projectDir), name), path5.join(processedDir(projectDir), name));
    return true;
  } catch {
    return false;
  }
}

// src/hooks/inject-pre-tool-use.ts
var input = readStdinSync();
if (!input)
  process.exit(0);
var projectDir = resolveProjectDir(input);
try {
  const claimed = listQuestions(projectDir).filter((question) => claimQuestion(projectDir, question.name));
  if (claimed.length > 0) {
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        additionalContext: renderInjection(claimed, projectDir, MAX_INJECT_CHARS)
      }
    }));
  }
} catch (err) {
  logError(projectDir, "inject-pre-tool-use", err);
}
process.exit(0);
