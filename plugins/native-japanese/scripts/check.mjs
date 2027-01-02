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
  for (const ext of exts.split(" "))
    LANG_OF_EXT[ext] = lang;
}
var KANA = /[ぁ-ゟ゠-ヿ]/;
var PLACEHOLDER = "甲";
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
  if (src.cellType)
    return src.cellType === "markdown" ? "markdown" : "cell";
  return LANG_OF_EXT[path.extname(src.path).toLowerCase()] ?? null;
}
function splitLines(text) {
  return text.split(`
`).map((l) => l.replace(/\r$/, ""));
}
function fenceMask(lines) {
  let fence = null;
  return lines.map((l) => {
    const m = /^\s*(`{3,}|~{3,})/.exec(l);
    if (fence === null) {
      if (m)
        fence = m[1];
      return m !== null;
    }
    const close = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
    if (close.test(l))
      fence = null;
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
      for (;; ) {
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
        if (s < 0)
          break;
        inBlock = true;
        rest = rest.slice(s + 2);
      }
      return found ? parts.join(" ") : null;
    }
    if (lang === "python") {
      if (triple !== null) {
        const e = line.indexOf(triple);
        if (e < 0)
          return line;
        triple = null;
        return line.slice(0, e);
      }
      const m = /#|"""|'''/.exec(line);
      if (!m)
        return null;
      const rest = line.slice(m.index + m[0].length);
      if (m[0] === "#")
        return rest;
      const e = rest.indexOf(m[0]);
      if (e >= 0)
        return rest.slice(0, e);
      triple = m[0];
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
  if (lang === null || lang === "html")
    return [];
  const lines = splitLines(src.text);
  const out = [];
  if (lang === "markdown") {
    const fenced = fenceMask(lines);
    lines.forEach((l, i) => {
      if (fenced[i] || MD_QUOTE.test(l))
        return;
      const text = l.replace(INLINE_CODE, (m) => " ".repeat(m.length));
      if (KANA.test(text))
        out.push({ line: i + 1, text });
    });
    return out;
  }
  commentsOf(lines, lang).forEach((c, i) => {
    if (c === null)
      return;
    const text = cleanComment(c).replace(INLINE_CODE, (m) => " ".repeat(m.length));
    if (KANA.test(text))
      out.push({ line: i + 1, text });
  });
  return out;
}
function extractBlocks(src) {
  const lang = langOf(src);
  if (lang === null)
    return [];
  const lines = splitLines(src.text);
  const blocks = lang === "html" ? htmlBlocks(src.text) : lang === "markdown" ? markdownBlocks(lines) : commentBlocks(lines, lang);
  return blocks.filter((b) => KANA.test(b.text));
}

class Buf {
  kind;
  text = "";
  lineOf = [];
  constructor(kind) {
    this.kind = kind;
  }
  push(s, line) {
    this.text += s;
    for (let i = 0;i < s.length; i++)
      this.lineOf.push(line);
  }
}
function finish(buf) {
  const { text, lineOf } = buf;
  let out = "";
  const lo = [];
  const run = /[ \t\r]*\n[ \t\r\n]*/g;
  let at = 0;
  const copy = (end) => {
    out += text.slice(at, end);
    lo.push(...lineOf.slice(at, end));
  };
  for (const m of text.matchAll(run)) {
    copy(m.index);
    at = m.index + m[0].length;
    const prev = out.at(-1);
    const next = text[at];
    if (prev === undefined || next === undefined)
      continue;
    if (prev.charCodeAt(0) > 127 && next.charCodeAt(0) > 127)
      continue;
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
    if (skipped)
      continue;
    if (heading || MD_TABLE.test(l)) {
      const b = new Buf(heading ? "heading" : "table");
      b.push(toNoun(heading ? l.slice(heading[0].length) : l), line);
      blocks.push(finish(b));
    } else if (list) {
      cur = new Buf("list");
      cur.push(toNoun(l.slice(list[0].length)), line);
    } else if (cur) {
      cur.push(`
`, line);
      cur.push(body, line);
    } else {
      cur = new Buf("prose");
      cur.push(body, line);
    }
  }
  if (cur)
    blocks.push(finish(cur));
  return blocks;
}
function commentBlocks(lines, lang) {
  const blocks = [];
  let cur = null;
  commentsOf(lines, lang).forEach((c, i) => {
    const text = c === null ? "" : cleanComment(c);
    if (text === "") {
      if (cur)
        blocks.push(finish(cur));
      cur = null;
      return;
    }
    if (cur)
      cur.push(`
`, i + 1);
    else
      cur = new Buf("comment");
    cur.push(toNoun(text), i + 1);
  });
  if (cur)
    blocks.push(finish(cur));
  return blocks;
}
var HTML_BLOCK_KIND = {
  li: "list",
  dt: "list",
  dd: "list",
  td: "table",
  th: "table"
};
for (const t of "p div section article header footer blockquote figcaption".split(" "))
  HTML_BLOCK_KIND[t] = "prose";
for (let n = 1;n <= 6; n++)
  HTML_BLOCK_KIND[`h${n}`] = "heading";
var HTML_ENTITY = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  nbsp: " "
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
    if (buf.text !== "")
      blocks.push(finish(buf));
    buf = new Buf(kindNow());
  };
  const emit = (s) => {
    for (const ch of s) {
      buf.push(ch, line);
      if (ch === `
`)
        line++;
    }
  };
  const skip = (s) => {
    for (const ch of s)
      if (ch === `
`)
        line++;
  };
  for (const m of text.matchAll(HTML_TOKEN)) {
    emit(text.slice(at, m.index));
    at = m.index + m[0].length;
    const [whole, dropped, tag, hex, dec, named] = m;
    if (dropped !== undefined) {
      if (dropped.toLowerCase() === "code")
        buf.push(PLACEHOLDER, line);
      skip(whole);
    } else if (tag !== undefined) {
      const name = tag.toLowerCase();
      const kind = HTML_BLOCK_KIND[name];
      if (name === "br")
        flush();
      else if (kind !== undefined) {
        flush();
        if (!whole.startsWith("</")) {
          if (!whole.endsWith("/>"))
            stack.push({ name, kind });
        } else {
          const i = stack.findLastIndex((e) => e.name === name);
          if (i >= 0)
            stack.length = i;
        }
        buf.kind = kindNow();
      }
      skip(whole);
    } else if (hex !== undefined || dec !== undefined) {
      const cp = hex !== undefined ? Number.parseInt(hex, 16) : Number(dec);
      emit(cp <= 1114111 ? String.fromCodePoint(cp) : whole);
    } else if (named !== undefined) {
      emit(HTML_ENTITY[named.toLowerCase()]);
    } else
      skip(whole);
  }
  emit(text.slice(at));
  flush();
  return blocks;
}
function isDisciplineFile(src) {
  return /(^|[\\/])native-japanese([\\/][^\\/]+)?[\\/]references[\\/]discipline\.md$/.test(src.path);
}
function hasIgnoreMarker(src) {
  const lang = langOf(src);
  if (lang === null)
    return false;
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
var POLITE_ENDINGS = new Set(["ます", "です", "ました", "でした"]);
var LONG_SENTENCE = 100;
var MIN_CLAUSE_CUTS = 2;
var MIN_SEGMENT_LENGTH = 30;
var MIN_MODIFIER_CLAUSES = 2;
var NOT_MODIFIED = new Set("こと もの の とき 時 際 たび 度 ため よう ところ 場合 後 前 間 うち まま".split(" "));
var ASCII_SYMBOL = /^[!-/:-@[-`{-~]+$/;
var SEGMENT_CUT = /^[()（）[\]「」『』【】:：]+$/;
var MATCH_LENGTH = 20;
var TERMINATORS = new Set(["。", "！", "？"]);
var RULES = {
  "bunmatsu-renzoku": {
    category: "文",
    advice: "4 文目の文末の形を変えるか、隣の文とつなぐ"
  },
  "bun-nagasa": {
    category: "文",
    advice: "述語を含む修飾語の切れ目で文を分ける。分けた後も主語と必要な事実を残す"
  },
  "rentai-kasanari": {
    category: "文",
    advice: "述語を含む修飾語を 1 つ残し、残りは前の文に出す。時系列か因果の順に並べる"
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
    if (s.trim() !== "")
      out.push({ start: start + lead, end });
    start = end;
  };
  for (let i = 0;i < text.length; i++)
    if (TERMINATORS.has(text[i]))
      push(i + 1);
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
var isVerbLike = (t) => t.pos === "動詞" || t.pos === "形容詞" || t.pos === "助動詞";
function isEndingPart(t) {
  if (t.pos === "助動詞" || t.pos === "助詞")
    return true;
  if (t.pos === "動詞")
    return t.pos1 === "非自立" || t.pos1 === "接尾";
  return t.pos === "名詞" && t.pos1 === "非自立";
}
function endingStart(ts) {
  let last = ts.length;
  while (last > 0 && ts[last - 1].pos === "記号")
    last--;
  let stop = last;
  while (stop > 0 && isEndingPart(ts[stop - 1]))
    stop--;
  return { stop, last };
}
function endingOf(ts) {
  const { stop, last } = endingStart(ts);
  return ts.slice(stop, last).map((t) => t.surface).join("");
}
var len = (s) => [...s.replace(/\s/g, "")].length;
function clauseCuts(ts) {
  let n = 0;
  for (let k = 1;k < ts.length; k++) {
    const t = ts[k];
    if (t.pos !== "記号" || t.pos1 !== "読点")
      continue;
    const p = ts[k - 1];
    if (p.pos === "助詞" && p.pos1 === "接続助詞" || isVerbLike(p) && (p.conjForm === "連用形" || p.conjForm === "連用テ接続"))
      n++;
  }
  return n;
}
function modifierClauses(seg) {
  let n = 0;
  for (let m = 0;m < seg.length; m++) {
    const t = seg[m];
    if (!isVerbLike(t) || t.pos === "形容詞")
      continue;
    if (t.conjForm !== "基本形" && t.conjForm !== "体言接続")
      continue;
    const prev = seg[m - 1];
    if (t.pos === "助動詞" && prev && (prev.pos1 === "形容動詞語幹" || prev.pos2 === "形容動詞語幹"))
      continue;
    let next = seg[m + 1];
    if (next?.pos === "接頭詞")
      next = seg[m + 2];
    if (next?.pos !== "名詞" || ASCII_SYMBOL.test(next.surface))
      continue;
    if (NOT_MODIFIED.has(next.surface))
      continue;
    if (["接尾", "代名詞", "数"].includes(next.pos1))
      continue;
    n++;
  }
  return n;
}
function rentaiKasanari(ts) {
  const segs = [[]];
  for (const t of ts) {
    const cut = t.pos === "記号" && (t.pos1 === "読点" || t.pos1 === "句点") || t.surface === "は" && t.pos === "助詞" && t.pos1 === "係助詞" || SEGMENT_CUT.test(t.surface);
    if (cut)
      segs.push([]);
    else
      segs.at(-1)?.push(t);
  }
  return segs.some((seg) => modifierClauses(seg) >= MIN_MODIFIER_CLAUSES && len(seg.map((t) => t.surface).join("")) >= MIN_SEGMENT_LENGTH);
}
function runEnds(sentences) {
  const hits = new Set;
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
    if (count === RUN_LENGTH)
      hits.add(i);
  });
  return hits;
}
var checked = (b) => b.kind !== "heading" && b.kind !== "table";
function checkBlocks(blocks, analyzer) {
  const out = [];
  for (const b of blocks) {
    if (!checked(b))
      continue;
    const sentences = sentencesOf(b.text, analyzer);
    const runs = b.kind === "list" ? new Set : runEnds(sentences);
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
      if (runs.has(i))
        hit("bunmatsu-renzoku");
      const body = TERMINATORS.has(text.at(-1)) ? text.slice(0, -1) : text;
      if (len(body) >= LONG_SENTENCE && clauseCuts(s.tokens) >= MIN_CLAUSE_CUTS)
        hit("bun-nagasa");
      if (rentaiKasanari(s.tokens))
        hit("rentai-kasanari");
    });
  }
  return out;
}

// src/lib/lint.ts
function matchesOf(rule, text) {
  const flags = `${rule.pattern.flags.replace("g", "")}g`;
  return [...text.matchAll(new RegExp(rule.pattern.source, flags))];
}
var OPEN_OF = { "」": "「", "』": "『" };
function quotedMask(text) {
  const open = [];
  return [...text].flatMap((ch) => {
    const close = OPEN_OF[ch];
    const now = open.length > 0 && ch !== "「" && ch !== "『" && !close;
    if (ch === "「" || ch === "『")
      open.push(ch);
    else if (close) {
      const i = open.lastIndexOf(close);
      if (i >= 0)
        open.length = i;
    }
    return ch.length === 2 ? [now, now] : [now];
  });
}
function quoted(mask, m) {
  const start = m.index ?? 0;
  const end = start + Math.max(m[0].length, 1);
  for (let i = start;i < end; i++)
    if (!mask[i])
      return false;
  return true;
}
var NOT_IN_TYPE_NAME = /[\s、。，．,.!?！？|/()（）[\]「」『』【】]/u;
function typeName(text, m) {
  const start = m.index ?? 0;
  const before = text.slice(Math.max(0, start - 3), start);
  const at = before.lastIndexOf("〜");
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
  if (hasIgnoreMarker(src) || hasIgnoreMarker(whole))
    return [];
  const out = [];
  if (isHtml(src.path)) {
    for (const b of extractBlocks(whole)) {
      const mask = quotedMask(b.text);
      for (const rule of opts.rules) {
        for (const m of matchesOf(rule, b.text)) {
          if (quoted(mask, m) || typeName(b.text, m))
            continue;
          const start = m.index ?? 0;
          const end = start + Math.max(m[0].length, 1) - 1;
          out.push(violation(rule, m, b.text, b.lineOf[start], b.lineOf[end]));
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
  const newlines = (s) => s.split(`
`).length - 1;
  return bodies.map((body) => {
    const at = body === "" ? -1 : fileText.indexOf(body);
    if (at < 0)
      return null;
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
    if (current && run.length > 0)
      current.bodies.push(`${run.join(`
`)}
`);
    run = [];
  };
  const closeFile = () => {
    closeRun();
    if (current && current.bodies.length > 0)
      files.push(current);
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
    if (line.startsWith("*** End Patch"))
      break;
    if (!current)
      continue;
    const moved = MOVE_TO.exec(line);
    if (moved) {
      current.path = moved[1].trim();
      continue;
    }
    if (line.startsWith("+"))
      run.push(line.slice(1));
    else
      closeRun();
  }
  closeFile();
  return files;
}

// src/lib/rules.ts
var AVOID_ADVICE = "その言葉を削除して具体的な事実・数値・条件を書く";
var ATERU_OBJECTS = [
  "パッチ|光|焦点|ライト|照明|アイロン|ドライヤー|タオル|ガーゼ|カイロ|定規|聴診器|漢字|訳語?|くじ|答え",
  "朝日|夕日|温風|冷風|傷口|素肌",
  "(?<![\\p{sc=Han}0-9０-９のいた])日|(?<![\\p{sc=Han}なう])風",
  "(?:(?<!\\p{sc=Han})|(?<=[右左両片]))(?:(?<!(?:担|買|使)い|(?:書|聞)き|読み)手|耳|胸|額|頬|口|肌|氷|的)"
].join("|");
var ATERU_APPLY = new RegExp("(?<![割手宛目引突押言見穴肩胸腰])(?<!(?:[割振探掘]り|[引突]き|[探捜押差]し|言い|嗅ぎ|尋ね|目も))" + `(?<!(?:${ATERU_OBJECTS})(?:[をにがはも][^。、\\nを]{0,10}|の))` + "当て(?=[るたてなまよれずらろさつ直方続忘漏済終、。(]|にく|やす)(?!ずっぽう|[たる](?:パッチ|光|焦点))", "u");
var DAMATTE = "(?<!沈)(?<!(?:親|母|父|妻|夫|嫁|旦那|家族|兄|姉|弟|妹|娘|子|人|者|員|長|司|会社|学校|同僚|先生|友達|彼|彼女|客|私|僕|俺|誰|誰か|相手|さん|くん|ちゃん|(?<![同仕一模多])様|みんな|皆|方|メンバー|チーム|ユーザー)に[もは]?)" + "黙って(?!い(?:[るたてなまれ]|よう)|お[くいきけこ]|[てろ]|[^。、\\n]{0,8}?(?:聞[いくきけこか]|聴|耳を)|(?:[^。、\\nを]{0,8}を)?(?:見(?:守|つめ|てい)|座(?![標席])|立(?!ち(?:上げ|上が)|て直)|待(?!機|ち続け|ち行列)|うなず|頷|従(?!来)|考え|食べ|歩|泣|去|帰|過ご|耐え))";
var SHIZUKANI = "静かに(?:終了(?=する|し[たて、。]|$)|[^。、\\n]{0,8}?(?:失敗|無視|無効|スキップ|飛ば|上書き|消え(?!てい)|欠け|抜け(?!出)|壊れ|古く|切り捨て|握りつぶ|捨てられ|打ち切|縮退|フォールバック|素通り|すり抜け|落ち(?!着)|止ま|停止))|静かな(?:失敗|障害|欠落|エラー)";
var TRANSLATION = [
  {
    id: "koto-dekiru",
    category: "冗長",
    pattern: /ことが(でき|可能)/u,
    advice: "「することができ」は「でき」に、「〜ことができ」は可能形に縮める。否定や過去の活用(できない・できた)は保つ"
  },
  {
    id: "dash-insert",
    category: "翻訳調",
    pattern: /——|――/u,
    advice: "括弧に入れるか、文を分ける"
  },
  {
    id: "gawa-choice",
    category: "翻訳調",
    pattern: /(古い|新しい|多い|少ない)側(?![面近溝])/u,
    advice: "比べた一方を指すときは「方」と書く(古い方)。立場や位置を指す「側」はそのまま残す"
  },
  {
    id: "ateru-apply",
    category: "直訳語",
    pattern: ATERU_APPLY,
    advice: "ルールや設定を使う意味なら「適用する」「使う」「反映する」のどれかで書く。ほかの意味なら、そのまま残す"
  },
  {
    id: "silently",
    category: "直訳語",
    pattern: new RegExp(`${DAMATTE}|${SHIZUKANI}`, "u"),
    advice: "処理の様子なら「エラーを出さずに」「警告なしで」「確認せずに」「気付かないうちに」など、何をせずに行うのかを書く。人の様子や物音の少なさを表すなら、そのまま残す"
  }
];
var KATAKANA_OR_KANJI = "[\\u30A0-\\u30FA\\u30FC-\\u30FF\\p{sc=Han}]";
function wordPattern(entry) {
  const word = entry.replace(/^〜+|〜+$/g, "");
  const body = word.split("〜").map((part) => part.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join(".{0,30}?");
  const head = new RegExp(`^${KATAKANA_OR_KANJI}`, "u").test(word) ? `(?<!${KATAKANA_OR_KANJI})` : "";
  return new RegExp(head + body, "u");
}
function avoidRules(discipline) {
  const section = discipline.split(/^## 避ける言葉[ \t]*$/m)[1]?.split(/^## /m)[0];
  if (section === undefined)
    return [];
  const rules = [];
  for (const line of section.split(`
`)) {
    if (!line.startsWith("|"))
      continue;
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
function anyCase(pattern) {
  return pattern.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
}
var LITERAL_EXCEPTIONS = {
  出荷: {
    before: "(?<=(?:変更|機能|修正|差分|コード|実装|パッチ|PR|プルリクエスト|コミット)[をのはも](?:(?!製品|商品|部品|在庫|荷物)[^。\\n]){0,8})",
    note: "製品を工場や倉庫から出す意味なら、そのまま残す"
  },
  台帳: {
    note: "企業や行政が基本の情報を継続して記録・管理する帳簿やデータベースなら、そのまま残す"
  },
  課題: {
    before: `(?<!(?:Jira|Backlog|Redmine|チケット)(?:(?![。\\n]).){0,40})(?<=(?:(?<![A-Za-z])(?:${anyCase("github|gitlab|gitea|bitbucket|pull requests?|merge requests?")})(?![A-Za-z])|(?<![A-Za-z]|自己)(?:PRs?|MRs?)(?![A-Za-z])|プルリク|マージリクエスト|リポジトリ|ブランチ|コミット(?!メント|す|し|さ|で))(?:(?![。\\n]).){0,20})`,
    after: "(?!(?:(?![。\\n]).)*(?:Jira|Backlog|Redmine|チケット))",
    note: "Jira・Backlog の課題や、問題点を指す「課題」なら、そのまま残す"
  },
  入口: {
    note: "人や物が出入りする場所と物事の始まりは「入り口」と書く"
  },
  根: {
    before: "(?<!木の)",
    after: "(?!っこ|を張|を下ろ|が深|こそぎ|ざ|に持|も葉も|づ)"
  },
  節: {
    before: "(?<![0-9０-９] ?)(?<!お)",
    after: "(?!々|(?<=その節)(?:は|には)|(?<=[るたいな]節)(?:がある|もある))",
    note: "プログラムの予約語の後なら、「文」を付けるか何も付けない(catch 文、catch)"
  }
};
function literalRule(id, word) {
  const ex = LITERAL_EXCEPTIONS[word];
  const tail = word === "段" ? `(?=目|(?!${KATAKANA_OR_KANJI}))` : `(?!${KATAKANA_OR_KANJI})`;
  return {
    id,
    category: "直訳語",
    pattern: new RegExp(`(?<!${KATAKANA_OR_KANJI})${ex?.before ?? ""}${word}${ex?.after ?? ""}${tail}`, "u"),
    advice: ""
  };
}
function literalRules(discipline) {
  const lines = discipline.split(`
`);
  const headerIndex = lines.findIndex((line) => {
    if (!line.startsWith("|"))
      return false;
    return line.split("|").map((cell) => cell.trim()).includes("避ける訳");
  });
  if (headerIndex === -1)
    return [];
  const header = (lines[headerIndex] ?? "").split("|").map((cell) => cell.trim());
  const avoidIndex = header.indexOf("避ける訳");
  const useIndex = header.indexOf("使う訳");
  if (avoidIndex === -1 || useIndex === -1)
    return [];
  const rules = new Map;
  const uses = new Map;
  const notes = new Map;
  for (const line of lines.slice(headerIndex + 1)) {
    if (!line.startsWith("|"))
      break;
    const cells = line.split("|").map((cell) => cell.trim());
    const avoid = cells[avoidIndex] ?? "";
    const used = cells[useIndex] ?? "";
    const quotedWords = [...avoid.matchAll(/「([^」]+)」/g)].map((match) => match[1] ?? "");
    const words = quotedWords.length > 0 ? quotedWords : avoid.split(/[・、]/).map((cell) => cell.trim());
    for (const word of words) {
      if (!/^[゠-ヿ\p{sc=Han}]+$/u.test(word))
        continue;
      const id = `literal:${word}`;
      const prior = uses.get(id);
      if (prior)
        prior.push(used);
      else
        uses.set(id, [used]);
      if (!rules.has(id))
        rules.set(id, literalRule(id, word));
      const note = LITERAL_EXCEPTIONS[word]?.note;
      if (note)
        notes.set(id, `。${note}`);
    }
  }
  return [...rules.values()].map((rule) => ({
    ...rule,
    advice: `「使う訳」の列の「${(uses.get(rule.id) ?? []).join(" / ")}」を参考に、文脈に合う単語で書く${notes.get(rule.id) ?? ""}`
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
var LOCK_TTL_MS = 10 * 60000;
var FAILED_TTL_MS = 24 * 60 * 60000;
function loadAnalyzer(dataDir) {
  if (!dataDir)
    return null;
  const dir = path2.join(dataDir, "morph", INSTALL_DIR);
  const readyFile = path2.join(dir, "ready.json");
  try {
    if (!fs.existsSync(readyFile))
      return null;
    const ready = JSON.parse(fs.readFileSync(readyFile, "utf8"));
    const required = [ready.node, ...DICT_FILES.map((f) => `${DICT_DIR}/${f}`)];
    const intact = required.every((rel) => Object.hasOwn(ready.files, rel)) && Object.entries(ready.files).every(([rel, rec]) => {
      try {
        const st = fs.statSync(path2.join(dir, rel));
        return st.size === rec.size && Math.floor(st.mtimeMs) === Math.floor(rec.mtimeMs);
      } catch {
        return false;
      }
    });
    if (!intact) {
      fs.rmSync(readyFile, { force: true });
      return null;
    }
    const lindera = createRequire(import.meta.url)(path2.join(dir, ready.node));
    return new lindera.Tokenizer(lindera.loadDictionary(path2.join(dir, ready.dict)), "normal");
  } catch {
    return null;
  }
}

// src/check.ts
var MAX_LISTED = 10;
var WHOLE_FILE = /^(Write|write|mcp__.+__create_text_file)$/;
function main() {
  if (process.env.AMATSUKA_NATIVE_JAPANESE_CHECK === "off")
    return;
  const hook = JSON.parse(fs2.readFileSync(0, "utf8"));
  const input = hook?.tool_input;
  if (typeof input !== "object" || input === null)
    return;
  const reasons = [];
  for (const target of targetsOf(hook, input)) {
    try {
      const reason = check(hook, target);
      if (reason)
        reasons.push(reason);
    } catch {}
  }
  if (reasons.length === 0)
    return;
  process.stdout.write(`${JSON.stringify({ decision: "block", reason: reasons.join(`

`) })}
`);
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
    for (const e of input.edits)
      raw.push(e?.new_string);
  const bodies = raw.filter((b) => typeof b === "string" && b !== "");
  if (given === undefined || bodies.length === 0)
    return [];
  return [
    { given, bodies, whole: WHOLE_FILE.test(String(hook?.tool_name)), input }
  ];
}
function check(hook, target) {
  const { given, bodies, input } = target;
  const cwd = typeof hook?.cwd === "string" ? hook.cwd : process.cwd();
  const file = path3.resolve(cwd, given);
  if (fs2.statSync(file).isDirectory())
    return null;
  const cellType = input.cell_type === "markdown" || input.cell_type === "code" ? input.cell_type : input.notebook_path !== undefined ? cellTypeOf(file, input.cell_id) : undefined;
  const wholeText = input.notebook_path !== undefined ? bodies[0] : fs2.readFileSync(file, "utf8");
  const whole = { path: file, text: wholeText, cellType };
  if (hasIgnoreMarker(whole) || isDisciplineFile(whole))
    return null;
  const rules = buildRules(fs2.readFileSync(new URL("../references/discipline.md", import.meta.url), "utf8"));
  const analyzer = process.env.AMATSUKA_NATIVE_JAPANESE_MORPH === "off" ? null : loadAnalyzer(process.env.CLAUDE_PLUGIN_DATA);
  const perBody = target.whole || input.notebook_path !== undefined ? bodies.map(() => ({ start: 1, end: wholeText.split(`
`).length })) : findEditRanges(wholeText, bodies);
  const ranges = perBody.filter((r) => r !== null);
  let morphFound = [];
  if (analyzer) {
    try {
      morphFound = lint(whole, { rules: [], analyzer }).filter((v) => overlaps(v, ranges));
    } catch {}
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
  if (found.length === 0)
    return null;
  const fresh = unrecorded(hook?.session_id, file, found, bodies.join(""));
  if (fresh.length === 0)
    return null;
  fresh.sort((a, b) => Number(a.category === "文") - Number(b.category === "文") || a.line - b.line);
  const listed = fresh.slice(0, MAX_LISTED).map((v) => `- L${v.line}: 「${v.match}」(${v.category})→ ${v.advice}`);
  if (fresh.length > MAX_LISTED)
    listed.push(`- ほか ${fresh.length - MAX_LISTED} 件`);
  return [
    `[native-japanese] ${file} に書いた日本語に、書き方の規律の違反が ${fresh.length} 件ある。該当箇所を修正する。`,
    ...listed,
    "列挙した箇所のほかにも、編集した範囲に英語を直訳した単語(規律の表に無い単語を含む)が無いか確認し、あれば修正する。",
    "引用・固有名詞・識別子・コード例として意図して書いた箇所と、検査のミスと判断した箇所は、修正せずに残してよい。修正するときは、否定・条件・確信度を元の文のまま保つ。"
  ].join(`
`);
}
function cellTypeOf(file, cellId) {
  try {
    const nb = JSON.parse(fs2.readFileSync(file, "utf8"));
    const cell = typeof cellId === "string" ? nb.cells?.find((c) => c.id === cellId) : undefined;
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
  let seen = new Set;
  try {
    const keys = JSON.parse(fs2.readFileSync(record, "utf8"));
    if (Array.isArray(keys))
      seen = new Set(keys.map(String));
  } catch {}
  const fresh = found.filter((v) => !seen.has(key(v)));
  if (fresh.length === 0)
    return fresh;
  try {
    for (const v of fresh)
      seen.add(key(v));
    fs2.mkdirSync(dir, { recursive: true });
    const tmp = path3.join(dir, `.${sessionId}.${randomUUID()}.tmp`);
    fs2.writeFileSync(tmp, JSON.stringify([...seen]));
    fs2.renameSync(tmp, record);
  } catch {}
  return fresh;
}
try {
  main();
} catch {}
