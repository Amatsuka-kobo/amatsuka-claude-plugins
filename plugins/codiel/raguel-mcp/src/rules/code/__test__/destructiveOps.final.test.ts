import { describe, expect, it } from "vitest"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import { destructiveOpsRule } from "../destructiveOps.js"
import { fileDiff } from "./helpers/diff.js"

function sev(path: string, ...lines: string[]): string[] {
  return destructiveOpsRule
    .check(makeArtifact({ content: fileDiff(path, lines) }), makeCtx())
    .map((f) => f.severity)
}

describe("destructive-ops: PR #394 の最後の指摘", () => {
  it("S1: コメント・文字列の .help( では .arg( の行を実行の文脈から外さない", () => {
    expect(
      sev("src/a.rs", 'Command::new("sh")', '  .arg("rm -rf /") // .help(x)')
    ).toEqual(["stop"])
    expect(
      sev(
        "src/a.rs",
        'Command::new("sh")',
        '  .arg("rm -rf /"); let s = ".help(";'
      )
    ).toEqual(["stop"])
    expect(
      sev(
        "src/a.rs",
        'Command::new("sh")',
        '  .arg(h.help("a")).arg("rm -rf /")'
      )
    ).toEqual(["stop"])
  })

  it("S1: .arg(Arg::new( の形だけを実行の文脈から外す", () => {
    expect(
      sev(
        "src/a.rs",
        'Command::new("app")',
        '  .arg(Arg::new("x").long("rm -rf /"))'
      )
    ).toEqual(["ask"])
    expect(
      sev(
        "src/a.rs",
        '// .arg(Arg::new("x"))',
        'Command::new("sh")',
        '.arg("rm -rf /")'
      )
    ).toEqual(["stop"])
  })

  it("clap の 1 行形は Command::new が同じ行にあるので stop(限界)", () => {
    expect(
      sev(
        "src/a.rs",
        'Command::new("app").arg(Arg::new("x").help("never run rm -rf /"))'
      )
    ).toEqual(["stop"])
    expect(
      sev("src/a.rs", 'Command::new("sh").arg("-c").arg("rm -rf /")')
    ).toEqual(["stop"])
  })

  it.each([
    ["truncate users -- cleanup"],
    ["truncate users /* all */"],
    ["truncate users cascade -- x"]
  ])("S2: 後ろに SQL のコメントが続く文 %s は stop", (sql) => {
    expect(sev("scripts/a.sh", "psql <<EOF", sql, "EOF")).toEqual(["stop"])
    expect(sev("scripts/a.sh", `psql -c "${sql}"`)).toEqual(["stop"])
  })

  it("S3: ヒアドキュメントの中ではシェルのコメントを外さない", () => {
    expect(
      sev(
        "scripts/a.sh",
        "psql <<EOF",
        "truncate users; # not a comment",
        "EOF"
      )
    ).toEqual(["stop"])
    expect(
      sev("scripts/a.sh", "psql <<EOF", "select 1; -- truncate users", "EOF")
    ).toEqual([])
  })

  it("S3: シェルのコメントの引用符・エスケープを読む", () => {
    expect(sev("scripts/a.sh", 'psql -c "a \\" # b; truncate users"')).toEqual([
      "stop"
    ])
    expect(sev("scripts/a.sh", "psql -c x\\# truncate users;")).toEqual([
      "stop"
    ])
    expect(sev("scripts/a.sh", 'psql -c "select 1" # truncate users;')).toEqual(
      []
    )
  })

  it.each([
    ['echo "install mysql then truncate logs"'],
    ["echo install mysql then truncate logs"],
    ['echo "psql: truncate users" '],
    ["mysql is fine, truncate logs -- x"]
  ])("R1: 文の先頭でない小文字 %s は出さない", (line) => {
    expect(sev("scripts/a.sh", line)).toEqual([])
  })

  it.each([
    ['psql -c "truncate users"'],
    ["psql -c 'truncate users'"],
    ["mysql -e truncate users"],
    ['psql -c "select 1; truncate users"'],
    ['psql --command "truncate users"']
  ])("R1: 文の先頭の小文字 %s は stop", (line) => {
    expect(sev("scripts/a.sh", line)).toEqual(["stop"])
  })
})
