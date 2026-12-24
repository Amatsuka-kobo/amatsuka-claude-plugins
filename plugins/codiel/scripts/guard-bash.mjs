#!/usr/bin/env node

// src/hooks/guard-bash.ts
import { spawnSync as spawnSync2 } from "node:child_process";
import fs3 from "node:fs";
import os from "node:os";
import path3 from "node:path";

// src/codiel-state.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/hooks/lib.ts
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin)
    data += chunk;
  return JSON.parse(data);
}
function emit(decision, reason) {
  process.stdout.write(`${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: decision,
      permissionDecisionReason: reason
    }
  })}
`);
  process.exit(0);
}
function pass() {
  process.exit(0);
}
function realOrAncestor(p) {
  let cur = path.resolve(p);
  const rest = [];
  for (;; ) {
    try {
      return path.join(fs.realpathSync(cur), ...rest);
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur)
        return path.resolve(p);
      rest.unshift(path.basename(cur));
      cur = parent;
    }
  }
}
function isUnder(p, dir) {
  const rel = path.relative(dir, p);
  return rel === "" || rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}
function subForPath(state, mainRoot, abs) {
  if (state.mode !== "workflow")
    return null;
  const target = realOrAncestor(abs);
  for (const sub of state.subs ?? []) {
    if (sub.merged || sub.dropped || !sub.worktree)
      continue;
    const wt = realOrAncestor(path.join(mainRoot, sub.worktree));
    const rel = path.relative(wt, target);
    if (rel === "" || rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
      return sub;
  }
  return null;
}
var NOTIFY_HUMAN = "人に知らせてください(委譲先の担当とサブは、報告で返してください)";
function ghPostPhaseProblem(state) {
  const phase = state.phase;
  if (state.adjust)
    return `adjust の間は PR を作成できません。adjust で入れたコミットを adjust-end の検査の前に PR へ出さないためです。adjust-end は人が行うので、PR が要るなら、${NOTIFY_HUMAN}`;
  const testLoopPassed = state.phases["test-loop"]?.status === "passed";
  return phase === "pr" && testLoopPassed ? null : `PR 作成は pr フェーズかつ test-loop 合格後のみ可能です(現在: ${phase}, test-loop passed: ${testLoopPassed})。PR は pr フェーズで作成してください。今のフェーズで PR が要るなら、${NOTIFY_HUMAN}`;
}
var PUSH_FALSE_POSITIVE_HINT = "push のつもりが無いのに拒まれたとき(引用符で囲まない引数や、xargs・find -exec の後ろの語に git と push が並ぶとき、同じコマンドで alias を定義して未知のサブコマンドを呼ぶとき)は、検索の語や引数の値を引用符で囲むか、alias の定義と使用、xargs・find -exec とその前のコマンドを、別の Bash の呼び出しに分けて書き直してください";
function pushPhaseProblem(state) {
  if (state.adjust)
    return `adjust の間は push できません。adjust で入れたコミットを adjust-end の検査の前に PR へ出さないためです。adjust-end は人が行うので、push が要るなら、${NOTIFY_HUMAN}。${PUSH_FALSE_POSITIVE_HINT}`;
  const phase = state.phase;
  return ["pr", "fix-loop", "triage", "finalize"].includes(phase) && state.phases["test-loop"]?.status === "passed" ? null : `push は pr・fix-loop・triage・finalize のフェーズで、test-loop の合格の後にだけ実行できます(現在: ${phase})。今のフェーズで push が要るなら、${NOTIFY_HUMAN}。${PUSH_FALSE_POSITIVE_HINT}`;
}
function resolvePhysicalPath(base, p) {
  const joined = path.isAbsolute(p) ? p : `${base}${path.sep}${p}`;
  const { root } = path.parse(joined);
  let cur = path.resolve(base, root);
  for (const seg of joined.slice(root.length).split(/[/\\]+/)) {
    if (seg === "" || seg === ".")
      continue;
    const next = seg === ".." ? path.dirname(cur) : path.join(cur, seg);
    try {
      cur = fs.realpathSync(next);
    } catch {
      cur = next;
    }
  }
  return cur;
}
var LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/;
function pathKey() {
  return Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
}
function withPath(value) {
  return { ...process.env, [pathKey()]: value };
}
function gitToplevel(cwd) {
  return gitRevParse(cwd, ["--show-toplevel"]);
}
function gitMainToplevel(cwd) {
  const out = gitRevParse(cwd, ["--git-common-dir"]);
  const common = out ? path.resolve(cwd, out) : null;
  return common && path.basename(common) === ".git" ? path.dirname(common) : null;
}
function gitRevParse(cwd, args) {
  const gitPath = (process.env[pathKey()] ?? "").split(path.delimiter).filter((e) => path.isAbsolute(e)).join(path.delimiter);
  if (gitPath === "")
    return null;
  try {
    const res = spawnSync("git", ["rev-parse", ...args], {
      cwd,
      env: withPath(gitPath),
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true
    });
    if (res.status !== 0)
      return null;
    const out = res.stdout?.trim();
    if (!out)
      return null;
    return path.resolve(cwd, out);
  } catch {
    return null;
  }
}
function findProjectRoot(startDir) {
  let dir = startDir;
  while (true) {
    if (fs.existsSync(path.join(dir, ".codiel")))
      return dir;
    const parent = path.dirname(dir);
    if (parent === dir)
      return startDir;
    dir = parent;
  }
}
var CODIEL_WORKTREES_RE = /[/\\]\.codiel[/\\]worktrees[/\\]/;
function findMainRoot(startDir) {
  const m = CODIEL_WORKTREES_RE.exec(startDir);
  if (m)
    return startDir.slice(0, m.index) || startDir.slice(0, 1);
  return findProjectRoot(startDir);
}

// src/codiel-state.ts
var STAGES = [
  ["intent"],
  ["discuss"],
  ["workflow"],
  ["design"],
  ["test-spec", "dev-plan"],
  ["test-code"],
  ["implement"],
  ["test-loop"],
  ["intent-sync"],
  ["pr"],
  ["review"],
  ["fix-loop"],
  ["triage"],
  ["adjust"],
  ["finalize"]
];
var PHASES = STAGES.flat();
var GATED = new Set([
  "intent",
  "workflow",
  "design",
  "test-spec",
  "dev-plan",
  "test-code",
  "implement",
  "test-loop",
  "intent-sync",
  "fix-loop"
]);
var CODE_PHASES = new Set([
  "workflow",
  "test-code",
  "implement",
  "test-loop",
  "fix-loop"
]);
var SKIPPABLE = new Set([
  "discuss",
  "design",
  "test-spec",
  "test-code",
  "fix-loop"
]);
var LIGHT_ONLY_SKIPPABLE = new Set(["discuss", "design"]);
var TERMINAL = new Set([
  "stopped",
  "awaiting_outcome",
  "completed",
  "rejected"
]);
var SUB_COMMANDS = new Set([
  "get",
  "start-phase",
  "skip-phase",
  "complete-phase",
  "pass-gate",
  "mark-ask",
  "resume",
  "step-add",
  "step-update",
  "waves",
  "record-attempt",
  "set-test-edit",
  "clear-test-edit"
]);
var SUB_TABLE_COMMANDS = new Set([
  "sub-add",
  "sub-update",
  "sub-reset",
  "sub-drop"
]);
var LOCKFILES = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "Cargo.lock",
  "poetry.lock",
  "uv.lock",
  "Gemfile.lock",
  "composer.lock",
  "go.sum"
]);
var TICKET_SERVICES = ["auto", "github", "gitlab", "backlog", "none"];
var VCS_SERVICES = [
  "auto",
  "github",
  "gitlab",
  "backlog",
  "artifacts",
  "none"
];
var STATE_TICKETS = TICKET_SERVICES.filter((s) => s !== "auto");
var STATE_VCS = VCS_SERVICES.filter((s) => s !== "auto");
function readState(p) {
  const st = JSON.parse(fs2.readFileSync(p, "utf8"));
  if (st.version === 2 && st.phases && !("workflow" in st.phases))
    st.phases.workflow = {
      status: "passed",
      attempts: 0,
      verdict: "SKIPPED",
      note: "workflow フェーズの導入前の run"
    };
  if (st.version === 2 && st.phases && !("adjust" in st.phases))
    st.phases.adjust = st.mode === "sub" || st.phases.finalize?.status === "passed" ? {
      status: "passed",
      attempts: 0,
      verdict: "SKIPPED",
      note: "adjust フェーズの導入前の run"
    } : {
      status: "pending",
      attempts: 0,
      verdict: null,
      note: null
    };
  const old = st;
  if (old?.version === 2) {
    const service = old.integration === "local" ? "none" : "github";
    st.ticket = old.ticket ?? service;
    st.vcs = old.vcs ?? service;
    delete old.integration;
  }
  return st;
}
function runDir(root, slug) {
  return path2.join(root, ".codiel", "runs", slug);
}
function runStatePath(root, slug) {
  return path2.join(runDir(root, slug), "state.json");
}
function legacyRun(root, slug) {
  const dir = runDir(root, slug);
  if (!fs2.existsSync(dir))
    return null;
  const ns = fs2.readdirSync(dir).filter((d) => /^try-\d+$/.test(d)).map((d) => Number(d.slice(4))).sort((a, b) => b - a);
  for (const n of ns) {
    const p = path2.join(dir, `try-${n}`, "state.json");
    if (fs2.existsSync(p))
      return { statePath: p, state: readState(p), legacy: true };
  }
  return null;
}
function readRun(root, slug) {
  const p = runStatePath(root, slug);
  if (fs2.existsSync(p))
    return { statePath: p, state: readState(p) };
  return legacyRun(root, slug);
}
function allRuns(root, broken = []) {
  const runsRoot = path2.join(root, ".codiel", "runs");
  if (!fs2.existsSync(runsRoot))
    return [];
  const found = [];
  for (const d of fs2.readdirSync(runsRoot, { withFileTypes: true })) {
    if (!d.isDirectory())
      continue;
    let r = null;
    let isBroken = false;
    try {
      r = readRun(root, d.name);
      isBroken = r !== null && (typeof r.state.phases !== "object" || !r.state.phases);
    } catch {
      isBroken = true;
    }
    const direct = fs2.existsSync(path2.join(runsRoot, d.name, "state.json"));
    if (isBroken) {
      process.stderr.write(`codiel: 壊れた state の run を飛ばしました: ${d.name}
`);
      if (direct)
        broken.push(d.name);
      continue;
    }
    if (r)
      found.push(r);
  }
  return found;
}
var isUnfinished = (st) => st.status === "active" || st.status === "awaiting_human";
function isForeignRun(root, state) {
  if (typeof state.worktreeRoot !== "string")
    return false;
  const same = (a, b) => {
    const [x, y] = [a, b].map((p) => fs2.statSync(p, { bigint: true }));
    return x.dev === y.dev && x.ino === y.ino;
  };
  const runsOf = (dir) => path2.join(dir, ".codiel", "runs");
  try {
    return !same(path2.join(state.worktreeRoot, ".codiel"), path2.join(root, ".codiel")) && same(runsOf(state.worktreeRoot), runsOf(root));
  } catch {
    return false;
  }
}
function findActiveRun(root) {
  let best = null;
  for (const r of allRuns(root)) {
    const st = r.state;
    if (r.legacy)
      continue;
    if (!isUnfinished(st) || isForeignRun(root, st))
      continue;
    if (!best || st.updatedAt > best.state.updatedAt)
      best = {
        dir: path2.dirname(r.statePath),
        statePath: r.statePath,
        state: st
      };
  }
  return best;
}
function stoppedAdjustRuns(root, hereOnly = false) {
  const broken = [];
  const runs = allRuns(root, broken).flatMap((r) => !r.legacy && r.state.status === "stopped" && r.state.adjustBaseHead && !(hereOnly && isForeignRun(root, r.state)) ? [{ runId: r.state.runId }] : []);
  return [...runs, ...broken.map((runId) => ({ runId }))];
}
var STOPPED_ADJUST_GUIDE = "自分で codiel-state reopen を呼ばずに、人へ伝えてください。解除するには、人がその run の intent のパスで /codiel:run を実行して再開し(戻り先は人が決める)、adjust-end で adjust を終えます。adjust の途中で stop すると、また同じ拒否に戻ります。その run を再開せずに捨てるときは、codiel-state reopen --slug <slug> --to <adjust 以外のフェーズ> の後に stop で止めます(adjustBaseHead が消える)。止めた adjust の run が2つ以上あるときは、1つずつこのどちらかで片付けます。state.json を読めない run も、止めた adjust の run かを確かめられないので数えます。その run の state を人が直すか、run のディレクトリを人が片付けるまで拒みます";
function subDir(parent, sub) {
  return path2.join(path2.dirname(parent.statePath), "subs", sub);
}
function readSubState(parent, sub) {
  const st = readState(path2.join(subDir(parent, sub), "state.json"));
  st.ticket = parent.state.ticket;
  st.vcs = parent.state.vcs;
  st.ticketProject = parent.state.ticketProject;
  st.ticketHost = parent.state.ticketHost;
  st.imageUpload = parent.state.imageUpload;
  st.knowledgeTarget = parent.state.knowledgeTarget;
  if (parent.state.domainMode)
    st.domainMode = parent.state.domainMode;
  else
    delete st.domainMode;
  return st;
}
var ADJUST_ALLOWED = new Set([
  "get",
  "subs",
  "sub-reset",
  "sub-drop",
  "sub-update",
  "stop",
  "adjust-end",
  "wait-clear",
  "claim",
  "set-integration",
  "clear-test-edit"
]);

// src/hooks/heredoc.ts
var ANY_HEREDOC_RE = /(?<!<)<<(?!<)(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n]+)"|(\\)?([A-Za-z_]\w*))/g;
function isInertHeredoc(line, before, after, next) {
  if (/[;&|]/.test(after) || [...line.matchAll(ANY_HEREDOC_RE)].length !== 1)
    return false;
  if (/\\\s*$/.test(line) || /\\\s*$/.test(next ?? ""))
    return false;
  const m = before.match(/^\s*(?:git\s+add(?:\s+[\w./-]+)*\s*&&\s*)?(.*)$/s);
  const receiver = m?.[1] ?? "";
  const core = receiver.replace(/\s(?:-m|--message|--body)(?:\s+|=)"?\$\(\s*cat\s+$/, " ");
  if (/[;&|#\\'"`]|\$\(/.test(core))
    return false;
  const head = receiver.trim().split(/\s+/);
  if (!(head[0] === "git" && ["commit", "tag"].includes(head[1] ?? "") || head[0] === "gh"))
    return false;
  if (/^\s*git\s+commit\b.*\s(?:-F|--file)(?:\s+|=)(?:-|\/dev\/stdin)(?=\s|$)/.test(receiver))
    return after.trim() === "";
  if (/^\s*(?:git\s+(?:commit|tag)\b|gh\s).*\s(?:-m|--message|--body)(?:\s+|=)"?\$\(\s*cat\s+$/.test(receiver))
    return after.trim() === "" && /^\s*\)"?\s*(?:$|(?:&&|;|\|\|)[^)"'`]*$)/.test(next ?? "");
  return false;
}
function withoutInertBodies(cmd) {
  const lines = cmd.split(`
`);
  const firstLine = lines.findIndex((l) => l.trim() !== "");
  for (let i = 0;i < lines.length; i++) {
    const ms = [...lines[i].matchAll(ANY_HEREDOC_RE)];
    if (ms.length === 0)
      continue;
    let k = i;
    for (const m of ms) {
      const word = m[2] ?? m[3] ?? m[5];
      const from = k;
      k = lines.findIndex((l, j) => j > from && (m[1] === "-" ? l.replace(/^\t+/, "") : l) === word);
      if (k === -1)
        return lines.join(`
`);
    }
    const m = ms[0];
    const at = m.index ?? 0;
    const quoted = (m[2] !== undefined || m[3] !== undefined || m[4] !== undefined) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(m[2] ?? m[3] ?? m[5] ?? "");
    if (i === firstLine && quoted && ms.length === 1 && isInertHeredoc(lines[i], lines[i].slice(0, at), lines[i].slice(at + m[0].length), lines[k + 1]))
      for (let j = i + 1;j < k; j++)
        lines[j] = "";
    i = k;
  }
  return lines.join(`
`);
}

// src/hooks/guard-bash.ts
var SEGMENT_SPLIT_RE = /;|&&|&|\|\||\||\n/;
var REDIRECT_RE = /^(?!<(?:!--|[^<>]+>$))(\d*|&)[<>]/;
var REDIRECT_OPERATOR_RE = /^(\d*|&)[<>]+[&|]?$/;
function redirectWidth(tok) {
  if (!REDIRECT_RE.test(tok))
    return 0;
  return REDIRECT_OPERATOR_RE.test(tok) ? 2 : 1;
}
function skipRedirects(tokens, from) {
  let idx = from;
  while (idx < tokens.length && redirectWidth(tokens[idx]) > 0)
    idx += redirectWidth(tokens[idx]);
  return idx;
}
function withoutRedirects(tokens) {
  const out = [];
  let idx = skipRedirects(tokens, 0);
  while (idx < tokens.length) {
    out.push(tokens[idx]);
    idx = skipRedirects(tokens, idx + 1);
  }
  return out;
}
function joinContinuedLines(cmd) {
  return cmd.replace(/(?<!\\)((?:\\\\)*)\\\n/g, "$1");
}
var VALUE_TAKING_OPTS = [
  "-C",
  "--git-dir",
  "--work-tree",
  "-c",
  "--namespace",
  "--config-env",
  "--attr-source",
  "--super-prefix"
];
function isGitToken(tok) {
  const stripped = tok.replace(/^\(+/, "");
  return ["git", "hub"].includes(path3.basename(stripped));
}
function gitCommandsByTokens(cmd) {
  return parseCommands(cmd) ?? splitLoosely(cmd);
}
function gitCommandsByLines(cmd) {
  return joinContinuedLines(cmd).split(SEGMENT_SPLIT_RE).map((segment) => segment.split(/\s+/).map((tok) => tok.replace(/^<<<(?=.)/, "").replace(/^[("'`$]+|["'`)]+$/g, "")).filter(Boolean));
}
function findGitInvocations(commands) {
  const invocations = [];
  for (const tokens of commands) {
    let gitIdx = tokens.findIndex((tok) => isGitToken(tok));
    while (gitIdx !== -1) {
      let idx = skipRedirects(tokens, gitIdx + 1);
      while (idx < tokens.length) {
        const tok = tokens[idx];
        if (!tok.startsWith("-"))
          break;
        const isValueOpt = VALUE_TAKING_OPTS.includes(tok) || VALUE_TAKING_OPTS.some((o) => tok.startsWith(`${o}=`));
        idx = skipRedirects(tokens, idx + 1);
        if (isValueOpt && !tok.includes("="))
          idx = skipRedirects(tokens, idx + 1);
      }
      const subcommand = tokens[idx];
      if (subcommand !== undefined) {
        invocations.push({ tokens, gitIdx, subIdx: idx, subcommand });
      }
      const rest = tokens.slice(gitIdx + 1).findIndex((tok) => isGitToken(tok));
      gitIdx = rest === -1 ? -1 : gitIdx + 1 + rest;
    }
  }
  return invocations;
}
function pushArgs(inv) {
  return inv.tokens.slice(inv.subIdx + 1);
}
var FORCE_TOKENS = [
  "--force",
  "-f",
  "--force-with-lease",
  "--force-if-includes"
];
function isForceToken(tok) {
  return FORCE_TOKENS.includes(tok) || tok.startsWith("--force-with-lease=") || /^-[A-Za-z]*f[A-Za-z]*$/.test(tok) || tok.startsWith("+");
}
function hasForcePush(invocations) {
  return invocations.some((inv) => inv.subcommand === "push" && pushArgs(inv).some(isForceToken));
}
function isProtectedBranchDest(token) {
  const stripped = token.startsWith("+") ? token.slice(1) : token;
  const lastColon = stripped.lastIndexOf(":");
  const dest = lastColon === -1 ? stripped : stripped.slice(lastColon + 1);
  return dest === "main" || dest === "master" || dest === "refs/heads/main" || dest === "refs/heads/master";
}
function pushesToProtectedBranch(invocations) {
  return invocations.some((inv) => inv.subcommand === "push" && pushArgs(inv).some((t) => !t.startsWith("-") && isProtectedBranchDest(t)));
}
var GENERATED_MARKER = "<!-- codiel:generated -->";
var GH_POST_COMMANDS = {
  "issue create": "abFlmpTtR",
  "issue comment": "bFR",
  "issue edit": "bFmtR",
  "pr create": "aBbFHlmprTtR",
  "pr comment": "bFR",
  "pr edit": "BbFmtR",
  "pr review": "bFR",
  api: "FHXfpqt"
};
var FILL_FLAGS = ["--fill", "-f", "--fill-first", "--fill-verbose"];
var TEMPLATE_FLAGS = ["--template", "-T"];
var AUTO_BODY_FLAGS = {
  "pr create": [...FILL_FLAGS, ...TEMPLATE_FLAGS],
  "issue create": TEMPLATE_FLAGS
};
var WEB_FLAGS = ["--web", "-w"];
function hasFlag(tokens, names) {
  return tokens.some((tok) => names.some((n) => tok === n || tok.startsWith(`${n}=`) || /^-[^-]$/.test(n) && tok.startsWith(n) && tok.length > 2));
}
var GH_VALUE_OPTS = ["-R", "--repo"];
function ghWordIndex(tokens, from) {
  let idx = skipRedirects(tokens, from);
  while (idx < tokens.length && tokens[idx].startsWith("-")) {
    const takesValue = /^(-[^-=]|--[^=]+)$/.test(tokens[idx]);
    idx = skipRedirects(tokens, idx + 1);
    if (takesValue)
      idx = skipRedirects(tokens, idx + 1);
  }
  return idx;
}
var HEREDOC_RE = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n\\$`]+)"|(\\?)([A-Za-z_]\w*))(?=[\s;&|)<>]|$)/;
var SHELLS = [
  "bash",
  "sh",
  "zsh",
  "dash",
  "ksh",
  "su",
  "runuser",
  "fish",
  "pwsh"
];
function isShellWord(w) {
  return SHELLS.includes(path3.basename(w));
}
function isShellCommandOption(w) {
  return /^-[A-Za-z]*c[A-Za-z]*$/.test(w) || /^-command$/i.test(w);
}
function parseCommands(text) {
  const commands = [];
  const pending = [];
  let i = 0;
  let inArith = false;
  let unclosed = false;
  const readSubst = () => {
    const start = i;
    const backquote = text[i] === "`";
    const outer = inArith;
    inArith = text.startsWith("$((", i);
    i += backquote ? 1 : 2;
    parseList(backquote ? "`" : ")");
    inArith = outer;
    return text.slice(start, i);
  };
  const readDouble = () => {
    let out = "";
    i++;
    while (i < text.length && text[i] !== '"') {
      const c = text[i];
      if (c === "\\") {
        const next = text[i + 1] ?? "";
        if (next !== `
`)
          out += '$`"\\'.includes(next) ? next : c + next;
        i += 2;
      } else if (c === "`" || text.startsWith("$(", i))
        out += readSubst();
      else {
        out += c;
        i++;
      }
    }
    if (i >= text.length)
      unclosed = true;
    i++;
    return out;
  };
  const readWord = (close) => {
    let out = "";
    while (i < text.length) {
      const c = text[i];
      if ((c === "<" || c === ">" || c === "&" && text[i + 1] === ">") && !/^(\d*|&)[<>]*[&|]?$/.test(out))
        break;
      const escaped = text[i - 2] === "\\";
      const after = escaped ? "" : text[i - 1] ?? "";
      if (c === "&" && (/[<>]/.test(after) || text[i + 1] === ">") || c === "|" && after === ">") {
        out += c;
        i++;
        continue;
      }
      if (` 	
;&|()`.includes(c) || c === "`" && close === "`")
        break;
      if (c === "\\") {
        if (text[i + 1] !== `
`)
          out += text[i + 1] ?? "";
        i += 2;
      } else if (c === "'" || text.startsWith("$'", i)) {
        const from = c === "'" ? i + 1 : i + 2;
        let end = from;
        while (end < text.length && text[end] !== "'")
          end += c === "$" && text[end] === "\\" ? 2 : 1;
        if (end >= text.length)
          unclosed = true;
        out += text.slice(from, end);
        i = end + 1;
      } else if (c === '"')
        out += readDouble();
      else if (c === "`" || text.startsWith("$(", i))
        out += readSubst();
      else {
        const m = c === "<" && !inArith && !/[\d)<]/.test(text[i - 1] ?? "") ? text.slice(i).match(HEREDOC_RE) : null;
        if (m)
          pending.push({
            word: m[2] ?? m[3] ?? m[5],
            dash: m[1] === "-",
            quoted: m[5] === undefined || m[4] === "\\"
          });
        const s = m ? m[0] : c;
        out += s;
        i += s.length;
      }
    }
    return out;
  };
  const skipHeredocBodies = () => {
    for (const { word, dash, quoted, shell } of pending.splice(0)) {
      const lines = text.slice(i).split(`
`);
      const k = lines.findIndex((l) => (dash ? l.replace(/^\t+/, "") : l) === word);
      if (k === -1)
        return;
      let bodyEnd = i;
      for (const l of lines.slice(0, k))
        bodyEnd += l.length + 1;
      if (shell) {
        const inner = parseCommands(text.slice(i, bodyEnd));
        if (inner === undefined)
          unclosed = true;
        else
          commands.push(...inner);
        i = bodyEnd;
      }
      while (!quoted && i < bodyEnd) {
        if (text[i] === "\\")
          i += 2;
        else if (text[i] === "`" || text.startsWith("$(", i))
          readSubst();
        else
          i++;
      }
      i = Math.max(i, bodyEnd + lines[k].length + 1);
    }
  };
  const parseList = (close) => {
    let words = [];
    let depth = 0;
    let closed = false;
    const flush = (sep) => {
      if (words.length > 0)
        commands.push(words);
      if (words.some(isShellWord))
        for (const entry of pending)
          entry.shell = true;
      if (sep !== "|")
        for (const entry of pending)
          entry.shell ??= false;
      words = [];
    };
    while (i < text.length) {
      const c = text[i];
      if (c === close && (close === "`" || depth === 0)) {
        closed = true;
        i++;
        break;
      }
      if (c === "\\" && text[i + 1] === `
`)
        i += 2;
      else if (c === " " || c === "\t")
        i++;
      else if (c === "&" && text[i + 1] === ">")
        words.push(readWord(close));
      else if (`;&|()
`.includes(c)) {
        flush(c);
        if (c === "(")
          depth++;
        if (c === ")")
          depth--;
        i++;
        if (c === `
`)
          skipHeredocBodies();
      } else if (c === "#") {
        const eol = text.indexOf(`
`, i);
        i = eol === -1 ? text.length : eol;
      } else
        words.push(readWord(close));
    }
    flush();
    if (close !== undefined && !closed)
      unclosed = true;
  };
  parseList();
  if (unclosed)
    return;
  for (const words of [...commands]) {
    const shellAt = words.findIndex(isShellWord);
    const envAt = words.findIndex((w) => path3.basename(w) === "env");
    const shellValues = new Set;
    for (let j = shellAt + 1;shellAt !== -1 && j < words.length; j++) {
      if (!isShellCommandOption(words[j]))
        continue;
      const posix = !/^(pwsh|powershell)/i.test(path3.basename(words[shellAt]));
      const optionValues = (w) => posix ? (w.match(/[oO]/g) ?? []).length : 0;
      let skip = /^-[a-zO]+$/.test(words[j]) ? optionValues(words[j]) : 0;
      let v = j + 1;
      while (v < words.length) {
        if (words[v].startsWith("-")) {
          if (/^-[a-zO]+$/.test(words[v]))
            skip += optionValues(words[v]);
        } else if (skip > 0)
          skip--;
        else
          break;
        v++;
      }
      if (v < words.length)
        shellValues.add(v);
      if (!posix && v < words.length - 1) {
        const inner = parseCommands(words.slice(v).join(" "));
        if (inner === undefined)
          return;
        commands.push(...inner);
      }
    }
    for (let k = 1;k < words.length; k++) {
      const prev = words[k - 1];
      if (envAt !== -1 && envAt < k) {
        const split = ["-S", "--split-string"].includes(prev) ? words[k] : /^(--split-string=|-S)(.+)$/.exec(words[k])?.[2];
        if (split !== undefined) {
          const inner = parseCommands(split);
          if (inner === undefined)
            return;
          commands.push(...inner);
          continue;
        }
      }
      if (prev !== "eval" && !shellValues.has(k))
        continue;
      const inner = parseCommands(words[k]);
      if (inner === undefined)
        return;
      commands.push(...inner);
    }
    for (let k = 0;shellAt !== -1 && k < words.length; k++) {
      const at = words[k].indexOf("<<<");
      if (k < shellAt || at === -1)
        continue;
      const value = words[k].length > at + 3 ? words[k].slice(at + 3) : words[k + 1];
      if (value === undefined)
        continue;
      const inner = parseCommands(value);
      if (inner === undefined)
        return;
      commands.push(...inner);
    }
    for (const value of gitRunnerValues(words)) {
      const inner = parseCommands(value);
      if (inner === undefined)
        return;
      commands.push(...inner);
    }
  }
  return commands;
}
function gitRunnerValues(words) {
  const values = [];
  for (const inv of findGitInvocations([words])) {
    const rest = words.slice(inv.subIdx + 1);
    if (inv.subcommand === "submodule") {
      const at = rest.indexOf("foreach");
      const value = at === -1 ? undefined : rest.slice(at + 1).find((w) => !w.startsWith("-"));
      if (value !== undefined)
        values.push(value);
    } else if (inv.subcommand === "rebase") {
      for (const [k, w] of rest.entries()) {
        const joined = /^(?:--exec=|-x)(.+)$/.exec(w)?.[1];
        if (joined !== undefined)
          values.push(joined);
        else if ((w === "-x" || w === "--exec") && rest[k + 1] !== undefined)
          values.push(rest[k + 1]);
      }
    }
  }
  return values;
}
function splitLoosely(cmd) {
  const commands = [];
  for (const segment of joinContinuedLines(cmd).split(SEGMENT_SPLIT_RE)) {
    let words = [];
    for (const tok of segment.split(/\s+/)) {
      const bare = tok.replace(/^[("'`$]+|["'`)]+$/g, "");
      const ghWord = bare.replace(/^[A-Za-z_]\w*\+?=[("'`$]*/, "");
      if (ghWord === "gh" || ghWord.endsWith("/gh")) {
        commands.push(words);
        words = [ghWord];
        continue;
      }
      if (bare !== "")
        words.push(bare);
    }
    commands.push(words);
  }
  return commands;
}
function expandShortFlags(tokens, valueShorts) {
  return tokens.flatMap((tok) => {
    if (!/^-[A-Za-z]./.test(tok))
      return [tok];
    const out = [];
    for (let i = 1;i < tok.length; i++) {
      if (!/[A-Za-z]/.test(tok[i])) {
        out[out.length - 1] += tok.slice(i);
        break;
      }
      if (valueShorts.includes(tok[i])) {
        out.push(`-${tok.slice(i)}`);
        break;
      }
      out.push(`-${tok[i]}`);
    }
    return out;
  });
}
function findGhInvocations(cmd) {
  return ghInvocationsOf(parseCommands(cmd) ?? splitLoosely(cmd));
}
function ghActionName(object, action) {
  return (object === "pr" || object === "issue") && action === "new" ? "create" : action;
}
function ghInvocationsOf(commands) {
  const invocations = [];
  for (const words of commands) {
    const start = words.findIndex((w) => w === "gh" || w.endsWith("/gh"));
    if (start === -1)
      continue;
    const tokens = words.slice(start);
    const objIdx = ghWordIndex(tokens, 1);
    const object = tokens[objIdx];
    const command = object === "api" ? "api" : `${object} ${ghActionName(object, tokens[ghWordIndex(tokens, objIdx + 1)])}`;
    const valueShorts = GH_POST_COMMANDS[command];
    if (valueShorts !== undefined)
      invocations.push({
        command,
        tokens: expandShortFlags(tokens, valueShorts)
      });
  }
  return invocations;
}
function flagAt(tokens, i, names) {
  const tok = tokens[i];
  for (const n of names) {
    if (tok === n)
      return tokens[i + 1] ?? "";
    if (tok.startsWith(`${n}=`))
      return tok.slice(n.length + 1);
    if (/^-[^-]$/.test(n) && tok.startsWith(n) && tok.length > 2)
      return tok.slice(2);
  }
  return;
}
function flagValues(tokens, names) {
  const values = [];
  for (let i = 0;i < tokens.length; i++) {
    const value = flagAt(tokens, i, names);
    if (value === undefined)
      continue;
    values.push(value);
    if (names.includes(tokens[i]))
      i++;
  }
  return values;
}
function hasCodielLabel({ tokens }) {
  return flagValues(tokens, ["--label", "-l"]).flatMap((v) => v.split(",")).some((v) => v.trim() === "codiel");
}
function readBodyFile(flag, file, cwd) {
  if (file === "-")
    emit("deny", `${flag} に - (標準入力)は指定できません。本文をファイルに書き、パスで渡し直してください`);
  try {
    return fs3.readFileSync(path3.resolve(cwd, file), "utf8");
  } catch {
    return emit("deny", `${flag} のファイルを読み込めません: ${file}。本文を Write ツールでファイルに書き、別の Bash の呼び出しで ${flag} に渡してください。パスは cd の前の cwd を基準に読み、\`~\` を展開しないので、\`~\` を使わない絶対パスで渡してください`);
  }
}
function denyMissingMarker(command, rawFileRef = false) {
  const hint = rawFileRef ? "。`-f` は値をそのまま送ります。ファイルの中身を本文にするには `-F body=@<パス>` を使ってください" : "";
  return emit("deny", `gh ${command} の本文に \`${GENERATED_MARKER}\` を含めて投稿し直してください${hint}`);
}
function readGhPost({ command, tokens }) {
  if ((command === "pr create" || command === "issue create") && hasFlag(tokens, WEB_FLAGS))
    emit("deny", `gh ${command} の --web / -w は使えません。Web の作成画面での投稿は本文を検査できないためです。マーカー付きの本文を --body-file で渡して作り直してください`);
  const inline = flagValues(tokens, ["--body", "-b"]);
  const files = flagValues(tokens, ["--body-file", "-F"]).map((p) => ({
    flag: "--body-file",
    path: p
  }));
  if (inline.length === 0 && files.length === 0) {
    const autoFlags = AUTO_BODY_FLAGS[command];
    if (autoFlags && hasFlag(tokens, autoFlags))
      emit("deny", `gh ${command} の --fill 系・--template/-T は本文を検査できません。マーカー付きの本文を --body-file で渡して作り直してください`);
    return;
  }
  return { command, inline, files };
}
function ghApiMethod(tokens) {
  const explicit = flagValues(tokens, ["--method", "-X"]).at(-1);
  if (explicit !== undefined)
    return explicit.toUpperCase();
  return flagValues(tokens, ["--raw-field", "-f", "--field", "-F", "--input"]).length > 0 ? "POST" : "GET";
}
function readGhApiPost(tokens) {
  const method = ghApiMethod(tokens);
  if (!["POST", "PATCH", "PUT"].includes(method))
    return;
  const fields = [
    ...flagValues(tokens, ["--raw-field", "-f"]).map((value) => ({
      typed: false,
      value
    })),
    ...flagValues(tokens, ["--field", "-F"]).map((value) => ({
      typed: true,
      value
    }))
  ];
  const inputs = flagValues(tokens, ["--input"]);
  const post = { command: "api", inline: [], files: [] };
  for (const { typed, value } of fields) {
    const eq = value.indexOf("=");
    const key = eq === -1 ? value : value.slice(0, eq);
    if (key !== "body" && !key.endsWith("[body]"))
      continue;
    const val = value.slice(eq + 1);
    if (typed && val.startsWith("@"))
      post.files.push({ flag: "-F", path: val.slice(1) });
    else
      post.inline.push(val);
  }
  for (const input of inputs)
    post.files.push({ flag: "--input", path: input });
  return post.inline.length > 0 || post.files.length > 0 ? post : undefined;
}
function denyRewrittenBodyFile(posts, text) {
  const paths = posts.flatMap((p) => p.files.map((f) => f.path)).filter((p) => p !== "" && p !== "-");
  for (const p of new Set(paths))
    if (text.split(p).length - 1 > paths.filter((x) => x === p).length)
      emit("deny", `本文ファイル ${p} のパスが、同じコマンドの中で本文のフラグの値以外にも現れます。フックは実行前のファイルを検査するので、本文は Write ツールで別名のファイルに書き、別の Bash 呼び出しで --body-file で渡してください`);
}
function checkGeneratedMarker(invocations, cmd, cwd) {
  const posts = [];
  for (const inv of invocations) {
    const post = inv.command === "api" ? readGhApiPost(inv.tokens) : readGhPost(inv);
    if (post)
      posts.push(post);
  }
  denyRewrittenBodyFile(posts, joinContinuedLines(cmd));
  for (const { command, inline, files } of posts) {
    const missing = inline.length + files.length >= 2 ? inline.some((body) => !body.includes(GENERATED_MARKER)) : inline.length === 1 && !cmd.includes(GENERATED_MARKER);
    if (missing)
      denyMissingMarker(command, command === "api" && inline.some((body) => body.startsWith("@")));
    for (const { flag, path: file } of files) {
      const content = readBodyFile(flag, file, cwd);
      const needsMarker = flag !== "--input" || /"body"\s*:/.test(content);
      if (needsMarker && !content.includes(GENERATED_MARKER))
        denyMissingMarker(command);
    }
  }
}
function redirectsTo(commands, ci, hit) {
  const words = commands[ci];
  for (let wi = 0;wi < words.length; wi++) {
    const w = words[wi];
    for (let p = w.indexOf(">");p !== -1; ) {
      const from = p + (/[>&|]/.test(w[p + 1] ?? "") ? 2 : 1);
      const dest = w.slice(from).split(/[<>]/)[0];
      const target = dest !== "" ? dest : wi + 1 < words.length ? words[wi + 1] : commands[ci + 1]?.[0];
      if (hit(target))
        return true;
      p = w.indexOf(">", from);
    }
  }
  return false;
}
function teeOrSedWrites(words, hit) {
  const args = [];
  for (let k = 0;k < words.length; k++) {
    const op = words[k].search(/[<>]/);
    if (op === -1)
      args.push(words[k]);
    else if (op > 0)
      args.push(words[k].slice(0, op));
    else if (/^[<>]+$/.test(words[k]))
      k++;
  }
  const after = (name) => {
    const at = args.findIndex((a) => path3.basename(a) === name);
    return at === -1 ? [] : args.slice(at + 1);
  };
  const sedArgs = after("sed");
  return after("tee").some(hit) || sedArgs.some((a) => /^(-[A-Za-z]*i|--in-place)/.test(a)) && sedArgs.some(hit);
}
var STATE_JSON_RE = /\.codiel\/runs\/\S*(state\.json|\/archive\/[^/\s]+\.json)/;
var STATE_FILE_COMMANDS = ["rm", "mv", "cp", "ln", "install", "dd"];
var MAX_CWD_CANDIDATES = 256;
function cdTargets(commands) {
  return commands.flatMap((words) => {
    if (!["cd", "pushd"].includes(words[0]))
      return [];
    const args = withoutRedirects(words.slice(1));
    const dir = args.find((w) => !w.startsWith("-"));
    return dir === undefined ? [] : [dir];
  });
}
function cwdCandidatesOf(commands, cwd) {
  const out = new Set([cwd]);
  for (const dir of cdTargets(commands)) {
    for (const c of [...out]) {
      out.add(path3.resolve(c, expandHome(dir)));
      out.add(resolvePhysicalPath(c, expandHome(dir)));
      if (out.size > MAX_CWD_CANDIDATES)
        return null;
    }
  }
  return [...out];
}
function cwdCandidates(tokenCommands, lineCommands, cwd) {
  const a = cwdCandidatesOf(tokenCommands, cwd);
  const b = cwdCandidatesOf(lineCommands, cwd);
  return a && b ? [...new Set([...a, ...b])] : null;
}
function stateJsonProblem(cmd, cwd) {
  const tokenCommands = (parseCommands(cmd) ?? splitLoosely(cmd)).map(withoutMessageValues);
  const lineCommands = gitCommandsByLines(withoutInertBodies(cmd));
  const root = findMainRoot(cwd);
  const runsDirs = [
    path3.join(root, ".codiel", "runs"),
    resolvePhysicalPath(root, path3.join(".codiel", "runs"))
  ];
  const underRuns = (p) => runsDirs.some((d) => isUnder(p, d));
  const cwds = cwdCandidates(tokenCommands, lineCommands, cwd);
  if (cwds === null)
    return "cd が多すぎて書き込み先を判定できません。cd を減らすか、別の Bash の呼び出しに分けてください";
  const resolved = (word) => cwds.flatMap((c) => {
    const lexical = path3.resolve(c, expandHome(word));
    return [
      lexical,
      resolvePhysicalPath(c, expandHome(word)),
      resolvePhysicalPath(c, lexical)
    ];
  });
  const isStateFile = (word) => word !== undefined && word !== "" && (STATE_JSON_RE.test(word) || resolved(word).some((p) => (path3.basename(p) === "state.json" || path3.basename(path3.dirname(p)) === "archive" && p.endsWith(".json")) && underRuns(p)));
  const holdsState = (word) => resolved(word).some((p) => runsDirs.some((d) => isUnder(d, p)) || underRuns(p) && !isRegularFile(p));
  const touchesRuns = (word) => resolved(word).some((p) => underRuns(p) || runsDirs.some((d) => isUnder(d, p)));
  let checkLinks = false;
  const fileOpWrites = (words, at) => {
    if (at < 0 || at >= words.length)
      return false;
    const name = path3.basename(words[at]);
    if (!STATE_FILE_COMMANDS.includes(name))
      return false;
    const args = [];
    let targetDir;
    let noTargetDir = false;
    let parents = false;
    const rest = withoutRedirects(words.slice(at + 1));
    for (let k = 0;k < rest.length; k++) {
      const a = rest[k];
      if (name === "dd") {
        if (a.startsWith("of="))
          args.push(a.slice(3));
      } else if (isTargetDirectoryOption(a))
        targetDir = a.includes("=") ? a.slice(a.indexOf("=") + 1) : rest[++k];
      else if (/^-[A-Za-z]*t$/.test(a))
        targetDir = rest[++k];
      else if (/^-[A-Za-z]*t./.test(a) && !a.startsWith("--"))
        targetDir = a.slice(a.indexOf("t") + 1);
      else if (isNoTargetDirectoryOption(a) || /^-[A-Za-z]*T[A-Za-z]*$/.test(a))
        noTargetDir = true;
      else if (isParentsOption(a))
        parents = true;
      else if (!a.startsWith("-") && a !== "")
        args.push(a);
    }
    if (args.some(isStateFile))
      return true;
    if (name === "rm")
      return args.some(holdsState);
    if (name === "dd")
      return false;
    const lnImplicit = name === "ln" && targetDir === undefined && args.length === 1;
    const dest = targetDir ?? (lnImplicit ? "." : args.length >= 2 ? args.at(-1) : undefined);
    const sources = targetDir !== undefined || lnImplicit ? args : args.slice(0, Math.max(args.length - 1, 0));
    if (dest !== undefined) {
      if (parents && touchesRuns(dest))
        return true;
      for (const src of sources) {
        if (touchesRuns(noTargetDir ? dest : `${dest}/${path3.basename(src)}`))
          return true;
        if (parents && [src, expandHome(src)].some((s) => touchesRuns(`${dest}/${s.replace(/^\/+/, "")}`)))
          return true;
      }
    }
    if (name === "mv" && sources.some(holdsState))
      return true;
    return checkLinks && name === "ln" && args.some(touchesRuns);
  };
  const hits = () => byTokens() || byLines();
  const byTokens = () => tokenCommands.some((words, ci) => redirectsTo(tokenCommands, ci, isStateFile) || teeOrSedWrites(words, isStateFile) || fileOpWrites(words, words.findIndex((w) => STATE_FILE_COMMANDS.includes(path3.basename(w)))));
  const byLines = () => lineCommands.some((words, ci) => redirectsTo(lineCommands, ci, isStateFile) || teeOrSedWrites(words, isStateFile) || words.some((_, k) => (k === 0 || words[k - 1] === "<<<" || /^-\w*c$/.test(words[k - 1]) && words.slice(0, k - 1).some((w) => SHELLS.includes(path3.basename(w)))) && fileOpWrites(words, k)));
  if (!hits()) {
    checkLinks = true;
    return hits() ? "作業ツリーのルートか .codiel/runs、またはその配下か祖先に関わるリンクを作ろうとしました。このコマンドの時点ではリンクがまだ無く先を確かめられないため、リンク経由で state.json を書き換えるか消す操作と見分けられません。リンクを作らず、実体のパスで cd するかファイルを扱ってください" : undefined;
  }
  return `state.json へのシェル経由の書き込みか削除。state.json と archive はシェルで書き換えず、codiel-state のコマンドで操作してください。codiel-state で行えない操作が要るなら、${NOTIFY_HUMAN}`;
}
function withoutMessageValues(words) {
  const at = words.findIndex((w) => !/^[A-Za-z_]\w*=/.test(w));
  const head = words[at];
  if (at === -1 || !(head === "git" && ["commit", "tag"].includes(words[at + 1] ?? "") || head === "gh"))
    return words;
  return words.filter((w, k) => {
    if (k <= at || !w.includes(`
`))
      return true;
    const prev = words[k - 1];
    const inline = /^(?:--message|--body)=/.test(w) || /^-m./.test(w);
    return !(["-m", "--message", "--body"].includes(prev) || inline);
  });
}
function isTargetDirectoryOption(a) {
  const name = a.split("=")[0];
  return name.length >= 3 && "--target-directory".startsWith(name);
}
function isNoTargetDirectoryOption(a) {
  return a.length >= 6 && "--no-target-directory".startsWith(a);
}
function isParentsOption(a) {
  return a.length >= 4 && "--parents".startsWith(a);
}
function isRegularFile(p) {
  try {
    return fs3.statSync(p).isFile();
  } catch {
    return false;
  }
}
var FILE_COMMANDS = ["cp", "mv", "rm", "dd", "install"];
var CODIEL_CONFIG_RE = /[/\\]\.codiel[/\\]config\.json$/i;
function expandHome(word) {
  return word.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, os.homedir());
}
function wordPath(word, cwd) {
  return path3.resolve(cwd, expandHome(word));
}
function writesCodielConfig(cmd, cwd, root) {
  const config = path3.join(root, ".codiel", "config.json");
  const isTarget = (abs) => CODIEL_CONFIG_RE.test(abs);
  const contains = (abs) => isUnder(config, abs);
  const isParent = (abs, args) => path3.dirname(config) === abs && args.some((a) => path3.basename(a) === "config.json");
  const commands = parseCommands(cmd) ?? splitLoosely(cmd);
  const cwds = cwdCandidatesOf(commands, cwd) ?? [cwd];
  const paths = (word) => cwds.map((c) => wordPath(word, c));
  let found;
  const hit = (word) => {
    if (word === undefined || word === "")
      return false;
    if (!paths(word).some(isTarget))
      return false;
    found = word;
    return true;
  };
  for (let ci = 0;ci < commands.length; ci++) {
    const words = commands[ci];
    if (redirectsTo(commands, ci, hit) || teeOrSedWrites(words, hit))
      return found;
    const at = words.findIndex((w) => FILE_COMMANDS.includes(path3.basename(w)));
    if (at === -1)
      continue;
    const name = path3.basename(words[at]);
    const args = [];
    for (const a of withoutRedirects(words.slice(at + 1))) {
      if (name === "dd") {
        if (a.startsWith("of="))
          args.push(a.slice(3));
      } else if (a.startsWith("--target-directory="))
        args.push(a.slice("--target-directory=".length));
      else if (!a.startsWith("-") && a !== "")
        args.push(a);
    }
    for (const [k, a] of args.entries()) {
      const moved = name === "rm" || name === "mv" && k < args.length - 1;
      if (paths(a).some((abs) => isTarget(abs) || moved && contains(abs) || name !== "rm" && name !== "dd" && isParent(abs, args)))
        return a;
    }
  }
  return;
}
var STRICT_WORD_CHAR = /[A-Za-z0-9_./:=@%+,-]/;
function strictCommands(cmd) {
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(cmd))
    return null;
  const out = [];
  const n = cmd.length;
  let words = [];
  let sep = "";
  let i = 0;
  let quoted = false;
  const skipBlank = () => {
    for (;; ) {
      if (cmd[i] === " " || cmd[i] === "\t")
        i++;
      else if (cmd[i] === "\\" && cmd[i + 1] === `
`)
        i += 2;
      else
        break;
    }
  };
  const readWord = () => {
    let w = "";
    let any = false;
    quoted = false;
    while (i < n) {
      const ch = cmd[i];
      if (ch === "\\" && cmd[i + 1] === `
`) {
        i += 2;
      } else if (ch === "'" || ch === '"') {
        const end = cmd.indexOf(ch, i + 1);
        if (end === -1)
          return null;
        const body = cmd.slice(i + 1, end);
        if (/[\n\t\\]/.test(body) || ch === '"' && /[$`]/.test(body))
          return null;
        w += body;
        i = end + 1;
        any = quoted = true;
      } else if (STRICT_WORD_CHAR.test(ch)) {
        w += ch;
        i++;
        any = true;
      } else
        break;
    }
    return any ? w : null;
  };
  const endCommand = (next) => {
    if (words.length === 0)
      return false;
    out.push({ words, sep });
    words = [];
    sep = next;
    return true;
  };
  while (i < n) {
    skipBlank();
    if (i >= n)
      break;
    const rest = cmd.slice(i, i + 3);
    if (cmd[i] === `
`) {
      if (words.length > 0)
        endCommand(`
`);
      i++;
    } else if (rest.startsWith("&&") || rest.startsWith("||")) {
      if (!endCommand(rest.slice(0, 2)))
        return null;
      i += 2;
    } else if (cmd[i] === ";") {
      if (!endCommand(";"))
        return null;
      i++;
    } else if (cmd[i] === "|") {
      if (cmd[i + 1] === "&" || !endCommand("|"))
        return null;
      i++;
    } else {
      const op = /^(&>>|&>|>>|>&|>|<)/.exec(rest);
      if (op) {
        i += op[1].length;
        if (/[<>&(|]/.test(cmd[i] ?? ""))
          return null;
        skipBlank();
        const target = readWord();
        if (target !== "/dev/null" && !(op[1] === ">&" && /^(\d{1,2}-?|-)$/.test(target ?? "")))
          return null;
        continue;
      }
      const w = readWord();
      if (w === null)
        return null;
      if (!quoted && /^\d+$/.test(w) && (cmd[i] === "<" || cmd[i] === ">")) {
        if (w.length > 2)
          return null;
        continue;
      }
      words.push(w);
    }
  }
  if (words.length > 0)
    out.push({ words, sep });
  return out;
}
var GH_STATE_COMMANDS = ["pr create", "pr edit"];
var PUSH_OPTIONS_ALLOWED = [
  "-u",
  "--set-upstream",
  "-q",
  "--quiet",
  "-v",
  "--verbose",
  "--progress",
  "--no-progress"
];
var PIPE_FILTERS = new Set(["tail", "head", "grep", "cat", "wc", "jq"]);
var PR_VALUE_FLAGS = new Set("--title -t --body -b --body-file -F --attach --recover --label -l --assignee -a --reviewer -r --milestone -m --project -p --repo -R --template -T --head -H --base -B --add-label --remove-label --add-assignee --remove-assignee --add-reviewer --remove-reviewer --add-project --remove-project".split(" "));
function pushShape(words) {
  if (words[0] !== "git")
    return null;
  const dirs = [];
  let i = 1;
  while (words[i] === "-C" && words[i + 1] !== undefined) {
    dirs.push(words[i + 1]);
    i += 2;
  }
  return words[i] === "push" ? { dirs, args: words.slice(i + 1) } : null;
}
function ghAction(words) {
  if (words[0] !== "gh")
    return null;
  let odd = false;
  const skip = (from) => {
    let idx = from;
    while (idx < words.length && words[idx].startsWith("-")) {
      if (GH_VALUE_OPTS.includes(words[idx]))
        idx += 2;
      else if (/^(--repo=|-R).+/.test(words[idx]))
        idx += 1;
      else {
        odd = true;
        break;
      }
    }
    return idx;
  };
  const objIdx = skip(1);
  const object = words[objIdx] ?? "";
  const action = words[skip(objIdx + 1)] ?? "";
  return { object, action, odd };
}
function hasRiskyGitGlobal(words) {
  if (words[0] !== "git")
    return false;
  for (let i = 1;i < words.length && words[i].startsWith("-"); i++) {
    if (words[i] === "-C")
      i++;
    else if (GIT_RISKY_GLOBAL_RE.test(words[i]))
      return true;
  }
  return false;
}
function embedsPushOrPrOp(words) {
  const git = words.indexOf("git", 1);
  if (git !== -1 && words.indexOf("push", git) !== -1)
    return true;
  const gh = words.indexOf("gh", 1);
  if (gh === -1)
    return false;
  const rest = words.slice(gh);
  const has = (w) => rest.includes(w);
  return has("pr") && (has("create") || has("edit") || has("new"));
}
var PATH_SHAPED_RE = /^[A-Za-z0-9_./:=@%+,-]*$/;
var PUSH_OR_PR_TEXT_RE = /\bgit\b[^\n;|&]*\bpush\b|\bgh\b[^\n;|&]*\bpr\b[^\n;|&]*\b(create|edit|new)\b/;
var GIT_RISKY_GLOBAL_RE = /^(-c|--config-env|--namespace|--git-dir|--work-tree|--exec-path|--attr-source|--super-prefix)(=|$)/;
function hasDotSegment(p) {
  return p.split("/").some((seg) => seg === "." || seg === "..");
}
function isDirectory(p) {
  try {
    return fs3.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function cdPrefixLength(commands) {
  let k = 0;
  while (k < commands.length - 1 && commands[k].words[0] === "cd" && commands[k].words.length === 2 && path3.isAbsolute(commands[k].words[1]) && !hasDotSegment(commands[k].words[1]) && isDirectory(commands[k].words[1]) && (k === 0 || commands[k].sep === "&&") && commands[k + 1].sep === "&&")
    k++;
  return k;
}
function lineProblem(commands) {
  const start = cdPrefixLength(commands);
  for (const c of commands.slice(start)) {
    const head = c.words[0];
    if (start > 0 && c.sep !== "&&" && c.sep !== "|")
      return `cd の並びの後ろの ${c.sep === `
` ? "改行" : c.sep}`;
    if (c.sep === "|") {
      if (PIPE_FILTERS.has(head))
        continue;
      return head;
    }
    const shape = pushShape(c.words);
    if (shape?.dirs.some(hasDotSegment))
      return "git -C(. か .. を含むパス)";
    if (shape || head === "echo")
      continue;
    if (head === "gh") {
      if (ghAction(c.words)?.odd)
        return "gh(操作の語の前のオプション)";
      continue;
    }
    return head;
  }
  return null;
}
function postCommandDirs(commands, cwd) {
  const start = cdPrefixLength(commands);
  const cur = start > 0 ? commands[start - 1].words[1] : cwd;
  const dirs = [];
  for (const c of commands.slice(start)) {
    const shape = pushShape(c.words);
    if (shape)
      dirs.push(shape.dirs.reduce((d, x) => path3.resolve(d, x), cur));
    const gh = ghAction(c.words);
    if (gh && GH_STATE_COMMANDS.includes(`${gh.object} ${ghActionName(gh.object, gh.action)}`))
      dirs.push(cur);
  }
  return dirs;
}
function pushesOnly(commands, branch) {
  const shapes = commands.flatMap((c) => pushShape(c.words) ?? []);
  return shapes.length > 0 && shapes.every((shape) => {
    const options = shape.args.filter((t) => t.startsWith("-"));
    if (!options.every((t) => PUSH_OPTIONS_ALLOWED.includes(t)))
      return false;
    const [remote, ...refs] = shape.args.filter((t) => !t.startsWith("-"));
    return remote === "origin" && refs.length > 0 && refs.every((r) => r === branch || r === `${branch}:${branch}`);
  });
}
var GIT_BUILTINS = new Set("add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit commit-graph commit-tree config count-objects credential describe diff diff-files diff-index diff-tree difftool fetch fetch-pack fmt-merge-msg for-each-ref for-each-repo format-patch fsck gc get-tar-commit-id grep gui hash-object help index-pack init init-db instaweb interpret-trailers log ls-files ls-remote ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-index merge-tree mktag mktree multi-pack-index mv name-rev notes pack-objects pack-refs patch-id prune prune-packed pull range-diff read-tree rebase reflog remote repack replace request-pull rerere reset restore rev-list rev-parse revert rm shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info var verify-commit verify-pack verify-tag version whatchanged worktree write-tree mergetool filter-branch send-email gitk".split(" "));
var GIT_PUSH_SUBCOMMANDS = ["push", "send-pack", "http-push"];
var GIT_PUSH_BINARY_RE = /^git-(push|send-pack|http-push)$/;
var GH_BUILTINS = new Set("accessibility agent-task alias api attestation auth browse cache codespace completion config copilot extension ext gist gpg-key help issue label licenses org pr preview project release repo ruleset run search secret ssh-key status variable version workflow".split(" "));
var GIT_PUSH_TEXT_RE = /\bgit\b[^\n;|&]*\b(push|send-pack)\b/;
var GH_PR_TEXT_RE = /\bgh\b[^\n;|&]*\bpr\b[^\n;|&]*\b(create|new)\b/;
var INTERPRETER_RE = /^(python[\d.]*|node|nodejs|perl|ruby|deno|bun|php)$/;
var CODE_OPTION_RE = /^(-[A-Za-z]*[ceEpr]|--eval|--print)$/;
var API_REPO = String.raw`(^|/)repos/[^/\s]+/[^/\s]+/`;
var API_PULLS_RE = new RegExp(`${API_REPO}pulls/?(\\?|$)`, "i");
var API_PUSH_ENDPOINTS = [
  [new RegExp(`${API_REPO}contents/`, "i"), ["PUT", "DELETE"]],
  [new RegExp(`${API_REPO}git/refs/?(\\?|$)`, "i"), ["POST"]],
  [new RegExp(`${API_REPO}git/refs/`, "i"), ["PATCH"]],
  [new RegExp(`${API_REPO}merges/?(\\?|$)`, "i"), ["POST"]],
  [new RegExp(`${API_REPO}merge-upstream/?(\\?|$)`, "i"), ["POST"]],
  [new RegExp(`${API_REPO}pulls/\\d+/update-branch/?(\\?|$)`, "i"), ["PUT"]],
  [new RegExp(`${API_REPO}branches/[^\\s?]+/rename/?(\\?|$)`, "i"), ["POST"]]
];
var API_GRAPHQL_RE = /(^|\/)graphql\/?$/i;
var GRAPHQL_PR_RE = /\bcreatePullRequest\b/;
var GRAPHQL_PUSH_RE = /\b(createCommitOnBranch|createRef|updateRef|updateRefs|mergeBranch|updatePullRequestBranch)\b/;
var GITHUB_HOST_RE = /api\.github\.com|\/api\/(v3|graphql)\b/i;
function payloadOf(literals, files, cwd) {
  let unreadable = false;
  const read = (file) => {
    try {
      if (file === "-")
        throw new Error("stdin");
      return fs3.readFileSync(path3.resolve(cwd, file), "utf8");
    } catch {
      unreadable = true;
      return "";
    }
  };
  return { text: [...literals, ...files.map(read)].join(`
`), unreadable };
}
function classifyApi(method, words, payload) {
  if (words.some((w) => API_GRAPHQL_RE.test(w.split("?")[0]))) {
    if (payload.unreadable)
      return { push: true, pr: true };
    return {
      pr: GRAPHQL_PR_RE.test(payload.text),
      push: GRAPHQL_PUSH_RE.test(payload.text)
    };
  }
  return {
    pr: method === "POST" && words.some((w) => API_PULLS_RE.test(w)),
    push: API_PUSH_ENDPOINTS.some(([re, methods]) => methods.includes(method) && words.some((w) => re.test(w)))
  };
}
function ghApiWrites(tokens, cwd) {
  const t = expandShortFlags(tokens, GH_POST_COMMANDS.api);
  const literals = flagValues(t, ["--raw-field", "-f"]);
  const files = flagValues(t, ["--input"]);
  for (const v of flagValues(t, ["--field", "-F"])) {
    const value = v.replace(/^[^=]*=/, "");
    if (value.startsWith("@"))
      files.push(value.slice(1));
    else
      literals.push(v);
  }
  return classifyApi(ghApiMethod(t), t, payloadOf(literals, files, cwd));
}
var CURL_VALUE_SHORTS = "XdFTHoAbcDEeKmrUuwxYyzCtPQ";
var CURL_DATA_OPTS = [
  "-d",
  "--data",
  "--data-ascii",
  "--data-binary",
  "--json"
];
function curlWrites(words, cwd) {
  const w = expandShortFlags(words, CURL_VALUE_SHORTS);
  const has = (names) => flagValues(w, names).length > 0;
  const literals = flagValues(w, ["--data-raw", "--post-data", "--body-data"]);
  const files = flagValues(w, [
    "-T",
    "--upload-file",
    "--post-file",
    "--body-file"
  ]);
  for (const v of flagValues(w, CURL_DATA_OPTS)) {
    if (v.startsWith("@"))
      files.push(v.slice(1));
    else
      literals.push(v);
  }
  for (const v of flagValues(w, ["-F", "--form"])) {
    const value = v.replace(/^[^=]*=/, "");
    if (/^[@<]/.test(value))
      files.push(value.slice(1));
    else
      literals.push(v);
  }
  const explicit = flagValues(w, ["-X", "--request", "--method"]).at(-1);
  const method = explicit?.toUpperCase() ?? (w.some((x) => x === "-G" || x === "--get") ? "GET" : w.some((x) => x === "-I" || x === "--head") ? "HEAD" : has(["-T", "--upload-file"]) ? "PUT" : literals.length + files.length > 0 ? "POST" : "GET");
  return classifyApi(method, w, payloadOf(literals, files, cwd));
}
function aliasPushes(name, aliases, depth = 0) {
  const body = aliases.get(name);
  if (body === undefined || depth > 8)
    return false;
  if (body.startsWith("!"))
    return GIT_PUSH_TEXT_RE.test(body);
  const [first, ...rest] = body.trim().split(/\s+/);
  return GIT_PUSH_SUBCOMMANDS.includes(first) || first === "subtree" && rest.includes("push") || aliasPushes(first, aliases, depth + 1);
}
function readAliases(cmd, args, cwd, sep) {
  const r = spawnSync2(cmd, args, {
    cwd,
    encoding: "utf8",
    timeout: 5000
  });
  const out = new Map;
  for (const line of (r.stdout ?? "").split(`
`)) {
    const m = sep.exec(line);
    if (m)
      out.set(m[1], m[2]);
  }
  return out;
}
var GIT_ALIAS_FILE_RE = /git\/config|gitconfig|\[alias\]/;
var EXEC_OPTIONS = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
var COMMAND_PREFIXES = new Set("env sudo doas time nohup command exec eval nice setsid timeout stdbuf ionice taskset".split(" "));
var RESERVED_WORDS = new Set([
  "then",
  "do",
  "else",
  "elif",
  "if",
  "while",
  "until",
  "!",
  "{"
]);
function commandPositions(words) {
  const out = new Set;
  const starts = [0];
  words.forEach((w, k) => {
    if (RESERVED_WORDS.has(w))
      starts.push(k + 1);
  });
  for (const start of starts) {
    let head = skipRedirects(words, start);
    while (head < words.length && (/^[A-Za-z_]\w*\+?=/.test(words[head]) || RESERVED_WORDS.has(words[head])))
      head = skipRedirects(words, head + 1);
    if (head >= words.length)
      continue;
    out.add(head);
    if (COMMAND_PREFIXES.has(path3.basename(words[head])))
      for (let k = head + 1;k < words.length; k++)
        out.add(k);
  }
  words.forEach((w, k) => {
    if (path3.basename(w) === "xargs" || EXEC_OPTIONS.has(w))
      for (let j = k + 1;j < words.length; j++)
        out.add(j);
  });
  return [...out];
}
function binaryWords(words) {
  return commandPositions(words).map((k) => words[k]);
}
function remoteWrites(cmd, cwd) {
  const res = { push: false, pr: false };
  const add = (w) => {
    res.push ||= w.push;
    res.pr ||= w.pr;
  };
  const commands = gitCommandsByTokens(cmd);
  const invocations = findGitInvocations(commands);
  const definesAlias = invocations.some((inv) => inv.tokens.some((t) => /(^|=)(alias|include|includeif)\./i.test(t) || t.startsWith("--config-env")));
  const isAliasFile = (w) => w !== undefined && GIT_ALIAS_FILE_RE.test(w.includes("/") ? path3.normalize(w) : w);
  const writesAliasFile = commands.some((words, ci) => redirectsTo(commands, ci, isAliasFile) || teeOrSedWrites(words, isAliasFile) || words.some((w, k) => w === "--file" && isAliasFile(words[k + 1]) || w.startsWith("--file=") && isAliasFile(w.slice(7))));
  let gitAliases;
  for (const inv of invocations) {
    const sub = inv.subcommand;
    if (sub === "push")
      continue;
    if (sub === "pull-request")
      res.pr = true;
    else if (GIT_PUSH_SUBCOMMANDS.includes(sub) || sub === "subtree" && inv.tokens.slice(inv.subIdx + 1).includes("push") || /[$`]/.test(sub))
      res.push = true;
    else if (!GIT_BUILTINS.has(sub)) {
      if (definesAlias || writesAliasFile)
        res.push = true;
      else {
        gitAliases ??= [cwd, ...targetDirs(cmd, cwd)].map((dir) => readAliases("git", ["config", "--get-regexp", "^alias\\."], dir, /^alias\.(\S+) (.*)$/));
        if (gitAliases.some((aliases) => aliasPushes(sub, aliases)))
          res.push = true;
      }
    }
  }
  let ghAliases;
  const definesGhAlias = /\bgh\b[^\n;|&]*\balias\s+(set|import)\b/.test(cmd);
  for (const words of commands) {
    if (binaryWords(words).some((w) => GIT_PUSH_BINARY_RE.test(path3.basename(w))))
      res.push = true;
    const interp = words.findIndex((w) => INTERPRETER_RE.test(path3.basename(w)));
    if (interp !== -1) {
      for (let k = interp + 1;k < words.length - 1; k++)
        if (CODE_OPTION_RE.test(words[k]))
          add({
            push: GIT_PUSH_TEXT_RE.test(words[k + 1]),
            pr: GH_PR_TEXT_RE.test(words[k + 1])
          });
    }
    for (let at = 0;at < words.length; at++) {
      if (!["gh", "curl", "wget"].includes(path3.basename(words[at])))
        continue;
      const name = path3.basename(words[at]);
      const rest = words.slice(at + 1);
      if (name === "curl" || name === "wget") {
        if (rest.some((w) => GITHUB_HOST_RE.test(w)))
          add(curlWrites(rest, cwd));
        continue;
      }
      const ghTokens = [words[at], ...rest];
      const objIdx = ghWordIndex(ghTokens, 1);
      const object = ghTokens[objIdx];
      if (object === undefined)
        continue;
      if (object === "api")
        add(ghApiWrites(ghTokens, cwd));
      else if (!GH_BUILTINS.has(object)) {
        if (definesGhAlias)
          add({ push: true, pr: true });
        else {
          ghAliases ??= readAliases("gh", ["alias", "list"], cwd, /^(\S+):\s+(.*)$/);
          const body = ghAliases.get(object);
          if (body === undefined)
            continue;
          if (/^\s*api\b/.test(body))
            add(ghApiWrites([
              "gh",
              ...body.trim().split(/\s+/),
              ...ghTokens.slice(objIdx + 1)
            ], cwd));
          else
            add({
              push: GIT_PUSH_TEXT_RE.test(body),
              pr: /^\s*pr\s+(create|new)\b/.test(body) || GH_PR_TEXT_RE.test(body)
            });
        }
      }
    }
  }
  return res;
}
function targetDirs(cmd, cwd) {
  const commands = parseCommands(cmd) ?? splitLoosely(cmd);
  const dirs = cwdCandidatesOf(commands, cwd) ?? [
    cwd,
    ...cdTargets(commands).map((d) => path3.resolve(cwd, expandHome(d)))
  ];
  for (const words of commands)
    for (const [k, w] of words.entries()) {
      if ((w === "-C" || w === "--chdir") && words[k + 1])
        dirs.push(path3.resolve(cwd, expandHome(words[k + 1])));
      else if (w.startsWith("--chdir="))
        dirs.push(path3.resolve(cwd, expandHome(w.slice("--chdir=".length))));
    }
  return [...new Set(dirs)];
}
var FIND_FILTERS = new Set("-name -iname -path -ipath -regex -iregex".split(" "));
function hasFindFilter(words) {
  return words.some((w, k) => FIND_FILTERS.has(w) || w === "-mindepth" && Number(words[k + 1]) >= 1);
}
var SYSTEM_DIRS = "/bin /boot /dev /etc /home /lib /lib32 /lib64 /libx32 /media /mnt /nix /opt /proc /root /run /sbin /snap /srv /sys /usr /var /Applications /Library /System /Users /Volumes /private /private/etc /private/var".split(" ");
var HOME_PARENTS = ["/home", "/Users"];
var DRIVE_ROOT_RE = /^(?:\/(?:mnt|Volumes)\/[^/]+|\/(?:run\/)?media\/[^/]+(?:\/[^/]+)?|\/mnt\/[^/]+\/(?:users(?:\/[^/]+)?|windows|program files(?: \(x86\))?|programdata))$/i;
function gitDirAncestors(cwd) {
  const out = [];
  for (let d = path3.resolve(cwd);; d = path3.dirname(d)) {
    if (fs3.existsSync(path3.join(d, ".git")))
      out.push(d);
    if (path3.dirname(d) === d)
      return out;
  }
}
var RM_JUDGED_ARG_RE = /^(\/|~|(\$HOME|\$\{HOME\})(?=\/|$))/;
var PROTECTED_SEGMENT_RE = /(?:^|\/)(?:\.git|\.claude\/worktrees|\.codiel\/worktrees)(?=\/|$)/g;
function rmRecursiveForceProtected(cmd, cwd) {
  const parsed = parseCommands(cmd);
  const commands = parsed ?? splitLoosely(cmd);
  const targets = [];
  for (const words of commands)
    for (const k of parsed ? commandPositions(words) : words.keys()) {
      if (path3.basename(words[k]) !== "rm")
        continue;
      const args = [];
      const rest = words.slice(k + 1);
      for (let j = 0;j < rest.length; j++) {
        const op = rest[j].search(/[<>]/);
        if (op === -1)
          args.push(rest[j]);
        else if (REDIRECT_OPERATOR_RE.test(rest[j]))
          j++;
        else if (op > 0)
          args.push(rest[j].slice(0, op));
      }
      const sep = args.indexOf("--");
      const flags = args.slice(0, sep === -1 ? args.length : sep).filter((a) => a.startsWith("-"));
      const has = (short, long) => flags.some((a) => a.startsWith("--") ? a === long : short.test(a));
      if (!(has(/^-[A-Za-z]*[rR]/, "--recursive") && has(/^-[A-Za-z]*f/, "--force")))
        continue;
      const paths = args.filter((a, j) => sep !== -1 && j >= sep ? j > sep : !a.startsWith("-"));
      const exec = words.findIndex((w, j) => j < k && EXEC_OPTIONS.has(w));
      const find = words.findIndex((w) => path3.basename(w) === "find");
      if (exec !== -1 && find !== -1 && find < exec) {
        const rel = words.slice(find + 1, exec);
        const dash = rel.findIndex((w) => w.startsWith("-"));
        const starts = (dash === -1 ? rel : rel.slice(0, dash)).filter((w) => w !== "");
        const scan = hasFindFilter(rel);
        for (const a of paths)
          if (a === "{}")
            for (const start of starts.length ? starts : ["."])
              targets.push({ arg: start, scan });
          else
            targets.push({ arg: a });
      } else
        for (const a of paths)
          targets.push({ arg: a });
    }
  if (!targets.some(({ arg }) => RM_JUDGED_ARG_RE.test(arg)))
    return null;
  const cwds = cwdCandidatesOf(commands, cwd);
  if (cwds === null)
    return "cwd";
  const homes = [os.homedir(), resolvePhysicalPath("/", os.homedir())];
  const tmps = ["/tmp", resolvePhysicalPath("/", "/tmp")];
  const both = (top) => top ? [top, resolvePhysicalPath("/", top)] : [];
  const own = [
    ...new Set(cwds.flatMap((c) => both(gitToplevel(c) ?? gitDirAncestors(c)[0] ?? null)))
  ];
  const roots = [
    ...new Set([
      ...own,
      ...cwds.flatMap((c) => [
        ...both(gitMainToplevel(c)),
        ...gitDirAncestors(c).flatMap(both)
      ])
    ])
  ];
  const lc = (xs) => xs.map((x) => x.toLowerCase());
  const insideOwn = (raw, k, scan = false) => own.some((o) => isUnder(o.toLowerCase(), k) && (raw !== o || scan) && isUnder(raw, o) && !isUnder(raw, path3.join(o, ".git")));
  const protectedDirs = roots.flatMap((root) => [".git", ".claude/worktrees", ".codiel/worktrees"].map((d) => path3.join(root, d)));
  const homesL = lc(homes);
  const rootsL = lc(roots);
  const protectedL = lc(protectedDirs);
  const systemL = lc(SYSTEM_DIRS);
  const homeParentsL = lc(HOME_PARENTS);
  const causeOf = (raw, scan) => {
    const p = raw.toLowerCase();
    if (homesL.some((h) => isUnder(h, p)))
      return "system";
    if (systemL.includes(p) || DRIVE_ROOT_RE.test(p) || homesL.some((h) => homeParentsL.includes(path3.dirname(h)) && path3.dirname(p) === path3.dirname(h)))
      return "system";
    if (protectedL.some((k) => isUnder(p, k) && !insideOwn(raw, k, scan) || !scan && isUnder(k, p)))
      return "protected";
    for (const m of p.matchAll(PROTECTED_SEGMENT_RE))
      if (!insideOwn(raw, p.slice(0, m.index + m[0].length), scan))
        return "protected";
    if (rootsL.some((r) => isUnder(r, p) && !(scan && r === p)))
      return "protected";
    return null;
  };
  for (const { arg, scan } of targets) {
    if (!RM_JUDGED_ARG_RE.test(arg))
      continue;
    const word = expandHome(arg);
    if (word.startsWith("~"))
      return "system";
    const parts = word.split("/");
    const cut = parts.findIndex((seg) => /[$`*?[{(]/.test(seg) || /[@!+]$/.test(seg) && cmd.includes("("));
    const target = cut === -1 ? word : parts.slice(0, cut).join("/") || "/";
    if (cut !== -1 && parts.slice(cut + 1).includes(".."))
      return "unknown";
    for (const m of [path3.resolve(target), resolvePhysicalPath("/", target)]) {
      if (cut === -1 && !scan && lc(tmps).includes(m.toLowerCase()))
        return "system";
      const cause = causeOf(m, scan === true && cut === -1);
      if (cause)
        return cause;
    }
  }
  return null;
}
try {
  const input = await readStdin();
  const cmd = input.tool_input?.command ?? "";
  const tokenInvocations = findGitInvocations(gitCommandsByTokens(cmd));
  const pushCandidates = [
    ...tokenInvocations,
    ...findGitInvocations(gitCommandsByLines(cmd))
  ];
  const isGitPush = tokenInvocations.some((inv) => inv.subcommand === "push");
  const cwd = input.cwd ?? process.cwd();
  const stateProblem = stateJsonProblem(cmd, cwd);
  const rmCause = rmRecursiveForceProtected(cmd, cwd);
  const PUSH_WORD_NOTE = "コミットメッセージや引数の中の語で止まったときは、メッセージを Write でファイルに書き、`git commit -F <ファイル>` で渡してください。gh の本文なら `--body-file` で渡し、検索なら Grep ツールを使ってください。タイトルなど本文以外の値で止まったときは、その値の中で git と push を並べない言い方に変えてください";
  const RM_KEEP = `書き方を変えて消さず、消す必要があるなら、${NOTIFY_HUMAN}`;
  const RM_REASON = {
    protected: `取り消しにくい場所への rm -rf。消す対象が、作業ツリーのルート・\`.git\`・worktree の置き場(\`.claude/worktrees\`・\`.codiel/worktrees\`)か、その中か祖先に当たりました。worktree を消すなら、\`git worktree remove <パス>\` を \`--force\` を付けずに使ってください。それ以外は、${RM_KEEP}`,
    system: `取り消しにくい場所への rm -rf。消す対象が、\`/\`・ホームかその祖先、ほかのユーザーのホーム、システムの最上位のディレクトリ(\`/etc\`・\`/usr\` など)、\`/tmp\` そのもの、ドライブのルートか Windows のシステムのディレクトリ(\`/mnt/c\`・\`/mnt/c/Users\` など)に当たりました。${RM_KEEP}`,
    unknown: `rm -rf の対象を判定できません。変数やグロブの後ろに \`..\` があり、どこを消すか決められませんでした。${RM_KEEP}`,
    cwd: `rm -rf の対象を判定できません。cd が多すぎて作業ツリーを決められませんでした。${RM_KEEP}`
  };
  const ALWAYS_DENY = [
    [rmCause !== null, rmCause ? RM_REASON[rmCause] : ""],
    [
      /\b(curl|wget)\b[^|;&]*\|\s*(ba|z)?sh\b/.test(cmd),
      `ダウンロードしたスクリプトの直接実行(curl | sh)。実行せず、必要なときは、${NOTIFY_HUMAN}`
    ],
    [
      hasForcePush(pushCandidates),
      `force push。リモートの履歴を壊すので実行せず、作業ブランチを作って push し、PR を出してください。履歴の書き換えが必要なら、${NOTIFY_HUMAN}。${PUSH_WORD_NOTE}`
    ],
    [
      pushesToProtectedBranch(pushCandidates),
      `保護ブランチ(main/master)への push。作業ブランチを作って push し、PR を出してください。${PUSH_WORD_NOTE}`
    ],
    [stateProblem !== undefined, stateProblem ?? ""]
  ];
  for (const [triggered, why] of ALWAYS_DENY)
    if (triggered)
      emit("deny", `禁止コマンド: ${why}`);
  const roots = [
    ...new Set([cwd, ...targetDirs(cmd, cwd)].map((d) => findMainRoot(d)))
  ].filter((r) => fs3.existsSync(path3.join(r, ".codiel", "runs")));
  if (roots.length === 0)
    pass();
  const actives = roots.flatMap((r) => {
    const run = findActiveRun(r);
    return run ? [{ root: r, run }] : [];
  });
  for (const { root } of actives) {
    const word = writesCodielConfig(cmd, cwd, root);
    if (word !== undefined)
      emit("deny", `.codiel/config.json(${word})はシェルで書き換えられません。run が active・awaiting_human の間、testsDir と runsDir を書き換えて、テストの保護を外すのを防ぐためです。変更するときは、利用者が自分で変更してください`);
  }
  const extra = remoteWrites(cmd, cwd);
  const pushLike = isGitPush || extra.push;
  const looseGh = findGhInvocations(cmd);
  const createsPr = looseGh.some((inv) => inv.command === "pr create");
  for (const { root, run } of actives) {
    const parentBranch = `codiel/${run.state.runId}`;
    const inWorkflow = run.state.mode === "workflow" && run.state.phase === "workflow";
    const strict = inWorkflow ? strictCommands(cmd) : null;
    const strictGh = strict ? ghInvocationsOf(strict.map((c) => c.words)) : [];
    const strictPush = (strict ?? []).some((c) => pushShape(c.words) !== null);
    const strictActions = (strict ?? []).flatMap((c) => ghAction(c.words) ?? []);
    const changesState = (a) => a.odd || a.object === "pr" && ["create", "edit", "new"].includes(a.action);
    const guarded = inWorkflow && (pushLike || extra.pr || strictPush || looseGh.some((inv) => GH_STATE_COMMANDS.includes(inv.command)) || strictActions.some(changesState) || (strict ?? []).some((c) => hasRiskyGitGlobal(c.words) || embedsPushOrPrOp(c.words) || !["git", "gh", "echo"].includes(c.words[0]) && c.words.some((w) => !PATH_SHAPED_RE.test(w) && PUSH_OR_PR_TEXT_RE.test(w))) || strict === null && PUSH_OR_PR_TEXT_RE.test(withoutInertBodies(cmd)));
    let sub = null;
    if (guarded) {
      const offending = strict ? lineProblem(strict) : null;
      const certain = looseGh.some((inv) => GH_STATE_COMMANDS.includes(inv.command)) || strictActions.some(changesState) || (strict?.map((c) => c.words) ?? gitCommandsByTokens(cmd)).some((words) => pushShape(words) !== null);
      if (strict === null || offending !== null)
        emit(certain ? "deny" : "ask", `workflow フェーズの間は、push と PR の操作を、決まった形のコマンドだけの行で実行してください${offending ? `(受けないコマンド: ${offending})` : ""}。受けるのは、先頭の cd <絶対パス> &&、git [-C <dir>] push、gh、パイプの後ろの tail・head・grep・cat・wc・jq、echo です。リダイレクトは 2>&1 と >/dev/null だけです。パスと日本語の値は引用符で囲んでください。変数・コマンド置換・サブシェル・ヒアドキュメント・バックスラッシュは使えません。ほかの操作は、別の Bash の呼び出しに分けてください`);
      const subjects = new Map;
      for (const dir of postCommandDirs(strict ?? [], cwd)) {
        const hit = subForPath(run.state, root, dir);
        subjects.set(hit ? hit.slug : "", hit);
      }
      if (subjects.size > 1)
        emit("deny", `1 つのコマンドの push と gh が、複数の作業ツリー(${[...subjects.keys()].map((k) => k || "親 run").join("、")})にまたがっています。作業ツリーごとにコマンドを分けてください`);
      sub = [...subjects.values()][0] ?? null;
    }
    let st = run.state;
    if (sub) {
      try {
        st = readSubState({ statePath: run.statePath, state: run.state }, sub.slug);
      } catch (e) {
        emit("ask", `サブ intent ${sub.slug} の state を読めないため、コマンドを判定できません(${e.message})。サブの state を直さず、不具合として${NOTIFY_HUMAN}`);
      }
    }
    const phase = st.phase;
    const testLoopPassed = st.phases["test-loop"]?.status === "passed";
    const seen = new Set(looseGh.map((inv) => JSON.stringify(inv)));
    const ghInvocations = guarded ? [
      ...looseGh,
      ...strictGh.filter((inv) => !seen.has(JSON.stringify(inv)))
    ] : looseGh;
    const problem = ghInvocations.some((inv) => inv.command === "pr create") && ghPostPhaseProblem({ ...st, adjust: run.state.adjust });
    if (problem)
      emit("deny", problem);
    if (extra.pr) {
      const problem = ghPostPhaseProblem({
        ...st,
        adjust: run.state.adjust
      });
      emit("deny", problem ?? "gh pr create のほかの方法(gh api・curl・hub など)で作る PR には、codiel のラベルを付けられません。run 中の PR は `gh pr create --label codiel` で作成してください");
    }
    if (run.state.adjust && (pushLike || strictPush))
      emit("deny", pushPhaseProblem(run.state) ?? "");
    if (guarded && strict) {
      const prOps = strictGh.filter((inv) => inv.command === "pr create" || inv.command === "pr edit");
      for (const inv of prOps) {
        if (inv.tokens.some((t, k) => PR_VALUE_FLAGS.has(t) && (inv.tokens[k + 1] ?? "-").startsWith("-")))
          emit("deny", "gh pr create・gh pr edit の、値を取るフラグの値が欠けているか、- で始まっています。hook がフラグの値を取り違えるので、値を書き直してください");
        const bases = flagValues(inv.tokens, ["--base", "-B"]);
        const heads = flagValues(inv.tokens, ["--head", "-H"]);
        if (!bases.every((b) => b === parentBranch))
          emit("deny", `workflow フェーズの間は、PR の base を親ブランチ(${parentBranch})のほかにできません`);
        if (!sub)
          continue;
        if (inv.command === "pr create" && bases.length === 0)
          emit("deny", `サブ intent の PR は、親ブランチに向けて作ってください(--base ${parentBranch})`);
        if (!heads.every((h) => h === sub?.branch))
          emit("deny", `サブ intent の PR の head は、サブのブランチにしてください(--head ${sub.branch})`);
      }
      if (extra.push)
        emit("deny", "workflow フェーズの間は、gh api・curl などでブランチへ書き込めません。push は git push で行ってください");
      if (isGitPush || strictPush) {
        if (sub && !testLoopPassed)
          emit("deny", `サブ intent ${sub.slug} の push は、test-loop の合格の後にだけ実行できます(現在: ${phase})`);
        const branch = sub ? sub.branch : parentBranch;
        if (!pushesOnly(strict, branch))
          emit("deny", `workflow フェーズの間の push は、origin へ ${branch} だけを送る形にしてください(git push -u origin ${branch})。付けられるオプションは ${PUSH_OPTIONS_ALLOWED.join("・")} だけです`);
      }
    } else if (pushLike) {
      const problem = pushPhaseProblem({ phase, phases: st.phases });
      if (problem)
        emit("deny", problem);
    }
    checkGeneratedMarker(ghInvocations, cmd, cwd);
    if (ghInvocations.some((inv) => inv.command === "pr create" && !hasCodielLabel(inv)))
      emit("deny", "run 中の PR には `--label codiel` を付けてください");
  }
  if (pushLike || extra.pr || createsPr) {
    const stopped = roots.flatMap((r) => stoppedAdjustRuns(r, true));
    if (stopped.length > 0)
      emit("deny", `adjust の途中で止めた run(${stopped.map((r) => r.runId).join(", ")})があるので、push と PR の作成は拒みます。${STOPPED_ADJUST_GUIDE}`);
  }
  pass();
} catch (e) {
  emit("ask", `guard-bash の内部エラー(フェイルクローズド): ${e.message}。hook の不具合として、${NOTIFY_HUMAN}`);
}
