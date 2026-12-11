import { describe, expect, it } from "vitest"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import { destructiveOpsRule } from "../destructiveOps.js"
import { fileDiff } from "./helpers/diff.js"

function sev(path: string, ...lines: string[]): string[] {
  return destructiveOpsRule
    .check(makeArtifact({ content: fileDiff(path, lines) }), makeCtx())
    .map((f) => f.severity)
}

describe("destructive-ops: 新しい誤検知を出さない(PR #394 のレビュー)", () => {
  it.each([
    ["scripts/a.sh", 'echo "install mysql and truncate the cache"'],
    ["ci.yml", "  # psql, truncate nothing"],
    ["scripts/a.sh", "# psql <<EOF truncate users;"],
    ["scripts/a.sh", "cat <<EOF", "psql truncate users;", "EOF"]
  ])("文章の中の truncate は出さない: %s %s", (path, ...lines) => {
    expect(sev(path, ...lines)).toEqual([])
  })

  it("psql 以外のヒアドキュメントの中は出さず、psql の行のヒアドキュメントの中は stop", () => {
    expect(sev("scripts/a.sh", "cat <<EOF", "truncate users;", "EOF")).toEqual(
      []
    )
    expect(
      sev("scripts/a.sh", "psql -d x <<'EOF'", "truncate users;", "EOF")
    ).toEqual(["stop"])
    expect(
      sev("scripts/a.sh", "psql -d x <<EOF", "truncate the cache;", "EOF")
    ).toEqual([])
  })

  it("算術展開の << はヒアドキュメントにしない", () => {
    expect(sev("scripts/a.sh", "x=$((a << b))", "truncate users;")).toEqual([])
    expect(sev("scripts/a.sh", "(( x << y ))", "truncate users;")).toEqual([])
  })

  it.each([
    ["src/a.rs", '.arg(Arg::new("x").help("never run rm -rf /"))', "ask"],
    ["src/a.tsx", 'args("truncate w-full")', undefined],
    ["src/a.ts", 'foo.arg("truncate users")', undefined]
  ])("Command::new の無い .arg( は実行の呼び出しにしない: %s", (path, line, expected) => {
    expect(sev(path, line)).toEqual(expected ? [expected] : [])
  })

  it("Command::new が前の方にあれば .arg( は実行の呼び出し", () => {
    expect(sev("src/a.rs", 'Command::new("sh")', '  .arg("rm -rf /")')).toEqual(
      ["stop"]
    )
    expect(
      sev(
        "src/a.rs",
        'Command::new("sh")',
        ...Array(10).fill("  .x()"),
        '  .arg("rm -rf /")'
      )
    ).toEqual(["ask"])
  })

  it("汎用の run( と、引数の中のネストしたオブジェクトの継続行は stop にしない", () => {
    expect(sev("src/a.ts", "run({", '  msg: "rm -rf /",', "})")).toEqual([
      "ask"
    ])
    expect(sev("src/a.ts", "run(", "  x,", '  "rm -rf /",', ")")).toEqual([
      "ask"
    ])
    expect(
      sev("src/a.ts", "execSync(", "  x, {", '    msg: "rm -rf /",', "  })")
    ).toEqual(["ask"])
  })

  it("既知の実行の呼び出しの、ネストしていない引数は stop", () => {
    expect(
      sev(
        "src/a.py",
        "subprocess.run([",
        '  "sh", "-c",',
        '  "rm -rf /",',
        "])"
      )
    ).toEqual(["stop"])
    expect(
      sev("src/A.java", "new ProcessBuilder(", '  "sh", "-c",', '  "rm -rf /")')
    ).toEqual(["stop"])
  })

  it("f-string の補間は、実行の呼び出しの中の f リテラルだけ変数展開とみなす", () => {
    expect(sev("src/a.py", 'print(f"rm -rf {d}/")')).toEqual([])
    expect(sev("src/a.py", 'cmd = f"rm -rf {d}/"')).toEqual([])
    expect(sev("src/a.py", 'os.system("x {a}" + f"y"); rm -rf {d}/')).toEqual(
      []
    )
    expect(sev("src/a.py", 'os.system(f"rm -rf {d}/")')).toEqual(["stop"])
    expect(sev("src/a.py", 'os.system(f"""rm -rf {d}/""")')).toEqual(["stop"])
  })

  it("引用符付きで空白を含む git のオプションの値も読む", () => {
    expect(sev("scripts/a.sh", 'git -C "my dir" push -f')).toEqual(["stop"])
    expect(sev("scripts/a.sh", "git -C 'my dir' push origin main")).toEqual([])
    expect(sev("scripts/a.sh", "git status; git push --force")).toEqual([
      "stop"
    ])
  })
})
