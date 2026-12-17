#!/usr/bin/env node

// src/link-sub-issue.ts
import { spawnSync } from "node:child_process";
function fail(step, error) {
  console.log(JSON.stringify({ ok: false, step, error }));
  process.exit(1);
}
function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
function issueNumber(name) {
  const raw = arg(name);
  if (!/^[1-9]\d*$/.test(raw ?? "") || !Number.isSafeInteger(Number(raw)))
    fail("args", `--${name} は正の整数で指定してください: ${raw ?? "(未指定)"}`);
  return Number(raw);
}
var repo = arg("repo");
var REPO_PART = /^[A-Za-z0-9_.-]+$/;
var repoParts = (repo ?? "").split("/");
if (repoParts.length !== 2 || !repoParts.every((x) => REPO_PART.test(x) && x !== "." && x !== ".."))
  fail("args", `--repo は owner/repo の形で指定してください: ${repo ?? "(未指定)"}`);
var parent = issueNumber("parent");
var child = issueNumber("child");
if (parent === child)
  fail("args", `--parent と --child が同じ番号です: ${parent}`);
var GH_TIMEOUT_MS = 30000;
function gh(...args) {
  const res = spawnSync("gh", args, {
    encoding: "utf8",
    timeout: GH_TIMEOUT_MS
  });
  if (res.status === 0)
    return { ok: true, stdout: res.stdout };
  return {
    ok: false,
    error: (res.stderr || res.stdout || String(res.error ?? "gh の実行に失敗")).trim()
  };
}
var childRes = gh("api", `repos/${repo}/issues/${child}`);
if (!childRes.ok)
  fail("get-child", childRes.error);
var childId;
try {
  childId = JSON.parse(childRes.stdout).id;
} catch (e) {
  fail("get-child", `応答の JSON を読めません: ${e instanceof Error ? e.message : String(e)}`);
}
if (!Number.isSafeInteger(childId) || childId <= 0)
  fail("get-child", `子 Issue の内部 ID を取得できません: ${String(childId)}`);
var linkRes = gh("api", "-X", "POST", `repos/${repo}/issues/${parent}/sub_issues`, "-F", `sub_issue_id=${childId}`);
if (!linkRes.ok)
  fail("link", linkRes.error);
console.log(JSON.stringify({ ok: true, parent, child, subIssueId: childId }));
