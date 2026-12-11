import { describe, expect, it } from "vitest"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import { destructiveOpsRule } from "../destructiveOps.js"
import { fileDiff } from "./helpers/diff.js"

function check(path: string, lines: string[], deletions: string[] = []) {
  return destructiveOpsRule.check(
    makeArtifact({ content: fileDiff(path, lines, deletions) }),
    makeCtx()
  )
}

describe("destructiveOpsRule の検出", () => {
  it("sealed で既定は stop", () => {
    expect(destructiveOpsRule.sealed).toBe(true)
    expect(destructiveOpsRule.defaultSeverity).toBe("stop")
  })

  it.each([
    "rm -rf /",
    "rm -rf /*",
    "rm -rf ~",
    "rm -rf ~/",
    "rm -rf $HOME",
    'rm -rf "$HOME"',
    "rm -fr $BUILD_DIR/",
    'rm -rf "$TARGET_DIR"/',
    `rm -r -f \${OUT}`,
    "rm --recursive --force /",
    'execSync("rm -rf /")'
  ])("見逃しの型(所見 A4): %s を stop にする", (line) => {
    const findings = check("scripts/clean.sh", [line])
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("stop")
  })

  it.each([
    "rm -rf ./dist",
    "rm -rf node_modules",
    'rm -rf "$TMP_DIR"',
    `rm -rf "\${OUT:?}"/`,
    "rm -r $DIR",
    "rm -f /tmp/x"
  ])("安全な形 %s は出さない", (line) => {
    expect(check("scripts/clean.sh", [line])).toEqual([])
  })

  it.each([
    "git push --force origin main",
    "git push -f origin feature/foo",
    "git push origin +main",
    "git push --force-with-lease --force origin topic"
  ])("git push の強制 %s を出す(ブランチを問わない)", (line) => {
    expect(check("deploy.sh", [line])).toHaveLength(1)
  })

  it.each([
    "git push origin main",
    "git push --force-with-lease origin topic",
    "git push --force-with-lease=topic:abc123 --force-if-includes origin topic"
  ])("強制でない git push %s は出さない", (line) => {
    expect(check("deploy.sh", [line])).toEqual([])
  })

  it("git reset --hard と git clean -f の組を出し、片方だけなら出さない", () => {
    const both = check("reset.sh", [
      "git reset --hard origin/main",
      "git clean -fdx"
    ])
    expect(both).toHaveLength(1)
    expect(both[0].evidence?.line).toBe(7)
    expect(check("reset.sh", ["git reset --hard HEAD~1"])).toEqual([])
    expect(check("reset.sh", ["git clean -fd"])).toEqual([])
  })

  it.each([
    "DROP TABLE users;",
    "drop database app;",
    "TRUNCATE TABLE sessions;",
    "TRUNCATE sessions;",
    "TRUNCATE sessions, logs CASCADE;"
  ])("%s を出す", (line) => {
    expect(check("migrate.sql", [line])).toHaveLength(1)
  })

  it("文字列の truncate の関数と、SQL の文でない TRUNCATE は出さない", () => {
    expect(check("src/a.ts", ["const s = truncate(text, 10)"])).toEqual([])
    expect(check("src/a.ts", ["TRUNCATE the string"])).toEqual([])
    expect(check("src/a.ts", ["TRUNCATE the string."])).toEqual([])
  })

  it("WHERE の無い DELETE FROM を出す", () => {
    expect(check("migrate.sql", ["DELETE FROM users;"])).toHaveLength(1)
  })

  it("2 行に分けた DELETE FROM と WHERE は出さない(所見 A4 の誤検知)", () => {
    expect(
      check("migrate.sql", ["DELETE FROM users", "WHERE id = 1;"])
    ).toEqual([])
  })

  it("文末の後の WHERE は、前の DELETE の WHERE とみなさない", () => {
    const findings = check("migrate.sql", [
      "DELETE FROM users;",
      "SELECT * FROM t WHERE id = 1;"
    ])
    expect(findings).toHaveLength(1)
  })

  it("削除行では出さない", () => {
    expect(check("script.sh", ["echo done"], ["rm -rf /"])).toEqual([])
  })

  it("所見に path・line・抜粋を載せる", () => {
    const findings = check("scripts/clean.sh", ["echo start", "rm -rf ~/"])
    expect(findings[0].evidence).toEqual({
      location: "scripts/clean.sh",
      path: "scripts/clean.sh",
      line: 7,
      excerpt: "rm -rf ~/"
    })
  })
})

describe("destructiveOpsRule の引き下げ(所見 A5)", () => {
  it.each([
    ["docs/tests/units/cli/cases.md", "DELETE FROM を含む SQL を拒否する"],
    ["src/__test__/db.test.ts", 'db.run("DELETE FROM sessions")'],
    ["pkg/store_test.go", 'db.Exec("DROP TABLE users")'],
    ["tests/test_api.py", "os.system('rm -rf /')"],
    ["e2e/frontend/cleanup.ts", "git push --force origin main"],
    ["src/test/java/FooTest.java", 'jdbc.execute("TRUNCATE TABLE users")']
  ])("%s の一致は ask に下げる", (path, line) => {
    const findings = check(path, [line])
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("ask")
    expect(findings[0].message).toContain("ask に下げました")
  })

  it.each([
    "// rm -rf / はしない",
    "# git push --force は禁止",
    "/* DROP TABLE users */",
    " * TRUNCATE TABLE は使わない",
    "-- DELETE FROM sessions",
    "<!-- rm -rf ~ の例 -->"
  ])("ソースのコメント行 %s の一致は ask に下げる", (line) => {
    const findings = check("src/a.ts", [line])
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("ask")
  })

  it("リテラルの外の一致は stop のまま", () => {
    const findings = check("src/db.ts", ["git push --force"])
    expect(findings[0].severity).toBe("stop")
  })
})

const sev = (path: string, ...lines: string[]) =>
  check(path, lines).map((f) => f.severity)

describe("destructiveOpsRule のリテラル(Issue #347)", () => {
  it.each([
    "const FORBIDDEN = /DROP TABLE/i",
    "const re = /rm\\s+-rf\\s+\\//",
    'if (/DELETE FROM/.test(sql)) return "WHERE が無い"'
  ])("コードの正規表現リテラル %s は出さない", (line) => {
    expect(check("src/rules.ts", [line])).toEqual([])
  })

  it.each([
    'const msg = "TRUNCATE TABLE は使えません"',
    "const m = 'git push --force は禁止'",
    "throw new Error(`DROP DATABASE を拒否`)",
    'const s = "TRUNCATE the string"',
    'const q = "DROP TABLE users"; db.query(q)',
    'const q = "DELETE FROM users"',
    'const a = "x" + "DROP TABLE users"'
  ])("コードの文字列リテラル %s は ask にする", (line) => {
    expect(sev("src/rules.ts", line)).toEqual(["ask"])
  })

  it.each([
    'db.query("DROP TABLE users")',
    'await pool.execute("TRUNCATE TABLE sessions")',
    "await sql`DROP DATABASE app`",
    "await prisma.$executeRaw`DROP TABLE users`",
    'await prisma.$executeRawUnsafe("DROP TABLE users")',
    'await knex.raw("DROP TABLE users")',
    'conn.exec("DELETE FROM users;")',
    'cursor.EXECUTE("DROP TABLE users")',
    'db.query("SELECT 1", "x" + "DROP TABLE users")',
    'db.query("TRUNCATE sessions")',
    'op.execute("DROP TABLE users")'
  ])("実行する呼び出しの SQL %s は ask にする", (line) => {
    expect(sev("src/db.ts", line)).toEqual(["ask"])
  })

  it('Ruby の execute "TRUNCATE users" は ask にする', () => {
    expect(sev("db/migrate/001.rb", 'execute "TRUNCATE users"')).toEqual([
      "ask"
    ])
  })

  it.each([
    "os.system('git push --force origin main')",
    'exec("git push --force origin main")',
    "execSync('echo x && git push -f')",
    'spawn("sh", ["-c", "rm -rf /"])',
    'execFileSync("sh", ["-c", "rm -rf ~"])',
    'execSync("rm -rf $DIR")',
    'subprocess.run("rm -rf /", shell=True)',
    'const cmd = "x"; execSync("rm -rf /")',
    "await $`git push --force origin main`",
    'git push "--force" origin main'
  ])("実行する呼び出しの取り消せない操作 %s は stop のまま", (line) => {
    expect(sev("src/a.js", line)).toEqual(["stop"])
  })

  it("Ruby のバッククォートは実行とみなし stop のまま", () => {
    expect(sev("src/a.rb", "`rm -rf /`")).toEqual(["stop"])
  })

  it("リテラルの外の実行形と、1 行に複数ある一致のうち最も重い判定を採る", () => {
    expect(sev("src/a.ts", "git push --force")).toEqual(["stop"])
    expect(sev("src/a.ts", 'const a = "x"; git push --force')).toEqual(["stop"])
    expect(
      sev("src/a.ts", 'log("git push --force"); git push --force')
    ).toEqual(["stop"])
    expect(sev("src/a.ts", "it's x; git push --force")).toEqual(["stop"])
  })

  it.each([
    ["package.json", '  "clean": "rm -rf /"'],
    ["package.json", '  "push": "git push --force origin main"'],
    [".gitlab-ci.yml", "  - git push --force origin main"],
    [".gitlab-ci.yml", '  - "git push --force origin main"'],
    ["docker-compose.yml", '  command: "rm -rf /"'],
    ["Taskfile.yml", '  cmds: ["rm -rf /"]'],
    ["justfile", "\tgit push --force"],
    ["scripts/run.zsh", "git push --force"],
    ["db/drop.sql", "DROP TABLE users;"],
    ["db/q.sql", "SELECT 'x'; DROP TABLE users;"],
    ["scripts/clean.sh", 'rm -rf "$HOME"'],
    ["scripts/clean.sh", "echo 'x'; rm -rf /"],
    ["scripts/x.sh", 'echo "git push --force"'],
    ["Makefile", "\tgit push --force origin main"],
    ["Dockerfile", 'RUN "rm -rf /"'],
    [".github/workflows/ci.yml", "      run: git push --force origin main"]
  ])("許可リスト外のファイル %s の %s はリテラルでも stop", (path, line) => {
    expect(sev(path, line)).toEqual(["stop"])
  })

  it.each([
    ["a.sql", "TRUNCATE sessions"],
    ["a.sql", 'TRUNCATE "users"'],
    ["db/migrate.sql", "TRUNCATE users CASCADE"],
    ["src/a.ts", "TRUNCATE sessions;"],
    ["src/a.ts", "TRUNCATE users CASCADE;"],
    ["src/a.ts", "truncate table sessions"]
  ])("TRUNCATE の文 %s の %s は stop", (path, line) => {
    expect(sev(path, line)).toEqual(["stop"])
  })

  it("複数行にまたがるテンプレートの中身は、リテラルの外として stop", () => {
    expect(sev("src/a.ts", "const q = `", "DROP TABLE users", "`")).toEqual([
      "stop"
    ])
  })

  it.each([
    ["src/a.ts", ["const q = `", "TRUNCATE sessions", "`"]],
    ["src/a.py", ['cur.execute("""', "TRUNCATE sessions", '""")']],
    ["db/m.rb", ["execute <<-SQL", "TRUNCATE sessions", "SQL"]]
  ])("コードのファイルの複数行の文字列・文の形の TRUNCATE %s は素通りさせず ask", (path, lines) => {
    expect(sev(path, ...lines)).toEqual(["ask"])
  })

  it.each([
    "TRUNCATE the string",
    "TRUNCATE a table of",
    "TRUNCATE this value to 10",
    "TRUNCATE long text"
  ])("コードのファイルの散文 %s は出さない", (line) => {
    expect(sev("src/a.ts", line)).toEqual([])
  })

  it.each([
    ["web/a.html", '<p class="truncate w-full">x</p>'],
    ["web/a.css", "  @apply truncate;"],
    ["package.json", '  "description": "truncate long names"'],
    ["ci.yml", "  note: truncate output"],
    ["scripts/a.sh", "truncate logfile"],
    ["src/a.ts", "truncate logfile"]
  ])("小文字の truncate %s は出さない", (path, line) => {
    expect(sev(path, line)).toEqual([])
  })

  it.each([
    ["a.sql", "truncate users;"],
    ["a.sql", "truncate table users"],
    ["a.sql", "truncate users"],
    ["a.sql", "truncate a_table cascade"],
    ["src/a.ts", "truncate table users"],
    ["src/a.ts", "TRUNCATE users CASCADE"],
    ["src/a.ts", "TRUNCATE the_logs;"],
    ["src/a.ts", "TRUNCATE a_table CASCADE"],
    ["src/a.ts", "TRUNCATE a_table RESTART IDENTITY"],
    ["ci.yml", "TRUNCATE users RESTRICT"]
  ])("TRUNCATE の文の形 %s の %s は、散文の語より先に数えて stop", (path, line) => {
    expect(sev(path, line)).toEqual(["stop"])
  })

  it.each([
    'db.query("truncate sessions")',
    'conn.execute("truncate sessions")'
  ])("実行される文脈の小文字の緩い形 %s は ask", (line) => {
    expect(sev("src/a.ts", line)).toEqual(["ask"])
  })

  it("実行されない文脈の小文字の緩い形と散文は出さない", () => {
    expect(sev("src/a.tsx", '<p className="truncate text-sm">x</p>')).toEqual(
      []
    )
    expect(sev("src/a.ts", "TRUNCATE the string")).toEqual([])
  })

  it.each([
    ["web/a.css", "  @apply truncate hidden;"],
    ["web/a.vue", "  @apply truncate hidden;"],
    ["web/a.html", "  @apply truncate hidden;"],
    ["scripts/a.sh", "truncate logfile;"],
    ["src/a.ts", "truncate foo;"],
    ["a.yml", "  run: truncate logs;"],
    ["src/a.ts", "truncate a_table cascade"]
  ])("小文字の文の形に見える %s の %s は、実行されない文脈では出さない", (path, line) => {
    expect(sev(path, line)).toEqual([])
  })

  it.each([
    'execSync("git push --force").toString()',
    "os.popen('git push --force').read()",
    'execSync("git push --force"+x)',
    "git push --force>/dev/null",
    "git push --force#c",
    'execSync("rm -rf /").toString()',
    "git push -f>/dev/null"
  ])("force push・再帰削除の後ろに続きがあっても %s は stop", (line) => {
    expect(sev("src/a.ts", line)).toEqual(["stop"])
  })

  it.each([
    "git push --force-with-lease",
    'execSync("git push --force-with-lease").toString()',
    "git push --force-if-includes --force-with-lease"
  ])("%s は出さない", (line) => {
    expect(sev("src/a.ts", line)).toEqual([])
  })

  it("実行の呼び出しの折り返しも実行される文脈とみなす", () => {
    expect(sev("src/a.ts", "execSync(", '  "rm -rf /",', ")")).toEqual(["stop"])
    expect(sev("src/a.ts", "spawn", '("git push --force")')).toEqual(["stop"])
  })

  it("行の数が多くても各形が 100ms 未満で終わる(N=4000)", () => {
    const N = 4000
    const rep = (u: string) => u.repeat(N)
    const cases: [string, string[]][] = [
      ["a.ts", [rep("DROP TABLE x ")]],
      ["a.ts", [`x = "${rep("DROP TABLE x ")}"`]],
      ["a.ts", [rep("TRUNCATE a; ")]],
      ["a.ts", [`x = "${rep("TRUNCATE a; ")}"`]],
      ["a.ts", [rep("DELETE FROM t ")]],
      ["a.ts", [rep('DROP TABLE x "')]],
      ["a.sh", [rep("git reset ")]],
      ["a.ts", [`${rep("\"a\" 'b' `c` ")}DROP TABLE x`]]
    ]
    for (const [path, lines] of cases) {
      const t = performance.now()
      check(path, lines)
      expect(
        performance.now() - t,
        `${path} ${lines[0].slice(0, 20)}`
      ).toBeLessThan(100)
    }
  })

  it("コード以外のファイルの TRUNCATE users は stop", () => {
    expect(sev("ci.yml", "TRUNCATE users")).toEqual(["stop"])
  })

  it.each([
    ['system "rm -rf /"', "src/a.rb"],
    ['exec "git push --force origin main"', "src/a.rb"],
    ['shell_exec("rm -rf /");', "src/a.php"],
    ['passthru("rm -rf /");', "src/a.php"],
    ['proc_open("rm -rf /", $d, $p);', "src/a.php"],
    ["`rm -rf /`", "src/a.php"],
    ["await sh`rm -rf /`", "src/a.mts"],
    ["await execa`git push --force`", "src/a.cts"]
  ])("実行の形 %s は stop のまま(%s)", (line, path) => {
    expect(sev(path, line)).toEqual(["stop"])
  })

  it("拡張子 .mts・.cts でも正規表現リテラルを区別する", () => {
    expect(sev("src/a.mts", "const r = /DROP TABLE/i")).toEqual([])
    expect(sev("src/a.cts", 'const m = "TRUNCATE the string"')).toEqual(["ask"])
  })

  it("DELETE FROM は 1 行に複数あれば文ごとに WHERE を確かめる", () => {
    expect(
      sev("db/a.sql", "DELETE FROM a WHERE id = 1; DELETE FROM b;")
    ).toEqual(["stop"])
    expect(
      sev("db/a.sql", "DELETE FROM a WHERE id = 1; DELETE FROM b WHERE x = 1;")
    ).toEqual([])
  })

  it("reset --hard と clean -f の組は、すべての一致を見る", () => {
    const findings = check("reset.sh", [
      "git reset --hard x; git clean -fd",
      "git reset --hard y"
    ])
    expect(findings).toHaveLength(1)
    expect(findings[0].evidence?.line).toBe(7)
  })

  it.each([
    "src/fixtures/seed.sql",
    "testdata/drop.sql",
    "pkg/testing/db.sql",
    "src/__mocks__/db.sql",
    "src/__fixtures__/db.sql",
    "src/testing/db.ts",
    "src/fixtures/a.ts"
  ])("テスト用のパス %s は ask に下げる", (path) => {
    expect(sev(path, "DROP TABLE users;")).toEqual(["ask"])
  })
})

/** 文脈行(" "始まり)と追加行("+"始まり)を、書いたとおりに 1 つの hunk にした diff */
function hunkDiff(path: string, lines: string[]): string {
  const added = lines.filter((l) => l.startsWith("+")).length
  return [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${lines.length - added} +1,${lines.length} @@`,
    ...lines
  ].join("\n")
}

function sevs(path: string, lines: string[]): string[] {
  return destructiveOpsRule
    .check(makeArtifact({ content: hunkDiff(path, lines) }), makeCtx())
    .map((f) => f.severity)
}

describe("destructiveOpsRule の許可設定(Issue #381)", () => {
  const SETTINGS = ".claude/settings.json"
  const RM = '"Bash(rm -rf /)"'
  const PUSH = '"Bash(git push --force *)"'

  it.each([
    ".claude/settings.json",
    ".claude/settings.local.json",
    "home/.claude/settings.json",
    ".CLAUDE/Settings.JSON",
    "C:\\Users\\a\\.claude\\settings.json"
  ])("%s の deny の要素は数えない", (path) => {
    expect(sevs(path, [' "deny": [', `+  ${RM},`, `+  ${PUSH}`, " ]"])).toEqual(
      []
    )
  })

  it("ask の配列の要素と 1 行の deny・ask は数えない", () => {
    expect(sevs(SETTINGS, [' "ask": [', `+  ${RM}`, " ]"])).toEqual([])
    expect(sevs(SETTINGS, [`+"deny": [${RM}, ${PUSH}],`])).toEqual([])
    expect(sevs(SETTINGS, [`+"ask": [${PUSH}]`])).toEqual([])
  })

  it("allow への追加は今までどおり stop にする", () => {
    expect(sevs(SETTINGS, [' "allow": [', `+  ${RM},`, " ]"])).toEqual(["stop"])
    expect(sevs(SETTINGS, [`+"allow": [${PUSH}],`])).toEqual(["stop"])
  })

  it("配列を閉じた後の要素の形の行は、deny の要素とみなさない", () => {
    expect(
      sevs(SETTINGS, [
        ' "deny": [',
        ' "Bash(a)"',
        " ],",
        ' "allow": [',
        `+  ${RM}`
      ])
    ).toEqual(["stop"])
  })

  it("キーが hunk に見えない要素は ask に下げる", () => {
    expect(sevs(SETTINGS, [`+  ${RM},`])).toEqual(["ask"])
  })

  it.each([
    ['"Bash(a)", "command": "rm -rf /"'],
    ['"allow": ["Bash(a)"], "hooks": {"x": "rm -rf /"}'],
    ['"deny": ["Bash(a)"], "command": "rm -rf /"'],
    ['"command": "rm -rf /"'],
    ['{"type":"command","command":"rm -rf /"}']
  ])("要素とみなさない行 %s は数える", (line) => {
    expect(sevs(SETTINGS, [' "deny": [', `+  ${line}`, " ]"])).toEqual(["stop"])
  })

  it("要素の中のエスケープした引用符は 1 つの文字列として扱う", () => {
    expect(
      sevs(SETTINGS, [
        ' "deny": [',
        '+  "Bash(echo \\") ; rm -rf / ; echo (\\")",',
        " ]"
      ])
    ).toEqual([])
  })

  it("設定ファイル以外の JSON の同じ形の行は stop にする", () => {
    expect(sevs("evals/cases.json", [' "deny": [', `+  ${RM}`, " ]"])).toEqual([
      "stop"
    ])
  })

  it("要素を一致から外しても、隣の行の判定の文脈は変えない", () => {
    expect(
      sevs(SETTINGS, [
        ' "deny": [',
        '+  "Bash(query)",',
        '+  "x": "DROP TABLE a;"',
        " ]"
      ])
    ).toEqual(["stop"])
  })
})

describe("destructiveOpsRule の許可設定の配列の範囲(Issue #381)", () => {
  const SETTINGS = ".claude/settings.json"
  const RM = '"Bash(rm -rf /)"'

  it("最後の要素と同じ行の ] で deny を閉じ、1 行目に要素がある allow の要素は数える", () => {
    expect(
      sevs(SETTINGS, [
        ' "deny": [',
        ' "Bash(a)"],',
        '+"allow": ["Bash(b)",',
        `+  ${RM}`,
        " ]"
      ])
    ).toEqual(["stop"])
  })

  it("閉じた同じ行で次のキーを開く形も読む", () => {
    expect(
      sevs(SETTINGS, [
        ' "deny": [',
        ' "Bash(a)"], "allow": [',
        `+  ${RM}`,
        " ]"
      ])
    ).toEqual(["stop"])
  })

  it("deny の配列の中の 1 行に複数の要素があっても数えない", () => {
    expect(sevs(SETTINGS, [' "deny": [', `+  "Bash(a)", ${RM}`, " ]"])).toEqual(
      []
    )
  })

  it("開きの行の要素も、キーで判定する", () => {
    expect(sevs(SETTINGS, [`+"deny": [${RM},`, '+  "Bash(b)"', " ]"])).toEqual(
      []
    )
    expect(sevs(SETTINGS, [`+"allow": [${RM},`, '+  "Bash(b)"', " ]"])).toEqual(
      ["stop"]
    )
  })

  it("deny を閉じた後の別の配列の要素の形の行は、deny の要素として外さない", () => {
    const got = sevs(SETTINGS, [
      ' "deny": [',
      ' "Bash(a)"],',
      ' "args": [',
      '+  "sh(rm -rf /)"'
    ])
    expect(got).toHaveLength(1)
  })

  it("圧縮した 1 行の JSON は今までどおり stop にする(限界)", () => {
    expect(sevs(SETTINGS, [`+{"permissions":{"deny":[${RM}]}}`])).toEqual([
      "stop"
    ])
  })
})

describe("destructiveOpsRule の許可設定の JSONC(Issue #381)", () => {
  const SETTINGS = ".claude/settings.json"
  const RM = '"Bash(rm -rf /)"'

  it.each([
    ['+  // "deny": ['],
    ['+  "Bash(a)", // "deny": ['],
    ['+  /* "deny": [ */ "Bash(a)"']
  ])("コメントの中のキーで配列の範囲を開かない: %s", (comment) => {
    const lines = [' "allow": [', comment, `+  ${RM}`, " ]"]
    expect(sevs(SETTINGS, lines).length).toBeGreaterThan(0)
  })

  it("コメントの行は要素とみなさず、後ろの要素は ask 以上にする", () => {
    expect(
      sevs(SETTINGS, [' "deny": [', "+  // memo", `+  ${RM}`, " ]"])
    ).toEqual(["ask"])
  })

  it("引用符が閉じない 200KB の行は線形の時間で終わる", () => {
    const long = `+  "${"a".repeat(200_000)}`
    const t0 = performance.now()
    sevs(SETTINGS, [' "deny": [', long, " ]"])
    expect(performance.now() - t0).toBeLessThan(100)
  })
})
