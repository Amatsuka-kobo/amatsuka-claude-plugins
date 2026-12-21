#!/usr/bin/env node

// src/inject.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// src/lib/run.ts
var EVENTS = ["SessionStart", "SubagentStart", "PreToolUse"];
var MARK = "{{SKILLS_DIR}}";
function run(stdin, readGuide, skillsDir, firstInSession = () => false) {
  try {
    const input = JSON.parse(stdin);
    const event = input?.hook_event_name;
    if (typeof event !== "string" || !EVENTS.includes(event))
      return "";
    if (event === "PreToolUse" && !firstInSession(input?.session_id))
      return "";
    const body = readGuide().replaceAll(MARK, () => skillsDir);
    if (body.trim() === "")
      return "";
    return `${JSON.stringify({
      hookSpecificOutput: { hookEventName: event, additionalContext: body }
    })}
`;
  } catch {
    return "";
  }
}

// src/inject.ts
var MARKER_DAYS = 7;
function firstInSession(session) {
  const dataDir = process.env.CLAUDE_PLUGIN_DATA;
  if (!dataDir || typeof session !== "string" || !/^[\w.-]+$/.test(session))
    return false;
  const dir = path.join(dataDir, "injected");
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, session), "", { flag: "wx" });
  } catch {
    return false;
  }
  try {
    const limit = Date.now() - MARKER_DAYS * 24 * 60 * 60 * 1000;
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (fs.statSync(file).mtimeMs < limit)
        fs.rmSync(file, { force: true });
    }
  } catch {}
  return true;
}
var GUIDE = new URL("../references/guide.md", import.meta.url);
var SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url));
var stdin = "";
try {
  stdin = fs.readFileSync(0, "utf8");
} catch {}
process.stdout.on("error", () => {});
process.stdout.write(run(stdin, () => fs.readFileSync(GUIDE, "utf8"), SKILLS_DIR, firstInSession));
