#!/usr/bin/env node

// src/safe-spawn.ts
import { spawnSync } from "node:child_process";
import path from "node:path";
function safeSpawn(command, args, options = {}) {
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  const searchPath = (process.env[key] ?? "").split(path.delimiter).filter((e) => path.isAbsolute(e)).join(path.delimiter);
  if (searchPath === "") {
    return {
      status: null,
      stdout: "",
      stderr: "",
      error: new Error(`spawn ${command} ENOENT`)
    };
  }
  const res = spawnSync(command, args, {
    ...options,
    env: { ...process.env, [key]: searchPath },
    encoding: "utf8",
    windowsHide: true
  });
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
    error: res.error
  };
}

// src/list-issues.ts
function fail(step, error) {
  console.log(JSON.stringify({ ok: false, step, error }, null, 2));
  process.exit(0);
}
var args = process.argv.slice(2);
var staleDaysThreshold = 90;
var now = Date.now();
for (let i = 0;i < args.length; i++) {
  if (args[i] === "--stale-days") {
    const v = args[++i];
    if (!/^\d+$/.test(v ?? ""))
      fail("args", `--stale-days は正の整数で指定してください: ${v ?? "(missing)"}`);
    staleDaysThreshold = Number(v);
  } else if (args[i] === "--now") {
    const t = Date.parse(args[++i] ?? "");
    if (Number.isNaN(t))
      fail("args", "--now は ISO 8601 形式で指定してください");
    now = t;
  } else {
    fail("args", `不明な引数: ${args[i]}`);
  }
}
function gh(...a) {
  const res = safeSpawn("gh", a);
  if (res.status !== 0) {
    return {
      ok: false,
      error: (res.stderr || res.stdout || String(res.error ?? "gh の実行に失敗")).trim()
    };
  }
  return { ok: true, stdout: res.stdout };
}
function parsePaginated(stdout, step) {
  try {
    return JSON.parse(stdout.trim()).flat();
  } catch (e) {
    fail(step, `JSON パースに失敗: ${e instanceof Error ? e.message : String(e)}`);
  }
}
var userRes = gh("api", "user");
if (!userRes.ok)
  fail("user", userRes.error);
var currentLogin;
try {
  currentLogin = JSON.parse(userRes.stdout).login;
} catch (e) {
  fail("user", `JSON パースに失敗: ${e instanceof Error ? e.message : String(e)}`);
}
var issuesRes = gh("api", "--paginate", "--slurp", "repos/{owner}/{repo}/issues?state=open&per_page=100");
if (!issuesRes.ok)
  fail("issues", issuesRes.error);
var rawIssues = parsePaginated(issuesRes.stdout, "issues");
var labelsRes = gh("api", "--paginate", "--slurp", "repos/{owner}/{repo}/labels?per_page=100");
if (!labelsRes.ok)
  fail("labels", labelsRes.error);
var rawLabels = parsePaginated(labelsRes.stdout, "labels");
var DAY = 24 * 60 * 60 * 1000;
var issues = rawIssues.filter((i) => !i.pull_request).map((i) => {
  const staleDays = Math.floor((now - Date.parse(i.updated_at)) / DAY);
  return {
    number: i.number,
    title: i.title,
    body: (i.body ?? "").slice(0, 500),
    labels: (i.labels ?? []).map((l) => l.name),
    assignees: (i.assignees ?? []).map((a) => a.login),
    author: i.user?.login ?? null,
    updatedAt: i.updated_at,
    commentsCount: i.comments ?? 0,
    staleDays,
    stale: staleDays > staleDaysThreshold
  };
});
var labels = rawLabels.map((l) => ({
  name: l.name,
  description: l.description ?? ""
}));
console.log(JSON.stringify({ ok: true, currentLogin, staleDaysThreshold, issues, labels }, null, 2));
