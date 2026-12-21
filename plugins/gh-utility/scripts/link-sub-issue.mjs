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

// src/link-sub-issue.ts
function fail(step, error) {
  console.log(JSON.stringify({ ok: false, step, error }, null, 2));
  process.exit(0);
}
function parseIssueNumber(raw, label) {
  const n = Number(raw);
  if (!/^\d+$/.test(raw ?? "") || !Number.isInteger(n) || n <= 0) {
    fail("args", `${label} は正の整数で指定してください: ${raw ?? "(missing)"}`);
  }
  return n;
}
var [slug, parentArg, childArg] = process.argv.slice(2);
if (!/^[^/\s]+\/[^/\s]+$/.test(slug ?? "")) {
  fail("args", `リポジトリは owner/repo 形式で指定してください: ${slug ?? "(missing)"}`);
}
var parent = parseIssueNumber(parentArg, "親 Issue 番号");
var child = parseIssueNumber(childArg, "子 Issue 番号");
function gh(...args) {
  const res = safeSpawn("gh", args);
  if (res.status !== 0) {
    return {
      ok: false,
      error: (res.stderr || res.stdout || String(res.error ?? "gh の実行に失敗")).trim()
    };
  }
  return { ok: true, stdout: res.stdout };
}
var childRes = gh("api", `repos/${slug}/issues/${child}`);
if (!childRes.ok)
  fail("get-child", childRes.error);
var childId;
try {
  childId = JSON.parse(childRes.stdout).id;
} catch (e) {
  fail("get-child", `子 Issue 応答の JSON パースに失敗: ${e instanceof Error ? e.message : String(e)}`);
}
if (!Number.isInteger(childId))
  fail("get-child", `子 Issue の内部 ID が取得できません: ${childId}`);
var linkRes = gh("api", "-X", "POST", `repos/${slug}/issues/${parent}/sub_issues`, "-F", `sub_issue_id=${childId}`);
if (!linkRes.ok)
  fail("link", linkRes.error);
console.log(JSON.stringify({ ok: true, parent, child, subIssueId: childId }, null, 2));
