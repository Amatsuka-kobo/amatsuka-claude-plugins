#!/usr/bin/env node

// src/lib/checks.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/lib/inside-root.ts
import fs from "node:fs";
import path from "node:path";
function realFileInside(file, root) {
  try {
    const real = fs.realpathSync(file);
    const relative = path.relative(fs.realpathSync(root), real);
    const inside = fs.statSync(real).isFile() && relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    return inside ? real : null;
  } catch {
    return null;
  }
}
function readRealFile(real) {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  let fd;
  try {
    fd = fs.openSync(real, O_RDONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0));
  } catch (error) {
    if (error.code === "ELOOP") return null;
    throw error;
  }
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!opened.isFile() || !isOpenedAt(real, fd, opened)) return null;
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function isOpenedAt(real, fd, opened) {
  try {
    const now = fs.statSync(real, { bigint: true });
    return now.dev === opened.dev && now.ino === opened.ino && fs.realpathSync(real) === real && // 上の2つは別々の時点のパスを見る。間で親のディレクトリを戻されると両方を通る。
    (process.platform !== "linux" || fs.readlinkSync(`/proc/self/fd/${fd}`) === real);
  } catch {
    return false;
  }
}
function errno(code, message) {
  const err = new Error(`${code}: ${message}`);
  err.code = code;
  return err;
}
var LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/;
function resolveLoose(p) {
  const absolute = path.resolve(p);
  let resolved = path.parse(absolute).root;
  const pending = absolute.slice(resolved.length).split(LINK_SEPARATOR).reverse();
  let missing = false;
  let links = 0;
  while (pending.length > 0) {
    const segment = pending.pop();
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (missing) {
        throw errno("ENOENT", `no such directory before '..', '${resolved}'`);
      }
      resolved = path.dirname(resolved);
      continue;
    }
    const next = path.join(resolved, segment);
    if (missing) {
      resolved = next;
      continue;
    }
    let stat;
    try {
      stat = fs.lstatSync(next);
    } catch {
      missing = true;
      resolved = next;
      continue;
    }
    if (!stat.isSymbolicLink()) {
      resolved = next;
      continue;
    }
    links++;
    if (links > 40) {
      throw errno("ELOOP", `too many symbolic links encountered, '${p}'`);
    }
    const link = fs.readlinkSync(next);
    const linkRoot = path.parse(link).root;
    if (linkRoot !== "") resolved = path.resolve(linkRoot);
    const parts = link.slice(linkRoot.length).split(LINK_SEPARATOR);
    for (let k = parts.length - 1; k >= 0; k--) pending.push(parts[k]);
  }
  return resolved;
}
function pathInside(p, root) {
  try {
    const relative = path.relative(fs.realpathSync(root), resolveLoose(p));
    return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}

// src/lib/checks.ts
var CHECKS_MARKER = "metatron:checks";
var MAX_CHECK_FILES = 2e4;
var ECMASCRIPT_EXTENSIONS = /* @__PURE__ */ new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs"
]);
var SKIPPED_DIRECTORIES = /* @__PURE__ */ new Set(["node_modules", ".git"]);
var CAPTURE_RE = /^<([A-Za-z][A-Za-z0-9_-]*)>$/;
function globError(glob, allowCaptures) {
  if (glob === "") return "\u7A7A\u306E glob \u306F\u66F8\u3051\u307E\u305B\u3093\u3002";
  if (glob.startsWith("/")) return `glob\u300C${glob}\u300D\u306F / \u3067\u59CB\u3081\u3089\u308C\u307E\u305B\u3093\u3002`;
  const segments = glob.split("/");
  if (segments.includes(".."))
    return `glob\u300C${glob}\u300D\u306B .. \u306E\u533A\u9593\u306F\u66F8\u3051\u307E\u305B\u3093\u3002`;
  if (segments.some((segment) => segment === "" || segment === ".")) {
    return `glob\u300C${glob}\u300D\u306B\u7A7A\u306E\u533A\u9593\u304B . \u306E\u533A\u9593\u304C\u3042\u308A\u307E\u3059\u3002`;
  }
  const seen = /* @__PURE__ */ new Set();
  for (const segment of segments) {
    if (!segment.includes("<") && !segment.includes(">")) continue;
    const match = CAPTURE_RE.exec(segment);
    if (match === null) {
      return `glob\u300C${glob}\u300D\u306E <\u540D\u524D> \u306F\u533A\u9593\u306E\u5168\u4F53\u3092\u5360\u3081\u308B\u5FC5\u8981\u304C\u3042\u308A\u307E\u3059\u3002`;
    }
    if (!allowCaptures) return `glob\u300C${glob}\u300D\u306B\u306F <\u540D\u524D> \u3092\u7F6E\u3051\u307E\u305B\u3093\u3002`;
    if (seen.has(match[1])) {
      return `glob\u300C${glob}\u300D\u306B <${match[1]}> \u304C 2 \u56DE\u3042\u308A\u307E\u3059\u3002`;
    }
    seen.add(match[1]);
  }
  return null;
}
function escapeRe(text) {
  return text.replace(/[.+^${}()|[\]\\*?]/g, "\\$&");
}
function compileGlob(glob) {
  const names = [];
  const segments = glob.split("/").filter((segment, i, all) => !(segment === "**" && all[i - 1] === "**"));
  let re = "";
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const last = i === segments.length - 1;
    if (segment === "**") {
      if (last) {
        re += i === 0 ? ".*" : "(?:/.*)?";
      } else {
        re += i === 0 ? "(?:.*/)?" : "(?:/.*)?/";
      }
      continue;
    }
    if (i > 0 && segments[i - 1] !== "**") re += "/";
    const capture = CAPTURE_RE.exec(segment);
    if (capture !== null) {
      names.push(capture[1]);
      re += "([^/]+)";
      continue;
    }
    re += segment.split("").map((c) => c === "*" ? "[^/]*" : c === "?" ? "[^/]" : escapeRe(c)).join("");
  }
  return { re: new RegExp(`^${re}$`), names };
}
function bindGlob(glob, values) {
  const segments = glob.split("/").map((segment) => {
    const capture = CAPTURE_RE.exec(segment);
    return capture === null ? segment : `\0${capture[1]}\0`;
  });
  const compiled = compileGlob(segments.join("/"));
  let source = compiled.re.source;
  for (const [name, value] of Object.entries(values)) {
    source = source.split(escapeRe(`\0${name}\0`)).join(escapeRe(value));
  }
  return new RegExp(source);
}
function literalPrefix(glob) {
  const out = [];
  for (const segment of glob.split("/")) {
    if (/[*?<>]/.test(segment)) break;
    out.push(segment);
  }
  return out.join("/");
}
function isStringArray(value, allowEmpty) {
  return Array.isArray(value) && (allowEmpty || value.length > 0) && value.every((v) => typeof v === "string");
}
function validateCheck(value, index, ids) {
  const at = `${String(index + 1)} \u4EF6\u76EE\u306E\u691C\u67FB`;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, message: `${at}\u304C\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002` };
  }
  const v = value;
  if (typeof v.id !== "string" || v.id === "") {
    return { ok: false, message: `${at}\u306E id \u304C\u7A7A\u304B\u6587\u5B57\u5217\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002` };
  }
  if (ids.has(v.id)) {
    return { ok: false, message: `id\u300C${v.id}\u300D\u304C\u91CD\u8907\u3057\u3066\u3044\u307E\u3059\u3002` };
  }
  ids.add(v.id);
  if (v.kind !== "no-import") {
    return {
      ok: false,
      message: `\u691C\u67FB\u300C${v.id}\u300D\u306E kind\u300C${String(v.kind)}\u300D\u306F\u672A\u77E5\u3067\u3059\u3002\u4F7F\u3048\u308B\u306E\u306F no-import \u3060\u3051\u3067\u3059\u3002`
    };
  }
  if (typeof v.message !== "string" || v.message === "") {
    return { ok: false, message: `\u691C\u67FB\u300C${v.id}\u300D\u306E message \u304C\u3042\u308A\u307E\u305B\u3093\u3002` };
  }
  if (!isStringArray(v.from, false) || !isStringArray(v.to, false)) {
    return {
      ok: false,
      message: `\u691C\u67FB\u300C${v.id}\u300D\u306E from \u3068 to \u306F 1 \u8981\u7D20\u4EE5\u4E0A\u306E\u6587\u5B57\u5217\u306E\u914D\u5217\u306B\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  for (const key of ["exceptFrom", "exceptTo"]) {
    if (v[key] !== void 0 && !isStringArray(v[key], true)) {
      return {
        ok: false,
        message: `\u691C\u67FB\u300C${v.id}\u300D\u306E ${key} \u306F\u6587\u5B57\u5217\u306E\u914D\u5217\u306B\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
      };
    }
  }
  const exceptFrom = v.exceptFrom ?? [];
  const exceptTo = v.exceptTo ?? [];
  let bound = null;
  for (const glob of v.from) {
    const error = globError(glob, true);
    if (error !== null)
      return { ok: false, message: `\u691C\u67FB\u300C${v.id}\u300D: ${error}` };
    const names = [...compileGlob(glob).names].sort();
    if (bound !== null && bound.join("/") !== names.join("/")) {
      return {
        ok: false,
        message: `\u691C\u67FB\u300C${v.id}\u300D\u306E from \u306E\u5404\u8981\u7D20\u306F\u540C\u3058\u7D44\u306E <\u540D\u524D> \u3092\u6301\u3064\u5FC5\u8981\u304C\u3042\u308A\u307E\u3059\u3002`
      };
    }
    bound = names;
  }
  for (const glob of v.to) {
    const error = globError(glob, false);
    if (error !== null)
      return { ok: false, message: `\u691C\u67FB\u300C${v.id}\u300D: ${error}` };
  }
  for (const glob of [...exceptFrom, ...exceptTo]) {
    const error = globError(glob, true);
    if (error !== null)
      return { ok: false, message: `\u691C\u67FB\u300C${v.id}\u300D: ${error}` };
    for (const name of compileGlob(glob).names) {
      if (!(bound ?? []).includes(name)) {
        return {
          ok: false,
          message: `\u691C\u67FB\u300C${v.id}\u300D\u306E <${name}> \u306F from \u3067\u899A\u3048\u3066\u3044\u307E\u305B\u3093\u3002`
        };
      }
    }
  }
  return {
    ok: true,
    check: {
      id: v.id,
      kind: "no-import",
      from: v.from,
      exceptFrom,
      to: v.to,
      exceptTo,
      message: v.message
    }
  };
}
function parseChecksContent(content) {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return {
      ok: false,
      reason: "invalid_checks",
      message: `\`${CHECKS_MARKER}\` \u30D6\u30ED\u30C3\u30AF\u304C\u6709\u52B9\u306A JSON \u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002`
    };
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return {
      ok: false,
      reason: "invalid_checks",
      message: `\`${CHECKS_MARKER}\` \u306E\u30C8\u30C3\u30D7\u30EC\u30D9\u30EB\u306F 1 \u4EF6\u4EE5\u4E0A\u306E\u8981\u7D20\u3092\u6301\u3064\u914D\u5217\u306B\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  const ids = /* @__PURE__ */ new Set();
  const checks = [];
  for (let i = 0; i < parsed.length; i++) {
    const result = validateCheck(parsed[i], i, ids);
    if (!result.ok) {
      return { ok: false, reason: "invalid_checks", message: result.message };
    }
    checks.push(result.check);
  }
  return { ok: true, checks };
}
var FROM_RE = /(?:^|;)[ \t]*(?:import|export)\b[^"'`;]*?\bfrom\s*(["'])([^"'\n]*)\1/gm;
var BARE_RE = /(?:^|;)[ \t]*import\s*(["'])([^"'\n]*)\1/gm;
var CALL_RE = /(?<![.\w$])(?:import|require)\s*\(\s*(["'])([^"'\n]*)\1\s*\)/g;
function maskSource(text) {
  const out = text.split("");
  const blank = (from, to, fill) => {
    for (let i2 = from; i2 < to; i2++) if (out[i2] !== "\n") out[i2] = fill;
  };
  if (out[0] === "\uFEFF") out[0] = " ";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? text.length : end;
      blank(i, stop, " ");
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? text.length : end + 2;
      blank(i, stop, " ");
      i = stop;
    } else if (c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== "`") j += text[j] === "\\" ? 2 : 1;
      const stop = Math.min(j + 1, text.length);
      blank(i, stop, " ");
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== "\n") {
        j += text[j] === "\\" ? 2 : 1;
      }
      blank(i + 1, Math.min(j, text.length), "x");
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join("");
}
function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}
function extractImports(text) {
  const masked = maskSource(text);
  const found = /* @__PURE__ */ new Map();
  for (const re of [FROM_RE, BARE_RE, CALL_RE]) {
    re.lastIndex = 0;
    for (let m = re.exec(masked); m !== null; m = re.exec(masked)) {
      const close = m.index + m[0].lastIndexOf(m[1]);
      const open = close - m[2].length - 1;
      const specifier = text.slice(open + 1, close);
      if (!found.has(open)) {
        found.set(open, { specifier, line: lineAt(text, open + 1) });
      }
    }
  }
  return [...found.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
}
function toPosix(p) {
  return p.split(path2.sep).join("/");
}
function walk(root, start, out) {
  const absolute = path2.join(root, start);
  let entries;
  try {
    entries = fs2.readdirSync(absolute, { withFileTypes: true });
  } catch {
    return "unreadable";
  }
  for (const entry of entries) {
    const rel = start === "" ? entry.name : `${start}/${entry.name}`;
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
      const result = walk(root, rel, out);
      if (result !== "ok") return result;
    } else if (entry.isFile()) {
      out.push(rel);
      if (out.length > MAX_CHECK_FILES) return "too_many";
    }
  }
  return "ok";
}
function startDirectories(globs) {
  const prefixes = [...new Set(globs.map(literalPrefix))].sort();
  return prefixes.filter(
    (p) => !prefixes.some((q) => q !== p && (q === "" || p.startsWith(`${q}/`)))
  );
}
function runChecks(root, checks) {
  const violations = [];
  const checkedFiles = /* @__PURE__ */ new Set();
  let skipped = 0;
  const realRoot = fs2.realpathSync(root);
  for (const check of checks) {
    const files = [];
    for (const start of startDirectories(check.from)) {
      const startPath = path2.join(root, start);
      let stat;
      try {
        stat = fs2.lstatSync(startPath);
      } catch {
        continue;
      }
      let real;
      try {
        real = fs2.realpathSync(startPath);
      } catch {
        continue;
      }
      if (real !== realRoot && !real.startsWith(`${realRoot}${path2.sep}`)) {
        return {
          ok: false,
          reason: "outside_root",
          message: `\u691C\u67FB\u300C${check.id}\u300D\u306E\u8D70\u67FB\u306E\u958B\u59CB\u70B9 ${start} \u304C docRoot \u306E\u5916\u3092\u6307\u3057\u3066\u3044\u307E\u3059\u3002`
        };
      }
      if (stat.isFile()) {
        files.push(start);
        continue;
      }
      if (!stat.isDirectory()) continue;
      const walked = walk(root, start, files);
      if (walked === "too_many") {
        return {
          ok: false,
          reason: "too_many_files",
          message: `\u691C\u67FB\u300C${check.id}\u300D\u306E\u8D70\u67FB\u304C ${String(MAX_CHECK_FILES)} \u4EF6\u3092\u8D85\u3048\u305F\u305F\u3081\u6253\u3061\u5207\u308A\u307E\u3057\u305F\u3002from \u306E glob \u3092\u56FA\u5B9A\u306E\u63A5\u982D\u8F9E\u3067\u7D5E\u3063\u3066\u304F\u3060\u3055\u3044\u3002`
        };
      }
      if (walked === "unreadable") {
        return {
          ok: false,
          reason: "unreadable",
          message: `\u691C\u67FB\u300C${check.id}\u300D\u306E\u8D70\u67FB\u3067\u8AAD\u3081\u306A\u3044\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u304C\u3042\u308A\u307E\u3057\u305F\u3002\u6A29\u9650\u3092\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044\u3002`
        };
      }
    }
    const fromGlobs = check.from.map(compileGlob);
    let readable = 0;
    let outsideFiles = 0;
    for (const file of files) {
      let values = null;
      for (const glob of fromGlobs) {
        const m = glob.re.exec(file);
        if (m === null) continue;
        values = {};
        glob.names.forEach((name, i) => {
          if (values !== null) values[name] = m[i + 1];
        });
        break;
      }
      if (values === null) continue;
      const bound = values;
      if (check.exceptFrom.some((g) => bindGlob(g, bound).test(file))) continue;
      if (!ECMASCRIPT_EXTENSIONS.has(path2.extname(file))) {
        skipped++;
        continue;
      }
      let buf;
      try {
        const real = realFileInside(path2.join(root, file), realRoot);
        buf = real === null ? null : readRealFile(real);
      } catch {
        return {
          ok: false,
          reason: "unreadable",
          message: `\u691C\u67FB\u300C${check.id}\u300D\u306E\u5BFE\u8C61 ${file} \u3092\u8AAD\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002`
        };
      }
      if (buf === null) {
        skipped++;
        outsideFiles++;
        continue;
      }
      const text = buf.toString("utf8");
      readable++;
      checkedFiles.add(file);
      const toRes = check.to.map((g) => compileGlob(g).re);
      const exceptToRes = check.exceptTo.map((g) => bindGlob(g, bound));
      for (const imp of extractImports(text)) {
        const spec = imp.specifier;
        const relative = spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../");
        if (!relative) continue;
        const target = toPosix(
          path2.normalize(path2.join(path2.dirname(file), imp.specifier))
        );
        if (target === ".." || target.startsWith("../")) continue;
        if (!toRes.some((re) => re.test(target))) continue;
        if (exceptToRes.some((re) => re.test(target))) continue;
        violations.push({
          check: check.id,
          file,
          line: imp.line,
          specifier: imp.specifier,
          target,
          message: check.message
        });
      }
    }
    if (readable === 0) {
      return {
        ok: false,
        reason: "no_match",
        message: outsideFiles > 0 ? `\u691C\u67FB\u300C${check.id}\u300D\u306E from \u306B\u4E00\u81F4\u3059\u308B\u30D5\u30A1\u30A4\u30EB\u306F\u3001\u5B9F\u4F53\u304C\u691C\u67FB\u306E\u57FA\u6E96\u306E\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u306B\u3042\u308B\u304B\u6D88\u3048\u305F\u305F\u3081\u3001${String(outsideFiles)} \u4EF6\u3068\u3082\u8AAD\u307F\u307E\u305B\u3093\u3067\u3057\u305F\u3002` : `\u691C\u67FB\u300C${check.id}\u300D\u306E from \u306B\u4E00\u81F4\u3059\u308B ECMAScript \u306E\u30D5\u30A1\u30A4\u30EB\u304C\u3042\u308A\u307E\u305B\u3093\u3002glob \u304C\u53E4\u304F\u306A\u3063\u3066\u3044\u306A\u3044\u304B\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044\u3002`
      };
    }
  }
  violations.sort(
    (a, b) => a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1
  );
  return { ok: true, violations, checked: checkedFiles.size, skipped };
}

// src/lib/architecture.ts
var ARCHITECTURE_TITLE = "# ARCHITECTURE";
var ARCHITECTURE_HEADINGS = [
  "\u30B7\u30B9\u30C6\u30E0\u6982\u8981",
  "\u6280\u8853\u30B9\u30BF\u30C3\u30AF",
  "\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210",
  "\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7",
  "\u30B3\u30DE\u30F3\u30C9\u5B9A\u7FA9",
  "\u30C6\u30B9\u30C8\u65B9\u91DD",
  "\u7981\u6B62\u4E8B\u9805",
  "\u5909\u66F4\u6642\u306E\u8FFD\u968F"
];
var LEGACY_HEADINGS = {
  \u30EC\u30A4\u30E4\u30FC\u69CB\u9020: "\u30EC\u30A4\u30E4\u30FC\u3068\u8A31\u3055\u308C\u308B\u4F9D\u5B58\u65B9\u5411\u306F\u300C\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210\u300D\u3001\u7981\u6B62\u3059\u308B\u4F9D\u5B58\u65B9\u5411\u306F\u300C\u7981\u6B62\u4E8B\u9805\u300D",
  \u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210\u3068\u8CAC\u52D9: "\u300C\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210\u300D",
  \u4FDD\u8B77\u30D1\u30B9: "\u89E6\u3089\u306A\u3044\u30D1\u30B9\u306F\u300C\u7981\u6B62\u4E8B\u9805\u300D\u3001\u5909\u66F4\u306B\u614E\u91CD\u3092\u8981\u3059\u308B\u30D1\u30B9\u306F\u300C\u5909\u66F4\u6642\u306E\u8FFD\u968F\u300D"
};
var ARCHITECTURE_LINE_LIMIT = 200;
function splitTextLines(text) {
  if (text === "") return [];
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}
function countArchitectureLines(text) {
  return splitTextLines(text).length;
}
function lineLimitWarning(lineCount) {
  if (lineCount <= ARCHITECTURE_LINE_LIMIT) return null;
  return `ARCHITECTURE \u304C ${String(lineCount)} \u884C\u3042\u308A\u3001\u76EE\u5B89\u306E ${String(ARCHITECTURE_LINE_LIMIT)} \u884C\u3092\u8D85\u3048\u3066\u3044\u307E\u3059\u3002\u524A\u308C\u308B\u5185\u5BB9(writing-discipline.md \u306E\u300C\u524A\u308C\u308B\u5185\u5BB9\u300D)\u3092\u6D17\u3044\u51FA\u3057\u3066\u304F\u3060\u3055\u3044\u3002`;
}
var DOMAINS_HEADING = "\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7";
var DOMAINS_MARKER = "metatron:domains";
var RETIRED_PSEUDO_KEYS = /* @__PURE__ */ new Set(["overview"]);
var UNCLOSED_FENCE_WARNING = "\u9589\u3058\u3066\u3044\u306A\u3044\u30B3\u30FC\u30C9\u30D5\u30A7\u30F3\u30B9\u304C\u3042\u308A\u307E\u3059\u3002\u672A\u9589\u30D5\u30A7\u30F3\u30B9\u4EE5\u964D\u3092 1 \u30BB\u30AF\u30B7\u30E7\u30F3\u3068\u3057\u3066\u6271\u3044\u307E\u3057\u305F\u3002";
function normalizeNewlines(value) {
  return value.replace(/\r\n?/g, "\n");
}
function splitLines(text) {
  if (text === "") return [];
  return text.split(/(?<=\n)/).map((raw) => ({
    raw,
    text: raw.replace(/\n$/, "").replace(/\r$/, "")
  }));
}
function joinRaw(lines, start, end) {
  let out = "";
  for (let i = start; i < end; i++) out += lines[i].raw;
  return out;
}
function detectEol(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}
var FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
var FENCE_CLOSE_RE = /^ {0,3}(`+|~+)[ \t]*$/;
var HEADING_RE = /^ {0,3}## (.*)$/;
var SUBHEADING_RE = /^ {0,3}### (.*)$/;
function splitSubsections(body) {
  const scan2 = scanFences(body);
  const out = [];
  let heading = null;
  let headingLine = null;
  let buf = "";
  const flush = () => {
    if (heading !== null || buf.trim() !== "")
      out.push({ heading, line: headingLine, body: buf });
  };
  scan2.lines.forEach((line, i) => {
    const m = scan2.insideFence[i] ? null : SUBHEADING_RE.exec(line.text);
    if (m === null) {
      buf += line.raw;
      return;
    }
    flush();
    heading = m[1].trim();
    headingLine = line.text;
    buf = "";
  });
  flush();
  return out;
}
function matchFenceOpen(lineText) {
  const m = FENCE_OPEN_RE.exec(lineText);
  if (!m) return null;
  return { char: m[1][0], count: m[1].length, info: m[2] };
}
function isFenceClose(lineText, fence) {
  const m = FENCE_CLOSE_RE.exec(lineText);
  if (!m) return false;
  if (m[1][0] !== fence.char) return false;
  return m[1].length >= fence.count;
}
function scanFences(text) {
  const lines = splitLines(text);
  const insideFence = new Array(lines.length).fill(false);
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text;
    if (fence === null) {
      const open = matchFenceOpen(t);
      if (open !== null) {
        fence = open;
        insideFence[i] = true;
      }
      continue;
    }
    insideFence[i] = true;
    if (isFenceClose(t, fence)) fence = null;
  }
  return { lines, insideFence, unclosed: fence !== null, eol: detectEol(text) };
}
function parseArchitecture(text) {
  const scan2 = scanFences(text);
  const lines = scan2.lines;
  const eol = scan2.eol;
  const starts = [];
  const headings = [];
  for (let i = 0; i < lines.length; i++) {
    if (scan2.insideFence[i]) continue;
    const heading = HEADING_RE.exec(lines[i].text);
    if (heading) {
      starts.push(i);
      headings.push(heading[1].trim());
    }
  }
  const sections = [];
  for (let s = 0; s < starts.length; s++) {
    const startLine = starts[s];
    const endLine = s + 1 < starts.length ? starts[s + 1] : lines.length;
    let contentEndLine = endLine;
    while (contentEndLine > startLine + 1 && lines[contentEndLine - 1].text.trim() === "") {
      contentEndLine--;
    }
    const body = joinRaw(lines, startLine + 1, endLine);
    sections.push({
      heading: headings[s],
      headingLine: lines[startLine].text,
      startLine,
      contentEndLine,
      endLine,
      body,
      raw: lines[startLine].raw + body
    });
  }
  const preambleEnd = starts.length > 0 ? starts[0] : lines.length;
  const warnings = [];
  let strayLines = 0;
  for (let i = 0; i < preambleEnd; i++) {
    const t = lines[i].text;
    if (t.trim() === "") continue;
    if (/^ {0,3}# /.test(t)) continue;
    strayLines++;
  }
  if (strayLines > 0) {
    warnings.push(
      `${ARCHITECTURE_TITLE} \u3068\u6700\u521D\u306E ## \u898B\u51FA\u3057\u306E\u9593\u306B\u672C\u6587\u304C ${strayLines} \u884C\u3042\u308A\u307E\u3059\u3002\u5192\u982D\u306E\u6982\u8981\u306F \`## \u30B7\u30B9\u30C6\u30E0\u6982\u8981\` \u306B\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    );
  }
  const counts = /* @__PURE__ */ new Map();
  for (const h of headings) counts.set(h, (counts.get(h) ?? 0) + 1);
  for (const [h, n] of counts) {
    if (n > 1) {
      warnings.push(
        `## ${h} \u304C ${n} \u500B\u3042\u308A\u307E\u3059\u3002\u6700\u521D\u306E\u3082\u306E\u3060\u3051\u3092\u5BFE\u8C61\u306B\u3057\u307E\u3059\u3002`
      );
    }
  }
  return {
    text,
    eol,
    preamble: joinRaw(lines, 0, preambleEnd),
    sections,
    error: scan2.unclosed ? "unclosed_fence" : null,
    warnings
  };
}
function parseArchitectureForRead(text) {
  const doc = parseArchitecture(text);
  if (doc.error === null) return doc;
  return { ...doc, warnings: [...doc.warnings, UNCLOSED_FENCE_WARNING] };
}
function parseArchitectureForWrite(text) {
  const doc = parseArchitecture(text);
  if (doc.error !== null) {
    return {
      ok: false,
      error: doc.error,
      message: "\u9589\u3058\u3066\u3044\u306A\u3044\u30B3\u30FC\u30C9\u30D5\u30A7\u30F3\u30B9\u304C\u3042\u308B\u305F\u3081\u3001\u30BB\u30AF\u30B7\u30E7\u30F3\u306E\u5DEE\u3057\u66FF\u3048\u3092\u884C\u3044\u307E\u305B\u3093\u3002\u30D5\u30A7\u30F3\u30B9\u3092\u9589\u3058\u3066\u304B\u3089\u518D\u5B9F\u884C\u3057\u3066\u304F\u3060\u3055\u3044\u3002",
      warnings: doc.warnings
    };
  }
  return { ok: true, doc, warnings: doc.warnings };
}
function findSection(doc, heading) {
  return doc.sections.find((s) => s.heading === heading);
}
function isArchitectureHeading(value) {
  return ARCHITECTURE_HEADINGS.includes(value);
}
function canonicalIndex(heading) {
  return ARCHITECTURE_HEADINGS.indexOf(heading);
}
function validateHeadingKey(heading, options = {}) {
  if (typeof heading !== "string" || heading.trim() === "") {
    return {
      ok: false,
      error: "unknown_heading",
      message: `heading \u304C\u7A7A\u3067\u3059\u3002\u6307\u5B9A\u3067\u304D\u308B\u306E\u306F ${ARCHITECTURE_HEADINGS.join(" / ")} \u306E\u3044\u305A\u308C\u304B\u3067\u3059\u3002`
    };
  }
  const value = heading.trim();
  if (RETIRED_PSEUDO_KEYS.has(value.toLowerCase())) {
    return {
      ok: false,
      error: "retired_overview_key",
      message: "`overview` \u7591\u4F3C\u30AD\u30FC\u306F\u5EC3\u6B62\u3057\u307E\u3057\u305F\u3002\u5192\u982D\u306E\u6982\u8981\u306F `\u30B7\u30B9\u30C6\u30E0\u6982\u8981` \u30BB\u30AF\u30B7\u30E7\u30F3\u306B\u66F8\u3044\u3066\u304F\u3060\u3055\u3044\u3002"
    };
  }
  if (options.allowUnlisted === true) return { ok: true, heading: value };
  if (!isArchitectureHeading(value)) {
    const destination = Object.hasOwn(LEGACY_HEADINGS, value) ? LEGACY_HEADINGS[value] : void 0;
    const legacyHint = destination === void 0 ? "" : ` \u300C${value}\u300D\u306F\u5EC3\u6B62\u3057\u305F\u65E7\u898B\u51FA\u3057\u3067\u3059\u3002\u672C\u6587\u306E\u79FB\u3057\u5148\u306F ${destination} \u3067\u3059\u3002/metatron:update \u306E\u65E7\u69CB\u6210\u306E\u79FB\u884C\u3067\u65B0\u3057\u3044\u898B\u51FA\u3057\u3078\u79FB\u3057\u3066\u304B\u3089\u3001{ "heading": "${value}", "remove": true } \u3067\u65E7\u898B\u51FA\u3057\u3092\u524A\u9664\u3057\u3066\u304F\u3060\u3055\u3044\u3002`;
    return {
      ok: false,
      error: "unknown_heading",
      message: `\u672A\u77E5\u306E\u898B\u51FA\u3057\u300C${value}\u300D\u3067\u3059\u3002\u6307\u5B9A\u3067\u304D\u308B\u306E\u306F ${ARCHITECTURE_HEADINGS.join(" / ")} \u306E\u3044\u305A\u308C\u304B\u3067\u3059\u3002${legacyHint}`
    };
  }
  return { ok: true, heading: value };
}
function isMarkerInfo(info, marker) {
  const tokens = info.trim().split(/[ \t]+/).filter(Boolean);
  return tokens.length === 2 && tokens[0] === "json" && tokens[1] === marker;
}
function findDomainsBlock(text) {
  return findMarkedBlock(text, DOMAINS_MARKER);
}
function findMarkedBlock(text, marker) {
  const lines = splitLines(text);
  const blocks = [];
  const warnings = [];
  let fence = null;
  let openIndex = -1;
  let isTarget = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text;
    if (fence) {
      if (isFenceClose(t, fence)) {
        if (isTarget) {
          blocks.push({
            fenceLine: openIndex,
            content: joinRaw(lines, openIndex + 1, i),
            closed: true
          });
        }
        fence = null;
        isTarget = false;
      }
      continue;
    }
    const open = matchFenceOpen(t);
    if (open) {
      fence = open;
      openIndex = i;
      isTarget = isMarkerInfo(open.info, marker);
    }
  }
  if (fence && isTarget) {
    blocks.push({
      fenceLine: openIndex,
      content: joinRaw(lines, openIndex + 1, lines.length),
      closed: false
    });
  }
  if (blocks.length > 1) {
    warnings.push(
      `\`${marker}\` \u30D6\u30ED\u30C3\u30AF\u304C ${blocks.length} \u500B\u3042\u308A\u307E\u3059\u3002\u6700\u521D\u306E\u3082\u306E\u3060\u3051\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002`
    );
  }
  if (blocks.length > 0 && !blocks[0].closed) {
    warnings.push(
      `\`${marker}\` \u30D6\u30ED\u30C3\u30AF\u304C\u9589\u3058\u3066\u3044\u307E\u305B\u3093\u3002\u30D5\u30A1\u30A4\u30EB\u7D42\u7AEF\u307E\u3067\u3092\u5185\u5BB9\u3068\u3057\u3066\u6271\u3044\u307E\u3057\u305F\u3002`
    );
  } else if (fence !== null) {
    warnings.push(
      `\`${marker}\` \u306E\u8D70\u67FB\u4E2D\u306B\u9589\u3058\u3066\u3044\u306A\u3044\u30B3\u30FC\u30C9\u30D5\u30A7\u30F3\u30B9\u3092\u691C\u51FA\u3057\u307E\u3057\u305F\u3002\u30DE\u30FC\u30AB\u30FC\u304C\u30D5\u30A7\u30F3\u30B9\u5185\u306B\u53D6\u308A\u8FBC\u307E\u308C\u3066\u3044\u306A\u3044\u304B\u78BA\u8A8D\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    );
  }
  return { block: blocks[0] ?? null, warnings };
}
function validateDomainsValue(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      reason: "not_an_object",
      message: `\`${DOMAINS_MARKER}\` \u306E\u30C8\u30C3\u30D7\u30EC\u30D9\u30EB\u306F\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u3042\u308B\u5FC5\u8981\u304C\u3042\u308A\u307E\u3059(\u914D\u5217\u30FBnull \u306F\u4E0D\u53EF)\u3002`
    };
  }
  const entries = Object.entries(value);
  if (entries.length === 0) {
    return {
      ok: false,
      reason: "no_domains",
      message: `\`${DOMAINS_MARKER}\` \u306B\u30C9\u30E1\u30A4\u30F3\u304C 1 \u500B\u3082\u3042\u308A\u307E\u305B\u3093\u3002\u5206\u5272\u304C\u99B4\u67D3\u307E\u306A\u3044\u5834\u5408\u306F {"generic": ["**"]} \u306B\u7E2E\u9000\u3055\u305B\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  for (const [key, globs] of entries) {
    if (!Array.isArray(globs) || globs.length === 0) {
      return {
        ok: false,
        reason: "invalid_globs",
        message: `\u30C9\u30E1\u30A4\u30F3\u300C${key}\u300D\u306E\u5024\u304C 1 \u8981\u7D20\u4EE5\u4E0A\u306E\u914D\u5217\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002`
      };
    }
    if (globs.some((g) => typeof g !== "string")) {
      return {
        ok: false,
        reason: "invalid_globs",
        message: `\u30C9\u30E1\u30A4\u30F3\u300C${key}\u300D\u306E\u5024\u306B\u6587\u5B57\u5217\u3067\u306A\u3044\u8981\u7D20\u304C\u3042\u308A\u307E\u3059\u3002`
      };
    }
  }
  return { ok: true, domains: value };
}
function parseDomainsContent(content) {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return {
      ok: false,
      reason: "invalid_json",
      message: `\`${DOMAINS_MARKER}\` \u30D6\u30ED\u30C3\u30AF\u304C\u6709\u52B9\u306A JSON \u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002`
    };
  }
  return validateDomainsValue(parsed);
}
function extractDomains(text) {
  const { block, warnings } = findDomainsBlock(text);
  if (!block) {
    return {
      ok: false,
      domains: null,
      reason: "block_not_found",
      message: `\`${DOMAINS_MARKER}\` \u30D6\u30ED\u30C3\u30AF\u304C\u898B\u3064\u304B\u308A\u307E\u305B\u3093\u3002`,
      warnings
    };
  }
  const result = parseDomainsContent(block.content);
  if (!result.ok) {
    return {
      ok: false,
      domains: null,
      reason: result.reason,
      message: result.message,
      warnings
    };
  }
  return {
    ok: true,
    domains: result.domains,
    reason: null,
    message: null,
    warnings
  };
}
function normalizeBody(body, eol) {
  const unified = body.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const trimmed = unified.replace(/^\n+/, "").replace(/[ \t\n]+$/, "");
  if (trimmed === "") return "";
  return trimmed.split("\n").join(eol);
}
function buildSectionText(heading, body, eol, trailingBlank) {
  const normalized = normalizeBody(body, eol);
  if (normalized === "") {
    return trailingBlank ? `## ${heading}${eol}${eol}` : `## ${heading}${eol}`;
  }
  const head = `## ${heading}${eol}${eol}`;
  return `${head}${normalized}${eol}${trailingBlank ? eol : ""}`;
}
function insertionAnchor(doc, heading) {
  const target = canonicalIndex(heading);
  if (target < 0) return null;
  for (const section of doc.sections) {
    const idx = canonicalIndex(section.heading);
    if (idx >= 0 && idx > target) return section.startLine;
  }
  return null;
}
function createArchitecture(changes, eol) {
  const ordered = [...changes].sort(
    (a, b) => canonicalIndex(a.heading) - canonicalIndex(b.heading)
  );
  let out = `${ARCHITECTURE_TITLE}${eol}${eol}`;
  for (const change of ordered) {
    out += buildSectionText(change.heading, change.body ?? "", eol, true);
  }
  return out.replace(/(\r?\n)+$/, eol);
}
function applySectionChanges(current, changes) {
  const warnings = [];
  const text = current ?? "";
  const eol = detectEol(text);
  if (text.trim() === "") {
    const created = createArchitecture(
      changes.filter((c) => c.remove !== true),
      eol
    );
    return rejectBrokenResult(text, created, warnings) ?? {
      ok: true,
      text: created,
      created: true,
      applied: changes.filter((c) => c.remove !== true).map((c) => ({ heading: c.heading, mode: "added" })),
      warnings
    };
  }
  const parsed = parseArchitectureForWrite(text);
  if (!parsed.ok) {
    return {
      ok: false,
      error: parsed.error,
      message: parsed.message,
      warnings: [...warnings, ...parsed.warnings]
    };
  }
  const doc = parsed.doc;
  warnings.push(...doc.warnings);
  const lines = splitLines(text);
  const chunks = lines.map((l) => l.raw);
  const ops = [];
  const applied = [];
  const removedRanges = changes.filter((c) => c.remove === true).map((c) => findSection(doc, c.heading)).filter((s) => s !== void 0);
  const isRemovedLine = (index) => removedRanges.some((s) => index >= s.startLine && index < s.endLine);
  const appended = [];
  for (const change of changes) {
    const order = canonicalIndex(change.heading);
    const section = findSection(doc, change.heading);
    if (change.remove === true) {
      if (!section) continue;
      ops.push({
        start: section.startLine,
        end: section.endLine,
        text: "",
        order,
        touchesEnd: section.endLine === lines.length
      });
      applied.push({ heading: change.heading, mode: "removed" });
      continue;
    }
    if (section) {
      const body = normalizeBody(change.body ?? "", eol);
      ops.push({
        start: section.startLine + 1,
        end: section.contentEndLine,
        text: body === "" ? "" : `${eol}${body}${eol}`,
        order,
        touchesEnd: section.endLine === lines.length
      });
      applied.push({ heading: change.heading, mode: "replaced" });
      continue;
    }
    const anchor = insertionAnchor(doc, change.heading);
    if (anchor !== null) {
      ops.push({
        start: anchor,
        end: anchor,
        text: buildSectionText(change.heading, change.body ?? "", eol, true),
        order
      });
    } else {
      appended.push(change);
    }
    applied.push({ heading: change.heading, mode: "added" });
  }
  if (appended.length > 0) {
    let lastIndex = lines.length - 1;
    while (lastIndex >= 0 && isRemovedLine(lastIndex)) lastIndex--;
    const last = lastIndex >= 0 ? lines[lastIndex] : void 0;
    let prefix = "";
    if (last !== void 0) {
      if (!last.raw.endsWith("\n")) prefix += eol;
      if (last.text.trim() !== "") prefix += eol;
    }
    const body = [...appended].sort((a, b) => canonicalIndex(a.heading) - canonicalIndex(b.heading)).map((c) => buildSectionText(c.heading, c.body ?? "", eol, true)).join("");
    ops.push({
      start: lines.length,
      end: lines.length,
      text: prefix + body,
      order: Number.MAX_SAFE_INTEGER,
      touchesEnd: true
    });
  }
  ops.sort((a, b) => b.start - a.start || b.order - a.order);
  for (const op of ops) chunks.splice(op.start, op.end - op.start, op.text);
  let next = chunks.join("");
  if (ops.some((op) => op.touchesEnd === true)) {
    const endEol = /\r\n$/.test(text) ? "\r\n" : /\n$/.test(text) ? "\n" : eol;
    next = next.replace(/(?:[ \t]*\r?\n)+$/, endEol);
  }
  return rejectBrokenResult(text, next, warnings) ?? {
    ok: true,
    text: next,
    created: false,
    applied,
    warnings
  };
}
function rejectBrokenResult(before, text, warnings) {
  if (parseArchitecture(text).error === "unclosed_fence") {
    return {
      ok: false,
      error: "unclosed_fence",
      message: "\u5DEE\u3057\u66FF\u3048\u305F\u5F8C\u306E\u6587\u66F8\u306B\u9589\u3058\u3066\u3044\u306A\u3044\u30B3\u30FC\u30C9\u30D5\u30A7\u30F3\u30B9\u304C\u3042\u308A\u307E\u3059\u3002body \u306E\u30D5\u30A7\u30F3\u30B9\u3092\u9589\u3058\u3066\u304F\u3060\u3055\u3044\u3002",
      warnings
    };
  }
  const isBroken = (result) => !result.ok && result.reason !== "block_not_found";
  const domains = extractDomains(text);
  if (isBroken(domains) && !isBroken(extractDomains(before))) {
    return {
      ok: false,
      error: "invalid_domains",
      message: `\u5DEE\u3057\u66FF\u3048\u305F\u5F8C\u306E\u6587\u66F8\u306E \`${DOMAINS_MARKER}\` \u30D6\u30ED\u30C3\u30AF\u3092\u8AAD\u3081\u307E\u305B\u3093: ${domains.message}`,
      warnings
    };
  }
  const checksError = (doc) => {
    const { block } = findMarkedBlock(doc, CHECKS_MARKER);
    if (block === null) return null;
    const parsed = parseChecksContent(block.content);
    return parsed.ok ? null : parsed.message;
  };
  const afterChecks = checksError(text);
  if (afterChecks !== null && checksError(before) === null) {
    return {
      ok: false,
      error: "invalid_checks",
      message: `\u5DEE\u3057\u66FF\u3048\u305F\u5F8C\u306E\u6587\u66F8\u306E \`${CHECKS_MARKER}\` \u30D6\u30ED\u30C3\u30AF\u3092\u8AAD\u3081\u307E\u305B\u3093: ${afterChecks}`,
      warnings
    };
  }
  return null;
}
function prepareArchitectureUpdate(current, changes) {
  const warnings = [];
  if (!Array.isArray(changes) || changes.length === 0) {
    return {
      ok: false,
      error: "empty_changes",
      message: "sections \u304C\u7A7A\u3067\u3059\u3002\u5DEE\u3057\u66FF\u3048\u308B\u898B\u51FA\u3057\u3092 1 \u3064\u4EE5\u4E0A\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044\u3002",
      warnings
    };
  }
  const normalizedChanges = [];
  const seen = /* @__PURE__ */ new Set();
  for (const change of changes) {
    const remove = change?.remove;
    if (remove !== void 0 && remove !== true) {
      return {
        ok: false,
        error: "invalid_input",
        message: "remove \u306F true \u306E\u3068\u304D\u3060\u3051\u6307\u5B9A\u3067\u304D\u307E\u3059\u3002false \u3084 true \u4EE5\u5916\u306E\u5024\u306F\u53D7\u3051\u4ED8\u3051\u307E\u305B\u3093\u3002",
        warnings
      };
    }
    const isRemove = remove === true;
    const validated = validateHeadingKey(change?.heading, {
      allowUnlisted: isRemove
    });
    if (!validated.ok) {
      return {
        ok: false,
        error: validated.error,
        message: validated.message,
        warnings
      };
    }
    if (seen.has(validated.heading)) {
      return {
        ok: false,
        error: "duplicate_heading",
        message: `\u300C${validated.heading}\u300D\u304C sections \u306B 2 \u56DE\u4EE5\u4E0A\u3042\u308A\u307E\u3059\u30021 \u56DE\u306B\u307E\u3068\u3081\u3066\u304F\u3060\u3055\u3044\u3002`,
        warnings
      };
    }
    seen.add(validated.heading);
    if (isRemove) {
      if (change?.body !== void 0) {
        return {
          ok: false,
          error: "invalid_input",
          message: `\u300C${validated.heading}\u300D\u306B remove \u3068 body \u3092\u540C\u6642\u306B\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093\u3002\u524A\u9664\u306A\u3089 body \u3092\u66F8\u304B\u306A\u3044\u3067\u304F\u3060\u3055\u3044\u3002`,
          warnings
        };
      }
      normalizedChanges.push({ heading: validated.heading, remove: true });
      continue;
    }
    if (typeof change?.body !== "string") {
      return {
        ok: false,
        error: "invalid_body",
        message: `\u300C${validated.heading}\u300D\u306E body \u304C\u6587\u5B57\u5217\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002`,
        warnings
      };
    }
    const body = normalizeNewlines(change.body);
    if (scanFences(body).unclosed) {
      return {
        ok: false,
        error: "unclosed_fence",
        message: `\u300C${validated.heading}\u300D\u306E body \u306B\u9589\u3058\u3066\u3044\u306A\u3044\u30B3\u30FC\u30C9\u30D5\u30A7\u30F3\u30B9\u304C\u3042\u308A\u307E\u3059\u3002body \u306E\u4E2D\u3067\u30D5\u30A7\u30F3\u30B9\u3092\u9589\u3058\u3066\u304F\u3060\u3055\u3044\u3002`,
        warnings
      };
    }
    const bodyScan = scanFences(body);
    const stray = bodyScan.lines.findIndex(
      (line, i) => !bodyScan.insideFence[i] && HEADING_RE.test(line.text)
    );
    if (stray >= 0) {
      return {
        ok: false,
        error: "invalid_body",
        message: `\u300C${validated.heading}\u300D\u306E body \u306B \`## \` \u306E\u898B\u51FA\u3057(${bodyScan.lines[stray].text.trim()})\u304C\u3042\u308A\u307E\u3059\u3002\u5C0F\u898B\u51FA\u3057\u306F \`### \` \u4EE5\u4E0B\u3067\u66F8\u3044\u3066\u304F\u3060\u3055\u3044\u3002`,
        warnings
      };
    }
    normalizedChanges.push({ heading: validated.heading, body });
  }
  const removals = normalizedChanges.filter((c) => c.remove === true);
  if (removals.length > 0) {
    const parsed = parseArchitectureForWrite(current ?? "");
    if (!parsed.ok) {
      return {
        ok: false,
        error: parsed.error,
        message: parsed.message,
        warnings: [...warnings, ...parsed.warnings]
      };
    }
    for (const removal of removals) {
      if (findSection(parsed.doc, removal.heading) === void 0) {
        return {
          ok: false,
          error: "section_not_found",
          message: `\u300C${removal.heading}\u300D\u306F ARCHITECTURE \u306B\u5B58\u5728\u3057\u307E\u305B\u3093\u3002\u524A\u9664\u3067\u304D\u308B\u306E\u306F\u5B58\u5728\u3059\u308B\u7BC0\u3060\u3051\u3067\u3059\u3002`,
          warnings
        };
      }
    }
  }
  const domainsChange = normalizedChanges.find(
    (c) => c.heading === DOMAINS_HEADING && c.remove !== true
  );
  if (domainsChange) {
    const lookup = findDomainsBlock(domainsChange.body ?? "");
    if (!lookup.block) {
      warnings.push(
        `\`## ${DOMAINS_HEADING}\` \u306B \`${DOMAINS_MARKER}\` \u30D6\u30ED\u30C3\u30AF\u304C\u3042\u308A\u307E\u305B\u3093\u3002\u6A5F\u68B0\u53EF\u8AAD\u306A\u5199\u50CF\u304C\u5931\u308F\u308C\u307E\u3059\u3002`
      );
    } else {
      warnings.push(...lookup.warnings);
      const validated = parseDomainsContent(lookup.block.content);
      if (!validated.ok) {
        return {
          ok: false,
          error: "invalid_domains",
          message: validated.message,
          warnings
        };
      }
    }
  }
  const result = applySectionChanges(current, normalizedChanges);
  return { ...result, warnings: [...warnings, ...result.warnings] };
}
function extractChecks(text) {
  const { block, warnings } = findMarkedBlock(text, CHECKS_MARKER);
  if (block === null) {
    return {
      ok: false,
      reason: "block_not_found",
      message: `\`${CHECKS_MARKER}\` \u30D6\u30ED\u30C3\u30AF\u304C\u898B\u3064\u304B\u308A\u307E\u305B\u3093\u3002`,
      warnings
    };
  }
  return { ...parseChecksContent(block.content), warnings };
}

// src/lib/config.ts
import { spawnSync } from "node:child_process";
import fs3 from "node:fs";
import path3 from "node:path";
var CONFIG_FILENAME = "metatron.config.json";
var SUPPORTED_VERSION = 1;
var ARCHITECTURE_PATH = "ARCHITECTURE.md";
var LEGACY_ARCHITECTURE_PATH = "docs/ARCHITECTURE.md";
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function realpathOrSelf(dir) {
  try {
    return fs3.realpathSync(dir);
  } catch {
    return dir;
  }
}
function hasConfigFile(dir) {
  try {
    return fs3.existsSync(path3.join(dir, CONFIG_FILENAME));
  } catch {
    return false;
  }
}
function existsGit(dir) {
  try {
    return fs3.existsSync(path3.join(dir, ".git"));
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
    return path3.resolve(out);
  } catch {
    return null;
  }
}
function findDocRoot(startDir) {
  const start = realpathOrSelf(path3.resolve(startDir ?? process.cwd()));
  if (hasConfigFile(start)) return start;
  const top = gitToplevel(start);
  let dir = start;
  while (true) {
    if (hasConfigFile(dir)) return dir;
    if (top ? dir === top : existsGit(dir)) break;
    const parent = path3.dirname(dir);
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
  return path3.isAbsolute(value) || /^[A-Za-z]:\//.test(value) || value.startsWith("//");
}
function toPosix2(value) {
  return value.split(path3.sep).join("/");
}
function resolveConfiguredPath(docRoot, raw, label, warnings) {
  if (typeof raw !== "string" || raw.trim() === "") {
    warnings.push(`${label} \u304C\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u3067\u306A\u3044\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`);
    return null;
  }
  const value = normalizeSeparators(raw);
  if (looksAbsolute(value)) {
    warnings.push(
      `${label} \u304C\u7D76\u5BFE\u30D1\u30B9(${raw})\u306E\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002\u30DE\u30B7\u30F3\u56FA\u6709\u306E\u7D76\u5BFE\u30D1\u30B9\u306F\u30EA\u30DD\u30B8\u30C8\u30EA\u306E\u53EF\u642C\u6027\u3092\u5931\u308F\u305B\u308B\u305F\u3081\u53D7\u3051\u4ED8\u3051\u307E\u305B\u3093\u3002`
    );
    return null;
  }
  const absolute = path3.resolve(docRoot, value);
  const relative = path3.relative(docRoot, absolute);
  const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path3.sep}`) || path3.isAbsolute(relative);
  if (escapes) {
    warnings.push(
      `${label} \u304C\u30EB\u30FC\u30C8\u5916(${raw})\u3092\u6307\u3059\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`
    );
    return null;
  }
  return absolute;
}
function resolveFolderArchitectures(docRoot, raw, warnings) {
  if (raw === void 0) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const root = path3.resolve(docRoot, ARCHITECTURE_PATH);
  const result = [];
  items.forEach((item, index) => {
    const label = Array.isArray(raw) ? `paths.architecture[${index}]` : "paths.architecture";
    const absolute = resolveConfiguredPath(docRoot, item, label, warnings);
    if (absolute === null) return;
    if (path3.basename(absolute) !== ARCHITECTURE_PATH) {
      warnings.push(
        `${label} \u306E\u30D5\u30A1\u30A4\u30EB\u540D\u304C ${ARCHITECTURE_PATH} \u3067\u306A\u3044(${String(item)})\u305F\u3081\u3001\u3053\u306E\u8981\u7D20\u3092\u7121\u8996\u3057\u307E\u3059\u3002`
      );
      return;
    }
    if (absolute === root || result.includes(absolute)) return;
    result.push(absolute);
  });
  return result;
}
function renamedFolders(docRoot, raw) {
  if (raw === void 0) return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const result = [];
  for (const item of items) {
    const absolute = resolveConfiguredPath(docRoot, item, "", []);
    if (absolute === null) continue;
    if (path3.basename(absolute) === ARCHITECTURE_PATH) continue;
    if (!result.includes(absolute)) result.push(absolute);
  }
  return result;
}
function isFileSafe(target) {
  try {
    return fs3.statSync(target).isFile();
  } catch {
    return false;
  }
}
function sameFile(a, b) {
  try {
    return fs3.realpathSync(a) === fs3.realpathSync(b);
  } catch {
    return false;
  }
}
function migrationWarning(docRoot, folders, warnings, renamed = []) {
  const root = path3.resolve(docRoot, ARCHITECTURE_PATH);
  const legacy = path3.resolve(docRoot, LEGACY_ARCHITECTURE_PATH);
  const rootExists = isFileSafe(root);
  const parts = [];
  const candidates = [];
  if (isFileSafe(legacy) && !folders.includes(legacy) && ![root, ...folders].some((p) => isFileSafe(p) && sameFile(legacy, p))) {
    candidates.push(legacy);
    parts.push(
      `${LEGACY_ARCHITECTURE_PATH} \u3092 /metatron:update \u3067 ${ARCHITECTURE_PATH} \u3078\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002docs/ \u306E\u30D5\u30A9\u30EB\u30C0\u306E\u6587\u66F8\u3068\u3057\u3066\u6B8B\u3059\u306A\u3089 metatron.config.json \u306E paths.architecture \u306B\u6319\u3052\u307E\u3059\u3002`
    );
  }
  if (!rootExists) {
    const listed = [...folders, ...renamed].filter((p) => isFileSafe(p));
    if (listed.length > 0) {
      candidates.push(...listed);
      const names = listed.map((p) => toPosix2(path3.relative(docRoot, p))).join("\u30FB");
      parts.push(
        `\u6B63\u672C\u306E ${ARCHITECTURE_PATH} \u304C\u3042\u308A\u307E\u305B\u3093\u3002${names} \u306E\u3046\u3061\u6B63\u672C\u306B\u3059\u308B\u3082\u306E\u3092 /metatron:update \u3067 ${ARCHITECTURE_PATH} \u3078\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
      );
    }
  }
  if (parts.length > 0) warnings.push(parts.join(""));
  return candidates.map((p) => toPosix2(path3.relative(docRoot, p)));
}
function resolveExcludeAgentTypes(source, warnings) {
  const injection = source?.injection;
  if (!isPlainObject(injection)) return [];
  const raw = injection.excludeAgentTypes;
  if (raw === void 0) return [];
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string" || v.trim() === "")) {
    warnings.push(
      "injection.excludeAgentTypes \u304C\u7A7A\u3067\u306A\u3044\u6587\u5B57\u5217\u306E\u914D\u5217\u3067\u306A\u3044\u305F\u3081\u3001\u7121\u8996\u3057\u307E\u3059\u3002"
    );
    return [];
  }
  return [...new Set(raw.map((v) => v.trim()))];
}
function buildConfig(docRoot, configPath, configExists, folders, warnings, excludeAgentTypes = [], renamed = []) {
  const root = path3.resolve(docRoot, ARCHITECTURE_PATH);
  const migrationCandidates = migrationWarning(
    docRoot,
    folders,
    warnings,
    renamed
  );
  return {
    docRoot,
    configPath,
    configExists,
    architecturePath: root,
    architectureRelative: ARCHITECTURE_PATH,
    folderArchitecturePaths: folders,
    migrationCandidates,
    excludeAgentTypes,
    protectedPaths: [root, ...folders],
    warnings
  };
}
function defaultsFor(docRoot, warnings) {
  return buildConfig(
    docRoot,
    path3.join(docRoot, CONFIG_FILENAME),
    false,
    [],
    warnings
  );
}
function isSymlink(p) {
  try {
    return fs3.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}
var OutsideConfigError = class extends Error {
};
function readConfigText(configPath, docRoot) {
  const real = realFileInside(configPath, docRoot);
  const buf = real === null ? null : readRealFile(real);
  if (buf === null) throw new OutsideConfigError(configPath);
  return buf.toString("utf8");
}
function loadConfigInner(startDir) {
  const warnings = [];
  const docRoot = findDocRoot(startDir);
  const configPath = path3.join(docRoot, CONFIG_FILENAME);
  let configExists = false;
  let parsed;
  let parseOk = false;
  try {
    const outside = isSymlink(configPath) && !pathInside(configPath, docRoot);
    if (outside || fs3.existsSync(configPath)) {
      configExists = true;
      if (outside) throw new OutsideConfigError(configPath);
      parsed = JSON.parse(readConfigText(configPath, docRoot));
      parseOk = true;
    }
  } catch (error) {
    warnings.push(
      error instanceof OutsideConfigError ? "\u8A2D\u5B9A\u30D5\u30A1\u30A4\u30EB\u306E\u5B9F\u4F53\u304C\u3001\u305D\u306E\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u306B\u3042\u308B\u304B\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306A\u3044\u305F\u3081\u3001\u8AAD\u307E\u305A\u306B\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002" : "\u8A2D\u5B9A\u3092\u8AAD\u3081\u306A\u304B\u3063\u305F\u305F\u3081\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002"
    );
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
  const folders = resolveFolderArchitectures(
    docRoot,
    paths?.architecture,
    warnings
  );
  const excludeAgentTypes = resolveExcludeAgentTypes(source, warnings);
  return buildConfig(
    docRoot,
    configPath,
    configExists,
    folders,
    warnings,
    excludeAgentTypes,
    renamedFolders(docRoot, paths?.architecture)
  );
}
function loadConfig(startDir) {
  try {
    return loadConfigInner(startDir);
  } catch {
    let docRoot;
    try {
      docRoot = path3.resolve(startDir ?? process.cwd());
    } catch {
      docRoot = startDir ?? ".";
    }
    return defaultsFor(docRoot, [
      "\u8A2D\u5B9A\u306E\u89E3\u6C7A\u306B\u5931\u6557\u3057\u305F\u305F\u3081\u65E2\u5B9A\u5024\u3092\u4F7F\u7528\u3057\u307E\u3059\u3002"
    ]);
  }
}

// src/lib/scan.ts
import { spawnSync as spawnSync2 } from "node:child_process";
import fs4 from "node:fs";
import path4 from "node:path";
var ARCHITECTURE_SECTIONS = [
  "\u30B7\u30B9\u30C6\u30E0\u6982\u8981",
  "\u6280\u8853\u30B9\u30BF\u30C3\u30AF",
  "\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210",
  "\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7",
  "\u30B3\u30DE\u30F3\u30C9\u5B9A\u7FA9",
  "\u30C6\u30B9\u30C8\u65B9\u91DD",
  "\u7981\u6B62\u4E8B\u9805",
  "\u5909\u66F4\u6642\u306E\u8FFD\u968F"
];
var LEGACY_SECTIONS = {
  \u30EC\u30A4\u30E4\u30FC\u69CB\u9020: '## \u30EC\u30A4\u30E4\u30FC\u69CB\u9020 \u306F 0.6.4 \u3067\u5EC3\u6B62\u3057\u305F\u65E7\u898B\u51FA\u3057\u3067\u3059\u3002\u30EC\u30A4\u30E4\u30FC\u3068\u8A31\u3055\u308C\u308B\u4F9D\u5B58\u65B9\u5411\u306F ## \u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210 \u3078\u3001\u7981\u6B62\u3059\u308B\u4F9D\u5B58\u65B9\u5411\u306F ## \u7981\u6B62\u4E8B\u9805 \u3078\u79FB\u3057\u3001\u65E7\u898B\u51FA\u3057\u306F stage-architecture \u306E { "heading": "\u30EC\u30A4\u30E4\u30FC\u69CB\u9020", "remove": true } \u3067\u524A\u9664\u3057\u307E\u3059\u3002',
  \u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210\u3068\u8CAC\u52D9: '## \u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210\u3068\u8CAC\u52D9 \u306F 0.6.4 \u3067\u5EC3\u6B62\u3057\u305F\u65E7\u898B\u51FA\u3057\u3067\u3059\u3002\u672C\u6587\u3092 ## \u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210 \u3078\u79FB\u3057\u3001\u65E7\u898B\u51FA\u3057\u306F stage-architecture \u306E { "heading": "\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210\u3068\u8CAC\u52D9", "remove": true } \u3067\u524A\u9664\u3057\u307E\u3059\u3002',
  \u4FDD\u8B77\u30D1\u30B9: '## \u4FDD\u8B77\u30D1\u30B9 \u306F 0.6.4 \u3067\u5EC3\u6B62\u3057\u305F\u65E7\u898B\u51FA\u3057\u3067\u3059\u3002\u89E6\u3089\u306A\u3044\u30D1\u30B9\u306F ## \u7981\u6B62\u4E8B\u9805 \u3078\u3001\u5909\u66F4\u306B\u614E\u91CD\u3092\u8981\u3059\u308B\u30D1\u30B9\u306F ## \u5909\u66F4\u6642\u306E\u8FFD\u968F \u3078\u79FB\u3057\u3001\u65E7\u898B\u51FA\u3057\u306F stage-architecture \u306E { "heading": "\u4FDD\u8B77\u30D1\u30B9", "remove": true } \u3067\u524A\u9664\u3057\u307E\u3059\u3002',
  "ADR \u4E00\u89A7": '## ADR \u4E00\u89A7 \u304C\u6B8B\u3063\u3066\u3044\u307E\u3059\u3002metatron \u306F ADR \u6A5F\u80FD\u3092\u5EC3\u6B62\u3057\u305F\u305F\u3081\u3001\u3053\u306E\u30BB\u30AF\u30B7\u30E7\u30F3\u3092\u7BA1\u7406\u3057\u307E\u305B\u3093\u3002\u672C\u6587\u3092\u6B8B\u3059\u306A\u3089\u5225\u306E\u30D5\u30A1\u30A4\u30EB\u3078\u5199\u3057\u3066\u304B\u3089\u3001stage-architecture \u306E { "heading": "ADR \u4E00\u89A7", "remove": true } \u3067\u524A\u9664\u3067\u304D\u307E\u3059\u3002'
};
var EXCLUDED_DIRECTORY_NAMES = /* @__PURE__ */ new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  "target",
  "vendor",
  "__pycache__",
  ".venv",
  "venv",
  ".tox",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".next",
  ".nuxt",
  ".output",
  ".svelte-kit",
  ".astro",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".vercel",
  ".netlify",
  ".gradle",
  ".idea",
  ".pnpm-store"
]);
var LOCKFILES = [
  { file: "pnpm-lock.yaml", name: "pnpm" },
  { file: "yarn.lock", name: "yarn" },
  { file: "package-lock.json", name: "npm" },
  { file: "npm-shrinkwrap.json", name: "npm" },
  { file: "bun.lockb", name: "bun" },
  { file: "bun.lock", name: "bun" },
  { file: "deno.lock", name: "deno" },
  { file: "uv.lock", name: "uv" },
  { file: "poetry.lock", name: "poetry" },
  { file: "Pipfile.lock", name: "pipenv" },
  { file: "Cargo.lock", name: "cargo" },
  { file: "go.sum", name: "go" },
  { file: "composer.lock", name: "composer" },
  { file: "Gemfile.lock", name: "bundler" }
];
var JS_PACKAGE_MANAGERS = /* @__PURE__ */ new Set([
  "pnpm",
  "npm",
  "yarn",
  "bun"
]);
var TEST_DIRECTORY_NAMES = /* @__PURE__ */ new Set([
  "__tests__",
  "__test__",
  "tests",
  "test",
  "spec",
  "e2e"
]);
var TEST_CONFIG_PREFIXES = [
  { prefix: "vitest.config.", framework: "vitest" },
  { prefix: "vitest.workspace.", framework: "vitest" },
  { prefix: "jest.config.", framework: "jest" },
  { prefix: "playwright.config.", framework: "playwright" },
  { prefix: "cypress.config.", framework: "cypress" },
  { prefix: "karma.conf.", framework: "karma" },
  { prefix: ".mocharc.", framework: "mocha" }
];
var TEST_CONFIG_FILES = [
  { file: "cypress.json", framework: "cypress" },
  { file: "pytest.ini", framework: "pytest" },
  { file: "conftest.py", framework: "pytest" },
  { file: "tox.ini", framework: "tox" },
  { file: "phpunit.xml", framework: "phpunit" }
];
var TEST_DEPENDENCY_NAMES = /* @__PURE__ */ new Set([
  "vitest",
  "jest",
  "mocha",
  "ava",
  "tap",
  "uvu",
  "karma",
  "jasmine",
  "cypress",
  "playwright",
  "@playwright/test",
  "@jest/globals",
  "testing-library",
  "@testing-library/react",
  "node-tap"
]);
var DEFAULT_SCAN_LIMITS = {
  maxDepth: 3,
  maxEntries: 2e4,
  maxFiles: 2e3,
  maxTreeEntries: 2e3,
  maxTestFiles: 200,
  maxDomainSamples: 12,
  maxDocuments: 50,
  maxHeadingsPerDocument: 200
};
function isPlainObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
function readTextFile(file, boundary) {
  const real = realFileInside(file, boundary);
  if (real === null) return null;
  try {
    return readRealFile(real)?.toString("utf8") ?? null;
  } catch {
    return null;
  }
}
function fileExists(file, boundary) {
  if (!pathInside(file, boundary)) return false;
  try {
    return fs4.statSync(file).isFile();
  } catch {
    return false;
  }
}
function readJsonFile(file, root) {
  const text = readTextFile(file, root);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function readJsoncFile(file, root) {
  const text = readTextFile(file, root);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    let stripped = "";
    let inString = false;
    let escaped = false;
    let i = 0;
    while (i < text.length) {
      const c = text[i] ?? "";
      if (inString) {
        stripped += c;
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') inString = false;
        i += 1;
        continue;
      }
      if (c === '"') {
        inString = true;
        stripped += c;
        i += 1;
        continue;
      }
      if (c === "/" && text[i + 1] === "/") {
        while (i < text.length && text[i] !== "\n") i += 1;
        continue;
      }
      if (c === "/" && text[i + 1] === "*") {
        i += 2;
        while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
          i += 1;
        }
        i += 2;
        continue;
      }
      stripped += c;
      i += 1;
    }
    stripped = stripped.replace(/,(\s*[}\]])/g, "$1");
    try {
      return JSON.parse(stripped);
    } catch {
      return null;
    }
  }
}
function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
        if (glob[i + 1] === "/") i++;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += (c ?? "").replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}
function extractHeadings(text, maxHeadings) {
  const headings = [];
  let truncated = false;
  let fenceChar = null;
  let fenceLength = 0;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const indent = /^ {0,3}/.exec(line)?.[0].length ?? 0;
    if (/^ {4,}/.test(line)) {
      continue;
    }
    const rest = line.slice(indent);
    if (fenceChar !== null) {
      const close = new RegExp(`^(\\${fenceChar}{${fenceLength},})[ \\t]*$`);
      if (close.test(rest)) {
        fenceChar = null;
        fenceLength = 0;
      }
      continue;
    }
    const open = /^(`{3,}|~{3,})/.exec(rest);
    if (open) {
      const marker = open[1] ?? "";
      fenceChar = marker[0] ?? null;
      fenceLength = marker.length;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(rest);
    if (heading) {
      if (headings.length >= maxHeadings) {
        truncated = true;
        break;
      }
      headings.push({
        level: (heading[1] ?? "").length,
        text: (heading[2] ?? "").trim()
      });
    }
  }
  return { headings, truncated };
}
function stripFencedBlocks(text) {
  const kept = [];
  let fenceChar = null;
  let fenceLength = 0;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const rest = /^ {4,}/.test(line) ? line : line.replace(/^ {0,3}/, "");
    if (fenceChar !== null) {
      const close = new RegExp(`^(\\${fenceChar}{${fenceLength},})[ \\t]*$`);
      if (close.test(rest)) {
        fenceChar = null;
        fenceLength = 0;
      }
      continue;
    }
    const open = /^(`{3,}|~{3,})/.exec(rest);
    if (open) {
      const marker = open[1] ?? "";
      fenceChar = marker[0] ?? null;
      fenceLength = marker.length;
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
}
function extractInlineCode(text) {
  const out = [];
  const body = stripFencedBlocks(text);
  const re = /`([^`\n]+)`/g;
  let m = re.exec(body);
  while (m !== null) {
    const token = (m[1] ?? "").trim();
    if (token !== "") out.push(token);
    m = re.exec(body);
  }
  return out;
}
var GIT_REPOSITORY_ENV_KEYS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE"
];
function gitIgnoredPaths(root) {
  const env = { ...process.env };
  for (const key of GIT_REPOSITORY_ENV_KEYS) delete env[key];
  try {
    const res = spawnSync2(
      "git",
      [
        "ls-files",
        "-z",
        "--others",
        "--ignored",
        "--exclude-standard",
        "--directory"
      ],
      {
        cwd: root,
        env,
        encoding: "utf8",
        timeout: 1e4,
        // 既定の 1MB では ignore 済みのファイルが多いと ENOBUFS で失敗する。
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true
      }
    );
    if (res.status !== 0 || typeof res.stdout !== "string") return null;
    return new Set(res.stdout.split("\0").filter((p) => p !== ""));
  } catch {
    return null;
  }
}
function isIgnored(ignored, rel, isDirectory) {
  return ignored.has(isDirectory ? `${rel}/` : rel);
}
function rootFile(root, ignored, rel) {
  return ignored.has(rel) ? null : path4.join(root, rel);
}
function readRootText(root, ignored, rel, boundary) {
  const file = rootFile(root, ignored, rel);
  return file === null ? null : readTextFile(file, boundary);
}
function recordFile(state, rel) {
  state.fileCount += 1;
  if (state.files.length < state.limits.maxFiles) state.files.push(rel);
  else state.truncation.files = true;
  const segments = rel.split("/");
  for (let depth = 1; depth <= 2 && depth < segments.length; depth++) {
    const prefix = segments.slice(0, depth).join("/");
    state.dirFileCounts.set(prefix, (state.dirFileCounts.get(prefix) ?? 0) + 1);
    const samples = state.dirSamples.get(prefix);
    if (samples === void 0) state.dirSamples.set(prefix, [rel]);
    else if (samples.length < state.limits.maxDomainSamples) samples.push(rel);
  }
  if (isTestFilePath(rel)) {
    if (state.testFiles.length < state.limits.maxTestFiles) {
      state.testFiles.push(rel);
    } else {
      state.truncation.testFiles = true;
    }
  }
}
function pushTree(state, rel, depth, type) {
  if (depth > state.limits.maxDepth) return;
  if (state.tree.length >= state.limits.maxTreeEntries) {
    state.truncation.tree = true;
    return;
  }
  state.tree.push({ path: rel, depth, type });
}
function walkDirectory(state, dir, rel, depth) {
  if (state.truncation.walk) return;
  let dirents;
  try {
    dirents = fs4.readdirSync(dir, { withFileTypes: true });
  } catch {
    state.unreadable.push(rel === "" ? "." : rel);
    return;
  }
  dirents.sort((a, b) => compareStrings(a.name, b.name));
  for (const dirent of dirents) {
    if (state.visited >= state.limits.maxEntries) {
      state.truncation.walk = true;
      return;
    }
    state.visited += 1;
    const childRel = rel === "" ? dirent.name : `${rel}/${dirent.name}`;
    if (isIgnored(state.ignored, childRel, dirent.isDirectory())) continue;
    if (dirent.isDirectory()) {
      if (EXCLUDED_DIRECTORY_NAMES.has(dirent.name)) continue;
      if (depth + 1 <= 2) state.dirs.add(childRel);
      pushTree(state, childRel, depth + 1, "directory");
      walkDirectory(state, path4.join(dir, dirent.name), childRel, depth + 1);
    } else if (dirent.isFile()) {
      recordFile(state, childRel);
      pushTree(state, childRel, depth + 1, "file");
    } else if (dirent.isSymbolicLink()) {
      state.symlinks.push(childRel);
    }
  }
}
function isTestFilePath(rel) {
  return testFilePattern(rel) !== null;
}
function testFilePattern(rel) {
  const segments = rel.split("/");
  const base = segments[segments.length - 1] ?? "";
  const dotted = /^.+\.(test|spec)\.([A-Za-z0-9]+)$/.exec(base);
  if (dotted) return `*.${dotted[1]}.${dotted[2]}`;
  const pyPrefix = /^test_.+\.py$/.exec(base);
  if (pyPrefix) return "test_*.py";
  const underscore = /^.+_test\.([A-Za-z0-9]+)$/.exec(base);
  if (underscore) return `*_test.${underscore[1]}`;
  const suffixTest = /^.+Test\.(java|kt|kts|cs|scala)$/.exec(base);
  if (suffixTest) return `*Test.${suffixTest[1]}`;
  for (let i = 0; i < segments.length - 1; i++) {
    const dir = segments[i] ?? "";
    if (TEST_DIRECTORY_NAMES.has(dir)) {
      const ext = /\.([A-Za-z0-9]+)$/.exec(base)?.[1];
      return ext === void 0 ? `${dir}/*` : `${dir}/*.${ext}`;
    }
  }
  return null;
}
function scanPackageManager(root, ignored, packageJson, warnings, boundary) {
  const lockfiles = [];
  let name = null;
  for (const entry of LOCKFILES) {
    const file = rootFile(root, ignored, entry.file);
    if (file === null || !fileExists(file, boundary)) continue;
    lockfiles.push(entry.file);
    if (name === null) name = entry.name;
  }
  if (lockfiles.length > 1) {
    warnings.push(
      `lockfile \u304C\u8907\u6570\u3042\u308A\u307E\u3059(${lockfiles.join(", ")})\u3002\u512A\u5148\u9806\u4F4D\u306E\u5148\u982D ${String(name)} \u3092\u63A1\u7528\u3057\u307E\u3057\u305F\u3002`
    );
  }
  const field = packageJson?.packageManager;
  return {
    name,
    lockfiles,
    packageManagerField: typeof field === "string" ? field : null
  };
}
function tomlValue(text, key) {
  const re = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']*)["']\\s*$`, "m");
  return re.exec(text)?.[1];
}
function scanLanguages(root, ignored, packageJson, boundary) {
  const out = [];
  if (packageJson !== null) {
    const details = {};
    const engines = packageJson.engines;
    if (isPlainObject2(engines)) {
      for (const [k, v] of Object.entries(engines)) {
        if (typeof v === "string") details[`engines.${k}`] = v;
      }
    }
    if (typeof packageJson.type === "string") details.type = packageJson.type;
    out.push({ name: "Node.js", source: "package.json", details });
  }
  const tsconfigPath = rootFile(root, ignored, "tsconfig.json");
  if (tsconfigPath !== null && fileExists(tsconfigPath, boundary) && realFileInside(tsconfigPath, boundary) !== null) {
    const details = {};
    const parsed = readJsoncFile(tsconfigPath, boundary);
    if (isPlainObject2(parsed)) {
      const options = parsed.compilerOptions;
      if (isPlainObject2(options)) {
        for (const key of ["target", "module", "moduleResolution", "strict"]) {
          const value = options[key];
          if (typeof value === "string" || typeof value === "boolean") {
            details[key] = String(value);
          }
        }
      }
    }
    out.push({ name: "TypeScript", source: "tsconfig.json", details });
  }
  const pyproject = readRootText(root, ignored, "pyproject.toml", boundary);
  if (pyproject !== null) {
    const details = {};
    const requires = tomlValue(pyproject, "requires-python");
    if (requires !== void 0) details["requires-python"] = requires;
    const name = tomlValue(pyproject, "name");
    if (name !== void 0) details.name = name;
    out.push({ name: "Python", source: "pyproject.toml", details });
  }
  const goMod = readRootText(root, ignored, "go.mod", boundary);
  if (goMod !== null) {
    const details = {};
    const moduleName = /^module\s+(\S+)\s*$/m.exec(goMod)?.[1];
    if (moduleName !== void 0) details.module = moduleName;
    const goVersion = /^go\s+(\S+)\s*$/m.exec(goMod)?.[1];
    if (goVersion !== void 0) details.go = goVersion;
    out.push({ name: "Go", source: "go.mod", details });
  }
  const cargo = readRootText(root, ignored, "Cargo.toml", boundary);
  if (cargo !== null) {
    const details = {};
    const edition = tomlValue(cargo, "edition");
    if (edition !== void 0) details.edition = edition;
    const rustVersion = tomlValue(cargo, "rust-version");
    if (rustVersion !== void 0) details["rust-version"] = rustVersion;
    const name = tomlValue(cargo, "name");
    if (name !== void 0) details.name = name;
    out.push({ name: "Rust", source: "Cargo.toml", details });
  }
  return out;
}
function toDependencyEntries(raw) {
  if (!isPlainObject2(raw)) return [];
  const out = [];
  for (const [name, version] of Object.entries(raw)) {
    out.push({ name, version: typeof version === "string" ? version : "" });
  }
  out.sort((a, b) => compareStrings(a.name, b.name));
  return out;
}
function classifyScript(name) {
  const key = name.toLowerCase().replace(/[-_:./\s]/g, "");
  if (key.includes("e2e") || key.includes("playwright") || key.includes("cypress")) {
    return "e2e";
  }
  if (key.includes("typecheck") || key.includes("tsc")) return "typecheck";
  if (key.includes("test") || key.includes("spec") || key.includes("vitest") || key.includes("jest")) {
    return "test";
  }
  if (key.includes("lint") || key.includes("biome") || key.includes("eslint")) {
    return "lint";
  }
  if (key.includes("build") || key.includes("compile") || key.includes("bundle")) {
    return "build";
  }
  return null;
}
function scanScripts(packageJson, packageManager) {
  const raw = packageJson?.scripts;
  if (!isPlainObject2(raw)) return { scripts: [], commands: [] };
  const scripts = [];
  for (const [name, command] of Object.entries(raw)) {
    if (typeof command !== "string") continue;
    scripts.push({ name, command });
  }
  scripts.sort((a, b) => compareStrings(a.name, b.name));
  const usable = packageManager !== null && JS_PACKAGE_MANAGERS.has(packageManager) ? packageManager : null;
  const commands = [];
  for (const script of scripts) {
    const kind = classifyScript(script.name);
    if (kind === null) continue;
    commands.push({
      kind,
      script: script.name,
      command: script.command,
      invocation: usable === null ? null : `${usable} run ${script.name}`
    });
  }
  return { scripts, commands };
}
function scanTestFrameworks(root, state, dependencies, boundary) {
  const configs = [];
  const seenConfigs = /* @__PURE__ */ new Set();
  for (const entry of state.tree) {
    if (entry.type !== "file") continue;
    if (entry.depth > 2) continue;
    const base = entry.path.split("/").pop() ?? "";
    let framework = null;
    for (const candidate of TEST_CONFIG_FILES) {
      if (base === candidate.file) framework = candidate.framework;
    }
    if (framework === null) {
      for (const candidate of TEST_CONFIG_PREFIXES) {
        if (base.startsWith(candidate.prefix)) framework = candidate.framework;
      }
    }
    if (framework === null) continue;
    const key = `${framework}\0${entry.path}`;
    if (seenConfigs.has(key)) continue;
    seenConfigs.add(key);
    configs.push({ framework, path: entry.path });
  }
  const pyproject = readRootText(
    root,
    state.ignored,
    "pyproject.toml",
    boundary
  );
  if (pyproject !== null && /^\s*\[tool\.pytest/m.test(pyproject)) {
    configs.push({ framework: "pytest", path: "pyproject.toml" });
  }
  configs.sort(
    (a, b) => compareStrings(a.framework, b.framework) || compareStrings(a.path, b.path)
  );
  const fromDependencies = [];
  for (const dep of [
    ...dependencies.dependencies,
    ...dependencies.devDependencies
  ]) {
    if (TEST_DEPENDENCY_NAMES.has(dep.name)) fromDependencies.push(dep.name);
  }
  fromDependencies.sort(compareStrings);
  const patternMap = /* @__PURE__ */ new Map();
  const directories = /* @__PURE__ */ new Set();
  for (const file of state.testFiles) {
    const pattern = testFilePattern(file);
    if (pattern === null) continue;
    const current = patternMap.get(pattern);
    if (current === void 0) {
      patternMap.set(pattern, { count: 1, examples: [file] });
    } else {
      current.count += 1;
      if (current.examples.length < 3) current.examples.push(file);
    }
    const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".";
    directories.add(dir);
  }
  const filePatterns = [...patternMap.entries()].map(([pattern, v]) => ({
    pattern,
    count: v.count,
    examples: v.examples
  })).sort((a, b) => b.count - a.count || compareStrings(a.pattern, b.pattern));
  return {
    configs,
    fromDependencies: [...new Set(fromDependencies)],
    filePatterns,
    directories: [...directories].sort(compareStrings)
  };
}
function scanDomainCandidates(state) {
  const out = [];
  for (const dir of state.dirs) {
    const depth = dir.split("/").length;
    if (depth === 2 && !dir.startsWith("src/")) continue;
    out.push({
      path: dir,
      name: dir.split("/").pop() ?? dir,
      fileCount: state.dirFileCounts.get(dir) ?? 0,
      samplePaths: state.dirSamples.get(dir) ?? []
    });
  }
  out.sort((a, b) => compareStrings(a.path, b.path));
  return out;
}
function collectMarkdownFiles(dir, rel, depth, maxDepth, out, limit, ignored) {
  if (depth > maxDepth || out.length >= limit) return;
  let dirents;
  try {
    dirents = fs4.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  dirents.sort((a, b) => compareStrings(a.name, b.name));
  for (const dirent of dirents) {
    if (out.length >= limit) return;
    const childRel = rel === "" ? dirent.name : `${rel}/${dirent.name}`;
    if (isIgnored(ignored, childRel, dirent.isDirectory())) continue;
    if (dirent.isDirectory()) {
      if (EXCLUDED_DIRECTORY_NAMES.has(dirent.name)) continue;
      collectMarkdownFiles(
        path4.join(dir, dirent.name),
        childRel,
        depth + 1,
        maxDepth,
        out,
        limit,
        ignored
      );
    } else if (dirent.isFile() && /\.md$/i.test(dirent.name)) {
      out.push(childRel);
    }
  }
}
function scanDocuments(root, boundary, limits, truncation, ignored, warnings) {
  const targets = [];
  let rootEntries = [];
  try {
    rootEntries = fs4.readdirSync(root, { withFileTypes: true });
  } catch {
    rootEntries = [];
  }
  rootEntries.sort((a, b) => compareStrings(a.name, b.name));
  for (const dirent of rootEntries) {
    if (!dirent.isFile() || ignored.has(dirent.name)) continue;
    const lower = dirent.name.toLowerCase();
    if (lower === "readme.md" || lower === "claude.md")
      targets.push(dirent.name);
  }
  const docsDir = path4.join(root, "docs");
  const docsFiles = [];
  const docsIgnored = isIgnored(ignored, "docs", true);
  const docsInside = docsIgnored || pathInside(docsDir, boundary);
  if (!docsInside) {
    warnings.push(
      "docs \u306E\u5B9F\u4F53\u304C metatron.config.json \u306E\u3042\u308B\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u306B\u3042\u308B\u305F\u3081\u3001\u305D\u306E\u4E2D\u306E\u6587\u66F8\u3092\u8AAD\u307F\u307E\u305B\u3093\u3067\u3057\u305F\u3002"
    );
  }
  if (docsInside && !docsIgnored) {
    collectMarkdownFiles(
      docsDir,
      "docs",
      1,
      3,
      docsFiles,
      limits.maxDocuments,
      ignored
    );
  }
  for (const file of docsFiles) targets.push(file);
  const documents = [];
  const outsideDocuments = [];
  for (const rel of targets) {
    if (documents.length >= limits.maxDocuments) {
      truncation.documents = true;
      break;
    }
    const file = path4.join(root, rel);
    const text = readTextFile(file, boundary);
    if (text === null) {
      if (realFileInside(file, boundary) === null) outsideDocuments.push(rel);
      continue;
    }
    const { headings, truncated } = extractHeadings(
      text,
      limits.maxHeadingsPerDocument
    );
    documents.push({ path: rel, headings, truncated });
  }
  if (outsideDocuments.length > 0) {
    warnings.push(
      `${outsideDocuments.join(", ")} \u306E\u5B9F\u4F53\u304C metatron.config.json \u306E\u3042\u308B\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u306B\u3042\u308B\u304B\u3001\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306A\u3044\u305F\u3081\u3001\u898B\u51FA\u3057\u3092\u8AAD\u307F\u307E\u305B\u3093\u3067\u3057\u305F\u3002`
    );
  }
  return documents;
}
function scanInner(startDir, options) {
  const limits = { ...DEFAULT_SCAN_LIMITS, ...options.limits };
  const root = options.root !== void 0 ? path4.resolve(options.root) : findDocRoot(startDir);
  const boundary = options.boundary !== void 0 ? path4.resolve(options.boundary) : root;
  const warnings = [];
  const truncation = {
    walk: false,
    files: false,
    tree: false,
    testFiles: false,
    documents: false,
    notes: []
  };
  const ignored = gitIgnoredPaths(root);
  const state = {
    limits,
    tree: [],
    files: [],
    symlinks: [],
    fileCount: 0,
    testFiles: [],
    dirFileCounts: /* @__PURE__ */ new Map(),
    dirSamples: /* @__PURE__ */ new Map(),
    dirs: /* @__PURE__ */ new Set(),
    visited: 0,
    truncation,
    unreadable: [],
    ignored: ignored ?? /* @__PURE__ */ new Set()
  };
  walkDirectory(state, root, "", 0);
  if (state.unreadable.length > 0) {
    const shown = state.unreadable.slice(0, 5).join(", ");
    warnings.push(
      `\u8AAD\u3081\u306A\u304B\u3063\u305F\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u3092 ${String(state.unreadable.length)} \u4EF6\u30B9\u30AD\u30C3\u30D7\u3057\u307E\u3057\u305F(${shown})\u3002`
    );
  }
  const packageJsonPath = rootFile(root, state.ignored, "package.json");
  const packageJsonRaw = packageJsonPath === null ? null : readJsonFile(packageJsonPath, boundary);
  const packageJsonExists = packageJsonPath !== null && fileExists(packageJsonPath, boundary);
  const packageJson = isPlainObject2(packageJsonRaw) ? packageJsonRaw : null;
  const skippedConfigs = [
    "package.json",
    "tsconfig.json",
    "pyproject.toml",
    "go.mod",
    "Cargo.toml"
  ].filter((rel) => {
    const file = rootFile(root, state.ignored, rel);
    return file !== null && (!pathInside(file, boundary) || fs4.existsSync(file) && realFileInside(file, boundary) === null);
  });
  if (skippedConfigs.length > 0) {
    warnings.push(
      `${skippedConfigs.join(", ")} \u306E\u5B9F\u4F53\u304C metatron.config.json \u306E\u3042\u308B\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u306B\u3042\u308B\u304B\u3001\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306A\u3044\u305F\u3081\u3001\u8AAD\u307F\u307E\u305B\u3093\u3067\u3057\u305F\u3002`
    );
  }
  if (packageJsonExists && packageJson === null && !skippedConfigs.includes("package.json")) {
    warnings.push(
      "package.json \u3092 JSON \u3068\u3057\u3066\u8AAD\u3081\u306A\u304B\u3063\u305F\u305F\u3081\u3001\u4F9D\u5B58\u3068\u30B3\u30DE\u30F3\u30C9\u3092\u53CE\u96C6\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002"
    );
  }
  const packageManager = scanPackageManager(
    root,
    state.ignored,
    packageJson,
    warnings,
    boundary
  );
  const languages = scanLanguages(root, state.ignored, packageJson, boundary);
  const dependencies = {
    source: packageJson === null ? null : "package.json",
    dependencies: toDependencyEntries(packageJson?.dependencies),
    devDependencies: toDependencyEntries(packageJson?.devDependencies)
  };
  const { scripts, commands } = scanScripts(packageJson, packageManager.name);
  const testFrameworks = scanTestFrameworks(root, state, dependencies, boundary);
  const domainCandidates = scanDomainCandidates(state);
  const documents = scanDocuments(
    root,
    boundary,
    limits,
    truncation,
    state.ignored,
    warnings
  );
  if (truncation.walk) {
    truncation.notes.push(
      `\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u8D70\u67FB\u3092 ${String(limits.maxEntries)} \u30A8\u30F3\u30C8\u30EA\u3067\u6253\u3061\u5207\u308A\u307E\u3057\u305F\u3002`
    );
  }
  if (truncation.files) {
    truncation.notes.push(
      `\u30D5\u30A1\u30A4\u30EB\u4E00\u89A7\u3092 ${String(limits.maxFiles)} \u4EF6\u3067\u6253\u3061\u5207\u308A\u307E\u3057\u305F\u3002`
    );
  }
  if (truncation.tree) {
    truncation.notes.push(
      `\u30C4\u30EA\u30FC\u3092 ${String(limits.maxTreeEntries)} \u30A8\u30F3\u30C8\u30EA\u3067\u6253\u3061\u5207\u308A\u307E\u3057\u305F\u3002`
    );
  }
  if (truncation.testFiles) {
    truncation.notes.push(
      `\u30C6\u30B9\u30C8\u30D5\u30A1\u30A4\u30EB\u306E\u691C\u51FA\u3092 ${String(limits.maxTestFiles)} \u4EF6\u3067\u6253\u3061\u5207\u308A\u307E\u3057\u305F\u3002`
    );
  }
  if (truncation.documents) {
    truncation.notes.push(
      `\u898B\u51FA\u3057\u3092\u8AAD\u3080\u6587\u66F8\u3092 ${String(limits.maxDocuments)} \u4EF6\u3067\u6253\u3061\u5207\u308A\u307E\u3057\u305F\u3002`
    );
  }
  return {
    root,
    packageManager,
    languages,
    dependencies,
    scripts,
    commands,
    tree: state.tree,
    files: state.files,
    symlinks: state.symlinks,
    gitIgnoreApplied: ignored !== null,
    fileCount: state.fileCount,
    testFrameworks,
    domainCandidates,
    documents,
    truncation,
    warnings
  };
}
function scan(startDir, options = {}) {
  try {
    return scanInner(startDir, options);
  } catch (error) {
    let root;
    try {
      root = options.root ?? path4.resolve(startDir ?? process.cwd());
    } catch {
      root = options.root ?? startDir ?? ".";
    }
    const reason = error instanceof Error ? error.message : String(error);
    return {
      root,
      packageManager: {
        name: null,
        lockfiles: [],
        packageManagerField: null
      },
      languages: [],
      dependencies: { source: null, dependencies: [], devDependencies: [] },
      scripts: [],
      commands: [],
      tree: [],
      files: [],
      symlinks: [],
      gitIgnoreApplied: false,
      fileCount: 0,
      testFrameworks: {
        configs: [],
        fromDependencies: [],
        filePatterns: [],
        directories: []
      },
      domainCandidates: [],
      documents: [],
      truncation: {
        walk: false,
        files: false,
        tree: false,
        testFiles: false,
        documents: false,
        notes: []
      },
      warnings: [`\u30B3\u30FC\u30C9\u30D9\u30FC\u30B9\u306E\u8D70\u67FB\u306B\u5931\u6557\u3057\u307E\u3057\u305F: ${reason}`]
    };
  }
}
var FINDING_ORDER = {
  section_missing: 0,
  legacy_section: 1,
  domain_gap: 7,
  domain_dead_glob: 8
};
function normalizeSections(sections) {
  const map = /* @__PURE__ */ new Map();
  if (Array.isArray(sections)) {
    for (const section of sections) {
      if (section === null || typeof section !== "object") continue;
      const heading = String(section.heading ?? "").trim();
      if (heading === "") continue;
      if (map.has(heading)) continue;
      map.set(heading, String(section.body ?? ""));
    }
    return map;
  }
  if (isPlainObject2(sections)) {
    for (const [heading, body] of Object.entries(sections)) {
      const key = heading.trim();
      if (key === "") continue;
      if (map.has(key)) continue;
      map.set(key, typeof body === "string" ? body : "");
    }
  }
  return map;
}
var SOURCE_FILE_RES = [
  // マニフェスト
  /^package\.json$/,
  /^deno\.jsonc?$/,
  /^pyproject\.toml$/,
  /^requirements[^/]*\.txt$/,
  /^Pipfile$/,
  /^go\.mod$/,
  /^Cargo\.toml$/,
  /^Gemfile$/,
  /^composer\.json$/,
  /^pom\.xml$/,
  /^build\.gradle(\.kts)?$/,
  /^mix\.exs$/,
  /\.(cs|fs|vb)proj$/,
  /^setup\.(py|cfg)$/,
  /^environment\.ya?ml$/,
  /^pubspec\.yaml$/,
  /^Package\.swift$/,
  /^build\.sbt$/,
  /^settings\.gradle(\.kts)?$/,
  // ワークスペース・ランタイムのバージョン定義
  /^pnpm-workspace\.yaml$/,
  /^(turbo|nx)\.json$/,
  /^bunfig\.toml$/,
  /^\.(nvmrc|node-version|python-version|ruby-version|tool-versions)$/,
  /^\.?mise\.toml$/,
  /^flake\.nix$/,
  /^CMakeLists\.txt$/,
  /^Earthfile$/,
  /^Procfile$/,
  /^rust-toolchain(\.toml)?$/,
  // タスクランナー
  /^(GNU)?[Mm]akefile$/,
  /^\.?[Jj]ustfile$/,
  /^Taskfile(\.dist)?\.ya?ml$/,
  /^Rakefile$/,
  /^tox\.ini$/,
  // コンテナ
  /^([Dd]ockerfile|Containerfile)(\..+)?$/,
  /\.(Dockerfile|Containerfile)$/,
  /^\.?devcontainer\.json$/,
  /^(docker-)?compose[^/]*\.ya?ml$/
];
function collectSources(result, skipped) {
  if (result.truncation.files || result.truncation.walk) {
    skipped.push(
      "\u6280\u8853\u30B9\u30BF\u30C3\u30AF / \u30B3\u30DE\u30F3\u30C9\u306E\u5B9A\u7FA9\u306E\u3042\u308A\u304B: \u30D5\u30A1\u30A4\u30EB\u8D70\u67FB\u304C\u6253\u3061\u5207\u308A\u4E0A\u9650\u306B\u9054\u3057\u305F\u305F\u3081\u3001sources \u306F\u4E00\u90E8\u3060\u3051\u3067\u3059\u3002"
    );
  }
  return result.files.filter((file) => {
    const base = file.slice(file.lastIndexOf("/") + 1);
    return SOURCE_FILE_RES.some((re) => re.test(base));
  }).sort(compareStrings);
}
function existsFromRoot(root, relative) {
  return pathStateFromRoot(root, relative) === "exists";
}
function pathStateFromRoot(root, relative) {
  let current = root;
  for (const segment of relative.split("/")) {
    let names;
    try {
      names = fs4.readdirSync(current);
    } catch {
      return "missing";
    }
    if (!names.includes(segment)) return "missing";
    current = path4.join(current, segment);
    try {
      if (fs4.lstatSync(current).isSymbolicLink()) return "link";
    } catch {
      return "missing";
    }
  }
  return "exists";
}
function globLiteralPrefix(glob) {
  const literal = [];
  for (const segment of glob.split("/")) {
    if (/[*?[\]{}]/.test(segment)) break;
    literal.push(segment);
  }
  return literal.join("/");
}
function segmentMayMatchExcluded(segment) {
  if (segment === "**") return true;
  if (/[[\]{}]/.test(segment)) return true;
  if (!/[*?]/.test(segment)) return EXCLUDED_DIRECTORY_NAMES.has(segment);
  const re = new RegExp(
    `^${segment.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")}$`
  );
  return [...EXCLUDED_DIRECTORY_NAMES].some((name) => re.test(name));
}
function diffDirectories(result, section, body, skipped) {
  if (body === void 0) return;
  const unlisted = result.tree.filter(
    (entry) => entry.type === "directory" && entry.depth === 1 && !body.includes(entry.path)
  ).map((entry) => entry.path);
  if (unlisted.length > 0) {
    skipped.push(
      `\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210\u306E\u672A\u8A18\u8F09: ## ${section} \u306B\u540D\u524D\u306E\u7121\u3044\u30C8\u30C3\u30D7\u30EC\u30D9\u30EB\u306E\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA(${unlisted.join(", ")})\u306F\u3001\u5168\u4EF6\u3092\u66F8\u304B\u306A\u3044\u898F\u5B9A\u306E\u305F\u3081\u4E56\u96E2\u3068\u3057\u3066\u6271\u3044\u307E\u305B\u3093\u3067\u3057\u305F\u3002`
    );
  }
  const seen = /* @__PURE__ */ new Set();
  const unconfirmed = [];
  for (const raw of extractInlineCode(body)) {
    const token = raw.replace(/\/+$/, "");
    if (token === "" || seen.has(token)) continue;
    seen.add(token);
    if (/[*?[\]{}]/.test(token)) continue;
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(token)) continue;
    if (!token.includes("/")) continue;
    if (token.split("/").some((seg) => seg === "." || seg === "..")) continue;
    if (existsFromRoot(result.root, token)) continue;
    unconfirmed.push(token);
  }
  if (unconfirmed.length > 0) {
    skipped.push(
      `\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u306E\u5B9F\u5728\u306E\u672A\u78BA\u8A8D: ## ${section} \u306B\u66F8\u304B\u308C\u305F\u6B21\u306E\u30D1\u30B9\u306F\u3001\u30EB\u30FC\u30C8\u304B\u3089\u306F\u5B9F\u5728\u3092\u78BA\u304B\u3081\u3089\u308C\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u30D1\u30C3\u30B1\u30FC\u30B8\u5185\u306E\u76F8\u5BFE\u30D1\u30B9\u3084\u30EA\u30F3\u30AF\u306E\u5148\u3067\u3042\u308A\u3046\u308B\u305F\u3081\u3001\u6D88\u3048\u305F\u3068\u306F\u65AD\u5B9A\u3057\u3066\u3044\u307E\u305B\u3093\u3002\u3069\u3053\u3092\u6307\u3059\u304B\u3092\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044: ${unconfirmed.join(", ")}`
    );
  }
}
function diffDomains(result, domains, findings, skipped) {
  const section = "\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7";
  if (domains === void 0 || domains === null) {
    skipped.push(
      "\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7\u306E\u7A74\u30FB\u6B7B\u3093\u3060 glob: metatron:domains \u306E\u62BD\u51FA\u7D50\u679C\u304C\u6E21\u3055\u308C\u3066\u3044\u306A\u3044\u305F\u3081\u691C\u51FA\u3057\u307E\u305B\u3093\u3067\u3057\u305F\u3002"
    );
    return;
  }
  const globs = [];
  for (const [domain, patterns] of Object.entries(domains)) {
    if (!Array.isArray(patterns)) continue;
    for (const glob of patterns) {
      if (typeof glob !== "string" || glob === "") continue;
      globs.push({ domain, glob, re: globToRegExp(glob) });
    }
  }
  for (const candidate of result.domainCandidates) {
    if (candidate.samplePaths.length === 0) continue;
    const covered = candidate.samplePaths.some(
      (file) => globs.some((g) => g.re.test(file))
    );
    if (covered) continue;
    findings.push({
      kind: "domain_gap",
      section,
      subject: candidate.path,
      detail: `${candidate.path}(\u30D5\u30A1\u30A4\u30EB ${String(candidate.fileCount)} \u4EF6)\u304C metatron:domains \u306E\u3069\u306E glob \u306B\u3082\u4E00\u81F4\u3057\u307E\u305B\u3093\u3002`
    });
  }
  if (result.truncation.files || result.truncation.walk) {
    skipped.push(
      "\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7\u306E\u6B7B\u3093\u3060 glob: \u30D5\u30A1\u30A4\u30EB\u8D70\u67FB\u304C\u6253\u3061\u5207\u308A\u4E0A\u9650\u306B\u9054\u3057\u305F\u305F\u3081\u691C\u51FA\u3057\u307E\u305B\u3093\u3067\u3057\u305F\u3002"
    );
    return;
  }
  const unconfirmedGlobs = [];
  for (const g of globs) {
    if (result.files.some((file) => g.re.test(file))) continue;
    const prefix = globLiteralPrefix(g.glob);
    const state = prefix === "" ? "exists" : pathStateFromRoot(result.root, prefix);
    if (state !== "missing") {
      const mayHide = state === "link" || g.glob.split("/").some(segmentMayMatchExcluded) || result.symlinks.some(
        (link) => prefix === "" || link === prefix || link.startsWith(`${prefix}/`)
      );
      if (mayHide) {
        unconfirmedGlobs.push(g.glob);
        continue;
      }
    }
    findings.push({
      kind: "domain_dead_glob",
      section,
      subject: g.glob,
      detail: result.gitIgnoreApplied ? `\u30C9\u30E1\u30A4\u30F3 ${g.domain} \u306E glob ${g.glob} \u304C\u3001gitignore \u3092\u9664\u304F\u8D70\u67FB\u5BFE\u8C61\u306E\u3069\u306E\u30D5\u30A1\u30A4\u30EB\u306B\u3082\u4E00\u81F4\u3057\u307E\u305B\u3093\u3002` : `\u30C9\u30E1\u30A4\u30F3 ${g.domain} \u306E glob ${g.glob} \u304C\u3069\u306E\u30D5\u30A1\u30A4\u30EB\u306B\u3082\u4E00\u81F4\u3057\u307E\u305B\u3093\u3002`
    });
  }
  if (unconfirmedGlobs.length > 0) {
    skipped.push(
      `\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7\u306E\u6B7B\u3093\u3060 glob \u306E\u672A\u78BA\u8A8D: \u8D70\u67FB\u304C\u5165\u3089\u306A\u3044\u9664\u5916\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u3084\u30B7\u30F3\u30DC\u30EA\u30C3\u30AF\u30EA\u30F3\u30AF\u306E\u4E2D\u306B\u4E00\u81F4\u3057\u3046\u308B glob(${unconfirmedGlobs.join(", ")})\u306F\u3001\u4E00\u81F4\u3059\u308B\u30D5\u30A1\u30A4\u30EB\u306E\u6709\u7121\u3092\u78BA\u304B\u3081\u3089\u308C\u306A\u3044\u305F\u3081\u5224\u5B9A\u3057\u307E\u305B\u3093\u3067\u3057\u305F\u3002`
    );
  }
}
function diffArchitectureInner(input) {
  const findings = [];
  const skipped = [];
  const warnings = [];
  const sections = normalizeSections(input.sections);
  const exists = input.architectureExists ?? sections.size > 0;
  for (const heading of ARCHITECTURE_SECTIONS) {
    if (exists && sections.has(heading)) continue;
    findings.push({
      kind: "section_missing",
      section: heading,
      subject: heading,
      detail: exists ? `## ${heading} \u304C ARCHITECTURE \u306B\u3042\u308A\u307E\u305B\u3093\u3002` : `ARCHITECTURE \u304C\u7121\u3044\u305F\u3081 ## ${heading} \u3082\u3042\u308A\u307E\u305B\u3093\u3002`
    });
  }
  for (const [heading, detail] of Object.entries(LEGACY_SECTIONS)) {
    if (!exists || !sections.has(heading)) continue;
    findings.push({
      kind: "legacy_section",
      section: heading,
      subject: heading,
      detail
    });
  }
  const sources = collectSources(input.scan, skipped);
  skipped.push(
    "\u6280\u8853\u30B9\u30BF\u30C3\u30AF / \u30B3\u30DE\u30F3\u30C9\u5B9A\u7FA9\u306E\u7A81\u304D\u5408\u308F\u305B: \u8981\u7D04\u3068\u3057\u3066\u66F8\u304F\u7BC0\u306E\u305F\u3081\u6A5F\u68B0\u7684\u306B\u306F\u691C\u51FA\u3057\u307E\u305B\u3093\u3002\u66F8\u304B\u308C\u305F\u6280\u8853\u3068\u30B3\u30DE\u30F3\u30C9\u304C sources \u306B\u6B8B\u3063\u3066\u3044\u308B\u304B\u3092\u8AAD\u3093\u3067\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044\u3002"
  );
  const directorySection = sections.has("\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210") ? "\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210" : "\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u69CB\u6210\u3068\u8CAC\u52D9";
  diffDirectories(
    input.scan,
    directorySection,
    sections.get(directorySection),
    skipped
  );
  diffDomains(input.scan, input.domains, findings, skipped);
  findings.sort(
    (a, b) => FINDING_ORDER[a.kind] - FINDING_ORDER[b.kind] || compareStrings(a.subject, b.subject)
  );
  return { findings, sources, skipped, warnings };
}
function diffArchitecture(input) {
  try {
    return diffArchitectureInner(input);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      findings: [],
      sources: [],
      skipped: [],
      warnings: [`\u4E56\u96E2\u5019\u88DC\u306E\u7B97\u51FA\u306B\u5931\u6557\u3057\u307E\u3057\u305F: ${reason}`]
    };
  }
}

// src/cli/input.ts
import fs7 from "node:fs";

// src/lib/staging.ts
import crypto2 from "node:crypto";
import fs6 from "node:fs";
import os from "node:os";
import path6 from "node:path";

// src/lib/atomic-write.ts
import crypto from "node:crypto";
import fs5 from "node:fs";
import path5 from "node:path";
function errnoCode(error) {
  return error?.code;
}
function resolveWriteTarget(target) {
  try {
    return fs5.realpathSync(target);
  } catch (error) {
    if (errnoCode(error) !== "ENOENT") throw error;
  }
  return resolveLoose(path5.resolve(target));
}
function existingIsDirectory(filePath) {
  try {
    return fs5.lstatSync(filePath).isDirectory();
  } catch {
    return false;
  }
}
function existingMode(filePath) {
  try {
    const stat = fs5.lstatSync(filePath);
    return stat.isSymbolicLink() ? null : stat.mode & 4095;
  } catch (error) {
    if (errnoCode(error) === "ENOENT") return null;
    throw error;
  }
}
function writeFileAtomic(target, data) {
  replaceFileAtomic(resolveWriteTarget(target), data);
}
function replaceFileAtomic(dest, data) {
  if (existingIsDirectory(dest)) {
    const err = new Error(
      `EISDIR: illegal operation on a directory, '${dest}'`
    );
    err.code = "EISDIR";
    throw err;
  }
  fs5.mkdirSync(path5.dirname(dest), { recursive: true });
  const mode = existingMode(dest);
  const tmp = `${dest}.tmp-${crypto.randomUUID()}`;
  try {
    fs5.writeFileSync(tmp, data);
    if (mode !== null) fs5.chmodSync(tmp, mode);
    fs5.renameSync(tmp, dest);
  } catch (error) {
    try {
      fs5.rmSync(tmp, { force: true });
    } catch {
    }
    throw error;
  }
}

// src/lib/staging.ts
var STAGING_DIR_NAME = "metatron-staging";
var STAGING_RECORD_VERSION = 2;
var DEFAULT_STAGING_TTL_MS = 30 * 60 * 1e3;
function hashBuffer(buf) {
  return crypto2.createHash("sha256").update(buf).digest("hex");
}
function hashContent(content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  return hashBuffer(buf);
}
function inspectTarget(filePath, root) {
  try {
    if (!pathInside(filePath, root)) return { kind: "unusable" };
    const real = realFileInside(filePath, root);
    if (real === null) {
      fs6.statSync(filePath);
      return { kind: "unusable" };
    }
    const buf = readRealFile(real);
    return buf === null ? { kind: "unusable" } : { kind: "file", hash: hashBuffer(buf), real };
  } catch (error) {
    const code = error.code;
    return code === "ENOENT" ? { kind: "missing" } : { kind: "unusable" };
  }
}
function projectKey(projectRoot) {
  let resolved;
  try {
    resolved = path6.resolve(projectRoot);
  } catch {
    resolved = projectRoot;
  }
  let real = resolved;
  try {
    real = fs6.realpathSync(resolved);
  } catch {
  }
  return hashContent(real.split(path6.sep).join("/")).slice(0, 16);
}
function stagingRootDir() {
  return path6.join(os.tmpdir(), STAGING_DIR_NAME);
}
function stagingDirFor(projectRoot) {
  return path6.join(stagingRootDir(), projectKey(projectRoot));
}
var STAGING_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
function isSafeStagingId(stagingId) {
  return typeof stagingId === "string" && STAGING_ID_PATTERN.test(stagingId);
}
function stagingRecordPath(projectRoot, stagingId) {
  if (!isSafeStagingId(stagingId)) return null;
  return path6.join(stagingDirFor(projectRoot), `${stagingId}.json`);
}
function isInside(root, target) {
  const rel = path6.relative(root, target);
  if (rel === "" || rel === "..") return false;
  return !rel.startsWith(`..${path6.sep}`) && !path6.isAbsolute(rel);
}
function isPlainObject3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isStagingKind(value) {
  return value === "architecture";
}
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (isPlainObject3(value)) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const canonical = canonicalize(value[key]);
      if (canonical !== void 0) out[key] = canonical;
    }
    return out;
  }
  return value;
}
function computeRecordHash(record) {
  const { recordHash: _ignored, ...rest } = record;
  const roundTripped = JSON.parse(JSON.stringify(rest));
  return hashContent(JSON.stringify(canonicalize(roundTripped)));
}
function verifyRecordHash(record) {
  return record.recordHash === computeRecordHash(record);
}
function tamperedReason(stagingId) {
  return `staging ${stagingId} \u306E\u5185\u5BB9\u304C stage \u6642\u304B\u3089\u5909\u5316\u3057\u3066\u3044\u307E\u3059(recordHash \u4E0D\u4E00\u81F4)\u3002\u627F\u8A8D\u3055\u308C\u305F diff \u3068\u4E00\u81F4\u3057\u306A\u3044\u305F\u3081\u66F8\u304D\u8FBC\u307F\u307E\u305B\u3093\u3002stage \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`;
}
function parseRecord(raw, stagingId) {
  if (!isPlainObject3(raw)) return null;
  if (raw.stagingId !== stagingId) return null;
  if (typeof raw.version !== "number") return null;
  if (!isStagingKind(raw.kind)) return null;
  if (typeof raw.targetPath !== "string" || raw.targetPath === "") return null;
  if (typeof raw.nextContent !== "string") return null;
  if (raw.baseHash !== null && typeof raw.baseHash !== "string") return null;
  if (typeof raw.createdAt !== "number") return null;
  if (typeof raw.expiresAt !== "number") return null;
  if (raw.usedAt !== null && typeof raw.usedAt !== "number") return null;
  return {
    version: raw.version,
    stagingId,
    kind: raw.kind,
    targetPath: raw.targetPath,
    baseHash: raw.baseHash,
    nextContent: raw.nextContent,
    createdAt: raw.createdAt,
    expiresAt: raw.expiresAt,
    usedAt: raw.usedAt,
    meta: isPlainObject3(raw.meta) ? raw.meta : {},
    // 欄ごと消された場合は空文字にする。sha256 の hex とは決して一致しないため、
    // 「レコードとしては読めたが整合していない」= tampered に落ちる。
    recordHash: typeof raw.recordHash === "string" ? raw.recordHash : ""
  };
}
function loadRecord(projectRoot, stagingId) {
  const recordPath = stagingRecordPath(projectRoot, stagingId);
  if (recordPath === null) return null;
  try {
    const text = fs6.readFileSync(recordPath, "utf8");
    return parseRecord(JSON.parse(text), stagingId);
  } catch {
    return null;
  }
}
function writeRecord(recordPath, record) {
  const dir = path6.dirname(recordPath);
  fs6.mkdirSync(dir, { recursive: true });
  const tmpPath = `${recordPath}.tmp-${crypto2.randomUUID()}`;
  const body = `${JSON.stringify(record, null, 2)}
`;
  fs6.writeFileSync(tmpPath, body, { encoding: "utf8", mode: 384 });
  try {
    fs6.renameSync(tmpPath, recordPath);
  } catch (err) {
    try {
      fs6.rmSync(tmpPath, { force: true });
    } catch {
    }
    throw err;
  }
}
function createStaging(input) {
  const errors = input.validationErrors ?? [];
  if (errors.length > 0) {
    return { ok: false, error: "invalid", reasons: [...errors] };
  }
  const projectRoot = path6.resolve(input.projectRoot);
  const targetPath = path6.resolve(projectRoot, input.targetPath);
  if (!isInside(projectRoot, targetPath)) {
    return {
      ok: false,
      error: "invalid",
      reasons: [
        `\u66F8\u304D\u8FBC\u307F\u5BFE\u8C61 ${targetPath} \u304C\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8\u30EB\u30FC\u30C8 ${projectRoot} \u306E\u5916\u3092\u6307\u3057\u3066\u3044\u307E\u3059\u3002`
      ]
    };
  }
  const now = input.now ?? Date.now();
  const ttlMs = typeof input.ttlMs === "number" && Number.isFinite(input.ttlMs) && input.ttlMs > 0 ? input.ttlMs : DEFAULT_STAGING_TTL_MS;
  let baseHash;
  if (input.baseHash !== void 0) {
    baseHash = input.baseHash;
  } else {
    const state = inspectTarget(targetPath, projectRoot);
    if (state.kind === "unusable") {
      return {
        ok: false,
        error: "invalid",
        reasons: [
          `\u66F8\u304D\u8FBC\u307F\u5BFE\u8C61 ${targetPath} \u304C\u3001\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8\u30EB\u30FC\u30C8 ${projectRoot} \u306E\u4E2D\u306E\u8AAD\u3081\u308B\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002`
        ]
      };
    }
    baseHash = state.kind === "file" ? state.hash : null;
  }
  const stagingId = crypto2.randomUUID();
  const draft = {
    version: STAGING_RECORD_VERSION,
    stagingId,
    kind: input.kind,
    targetPath,
    baseHash,
    nextContent: input.nextContent,
    createdAt: now,
    expiresAt: now + ttlMs,
    usedAt: null,
    meta: input.meta ?? {}
  };
  const recordPath = path6.join(stagingDirFor(projectRoot), `${stagingId}.json`);
  try {
    writeRecord(recordPath, { ...draft, recordHash: computeRecordHash(draft) });
  } catch (err) {
    return {
      ok: false,
      error: "staging_unavailable",
      reasons: [`staging \u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F(${recordPath}): ${String(err)}`]
    };
  }
  return {
    ok: true,
    stagingId,
    recordPath,
    targetPath,
    baseHash,
    createdAt: draft.createdAt,
    expiresAt: draft.expiresAt
  };
}
function readStaging(projectRoot, stagingId) {
  const record = loadRecord(projectRoot, stagingId);
  if (record === null) {
    return {
      ok: false,
      error: "unknown_id",
      reason: `staging ${stagingId} \u304C\u898B\u3064\u304B\u308A\u307E\u305B\u3093\u3002stage \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  if (!verifyRecordHash(record)) {
    return {
      ok: false,
      error: "tampered",
      reason: tamperedReason(record.stagingId)
    };
  }
  return { ok: true, record };
}
function commitStaging(input) {
  const projectRoot = path6.resolve(input.projectRoot);
  const now = input.now ?? Date.now();
  const record = loadRecord(projectRoot, input.stagingId);
  if (record === null) {
    return {
      ok: false,
      error: "unknown_id",
      reason: `staging ${input.stagingId} \u304C\u898B\u3064\u304B\u308A\u307E\u305B\u3093\u3002stage \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  if (!verifyRecordHash(record)) {
    return {
      ok: false,
      error: "tampered",
      reason: tamperedReason(record.stagingId)
    };
  }
  if (record.usedAt !== null) {
    return {
      ok: false,
      error: "already_used",
      reason: `staging ${record.stagingId} \u306F\u65E2\u306B\u4F7F\u7528\u6E08\u307F\u3067\u3059(${new Date(record.usedAt).toISOString()})\u3002stage \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  if (now >= record.expiresAt) {
    return {
      ok: false,
      error: "expired",
      reason: `staging ${record.stagingId} \u306F\u6709\u52B9\u671F\u9650(${new Date(record.expiresAt).toISOString()})\u3092\u904E\u304E\u3066\u3044\u307E\u3059\u3002stage \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  if (!isInside(projectRoot, record.targetPath)) {
    return {
      ok: false,
      error: "unknown_id",
      reason: `staging ${record.stagingId} \u306E\u66F8\u304D\u8FBC\u307F\u5148\u304C\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8\u30EB\u30FC\u30C8\u306E\u5916\u3092\u6307\u3057\u3066\u3044\u307E\u3059\u3002stage \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  const current = inspectTarget(record.targetPath, projectRoot);
  if (current.kind === "unusable") {
    return {
      ok: false,
      error: "file_changed",
      reason: `${record.targetPath} \u304C\u3001\u30D7\u30ED\u30B8\u30A7\u30AF\u30C8\u30EB\u30FC\u30C8\u306E\u4E2D\u306E\u8AAD\u3081\u308B\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002stage \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  const currentHash = current.kind === "file" ? current.hash : null;
  if (currentHash !== record.baseHash) {
    const before = record.baseHash === null ? "\u672A\u4F5C\u6210" : record.baseHash;
    const after = currentHash === null ? "\u672A\u4F5C\u6210" : currentHash;
    return {
      ok: false,
      error: "file_changed",
      reason: `${record.targetPath} \u304C stage \u5F8C\u306B\u5909\u5316\u3057\u3066\u3044\u307E\u3059(${before} \u2192 ${after})\u3002stage \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  const recordPath = stagingRecordPath(projectRoot, record.stagingId);
  if (recordPath === null) {
    return {
      ok: false,
      error: "unknown_id",
      reason: `staging ${record.stagingId} \u304C\u898B\u3064\u304B\u308A\u307E\u305B\u3093\u3002stage \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  try {
    const used = { ...record, usedAt: now };
    writeRecord(recordPath, { ...used, recordHash: computeRecordHash(used) });
  } catch (err) {
    return {
      ok: false,
      error: "staging_unavailable",
      reason: `staging ${record.stagingId} \u3092\u4F7F\u7528\u6E08\u307F\u306B\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F(${recordPath}): ${String(err)}\u3002\u5358\u56DE\u4F7F\u7528\u3092\u4FDD\u8A3C\u3067\u304D\u306A\u3044\u305F\u3081\u66F8\u304D\u8FBC\u307F\u307E\u305B\u3093\u3002${record.targetPath} \u306F\u5909\u66F4\u3057\u3066\u3044\u307E\u305B\u3093\u3002`
    };
  }
  const buf = Buffer.from(record.nextContent, "utf8");
  try {
    if (current.kind === "file") replaceFileAtomic(current.real, buf);
    else writeFileAtomic(record.targetPath, buf);
  } catch (err) {
    return {
      ok: false,
      error: "write_failed",
      reason: `${record.targetPath} \u3078\u66F8\u304D\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F: ${String(err)}\u3002\u3053\u306E staging \u306F\u6D88\u8CBB\u6E08\u307F\u306B\u306A\u3063\u305F\u305F\u3081\u3001stage \u304B\u3089\u3084\u308A\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    };
  }
  return {
    ok: true,
    stagingId: record.stagingId,
    kind: record.kind,
    path: record.targetPath,
    bytesWritten: buf.byteLength,
    meta: record.meta,
    warnings: []
  };
}

// src/cli/args.ts
var BOOLEAN_FLAGS = /* @__PURE__ */ new Set(["help"]);
function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  const errors = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const body = arg.slice(2);
    if (body === "") {
      errors.push('"--" \u306F\u89E3\u91C8\u3067\u304D\u307E\u305B\u3093\u3002');
      continue;
    }
    const eq = body.indexOf("=");
    if (eq >= 0) {
      flags[body.slice(0, eq)] = body.slice(eq + 1);
      continue;
    }
    if (BOOLEAN_FLAGS.has(body)) {
      flags[body] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next === void 0 || next.startsWith("--")) {
      errors.push(`--${body} \u306B\u5024\u304C\u3042\u308A\u307E\u305B\u3093\u3002`);
      continue;
    }
    flags[body] = next;
    i++;
  }
  return { positionals, flags, errors };
}
function stringFlag(flags, name) {
  const value = flags[name];
  if (value === void 0) return void 0;
  if (value === true) return void 0;
  return value;
}

// src/cli/output.ts
var EXIT_REJECTED = 1;
var EXIT_USAGE = 2;
function emitResult(command, payload) {
  process.stdout.write(`${JSON.stringify({ command, ...payload }, null, 2)}
`);
}
function note(line) {
  process.stderr.write(`${line}
`);
}
function noteWarnings(warnings) {
  for (const warning of warnings) note(`warning: ${warning}`);
}
function emitReadFailure(command, error, message, extra = {}) {
  emitResult(command, { ok: false, error, message, ...extra });
  note(message);
}
function emitWriteFailure(command, error, message, extra = {}, exitCode = EXIT_REJECTED) {
  emitResult(command, { ok: false, error, message, ...extra });
  note(message);
  process.exitCode = exitCode;
}
function messageOf(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

// src/cli/input.ts
function readStdinSync() {
  if (process.stdin.isTTY === true) return null;
  try {
    return fs7.readFileSync(0, "utf8");
  } catch {
    return null;
  }
}
function loadInputJson(flags) {
  const inputPath = stringFlag(flags, "input");
  let raw;
  let source;
  if (inputPath !== void 0) {
    source = inputPath;
    try {
      raw = fs7.readFileSync(inputPath, "utf8");
    } catch (error) {
      return {
        ok: false,
        error: "unreadable_input",
        message: `--input ${inputPath} \u3092\u8AAD\u3081\u307E\u305B\u3093\u3067\u3057\u305F: ${messageOf(error)}`
      };
    }
  } else {
    const piped = readStdinSync();
    if (piped === null || piped.trim() === "") {
      return {
        ok: false,
        error: "missing_input",
        message: "--input <path> \u304C\u5FC5\u8981\u3067\u3059\u3002\u5165\u529B\u306E JSON \u3092\u4E00\u6642\u30D5\u30A1\u30A4\u30EB\u306B\u66F8\u3044\u3066\u304B\u3089\u30D1\u30B9\u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044\u3002"
      };
    }
    source = "<stdin>";
    raw = piped;
  }
  try {
    return { ok: true, source, value: JSON.parse(raw) };
  } catch (error) {
    return {
      ok: false,
      error: "invalid_json",
      message: `${source} \u304C\u6709\u52B9\u306A JSON \u3067\u306F\u3042\u308A\u307E\u305B\u3093: ${messageOf(error)}`
    };
  }
}
function isPlainObject4(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function outsideFolderMessage(dir) {
  return `${dir} \u306E\u5B9F\u4F53\u304C\u3001metatron.config.json \u306E\u3042\u308B\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u306B\u3042\u308B\u305F\u3081\u3001\u8D70\u67FB\u3057\u307E\u305B\u3093\u3002\u305D\u306E\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u3092\u6307\u3059\u30B7\u30F3\u30DC\u30EA\u30C3\u30AF\u30EA\u30F3\u30AF\u306B\u306A\u3063\u3066\u3044\u306A\u3044\u304B\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044\u3002`;
}
function outsideDocumentMessage(filePath) {
  return `${filePath} \u306E\u5B9F\u4F53\u304C\u3001metatron.config.json \u306E\u3042\u308B\u30D5\u30A9\u30EB\u30C0\u306E\u4E2D\u306E\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306F\u306A\u3044\u305F\u3081\u3001\u6271\u3044\u307E\u305B\u3093\u3002\u305D\u306E\u30D5\u30A9\u30EB\u30C0\u306E\u5916\u3092\u6307\u3059\u30B7\u30F3\u30DC\u30EA\u30C3\u30AF\u30EA\u30F3\u30AF\u3084\u3001\u30D5\u30A9\u30EB\u30C0\u306B\u306A\u3063\u3066\u3044\u306A\u3044\u304B\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044\u3002`;
}
function readDocument(filePath, root) {
  try {
    const outside = {
      path: filePath,
      exists: false,
      text: "",
      hash: null,
      outside: true,
      // 呼び出し元が outside を理由にして返すので、警告には入れない。
      warnings: []
    };
    if (!pathInside(filePath, root)) return outside;
    const real = realFileInside(filePath, root);
    if (real === null) {
      fs7.statSync(filePath);
      return outside;
    }
    const buf = readRealFile(real);
    if (buf === null) return outside;
    return {
      path: filePath,
      exists: true,
      text: buf.toString("utf8"),
      hash: hashContent(buf),
      outside: false,
      warnings: []
    };
  } catch (error) {
    const code = error?.code;
    const warnings = code === "ENOENT" ? [] : [
      `${filePath} \u3092\u8AAD\u3081\u307E\u305B\u3093\u3067\u3057\u305F(${code ?? "unknown"})\u3002\u672A\u4F5C\u6210\u3068\u3057\u3066\u6271\u3044\u307E\u3059\u3002`
    ];
    return {
      path: filePath,
      exists: false,
      text: "",
      hash: null,
      outside: false,
      warnings
    };
  }
}

// src/cli/target.ts
import path7 from "node:path";
function relativeOf(docRoot, p) {
  return path7.relative(docRoot, p).split(path7.sep).join("/");
}
function acceptedTargets(config) {
  return [
    config.architectureRelative,
    ...config.folderArchitecturePaths.map((p) => relativeOf(config.docRoot, p))
  ];
}
function resolveTarget(config, flags) {
  const root = {
    path: config.architecturePath,
    relative: config.architectureRelative,
    baseDir: config.docRoot
  };
  if (flags.architecture === void 0) return { ok: true, target: root };
  const raw = stringFlag(flags, "architecture")?.trim() ?? "";
  const accepted = acceptedTargets(config).join(" / ");
  if (raw === "" || path7.isAbsolute(raw)) {
    return {
      ok: false,
      message: `--architecture \u306B\u306F docRoot \u304B\u3089\u306E\u76F8\u5BFE\u30D1\u30B9\u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044\u3002\u53D7\u3051\u4ED8\u3051\u308B\u6587\u66F8: ${accepted}`
    };
  }
  const resolved = path7.resolve(config.docRoot, raw);
  if (resolved === config.architecturePath) return { ok: true, target: root };
  if (config.folderArchitecturePaths.includes(resolved)) {
    return {
      ok: true,
      target: {
        path: resolved,
        relative: relativeOf(config.docRoot, resolved),
        baseDir: path7.dirname(resolved)
      }
    };
  }
  return {
    ok: false,
    message: `${raw} \u306F metatron \u306E\u5BFE\u8C61\u306E\u6587\u66F8\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002\u53D7\u3051\u4ED8\u3051\u308B\u6587\u66F8: ${accepted}(\u30D5\u30A9\u30EB\u30C0\u306E\u6587\u66F8\u306F metatron.config.json \u306E paths.architecture \u306B\u6319\u3052\u308B)`
  };
}

// src/cli/analysis.ts
function runScan(ctx) {
  const command = "scan";
  try {
    let options;
    if (ctx.flags.architecture !== void 0) {
      const config = loadConfig(ctx.cwd);
      const resolved = resolveTarget(config, ctx.flags);
      if (!resolved.ok) {
        emitReadFailure(command, "unknown_architecture", resolved.message, {
          warnings: config.warnings
        });
        return;
      }
      const root = resolved.target.baseDir;
      if (!pathInside(root, config.docRoot)) {
        emitReadFailure(command, "outside_root", outsideFolderMessage(root), {
          warnings: config.warnings
        });
        return;
      }
      options = { root, boundary: config.docRoot };
    }
    const result = scan(ctx.cwd, options ?? {});
    noteWarnings(result.warnings);
    emitResult(command, { ok: true, ...result });
  } catch (error) {
    emitReadFailure(command, "internal_error", messageOf(error));
  }
}
function runDiffArchitecture(ctx) {
  const command = "diff-architecture";
  try {
    const config = loadConfig(ctx.cwd);
    const resolved = resolveTarget(config, ctx.flags);
    if (!resolved.ok) {
      emitReadFailure(command, "unknown_architecture", resolved.message, {
        warnings: config.warnings
      });
      return;
    }
    const { target } = resolved;
    if (!pathInside(target.baseDir, config.docRoot)) {
      emitReadFailure(
        command,
        "outside_root",
        outsideFolderMessage(target.baseDir),
        { path: target.path, warnings: config.warnings }
      );
      return;
    }
    const file = readDocument(target.path, config.docRoot);
    if (file.outside) {
      emitReadFailure(
        command,
        "outside_root",
        outsideDocumentMessage(target.path),
        { path: target.path, warnings: [...config.warnings, ...file.warnings] }
      );
      return;
    }
    const doc = parseArchitectureForRead(file.text);
    const domains = extractDomains(file.text);
    const sections = doc.sections.map((section) => ({
      heading: section.heading,
      body: section.body
    }));
    const scanned = scan(ctx.cwd, {
      root: target.baseDir,
      boundary: config.docRoot
    });
    const result = diffArchitecture({
      scan: scanned,
      sections,
      architectureExists: file.exists,
      domains: domains.ok ? domains.domains : null
    });
    const warnings = [
      ...config.warnings,
      ...file.warnings,
      ...doc.warnings,
      ...domains.warnings,
      ...scanned.warnings,
      ...result.warnings
    ];
    noteWarnings(warnings);
    emitResult(command, {
      ok: true,
      root: scanned.root,
      architecture: {
        path: target.path,
        exists: file.exists,
        headings: doc.sections.map((s) => s.heading)
      },
      domains: {
        ok: domains.ok,
        reason: domains.reason
      },
      findings: result.findings,
      sources: result.sources,
      skipped: result.skipped,
      truncation: scanned.truncation,
      warnings
    });
  } catch (error) {
    emitReadFailure(command, "internal_error", messageOf(error));
  }
}

// src/cli/check.ts
var EXIT_VIOLATIONS = 1;
var EXIT_CHECK_UNUSABLE = 2;
var EXIT_INTERNAL = 3;
function fail(error, message, warnings) {
  emitResult("check", { ok: false, error, message, warnings });
  noteWarnings(warnings);
  note(message);
  process.exitCode = EXIT_CHECK_UNUSABLE;
}
function runCheck(ctx) {
  const config = loadConfig(ctx.cwd);
  const resolved = resolveTarget(config, ctx.flags);
  if (!resolved.ok) {
    fail("unknown_architecture", resolved.message, [...config.warnings]);
    return;
  }
  const { target } = resolved;
  const file = readDocument(target.path, config.docRoot);
  const warnings = [...config.warnings, ...file.warnings];
  if (!pathInside(target.baseDir, config.docRoot)) {
    fail("outside_root", outsideFolderMessage(target.baseDir), warnings);
    return;
  }
  if (file.outside) {
    fail("outside_root", outsideDocumentMessage(target.path), warnings);
    return;
  }
  if (!file.exists) {
    fail("architecture_missing", `${target.path} \u304C\u3042\u308A\u307E\u305B\u3093\u3002`, warnings);
    return;
  }
  const parsed = extractChecks(file.text);
  warnings.push(...parsed.warnings);
  if (!parsed.ok) {
    fail(parsed.reason, parsed.message, warnings);
    return;
  }
  const result = runChecks(target.baseDir, parsed.checks);
  if (!result.ok) {
    fail(result.reason, result.message, warnings);
    return;
  }
  emitResult("check", {
    ok: result.violations.length === 0,
    violations: result.violations,
    checked: result.checked,
    skipped: result.skipped,
    warnings
  });
  noteWarnings(warnings);
  for (const v of result.violations) {
    note(`${v.file}:${String(v.line)}: ${v.message}(${v.specifier})`);
  }
  if (result.violations.length > 0) process.exitCode = EXIT_VIOLATIONS;
}

// src/lib/file-lock.ts
import fs8 from "node:fs";
import path8 from "node:path";
var LOCK_RETRY_INTERVAL_MS = 50;
var LOCK_MAX_RETRIES = 20;
var LOCK_STALE_MS = 6e4;
var FileLockError = class extends Error {
  code = "lock_timeout";
  constructor(message) {
    super(message);
    this.name = "FileLockError";
  }
};
function lockPathFor(targetPath) {
  return `${targetPath}.lock`;
}
function sleepSync(ms) {
  const shared = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(shared, 0, 0, ms);
}
function errnoCode2(error) {
  return error?.code;
}
function tryCreateLock(lockPath) {
  try {
    const fd = fs8.openSync(lockPath, "wx");
    try {
      fs8.writeSync(fd, `${process.pid} ${(/* @__PURE__ */ new Date()).toISOString()}
`);
    } finally {
      fs8.closeSync(fd);
    }
    return true;
  } catch (error) {
    if (errnoCode2(error) === "EEXIST") return false;
    throw error;
  }
}
function statMtimeMs(lockPath) {
  try {
    return fs8.statSync(lockPath).mtimeMs;
  } catch {
    return null;
  }
}
function tryStealStaleLock(lockPath) {
  const mtimeMs = statMtimeMs(lockPath);
  if (mtimeMs === null) return tryCreateLock(lockPath);
  if (Date.now() - mtimeMs <= LOCK_STALE_MS) return false;
  try {
    fs8.unlinkSync(lockPath);
  } catch (error) {
    if (errnoCode2(error) !== "ENOENT") return false;
  }
  return tryCreateLock(lockPath);
}
function withFileLock(targetPath, fn) {
  const lockPath = lockPathFor(targetPath);
  try {
    fs8.mkdirSync(path8.dirname(lockPath), { recursive: true });
  } catch {
  }
  let acquired = tryCreateLock(lockPath);
  for (let attempt = 0; !acquired && attempt < LOCK_MAX_RETRIES; attempt++) {
    const mtimeMs = statMtimeMs(lockPath);
    if (mtimeMs !== null && Date.now() - mtimeMs > LOCK_STALE_MS) {
      acquired = tryStealStaleLock(lockPath);
      if (acquired) break;
    }
    sleepSync(LOCK_RETRY_INTERVAL_MS);
    acquired = tryCreateLock(lockPath);
  }
  if (!acquired) {
    throw new FileLockError(
      `${lockPath} \u306E\u30ED\u30C3\u30AF\u3092\u53D6\u5F97\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002\u4ED6\u306E\u30D7\u30ED\u30BB\u30B9\u304C\u66F8\u304D\u8FBC\u307F\u4E2D\u306E\u53EF\u80FD\u6027\u304C\u3042\u308A\u307E\u3059\u3002`
    );
  }
  try {
    return fn();
  } finally {
    try {
      fs8.rmSync(lockPath, { force: true });
    } catch {
    }
  }
}

// src/cli/commit.ts
function runCommit(ctx, spec) {
  const { command } = spec;
  const stagingId = stringFlag(ctx.flags, "staging-id");
  if (stagingId === void 0 || stagingId.trim() === "") {
    emitWriteFailure(
      command,
      "missing_staging_id",
      `--staging-id <id> \u304C\u5FC5\u8981\u3067\u3059\u3002${spec.stageHint}`,
      { written: false },
      EXIT_USAGE
    );
    return;
  }
  const config = loadConfig(ctx.cwd);
  const requested = ctx.flags.architecture === void 0 ? null : resolveTarget(config, ctx.flags);
  if (requested !== null && !requested.ok) {
    emitWriteFailure(
      command,
      "unknown_architecture",
      requested.message,
      { written: false, stagingId: stagingId.trim() },
      EXIT_USAGE
    );
    return;
  }
  const found = readStaging(config.docRoot, stagingId.trim());
  if (!found.ok) {
    emitWriteFailure(command, found.error, found.reason, {
      written: false,
      stagingId: stagingId.trim()
    });
    return;
  }
  const targetPath = found.record.targetPath;
  if (requested !== null && requested.target.path !== targetPath) {
    emitWriteFailure(
      command,
      "architecture_mismatch",
      `staging ${stagingId.trim()} \u306E\u66F8\u304D\u8FBC\u307F\u5148\u306F ${targetPath} \u3067\u3001--architecture \u306E ${requested.target.relative} \u3068\u4E00\u81F4\u3057\u307E\u305B\u3093\u3002`,
      { written: false, stagingId: stagingId.trim(), path: targetPath },
      EXIT_USAGE
    );
    return;
  }
  if (!pathInside(targetPath, config.docRoot)) {
    emitWriteFailure(
      command,
      "outside_root",
      outsideDocumentMessage(targetPath),
      {
        written: false,
        stagingId: stagingId.trim(),
        path: targetPath
      }
    );
    return;
  }
  let result;
  try {
    result = withFileLock(
      targetPath,
      () => commitStaging({
        projectRoot: config.docRoot,
        stagingId: stagingId.trim()
      })
    );
  } catch (error) {
    if (error instanceof FileLockError) {
      emitWriteFailure(command, error.code, error.message, {
        written: false,
        stagingId: stagingId.trim(),
        path: targetPath
      });
      return;
    }
    emitWriteFailure(command, "internal_error", messageOf(error), {
      written: false,
      stagingId: stagingId.trim(),
      path: targetPath
    });
    return;
  }
  if (!result.ok) {
    emitWriteFailure(command, result.error, result.reason, {
      written: false,
      stagingId: stagingId.trim(),
      path: targetPath
    });
    return;
  }
  noteWarnings(result.warnings);
  emitResult(command, {
    ok: true,
    written: true,
    path: result.path,
    bytesWritten: result.bytesWritten,
    stagingId: result.stagingId,
    kind: result.kind,
    meta: result.meta,
    warnings: [...config.warnings, ...result.warnings]
  });
}
function runCommitArchitecture(ctx) {
  runCommit(ctx, {
    command: "commit-architecture",
    stageHint: "stage-architecture \u304C\u8FD4\u3057\u305F stagingId \u3092\u6E21\u3057\u3066\u304F\u3060\u3055\u3044\u3002"
  });
}

// src/cli/config-file.ts
import fs9 from "node:fs";
import path9 from "node:path";
function runInitConfig(ctx) {
  const command = "init-config";
  const config = loadConfig(ctx.cwd);
  noteWarnings(config.warnings);
  let configCreated;
  try {
    configCreated = createConfigIfMissing(config.configPath);
  } catch (error) {
    emitWriteFailure(command, "write_failed", messageOf(error), {
      written: false
    });
    return;
  }
  emitResult(command, {
    ok: true,
    written: configCreated,
    configPath: config.configPath,
    configCreated,
    warnings: config.warnings
  });
}
function createConfigIfMissing(configPath) {
  let fd;
  try {
    fd = fs9.openSync(configPath, "wx");
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (fs9.existsSync(configPath)) return false;
    throw new Error(
      `${configPath} \u306B\u8AAD\u3081\u306A\u3044\u3082\u306E(\u5207\u308C\u305F symlink \u306A\u3069)\u304C\u3042\u308B\u305F\u3081\u3001\u8A2D\u5B9A\u30D5\u30A1\u30A4\u30EB\u3092\u4F5C\u308C\u307E\u305B\u3093\u3002`
    );
  }
  try {
    fs9.writeFileSync(fd, '{\n  "version": 1\n}\n');
  } catch (error) {
    try {
      fs9.closeSync(fd);
    } catch {
    }
    fs9.rmSync(configPath, { force: true });
    throw error;
  }
  fs9.closeSync(fd);
  return true;
}
function toPosix3(value) {
  return value.split(path9.sep).join("/");
}
function indentOf(raw) {
  const match = /\n([ \t]+)"/.exec(raw);
  if (match === null) return 2;
  return match[1].startsWith("	") ? "	" : match[1].length;
}
function withoutFolder(raw, docRoot, target) {
  const parsed = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return null;
  if (parsed.version !== void 0 && parsed.version !== 1) return null;
  const paths = parsed.paths;
  if (typeof paths !== "object" || paths === null || Array.isArray(paths))
    return null;
  const value = paths.architecture;
  const matches = (item) => typeof item === "string" && path9.resolve(docRoot, item.replace(/\\/g, "/")) === target;
  if (typeof value === "string") {
    if (!matches(value)) return null;
    delete paths.architecture;
  } else if (Array.isArray(value)) {
    const rest = value.filter((item) => !matches(item));
    if (rest.length === value.length) return null;
    if (rest.length === 0) delete paths.architecture;
    else paths.architecture = rest;
  } else {
    return null;
  }
  if (Object.keys(paths).length === 0) delete parsed.paths;
  return `${JSON.stringify(parsed, null, indentOf(raw))}
`;
}
function runMoveArchitecture(ctx) {
  const command = "move-architecture";
  const config = loadConfig(ctx.cwd);
  const from = stringFlag(ctx.flags, "from");
  if (from === void 0) {
    noteWarnings(config.warnings);
    emitWriteFailure(
      command,
      "invalid_option",
      "--from <\u76F8\u5BFE\u30D1\u30B9> \u304C\u5FC5\u8981\u3067\u3059\u3002",
      {},
      EXIT_USAGE
    );
    return;
  }
  const fromRelative = toPosix3(
    path9.relative(config.docRoot, path9.resolve(config.docRoot, from))
  );
  if (!config.migrationCandidates.includes(fromRelative)) {
    noteWarnings(config.warnings);
    emitWriteFailure(
      command,
      "not_a_candidate",
      `${fromRelative} \u306F\u79FB\u52D5\u306E\u5019\u88DC\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002\u5019\u88DC: ${config.migrationCandidates.join("\u30FB") || "\u7121\u3057"}`,
      { written: false, candidates: config.migrationCandidates }
    );
    return;
  }
  if (path9.extname(fromRelative).toLowerCase() !== ".md") {
    noteWarnings(config.warnings);
    emitWriteFailure(
      command,
      "not_markdown",
      `${fromRelative} \u306F Markdown(\u62E1\u5F35\u5B50 .md)\u3067\u306F\u306A\u3044\u305F\u3081\u79FB\u3057\u307E\u305B\u3093\u3002\u4E2D\u8EAB\u3092\u78BA\u304B\u3081\u3066\u304B\u3089\u624B\u3067 ${config.architectureRelative} \u3078\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002`,
      { written: false }
    );
    return;
  }
  let architectureIsLink = false;
  try {
    architectureIsLink = fs9.lstatSync(config.architecturePath).isSymbolicLink();
  } catch {
  }
  if (architectureIsLink && !pathInside(config.architecturePath, config.docRoot)) {
    noteWarnings(config.warnings);
    emitWriteFailure(
      command,
      "outside_root",
      outsideDocumentMessage(config.architecturePath),
      { written: false }
    );
    return;
  }
  if (fs9.existsSync(config.architecturePath)) {
    noteWarnings(config.warnings);
    emitWriteFailure(
      command,
      "architecture_exists",
      `${config.architectureRelative} \u304C\u65E2\u306B\u3042\u308A\u307E\u3059\u3002\u4E2D\u8EAB\u3092\u7A81\u304D\u5408\u308F\u305B\u3066 1 \u3064\u306B\u307E\u3068\u3081\u3066\u304B\u3089\u3001\u79FB\u52D5\u306E\u5143\u3092\u6D88\u3057\u3066\u304F\u3060\u3055\u3044\u3002`,
      { written: false }
    );
    return;
  }
  const source = path9.resolve(config.docRoot, fromRelative);
  const real = realFileInside(source, config.docRoot);
  if (real === null) {
    noteWarnings(config.warnings);
    emitWriteFailure(
      command,
      "source_outside_root",
      `${fromRelative} \u306E\u5B9F\u4F53\u304C\u30EA\u30DD\u30B8\u30C8\u30EA\u306E\u4E2D\u306E\u901A\u5E38\u306E\u30D5\u30A1\u30A4\u30EB\u3067\u306F\u3042\u308A\u307E\u305B\u3093\u3002\u4E2D\u8EAB\u3092\u78BA\u304B\u3081\u3066\u304B\u3089\u624B\u3067 ${config.architectureRelative} \u3078\u79FB\u3057\u3066\u304F\u3060\u3055\u3044\u3002`,
      { written: false }
    );
    return;
  }
  let nextConfig = null;
  try {
    if (fs9.existsSync(config.configPath)) {
      nextConfig = withoutFolder(
        readConfigText(config.configPath, config.docRoot),
        config.docRoot,
        source
      );
    }
  } catch {
    nextConfig = null;
  }
  try {
    fs9.copyFileSync(real, config.architecturePath, fs9.constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== "EEXIST") {
      try {
        fs9.rmSync(config.architecturePath, { force: true });
      } catch {
      }
    }
    noteWarnings(config.warnings);
    emitWriteFailure(command, "write_failed", messageOf(error), {
      written: false
    });
    return;
  }
  try {
    fs9.unlinkSync(source);
  } catch (error) {
    emitWriteFailure(
      command,
      "source_remove_failed",
      `\u6587\u66F8\u306F ${config.architectureRelative} \u3078\u5199\u3057\u307E\u3057\u305F\u304C\u3001\u5143\u306E ${fromRelative} \u3092\u6D88\u305B\u307E\u305B\u3093\u3067\u3057\u305F: ${messageOf(error)}`,
      { written: true, from: fromRelative, to: config.architectureRelative }
    );
    return;
  }
  let configUpdated = false;
  if (nextConfig !== null) {
    try {
      writeFileAtomic(config.configPath, nextConfig);
      configUpdated = true;
    } catch (error) {
      emitWriteFailure(
        command,
        "config_write_failed",
        `\u6587\u66F8\u306F ${config.architectureRelative} \u3078\u79FB\u3057\u307E\u3057\u305F\u304C\u3001${config.configPath} \u306E paths.architecture \u304B\u3089 ${fromRelative} \u3092\u5916\u305B\u307E\u305B\u3093\u3067\u3057\u305F: ${messageOf(error)}`,
        { written: true, from: fromRelative, to: config.architectureRelative }
      );
      return;
    }
  }
  const after = loadConfig(ctx.cwd);
  noteWarnings(after.warnings);
  const stillListed = after.folderArchitecturePaths.includes(source);
  emitResult(command, {
    ok: true,
    written: true,
    from: fromRelative,
    to: config.architectureRelative,
    configUpdated,
    stillListed,
    warnings: after.warnings
  });
}

// src/cli/get.ts
import fs10 from "node:fs";
import path11 from "node:path";

// src/cli/paths.ts
import path10 from "node:path";
import { fileURLToPath } from "node:url";
function metatronCliPath() {
  const here = fileURLToPath(import.meta.url);
  if (path10.basename(here) === "metatron.mjs") return here;
  const pluginRoot = path10.resolve(path10.dirname(here), "..", "..");
  return path10.join(pluginRoot, "scripts", "metatron.mjs");
}
function commandLine(args) {
  return `node ${metatronCliPath()} ${args}`;
}
var INPUT_SCHEMAS = {
  "stage-architecture": {
    input: "{ sections: [{ heading, body } | { heading, remove: true }], reason? }",
    headings: [...ARCHITECTURE_HEADINGS],
    note: "remove: true \u306E\u524A\u9664\u306F\u898B\u51FA\u3057\u8A31\u53EF\u30EA\u30B9\u30C8\u306E\u5236\u9650\u3092\u53D7\u3051\u307E\u305B\u3093(body \u3068\u306E\u540C\u6642\u6307\u5B9A\u306F\u62D2\u5426)\u3002\u66F8\u304D\u8FBC\u307F\u306F commit-architecture --staging-id <id>\u3002"
  }
};
var USAGE_LINES = [
  "usage: node <plugin-root>/scripts/metatron.mjs <subcommand> [options]",
  "",
  "\u8AAD\u307F\u53D6\u308A(\u5E38\u306B exit 0):",
  "  get config",
  "  get architecture [--section <\u898B\u51FA\u3057>] [--architecture <path>]",
  "  get domains [--architecture <path>]",
  "  scan [--architecture <path>]",
  "  diff-architecture [--architecture <path>]",
  "",
  "\u6BB5\u968E(\u62D2\u5426\u306F\u975E 0):",
  "  stage-architecture --input <path> [--architecture <path>]",
  "",
  "\u66F8\u304D\u8FBC\u307F(\u62D2\u5426\u30FB\u5931\u6557\u306F\u975E 0):",
  "  commit-architecture --staging-id <id> [--architecture <path>]",
  "  init-config",
  "  move-architecture --from <path>",
  "",
  "\u691C\u67FB(\u9055\u53CD 1\u3001\u5B9A\u7FA9\u3084\u8D70\u67FB\u306E\u554F\u984C 2\u3001\u5185\u90E8\u30A8\u30E9\u30FC 3):",
  "  check [--architecture <path>]"
];

// src/cli/get.ts
function configOf(cwd) {
  return loadConfig(cwd);
}
function targetOf(command, config, ctx) {
  const result = resolveTarget(config, ctx.flags);
  if (result.ok) return result.target;
  emitReadFailure(command, "unknown_architecture", result.message, {
    warnings: config.warnings
  });
  return null;
}
function runGetConfig(ctx) {
  const command = "get config";
  const config = configOf(ctx.cwd);
  const architecture = readDocument(config.architecturePath, config.docRoot);
  const presence = (p) => {
    const outside = !pathInside(p, config.docRoot) || fs10.existsSync(p) && realFileInside(p, config.docRoot) === null;
    return { exists: !outside && fs10.existsSync(p), outside };
  };
  const folderArchitectures = config.folderArchitecturePaths.map((p) => ({
    path: p,
    relative: path11.relative(config.docRoot, p).split(path11.sep).join("/"),
    ...presence(p)
  }));
  const warnings = [
    ...config.warnings,
    ...architecture.warnings,
    ...[
      ...architecture.outside ? [config.architecturePath] : [],
      ...folderArchitectures.filter((d) => d.outside).map((d) => d.path)
    ].map(outsideDocumentMessage)
  ];
  noteWarnings(warnings);
  emitResult(command, {
    ok: true,
    docRoot: config.docRoot,
    configPath: config.configPath,
    configExists: config.configExists,
    architecture: {
      path: config.architecturePath,
      relative: config.architectureRelative,
      exists: presence(config.architecturePath).exists,
      outside: architecture.outside
    },
    // 移動を促す警告の候補。move-architecture --from に渡す。
    migrationCandidates: config.migrationCandidates,
    // paths.architecture に挙げたフォルダごとの文書。移した後に残った要素を見つけるのにも使う。
    folderArchitectures: folderArchitectures.map(
      ({ relative, exists, outside }) => ({
        relative,
        exists,
        outside
      })
    ),
    cli: {
      path: metatronCliPath(),
      stageArchitecture: commandLine("stage-architecture --input <path>"),
      commitArchitecture: commandLine("commit-architecture --staging-id <id>"),
      initConfig: commandLine("init-config"),
      moveArchitecture: commandLine("move-architecture --from <path>")
    },
    inputSchemas: INPUT_SCHEMAS,
    warnings
  });
}
function runGetArchitecture(ctx) {
  const command = "get architecture";
  const config = configOf(ctx.cwd);
  const target = targetOf(command, config, ctx);
  if (target === null) return;
  const file = readDocument(target.path, config.docRoot);
  const doc = parseArchitectureForRead(file.text);
  const warnings = [
    ...config.warnings,
    ...file.warnings,
    ...file.outside ? [] : doc.warnings
  ];
  noteWarnings(warnings);
  const section = stringFlag(ctx.flags, "section");
  if (file.outside) {
    emitReadFailure(
      command,
      "outside_root",
      outsideDocumentMessage(target.path),
      {
        path: target.path,
        exists: false,
        section: section ?? null,
        warnings
      }
    );
    return;
  }
  if (!file.exists) {
    emitReadFailure(
      command,
      "not_created",
      `${target.path} \u306F\u672A\u4F5C\u6210\u3067\u3059\u3002stage-architecture${target.path === config.architecturePath ? "" : ` --architecture ${target.relative}`} \u3067\u65B0\u898F\u4F5C\u6210\u306E diff \u3092\u53D6\u5F97\u3067\u304D\u307E\u3059\u3002`,
      {
        path: target.path,
        exists: false,
        section: section ?? null,
        warnings
      }
    );
    return;
  }
  if (section !== void 0) {
    const found = findSection(doc, section.trim());
    if (found === void 0) {
      emitReadFailure(
        command,
        "section_not_found",
        `\u30BB\u30AF\u30B7\u30E7\u30F3\u300C${section}\u300D\u306F ${target.path} \u306B\u3042\u308A\u307E\u305B\u3093\u3002`,
        {
          path: target.path,
          exists: true,
          section,
          headings: doc.sections.map((s) => s.heading),
          warnings
        }
      );
      return;
    }
    emitResult(command, {
      ok: true,
      path: target.path,
      exists: true,
      section: {
        heading: found.heading,
        body: found.body,
        raw: found.raw
      },
      warnings
    });
    return;
  }
  const lineCount = countArchitectureLines(file.text);
  const lineWarning = lineLimitWarning(lineCount);
  if (lineWarning !== null) {
    warnings.push(lineWarning);
    noteWarnings([lineWarning]);
  }
  emitResult(command, {
    ok: true,
    path: target.path,
    exists: true,
    lineCount,
    lineLimit: ARCHITECTURE_LINE_LIMIT,
    eol: doc.eol === "\r\n" ? "crlf" : "lf",
    preamble: doc.preamble,
    headings: doc.sections.map((s) => s.heading),
    sections: doc.sections.map((s) => ({ heading: s.heading, body: s.body })),
    text: file.text,
    warnings
  });
}
function runGetDomains(ctx) {
  const command = "get domains";
  const config = configOf(ctx.cwd);
  const target = targetOf(command, config, ctx);
  if (target === null) return;
  const file = readDocument(target.path, config.docRoot);
  const result = extractDomains(file.text);
  const warnings = [
    ...config.warnings,
    ...file.warnings,
    ...file.outside ? [] : result.warnings
  ];
  noteWarnings(warnings);
  if (file.outside) {
    emitReadFailure(
      command,
      "outside_root",
      outsideDocumentMessage(target.path),
      {
        path: target.path,
        exists: false,
        reason: "outside_root",
        domains: null,
        warnings
      }
    );
    return;
  }
  if (!result.ok) {
    emitReadFailure(
      command,
      result.reason ?? "block_not_found",
      result.message ?? "\u30C9\u30E1\u30A4\u30F3\u30DE\u30C3\u30D7\u3092\u8AAD\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002",
      {
        path: target.path,
        exists: file.exists,
        reason: result.reason,
        domains: null,
        warnings
      }
    );
    return;
  }
  emitResult(command, {
    ok: true,
    path: target.path,
    exists: file.exists,
    reason: null,
    domains: result.domains,
    warnings
  });
}
var GET_TARGETS = ["config", "architecture", "domains"];
function runGet(target, ctx) {
  const command = target === void 0 ? "get" : `get ${target}`;
  try {
    switch (target) {
      case "config":
        runGetConfig(ctx);
        return;
      case "architecture":
        runGetArchitecture(ctx);
        return;
      case "domains":
        runGetDomains(ctx);
        return;
      default:
        emitReadFailure(
          command,
          "unknown_target",
          `get \u306E\u5BFE\u8C61\u306F ${GET_TARGETS.join(" / ")} \u306E\u3044\u305A\u308C\u304B\u3067\u3059(\u53D7\u9818: ${JSON.stringify(target ?? null)})\u3002`,
          { targets: GET_TARGETS }
        );
        return;
    }
  } catch (error) {
    emitReadFailure(command, "internal_error", messageOf(error));
  }
}

// src/cli/diff.ts
var MAX_DIFF_LINES = 1500;
var DEFAULT_CONTEXT = 3;
function diffOps(a, b) {
  const n = a.length;
  const m = b.length;
  const width = m + 1;
  const lcs = new Int32Array((n + 1) * width);
  for (let i2 = n - 1; i2 >= 0; i2--) {
    for (let j2 = m - 1; j2 >= 0; j2--) {
      lcs[i2 * width + j2] = a[i2] === b[j2] ? lcs[(i2 + 1) * width + (j2 + 1)] + 1 : Math.max(lcs[(i2 + 1) * width + j2], lcs[i2 * width + (j2 + 1)]);
    }
  }
  const entries = [];
  let i = 0;
  let j = 0;
  const push = (kind, line) => {
    if (kind === "eq") {
      entries.push({ kind, line, aNo: i + 1, bNo: j + 1 });
    } else if (kind === "del") {
      entries.push({ kind, line, aNo: i + 1, bNo: 0 });
    } else {
      entries.push({ kind, line, aNo: 0, bNo: j + 1 });
    }
  };
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push("eq", a[i]);
      i++;
      j++;
    } else if (lcs[(i + 1) * width + j] >= lcs[i * width + (j + 1)]) {
      push("del", a[i]);
      i++;
    } else {
      push("add", b[j]);
      j++;
    }
  }
  while (i < n) {
    push("del", a[i]);
    i++;
  }
  while (j < m) {
    push("add", b[j]);
    j++;
  }
  return entries;
}
function unifiedDiff(beforeText, afterText, options = {}) {
  const context = options.context ?? DEFAULT_CONTEXT;
  const fromLabel = options.fromLabel ?? "a";
  const toLabel = options.toLabel ?? "b";
  const a = splitTextLines(beforeText);
  const b = splitTextLines(afterText);
  const base = {
    truncated: false,
    truncatedReason: null,
    beforeLines: a.length,
    afterLines: b.length,
    maxLines: MAX_DIFF_LINES
  };
  if (a.length === 0 && b.length === 0) return { ...base, unified: "" };
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
    const reason = `\u884C\u6570\u304C\u4E0A\u9650 ${MAX_DIFF_LINES} \u3092\u8D85\u3048\u305F\u305F\u3081 unified diff \u3092\u7701\u7565\u3057\u305F(${a.length} \u884C \u2192 ${b.length} \u884C)\u3002sections \u306E before / after \u304B\u3089\u63D0\u793A\u3059\u308B\u3053\u3068\u3002`;
    return {
      ...base,
      unified: `(\u5DEE\u5206\u3092\u7701\u7565\u3057\u307E\u3057\u305F: ${reason})`,
      truncated: true,
      truncatedReason: reason
    };
  }
  const entries = diffOps(a, b);
  const changed = entries.map((e) => e.kind !== "eq");
  if (!changed.includes(true)) return { ...base, unified: "" };
  const hunks = [];
  let idx = 0;
  while (idx < entries.length) {
    if (!changed[idx]) {
      idx++;
      continue;
    }
    const start = Math.max(0, idx - context);
    let last = idx;
    let k = idx + 1;
    while (k < entries.length) {
      if (changed[k]) {
        last = k;
        k++;
        continue;
      }
      let run = k;
      while (run < entries.length && !changed[run]) run++;
      if (run < entries.length && run - k <= context * 2) {
        k = run;
        continue;
      }
      break;
    }
    const end = Math.min(entries.length - 1, last + context);
    hunks.push({ start, end });
    idx = end + 1;
  }
  const out = [`--- ${fromLabel}`, `+++ ${toLabel}`];
  for (const hunk of hunks) {
    const slice = entries.slice(hunk.start, hunk.end + 1);
    let aStart = 0;
    let bStart = 0;
    let aCount = 0;
    let bCount = 0;
    for (const entry of slice) {
      if (entry.kind !== "add") {
        if (aStart === 0) aStart = entry.aNo;
        aCount++;
      }
      if (entry.kind !== "del") {
        if (bStart === 0) bStart = entry.bNo;
        bCount++;
      }
    }
    out.push(`@@ -${aStart},${aCount} +${bStart},${bCount} @@`);
    for (const entry of slice) {
      const prefix = entry.kind === "eq" ? " " : entry.kind === "del" ? "-" : "+";
      out.push(`${prefix}${entry.line}`);
    }
  }
  return { ...base, unified: out.join("\n") };
}

// src/cli/stage.ts
function keyed(body) {
  const seen = /* @__PURE__ */ new Map();
  return splitSubsections(body ?? "").map((sub) => {
    const name = sub.heading ?? "";
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return {
      key: `${sub.heading === null ? "n" : "h"}${n}:${name}`,
      body: sub.body,
      line: sub.line,
      heading: sub.heading
    };
  });
}
function wholeSection(section, beforeBody, afterBody) {
  const diff = unifiedDiff(beforeBody ?? "", afterBody ?? "", {
    fromLabel: `${section} (\u73FE\u884C)`,
    toLabel: `${section} (stage)`
  });
  return [
    {
      heading: null,
      before: beforeBody,
      after: afterBody,
      changed: true,
      unified: diff.unified,
      truncated: diff.truncated
    }
  ];
}
function subsectionDiffs(section, beforeBody, afterBody) {
  const before = keyed(beforeBody);
  const after = keyed(afterBody);
  const keys = (list) => list.map((s) => s.key).join("\0");
  if (keys(before) !== keys(after))
    return wholeSection(section, beforeBody, afterBody);
  const last = after.length - 1;
  const result = after.map((a, i) => {
    const b = before[i];
    const text = (s) => `${s.line ?? ""}
${i === last ? s.body.replace(/\n+$/, "") : s.body}`;
    const changed = text(b) !== text(a);
    const label = a.heading ?? "(\u5192\u982D)";
    const diff = changed ? unifiedDiff(b.body, a.body, {
      fromLabel: `${section} / ${label} (\u73FE\u884C)`,
      toLabel: `${section} / ${label} (stage)`
    }) : null;
    return {
      heading: a.heading,
      before: b.body,
      after: a.body,
      changed,
      unified: diff?.unified ?? "",
      truncated: diff?.truncated ?? false
    };
  });
  const strip = (s) => s === null ? null : s.replace(/\n+$/, "");
  if (!result.some((s) => s.changed) && strip(beforeBody) !== strip(afterBody))
    return wholeSection(section, beforeBody, afterBody);
  return result;
}
function sectionDiffs(beforeText, afterText, headings) {
  const before = parseArchitectureForRead(beforeText);
  const after = parseArchitectureForRead(afterText);
  return headings.map((entry) => {
    const b = findSection(before, entry.heading)?.body ?? null;
    const a = findSection(after, entry.heading)?.body ?? null;
    return {
      heading: entry.heading,
      mode: entry.mode,
      before: b,
      after: a,
      subsections: subsectionDiffs(entry.heading, b, a)
    };
  });
}
function diffPayload(diff, sections) {
  return {
    unified: diff.unified,
    truncated: diff.truncated,
    truncatedReason: diff.truncatedReason,
    beforeLines: diff.beforeLines,
    afterLines: diff.afterLines,
    maxLines: diff.maxLines,
    sections
  };
}
function withTruncationNote(diff, reminder) {
  if (!diff.truncated) return reminder;
  return `${reminder} \u306A\u304A unified diff \u306F\u7701\u7565\u3055\u308C\u3066\u3044\u308B(diff.truncated)\u3002diff.sections[].subsections \u304B\u3089\u5C0F\u898B\u51FA\u3057\u3054\u3068\u306B\u63D0\u793A\u3059\u308B\u3053\u3068\u3002\u7701\u7565\u3055\u308C\u305F\u307E\u307E\u627F\u8A8D\u3092\u6C42\u3081\u306A\u3044\u3002`;
}
function runStageArchitecture(ctx) {
  const command = "stage-architecture";
  const input = loadInputJson(ctx.flags);
  if (!input.ok) {
    emitWriteFailure(
      command,
      input.error,
      input.message,
      { valid: false },
      EXIT_USAGE
    );
    return;
  }
  if (!isPlainObject4(input.value)) {
    emitWriteFailure(
      command,
      "invalid_input",
      `${input.source} \u306E\u30C8\u30C3\u30D7\u30EC\u30D9\u30EB\u306F { sections: [{ heading, body } | { heading, remove: true }] } \u306E\u30AA\u30D6\u30B8\u30A7\u30AF\u30C8\u3067\u3042\u308B\u5FC5\u8981\u304C\u3042\u308A\u307E\u3059\u3002`,
      { valid: false },
      EXIT_USAGE
    );
    return;
  }
  const config = loadConfig(ctx.cwd);
  const resolved = resolveTarget(config, ctx.flags);
  if (!resolved.ok) {
    emitWriteFailure(
      command,
      "unknown_architecture",
      resolved.message,
      { valid: false, stagingId: null },
      EXIT_USAGE
    );
    return;
  }
  const { target } = resolved;
  const file = readDocument(target.path, config.docRoot);
  if (file.outside) {
    emitWriteFailure(
      command,
      "outside_root",
      outsideDocumentMessage(target.path),
      { valid: false, stagingId: null, path: target.path }
    );
    return;
  }
  if (!file.exists && file.warnings.length > 0) {
    emitWriteFailure(
      command,
      "write_failed",
      `${target.path} \u3092\u8AAD\u3081\u306A\u3044\u305F\u3081\u3001stage \u3057\u307E\u305B\u3093\u3002\u6A29\u9650\u3092\u78BA\u304B\u3081\u3066\u304F\u3060\u3055\u3044\u3002`,
      {
        valid: false,
        stagingId: null,
        path: target.path,
        warnings: file.warnings
      }
    );
    return;
  }
  const rawSections = input.value.sections;
  const reason = input.value.reason;
  const changes = rawSections;
  const update = prepareArchitectureUpdate(file.text, changes);
  const warnings = [...config.warnings, ...file.warnings, ...update.warnings];
  noteWarnings(warnings);
  if (!update.ok) {
    emitWriteFailure(command, update.error, update.message, {
      valid: false,
      stagingId: null,
      path: target.path,
      warnings
    });
    return;
  }
  const staged = createStaging({
    projectRoot: config.docRoot,
    kind: "architecture",
    targetPath: target.path,
    nextContent: update.text,
    baseHash: file.hash,
    meta: {
      applied: update.applied,
      reason: typeof reason === "string" ? reason : null
    }
  });
  if (!staged.ok) {
    emitWriteFailure(command, staged.error, staged.reasons.join(" / "), {
      valid: false,
      stagingId: null,
      path: target.path,
      warnings
    });
    return;
  }
  const diff = unifiedDiff(file.text, update.text, {
    fromLabel: `${target.relative} (\u73FE\u884C)`,
    toLabel: `${target.relative} (stage)`
  });
  const lineCount = countArchitectureLines(update.text);
  const lineWarning = lineLimitWarning(lineCount);
  if (lineWarning !== null) {
    warnings.push(lineWarning);
    noteWarnings([lineWarning]);
  }
  emitResult(command, {
    ok: true,
    valid: true,
    stagingId: staged.stagingId,
    path: target.path,
    baseExists: file.exists,
    created: update.created,
    applied: update.applied,
    lineCount,
    lineLimit: ARCHITECTURE_LINE_LIMIT,
    diff: diffPayload(
      diff,
      sectionDiffs(file.text, update.text, update.applied)
    ),
    expiresAt: new Date(staged.expiresAt).toISOString(),
    warnings,
    next: commandLine(`commit-architecture --staging-id ${staged.stagingId}`),
    reminder: withTruncationNote(
      diff,
      "diff.sections[].subsections \u306E changed \u306A\u8981\u7D20\u3092\u5C0F\u898B\u51FA\u3057\u3054\u3068\u306B\u5168\u6587\u63D0\u793A\u3057\u3001\u5358\u4F4D\u3054\u3068\u306B\u30E6\u30FC\u30B6\u30FC\u306E\u627F\u8A8D\u3092\u5F97\u308B\u307E\u3067 commit-architecture \u3092\u5B9F\u884C\u3057\u306A\u3044\u3053\u3068\u3002CLI \u306F\u627F\u8A8D\u306E\u6709\u7121\u3092\u5224\u5B9A\u3067\u304D\u306A\u3044\u3002"
    )
  });
}

// src/cli/main.ts
var READ_SUBCOMMANDS = /* @__PURE__ */ new Set(["get", "scan", "diff-architecture"]);
var WRITE_SUBCOMMANDS = /* @__PURE__ */ new Set([
  "stage-architecture",
  "commit-architecture",
  "init-config",
  "move-architecture"
]);
var CHECK_SUBCOMMANDS = /* @__PURE__ */ new Set(["check"]);
function emitUsage(command, message, exitCode) {
  emitResult(command, {
    ok: false,
    error: "unknown_subcommand",
    message,
    subcommands: [
      ...READ_SUBCOMMANDS,
      ...WRITE_SUBCOMMANDS,
      ...CHECK_SUBCOMMANDS
    ]
  });
  for (const line of USAGE_LINES) note(line);
  process.exitCode = exitCode;
}
function main(argv, cwd = process.cwd()) {
  const { positionals, flags, errors } = parseArgs(argv);
  const subcommand = positionals[0];
  const isRead = subcommand !== void 0 && READ_SUBCOMMANDS.has(subcommand);
  const isWrite = subcommand !== void 0 && WRITE_SUBCOMMANDS.has(subcommand);
  const isCheck = subcommand !== void 0 && CHECK_SUBCOMMANDS.has(subcommand);
  if (subcommand === void 0 || !isRead && !isWrite && !isCheck) {
    emitUsage(
      "metatron",
      subcommand === void 0 ? "\u30B5\u30D6\u30B3\u30DE\u30F3\u30C9\u3092\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044\u3002" : `\u4E0D\u660E\u306A\u30B5\u30D6\u30B3\u30DE\u30F3\u30C9: ${subcommand}`,
      EXIT_USAGE
    );
    return;
  }
  if (errors.length > 0) {
    const message = errors.join(" / ");
    if (isRead) {
      emitReadFailure(subcommand, "invalid_option", message);
    } else {
      emitWriteFailure(subcommand, "invalid_option", message, {}, EXIT_USAGE);
    }
    return;
  }
  const ctx = { flags, cwd };
  try {
    switch (subcommand) {
      case "get":
        runGet(positionals[1], ctx);
        return;
      case "scan":
        runScan(ctx);
        return;
      case "diff-architecture":
        runDiffArchitecture(ctx);
        return;
      case "init-config":
        runInitConfig(ctx);
        return;
      case "move-architecture":
        runMoveArchitecture(ctx);
        return;
      case "stage-architecture":
        runStageArchitecture(ctx);
        return;
      case "commit-architecture":
        runCommitArchitecture(ctx);
        return;
      case "check":
        runCheck(ctx);
        return;
      default:
        emitUsage("metatron", `\u4E0D\u660E\u306A\u30B5\u30D6\u30B3\u30DE\u30F3\u30C9: ${subcommand}`, EXIT_USAGE);
        return;
    }
  } catch (error) {
    if (isRead) {
      emitReadFailure(subcommand, "internal_error", messageOf(error));
      return;
    }
    if (isCheck) {
      emitWriteFailure(
        subcommand,
        "internal_error",
        messageOf(error),
        {},
        EXIT_INTERNAL
      );
      return;
    }
    emitWriteFailure(subcommand, "internal_error", messageOf(error), {
      written: false
    });
  }
}

// src/metatron-cli.ts
main(process.argv.slice(2));
