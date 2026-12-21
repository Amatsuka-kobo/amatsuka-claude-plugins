// 契約 `harness-docs/design/2026-08-16-file-contract-freeze.md` §12
// 「staging の保証と保存先」の検証。
// ケース ID は metatron 設計書 §13-1 の staging.ts の表(T1〜T6)に対応する。

import { afterAll, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { replaceFileAtomic } from "../atomic-write.js"
import {
  type CommitStagingResult,
  commitStaging,
  computeRecordHash,
  createStaging,
  DEFAULT_STAGING_TTL_MS,
  hashContent,
  readStaging,
  type StagingRecord,
  stagingDirFor,
  stagingRecordPath,
  stagingRootDir
} from "../staging.js"
import { installWriteFaults } from "./helpers/write-faults.js"

const projectRoots: string[] = []

afterAll(() => {
  for (const root of projectRoots) {
    for (const dir of [stagingDirFor(root), root]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        // 後始末の失敗はテスト結果に影響させない
      }
    }
  }
})

// /tmp が symlink である環境でも projectKey が実体パスから安定するよう realpath で解決する。
function mkProject(): string {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), "metatron-staging-test-"))
  const root = fs.realpathSync(raw)
  projectRoots.push(root)
  return root
}

function writeDoc(root: string, relative: string, body: string): string {
  const abs = path.join(root, relative)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, body)
  return abs
}

function docPath(root: string, relative = "docs/ARCHITECTURE.md"): string {
  return path.join(root, relative)
}

function readRecordJson(
  root: string,
  stagingId: string
): Record<string, unknown> {
  const recordPath = stagingRecordPath(root, stagingId)
  if (recordPath === null) throw new Error("stagingId が不正です")
  return JSON.parse(fs.readFileSync(recordPath, "utf8"))
}

function writeRecordJson(
  root: string,
  stagingId: string,
  record: Record<string, unknown>
): void {
  const recordPath = stagingRecordPath(root, stagingId)
  if (recordPath === null) throw new Error("stagingId が不正です")
  fs.writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`)
}

test("T1: stage → commit の正常系 → 書き込まれ、staging が消費される", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "# ARCHITECTURE\n\n## 規約\n\n旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "# ARCHITECTURE\n\n## 規約\n\n新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  expect(staged.stagingId).not.toBe("")
  expect(staged.expiresAt - staged.createdAt).toBe(DEFAULT_STAGING_TTL_MS)

  const committed = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(committed.ok).toBe(true)
  if (!committed.ok) return

  expect(committed.path).toBe(docPath(root))
  expect(committed.kind).toBe("architecture")
  expect(committed.bytesWritten).toBe(
    Buffer.byteLength("# ARCHITECTURE\n\n## 規約\n\n新\n", "utf8")
  )
  expect(committed.warnings).toStrictEqual([])
  expect(fs.readFileSync(docPath(root), "utf8")).toBe(
    "# ARCHITECTURE\n\n## 規約\n\n新\n"
  )

  // 消費済みの印が残る(削除ではない。2 回目を already_used と判別するため)
  const after = readStaging(root, staged.stagingId)
  expect(after.ok).toBe(true)
  if (!after.ok) return
  expect(after.record.usedAt).not.toBeNull()
})

test("T2: 同じ stagingId で 2 回 commit → 2 回目は already_used", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  expect(
    commitStaging({ projectRoot: root, stagingId: staged.stagingId }).ok
  ).toBe(true)

  // 2 回目の前に第三者が書き換えても、判定順は already_used が先
  fs.writeFileSync(docPath(root), "第三者\n")

  const second = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(second.ok).toBe(false)
  if (second.ok) return
  expect(second.error).toBe("already_used")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("第三者\n")
})

test("T3: 期限切れ後の commit → expired(TTL を注入して検証)", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")
  const base = 1_700_000_000_000

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n",
    ttlMs: 30 * 60 * 1000,
    now: base
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return
  expect(staged.expiresAt).toBe(base + 30 * 60 * 1000)

  // 期限内は通る
  const inside = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId,
    now: base + 29 * 60 * 1000
  })
  expect(inside.ok).toBe(true)

  // 別 staging で期限超過を確認する
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")
  const staged2 = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新 2\n",
    ttlMs: 30 * 60 * 1000,
    now: base
  })
  expect(staged2.ok).toBe(true)
  if (!staged2.ok) return

  const expired = commitStaging({
    projectRoot: root,
    stagingId: staged2.stagingId,
    now: base + 30 * 60 * 1000 + 1
  })
  expect(expired.ok).toBe(false)
  if (expired.ok) return
  expect(expired.error).toBe("expired")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")
})

// 保存済みレコードの時刻を書き換える経路は、期限判定より先に recordHash 照合で落ちる。
// 期限そのものの判定は T3 が now の注入で確かめている。
test("T3b: 保存された expiresAt を過去に書き換えて commit → tampered", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  // 実時間を待たず、保存済みレコードの時刻を過去へずらす
  const record = readRecordJson(root, staged.stagingId)
  record.createdAt = Date.now() - 61 * 60 * 1000
  record.expiresAt = Date.now() - 31 * 60 * 1000
  writeRecordJson(root, staged.stagingId, record)

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("tampered")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")
})

test("T4: stage 後にファイルを書き換えて commit → file_changed、書き込みなし", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return
  expect(staged.baseHash).toBe(hashContent("旧\n"))

  fs.writeFileSync(docPath(root), "第三者が書いた\n")

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("file_changed")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("第三者が書いた\n")

  // 弾かれた staging は消費されていない
  const after = readStaging(root, staged.stagingId)
  expect(after.ok).toBe(true)
  if (!after.ok) return
  expect(after.record.usedAt).toBeNull()
})

test("T4b: 未作成のまま stage し、commit 前に作成された → file_changed", () => {
  const root = mkProject()
  // 対象ファイルは存在しない(新規作成の stage)
  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "# ARCHITECTURE\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return
  expect(staged.baseHash).toBeNull()

  writeDoc(root, "docs/ARCHITECTURE.md", "誰かが先に作った\n")

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("file_changed")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("誰かが先に作った\n")
})

test("T4c: 未作成のまま stage し、未作成のまま commit → 親ごと新規作成される", () => {
  const root = mkProject()
  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "# ARCHITECTURE\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(true)
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("# ARCHITECTURE\n")
})

test("T4d: stage 後に対象ファイルが削除された → file_changed", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  fs.rmSync(docPath(root))

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("file_changed")
  expect(fs.existsSync(docPath(root))).toBe(false)
})

test("T5: 存在しない stagingId → unknown_id", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const result = commitStaging({
    projectRoot: root,
    stagingId: "00000000-0000-4000-8000-000000000000"
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("unknown_id")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")
})

test("T5b: staging ディレクトリごと消えた → unknown_id", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  fs.rmSync(stagingDirFor(root), { recursive: true, force: true })

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("unknown_id")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")
})

test("T5c: レコードが壊れている / パス区切りを含む id → unknown_id", () => {
  const root = mkProject()
  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const recordPath = stagingRecordPath(root, staged.stagingId)
  expect(recordPath).not.toBeNull()
  if (recordPath === null) return
  fs.writeFileSync(recordPath, "{ 壊れた JSON")

  const broken = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(broken.ok).toBe(false)
  if (broken.ok) return
  expect(broken.error).toBe("unknown_id")

  // ファイル名として危険な id は読みにいかずに unknown_id
  expect(stagingRecordPath(root, "../../etc/passwd")).toBeNull()
  const traversal = commitStaging({
    projectRoot: root,
    stagingId: "../../etc/passwd"
  })
  expect(traversal.ok).toBe(false)
  if (traversal.ok) return
  expect(traversal.error).toBe("unknown_id")
})

test("T5d: レコードを改竄してルート外を指させても書き込まない", () => {
  const root = mkProject()
  const outside = path.join(mkProject(), "STOLEN.md")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "乗っ取り\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const record = readRecordJson(root, staged.stagingId)
  record.targetPath = outside
  writeRecordJson(root, staged.stagingId, record)

  // 素朴な差し替えは recordHash 照合で落ちる
  const naive = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(naive.ok).toBe(false)
  if (naive.ok) return
  expect(naive.error).toBe("tampered")
  expect(fs.existsSync(outside)).toBe(false)

  // recordHash まで整合的に打ち直した改変は検知できない(同一ユーザー権限では防げない)。
  // それでもルート外への書き込みは isInside の判定で止まる。
  const read = readStaging(root, staged.stagingId)
  expect(read.ok).toBe(false)
  const coherent = { ...record }
  delete coherent.recordHash
  coherent.recordHash = computeRecordHash(
    coherent as unknown as Omit<StagingRecord, "recordHash">
  )
  writeRecordJson(root, staged.stagingId, coherent)

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("unknown_id")
  expect(fs.existsSync(outside)).toBe(false)
})

test("T6: 検証失敗時 → stagingId が発行されない", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "壊れた metatron:domains を含む本文\n",
    validationErrors: [
      "ドメインマップのトップレベルがオブジェクトではありません。"
    ]
  })
  expect(staged.ok).toBe(false)
  if (staged.ok) return
  expect(staged.error).toBe("invalid")
  expect(staged.reasons).toHaveLength(1)

  // staging がひとつも保存されていない
  expect(fs.existsSync(stagingDirFor(root))).toBe(false)
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")
})

test("T6b: ルート外を対象にした stage も stagingId を発行しない", () => {
  const root = mkProject()
  const outside = path.join(mkProject(), "docs", "ARCHITECTURE.md")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: outside,
    nextContent: "外へ書く\n"
  })
  expect(staged.ok).toBe(false)
  if (staged.ok) return
  expect(staged.error).toBe("invalid")
  expect(fs.existsSync(stagingDirFor(root))).toBe(false)
})

test("保存先は OS の一時ディレクトリ配下で、プロジェクト内に置かない", () => {
  const root = mkProject()
  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "本文\n",
    meta: { note: "memo" }
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const dir = stagingDirFor(root)
  expect(stagingRootDir()).toBe(path.join(os.tmpdir(), "metatron-staging"))
  expect(path.dirname(dir)).toBe(stagingRootDir())
  expect(path.basename(dir)).toMatch(/^[0-9a-f]{16}$/)
  expect(staged.recordPath).toBe(path.join(dir, `${staged.stagingId}.json`))
  expect(path.relative(root, staged.recordPath).startsWith("..")).toBe(true)

  // meta と kind はレコードに残り、commit で戻ってくる
  const committed = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(committed.ok).toBe(true)
  if (!committed.ok) return
  expect(committed.kind).toBe("architecture")
  expect(committed.meta).toStrictEqual({ note: "memo" })
})

test("プロジェクトが違えば保存先ディレクトリが分かれ、id は衝突しない", () => {
  const a = mkProject()
  const b = mkProject()
  expect(stagingDirFor(a)).not.toBe(stagingDirFor(b))
  expect(stagingDirFor(a)).toBe(stagingDirFor(a))

  const first = createStaging({
    projectRoot: a,
    kind: "architecture",
    targetPath: docPath(a),
    nextContent: "1\n"
  })
  const second = createStaging({
    projectRoot: a,
    kind: "architecture",
    targetPath: docPath(a),
    nextContent: "2\n"
  })
  expect(first.ok && second.ok).toBe(true)
  if (!first.ok || !second.ok) return
  expect(first.stagingId).not.toBe(second.stagingId)

  // 別プロジェクトの id では引けない
  const cross = commitStaging({ projectRoot: b, stagingId: first.stagingId })
  expect(cross.ok).toBe(false)
  if (cross.ok) return
  expect(cross.error).toBe("unknown_id")
})

test("baseHash を明示指定すると、その値で照合される", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "diff を取った時点の内容\n")

  // 呼び出し元が diff 計算に使ったバイト列のハッシュをそのまま渡す
  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n",
    baseHash: hashContent("別の内容\n")
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("file_changed")
})

test("readStaging は staging を消費しない", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const read = readStaging(root, staged.stagingId)
  expect(read.ok).toBe(true)
  if (!read.ok) return
  expect(read.record.nextContent).toBe("新\n")
  expect(read.record.usedAt).toBeNull()

  expect(
    commitStaging({ projectRoot: root, stagingId: staged.stagingId }).ok
  ).toBe(true)

  const missing = readStaging(root, "00000000-0000-4000-8000-000000000000")
  expect(missing.ok).toBe(false)
  if (missing.ok) return
  expect(missing.error).toBe("unknown_id")
})

// --- レコード改竄の検知(設計書 §7-3 の「承認した diff と適用される diff の一致」) ---
//
// ここで守るのは「CLI を経由しないレコード書き換えの検知」までである。
// recordHash まで整合的に打ち直す改変は同一ユーザー権限では防げない。

test("T7: staging の nextContent だけを書き換えて commit → tampered、対象ファイルは不変", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "ユーザーが承認した新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const record = readRecordJson(root, staged.stagingId)
  record.nextContent = "承認されていない差し替え\n"
  writeRecordJson(root, staged.stagingId, record)

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("tampered")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")

  // 読み取り経路も同じ判定を通す(改竄された案を diff として再提示しない)
  const after = readStaging(root, staged.stagingId)
  expect(after.ok).toBe(false)
  if (after.ok) return
  expect(after.error).toBe("tampered")
})

test("T7b: targetPath をプロジェクト内の別ファイルへ書き換えて commit → tampered", () => {
  const root = mkProject()
  const hijacked = path.join(root, "src", "index.ts")

  // 未作成のまま stage すると baseHash は null になるため、
  // 同じく未作成の別パスへ差し替えても file_changed では捕まらない。
  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "乗っ取り\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return
  expect(staged.baseHash).toBeNull()

  const record = readRecordJson(root, staged.stagingId)
  record.targetPath = hijacked
  writeRecordJson(root, staged.stagingId, record)

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("tampered")
  expect(fs.existsSync(hijacked)).toBe(false)
  expect(fs.existsSync(docPath(root))).toBe(false)
})

test("T7c: expiresAt を先へ延ばして commit → tampered、期限切れを迂回できない", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")
  const base = 1_700_000_000_000

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n",
    ttlMs: 30 * 60 * 1000,
    now: base
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const record = readRecordJson(root, staged.stagingId)
  record.expiresAt = base + 365 * 24 * 60 * 60 * 1000
  writeRecordJson(root, staged.stagingId, record)

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId,
    now: base + 60 * 60 * 1000
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("tampered")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")
})

test("T7e: 廃止した kind(adr・gotchas)を持つレコードは読めないものとして扱われ、commit できない", () => {
  for (const kind of ["adr", "gotchas"]) {
    const root = mkProject()
    writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")
    const staged = createStaging({
      projectRoot: root,
      kind: "architecture",
      targetPath: docPath(root),
      nextContent: "新\n"
    })
    expect(staged.ok).toBe(true)
    if (!staged.ok) return

    writeRecordJson(root, staged.stagingId, {
      ...readRecordJson(root, staged.stagingId),
      kind
    })

    const read = readStaging(root, staged.stagingId)
    expect(read.ok, kind).toBe(false)
    const committed = commitStaging({
      projectRoot: root,
      stagingId: staged.stagingId
    })
    expect(committed.ok, kind).toBe(false)
    if (committed.ok) return
    expect(committed.error, kind).toBe("unknown_id")
    expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")
  }
})

test("T7d: 改変していない staging は従来どおり commit でき、消費の印も残る", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n",
    meta: { note: "memo", nested: { b: 1, a: [1, 2, { z: true }] } }
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const committed = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(committed.ok).toBe(true)
  if (!committed.ok) return
  expect(committed.warnings).toStrictEqual([])
  expect(committed.meta).toStrictEqual({
    note: "memo",
    nested: { b: 1, a: [1, 2, { z: true }] }
  })
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("新\n")

  // 消費の印を付け直したレコードも整合していること(改竄扱いにしない)
  const after = readStaging(root, staged.stagingId)
  expect(after.ok).toBe(true)
  if (!after.ok) return
  expect(after.record.usedAt).not.toBeNull()

  const second = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(second.ok).toBe(false)
  if (second.ok) return
  expect(second.error).toBe("already_used")
})

test("T7e: 保存されたレコードは recordHash を持ち、再計算した値と一致する", () => {
  const root = mkProject()
  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "本文\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const stored = readRecordJson(root, staged.stagingId)
  expect(typeof stored.recordHash).toBe("string")
  expect(stored.recordHash).toMatch(/^[0-9a-f]{64}$/)

  const read = readStaging(root, staged.stagingId)
  expect(read.ok).toBe(true)
  if (!read.ok) return
  expect(read.record.recordHash).toBe<unknown>(stored.recordHash)
  expect(computeRecordHash(read.record)).toBe<unknown>(stored.recordHash)

  // recordHash 欄そのものを消しても、素通りはしない
  const withoutHash = { ...stored }
  delete withoutHash.recordHash
  writeRecordJson(root, staged.stagingId, withoutHash)
  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("tampered")
})

test("T8a: 消費の印を保存できない → commit は成功せず、対象ファイルも書き換わらない", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  // staging レコードの保存だけを失敗させる(対象ファイルは書ける)
  const faults = installWriteFaults(stagingDirFor(root))
  let result: CommitStagingResult
  try {
    result = commitStaging({ projectRoot: root, stagingId: staged.stagingId })
  } finally {
    faults.restore()
  }

  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("staging_unavailable")
  // 消費の印を付けられないなら書き込みへ進まない(フェイルクローズド)
  expect(faults.written).not.toContain(docPath(root))
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")
})

test("T8b: 変更の無い staging でも、消費の印を保存できなければ何度でも書けはしない", () => {
  const root = mkProject()
  // 変更前後が同一の no-op。書き込んでも対象ファイルのハッシュは変わらないため、
  // 「書き込み後に印を付ける」順序では file_changed による歯止めが効かない。
  writeDoc(root, "docs/ARCHITECTURE.md", "同じ\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "同じ\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const faults = installWriteFaults(stagingDirFor(root))
  let first: CommitStagingResult
  let second: CommitStagingResult
  try {
    first = commitStaging({ projectRoot: root, stagingId: staged.stagingId })
    second = commitStaging({ projectRoot: root, stagingId: staged.stagingId })
  } finally {
    faults.restore()
  }

  expect(first.ok).toBe(false)
  expect(second.ok).toBe(false)
  // 同じ stagingId で 2 度とも書き込みに至っていない
  expect(faults.written.filter((p) => p === docPath(root))).toStrictEqual([])
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("同じ\n")
})

test("T8c: 対象ファイルへ書けなかった → write_failed。staging は消費済みとして焼く", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  // 対象ファイルへの書き込みだけを失敗させる(staging レコードは書ける)
  const faults = installWriteFaults(root)
  let first: CommitStagingResult
  try {
    first = commitStaging({ projectRoot: root, stagingId: staged.stagingId })
  } finally {
    faults.restore()
  }

  expect(first.ok).toBe(false)
  if (first.ok) return
  expect(first.error).toBe("write_failed")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")

  // 印を先に付ける方式の代償: 書けなくても staging は消費される。再実行は stage からやり直す。
  const second = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(second.ok).toBe(false)
  if (second.ok) return
  expect(second.error).toBe("already_used")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("旧\n")
})

test("T8d: 回帰ガード — 障害の無い no-op の stage → commit は 1 回だけ通る", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "同じ\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "同じ\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const first = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(first.ok).toBe(true)
  if (!first.ok) return
  expect(first.warnings).toStrictEqual([])
  expect(fs.readFileSync(docPath(root), "utf8")).toBe("同じ\n")

  const second = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(second.ok).toBe(false)
  if (second.ok) return
  expect(second.error).toBe("already_used")
})

test("T8e: 書き込みの途中で ENOSPC → 正本は元のバイト列のまま、一時ファイルも残らない", () => {
  const root = mkProject()
  writeDoc(root, "docs/ARCHITECTURE.md", "# ARCHITECTURE\n\n旧の本文\n")

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "# ARCHITECTURE\n\n新しい本文\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  // 先頭の 4 バイトだけ書いてディスクが尽きた状態を再現する
  const faults = installWriteFaults(root, { partialBytes: 4 })
  let result: CommitStagingResult
  try {
    result = commitStaging({ projectRoot: root, stagingId: staged.stagingId })
  } finally {
    faults.restore()
  }

  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error).toBe("write_failed")
  expect(fs.readFileSync(docPath(root), "utf8")).toBe(
    "# ARCHITECTURE\n\n旧の本文\n"
  )
  expect(fs.readdirSync(path.join(root, "docs"))).toStrictEqual([
    "ARCHITECTURE.md"
  ])
})

test("T8f: 正本が symlink → commit 後も symlink のまま、リンク先の実体が更新される", () => {
  const root = mkProject()
  const real = writeDoc(root, "shared/ARCHITECTURE.md", "旧\n")
  fs.mkdirSync(path.join(root, "docs"), { recursive: true })
  fs.symlinkSync("../shared/ARCHITECTURE.md", docPath(root))

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(true)
  expect(fs.lstatSync(docPath(root)).isSymbolicLink()).toBe(true)
  expect(fs.readFileSync(real, "utf8")).toBe("新\n")
  expect(fs.readdirSync(path.join(root, "shared"))).toStrictEqual([
    "ARCHITECTURE.md"
  ])
})

test("T8g: 実体が未作成の symlink → commit でリンク先にファイルが作られる", () => {
  const root = mkProject()
  fs.mkdirSync(path.join(root, "docs"), { recursive: true })
  fs.mkdirSync(path.join(root, "shared"), { recursive: true })
  fs.symlinkSync("../shared/ARCHITECTURE.md", docPath(root))

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新規\n"
  })
  expect(staged.ok).toBe(true)
  if (!staged.ok) return

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result.ok).toBe(true)
  expect(fs.lstatSync(docPath(root)).isSymbolicLink()).toBe(true)
  expect(
    fs.readFileSync(path.join(root, "shared/ARCHITECTURE.md"), "utf8")
  ).toBe("新規\n")
})

// #527: 照合のハッシュは、外を指すリンクや通常のファイルでないものを読まない。
function stageExisting(root: string) {
  writeDoc(root, "docs/ARCHITECTURE.md", "旧\n")
  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  if (!staged.ok) throw new Error("stage に失敗")
  return staged
}

function stageMissing(root: string) {
  fs.mkdirSync(path.dirname(docPath(root)), { recursive: true })
  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  if (!staged.ok || staged.baseHash !== null) throw new Error("stage に失敗")
  return staged
}

test.each([
  ["既存の文書", stageExisting],
  ["未作成の文書", stageMissing]
])("H1: %s を stage 後に外のファイルへのリンクへ差し替えると、外のハッシュを出さず file_changed で止まる", (_, stage) => {
  const root = mkProject()
  const outside = mkProject()
  const secret = writeDoc(outside, "secret.md", "SECRET-527\n")
  const staged = stage(root)
  fs.rmSync(docPath(root), { force: true })
  fs.symlinkSync(secret, docPath(root))

  const result = commitStaging({
    projectRoot: root,
    stagingId: staged.stagingId
  })
  expect(result).toMatchObject({ ok: false, error: "file_changed" })
  expect(JSON.stringify(result)).not.toContain(hashContent("SECRET-527\n"))
  expect(fs.readFileSync(secret, "utf8")).toBe("SECRET-527\n")
  expect(fs.lstatSync(docPath(root)).isSymbolicLink()).toBe(true)
})

// mkfifo は Windows に無い。
test.skipIf(process.platform === "win32").each([
  ["既存の文書", stageExisting],
  ["未作成の文書", stageMissing]
])(
  "H2: %s を stage 後に FIFO へ差し替えても、読み込みで止まらず file_changed で止まる",
  (_, stage) => {
    const root = mkProject()
    const staged = stage(root)
    fs.rmSync(docPath(root), { force: true })
    execFileSync("mkfifo", [docPath(root)])

    const result = commitStaging({
      projectRoot: root,
      stagingId: staged.stagingId
    })
    expect(result).toMatchObject({ ok: false, error: "file_changed" })
    expect(fs.lstatSync(docPath(root)).isFIFO()).toBe(true)
  }
)

test("H3: 書き込み対象が外を指すリンクなら、baseHash を省いた stage は invalid で止まる", () => {
  const root = mkProject()
  const outside = mkProject()
  const secret = writeDoc(outside, "secret.md", "SECRET-527\n")
  fs.mkdirSync(path.dirname(docPath(root)), { recursive: true })
  fs.symlinkSync(secret, docPath(root))

  const staged = createStaging({
    projectRoot: root,
    kind: "architecture",
    targetPath: docPath(root),
    nextContent: "新\n"
  })
  expect(staged).toMatchObject({ ok: false, error: "invalid" })
  expect(JSON.stringify(staged)).not.toContain(hashContent("SECRET-527\n"))
})

test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "H4: 権限で読めない文書は未作成と同じに扱わず、上書きせずに file_changed で止まる",
  () => {
    const root = mkProject()
    const staged = stageMissing(root)
    writeDoc(root, "docs/ARCHITECTURE.md", "KEEP-ME\n")
    fs.chmodSync(docPath(root), 0o000)
    try {
      const result = commitStaging({
        projectRoot: root,
        stagingId: staged.stagingId
      })
      expect(result).toMatchObject({ ok: false, error: "file_changed" })
    } finally {
      fs.chmodSync(docPath(root), 0o644)
    }
    expect(fs.readFileSync(docPath(root), "utf8")).toBe("KEEP-ME\n")
  }
)

test("H5: 未作成で stage した後に親がファイルになると、staging を消費せず file_changed で止まる", () => {
  const root = mkProject()
  const staged = stageMissing(root)
  fs.rmSync(path.dirname(docPath(root)), { recursive: true })
  fs.writeFileSync(path.dirname(docPath(root)), "file\n")

  for (let i = 0; i < 2; i++) {
    const result = commitStaging({
      projectRoot: root,
      stagingId: staged.stagingId
    })
    expect(result).toMatchObject({ ok: false, error: "file_changed" })
  }
})

test.skipIf(process.platform === "win32")(
  "H6: replaceFileAtomic はリンクに差し替えられた書き込み先の、その先のモードを写さず、その先も書き換えない",
  () => {
    const root = mkProject()
    const outside = mkProject()
    const secret = writeDoc(outside, "secret.md", "SECRET-527\n")
    fs.chmodSync(secret, 0o4666)
    const dest = path.join(root, "ARCHITECTURE.md")
    fs.symlinkSync(secret, dest)

    replaceFileAtomic(dest, "新\n")

    const stat = fs.lstatSync(dest)
    expect(stat.isFile()).toBe(true)
    expect(stat.mode & 0o7777).not.toBe(0o4666)
    expect(fs.readFileSync(dest, "utf8")).toBe("新\n")
    expect(fs.readFileSync(secret, "utf8")).toBe("SECRET-527\n")
  }
)
