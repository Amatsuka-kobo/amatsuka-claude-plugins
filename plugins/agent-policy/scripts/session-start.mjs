#!/usr/bin/env node

// src/agents/live-models.ts
var TIMEOUT_MS = 3000;
function failure(baseUrl, reason) {
  return { ok: false, baseUrl, ids: [], vendors: {}, reason };
}
function vendorFor(ownedBy) {
  if (typeof ownedBy !== "string") {
    return "unknown";
  }
  switch (ownedBy.toLowerCase()) {
    case "openai":
      return "gpt";
    case "xai":
      return "grok";
    case "anthropic":
      return "claude";
    default:
      return "unknown";
  }
}
async function fetchLiveModels(env) {
  const baseUrl = env.ANTHROPIC_BASE_URL?.trim();
  if (!baseUrl) {
    return { ok: false, ids: [], vendors: {}, reason: "no-base-url" };
  }
  const controller = new AbortController;
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const headers = {};
  const authToken = env.ANTHROPIC_AUTH_TOKEN;
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  } else {
    const apiKey = env.ANTHROPIC_API_KEY;
    if (apiKey) {
      headers["x-api-key"] = apiKey;
    }
  }
  try {
    const response = await fetch(`${baseUrl}/v1/models`, {
      method: "GET",
      headers,
      signal: controller.signal
    });
    if (!response.ok) {
      return failure(baseUrl, `http-${response.status}`);
    }
    let body;
    try {
      body = await response.json();
    } catch {
      return failure(baseUrl, controller.signal.aborted ? "timeout" : "parse-error");
    }
    const data = typeof body === "object" && body !== null ? body.data : undefined;
    if (!Array.isArray(data)) {
      return failure(baseUrl, "parse-error");
    }
    const ids = [];
    const vendors = {};
    for (const item of data) {
      if (typeof item !== "object" || item === null) {
        continue;
      }
      const entry = item;
      const id = entry.id;
      if (typeof id !== "string") {
        continue;
      }
      ids.push(id);
      vendors[id] = vendorFor(entry.owned_by);
    }
    return { ok: true, baseUrl, ids, vendors };
  } catch {
    return failure(baseUrl, controller.signal.aborted ? "timeout" : "fetch-failed");
  } finally {
    clearTimeout(timeout);
  }
}

// src/agents/roles.ts
var ROLES = [
  {
    id: "complex-impl",
    label: "複雑または重要な実装",
    kind: "impl",
    tools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Skill"]
  },
  {
    id: "normal-impl",
    label: "通常の実装",
    kind: "impl",
    tools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Skill"]
  },
  {
    id: "light-impl",
    label: "軽量な実装",
    kind: "impl",
    tools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash"]
  },
  {
    id: "escalation",
    label: "行き詰まり時のエスカレーション",
    kind: "impl",
    tools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Skill"]
  },
  {
    id: "general",
    label: "その他のタスク",
    kind: "impl",
    tools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Skill"]
  },
  {
    id: "explore",
    label: "コードベース探索",
    kind: "readonly",
    tools: ["Read", "Grep", "Glob", "Bash"]
  },
  {
    id: "realtime-research",
    label: "リアルタイム情報調査",
    kind: "readonly",
    tools: ["Read", "Grep", "Glob", "Bash", "WebSearch", "WebFetch"]
  },
  {
    id: "e2e-verify",
    label: "E2E 動作検証・ブラウザ/GUI 操作",
    kind: "impl",
    tools: ["Read", "Grep", "Glob", "Write", "Edit", "Bash", "Skill"]
  },
  {
    id: "design-review",
    label: "設計書・実装計画書のレビュー",
    kind: "readonly",
    tools: ["Read", "Grep", "Glob", "Bash"]
  },
  {
    id: "knowledge-elicitation",
    label: "暗黙知の抽出・理解レビュー",
    kind: "readonly",
    tools: ["Read", "Grep", "Glob"]
  },
  {
    id: "code-review",
    label: "コードレビュー",
    kind: "readonly",
    tools: ["Read", "Grep", "Glob", "Bash"]
  },
  {
    id: "complex-review",
    label: "重要な実装・高リスク設計書の最終レビュー",
    kind: "readonly",
    tools: ["Read", "Grep", "Glob", "Bash"]
  },
  {
    id: "adversarial-review",
    label: "敵対的レビュー",
    kind: "readonly",
    tools: ["Read", "Grep", "Glob", "Bash"]
  },
  {
    id: "advisor",
    label: "設計・計画・実装のアドバイザー",
    kind: "readonly",
    tools: ["Read", "Grep", "Glob"]
  }
];
var RETIRED_ROLE_REPLACEMENTS = {
  "final-review": "complex-review",
  "gate-review": "complex-review",
  "design-plan": null
};
function isRetiredRole(id) {
  return Object.hasOwn(RETIRED_ROLE_REPLACEMENTS, id);
}
function roleById(id) {
  return ROLES.find((role) => role.id === id);
}
function roleOrder(id) {
  const index = ROLES.findIndex((role) => role.id === id);
  return index === -1 ? ROLES.length : index;
}
function sortRoleIds(ids) {
  return [...ids].sort((left, right) => roleOrder(left) - roleOrder(right) || left.localeCompare(right));
}

// src/agents/policies.ts
var MODELS = [
  {
    id: "opus",
    vendor: "claude",
    label: "Opus",
    defaultName: "claude-opus",
    model: "opus",
    color: "blue"
  },
  {
    id: "sonnet",
    vendor: "claude",
    label: "Sonnet",
    defaultName: "claude-sonnet",
    model: "sonnet",
    color: "purple"
  },
  {
    id: "haiku",
    vendor: "claude",
    label: "Haiku",
    defaultName: "claude-haiku",
    model: "haiku",
    color: "pink"
  },
  {
    id: "fable",
    vendor: "claude",
    label: "Fable",
    defaultName: "claude-fable",
    model: "fable",
    color: "orange"
  },
  {
    id: "gpt-sol",
    vendor: "gpt",
    label: "GPT Sol",
    defaultName: "gpt-sol",
    model: "claude-gpt-6-1-sol",
    color: "yellow"
  },
  {
    id: "gpt-terra",
    vendor: "gpt",
    label: "GPT Terra",
    defaultName: "gpt-terra",
    model: "claude-gpt-5-6-terra",
    color: "green"
  },
  {
    id: "gpt-luna",
    vendor: "gpt",
    label: "GPT Luna",
    defaultName: "gpt-luna",
    model: "claude-gpt-6-luna",
    color: "cyan"
  },
  {
    id: "gpt-astra",
    vendor: "gpt",
    label: "GPT Astra",
    defaultName: "gpt-astra",
    model: "claude-gpt-6-astra",
    color: "yellow"
  },
  {
    id: "grok",
    vendor: "grok",
    label: "Grok",
    defaultName: "grok",
    model: "claude-grok-4-7",
    color: "red"
  }
];
function modelById(id) {
  return MODELS.find((model) => model.id === id);
}
function modelIdForAlias(alias) {
  const lower = alias.toLowerCase();
  if (!lower.startsWith("claude-"))
    return;
  const tokens = lower.split(/[-._]/);
  return MODELS.find((spec) => {
    if (spec.vendor === "claude" || !lower.includes(spec.vendor))
      return false;
    const family = spec.id.slice(spec.vendor.length + 1);
    return family === "" || tokens.includes(family);
  })?.id;
}
function rankAliases(modelId, aliases) {
  const preset = modelById(modelId)?.model;
  return aliases.filter((alias) => modelIdForAlias(alias) === modelId).sort((a, b) => Number(b === preset) - Number(a === preset) || a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
}
var CUSTOM_INJECTION_VALUES = [
  "custom",
  "with-codex",
  "with-grok",
  "with-codex-grok"
];
function isCustomInjection(value) {
  if (value === undefined)
    return false;
  return CUSTOM_INJECTION_VALUES.includes(value.trim().toLowerCase());
}
var CLAUDE_ENUM_MODELS = [
  "sonnet",
  "opus",
  "haiku",
  "fable"
];
var CLAUDE_RESOLVED = new Set([...CLAUDE_ENUM_MODELS, "inherit"]);
function runsOnClaude(model) {
  return model === undefined || CLAUDE_RESOLVED.has(model);
}

// src/hooks/marker-scan.ts
import fs from "node:fs";
import path from "node:path";
function hasCacheTtl1h(file) {
  let lines;
  try {
    lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  } catch {
    return false;
  }
  if (lines[0]?.trim() !== "---")
    return false;
  const close = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
  let inExperimental = false;
  let childIndent;
  for (const line of lines.slice(1, close === -1 ? 0 : close)) {
    if (line.trim() === "" || /^\s*#/.test(line))
      continue;
    if (!/^\s/.test(line)) {
      inExperimental = /^experimental:\s*(#.*)?$/.test(line);
      childIndent = undefined;
      continue;
    }
    if (!inExperimental)
      continue;
    const indent = /^(\s+)/.exec(line)?.[1] ?? "";
    childIndent ??= indent;
    if (indent === childIndent && /^\s+cacheTtl:\s*["']?1h["']?\s*(#.*)?$/.test(line))
      return true;
  }
  return false;
}
function frontmatter(file) {
  const lines = fs.readFileSync(file, "utf8").split(`
`);
  const meta = new Map;
  if (lines[0]?.trim() !== "---")
    return meta;
  const close = lines.indexOf("---", 1);
  if (close === -1)
    return meta;
  const metadataLines = lines.slice(1, close);
  let skipUntil = 0;
  for (const [index, line] of metadataLines.entries()) {
    if (index < skipUntil)
      continue;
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
    if (key === "description" && /^[>|][+-]?$/.test(value)) {
      const folded = [];
      for (const candidate of metadataLines.slice(index + 1)) {
        if (!/^\s/.test(candidate))
          break;
        if (candidate.trim() !== "")
          folded.push(candidate.trim());
      }
      skipUntil = index + 1 + folded.length;
      meta.set(key, folded.join(" "));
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
function parseToolItems(items) {
  return items.map(unquote).filter((item) => item !== "");
}
function parseToolsField(raw) {
  if (raw === undefined)
    return;
  if (Array.isArray(raw)) {
    const parsed = parseToolItems(raw);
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
    return parseToolItems(inner.split(","));
  }
  if (value.startsWith("{") || value.startsWith("|") || value.startsWith(">")) {
    return;
  }
  const parsed = parseToolItems(value.split(","));
  return parsed.length === 0 ? undefined : parsed;
}
function descriptionText(raw) {
  if (typeof raw !== "string")
    return;
  let text = unquote(raw);
  if (raw.trim().startsWith('"'))
    text = text.replace(/\\n/g, " ");
  return text === "" ? undefined : text;
}
function projectAgentsDir(env) {
  const projectDir = env.CLAUDE_PROJECT_DIR;
  if (projectDir === undefined || projectDir === "")
    return;
  return path.join(projectDir, ".claude", "agents");
}
function scanAgents(dir) {
  if (dir === undefined)
    return [];
  let files;
  try {
    files = fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
  const found = [];
  for (const file of files) {
    if (!file.endsWith(".md"))
      continue;
    let meta;
    try {
      meta = frontmatter(path.join(dir, file));
    } catch {
      continue;
    }
    const name = meta.get("name");
    const model = meta.get("model");
    const marker = meta.get("agent-policy-role");
    const vendor = meta.get("agent-policy-vendor");
    const description = descriptionText(meta.get("description"));
    found.push({
      name: typeof name === "string" ? name : file.replace(/\.md$/, ""),
      model: typeof model === "string" ? model : undefined,
      roles: typeof marker === "string" ? marker.split(",").map((role) => role.trim()).filter((role) => role !== "") : [],
      tools: parseToolsField(meta.get("tools")),
      vendor: typeof vendor === "string" ? vendor : undefined,
      description,
      cacheTtl1h: hasCacheTtl1h(path.join(dir, file))
    });
  }
  return found;
}
function roleLabel(env, role) {
  const known = roleById(role);
  if (known !== undefined)
    return known.label;
  if (isRetiredRole(role))
    return;
  const projectDir = env.CLAUDE_PROJECT_DIR;
  if (projectDir === undefined || projectDir === "")
    return;
  const base = path.join(projectDir, ".claude", "agent-policy", "roles");
  const candidates = [path.join(base, `${role}.md`)];
  try {
    if (fs.existsSync(base)) {
      for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          candidates.push(path.join(base, entry.name, `${role}.md`));
        }
      }
    }
  } catch {}
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file))
        continue;
      const value = frontmatter(file).get("label");
      return typeof value === "string" && value !== "" ? value : undefined;
    } catch {}
  }
  return;
}
function roleLabels(env) {
  const labels = new Map;
  return (role) => {
    if (labels.has(role))
      return labels.get(role);
    const label = roleLabel(env, role);
    labels.set(role, label);
    return label;
  };
}
var CLAUDE_VENDORS = new Set(["claude", "none"]);
function runsOnClaudeAgent(entry) {
  return runsOnClaude(entry.model) && (entry.vendor === undefined || CLAUDE_VENDORS.has(entry.vendor));
}
function candidateAgents(marked, scope) {
  if (scope === "with-external")
    return marked;
  return marked.filter(runsOnClaudeAgent);
}
var SCOPE_LINES = {
  "claude-only": "表に無い役割の委譲先も、`model` が `sonnet` / `opus` / `haiku` / `fable` / `inherit` のいずれかまたは未宣言で、かつ `agent-policy-vendor` が `claude` / `none` のいずれかまたは未宣言である定義から選ぶ。それ以外の定義は委譲先にしない。",
  "with-external": "表に無い役割の委譲先は、外部ベンダーのモデルを指定した定義も含めて選んでよい。"
};
function markerTable(env, marked, scope) {
  const labelOf = roleLabels(env);
  const byRole = new Map;
  const detailByRole = new Map;
  for (const entry of marked) {
    for (const role of entry.roles) {
      if (labelOf(role) === undefined)
        continue;
      const name = entry.vendor === undefined ? entry.name : `${entry.name} (${entry.vendor})`;
      byRole.set(role, [...byRole.get(role) ?? [], name]);
      detailByRole.set(role, [
        ...detailByRole.get(role) ?? [],
        `  - ${entry.name}: ${entry.description ?? "(description なし)"}`
      ]);
    }
  }
  if (byRole.size === 0)
    return;
  const lines = [
    "次の Agent は役割マーカーを宣言している。担当表の該当する役割は、これらを優先して使う。同じ役割に複数あるときは、共通規律の §同じ役割の候補から選ぶ に従う。",
    SCOPE_LINES[scope]
  ];
  for (const role of sortRoleIds([...byRole.keys()])) {
    const names = byRole.get(role);
    if (names !== undefined) {
      lines.push(`- ${labelOf(role)} [${role}]: ${names.join(" / ")}`);
      if (names.length >= 2)
        lines.push(...detailByRole.get(role) ?? []);
    }
  }
  return lines.join(`
`);
}

// src/hooks/session-start.ts
var RETIRED_ROLES = new Set(Object.keys(RETIRED_ROLE_REPLACEMENTS));
var REPAIR_BLOCK = "修復するには、agent-policy:setup-agents を再実行するか、定義の `model` を修正するか、プロキシを起動してからセッションを再起動する。";
function policyBlock(policy, legacyValue) {
  const instruction = `最初に agent-policy:${policy} スキルを使用する。スキルの規律に従う。`;
  if (legacyValue === undefined)
    return instruction;
  return `${instruction}
旧互換値 \`${legacyValue}\` を使用している。\`AMATSUKA_AGENT_AUTO_INJECTION\` を \`custom\` へ変更する。`;
}
function overrideBlock(env, marked) {
  const value = (key) => env[key]?.trim().toLowerCase() ?? "";
  const cached = marked.some((agent) => agent.cacheTtl1h);
  const lines = [];
  const force = value("CLAUDE_CODE_SUBAGENT_MODEL_FORCE");
  if (force !== "" && force !== "0" && force !== "false")
    lines.push("- `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`: すべてのサブエージェントが同じモデルで動き、役割ごとのモデル(外部ベンダーの定義を含む)が使われない。");
  if (value("CLAUDE_CODE_EFFORT_LEVEL") !== "")
    lines.push("- `CLAUDE_CODE_EFFORT_LEVEL`: 役割ごとの effort が使われない。");
  if (cached && value("FORCE_PROMPT_CACHING_5M") !== "")
    lines.push("- `FORCE_PROMPT_CACHING_5M`: `experimental.cacheTtl: 1h` を書いた定義の 1 時間のキャッシュが効かない。");
  if (cached && value("CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL") === "5m")
    lines.push("- `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL=5m`: `experimental.cacheTtl: 1h` を書いた定義の 1 時間のキャッシュが効かない。");
  if (lines.length === 0)
    return;
  return [
    "次の環境変数が、Agent 定義の役割の設定を上書きしている。意図しない設定なら、外してセッションを再起動するよう利用者に伝える:",
    ...lines
  ].join(`
`);
}
function unknownInjectionBlock(value) {
  return `AMATSUKA_AGENT_AUTO_INJECTION の値 "${value}" は未知のため、agent-policy の方針注入をスキップした。`;
}
function unknownRoleBlock(env, marked) {
  const labelOf = roleLabels(env);
  const lines = [];
  for (const entry of marked) {
    for (const role of entry.roles) {
      if (RETIRED_ROLES.has(role))
        continue;
      if (labelOf(role) === undefined) {
        lines.push(`- ${entry.name}: ${role}`);
      }
    }
  }
  if (lines.length === 0)
    return;
  return [
    "次の Agent 定義は未知の役割 ID を宣言している。無視した。役割 ID の誤記であれば修正する:",
    ...lines
  ].join(`
`);
}
function retiredRoleBlock(marked) {
  const lines = marked.flatMap((entry) => entry.roles.filter((role) => RETIRED_ROLES.has(role)).map((role) => `- ${entry.name}: ${role}`));
  if (lines.length === 0)
    return;
  return [
    "次の Agent 定義は廃止済みの役割 ID を宣言している。",
    ...lines,
    "書き換え先: final-review / gate-review → complex-review、design-plan → 削除"
  ].join(`
`);
}
function markerlessFallbackBlock() {
  return "役割マーカー付き定義が見つからない(未作成、または読み取れない)ため、claude プロファイルで動作する。agent-policy:setup-agents で構成を作る。";
}
function liveAliasHint(model, liveIds) {
  const modelId = modelIdForAlias(model);
  const aliases = modelId === undefined ? [] : rankAliases(modelId, liveIds);
  if (aliases.length === 0)
    return "";
  return `(同じモデルの live のエイリアス: ${aliases.map((alias) => `\`${alias}\``).join(", ")})`;
}
function missingModelsBlock(missing, liveIds) {
  const limit = 10;
  const lines = missing.slice(0, limit).map((entry) => `- 定義 \`${entry.name}\` の model \`${entry.model}\` がプロキシの /v1/models に存在しない${liveAliasHint(entry.model, liveIds)}`);
  const remaining = missing.length - limit;
  if (remaining > 0)
    lines.push(`- 他 ${remaining} 件`);
  return [
    "定義された model がプロキシの /v1/models に 1 件以上存在しないため、セッション全体を claude プロファイルへフォールバックした。",
    ...lines
  ].join(`
`);
}
function queryFailureBlock(reason) {
  const actualReason = reason ?? "fetch-failed";
  const detail = actualReason === "no-base-url" ? `ANTHROPIC_BASE_URL が未設定(${actualReason})` : actualReason === "timeout" ? `プロキシへ接続できない(${actualReason})` : `プロキシの /v1/models を照会できない(${actualReason})`;
  return `${detail}のため custom 構成のモデル実在を確認できず、セッション全体を claude プロファイルへフォールバックした。`;
}
function claudeBlocks(env, marked, legacyValue, ...extra) {
  const candidates = candidateAgents(marked, "claude-only");
  return [
    policyBlock("claude-model-policy", legacyValue),
    ...extra,
    markerTable(env, candidates, "claude-only"),
    unknownRoleBlock(env, candidates)
  ];
}
function successBlocks(env, marked, legacyValue) {
  return [
    policyBlock("custom-policy", legacyValue),
    markerTable(env, candidateAgents(marked, "with-external"), "with-external"),
    unknownRoleBlock(env, marked)
  ];
}
async function customBlocks(env, marked, injection) {
  const legacyValue = injection === "custom" ? undefined : injection;
  const targets = marked.filter((entry) => entry.roles.length > 0);
  if (targets.length === 0) {
    return claudeBlocks(env, marked, legacyValue, markerlessFallbackBlock(), REPAIR_BLOCK);
  }
  const external = targets.filter((entry) => entry.model !== undefined && !runsOnClaude(entry.model));
  const externalModels = new Set(external.map((entry) => entry.model));
  if (externalModels.size === 0) {
    return successBlocks(env, targets, legacyValue);
  }
  const live = await fetchLiveModels(env);
  if (!live.ok) {
    return claudeBlocks(env, marked, legacyValue, queryFailureBlock(live.reason), REPAIR_BLOCK);
  }
  const liveIds = new Set(live.ids);
  const missing = external.filter((entry) => !liveIds.has(entry.model));
  if (missing.length > 0) {
    return claudeBlocks(env, marked, legacyValue, missingModelsBlock(missing, live.ids), REPAIR_BLOCK);
  }
  return successBlocks(env, targets, legacyValue);
}
function compact(blocks) {
  return blocks.filter((block) => block !== undefined);
}
async function build(env) {
  let marked = [];
  try {
    marked = scanAgents(projectAgentsDir(env));
  } catch {}
  const injection = env.AMATSUKA_AGENT_AUTO_INJECTION?.trim().toLowerCase() ?? "";
  let profileBlocks;
  if (injection === "" || injection === "none") {
    profileBlocks = [];
  } else if (injection === "claude") {
    profileBlocks = [...claudeBlocks(env, marked), overrideBlock(env, marked)];
  } else if (isCustomInjection(injection)) {
    profileBlocks = [
      ...await customBlocks(env, marked, injection),
      overrideBlock(env, marked)
    ];
  } else {
    profileBlocks = [unknownInjectionBlock(injection)];
  }
  const blocks = compact([...profileBlocks, retiredRoleBlock(marked)]);
  if (blocks.length === 0)
    return;
  return blocks.join(`

`);
}
function respond(context) {
  process.stdout.write(`${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: context
    }
  })}
`);
}
try {
  const context = await build(process.env);
  if (context !== undefined)
    respond(context);
} catch (error) {
  process.stderr.write(`agent-policy session-start: ${error instanceof Error ? error.message : "Unexpected error"}
`);
}
