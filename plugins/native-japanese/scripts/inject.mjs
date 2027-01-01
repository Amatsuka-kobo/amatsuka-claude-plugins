#!/usr/bin/env node

// src/inject.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/morph-runtime.ts
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
var VERSION = "6.2.0";
var INSTALL_DIR = `lindera-${VERSION}`;
var LOCK_TTL_MS = 10 * 60000;
var FAILED_TTL_MS = 24 * 60 * 60000;
function resolveTarget() {
  const key = `${process.platform}-${process.arch}`;
  if (process.platform === "linux") {
    process.report.excludeNetwork = true;
    const report = process.report.getReport();
    if (!report.header?.glibcVersionRuntime)
      return null;
    return key === "linux-x64" || key === "linux-arm64" ? `${key}-gnu` : null;
  }
  if (key === "win32-x64" || key === "win32-arm64")
    return `${key}-msvc`;
  if (key === "darwin-x64" || key === "darwin-arm64")
    return key;
  return null;
}
function isFresh(file, ttlMs) {
  try {
    return Date.now() - fs.statSync(file).mtimeMs < ttlMs;
  } catch {
    return false;
  }
}
function maybeStartFetch(env) {
  const dataDir = env.CLAUDE_PLUGIN_DATA;
  if (!dataDir)
    return;
  if (env.AMATSUKA_NATIVE_JAPANESE_MORPH === "off" || env.AMATSUKA_NATIVE_JAPANESE_CHECK === "off")
    return;
  if (resolveTarget() === null)
    return;
  const morph = path.join(dataDir, "morph");
  if (fs.existsSync(path.join(morph, INSTALL_DIR, "ready.json")))
    return;
  if (isFresh(path.join(morph, "fetch.lock"), LOCK_TTL_MS))
    return;
  if (isFresh(path.join(morph, "fetch-failed.json"), FAILED_TTL_MS))
    return;
  const script = fileURLToPath(new URL("../scripts/fetch-morph.mjs", import.meta.url));
  const child = spawn(process.execPath, [script], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    cwd: path.resolve(fileURLToPath(new URL("..", import.meta.url))),
    env
  });
  child.on("error", () => {});
  child.unref();
}

// src/inject.ts
var FILES = {
  SessionStart: "../references/discipline.md",
  SubagentStart: "../references/discipline.md",
  UserPromptSubmit: "../references/reminder.md",
  PostToolUse: "../references/after-read.md",
  PreToolUse: "../references/discipline.md"
};
var MODES = ["business", "friendly"];
var WORD_SECTIONS = ["翻訳調の言い換え", "避ける言葉"];
var WORDS = process.argv[2] === "words";
var FRIENDLY_ROWS = /^(?:\| (?:直す|消す|移す|変える|分ける|選ぶ) \||- .*(?:「修正する」「修正方法」|「分割する」と書く)).*\r?\n/gm;
var DOCUMENT = /\.(?:md|mdx|markdown|txt|rst|adoc)$/i;
var MARKER_DAYS = 7;
var event;
var readsDocument = false;
var sessionId;
try {
  const input = JSON.parse(fs2.readFileSync(0, "utf8"));
  event = input?.hook_event_name;
  sessionId = input?.session_id;
  const filePath = input?.tool_input?.file_path ?? input?.tool_input?.relative_path ?? input?.tool_input?.target_file;
  readsDocument = (input?.tool_name === "Read" || input?.tool_name === "read_file" || typeof input?.tool_name === "string" && /^mcp__.+__read_file$/.test(input.tool_name)) && typeof filePath === "string" && DOCUMENT.test(filePath);
} catch {
  process.exit(0);
}
if (typeof event !== "string" || !Object.hasOwn(FILES, event))
  process.exit(0);
if (event === "PostToolUse" && !readsDocument)
  process.exit(0);
var isDiscipline = FILES[event] === FILES.SessionStart;
if (WORDS && !isDiscipline)
  process.exit(0);
if (event === "PreToolUse" && !firstInSession(sessionId))
  process.exit(0);
if (event === "SessionStart" && !WORDS) {
  try {
    maybeStartFetch(process.env);
  } catch {}
}
var body;
try {
  body = fs2.readFileSync(new URL(FILES[event], import.meta.url), "utf8");
} catch {
  process.exit(0);
}
body = body.replace(/^[ \t]*<!-- native-japanese: ignore-file -->[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)?/gm, "");
if (isDiscipline)
  body = selectSections(body);
if (body.trim() === "")
  process.exit(0);
body = applyMode(body, FILES[event]);
process.stdout.write(`${JSON.stringify({
  hookSpecificOutput: {
    hookEventName: event,
    additionalContext: body
  }
})}
`);
function selectSections(text) {
  const parts = text.split(/^(?=## )/m);
  const isWord = (s) => WORD_SECTIONS.includes(/^## (.*?)[ \t]*\r?$/m.exec(s)?.[1] ?? "");
  if (!WORDS)
    return parts.filter((s) => !isWord(s)).join("");
  const words = parts.filter(isWord).join("").trimEnd();
  if (words === "")
    return "";
  const title = /^# .*$/m.exec(text)?.[0].trimEnd();
  return `${title ? `${title}

` : ""}${words}
`;
}
function applyMode(text, file) {
  const mode = process.env.AMATSUKA_JAPANESE_MODE;
  if (!mode || !MODES.includes(mode))
    return text;
  if (WORDS)
    return mode === "friendly" ? text.replace(FRIENDLY_ROWS, "") : text;
  let tone;
  try {
    tone = fs2.readFileSync(new URL(`../references/modes/${mode}.md`, import.meta.url), "utf8");
  } catch {
    return text;
  }
  const heading = tone.search(/^## /m);
  if (heading < 0)
    return text;
  if (file.endsWith("/reminder.md"))
    return text.replace(/^.*/, () => tone.slice(0, heading).trim());
  if (file.endsWith("/discipline.md"))
    return text.replace(/^## くだけた形[ \t]*\r?\n[\s\S]*?(?=^## |$(?![\s\S]))/m, () => `${tone.slice(heading).trimEnd()}

`);
  return text;
}
function firstInSession(session) {
  const dataDir = process.env.CLAUDE_PLUGIN_DATA;
  if (!dataDir || typeof session !== "string" || !/^[\w.-]+$/.test(session))
    return false;
  const dir = path2.join(dataDir, "injected");
  try {
    fs2.mkdirSync(dir, { recursive: true });
    fs2.writeFileSync(path2.join(dir, WORDS ? `${session}+words` : session), "", {
      flag: "wx"
    });
  } catch {
    return false;
  }
  try {
    const limit = Date.now() - MARKER_DAYS * 24 * 60 * 60 * 1000;
    for (const name of fs2.readdirSync(dir)) {
      const file = path2.join(dir, name);
      if (fs2.statSync(file).mtimeMs < limit)
        fs2.rmSync(file, { force: true });
    }
  } catch {}
  return true;
}
