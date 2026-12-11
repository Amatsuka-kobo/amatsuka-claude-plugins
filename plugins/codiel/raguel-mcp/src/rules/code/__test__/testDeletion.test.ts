import { describe, expect, it } from "vitest"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import { testDeletionRule } from "../testDeletion.js"
import { deletedFileDiff, fileDiff, renameDiff } from "./helpers/diff.js"

function check(content: string) {
  return testDeletionRule.check(makeArtifact({ content }), makeCtx())
}

describe("testDeletionRule のファイルの削除", () => {
  it.each([
    "src/foo.test.ts",
    "src/foo.spec.js",
    "__tests__/foo.ts",
    "pkg/store/foo_test.go",
    "app/test_api.py",
    "tests/helpers.py",
    "src/test/java/com/x/FooTest.java"
  ])("%s の削除を ask にする(所見 A11)", (path) => {
    const findings = check(deletedFileDiff(path, ["x"]))
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("ask")
    expect(findings[0].evidence?.path).toBe(path)
  })

  it("通常ファイルの削除では出さない", () => {
    expect(check(deletedFileDiff("src/foo.ts", ["x"]))).toEqual([])
  })

  it("テストのパスから通常のパスへ移す名前の変更を削除とみなす(W4R1-01)", () => {
    const findings = check(renameDiff("src/foo.test.ts", "src/foo.ts"))
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("ask")
    expect(findings[0].evidence?.path).toBe("src/foo.test.ts")
    expect(findings[0].message).toContain("src/foo.test.ts → src/foo.ts")
  })

  it("テストのパスの中での名前の変更と、テストのパスへ移す変更では出さない", () => {
    expect(check(renameDiff("src/foo.test.ts", "src/bar.test.ts"))).toEqual([])
    expect(check(renameDiff("src/foo.ts", "src/foo.test.ts"))).toEqual([])
  })
})

describe("testDeletionRule の skip 化", () => {
  it.each([
    ["src/foo.test.ts", "it.skip('broken', () => {})"],
    ["src/foo.test.ts", "xdescribe('group', () => {})"],
    ["test_foo.py", "@pytest.mark.skip(reason='flaky')"],
    ["test_foo.py", "@unittest.skip('later')"],
    ["test_foo.py", "@unittest.skipIf(sys.platform == 'win32', 'x')"],
    ["foo_test.go", '\tt.Skip("flaky")'],
    ["foo_test.go", "\tt.SkipNow()"],
    ["FooTest.java", "  @Disabled"]
  ])("%s の %s を出す(所見 A11)", (path, line) => {
    const findings = check(fileDiff(path, [line]))
    expect(findings).toHaveLength(1)
    expect(findings[0].evidence?.line).toBe(6)
  })

  it.each([
    ["src/lib.ts", "const r = xit(5)"],
    ["src/lib.ts", "xdescribe('x')"],
    ["pkg/store/store.go", '\tt.Skip("flaky")'],
    ["test-utils.ts", "const r = xit(5)"]
  ])("テストファイルでない %s の %s は出さない", (path, line) => {
    expect(check(fileDiff(path, [line]))).toEqual([])
  })

  it("テストファイルへの it.skip( の追加は出す", () => {
    expect(
      check(fileDiff("src/foo.test.ts", ["  it.skip('a', () => {})"]))
    ).toHaveLength(1)
  })

  it("通常の追加行では出さない", () => {
    expect(
      check(fileDiff("src/foo.test.ts", ["it('works', () => {})"]))
    ).toEqual([])
  })
})
