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
var DOMAINS_MARKER = "metatron:domains";
var UNCLOSED_FENCE_WARNING = "閉じていないコードフェンスがあります。未閉フェンス以降を 1 セクションとして扱いました。";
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
    const body = joinRaw(lines, startLine + 1, endLine);
    sections.push({
      heading: headings[s],
      headingLine: lines[startLine].text,
      startLine,
      endLine,
      body,
      raw: lines[startLine].raw + body
    });
  }
  const preambleEnd = starts.length > 0 ? starts[0] : lines.length;
  return {
    text,
    eol,
    preamble: joinRaw(lines, 0, preambleEnd),
    sections,
    error: scan.unclosed ? "unclosed_fence" : null,
    warnings: []
  };
}
function parseArchitectureForRead(text) {
  const doc = parseArchitecture(text);
  if (doc.error === null)
    return doc;
  return { ...doc, warnings: [UNCLOSED_FENCE_WARNING] };
}
function findSection(doc, heading) {
  return doc.sections.find((s) => s.heading === heading);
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
var DOCUMENT_NAMES = [
  ARCHITECTURE_PATH,
  "CLAUDE.md",
  "AGENTS.md"
];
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
function isDocumentName(value) {
  return DOCUMENT_NAMES.includes(value);
}
function resolveDocument(raw, warnings) {
  if (raw === undefined)
    return ARCHITECTURE_PATH;
  if (isDocumentName(raw))
    return raw;
  warnings.push(`document の値(${JSON.stringify(raw)})は ${DOCUMENT_NAMES.join("・")} のどれでもないため、${ARCHITECTURE_PATH} を使います。`);
  return ARCHITECTURE_PATH;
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
    const name = path3.basename(absolute);
    if (name === ARCHITECTURE_PATH)
      continue;
    if (["claude.md", "agents.md", "claude.local.md"].includes(name.toLowerCase()))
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
function buildConfig(docRoot, configPath, configExists, folders, warnings, excludeAgentTypes = [], renamed = [], document = ARCHITECTURE_PATH) {
  const migrationCandidates = document === ARCHITECTURE_PATH ? migrationWarning(docRoot, folders, warnings, renamed) : [];
  return {
    docRoot,
    configPath,
    configExists,
    document,
    architecturePath: path3.resolve(docRoot, document),
    architectureRelative: document,
    folderArchitecturePaths: folders,
    migrationCandidates,
    excludeAgentTypes,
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
  const document = resolveDocument(source?.document, warnings);
  let foldersRaw = paths?.architecture;
  if (document !== ARCHITECTURE_PATH) {
    const empty = foldersRaw === undefined || foldersRaw === "" || Array.isArray(foldersRaw) && foldersRaw.length === 0;
    if (!empty)
      warnings.push(`document が ${document} のため、paths.architecture を無視します。`);
    foldersRaw = undefined;
  }
  const folders = resolveFolderArchitectures(docRoot, foldersRaw, warnings);
  const excludeAgentTypes = resolveExcludeAgentTypes(source, warnings);
  return buildConfig(docRoot, configPath, configExists, folders, warnings, excludeAgentTypes, renamedFolders(docRoot, foldersRaw), document);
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
function blankFencedBlocks(text) {
  const kept = [];
  let fenceChar = null;
  let fenceLength = 0;
  for (const rawLine of text.split(`
`)) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const rest = /^ {4,}/.test(line) ? line : line.replace(/^ {0,3}/, "");
    if (fenceChar !== null) {
      kept.push("");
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
      kept.push("");
      continue;
    }
    kept.push(line);
  }
  return kept.join(`
`);
}
function extractInlineCode(text) {
  return blankFencedBlocks(text).split(`
`).flatMap((body, index) => [...body.matchAll(/`([^`]+)`/g)].map((m) => ({
    code: (m[1] ?? "").trim(),
    line: index + 1
  })));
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
    if (["readme.md", "claude.md", "agents.md"].includes(lower))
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
  domain_gap: 0,
  domain_dead_glob: 1
};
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
function diffDirectories(result, text, skipped) {
  if (text === "")
    return;
  const unlisted = result.tree.filter((entry) => entry.type === "directory" && entry.depth === 1 && !text.includes(entry.path)).map((entry) => entry.path);
  if (unlisted.length > 0) {
    skipped.push(`ディレクトリ構成の未記載: 文書に名前の無いトップレベルのディレクトリ(${unlisted.join(", ")})は、全件を書かない規定のため乖離として扱いませんでした。`);
  }
  const seen = new Set;
  const unconfirmed = [];
  for (const { code, line } of extractInlineCode(text)) {
    const token = code.replace(/\/+$/, "");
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
    unconfirmed.push(`${token}(${line} 行目)`);
  }
  if (unconfirmed.length > 0) {
    skipped.push(`ディレクトリの実在の未確認: 文書に書かれた次のパスは、ルートからは実在を確かめられませんでした。パッケージ内の相対パスやリンクの先でありうるため、消えたとは断定していません。どこを指すかを確かめてください: ${unconfirmed.join(", ")}`);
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
  const sources = collectSources(input.scan, skipped);
  skipped.push("技術スタック / コマンド定義の突き合わせ: 要約として書く節のため機械的には検出しません。書かれた技術とコマンドが sources に残っているかを読んで確かめてください。");
  diffDirectories(input.scan, input.text, skipped);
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
import fs5 from "node:fs";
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
      outside: true,
      warnings: []
    };
    if (!pathInside(filePath, root))
      return outside;
    const real = realFileInside(filePath, root);
    if (real === null) {
      fs5.statSync(filePath);
      return outside;
    }
    const buf = readRealFile(real);
    if (buf === null)
      return outside;
    return {
      path: filePath,
      exists: true,
      text: buf.toString("utf8"),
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
      outside: false,
      warnings
    };
  }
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

// src/cli/target.ts
import path5 from "node:path";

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

// src/cli/target.ts
function relativeOf(docRoot, p) {
  return path5.relative(docRoot, p).split(path5.sep).join("/");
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
  if (raw === "" || path5.isAbsolute(raw)) {
    return {
      ok: false,
      message: `--architecture には docRoot からの相対パスを渡してください。受け付ける文書: ${accepted}`
    };
  }
  const resolved = path5.resolve(config.docRoot, raw);
  if (resolved === config.architecturePath)
    return { ok: true, target: root };
  if (config.folderArchitecturePaths.includes(resolved)) {
    return {
      ok: true,
      target: {
        path: resolved,
        relative: relativeOf(config.docRoot, resolved),
        baseDir: path5.dirname(resolved)
      }
    };
  }
  const hint = config.document === ARCHITECTURE_PATH ? "(フォルダの文書は metatron.config.json の paths.architecture に挙げる)" : `(document が ${config.document} のときは、フォルダの文書を対象にできません)`;
  return {
    ok: false,
    message: `${raw} は metatron の対象の文書ではありません。受け付ける文書: ${accepted}${hint}`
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
    const scanned = scan(ctx.cwd, {
      root: target.baseDir,
      boundary: config.docRoot
    });
    const result = diffArchitecture({
      scan: scanned,
      text: file.text,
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

// src/cli/config-file.ts
import fs7 from "node:fs";
import path7 from "node:path";

// src/lib/atomic-write.ts
import crypto from "node:crypto";
import fs6 from "node:fs";
import path6 from "node:path";
function errnoCode(error) {
  return error?.code;
}
function resolveWriteTarget(target) {
  try {
    return fs6.realpathSync(target);
  } catch (error) {
    if (errnoCode(error) !== "ENOENT")
      throw error;
  }
  return resolveLoose(path6.resolve(target));
}
function existingIsDirectory(filePath) {
  try {
    return fs6.lstatSync(filePath).isDirectory();
  } catch {
    return false;
  }
}
function existingMode(filePath) {
  try {
    const stat = fs6.lstatSync(filePath);
    return stat.isSymbolicLink() ? null : stat.mode & 4095;
  } catch (error) {
    if (errnoCode(error) === "ENOENT")
      return null;
    throw error;
  }
}
function writeFileAtomic(target, data) {
  const dest = resolveWriteTarget(target);
  if (existingIsDirectory(dest)) {
    const err = new Error(`EISDIR: illegal operation on a directory, '${dest}'`);
    err.code = "EISDIR";
    throw err;
  }
  fs6.mkdirSync(path6.dirname(dest), { recursive: true });
  const mode = existingMode(dest);
  const tmp = `${dest}.tmp-${crypto.randomUUID()}`;
  try {
    fs6.writeFileSync(tmp, data);
    if (mode !== null)
      fs6.chmodSync(tmp, mode);
    fs6.renameSync(tmp, dest);
  } catch (error) {
    try {
      fs6.rmSync(tmp, { force: true });
    } catch {}
    throw error;
  }
}

// src/cli/config-file.ts
function runInitConfig(ctx) {
  const command = "init-config";
  const document = stringFlag(ctx.flags, "document");
  if (document !== undefined && !isDocumentName(document)) {
    emitWriteFailure(command, "invalid_option", `--document には ${DOCUMENT_NAMES.join("・")} のどれかを渡してください(受領: ${JSON.stringify(document)})。`, { written: false }, EXIT_USAGE);
    return;
  }
  const { configPath, docRoot, warnings } = loadConfig(ctx.cwd);
  let configCreated;
  let configUpdated = false;
  try {
    configCreated = createConfigIfMissing(configPath, document);
    if (!configCreated && document !== undefined)
      configUpdated = writeDocument(configPath, docRoot, document);
  } catch (error) {
    noteWarnings(warnings);
    emitWriteFailure(command, error instanceof InvalidConfigError ? "invalid_config" : "write_failed", messageOf(error), { written: false });
    return;
  }
  const after = loadConfig(ctx.cwd);
  noteWarnings(after.warnings);
  emitResult(command, {
    ok: true,
    written: configCreated || configUpdated,
    configPath,
    configCreated,
    document: after.document,
    warnings: after.warnings
  });
}

class InvalidConfigError extends Error {
}
function writeDocument(configPath, docRoot, document) {
  let raw;
  let parsed;
  try {
    raw = readConfigText(configPath, docRoot);
    parsed = JSON.parse(raw);
  } catch {
    throw new InvalidConfigError(`${configPath} を JSON として読めないか、実体がそのフォルダの中の通常のファイルでないため、書き換えません。中身を直してからやり直してください。`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new InvalidConfigError(`${configPath} のトップレベルがオブジェクトでないため、書き換えません。中身を直してからやり直してください。`);
  const source = parsed;
  if (source.version !== undefined && source.version !== SUPPORTED_VERSION)
    throw new InvalidConfigError(`${configPath} の version(${JSON.stringify(source.version)})が未知のため、書き換えません。metatron を更新するか、version を ${SUPPORTED_VERSION} に直してからやり直してください。`);
  if (source.document === document)
    return false;
  source.document = document;
  const text = `${JSON.stringify(source, null, indentOf(raw))}
`;
  writeFileAtomic(configPath, raw.includes(`\r
`) ? text.replaceAll(`
`, `\r
`) : text);
  return true;
}
function createConfigIfMissing(configPath, document) {
  let fd;
  try {
    fd = fs7.openSync(configPath, "wx");
  } catch (error) {
    if (error.code !== "EEXIST")
      throw error;
    if (fs7.existsSync(configPath))
      return false;
    throw new Error(`${configPath} に読めないもの(切れた symlink など)があるため、設定ファイルを作れません。`);
  }
  try {
    const body = { version: SUPPORTED_VERSION, document };
    fs7.writeFileSync(fd, `${JSON.stringify(body, null, 2)}
`);
  } catch (error) {
    try {
      fs7.closeSync(fd);
    } catch {}
    fs7.rmSync(configPath, { force: true });
    throw error;
  }
  fs7.closeSync(fd);
  return true;
}
function toPosix3(value) {
  return value.split(path7.sep).join("/");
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
  const matches = (item) => typeof item === "string" && path7.resolve(docRoot, item.replace(/\\/g, "/")) === target;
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
  const fromRelative = toPosix3(path7.relative(config.docRoot, path7.resolve(config.docRoot, from)));
  if (!config.migrationCandidates.includes(fromRelative)) {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "not_a_candidate", `${fromRelative} は移動の候補ではありません。候補: ${config.migrationCandidates.join("・") || "無し"}`, { written: false, candidates: config.migrationCandidates });
    return;
  }
  if (path7.extname(fromRelative).toLowerCase() !== ".md") {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "not_markdown", `${fromRelative} は Markdown(拡張子 .md)ではないため移しません。中身を確かめてから手で ${config.architectureRelative} へ移してください。`, { written: false });
    return;
  }
  let architectureIsLink = false;
  try {
    architectureIsLink = fs7.lstatSync(config.architecturePath).isSymbolicLink();
  } catch {}
  if (architectureIsLink && !pathInside(config.architecturePath, config.docRoot)) {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "outside_root", outsideDocumentMessage(config.architecturePath), { written: false });
    return;
  }
  if (fs7.existsSync(config.architecturePath)) {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "architecture_exists", `${config.architectureRelative} が既にあります。中身を突き合わせて 1 つにまとめてから、移動の元を消してください。`, { written: false });
    return;
  }
  const source = path7.resolve(config.docRoot, fromRelative);
  const real = realFileInside(source, config.docRoot);
  if (real === null) {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "source_outside_root", `${fromRelative} の実体がリポジトリの中の通常のファイルではありません。中身を確かめてから手で ${config.architectureRelative} へ移してください。`, { written: false });
    return;
  }
  const linked = ["CLAUDE.md", "AGENTS.md"].find((name) => realFileInside(path7.join(config.docRoot, name), config.docRoot) === real);
  if (linked !== undefined) {
    noteWarnings(config.warnings);
    emitWriteFailure(command, "source_linked", `${linked} が ${fromRelative} へのリンクのため、移すと ${linked} を読めなくなります。${linked} を通常のファイルに置き換えてからやり直してください。`, { written: false });
    return;
  }
  let nextConfig = null;
  try {
    if (fs7.existsSync(config.configPath)) {
      nextConfig = withoutFolder(readConfigText(config.configPath, config.docRoot), config.docRoot, source);
    }
  } catch {
    nextConfig = null;
  }
  try {
    fs7.copyFileSync(real, config.architecturePath, fs7.constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== "EEXIST") {
      try {
        fs7.rmSync(config.architecturePath, { force: true });
      } catch {}
    }
    noteWarnings(config.warnings);
    emitWriteFailure(command, "write_failed", messageOf(error), {
      written: false
    });
    return;
  }
  try {
    fs7.unlinkSync(source);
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
import fs8 from "node:fs";
import path9 from "node:path";

// src/cli/paths.ts
import path8 from "node:path";
import { fileURLToPath } from "node:url";
function metatronCliPath() {
  const here = fileURLToPath(import.meta.url);
  if (path8.basename(here) === "metatron.mjs")
    return here;
  const pluginRoot = path8.resolve(path8.dirname(here), "..", "..");
  return path8.join(pluginRoot, "scripts", "metatron.mjs");
}
var CLI_COMMAND = "metatron-run metatron.mjs";
function commandLine(args) {
  return `${CLI_COMMAND} ${args}`;
}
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
  "書き込み(拒否・失敗は非 0):",
  "  init-config [--document <名前>]",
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
    const outside = !pathInside(p, config.docRoot) || fs8.existsSync(p) && realFileInside(p, config.docRoot) === null;
    return { exists: !outside && fs8.existsSync(p), outside };
  };
  const folderArchitectures = config.folderArchitecturePaths.map((p) => ({
    path: p,
    relative: path9.relative(config.docRoot, p).split(path9.sep).join("/"),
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
    document: config.document,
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
      initConfig: commandLine("init-config"),
      moveArchitecture: commandLine("move-architecture --from <path>")
    },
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
    const movable = config.migrationCandidates.filter((p) => path9.extname(p).toLowerCase() === ".md");
    const next = target.path !== config.architecturePath ? "" : movable.length > 0 ? `${movable.join("、")} を /metatron:update で移します。` : config.document !== ARCHITECTURE_PATH && realFileInside(path9.join(config.docRoot, ARCHITECTURE_PATH), config.docRoot) !== null ? `残っている ${ARCHITECTURE_PATH} を /metatron:update で移します。` : "/metatron:init で作成します。";
    emitReadFailure(command, "not_created", file.warnings.length > 0 ? `${target.path} を読めません。権限などを確かめてください。` : `${target.path} は未作成です。${next}`, {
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
  const lineWarning = config.document === ARCHITECTURE_PATH ? lineLimitWarning(lineCount) : null;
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

// src/cli/main.ts
var READ_SUBCOMMANDS = new Set(["get", "scan", "diff-architecture"]);
var WRITE_SUBCOMMANDS = new Set(["init-config", "move-architecture"]);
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
