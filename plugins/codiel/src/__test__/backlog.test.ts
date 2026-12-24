import { afterAll, beforeAll, expect, test } from "bun:test"
import { type ChildProcess, spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { bundledScript } from "../testing/run-ts.js"

const SRC = fileURLToPath(new URL("../backlog.ts", import.meta.url))
const STATE = fileURLToPath(new URL("../codiel-state-cli.ts", import.meta.url))
const KEY = "SECRETKEY123"

let tmp: string
let binDir: string
beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "backlog-test-"))
  binDir = path.join(tmp, "bin")
  fs.mkdirSync(binDir)
  // 偽の bee。引数を args.txt に書き、FAKE_BEE_FAIL があれば失敗する
  const bee = path.join(binDir, "bee")
  fs.writeFileSync(
    bee,
    `#!/bin/sh
printf '%s\\n' "$@" > "${tmp}/args.txt"
if [ -n "$FAKE_BEE_FAIL" ]; then echo "bee boom" >&2; exit 3; fi
cat <<'EOF'
[{"id":1,"created":"c1","content":"hello","createdUser":{"name":"A","mailAddress":"a@example.test"}},
 {"id":2,"created":"c2","content":null,"createdUser":{"name":"B"}},
 {"id":5,"created":"c5","content":"bye","createdUser":{"name":"C"}}]
EOF
`,
    { mode: 0o755 }
  )
})
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

function run(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [bundledScript(SRC), ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
      BACKLOG_API_KEY: "",
      ...env
    }
  })
  return { code: r.status, out: r.stdout, err: r.stderr }
}

test("comments: bee を呼び、整形した値だけを返す", () => {
  const r = run([
    "comments",
    "PROJ-1",
    "--space",
    "x.backlog.com",
    "--min-id",
    "9"
  ])
  expect(r.code).toBe(0)
  expect(JSON.parse(r.out)).toEqual({
    count: 3,
    lastId: 5,
    comments: [
      { created: "c1", author: "A", content: "hello" },
      { created: "c5", author: "C", content: "bye" }
    ]
  })
  expect(r.out).not.toContain("a@example.test")
  expect(
    fs.readFileSync(path.join(tmp, "args.txt"), "utf8").split("\n")
  ).toEqual([
    "api",
    "issues/PROJ-1/comments",
    "-f",
    "count=100",
    "-f",
    "order=asc",
    "-f",
    "minId=9",
    "--space",
    "x.backlog.com",
    ""
  ])
})

test("comments: bee の失敗は標準エラーをそのまま出して終了コード 1", () => {
  const r = run(["comments", "PROJ-1", "--space", "x.backlog.com"], {
    FAKE_BEE_FAIL: "1"
  })
  expect(r.code).toBe(1)
  expect(r.err).toContain("bee boom")
})

test.each([
  ["a.com/x"],
  ["a.com?q"],
  ["a.com#h"],
  ["u@a.com"],
  ["a .com"]
])("不正な --space %s を拒む", (space) => {
  const r = run(["upload", "--space", space, "--file", "/dev/null"], {
    BACKLOG_API_KEY: KEY
  })
  expect(r.code).toBe(1)
  expect(r.err + r.out).not.toContain(KEY)
})

test("upload: BACKLOG_API_KEY が無ければ終了コード 1", () => {
  const r = run(["upload", "--space", "x.backlog.com", "--file", "/dev/null"], {
    BACKLOG_SPACE: "x.backlog.com"
  })
  expect(r.code).toBe(1)
  expect(r.err).toContain("BACKLOG_API_KEY")
})

function serve(status: number, body: string) {
  const seen: { url?: string; type?: string; body?: string } = {}
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on("data", (c) => chunks.push(c))
    req.on("end", () => {
      seen.url = req.url
      seen.type = req.headers["content-type"]
      seen.body = Buffer.concat(chunks).toString("utf8")
      res.writeHead(status).end(body)
    })
  })
  return new Promise<{ host: string; seen: typeof seen; close: () => void }>(
    (resolve) =>
      server.listen(0, "127.0.0.1", () =>
        resolve({
          host: `127.0.0.1:${(server.address() as { port: number }).port}`,
          seen,
          close: () => server.close()
        })
      )
  )
}

function runAsync(args: string[], env: Record<string, string>) {
  return new Promise<{ code: number | null; out: string; err: string }>(
    (resolve) => {
      const p: ChildProcess = spawn(
        process.execPath,
        [bundledScript(SRC), ...args],
        {
          env: { ...process.env, ...env }
        }
      )
      let out = ""
      let err = ""
      p.stdout?.on("data", (d) => {
        out += d
      })
      p.stderr?.on("data", (d) => {
        err += d
      })
      p.on("close", (code) => resolve({ code, out, err }))
    }
  )
}

test("upload: multipart で送り、応答をそのまま出す。キーは出力に出ない", async () => {
  const s = await serve(200, '{"id":42,"name":"shot.png"}')
  const file = path.join(tmp, "shot.png")
  fs.writeFileSync(file, "PNGDATA")
  const r = await runAsync(["upload", "--space", s.host, "--file", file], {
    BACKLOG_SPACE: s.host,
    BACKLOG_API_KEY: KEY
  })
  s.close()
  expect(r.code).toBe(0)
  expect(JSON.parse(r.out)).toEqual({ id: 42, name: "shot.png" })
  expect(r.out + r.err).not.toContain(KEY)
  expect(s.seen.url).toBe(`/api/v2/space/attachment?apiKey=${KEY}`)
  expect(s.seen.type).toContain("multipart/form-data")
  expect(s.seen.body).toContain('name="file"; filename="shot.png"')
  expect(s.seen.body).toContain("PNGDATA")
})

test("upload: 2xx 以外はステータスと本文を出し、キーは出さない", async () => {
  const s = await serve(400, `bad ${KEY}`)
  const r = await runAsync(
    ["upload", "--space", s.host, "--file", "/dev/null"],
    {
      BACKLOG_SPACE: s.host,
      BACKLOG_API_KEY: KEY
    }
  )
  s.close()
  expect(r.code).toBe(1)
  expect(r.err).toContain("400")
  expect(r.out + r.err).not.toContain(KEY)
})

test("doc-paths: --dir の起点で JSON 1 行を返し、run を読まない", () => {
  const dir = fs.mkdtempSync(path.join(tmp, "doc-"))
  const r = spawnSync(
    process.execPath,
    [bundledScript(STATE), "doc-paths", "--dir", dir],
    {
      encoding: "utf8",
      cwd: tmp
    }
  )
  expect(r.status).toBe(0)
  expect(r.stdout.trimEnd().split("\n")).toHaveLength(1)
  const j = JSON.parse(r.stdout)
  expect(Object.keys(j).sort()).toEqual([
    "architecture",
    "domains",
    "unreadable",
    "warnings"
  ])
  expect(j.architecture).toBe(null)
  expect(j.unreadable).toBe("domains_missing")
})

test.each([
  ["evil.example.com", "x.backlog.com"],
  ["y.backlog.com", "x.backlog.com"],
  ["x.backlog.com", ""]
])("BACKLOG_SPACE(%s を拒む、設定は %j)のスペース以外にはキーを送らない", (space, configured) => {
  const r = run(["upload", "--space", space, "--file", "/dev/null"], {
    BACKLOG_SPACE: configured,
    BACKLOG_API_KEY: KEY
  })
  expect(r.code).toBe(1)
  expect(r.err).toContain("BACKLOG_SPACE のスペースではありません")
  expect(r.out + r.err).not.toContain(KEY)
})

test("BACKLOG_SPACE がスペースのキーだけなら、クラウドのホストを受け付ける", () => {
  const r = run(
    ["upload", "--space", "x.backlog.jp", "--file", "/no/such/file"],
    {
      BACKLOG_SPACE: "x",
      BACKLOG_API_KEY: KEY
    }
  )
  // ホストの検査を通り、ファイルを読む段で失敗する
  expect(r.code).toBe(1)
  expect(r.err).toContain("--file を読めません")
})

test.each([
  "PROJ-1?x",
  "PROJ-1#x",
  "PROJ-1&calc",
  "proj"
])("comments は課題キーの形でない %s を拒む", (key) => {
  const r = run(["comments", key, "--space", "x.backlog.com"])
  expect(r.code).toBe(1)
  expect(r.err).toContain("課題キー")
})
