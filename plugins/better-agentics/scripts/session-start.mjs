#!/usr/bin/env node

// src/lib/agents.ts
import fs from "node:fs";
import path from "node:path";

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
function rolesFor(reason) {
  return ROLES.filter((role) => role.reason === reason);
}
var DESIGN_PLAN_REVIEW_ROLES = [
  "design-review",
  "knowledge-elicitation"
];
function candidateRolesFor(reason) {
  if (reason === "design-plan-review") {
    return ROLES.filter((role) => DESIGN_PLAN_REVIEW_ROLES.includes(role.id));
  }
  const roles = rolesFor(reason);
  return reason === "review" ? roles.filter((role) => role.id !== "knowledge-elicitation") : roles;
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
  const dir = path.join(projectDir, ".claude", "agents");
  let files;
  try {
    files = fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
  const found = [];
  for (const name of files) {
    if (!name.endsWith(".md"))
      continue;
    let content;
    try {
      content = fs.readFileSync(path.join(dir, name), "utf8");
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
function inspect(definitions) {
  const known = [];
  const unknownRoles = [];
  for (const entry of definitions) {
    if (roleById(entry.role) === undefined) {
      unknownRoles.push({
        file: entry.file,
        name: entry.name,
        role: entry.role
      });
    } else {
      known.push(entry);
    }
  }
  const duplicates = ROLES.flatMap((role) => {
    const names = known.filter((entry) => entry.role === role.id).map((entry) => entry.name);
    return names.length >= 2 ? [{ role: role.id, names }] : [];
  });
  return { known, unknownRoles, duplicates };
}

// src/lib/config.ts
import fs2 from "node:fs";
import path2 from "node:path";
var CONFIG_FILE = ".claude/better-agentics/config.json";
function validate(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "the top level must be an object";
  }
  const roles = value.disabledRoles;
  if (!Array.isArray(roles) || !roles.every((role) => typeof role === "string")) {
    return "disabledRoles must be an array of role IDs";
  }
  const unknown = roles.filter((role) => roleById(role) === undefined);
  if (unknown.length > 0) {
    return `disabledRoles contains unknown role IDs: ${unknown.join(", ")}`;
  }
  return { disabledRoles: roles };
}
function readConfig(projectDir) {
  const file = path2.join(projectDir, CONFIG_FILE);
  if (!fs2.existsSync(file))
    return { kind: "absent" };
  let raw;
  try {
    raw = fs2.readFileSync(file, "utf8");
  } catch (error) {
    return {
      kind: "invalid",
      message: `${CONFIG_FILE} could not be read: ${error instanceof Error ? error.message : String(error)}`,
      raw: null
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "invalid", message: `${CONFIG_FILE} is not valid JSON`, raw };
  }
  const result = validate(parsed);
  return typeof result === "string" ? { kind: "invalid", message: `${CONFIG_FILE}: ${result}`, raw } : { kind: "ok", config: result };
}
function disabledRolesOf(state) {
  return state.kind === "ok" ? state.config.disabledRoles : [];
}

// src/lib/extra-keys.ts
var CACHE_TTL_ROLES = [
  "code-review",
  "design-review",
  "complex-review",
  "adversarial-review",
  "knowledge-elicitation"
];

// src/lib/notices.ts
var CACHE_LOST = "レビューの定義に書いた 1 時間のプロンプトキャッシュが効かず、5 分になる。";
function isSet(value) {
  return (value?.trim() ?? "") !== "";
}
function hasReviewDefinition(definitions) {
  return definitions.some((entry) => CACHE_TTL_ROLES.includes(entry.role));
}
function envWarnings(env, hasReviewDefinition) {
  const warnings = [];
  const effort = env.CLAUDE_CODE_EFFORT_LEVEL?.trim() ?? "";
  if (effort !== "") {
    warnings.push(`CLAUDE_CODE_EFFORT_LEVEL が "${effort}" に設定されているため、委譲先に渡す役割ごとの effort が使われない。`);
  }
  const force = env.CLAUDE_CODE_SUBAGENT_MODEL_FORCE?.trim().toLowerCase() ?? "";
  if (force !== "" && force !== "0" && force !== "false") {
    warnings.push("CLAUDE_CODE_SUBAGENT_MODEL_FORCE が設定されているため、委譲先のモデルが役割ごとのモデルにならず、一律になる。");
  }
  if (hasReviewDefinition && isSet(env.FORCE_PROMPT_CACHING_5M)) {
    warnings.push(`FORCE_PROMPT_CACHING_5M が設定されているため、${CACHE_LOST}`);
  }
  if (hasReviewDefinition && env.CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL?.trim() === "5m") {
    warnings.push(`CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL が 5m のため、${CACHE_LOST}`);
  }
  return warnings;
}
function setupNotices(input) {
  const { definitions, config } = input;
  const known = definitions.filter((entry) => roleById(entry.role) !== undefined);
  const disabled = disabledRolesOf(config);
  const notices = [];
  if (known.length === 0) {
    notices.push("定義の無い役割は Standard Agent モードで委譲する。調整したい役割の定義と、外す役割は better-agentics:setup で決める。");
  } else if (config.kind === "absent") {
    const uncovered = ROLES.filter((role) => !known.some((entry) => entry.role === role.id));
    if (uncovered.length > 0) {
      notices.push([
        `${CONFIG_FILE} がまだ無い。定義の無い次の役割は、Standard Agent モードで委譲する。使わない役割は better-agentics:setup で外す。`,
        ...uncovered.map((role) => `- ${role.id}`)
      ].join(`
`));
    }
  }
  const disabledWithDefinition = known.filter((entry) => disabled.includes(entry.role));
  if (disabledWithDefinition.length > 0) {
    notices.push([
      "次の役割は設定で外しているが、定義がある。外す設定を優先し、この定義へは委譲しない。",
      ...disabledWithDefinition.map((entry) => `- ${entry.role}: ${entry.name}`)
    ].join(`
`));
  }
  const stopped = [
    {
      reason: "design-plan-review",
      what: "設計書・実装計画書のレビュー"
    },
    { reason: "review", what: "文書とコードのレビュー" },
    { reason: "split", what: "作業の分担" }
  ].filter(({ reason }) => candidateRolesFor(reason).every((role) => disabled.includes(role.id)));
  for (const { reason, what } of stopped) {
    notices.push(`${reason} の役割をすべて外しているため、${what}の委譲が止まる。better-agentics:setup で外す役割を見直せる。`);
  }
  if (config.kind === "invalid") {
    notices.push(`${CONFIG_FILE} の形が違う(${config.message})。外す役割が分からないため、委譲が止まる。better-agentics:setup で作り直す。`);
  }
  return notices;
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

// src/hooks/session-start.ts
var INSTRUCTION = "最初に better-agentics:orchestration スキルを使用する。スキルの規律に従う。";
function warning(state) {
  switch (state.kind) {
    case "unknown-value":
      return `AMATSUKA_AGENT_ENABLE_ORCHESTRATION の値 "${state.value}" は未知のため、better-agentics の規律を注入しなかった。1 / true / on で有効、0 / false / off で無効になる。`;
    case "conflict-injection":
      return "AMATSUKA_AGENT_ENABLE_ORCHESTRATION と AMATSUKA_AGENT_AUTO_INJECTION が同時に有効なため、better-agentics の規律を注入しなかった。どちらか一方だけを有効にする。";
    case "conflict-gate":
      return "AMATSUKA_AGENT_DELEGATION_GATE が有効で、オーケストレーターの直接編集が差し止められるため、better-agentics の規律を注入しなかった。better-agentics ではオーケストレーターが自分で編集するので、gate を無効にする。";
    default:
      return;
  }
}
function definitionNotes(definitions) {
  const { duplicates, unknownRoles } = inspect(definitions);
  const notes = [];
  if (duplicates.length > 0) {
    notes.push([
      "次の役割を 2 件以上の定義が持つ。委譲先を決められないため、better-agentics:setup で 1 件に絞る。",
      ...duplicates.map((entry) => `- ${roleById(entry.role)?.label ?? entry.role} [${entry.role}]: ${entry.names.join(", ")}`)
    ].join(`
`));
  }
  if (unknownRoles.length > 0) {
    notes.push([
      "次の定義は役割表に無い role-id を持つため、委譲先の候補にならない。",
      ...unknownRoles.map((entry) => `- ${entry.name}: ${entry.role}`)
    ].join(`
`));
  }
  return notes;
}
function build(env, cwd) {
  const state = orchestrationState(env);
  if (state.kind === "off")
    return;
  if (state.kind !== "inject")
    return warning(state);
  const projectDir = projectDirOf(env, cwd);
  let definitions;
  try {
    definitions = scanDefinitions(projectDir);
  } catch {
    definitions = [];
  }
  return [
    INSTRUCTION,
    ...setupNotices({ definitions, config: readConfig(projectDir) }),
    ...definitionNotes(definitions),
    ...envWarnings(env, hasReviewDefinition(definitions))
  ].join(`

`);
}
try {
  const input = await readStdin();
  const context = build(process.env, input.cwd ?? process.cwd());
  if (context !== undefined) {
    process.stdout.write(`${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: context
      }
    })}
`);
  }
} catch (error) {
  process.stderr.write(`better-agentics session-start: ${error instanceof Error ? error.message : "Unexpected error"}
`);
}
