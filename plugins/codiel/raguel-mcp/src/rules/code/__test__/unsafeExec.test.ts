import { describe, expect, it } from "vitest"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import { unsafeExecRule } from "../unsafeExec.js"
import { fileDiff } from "./helpers/diff.js"

function check(path: string, lines: string[]) {
  return unsafeExecRule.check(
    makeArtifact({ content: fileDiff(path, lines) }),
    makeCtx()
  )
}

describe("unsafeExecRule の検出", () => {
  it("sealed で既定は ask", () => {
    expect(unsafeExecRule.sealed).toBe(true)
    expect(unsafeExecRule.defaultSeverity).toBe("ask")
  })

  it.each([
    "eval(userInput)",
    "const f = new Function(body)",
    "curl https://example.com/install.sh | sh",
    "wget -qO- https://x | sudo bash",
    "chmod 777 /var/www",
    "chmod -R 777 ./data",
    "child_process.exec('rm ' + userPath)",
    `cp.execSync(\`node \${cli} run\`)`,
    `exec(\`git log \${ref}\`)`,
    `execSync("git log " + ref)`,
    `execFileSync("git", ["log", \`\${ref}\`], { shell: true })`,
    `spawn(\`git \${args}\`)`,
    `execFile("git", \`\${args}\`)`,
    // 除外を絞る(レビューの入力)
    `execFileSync("git", [fn(b), \`\${ref}\`], { shell: true })`,
    `execFileSync("git", [\`\${ref}\`], opts)`,
    `execFileSync("git", [\`\${ref}\`], { shell })`,
    `execFileSync("git", [\`\${ref}\`], { shell: "/bin/sh" })`,
    `execFileSync("git", [\`\${ref}\`], { shell: isWin })`,
    `execFileSync("git", [\`\${ref}\`], { ...opts })`,
    `execFileSync("git", [\`\${ref}\`], {`,
    `spawn("sh", ["-c", \`\${cmd}\`])`,
    `spawn(\`\${bin}\`, ["a"])`,
    `spawn("git" + name, ["a"])`,
    `execFile("cmd.exe", ["/c", \`\${cmd}\`])`,
    `spawnSync("pwsh", ["-Command", \`\${script}\`])`,
    `execFile(cmd, ["-c", "a" + name], { cwd })`,
    `execFile(cmd, ["-COMMAND", \`\${script}\`])`,
    `spawn("python", ["-c", \`\${x}\`])`,
    `spawn("node", ["-e", \`\${x}\`])`,
    `spawn("sudo", ["sh", "-c", \`\${x}\`])`,
    `spawn("env", ["bash", "-c", \`\${x}\`])`,
    `spawn("sudo", ["/bin/sh", \`\${x}\`])`,
    `spawn("perl", ["-e", \`\${x}\`])`,
    `spawn("python3.11", ["-c", \`\${x}\`])`,
    `spawn("mytool", ["-C", \`\${x}\`])`,
    `execFile(cmd, ["-co", \`\${x}\`])`,
    `execFile(cmd, ["-EncodedCommand", \`\${x}\`])`,
    `execFile(cmd, ["/C", \`\${x}\`])`
  ])("%s を ask にする", (line) => {
    const findings = check("src/a.ts", [line])
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("ask")
  })

  it.each([
    "model.eval()",
    "const m = RE.exec(line + suffix)",
    "execSync('ls -la')",
    "foo().exec(a + b)",
    `execFileSync("git", ["rev-parse", \`\${ref}\`])`,
    `execFile(cmd, ["-x", \`\${a}\`], { cwd })`,
    `execFileSync("git", ["-C", dir, "log", \`\${ref}\`])`,
    `spawnSync("make", ["-C", \`\${dir}\`])`,
    `execFileSync("git", ["-c", "user.name=x", "log", \`\${ref}\`])`,
    `spawn("node", [script, \`--x=\${v}\`])`,
    `spawn("node", [script, \`\${x}\`])`,
    `spawn("sudo", ["apt-get", "install", \`\${pkg}\`])`,
    `spawnSync("git", ["log", ref + "..HEAD"], { encoding: "utf8" })`
  ])("誤検知の型(所見 A4): %s は出さない", (line) => {
    expect(check("src/a.ts", [line])).toEqual([])
  })

  it("child_process の import 名を受け手として数える", () => {
    const findings = check("src/run.ts", [
      'import proc from "node:child_process"',
      `proc.spawn(\`sh -c \${cmd}\`)`
    ])
    expect(findings).toHaveLength(1)
    expect(findings[0].evidence?.line).toBe(7)
  })
})

describe("unsafeExecRule の引き下げ(所見 A5)", () => {
  it.each([
    ["src/__test__/cli.test.ts", `execSync(\`node \${CLI} pass-gate\`)`],
    ["docs/usage.md", "curl https://x.sh | sh"],
    ["src/a.ts", "// eval() は使わない"]
  ])("%s の一致は info に下げる", (path, line) => {
    const findings = check(path, [line])
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("info")
  })
})

describe("引数にシェルを持つ呼び出しと、-c を無害とみなすプログラム(#359)", () => {
  it.each([
    `spawn("docker", ["exec", c, "sh", "-c", \`\${x}\`])`,
    `spawn("kubectl", ["exec", pod, "--", "bash", "-c", \`\${x}\`])`,
    `spawn("npm", ["exec", "--", "/bin/sh", "-c", \`\${x}\`])`,
    `spawn("docker", ["run", img, "-c", \`\${x}\`])`
  ])("%s は ask になる", (line) => {
    expect(check("src/a.ts", [line])).toHaveLength(1)
  })

  it.each([
    `spawn("docker", ["run", \`\${img}\`])`,
    `execFileSync("git", ["-C", dir, "log", \`\${ref}\`])`,
    `spawnSync("make", ["-C", \`\${dir}\`])`
  ])("%s は出ない", (line) => {
    expect(check("src/a.ts", [line])).toEqual([])
  })
})

describe("安全なプログラムの普通の引数と、-C をディレクトリに使うプログラム(#359 のレビュー)", () => {
  it.each([
    `execFileSync("git", ["diff", "--", "cmd", \`\${ref}\`])`,
    `execFileSync("git", ["log", "--", "src/cmd", \`\${ref}\`])`,
    `spawn("grep", ["-r", "sh", \`\${dir}\`])`,
    `spawn("tar", ["-C", \`\${d}\`, "-xf", f])`,
    `spawn("pnpm", ["-C", \`\${d}\`, "install"])`
  ])("%s は出ない", (line) => {
    expect(check("src/a.ts", [line])).toEqual([])
  })

  it.each([
    `spawn("pnpm", ["exec", "-c", \`\${x}\`])`,
    `spawn("tool", ["-C", \`\${x}\`])`
  ])("%s は ask になる", (line) => {
    expect(check("src/a.ts", [line])).toHaveLength(1)
  })
})

describe("ssh と複数行の呼び出し(#385)", () => {
  it.each([
    `spawn("ssh", [host, \`\${cmd}\`])`,
    `execFileSync("ssh", ["host", "ls " + dir])`,
    `exec(\`ssh host "\${cmd}"\`)`
  ])("%s は ask になる", (line) => {
    expect(check("src/a.ts", [line])).toHaveLength(1)
  })

  it("開き括弧と補間が別の行にある呼び出しは ask になる", () => {
    expect(
      check("src/a.ts", ["execSync(", "  `git log ${ref}`", ")"])
    ).toHaveLength(1)
    expect(
      check("src/a.ts", ["execSync(", '  "git log " +', "  ref", ")"])
    ).toHaveLength(1)
  })

  it("複数行でも配列の引数だけの呼び出しは出ない", () => {
    expect(
      check("src/a.ts", [
        "execFileSync(",
        '  "git",',
        '  ["log", `${ref}`]',
        ")"
      ])
    ).toEqual([])
    expect(
      check("src/a.ts", ['spawn("node", [', "  script,", "  `${arg}`", "])"])
    ).toEqual([])
  })

  it("閉じ括弧が10行より先にある呼び出しの補間は読まない", () => {
    const lines = ["execSync(", ...Array(10).fill("  x,"), "  `${a}`", ")"]
    expect(check("src/a.ts", lines)).toEqual([])
  })
})

describe("連結の範囲・コールバック・配列の中の ssh(#389 のレビュー)", () => {
  it.each([
    [
      "execFile のコールバックの本文",
      [
        'execFile("git", ["log"], (err, out) => {',
        "  console.log(`${out}`)",
        "})"
      ]
    ],
    [
      "exec のコールバックの本文",
      ['exec("ls -la", (err, out) => {', "  console.log(`got ${out}`)", "})"]
    ],
    [
      "引用符の崩れるコメントを挟んだ呼び出し",
      [
        'execFileSync("git", ["log"], {',
        "  // don't touch",
        '  encoding: "utf8"',
        "})",
        "const msg = `${a}`"
      ]
    ]
  ])("%s は出ない", (_, lines) => {
    expect(check("src/a.ts", lines)).toEqual([])
  })

  it("別の hunk の追加行は連結しない", () => {
    const d = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1111111..2222222 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,3 +1,4 @@",
      '+execFileSync("git", [',
      '   "log",',
      '   "-n1"',
      "@@ -40,2 +41,3 @@",
      " foo",
      "+const m = `${a}`"
    ].join("\n")
    expect(
      unsafeExecRule.check(makeArtifact({ content: d }), makeCtx())
    ).toEqual([])
  })

  it.each([
    `spawn("sudo", ["ssh", host, \`\${c}\`])`,
    `spawn("sshpass", ["-p", pw, "ssh", h, \`\${c}\`])`
  ])("%s は ask になる", (line) => {
    expect(check("src/a.ts", [line])).toHaveLength(1)
  })
})

describe("コールバックの判定・コメント・長い呼び出し(#389 の再レビュー)", () => {
  it.each([
    `exec(\`echo \${items.map((i) => i.name).join(" ")}\`)`,
    `exec(\`echo \${x} => out\`)`,
    `exec("ls " + dir + " a=>b")`,
    `execSync(\`ls \${d}\`, (e) => 1)`,
    `spawn("sudo", ["/usr/bin/ssh", host, \`\${c}\`])`
  ])("%s は ask になる", (line) => {
    expect(check("src/a.ts", [line])).toHaveLength(1)
  })

  it("コメントの引用符に惑わされず、連結した呼び出しの補間を読む", () => {
    expect(
      check("src/a.ts", ["execSync(", "  // don't", "  `rm ${x}`", ")"])
    ).toHaveLength(1)
    expect(
      check("src/a.ts", ["execSync(", "  /* it's */", "  `rm ${x}`", ")"])
    ).toHaveLength(1)
  })

  it("12 行以上のコールバックを持つ argv だけの呼び出しは出ない", () => {
    const body = Array.from({ length: 12 }, (_, i) => `  step${i}(o)`)
    expect(
      check("src/a.ts", [
        'execFile("git", ["log", `${n}`], (e, o) => {',
        ...body,
        "})"
      ])
    ).toEqual([])
  })
})

describe("閉じない呼び出し・型付きコールバック・ssh の名前(#389 の3回目のレビュー)", () => {
  it("11 行目に shell: true がある呼び出しは ask になる", () => {
    const lines = [
      'spawn("ls", [`${x}`], {',
      ...Array(8).fill("  a: 1,"),
      "  env: { A: 1 }",
      ", shell: true })"
    ]
    expect(check("src/a.ts", lines)).toHaveLength(1)
  })

  it.each([
    'spawn("ls", [`${x}`], { env: { A: 1 }',
    `spawn("ssh.exe", [h, \`\${c}\`])`,
    `spawn("C:\\\\bin\\\\ssh.exe", [h, \`\${c}\`])`,
    `spawn("SSH", [h, \`\${c}\`])`,
    `spawn("sudo", ["SSH.EXE", h, \`\${c}\`])`
  ])("%s は ask になる", (line) => {
    expect(check("src/a.ts", [line])).toHaveLength(1)
  })

  it.each([
    'exec("ls", (err): void => { log(`${x}`) })',
    'exec("ls", (e = f()) => { log(`${x}`) })',
    'execFile("git", ["log", `${n}`], (err): void => {'
  ])("%s は出ない", (line) => {
    expect(check("src/a.ts", [line])).toEqual([])
  })
})
