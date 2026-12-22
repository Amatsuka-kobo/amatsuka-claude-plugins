// src/server/serve.ts
import crypto3 from "node:crypto";
import fs7 from "node:fs";
import path8 from "node:path";

// src/lib/atomic.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
function writeFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// src/lib/config.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/lib/frontmatter.ts
function quote(v) {
  return /[:#"[\],]|^[\s\d]|\s$|^$/.test(v) ? JSON.stringify(v) : v;
}
function unquote(v) {
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  return v;
}
function serializeFrontmatter(data) {
  const lines = ["---"];
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      lines.push(`${key}: [${value.map(quote).join(", ")}]`);
    } else {
      lines.push(`${key}: ${quote(String(value))}`);
    }
  }
  lines.push("---");
  return lines.join(`
`);
}
function parseFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m)
    return { data: {}, body: text };
  const data = {};
  for (const line of m[1].split(`
`)) {
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (!kv)
      continue;
    const [, key, raw] = kv;
    const value = raw.trimEnd();
    if (value.startsWith("[") && value.endsWith("]")) {
      const inner = value.slice(1, -1).trim();
      data[key] = inner === "" ? [] : inner.split(",").map((s) => unquote(s.trim()));
    } else {
      data[key] = unquote(value);
    }
  }
  return { data, body: text.slice(m[0].length) };
}

// src/lib/config.ts
var DEFAULT_ARTIFACT_GLOBS = ["docs/**/*.md"];
var DEFAULT_PORT = 7373;
function defaults() {
  return {
    viewer: "files",
    captureTargets: { diff: true, artifact: true, test: true },
    artifactGlobs: [...DEFAULT_ARTIFACT_GLOBS],
    testCommands: [],
    injectionTiming: "hybrid",
    theme: "device",
    port: DEFAULT_PORT
  };
}
function configPath(projectDir) {
  return path2.join(projectDir, ".claude", "pitcrew.local.md");
}
function oneOf(value, allowed) {
  return typeof value === "string" && allowed.includes(value) ? value : null;
}
function asArray(value) {
  return Array.isArray(value) ? value.filter((v) => v !== "") : null;
}
function loadConfig(projectDir) {
  const cfg = defaults();
  let raw;
  try {
    raw = fs2.readFileSync(configPath(projectDir), "utf8");
  } catch {
    return cfg;
  }
  const { data } = parseFrontmatter(raw);
  const viewer = oneOf(data.viewer, ["browser", "tui", "files"]);
  if (viewer)
    cfg.viewer = viewer;
  const targets = asArray(data.capture_targets);
  if (targets)
    cfg.captureTargets = {
      diff: targets.includes("diff"),
      artifact: targets.includes("artifact"),
      test: targets.includes("test")
    };
  const globs = asArray(data.artifact_globs);
  if (globs && globs.length > 0)
    cfg.artifactGlobs = globs;
  const commands = asArray(data.test_commands);
  if (commands)
    cfg.testCommands = commands;
  const timing = oneOf(data.injection_timing, [
    "hybrid",
    "turn-boundary",
    "immediate"
  ]);
  if (timing)
    cfg.injectionTiming = timing;
  const theme = oneOf(data.theme, ["device", "light", "dark"]);
  if (theme)
    cfg.theme = theme;
  if (typeof data.port === "string" && /^\d+$/.test(data.port)) {
    const port = Number(data.port);
    if (port >= 1 && port <= 65535)
      cfg.port = port;
  }
  return cfg;
}
function validStringArray(value) {
  if (!Array.isArray(value))
    return null;
  const out = [];
  for (const v of value) {
    if (typeof v !== "string" || v === "" || /[,\n\r]/.test(v))
      return null;
    out.push(v);
  }
  return out;
}
function validateConfig(input) {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return { error: "config" };
  const obj = input;
  const viewer = obj.viewer;
  if (viewer !== "browser" && viewer !== "tui" && viewer !== "files")
    return { error: "viewer" };
  const ct = obj.captureTargets;
  if (typeof ct !== "object" || ct === null || Array.isArray(ct))
    return { error: "captureTargets" };
  const targets = ct;
  if (typeof targets.diff !== "boolean" || typeof targets.artifact !== "boolean" || typeof targets.test !== "boolean")
    return { error: "captureTargets" };
  const globs = validStringArray(obj.artifactGlobs);
  if (globs === null || globs.length === 0)
    return { error: "artifactGlobs" };
  const commands = validStringArray(obj.testCommands);
  if (commands === null)
    return { error: "testCommands" };
  const timing = obj.injectionTiming;
  if (timing !== "hybrid" && timing !== "turn-boundary" && timing !== "immediate")
    return { error: "injectionTiming" };
  const theme = obj.theme;
  if (theme !== "device" && theme !== "light" && theme !== "dark")
    return { error: "theme" };
  const port = obj.port;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)
    return { error: "port" };
  return {
    config: {
      viewer,
      captureTargets: {
        diff: targets.diff,
        artifact: targets.artifact,
        test: targets.test
      },
      artifactGlobs: globs,
      testCommands: commands,
      injectionTiming: timing,
      theme,
      port
    }
  };
}
var CONFIG_BODY = `
# pitcrew 設定

\`/pitcrew:config\` で生成。手で編集しても有効(次の hook 起動から反映される)。

- viewer: browser | tui | files
- capture_targets: diff / artifact / test の組み合わせ(外した種別は捕捉しない)
- artifact_globs: 成果物として捕捉する glob(設定時は既定 docs/**/*.md を置き換え。空配列は既定のまま。docs/chat/ は常に除外)
- test_commands: テスト・ビルド判定の追加コマンド接頭辞(既定リストに追加)
- injection_timing: hybrid | turn-boundary | immediate
- theme: ブラウザビューアの初期テーマ(device | light | dark)
- port: ブラウザビューアの待受ポート
`;
function saveConfig(projectDir, config) {
  const targets = [];
  if (config.captureTargets.diff)
    targets.push("diff");
  if (config.captureTargets.artifact)
    targets.push("artifact");
  if (config.captureTargets.test)
    targets.push("test");
  const lines = [
    "---",
    `viewer: ${config.viewer}`,
    `capture_targets: [${targets.join(", ")}]`,
    `artifact_globs: [${config.artifactGlobs.map((g) => JSON.stringify(g)).join(", ")}]`,
    `test_commands: [${config.testCommands.map((c) => JSON.stringify(c)).join(", ")}]`,
    `injection_timing: ${config.injectionTiming}`,
    `theme: ${config.theme}`,
    `port: "${config.port}"`,
    "---"
  ];
  const file = configPath(projectDir);
  fs2.mkdirSync(path2.dirname(file), { recursive: true });
  writeFileAtomic(file, `${lines.join(`
`)}
${CONFIG_BODY}`);
}

// src/lib/run.ts
import path3 from "node:path";
function pitcrewDir(projectDir) {
  return path3.join(projectDir, ".pitcrew");
}

// src/server/http.ts
import crypto2 from "node:crypto";
import fs6 from "node:fs";
import http from "node:http";
import path7 from "node:path";

// src/lib/state.ts
import fs3 from "node:fs";
import path4 from "node:path";
function isSafeName(name) {
  return /^[A-Za-z0-9._-]+\.md$/.test(name) && !name.includes("..") && !name.includes("/");
}
function asString(value) {
  return typeof value === "string" && value !== "" ? value : null;
}
function asPaths(value) {
  if (Array.isArray(value))
    return value;
  if (typeof value === "string" && value !== "")
    return [value];
  return [];
}
function readItems(projectDir, status) {
  const dir = path4.join(pitcrewDir(projectDir), status);
  let names;
  try {
    names = fs3.readdirSync(dir);
  } catch {
    return [];
  }
  const items = [];
  for (const name of names.sort().reverse()) {
    if (!name.endsWith(".md"))
      continue;
    let raw;
    try {
      if (!fs3.statSync(path4.join(dir, name)).isFile())
        continue;
      raw = fs3.readFileSync(path4.join(dir, name), "utf8");
    } catch {
      continue;
    }
    const { data, body } = parseFrontmatter(raw);
    const heading = body.match(/^#\s+(.+)$/m);
    items.push({
      name,
      status,
      id: asString(data.id),
      type: asString(data.type),
      agent: asString(data.agent),
      created: asString(data.created),
      paths: asPaths(data.paths),
      base: asString(data.base),
      head: asString(data.head),
      title: heading ? heading[1].trim() : name
    });
  }
  return items;
}
function countMd(dir) {
  try {
    return fs3.readdirSync(dir).filter((n) => n.endsWith(".md")).length;
  } catch {
    return 0;
  }
}
function listState(projectDir) {
  const base = pitcrewDir(projectDir);
  let hasRun = false;
  let startedAt = null;
  let lastCaptureAt = null;
  let phase = null;
  try {
    const parsed = JSON.parse(fs3.readFileSync(path4.join(base, "run.json"), "utf8"));
    hasRun = true;
    if (typeof parsed.startedAt === "string")
      startedAt = parsed.startedAt;
    if (typeof parsed.lastCaptureAt === "string")
      lastCaptureAt = parsed.lastCaptureAt;
    if (typeof parsed.phase === "string")
      phase = parsed.phase;
  } catch {}
  return {
    hasRun,
    startedAt,
    lastCaptureAt,
    phase,
    review: readItems(projectDir, "review"),
    reviewed: readItems(projectDir, "reviewed"),
    openComments: countMd(path4.join(base, "comments")),
    processedComments: countMd(path4.join(base, "comments", "processed"))
  };
}
function readItemBody(projectDir, status, name) {
  if (!isSafeName(name))
    return null;
  try {
    return fs3.readFileSync(path4.join(pitcrewDir(projectDir), status, name), "utf8");
  } catch {
    return null;
  }
}

// src/lib/viewer-ops.ts
import fs4 from "node:fs";
import path5 from "node:path";
function approveItem(projectDir, name) {
  if (!isSafeName(name))
    return false;
  const base = pitcrewDir(projectDir);
  try {
    fs4.mkdirSync(path5.join(base, "reviewed"), { recursive: true });
    fs4.renameSync(path5.join(base, "review", name), path5.join(base, "reviewed", name));
    return true;
  } catch {
    return false;
  }
}
function approveItems(projectDir, names) {
  const base = pitcrewDir(projectDir);
  const moved = [];
  const failed = [];
  try {
    fs4.mkdirSync(path5.join(base, "reviewed"), { recursive: true });
  } catch {}
  for (const name of names) {
    if (!isSafeName(name)) {
      failed.push(name);
      continue;
    }
    try {
      fs4.renameSync(path5.join(base, "review", name), path5.join(base, "reviewed", name));
      moved.push(name);
    } catch {
      failed.push(name);
    }
  }
  return { moved, failed };
}
function nextCommentNumber(projectDir) {
  const dirs = [
    path5.join(pitcrewDir(projectDir), "comments"),
    path5.join(pitcrewDir(projectDir), "comments", "processed")
  ];
  let max = 0;
  for (const dir of dirs) {
    let names;
    try {
      names = fs4.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const m = name.match(/^c-(\d+)\.md$/);
      if (m)
        max = Math.max(max, Number(m[1]));
    }
  }
  return max + 1;
}
function writeComment(projectDir, comment) {
  const body = comment.body.trim();
  if (body === "")
    return null;
  const fm = {
    urgency: comment.urgency,
    ...comment.paths.length > 0 ? { paths: comment.paths } : {},
    ...comment.reviewId ? { reviewId: comment.reviewId } : {},
    ...comment.base ? { base: comment.base } : {}
  };
  const name = `c-${String(nextCommentNumber(projectDir)).padStart(3, "0")}.md`;
  writeFileAtomic(path5.join(pitcrewDir(projectDir), "comments", name), `${serializeFrontmatter(fm)}
${body}
`);
  return name;
}

// src/lib/watch.ts
import fs5 from "node:fs";
import path6 from "node:path";
var SUBDIRS = ["", "review", "reviewed", "comments", "comments/processed"];
var DEBOUNCE_MS = 200;
var POLL_MS = 2000;
function watchPitcrew(projectDir, onChange) {
  const base = pitcrewDir(projectDir);
  const watchers = new Map;
  let stopped = false;
  let debounce = null;
  const fire = () => {
    if (stopped)
      return;
    if (debounce)
      clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      if (!stopped)
        onChange();
    }, DEBOUNCE_MS);
  };
  const ensureWatchers = () => {
    if (stopped)
      return;
    for (const sub of SUBDIRS) {
      const dir = sub === "" ? base : path6.join(base, sub);
      if (watchers.has(dir))
        continue;
      try {
        const w = fs5.watch(dir, fire);
        w.on("error", () => {
          watchers.delete(dir);
          w.close();
        });
        watchers.set(dir, w);
      } catch {}
    }
  };
  ensureWatchers();
  const poll = setInterval(() => {
    const before = watchers.size;
    ensureWatchers();
    if (watchers.size > before)
      fire();
  }, POLL_MS);
  return () => {
    stopped = true;
    clearInterval(poll);
    if (debounce)
      clearTimeout(debounce);
    for (const w of watchers.values())
      w.close();
    watchers.clear();
  };
}

// src/server/http.ts
function tokenEquals(a, b) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto2.timingSafeEqual(ab, bb);
}
function authorized(req, token) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const query = url.searchParams.get("token");
  if (query !== null)
    return tokenEquals(query, token);
  const header = req.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer "))
    return tokenEquals(header.slice("Bearer ".length), token);
  return false;
}
function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    let tooLarge = false;
    req.on("data", (chunk) => {
      if (tooLarge)
        return;
      data += chunk.toString("utf8");
      if (data.length > 1e6) {
        tooLarge = true;
        req.destroy();
        reject(new Error("body too large"));
      }
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}
function hasLineBreak(value) {
  return value.includes(`
`) || value.includes("\r");
}
var GITIGNORE_RECOMMENDED = [".pitcrew/", ".claude/pitcrew.local.md"];
function gitignoreMissing(projectDir) {
  let lines;
  try {
    lines = fs6.readFileSync(path7.join(projectDir, ".gitignore"), "utf8").split(`
`);
  } catch {
    return [...GITIGNORE_RECOMMENDED];
  }
  const entries = new Set(lines.map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith("#")).map((line) => line.replace(/\/+$/, "")));
  return GITIGNORE_RECOMMENDED.filter((rec) => !entries.has(rec.replace(/\/+$/, "")));
}
function createPitcrewServer(opts) {
  const { projectDir, token, html } = opts;
  const sseClients = new Set;
  const stopWatch = watchPitcrew(projectDir, () => {
    for (const client of sseClients) {
      try {
        client.write(`data: changed

`);
      } catch {
        sseClients.delete(client);
      }
    }
  });
  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent)
        sendJson(res, 500, { error: "internal" });
      else
        res.end();
    });
  });
  async function handle(req, res) {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!authorized(req, token)) {
      sendJson(res, 401, { error: "unauthorized" });
      return;
    }
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      sendJson(res, 200, listState(projectDir));
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/config") {
      sendJson(res, 200, loadConfig(projectDir));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/config") {
      let parsed;
      try {
        parsed = JSON.parse(await readBody(req));
      } catch {
        sendJson(res, 400, { error: "bad json" });
        return;
      }
      const result = validateConfig(parsed);
      if ("error" in result) {
        sendJson(res, 400, { error: result.error });
        return;
      }
      saveConfig(projectDir, result.config);
      sendJson(res, 200, {
        ok: true,
        gitignoreMissing: gitignoreMissing(projectDir)
      });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/item") {
      const status = url.searchParams.get("status");
      const name = url.searchParams.get("name") ?? "";
      if (status !== "review" && status !== "reviewed") {
        sendJson(res, 400, { error: "bad status" });
        return;
      }
      const body = readItemBody(projectDir, status, name);
      if (body === null)
        sendJson(res, 404, { error: "not found" });
      else
        sendJson(res, 200, { body });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/approve") {
      let name = "";
      try {
        const parsed = JSON.parse(await readBody(req));
        if (typeof parsed.name === "string")
          name = parsed.name;
      } catch {
        sendJson(res, 400, { error: "bad json" });
        return;
      }
      if (approveItem(projectDir, name))
        sendJson(res, 200, { ok: true });
      else
        sendJson(res, 404, { error: "not found" });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/approve-batch") {
      let names;
      try {
        const parsed = JSON.parse(await readBody(req));
        if (!Array.isArray(parsed.names)) {
          sendJson(res, 400, { error: "bad names" });
          return;
        }
        names = parsed.names.filter((x) => typeof x === "string");
      } catch {
        sendJson(res, 400, { error: "bad json" });
        return;
      }
      if (names.length === 0) {
        sendJson(res, 400, { error: "empty names" });
        return;
      }
      if (names.length > 1000) {
        sendJson(res, 400, { error: "too many names" });
        return;
      }
      const result = approveItems(projectDir, names);
      sendJson(res, 200, {
        ok: true,
        moved: result.moved,
        failed: result.failed
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/comment") {
      let comment;
      try {
        const p = JSON.parse(await readBody(req));
        comment = {
          body: typeof p.body === "string" ? p.body : "",
          urgency: p.urgency === "urgent" ? "urgent" : "normal",
          paths: Array.isArray(p.paths) ? p.paths.filter((x) => typeof x === "string") : [],
          reviewId: typeof p.reviewId === "string" ? p.reviewId : null,
          base: typeof p.base === "string" ? p.base : null
        };
      } catch {
        sendJson(res, 400, { error: "bad json" });
        return;
      }
      if (comment.reviewId !== null && hasLineBreak(comment.reviewId) || comment.base !== null && hasLineBreak(comment.base) || comment.paths.some(hasLineBreak)) {
        sendJson(res, 400, { error: "bad field" });
        return;
      }
      const name = writeComment(projectDir, comment);
      if (name === null)
        sendJson(res, 400, { error: "empty body" });
      else
        sendJson(res, 200, { ok: true, name });
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/events") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive"
      });
      res.write(`data: changed

`);
      sseClients.add(res);
      req.on("close", () => {
        sseClients.delete(res);
      });
      return;
    }
    sendJson(res, 404, { error: "not found" });
  }
  server.on("close", () => {
    stopWatch();
    for (const client of sseClients) {
      try {
        client.end();
      } catch {
        sseClients.delete(client);
      }
    }
    sseClients.clear();
  });
  return server;
}

// src/server/serve.ts
function parseArgs(argv) {
  let port = null;
  let dir = process.cwd();
  for (let i = 0;i < argv.length; i++) {
    if (argv[i] === "--port" && argv[i + 1] !== undefined) {
      const n = Number(argv[i + 1]);
      if (Number.isInteger(n) && n >= 0 && n <= 65535)
        port = n;
      i++;
    } else if (argv[i] === "--dir" && argv[i + 1] !== undefined) {
      dir = path8.resolve(argv[i + 1]);
      i++;
    }
  }
  return { port, dir };
}
var { port: portArg, dir: projectDir } = parseArgs(process.argv.slice(2));
var config = loadConfig(projectDir);
var port = portArg ?? config.port;
var token = crypto3.randomBytes(24).toString("hex");
var html = fs7.readFileSync(new URL("./ui.html", import.meta.url), "utf8").replaceAll("%PITCREW_THEME%", config.theme);
var server = createPitcrewServer({ projectDir, token, html });
var serveJsonPath = path8.join(pitcrewDir(projectDir), "serve.json");
server.listen(port, "127.0.0.1", () => {
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr !== null ? addr.port : port;
  const url = `http://127.0.0.1:${actualPort}/?token=${token}`;
  writeFileAtomic(serveJsonPath, `${JSON.stringify({
    port: actualPort,
    token,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    url
  }, null, 2)}
`);
  console.log(`pitcrew viewer: ${url}`);
});
server.on("error", (err) => {
  console.error(`pitcrew viewer の起動に失敗しました: ${String(err)}`);
  process.exit(1);
});
function shutdown() {
  try {
    fs7.rmSync(serveJsonPath, { force: true });
  } catch {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
