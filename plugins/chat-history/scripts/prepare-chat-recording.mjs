#!/usr/bin/env node

// src/prepare-chat-recording.ts
import { execFileSync } from "node:child_process";
import fs3 from "node:fs";
import path3 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// src/chat-recording-state.ts
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var NAG_MARKER = "<!--chat-recorder-nag-->";
var normalizePath = (value) => {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.replaceAll("\\", "/").replace(/^[A-Z]:/, (drive) => drive.toLowerCase()) : resolved;
};
var hashKey = (value) => createHash("sha256").update(value).digest("hex").slice(0, 24);
function claudeConfigRoot(env = process.env) {
  const configured = env.CLAUDE_CONFIG_DIR;
  return configured && path.isAbsolute(configured) ? path.resolve(configured) : path.join(os.homedir(), ".claude");
}
var currentUid = () => typeof process.getuid === "function" ? process.getuid() : null;
function resolveTempDir(projectStateDir, projectKey, env) {
  const candidate = path.join(projectStateDir, "temp");
  const configRoot = claudeConfigRoot(env);
  if (normalizePath(candidate) !== normalizePath(configRoot) && !isInside(configRoot, candidate))
    return candidate;
  const uid = currentUid();
  const scope = uid === null ? "chat-history-recorder" : `chat-history-recorder-${uid}`;
  return path.join(os.tmpdir(), scope, projectKey, "temp");
}
var STATE_DIR_SEGMENTS = ["chat-history", "chat-recorder"];
var LEGACY_STATE_DIR_SEGMENTS = ["task-utility", "chat-recorder"];
function stateRootIn(base, legacy) {
  return path.join(base, ...legacy ? LEGACY_STATE_DIR_SEGMENTS : STATE_DIR_SEGMENTS);
}
function resolveStateRoot(env = process.env) {
  const configured = env.TASK_UTILITY_CHAT_STATE_DIR;
  if (configured && path.isAbsolute(configured))
    return { root: configured };
  const claudeConfig = env.CLAUDE_CONFIG_DIR;
  const base = claudeConfig && path.isAbsolute(claudeConfig) ? claudeConfig : path.join(os.homedir(), ".claude");
  const root = stateRootIn(base, false);
  const legacyRoot = stateRootIn(base, true);
  if (fs.existsSync(root) || !fs.existsSync(legacyRoot))
    return { root };
  return { root: legacyRoot, legacyRoot };
}
function getStatePaths(projectDir, sessionKey, env = process.env) {
  const { root, legacyRoot } = resolveStateRoot(env);
  const projectKey = hashKey(normalizePath(projectDir));
  const projectStateDir = path.join(root, projectKey);
  return {
    baseDir: projectStateDir,
    projectDir,
    stateDir: path.join(projectStateDir, "state"),
    lockDir: path.join(projectStateDir, "locks"),
    logDir: path.join(projectStateDir, "logs"),
    tempDir: resolveTempDir(projectStateDir, projectKey, env),
    planDir: path.join(projectStateDir, "plans"),
    statePath: path.join(projectStateDir, "state", `${sessionKey}.json`),
    lockPath: path.join(projectStateDir, "locks", `${sessionKey}.lock`),
    logPath: path.join(projectStateDir, "logs", `${sessionKey}.log`),
    legacyRoot
  };
}
function atomicWriteJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 448 });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}
`, {
    encoding: "utf8",
    mode: 384
  });
  fs.renameSync(temp, file);
}
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function isSubstantiveUserTurn(entry) {
  if (entry.type !== "user" || typeof entry.message?.content !== "string")
    return false;
  const text = entry.message.content.trim();
  return text !== "" && !text.startsWith("<") && !entry.isMeta && !text.includes(NAG_MARKER);
}
function hasAssistantText(entry) {
  return entry.type === "assistant" && Array.isArray(entry.message?.content) && entry.message.content.some((content) => content.type === "text" && Boolean(content.text?.trim()));
}
function findTailTargetLine(file, fromLine) {
  let lineCount = 0;
  let targetLine = fromLine;
  for (const line of fs.readFileSync(file, "utf8").split(`
`)) {
    lineCount++;
    if (lineCount <= fromLine || !line.trim())
      continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.isSidechain)
      continue;
    if (isSubstantiveUserTurn(entry))
      break;
    if (hasAssistantText(entry))
      targetLine = lineCount;
  }
  return targetLine;
}
var FINISHED_TASK_STATUSES = new Set([
  "completed",
  "failed",
  "cancelled",
  "canceled",
  "stopped",
  "error",
  "done"
]);
function updateHeartbeat(lockPath, attemptId) {
  const lock = readJson(lockPath);
  if (!lock || lock.attemptId !== attemptId)
    throw new Error("recording lock ownership mismatch");
  atomicWriteJson(lockPath, {
    ...lock,
    heartbeatAt: new Date().toISOString()
  });
}
function isInside(parent, candidate) {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

// src/extract-conversation.ts
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
var quote = (text) => text.split(`
`).map((line) => line === "" ? ">" : `> ${line}`).join(`
`);
function extractConversation(content, sinceLine = 0, targetLine = Number.POSITIVE_INFINITY, workerName = "unknown") {
  const sections = [];
  const push = (role, part) => {
    const last = sections.at(-1);
    if (last?.role === role)
      last.parts.push(part);
    else
      sections.push({ role, parts: [part] });
  };
  let lineNo = 0;
  for (const line of content.split(`
`)) {
    lineNo++;
    if (lineNo <= sinceLine)
      continue;
    if (lineNo > targetLine)
      break;
    if (!line.trim())
      continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const message = entry.message;
    if (!message || entry.isSidechain)
      continue;
    if (entry.type === "user" && typeof message.content === "string") {
      const text = message.content.trim();
      if (!text || text.startsWith("<") || entry.isMeta)
        continue;
      push("USER", quote(text));
    } else if (entry.type === "assistant" && Array.isArray(message.content)) {
      for (const part of message.content)
        if (part.type === "text" && part.text?.trim())
          push("ASSISTANT", part.text.trim());
    }
  }
  return sections.map((section) => `# ${section.role === "USER" ? workerName : "AI"}

${section.parts.join(`

`)}`).join(`

`);
}
function extractConversationFile(file, sinceLine = 0, targetLine = Number.POSITIVE_INFINITY, workerName = "unknown") {
  return extractConversation(fs2.readFileSync(file, "utf8"), sinceLine, targetLine, workerName);
}
function main() {
  const args = process.argv.slice(2);
  const file = args[0];
  if (!file || file.startsWith("--") || !fs2.existsSync(file)) {
    console.error("usage: chat-history-run extract-conversation.mjs <transcript.jsonl> [--since-line <N>] [--worker <name>]");
    process.exitCode = 1;
    return;
  }
  const sinceIndex = args.indexOf("--since-line");
  const sinceLine = sinceIndex === -1 ? 0 : Math.max(0, Number(args[sinceIndex + 1]) || 0);
  const workerIndex = args.indexOf("--worker");
  const workerName = workerIndex === -1 ? "unknown" : args[workerIndex + 1] ?? "unknown";
  console.log(extractConversationFile(file, sinceLine, Number.POSITIVE_INFINITY, workerName));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === pathResolve(process.argv[1]) && path2.basename(process.argv[1]).startsWith("extract-conversation."))
  main();
function pathResolve(value) {
  return fs2.realpathSync(value);
}

// src/prepare-chat-recording.ts
var fail = (message) => {
  throw new Error(message);
};
function parseArgs(argv) {
  const value = (name) => {
    const index = argv.indexOf(name);
    if (index === -1 || !argv[index + 1])
      fail(`missing ${name}`);
    return argv[index + 1];
  };
  const targetLine = Number(value("--target-line"));
  if (!Number.isSafeInteger(targetLine) || targetLine <= 0)
    fail("invalid --target-line");
  return {
    project: path3.resolve(value("--project")),
    transcript: path3.resolve(value("--transcript")),
    sessionKey: value("--session-key"),
    attemptId: value("--attempt-id"),
    targetLine
  };
}
function pathKey() {
  return Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
}
function gitUser(project) {
  const key = pathKey();
  const gitPath = (process.env[key] ?? "").split(path3.delimiter).filter((e) => path3.isAbsolute(e)).join(path3.delimiter);
  if (gitPath === "")
    return "unknown";
  try {
    return execFileSync("git", ["-C", project, "config", "user.name"], {
      encoding: "utf8",
      env: { ...process.env, [key]: gitPath },
      stdio: ["ignore", "pipe", "ignore"]
    }).trim() || "unknown";
  } catch {
    return "unknown";
  }
}
var safeWorker = (name) => {
  const normalized = name.replaceAll(/[\\/]/g, "-").replaceAll("..", "-").trim();
  return normalized && normalized !== "." ? normalized : "unknown";
};
function localRecordParts(at) {
  const pad = (value) => String(value).padStart(2, "0");
  const year = String(at.getFullYear());
  const month = pad(at.getMonth() + 1);
  const day = pad(at.getDate());
  return {
    year,
    monthDay: `${month}${day}`,
    hhmm: `${pad(at.getHours())}${pad(at.getMinutes())}`,
    date: `${year}-${month}-${day}`
  };
}
function firstTranscriptTimestamp(file) {
  let text;
  try {
    text = fs3.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  for (const line of text.split(`
`)) {
    if (!line.trim())
      continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry.timestamp !== "string")
      continue;
    const at = new Date(entry.timestamp);
    if (!Number.isNaN(at.getTime()))
      return at;
  }
  return null;
}
function resolveSessionStartedAt(transcript) {
  const fromTranscript = firstTranscriptTimestamp(transcript);
  if (fromTranscript)
    return fromTranscript;
  try {
    const stat = fs3.statSync(transcript);
    if (stat.birthtimeMs > 0)
      return stat.birthtime;
    if (stat.mtimeMs > 0)
      return stat.mtime;
  } catch {}
  return new Date;
}
function lastSessionNumber(text) {
  let result = 0;
  for (const match of text.matchAll(/^##\s*セッション\s*(\d+)/gm))
    result = Math.max(result, Number(match[1]));
  return result;
}
function cleanStaleTemp(tempDir, sessionKey, attemptId) {
  let entries;
  try {
    entries = fs3.readdirSync(tempDir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (!name.startsWith(`${sessionKey}-`) || name.includes(attemptId))
      continue;
    try {
      fs3.rmSync(path3.join(tempDir, name), { force: true });
    } catch {}
  }
}
function prepareChatRecording(args) {
  if (!fs3.existsSync(args.project) || !fs3.statSync(args.project).isDirectory())
    fail("project directory does not exist");
  const paths = getStatePaths(args.project, args.sessionKey);
  const state = readJson(paths.statePath);
  const lock = readJson(paths.lockPath);
  const planPath = path3.join(paths.planDir, `${args.sessionKey}.json`);
  const plan = readJson(planPath);
  if (!state || !lock || !plan)
    throw new Error("attempt/lock/plan missing");
  if (state.attemptId !== args.attemptId || lock.attemptId !== args.attemptId || plan.attemptId !== args.attemptId || lock.targetLine !== args.targetLine || plan.targetLine !== args.targetLine)
    fail("attempt/lock/plan mismatch");
  if (!fs3.existsSync(args.transcript) || path3.resolve(state.transcriptPath) !== args.transcript)
    fail("transcript does not match the hook-approved path");
  if (args.targetLine <= state.recordedLine)
    fail("target line is already recorded");
  const effectiveTargetLine = findTailTargetLine(args.transcript, args.targetLine);
  updateHeartbeat(paths.lockPath, args.attemptId);
  cleanStaleTemp(paths.tempDir, args.sessionKey, args.attemptId);
  const workerName = gitUser(args.project);
  const parts = localRecordParts(resolveSessionStartedAt(args.transcript));
  const recordDir = path3.join(args.project, "docs", "chat", parts.year, parts.monthDay, safeWorker(workerName));
  const chatRoot = path3.join(args.project, "docs", "chat");
  const previous = state.recordPath ? path3.resolve(args.project, state.recordPath) : null;
  const resumable = previous && isInside(chatRoot, previous) && fs3.existsSync(previous) ? previous : null;
  const selected = resumable;
  const relativePath = selected ? path3.relative(args.project, selected).replaceAll("\\", "/") : null;
  const recordText = selected ? fs3.readFileSync(selected, "utf8") : "";
  const tailContext = selected ? recordText.split(`
`).slice(-60).join(`
`) : "";
  const skillPath = path3.join(path3.dirname(fileURLToPath2(import.meta.url)), "..", "skills", "chat", "SKILL.md");
  const pluginSkillPath = process.env.CLAUDE_PLUGIN_ROOT ? path3.join(process.env.CLAUDE_PLUGIN_ROOT, "skills", "chat", "SKILL.md") : path3.resolve(skillPath);
  if (!fs3.existsSync(pluginSkillPath))
    fail("chat SKILL.md not found");
  const recordTarget = {
    relativePath,
    appendMode: relativePath !== null
  };
  const allowedNewRecordDir = path3.relative(args.project, recordDir).replaceAll("\\", "/");
  const bodyFile = path3.join(paths.tempDir, `${args.sessionKey}-${args.attemptId}.body.md`);
  const indexSummaryFile = path3.join(paths.tempDir, `${args.sessionKey}-${args.attemptId}.index-summary.md`);
  const sessionTitleFile = path3.join(paths.tempDir, `${args.sessionKey}-${args.attemptId}.session-title.md`);
  const headerFile = path3.join(paths.tempDir, `${args.sessionKey}-${args.attemptId}.header.md`);
  const conversation = extractConversationFile(args.transcript, state.recordedLine, effectiveTargetLine, safeWorker(workerName));
  const previousSessionNumber = lastSessionNumber(recordText);
  const sessionNumber = previousSessionNumber + 1;
  fs3.mkdirSync(paths.tempDir, { recursive: true, mode: 448 });
  fs3.writeFileSync(bodyFile, conversation.endsWith(`
`) ? conversation : `${conversation}
`, { encoding: "utf8", mode: 384 });
  atomicWriteJson(planPath, {
    ...plan,
    version: 2,
    effectiveTargetLine,
    recordTarget,
    allowedNewRecordDir,
    recordFilePrefix: parts.hhmm,
    recordDate: parts.date,
    workerName,
    sessionId: state.sessionId,
    sessionNumber,
    preparedAt: new Date().toISOString()
  });
  return {
    version: 1,
    attemptId: args.attemptId,
    recordedLine: state.recordedLine,
    targetLine: args.targetLine,
    effectiveTargetLine,
    workerName,
    date: parts.date,
    conversation,
    skillContract: fs3.readFileSync(pluginSkillPath, "utf8"),
    recordTarget,
    allowedNewRecordDir,
    recordFilePrefix: parts.hhmm,
    recordSlugExample: "conversation-topic",
    sessionId: state.sessionId,
    bodyFile,
    indexSummaryFile,
    sessionTitleFile,
    headerFile,
    sessionNumber,
    lastSessionNumber: previousSessionNumber,
    tailContext,
    metadataHints: plan.metadataHints
  };
}
function main2() {
  try {
    console.log(JSON.stringify(prepareChatRecording(parseArgs(process.argv.slice(2)))));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
if (process.argv[1] && fs3.realpathSync(process.argv[1]) === fileURLToPath2(import.meta.url))
  main2();
export {
  firstTranscriptTimestamp,
  localRecordParts,
  prepareChatRecording,
  resolveSessionStartedAt,
  safeWorker
};
