#!/usr/bin/env node

// src/guard-docs.ts
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";

// src/lib/config.ts
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
var CONFIG_FILENAME = "metatron.config.json";
var SUPPORTED_VERSION = 1;
var DEFAULT_ARCHITECTURE_PATH = "ARCHITECTURE.md";
var LEGACY_ARCHITECTURE_PATH = "docs/ARCHITECTURE.md";
function unsetCandidates(docRoot) {
  return [
    path.resolve(docRoot, DEFAULT_ARCHITECTURE_PATH),
    path.resolve(docRoot, LEGACY_ARCHITECTURE_PATH)
  ];
}
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function realpathOrSelf(dir) {
  try {
    return fs.realpathSync(dir);
  } catch {
    return dir;
  }
}
function hasConfigFile(dir) {
  try {
    return fs.existsSync(path.join(dir, CONFIG_FILENAME));
  } catch {
    return false;
  }
}
function existsGit(dir) {
  try {
    return fs.existsSync(path.join(dir, ".git"));
  } catch {
    return false;
  }
}
function gitToplevel(cwd) {
  try {
    const res = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
      timeout: 5e3,
      windowsHide: true
    });
    if (res.status !== 0) return null;
    const out = res.stdout?.trim();
    if (!out) return null;
    return path.resolve(out);
  } catch {
    return null;
  }
}
function findDocRoot(startDir) {
  const start = realpathOrSelf(path.resolve(startDir ?? process.cwd()));
  if (hasConfigFile(start)) return start;
  const top = gitToplevel(start);
  let dir = start;
  while (true) {
    if (hasConfigFile(dir)) return dir;
    if (top ? dir === top : existsGit(dir)) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (top) return top;
  return start;
}
function normalizeSeparators(value) {
  return value.replace(/\\/g, "/");
}
function looksAbsolute(value) {
  return path.isAbsolute(value) || /^[A-Za-z]:\//.test(value) || value.startsWith("//");
}
function toPosix(value) {
  return value.split(path.sep).join("/");
}
function legacyFallback(docRoot, warnings) {
  const legacy = path.resolve(docRoot, LEGACY_ARCHITECTURE_PATH);
  try {
    if (!fs.statSync(legacy).isFile()) return null;
  } catch {
    return null;
  }
  warnings.push(
    `ARCHITECTURE \u304C\u65E7\u65E2\u5B9A\u306E ${LEGACY_ARCHITECTURE_PATH} \u306B\u3042\u308A\u307E\u3059\u3002\u65E2\u5B9A\u306E\u914D\u7F6E\u306F ${DEFAULT_ARCHITECTURE_PATH} \u3067\u3059\u3002/metatron:update \u3067\u79FB\u3059\u307E\u3067 ${LEGACY_ARCHITECTURE_PATH} \u3092\u4F7F\u7528\u3057\u307E\u3059\u3002`
  );
  return { relative: LEGACY_ARCHITECTURE_PATH, absolute: legacy };
}
function resolveConfiguredPath(docRoot, raw, fallback, label, warnings) {
  const useFallback = () => ({
    relative: fallback,
    absolute: path.resolve(docRoot, fallback)
  });
  if (raw === void 0) {
    if (label === "architecture") {
      return legacyFallback(docRoot, warnings) ?? useFallback();
    }
    return useFallback();
  }
  if (typeof raw !== "string" || raw.trim() === "") {
    warnings.push(
      `paths.${label} \u304C\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u3067\u306A\u3044\u305F\u3081\u3001\u65E2\u5B9A\u5024 ${fallback} \u3092\u4F7F\u7528\u3057\u307E\u3059\u3002`
    );
    return useFallback();
  }
  const value = normalizeSeparators(raw);
  if (looksAbsolute(value)) {
    warnings.push(
      `paths.${label} \u304C\u7D76\u5BFE\u30D1\u30B9(${raw})\u306E\u305F\u3081\u3001\u65E2\u5B9A\u5024 ${fallback} \u3092\u4F7F\u7528\u3057\u307E\u3059\u3002\u30DE\u30B7\u30F3\u56FA\u6709\u306E\u7D76\u5BFE\u30D1\u30B9\u306F\u30EA\u30DD\u30B8\u30C8\u30EA\u306E\u53EF\u642C\u6027\u3092\u5931\u308F\u305B\u308B\u305F\u3081\u53D7\u3051\u4ED8\u3051\u307E\u305B\u3093\u3002`
    );
    return useFallback();
  }
  const absolute = path.resolve(docRoot, value);
  const relative = path.relative(docRoot, absolute);
  const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  if (escapes) {
    warnings.push(
      `paths.${label} \u304C\u30EB\u30FC\u30C8\u5916(${raw})\u3092\u6307\u3059\u305F\u3081\u3001\u65E2\u5B9A\u5024 ${fallback} \u3092\u4F7F\u7528\u3057\u307E\u3059\u3002`
    );
    return useFallback();
  }
  return { relative: toPosix(relative), absolute };
}
function defaultsFor(docRoot, warnings) {
  const architecture = legacyFallback(docRoot, warnings) ?? {
    relative: DEFAULT_ARCHITECTURE_PATH,
    absolute: path.resolve(docRoot, DEFAULT_ARCHITECTURE_PATH)
  };
  return {
    docRoot,
    configPath: path.join(docRoot, CONFIG_FILENAME),
    configExists: false,
    architecturePath: architecture.absolute,
    architectureRelative: architecture.relative,
    protectedPaths: unsetCandidates(docRoot),
    warnings
  };
}
function loadConfigInner(startDir) {
  const warnings = [];
  const docRoot = findDocRoot(startDir);
  const configPath = path.join(docRoot, CONFIG_FILENAME);
  let configExists = false;
  let parsed;
  let parseOk = false;
  try {
    if (fs.existsSync(configPath)) {
      configExists = true;
      parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      parseOk = true;
    }
  } catch {
    warnings.push("\u8A2D\u5B9A\u3092\u8AAD\u3081\u306A\u304B\u3063\u305F\u305F\u3081\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002");
  }
  let source;
  if (parseOk) {
    if (isPlainObject(parsed)) {
      source = parsed;
    } else {
      warnings.push(
        "\u8A2D\u5B9A\u306E\u30C8\u30C3\u30D7\u30EC\u30D9\u30EB\u304C\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u306A\u3044\u305F\u3081\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002"
      );
    }
  }
  if (source !== void 0) {
    const version = source.version;
    if (version !== void 0 && version !== SUPPORTED_VERSION) {
      warnings.push(
        `\u8A2D\u5B9A\u306E version(${JSON.stringify(version)})\u304C\u672A\u77E5\u306E\u305F\u3081\u3001\u5168\u9805\u76EE\u306B\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002`
      );
      source = void 0;
    }
  }
  const pathsRaw = source?.paths;
  const paths = isPlainObject(pathsRaw) ? pathsRaw : void 0;
  if (pathsRaw !== void 0 && paths === void 0) {
    warnings.push(
      "paths \u304C\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u306A\u3044\u305F\u3081\u3001\u6587\u66F8\u30D1\u30B9\u306B\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002"
    );
  }
  const architecture = resolveConfiguredPath(
    docRoot,
    paths?.architecture,
    DEFAULT_ARCHITECTURE_PATH,
    "architecture",
    warnings
  );
  return {
    docRoot,
    configPath,
    configExists,
    architecturePath: architecture.absolute,
    architectureRelative: architecture.relative,
    protectedPaths: paths?.architecture === void 0 ? unsetCandidates(docRoot) : [architecture.absolute],
    warnings
  };
}
function loadConfig(startDir) {
  try {
    return loadConfigInner(startDir);
  } catch {
    let docRoot;
    try {
      docRoot = path.resolve(startDir ?? process.cwd());
    } catch {
      docRoot = startDir ?? ".";
    }
    return defaultsFor(docRoot, [
      "\u8A2D\u5B9A\u306E\u89E3\u6C7A\u306B\u5931\u6557\u3057\u305F\u305F\u3081\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002"
    ]);
  }
}

// src/lib/emit.ts
async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return JSON.parse(data);
}
function emit(decision, reason) {
  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: reason
      }
    })}
`
  );
  process.exit(0);
}
function pass() {
  process.exit(0);
}

// src/guard-docs.ts
function metatronCliPath() {
  const self = fileURLToPath(import.meta.url);
  return path2.join(path2.dirname(path2.dirname(self)), "scripts", "metatron.mjs");
}
function toSlash(value) {
  return value.replace(/\\/g, "/");
}
function realpathDeepest(raw) {
  const { root } = path2.parse(raw);
  let current;
  try {
    current = fs2.realpathSync(root);
  } catch {
    return path2.resolve(raw);
  }
  const segments = raw.slice(root.length).split(/[\\/]/).filter((s) => s !== "" && s !== ".");
  for (let i = 0; i < segments.length; i++) {
    if (segments[i] === "..") {
      current = path2.dirname(current);
      continue;
    }
    const next = path2.join(current, segments[i]);
    try {
      current = fs2.realpathSync(next);
    } catch {
      return path2.join(next, ...segments.slice(i + 1));
    }
  }
  return current;
}
var MAX_SYMLINK_HOPS = 40;
function followDanglingLink(abs) {
  let current = abs;
  for (let hop = 0; hop <= MAX_SYMLINK_HOPS; hop++) {
    let isLink;
    try {
      isLink = fs2.lstatSync(current).isSymbolicLink();
    } catch {
      return current;
    }
    if (!isLink) return current;
    if (hop === MAX_SYMLINK_HOPS) return abs;
    let target;
    try {
      target = fs2.readlinkSync(current);
    } catch {
      return current;
    }
    current = realpathDeepest(
      path2.isAbsolute(target) ? target : `${path2.dirname(current)}${path2.sep}${target}`
    );
  }
  return abs;
}
function flipCase(value) {
  return value.replace(
    /[A-Za-z]/g,
    (c) => c >= "a" && c <= "z" ? c.toUpperCase() : c.toLowerCase()
  );
}
function deepestExisting(abs) {
  let dir = abs;
  for (; ; ) {
    if (fs2.existsSync(dir)) return dir;
    const parent = path2.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
function isCaseInsensitiveFs(probe) {
  if (process.platform === "win32") return true;
  let dir = deepestExisting(probe);
  while (dir !== null) {
    const base = path2.basename(dir);
    const flipped = flipCase(base);
    if (flipped !== base) {
      try {
        const a = fs2.statSync(dir);
        const b = fs2.statSync(path2.join(path2.dirname(dir), flipped));
        return a.ino === b.ino && a.dev === b.dev;
      } catch {
        return false;
      }
    }
    const parent = path2.dirname(dir);
    dir = parent === dir ? null : parent;
  }
  return false;
}
function comparisonKey(abs, caseInsensitive) {
  const resolved = followDanglingLink(realpathDeepest(abs));
  const key = toSlash(resolved).normalize("NFC");
  return caseInsensitive ? key.toLowerCase() : key;
}
var SKILL_LINE = "\u66F4\u65B0\u306F Skill \u30C4\u30FC\u30EB\u3067 metatron:updating-architecture \u3092\u8D77\u52D5\u3057\u3001\u305D\u306E\u624B\u9806\u3067\u884C\u3063\u3066\u304F\u3060\u3055\u3044\u3002";
function architectureReason(relative, cli) {
  return [
    `${relative} \u306F metatron \u306E\u7BA1\u7406\u4E0B\u306B\u3042\u308A\u3001\u76F4\u63A5\u7DE8\u96C6\u3067\u304D\u307E\u305B\u3093(\u30BB\u30AF\u30B7\u30E7\u30F3\u5358\u4F4D\u306E\u5DEE\u5206\u78BA\u8A8D\u3068\u66F8\u5F0F\u691C\u8A3C\u306E\u305F\u3081)\u3002`,
    "ARCHITECTURE \u304C\u307E\u3060\u7121\u3044\u3068\u304D\u306F /metatron:init \u3067\u4F5C\u6210\u3057\u3066\u304F\u3060\u3055\u3044\u3002",
    SKILL_LINE,
    `CLI \u306E\u7D76\u5BFE\u30D1\u30B9\u3068\u5165\u529B\u306E\u66F8\u5F0F: node ${cli} get config`
  ].join("\n");
}
try {
  const input = await readStdin();
  const candidates = [
    input.tool_input?.file_path,
    input.tool_input?.notebook_path
  ].filter(
    (value) => typeof value === "string" && value !== ""
  );
  if (candidates.length === 0) pass();
  const cwd = input.cwd ?? process.cwd();
  const config = loadConfig(cwd);
  const caseInsensitive = isCaseInsensitiveFs(config.docRoot);
  const protectedKeys = new Set(
    config.protectedPaths.map((p) => comparisonKey(p, caseInsensitive))
  );
  const cli = metatronCliPath();
  let hitArchitecture = false;
  for (const raw of candidates) {
    const slashed = toSlash(raw);
    const joined = path2.isAbsolute(slashed) ? slashed : `${cwd}/${slashed}`;
    const keys = [
      comparisonKey(joined, caseInsensitive),
      comparisonKey(path2.resolve(cwd, slashed), caseInsensitive)
    ];
    for (const key of keys) {
      if (protectedKeys.has(key)) hitArchitecture = true;
    }
  }
  if (hitArchitecture)
    emit("deny", architectureReason(config.architectureRelative, cli));
  pass();
} catch {
  pass();
}
