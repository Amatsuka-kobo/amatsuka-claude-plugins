#!/usr/bin/env node

// src/codiel-state.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/hooks/lib.ts
import fs from "node:fs";
import path from "node:path";
async function readStdin() {
  let data = "";
  for await (const chunk of process.stdin)
    data += chunk;
  return JSON.parse(data);
}
var LINK_SEPARATOR = process.platform === "win32" ? /[\\/]+/ : /\/+/;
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

// src/hooks/stop-guard.ts
try {
  const input = await readStdin();
  if (!input.stop_hook_active) {
    const run = findActiveRun(findMainRoot(input.cwd ?? process.cwd()));
    if (run && run.state.status === "active" && (run.state.waits ?? []).length === 0) {
      const { runId, phase } = run.state;
      const header = `Codiel run ${runId} が未完了です(phase: ${phase})。`;
      let reason;
      const stopHint = `中止するなら codiel-state stop --slug ${runId} --reason <理由> で明示的に止めること。`;
      if (phase === null) {
        reason = `${header}` + stopHint + `capturing-intent の手順 5 の (6) を最後まで進めること。` + `git switch -c か git commit が失敗したときは、codiel-state stop --slug ${runId} --reason commit-failed で run を終端にしてから確かめること。`;
      } else if (run.state.phases[phase].status === "passed") {
        if (run.state.branch === null && run.state.phases.intent.status === "passed") {
          reason = `${header}` + stopHint + `intent-only の run(branch が null)なので、codiel-state close --slug ${runId} --reason intent-only で run を終えること。`;
        } else if (phase === "finalize") {
          reason = `${header}` + stopHint + `finalize は完了済みだが run が active のまま残っている。codiel-state finalize --slug ${runId} を実行し直して awaiting_outcome にしてから停止すること。`;
        } else if (phase === "triage") {
          reason = `${header}` + stopHint + (run.state.adjustEnabled === false ? `triage は完了済みです。この run は adjust を行わないので、orchestrating-runs の references/phase-finalize.md に従って finalize を進め、codiel-state finalize --slug ${runId} を実行してから停止すること(adjust-start は呼ばない)。` : `triage は完了済みです。codiel-state adjust-start --slug ${runId} で adjust に入り、人と会話してから停止すること(start-phase は使えない)。`);
        } else {
          const stage = STAGES.find((s) => s.includes(phase)) ?? [];
          const inProgressSibling = stage.find((p) => p !== phase && run.state.phases[p].status === "in_progress");
          reason = `${header}` + stopHint + `次に進めるフェーズを codiel-state start-phase <フェーズ> --slug ${runId} で開始してから` + `(スキップするフェーズなら先に codiel-state skip-phase <フェーズ> --slug ${runId} --reason "<理由>" で飛ばしてから)、` + `codiel-state mark-ask <フェーズ> --slug ${runId} で awaiting_human にしてから停止すること。` + `finalize へ進むときは start-phase を使わず、codiel-state mark-ask finalize --slug ${runId} で直接 awaiting_human にすること。` + (inProgressSibling ? `同じステージの ${inProgressSibling} が in_progress のまま残っているなら、次のフェーズへ進む前に codiel-state mark-ask ${inProgressSibling} --slug ${runId} で確認すること。` : "");
        }
      } else if (run.state.phases[phase].status === "pending") {
        reason = `${header}` + stopHint + (phase === "adjust" ? `phase の adjust は pending なので、codiel-state adjust-start --slug ${runId} で入ること(start-phase は使えない)。` : phase === "finalize" ? `phase の finalize は pending なので、codiel-state mark-ask finalize --slug ${runId} で確認してから進めること(start-phase は使わない)。` : `phase の ${phase} は pending なので、codiel-state start-phase ${phase} --slug ${runId} で開始してから進めること。`);
      } else {
        reason = `${header}` + stopHint + `人に確認して止まるときは codiel-state mark-ask ${phase} --slug ${runId} で awaiting_human にしてから停止すること。` + `委譲の完了を待つなら、codiel-state wait-add で待ちを記録してから停止すること。`;
      }
      process.stdout.write(`${JSON.stringify({ decision: "block", reason })}
`);
    }
  }
} catch (e) {
  process.stderr.write(`codiel stop-guard: ${e.message}
`);
}
process.exit(0);
