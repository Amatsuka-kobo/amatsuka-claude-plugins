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
function allRuns(root) {
  const runsRoot = path2.join(root, ".codiel", "runs");
  if (!fs2.existsSync(runsRoot)) return [];
  const found = [];
  for (const d of fs2.readdirSync(runsRoot, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    let r = null;
    let broken = false;
    try {
      r = readRun(root, d.name);
      broken = r !== null && (typeof r.state.phases !== "object" || !r.state.phases);
    } catch {
      broken = true;
    }
    if (broken) {
      process.stderr.write(
        `codiel: \u58CA\u308C\u305F state \u306E run \u3092\u98DB\u3070\u3057\u307E\u3057\u305F: ${d.name}
`
      );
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
  return allRuns(root).flatMap(
    (r) => !r.legacy && r.state.status === "stopped" && r.state.adjustBaseHead && r.state.branch ? [{ runId: r.state.runId, branch: r.state.branch }] : []
  );
}

// src/hooks/guard-github-mcp.ts
var MARKER = "<!-- codiel:generated -->";
var TARGET_TOOL_RE = /^mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*__(issue_write|create_issue|update_issue|update_issue_body|add_issue_comment|update_issue_comment|create_pull_request|update_pull_request|update_pull_request_body|create_pull_request_review|pull_request_review_write|submit_pending_pull_request_review|add_comment_to_pending_review|add_pull_request_review_comment|add_reply_to_pull_request_comment)$/;
var PR_CREATE_TOOL_RE = /^mcp__.*[Gg][Ii][Tt][Hh][Uu][Bb].*__create_pull_request$/;
try {
  const input = await readStdin();
  if (PR_CREATE_TOOL_RE.test(input.tool_name ?? "")) {
    const cwd2 = input.cwd ?? process.cwd();
    const stopped = stoppedAdjustRuns(findMainRoot(cwd2));
    if (stopped.length > 0)
      emit(
        "deny",
        `adjust \u306E\u9014\u4E2D\u3067\u6B62\u3081\u305F run(${stopped.map((r) => r.runId).join(", ")})\u304C\u3042\u308B\u306E\u3067\u3001PR \u306E\u4F5C\u6210\u306F\u62D2\u307F\u307E\u3059\u3002codiel-state reopen --slug <slug> --to <\u623B\u308A\u5148> \u3067\u518D\u958B\u3057\u3066\u304B\u3089\u884C\u3063\u3066\u304F\u3060\u3055\u3044\u3002triage \u306E\u5F8C\u306E adjust \u3067\u6B62\u3081\u305F run \u306F --to adjust \u3067 adjust \u306B\u623B\u308C\u3001\u30D5\u30A7\u30FC\u30BA\u306E\u9014\u4E2D\u3067\u5272\u308A\u8FBC\u3093\u3060 adjust \u3067\u6B62\u3081\u305F run \u306F\u3001adjust \u3067\u5909\u3048\u305F\u3082\u306E\u3092\u6700\u3082\u65E9\u304F\u4F5C\u3063\u305F\u30D5\u30A7\u30FC\u30BA\u3092 --to \u306B\u6E21\u3059(adjustBaseHead \u304C\u6D88\u3048\u308B)\u3002\u9032\u884C\u4E2D\u306E run \u304C\u3042\u308B\u3068 reopen \u306F\u5931\u6557\u3059\u308B\u306E\u3067\u3001\u5148\u306B\u305D\u306E run \u3092 stop \u3067\u6B62\u3081\u308B\u3002\u6B62\u3081\u305F adjust \u306E run \u304C2\u3064\u4EE5\u4E0A\u3042\u308B\u3068\u304D\u306F\u30011\u3064\u3092\u518D\u958B\u3057\u3066 adjust-end \u3092\u547C\u3093\u3060\u5F8C\u306B stop \u3067\u6B62\u3081(adjustBaseHead \u304C\u6D88\u3048\u308B)\u3001\u6B21\u306E run \u3092\u518D\u958B\u3059\u308B`
      );
  }
  if (!TARGET_TOOL_RE.test(input.tool_name ?? "")) pass();
  const cwd = input.cwd ?? process.cwd();
  const run = findActiveRun(findMainRoot(cwd));
  if (!run) pass();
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
