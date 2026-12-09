#!/usr/bin/env node

// src/link-sub-issue.ts
import { spawnSync } from "node:child_process";
function fail(step, error) {
  console.log(JSON.stringify({ ok: false, step, error }));
  process.exit(1);
}
function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? void 0 : process.argv[i + 1];
}
function issueNumber(name) {
  const raw = arg(name);
  if (!/^[1-9]\d*$/.test(raw ?? "") || !Number.isSafeInteger(Number(raw)))
    fail("args", `--${name} \u306F\u6B63\u306E\u6574\u6570\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044: ${raw ?? "(\u672A\u6307\u5B9A)"}`);
  return Number(raw);
}
var repo = arg("repo");
var REPO_PART = /^[A-Za-z0-9_.-]+$/;
var repoParts = (repo ?? "").split("/");
if (repoParts.length !== 2 || !repoParts.every((x) => REPO_PART.test(x) && x !== "." && x !== ".."))
  fail(
    "args",
    `--repo \u306F owner/repo \u306E\u5F62\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044: ${repo ?? "(\u672A\u6307\u5B9A)"}`
  );
var parent = issueNumber("parent");
var child = issueNumber("child");
if (parent === child)
  fail("args", `--parent \u3068 --child \u304C\u540C\u3058\u756A\u53F7\u3067\u3059: ${parent}`);
var GH_TIMEOUT_MS = 3e4;
function gh(...args) {
  const res = spawnSync("gh", args, {
    encoding: "utf8",
    timeout: GH_TIMEOUT_MS
  });
  if (res.status === 0) return { ok: true, stdout: res.stdout };
  return {
    ok: false,
    error: (res.stderr || res.stdout || String(res.error ?? "gh \u306E\u5B9F\u884C\u306B\u5931\u6557")).trim()
  };
}
var childRes = gh("api", `repos/${repo}/issues/${child}`);
if (!childRes.ok) fail("get-child", childRes.error);
var childId;
try {
  childId = JSON.parse(childRes.stdout).id;
} catch (e) {
  fail(
    "get-child",
    `\u5FDC\u7B54\u306E JSON \u3092\u8AAD\u3081\u307E\u305B\u3093: ${e instanceof Error ? e.message : String(e)}`
  );
}
if (!Number.isSafeInteger(childId) || childId <= 0)
  fail("get-child", `\u5B50 Issue \u306E\u5185\u90E8 ID \u3092\u53D6\u5F97\u3067\u304D\u307E\u305B\u3093: ${String(childId)}`);
var linkRes = gh(
  "api",
  "-X",
  "POST",
  `repos/${repo}/issues/${parent}/sub_issues`,
  "-F",
  `sub_issue_id=${childId}`
);
if (!linkRes.ok) fail("link", linkRes.error);
console.log(JSON.stringify({ ok: true, parent, child, subIssueId: childId }));
