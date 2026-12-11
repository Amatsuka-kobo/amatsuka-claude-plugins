import { describe, expect, it } from "vitest"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import { destructiveOpsRule } from "../destructiveOps.js"
import { fileDiff } from "./helpers/diff.js"

function sev(path: string, ...lines: string[]): string[] {
  return destructiveOpsRule
    .check(makeArtifact({ content: fileDiff(path, lines) }), makeCtx())
    .map((f) => f.severity)
}

describe("destructive-ops: シェルの SQL クライアントの TRUNCATE(PR #394 の再レビュー)", () => {
  it.each([
    ['psql -c "TRUNCATE a;"'],
    ['psql -c "TRUNCATE output;"'],
    ['psql -c "TRUNCATE text, users;"'],
    ['mysql -e "TRUNCATE a"'],
    ['psql -c "truncate a;"'],
    ["psql -c 'truncate text, users;'"],
    ['mysql -e "truncate output"'],
    ['psql -c "truncate users cascade"']
  ])("文の形 %s は stop(大文字は散文の語でも落とさない)", (line) => {
    expect(sev("scripts/a.sh", line)).toEqual(["stop"])
  })

  it.each([
    ["TRUNCATE it;"],
    ["TRUNCATE the_logs;"],
    ["truncate it;"]
  ])("psql のヒアドキュメントの中の %s は stop", (line) => {
    expect(sev("scripts/a.sh", "psql <<EOF", line, "EOF")).toEqual(["stop"])
  })

  it.each([
    ['echo "mysql: truncate logs now"'],
    ['psql -c "select 1" # truncate old rows'],
    ["psql -c 'select 1' # truncate logs"],
    ['echo "psql: truncate the cache"']
  ])("散文・行末のコメント %s は出さない", (line) => {
    expect(sev("scripts/a.sh", line)).toEqual([])
  })

  it("psql のヒアドキュメントの中の SQL のコメント行は読まない", () => {
    expect(
      sev("scripts/a.sh", "psql <<EOF", "-- truncate old rows", "EOF")
    ).toEqual([])
    expect(
      sev("scripts/a.sh", "psql <<EOF", "  -- truncate users", "EOF")
    ).toEqual([])
  })

  it("clap の引数の定義は、Command::new の後でも実行の呼び出しにしない", () => {
    expect(
      sev(
        "src/a.rs",
        'Command::new("app")',
        '  .arg(Arg::new("x").help("never run rm -rf /"))'
      )
    ).toEqual(["ask"])
    expect(
      sev("src/a.rs", 'Command::new("app")', '  .arg(x.help("rm -rf /"))')
    ).toEqual(["stop"])
    expect(sev("src/a.rs", 'Command::new("sh")', '  .arg("rm -rf /")')).toEqual(
      ["stop"]
    )
  })
})
