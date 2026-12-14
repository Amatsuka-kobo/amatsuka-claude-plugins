#!/usr/bin/env node

// src/codiel-state.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/hooks/lib.ts
import fs from "node:fs";
import path from "node:path";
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
function ghPostPhaseProblem(kind, state) {
  const phase = state.phase;
  if (kind === "issue")
    return phase === "triage" || state.adjust ? null : `Issue \u306E\u4F5C\u6210\u306F triage \u30D5\u30A7\u30FC\u30BA\u304B adjust \u306E\u9593\u3067\u306E\u307F\u5B9F\u884C\u3067\u304D\u307E\u3059(\u73FE\u5728: ${phase})`;
  if (state.adjust)
    return "adjust \u306E\u9593\u306F PR \u3092\u4F5C\u6210\u3067\u304D\u307E\u305B\u3093\u3002adjust \u3067\u5165\u308C\u305F\u30B3\u30DF\u30C3\u30C8\u3092 adjust-end \u306E\u691C\u67FB\u306E\u524D\u306B PR \u3078\u51FA\u3055\u306A\u3044\u305F\u3081\u3067\u3059\u3002adjust-end \u3067 adjust \u3092\u7D42\u3048\u3066\u304B\u3089\u4F5C\u6210\u3057\u3066\u304F\u3060\u3055\u3044";
  const testLoopPassed = state.phases["test-loop"]?.status === "passed";
  return phase === "pr" && testLoopPassed ? null : `PR \u4F5C\u6210\u306F pr \u30D5\u30A7\u30FC\u30BA\u304B\u3064 test-loop \u5408\u683C\u5F8C\u306E\u307F\u53EF\u80FD\u3067\u3059(\u73FE\u5728: ${phase}, test-loop passed: ${testLoopPassed})`;
}
var PUSH_FALSE_POSITIVE_HINT = 'push \u306E\u3064\u3082\u308A\u304C\u7121\u3044\u306E\u306B\u62D2\u307E\u308C\u305F\u3068\u304D(\u30B3\u30DF\u30C3\u30C8\u30E1\u30C3\u30BB\u30FC\u30B8\u30FB\u691C\u7D22\u306E\u8A9E\u30FB\u5F15\u6570\u306E\u5024\u306B git \u3068 push \u304C\u4E26\u3076\u3068\u304D\u3001\u8A9E\u306B git-push \u3092\u542B\u3080\u3068\u304D)\u306F\u3001\u30E1\u30C3\u30BB\u30FC\u30B8\u3092 Write \u30C4\u30FC\u30EB\u3067\u30D5\u30A1\u30A4\u30EB\u306B\u66F8\u3044\u3066 -F \u3067\u6E21\u3059\u304B\u3001\u691C\u7D22\u306E\u8A9E\u3092\u5206\u3051\u3066(`grep "git[ ]push"` \u306A\u3069)\u66F8\u304D\u76F4\u3059\u304B\u3001\u5F15\u6570\u306E\u5024\u3084\u30D6\u30E9\u30F3\u30C1\u540D\u304B\u3089 git \u3068 push \u306E\u4E26\u3073\u3092\u5916\u3057\u3066\u304F\u3060\u3055\u3044';
function pushPhaseProblem(state) {
  if (state.adjust)
    return `adjust \u306E\u9593\u306F push \u3067\u304D\u307E\u305B\u3093\u3002adjust \u3067\u5165\u308C\u305F\u30B3\u30DF\u30C3\u30C8\u3092 adjust-end \u306E\u691C\u67FB\u306E\u524D\u306B PR \u3078\u51FA\u3055\u306A\u3044\u305F\u3081\u3067\u3059\u3002adjust-end \u3067 adjust \u3092\u7D42\u3048\u3066\u304B\u3089 push \u3057\u3066\u304F\u3060\u3055\u3044\u3002${PUSH_FALSE_POSITIVE_HINT}`;
  const phase = state.phase;
  return ["pr", "fix-loop", "triage", "finalize"].includes(phase) && state.phases["test-loop"]?.status === "passed" ? null : `push \u306F pr\u30FBfix-loop\u30FBtriage\u30FBfinalize \u306E\u30D5\u30A7\u30FC\u30BA\u3067\u3001test-loop \u306E\u5408\u683C\u306E\u5F8C\u306B\u3060\u3051\u5B9F\u884C\u3067\u304D\u307E\u3059(\u73FE\u5728: ${phase})\u3002${PUSH_FALSE_POSITIVE_HINT}`;
}
function findProjectRoot(startDir) {
  let dir = startDir;
  while (true) {
    if (fs.existsSync(path.join(dir, ".codiel"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return startDir;
    dir = parent;
  }
}
var CODIEL_WORKTREES_RE = /[/\\]\.codiel[/\\]worktrees[/\\]/;
function findMainRoot(startDir) {
  const m = CODIEL_WORKTREES_RE.exec(startDir);
  if (m) return startDir.slice(0, m.index) || startDir.slice(0, 1);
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
function readState(p) {
  const st = JSON.parse(fs2.readFileSync(p, "utf8"));
  if (st.version === 2 && st.phases && !("workflow" in st.phases))
    st.phases.workflow = {
      status: "passed",
      attempts: 0,
      evaluationId: null,
      verdict: "SKIPPED",
      note: "workflow \u30D5\u30A7\u30FC\u30BA\u306E\u5C0E\u5165\u524D\u306E run"
    };
  if (st.version === 2 && st.phases && !("adjust" in st.phases))
    st.phases.adjust = st.mode === "sub" || st.phases.finalize?.status === "passed" ? {
      status: "passed",
      attempts: 0,
      evaluationId: null,
      verdict: "SKIPPED",
      note: "adjust \u30D5\u30A7\u30FC\u30BA\u306E\u5C0E\u5165\u524D\u306E run"
    } : {
      status: "pending",
      attempts: 0,
      evaluationId: null,
      verdict: null,
      note: null
    };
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
  if (!fs2.existsSync(dir)) return null;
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
  if (fs2.existsSync(p)) return { statePath: p, state: readState(p) };
  return legacyRun(root, slug);
}
function allRuns(root, broken = []) {
  const runsRoot = path2.join(root, ".codiel", "runs");
  if (!fs2.existsSync(runsRoot)) return [];
  const found = [];
  for (const d of fs2.readdirSync(runsRoot, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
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
      process.stderr.write(
        `codiel: \u58CA\u308C\u305F state \u306E run \u3092\u98DB\u3070\u3057\u307E\u3057\u305F: ${d.name}
`
      );
      if (direct) broken.push(d.name);
      continue;
    }
    if (r) found.push(r);
  }
  return found;
}
function findActiveRun(root) {
  let best = null;
  for (const r of allRuns(root)) {
    const st = r.state;
    if (r.legacy) continue;
    if (st.status !== "active" && st.status !== "awaiting_human") continue;
    if (!best || st.updatedAt > best.state.updatedAt)
      best = {
        dir: path2.dirname(r.statePath),
        statePath: r.statePath,
        state: st
      };
  }
  return best;
}
function stoppedAdjustRuns(root) {
  const broken = [];
  const runs = allRuns(root, broken).flatMap(
    (r) => !r.legacy && r.state.status === "stopped" && r.state.adjustBaseHead ? [{ runId: r.state.runId }] : []
  );
  return [...runs, ...broken.map((runId) => ({ runId }))];
}
var STOPPED_ADJUST_GUIDE = "\u81EA\u5206\u3067 codiel-state reopen \u3092\u547C\u3070\u305A\u306B\u3001\u4EBA\u3078\u4F1D\u3048\u3066\u304F\u3060\u3055\u3044\u3002\u89E3\u9664\u3059\u308B\u306B\u306F\u3001\u4EBA\u304C\u305D\u306E run \u306E intent \u306E\u30D1\u30B9\u3067 /codiel:run \u3092\u5B9F\u884C\u3057\u3066\u518D\u958B\u3057(\u623B\u308A\u5148\u306F\u4EBA\u304C\u6C7A\u3081\u308B)\u3001adjust-end \u3067 adjust \u3092\u7D42\u3048\u307E\u3059\u3002adjust \u306E\u9014\u4E2D\u3067 stop \u3059\u308B\u3068\u3001\u307E\u305F\u540C\u3058\u62D2\u5426\u306B\u623B\u308A\u307E\u3059\u3002\u305D\u306E run \u3092\u518D\u958B\u305B\u305A\u306B\u6368\u3066\u308B\u3068\u304D\u306F\u3001codiel-state reopen --slug <slug> --to <adjust \u4EE5\u5916\u306E\u30D5\u30A7\u30FC\u30BA> \u306E\u5F8C\u306B stop \u3067\u6B62\u3081\u307E\u3059(adjustBaseHead \u304C\u6D88\u3048\u308B)\u3002\u6B62\u3081\u305F adjust \u306E run \u304C2\u3064\u4EE5\u4E0A\u3042\u308B\u3068\u304D\u306F\u30011\u3064\u305A\u3064\u3053\u306E\u3069\u3061\u3089\u304B\u3067\u7247\u4ED8\u3051\u307E\u3059\u3002state.json \u3092\u8AAD\u3081\u306A\u3044 run \u3082\u3001\u6B62\u3081\u305F adjust \u306E run \u304B\u3092\u78BA\u304B\u3081\u3089\u308C\u306A\u3044\u306E\u3067\u6570\u3048\u307E\u3059\u3002\u305D\u306E run \u306E state \u3092\u4EBA\u304C\u76F4\u3059\u304B\u3001run \u306E\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u3092\u4EBA\u304C\u7247\u4ED8\u3051\u308B\u307E\u3067\u62D2\u307F\u307E\u3059";

// src/hooks/guard-github-mcp.ts
var MARKER = "<!-- codiel:generated -->";
var TARGET_TOOL_RE = /^mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*__(push_files|create_or_update_file|delete_file|issue_write|create_issue|update_issue|update_issue_body|add_issue_comment|update_issue_comment|create_pull_request|update_pull_request|update_pull_request_body|create_pull_request_review|pull_request_review_write|submit_pending_pull_request_review|add_comment_to_pending_review|add_pull_request_review_comment|add_reply_to_pull_request_comment)$/;
var PR_CREATE_TOOL_RE = /^mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*__create_pull_request$/;
var FILE_WRITE_TOOL_RE = /^mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*__(push_files|create_or_update_file|delete_file)$/;
try {
  const input = await readStdin();
  const fileWrite = FILE_WRITE_TOOL_RE.test(input.tool_name ?? "");
  if (PR_CREATE_TOOL_RE.test(input.tool_name ?? "") || fileWrite) {
    const cwd2 = input.cwd ?? process.cwd();
    const stopped = stoppedAdjustRuns(findMainRoot(cwd2));
    if (stopped.length > 0)
      emit(
        "deny",
        `adjust \u306E\u9014\u4E2D\u3067\u6B62\u3081\u305F run(${stopped.map((r) => r.runId).join(", ")})\u304C\u3042\u308B\u306E\u3067\u3001${fileWrite ? "\u30D6\u30E9\u30F3\u30C1\u3078\u306E\u66F8\u304D\u8FBC\u307F" : "PR \u306E\u4F5C\u6210"}\u306F\u62D2\u307F\u307E\u3059\u3002${STOPPED_ADJUST_GUIDE}`
      );
  }
  if (!TARGET_TOOL_RE.test(input.tool_name ?? "")) pass();
  const cwd = input.cwd ?? process.cwd();
  const run = findActiveRun(findMainRoot(cwd));
  if (!run) pass();
  if (fileWrite) {
    if (run.state.mode === "workflow" && run.state.phase === "workflow")
      emit(
        "deny",
        "workflow \u30D5\u30A7\u30FC\u30BA\u306E\u9593\u306F\u3001GitHub MCP \u3067\u30D6\u30E9\u30F3\u30C1\u3078\u66F8\u304D\u8FBC\u3081\u307E\u305B\u3093\u3002push \u306F git push \u3067\u884C\u3063\u3066\u304F\u3060\u3055\u3044"
      );
    const problem2 = pushPhaseProblem(run.state);
    if (problem2) emit("deny", problem2);
    pass();
  }
  const tool = (input.tool_name ?? "").replace(/^.*__/, "");
  const kind = tool === "create_pull_request" ? "pr" : tool === "create_issue" || tool === "issue_write" && input.tool_input?.method === "create" ? "issue" : null;
  const problem = kind && ghPostPhaseProblem(kind, run.state);
  if (problem) emit("deny", problem);
  if (kind === "pr")
    emit(
      "deny",
      "GitHub MCP \u306E PR \u306E\u4F5C\u6210\u306F\u30E9\u30D9\u30EB\u3092\u4ED8\u3051\u3089\u308C\u307E\u305B\u3093\u3002run \u4E2D\u306E PR \u306F `gh pr create --label codiel` \u3067\u4F5C\u6210\u3057\u3066\u304F\u3060\u3055\u3044"
    );
  const body = input.tool_input?.body;
  if (typeof body !== "string") pass();
  if (!body.includes(MARKER))
    emit(
      "deny",
      `GitHub MCP \u306E\u6295\u7A3F\u306B\u306F\u30DE\u30FC\u30AB\u30FC\u304C\u5FC5\u8981\u3067\u3059\u3002\u672C\u6587\u306B ${MARKER} \u3092\u542B\u3081\u3066\u6295\u7A3F\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`
    );
  pass();
} catch (e) {
  emit(
    "ask",
    `guard-github-mcp \u306E\u5185\u90E8\u30A8\u30E9\u30FC(\u30D5\u30A7\u30A4\u30EB\u30AF\u30ED\u30FC\u30BA\u30C9): ${e.message}`
  );
}
