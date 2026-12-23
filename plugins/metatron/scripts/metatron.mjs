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
    if (error.code === "ELOOP")
      return null;
    throw error;
  }
  try {
    const opened = fs.fstatSync(fd, { bigint: true });
    if (!opened.isFile() || !isOpenedAt(real, fd, opened))
      return null;
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
function isOpenedAt(real, fd, opened) {
  try {
    const now = fs.statSync(real, { bigint: true });
    return now.dev === opened.dev && now.ino === opened.ino && fs.realpathSync(real) === real && (process.platform !== "linux" || fs.readlinkSync(`/proc/self/fd/${fd}`) === real);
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
    if (segment === "" || segment === ".")
      continue;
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
    if (linkRoot !== "")
      resolved = path.resolve(linkRoot);
    const parts = link.slice(linkRoot.length).split(LINK_SEPARATOR);
    for (let k = parts.length - 1;k >= 0; k--)
      pending.push(parts[k]);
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
var MAX_CHECK_FILES = 20000;
var ECMASCRIPT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs"
]);
var SKIPPED_DIRECTORIES = new Set(["node_modules", ".git"]);
var CAPTURE_RE = /^<([A-Za-z][A-Za-z0-9_-]*)>$/;
function globError(glob, allowCaptures) {
  if (glob === "")
    return "空の glob は書けません。";
  if (glob.startsWith("/"))
    return `glob「${glob}」は / で始められません。`;
  const segments = glob.split("/");
  if (segments.includes(".."))
    return `glob「${glob}」に .. の区間は書けません。`;
  if (segments.some((segment) => segment === "" || segment === ".")) {
    return `glob「${glob}」に空の区間か . の区間があります。`;
  }
  const seen = new Set;
  for (const segment of segments) {
    if (!segment.includes("<") && !segment.includes(">"))
      continue;
    const match = CAPTURE_RE.exec(segment);
    if (match === null) {
      return `glob「${glob}」の <名前> は区間の全体を占める必要があります。`;
    }
    if (!allowCaptures)
      return `glob「${glob}」には <名前> を置けません。`;
    if (seen.has(match[1])) {
      return `glob「${glob}」に <${match[1]}> が 2 回あります。`;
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
  for (let i = 0;i < segments.length; i++) {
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
    if (i > 0 && segments[i - 1] !== "**")
      re += "/";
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
    return capture === null ? segment : `\x00${capture[1]}\x00`;
  });
  const compiled = compileGlob(segments.join("/"));
  let source = compiled.re.source;
  for (const [name, value] of Object.entries(values)) {
    source = source.split(escapeRe(`\x00${name}\x00`)).join(escapeRe(value));
  }
  return new RegExp(source);
}
function literalPrefix(glob) {
  const out = [];
  for (const segment of glob.split("/")) {
    if (/[*?<>]/.test(segment))
      break;
    out.push(segment);
  }
  return out.join("/");
}
function isStringArray(value, allowEmpty) {
  return Array.isArray(value) && (allowEmpty || value.length > 0) && value.every((v) => typeof v === "string");
}
function validateCheck(value, index, ids) {
  const at = `${String(index + 1)} 件目の検査`;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, message: `${at}がオブジェクトではありません。` };
  }
  const v = value;
  if (typeof v.id !== "string" || v.id === "") {
    return { ok: false, message: `${at}の id が空か文字列ではありません。` };
  }
  if (ids.has(v.id)) {
    return { ok: false, message: `id「${v.id}」が重複しています。` };
  }
  ids.add(v.id);
  if (v.kind !== "no-import") {
    return {
      ok: false,
      message: `検査「${v.id}」の kind「${String(v.kind)}」は未知です。使えるのは no-import だけです。`
    };
  }
  if (typeof v.message !== "string" || v.message === "") {
    return { ok: false, message: `検査「${v.id}」の message がありません。` };
  }
  if (!isStringArray(v.from, false) || !isStringArray(v.to, false)) {
    return {
      ok: false,
      message: `検査「${v.id}」の from と to は 1 要素以上の文字列の配列にしてください。`
    };
  }
  for (const key of ["exceptFrom", "exceptTo"]) {
    if (v[key] !== undefined && !isStringArray(v[key], true)) {
      return {
        ok: false,
        message: `検査「${v.id}」の ${key} は文字列の配列にしてください。`
      };
    }
  }
  const exceptFrom = v.exceptFrom ?? [];
  const exceptTo = v.exceptTo ?? [];
  let bound = null;
  for (const glob of v.from) {
    const error = globError(glob, true);
    if (error !== null)
      return { ok: false, message: `検査「${v.id}」: ${error}` };
    const names = [...compileGlob(glob).names].sort();
    if (bound !== null && bound.join("/") !== names.join("/")) {
      return {
        ok: false,
        message: `検査「${v.id}」の from の各要素は同じ組の <名前> を持つ必要があります。`
      };
    }
    bound = names;
  }
  for (const glob of v.to) {
    const error = globError(glob, false);
    if (error !== null)
      return { ok: false, message: `検査「${v.id}」: ${error}` };
  }
  for (const glob of [...exceptFrom, ...exceptTo]) {
    const error = globError(glob, true);
    if (error !== null)
      return { ok: false, message: `検査「${v.id}」: ${error}` };
    for (const name of compileGlob(glob).names) {
      if (!(bound ?? []).includes(name)) {
        return {
          ok: false,
          message: `検査「${v.id}」の <${name}> は from で覚えていません。`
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
      message: `\`${CHECKS_MARKER}\` ブロックが有効な JSON ではありません。`
    };
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return {
      ok: false,
      reason: "invalid_checks",
      message: `\`${CHECKS_MARKER}\` のトップレベルは 1 件以上の要素を持つ配列にしてください。`
    };
  }
  const ids = new Set;
  const checks = [];
  for (let i = 0;i < parsed.length; i++) {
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
    for (let i = from;i < to; i++)
      if (out[i] !== `
`)
        out[i] = fill;
  };
  if (out[0] === "\uFEFF")
    out[0] = " ";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      const end = text.indexOf(`
`, i);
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
      while (j < text.length && text[j] !== "`")
        j += text[j] === "\\" ? 2 : 1;
      const stop = Math.min(j + 1, text.length);
      blank(i, stop, " ");
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== `
`) {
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
  for (let i = 0;i < index; i++)
    if (text.charCodeAt(i) === 10)
      line++;
  return line;
}
function extractImports(text) {
  const masked = maskSource(text);
  const found = new Map;
  for (const re of [FROM_RE, BARE_RE, CALL_RE]) {
    re.lastIndex = 0;
    for (let m = re.exec(masked);m !== null; m = re.exec(masked)) {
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
      if (SKIPPED_DIRECTORIES.has(entry.name))
        continue;
      const result = walk(root, rel, out);
      if (result !== "ok")
        return result;
    } else if (entry.isFile()) {
      out.push(rel);
      if (out.length > MAX_CHECK_FILES)
        return "too_many";
    }
  }
  return "ok";
}
function startDirectories(globs) {
  const prefixes = [...new Set(globs.map(literalPrefix))].sort();
  return prefixes.filter((p) => !prefixes.some((q) => q !== p && (q === "" || p.startsWith(`${q}/`))));
}
function runChecks(root, checks) {
  const violations = [];
  const checkedFiles = new Set;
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
          message: `検査「${check.id}」の走査の開始点 ${start} が docRoot の外を指しています。`
        };
      }
      if (stat.isFile()) {
        files.push(start);
        continue;
      }
      if (!stat.isDirectory())
        continue;
      const walked = walk(root, start, files);
      if (walked === "too_many") {
        return {
          ok: false,
          reason: "too_many_files",
          message: `検査「${check.id}」の走査が ${String(MAX_CHECK_FILES)} 件を超えたため打ち切りました。from の glob を固定の接頭辞で絞ってください。`
        };
      }
      if (walked === "unreadable") {
        return {
          ok: false,
          reason: "unreadable",
          message: `検査「${check.id}」の走査で読めないディレクトリがありました。権限を確かめてください。`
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
        if (m === null)
          continue;
        values = {};
        glob.names.forEach((name, i) => {
          if (values !== null)
            values[name] = m[i + 1];
        });
        break;
      }
      if (values === null)
        continue;
      const bound = values;
      if (check.exceptFrom.some((g) => bindGlob(g, bound).test(file)))
        continue;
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
          message: `検査「${check.id}」の対象 ${file} を読めませんでした。`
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
        if (!relative)
          continue;
        const target = toPosix(path2.normalize(path2.join(path2.dirname(file), imp.specifier)));
        if (target === ".." || target.startsWith("../"))
          continue;
        if (!toRes.some((re) => re.test(target)))
          continue;
        if (exceptToRes.some((re) => re.test(target)))
          continue;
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
        message: outsideFiles > 0 ? `検査「${check.id}」の from に一致するファイルは、実体が検査の基準のフォルダの外にあるか消えたため、${String(outsideFiles)} 件とも読みませんでした。` : `検査「${check.id}」の from に一致する ECMAScript のファイルがありません。glob が古くなっていないか確かめてください。`
      };
    }
  }
  violations.sort((a, b) => a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1);
  return { ok: true, violations, checked: checkedFiles.size, skipped };
}

// src/lib/architecture.ts
var ARCHITECTURE_TITLE = "# ARCHITECTURE";
var ARCHITECTURE_HEADINGS = [
  "システム概要",
  "技術スタック",
  "ディレクトリ構成",
  "ドメインマップ",
  "コマンド定義",
  "テスト方針",
  "禁止事項",
  "変更時の追随"
];
var LEGACY_HEADINGS = {
  レイヤー構造: "レイヤーと許される依存方向は「ディレクトリ構成」、禁止する依存方向は「禁止事項」",
  ディレクトリ構成と責務: "「ディレクトリ構成」",
  保護パス: "触らないパスは「禁止事項」、変更に慎重を要するパスは「変更時の追随」"
};
var ARCHITECTURE_LINE_LIMIT = 200;
function splitTextLines(text) {
  if (text === "")
    return [];
  const lines = text.replace(/\r\n/g, `
`).replace(/\r/g, `
`).split(`
`);
  if (lines[lines.length - 1] === "")
    lines.pop();
  return lines;
}
function countArchitectureLines(text) {
  return splitTextLines(text).length;
}
function lineLimitWarning(lineCount) {
  if (lineCount <= ARCHITECTURE_LINE_LIMIT)
    return null;
  return `ARCHITECTURE が ${String(lineCount)} 行あり、目安の ${String(ARCHITECTURE_LINE_LIMIT)} 行を超えています。削れる内容(writing-discipline.md の「削れる内容」)を洗い出してください。`;
}
var DOMAINS_HEADING = "ドメインマップ";
var DOMAINS_MARKER = "metatron:domains";
var RETIRED_PSEUDO_KEYS = new Set(["overview"]);
var UNCLOSED_FENCE_WARNING = "閉じていないコードフェンスがあります。未閉フェンス以降を 1 セクションとして扱いました。";
function normalizeNewlines(value) {
  return value.replace(/\r\n?/g, `
`);
}
function splitLines(text) {
  if (text === "")
    return [];
  return text.split(/(?<=\n)/).map((raw) => ({
    raw,
    text: raw.replace(/\n$/, "").replace(/\r$/, "")
  }));
}
function joinRaw(lines, start, end) {
  let out = "";
  for (let i = start;i < end; i++)
    out += lines[i].raw;
  return out;
}
function detectEol(text) {
  return text.includes(`\r
`) ? `\r
` : `
`;
}
var FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
var FENCE_CLOSE_RE = /^ {0,3}(`+|~+)[ \t]*$/;
var HEADING_RE = /^ {0,3}## (.*)$/;
var SUBHEADING_RE = /^ {0,3}### (.*)$/;
function splitSubsections(body) {
  const scan = scanFences(body);
  const out = [];
  let heading = null;
  let headingLine = null;
  let buf = "";
  const flush = () => {
    if (heading !== null || buf.trim() !== "")
      out.push({ heading, line: headingLine, body: buf });
  };
  scan.lines.forEach((line, i) => {
    const m = scan.insideFence[i] ? null : SUBHEADING_RE.exec(line.text);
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
  if (!m)
    return null;
  return { char: m[1][0], count: m[1].length, info: m[2] };
}
function isFenceClose(lineText, fence) {
  const m = FENCE_CLOSE_RE.exec(lineText);
  if (!m)
    return false;
  if (m[1][0] !== fence.char)
    return false;
  return m[1].length >= fence.count;
}
function scanFences(text) {
  const lines = splitLines(text);
  const insideFence = new Array(lines.length).fill(false);
  let fence = null;
  for (let i = 0;i < lines.length; i++) {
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
    if (isFenceClose(t, fence))
      fence = null;
  }
  return { lines, insideFence, unclosed: fence !== null, eol: detectEol(text) };
}
function parseArchitecture(text) {
  const scan = scanFences(text);
  const lines = scan.lines;
  const eol = scan.eol;
  const starts = [];
  const headings = [];
  for (let i = 0;i < lines.length; i++) {
    if (scan.insideFence[i])
      continue;
    const heading = HEADING_RE.exec(lines[i].text);
    if (heading) {
      starts.push(i);
      headings.push(heading[1].trim());
    }
  }
  const sections = [];
  for (let s = 0;s < starts.length; s++) {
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
  for (let i = 0;i < preambleEnd; i++) {
    const t = lines[i].text;
    if (t.trim() === "")
      continue;
    if (/^ {0,3}# /.test(t))
      continue;
    strayLines++;
  }
  if (strayLines > 0) {
    warnings.push(`${ARCHITECTURE_TITLE} と最初の ## 見出しの間に本文が ${strayLines} 行あります。` + "冒頭の概要は `## システム概要` に移してください。");
  }
  const counts = new Map;
  for (const h of headings)
    counts.set(h, (counts.get(h) ?? 0) + 1);
  for (const [h, n] of counts) {
    if (n > 1) {
      warnings.push(`## ${h} が ${n} 個あります。最初のものだけを対象にします。`);
    }
  }
  return {
    text,
    eol,
    preamble: joinRaw(lines, 0, preambleEnd),
    sections,
    error: scan.unclosed ? "unclosed_fence" : null,
    warnings
  };
}
function parseArchitectureForRead(text) {
  const doc = parseArchitecture(text);
  if (doc.error === null)
    return doc;
  return { ...doc, warnings: [...doc.warnings, UNCLOSED_FENCE_WARNING] };
}
function parseArchitectureForWrite(text) {
  const doc = parseArchitecture(text);
  if (doc.error !== null) {
    return {
      ok: false,
      error: doc.error,
      message: "閉じていないコードフェンスがあるため、セクションの差し替えを行いません。" + "フェンスを閉じてから再実行してください。",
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
      message: `heading が空です。指定できるのは ${ARCHITECTURE_HEADINGS.join(" / ")} のいずれかです。`
    };
  }
  const value = heading.trim();
  if (RETIRED_PSEUDO_KEYS.has(value.toLowerCase())) {
    return {
      ok: false,
      error: "retired_overview_key",
      message: "`overview` 疑似キーは廃止しました。冒頭の概要は `システム概要` セクションに書いてください。"
    };
  }
  if (options.allowUnlisted === true)
    return { ok: true, heading: value };
  if (!isArchitectureHeading(value)) {
    const destination = Object.hasOwn(LEGACY_HEADINGS, value) ? LEGACY_HEADINGS[value] : undefined;
    const legacyHint = destination === undefined ? "" : ` 「${value}」は廃止した旧見出しです。本文の移し先は ${destination} です。/metatron:update の旧構成の移行で新しい見出しへ移してから、{ "heading": "${value}", "remove": true } で旧見出しを削除してください。`;
    return {
      ok: false,
      error: "unknown_heading",
      message: `未知の見出し「${value}」です。指定できるのは ${ARCHITECTURE_HEADINGS.join(" / ")} のいずれかです。${legacyHint}`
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
  for (let i = 0;i < lines.length; i++) {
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
    warnings.push(`\`${marker}\` ブロックが ${blocks.length} 個あります。最初のものだけを使用します。`);
  }
  if (blocks.length > 0 && !blocks[0].closed) {
    warnings.push(`\`${marker}\` ブロックが閉じていません。ファイル終端までを内容として扱いました。`);
  } else if (fence !== null) {
    warnings.push(`\`${marker}\` の走査中に閉じていないコードフェンスを検出しました。マーカーがフェンス内に取り込まれていないか確認してください。`);
  }
  return { block: blocks[0] ?? null, warnings };
}
function validateDomainsValue(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {
      ok: false,
      reason: "not_an_object",
      message: `\`${DOMAINS_MARKER}\` のトップレベルはオブジェクトである必要があります(配列・null は不可)。`
    };
  }
  const entries = Object.entries(value);
  if (entries.length === 0) {
    return {
      ok: false,
      reason: "no_domains",
      message: `\`${DOMAINS_MARKER}\` にドメインが 1 個もありません。分割が馴染まない場合は {"generic": ["**"]} に縮退させてください。`
    };
  }
  for (const [key, globs] of entries) {
    if (!Array.isArray(globs) || globs.length === 0) {
      return {
        ok: false,
        reason: "invalid_globs",
        message: `ドメイン「${key}」の値が 1 要素以上の配列ではありません。`
      };
    }
    if (globs.some((g) => typeof g !== "string")) {
      return {
        ok: false,
        reason: "invalid_globs",
        message: `ドメイン「${key}」の値に文字列でない要素があります。`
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
      message: `\`${DOMAINS_MARKER}\` ブロックが有効な JSON ではありません。`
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
      message: `\`${DOMAINS_MARKER}\` ブロックが見つかりません。`,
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
  const unified = body.replace(/\r\n/g, `
`).replace(/\r/g, `
`);
  const trimmed = unified.replace(/^\n+/, "").replace(/[ \t\n]+$/, "");
  if (trimmed === "")
    return "";
  return trimmed.split(`
`).join(eol);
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
  if (target < 0)
    return null;
  for (const section of doc.sections) {
    const idx = canonicalIndex(section.heading);
    if (idx >= 0 && idx > target)
      return section.startLine;
  }
  return null;
}
function createArchitecture(changes, eol) {
  const ordered = [...changes].sort((a, b) => canonicalIndex(a.heading) - canonicalIndex(b.heading));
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
    const created = createArchitecture(changes.filter((c) => c.remove !== true), eol);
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
  const removedRanges = changes.filter((c) => c.remove === true).map((c) => findSection(doc, c.heading)).filter((s) => s !== undefined);
  const isRemovedLine = (index) => removedRanges.some((s) => index >= s.startLine && index < s.endLine);
  const appended = [];
  for (const change of changes) {
    const order = canonicalIndex(change.heading);
    const section = findSection(doc, change.heading);
    if (change.remove === true) {
      if (!section)
        continue;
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
    while (lastIndex >= 0 && isRemovedLine(lastIndex))
      lastIndex--;
    const last = lastIndex >= 0 ? lines[lastIndex] : undefined;
    let prefix = "";
    if (last !== undefined) {
      if (!last.raw.endsWith(`
`))
        prefix += eol;
      if (last.text.trim() !== "")
        prefix += eol;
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
  for (const op of ops)
    chunks.splice(op.start, op.end - op.start, op.text);
  let next = chunks.join("");
  if (ops.some((op) => op.touchesEnd === true)) {
    const endEol = /\r\n$/.test(text) ? `\r
` : /\n$/.test(text) ? `
` : eol;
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
      message: "差し替えた後の文書に閉じていないコードフェンスがあります。body のフェンスを閉じてください。",
      warnings
    };
  }
  const isBroken = (result) => !result.ok && result.reason !== "block_not_found";
  const domains = extractDomains(text);
  if (isBroken(domains) && !isBroken(extractDomains(before))) {
    return {
      ok: false,
      error: "invalid_domains",
      message: `差し替えた後の文書の \`${DOMAINS_MARKER}\` ブロックを読めません: ${domains.message}`,
      warnings
    };
  }
  const checksError = (doc) => {
    const { block } = findMarkedBlock(doc, CHECKS_MARKER);
    if (block === null)
      return null;
    const parsed = parseChecksContent(block.content);
    return parsed.ok ? null : parsed.message;
  };
  const afterChecks = checksError(text);
  if (afterChecks !== null && checksError(before) === null) {
    return {
      ok: false,
      error: "invalid_checks",
      message: `差し替えた後の文書の \`${CHECKS_MARKER}\` ブロックを読めません: ${afterChecks}`,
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
      message: "sections が空です。差し替える見出しを 1 つ以上指定してください。",
      warnings
    };
  }
  const normalizedChanges = [];
  const seen = new Set;
  for (const change of changes) {
    const remove = change?.remove;
    if (remove !== undefined && remove !== true) {
      return {
        ok: false,
        error: "invalid_input",
        message: "remove は true のときだけ指定できます。false や true 以外の値は受け付けません。",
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
        message: `「${validated.heading}」が sections に 2 回以上あります。1 回にまとめてください。`,
        warnings
      };
    }
    seen.add(validated.heading);
    if (isRemove) {
      if (change?.body !== undefined) {
        return {
          ok: false,
          error: "invalid_input",
          message: `「${validated.heading}」に remove と body を同時に指定できません。削除なら body を書かないでください。`,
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
        message: `「${validated.heading}」の body が文字列ではありません。`,
        warnings
      };
    }
    const body = normalizeNewlines(change.body);
    if (scanFences(body).unclosed) {
      return {
        ok: false,
        error: "unclosed_fence",
        message: `「${validated.heading}」の body に閉じていないコードフェンスがあります。body の中でフェンスを閉じてください。`,
        warnings
      };
    }
    const bodyScan = scanFences(body);
    const stray = bodyScan.lines.findIndex((line, i) => !bodyScan.insideFence[i] && HEADING_RE.test(line.text));
    if (stray >= 0) {
      return {
        ok: false,
        error: "invalid_body",
        message: `「${validated.heading}」の body に \`## \` の見出し(${bodyScan.lines[stray].text.trim()})があります。小見出しは \`### \` 以下で書いてください。`,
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
      if (findSection(parsed.doc, removal.heading) === undefined) {
        return {
          ok: false,
          error: "section_not_found",
          message: `「${removal.heading}」は ARCHITECTURE に存在しません。削除できるのは存在する節だけです。`,
          warnings
        };
      }
    }
  }
  const domainsChange = normalizedChanges.find((c) => c.heading === DOMAINS_HEADING && c.remove !== true);
  if (domainsChange) {
    const lookup = findDomainsBlock(domainsChange.body ?? "");
    if (!lookup.block) {
      warnings.push(`\`## ${DOMAINS_HEADING}\` に \`${DOMAINS_MARKER}\` ブロックがありません。機械可読な写像が失われます。`);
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
      message: `\`${CHECKS_MARKER}\` ブロックが見つかりません。`,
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
function gitSpawnEnv(base = process.env) {
  const key = Object.keys(base).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const gitPath = (base[key] ?? "").split(path3.delimiter).filter((e) => path3.isAbsolute(e)).join(path3.delimiter);
  return gitPath === "" ? null : { ...base, [key]: gitPath };
}
function gitToplevel(cwd) {
  const env = gitSpawnEnv();
  if (env === null)
    return null;
  try {
    const res = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true
    });
    if (res.status !== 0)
      return null;
    const out = res.stdout?.trim();
    if (!out)
      return null;
    return path3.resolve(out);
  } catch {
    return null;
  }
}
function findDocRoot(startDir) {
  const start = realpathOrSelf(path3.resolve(startDir ?? process.cwd()));
  if (hasConfigFile(start))
    return start;
  const top = gitToplevel(start);
  let dir = start;
  while (true) {
    if (hasConfigFile(dir))
      return dir;
    if (top ? dir === top : existsGit(dir))
      break;
    const parent = path3.dirname(dir);
    if (parent === dir)
      break;
    dir = parent;
  }
  if (top)
    return top;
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
    warnings.push(`${label} が空でない文字列でないため、この要素を無視します。`);
    return null;
  }
  const value = normalizeSeparators(raw);
  if (looksAbsolute(value)) {
    warnings.push(`${label} が絶対パス(${raw})のため、この要素を無視します。` + `マシン固有の絶対パスはリポジトリの可搬性を失わせるため受け付けません。`);
    return null;
  }
  const absolute = path3.resolve(docRoot, value);
  const relative = path3.relative(docRoot, absolute);
  const escapes = relative === "" || relative === ".." || relative.startsWith(`..${path3.sep}`) || path3.isAbsolute(relative);
  if (escapes) {
    warnings.push(`${label} がルート外(${raw})を指すため、この要素を無視します。`);
    return null;
  }
  return absolute;
}
function resolveFolderArchitectures(docRoot, raw, warnings) {
  if (raw === undefined)
    return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const root = path3.resolve(docRoot, ARCHITECTURE_PATH);
  const result = [];
  items.forEach((item, index) => {
    const label = Array.isArray(raw) ? `paths.architecture[${index}]` : "paths.architecture";
    const absolute = resolveConfiguredPath(docRoot, item, label, warnings);
    if (absolute === null)
      return;
    if (path3.basename(absolute) !== ARCHITECTURE_PATH) {
      warnings.push(`${label} のファイル名が ${ARCHITECTURE_PATH} でない(${String(item)})ため、この要素を無視します。`);
      return;
    }
    if (absolute === root || result.includes(absolute))
      return;
    result.push(absolute);
  });
  return result;
}
function renamedFolders(docRoot, raw) {
  if (raw === undefined)
    return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const result = [];
  for (const item of items) {
    const absolute = resolveConfiguredPath(docRoot, item, "", []);
    if (absolute === null)
      continue;
    if (path3.basename(absolute) === ARCHITECTURE_PATH)
      continue;
    if (!result.includes(absolute))
      result.push(absolute);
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
    parts.push(`${LEGACY_ARCHITECTURE_PATH} を /metatron:update で ${ARCHITECTURE_PATH} へ移してください。docs/ のフォルダの文書として残すなら metatron.config.json の paths.architecture に挙げます。`);
  }
  if (!rootExists) {
    const listed = [...folders, ...renamed].filter((p) => isFileSafe(p));
    if (listed.length > 0) {
      candidates.push(...listed);
      const names = listed.map((p) => toPosix2(path3.relative(docRoot, p))).join("・");
      parts.push(`正本の ${ARCHITECTURE_PATH} がありません。${names} のうち正本にするものを /metatron:update で ${ARCHITECTURE_PATH} へ移してください。`);
    }
  }
  if (parts.length > 0)
    warnings.push(parts.join(""));
  return candidates.map((p) => toPosix2(path3.relative(docRoot, p)));
}
function resolveExcludeAgentTypes(source, warnings) {
  const injection = source?.injection;
  if (!isPlainObject(injection))
    return [];
  const raw = injection.excludeAgentTypes;
  if (raw === undefined)
    return [];
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string" || v.trim() === "")) {
    warnings.push("injection.excludeAgentTypes が空でない文字列の配列でないため、無視します。");
    return [];
  }
  return [...new Set(raw.map((v) => v.trim()))];
}
function buildConfig(docRoot, configPath, configExists, folders, warnings, excludeAgentTypes = [], renamed = []) {
  const root = path3.resolve(docRoot, ARCHITECTURE_PATH);
  const migrationCandidates = migrationWarning(docRoot, folders, warnings, renamed);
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
  return buildConfig(docRoot, path3.join(docRoot, CONFIG_FILENAME), false, [], warnings);
}
function isSymlink(p) {
  try {
    return fs3.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

class OutsideConfigError extends Error {
}
function readConfigText(configPath, docRoot) {
  const real = realFileInside(configPath, docRoot);
  const buf = real === null ? null : readRealFile(real);
  if (buf === null)
    throw new OutsideConfigError(configPath);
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
      if (outside)
        throw new OutsideConfigError(configPath);
      parsed = JSON.parse(readConfigText(configPath, docRoot));
      parseOk = true;
    }
  } catch (error) {
    warnings.push(error instanceof OutsideConfigError ? "設定ファイルの実体が、そのフォルダの外にあるか通常のファイルでないため、読まずに既定値を使用します。" : "設定を読めなかったため既定値を使用します。");
  }
  let source;
  if (parseOk) {
    if (isPlainObject(parsed)) {
      source = parsed;
    } else {
      warnings.push("設定のトップレベルがオブジェクトでないため既定値を使用します。");
    }
  }
  if (source !== undefined) {
    const version = source.version;
    if (version !== undefined && version !== SUPPORTED_VERSION) {
      warnings.push(`設定の version(${JSON.stringify(version)})が未知のため、全項目に既定値を使用します。`);
      source = undefined;
    }
  }
  const pathsRaw = source?.paths;
  const paths = isPlainObject(pathsRaw) ? pathsRaw : undefined;
  if (pathsRaw !== undefined && paths === undefined) {
    warnings.push("paths がオブジェクトでないため、文書パスに既定値を使用します。");
  }
  const folders = resolveFolderArchitectures(docRoot, paths?.architecture, warnings);
  const excludeAgentTypes = resolveExcludeAgentTypes(source, warnings);
  return buildConfig(docRoot, configPath, configExists, folders, warnings, excludeAgentTypes, renamedFolders(docRoot, paths?.architecture));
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
      "設定の解決に失敗したため既定値を使用します。"
    ]);
  }
}

// src/lib/scan.ts
import { spawnSync as spawnSync2 } from "node:child_process";
import fs4 from "node:fs";
import path4 from "node:path";
var ARCHITECTURE_SECTIONS = [
  "システム概要",
  "技術スタック",
  "ディレクトリ構成",
  "ドメインマップ",
  "コマンド定義",
  "テスト方針",
  "禁止事項",
  "変更時の追随"
];
var LEGACY_SECTIONS = {
  レイヤー構造: '## レイヤー構造 は 0.6.4 で廃止した旧見出しです。レイヤーと許される依存方向は ## ディレクトリ構成 へ、禁止する依存方向は ## 禁止事項 へ移し、旧見出しは stage-architecture の { "heading": "レイヤー構造", "remove": true } で削除します。',
  ディレクトリ構成と責務: '## ディレクトリ構成と責務 は 0.6.4 で廃止した旧見出しです。本文を ## ディレクトリ構成 へ移し、旧見出しは stage-architecture の { "heading": "ディレクトリ構成と責務", "remove": true } で削除します。',
  保護パス: '## 保護パス は 0.6.4 で廃止した旧見出しです。触らないパスは ## 禁止事項 へ、変更に慎重を要するパスは ## 変更時の追随 へ移し、旧見出しは stage-architecture の { "heading": "保護パス", "remove": true } で削除します。',
  "ADR 一覧": '## ADR 一覧 が残っています。metatron は ADR 機能を廃止したため、このセクションを管理しません。本文を残すなら別のファイルへ写してから、stage-architecture の { "heading": "ADR 一覧", "remove": true } で削除できます。'
};
var EXCLUDED_DIRECTORY_NAMES = new Set([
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
var JS_PACKAGE_MANAGERS = new Set([
  "pnpm",
  "npm",
  "yarn",
  "bun"
]);
var TEST_DIRECTORY_NAMES = new Set([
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
var TEST_DEPENDENCY_NAMES = new Set([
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
  maxEntries: 20000,
  maxFiles: 2000,
  maxTreeEntries: 2000,
  maxTestFiles: 200,
  maxDomainSamples: 12,
  maxDocuments: 50,
  maxHeadingsPerDocument: 200
};
function isPlainObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function compareStrings(a, b) {
  if (a < b)
    return -1;
  if (a > b)
    return 1;
  return 0;
}
function readTextFile(file, boundary) {
  const real = realFileInside(file, boundary);
  if (real === null)
    return null;
  try {
    return readRealFile(real)?.toString("utf8") ?? null;
  } catch {
    return null;
  }
}
function fileExists(file, boundary) {
  if (!pathInside(file, boundary))
    return false;
  try {
    return fs4.statSync(file).isFile();
  } catch {
    return false;
  }
}
function readJsonFile(file, root) {
  const text = readTextFile(file, root);
  if (text === null)
    return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function readJsoncFile(file, root) {
  const text = readTextFile(file, root);
  if (text === null)
    return null;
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
        if (escaped)
          escaped = false;
        else if (c === "\\")
          escaped = true;
        else if (c === '"')
          inString = false;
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
        while (i < text.length && text[i] !== `
`)
          i += 1;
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
  for (let i = 0;i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
        if (glob[i + 1] === "/")
          i++;
      } else
        re += "[^/]*";
    } else if (c === "?")
      re += "[^/]";
    else
      re += (c ?? "").replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}
function extractHeadings(text, maxHeadings) {
  const headings = [];
  let truncated = false;
  let fenceChar = null;
  let fenceLength = 0;
  for (const rawLine of text.split(`
`)) {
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
  for (const rawLine of text.split(`
`)) {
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
  return kept.join(`
`);
}
function extractInlineCode(text) {
  const out = [];
  const body = stripFencedBlocks(text);
  const re = /`([^`\n]+)`/g;
  let m = re.exec(body);
  while (m !== null) {
    const token = (m[1] ?? "").trim();
    if (token !== "")
      out.push(token);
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
  const env = gitSpawnEnv();
  if (env === null)
    return null;
  for (const key of GIT_REPOSITORY_ENV_KEYS)
    delete env[key];
  try {
    const res = spawnSync2("git", [
      "ls-files",
      "-z",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--directory"
    ], {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 1e4,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true
    });
    if (res.status !== 0 || typeof res.stdout !== "string")
      return null;
    return new Set(res.stdout.split("\x00").filter((p) => p !== ""));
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
  if (state.files.length < state.limits.maxFiles)
    state.files.push(rel);
  else
    state.truncation.files = true;
  const segments = rel.split("/");
  for (let depth = 1;depth <= 2 && depth < segments.length; depth++) {
    const prefix = segments.slice(0, depth).join("/");
    state.dirFileCounts.set(prefix, (state.dirFileCounts.get(prefix) ?? 0) + 1);
    const samples = state.dirSamples.get(prefix);
    if (samples === undefined)
      state.dirSamples.set(prefix, [rel]);
    else if (samples.length < state.limits.maxDomainSamples)
      samples.push(rel);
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
  if (depth > state.limits.maxDepth)
    return;
  if (state.tree.length >= state.limits.maxTreeEntries) {
    state.truncation.tree = true;
    return;
  }
  state.tree.push({ path: rel, depth, type });
}
function walkDirectory(state, dir, rel, depth) {
  if (state.truncation.walk)
    return;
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
    if (isIgnored(state.ignored, childRel, dirent.isDirectory()))
      continue;
    if (dirent.isDirectory()) {
      if (EXCLUDED_DIRECTORY_NAMES.has(dirent.name))
        continue;
      if (depth + 1 <= 2)
        state.dirs.add(childRel);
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
  if (dotted)
    return `*.${dotted[1]}.${dotted[2]}`;
  const pyPrefix = /^test_.+\.py$/.exec(base);
  if (pyPrefix)
    return "test_*.py";
  const underscore = /^.+_test\.([A-Za-z0-9]+)$/.exec(base);
  if (underscore)
    return `*_test.${underscore[1]}`;
  const suffixTest = /^.+Test\.(java|kt|kts|cs|scala)$/.exec(base);
  if (suffixTest)
    return `*Test.${suffixTest[1]}`;
  for (let i = 0;i < segments.length - 1; i++) {
    const dir = segments[i] ?? "";
    if (TEST_DIRECTORY_NAMES.has(dir)) {
      const ext = /\.([A-Za-z0-9]+)$/.exec(base)?.[1];
      return ext === undefined ? `${dir}/*` : `${dir}/*.${ext}`;
    }
  }
  return null;
}
function scanPackageManager(root, ignored, packageJson, warnings, boundary) {
  const lockfiles = [];
  let name = null;
  for (const entry of LOCKFILES) {
    const file = rootFile(root, ignored, entry.file);
    if (file === null || !fileExists(file, boundary))
      continue;
    lockfiles.push(entry.file);
    if (name === null)
      name = entry.name;
  }
  if (lockfiles.length > 1) {
    warnings.push(`lockfile が複数あります(${lockfiles.join(", ")})。優先順位の先頭 ${String(name)} を採用しました。`);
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
        if (typeof v === "string")
          details[`engines.${k}`] = v;
      }
    }
    if (typeof packageJson.type === "string")
      details.type = packageJson.type;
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
    if (requires !== undefined)
      details["requires-python"] = requires;
    const name = tomlValue(pyproject, "name");
    if (name !== undefined)
      details.name = name;
    out.push({ name: "Python", source: "pyproject.toml", details });
  }
  const goMod = readRootText(root, ignored, "go.mod", boundary);
  if (goMod !== null) {
    const details = {};
    const moduleName = /^module\s+(\S+)\s*$/m.exec(goMod)?.[1];
    if (moduleName !== undefined)
      details.module = moduleName;
    const goVersion = /^go\s+(\S+)\s*$/m.exec(goMod)?.[1];
    if (goVersion !== undefined)
      details.go = goVersion;
    out.push({ name: "Go", source: "go.mod", details });
  }
  const cargo = readRootText(root, ignored, "Cargo.toml", boundary);
  if (cargo !== null) {
    const details = {};
    const edition = tomlValue(cargo, "edition");
    if (edition !== undefined)
      details.edition = edition;
    const rustVersion = tomlValue(cargo, "rust-version");
    if (rustVersion !== undefined)
      details["rust-version"] = rustVersion;
    const name = tomlValue(cargo, "name");
    if (name !== undefined)
      details.name = name;
    out.push({ name: "Rust", source: "Cargo.toml", details });
  }
  return out;
}
function toDependencyEntries(raw) {
  if (!isPlainObject2(raw))
    return [];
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
  if (key.includes("typecheck") || key.includes("tsc"))
    return "typecheck";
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
  if (!isPlainObject2(raw))
    return { scripts: [], commands: [] };
  const scripts = [];
  for (const [name, command] of Object.entries(raw)) {
    if (typeof command !== "string")
      continue;
    scripts.push({ name, command });
  }
  scripts.sort((a, b) => compareStrings(a.name, b.name));
  const usable = packageManager !== null && JS_PACKAGE_MANAGERS.has(packageManager) ? packageManager : null;
  const commands = [];
  for (const script of scripts) {
    const kind = classifyScript(script.name);
    if (kind === null)
      continue;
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
  const seenConfigs = new Set;
  for (const entry of state.tree) {
    if (entry.type !== "file")
      continue;
    if (entry.depth > 2)
      continue;
    const base = entry.path.split("/").pop() ?? "";
    let framework = null;
    for (const candidate of TEST_CONFIG_FILES) {
      if (base === candidate.file)
        framework = candidate.framework;
    }
    if (framework === null) {
      for (const candidate of TEST_CONFIG_PREFIXES) {
        if (base.startsWith(candidate.prefix))
          framework = candidate.framework;
      }
    }
    if (framework === null)
      continue;
    const key = `${framework}\x00${entry.path}`;
    if (seenConfigs.has(key))
      continue;
    seenConfigs.add(key);
    configs.push({ framework, path: entry.path });
  }
  const pyproject = readRootText(root, state.ignored, "pyproject.toml", boundary);
  if (pyproject !== null && /^\s*\[tool\.pytest/m.test(pyproject)) {
    configs.push({ framework: "pytest", path: "pyproject.toml" });
  }
  configs.sort((a, b) => compareStrings(a.framework, b.framework) || compareStrings(a.path, b.path));
  const fromDependencies = [];
  for (const dep of [
    ...dependencies.dependencies,
    ...dependencies.devDependencies
  ]) {
    if (TEST_DEPENDENCY_NAMES.has(dep.name))
      fromDependencies.push(dep.name);
  }
  fromDependencies.sort(compareStrings);
  const patternMap = new Map;
  const directories = new Set;
  for (const file of state.testFiles) {
    const pattern = testFilePattern(file);
    if (pattern === null)
      continue;
    const current = patternMap.get(pattern);
    if (current === undefined) {
      patternMap.set(pattern, { count: 1, examples: [file] });
    } else {
      current.count += 1;
      if (current.examples.length < 3)
        current.examples.push(file);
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
    if (depth === 2 && !dir.startsWith("src/"))
      continue;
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
  if (depth > maxDepth || out.length >= limit)
    return;
  let dirents;
  try {
    dirents = fs4.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  dirents.sort((a, b) => compareStrings(a.name, b.name));
  for (const dirent of dirents) {
    if (out.length >= limit)
      return;
    const childRel = rel === "" ? dirent.name : `${rel}/${dirent.name}`;
    if (isIgnored(ignored, childRel, dirent.isDirectory()))
      continue;
    if (dirent.isDirectory()) {
      if (EXCLUDED_DIRECTORY_NAMES.has(dirent.name))
        continue;
      collectMarkdownFiles(path4.join(dir, dirent.name), childRel, depth + 1, maxDepth, out, limit, ignored);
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
    if (!dirent.isFile() || ignored.has(dirent.name))
      continue;
    const lower = dirent.name.toLowerCase();
    if (lower === "readme.md" || lower === "claude.md")
      targets.push(dirent.name);
  }
  const docsDir = path4.join(root, "docs");
  const docsFiles = [];
  const docsIgnored = isIgnored(ignored, "docs", true);
  const docsInside = docsIgnored || pathInside(docsDir, boundary);
  if (!docsInside) {
    warnings.push("docs の実体が metatron.config.json のあるフォルダの外にあるため、その中の文書を読みませんでした。");
  }
  if (docsInside && !docsIgnored) {
    collectMarkdownFiles(docsDir, "docs", 1, 3, docsFiles, limits.maxDocuments, ignored);
  }
  for (const file of docsFiles)
    targets.push(file);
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
      if (realFileInside(file, boundary) === null)
        outsideDocuments.push(rel);
      continue;
    }
    const { headings, truncated } = extractHeadings(text, limits.maxHeadingsPerDocument);
    documents.push({ path: rel, headings, truncated });
  }
  if (outsideDocuments.length > 0) {
    warnings.push(`${outsideDocuments.join(", ")} の実体が metatron.config.json のあるフォルダの外にあるか、通常のファイルでないため、見出しを読みませんでした。`);
  }
  return documents;
}
function scanInner(startDir, options) {
  const limits = { ...DEFAULT_SCAN_LIMITS, ...options.limits };
  const root = options.root !== undefined ? path4.resolve(options.root) : findDocRoot(startDir);
  const boundary = options.boundary !== undefined ? path4.resolve(options.boundary) : root;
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
    dirFileCounts: new Map,
    dirSamples: new Map,
    dirs: new Set,
    visited: 0,
    truncation,
    unreadable: [],
    ignored: ignored ?? new Set
  };
  walkDirectory(state, root, "", 0);
  if (state.unreadable.length > 0) {
    const shown = state.unreadable.slice(0, 5).join(", ");
    warnings.push(`読めなかったディレクトリを ${String(state.unreadable.length)} 件スキップしました(${shown})。`);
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
    warnings.push(`${skippedConfigs.join(", ")} の実体が metatron.config.json のあるフォルダの外にあるか、通常のファイルでないため、読みませんでした。`);
  }
  if (packageJsonExists && packageJson === null && !skippedConfigs.includes("package.json")) {
    warnings.push("package.json を JSON として読めなかったため、依存とコマンドを収集できませんでした。");
  }
  const packageManager = scanPackageManager(root, state.ignored, packageJson, warnings, boundary);
  const languages = scanLanguages(root, state.ignored, packageJson, boundary);
  const dependencies = {
    source: packageJson === null ? null : "package.json",
    dependencies: toDependencyEntries(packageJson?.dependencies),
    devDependencies: toDependencyEntries(packageJson?.devDependencies)
  };
  const { scripts, commands } = scanScripts(packageJson, packageManager.name);
  const testFrameworks = scanTestFrameworks(root, state, dependencies, boundary);
  const domainCandidates = scanDomainCandidates(state);
  const documents = scanDocuments(root, boundary, limits, truncation, state.ignored, warnings);
  if (truncation.walk) {
    truncation.notes.push(`ディレクトリ走査を ${String(limits.maxEntries)} エントリで打ち切りました。`);
  }
  if (truncation.files) {
    truncation.notes.push(`ファイル一覧を ${String(limits.maxFiles)} 件で打ち切りました。`);
  }
  if (truncation.tree) {
    truncation.notes.push(`ツリーを ${String(limits.maxTreeEntries)} エントリで打ち切りました。`);
  }
  if (truncation.testFiles) {
    truncation.notes.push(`テストファイルの検出を ${String(limits.maxTestFiles)} 件で打ち切りました。`);
  }
  if (truncation.documents) {
    truncation.notes.push(`見出しを読む文書を ${String(limits.maxDocuments)} 件で打ち切りました。`);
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
      warnings: [`コードベースの走査に失敗しました: ${reason}`]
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
  const map = new Map;
  if (Array.isArray(sections)) {
    for (const section of sections) {
      if (section === null || typeof section !== "object")
        continue;
      const heading = String(section.heading ?? "").trim();
      if (heading === "")
        continue;
      if (map.has(heading))
        continue;
      map.set(heading, String(section.body ?? ""));
    }
    return map;
  }
  if (isPlainObject2(sections)) {
    for (const [heading, body] of Object.entries(sections)) {
      const key = heading.trim();
      if (key === "")
        continue;
      if (map.has(key))
        continue;
      map.set(key, typeof body === "string" ? body : "");
    }
  }
  return map;
}
var SOURCE_FILE_RES = [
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
  /^(GNU)?[Mm]akefile$/,
  /^\.?[Jj]ustfile$/,
  /^Taskfile(\.dist)?\.ya?ml$/,
  /^Rakefile$/,
  /^tox\.ini$/,
  /^([Dd]ockerfile|Containerfile)(\..+)?$/,
  /\.(Dockerfile|Containerfile)$/,
  /^\.?devcontainer\.json$/,
  /^(docker-)?compose[^/]*\.ya?ml$/
];
function collectSources(result, skipped) {
  if (result.truncation.files || result.truncation.walk) {
    skipped.push("技術スタック / コマンドの定義のありか: ファイル走査が打ち切り上限に達したため、sources は一部だけです。");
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
    if (!names.includes(segment))
      return "missing";
    current = path4.join(current, segment);
    try {
      if (fs4.lstatSync(current).isSymbolicLink())
        return "link";
    } catch {
      return "missing";
    }
  }
  return "exists";
}
function globLiteralPrefix(glob) {
  const literal = [];
  for (const segment of glob.split("/")) {
    if (/[*?[\]{}]/.test(segment))
      break;
    literal.push(segment);
  }
  return literal.join("/");
}
function segmentMayMatchExcluded(segment) {
  if (segment === "**")
    return true;
  if (/[[\]{}]/.test(segment))
    return true;
  if (!/[*?]/.test(segment))
    return EXCLUDED_DIRECTORY_NAMES.has(segment);
  const re = new RegExp(`^${segment.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")}$`);
  return [...EXCLUDED_DIRECTORY_NAMES].some((name) => re.test(name));
}
function diffDirectories(result, section, body, skipped) {
  if (body === undefined)
    return;
  const unlisted = result.tree.filter((entry) => entry.type === "directory" && entry.depth === 1 && !body.includes(entry.path)).map((entry) => entry.path);
  if (unlisted.length > 0) {
    skipped.push(`ディレクトリ構成の未記載: ## ${section} に名前の無いトップレベルのディレクトリ(${unlisted.join(", ")})は、全件を書かない規定のため乖離として扱いませんでした。`);
  }
  const seen = new Set;
  const unconfirmed = [];
  for (const raw of extractInlineCode(body)) {
    const token = raw.replace(/\/+$/, "");
    if (token === "" || seen.has(token))
      continue;
    seen.add(token);
    if (/[*?[\]{}]/.test(token))
      continue;
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(token))
      continue;
    if (!token.includes("/"))
      continue;
    if (token.split("/").some((seg) => seg === "." || seg === ".."))
      continue;
    if (existsFromRoot(result.root, token))
      continue;
    unconfirmed.push(token);
  }
  if (unconfirmed.length > 0) {
    skipped.push(`ディレクトリの実在の未確認: ## ${section} に書かれた次のパスは、ルートからは実在を確かめられませんでした。パッケージ内の相対パスやリンクの先でありうるため、消えたとは断定していません。どこを指すかを確かめてください: ${unconfirmed.join(", ")}`);
  }
}
function diffDomains(result, domains, findings, skipped) {
  const section = "ドメインマップ";
  if (domains === undefined || domains === null) {
    skipped.push("ドメインマップの穴・死んだ glob: metatron:domains の抽出結果が渡されていないため検出しませんでした。");
    return;
  }
  const globs = [];
  for (const [domain, patterns] of Object.entries(domains)) {
    if (!Array.isArray(patterns))
      continue;
    for (const glob of patterns) {
      if (typeof glob !== "string" || glob === "")
        continue;
      globs.push({ domain, glob, re: globToRegExp(glob) });
    }
  }
  for (const candidate of result.domainCandidates) {
    if (candidate.samplePaths.length === 0)
      continue;
    const covered = candidate.samplePaths.some((file) => globs.some((g) => g.re.test(file)));
    if (covered)
      continue;
    findings.push({
      kind: "domain_gap",
      section,
      subject: candidate.path,
      detail: `${candidate.path}(ファイル ${String(candidate.fileCount)} 件)が metatron:domains のどの glob にも一致しません。`
    });
  }
  if (result.truncation.files || result.truncation.walk) {
    skipped.push("ドメインマップの死んだ glob: ファイル走査が打ち切り上限に達したため検出しませんでした。");
    return;
  }
  const unconfirmedGlobs = [];
  for (const g of globs) {
    if (result.files.some((file) => g.re.test(file)))
      continue;
    const prefix = globLiteralPrefix(g.glob);
    const state = prefix === "" ? "exists" : pathStateFromRoot(result.root, prefix);
    if (state !== "missing") {
      const mayHide = state === "link" || g.glob.split("/").some(segmentMayMatchExcluded) || result.symlinks.some((link) => prefix === "" || link === prefix || link.startsWith(`${prefix}/`));
      if (mayHide) {
        unconfirmedGlobs.push(g.glob);
        continue;
      }
    }
    findings.push({
      kind: "domain_dead_glob",
      section,
      subject: g.glob,
      detail: result.gitIgnoreApplied ? `ドメイン ${g.domain} の glob ${g.glob} が、gitignore を除く走査対象のどのファイルにも一致しません。` : `ドメイン ${g.domain} の glob ${g.glob} がどのファイルにも一致しません。`
    });
  }
  if (unconfirmedGlobs.length > 0) {
    skipped.push(`ドメインマップの死んだ glob の未確認: 走査が入らない除外ディレクトリやシンボリックリンクの中に一致しうる glob(${unconfirmedGlobs.join(", ")})は、一致するファイルの有無を確かめられないため判定しませんでした。`);
  }
}
function diffArchitectureInner(input) {
  const findings = [];
  const skipped = [];
  const warnings = [];
  const sections = normalizeSections(input.sections);
  const exists = input.architectureExists ?? sections.size > 0;
  for (const heading of ARCHITECTURE_SECTIONS) {
    if (exists && sections.has(heading))
      continue;
    findings.push({
      kind: "section_missing",
      section: heading,
      subject: heading,
      detail: exists ? `## ${heading} が ARCHITECTURE にありません。` : `ARCHITECTURE が無いため ## ${heading} もありません。`
    });
  }
  for (const [heading, detail] of Object.entries(LEGACY_SECTIONS)) {
    if (!exists || !sections.has(heading))
      continue;
    findings.push({
      kind: "legacy_section",
      section: heading,
      subject: heading,
      detail
    });
  }
  const sources = collectSources(input.scan, skipped);
  skipped.push("技術スタック / コマンド定義の突き合わせ: 要約として書く節のため機械的には検出しません。書かれた技術とコマンドが sources に残っているかを読んで確かめてください。");
  const directorySection = sections.has("ディレクトリ構成") ? "ディレクトリ構成" : "ディレクトリ構成と責務";
  diffDirectories(input.scan, directorySection, sections.get(directorySection), skipped);
  diffDomains(input.scan, input.domains, findings, skipped);
  findings.sort((a, b) => FINDING_ORDER[a.kind] - FINDING_ORDER[b.kind] || compareStrings(a.subject, b.subject));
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
      warnings: [`乖離候補の算出に失敗しました: ${reason}`]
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
    if (errnoCode(error) !== "ENOENT")
      throw error;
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
    if (errnoCode(error) === "ENOENT")
      return null;
    throw error;
  }
}
function writeFileAtomic(target, data) {
  replaceFileAtomic(resolveWriteTarget(target), data);
}
function replaceFileAtomic(dest, data) {
  if (existingIsDirectory(dest)) {
    const err = new Error(`EISDIR: illegal operation on a directory, '${dest}'`);
    err.code = "EISDIR";
    throw err;
  }
  fs5.mkdirSync(path5.dirname(dest), { recursive: true });
  const mode = existingMode(dest);
  const tmp = `${dest}.tmp-${crypto.randomUUID()}`;
  try {
    fs5.writeFileSync(tmp, data);
    if (mode !== null)
      fs5.chmodSync(tmp, mode);
    fs5.renameSync(tmp, dest);
  } catch (error) {
    try {
      fs5.rmSync(tmp, { force: true });
    } catch {}
    throw error;
  }
}

// src/lib/staging.ts
var STAGING_DIR_NAME = "metatron-staging";
var STAGING_RECORD_VERSION = 2;
var DEFAULT_STAGING_TTL_MS = 30 * 60 * 1000;
function hashBuffer(buf) {
  return crypto2.createHash("sha256").update(buf).digest("hex");
}
function hashContent(content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  return hashBuffer(buf);
}
function inspectTarget(filePath, root) {
  try {
    if (!pathInside(filePath, root))
      return { kind: "unusable" };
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
  } catch {}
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
  if (!isSafeStagingId(stagingId))
    return null;
  return path6.join(stagingDirFor(projectRoot), `${stagingId}.json`);
}
function isInside(root, target) {
  const rel = path6.relative(root, target);
  if (rel === "" || rel === "..")
    return false;
  return !rel.startsWith(`..${path6.sep}`) && !path6.isAbsolute(rel);
}
function isPlainObject3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isStagingKind(value) {
  return value === "architecture";
}
function canonicalize(value) {
  if (Array.isArray(value))
    return value.map(canonicalize);
  if (isPlainObject3(value)) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const canonical = canonicalize(value[key]);
      if (canonical !== undefined)
        out[key] = canonical;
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
  return `staging ${stagingId} の内容が stage 時から変化しています(recordHash 不一致)。承認された diff と一致しないため書き込みません。stage からやり直してください。`;
}
function parseRecord(raw, stagingId) {
  if (!isPlainObject3(raw))
    return null;
  if (raw.stagingId !== stagingId)
    return null;
  if (typeof raw.version !== "number")
    return null;
  if (!isStagingKind(raw.kind))
    return null;
  if (typeof raw.targetPath !== "string" || raw.targetPath === "")
    return null;
  if (typeof raw.nextContent !== "string")
    return null;
  if (raw.baseHash !== null && typeof raw.baseHash !== "string")
    return null;
  if (typeof raw.createdAt !== "number")
    return null;
  if (typeof raw.expiresAt !== "number")
    return null;
  if (raw.usedAt !== null && typeof raw.usedAt !== "number")
    return null;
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
    recordHash: typeof raw.recordHash === "string" ? raw.recordHash : ""
  };
}
function loadRecord(projectRoot, stagingId) {
  const recordPath = stagingRecordPath(projectRoot, stagingId);
  if (recordPath === null)
    return null;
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
    } catch {}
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
        `書き込み対象 ${targetPath} がプロジェクトルート ${projectRoot} の外を指しています。`
      ]
    };
  }
  const now = input.now ?? Date.now();
  const ttlMs = typeof input.ttlMs === "number" && Number.isFinite(input.ttlMs) && input.ttlMs > 0 ? input.ttlMs : DEFAULT_STAGING_TTL_MS;
  let baseHash;
  if (input.baseHash !== undefined) {
    baseHash = input.baseHash;
  } else {
    const state = inspectTarget(targetPath, projectRoot);
    if (state.kind === "unusable") {
      return {
        ok: false,
        error: "invalid",
        reasons: [
          `書き込み対象 ${targetPath} が、プロジェクトルート ${projectRoot} の中の読める通常のファイルではありません。`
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
      reasons: [`staging を保存できませんでした(${recordPath}): ${String(err)}`]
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
      reason: `staging ${stagingId} が見つかりません。stage からやり直してください。`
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
      reason: `staging ${input.stagingId} が見つかりません。stage からやり直してください。`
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
      reason: `staging ${record.stagingId} は既に使用済みです(${new Date(record.usedAt).toISOString()})。stage からやり直してください。`
    };
  }
  if (now >= record.expiresAt) {
    return {
      ok: false,
      error: "expired",
      reason: `staging ${record.stagingId} は有効期限(${new Date(record.expiresAt).toISOString()})を過ぎています。stage からやり直してください。`
    };
  }
  if (!isInside(projectRoot, record.targetPath)) {
    return {
      ok: false,
      error: "unknown_id",
      reason: `staging ${record.stagingId} の書き込み先がプロジェクトルートの外を指しています。stage からやり直してください。`
    };
  }
  const current = inspectTarget(record.targetPath, projectRoot);
  if (current.kind === "unusable") {
    return {
      ok: false,
      error: "file_changed",
      reason: `${record.targetPath} が、プロジェクトルートの中の読める通常のファイルではありません。stage からやり直してください。`
    };
  }
  const currentHash = current.kind === "file" ? current.hash : null;
  if (currentHash !== record.baseHash) {
    const before = record.baseHash === null ? "未作成" : record.baseHash;
    const after = currentHash === null ? "未作成" : currentHash;
    return {
      ok: false,
      error: "file_changed",
      reason: `${record.targetPath} が stage 後に変化しています(${before} → ${after})。stage からやり直してください。`
    };
  }
  const recordPath = stagingRecordPath(projectRoot, record.stagingId);
  if (recordPath === null) {
    return {
      ok: false,
      error: "unknown_id",
      reason: `staging ${record.stagingId} が見つかりません。stage からやり直してください。`
    };
  }
  try {
    const used = { ...record, usedAt: now };
    writeRecord(recordPath, { ...used, recordHash: computeRecordHash(used) });
  } catch (err) {
    return {
      ok: false,
      error: "staging_unavailable",
      reason: `staging ${record.stagingId} を使用済みにできませんでした(${recordPath}): ${String(err)}。単回使用を保証できないため書き込みません。${record.targetPath} は変更していません。`
    };
  }
  const buf = Buffer.from(record.nextContent, "utf8");
  try {
    if (current.kind === "file")
      replaceFileAtomic(current.real, buf);
    else
      writeFileAtomic(record.targetPath, buf);
  } catch (err) {
    return {
      ok: false,
      error: "write_failed",
      reason: `${record.targetPath} へ書き込めませんでした: ${String(err)}。この staging は消費済みになったため、stage からやり直してください。`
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
var BOOLEAN_FLAGS = new Set(["help"]);
function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  const errors = [];
  for (let i = 0;i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const body = arg.slice(2);
    if (body === "") {
      errors.push('"--" は解釈できません。');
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
    if (next === undefined || next.startsWith("--")) {
      errors.push(`--${body} に値がありません。`);
      continue;
    }
    flags[body] = next;
    i++;
  }
  return { positionals, flags, errors };
}
function stringFlag(flags, name) {
  const value = flags[name];
  if (value === undefined)
    return;
  if (value === true)
    return;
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
  for (const warning of warnings)
    note(`warning: ${warning}`);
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
  if (error instanceof Error)
    return error.message;
  return String(error);
}

// src/cli/input.ts
function readStdinSync() {
  if (process.stdin.isTTY === true)
    return null;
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
  if (inputPath !== undefined) {
    source = inputPath;
    try {
      raw = fs7.readFileSync(inputPath, "utf8");
    } catch (error) {
      return {
        ok: false,
        error: "unreadable_input",
        message: `--input ${inputPath} を読めませんでした: ${messageOf(error)}`
      };
    }
  } else {
    const piped = readStdinSync();
    if (piped === null || piped.trim() === "") {
      return {
        ok: false,
        error: "missing_input",
        message: "--input <path> が必要です。入力の JSON を一時ファイルに書いてからパスを渡してください。"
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
      message: `${source} が有効な JSON ではありません: ${messageOf(error)}`
    };
  }
}
function isPlainObject4(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function outsideFolderMessage(dir) {
  return `${dir} の実体が、metatron.config.json のあるフォルダの外にあるため、走査しません。そのフォルダの外を指すシンボリックリンクになっていないか確かめてください。`;
}
function outsideDocumentMessage(filePath) {
  return `${filePath} の実体が、metatron.config.json のあるフォルダの中の通常のファイルではないため、扱いません。そのフォルダの外を指すシンボリックリンクや、フォルダになっていないか確かめてください。`;
}
function readDocument(filePath, root) {
  try {
    const outside = {
      path: filePath,
      exists: false,
      text: "",
      hash: null,
      outside: true,
      warnings: []
    };
    if (!pathInside(filePath, root))
      return outside;
    const real = realFileInside(filePath, root);
    if (real === null) {
      fs7.statSync(filePath);
      return outside;
    }
    const buf = readRealFile(real);
    if (buf === null)
      return outside;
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
      `${filePath} を読めませんでした(${code ?? "unknown"})。未作成として扱います。`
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
  if (flags.architecture === undefined)
    return { ok: true, target: root };
  const raw = stringFlag(flags, "architecture")?.trim() ?? "";
  const accepted = acceptedTargets(config).join(" / ");
  if (raw === "" || path7.isAbsolute(raw)) {
    return {
      ok: false,
      message: `--architecture には docRoot からの相対パスを渡してください。受け付ける文書: ${accepted}`
    };
  }
  const resolved = path7.resolve(config.docRoot, raw);
  if (resolved === config.architecturePath)
    return { ok: true, target: root };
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
    message: `${raw} は metatron の対象の文書ではありません。受け付ける文書: ${accepted}(フォルダの文書は metatron.config.json の paths.architecture に挙げる)`
  };
}

// src/cli/analysis.ts
function runScan(ctx) {
  const command = "scan";
  try {
    let options;
    if (ctx.flags.architecture !== undefined) {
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
      emitReadFailure(command, "outside_root", outsideFolderMessage(target.baseDir), { path: target.path, warnings: config.warnings });
      return;
    }
    const file = readDocument(target.path, config.docRoot);
    if (file.outside) {
      emitReadFailure(command, "outside_root", outsideDocumentMessage(target.path), { path: target.path, warnings: [...config.warnings, ...file.warnings] });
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
    fail("architecture_missing", `${target.path} がありません。`, warnings);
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
  if (result.violations.length > 0)
    process.exitCode = EXIT_VIOLATIONS;
}

// src/lib/file-lock.ts
import fs8 from "node:fs";
import path8 from "node:path";
var LOCK_RETRY_INTERVAL_MS = 50;
var LOCK_MAX_RETRIES = 20;
var LOCK_STALE_MS = 60000;

class FileLockError extends Error {
  code = "lock_timeout";
  constructor(message) {
    super(message);
    this.name = "FileLockError";
  }
}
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
      fs8.writeSync(fd, `${process.pid} ${new Date().toISOString()}
`);
    } finally {
      fs8.closeSync(fd);
    }
    return true;
  } catch (error) {
    if (errnoCode2(error) === "EEXIST")
      return false;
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
  if (mtimeMs === null)
    return tryCreateLock(lockPath);
  if (Date.now() - mtimeMs <= LOCK_STALE_MS)
    return false;
  try {
    fs8.unlinkSync(lockPath);
  } catch (error) {
    if (errnoCode2(error) !== "ENOENT")
      return false;
  }
  return tryCreateLock(lockPath);
}
function withFileLock(targetPath, fn) {
  const lockPath = lockPathFor(targetPath);
  try {
    fs8.mkdirSync(path8.dirname(lockPath), { recursive: true });
  } catch {}
  let acquired = tryCreateLock(lockPath);
  for (let attempt = 0;!acquired && attempt < LOCK_MAX_RETRIES; attempt++) {
    const mtimeMs = statMtimeMs(lockPath);
    if (mtimeMs !== null && Date.now() - mtimeMs > LOCK_STALE_MS) {
      acquired = tryStealStaleLock(lockPath);
      if (acquired)
        break;
    }
    sleepSync(LOCK_RETRY_INTERVAL_MS);
    acquired = tryCreateLock(lockPath);
  }
  if (!acquired) {
    throw new FileLockError(`${lockPath} のロックを取得できませんでした。他のプロセスが書き込み中の可能性があります。`);
  }
  try {
    return fn();
  } finally {
    try {
      fs8.rmSync(lockPath, { force: true });
    } catch {}
  }
}

// src/cli/commit.ts
function runCommit(ctx, spec) {
  const { command } = spec;
  const stagingId = stringFlag(ctx.flags, "staging-id");
  if (stagingId === undefined || stagingId.trim() === "") {
    emitWriteFailure(command, "missing_staging_id", `--staging-id <id> が必要です。${spec.stageHint}`, { written: false }, EXIT_USAGE);
    return;
  }
  const config = loadConfig(ctx.cwd);
  const requested = ctx.flags.architecture === undefined ? null : resolveTarget(config, ctx.flags);
  if (requested !== null && !requested.ok) {
    emitWriteFailure(command, "unknown_architecture", requested.message, { written: false, stagingId: stagingId.trim() }, EXIT_USAGE);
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
    emitWriteFailure(command, "architecture_mismatch", `staging ${stagingId.trim()} の書き込み先は ${targetPath} で、--architecture の ${requested.target.relative} と一致しません。`, { written: false, stagingId: stagingId.trim(), path: targetPath }, EXIT_USAGE);
    return;
  }
  if (!pathInside(targetPath, config.docRoot)) {
    emitWriteFailure(command, "outside_root", outsideDocumentMessage(targetPath), {
      written: false,
      stagingId: stagingId.trim(),
      path: targetPath
    });
    return;
  }
  let result;
  try {
    result = withFileLock(targetPath, () => commitStaging({
      projectRoot: config.docRoot,
      stagingId: stagingId.trim()
    }));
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
    stageHint: "stage-architecture が返した stagingId を渡してください。"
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
    if (error.code !== "EEXIST")
      throw error;
    if (fs9.existsSync(configPath))
      return false;
    throw new Error(`${configPath} に読めないもの(切れた symlink など)があるため、設定ファイルを作れません。`);
  }
  try {
    fs9.writeFileSync(fd, `{
  "version": 1
}
`);
  } catch (error) {
    try {
      fs9.closeSync(fd);
    } catch {}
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
  if (match === null)
    return 2;
  return match[1].startsWith("\t") ? "\t" : match[1].length;
}
function withoutFolder(raw, docRoot, target) {
  const parsed = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    return null;
  if (parsed.version !== undefined && parsed.version !== 1)
    return null;
  const paths = parsed.paths;
  if (typeof paths !== "object" || paths === null || Array.isArray(paths))
    return null;
  const value = paths.architecture;
  const matches = (item) => typeof item === "string" && path9.resolve(docRoot, item.replace(/\\/g, "/")) === target;
  if (typeof value === "string") {
    if (!matches(value))
      return null;
    delete paths.architecture;
  } else if (Array.isArray(value)) {
    const rest = value.filter((item) => !matches(item));
    if (rest.length === value.length)
      return null;
    if (rest.length === 0)
      delete paths.architecture;
    else
      paths.architecture = rest;
  } else {
    return null;
  }
  if (Object.keys(paths).length === 0)
    delete parsed.paths;
  return `${JSON.stringify(parsed, null, indentOf(raw))}
`;
}
function runMoveArchitecture(ctx) {
  const command = "move-architecture";
  const config = loadConfig(ctx.cwd);
  const from = stringFlag(ctx.flags, "from");
  if (from === undefined) {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "invalid_option", "--from <相対パス> が必要です。", {}, EXIT_USAGE);
    return;
  }
  const fromRelative = toPosix3(path9.relative(config.docRoot, path9.resolve(config.docRoot, from)));
  if (!config.migrationCandidates.includes(fromRelative)) {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "not_a_candidate", `${fromRelative} は移動の候補ではありません。候補: ${config.migrationCandidates.join("・") || "無し"}`, { written: false, candidates: config.migrationCandidates });
    return;
  }
  if (path9.extname(fromRelative).toLowerCase() !== ".md") {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "not_markdown", `${fromRelative} は Markdown(拡張子 .md)ではないため移しません。中身を確かめてから手で ${config.architectureRelative} へ移してください。`, { written: false });
    return;
  }
  let architectureIsLink = false;
  try {
    architectureIsLink = fs9.lstatSync(config.architecturePath).isSymbolicLink();
  } catch {}
  if (architectureIsLink && !pathInside(config.architecturePath, config.docRoot)) {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "outside_root", outsideDocumentMessage(config.architecturePath), { written: false });
    return;
  }
  if (fs9.existsSync(config.architecturePath)) {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "architecture_exists", `${config.architectureRelative} が既にあります。中身を突き合わせて 1 つにまとめてから、移動の元を消してください。`, { written: false });
    return;
  }
  const source = path9.resolve(config.docRoot, fromRelative);
  const real = realFileInside(source, config.docRoot);
  if (real === null) {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "source_outside_root", `${fromRelative} の実体がリポジトリの中の通常のファイルではありません。中身を確かめてから手で ${config.architectureRelative} へ移してください。`, { written: false });
    return;
  }
  let nextConfig = null;
  try {
    if (fs9.existsSync(config.configPath)) {
      nextConfig = withoutFolder(readConfigText(config.configPath, config.docRoot), config.docRoot, source);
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
      } catch {}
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
    emitWriteFailure(command, "source_remove_failed", `文書は ${config.architectureRelative} へ写しましたが、元の ${fromRelative} を消せませんでした: ${messageOf(error)}`, { written: true, from: fromRelative, to: config.architectureRelative });
    return;
  }
  let configUpdated = false;
  if (nextConfig !== null) {
    try {
      writeFileAtomic(config.configPath, nextConfig);
      configUpdated = true;
    } catch (error) {
      emitWriteFailure(command, "config_write_failed", `文書は ${config.architectureRelative} へ移しましたが、${config.configPath} の paths.architecture から ${fromRelative} を外せませんでした: ${messageOf(error)}`, { written: true, from: fromRelative, to: config.architectureRelative });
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
  if (path10.basename(here) === "metatron.mjs")
    return here;
  const pluginRoot = path10.resolve(path10.dirname(here), "..", "..");
  return path10.join(pluginRoot, "scripts", "metatron.mjs");
}
var CLI_COMMAND = "metatron-run metatron.mjs";
function commandLine(args) {
  return `${CLI_COMMAND} ${args}`;
}
var INPUT_SCHEMAS = {
  "stage-architecture": {
    input: "{ sections: [{ heading, body } | { heading, remove: true }], reason? }",
    headings: [...ARCHITECTURE_HEADINGS],
    note: "remove: true の削除は見出し許可リストの制限を受けません(body との同時指定は拒否)。書き込みは commit-architecture --staging-id <id>。"
  }
};
var USAGE_LINES = [
  `usage: ${CLI_COMMAND} <subcommand> [options]`,
  "",
  "読み取り(常に exit 0):",
  "  get config",
  "  get architecture [--section <見出し>] [--architecture <path>]",
  "  get domains [--architecture <path>]",
  "  scan [--architecture <path>]",
  "  diff-architecture [--architecture <path>]",
  "",
  "段階(拒否は非 0):",
  "  stage-architecture --input <path> [--architecture <path>]",
  "",
  "書き込み(拒否・失敗は非 0):",
  "  commit-architecture --staging-id <id> [--architecture <path>]",
  "  init-config",
  "  move-architecture --from <path>",
  "",
  "検査(違反 1、定義や走査の問題 2、内部エラー 3):",
  "  check [--architecture <path>]"
];

// src/cli/get.ts
function configOf(cwd) {
  return loadConfig(cwd);
}
function targetOf(command, config, ctx) {
  const result = resolveTarget(config, ctx.flags);
  if (result.ok)
    return result.target;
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
    migrationCandidates: config.migrationCandidates,
    folderArchitectures: folderArchitectures.map(({ relative, exists, outside }) => ({
      relative,
      exists,
      outside
    })),
    cli: {
      path: metatronCliPath(),
      command: CLI_COMMAND,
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
  if (target === null)
    return;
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
    emitReadFailure(command, "outside_root", outsideDocumentMessage(target.path), {
      path: target.path,
      exists: false,
      section: section ?? null,
      warnings
    });
    return;
  }
  if (!file.exists) {
    emitReadFailure(command, "not_created", `${target.path} は未作成です。stage-architecture${target.path === config.architecturePath ? "" : ` --architecture ${target.relative}`} で新規作成の diff を取得できます。`, {
      path: target.path,
      exists: false,
      section: section ?? null,
      warnings
    });
    return;
  }
  if (section !== undefined) {
    const found = findSection(doc, section.trim());
    if (found === undefined) {
      emitReadFailure(command, "section_not_found", `セクション「${section}」は ${target.path} にありません。`, {
        path: target.path,
        exists: true,
        section,
        headings: doc.sections.map((s) => s.heading),
        warnings
      });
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
    eol: doc.eol === `\r
` ? "crlf" : "lf",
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
  if (target === null)
    return;
  const file = readDocument(target.path, config.docRoot);
  const result = extractDomains(file.text);
  const warnings = [
    ...config.warnings,
    ...file.warnings,
    ...file.outside ? [] : result.warnings
  ];
  noteWarnings(warnings);
  if (file.outside) {
    emitReadFailure(command, "outside_root", outsideDocumentMessage(target.path), {
      path: target.path,
      exists: false,
      reason: "outside_root",
      domains: null,
      warnings
    });
    return;
  }
  if (!result.ok) {
    emitReadFailure(command, result.reason ?? "block_not_found", result.message ?? "ドメインマップを読めませんでした。", {
      path: target.path,
      exists: file.exists,
      reason: result.reason,
      domains: null,
      warnings
    });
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
  const command = target === undefined ? "get" : `get ${target}`;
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
        emitReadFailure(command, "unknown_target", `get の対象は ${GET_TARGETS.join(" / ")} のいずれかです(受領: ${JSON.stringify(target ?? null)})。`, { targets: GET_TARGETS });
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
  for (let i = n - 1;i >= 0; i--) {
    for (let j = m - 1;j >= 0; j--) {
      lcs[i * width + j] = a[i] === b[j] ? lcs[(i + 1) * width + (j + 1)] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + (j + 1)]);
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
  if (a.length === 0 && b.length === 0)
    return { ...base, unified: "" };
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
    const reason = `行数が上限 ${MAX_DIFF_LINES} を超えたため unified diff を省略した(${a.length} 行 → ${b.length} 行)。sections の before / after から提示すること。`;
    return {
      ...base,
      unified: `(差分を省略しました: ${reason})`,
      truncated: true,
      truncatedReason: reason
    };
  }
  const entries = diffOps(a, b);
  const changed = entries.map((e) => e.kind !== "eq");
  if (!changed.includes(true))
    return { ...base, unified: "" };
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
      while (run < entries.length && !changed[run])
        run++;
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
        if (aStart === 0)
          aStart = entry.aNo;
        aCount++;
      }
      if (entry.kind !== "del") {
        if (bStart === 0)
          bStart = entry.bNo;
        bCount++;
      }
    }
    out.push(`@@ -${aStart},${aCount} +${bStart},${bCount} @@`);
    for (const entry of slice) {
      const prefix = entry.kind === "eq" ? " " : entry.kind === "del" ? "-" : "+";
      out.push(`${prefix}${entry.line}`);
    }
  }
  return { ...base, unified: out.join(`
`) };
}

// src/cli/stage.ts
function keyed(body) {
  const seen = new Map;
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
    fromLabel: `${section} (現行)`,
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
  const keys = (list) => list.map((s) => s.key).join("\x00");
  if (keys(before) !== keys(after))
    return wholeSection(section, beforeBody, afterBody);
  const last = after.length - 1;
  const result = after.map((a, i) => {
    const b = before[i];
    const text = (s) => `${s.line ?? ""}
${i === last ? s.body.replace(/\n+$/, "") : s.body}`;
    const changed = text(b) !== text(a);
    const label = a.heading ?? "(冒頭)";
    const diff = changed ? unifiedDiff(b.body, a.body, {
      fromLabel: `${section} / ${label} (現行)`,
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
  if (!diff.truncated)
    return reminder;
  return `${reminder} なお unified diff は省略されている(diff.truncated)。照合と提示には diff.sections を使うこと。省略されたまま承認を求めない。`;
}
function runStageArchitecture(ctx) {
  const command = "stage-architecture";
  const input = loadInputJson(ctx.flags);
  if (!input.ok) {
    emitWriteFailure(command, input.error, input.message, { valid: false }, EXIT_USAGE);
    return;
  }
  if (!isPlainObject4(input.value)) {
    emitWriteFailure(command, "invalid_input", `${input.source} のトップレベルは { sections: [{ heading, body } | { heading, remove: true }] } のオブジェクトである必要があります。`, { valid: false }, EXIT_USAGE);
    return;
  }
  const config = loadConfig(ctx.cwd);
  const resolved = resolveTarget(config, ctx.flags);
  if (!resolved.ok) {
    emitWriteFailure(command, "unknown_architecture", resolved.message, { valid: false, stagingId: null }, EXIT_USAGE);
    return;
  }
  const { target } = resolved;
  const file = readDocument(target.path, config.docRoot);
  if (file.outside) {
    emitWriteFailure(command, "outside_root", outsideDocumentMessage(target.path), { valid: false, stagingId: null, path: target.path });
    return;
  }
  if (!file.exists && file.warnings.length > 0) {
    emitWriteFailure(command, "write_failed", `${target.path} を読めないため、stage しません。権限を確かめてください。`, {
      valid: false,
      stagingId: null,
      path: target.path,
      warnings: file.warnings
    });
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
    fromLabel: `${target.relative} (現行)`,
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
    diff: diffPayload(diff, sectionDiffs(file.text, update.text, update.applied)),
    expiresAt: new Date(staged.expiresAt).toISOString(),
    warnings,
    next: commandLine(`commit-architecture --staging-id ${staged.stagingId}`),
    reminder: withTruncationNote(diff, "diff.sections の before / after を、ユーザーが承認した文面と照合すること。一致すれば承認を取り直さずに commit-architecture を実行する。ただし warnings に行数以外の警告があれば、先に示して書き込んでよいかを尋ねる。承認を得ていないか一致しないセクションは、subsections の changed な要素を全文提示し、承認を得るまで commit-architecture を実行しないこと。CLI は承認の有無を判定できない。")
  });
}

// src/cli/main.ts
var READ_SUBCOMMANDS = new Set(["get", "scan", "diff-architecture"]);
var WRITE_SUBCOMMANDS = new Set([
  "stage-architecture",
  "commit-architecture",
  "init-config",
  "move-architecture"
]);
var CHECK_SUBCOMMANDS = new Set(["check"]);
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
  for (const line of USAGE_LINES)
    note(line);
  process.exitCode = exitCode;
}
function main(argv, cwd = process.cwd()) {
  const { positionals, flags, errors } = parseArgs(argv);
  const subcommand = positionals[0];
  const isRead = subcommand !== undefined && READ_SUBCOMMANDS.has(subcommand);
  const isWrite = subcommand !== undefined && WRITE_SUBCOMMANDS.has(subcommand);
  const isCheck = subcommand !== undefined && CHECK_SUBCOMMANDS.has(subcommand);
  if (subcommand === undefined || !isRead && !isWrite && !isCheck) {
    emitUsage("metatron", subcommand === undefined ? "サブコマンドを指定してください。" : `不明なサブコマンド: ${subcommand}`, EXIT_USAGE);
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
        emitUsage("metatron", `不明なサブコマンド: ${subcommand}`, EXIT_USAGE);
        return;
    }
  } catch (error) {
    if (isRead) {
      emitReadFailure(subcommand, "internal_error", messageOf(error));
      return;
    }
    if (isCheck) {
      emitWriteFailure(subcommand, "internal_error", messageOf(error), {}, EXIT_INTERNAL);
      return;
    }
    emitWriteFailure(subcommand, "internal_error", messageOf(error), {
      written: false
    });
  }
}

// src/metatron-cli.ts
main(process.argv.slice(2));
