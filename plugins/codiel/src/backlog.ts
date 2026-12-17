#!/usr/bin/env node
// Backlog の操作を skills から呼ぶ CLI。node -e と curl -K - の代わり。
//   backlog.mjs comments <課題キー> --space <ホスト> [--min-id <ID>]
//   backlog.mjs upload --space <ホスト> --file <パス>
import { spawnSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import path from "node:path"

const TIMEOUT_MS = 30000

const fail = (msg: string): never => {
  process.stderr.write(`${msg}\n`)
  process.exit(1)
}

// キーを別のホストへ送らないため、URL の区切りと空白を含む値を拒む(ポートの : は通す)
const HOST_BAD_RE = /[/\\?#@\s]/

function parse(argv: string[]) {
  const pos: string[] = []
  const flags: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith("--")) {
      const v = argv[i + 1]
      if (v === undefined) fail(`${a} に値がありません`)
      flags[a.slice(2)] = v
      i++
    } else pos.push(a)
  }
  return { pos, flags }
}

function host(flags: Record<string, string>): string {
  const h = flags.space
  if (!h) return fail("--space が必要です")
  if (HOST_BAD_RE.test(h) || h.startsWith("-"))
    fail(
      `不正な --space: ${h}。<スペース>.backlog.com などのホスト名だけを渡してください`
    )
  return h
}

function comments(key: string | undefined, flags: Record<string, string>) {
  if (!key || key.startsWith("-") || key.includes("/"))
    fail("課題キー(PROJ-123 の形)が必要です")
  const space = host(flags)
  const args = [
    "api",
    `issues/${key}/comments`,
    "-f",
    "count=100",
    "-f",
    "order=asc"
  ]
  if (flags["min-id"] !== undefined) {
    if (!/^\d+$/.test(flags["min-id"]))
      fail(`不正な --min-id: ${flags["min-id"]}`)
    args.push("-f", `minId=${flags["min-id"]}`)
  }
  args.push("--space", space)
  const r = spawnSync("bee", args, {
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    windowsHide: true
  })
  if (r.error || r.status !== 0)
    fail(
      r.stderr || `bee を実行できませんでした: ${r.error?.message ?? r.status}`
    )
  let a: {
    id?: number
    created?: string
    content?: string
    createdUser?: { name?: string }
  }[]
  try {
    a = JSON.parse(r.stdout)
  } catch {
    return fail("bee の出力が JSON ではありません")
  }
  process.stdout.write(
    `${JSON.stringify({
      count: a.length,
      lastId: a.at(-1)?.id,
      comments: a
        .filter((c) => c.content)
        .map((c) => ({
          created: c.created,
          author: c.createdUser?.name,
          content: c.content
        }))
    })}\n`
  )
}

// API キーを送ってよいホスト。Backlog のクラウドのスペースか、利用者が BACKLOG_SPACE に設定したホストに限る。
// --space は AI が書くので、別のホストを渡されてもキーを送らない
const CLOUD_SPACE_RE = /^[a-z0-9-]+\.backlog\.(?:com|jp)$/i

async function upload(flags: Record<string, string>) {
  const space = host(flags)
  if (!CLOUD_SPACE_RE.test(space) && space !== process.env.BACKLOG_SPACE)
    fail(
      `--space ${space} は Backlog のスペースではありません。<スペース>.backlog.com・<スペース>.backlog.jp か、環境変数 BACKLOG_SPACE と同じホストを渡してください`
    )
  const file = flags.file
  if (!file) fail("--file が必要です")
  const key =
    process.env.BACKLOG_API_KEY || fail("環境変数 BACKLOG_API_KEY がありません")
  let data: Buffer
  try {
    data = await readFile(file)
  } catch (e) {
    return fail(`--file を読めません: ${(e as Error).message}`)
  }
  const form = new FormData()
  form.append("file", new Blob([new Uint8Array(data)]), path.basename(file))
  // キーを平文で送らないよう https で送る。http はこの機械の中(テストのサーバー)に限る
  const scheme = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(space)
    ? "http"
    : "https"
  const url = `${scheme}://${space}/api/v2/space/attachment?apiKey=${encodeURIComponent(key)}`
  const scrub = (s: string) =>
    s.replaceAll(key, "***").replaceAll(encodeURIComponent(key), "***")
  let res: Response
  try {
    res = await fetch(url, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (e) {
    return fail(`アップロードに失敗しました: ${scrub(String(e))}`)
  }
  const body = await res.text()
  if (!res.ok)
    fail(`アップロードに失敗しました: HTTP ${res.status} ${scrub(body)}`)
  process.stdout.write(`${body.trimEnd()}\n`)
}

const { pos, flags } = parse(process.argv.slice(2))
if (pos[0] === "comments") comments(pos[1], flags)
else if (pos[0] === "upload") await upload(flags)
else
  fail(
    "使い方: backlog.mjs comments <課題キー> --space <ホスト> [--min-id <ID>] | upload --space <ホスト> --file <パス>"
  )
