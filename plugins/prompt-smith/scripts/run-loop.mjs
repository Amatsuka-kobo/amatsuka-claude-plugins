#!/usr/bin/env node
/**
 * Portions of this bundle are a TypeScript port of the skill-creator
 * Claude Code plugin (Apache License, Version 2.0), Copyright Anthropic, PBC.
 * Modified by amatsuka-koubou. See plugins/prompt-smith/NOTICE for the list
 * of changes and plugins/prompt-smith/LICENSE for the license text.
 */

// src/run-loop.ts
import { spawn as spawn3 } from "node:child_process";
import { writeFileSync } from "node:fs";
import { mkdir as mkdir3, mkdtemp as mkdtemp2, readFile as readFile3, writeFile as writeFile4 } from "node:fs/promises";
import { tmpdir as tmpdir2 } from "node:os";
import { basename as basename3, extname as extname3, join as join4 } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs as parseArgs3 } from "node:util";

// src/generate-report.ts
function escapeHtml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function aggregateRuns(results) {
  return results.reduce(
    ([correct, total], result) => [
      correct + (result.should_trigger ? result.triggers : result.runs - result.triggers),
      total + result.runs
    ],
    [0, 0]
  );
}
function scoreClass(correct, total) {
  if (total > 0) {
    const ratio = correct / total;
    if (ratio >= 0.8) return "score-good";
    if (ratio >= 0.5) return "score-ok";
  }
  return "score-bad";
}
function queryHeaders(queries, test = false) {
  return queries.map((result) => {
    const polarity = result.should_trigger ? "positive-col" : "negative-col";
    const testClass = test ? "test-col " : "";
    return `                <th class="${testClass}${polarity}">${escapeHtml(result.query)}</th>
`;
  });
}
function resultCells(queries, results, test = false) {
  const byQuery = new Map(results.map((result) => [result.query, result]));
  return queries.map((query) => {
    const result = byQuery.get(query.query);
    const didPass = result?.pass ?? false;
    const triggers = result?.triggers ?? 0;
    const runs = result?.runs ?? 0;
    const icon = didPass ? "\u2713" : "\u2717";
    const passClass = didPass ? "pass" : "fail";
    const testClass = test ? " test-result" : "";
    return `                <td class="result${testClass} ${passClass}">${icon}<span class="rate">${triggers}/${runs}</span></td>
`;
  });
}
function reportRow(record2, trainQueries, testQueries, bestIteration) {
  const [trainCorrect, trainRuns] = aggregateRuns(record2.train_results);
  const testResults = record2.test_results ?? [];
  const [testCorrect, testRuns] = aggregateRuns(testResults);
  const rowClass = record2.iteration === bestIteration ? "best-row" : "";
  return [
    `            <tr class="${rowClass}">
`,
    `                <td>${record2.iteration}</td>
`,
    `                <td><span class="score ${scoreClass(trainCorrect, trainRuns)}">${trainCorrect}/${trainRuns}</span></td>
`,
    `                <td><span class="score ${scoreClass(testCorrect, testRuns)}">${testCorrect}/${testRuns}</span></td>
`,
    `                <td class="description">${escapeHtml(record2.description)}</td>
`,
    ...resultCells(trainQueries, record2.train_results),
    ...resultCells(testQueries, testResults, true),
    "            </tr>\n"
  ].join("");
}
function generateHtml(output, autoRefresh, skillName) {
  const history = output.history;
  const firstRecord = history[0];
  const trainQueries = firstRecord?.train_results ?? firstRecord?.results ?? [];
  const testQueries = firstRecord?.test_results ?? [];
  const bestIteration = history.length ? testQueries.length ? history.reduce(
    (best, record2) => (record2.test_passed ?? 0) > (best.test_passed ?? 0) ? record2 : best
  ).iteration : history.reduce(
    (best, record2) => record2.train_passed > best.train_passed ? record2 : best
  ).iteration : void 0;
  const titlePrefix = skillName ? `${escapeHtml(skillName)} \u2014 ` : "";
  const score2 = autoRefresh ? "in progress" : output.best_score;
  const scoreSet = output.best_test_score ? "test" : "train";
  const refreshTag = autoRefresh ? '    <meta http-equiv="refresh" content="5">\n' : "";
  return `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
${refreshTag}    <title>${titlePrefix}Skill Description Optimization</title>
    <style>
        body {
            font-family: ui-serif, Georgia, Cambria, "Times New Roman", serif;
            max-width: 100%;
            margin: 0 auto;
            padding: 20px;
            background: #faf9f5;
            color: #141413;
        }
        h1, th, .legend { font-family: ui-sans-serif, system-ui, sans-serif; color: #141413; }
        .explainer, .summary { background: white; padding: 15px; border-radius: 6px; margin-bottom: 20px; border: 1px solid #e8e6dc; }
        .explainer { color: #6b6a64; font-size: 0.875rem; line-height: 1.6; }
        .summary p { margin: 5px 0; }
        .best { color: #788c5d; font-weight: bold; }
        .table-container { overflow-x: auto; width: 100%; }
        table { border-collapse: collapse; background: white; border: 1px solid #e8e6dc; border-radius: 6px; font-size: 12px; min-width: 100%; }
        th, td { padding: 8px; text-align: left; border: 1px solid #e8e6dc; white-space: normal; overflow-wrap: break-word; }
        th { background: #141413; color: #faf9f5; font-weight: 500; }
        th.test-col { background: #6a9bcc; }
        th.query-col { min-width: 200px; }
        td.description { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; max-width: 400px; }
        td.result { text-align: center; font-size: 16px; min-width: 40px; }
        td.test-result { background: #f0f6fc; }
        .pass { color: #788c5d; }
        .fail { color: #c44; }
        .rate { font-size: 9px; color: #6b6a64; display: block; }
        tr:hover { background: #faf9f5; }
        .score { display: inline-block; padding: 2px 6px; border-radius: 4px; font-weight: bold; font-size: 11px; }
        .score-good { background: #eef2e8; color: #788c5d; }
        .score-ok { background: #fef3c7; color: #d97706; }
        .score-bad { background: #fceaea; color: #c44; }
        .best-row { background: #f5f8f2; }
        th.positive-col { border-bottom: 3px solid #788c5d; }
        th.negative-col { border-bottom: 3px solid #c44; }
        .legend { display: flex; gap: 20px; margin-bottom: 10px; font-size: 13px; align-items: center; }
        .legend-item { display: flex; align-items: center; gap: 6px; }
        .legend-swatch { width: 16px; height: 16px; border-radius: 3px; display: inline-block; }
        .swatch-positive { background: #141413; border-bottom: 3px solid #788c5d; }
        .swatch-negative { background: #141413; border-bottom: 3px solid #c44; }
        .swatch-test { background: #6a9bcc; }
        .swatch-train { background: #141413; }
    </style>
</head>
<body>
    <h1>${titlePrefix}Skill Description Optimization</h1>
    <div class="explainer">
        <strong>Optimizing your skill's description.</strong> This page updates automatically as Claude tests different versions of your skill's description. Each row is an iteration \u2014 a new description attempt. The columns show test queries: green checkmarks mean the skill triggered correctly (or correctly didn't trigger), red crosses mean it got it wrong. The "Train" score shows performance on queries used to improve the description; the "Test" score shows performance on held-out queries the optimizer hasn't seen. When it's done, Claude will apply the best-performing description to your skill.
    </div>
    <div class="summary">
        <p><strong>Original:</strong> ${escapeHtml(output.original_description)}</p>
        <p class="best"><strong>${autoRefresh ? "Current best" : "Best"}:</strong> ${escapeHtml(output.best_description)}</p>
        <p><strong>Best Score:</strong> ${score2}${autoRefresh ? "" : ` (${scoreSet})`}</p>
        <p><strong>Best Train Score:</strong> ${autoRefresh ? "in progress" : output.best_train_score}</p>
        ${output.best_test_score ? `<p><strong>Best Test Score:</strong> ${autoRefresh ? "in progress" : output.best_test_score}</p>` : ""}
        <p><strong>Iterations:</strong> ${output.iterations_run} | <strong>Train:</strong> ${output.train_size} | <strong>Test:</strong> ${output.test_size}</p>
    </div>
    <div class="legend">
        <span style="font-weight:600">Query columns:</span>
        <span class="legend-item"><span class="legend-swatch swatch-positive"></span> Should trigger</span>
        <span class="legend-item"><span class="legend-swatch swatch-negative"></span> Should NOT trigger</span>
        <span class="legend-item"><span class="legend-swatch swatch-train"></span> Train</span>
        <span class="legend-item"><span class="legend-swatch swatch-test"></span> Test</span>
    </div>
    <div class="table-container">
    <table>
        <thead>
            <tr>
                <th>Iter</th>
                <th>Train</th>
                <th>Test</th>
                <th class="query-col">Description</th>
${queryHeaders(trainQueries).join("")}${queryHeaders(testQueries, true).join("")}            </tr>
        </thead>
        <tbody>
${history.map((record2) => reportRow(record2, trainQueries, testQueries, bestIteration)).join("")}        </tbody>
    </table>
    </div>
</body>
</html>
`;
}

// src/improve-description.ts
import { mkdir as mkdir2, readFile as readFile2, writeFile as writeFile3 } from "node:fs/promises";
import { basename as basename2, extname as extname2, join as join3 } from "node:path";
import { parseArgs as parseArgs2 } from "node:util";

// src/lib/claude-cli.ts
import { spawn } from "node:child_process";

// src/lib/defaults.ts
var DEFAULT_MODEL = "sonnet";
var MULTIBYTE_RATIO_THRESHOLD = 1.5;
var MULTIBYTE_LENGTH_LIMITS = {
  target: 600,
  ceiling: 680
};
var SINGLEBYTE_LENGTH_LIMITS = {
  target: 450,
  ceiling: 500
};
function bytesPerChar(value) {
  const charCount = [...value].length;
  return charCount === 0 ? 1 : Buffer.byteLength(value, "utf8") / charCount;
}
function lengthLimitsFor(value) {
  return bytesPerChar(value) >= MULTIBYTE_RATIO_THRESHOLD ? MULTIBYTE_LENGTH_LIMITS : SINGLEBYTE_LENGTH_LIMITS;
}
function byteLength(value) {
  return Buffer.byteLength(value, "utf8");
}
var DEFAULTS = {
  runsPerQuery: 3,
  numWorkers: 10,
  timeout: 30,
  triggerThreshold: 0.5,
  holdout: 0.4,
  maxIterations: 5,
  improveTimeout: 300
};

// src/lib/stream-parse.ts
function readResultError(line) {
  let event;
  try {
    event = JSON.parse(line.trim());
  } catch {
    return null;
  }
  if (event.type !== "result" || event.is_error !== true) return null;
  return String(event.result ?? "");
}
function judge(triggerRate, shouldTrigger, threshold) {
  return shouldTrigger ? triggerRate >= threshold : triggerRate < threshold;
}
var TriggerDetector = class {
  constructor(prefix) {
    this.prefix = prefix;
  }
  prefix;
  pendingSkillTool = false;
  accumulated = "";
  /** 判定が確定したら true/false、確定していなければ null を返す。 */
  push(line) {
    const trimmed = line.trim();
    if (trimmed === "") return null;
    let event;
    try {
      event = JSON.parse(trimmed);
    } catch {
      return null;
    }
    if (event.type === "stream_event") {
      return this.pushStreamEvent(
        event.event ?? {}
      );
    }
    if (event.type === "assistant") {
      return this.pushAssistant(event);
    }
    if (event.type === "result") {
      return false;
    }
    return null;
  }
  pushStreamEvent(se) {
    const seType = se.type;
    if (seType === "content_block_start") {
      const block = se.content_block ?? {};
      if (block.type !== "tool_use") return null;
      if (block.name === "Skill") {
        this.pendingSkillTool = true;
        this.accumulated = "";
        return null;
      }
      return false;
    }
    if (seType === "content_block_delta" && this.pendingSkillTool) {
      const delta = se.delta ?? {};
      if (delta.type === "input_json_delta") {
        this.accumulated += String(delta.partial_json ?? "");
        if (this.accumulated.includes(this.prefix)) return true;
      }
      return null;
    }
    if (seType === "content_block_stop" || seType === "message_stop") {
      if (this.pendingSkillTool) return this.accumulated.includes(this.prefix);
      if (seType === "message_stop") return false;
      return null;
    }
    return null;
  }
  pushAssistant(event) {
    const message = event.message ?? {};
    const content = message.content ?? [];
    for (const item of content) {
      if (item.type !== "tool_use") continue;
      if (item.name !== "Skill") return false;
      const input = item.input ?? {};
      return String(input.skill ?? "").includes(this.prefix);
    }
    return null;
  }
};

// src/lib/harness.ts
var HARNESS_NAMES = ["claude", "codex", "grok", "antigravity"];
var OTHER_TIMEOUT = 120;
function parse(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const value = JSON.parse(trimmed);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
function record(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}
function readsSkill(value, skillPrefix) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  const at = text.indexOf(skillPrefix);
  return at !== -1 && text.indexOf("SKILL.md", at) !== -1;
}
function skillReadDetector(skillPrefix, read, done) {
  return {
    push(line) {
      const event = parse(line);
      if (!event) return null;
      const call = read(event);
      if (call !== void 0 && readsSkill(call, skillPrefix)) return true;
      return done(event) ? false : null;
    }
  };
}
var HARNESSES = {
  claude: {
    name: "claude",
    command: "claude",
    label: "claude -p",
    skillsDir: [".claude", "skills"],
    defaultModel: DEFAULT_MODEL,
    defaultTimeout: DEFAULTS.timeout,
    textPromptOnStdin: true,
    evalArgs: (query, model) => buildEvalArgs(query, model),
    textArgs: (_prompt, model) => buildTextArgs(model),
    detector: (skillPrefix) => new TriggerDetector(skillPrefix)
  },
  codex: {
    name: "codex",
    command: "codex",
    label: "codex exec",
    skillsDir: [".agents", "skills"],
    defaultModel: void 0,
    defaultTimeout: OTHER_TIMEOUT,
    textPromptOnStdin: false,
    evalArgs: (query, model) => [
      "exec",
      "--json",
      ...codexCommon(model),
      query
    ],
    textArgs: (prompt, model) => ["exec", ...codexCommon(model), prompt],
    detector: (skillPrefix) => skillReadDetector(
      skillPrefix,
      (event) => {
        const item = record(event.item);
        return item.type === "command_execution" ? item.command : void 0;
      },
      (event) => event.type === "turn.completed" || event.type === "error"
    )
  },
  grok: {
    name: "grok",
    command: "grok",
    label: "grok -p",
    skillsDir: [".agents", "skills"],
    defaultModel: void 0,
    defaultTimeout: OTHER_TIMEOUT,
    textPromptOnStdin: false,
    evalArgs: (query, model) => [
      "-p",
      query,
      "--output-format",
      "streaming-json",
      // 発火しない依頼でも作業を進めるので、ファイルの編集とコマンドの実行を止める。
      "--permission-mode",
      "plan",
      ...model ? ["--model", model] : []
    ],
    textArgs: (prompt, model) => [
      "-p",
      prompt,
      "--output-format",
      "plain",
      "--permission-mode",
      "plan",
      ...model ? ["--model", model] : []
    ],
    detector: (skillPrefix) => skillReadDetector(
      skillPrefix,
      (event) => event.type === "tool_call" && (event.toolName === "read_file" || event.toolName === "run_terminal_command") ? event.rawInput : void 0,
      (event) => event.type === "end"
    )
  },
  antigravity: {
    name: "antigravity",
    command: "agy",
    label: "agy -p",
    skillsDir: [".agents", "skills"],
    defaultModel: void 0,
    defaultTimeout: OTHER_TIMEOUT,
    textPromptOnStdin: false,
    evalArgs: (query, model) => [
      "-p",
      query,
      "--output-format",
      "stream-json",
      "--mode",
      "plan",
      ...model ? ["--model", model] : []
    ],
    textArgs: (prompt, model) => [
      "-p",
      prompt,
      "--output-format",
      "text",
      "--mode",
      "plan",
      ...model ? ["--model", model] : []
    ],
    detector: (skillPrefix) => skillReadDetector(
      skillPrefix,
      (event) => {
        const step = record(event.step_update);
        return event.event === "step_update" && step.step_type === "tool" ? record(step.tool_info).parameters : void 0;
      },
      (event) => event.event === "result"
    )
  }
};
function codexCommon(model) {
  return [
    "--ephemeral",
    "--ignore-user-config",
    "--skip-git-repo-check",
    "-s",
    "read-only",
    ...model ? ["-m", model] : []
  ];
}
var current = HARNESSES.claude;
function selectHarness(name) {
  if (name === void 0) return current;
  if (!HARNESS_NAMES.includes(name)) {
    throw new Error(`--harness must be one of: ${HARNESS_NAMES.join(", ")}`);
  }
  current = HARNESSES[name];
  return current;
}
function currentHarness() {
  return current;
}
var HARNESS_HELP = {
  flag: "--harness <name>",
  defaultValue: "claude",
  summary: `Harness to run: ${HARNESS_NAMES.join(", ")}. Other than claude, the user's own skills and settings are not isolated, the default model is the harness default, and the default timeout is ${OTHER_TIMEOUT}s.`
};

// src/lib/sandbox.ts
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
function makeCleanName(skillName) {
  return `${skillName}-skill-${randomBytes(4).toString("hex")}`;
}
function splitFrontmatter(original) {
  const lines = original.split("\n");
  if (lines[0]?.trim() !== "---") {
    throw new Error("SKILL.md missing frontmatter (no opening ---)");
  }
  let endIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) {
    throw new Error("SKILL.md missing frontmatter (no closing ---)");
  }
  return { frontmatter: lines.slice(1, endIdx), body: lines.slice(endIdx + 1) };
}
function joinFrontmatter(frontmatter, body) {
  return ["---", ...frontmatter, "---", ...body].join("\n");
}
function buildSandboxSkillMd(original, cleanName) {
  const { frontmatter, body } = splitFrontmatter(original);
  let sawInvocationKey = false;
  const rewritten = frontmatter.map((line) => {
    if (line.startsWith("name:")) return `name: ${cleanName}`;
    if (line.startsWith("disable-model-invocation:")) {
      sawInvocationKey = true;
      return "disable-model-invocation: false";
    }
    return line;
  });
  if (!sawInvocationKey) rewritten.push("disable-model-invocation: false");
  return joinFrontmatter(rewritten, body);
}
var BLOCK_SCALARS = /* @__PURE__ */ new Set([">", "|", ">-", "|-"]);
function replaceDescription(original, description) {
  const { frontmatter, body } = splitFrontmatter(original);
  const rewritten = [];
  let i = 0;
  let replaced = false;
  while (i < frontmatter.length) {
    const line = frontmatter[i];
    if (!line.startsWith("description:")) {
      rewritten.push(line);
      i++;
      continue;
    }
    const value = line.slice("description:".length).trim();
    i++;
    if (BLOCK_SCALARS.has(value)) {
      while (i < frontmatter.length) {
        const next = frontmatter[i];
        if (next.trim() === "") {
          i++;
          continue;
        }
        if (next.startsWith("  ") || next.startsWith("	")) {
          i++;
          continue;
        }
        break;
      }
    }
    rewritten.push(`description: ${JSON.stringify(description)}`);
    replaced = true;
  }
  if (!replaced) rewritten.push(`description: ${JSON.stringify(description)}`);
  return joinFrontmatter(rewritten, body);
}
var ancestorClaudeChecks = /* @__PURE__ */ new Map();
async function findAncestorClaude(dir) {
  let current2 = await realpath(dirname(dir));
  while (true) {
    const candidate = join(current2, ".claude");
    try {
      await realpath(candidate);
      return candidate;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const parent = await realpath(dirname(current2));
    if (parent === current2) return void 0;
    current2 = parent;
  }
}
async function assertIsolatedWorkspace(dir) {
  const tmpdirKey = await realpath(tmpdir());
  let check = ancestorClaudeChecks.get(tmpdirKey);
  if (!check) {
    check = (async () => {
      const claudeDir = await findAncestorClaude(dir);
      if (claudeDir) {
        throw new Error(
          `\u4E00\u6642\u30C7\u30A3\u30EC\u30AF\u30C8\u30EA\u306E\u7956\u5148\u306B ${claudeDir} \u304C\u898B\u3064\u304B\u308A\u307E\u3057\u305F\u3002TMPDIR \u3092 .claude \u3092\u6301\u305F\u306A\u3044\u5834\u6240\u3078\u5909\u3048\u308B\u5FC5\u8981\u304C\u3042\u308A\u307E\u3059\u3002`
        );
      }
    })();
    ancestorClaudeChecks.set(tmpdirKey, check);
  }
  await check;
}
async function createIsolatedWorkspace() {
  const dir = await mkdtemp(join(tmpdir(), "prompt-smith-cwd-"));
  try {
    await assertIsolatedWorkspace(dir);
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  return {
    dir,
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
async function createSandbox(skillMd, cleanName) {
  const sandbox = await createIsolatedWorkspace();
  const skillDir = join(sandbox.dir, ...currentHarness().skillsDir, cleanName);
  await mkdir(skillDir, { recursive: true });
  await writeFile(join(skillDir, "SKILL.md"), skillMd, "utf8");
  return sandbox;
}

// src/lib/claude-cli.ts
var AUTH_VARS = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
var ISOLATION_ARGS = [
  "--setting-sources",
  "project",
  "--strict-mcp-config",
  "--settings",
  '{"disableAllHooks":true}',
  "--no-session-persistence"
];
function buildEnv(env = process.env) {
  const copy = {};
  for (const [key, value] of Object.entries(env)) {
    if (key === "CLAUDECODE") continue;
    copy[key] = value;
  }
  return copy;
}
function buildSpawnOptions(cwd, env = process.env) {
  return { cwd, env: buildEnv(env) };
}
function buildEvalArgs(query, model) {
  const args = [
    "-p",
    query,
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages"
  ];
  if (model) args.push("--model", model);
  args.push(...ISOLATION_ARGS);
  return args;
}
function buildTextArgs(model) {
  const args = ["-p", "--output-format", "text"];
  if (model) args.push("--model", model);
  args.push(...ISOLATION_ARGS);
  return args;
}
function killThenSettle(child, settle) {
  if (child.exitCode === null && child.signalCode === null) {
    child.once("close", settle);
    child.kill("SIGKILL");
    return;
  }
  settle();
}
function describeEnvironment(model, env = process.env) {
  const harness = currentHarness();
  if (harness.name !== "claude") {
    return {
      base_url: "(harness default)",
      auth_source: `(${harness.command} login)`,
      model: model ?? null,
      harness: harness.name
    };
  }
  const authSource = AUTH_VARS.find((name) => env[name]) ?? "(claude.ai login)";
  return {
    base_url: env.ANTHROPIC_BASE_URL ?? "(default)",
    auth_source: authSource,
    model: model ?? null
  };
}
async function callClaudeText(prompt, model, timeoutSeconds = 300, deps) {
  const spawnClaude = deps?.spawn ?? spawn;
  const createWorkspace = deps?.createWorkspace ?? createIsolatedWorkspace;
  const workspace = await createWorkspace();
  const harness = currentHarness();
  try {
    return await new Promise((resolve, reject) => {
      const child = spawnClaude(
        harness.command,
        harness.textArgs(prompt, model),
        buildSpawnOptions(workspace.dir)
      );
      let stdout = "";
      let stderr = "";
      let state = "running";
      const timeoutError = new Error(
        `${harness.label} timed out after ${timeoutSeconds}s`
      );
      const timer = setTimeout(() => {
        if (state !== "running") return;
        state = "timeout";
        killThenSettle(child, () => {
          if (state !== "timeout") return;
          state = "settled";
          reject(timeoutError);
        });
      }, timeoutSeconds * 1e3);
      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
      });
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.on("error", (error) => {
        if (state === "settled") return;
        state = "settled";
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (state !== "running") return;
        state = "settled";
        if (code !== 0) {
          reject(
            new Error(`${harness.label} exited ${code}
stderr: ${stderr}`)
          );
          return;
        }
        resolve(stdout);
      });
      if (harness.textPromptOnStdin) child.stdin.write(prompt);
      child.stdin.end();
    });
  } finally {
    await workspace.cleanup();
  }
}

// src/lib/cli-help.ts
function renderHelp(spec) {
  const lines = [
    `Usage: ${spec.command} [options]`,
    "",
    spec.summary,
    "",
    "Options:"
  ];
  for (const option of spec.options) {
    const value = option.value ? ` ${option.value}` : "";
    const required = option.required ? " (required)" : "";
    const defaultValue = option.defaultValue ? ` (default: ${option.defaultValue})` : "";
    lines.push(`  ${option.flag}${value}${required}${defaultValue}`);
    lines.push(`    ${option.summary}`);
  }
  return `${lines.join("\n")}
`;
}

// src/lib/parse-skill-md.ts
function stripChar(value, ch) {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === ch) start++;
  while (end > start && value[end - 1] === ch) end--;
  return value.slice(start, end);
}
function unquote(value) {
  return stripChar(stripChar(value, '"'), "'");
}
var BLOCK_SCALARS2 = /* @__PURE__ */ new Set([">", "|", ">-", "|-"]);
function parseSkillMd(content) {
  const lines = content.split("\n");
  if (lines[0]?.trim() !== "---") {
    throw new Error("SKILL.md missing frontmatter (no opening ---)");
  }
  let endIdx = -1;
  for (let i2 = 1; i2 < lines.length; i2++) {
    if (lines[i2].trim() === "---") {
      endIdx = i2;
      break;
    }
  }
  if (endIdx === -1) {
    throw new Error("SKILL.md missing frontmatter (no closing ---)");
  }
  const frontmatter = lines.slice(1, endIdx);
  let name = "";
  let description = "";
  let i = 0;
  while (i < frontmatter.length) {
    const line = frontmatter[i];
    if (line.startsWith("name:")) {
      name = unquote(line.slice("name:".length).trim());
    } else if (line.startsWith("description:")) {
      const value = line.slice("description:".length).trim();
      if (BLOCK_SCALARS2.has(value)) {
        const continuation = [];
        i++;
        while (i < frontmatter.length && (frontmatter[i].trim() === "" || frontmatter[i].startsWith("  ") || frontmatter[i].startsWith("	"))) {
          const trimmed = frontmatter[i].trim();
          if (trimmed) continuation.push(trimmed);
          i++;
        }
        description = continuation.join(" ");
        continue;
      }
      description = unquote(value);
    }
    i++;
  }
  return { name, description, content };
}

// src/run-trigger-eval.ts
import { spawn as spawn2 } from "node:child_process";
import { readFile, writeFile as writeFile2 } from "node:fs/promises";
import { basename, extname, join as join2 } from "node:path";
import { parseArgs } from "node:util";

// src/lib/pool.ts
async function pool(items, workers, fn) {
  const results = new Array(items.length);
  let next = 0;
  const limit = Math.max(1, Math.min(workers, items.length));
  const worker = async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

// src/run-trigger-eval.ts
async function runSingleQuery(options) {
  const cleanName = makeCleanName(options.skillName);
  const measured = buildSandboxSkillMd(
    replaceDescription(options.skillContent, options.description),
    cleanName
  );
  const createQuerySandbox = options.createSandbox ?? createSandbox;
  const spawnClaude = options.spawn ?? spawn2;
  const sandbox = await createQuerySandbox(measured, cleanName);
  const harness = currentHarness();
  try {
    const child = spawnClaude(
      harness.command,
      harness.evalArgs(options.query, options.model),
      {
        ...buildSpawnOptions(sandbox.dir),
        stdio: ["ignore", "pipe", "ignore"]
      }
    );
    return await new Promise((resolve) => {
      const detector = harness.detector(`${options.skillName}-skill-`);
      let buffer = "";
      let settled = false;
      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        killThenSettle(child, () => resolve(outcome));
      };
      const timer = setTimeout(
        () => finish({ status: "not_triggered" }),
        options.timeout * 1e3
      );
      child.stdout.on("data", (chunk) => {
        if (settled) return;
        buffer += String(chunk);
        let newline = buffer.indexOf("\n");
        while (newline !== -1) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          const message = readResultError(line);
          if (message !== null) {
            finish({ status: "error", message });
            return;
          }
          const verdict = detector.push(line);
          if (verdict !== null) {
            finish({ status: verdict ? "triggered" : "not_triggered" });
            return;
          }
          newline = buffer.indexOf("\n");
        }
      });
      child.on("error", (error) => {
        finish({ status: "error", message: error.message });
      });
      child.on("close", (code) => {
        if (code !== 0 && code !== null) {
          finish({
            status: "error",
            message: `${harness.label} exited ${code}`
          });
          return;
        }
        finish({ status: "not_triggered" });
      });
    });
  } finally {
    await sandbox.cleanup();
  }
}
function aggregateOutcomes(evalSet, jobs, outcomes, triggerThreshold) {
  const outcomesByQuery = /* @__PURE__ */ new Map();
  jobs.forEach((item, index) => {
    const list = outcomesByQuery.get(item.query) ?? [];
    list.push(outcomes[index]);
    outcomesByQuery.set(item.query, list);
  });
  let errors = 0;
  const results = evalSet.map((item) => {
    const outcomesForQuery = outcomesByQuery.get(item.query) ?? [];
    const queryErrors = outcomesForQuery.filter(
      (outcome) => outcome.status === "error"
    ).length;
    const triggers = outcomesForQuery.filter(
      (outcome) => outcome.status === "triggered"
    ).length;
    const runs = outcomesForQuery.length - queryErrors;
    const triggerRate = runs === 0 ? 0 : triggers / runs;
    errors += queryErrors;
    return {
      query: item.query,
      should_trigger: item.should_trigger,
      trigger_rate: triggerRate,
      triggers,
      runs,
      errors: queryErrors,
      pass: judge(triggerRate, item.should_trigger, triggerThreshold)
    };
  });
  return { results, errors };
}
var MeasurementFailedError = class extends Error {
  name = "MeasurementFailedError";
};
function assertMeasurable(results) {
  const failed = results.find((result) => result.runs === 0);
  if (!failed) return;
  throw new MeasurementFailedError(
    `Measurement failed for query: ${failed.query}. All runs ended in errors. If authentication depends on apiKeyHelper, awsAuthRefresh, or settings env, switch to authentication through environment variables (\u74B0\u5883\u5909\u6570).`
  );
}
async function runEval(options, deps) {
  const { model = currentHarness().defaultModel } = options;
  const jobs = options.evalSet.flatMap(
    (item) => Array.from({ length: options.runsPerQuery }, () => item)
  );
  const runQuery = deps?.runSingleQuery ?? runSingleQuery;
  const outcomes = await pool(jobs, options.numWorkers, async (item) => {
    try {
      return await runQuery({
        query: item.query,
        skillName: options.skillName,
        skillContent: options.skillContent,
        description: options.description,
        timeout: options.timeout,
        model
      });
    } catch (error) {
      return {
        status: "error",
        message: error instanceof Error ? error.message : String(error)
      };
    }
  });
  const aggregated = aggregateOutcomes(
    options.evalSet,
    jobs,
    outcomes,
    options.triggerThreshold
  );
  if (aggregated.errors > 0) {
    process.stderr.write(
      `Warning: ${aggregated.errors} query run(s) failed and were excluded from trigger rates.
`
    );
    const errorMessages = [
      ...new Set(
        outcomes.flatMap(
          (outcome) => outcome.status === "error" ? [outcome.message] : []
        )
      )
    ];
    const displayedMessages = errorMessages.slice(0, 5);
    for (const message of displayedMessages) {
      process.stderr.write(`  Cause: ${message}
`);
    }
    if (errorMessages.length > displayedMessages.length) {
      process.stderr.write(
        `  ... ${errorMessages.length - displayedMessages.length} additional error cause(s) omitted.
`
      );
    }
  }
  if (options.verbose) {
    for (const result of aggregated.results) {
      process.stderr.write(
        `  [${result.pass ? "PASS" : "FAIL"}] rate=${result.triggers}/${result.runs} expected=${result.should_trigger}: ${result.query.slice(0, 60)}
`
      );
    }
  }
  assertMeasurable(aggregated.results);
  const passed = aggregated.results.filter((result) => result.pass).length;
  return {
    skill_name: options.skillName,
    description: options.description,
    environment: describeEnvironment(model),
    results: aggregated.results,
    summary: {
      total: aggregated.results.length,
      passed,
      failed: aggregated.results.length - passed
    },
    errors: aggregated.errors
  };
}
function parseNumericOption(name, value, defaultValue, integer = false) {
  if (value === void 0) return defaultValue;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || integer && !Number.isInteger(parsed)) {
    throw new Error(`--${name} must be ${integer ? "an integer" : "a number"}`);
  }
  return parsed;
}
function parseEvalSet(content) {
  const value = JSON.parse(content);
  if (!Array.isArray(value))
    throw new Error("--eval-set must contain a JSON array");
  const evalSet = value.map((item, index) => {
    if (typeof item !== "object" || item === null || typeof item.query !== "string" || typeof item.should_trigger !== "boolean") {
      throw new Error(`invalid eval item at index ${index}`);
    }
    return item;
  });
  const seen = /* @__PURE__ */ new Set();
  for (const item of evalSet) {
    if (seen.has(item.query))
      throw new Error(`duplicate query in eval set: ${item.query}`);
    seen.add(item.query);
  }
  return evalSet;
}
var helpSpec = {
  command: "run-trigger-eval.mjs",
  summary: "Evaluate whether a skill triggers for an evaluation set.",
  options: [
    {
      flag: "--skill-path",
      value: "<path>",
      required: true,
      summary: "Path to the skill directory."
    },
    {
      flag: "--eval-set",
      value: "<path>",
      required: true,
      summary: "Path to the evaluation set JSON file."
    },
    {
      flag: "--description",
      value: "<text>",
      summary: "Description to evaluate instead of the one in SKILL.md."
    },
    {
      flag: "--out",
      value: "<path>",
      summary: "Write the JSON result to a file instead of stdout."
    },
    {
      flag: "--runs-per-query",
      value: "<count>",
      defaultValue: String(DEFAULTS.runsPerQuery),
      summary: "Number of runs for each evaluation query."
    },
    {
      flag: "--num-workers",
      value: "<count>",
      defaultValue: String(DEFAULTS.numWorkers),
      summary: "Maximum number of concurrent workers."
    },
    {
      flag: "--timeout",
      value: "<seconds>",
      defaultValue: String(DEFAULTS.timeout),
      summary: "Timeout for each query run in seconds."
    },
    {
      flag: "--trigger-threshold",
      value: "<rate>",
      defaultValue: String(DEFAULTS.triggerThreshold),
      summary: "Minimum trigger rate required for a positive evaluation."
    },
    {
      flag: "--model",
      value: "<name>",
      defaultValue: DEFAULT_MODEL,
      summary: "Model passed to claude."
    },
    HARNESS_HELP,
    { flag: "--verbose", summary: "Print additional progress details." },
    { flag: "--help", summary: "Show this help message." }
  ]
};
async function main() {
  const { values } = parseArgs({
    options: {
      "skill-path": { type: "string" },
      "eval-set": { type: "string" },
      description: { type: "string" },
      out: { type: "string" },
      "runs-per-query": { type: "string" },
      "num-workers": { type: "string" },
      timeout: { type: "string" },
      "trigger-threshold": { type: "string" },
      model: { type: "string" },
      harness: { type: "string" },
      verbose: { type: "boolean", default: false },
      help: { type: "boolean", default: false }
    },
    strict: true,
    allowPositionals: false
  });
  if (values.help) {
    process.stdout.write(renderHelp(helpSpec));
    return;
  }
  const harness = selectHarness(values.harness);
  if (!values["skill-path"]) throw new Error("--skill-path is required");
  if (!values["eval-set"]) throw new Error("--eval-set is required");
  const originalContent = await readFile(
    join2(values["skill-path"], "SKILL.md"),
    "utf8"
  );
  const parsed = parseSkillMd(originalContent);
  const description = values.description ?? parsed.description;
  const skillContent = values.description ? replaceDescription(parsed.content, description) : parsed.content;
  const evalSet = parseEvalSet(await readFile(values["eval-set"], "utf8"));
  const result = await runEval({
    evalSet,
    skillName: parsed.name,
    skillContent,
    description,
    runsPerQuery: parseNumericOption(
      "runs-per-query",
      values["runs-per-query"],
      DEFAULTS.runsPerQuery,
      true
    ),
    numWorkers: parseNumericOption(
      "num-workers",
      values["num-workers"],
      DEFAULTS.numWorkers,
      true
    ),
    timeout: parseNumericOption(
      "timeout",
      values.timeout,
      harness.defaultTimeout
    ),
    triggerThreshold: parseNumericOption(
      "trigger-threshold",
      values["trigger-threshold"],
      DEFAULTS.triggerThreshold
    ),
    model: values.model,
    verbose: values.verbose
  });
  const json = `${JSON.stringify(result, null, 2)}
`;
  if (values.out) {
    await writeFile2(values.out, json, "utf8");
  } else {
    process.stdout.write(json);
  }
}
function isDirectRun(expected) {
  const entry = process.argv[1];
  if (!entry) return false;
  return basename(entry, extname(entry)) === expected;
}
if (isDirectRun("run-trigger-eval")) {
  main().catch((error) => {
    process.stderr.write(`${error.message}
`);
    process.exitCode = 1;
  });
}

// src/improve-description.ts
var MissingDescriptionTagError = class extends Error {
  constructor() {
    super("Neither of the two responses included <new_description> tags.");
    this.name = "MissingDescriptionTagError";
  }
};
function buildImprovePrompt(input) {
  const {
    skillName,
    skillContent,
    currentDescription,
    budget,
    evalResults,
    history,
    testResults
  } = input;
  const failedTriggers = evalResults.results.filter(
    (result) => result.should_trigger && !result.pass
  );
  const falseTriggers = evalResults.results.filter(
    (result) => !result.should_trigger && !result.pass
  );
  const trainScore = `${evalResults.summary.passed}/${evalResults.summary.total}`;
  const scoresSummary = testResults ? `Train: ${trainScore}, Test: ${testResults.summary.passed}/${testResults.summary.total}` : `Train: ${trainScore}`;
  const { target } = lengthLimitsFor(currentDescription);
  let prompt = `You are optimizing a skill description for a Claude Code skill called "${skillName}". A "skill" is sort of like a prompt, but with progressive disclosure -- there's a title and description that Claude sees when deciding whether to use the skill, and then if it does use the skill, it reads the .md file which has lots more details and potentially links to other resources in the skill folder like helper files and scripts and additional documentation or examples.

The description appears in Claude's "available_skills" list. When a user sends a query, Claude decides whether to invoke the skill based solely on the title and on this description. Your goal is to write a description that triggers for relevant queries, and doesn't trigger for irrelevant ones.

Here's the current description:
<current_description>
"${currentDescription}"
</current_description>

Current scores (${scoresSummary}):
<scores_summary>
`;
  if (failedTriggers.length > 0) {
    prompt += "FAILED TO TRIGGER (should have triggered but didn't):\n";
    for (const result of failedTriggers) {
      prompt += `  - "${result.query}" (triggered ${result.triggers}/${result.runs} times)
`;
    }
    prompt += "\n";
  }
  if (falseTriggers.length > 0) {
    prompt += "FALSE TRIGGERS (triggered but shouldn't have):\n";
    for (const result of falseTriggers) {
      prompt += `  - "${result.query}" (triggered ${result.triggers}/${result.runs} times)
`;
    }
    prompt += "\n";
  }
  if (history.length > 0) {
    prompt += "PREVIOUS ATTEMPTS (do NOT repeat these \u2014 try something structurally different):\n\n";
    for (const attempt of history) {
      const trainScore2 = `${attempt.train_passed ?? attempt.passed ?? 0}/${attempt.train_total ?? attempt.total ?? 0}`;
      const testScore = attempt.test_passed !== null && attempt.test_passed !== void 0 ? `${attempt.test_passed}/${attempt.test_total ?? "?"}` : null;
      const scoreString = `train=${trainScore2}${testScore ? `, test=${testScore}` : ""}`;
      prompt += `<attempt ${scoreString}>
`;
      prompt += `Description: "${attempt.description}"
`;
      if (Object.hasOwn(attempt, "results")) {
        prompt += "Train results:\n";
        for (const result of attempt.results ?? []) {
          const status = result.pass ? "PASS" : "FAIL";
          prompt += `  [${status}] "${result.query.slice(0, 80)}" (triggered ${result.triggers}/${result.runs})
`;
        }
      }
      if (attempt.note) prompt += `Note: ${attempt.note}
`;
      prompt += "</attempt>\n\n";
    }
  }
  prompt += `</scores_summary>

Skill content (for context on what the skill does):
<skill_content>
${skillContent}
</skill_content>

Based on the failures, write a new and improved description that is more likely to trigger correctly. When I say "based on the failures", it's a bit of a tricky line to walk because we don't want to overfit to the specific cases you're seeing. So what I DON'T want you to do is produce an ever-expanding list of specific queries that this skill should or shouldn't trigger for. Instead, try to generalize from the failures to broader categories of user intent and situations where this skill would be useful or not useful. The reason for this is twofold:

1. Avoid overfitting
2. The list might get loooong and it's injected into ALL queries and there might be a lot of skills, so we don't want to blow too much space on any given description.

The current description is ${byteLength(currentDescription)} UTF-8 bytes. The new description must not exceed ${budget} UTF-8 bytes; target ${target} UTF-8 bytes. For English, bytes and characters are nearly the same; for Japanese, one character is about 3 bytes. When covering failures, rewrite, merge, or remove existing sections rather than adding sections. Shorter descriptions trigger more reliably. In our measurements, when a description grew while covering the same ground, it stopped triggering on queries that name a specific file, and the shorter version triggered on all of them; changes to sentence form, to decision rules, and to example topics made no measurable difference. Treat ${budget} as a ceiling to stay well below, not a target to fill, and spend the bytes on what the skill is used for rather than on rules, restatements, or examples.

Here are some tips that we've found to work well in writing these descriptions:
- The skill should be phrased in the imperative -- "Use this skill for" rather than "this skill does"
- The skill description should focus on the user's intent, what they are trying to achieve, vs. the implementation details of how the skill works.
- The description competes with other skills for Claude's attention \u2014 make it distinctive and immediately recognizable.
- If you're getting lots of failures after repeated attempts, change things up. Try different sentence structures or wordings.

I'd encourage you to be creative and mix up the style in different iterations since you'll have multiple opportunities to try different approaches and we'll just grab the highest-scoring one at the end.${" "}

Please respond with only the new description text in <new_description> tags, nothing else.`;
  return prompt;
}
function stripQuotes(value) {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '"') start++;
  while (end > start && value[end - 1] === '"') end--;
  return value.slice(start, end);
}
function extractDescription(text) {
  const match = /<new_description>([\s\S]*?)<\/new_description>/.exec(text);
  return match ? stripQuotes(match[1].trim()) : null;
}
function buildShortenPrompt(prompt, description, budget) {
  return `${prompt}

---

A previous attempt produced this description, which at ${byteLength(description)} UTF-8 bytes is over the ${budget}-byte budget:

"${description}"

Rewrite it to fit within ${budget} UTF-8 bytes while keeping the most important trigger words and intent coverage. Try removing or merging content before compressing the wording. Respond with only the new description in <new_description> tags.`;
}
function buildTagRetryPrompt(prompt) {
  return `${prompt}

---

The previous response did not include <new_description> tags. Return only the new description enclosed in <new_description> tags.`;
}
async function requestDescriptionWithRequiredTag(prompt, model, timeoutSeconds, callClaude) {
  const response = await callClaude(prompt, model, timeoutSeconds);
  const description = extractDescription(response);
  if (description !== null) return { response, description };
  const retryPrompt = buildTagRetryPrompt(prompt);
  const retryResponse = await callClaude(retryPrompt, model, timeoutSeconds);
  return {
    response,
    description: extractDescription(retryResponse),
    retryPrompt,
    retryResponse
  };
}
function addRetryTranscript(transcript, prefix, attempt) {
  transcript[`${prefix}retry_attempted`] = attempt.retryPrompt !== void 0;
  if (attempt.retryPrompt !== void 0) {
    transcript[`${prefix}retry_prompt`] = attempt.retryPrompt;
    transcript[`${prefix}retry_response`] = attempt.retryResponse;
  }
}
function addFailureTranscript(transcript, stage, error) {
  transcript.failure_stage = stage;
  try {
    transcript.failure_message = error instanceof Error ? error.message : String(error);
  } catch {
    transcript.failure_message = "Unknown non-Error thrown value";
  }
}
async function writeTranscriptBeforeThrow(logDir, iteration, transcript) {
  try {
    await writeTranscript(logDir, iteration, transcript);
  } catch {
  }
}
async function writeTranscript(logDir, iteration, transcript) {
  if (!logDir) return;
  await mkdir2(logDir, { recursive: true });
  await writeFile3(
    join3(logDir, `improve_iter_${iteration ?? "unknown"}.json`),
    JSON.stringify(transcript, null, 2),
    "utf8"
  );
}
async function improveDescription(options) {
  const {
    callClaude = callClaudeText,
    model = currentHarness().defaultModel,
    timeoutSeconds,
    logDir,
    iteration,
    ...input
  } = options;
  const prompt = buildImprovePrompt(input);
  const transcript = { iteration, prompt };
  let initial;
  try {
    initial = await requestDescriptionWithRequiredTag(
      prompt,
      model,
      timeoutSeconds,
      callClaude
    );
  } catch (error) {
    addFailureTranscript(transcript, "initial_request", error);
    await writeTranscriptBeforeThrow(logDir, iteration, transcript);
    throw error;
  }
  let description = initial.description;
  transcript.response = initial.response;
  transcript.parsed_description = description;
  transcript.byte_count = description !== null ? byteLength(description) : null;
  transcript.over_limit = description !== null && byteLength(description) > input.budget;
  addRetryTranscript(transcript, "", initial);
  if (description === null) {
    await writeTranscriptBeforeThrow(logDir, iteration, transcript);
    throw new MissingDescriptionTagError();
  }
  if (byteLength(description) > input.budget) {
    const shortenPrompt = buildShortenPrompt(prompt, description, input.budget);
    transcript.rewrite_prompt = shortenPrompt;
    let shortenedAttempt;
    try {
      shortenedAttempt = await requestDescriptionWithRequiredTag(
        shortenPrompt,
        model,
        timeoutSeconds,
        callClaude
      );
    } catch (error) {
      addFailureTranscript(transcript, "rewrite_request", error);
      await writeTranscriptBeforeThrow(logDir, iteration, transcript);
      throw error;
    }
    const shortened = shortenedAttempt.description;
    transcript.rewrite_response = shortenedAttempt.response;
    transcript.rewrite_description = shortened;
    transcript.rewrite_byte_count = shortened !== null ? byteLength(shortened) : null;
    addRetryTranscript(transcript, "rewrite_", shortenedAttempt);
    if (shortened === null) {
      await writeTranscriptBeforeThrow(logDir, iteration, transcript);
      throw new MissingDescriptionTagError();
    }
    description = shortened;
  }
  transcript.final_description = description;
  await writeTranscript(logDir, iteration, transcript);
  return description;
}
var helpSpec2 = {
  command: "improve-description.mjs",
  summary: "Generate an improved skill description from evaluation results.",
  options: [
    {
      flag: "--eval-results",
      value: "<path>",
      required: true,
      summary: "Path to the evaluation results JSON file."
    },
    {
      flag: "--skill-path",
      value: "<path>",
      required: true,
      summary: "Path to the skill directory."
    },
    {
      flag: "--history",
      value: "<path>",
      summary: "Path to prior improvement attempts in JSON format."
    },
    {
      flag: "--model",
      value: "<name>",
      defaultValue: DEFAULT_MODEL,
      summary: "Model passed to claude."
    },
    { flag: "--verbose", summary: "Print additional progress details." },
    {
      flag: "--log-dir",
      value: "<path>",
      summary: "Directory where improvement transcripts are written."
    },
    {
      flag: "--iteration",
      value: "<number>",
      summary: "Iteration number recorded in the transcript."
    },
    {
      flag: "--timeout",
      value: "<seconds>",
      defaultValue: String(DEFAULTS.improveTimeout),
      summary: "Timeout for the improvement request in seconds."
    },
    HARNESS_HELP,
    { flag: "--help", summary: "Show this help message." }
  ]
};
async function main2() {
  const { values } = parseArgs2({
    options: {
      "eval-results": { type: "string" },
      "skill-path": { type: "string" },
      history: { type: "string" },
      model: { type: "string" },
      harness: { type: "string" },
      verbose: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
      "log-dir": { type: "string" },
      iteration: { type: "string" },
      timeout: { type: "string" }
    },
    strict: true,
    allowPositionals: false
  });
  if (values.help) {
    process.stdout.write(renderHelp(helpSpec2));
    return;
  }
  selectHarness(values.harness);
  if (!values["eval-results"]) throw new Error("--eval-results is required");
  if (!values["skill-path"]) throw new Error("--skill-path is required");
  const skillPath = values["skill-path"];
  let skillContent;
  try {
    skillContent = await readFile2(join3(skillPath, "SKILL.md"), "utf8");
  } catch {
    throw new Error(`No SKILL.md found at ${skillPath}`);
  }
  const evalResults = JSON.parse(
    await readFile2(values["eval-results"], "utf8")
  );
  const history = values.history ? JSON.parse(await readFile2(values.history, "utf8")) : [];
  const parsed = parseSkillMd(skillContent);
  if (values.verbose) {
    process.stderr.write(`Current: ${evalResults.description}
`);
    process.stderr.write(
      `Score: ${evalResults.summary.passed}/${evalResults.summary.total}
`
    );
  }
  const description = await improveDescription({
    skillName: parsed.name,
    skillContent: parsed.content,
    currentDescription: evalResults.description,
    evalResults,
    history,
    testResults: null,
    budget: lengthLimitsFor(evalResults.description).ceiling,
    model: values.model,
    timeoutSeconds: parseNumericOption(
      "timeout",
      values.timeout,
      DEFAULTS.improveTimeout
    ),
    logDir: values["log-dir"],
    iteration: values.iteration ? Number(values.iteration) : void 0
  });
  if (values.verbose) process.stderr.write(`Improved: ${description}
`);
  const output = {
    description,
    history: [
      ...history,
      {
        description: evalResults.description,
        passed: evalResults.summary.passed,
        failed: evalResults.summary.failed,
        total: evalResults.summary.total,
        results: evalResults.results
      }
    ]
  };
  process.stdout.write(`${JSON.stringify(output, null, 2)}
`);
}
function isDirectRun2(expected) {
  const entry = process.argv[1];
  if (!entry) return false;
  return basename2(entry, extname2(entry)) === expected;
}
if (isDirectRun2("improve-description")) {
  main2().catch((error) => {
    process.stderr.write(`${error.message}
`);
    process.exitCode = 1;
  });
}

// src/lib/split-eval-set.ts
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = state + 1831565813 >>> 0;
    let t = state;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function shuffled(items, rand) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
function splitEvalSet(evalSet, holdout, seed = 42) {
  const rand = mulberry32(seed);
  const positives = shuffled(
    evalSet.filter((e) => e.should_trigger),
    rand
  );
  const negatives = shuffled(
    evalSet.filter((e) => !e.should_trigger),
    rand
  );
  const nPositiveTest = Math.max(1, Math.floor(positives.length * holdout));
  const nNegativeTest = Math.max(1, Math.floor(negatives.length * holdout));
  return {
    test: [
      ...positives.slice(0, nPositiveTest),
      ...negatives.slice(0, nNegativeTest)
    ],
    train: [
      ...positives.slice(nPositiveTest),
      ...negatives.slice(nNegativeTest)
    ]
  };
}

// src/run-loop.ts
function parseImproveTimeout(value) {
  return parseNumericOption("improve-timeout", value, DEFAULTS.improveTimeout);
}
function score(record2, hasTestSet) {
  return hasTestSet ? record2.test_passed ?? 0 : record2.train_passed;
}
function selectBest(history, hasTestSet) {
  return history.reduce(
    (best, candidate) => score(candidate, hasTestSet) > score(best, hasTestSet) ? candidate : best
  );
}
function blindHistory(history) {
  return history.map(
    (record2) => Object.fromEntries(
      Object.entries(record2).filter(([key]) => !key.startsWith("test_"))
    )
  );
}
function makeLoopResult(history, hasTestSet, exitReason, environment, originalDescription, currentDescription, holdout, trainSize, testSize) {
  const best = selectBest(history, hasTestSet);
  const bestScore = hasTestSet ? `${best.test_passed}/${best.test_total}` : `${best.train_passed}/${best.train_total}`;
  return {
    exit_reason: exitReason,
    environment,
    original_description: originalDescription,
    best_description: best.description,
    best_score: bestScore,
    best_train_score: `${best.train_passed}/${best.train_total}`,
    best_test_score: hasTestSet ? `${best.test_passed}/${best.test_total}` : null,
    final_description: currentDescription,
    iterations_run: history.length,
    holdout,
    train_size: trainSize,
    test_size: testSize,
    history
  };
}
function printEvalStats(label, results, elapsedSeconds) {
  const positives = results.filter((result) => result.should_trigger);
  const negatives = results.filter((result) => !result.should_trigger);
  const truePositives = positives.reduce(
    (sum, result) => sum + result.triggers,
    0
  );
  const positiveRuns = positives.reduce((sum, result) => sum + result.runs, 0);
  const falseNegatives = positiveRuns - truePositives;
  const falsePositives = negatives.reduce(
    (sum, result) => sum + result.triggers,
    0
  );
  const negativeRuns = negatives.reduce((sum, result) => sum + result.runs, 0);
  const trueNegatives = negativeRuns - falsePositives;
  const total = truePositives + trueNegatives + falsePositives + falseNegatives;
  const precision = truePositives + falsePositives > 0 ? truePositives / (truePositives + falsePositives) : 1;
  const recall = truePositives + falseNegatives > 0 ? truePositives / (truePositives + falseNegatives) : 1;
  const accuracy = total > 0 ? (truePositives + trueNegatives) / total : 0;
  process.stderr.write(
    `${label}: ${truePositives + trueNegatives}/${total} correct, precision=${Math.round(precision * 100)}% recall=${Math.round(recall * 100)}% accuracy=${Math.round(accuracy * 100)}% (${elapsedSeconds.toFixed(1)}s)
`
  );
  for (const result of results) {
    process.stderr.write(
      `  [${result.pass ? "PASS" : "FAIL"}] rate=${result.triggers}/${result.runs} expected=${result.should_trigger}: ${result.query.slice(0, 60)}
`
    );
  }
}
async function runLoop(options) {
  const {
    evalSet,
    skillName,
    skillContent,
    originalDescription,
    descriptionOverride,
    numWorkers = DEFAULTS.numWorkers,
    timeout = currentHarness().defaultTimeout,
    improveTimeout = DEFAULTS.improveTimeout,
    maxIterations = DEFAULTS.maxIterations,
    runsPerQuery = DEFAULTS.runsPerQuery,
    triggerThreshold = DEFAULTS.triggerThreshold,
    holdout = DEFAULTS.holdout,
    model = currentHarness().defaultModel,
    verbose = false,
    logDir,
    runEval: runEval2 = runEval,
    improveDescription: improveDescription2 = improveDescription,
    onIteration
  } = options;
  const environment = describeEnvironment(model);
  let currentDescription = descriptionOverride ?? originalDescription;
  const { train: trainSet, test: testSet } = holdout > 0 ? splitEvalSet(evalSet, holdout) : { train: evalSet, test: [] };
  if (trainSet.length === 0) {
    throw new Error(
      "Holdout leaves no training questions; lower --holdout or add more questions."
    );
  }
  if (verbose && holdout > 0) {
    process.stderr.write(
      `Split: ${trainSet.length} train, ${testSet.length} test (holdout=${holdout})
`
    );
  }
  const history = [];
  let exitReason = "unknown";
  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    if (verbose) {
      process.stderr.write(`
${"=".repeat(60)}
`);
      process.stderr.write(`Iteration ${iteration}/${maxIterations}
`);
      process.stderr.write(`Description: ${currentDescription}
`);
      process.stderr.write(`${"=".repeat(60)}
`);
    }
    const allQueries = [...trainSet, ...testSet];
    const evalStarted = performance.now();
    let allResults;
    try {
      allResults = await runEval2({
        evalSet: allQueries,
        skillName,
        skillContent,
        description: currentDescription,
        numWorkers,
        timeout,
        runsPerQuery,
        triggerThreshold,
        model,
        verbose: false
      });
    } catch (error) {
      if (!(error instanceof MeasurementFailedError)) throw error;
      if (history.length === 0) throw error;
      const message = error.message;
      exitReason = `measurement_failed (iteration ${iteration}): ${message}`;
      if (verbose) {
        process.stderr.write(
          `Measurement failed: ${message}; stopping after iteration ${iteration}.
`
        );
      }
      break;
    }
    const evalElapsed = (performance.now() - evalStarted) / 1e3;
    const trainQueries = new Set(trainSet.map((item) => item.query));
    const trainResultList = allResults.results.filter(
      (result2) => trainQueries.has(result2.query)
    );
    const testResultList = allResults.results.filter(
      (result2) => !trainQueries.has(result2.query)
    );
    const trainPassed = trainResultList.filter((result2) => result2.pass).length;
    const testPassed = testResultList.filter((result2) => result2.pass).length;
    const record2 = {
      iteration,
      description: currentDescription,
      train_passed: trainPassed,
      train_failed: trainResultList.length - trainPassed,
      train_total: trainResultList.length,
      train_results: trainResultList,
      test_passed: testSet.length > 0 ? testPassed : null,
      test_failed: testSet.length > 0 ? testResultList.length - testPassed : null,
      test_total: testSet.length > 0 ? testResultList.length : null,
      test_results: testSet.length > 0 ? testResultList : null,
      passed: trainPassed,
      failed: trainResultList.length - trainPassed,
      total: trainResultList.length,
      results: trainResultList
    };
    history.push(record2);
    onIteration?.(
      makeLoopResult(
        history,
        testSet.length > 0,
        exitReason,
        environment,
        originalDescription,
        currentDescription,
        holdout,
        trainSet.length,
        testSet.length
      )
    );
    if (verbose) {
      printEvalStats("Train", trainResultList, evalElapsed);
      if (testSet.length > 0) printEvalStats("Test ", testResultList, 0);
    }
    if (record2.train_failed === 0) {
      exitReason = `all_passed (iteration ${iteration})`;
      if (verbose) {
        process.stderr.write(
          `
All train queries passed on iteration ${iteration}!
`
        );
      }
      break;
    }
    if (testSet.length > 0 && record2.test_failed === 0) {
      exitReason = `holdout_maxed (iteration ${iteration})`;
      if (verbose) {
        process.stderr.write(
          `
All holdout queries passed on iteration ${iteration}!
`
        );
      }
      break;
    }
    if (iteration === maxIterations) {
      exitReason = `max_iterations (${maxIterations})`;
      if (verbose) {
        process.stderr.write(`
Max iterations reached (${maxIterations}).
`);
      }
      break;
    }
    if (verbose) process.stderr.write("\nImproving description...\n");
    const improveStarted = performance.now();
    let newDescription;
    try {
      newDescription = await improveDescription2({
        skillName,
        skillContent,
        currentDescription,
        evalResults: {
          results: trainResultList,
          summary: {
            passed: trainPassed,
            failed: trainResultList.length - trainPassed,
            total: trainResultList.length
          }
        },
        history: blindHistory(history).map((attempt) => ({
          ...attempt,
          description: attempt.description
        })),
        testResults: null,
        budget: lengthLimitsFor(currentDescription).ceiling,
        model,
        timeoutSeconds: improveTimeout,
        logDir,
        iteration
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      exitReason = `improve_failed (iteration ${iteration}): ${message}`;
      if (verbose) {
        process.stderr.write(
          `Description improvement failed: ${message}; stopping after iteration ${iteration}.
`
        );
      }
      break;
    }
    const improveElapsed = (performance.now() - improveStarted) / 1e3;
    if (verbose) {
      process.stderr.write(
        `Proposed (${improveElapsed.toFixed(1)}s): ${newDescription}
`
      );
    }
    currentDescription = newDescription;
  }
  const result = makeLoopResult(
    history,
    testSet.length > 0,
    exitReason,
    environment,
    originalDescription,
    currentDescription,
    holdout,
    trainSet.length,
    testSet.length
  );
  if (verbose) {
    const best = selectBest(history, testSet.length > 0);
    process.stderr.write(`
Exit reason: ${exitReason}
`);
    process.stderr.write(
      `Best score: ${result.best_score} (iteration ${best.iteration})
`
    );
  }
  return result;
}
function timestamp() {
  const now = /* @__PURE__ */ new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}
function openInBrowser(reportPath) {
  const reportUrl = pathToFileURL(reportPath).href;
  let command;
  let args;
  if (process.platform === "darwin") {
    command = "open";
    args = [reportUrl];
  } else if (process.platform === "win32") {
    command = "cmd.exe";
    args = ["/c", "start", "", reportUrl];
  } else if (process.platform === "linux") {
    command = "xdg-open";
    args = [reportUrl];
  } else {
    return;
  }
  try {
    const browser = spawn3(command, args, { detached: true, stdio: "ignore" });
    browser.once("error", () => {
    });
    browser.unref();
  } catch {
  }
}
var helpSpec3 = {
  command: "run-loop.mjs",
  summary: "Iteratively improve a skill description against an evaluation set.",
  options: [
    {
      flag: "--eval-set",
      value: "<path>",
      required: true,
      summary: "Path to the evaluation set JSON file."
    },
    {
      flag: "--skill-path",
      value: "<path>",
      required: true,
      summary: "Path to the skill directory."
    },
    {
      flag: "--description",
      value: "<text>",
      summary: "Description to improve instead of the one in SKILL.md."
    },
    {
      flag: "--num-workers",
      value: "<count>",
      defaultValue: String(DEFAULTS.numWorkers),
      summary: "Maximum number of concurrent workers."
    },
    {
      flag: "--timeout",
      value: "<seconds>",
      defaultValue: String(DEFAULTS.timeout),
      summary: "Timeout for each query run in seconds."
    },
    {
      flag: "--improve-timeout",
      value: "<seconds>",
      defaultValue: String(DEFAULTS.improveTimeout),
      summary: "Timeout for each description improvement in seconds."
    },
    {
      flag: "--max-iterations",
      value: "<count>",
      defaultValue: String(DEFAULTS.maxIterations),
      summary: "Maximum number of improvement iterations."
    },
    {
      flag: "--runs-per-query",
      value: "<count>",
      defaultValue: String(DEFAULTS.runsPerQuery),
      summary: "Number of runs for each evaluation query."
    },
    {
      flag: "--trigger-threshold",
      value: "<rate>",
      defaultValue: String(DEFAULTS.triggerThreshold),
      summary: "Minimum trigger rate required for a positive evaluation."
    },
    {
      flag: "--holdout",
      value: "<fraction>",
      defaultValue: String(DEFAULTS.holdout),
      summary: "Fraction of the evaluation set reserved for holdout testing."
    },
    {
      flag: "--model",
      value: "<name>",
      defaultValue: DEFAULT_MODEL,
      summary: "Model passed to claude."
    },
    { flag: "--verbose", summary: "Print additional progress details." },
    {
      flag: "--report",
      value: "<path|none|auto>",
      defaultValue: "auto",
      summary: "Write an HTML report, disable it, or open an automatic report."
    },
    {
      flag: "--results-dir",
      value: "<path>",
      summary: "Directory where timestamped results are saved."
    },
    HARNESS_HELP,
    { flag: "--help", summary: "Show this help message." }
  ]
};
async function main3() {
  const { values } = parseArgs3({
    options: {
      "eval-set": { type: "string" },
      "skill-path": { type: "string" },
      description: { type: "string" },
      "num-workers": { type: "string" },
      timeout: { type: "string" },
      "improve-timeout": { type: "string" },
      "max-iterations": { type: "string" },
      "runs-per-query": { type: "string" },
      "trigger-threshold": { type: "string" },
      holdout: { type: "string" },
      model: { type: "string" },
      harness: { type: "string" },
      verbose: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
      report: { type: "string", default: "auto" },
      "results-dir": { type: "string" }
    },
    strict: true,
    allowPositionals: false
  });
  if (values.help) {
    process.stdout.write(renderHelp(helpSpec3));
    return;
  }
  if (!values["eval-set"]) throw new Error("--eval-set is required");
  if (!values["skill-path"]) throw new Error("--skill-path is required");
  let skillContent;
  try {
    skillContent = await readFile3(
      join4(values["skill-path"], "SKILL.md"),
      "utf8"
    );
  } catch {
    throw new Error(`No SKILL.md found at ${values["skill-path"]}`);
  }
  const parsed = parseSkillMd(skillContent);
  const evalSet = parseEvalSet(await readFile3(values["eval-set"], "utf8"));
  const resultsDir = values["results-dir"] ? join4(values["results-dir"], timestamp()) : void 0;
  if (resultsDir) await mkdir3(resultsDir, { recursive: true });
  const reportOption = values.report ?? "auto";
  const autoReport = reportOption === "auto";
  const reportPath = reportOption === "none" ? void 0 : autoReport ? join4(
    await mkdtemp2(join4(tmpdir2(), "prompt-smith-report-")),
    "report.html"
  ) : reportOption;
  let reportAnnounced = false;
  let browserOpened = false;
  const writeReport = (output, autoRefresh) => {
    if (!reportPath) return;
    writeFileSync(
      reportPath,
      generateHtml(output, autoRefresh, parsed.name),
      "utf8"
    );
    if (!reportAnnounced) {
      reportAnnounced = true;
      process.stderr.write(`Report written to: ${reportPath}
`);
    }
    if (autoReport && !browserOpened) {
      browserOpened = true;
      openInBrowser(reportPath);
    }
  };
  const result = await runLoop({
    evalSet,
    skillName: parsed.name,
    skillContent: parsed.content,
    originalDescription: parsed.description,
    descriptionOverride: values.description,
    numWorkers: parseNumericOption(
      "num-workers",
      values["num-workers"],
      DEFAULTS.numWorkers,
      true
    ),
    timeout: parseNumericOption(
      "timeout",
      values.timeout,
      selectHarness(values.harness).defaultTimeout
    ),
    improveTimeout: parseImproveTimeout(values["improve-timeout"]),
    maxIterations: parseNumericOption(
      "max-iterations",
      values["max-iterations"],
      DEFAULTS.maxIterations,
      true
    ),
    runsPerQuery: parseNumericOption(
      "runs-per-query",
      values["runs-per-query"],
      DEFAULTS.runsPerQuery,
      true
    ),
    triggerThreshold: parseNumericOption(
      "trigger-threshold",
      values["trigger-threshold"],
      DEFAULTS.triggerThreshold
    ),
    holdout: parseNumericOption("holdout", values.holdout, DEFAULTS.holdout),
    model: values.model,
    verbose: values.verbose,
    logDir: resultsDir ? join4(resultsDir, "logs") : void 0,
    onIteration: reportPath ? (partial) => writeReport(partial, true) : void 0
  });
  writeReport(result, false);
  const json = `${JSON.stringify(result, null, 2)}
`;
  process.stdout.write(json);
  if (resultsDir) {
    await writeFile4(join4(resultsDir, "results.json"), json, "utf8");
    process.stderr.write(`Results saved to: ${resultsDir}
`);
  }
}
function isDirectRun3(expected) {
  const entry = process.argv[1];
  if (!entry) return false;
  return basename3(entry, extname3(entry)) === expected;
}
if (isDirectRun3("run-loop")) {
  main3().catch((error) => {
    process.stderr.write(`${error.message}
`);
    process.exitCode = 1;
  });
}
export {
  blindHistory,
  parseImproveTimeout,
  runLoop,
  selectBest
};
