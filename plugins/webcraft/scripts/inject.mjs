#!/usr/bin/env node

// src/inject.ts
import fs from "node:fs";
import { fileURLToPath } from "node:url";

// src/lib/run.ts
var EVENTS = ["SessionStart", "SubagentStart"];
var MARK = "{{SKILLS_DIR}}";
function run(stdin2, readGuide, skillsDir) {
  try {
    const event = JSON.parse(stdin2)?.hook_event_name;
    if (typeof event !== "string" || !EVENTS.includes(event)) return "";
    const body = readGuide().replaceAll(MARK, () => skillsDir);
    if (body.trim() === "") return "";
    return `${JSON.stringify({
      hookSpecificOutput: { hookEventName: event, additionalContext: body }
    })}
`;
  } catch {
    return "";
  }
}

// src/inject.ts
var GUIDE = new URL("../references/guide.md", import.meta.url);
var SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url));
var stdin = "";
try {
  stdin = fs.readFileSync(0, "utf8");
} catch {
}
process.stdout.on("error", () => {
});
process.stdout.write(
  run(stdin, () => fs.readFileSync(GUIDE, "utf8"), SKILLS_DIR)
);
