#!/usr/bin/env node

// src/pick-delegate.ts
import fs5 from "node:fs";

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
function isClaudeModel(value) {
  return CLAUDE_MODELS.includes(value);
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
function disabledRolesOf(state) {
  return state.kind === "ok" ? state.config.disabledRoles : [];
}

// ../../node_modules/.bun/@typesafe-ai+sdk@0.6.0/node_modules/@typesafe-ai/sdk/dist/index.mjs
var requestIdFrom = (headers) => headers.get("x-typesafe-request-id") ?? undefined;
var APIPromise = class APIPromise extends Promise {
  #responsePromise;
  #parseResponse;
  #parsed;
  constructor(responsePromise, parseResponse) {
    super((resolve) => resolve(undefined));
    this.#responsePromise = responsePromise;
    this.#parseResponse = parseResponse;
  }
  asResponse() {
    return this.#responsePromise;
  }
  async withResponse() {
    const [data, response] = await Promise.all([this.#parse(), this.#responsePromise]);
    return {
      data,
      response,
      requestId: requestIdFrom(response.headers)
    };
  }
  map(fn) {
    return new APIPromise(this.#responsePromise, () => this.#parse().then(fn));
  }
  #parse() {
    this.#parsed ??= this.#responsePromise.then(this.#parseResponse);
    return this.#parsed;
  }
  then(onfulfilled, onrejected) {
    return this.#parse().then(onfulfilled, onrejected);
  }
  catch(onrejected) {
    return this.#parse().catch(onrejected);
  }
  finally(onfinally) {
    return this.#parse().finally(onfinally);
  }
};
var ENV = {
  apiKey: "TYPESAFE_API_KEY",
  baseURL: "TYPESAFE_BASE_URL",
  defaultModel: "TYPESAFE_DEFAULT_MODEL",
  logLevel: "TYPESAFE_LOG_LEVEL"
};
var readEnv = (name) => {
  if (typeof process === "undefined" || !process.env)
    return;
  return process.env[name]?.trim() || undefined;
};
var fromCodeOrEnv = (fromCode, envVar) => fromCode ?? readEnv(envVar);
var range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
var DEFAULT_RETRY_POLICY = {
  maxRetries: 2,
  backoffInitialMs: 500,
  backoffMaxMs: 5000,
  backoffJitter: 0.25,
  httpStatuses: /* @__PURE__ */ new Set([
    408,
    429,
    ...range(500, 600)
  ]),
  respectRetryAfter: true,
  maxRetryAfterMs: 60000,
  apiConnectionError: true,
  apiTimeoutError: true
};
DEFAULT_RETRY_POLICY.maxRetries;
var isRetryableStatus = (status, policy = DEFAULT_RETRY_POLICY) => policy.httpStatuses.has(status);
var parseRetryAfter = (headers, now = Date.now()) => {
  const ms = Number(headers.get("retry-after-ms"));
  if (headers.has("retry-after-ms") && Number.isFinite(ms) && ms >= 0)
    return ms;
  const raw = headers.get("retry-after");
  if (raw === null)
    return;
  const seconds = Number(raw);
  if (Number.isFinite(seconds))
    return seconds >= 0 ? seconds * 1000 : undefined;
  const date = Date.parse(raw);
  if (!Number.isNaN(date))
    return Math.max(0, date - now);
};
var retryDelayMs = (attempt, headers, policy = DEFAULT_RETRY_POLICY, random = Math.random) => {
  if (policy.respectRetryAfter && headers !== undefined) {
    const retryAfter = parseRetryAfter(headers);
    if (retryAfter !== undefined && retryAfter <= policy.maxRetryAfterMs)
      return retryAfter;
  }
  const exponential = Math.min(policy.backoffInitialMs * 2 ** attempt, policy.backoffMaxMs);
  return Math.round(exponential * (1 - random() * policy.backoffJitter));
};
var sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted)
    return reject(signal.reason);
  const onAbort = () => {
    clearTimeout(timer);
    reject(signal?.reason);
  };
  const timer = setTimeout(() => {
    signal?.removeEventListener("abort", onAbort);
    resolve();
  }, ms);
  signal?.addEventListener("abort", onAbort, { once: true });
});
var TypeSafeError = class extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = new.target.name;
  }
};
var isRecord = (value) => typeof value === "object" && value !== null;
var extractMessage = (body) => {
  if (typeof body === "string")
    return body || undefined;
  if (!isRecord(body))
    return;
  const { error, message, detail } = body;
  if (typeof error === "string")
    return error;
  if (isRecord(error) && typeof error.message === "string")
    return error.message;
  if (typeof message === "string")
    return message;
  if (typeof detail === "string")
    return detail;
  if (isRecord(detail) && typeof detail.message === "string")
    return detail.message;
  if (Array.isArray(detail))
    return describeValidationErrors(detail);
};
var describeValidationErrors = (errors) => {
  const parts = errors.flatMap((e) => {
    if (!isRecord(e) || typeof e.msg !== "string")
      return [];
    const loc = Array.isArray(e.loc) ? e.loc.filter((x) => x !== "body").join(".") : "";
    return [loc ? `${loc}: ${e.msg}` : e.msg];
  });
  return parts.length > 0 ? parts.join("; ") : undefined;
};
var MAX_RAW_BODY_IN_MESSAGE = 200;
var APIError = class APIError extends TypeSafeError {
  status;
  headers;
  body;
  requestId;
  constructor(status, body, headers, message) {
    super(message ?? APIError.describe(status, body));
    this.status = status;
    this.body = body;
    this.headers = headers;
    this.requestId = requestIdFrom(headers);
  }
  static describe(status, body) {
    const detail = extractMessage(body);
    if (detail)
      return `${status} ${detail}`;
    if (body === undefined)
      return `${status} status code (no body)`;
    const raw = typeof body === "string" ? body : JSON.stringify(body);
    return `${status} ${raw.length > MAX_RAW_BODY_IN_MESSAGE ? `${raw.slice(0, MAX_RAW_BODY_IN_MESSAGE)}…` : raw}`;
  }
  static fromResponse(status, body, headers) {
    if (status === 400)
      return new BadRequestError(status, body, headers);
    if (status === 401)
      return new AuthenticationError(status, body, headers);
    if (status === 403)
      return new PermissionDeniedError(status, body, headers);
    if (status === 404)
      return new NotFoundError(status, body, headers);
    if (status === 422)
      return new UnprocessableEntityError(status, body, headers);
    if (status === 429)
      return new RateLimitError(status, body, headers);
    if (status >= 500)
      return new InternalServerError(status, body, headers);
    return new APIError(status, body, headers);
  }
};
var BadRequestError = class extends APIError {
};
var AuthenticationError = class extends APIError {
};
var PermissionDeniedError = class extends APIError {
};
var NotFoundError = class extends APIError {
};
var UnprocessableEntityError = class extends APIError {
};
var RateLimitError = class extends APIError {
  retryAfterMs = parseRetryAfter(this.headers);
};
var InternalServerError = class extends APIError {
};
var APIConnectionError = class extends TypeSafeError {
  constructor(message = "Connection error.", options) {
    super(message, options);
  }
};
var APITimeoutError = class extends APIConnectionError {
  timeoutMs;
  constructor(timeoutMs, options) {
    super(`Request timed out after ${timeoutMs}ms.`, options);
    this.timeoutMs = timeoutMs;
  }
};
var APIUserAbortError = class extends TypeSafeError {
  constructor(message = "Request was aborted.", options) {
    super(message, options);
  }
};
var LOG_LEVELS = [
  "debug",
  "info",
  "warn",
  "error",
  "off"
];
var DEFAULT_LOG_LEVEL = "warn";
var isLogLevel = (value) => LOG_LEVELS.includes(value);
var parseLogLevel = (value, source) => {
  if (isLogLevel(value))
    return value;
  throw new TypeSafeError(`Invalid log level "${value}" from ${source}. Expected one of: ${LOG_LEVELS.join(", ")}.`);
};
var PREFIX = "[typesafe-sdk]";
var consoleLogger = {
  debug: (message, ...args) => console.debug(`${PREFIX} ${message}`, ...args),
  info: (message, ...args) => console.info(`${PREFIX} ${message}`, ...args),
  warn: (message, ...args) => console.warn(`${PREFIX} ${message}`, ...args),
  error: (message, ...args) => console.error(`${PREFIX} ${message}`, ...args)
};
var RANK = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  off: 4
};
var drop = () => {};
var withLevel = (sink, level) => {
  const enabled = (at) => RANK[at] >= RANK[level];
  return {
    debug: enabled("debug") ? (message, ...args) => sink.debug(message, ...args) : drop,
    info: enabled("info") ? (message, ...args) => sink.info(message, ...args) : drop,
    warn: enabled("warn") ? (message, ...args) => sink.warn(message, ...args) : drop,
    error: enabled("error") ? (message, ...args) => sink.error(message, ...args) : drop
  };
};
var KEY_HEADERS = /* @__PURE__ */ new Set([
  "authorization",
  "proxy-authorization",
  "x-api-key"
]);
var OPAQUE_HEADERS = /* @__PURE__ */ new Set(["cookie", "set-cookie"]);
var redactKey = (value) => {
  const [scheme, secret] = value.includes(" ") ? value.split(/\s+/, 2) : [undefined, value];
  const tail = secret && secret.length > 8 ? secret.slice(-4) : "";
  return `${scheme ? `${scheme} ` : ""}***${tail}`;
};
var redact = (name, value) => {
  const lower = name.toLowerCase();
  if (KEY_HEADERS.has(lower))
    return redactKey(value);
  if (OPAQUE_HEADERS.has(lower))
    return "***";
  return value;
};
var redactHeaders = (headers) => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, redact(name, value)]));
var noul = (instructions = null, criteria) => ({
  type: "noul",
  instructions,
  criteria
});
var choice = (instructions, criteria) => {
  if (Array.isArray(criteria))
    throw new TypeSafeError("Choice criteria must be a map of labels to descriptions, not a list.");
  return {
    type: "choice",
    instructions,
    criteria
  };
};
var validateQuestions = (questions) => {
  if (Object.keys(questions).length === 0)
    throw new TypeSafeError("At least one question is required.");
  for (const [name, question] of Object.entries(questions)) {
    if (question.type !== "score")
      continue;
    if (!Array.isArray(question.criteria))
      throw new TypeSafeError(`Score question "${name}" has criteria that are not a list; score criteria must be a list of descriptions indexed by score from zero.`);
    if (question.criteria.length < 2)
      throw new TypeSafeError(`Score question "${name}" has ${question.criteria.length} criteria; at least two scores are required.`);
  }
};
var Models = class {
  #transport;
  constructor(transport) {
    this.#transport = transport;
  }
  list(options = {}) {
    return this.#transport.request("GET", "/v1/models", options).map(unwrapModels);
  }
};
var unwrapModels = (wire) => {
  if (Array.isArray(wire?.models))
    return wire.models;
  throw new TypeSafeError("Unexpected response shape from GET /v1/models; expected { models: [...] }.");
};
var g = globalThis;
var isBrowser = () => typeof g.window !== "undefined" && typeof g.window.document !== "undefined" && typeof g.navigator !== "undefined";
var describeRuntime = () => {
  const platform = g.process?.platform && g.process?.arch ? ` (${g.process.platform}; ${g.process.arch})` : "";
  if (g.Bun?.version)
    return `bun/${g.Bun.version}${platform}`;
  if (g.Deno?.version?.deno)
    return `deno/${g.Deno.version.deno}${platform}`;
  if (g.EdgeRuntime !== undefined)
    return "vercel-edge";
  if (g.navigator?.userAgent === "Cloudflare-Workers")
    return "cloudflare-workers";
  if (g.process?.versions?.node)
    return `node/${g.process.versions.node}${platform}`;
  if (isBrowser())
    return "browser";
  return "unknown";
};
var VERSION = "0.6.0";
var missingApiKey = () => {
  throw new TypeSafeError(`No API key was provided. Pass \`apiKey\` to the TypeSafeClient constructor or set the ${ENV.apiKey} environment variable.`);
};
var missingFetch = () => {
  throw new TypeSafeError("No global `fetch` is available in this runtime. Pass a `fetch` implementation to the TypeSafeClient constructor.");
};
var refuseBrowser = () => {
  throw new TypeSafeError("TypeSafeClient is running in a browser, which would expose your API key to anyone using the page. Call the API from a server instead, or pass `dangerouslyAllowBrowser: true` if you understand the risk.");
};
var defaultFetch = (input, init) => globalThis.fetch(input, init);
var assertNonNegativeInteger = (name, value) => {
  if (!Number.isInteger(value) || value < 0)
    throw new TypeSafeError(`\`${name}\` must be a non-negative integer, got ${String(value)}.`);
  return value;
};
var assertPositiveMs = (name, value) => {
  if (!Number.isFinite(value) || value <= 0)
    throw new TypeSafeError(`\`${name}\` must be a positive number of milliseconds, got ${String(value)}.`);
  return value;
};
var assertNonNegativeMs = (name, value) => {
  if (!Number.isFinite(value) || value < 0)
    throw new TypeSafeError(`\`${name}\` must be a non-negative number of milliseconds, got ${String(value)}.`);
  return value;
};
var assertFraction = (name, value) => {
  if (!Number.isFinite(value) || value < 0 || value > 1)
    throw new TypeSafeError(`\`${name}\` must be between 0 and 1, got ${String(value)}.`);
  return value;
};
var assertStatusSet = (name, statuses) => {
  for (const status of statuses)
    if (!Number.isInteger(status) || status < 100 || status > 999)
      throw new TypeSafeError(`\`${name}\` must contain HTTP status codes, got ${String(status)}.`);
  return statuses;
};
var resolveRetryPolicy = (base, overrides) => {
  const o = overrides ?? {};
  return {
    maxRetries: o.maxRetries === undefined ? base.maxRetries : assertNonNegativeInteger("retry.maxRetries", o.maxRetries),
    backoffInitialMs: o.backoffInitialMs === undefined ? base.backoffInitialMs : assertNonNegativeMs("retry.backoffInitialMs", o.backoffInitialMs),
    backoffMaxMs: o.backoffMaxMs === undefined ? base.backoffMaxMs : assertNonNegativeMs("retry.backoffMaxMs", o.backoffMaxMs),
    backoffJitter: o.backoffJitter === undefined ? base.backoffJitter : assertFraction("retry.backoffJitter", o.backoffJitter),
    httpStatuses: new Set(o.httpStatuses === undefined ? base.httpStatuses : assertStatusSet("retry.httpStatuses", o.httpStatuses)),
    respectRetryAfter: o.respectRetryAfter ?? base.respectRetryAfter,
    maxRetryAfterMs: o.maxRetryAfterMs === undefined ? base.maxRetryAfterMs : assertNonNegativeMs("retry.maxRetryAfterMs", o.maxRetryAfterMs),
    apiConnectionError: o.apiConnectionError ?? base.apiConnectionError,
    apiTimeoutError: o.apiTimeoutError ?? base.apiTimeoutError
  };
};
var isRetryableError = (err, policy) => {
  if (err instanceof APITimeoutError)
    return policy.apiTimeoutError;
  if (err instanceof APIConnectionError)
    return policy.apiConnectionError;
  return false;
};
var resolveLogLevel = (fromCode) => {
  if (fromCode !== undefined)
    return parseLogLevel(fromCode, "the `logLevel` option");
  const fromEnv = readEnv(ENV.logLevel);
  if (fromEnv !== undefined)
    return parseLogLevel(fromEnv, ENV.logLevel);
  return DEFAULT_LOG_LEVEL;
};
var stripTrailingSlashes = (url) => url.replace(/\/+$/, "");
var mergeHeaders = (...sources) => {
  const entries = /* @__PURE__ */ new Map;
  for (const source of sources)
    for (const [name, value] of Object.entries(source))
      if (value === undefined)
        entries.delete(name.toLowerCase());
      else
        entries.set(name.toLowerCase(), [name, value]);
  return Object.fromEntries(entries.values());
};
var bufferResponse = async (response, signal) => {
  const reader = response.clone().body?.getReader();
  if (!reader)
    return;
  const cancel = () => {
    reader.cancel(signal.reason).catch(() => {});
    response.body?.cancel(signal.reason).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    if (signal.aborted)
      cancel();
    signal.throwIfAborted();
    while (!(await reader.read()).done)
      signal.throwIfAborted();
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
};
var RUNTIME = describeRuntime();
var TypeSafeClient = class {
  #apiKey;
  baseURL;
  defaultModel;
  logLevel;
  logger;
  retry;
  timeout;
  defaultHeaders;
  fetch;
  models;
  #requestCount = 0;
  constructor(config = {}) {
    if (isBrowser() && !config.dangerouslyAllowBrowser)
      refuseBrowser();
    this.#apiKey = fromCodeOrEnv(config.apiKey, ENV.apiKey) ?? missingApiKey();
    this.baseURL = stripTrailingSlashes(fromCodeOrEnv(config.baseURL, ENV.baseURL) ?? "https://api.typesafe.ai");
    this.defaultModel = fromCodeOrEnv(config.defaultModel, ENV.defaultModel) ?? "jev-latest";
    this.logLevel = resolveLogLevel(config.logLevel);
    this.logger = withLevel(config.logger ?? consoleLogger, this.logLevel);
    this.retry = resolveRetryPolicy(DEFAULT_RETRY_POLICY, config.retry);
    this.timeout = assertPositiveMs("timeout", config.timeout ?? 1e4);
    this.defaultHeaders = { ...config.defaultHeaders };
    if (config.fetch === undefined && typeof globalThis.fetch !== "function")
      missingFetch();
    this.fetch = config.fetch ?? defaultFetch;
    const transport = {
      request: (method, path, options) => this.#request(method, path, options),
      defaultModel: this.defaultModel
    };
    this.models = new Models(transport);
  }
  systemOne(request, options = {}) {
    validateQuestions(request.questions);
    const body = {
      ...request,
      model: request.model ?? this.defaultModel
    };
    return this.#request("POST", "/v1/systemone", {
      ...options,
      body
    });
  }
  #request(method, path, options = {}) {
    const resolved = {
      method,
      path,
      body: options.body,
      headers: mergeHeaders(this.defaultHeaders, options.headers ?? {}),
      signal: options.signal,
      timeout: options.timeout === undefined ? this.timeout : assertPositiveMs("timeout", options.timeout),
      retry: resolveRetryPolicy(this.retry, options.retry)
    };
    const tag = `#${++this.#requestCount} ${method} ${path}`;
    return new APIPromise(this.fetchWithRetries(tag, resolved), async (res) => {
      const parsed = await parseBody(res);
      this.logger.debug(`${tag} <- body`, parsed);
      return parsed;
    });
  }
  async fetchWithRetries(tag, req) {
    const url = `${this.baseURL}${req.path}`;
    const headers = mergeHeaders(req.headers, {
      Authorization: `Bearer ${this.#apiKey}`,
      Accept: "application/json",
      "User-Agent": `typesafe-sdk/${VERSION}`,
      "X-TypeSafe-SDK": `typesafe-sdk/${VERSION}`,
      "X-TypeSafe-Runtime": RUNTIME,
      "Content-Type": req.body === undefined ? undefined : "application/json",
      "X-TypeSafe-Retry-Count": undefined
    });
    const body = req.body === undefined ? undefined : JSON.stringify(req.body);
    for (let attempt = 0;; attempt++) {
      const retriesLeft = req.retry.maxRetries - attempt;
      const attemptHeaders = attempt === 0 ? headers : {
        ...headers,
        "X-TypeSafe-Retry-Count": String(attempt)
      };
      this.logger.debug(`${tag} -> ${url}`, {
        headers: redactHeaders(attemptHeaders),
        body: req.body
      });
      const started = Date.now();
      let res;
      try {
        res = await this.attempt(tag, url, {
          method: req.method,
          headers: attemptHeaders,
          body
        }, req);
      } catch (err) {
        if (err instanceof APIUserAbortError || retriesLeft <= 0)
          throw err;
        if (!isRetryableError(err, req.retry))
          throw err;
        await this.backOff(tag, attempt, retriesLeft, err.message, undefined, req);
        continue;
      }
      const requestId = requestIdFrom(res.headers);
      this.logger.info(`${tag} <- ${res.status} in ${Date.now() - started}ms${requestId ? ` (request ${requestId})` : ""}`);
      if (res.ok)
        return res;
      const errorBody = await parseBody(res);
      this.logger.debug(`${tag} <- error body`, errorBody);
      const error = APIError.fromResponse(res.status, errorBody, res.headers);
      if (retriesLeft <= 0 || !isRetryableStatus(res.status, req.retry))
        throw error;
      await this.backOff(tag, attempt, retriesLeft, `${res.status}`, res.headers, req);
    }
  }
  async attempt(tag, url, init, { signal, timeout }) {
    const controller = new AbortController;
    const abortFromCaller = () => controller.abort(signal?.reason);
    if (signal?.aborted)
      abortFromCaller();
    signal?.addEventListener("abort", abortFromCaller, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    const started = Date.now();
    const elapsed = () => `${Date.now() - started}ms`;
    try {
      const response = await this.fetch(url, {
        ...init,
        signal: controller.signal
      });
      await bufferResponse(response, controller.signal);
      return response;
    } catch (err) {
      if (signal?.aborted) {
        this.logger.info(`${tag} aborted by caller after ${elapsed()}`);
        throw new APIUserAbortError(undefined, { cause: err });
      }
      if (timedOut) {
        this.logger.info(`${tag} timed out after ${elapsed()}`);
        throw new APITimeoutError(timeout, { cause: err });
      }
      this.logger.info(`${tag} connection error after ${elapsed()}`, err);
      throw new APIConnectionError(err instanceof Error ? `Connection error: ${err.message}` : undefined, { cause: err });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortFromCaller);
    }
  }
  async backOff(tag, attempt, retriesLeft, reason, headers, { retry, signal }) {
    const delay = retryDelayMs(attempt, headers, retry);
    const nth = attempt + 1;
    const total = attempt + retriesLeft;
    this.logger.info(`${tag} retrying in ${delay}ms (retry ${nth}/${total}) after ${reason}`);
    try {
      await sleep(delay, signal);
    } catch (err) {
      this.logger.info(`${tag} aborted by caller while waiting to retry`);
      throw new APIUserAbortError(undefined, { cause: err });
    }
  }
};
var parseBody = async (res) => {
  const text = await res.text();
  if (text.length === 0)
    return;
  if ((res.headers.get("content-type") ?? "").includes("application/json"))
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

// src/lib/jev.ts
function createJevAsk(apiKey) {
  const client = new TypeSafeClient({ apiKey, logLevel: "off" });
  return (request) => client.systemOne(request, {
    signal: AbortSignal.timeout(30000),
    retry: { maxRetries: 1, maxRetryAfterMs: 5000 }
  });
}

// src/lib/pick.ts
class PickFailure extends Error {
  error;
  constructor(error, message) {
    super(message);
    this.error = error;
  }
}
var SETUP_HINT = "Run better-agentics:setup to fix the agent definitions.";
function invalid(message) {
  throw new PickFailure("invalid-input", message);
}
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function summaryOf(value, field) {
  if (!isRecord2(value))
    invalid(`${field} must be an object`);
  const summary = value.summary;
  if (typeof summary !== "string" || summary.trim() === "") {
    invalid(`${field}.summary must be a non-empty string`);
  }
  return summary;
}
function commonOf(parsed) {
  const { parentModel, lang, excludeRoles } = parsed;
  if (parentModel !== undefined && (typeof parentModel !== "string" || !isClaudeModel(parentModel))) {
    invalid("parentModel must be one of fable, opus, sonnet, haiku");
  }
  if (lang !== undefined) {
    if (typeof lang !== "string")
      invalid("lang must be a string");
    try {
      assertLang(lang);
    } catch (error) {
      invalid(error instanceof Error ? error.message : String(error));
    }
  }
  if (excludeRoles !== undefined && (!Array.isArray(excludeRoles) || !excludeRoles.every((role) => typeof role === "string"))) {
    invalid("excludeRoles must be an array of role IDs");
  }
  const unknown = (excludeRoles ?? []).filter((role) => roleById(role) === undefined);
  if (unknown.length > 0) {
    invalid(`excludeRoles contains unknown role IDs: ${unknown.join(", ")}`);
  }
  return {
    parentModel,
    lang: lang ?? "en",
    excludeRoles: excludeRoles ?? []
  };
}
function parseInput(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    invalid("input is not valid JSON");
  }
  if (!isRecord2(parsed))
    invalid("input must be a JSON object");
  return { ...parseTask(parsed), ...commonOf(parsed) };
}
function parseTask(parsed) {
  switch (parsed.reason) {
    case "review":
    case "design-plan-review": {
      const summary = summaryOf(parsed.task, "task");
      const artifacts = parsed.task.artifacts;
      if (!Array.isArray(artifacts) || !artifacts.every((item) => typeof item === "string")) {
        invalid("task.artifacts must be an array of strings");
      }
      return { reason: parsed.reason, task: { summary, artifacts } };
    }
    case "split": {
      const tasks = parsed.tasks;
      if (!Array.isArray(tasks) || tasks.length === 0) {
        invalid("tasks must be a non-empty array");
      }
      const result = tasks.map((task, index) => {
        const summary = summaryOf(task, `tasks[${index}]`);
        const id = task.id;
        if (typeof id !== "string" || id === "") {
          invalid(`tasks[${index}].id must be a non-empty string`);
        }
        const needsContext = task.needsContext;
        if (needsContext !== undefined && typeof needsContext !== "boolean") {
          invalid(`tasks[${index}].needsContext must be a boolean`);
        }
        return { id, summary, needsContext: needsContext ?? false };
      });
      const ids = result.map((task) => task.id);
      const duplicated = ids.find((id, index) => ids.indexOf(id) !== index);
      if (duplicated !== undefined)
        invalid(`tasks id "${duplicated}" is duplicated`);
      return { reason: "split", tasks: result };
    }
    case "stuck":
    case "consult":
      return {
        reason: parsed.reason,
        task: { summary: summaryOf(parsed.task, "task") }
      };
    default:
      invalid('reason must be "review", "design-plan-review", "split", "stuck" or "consult"');
  }
}
function candidatesFor(input, deps) {
  if (deps.config.kind === "invalid") {
    throw new PickFailure("invalid-config", `${deps.config.message}. Run better-agentics:setup to rewrite ${CONFIG_FILE}.`);
  }
  const disabled = disabledRolesOf(deps.config);
  const enabled = candidateRolesFor(input.reason).filter((role) => !disabled.includes(role.id));
  if (enabled.length === 0) {
    throw new PickFailure("no-candidates", `Every role for "${input.reason}" is disabled in ${CONFIG_FILE}. Run better-agentics:setup to change the disabled roles.`);
  }
  const roles = enabled.filter((role) => !input.excludeRoles.includes(role.id));
  if (roles.length === 0) {
    throw new PickFailure("no-candidates", `Every remaining role for "${input.reason}" was removed by excludeRoles.`);
  }
  const problems = [];
  const candidates = roles.map((role) => {
    const owners = deps.definitions.filter((entry) => entry.role === role.id);
    if (owners.length >= 2) {
      problems.push(`role ${role.id}: ${owners.map((entry) => entry.name).join(", ")}`);
    }
    const [definition] = owners;
    return {
      role,
      definition,
      criteria: definition === undefined ? deps.standardCriteria(role.id) : definition.whenToInvoke
    };
  });
  const custom = candidates.flatMap((candidate) => candidate.definition === undefined ? [] : [candidate.definition]);
  for (const name of new Set(custom.map((entry) => entry.name))) {
    const owners = custom.filter((entry) => entry.name === name);
    if (owners.length >= 2) {
      problems.push(`name ${name} is shared by roles ${owners.map((entry) => entry.role).join(", ")}`);
    }
  }
  if (problems.length > 0) {
    throw new PickFailure("duplicate-role", `Several agent definitions conflict (${problems.join("; ")}). ${SETUP_HINT}`);
  }
  return candidates;
}
function withP(delegate, p) {
  return p === undefined ? delegate : { ...delegate, p };
}
function delegateOf(candidate, lang, deps, p) {
  const { role, definition } = candidate;
  if (definition !== undefined) {
    return withP({ role: role.id, mode: "custom", agentType: definition.name }, p);
  }
  return withP({
    role: role.id,
    mode: "standard",
    agentType: "general-purpose",
    model: role.model,
    effort: role.effort,
    preamble: deps.preambles.standard(role.id, lang)
  }, p);
}
function reviewQuestions(candidates) {
  return Object.fromEntries(candidates.map((candidate, index) => [
    `candidate_${index}`,
    noul([
      "Decide whether the reviewer below should review the work described in the state.",
      "Answer yes only when the reviewer's criteria clearly match the work. Other reviewers are judged separately.",
      `Reviewer: ${candidate.role.id}`,
      "When to invoke:",
      candidate.criteria === "" ? "(no criteria)" : candidate.criteria
    ].join(`
`))
  ]));
}
function splitQuestions(tasks, candidates) {
  const options = Object.fromEntries(candidates.map((candidate) => [
    candidate.role.id,
    candidate.criteria === "" ? null : candidate.criteria
  ]));
  return Object.fromEntries(tasks.map((task, index) => [
    `task_${index}`,
    choice(`Choose the agent that should take task "${task.id}": ${task.summary}`, options)
  ]));
}
function probability(value, where) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new PickFailure("jev-failed", `Unexpected probability at ${where}`);
  }
  return value;
}
function answerOf(answers, key) {
  const answer = isRecord2(answers) ? answers[key] : undefined;
  if (!isRecord2(answer)) {
    throw new PickFailure("jev-failed", `Jev returned no answer for ${key}`);
  }
  return answer;
}
async function ask(apiKey, deps, state, questions) {
  try {
    const result = await deps.createAsk(apiKey)({ state, questions });
    return result.answers;
  } catch (error) {
    throw new PickFailure("jev-failed", `Jev call failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
async function review(input, deps) {
  const candidates = candidatesFor(input, deps);
  const [only] = candidates;
  if (candidates.length === 1 && only !== undefined) {
    return {
      ok: true,
      reason: "review",
      agents: [delegateOf(only, input.lang, deps)]
    };
  }
  if (deps.apiKey === undefined) {
    return {
      ok: true,
      reason: "review",
      options: candidates.map(optionOf)
    };
  }
  const answers = await ask(deps.apiKey, deps, { summary: input.task.summary, artifacts: input.task.artifacts }, reviewQuestions(candidates));
  const scored = candidates.map((candidate, index) => {
    const key = `candidate_${index}`;
    return {
      candidate,
      p: probability(answerOf(answers, key).noul, `${key}.noul`)
    };
  });
  const yes = scored.filter((entry) => entry.p >= 0.5);
  if (yes.length > 0) {
    return {
      ok: true,
      reason: "review",
      agents: yes.map((entry) => delegateOf(entry.candidate, input.lang, deps, entry.p))
    };
  }
  const best = scored.reduce((top, entry) => entry.p > top.p ? entry : top);
  return {
    ok: true,
    reason: "review",
    agents: [delegateOf(best.candidate, input.lang, deps, best.p)],
    fallback: true
  };
}
var FORK_ROLES = [
  "complex-impl",
  "normal-impl",
  "general"
];
function modelOf(candidate) {
  if (candidate.definition === undefined)
    return candidate.role.model;
  const model = candidate.definition.model;
  return model !== undefined && isClaudeModel(model) ? model : undefined;
}
function assignmentOf(task, candidate, input, deps, p) {
  if (!task.needsContext) {
    return { id: task.id, ...delegateOf(candidate, input.lang, deps, p) };
  }
  const { role } = candidate;
  if (!FORK_ROLES.includes(role.id) || input.parentModel === undefined || modelOf(candidate) !== input.parentModel) {
    return { id: task.id, mode: "self" };
  }
  return {
    id: task.id,
    ...withP({
      role: role.id,
      mode: "fork",
      agentType: "fork",
      preamble: deps.preambles.fork(role.id, input.lang)
    }, p)
  };
}
function optionOf(candidate) {
  return { role: candidate.role.id, criteria: candidate.criteria };
}
async function split(input, deps) {
  const candidates = candidatesFor(input, deps);
  const forkable = deps.forkEnabled && input.parentModel !== undefined;
  const asked = input.tasks.filter((task) => !task.needsContext || forkable);
  const chosen = new Map;
  const [only] = candidates;
  const { apiKey } = deps;
  if (candidates.length === 1 && only !== undefined) {
    for (const task of asked)
      chosen.set(task.id, { candidate: only });
  } else if (asked.length > 0 && apiKey === undefined) {
    const choose = new Set(asked.map((task) => task.id));
    return {
      ok: true,
      reason: "split",
      assignments: input.tasks.map((task) => choose.has(task.id) ? { id: task.id, mode: "choose" } : { id: task.id, mode: "self" }),
      options: candidates.map(optionOf)
    };
  } else if (apiKey !== undefined && asked.length > 0) {
    const tasks = asked.map(({ id, summary }) => ({ id, summary }));
    const answers = await ask(apiKey, deps, { tasks }, splitQuestions(tasks, candidates));
    tasks.forEach((task, index) => {
      const key = `task_${index}`;
      const answer = answerOf(answers, key);
      const candidate = candidates.find((entry) => entry.role.id === answer.choice);
      if (candidate === undefined) {
        throw new PickFailure("jev-failed", `Jev chose an unknown role for ${key}: ${String(answer.choice)}`);
      }
      const probabilities = answer.probabilities;
      const p = probability(isRecord2(probabilities) ? probabilities[candidate.role.id] : undefined, `${key}.probabilities`);
      chosen.set(task.id, { candidate, p });
    });
  }
  return {
    ok: true,
    reason: "split",
    assignments: input.tasks.map((task) => {
      const pick = chosen.get(task.id);
      return pick === undefined ? { id: task.id, mode: "self" } : assignmentOf(task, pick.candidate, input, deps, pick.p);
    })
  };
}
function direct(input, deps) {
  return {
    ok: true,
    reason: input.reason,
    agents: candidatesFor(input, deps).map((candidate) => delegateOf(candidate, input.lang, deps))
  };
}
function designPlanReview(input, deps) {
  return {
    ok: true,
    reason: "design-plan-review",
    agents: candidatesFor(input, deps).map((candidate) => delegateOf(candidate, input.lang, deps))
  };
}
async function pickDelegate(raw, deps) {
  try {
    const input = parseInput(raw);
    switch (input.reason) {
      case "review":
        return await review(input, deps);
      case "design-plan-review":
        return designPlanReview(input, deps);
      case "split":
        return await split(input, deps);
      case "stuck":
      case "consult":
        return direct(input, deps);
    }
  } catch (error) {
    if (error instanceof PickFailure) {
      return { ok: false, error: error.error, message: error.message };
    }
    return {
      ok: false,
      error: "jev-failed",
      message: error instanceof Error ? error.message : String(error)
    };
  }
}

// src/lib/preamble.ts
import fs4 from "node:fs";
import path4 from "node:path";
var WHEN_TO_INVOKE2 = "## When to invoke";
var OUTPUT_FORMAT = "## Output Format";
var FORK_INSTRUCTION = {
  ja: (roleId) => `split の分担を担う担い手として、依頼文の作業だけを行う。会話の履歴にあるオーケストレーターの規律のうち、委譲と pick-delegate に関するものは適用しない。依頼文が指示したときを除き、Agent ツールでさらに委譲しない。
役割 ID: ${roleId}`,
  en: (roleId) => `As the worker for a split assignment, do only the work in the request. Do not apply the orchestrator rules in the conversation history that concern delegation and pick-delegate. Do not delegate further with the Agent tool unless the request tells you to.
Role ID: ${roleId}`
};
function languageFor(roleId, context) {
  const { lang } = context;
  if (lang === "ja" || lang === "en")
    return lang;
  const status = checkFragments(context.pluginRoot, context.projectDir, lang);
  return status.ready.includes(roleId) && status.ready.includes("_common") ? lang : "en";
}
function policy(pluginRoot) {
  return fs4.readFileSync(path4.join(pluginRoot, "references", "subagent-policy.md"), "utf8").trim();
}
function section(heading, lines) {
  return [heading, "", ...lines].join(`
`);
}
function standardPreamble(roleId, context) {
  const lang = languageFor(roleId, context);
  const fragment = loadFragments(context.pluginRoot, context.projectDir, lang).get(roleId);
  if (fragment === undefined)
    throw new Error(`Unknown role id: ${roleId}`);
  const head = loadPreamble(context.pluginRoot, context.projectDir, lang).map((line) => line.replaceAll("{{NAME}}", fragment.defaultName).replaceAll("{{ROLE_LABEL}}", fragment.label).replaceAll("{{ROLE_ID}}", roleId)).join(`
`).trim();
  const parts = [head];
  for (const heading of vocabularyFor(lang).bodyOrder) {
    if (heading === WHEN_TO_INVOKE2)
      continue;
    const lines = fragment.sections.get(heading);
    if (lines !== undefined && lines.length > 0)
      parts.push(section(heading, lines));
  }
  parts.push(policy(context.pluginRoot));
  return parts.join(`

`);
}
function forkPreamble(roleId, context) {
  const lang = context.lang === "ja" ? "ja" : "en";
  const fragment = loadFragments(context.pluginRoot, context.projectDir, lang).get(roleId);
  if (fragment === undefined)
    throw new Error(`Unknown role id: ${roleId}`);
  const parts = [FORK_INSTRUCTION[lang](roleId)];
  const output = fragment.sections.get(OUTPUT_FORMAT);
  if (output !== undefined && output.length > 0)
    parts.push(section(OUTPUT_FORMAT, output));
  parts.push(policy(context.pluginRoot));
  return parts.join(`

`);
}

// src/pick-delegate.ts
function optionValue(argv, name) {
  const index = argv.indexOf(name);
  const value = index === -1 ? undefined : argv[index + 1];
  return value === undefined || value.startsWith("--") ? undefined : value;
}
function dirArg(argv) {
  return optionValue(argv, "--dir") ?? process.cwd();
}
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin)
    chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}
function fail(error, message) {
  process.stdout.write(`${JSON.stringify({ ok: false, error, message })}
`);
  process.exit(0);
}
try {
  const argv = process.argv.slice(2);
  const input = optionValue(argv, "--input");
  if (input === undefined && argv.includes("--input")) {
    fail("invalid-input", "--input: is required");
  }
  let raw;
  try {
    raw = input === undefined ? await readStdin() : fs5.readFileSync(input, "utf8");
  } catch (error) {
    fail("invalid-input", error instanceof Error ? error.message : String(error));
  }
  const projectDir = projectDirOf(process.env, dirArg(process.argv.slice(2)));
  const key = process.env.TYPESAFE_API_KEY?.trim() ?? "";
  const root = pluginRoot();
  const bundled = loadFragments(root, projectDir, "en");
  const output = await pickDelegate(raw, {
    definitions: scanDefinitions(projectDir),
    config: readConfig(projectDir),
    apiKey: key === "" ? undefined : key,
    createAsk: createJevAsk,
    forkEnabled: process.env.CLAUDE_CODE_FORK_SUBAGENT !== "0",
    standardCriteria: (roleId) => (bundled.get(roleId)?.sections.get("## When to invoke") ?? []).join(`
`),
    preambles: {
      standard: (roleId, lang) => standardPreamble(roleId, { pluginRoot: root, projectDir, lang }),
      fork: (roleId, lang) => forkPreamble(roleId, { pluginRoot: root, projectDir, lang })
    }
  });
  process.stdout.write(`${JSON.stringify(output)}
`);
} catch (error) {
  process.stdout.write(`${JSON.stringify({
    ok: false,
    error: "jev-failed",
    message: error instanceof Error ? error.message : String(error)
  })}
`);
}
