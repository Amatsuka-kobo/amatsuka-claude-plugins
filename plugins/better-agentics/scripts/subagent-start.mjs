#!/usr/bin/env node

// src/hooks/subagent-start.ts
import fs3 from "node:fs";
import path3 from "node:path";

// src/lib/agents.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/lib/document.ts
function frontmatterClose(lines) {
  if (lines[0]?.trim() !== "---")
    return -1;
  return lines.indexOf("---", 1);
}
function bodyLines(content) {
  const lines = content.split(`
`);
  const close = frontmatterClose(lines);
  return close === -1 ? lines : lines.slice(close + 1);
}
function sectionBody(body, heading) {
  const lines = bodyLines(body);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1)
    return;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join(`
`).trim();
}

// src/lib/fragments.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// src/lib/roles.ts
var ROLES = [
  {
    id: "complex-impl",
    label: "複雑または重要な実装",
    kind: "impl",
    model: "opus",
    effort: "medium",
    reason: "split"
  },
  {
    id: "normal-impl",
    label: "通常の実装",
    kind: "impl",
    model: "sonnet",
    effort: "medium",
    reason: "split"
  },
  {
    id: "light-impl",
    label: "軽量な実装",
    kind: "impl",
    model: "haiku",
    effort: "medium",
    reason: "split"
  },
  {
    id: "general",
    label: "その他のタスク",
    kind: "impl",
    model: "sonnet",
    effort: "high",
    reason: "split"
  },
  {
    id: "explore",
    label: "コードベース探索",
    kind: "readonly",
    model: "sonnet",
    effort: "high",
    reason: "split"
  },
  {
    id: "realtime-research",
    label: "リアルタイム情報調査",
    kind: "readonly",
    model: "sonnet",
    effort: "high",
    reason: "split"
  },
  {
    id: "e2e-verify",
    label: "E2E 動作検証・ブラウザ/GUI 操作",
    kind: "impl",
    model: "sonnet",
    effort: "high",
    reason: "split"
  },
  {
    id: "escalation",
    label: "行き詰まり時のエスカレーション",
    kind: "impl",
    model: "fable",
    effort: "high",
    reason: "stuck"
  },
  {
    id: "design-review",
    label: "設計書・実装計画書のレビュー",
    kind: "readonly",
    model: "opus",
    effort: "high",
    reason: "review"
  },
  {
    id: "knowledge-elicitation",
    label: "暗黙知の抽出・理解レビュー",
    kind: "readonly",
    model: "haiku",
    effort: "low",
    reason: "review"
  },
  {
    id: "code-review",
    label: "コードレビュー",
    kind: "readonly",
    model: "sonnet",
    effort: "high",
    reason: "review"
  },
  {
    id: "complex-review",
    label: "重要な実装・高リスク設計書の最終レビュー",
    kind: "readonly",
    model: "fable",
    effort: "high",
    reason: "review"
  },
  {
    id: "adversarial-review",
    label: "敵対的レビュー",
    kind: "readonly",
    model: "opus",
    effort: "high",
    reason: "review"
  },
  {
    id: "advisor",
    label: "設計・計画・実装のアドバイザー",
    kind: "readonly",
    model: "fable",
    effort: "high",
    reason: "consult"
  }
];
function roleById(id) {
  return ROLES.find((role) => role.id === id);
}

// src/lib/fragments.ts
function pluginRoot() {
  const fromEnv = process.env.CLAUDE_PLUGIN_ROOT;
  if (fromEnv !== undefined && fromEnv !== "")
    return fromEnv;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  while (!fs.existsSync(path.join(dir, ".claude-plugin", "plugin.json"))) {
    const parent = path.dirname(dir);
    if (parent === dir)
      throw new Error("plugin root not found");
    dir = parent;
  }
  return dir;
}

// src/lib/compose.ts
var ROLE_KEY = "better-agentics-role";

// src/lib/agents.ts
function projectDirOf(env, fallback) {
  const dir = env.CLAUDE_PROJECT_DIR;
  return dir === undefined || dir === "" ? fallback : dir;
}
function frontmatter(lines) {
  const meta = new Map;
  if (lines[0]?.trim() !== "---")
    return meta;
  const close = lines.indexOf("---", 1);
  if (close === -1)
    return meta;
  const metadataLines = lines.slice(1, close);
  for (const [index, line] of metadataLines.entries()) {
    const at = line.indexOf(":");
    if (at <= 0)
      continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    if (key === "tools" && value === "") {
      const items = [];
      for (const candidate of metadataLines.slice(index + 1)) {
        const item = candidate.match(/^\s*-\s+(.+)$/)?.[1];
        if (item === undefined)
          break;
        items.push(item);
      }
      meta.set(key, items.length === 0 ? value : items);
      continue;
    }
    meta.set(key, value);
  }
  return meta;
}
function unquote(value) {
  const trimmed = value.trim();
  const quote = trimmed[0];
  if (trimmed.length >= 2 && (quote === '"' || quote === "'") && trimmed.at(-1) === quote) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}
function parseToolsField(raw) {
  if (raw === undefined)
    return;
  if (Array.isArray(raw)) {
    const parsed = raw.map(unquote).filter((item) => item !== "");
    return parsed.length === 0 ? undefined : parsed;
  }
  const value = raw.trim();
  if (value === "")
    return;
  if (value.startsWith("[")) {
    if (!value.endsWith("]"))
      return;
    const inner = value.slice(1, -1).trim();
    if (inner === "")
      return [];
    return inner.split(",").map(unquote).filter((item) => item !== "");
  }
  if (value.startsWith("{") || value.startsWith("|") || value.startsWith(">")) {
    return;
  }
  const parsed = value.split(",").map(unquote).filter((item) => item !== "");
  return parsed.length === 0 ? undefined : parsed;
}
function toolsFormatOf(raw) {
  if (raw === undefined)
    return "none";
  if (Array.isArray(raw))
    return "other";
  const value = raw.trim();
  if (value === "" || /^[[{|>]/.test(value) || /["'()#]/.test(value)) {
    return "other";
  }
  return "csv";
}
function keyLinesOf(lines, close, key) {
  const pattern = new RegExp(`^\\s*${key}\\s*:`);
  return lines.slice(1, Math.max(close, 1)).flatMap((line, index) => pattern.test(line) ? [index + 1] : []);
}
function keyLineAmbiguous(lines, close, key) {
  const found = keyLinesOf(lines, close, key);
  return found.length > 1 || /^\s/.test(lines[found[0] ?? -1] ?? "");
}
function stringOf(value) {
  return typeof value === "string" && value !== "" ? value : undefined;
}
function scanDefinitions(projectDir) {
  const dir = path2.join(projectDir, ".claude", "agents");
  let files;
  try {
    files = fs2.readdirSync(dir).sort();
  } catch {
    return [];
  }
  const found = [];
  for (const name of files) {
    if (!name.endsWith(".md"))
      continue;
    let content;
    try {
      content = fs2.readFileSync(path2.join(dir, name), "utf8");
    } catch {
      continue;
    }
    const lines = content.split(`
`);
    const meta = frontmatter(lines);
    const role = stringOf(meta.get(ROLE_KEY));
    if (role === undefined)
      continue;
    const close = lines.indexOf("---", 1);
    const raw = meta.get("tools");
    const file = name.replace(/\.md$/, "");
    found.push({
      file,
      name: unquote(stringOf(meta.get("name")) ?? file),
      role,
      model: stringOf(meta.get("model")),
      effort: stringOf(meta.get("effort")),
      tools: parseToolsField(raw),
      toolsFormat: keyLineAmbiguous(lines, close, "tools") || keyLineAmbiguous(lines, close, ROLE_KEY) ? "other" : toolsFormatOf(raw),
      whenToInvoke: sectionBody(content, "## When to invoke") ?? ""
    });
  }
  return found;
}

// src/lib/state.ts
var ON = new Set(["1", "true", "on"]);
var OFF = new Set(["", "0", "false", "off"]);
function orchestrationState(env) {
  const value = env.AMATSUKA_AGENT_ENABLE_ORCHESTRATION?.trim().toLowerCase() ?? "";
  if (OFF.has(value))
    return { kind: "off" };
  if (!ON.has(value))
    return { kind: "unknown-value", value };
  const injection = env.AMATSUKA_AGENT_AUTO_INJECTION?.trim().toLowerCase() ?? "";
  if (injection !== "" && injection !== "none") {
    return { kind: "conflict-injection" };
  }
  const gate = env.AMATSUKA_AGENT_DELEGATION_GATE?.trim().toLowerCase() ?? "";
  if (ON.has(gate))
    return { kind: "conflict-gate" };
  return { kind: "inject" };
}
function subagentPolicyApplies(state) {
  return state.kind === "inject";
}

// src/hooks/stdin.ts
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin)
    chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (raw === "")
    return {};
  const parsed = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("hook input is not a JSON object");
  }
  return parsed;
}

// src/hooks/subagent-start.ts
try {
  const input = await readStdin();
  const agentType = input.agent_type;
  if (agentType !== undefined && subagentPolicyApplies(orchestrationState(process.env))) {
    const projectDir = projectDirOf(process.env, input.cwd ?? process.cwd());
    const matched = scanDefinitions(projectDir).find((entry) => entry.name === agentType);
    if (matched !== undefined) {
      const text = fs3.readFileSync(path3.join(pluginRoot(), "references", "subagent-policy.md"), "utf8");
      const policy = roleById(matched.role) === undefined ? text : `役割 ID: ${matched.role}

${text}`;
      process.stdout.write(`${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "SubagentStart",
          additionalContext: policy
        }
      })}
`);
    }
  }
} catch (error) {
  process.stderr.write(`better-agentics subagent-start: ${error instanceof Error ? error.message : "Unexpected error"}
`);
}
