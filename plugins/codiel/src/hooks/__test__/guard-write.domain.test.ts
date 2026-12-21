import { expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {
  advanceToImplement,
  DOMAINS,
  hook,
  patchState,
  setupRun,
  writeArchitecture
} from "./helpers/guard-write-fixtures.js"

// ---------------------------------------------------------------------------
// ドメインの境界は確かめない(#585)。1.4 までの state が domain を持っていても、
// 範囲の外への書き込みを止めない。テストの保護と run の文書の保護は残る
// ---------------------------------------------------------------------------

test("1.4 までの domain を持つ state でも、ドメインの範囲の外への書き込みを止めない", () => {
  const root = setupRun()
  advanceToImplement(root)
  writeArchitecture(root, DOMAINS)
  patchState(root, (s) => {
    s.domain = "backend"
  })
  for (const f of ["src/server/db.ts", "src/app/page.ts", "unmapped/x.ts"])
    expect(hook(root, "Write", path.join(root, f)), f).toBe(null)
})

test("ドメインマップに無い domain 名でも、外を指す ARCHITECTURE.md でも、書き込みを止めない", () => {
  const root = setupRun()
  advanceToImplement(root)
  const outside = fs.mkdtempSync(path.join(root, "..", "gw-arch-"))
  fs.writeFileSync(path.join(outside, "ARCHITECTURE.md"), "# x\n")
  fs.symlinkSync(
    path.join(outside, "ARCHITECTURE.md"),
    path.join(root, "ARCHITECTURE.md")
  )
  patchState(root, (s) => {
    s.domain = "存在しない"
  })
  expect(hook(root, "Write", path.join(root, "src/a.ts"))).toBe(null)
})

test("domain を持つ state でも、spec.md と cases.md はテストの保護で ask になる", () => {
  const root = setupRun()
  advanceToImplement(root)
  writeArchitecture(root, DOMAINS)
  patchState(root, (s) => {
    s.domain = "backend"
  })
  for (const f of ["spec.md", "cases.md"]) {
    const r = hook(
      root,
      "Edit",
      path.join(root, `docs/codiel/tests/units/x.ts/${f}`)
    )
    expect(r?.permissionDecision).toBe("ask")
    expect(r?.permissionDecisionReason).toMatch(/test-spec と test-code/)
  }
})
