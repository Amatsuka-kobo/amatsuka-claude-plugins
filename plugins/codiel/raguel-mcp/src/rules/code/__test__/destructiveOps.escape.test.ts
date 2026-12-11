import { describe, expect, it } from "vitest"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import { destructiveOpsRule } from "../destructiveOps.js"
import { fileDiff } from "./helpers/diff.js"

function sev(path: string, ...lines: string[]): string[] {
  return destructiveOpsRule
    .check(makeArtifact({ content: fileDiff(path, lines) }), makeCtx())
    .map((f) => f.severity)
}

describe("destructive-ops: clap の除外の抜け道とヒアドキュメントの SQL(PR #394)", () => {
  it.each([
    ['Command::new("sh").arg("rm -rf /") // .arg(Arg::new('],
    ['Command::new("sh").arg("rm -rf /") /* .arg(Arg::new( */'],
    ['Command::new("sh").arg("rm -rf /"); x.arg(Arg::new("y"))'],
    ['Command::new("sh").arg(Arg::new("y")).arg("rm -rf /")']
  ])("clap の記述を足しても実行は stop: %s", (line) => {
    expect(sev("src/a.rs", line)).toEqual(["stop"])
  })

  it("clap の定義だけの行は、Command::new が前の行にあっても ask", () => {
    expect(
      sev(
        "src/a.rs",
        'Command::new("app")',
        '  .arg(Arg::new("x").help("never run rm -rf /"))'
      )
    ).toEqual(["ask"])
  })

  it.each([
    ["insert into t values ('a -- b'); truncate users;"],
    ['select "a -- b"; truncate users;'],
    ["select 1; /* c */ truncate users;"],
    ["select 1; /* a */ /* b */ truncate users"]
  ])("ヒアドキュメントの中の %s は stop", (sql) => {
    expect(sev("scripts/a.sh", "psql <<EOF", sql, "EOF")).toEqual(["stop"])
  })

  it.each([
    ["select 1; -- truncate users"],
    ["select 'x'; -- 'truncate users"],
    ["select 1 /* c */ truncate logs now"]
  ])("ヒアドキュメントの中の %s は出さない", (sql) => {
    expect(sev("scripts/a.sh", "psql <<EOF", sql, "EOF")).toEqual([])
  })

  it.each([
    ['psql -tc "truncate users"'],
    ["psql -Atc 'truncate users'"],
    ["psql -tc truncate users"],
    ["psql --command=truncate users"],
    ["mysql --execute=truncate users"],
    ['psql -c "/* c */ truncate users"']
  ])("文の先頭の小文字 %s は stop", (line) => {
    expect(sev("scripts/a.sh", line)).toEqual(["stop"])
  })

  it.each([
    ['echo -tc "install then truncate logs"'],
    ["psql -t truncate logs now"]
  ])("文の先頭でない小文字 %s は出さない", (line) => {
    expect(sev("scripts/a.sh", line)).toEqual([])
  })
})

describe("destructive-ops: 4回目のレビューの指摘(PR #394)", () => {
  it("閉じたブロックコメントの後ろの .arg( は実行の引数として読む", () => {
    expect(
      sev(
        "src/a.rs",
        'Command::new("sh")',
        '  .arg(Arg::new("y")) /* c */ .arg("rm -rf /")'
      )
    ).toEqual(["stop"])
  })

  it("clap の配列形 .args([Arg::new(...)]) は clap の定義として除く", () => {
    expect(
      sev(
        "src/a.rs",
        'Command::new("app")',
        '  .args([Arg::new("x").help("never run rm -rf /")])'
      )
    ).toEqual(["ask"])
  })

  it("200字を超えるブロックコメントの後ろの truncate も文の先頭として数える", () => {
    expect(
      sev(
        "scripts/a.sh",
        "psql <<EOF",
        `select 1; /* ${"x".repeat(300)} */ truncate users`,
        "EOF"
      )
    ).toEqual(["stop"])
  })

  it('`*/ truncate a"` を繰り返す20万文字の行が300ms未満で終わる', () => {
    const line = `psql -c "x" ${'*/ truncate a" '.repeat(13_400)}`
    const t = performance.now()
    sev("scripts/a.sh", line, line)
    expect(performance.now() - t).toBeLessThan(300)
  })
})
