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
