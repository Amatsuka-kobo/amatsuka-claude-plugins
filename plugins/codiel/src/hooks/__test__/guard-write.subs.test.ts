import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, test } from "vitest"
import {
  hook,
  patchState,
  RECORDED,
  SLUG,
  SPEC_DIR,
  writeSpec
} from "./helpers/guard-write-fixtures.js"
import {
  advanceSubTo,
  patchSub,
  SUB,
  SUB_INTENT,
  setupWorkflowRun,
  subStatePath
} from "./helpers/workflow-fixtures.js"

// ---------------------------------------------------------------------------
// Workflow モードの親 run と、サブ intent の worktree への書き込み。
// サブの worktree の中は、サブの state のフェーズと domain で判定する。
// ---------------------------------------------------------------------------

const decisionOf = (cwd: string, file: string) =>
  hook(cwd, "Write", file)?.permissionDecision ?? null

test("サブの worktree への書き込みは、サブの state のフェーズで判定する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "design")
  // 文書フェーズのサブは、コードもサブの文書も書ける(#578)
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  expect(
    decisionOf(main, path.join(wt, `docs/codiel/runs/${SLUG}/${SUB}/design.md`))
  ).toBeNull()
  advanceSubTo(main, "implement")
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  // cwd がサブの worktree でも同じに判定する
  expect(decisionOf(wt, "src/server/a.ts")).toBeNull()
  // コード系フェーズのサブは、run の文書を書き換えない
  expect(
    decisionOf(main, path.join(wt, `docs/codiel/runs/${SLUG}/${SUB}/design.md`))
  ).toBe("ask")
  // review のサブは、test-loop と review を経ないコードを書かない
  advanceSubTo(main, "review")
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBe("ask")
})

test("フェーズを始めていないサブの worktree への書き込みは、人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBe("ask")
})

test("サブの worktree への書き込みには、サブの state の domain を当てる", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  patchSub(main, (s) => {
    s.domain = "backend"
  })
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  const out = hook(main, "Write", path.join(wt, "src/app/page.tsx"))
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/backend の担当範囲外/)
  // 親の state の domain は、サブの worktree に当てない
  patchSub(main, (s) => {
    s.domain = null
  })
  patchState(main, (s) => {
    s.domain = "frontend"
  })
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
})

test("サブのテストの保護は、サブの worktree の spec.md から記録済みのテストを読む", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  // メインの作業ツリーの spec.md だけにあるテストは、サブでは保護しない
  writeSpec(main, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  expect(decisionOf(main, path.join(wt, RECORDED))).toBeNull()
  writeSpec(wt, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  const out = hook(main, "Write", path.join(wt, RECORDED))
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/改竄の疑い/)
  expect(decisionOf(main, path.join(wt, SPEC_DIR, "cases.md"))).toBe("ask")
  // テストを書くフェーズのサブは、保護に当たらない
  advanceSubTo(main, "test-code")
  expect(decisionOf(main, path.join(wt, RECORDED))).toBeNull()
})

test("fix-loop を通したサブの worktree では、コンフリクトの解消の書き込みを通す", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "fix-loop")
  patchSub(main, (s) => {
    s.phases["fix-loop"].status = "passed"
  })
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
})

test("進行中でないサブと、形の欠けたサブの state では、worktree への書き込みを人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  const target = path.join(wt, "src/server/a.ts")
  expect(decisionOf(main, target)).toBeNull()
  for (const status of ["awaiting_human", "stopped", "completed"]) {
    patchSub(main, (s) => {
      s.status = status as never
    })
    const out = hook(main, "Write", target)
    expect(out?.permissionDecision, status).toBe("ask")
    expect(out?.permissionDecisionReason, status).toMatch(
      /進行中ではありません/
    )
  }
  // status の無い state と、中身の無い state
  const raw = JSON.parse(fs.readFileSync(subStatePath(main), "utf8"))
  delete raw.status
  fs.writeFileSync(subStatePath(main), JSON.stringify(raw))
  expect(decisionOf(main, target)).toBe("ask")
  fs.writeFileSync(subStatePath(main), "{}")
  expect(decisionOf(main, target)).toBe("ask")
})

test("マージ済みのサブの worktree は、サブの state で判定しない", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "review")
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBe("ask")
  patchState(main, (s) => {
    for (const e of s.subs ?? []) e.merged = true
  })
  // 親の workflow フェーズ(コード系)の規則で通る
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
})

test("読めないサブの state では、サブの worktree への書き込みを人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  fs.writeFileSync(subStatePath(main), "{ broken")
  const out = hook(main, "Write", path.join(wt, "src/server/a.ts"))
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/state を読めない/)
})

test("サブの state.json の直接の編集を拒否する", () => {
  const { main } = setupWorkflowRun()
  expect(decisionOf(main, subStatePath(main))).toBe("deny")
})

test("登録したサブ intent の文書への書き込みは、どのフェーズでも通す", () => {
  const { main } = setupWorkflowRun()
  // 親の workflow フェーズでは、ほかの intent 文書は想定外
  expect(decisionOf(main, "docs/intents/2026-09-27-other.md")).toBe("ask")
  expect(decisionOf(main, SUB_INTENT)).toBeNull()
})

test("登録の前のサブ intent は、親の intent と discuss の間だけ、frontmatter の parent で通す", () => {
  const { main } = setupWorkflowRun()
  const unregistered = "docs/intents/2026-09-27-sub-b.md"
  fs.mkdirSync(path.join(main, "docs/intents"), { recursive: true })
  const write = (parent: string) =>
    fs.writeFileSync(
      path.join(main, unregistered),
      `---\nslug: sub-b\nparent: ${parent}\n---\n`
    )
  write(SLUG)
  // 親の workflow フェーズでは、書き込む内容の parent を材料にしない
  expect(decisionOf(main, unregistered)).toBe("ask")
  patchState(main, (s) => {
    s.phases.workflow.status = "pending"
    s.phases.discuss.status = "in_progress"
    s.phase = "discuss"
  })
  expect(decisionOf(main, unregistered)).toBeNull()
  write("another")
  expect(decisionOf(main, unregistered)).toBe("ask")
  // 大文字小文字の違う置き場は、intent 文書の置き場ではない
  fs.mkdirSync(path.join(main, "docs/INTENTS"), { recursive: true })
  fs.writeFileSync(
    path.join(main, "docs/INTENTS/x.md"),
    `---\nparent: ${SLUG}\n---\n`
  )
  expect(decisionOf(main, "docs/INTENTS/x.md")).not.toBeNull()
})

test("親の workflow フェーズのメインの作業ツリーには、コード系フェーズの規則とテストの保護を当てる", () => {
  const { main } = setupWorkflowRun()
  expect(decisionOf(main, "src/server/a.ts")).toBeNull()
  writeSpec(main, SPEC_DIR, `tests:\n  - ${RECORDED}`)
  expect(decisionOf(main, RECORDED)).toBe("ask")
  expect(decisionOf(main, `docs/codiel/runs/${SLUG}/design.md`)).toBe("ask")
})

test("Workflow の待ちが残る間は、メインの作業ツリーの .codiel/ の外への書き込みを人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  patchState(main, (s) => {
    s.waits = [
      {
        id: "workflow-1-1",
        purpose: "サブ intent の実装",
        phase: "workflow",
        startedAt: "2026-12-09T00:00:00.000Z"
      }
    ]
  })
  const out = hook(main, "Write", "src/server/a.ts")
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/Workflow の実行中/)
  // サブの worktree の中と、.codiel/ の下は対象にしない
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBeNull()
  expect(
    decisionOf(
      main,
      path.join(path.dirname(subStatePath(main)), "reports/report.md")
    )
  ).toBeNull()
  // ほかの待ちでは確かめない
  patchState(main, (s) => {
    if (s.waits) s.waits[0].id = "gate-workflow-1"
  })
  expect(decisionOf(main, "src/server/a.ts")).toBeNull()
})

test("メインの作業ツリーを symlink 越しに指しても、サブの worktree の新しいファイルをサブの state で判定する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "review")
  const alias = `${main}-alias`
  fs.symlinkSync(main, alias)
  const viaAlias = path.join(
    alias,
    path.relative(main, wt),
    "src/server/new.ts"
  )
  expect(decisionOf(alias, viaAlias)).toBe("ask")
  advanceSubTo(main, "implement")
  expect(decisionOf(alias, viaAlias)).toBeNull()
})

test("サブの worktree の中の symlink で worktree の外を指す書き込みは、人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  fs.mkdirSync(path.join(main, "src"), { recursive: true })
  fs.symlinkSync(path.join(main, "src"), path.join(wt, "mainsrc"))
  const out = hook(main, "Write", path.join(wt, "mainsrc/x.ts"))
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/worktree の外を指しています/)
})

test("Workflow の待ちの間の確認は、メインの作業ツリーの外への書き込みに当てない", () => {
  const { main } = setupWorkflowRun()
  patchState(main, (s) => {
    s.waits = [
      {
        id: "workflow-1-1",
        purpose: "サブ intent の実装",
        phase: "workflow",
        startedAt: "2026-12-09T00:00:00.000Z"
      }
    ]
  })
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gw-outside-"))
  expect(decisionOf(main, path.join(outside, "note.md"))).toBeNull()
})

test("フェーズを始める前のサブの worktree では、intent 文書の置き場への書き込みも人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  expect(decisionOf(main, path.join(wt, "docs/intents/x.md"))).toBe("ask")
})

test("worktree と名前の先頭が同じ別のディレクトリは、サブの worktree と見なさない", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "design")
  // `<サブの worktree>x` は、サブの worktree の外である
  expect(decisionOf(main, `${wt}x/src/a.ts`)).toBeNull()
})

test("指す先の無い symlink を通る書き込みは、人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  fs.symlinkSync(
    path.join(main, "src/new-in-main.ts"),
    path.join(wt, "dangling.ts")
  )
  const out = hook(main, "Write", path.join(wt, "dangling.ts"))
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/指す先の無い symlink/)
})

test("Workflow の待ちの間の確認は、cwd とパスの片方だけが symlink の別名でも当たる", () => {
  const { main } = setupWorkflowRun()
  patchState(main, (s) => {
    s.waits = [
      {
        id: "workflow-1-1",
        purpose: "サブ intent の実装",
        phase: "workflow",
        startedAt: "2026-12-09T00:00:00.000Z"
      }
    ]
  })
  const alias = `${main}-alias`
  fs.symlinkSync(main, alias)
  expect(decisionOf(alias, path.join(main, "src/z.ts"))).toBe("ask")
  expect(decisionOf(main, path.join(alias, "src/z.ts"))).toBe("ask")
})

test("フェーズを始める前のサブの worktree では、intent 文書と同じパスへの書き込みも人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  expect(decisionOf(main, path.join(wt, SUB_INTENT))).toBe("ask")
  expect(
    decisionOf(main, path.join(wt, "docs/intents/2026-09-27-demo.md"))
  ).toBe("ask")
})

test("親の intent 文書と同じ名前の、指す先の無い symlink への書き込みも人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  const link = path.join(wt, "docs/intents/2026-09-27-demo.md")
  fs.mkdirSync(path.dirname(link), { recursive: true })
  fs.rmSync(link, { force: true })
  fs.symlinkSync(path.join(main, "src/out.ts"), link)
  expect(decisionOf(main, link)).toBe("ask")
})

test("symlink の後ろに .. を書いたパスへの書き込みは、人に確かめる", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "implement")
  fs.mkdirSync(path.join(main, "src/inner"), { recursive: true })
  fs.symlinkSync(path.join(main, "src/inner"), path.join(wt, "s"))
  const out = hook(main, "Write", `${wt}/s/../escaped.ts`)
  expect(out?.permissionDecision).toBe("ask")
  expect(out?.permissionDecisionReason).toMatch(/\.\. を含みます/)
})

test("親が人の判断を待つ間も、サブの worktree への書き込みをサブの state で判定する", () => {
  const { main, wt } = setupWorkflowRun()
  advanceSubTo(main, "review")
  patchState(main, (s) => {
    s.status = "awaiting_human"
  })
  expect(decisionOf(main, path.join(wt, "src/server/a.ts"))).toBe("ask")
  // メインの作業ツリーへの書き込みは、今までどおり止めない
  expect(decisionOf(main, "src/x.ts")).toBeNull()
})
