#!/usr/bin/env node

// src/check.ts
import { createHash, randomUUID } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path3 from "node:path";

// src/lib/extract.ts
import path from "node:path";
var LANG_OF_EXT = {};
for (const [lang, exts] of [
  ["markdown", ".md .mdx .markdown .txt"],
  ["html", ".html .htm"],
  [
    "slash",
    ".ts .tsx .js .mjs .cjs .jsx .java .kt .go .rs .c .h .cpp .cs .swift .dart .scala"
  ],
  ["hash", ".sh .bash .zsh .rb .yaml .yml .toml .r .pl"],
  ["python", ".py"],
  ["dash", ".sql .lua .hs"]
]) {
  for (const ext of exts.split(" ")) LANG_OF_EXT[ext] = lang;
}
var KANA = /[ぁ-ゟ゠-ヿ]/;
var PLACEHOLDER = "\u7532";
var INLINE_CODE = /(`+)[^`]+\1/g;
var URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'*+,;=%]+/g;
var MARKER = "native-japanese: ignore-file";
var MD_MARKER = `<!-- ${MARKER} -->`;
var CODE_MARKER = {
  slash: new RegExp(`^(?://\\s*${MARKER}|/\\*\\s*${MARKER}\\s*\\*/)$`),
  hash: new RegExp(`^#\\s*${MARKER}$`),
  python: new RegExp(`^#\\s*${MARKER}$`),
  dash: new RegExp(`^--\\s*${MARKER}$`),
  cell: new RegExp(`^(?://|#)\\s*${MARKER}$`)
};
function isHtml(p) {
  return langOf({ path: p, text: "" }) === "html";
}
function langOf(src) {
  if (src.cellType) return src.cellType === "markdown" ? "markdown" : "cell";
  return LANG_OF_EXT[path.extname(src.path).toLowerCase()] ?? null;
}
function splitLines(text) {
  return text.split("\n").map((l) => l.replace(/\r$/, ""));
}
function fenceMask(lines) {
  let fence = null;
  return lines.map((l) => {
    const m = /^\s*(`{3,}|~{3,})/.exec(l);
    if (fence === null) {
      if (m) fence = m[1];
      return m !== null;
    }
    const close = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
    if (close.test(l)) fence = null;
    return true;
  });
}
function commentsOf(lines, lang) {
  let inBlock = false;
  let triple = null;
  return lines.map((line) => {
    if (lang === "slash") {
      if (!inBlock && /^\s*\*/.test(line)) {
        const e = line.indexOf("*/");
        return e < 0 ? line : line.slice(0, e);
      }
      const parts = [];
      let rest = line;
      let found = false;
      for (; ; ) {
        if (inBlock) {
          found = true;
          const e = rest.indexOf("*/");
          if (e < 0) {
            parts.push(rest);
            break;
          }
          parts.push(rest.slice(0, e));
          rest = rest.slice(e + 2);
          inBlock = false;
          continue;
        }
        const s = rest.indexOf("/*");
        const d = rest.indexOf("//");
        if (d >= 0 && (s < 0 || d < s)) {
          parts.push(rest.slice(d + 2));
          return parts.join(" ");
        }
        if (s < 0) break;
        inBlock = true;
        rest = rest.slice(s + 2);
      }
      return found ? parts.join(" ") : null;
    }
    if (lang === "python") {
      if (triple !== null) {
        const e2 = line.indexOf(triple);
        if (e2 < 0) return line;
        triple = null;
        return line.slice(0, e2);
      }
      const m2 = /#|"""|'''/.exec(line);
      if (!m2) return null;
      const rest = line.slice(m2.index + m2[0].length);
      if (m2[0] === "#") return rest;
      const e = rest.indexOf(m2[0]);
      if (e >= 0) return rest.slice(0, e);
      triple = m2[0];
      return rest;
    }
    const m = { hash: /#/, dash: /--/, cell: /\/\/|#/ }[lang].exec(line);
    return m ? line.slice(m.index + m[0].length) : null;
  });
}
function cleanComment(c) {
  return c.replace(/^[\s*/!#-]+/, "").trimEnd();
}
function toNoun(s) {
  return s.replace(INLINE_CODE, PLACEHOLDER).replace(URL_RE, PLACEHOLDER);
}
function extractLines(src) {
  const lang = langOf(src);
  if (lang === null || lang === "html") return [];
  const lines = splitLines(src.text);
  const out = [];
  if (lang === "markdown") {
    const fenced = fenceMask(lines);
    lines.forEach((l, i) => {
      if (fenced[i] || MD_QUOTE.test(l)) return;
      const text = l.replace(INLINE_CODE, (m) => " ".repeat(m.length));
      if (KANA.test(text)) out.push({ line: i + 1, text });
    });
    return out;
  }
  commentsOf(lines, lang).forEach((c, i) => {
    if (c === null) return;
    const text = cleanComment(c).replace(
      INLINE_CODE,
      (m) => " ".repeat(m.length)
    );
    if (KANA.test(text)) out.push({ line: i + 1, text });
  });
  return out;
}
function extractBlocks(src) {
  const lang = langOf(src);
  if (lang === null) return [];
  const lines = splitLines(src.text);
  const blocks = lang === "html" ? htmlBlocks(src.text) : lang === "markdown" ? markdownBlocks(lines) : commentBlocks(lines, lang);
  return blocks.filter((b) => KANA.test(b.text));
}
var Buf = class {
  constructor(kind) {
    this.kind = kind;
  }
  kind;
  text = "";
  lineOf = [];
  push(s, line) {
    this.text += s;
    for (let i = 0; i < s.length; i++) this.lineOf.push(line);
  }
};
function finish(buf) {
  const { text, lineOf } = buf;
  let out = "";
  const lo = [];
  const run = /[ \t\r]*\n[ \t\r\n]*/g;
  let at = 0;
  const copy = (end2) => {
    out += text.slice(at, end2);
    lo.push(...lineOf.slice(at, end2));
  };
  for (const m of text.matchAll(run)) {
    copy(m.index);
    at = m.index + m[0].length;
    const prev = out.at(-1);
    const next = text[at];
    if (prev === void 0 || next === void 0) continue;
    if (prev.charCodeAt(0) > 127 && next.charCodeAt(0) > 127) continue;
    out += " ";
    lo.push(lo.at(-1));
  }
  copy(text.length);
  const start = out.length - out.trimStart().length;
  const end = out.trimEnd().length;
  return {
    kind: buf.kind,
    text: out.slice(start, end),
    lineOf: lo.slice(start, end)
  };
}
var MD_HEADING = /^\s{0,3}#{1,6}(?:\s+|$)/;
var MD_TABLE = /^\s*\|/;
var MD_LIST = /^\s*(?:[-*+]|\d+[.)])\s+/;
var MD_QUOTE = /^\s*>/;
function markdownBlocks(lines) {
  const fenced = fenceMask(lines);
  const blocks = [];
  let cur = null;
  for (const [i, l] of lines.entries()) {
    const line = i + 1;
    const heading = MD_HEADING.exec(l);
    const list = MD_LIST.exec(l);
    const body = toNoun(l);
    const skipped = fenced[i] || l.trim() === "" || MD_QUOTE.test(l);
    if (cur && (skipped || heading || list || MD_TABLE.test(l))) {
      blocks.push(finish(cur));
      cur = null;
    }
    if (skipped) continue;
    if (heading || MD_TABLE.test(l)) {
      const b = new Buf(heading ? "heading" : "table");
      b.push(toNoun(heading ? l.slice(heading[0].length) : l), line);
      blocks.push(finish(b));
    } else if (list) {
      cur = new Buf("list");
      cur.push(toNoun(l.slice(list[0].length)), line);
    } else if (cur) {
      cur.push("\n", line);
      cur.push(body, line);
    } else {
      cur = new Buf("prose");
      cur.push(body, line);
    }
  }
  if (cur) blocks.push(finish(cur));
  return blocks;
}
function commentBlocks(lines, lang) {
  const blocks = [];
  let cur = null;
  commentsOf(lines, lang).forEach((c, i) => {
    const text = c === null ? "" : cleanComment(c);
    if (text === "") {
      if (cur) blocks.push(finish(cur));
      cur = null;
      return;
    }
    if (cur) cur.push("\n", i + 1);
    else cur = new Buf("comment");
    cur.push(toNoun(text), i + 1);
  });
  if (cur) blocks.push(finish(cur));
  return blocks;
}
var HTML_BLOCK_KIND = {
  li: "list",
  dt: "list",
  dd: "list",
  td: "table",
  th: "table"
};
for (const t of "p div section article header footer blockquote figcaption".split(
  " "
))
  HTML_BLOCK_KIND[t] = "prose";
for (let n = 1; n <= 6; n++) HTML_BLOCK_KIND[`h${n}`] = "heading";
var HTML_ENTITY = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  nbsp: "\xA0"
};
var HTML_TOKEN = /<!--[\s\S]*?-->|<(script|style|pre|code|template|svg)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?([a-zA-Z][\w-]*)[^>]*>|<![^>]*>|&(?:#[xX]([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|nbsp));/gi;
function htmlBlocks(text) {
  const blocks = [];
  const stack = [];
  const kindNow = () => stack.at(-1)?.kind ?? "prose";
  let buf = new Buf("prose");
  let line = 1;
  let at = 0;
  const flush = () => {
    if (buf.text !== "") blocks.push(finish(buf));
    buf = new Buf(kindNow());
  };
  const emit = (s) => {
    for (const ch of s) {
      buf.push(ch, line);
      if (ch === "\n") line++;
    }
  };
  const skip = (s) => {
    for (const ch of s) if (ch === "\n") line++;
  };
  for (const m of text.matchAll(HTML_TOKEN)) {
    emit(text.slice(at, m.index));
    at = m.index + m[0].length;
    const [whole, dropped, tag, hex, dec, named] = m;
    if (dropped !== void 0) {
      if (dropped.toLowerCase() === "code") buf.push(PLACEHOLDER, line);
      skip(whole);
    } else if (tag !== void 0) {
      const name = tag.toLowerCase();
      const kind = HTML_BLOCK_KIND[name];
      if (name === "br") flush();
      else if (kind !== void 0) {
        flush();
        if (!whole.startsWith("</")) {
          if (!whole.endsWith("/>")) stack.push({ name, kind });
        } else {
          const i = stack.findLastIndex((e) => e.name === name);
          if (i >= 0) stack.length = i;
        }
        buf.kind = kindNow();
      }
      skip(whole);
    } else if (hex !== void 0 || dec !== void 0) {
      const cp = hex !== void 0 ? Number.parseInt(hex, 16) : Number(dec);
      emit(cp <= 1114111 ? String.fromCodePoint(cp) : whole);
    } else if (named !== void 0) {
      emit(HTML_ENTITY[named.toLowerCase()]);
    } else skip(whole);
  }
  emit(text.slice(at));
  flush();
  return blocks;
}
function isDisciplineFile(src) {
  return /(^|[\\/])native-japanese([\\/][^\\/]+)?[\\/]references[\\/]discipline\.md$/.test(
    src.path
  );
}
function hasIgnoreMarker(src) {
  const lang = langOf(src);
  if (lang === null) return false;
  const lines = splitLines(src.text);
  if (lang === "markdown" || lang === "html") {
    const fenced = lang === "markdown" ? fenceMask(lines) : [];
    return lines.some((l, i) => !fenced[i] && l.trim() === MD_MARKER);
  }
  const re = CODE_MARKER[lang];
  return lines.some((l) => re.test(l.trim()));
}

// src/lib/morph.ts
var RUN_LENGTH = 4;
var MIN_ENDING_LENGTH = 2;
var POLITE_ENDINGS = /* @__PURE__ */ new Set(["\u307E\u3059", "\u3067\u3059", "\u307E\u3057\u305F", "\u3067\u3057\u305F"]);
var LONG_SENTENCE = 100;
var MIN_CLAUSE_CUTS = 2;
var MIN_SEGMENT_LENGTH = 30;
var MIN_MODIFIER_CLAUSES = 2;
var NOT_MODIFIED = new Set(
  "\u3053\u3068 \u3082\u306E \u306E \u3068\u304D \u6642 \u969B \u305F\u3073 \u5EA6 \u305F\u3081 \u3088\u3046 \u3068\u3053\u308D \u5834\u5408 \u5F8C \u524D \u9593 \u3046\u3061 \u307E\u307E".split(
    " "
  )
);
var ASCII_SYMBOL = /^[!-/:-@[-`{-~]+$/;
var SEGMENT_CUT = /^[()（）[\]「」『』【】:：]+$/;
var MATCH_LENGTH = 20;
var TERMINATORS = /* @__PURE__ */ new Set(["\u3002", "\uFF01", "\uFF1F"]);
var RULES = {
  "bunmatsu-renzoku": {
    category: "\u6587",
    advice: "4 \u6587\u76EE\u306E\u6587\u672B\u306E\u5F62\u3092\u5909\u3048\u308B\u304B\u3001\u96A3\u306E\u6587\u3068\u3064\u306A\u3050"
  },
  "bun-nagasa": {
    category: "\u6587",
    advice: "\u8FF0\u8A9E\u3092\u542B\u3080\u4FEE\u98FE\u8A9E\u306E\u5207\u308C\u76EE\u3067\u6587\u3092\u5206\u3051\u308B\u3002\u5206\u3051\u305F\u5F8C\u3082\u4E3B\u8A9E\u3068\u5FC5\u8981\u306A\u4E8B\u5B9F\u3092\u6B8B\u3059"
  },
  "rentai-kasanari": {
    category: "\u6587",
    advice: "\u8FF0\u8A9E\u3092\u542B\u3080\u4FEE\u98FE\u8A9E\u3092 1 \u3064\u6B8B\u3057\u3001\u6B8B\u308A\u306F\u524D\u306E\u6587\u306B\u51FA\u3059\u3002\u6642\u7CFB\u5217\u304B\u56E0\u679C\u306E\u9806\u306B\u4E26\u3079\u308B"
  }
};
function toToken(raw) {
  const d = raw.details;
  return {
    surface: raw.surface,
    pos: d[0] ?? "",
    pos1: d[1] ?? "",
    pos2: d[2] ?? "",
    conjType: d[4] ?? "",
    conjForm: d[5] ?? "",
    base: d[6] ?? ""
  };
}
function splitSentences(text) {
  const out = [];
  let start = 0;
  const push = (end) => {
    const s = text.slice(start, end);
    const lead = s.length - s.trimStart().length;
    if (s.trim() !== "") out.push({ start: start + lead, end });
    start = end;
  };
  for (let i = 0; i < text.length; i++)
    if (TERMINATORS.has(text[i])) push(i + 1);
  push(text.length);
  return out;
}
function sentencesOf(text, analyzer) {
  const sentences = splitSentences(text).map((r) => ({
    ...r,
    tokens: []
  }));
  let at = 0;
  let k = 0;
  for (const raw of analyzer.tokenize(text)) {
    const i = text.indexOf(raw.surface, at);
    const pos = i < 0 ? at : i;
    at = pos + raw.surface.length;
    while (k < sentences.length - 1 && pos >= sentences[k].end)
      k++;
    sentences[k]?.tokens.push(toToken(raw));
  }
  return sentences;
}
var isVerbLike = (t) => t.pos === "\u52D5\u8A5E" || t.pos === "\u5F62\u5BB9\u8A5E" || t.pos === "\u52A9\u52D5\u8A5E";
function isEndingPart(t) {
  if (t.pos === "\u52A9\u52D5\u8A5E" || t.pos === "\u52A9\u8A5E") return true;
  if (t.pos === "\u52D5\u8A5E") return t.pos1 === "\u975E\u81EA\u7ACB" || t.pos1 === "\u63A5\u5C3E";
  return t.pos === "\u540D\u8A5E" && t.pos1 === "\u975E\u81EA\u7ACB";
}
function endingStart(ts) {
  let last = ts.length;
  while (last > 0 && ts[last - 1].pos === "\u8A18\u53F7") last--;
  let stop = last;
  while (stop > 0 && isEndingPart(ts[stop - 1])) stop--;
  return { stop, last };
}
function endingOf(ts) {
  const { stop, last } = endingStart(ts);
  return ts.slice(stop, last).map((t) => t.surface).join("");
}
var len = (s) => [...s.replace(/\s/g, "")].length;
function clauseCuts(ts) {
  let n = 0;
  for (let k = 1; k < ts.length; k++) {
    const t = ts[k];
    if (t.pos !== "\u8A18\u53F7" || t.pos1 !== "\u8AAD\u70B9") continue;
    const p = ts[k - 1];
    if (p.pos === "\u52A9\u8A5E" && p.pos1 === "\u63A5\u7D9A\u52A9\u8A5E" || isVerbLike(p) && (p.conjForm === "\u9023\u7528\u5F62" || p.conjForm === "\u9023\u7528\u30C6\u63A5\u7D9A"))
      n++;
  }
  return n;
}
function modifierClauses(seg) {
  let n = 0;
  for (let m = 0; m < seg.length; m++) {
    const t = seg[m];
    if (!isVerbLike(t) || t.pos === "\u5F62\u5BB9\u8A5E") continue;
    if (t.conjForm !== "\u57FA\u672C\u5F62" && t.conjForm !== "\u4F53\u8A00\u63A5\u7D9A") continue;
    const prev = seg[m - 1];
    if (t.pos === "\u52A9\u52D5\u8A5E" && prev && (prev.pos1 === "\u5F62\u5BB9\u52D5\u8A5E\u8A9E\u5E79" || prev.pos2 === "\u5F62\u5BB9\u52D5\u8A5E\u8A9E\u5E79"))
      continue;
    let next = seg[m + 1];
    if (next?.pos === "\u63A5\u982D\u8A5E") next = seg[m + 2];
    if (next?.pos !== "\u540D\u8A5E" || ASCII_SYMBOL.test(next.surface)) continue;
    if (NOT_MODIFIED.has(next.surface)) continue;
    if (["\u63A5\u5C3E", "\u4EE3\u540D\u8A5E", "\u6570"].includes(next.pos1)) continue;
    n++;
  }
  return n;
}
function rentaiKasanari(ts) {
  const segs = [[]];
  for (const t of ts) {
    const cut = t.pos === "\u8A18\u53F7" && (t.pos1 === "\u8AAD\u70B9" || t.pos1 === "\u53E5\u70B9") || t.surface === "\u306F" && t.pos === "\u52A9\u8A5E" && t.pos1 === "\u4FC2\u52A9\u8A5E" || SEGMENT_CUT.test(t.surface);
    if (cut) segs.push([]);
    else segs.at(-1)?.push(t);
  }
  return segs.some(
    (seg) => modifierClauses(seg) >= MIN_MODIFIER_CLAUSES && len(seg.map((t) => t.surface).join("")) >= MIN_SEGMENT_LENGTH
  );
}
function runEnds(sentences) {
  const hits = /* @__PURE__ */ new Set();
  let prev = null;
  let count = 0;
  sentences.forEach((s, i) => {
    const e = endingOf(s.tokens);
    if ([...e].length < MIN_ENDING_LENGTH || POLITE_ENDINGS.has(e)) {
      prev = null;
      count = 0;
      return;
    }
    count = e === prev ? count + 1 : 1;
    prev = e;
    if (count === RUN_LENGTH) hits.add(i);
  });
  return hits;
}
var checked = (b) => b.kind !== "heading" && b.kind !== "table";
function checkBlocks(blocks, analyzer) {
  const out = [];
  for (const b of blocks) {
    if (!checked(b)) continue;
    const sentences = sentencesOf(b.text, analyzer);
    const runs = b.kind === "list" ? /* @__PURE__ */ new Set() : runEnds(sentences);
    sentences.forEach((s, i) => {
      const text = b.text.slice(s.start, s.end);
      const hit = (id) => out.push({
        line: b.lineOf[s.start],
        endLine: b.lineOf[s.end - 1],
        text,
        ruleId: id,
        ...RULES[id],
        match: [...text].slice(0, MATCH_LENGTH).join("")
      });
      if (runs.has(i)) hit("bunmatsu-renzoku");
      const body = TERMINATORS.has(text.at(-1)) ? text.slice(0, -1) : text;
      if (len(body) >= LONG_SENTENCE && clauseCuts(s.tokens) >= MIN_CLAUSE_CUTS)
        hit("bun-nagasa");
      if (rentaiKasanari(s.tokens)) hit("rentai-kasanari");
    });
  }
  return out;
}

// src/lib/lint.ts
function matchesOf(rule, text) {
  const flags = `${rule.pattern.flags.replace("g", "")}g`;
  return [...text.matchAll(new RegExp(rule.pattern.source, flags))];
}
var OPEN_OF = { "\u300D": "\u300C", "\u300F": "\u300E" };
function quotedMask(text) {
  const open = [];
  return [...text].flatMap((ch) => {
    const close = OPEN_OF[ch];
    const now = open.length > 0 && ch !== "\u300C" && ch !== "\u300E" && !close;
    if (ch === "\u300C" || ch === "\u300E") open.push(ch);
    else if (close) {
      const i = open.lastIndexOf(close);
      if (i >= 0) open.length = i;
    }
    return ch.length === 2 ? [now, now] : [now];
  });
}
function quoted(mask, m) {
  const start = m.index ?? 0;
  const end = start + Math.max(m[0].length, 1);
  for (let i = start; i < end; i++) if (!mask[i]) return false;
  return true;
}
var NOT_IN_TYPE_NAME = /[\s、。，．,.!?！？|/()（）[\]「」『』【】]/u;
function typeName(text, m) {
  const start = m.index ?? 0;
  const before = text.slice(Math.max(0, start - 3), start);
  const at = before.lastIndexOf("\u301C");
  return at >= 0 && !NOT_IN_TYPE_NAME.test(before.slice(at + 1));
}
function violation(rule, m, text, line, endLine) {
  return {
    line,
    endLine,
    text,
    ruleId: rule.id,
    category: rule.category,
    match: m[0],
    advice: rule.advice
  };
}
function lint(src, opts) {
  const whole = opts.wholeFile ?? src;
  if (hasIgnoreMarker(src) || hasIgnoreMarker(whole)) return [];
  const out = [];
  if (isHtml(src.path)) {
    for (const b of extractBlocks(whole)) {
      const mask = quotedMask(b.text);
      for (const rule of opts.rules) {
        for (const m of matchesOf(rule, b.text)) {
          if (quoted(mask, m) || typeName(b.text, m)) continue;
          const start = m.index ?? 0;
          const end = start + Math.max(m[0].length, 1) - 1;
          out.push(
            violation(
              rule,
              m,
              b.text,
              b.lineOf[start],
              b.lineOf[end]
            )
          );
        }
      }
    }
  } else {
    for (const { line, text } of extractLines(src)) {
      const mask = quotedMask(text);
      for (const rule of opts.rules) {
        for (const m of matchesOf(rule, text))
          if (!quoted(mask, m) && !typeName(text, m))
            out.push(violation(rule, m, text, line, line));
      }
    }
  }
  if (opts.analyzer)
    out.push(...checkBlocks(extractBlocks(whole), opts.analyzer));
  return out;
}
function findEditRanges(fileText, bodies) {
  const newlines = (s) => s.split("\n").length - 1;
  return bodies.map((body) => {
    const at = body === "" ? -1 : fileText.indexOf(body);
    if (at < 0) return null;
    const start = newlines(fileText.slice(0, at)) + 1;
    return { start, end: start + newlines(body.replace(/\n$/, "")) };
  });
}
function overlaps(v, ranges) {
  return ranges.some((r) => v.line <= r.end && r.start <= v.endLine);
}

// src/lib/patch.ts
var FILE_HEADER = /^\*\*\* (Add|Update|Delete) File: (.+)$/;
var MOVE_TO = /^\*\*\* Move to: (.+)$/;
function parsePatch(patch) {
  const files = [];
  let current = null;
  let run = [];
  const closeRun = () => {
    if (current && run.length > 0) current.bodies.push(`${run.join("\n")}
`);
    run = [];
  };
  const closeFile = () => {
    closeRun();
    if (current && current.bodies.length > 0) files.push(current);
    current = null;
  };
  for (const line of patch.split(/\r?\n/)) {
    const header = FILE_HEADER.exec(line);
    if (header) {
      closeFile();
      if (header[1] !== "Delete")
        current = {
          path: header[2].trim(),
          whole: header[1] === "Add",
          bodies: []
        };
      continue;
    }
    if (line.startsWith("*** End Patch")) break;
    if (!current) continue;
    const moved = MOVE_TO.exec(line);
    if (moved) {
      current.path = moved[1].trim();
      continue;
    }
    if (line.startsWith("+")) run.push(line.slice(1));
    else closeRun();
  }
  closeFile();
  return files;
}

// src/lib/rules.ts
var AVOID_ADVICE = "\u8A9E\u3092\u6D88\u3057\u3066\u5177\u4F53\u7684\u306A\u4E8B\u5B9F\u30FB\u6570\u5024\u30FB\u6761\u4EF6\u3092\u66F8\u304F";
var TRANSLATION = [
  {
    id: "koto-dekiru",
    category: "\u5197\u9577",
    pattern: /ことが(でき|可能)/u,
    advice: "\u300C\u3059\u308B\u3053\u3068\u304C\u3067\u304D\u300D\u306F\u300C\u3067\u304D\u300D\u306B\u3001\u300C\u301C\u3053\u3068\u304C\u3067\u304D\u300D\u306F\u53EF\u80FD\u5F62\u306B\u7E2E\u3081\u308B\u3002\u5426\u5B9A\u3084\u904E\u53BB\u306E\u6D3B\u7528(\u3067\u304D\u306A\u3044\u30FB\u3067\u304D\u305F)\u306F\u4FDD\u3064"
  },
  {
    id: "dash-insert",
    category: "\u7FFB\u8A33\u8ABF",
    pattern: /——|――/u,
    advice: "\u62EC\u5F27\u306B\u5165\u308C\u308B\u304B\u3001\u6587\u3092\u5206\u3051\u308B"
  },
  {
    // 動詞に続く「側」(失敗した側)と「高い側」「低い側」は、立場や位置を指す形と区別できないので拾わない
    id: "gawa-choice",
    category: "\u7FFB\u8A33\u8ABF",
    pattern: /(古い|新しい|多い|少ない)側(?![面近溝])/u,
    advice: "\u6BD4\u3079\u305F\u4E00\u65B9\u3092\u6307\u3059\u3068\u304D\u306F\u300C\u65B9\u300D\u3068\u66F8\u304F(\u53E4\u3044\u65B9)\u3002\u7ACB\u5834\u3084\u4F4D\u7F6E\u3092\u6307\u3059\u300C\u5074\u300D\u306F\u305D\u306E\u307E\u307E\u6B8B\u3059"
  }
];
var KATAKANA_OR_KANJI = "[\\u30A0-\\u30FA\\u30FC-\\u30FF\\p{sc=Han}]";
function wordPattern(entry) {
  const word = entry.replace(/^〜+|〜+$/g, "");
  const body = word.split("\u301C").map((part) => part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join(".{0,30}?");
  const head = new RegExp(`^${KATAKANA_OR_KANJI}`, "u").test(word) ? `(?<!${KATAKANA_OR_KANJI})` : "";
  return new RegExp(head + body, "u");
}
function avoidRules(discipline) {
  const section = discipline.split(/^## 避ける語[ \t]*$/m)[1]?.split(/^## /m)[0];
  if (section === void 0) return [];
  const rules = [];
  for (const line of section.split("\n")) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").map((c) => c.trim());
    const category = cells[1] ?? "";
    for (const m of (cells[2] ?? "").matchAll(/「([^」]+)」/g)) {
      const word = m[1] ?? "";
      rules.push({
        id: `avoid:${word}`,
        category,
        pattern: wordPattern(word),
        advice: AVOID_ADVICE
      });
    }
  }
  return rules;
}
var LITERAL_EXCEPTIONS = {
  \u51FA\u8377: {
    // 製品の出荷と区別するため、ソフトウェアの変更を表す語が同じ文の少し前にあるときだけ拾う。
    // 間に製品や荷を表す語が入る文(変更を反映した製品を出荷する)は拾わない
    before: "(?<=(?:\u5909\u66F4|\u6A5F\u80FD|\u4FEE\u6B63|\u5DEE\u5206|\u30B3\u30FC\u30C9|\u5B9F\u88C5|\u30D1\u30C3\u30C1|PR|\u30D7\u30EB\u30EA\u30AF\u30A8\u30B9\u30C8|\u30B3\u30DF\u30C3\u30C8)[\u3092\u306E\u306F\u3082](?:(?!\u88FD\u54C1|\u5546\u54C1|\u90E8\u54C1|\u5728\u5EAB|\u8377\u7269)[^\u3002\\n]){0,8})",
    note: "\u88FD\u54C1\u3092\u5DE5\u5834\u3084\u5009\u5EAB\u304B\u3089\u51FA\u3059\u610F\u5473\u306A\u3089\u3001\u305D\u306E\u307E\u307E\u6B8B\u3059"
  },
  \u53F0\u5E33: {
    note: "\u4F01\u696D\u3084\u884C\u653F\u304C\u57FA\u672C\u306E\u60C5\u5831\u3092\u7D99\u7D9A\u3057\u3066\u8A18\u9332\u30FB\u7BA1\u7406\u3059\u308B\u5E33\u7C3F\u3084\u30C7\u30FC\u30BF\u30D9\u30FC\u30B9\u306A\u3089\u3001\u305D\u306E\u307E\u307E\u6B8B\u3059"
  },
  \u8AB2\u984C: {
    // GitHub・GitLab などの Issue と区別できる語が同じ文の少し前にあるときだけ拾う。
    // Jira・Backlog など課題を正式な呼び名にするサービスが同じ文の前後にあるときと、
    // 英字の語の一部(SMR・PRD)・自己PR・約束の意味のコミットは拾わない
    before: "(?<!(?:Jira|Backlog|Redmine|\u30C1\u30B1\u30C3\u30C8)(?:(?![\u3002\\n]).){0,40})(?<=(?:(?<![A-Za-z])(?i:github|gitlab|gitea|bitbucket|pull requests?|merge requests?)(?![A-Za-z])|(?<![A-Za-z]|\u81EA\u5DF1)(?:PRs?|MRs?)(?![A-Za-z])|\u30D7\u30EB\u30EA\u30AF|\u30DE\u30FC\u30B8\u30EA\u30AF\u30A8\u30B9\u30C8|\u30EA\u30DD\u30B8\u30C8\u30EA|\u30D6\u30E9\u30F3\u30C1|\u30B3\u30DF\u30C3\u30C8(?!\u30E1\u30F3\u30C8|\u3059|\u3057|\u3055|\u3067))(?:(?![\u3002\\n]).){0,20})",
    after: "(?!(?:(?![\u3002\\n]).)*(?:Jira|Backlog|Redmine|\u30C1\u30B1\u30C3\u30C8))",
    note: "Jira\u30FBBacklog \u306E\u8AB2\u984C\u3084\u3001\u554F\u984C\u70B9\u3092\u6307\u3059\u300C\u8AB2\u984C\u300D\u306A\u3089\u3001\u305D\u306E\u307E\u307E\u6B8B\u3059"
  },
  \u5165\u53E3: {
    note: "\u4EBA\u3084\u7269\u304C\u51FA\u5165\u308A\u3059\u308B\u5834\u6240\u3068\u7269\u4E8B\u306E\u59CB\u307E\u308A\u306F\u300C\u5165\u308A\u53E3\u300D\u3068\u66F8\u304F"
  },
  \u6839: {
    before: "(?<!\u6728\u306E)",
    after: "(?!\u3063\u3053|\u3092\u5F35|\u3092\u4E0B\u308D|\u304C\u6DF1|\u3053\u305D\u304E|\u3056|\u306B\u6301|\u3082\u8449\u3082|\u3065)"
  },
  \u7BC0: {
    // 数字(間の空白 1 つを許す)の後の「1 節」と、「お節」「かつお節」
    before: "(?<![0-9\uFF10-\uFF19] ?)(?<!\u304A)",
    after: "(?!\u3005|(?<=\u305D\u306E\u7BC0)(?:\u306F|\u306B\u306F)|(?<=[\u308B\u305F\u3044\u306A]\u7BC0)(?:\u304C\u3042\u308B|\u3082\u3042\u308B))",
    note: "\u30D7\u30ED\u30B0\u30E9\u30E0\u306E\u4E88\u7D04\u8A9E\u306E\u5F8C\u306A\u3089\u3001\u300C\u6587\u300D\u3092\u4ED8\u3051\u308B\u304B\u4F55\u3082\u4ED8\u3051\u306A\u3044(catch \u6587\u3001catch)"
  }
};
function literalRule(id, word) {
  const ex = LITERAL_EXCEPTIONS[word];
  const tail = word === "\u6BB5" ? `(?=\u76EE|(?!${KATAKANA_OR_KANJI}))` : `(?!${KATAKANA_OR_KANJI})`;
  return {
    id,
    category: "\u76F4\u8A33\u8A9E",
    pattern: new RegExp(
      `(?<!${KATAKANA_OR_KANJI})${ex?.before ?? ""}${word}${ex?.after ?? ""}${tail}`,
      "u"
    ),
    advice: ""
  };
}
function literalRules(discipline) {
  const lines = discipline.split("\n");
  const headerIndex = lines.findIndex((line) => {
    if (!line.startsWith("|")) return false;
    return line.split("|").map((cell) => cell.trim()).includes("\u907F\u3051\u308B\u8A33");
  });
  if (headerIndex === -1) return [];
  const header = (lines[headerIndex] ?? "").split("|").map((cell) => cell.trim());
  const avoidIndex = header.indexOf("\u907F\u3051\u308B\u8A33");
  const useIndex = header.indexOf("\u4F7F\u3046\u8A33");
  if (avoidIndex === -1 || useIndex === -1) return [];
  const rules = /* @__PURE__ */ new Map();
  const uses = /* @__PURE__ */ new Map();
  const notes = /* @__PURE__ */ new Map();
  for (const line of lines.slice(headerIndex + 1)) {
    if (!line.startsWith("|")) break;
    const cells = line.split("|").map((cell) => cell.trim());
    const avoid = cells[avoidIndex] ?? "";
    const used = cells[useIndex] ?? "";
    const quotedWords = [...avoid.matchAll(/「([^」]+)」/g)].map(
      (match) => match[1] ?? ""
    );
    const words = quotedWords.length > 0 ? quotedWords : avoid.split(/[・、]/).map((cell) => cell.trim());
    for (const word of words) {
      if (!/^[゠-ヿ\p{sc=Han}]+$/u.test(word)) continue;
      const id = `literal:${word}`;
      const prior = uses.get(id);
      if (prior) prior.push(used);
      else uses.set(id, [used]);
      if (!rules.has(id)) rules.set(id, literalRule(id, word));
      const note = LITERAL_EXCEPTIONS[word]?.note;
      if (note) notes.set(id, `\u3002${note}`);
    }
  }
  return [...rules.values()].map((rule) => ({
    ...rule,
    advice: `\u300C\u4F7F\u3046\u8A33\u300D\u306E\u5217\u306E\u300C${(uses.get(rule.id) ?? []).join(" / ")}\u300D\u3092\u53C2\u8003\u306B\u3001\u6587\u8108\u306B\u5408\u3046\u8A9E\u3067\u66F8\u304F${notes.get(rule.id) ?? ""}`
  }));
}
function buildRules(discipline) {
  return [
    ...avoidRules(discipline),
    ...literalRules(discipline),
    ...TRANSLATION
  ];
}

// src/morph-runtime.ts
import fs from "node:fs";
import { createRequire } from "node:module";
import path2 from "node:path";
var VERSION = "6.2.0";
var INSTALL_DIR = `lindera-${VERSION}`;
var DICT_DIR = "ipadic";
var DICT_FILES = [
  "NOTICE.txt",
  "metadata.json",
  "dict.trie",
  "dict.wordsidx",
  "char_def.bin",
  "matrix.mtx",
  "dict.vals",
  "unk.bin",
  "dict.valsidx",
  "dict.words"
];
var LOCK_TTL_MS = 10 * 6e4;
var FAILED_TTL_MS = 24 * 60 * 6e4;
function loadAnalyzer(dataDir) {
  if (!dataDir) return null;
  const dir = path2.join(dataDir, "morph", INSTALL_DIR);
  const readyFile = path2.join(dir, "ready.json");
  try {
    if (!fs.existsSync(readyFile)) return null;
    const ready = JSON.parse(fs.readFileSync(readyFile, "utf8"));
    const required = [ready.node, ...DICT_FILES.map((f) => `${DICT_DIR}/${f}`)];
    const intact = required.every((rel) => Object.hasOwn(ready.files, rel)) && Object.entries(ready.files).every(([rel, rec]) => {
      try {
        const st = fs.statSync(path2.join(dir, rel));
        return st.size === rec.size && st.mtimeMs === rec.mtimeMs;
      } catch {
        return false;
      }
    });
    if (!intact) {
      fs.rmSync(readyFile, { force: true });
      return null;
    }
    const lindera = createRequire(import.meta.url)(
      path2.join(dir, ready.node)
    );
    return new lindera.Tokenizer(
      lindera.loadDictionary(path2.join(dir, ready.dict)),
      "normal"
    );
  } catch {
    return null;
  }
}

// src/check.ts
var MAX_LISTED = 10;
var WHOLE_FILE = /^(Write|write|mcp__.+__create_text_file)$/;
function main() {
  if (process.env.AMATSUKA_NATIVE_JAPANESE_CHECK === "off") return;
  const hook = JSON.parse(fs2.readFileSync(0, "utf8"));
  const input = hook?.tool_input;
  if (typeof input !== "object" || input === null) return;
  const reasons = [];
  for (const target of targetsOf(hook, input)) {
    try {
      const reason = check(hook, target);
      if (reason) reasons.push(reason);
    } catch {
    }
  }
  if (reasons.length === 0) return;
  process.stdout.write(
    `${JSON.stringify({ decision: "block", reason: reasons.join("\n\n") })}
`
  );
}
function targetsOf(hook, input) {
  if (hook?.tool_name === "apply_patch" && typeof input.command === "string")
    return parsePatch(input.command).map((f) => ({
      given: f.path,
      bodies: f.bodies,
      whole: f.whole,
      input: {}
    }));
  const given = [
    input.file_path,
    input.notebook_path,
    input.relative_path
  ].find((v) => typeof v === "string" && v !== "");
  const raw = [
    input.content,
    input.new_string,
    input.new_source,
    input.body,
    input.repl
  ];
  if (Array.isArray(input.edits))
    for (const e of input.edits) raw.push(e?.new_string);
  const bodies = raw.filter(
    (b) => typeof b === "string" && b !== ""
  );
  if (given === void 0 || bodies.length === 0) return [];
  return [
    { given, bodies, whole: WHOLE_FILE.test(String(hook?.tool_name)), input }
  ];
}
function check(hook, target) {
  const { given, bodies, input } = target;
  const cwd = typeof hook?.cwd === "string" ? hook.cwd : process.cwd();
  const file = path3.resolve(cwd, given);
  if (fs2.statSync(file).isDirectory()) return null;
  const cellType = input.cell_type === "markdown" || input.cell_type === "code" ? input.cell_type : input.notebook_path !== void 0 ? cellTypeOf(file, input.cell_id) : void 0;
  const wholeText = input.notebook_path !== void 0 ? bodies[0] : fs2.readFileSync(file, "utf8");
  const whole = { path: file, text: wholeText, cellType };
  if (hasIgnoreMarker(whole) || isDisciplineFile(whole)) return null;
  const rules = buildRules(
    fs2.readFileSync(
      new URL("../references/discipline.md", import.meta.url),
      "utf8"
    )
  );
  const analyzer = process.env.AMATSUKA_NATIVE_JAPANESE_MORPH === "off" ? null : loadAnalyzer(process.env.CLAUDE_PLUGIN_DATA);
  const perBody = target.whole || input.notebook_path !== void 0 ? bodies.map(() => ({ start: 1, end: wholeText.split("\n").length })) : findEditRanges(wholeText, bodies);
  const ranges = perBody.filter((r) => r !== null);
  let morphFound = [];
  if (analyzer) {
    try {
      morphFound = lint(whole, { rules: [], analyzer }).filter(
        (v) => overlaps(v, ranges)
      );
    } catch {
    }
  }
  let found;
  if (isHtml(file)) {
    found = lint(whole, { rules }).filter((v) => overlaps(v, ranges));
  } else {
    found = bodies.flatMap((text, i) => {
      const shift = (perBody[i]?.start ?? 1) - 1;
      return lint({ path: file, text, cellType }, { rules }).map((v) => ({
        ...v,
        line: v.line + shift,
        endLine: v.endLine + shift
      }));
    });
  }
  found.push(...morphFound);
  if (found.length === 0) return null;
  const fresh = unrecorded(hook?.session_id, file, found, bodies.join(""));
  if (fresh.length === 0) return null;
  fresh.sort(
    (a, b) => Number(a.category === "\u6587") - Number(b.category === "\u6587") || a.line - b.line
  );
  const listed = fresh.slice(0, MAX_LISTED).map((v) => `- L${v.line}: \u300C${v.match}\u300D(${v.category})\u2192 ${v.advice}`);
  if (fresh.length > MAX_LISTED)
    listed.push(`- \u307B\u304B ${fresh.length - MAX_LISTED} \u4EF6`);
  return [
    `[native-japanese] ${file} \u306B\u66F8\u3044\u305F\u65E5\u672C\u8A9E\u306B\u3001\u66F8\u304D\u65B9\u306E\u898F\u5F8B\u306E\u9055\u53CD\u304C ${fresh.length} \u4EF6\u3042\u308B\u3002\u8A72\u5F53\u7B87\u6240\u3092\u66F8\u304D\u76F4\u3059\u3002`,
    ...listed,
    "\u5217\u6319\u3057\u305F\u7B87\u6240\u306E\u307B\u304B\u306B\u3082\u3001\u7DE8\u96C6\u3057\u305F\u7BC4\u56F2\u306B\u82F1\u8A9E\u3092\u76F4\u8A33\u3057\u305F\u8A9E(\u898F\u5F8B\u306E\u8868\u306B\u7121\u3044\u8A9E\u3092\u542B\u3080)\u304C\u7121\u3044\u304B\u8AAD\u307F\u76F4\u3057\u3001\u3042\u308C\u3070\u76F4\u3059\u3002",
    "\u5F15\u7528\u30FB\u56FA\u6709\u540D\u8A5E\u30FB\u8B58\u5225\u5B50\u30FB\u30B3\u30FC\u30C9\u4F8B\u3068\u3057\u3066\u610F\u56F3\u3057\u3066\u66F8\u3044\u305F\u7B87\u6240\u3068\u3001\u691C\u67FB\u306E\u8AA4\u308A\u3068\u5224\u65AD\u3057\u305F\u7B87\u6240\u306F\u3001\u76F4\u3055\u305A\u306B\u6B8B\u3057\u3066\u3088\u3044\u3002\u76F4\u3059\u3068\u304D\u306F\u3001\u5426\u5B9A\u30FB\u6761\u4EF6\u30FB\u78BA\u4FE1\u5EA6\u3092\u5143\u306E\u6587\u306E\u307E\u307E\u4FDD\u3064\u3002"
  ].join("\n");
}
function cellTypeOf(file, cellId) {
  try {
    const nb = JSON.parse(fs2.readFileSync(file, "utf8"));
    const cell = typeof cellId === "string" ? nb.cells?.find((c) => c.id === cellId) : void 0;
    return cell?.cell_type === "markdown" ? "markdown" : "code";
  } catch {
    return "code";
  }
}
function unrecorded(sessionId, file, found, body) {
  const bodyHash = createHash("sha1").update(body).digest("hex");
  const key = (v) => JSON.stringify([file, v.ruleId, v.match, bodyHash]);
  if (typeof sessionId !== "string" || !/^[\w.-]+$/.test(sessionId))
    return found;
  const dir = path3.join(os.tmpdir(), "native-japanese");
  const record = path3.join(dir, `${sessionId}.json`);
  let seen = /* @__PURE__ */ new Set();
  try {
    const keys = JSON.parse(fs2.readFileSync(record, "utf8"));
    if (Array.isArray(keys)) seen = new Set(keys.map(String));
  } catch {
  }
  const fresh = found.filter((v) => !seen.has(key(v)));
  if (fresh.length === 0) return fresh;
  try {
    for (const v of fresh) seen.add(key(v));
    fs2.mkdirSync(dir, { recursive: true });
    const tmp = path3.join(dir, `.${sessionId}.${randomUUID()}.tmp`);
    fs2.writeFileSync(tmp, JSON.stringify([...seen]));
    fs2.renameSync(tmp, record);
  } catch {
  }
  return fresh;
}
try {
  main();
} catch {
}
