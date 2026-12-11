import { describe, expect, it } from "vitest"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import { destructiveOpsRule } from "../destructiveOps.js"
import { fileDiff } from "./helpers/diff.js"

/** 追加行だけの diff の重大度の一覧 */
function sev(path: string, ...lines: string[]): string[] {
  return destructiveOpsRule
    .check(makeArtifact({ content: fileDiff(path, lines) }), makeCtx())
    .map((f) => f.severity)
}

/** 文脈行(" "始まり)と追加行("+"始まり)を、書いたとおりに 1 つの hunk にした diff の重大度の一覧 */
function sevMixed(path: string, lines: string[]): string[] {
  const added = lines.filter((l) => l.startsWith("+")).length
  const content = [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${lines.length - added} +1,${lines.length} @@`,
    ...lines
  ].join("\n")
  return destructiveOpsRule
    .check(makeArtifact({ content }), makeCtx())
    .map((f) => f.severity)
}

describe("destructive-ops: 複数行の引数(Issue #382)", () => {
  it("継続行は実行される文脈で、3 行目以降も stop", () => {
    expect(
      sev("src/a.ts", 'spawnSync("sh", [', '"-c",', '"rm -rf /",', "])")
    ).toEqual(["stop"])
    expect(
      sev("src/a.ts", "execSync(", '  "x",', '  "y",', '  "git push --force",')
    ).toEqual(["stop"])
  })

  it("閉じ括弧の後ろと 11 行目以降は実行される文脈にしない", () => {
    expect(
      sev("src/a.ts", 'spawnSync("sh", [', '"-c"', "])", '"rm -rf /"')
    ).toEqual(["ask"])
    expect(
      sev("src/a.ts", "execSync(", ...Array(10).fill("x,"), '"rm -rf /"')
    ).toEqual(["ask"])
  })

  it("文脈行や別の hunk を挟んだら連結しない", () => {
    expect(sevMixed("src/a.ts", ["+execSync(", " x,", '+"rm -rf /"'])).toEqual([
      "ask"
    ])
    const content = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1111111..2222222 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,0 +1,1 @@",
      "+execSync(",
      "@@ -9,0 +10,1 @@",
      '+"rm -rf /"'
    ].join("\n")
    const found = destructiveOpsRule.check(makeArtifact({ content }), makeCtx())
    expect(found.map((f) => f.severity)).toEqual(["ask"])
  })
})

describe("destructive-ops: 呼び出しの後ろの連鎖(Issue #382)", () => {
  it.each([
    'execSync("rm -rf /")?.toString()',
    'execSync("rm -rf /").trim().length',
    'execSync("rm -rf $DIR")?.toString().trim()',
    'execSync("git push --force")?.toString()',
    'execSync("git push --force").trim().length'
  ])("%s は stop", (line) => {
    expect(sev("src/a.ts", line)).toEqual(["stop"])
  })

  it("rm の対象の /.git は連鎖とみなさず出さない", () => {
    expect(sev("scripts/a.sh", "rm -rf /.git")).toEqual([])
  })

  it("長い連鎖でも判定は変わらない", () => {
    const line = `execSync("rm -rf /")${".a()".repeat(1000)}`
    expect(sev("src/a.ts", line)).toEqual(["stop"])
  })
})

describe("destructive-ops: Java・C#・Rust と配列で渡す形(Issue #382)", () => {
  it.each([
    ["src/A.java", 'new ProcessBuilder("sh", "-c", "rm -rf /").start();'],
    ["src/A.java", 'Runtime.getRuntime().exec("git push --force");'],
    ["src/A.java", 'new ProcessBuilder("rm", "-rf", "/").start();'],
    ["src/A.cs", 'Process.Start("sh", "-c \\"rm -rf /\\"");'],
    ["src/A.cs", 'Process.Start("git", "push --force");'],
    ["src/a.rs", 'Command::new("sh").arg("-c").arg("rm -rf /").status();'],
    ["src/a.rs", 'Command::new("git").arg("push").arg("--force").status();'],
    ["src/a.rs", 'Command::new("rm").args(["-rf", "/"]).status();']
  ])("%s の %s は stop", (path, line) => {
    expect(sev(path, line)).toEqual(["stop"])
  })

  it("Rust の Command::new の複数行の連鎖も stop", () => {
    expect(
      sev(
        "src/a.rs",
        'Command::new("sh")',
        '  .arg("-c")',
        '  .arg("rm -rf /")'
      )
    ).toEqual(["stop"])
  })

  it.each([
    'spawn("rm", ["-rf", "/"])',
    'execFileSync("git", ["push", "--force"])',
    'subprocess.run(["rm","-rf","/"])',
    "spawnSync('git', ['push', '-f', 'origin'])"
  ])("配列で渡す形 %s は空白で連結して判定し stop", (line) => {
    expect(sev("src/a.ts", line)).toEqual(["stop"])
  })

  it.each([
    'spawn("rm", ["-rf", "./dist"])',
    'execFileSync("git", ["push", "--force-with-lease"])',
    'spawn("git", ["push", "origin", "main"])',
    'const args = ["rm", "-rf", "/"]'
  ])("安全な配列と実行でない配列 %s は出さない", (line) => {
    expect(sev("src/a.ts", line)).toEqual([])
  })

  it("コード以外のファイルの配列の形も stop", () => {
    expect(sev("docker-compose.yml", '  command: ["rm", "-rf", "/"]')).toEqual([
      "stop"
    ])
  })
})

describe("destructive-ops: 小文字の truncate(Issue #382)", () => {
  it.each([
    ["scripts/db.sh", 'psql -c "truncate users"'],
    ["scripts/db.sh", "mysql -e 'truncate users;'"],
    ["scripts/db.sh", 'sqlite3 app.db "truncate users;"'],
    ["ci.yml", '  run: psql -c "truncate users;"']
  ])("%s の %s は stop", (path, line) => {
    expect(sev(path, line)).toEqual(["stop"])
  })

  it("ヒアドキュメントの中は stop、外は出さない", () => {
    expect(
      sev("scripts/db.sh", "psql <<EOF", "truncate users;", "EOF")
    ).toEqual(["stop"])
    expect(
      sev(
        "ci.yml",
        "  run: |",
        "    mysql <<-'SQL'",
        "    truncate users;",
        "    SQL"
      )
    ).toEqual(["stop"])
    expect(
      sev("scripts/db.sh", "cat <<EOF", "x", "EOF", "truncate users;")
    ).toEqual([])
    expect(sev("scripts/db.sh", "cat <<<EOF", "truncate users;")).toEqual([])
    expect(
      sevMixed("scripts/db.sh", ["+cat <<EOF", " x", "+truncate users;"])
    ).toEqual([])
  })

  it.each([
    ["web/a.html", '<p class="truncate w-full">x</p>'],
    ["web/a.css", "  @apply truncate;"],
    ["scripts/a.sh", "truncate -s 0 logfile;"],
    ["ci.yml", "  run: truncate logs;"]
  ])("Tailwind・コマンドの %s の %s は今までどおり出さない", (path, line) => {
    expect(sev(path, line)).toEqual([])
  })
})

describe("destructive-ops: f-string と git のオプション(Issue #382)", () => {
  it.each([
    'os.system(f"rm -rf {d}/")',
    'subprocess.run(f"rm -rf {target_dir}", shell=True)',
    "os.system(f'rm -rf {self.root}/')",
    'os.system(rf"rm -rf {d}")'
  ])("%s の補間は変数展開で stop", (line) => {
    expect(sev("src/a.py", line)).toEqual(["stop"])
  })

  it.each([
    'os.system(f"rm -rf ./{d}/")',
    'os.system("rm -rf {d}/")'
  ])("先頭が変数でない・f-string でない %s は出さない", (line) => {
    expect(sev("src/a.py", line)).toEqual([])
  })

  it.each([
    "git -C dir push --force origin main",
    "git -c x=y push -f",
    "git --no-pager push --force",
    "git -C ../x -c a=b push origin +main",
    'execSync("git -C dir push --force")'
  ])("%s は stop", (line) => {
    expect(sev("src/a.ts", line)).toEqual(["stop"])
  })

  it.each([
    "git -C dir push origin main",
    "git -C dir push --force-with-lease",
    "git -c x=y status -f",
    "git -C dir pull --force"
  ])("強制でない・push でない %s は出さない", (line) => {
    expect(sev("src/a.ts", line)).toEqual([])
  })
})

describe("destructive-ops: 病的な入力(Issue #382)", () => {
  const N = 200_000
  const cases: [string, string, string][] = [
    ["trimEnd の呼び出しの連鎖", "a.sh", `rm -rf $X${".a(".repeat(N / 3)}`],
    ["trimEnd の閉じ括弧", "a.sh", `rm -rf /${")".repeat(N)}`],
    ["trimEnd の連鎖", "a.sh", `rm -rf $X${".a()".repeat(N / 4)}`],
    ["bare の末尾の引用符", "a.sh", `rm -rf ${'"'.repeat(N)}a`],
    ["findForcePush の短いオプション", "a.sh", `git push -${"f".repeat(N)}1`],
    [
      "findForcePush の git と push の間",
      "a.sh",
      `git ${"-c ".repeat(N / 3)}x`
    ],
    ["findForcePush の繰り返し", "a.sh", "git push ".repeat(N / 9)],
    ["閉じない正規表現リテラル", "a.ts", `x = /[${"/[".repeat(N / 2)}`],
    ["閉じない正規表現の繰り返し", "a.ts", `x = ${"(/a".repeat(N / 3)}`],
    ["スラッシュの連続", "a.ts", `x = a ${"/ a ".repeat(N / 4)}`],
    ["開き括弧の連続", "a.ts", `execSync${"(".repeat(N)}`],
    ["配列の連結", "a.ts", `spawn(${'"a",'.repeat(N / 4)}`],
    ["f-string の補間", "a.py", `f"rm -rf {a${"b".repeat(N)}`],
    ["ヒアドキュメントの記号", "a.sh", `cat ${"<<".repeat(N / 2)}`],
    ["git -c の繰り返し", "a.sh", "git -c ".repeat(N / 7)],
    ["git --a の繰り返し", "a.sh", "git --a ".repeat(N / 8)],
    ["git -x の繰り返し", "a.sh", "git -x ".repeat(N / 7)],
    ["git -C の引用符", "a.sh", `git ${'-C "a '.repeat(N / 7)}`],
    ["git の繰り返し", "a.sh", "git ".repeat(N / 4)],
    ["算術展開の繰り返し", "a.sh", "$(( a << b ".repeat(N / 11)],
    ["f-string の繰り返し", "a.py", 'os.system(f"'.repeat(N / 13)]
  ]

  it.each(cases)("%s は 20 万文字でも 100ms 未満", (name, path, line) => {
    const t = performance.now()
    sev(path, line, line)
    expect(performance.now() - t, name).toBeLessThan(100)
  })
})
