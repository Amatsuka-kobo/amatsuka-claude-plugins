#!/usr/bin/env node

// src/setup.ts
import fs4 from "node:fs";
import path4 from "node:path";

// src/lib/agents.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/lib/document.ts
function frontmatterClose(lines) {
  if (lines[0]?.trim() !== "---")
    return -1;
  return lines.indexOf("---", 1);
}
function parseDocument(content) {
  const lines = content.split(`
`);
  const close = frontmatterClose(lines);
  const meta = new Map;
  const order = [];
  if (close !== -1) {
    let blockKey;
    for (const line of lines.slice(1, close)) {
      if (blockKey !== undefined && /^(\s|-)/.test(line)) {
        meta.set(blockKey, `${meta.get(blockKey)}
${line}`);
        continue;
      }
      blockKey = undefined;
      const block = /^([^\s:#][^:]*):$/.exec(line.trimEnd());
      if (block?.[1] !== undefined) {
        blockKey = block[1];
        meta.set(blockKey, "");
        order.push(blockKey);
        continue;
      }
      const at = line.indexOf(": ");
      if (at <= 0)
        continue;
      const key = line.slice(0, at);
      meta.set(key, line.slice(at + 2));
      order.push(key);
    }
  }
  const preamble = [];
  const sections = new Map;
  let heading;
  let buffer = [];
  for (const line of lines.slice(close === -1 ? 0 : close + 1)) {
    if (line.startsWith("## ")) {
      if (heading !== undefined)
        sections.set(heading, buffer.join(`
`).trim());
      heading = line.trim();
      buffer = [];
      continue;
    }
    if (heading === undefined)
      preamble.push(line);
    else
      buffer.push(line);
  }
  if (heading !== undefined)
    sections.set(heading, buffer.join(`
`).trim());
  return { order, meta, preamble: preamble.join(`
`).trim(), sections };
}
function render(document) {
  const head = ["---"];
  for (const key of document.order) {
    const value = document.meta.get(key) ?? "";
    head.push(value.startsWith(`
`) ? `${key}:${value}` : `${key}: ${value}`);
  }
  head.push("---", "");
  const body = [];
  if (document.preamble !== "")
    body.push(document.preamble, "");
  for (const [heading, content] of document.sections) {
    body.push(heading, "");
    if (content !== "")
      body.push(content, "");
  }
  return `${[...head, ...body].join(`
`).trimEnd()}
`;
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
function duplicateHeadings(content) {
  const seen = new Set;
  const duplicated = new Set;
  for (const line of bodyLines(content)) {
    if (!line.startsWith("## "))
      continue;
    const heading = line.trim();
    if (seen.has(heading))
      duplicated.add(heading);
    seen.add(heading);
  }
  return [...duplicated];
}

// src/lib/fragments.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// src/lib/hash.ts
import crypto from "node:crypto";
function textHash(text) {
  return crypto.createHash("sha256").update(text.trim()).digest("hex").slice(0, 16);
}
function bodyHash(content) {
  const lines = content.split(`
`);
  let body = lines;
  if (lines[0]?.trim() === "---") {
    const close = lines.indexOf("---", 1);
    if (close !== -1)
      body = lines.slice(close + 1);
  }
  return textHash(body.join(`
`));
}
function encodeRecord(record) {
  return Buffer.from(JSON.stringify(record), "utf8").toString("base64url");
}
function decodeRecord(value) {
  if (value === undefined || value.trim() === "")
    return;
  try {
    const parsed = JSON.parse(Buffer.from(value.trim(), "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null)
      return;
    if (typeof parsed.sections !== "object" || parsed.sections === null) {
      return;
    }
    return parsed;
  } catch {
    return;
  }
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
var CLAUDE_MODELS = [
  "sonnet",
  "opus",
  "haiku",
  "fable"
];
var EFFORTS = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max"
];
function roleById(id) {
  return ROLES.find((role) => role.id === id);
}
function isClaudeModel(value) {
  return CLAUDE_MODELS.includes(value);
}
function isEffort(value) {
  return EFFORTS.includes(value);
}

// src/lib/fragments.ts
var JA = {
  bodyOrder: [
    "## When to invoke",
    "## Core Responsibilities",
    "## 作業手順",
    "## 制約",
    "## Output Format"
  ]
};
var EN = {
  bodyOrder: [
    "## When to invoke",
    "## Core Responsibilities",
    "## Procedure",
    "## Constraints",
    "## Output Format"
  ]
};
var WHEN_TO_INVOKE = "## When to invoke";
function vocabularyFor(lang) {
  return lang === "ja" ? JA : EN;
}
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
function trim(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]?.trim() === "")
    start += 1;
  while (end > start && lines[end - 1]?.trim() === "")
    end -= 1;
  return lines.slice(start, end);
}
function parse(content) {
  const lines = content.split(`
`);
  if (lines[0]?.trim() !== "---")
    throw new Error("Fragment has no frontmatter");
  const close = lines.indexOf("---", 1);
  if (close === -1)
    throw new Error("Fragment frontmatter is not closed");
  const meta = {};
  for (const line of lines.slice(1, close)) {
    const at = line.indexOf(":");
    if (at <= 0)
      continue;
    meta[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  const sections = new Map;
  let heading;
  for (const line of lines.slice(close + 1)) {
    if (line.startsWith("## ")) {
      heading = line.trim();
      if (!sections.has(heading))
        sections.set(heading, []);
      continue;
    }
    if (heading !== undefined)
      sections.get(heading)?.push(line);
  }
  for (const [key, body] of sections)
    sections.set(key, trim(body));
  return { meta, sections };
}
function requireMeta(meta, key, file) {
  const value = meta[key];
  if (value === undefined || value === "") {
    throw new Error(`Fragment is missing "${key}": ${file}`);
  }
  return value;
}
function readFragment(file) {
  const { meta, sections } = parse(fs.readFileSync(file, "utf8"));
  const id = requireMeta(meta, "id", file);
  const role = roleById(id);
  if (role === undefined)
    throw new Error(`Unknown role id: ${id} (${file})`);
  const kind = requireMeta(meta, "kind", file);
  if (kind !== "impl" && kind !== "readonly") {
    throw new Error(`Fragment "kind" must be impl or readonly: ${file}`);
  }
  return {
    id: role.id,
    label: requireMeta(meta, "label", file),
    description: requireMeta(meta, "description", file),
    defaultName: requireMeta(meta, "default-name", file),
    tools: requireMeta(meta, "tools", file).split(",").map((tool) => tool.trim()).filter((tool) => tool !== ""),
    kind,
    sections
  };
}
function assertLang(lang) {
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(lang)) {
    throw new Error(`lang: invalid language code: "${lang}"`);
  }
}
function bundledLang(lang) {
  return lang === "ja" ? "ja" : "en";
}
function bundledDir(root, lang) {
  return path.join(root, "assets", "roles", bundledLang(lang));
}
function translationDir(projectDir, lang) {
  assertLang(lang);
  return path.join(projectDir, ".claude", "better-agentics", "roles", lang);
}
function needsTranslation(lang) {
  return lang !== "ja" && lang !== "en";
}
function roleFiles(dir) {
  return fs.readdirSync(dir).filter((name) => name.endsWith(".md") && !name.startsWith("_")).sort((left, right) => left.localeCompare(right));
}
function loadFragments(root, projectDir, lang) {
  assertLang(lang);
  const dir = bundledDir(root, lang);
  const fragments = new Map;
  for (const name of roleFiles(dir)) {
    const fragment = readFragment(path.join(dir, name));
    fragments.set(fragment.id, fragment);
  }
  if (!needsTranslation(lang))
    return fragments;
  const target = translationDir(projectDir, lang);
  if (!fs.existsSync(target))
    return fragments;
  for (const name of roleFiles(target)) {
    const translated = readFragment(path.join(target, name));
    const bundled = fragments.get(translated.id);
    if (bundled === undefined)
      continue;
    const when = bundled.sections.get(WHEN_TO_INVOKE);
    if (when !== undefined)
      translated.sections.set(WHEN_TO_INVOKE, when);
    fragments.set(translated.id, {
      ...translated,
      tools: bundled.tools,
      kind: bundled.kind,
      defaultName: bundled.defaultName
    });
  }
  return fragments;
}
function loadPreamble(root, projectDir, lang) {
  const candidates = [path.join(bundledDir(root, lang), "_common.md")];
  if (needsTranslation(lang)) {
    candidates.unshift(path.join(translationDir(projectDir, lang), "_common.md"));
  }
  for (const file of candidates) {
    if (!fs.existsSync(file))
      continue;
    const preamble = parse(fs.readFileSync(file, "utf8")).sections.get("## Preamble");
    if (preamble !== undefined)
      return preamble;
  }
  throw new Error("_common.md not found");
}
function bundledFiles(dir) {
  return fs.readdirSync(dir).filter((name) => name.endsWith(".md")).sort((left, right) => left.localeCompare(right));
}
function checkFragments(root, projectDir, lang) {
  assertLang(lang);
  if (!needsTranslation(lang)) {
    return { lang, targetDir: null, missing: [], stale: [], ready: [] };
  }
  const sourceDir = bundledDir(root, lang);
  const targetDir = translationDir(projectDir, lang);
  const status = {
    lang,
    targetDir,
    missing: [],
    stale: [],
    ready: []
  };
  for (const name of bundledFiles(sourceDir)) {
    const id = name.replace(/\.md$/, "");
    const target = path.join(targetDir, name);
    if (!fs.existsSync(target)) {
      status.missing.push(id);
      continue;
    }
    const expected = bodyHash(fs.readFileSync(path.join(sourceDir, name), "utf8"));
    const actual = parse(fs.readFileSync(target, "utf8")).meta["source-hash"];
    if (actual === expected)
      status.ready.push(id);
    else
      status.stale.push(id);
  }
  return status;
}
function scaffoldFragments(root, projectDir, lang) {
  assertLang(lang);
  if (!needsTranslation(lang))
    return [];
  const sourceDir = bundledDir(root, lang);
  const targetDir = translationDir(projectDir, lang);
  fs.mkdirSync(targetDir, { recursive: true });
  const written = [];
  for (const name of bundledFiles(sourceDir)) {
    const target = path.join(targetDir, name);
    const source = fs.readFileSync(path.join(sourceDir, name), "utf8");
    const hash = bodyHash(source);
    const current = fs.existsSync(target) ? parse(fs.readFileSync(target, "utf8")).meta["source-hash"] : undefined;
    if (current === hash)
      continue;
    const lines = source.split(`
`);
    const close = lines.indexOf("---", 1);
    const injected = [
      ...lines.slice(0, close),
      "source-lang: en",
      `source-hash: ${hash}`,
      ...lines.slice(close)
    ];
    fs.writeFileSync(target, injected.join(`
`));
    written.push(target);
  }
  return written;
}

// src/lib/compose.ts
var ROLE_KEY = "better-agentics-role";
var HASH_KEY = "better-agentics-hash";
function compose(input) {
  const fragment = loadFragments(input.pluginRoot, input.projectDir, input.lang).get(input.roleId);
  if (fragment === undefined)
    throw new Error(`Unknown role id: ${input.roleId}`);
  const tools = [...fragment.tools];
  for (const tool of input.mcpTools)
    if (!tools.includes(tool))
      tools.push(tool);
  const preamble = loadPreamble(input.pluginRoot, input.projectDir, input.lang).map((line) => line.replaceAll("{{NAME}}", input.name).replaceAll("{{ROLE_LABEL}}", fragment.label).replaceAll("{{ROLE_ID}}", input.roleId)).join(`
`).trim();
  const body = [preamble, ""];
  for (const heading of vocabularyFor(input.lang).bodyOrder) {
    const lines = fragment.sections.get(heading);
    if (lines === undefined || lines.length === 0)
      continue;
    body.push(heading, "", ...lines, "");
  }
  const bodyText = body.join(`
`).replace(/\n{3,}/g, `

`).trimEnd();
  const parsed = parseDocument(`---
---
${bodyText}
`);
  const record = {
    description: textHash(fragment.description),
    preamble: textHash(parsed.preamble),
    sections: Object.fromEntries([...parsed.sections].map(([heading, text]) => [heading, textHash(text)]))
  };
  const head = [
    "---",
    `name: ${input.name}`,
    `description: ${fragment.description}`,
    `model: ${input.model}`,
    ...input.effort === undefined ? [] : [`effort: ${input.effort}`],
    `tools: ${tools.join(", ")}`,
    ...input.denyTools.length > 0 ? [`disallowedTools: ${input.denyTools.join(", ")}`] : [],
    `${ROLE_KEY}: ${input.roleId}`,
    `${HASH_KEY}: ${encodeRecord(record)}`,
    "---",
    ""
  ];
  return `${[...head, bodyText].join(`
`)}
`;
}

// src/lib/agents.ts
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
import fs3 from "node:fs";
import path3 from "node:path";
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
  const file = path3.join(projectDir, CONFIG_FILE);
  if (!fs3.existsSync(file))
    return { kind: "absent" };
  let raw;
  try {
    raw = fs3.readFileSync(file, "utf8");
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
function writeConfig(projectDir, config) {
  const result = validate(config);
  if (typeof result === "string")
    throw new Error(result);
  const file = path3.join(projectDir, CONFIG_FILE);
  fs3.mkdirSync(path3.dirname(file), { recursive: true });
  fs3.writeFileSync(file, `${JSON.stringify({ disabledRoles: result.disabledRoles }, null, 2)}
`);
  return CONFIG_FILE;
}

// src/lib/extra-keys.ts
var CACHE_TTL_ROLES = [
  "code-review",
  "design-review",
  "complex-review",
  "adversarial-review",
  "knowledge-elicitation"
];
var CACHE_TTL = "1h";
function childIndent(block) {
  const first = block.split(`
`).find((line) => line.trim() !== "" && !line.trim().startsWith("#"));
  return first === undefined ? "  " : /^\s*/.exec(first)?.[0] ?? "  ";
}
function cacheTtlIndex(lines, indent) {
  return lines.findIndex((line) => line.startsWith(indent) && !/^\s/.test(line.slice(indent.length)) && line.slice(indent.length).startsWith("cacheTtl:"));
}
function cacheTtlOf(block) {
  if (block === undefined)
    return null;
  const lines = block.split(`
`);
  const line = lines[cacheTtlIndex(lines, childIndent(block))];
  if (line === undefined)
    return null;
  return line.slice(line.indexOf(":") + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
}
function readExtraKeys(content) {
  const { meta } = parseDocument(content);
  return {
    omitClaudeMd: meta.get("omitClaudeMd")?.trim() === "true",
    cacheTtl: cacheTtlOf(meta.get("experimental"))
  };
}
function applyExtraKeys(content, options) {
  const lines = content.split(`
`);
  const close = lines[0]?.trim() === "---" ? lines.indexOf("---", 1) : -1;
  if (close === -1)
    throw new Error("definition has no frontmatter");
  const { order, meta } = parseDocument(content);
  const changes = {
    omitClaudeMd: "unchanged",
    cacheTtl: "unchanged"
  };
  if (options.omitClaudeMd === true && meta.get("omitClaudeMd") !== "true") {
    if (!meta.has("omitClaudeMd"))
      order.push("omitClaudeMd");
    meta.set("omitClaudeMd", "true");
    changes.omitClaudeMd = "written";
  }
  if (options.omitClaudeMd === false && meta.has("omitClaudeMd")) {
    order.splice(order.indexOf("omitClaudeMd"), 1);
    meta.delete("omitClaudeMd");
    changes.omitClaudeMd = "removed";
  }
  if (CACHE_TTL_ROLES.includes(options.roleId)) {
    const block = meta.get("experimental");
    if (block === undefined) {
      order.push("experimental");
      meta.set("experimental", `
  cacheTtl: ${CACHE_TTL}`);
      changes.cacheTtl = "written";
    } else if (block !== "" && !block.startsWith(`
`)) {
      throw new Error("experimental: write it as a block of indented keys to add cacheTtl");
    } else {
      const indent = childIndent(block);
      const current = cacheTtlOf(block);
      if (current === null) {
        meta.set("experimental", `${block}
${indent}cacheTtl: ${CACHE_TTL}`);
        changes.cacheTtl = "written";
      } else if (current !== CACHE_TTL) {
        const lines = block.split(`
`);
        lines[cacheTtlIndex(lines, indent)] = `${indent}cacheTtl: ${CACHE_TTL}`;
        meta.set("experimental", lines.join(`
`));
        changes.cacheTtl = "rewritten";
      }
    }
  }
  if (changes.omitClaudeMd === "unchanged" && changes.cacheTtl === "unchanged") {
    return { content, changes };
  }
  const head = order.map((key) => {
    const value = meta.get(key) ?? "";
    return value.startsWith(`
`) ? `${key}:${value}` : `${key}: ${value}`;
  });
  return {
    content: ["---", ...head, ...lines.slice(close)].join(`
`),
    changes
  };
}

// src/lib/mcp.ts
import { execFileSync } from "node:child_process";
var USABLE = ["✔ Connected", "cached"];
var STATUSES = [
  "✔ Connected",
  "✘ Failed to connect",
  "! Needs authentication",
  "⏸ Pending approval",
  "✘ Rejected",
  "cached"
];
function parseMcpList(output) {
  const servers = [];
  for (const raw of output.split(`
`)) {
    const line = raw.trim();
    if (line === "")
      continue;
    if (line.startsWith("⚠") || line.startsWith("Checking"))
      continue;
    const at = line.lastIndexOf(" - ");
    if (at === -1)
      continue;
    const status = line.slice(at + 3).trim();
    if (!STATUSES.some((known) => status.startsWith(known)))
      continue;
    const head = line.slice(0, at).trim();
    const sep = head.indexOf(": ");
    const name = sep === -1 ? head.replace(/:$/, "").trim() : head.slice(0, sep).trim();
    if (name === "")
      continue;
    servers.push({
      name,
      status,
      usable: USABLE.some((known) => status.startsWith(known))
    });
  }
  return servers;
}
function toolPrefix(name) {
  return `mcp__${name.replace(/[^A-Za-z0-9_-]/g, "_")}`;
}
function listMcpServers(env) {
  const bin = env.BETTER_AGENTICS_CLAUDE_BIN;
  const options = {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 30000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, ...env }
  };
  try {
    const output = bin === undefined || bin === "" ? execFileSync("claude", ["mcp", "list"], options) : execFileSync(process.execPath, [bin], options);
    return parseMcpList(output);
  } catch {
    return [];
  }
}
function mcpCurrentOf(content) {
  const lines = content.split(`
`);
  if (lines[0]?.trim() !== "---")
    return { servers: [], denyTools: [] };
  const close = lines.indexOf("---", 1);
  if (close === -1)
    return { servers: [], denyTools: [] };
  const meta = new Map;
  for (const line of lines.slice(1, close)) {
    const at = line.indexOf(": ");
    if (at <= 0)
      continue;
    meta.set(line.slice(0, at).trim(), line.slice(at + 2).trim());
  }
  const split = (value) => value === undefined ? [] : value.split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
  return {
    servers: split(meta.get("tools")).filter((tool) => tool.startsWith("mcp__")).map((tool) => tool.slice("mcp__".length)),
    denyTools: split(meta.get("disallowedTools"))
  };
}

// src/lib/regenerate.ts
var GENERATED_KEYS = [
  "name",
  "description",
  "model",
  "effort",
  "tools",
  "disallowedTools",
  ROLE_KEY,
  HASH_KEY
];
function classify(existing, template, record) {
  if (textHash(existing) === textHash(template))
    return "same";
  if (record === undefined)
    return "unknown";
  if (textHash(existing) === record)
    return "templateChanged";
  return "userEdited";
}
function recordValue(record, key) {
  if (record === undefined)
    return;
  if (key === "description")
    return record.description;
  if (key === "preamble")
    return record.preamble;
  return record.sections[key];
}
function textOf(document, key) {
  if (key === "description")
    return document.meta.get("description") ?? "";
  if (key === "preamble")
    return document.preamble;
  return document.sections.get(key);
}
function report(key, existing, template, record) {
  const state = classify(existing, template, recordValue(record, key));
  return state === "same" ? { key, state } : { key, state, existing, template };
}
function compare(existingRaw, templateRaw) {
  const existing = parseDocument(existingRaw);
  const template = parseDocument(templateRaw);
  const record = decodeRecord(existing.meta.get(HASH_KEY));
  const reports = [];
  for (const key of ["description", "preamble"]) {
    reports.push(report(key, textOf(existing, key) ?? "", textOf(template, key) ?? "", record));
  }
  for (const [heading, body] of template.sections) {
    const current = existing.sections.get(heading);
    reports.push(current === undefined ? { key: heading, state: "new" } : report(heading, current, body, record));
  }
  for (const heading of existing.sections.keys()) {
    if (!template.sections.has(heading)) {
      reports.push({ key: heading, state: "extra" });
    }
  }
  return reports;
}
function merge(input) {
  const existing = parseDocument(input.existingRaw);
  const template = parseDocument(input.templateRaw);
  const existingRecord = decodeRecord(existing.meta.get(HASH_KEY));
  const record = decodeRecord(template.meta.get(HASH_KEY)) ?? { sections: {} };
  const reports = compare(input.existingRaw, input.templateRaw);
  const kept = [];
  const replaced = [];
  const keepRecord = (key) => {
    const value = recordValue(existingRecord, key);
    if (key === "description" || key === "preamble") {
      if (value === undefined)
        delete record[key];
      else
        record[key] = value;
    } else if (value === undefined) {
      delete record.sections[key];
    } else {
      record.sections[key] = value;
    }
  };
  const merged = {
    order: [...template.order],
    meta: new Map(template.meta),
    preamble: template.preamble,
    sections: new Map(template.sections)
  };
  merged.meta.set("name", existing.meta.get("name") ?? template.meta.get("name") ?? "");
  for (const entry of reports) {
    if (entry.state === "extra") {
      merged.sections.set(entry.key, existing.sections.get(entry.key) ?? "");
      kept.push(entry.key);
      continue;
    }
    if (input.keep.has(entry.key)) {
      if (entry.key === "description") {
        merged.meta.set("description", existing.meta.get("description") ?? "");
      } else if (entry.key === "preamble") {
        merged.preamble = existing.preamble;
      } else {
        merged.sections.set(entry.key, existing.sections.get(entry.key) ?? "");
      }
      keepRecord(entry.key);
      kept.push(entry.key);
      continue;
    }
    if (entry.state !== "same" && entry.state !== "new")
      replaced.push(entry.key);
  }
  const keysKept = existing.order.filter((key) => !GENERATED_KEYS.includes(key) && !merged.meta.has(key));
  for (const key of keysKept) {
    merged.order.push(key);
    merged.meta.set(key, existing.meta.get(key) ?? "");
  }
  merged.meta.set(HASH_KEY, encodeRecord(record));
  return { content: render(merged), kept, replaced, keysKept };
}

// src/setup.ts
var NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
var COMMANDS = {
  "--list-coverage": "list-coverage",
  "--check-fragments": "check-fragments",
  "--scaffold-fragments": "scaffold-fragments",
  "--list-mcp": "list-mcp",
  "--prune-tools": "prune-tools",
  "--rewrite-roles": "rewrite-roles",
  "--check": "check",
  "--write": "write",
  "--write-config": "write-config"
};
function splitList(value) {
  return [
    ...new Set(value.split(",").map((entry) => entry.trim()).filter((entry) => entry !== ""))
  ];
}
function requireValue(value, field) {
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${field}: is required`);
  }
  return value;
}
function parseArgs(argv) {
  const options = {
    command: "list-coverage",
    dir: process.cwd(),
    lang: "ja",
    name: "",
    role: "",
    model: "",
    effort: undefined,
    mcpServers: undefined,
    mcpDeny: undefined,
    keep: [],
    tools: [],
    roles: undefined,
    omitClaudeMd: undefined
  };
  let command;
  for (let index = 0;index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    const value = argv[index + 1];
    const known = COMMANDS[arg];
    if (known !== undefined) {
      if (command !== undefined)
        throw new Error(`${arg}: only one command is allowed`);
      command = known;
      continue;
    }
    switch (arg) {
      case "--dir":
        options.dir = path4.resolve(requireValue(value, "dir"));
        break;
      case "--lang":
        options.lang = requireValue(value, "lang");
        break;
      case "--name":
        options.name = requireValue(value, "name");
        break;
      case "--role":
        options.role = requireValue(value, "role");
        break;
      case "--model":
        options.model = requireValue(value, "model");
        break;
      case "--effort":
        options.effort = requireValue(value, "effort");
        break;
      case "--mcp-servers":
        options.mcpServers = splitList(requireValue(value, "mcp-servers"));
        break;
      case "--mcp-deny":
        options.mcpDeny = splitList(requireValue(value, "mcp-deny"));
        break;
      case "--clear-mcp-servers":
        options.mcpServers = [];
        continue;
      case "--clear-mcp-deny":
        options.mcpDeny = [];
        continue;
      case "--clear-roles":
        options.roles = "";
        continue;
      case "--keep":
        options.keep = splitList(requireValue(value, "keep"));
        break;
      case "--tools":
        options.tools = splitList(requireValue(value, "tools"));
        break;
      case "--roles":
        options.roles = requireValue(value, "roles").trim();
        break;
      case "--omit-claude-md": {
        const flag = requireValue(value, "omit-claude-md");
        if (flag !== "true" && flag !== "false") {
          throw new Error("omit-claude-md: must be true or false");
        }
        options.omitClaudeMd = flag === "true";
        break;
      }
      default:
        throw new Error(`Unsupported option: ${arg}`);
    }
    index += 1;
  }
  if (command === undefined)
    throw new Error("command: is required");
  for (const [clear, option] of [
    ["--clear-roles", "--roles"],
    ["--clear-mcp-servers", "--mcp-servers"],
    ["--clear-mcp-deny", "--mcp-deny"]
  ]) {
    if (argv.includes(clear) && argv.includes(option)) {
      throw new Error(`${clear}: cannot be used with ${option}`);
    }
  }
  options.command = command;
  assertLang(options.lang);
  if (options.name !== "" && !NAME_PATTERN.test(options.name)) {
    throw new Error("name: must be lowercase letters, digits and hyphens");
  }
  if (["prune-tools", "rewrite-roles", "check", "write"].includes(command) && options.name === "") {
    throw new Error("name: is required");
  }
  if (command === "prune-tools" && options.tools.length === 0) {
    throw new Error("tools: is required");
  }
  if ((command === "rewrite-roles" || command === "write-config") && options.roles === undefined) {
    throw new Error("roles: is required");
  }
  return options;
}
function relative(options, file) {
  return path4.relative(options.dir, file).split(path4.sep).join("/");
}
function definitionPath(options) {
  return path4.join(options.dir, ".claude", "agents", `${options.name}.md`);
}
function disallowedToolsOf(entry, allowed) {
  if (allowed === undefined)
    return [];
  if (entry.toolsFormat === "none")
    return ["*"];
  return (entry.tools ?? []).filter((tool) => !tool.startsWith("mcp__") && !allowed.includes(tool));
}
function listCoverage(options) {
  const fragments = loadFragments(pluginRoot(), options.dir, options.lang);
  const definitions = scanDefinitions(options.dir);
  const { duplicates, unknownRoles } = inspect(definitions);
  const config = readConfig(options.dir);
  const disabled = config.kind === "ok" ? config.config.disabledRoles : [];
  const roles = ROLES.map((role) => {
    const fragment = fragments.get(role.id);
    return {
      id: role.id,
      label: fragment?.label ?? role.label,
      kind: role.kind,
      reason: role.reason,
      model: role.model,
      effort: role.effort,
      defaultName: fragment?.defaultName ?? "",
      coveredBy: definitions.filter((entry) => entry.role === role.id).map((entry) => entry.file)
    };
  });
  return {
    ok: true,
    roles,
    uncovered: roles.filter((role) => role.coveredBy.length === 0 && !disabled.includes(role.id)).map((role) => role.id),
    disabled,
    config: config.kind,
    ...config.kind === "invalid" ? { configError: config.message, configRaw: config.raw } : {},
    definitions: definitions.map((entry) => {
      const role = roleById(entry.role);
      return {
        file: entry.file,
        name: entry.name,
        role: entry.role,
        model: entry.model ?? null,
        effort: entry.effort ?? null,
        known: role !== undefined,
        disallowedTools: disallowedToolsOf(entry, role === undefined ? undefined : fragments.get(role.id)?.tools),
        toolsFormat: entry.toolsFormat
      };
    }),
    duplicates: duplicates.map((entry) => ({
      role: entry.role,
      files: definitions.filter((definition) => definition.role === entry.role).map((definition) => definition.file)
    })),
    unknownRoles: unknownRoles.map((entry) => ({
      file: entry.file,
      role: entry.role
    }))
  };
}
function readDefinition(options) {
  const file = definitionPath(options);
  const target = relative(options, file);
  if (!fs4.existsSync(file))
    throw new Error(`target: ${target} does not exist`);
  const lines = fs4.readFileSync(file, "utf8").split(`
`);
  const close = lines[0]?.trim() === "---" ? lines.indexOf("---", 1) : -1;
  if (close === -1)
    throw new Error(`target: ${target} has no frontmatter`);
  return { file, target, lines, close };
}
function keyLineIndex(definition, key) {
  if (keyLineAmbiguous(definition.lines, definition.close, key)) {
    throw new Error(`${key}: the ${key} line of ${definition.target} is not a single unindented line`);
  }
  return keyLinesOf(definition.lines, definition.close, key)[0] ?? -1;
}
function pruneTools(options) {
  const definition = readDefinition(options);
  const index = keyLineIndex(definition, "tools");
  if (index === -1)
    throw new Error(`tools: ${definition.target} has no tools line`);
  const line = definition.lines[index] ?? "";
  const value = line.slice(line.indexOf(":") + 1).trim();
  if (value === "" || /^[[{|>]/.test(value) || /["'()#]/.test(value)) {
    throw new Error(`tools: ${definition.target} uses an unsupported tools format; only a single comma-separated line is rewritten`);
  }
  const current = splitList(value);
  const warnings = options.tools.filter((tool) => !current.includes(tool)).map((tool) => `tools: ${tool} is not in the tools line`);
  const remaining = current.filter((tool) => !options.tools.includes(tool));
  if (remaining.length === current.length) {
    return {
      ok: true,
      target: definition.target,
      changed: false,
      warnings,
      toolsBefore: current,
      toolsAfter: current
    };
  }
  if (remaining.length === 0) {
    throw new Error(`tools: every tool of ${definition.target} would be removed`);
  }
  definition.lines[index] = `tools: ${remaining.join(", ")}`;
  fs4.writeFileSync(definition.file, definition.lines.join(`
`));
  return {
    ok: true,
    target: definition.target,
    changed: true,
    warnings,
    toolsBefore: current,
    toolsAfter: remaining
  };
}
function rewriteRoles(options) {
  const definition = readDefinition(options);
  const roles = options.roles ?? "";
  if (roles !== "" && roleById(roles) === undefined) {
    throw new Error(`roles: ${roles} is not a role id`);
  }
  const index = keyLineIndex(definition, ROLE_KEY);
  if (index === -1) {
    throw new Error(`roles: ${definition.target} has no ${ROLE_KEY} line`);
  }
  const line = definition.lines[index] ?? "";
  const before = line.slice(line.indexOf(":") + 1).trim();
  if (roles === "")
    definition.lines.splice(index, 1);
  else
    definition.lines[index] = `${ROLE_KEY}: ${roles}`;
  const changed = roles !== before;
  if (changed)
    fs4.writeFileSync(definition.file, definition.lines.join(`
`));
  return {
    ok: true,
    target: definition.target,
    changed,
    before,
    after: roles === "" ? null : roles
  };
}
function effortOf(options, role) {
  if (options.effort === undefined)
    return role.effort;
  if (options.effort === "none")
    return;
  if (!isEffort(options.effort)) {
    throw new Error(`effort: ${options.effort} is not one of low, medium, high, xhigh, max, none`);
  }
  return options.effort;
}
function existingMcpTools(existingRaw) {
  if (existingRaw === undefined)
    return [];
  const tools = parseDocument(existingRaw).meta.get("tools") ?? "";
  return splitList(tools.replace(/\n\s*-\s*/g, ",")).filter((tool) => tool.startsWith("mcp__"));
}
function resolveMcp(options, existingRaw) {
  if (options.mcpServers === undefined) {
    return { tools: existingMcpTools(existingRaw), dropped: [] };
  }
  if (options.mcpServers.length === 0)
    return { tools: [], dropped: [] };
  const usable = new Set(listMcpServers(process.env).filter((server) => server.usable).map((server) => toolPrefix(server.name)));
  const tools = [];
  const dropped = [];
  for (const name of options.mcpServers) {
    const prefixed = toolPrefix(name);
    if (usable.has(prefixed))
      tools.push(prefixed);
    else
      dropped.push(name);
  }
  return { tools, dropped };
}
function prepare(options) {
  const role = roleById(options.role);
  if (role === undefined)
    throw new Error(`role: ${options.role} is not a role id`);
  if (!isClaudeModel(options.model)) {
    throw new Error(`model: ${options.model} is not one of sonnet, opus, haiku, fable`);
  }
  const status = checkFragments(pluginRoot(), options.dir, options.lang);
  if (status.missing.length > 0 || status.stale.length > 0) {
    throw new Error(`fragments: translation for "${options.lang}" is incomplete. missing=${status.missing.join(", ")} stale=${status.stale.join(", ")}. Run --scaffold-fragments and translate them first`);
  }
  const file = definitionPath(options);
  const target = relative(options, file);
  const existingRaw = fs4.existsSync(file) ? fs4.readFileSync(file, "utf8") : undefined;
  if (existingRaw !== undefined) {
    const duplicated = duplicateHeadings(existingRaw);
    if (duplicated.length > 0) {
      throw new Error(`target: ${target} has duplicated headings (${duplicated.join(", ")}); merge them by hand first`);
    }
  }
  const effort = effortOf(options, role);
  const mcp = resolveMcp(options, existingRaw);
  const mcpCurrent = existingRaw === undefined ? { servers: [], denyTools: [] } : mcpCurrentOf(existingRaw);
  const template = compose({
    name: options.name,
    roleId: role.id,
    model: options.model,
    effort,
    lang: options.lang,
    pluginRoot: pluginRoot(),
    projectDir: options.dir,
    mcpTools: mcp.tools,
    denyTools: options.mcpDeny ?? mcpCurrent.denyTools
  });
  return {
    file,
    target,
    role,
    existingRaw,
    template,
    effort,
    mcpCurrent,
    mcpDropped: mcp.dropped
  };
}
function keepKeys(options, existingRaw) {
  if (options.keep.length === 0)
    return new Set;
  if (existingRaw === undefined)
    throw new Error("keep: there is no existing file to keep from");
  const existing = parseDocument(existingRaw);
  const keys = options.keep.map((name) => name === "description" || name === "preamble" ? name : `## ${name}`);
  const missing = keys.filter((key) => key.startsWith("## ") && !existing.sections.has(key));
  if (missing.length > 0) {
    throw new Error(`keep: not found in the existing file: ${missing.join(", ")}`);
  }
  return new Set(keys);
}
function adopting(existingRaw) {
  return existingRaw !== undefined && !parseDocument(existingRaw).meta.has(ROLE_KEY);
}
function check(options) {
  const generation = prepare(options);
  const { existingRaw } = generation;
  return {
    ok: true,
    target: generation.target,
    exists: existingRaw !== undefined,
    adopt: adopting(existingRaw),
    sections: existingRaw === undefined ? [] : compare(existingRaw, generation.template),
    keysKept: existingRaw === undefined ? [] : merge({
      existingRaw,
      templateRaw: generation.template,
      keep: new Set
    }).keysKept,
    mcpCurrent: generation.mcpCurrent,
    effort: generation.effort ?? null,
    ...existingRaw === undefined ? { omitClaudeMd: false, cacheTtl: null } : readExtraKeys(existingRaw)
  };
}
function write(options) {
  const generation = prepare(options);
  const { existingRaw } = generation;
  const keep = keepKeys(options, existingRaw);
  const result = existingRaw === undefined ? { content: generation.template, kept: [], replaced: [], keysKept: [] } : merge({ existingRaw, templateRaw: generation.template, keep });
  const extra = applyExtraKeys(result.content, {
    roleId: generation.role.id,
    omitClaudeMd: options.omitClaudeMd
  });
  fs4.mkdirSync(path4.dirname(generation.file), { recursive: true });
  fs4.writeFileSync(generation.file, extra.content);
  return {
    ok: true,
    target: generation.target,
    action: existingRaw === undefined ? "written" : adopting(existingRaw) ? "adopted" : "regenerated",
    kept: result.kept,
    replaced: result.replaced,
    keysKept: result.keysKept,
    toolsAfter: splitList(parseDocument(result.content).meta.get("tools") ?? ""),
    mcpDropped: generation.mcpDropped,
    extraKeys: extra.changes
  };
}
function writeConfigCommand(options) {
  const before = readConfig(options.dir);
  const disabledRoles = splitList(options.roles ?? "");
  const target = writeConfig(options.dir, { disabledRoles });
  return {
    ok: true,
    target,
    disabledRoles,
    before: before.kind === "ok" ? before.config.disabledRoles : null
  };
}
function run(options) {
  switch (options.command) {
    case "list-coverage":
      return listCoverage(options);
    case "check-fragments":
      return {
        ok: true,
        ...checkFragments(pluginRoot(), options.dir, options.lang)
      };
    case "scaffold-fragments":
      return {
        ok: true,
        lang: options.lang,
        written: scaffoldFragments(pluginRoot(), options.dir, options.lang).map((file) => relative(options, file))
      };
    case "list-mcp":
      return { ok: true, servers: listMcpServers(process.env) };
    case "prune-tools":
      return pruneTools(options);
    case "rewrite-roles":
      return rewriteRoles(options);
    case "check":
      return check(options);
    case "write":
      return write(options);
    case "write-config":
      return writeConfigCommand(options);
  }
}
try {
  process.stdout.write(`${JSON.stringify(run(parseArgs(process.argv.slice(2))))}
`);
} catch (error) {
  process.stdout.write(`${JSON.stringify({
    ok: false,
    error: error instanceof Error ? error.message : "Unexpected error"
  })}
`);
  process.exitCode = 1;
}
export {
  definitionPath,
  splitList
};
