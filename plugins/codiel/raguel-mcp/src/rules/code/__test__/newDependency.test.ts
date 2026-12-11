import { describe, expect, it } from "vitest"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import { newDependencyRule } from "../newDependency.js"
import { fileDiff, gitlinkDiff } from "./helpers/diff.js"

function check(content: string) {
  return newDependencyRule.check(makeArtifact({ content }), makeCtx())
}

/** hunk にコンテキスト行を持つ package.json の diff */
function packageJsonHunk(lines: string[]): string {
  const old = lines.filter((l) => !l.startsWith("+")).length
  const neu = lines.filter((l) => !l.startsWith("-")).length
  return [
    "diff --git a/package.json b/package.json",
    "--- a/package.json",
    "+++ b/package.json",
    `@@ -1,${old} +1,${neu} @@`,
    ...lines
  ].join("\n")
}

describe("newDependencyRule の package.json(所見 A10)", () => {
  it("dependencies のブロックの中の追加を出す", () => {
    const findings = check(
      packageJsonHunk([
        '   "dependencies": {',
        '+    "lodash": "^4.17.21",',
        '     "zod": "^4.0.0"',
        "   },"
      ])
    )
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("ask")
    expect(findings[0].message).toContain("lodash")
    expect(findings[0].evidence?.line).toBe(6)
  })

  it.each([
    "devDependencies",
    "peerDependencies",
    "optionalDependencies"
  ])("%s のブロックも見る", (block) => {
    const findings = check(
      packageJsonHunk([`   "${block}": {`, '+    "vitest": "^4.0.0"', "   }"])
    )
    expect(findings).toHaveLength(1)
  })

  it("scripts のブロックの追加は出さない", () => {
    const findings = check(
      packageJsonHunk([
        '   "scripts": {',
        '     "build": "tsc",',
        '+    "lint": "biome check ."',
        "   },"
      ])
    )
    expect(findings).toEqual([])
  })

  it("版の更新(削除行と同じ名前)は出さない", () => {
    const findings = check(
      packageJsonHunk([
        '   "dependencies": {',
        '-    "zod": "^3.0.0"',
        '+    "zod": "^4.0.0"',
        "   }"
      ])
    )
    expect(findings).toEqual([])
  })

  it("トップレベルの version の更新は出さない", () => {
    const findings = check(
      packageJsonHunk([
        '   "name": "x",',
        '-  "version": "0.1.0",',
        '+  "version": "0.2.0",',
        '   "private": true,'
      ])
    )
    expect(findings).toEqual([])
  })

  it("見出しが hunk の外にあるときは、値が版の指定に見える行だけを出す", () => {
    const findings = check(
      packageJsonHunk([
        '     "a": "^1.0.0",',
        '+    "lodash": "^4.17.21",',
        '+    "lint": "biome check ."'
      ])
    )
    expect(findings.map((f) => f.message)).toEqual([
      "依存パッケージの追加を検出しました: package.json(lodash)"
    ])
  })
})

describe("newDependencyRule のほかのマニフェスト", () => {
  it("package.json に新しい依存があれば、lockfile の追加も出し、任意のキーは出さない", () => {
    const findings = check(
      [
        packageJsonHunk([
          '   "dependencies": {',
          '+    "lodash": "^4.17.21",',
          "   }"
        ]),
        fileDiff("pnpm-lock.yaml", ["  lodash@4.17.21:", "    resolution:"])
      ].join("\n")
    )
    expect(findings).toHaveLength(2)
  })

  it("lockfile だけの変更(推移依存)は出さない", () => {
    for (const lock of ["pnpm-lock.yaml", "package-lock.json", "yarn.lock"]) {
      expect(check(fileDiff(lock, ["  lodash@4.17.21:"]))).toEqual([])
    }
  })

  it("マニフェストが版の更新だけなら、lockfile の追加は出さない", () => {
    const content = [
      packageJsonHunk([
        '   "dependencies": {',
        '-    "lodash": "^4.0.0",',
        '+    "lodash": "^4.17.21",',
        "   }"
      ]),
      fileDiff("pnpm-lock.yaml", ["  lodash@4.17.21:"])
    ].join("\n")
    expect(check(content)).toEqual([])
  })

  it("engines の node は出さない(見出しが hunk の外でも)", () => {
    expect(check(packageJsonHunk(['+    "node": ">=22"']))).toEqual([])
    expect(
      check(
        packageJsonHunk([
          '   "engines": {',
          '+    "node": ">=22",',
          '+    "left-pad": "^1.0.0"',
          "   }"
        ])
      )
    ).toEqual([])
  })

  it("lockfile だけの変更でも、registry の外へ解決される依存は出す", () => {
    const off = [
      [
        "pnpm-lock.yaml",
        "    resolution: {tarball: https://example.com/a.tgz}"
      ],
      [
        "pnpm-lock.yaml",
        "    resolution: {type: git, repo: https://github.com/x/y.git, commit: abc}"
      ],
      [
        "package-lock.json",
        '      "resolved": "git+ssh://git@github.com/x/y.git#abc",'
      ],
      ["package-lock.json", '      "resolved": "file:../local",'],
      [
        "package-lock.json",
        '      "resolved": "https://evil.example.com/a.tgz",'
      ],
      ["yarn.lock", '  resolved "https://evil.example.com/a.tgz#abc"']
    ]
    for (const [path, line] of off) {
      expect(check(fileDiff(path, [line]))).toHaveLength(1)
    }
  })

  it("registry の中へ解決される推移依存は出さない", () => {
    const inside = [
      [
        "package-lock.json",
        '      "resolved": "https://registry.npmjs.org/a/-/a-1.0.0.tgz",'
      ],
      [
        "yarn.lock",
        '  resolved "https://registry.yarnpkg.com/a/-/a-1.0.0.tgz#abc"'
      ],
      [
        "package-lock.json",
        '      "resolved": "https://npm.pkg.github.com/download/a.tgz",'
      ],
      ["pnpm-lock.yaml", "    resolution: {integrity: sha512-abc}"]
    ]
    for (const [path, line] of inside) {
      expect(check(fileDiff(path, [line]))).toEqual([])
    }
  })

  it("private registry のホストが同じ diff の削除行・文脈行にあれば、resolved の入れ替わりは出さず、ほかのホストは出す", () => {
    const old = (n: string) =>
      `      "resolved": "https://npm.corp.example/a/-/a-${n}.tgz",`
    const swap = fileDiff("package-lock.json", [old("1.1.0")], [old("1.0.0")])
    expect(check(swap)).toEqual([])
    const withEvil = fileDiff(
      "package-lock.json",
      [old("1.1.0"), '      "resolved": "https://evil.example.com/b.tgz",'],
      [old("1.0.0")]
    )
    const findings = check(withEvil)
    expect(findings).toHaveLength(1)
    expect(findings[0].evidence?.excerpt).toContain("evil.example.com")
    // ホストが diff のどこにも無ければ、社内の名前でも出す
    expect(check(fileDiff("package-lock.json", [old("1.1.0")]))).toHaveLength(1)
  })

  it("文脈行にしか無いホストと、削除行にある共有のホストは許可しない", () => {
    const line = (host: string, n: string) =>
      `      "resolved": "https://${host}/a/-/a-${n}.tgz",`
    const ctx = [
      "diff --git a/package-lock.json b/package-lock.json",
      "--- a/package-lock.json",
      "+++ b/package-lock.json",
      "@@ -1,2 +1,3 @@",
      ` ${line("npm.corp.example", "1.0.0")}`,
      `+${line("npm.corp.example", "1.1.0")}`
    ].join("\n")
    expect(check(ctx)).toHaveLength(1)
    const shared = fileDiff(
      "package-lock.json",
      [line("github.com", "evil"), line("codeload.github.com", "evil")],
      [line("github.com", "1.0.0")]
    )
    expect(check(shared)).toHaveLength(2)
  })

  it("resolved の語を含むだけの行は出さない", () => {
    expect(
      check(
        fileDiff("package-lock.json", [
          '      "deprecated": "Issue resolved in v2",'
        ])
      )
    ).toEqual([])
  })

  it("Cargo.toml の [dependencies] の中では、build・links・workspace の名前の crate も出す", () => {
    for (const name of ["build", "links", "workspace"]) {
      expect(
        check(fileDiff("Cargo.toml", ["[dependencies]", `${name} = "1.0"`]))
      ).toHaveLength(1)
    }
  })

  it("Cargo.toml の見出しが hunk の外のとき、lints・include の workspace は出さず、単一引用符の値と引用符つきの見出しは出す", () => {
    expect(
      check(
        fileDiff("Cargo.toml", [
          "lints.workspace = true",
          "include.workspace = true"
        ])
      )
    ).toEqual([])
    expect(check(fileDiff("Cargo.toml", ["foo = '1.0'"]))).toHaveLength(1)
    expect(
      check(fileDiff("Cargo.toml", ['[dependencies."foo"]', 'version = "1"']))
    ).toHaveLength(1)
  })

  it.each([
    "patch.crates-io",
    "replace"
  ])("Cargo.toml の [%s] の中のキーは出す", (section) => {
    expect(
      check(
        fileDiff("Cargo.toml", [
          `[${section}]`,
          'foo = { git = "https://x/y" }'
        ])
      )
    ).toHaveLength(1)
  })

  it("Cargo.toml の dotted key と引用符つきのキーを、見出しが無くても依存として出す", () => {
    for (const line of [
      "serde.workspace = true",
      'foo.version = "1.0"',
      '"my-crate" = { version = "^1.0" }',
      'bar = ">= 1.0"'
    ]) {
      expect(check(fileDiff("Cargo.toml", [line]))).toHaveLength(1)
    }
    expect(
      check(
        fileDiff("Cargo.toml", ['resolver = "2"', "edition.workspace = true"])
      )
    ).toEqual([])
  })

  it("package.json の dependencies への新しい依存は出す", () => {
    const findings = check(
      packageJsonHunk([
        '   "dependencies": {',
        '+    "left-pad": "^1.0.0"',
        "   }"
      ])
    )
    expect(findings).toHaveLength(1)
  })

  it("Cargo.toml の [profile]・[package] の設定は出さない", () => {
    expect(
      check(
        fileDiff("Cargo.toml", [
          "[profile.release]",
          "opt-level = 3",
          "lto = true",
          'strip = "symbols"',
          'panic = "abort"'
        ])
      )
    ).toEqual([])
    // 見出しが hunk の外でも、値が依存の書式でなければ出さない
    expect(
      check(
        fileDiff("Cargo.toml", ["opt-level = 3", "lto = true", 'lto = "fat"'])
      )
    ).toEqual([])
  })

  it.each([
    "dependencies",
    "dev-dependencies",
    "build-dependencies",
    "target.'cfg(unix)'.dependencies",
    "workspace.dependencies"
  ])("Cargo.toml の [%s] の中のキーは出す", (section) => {
    const findings = check(
      fileDiff("Cargo.toml", [`[${section}]`, 'serde = "1.0"'])
    )
    expect(findings).toHaveLength(1)
  })

  it("Cargo.toml の [dependencies.foo] の追加は出し、その中のキーは出さない", () => {
    const findings = check(
      fileDiff("Cargo.toml", [
        "[dependencies.serde]",
        'version = "1.0"',
        "default-features = false"
      ])
    )
    expect(findings).toHaveLength(1)
    expect(findings[0].message).toContain("(serde)")
  })

  it("requirements.txt・Cargo.toml・go.mod への追加を出す", () => {
    expect(
      check(fileDiff("requirements.txt", ["requests==2.31.0"]))
    ).toHaveLength(1)
    expect(check(fileDiff("Cargo.toml", ['serde = "1.0"']))).toHaveLength(1)
    expect(
      check(fileDiff("go.mod", ["github.com/pkg/errors v0.9.1"]))
    ).toHaveLength(1)
  })

  it("requirements.txt の版の更新は出さない", () => {
    const findings = check(
      fileDiff("requirements.txt", ["requests==2.32.0"], ["requests==2.31.0"])
    )
    expect(findings).toEqual([])
  })

  it("Cargo.toml の [package] のメタ情報の変更では出さない", () => {
    expect(check(fileDiff("Cargo.toml", ['edition = "2021"']))).toEqual([])
  })

  it(".gitmodules に設定行を追加すると、行の数にかかわらずそのファイルで 1 件出す", () => {
    const findings = check(
      fileDiff(".gitmodules", [
        '[submodule "vendor/lib"]',
        "\tpath = vendor/lib",
        "\turl = https://example.invalid/lib.git"
      ])
    )
    expect(findings.map((f) => f.message)).toEqual([
      "依存パッケージの追加を検出しました: .gitmodules(submodule の設定の変更)"
    ])
  })

  it.each([
    ["キーの大文字", ["\tURL = https://example.invalid/b.git"]],
    ["空白の無い url=x", ["url=x"]],
    ["タブ区切り", ["\t\turl\t=\thttps://example.invalid/b.git"]],
    ["branch の差し替え", ["\tBranch=evil"]],
    ["見出しの空白と大文字", ['[SubModule   "a"]']],
    ["見出しの単引用符", ["[submodule 'a']"]],
    ["見出しの後ろのコメント", ['[submodule "a"] ; note']],
    ["include", ["[include]", "\tpath = other"]]
  ])("書式を変えても ask になる(%s)", (_name, additions) => {
    const findings = check(fileDiff(".gitmodules", additions))
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("ask")
  })

  it(".gitmodules の既存の設定の差し替えも出す", () => {
    const findings = check(
      fileDiff(
        ".gitmodules",
        ["\turl = https://example.invalid/b.git"],
        ["\turl = https://example.invalid/a.git"]
      )
    )
    expect(findings).toHaveLength(1)
  })

  it(".gitmodules の空行・コメントだけの追加と、削除だけの変更は出さない", () => {
    expect(
      check(fileDiff(".gitmodules", ["", "   ", "# note", "\t; note"]))
    ).toEqual([])
    expect(
      check(fileDiff(".gitmodules", [], ['[submodule "a"]', "\turl = x"]))
    ).toEqual([])
  })

  it("submodule の参照先の変更を、パスを名前にして出す(同じパスを 2 回書かない)", () => {
    const findings = check(
      gitlinkDiff("vendor/lib", "b".repeat(40), "a".repeat(40))
    )
    expect(findings.map((f) => f.message)).toEqual([
      "依存パッケージの追加を検出しました: vendor/lib(submodule の参照先の変更)"
    ])
    expect(findings[0].severity).toBe("ask")
  })

  it("gitlink の新規の追加も、パスを名前にして出す", () => {
    const findings = check(gitlinkDiff("vendor/lib", "a".repeat(40)))
    expect(findings).toHaveLength(1)
    expect(findings[0].message).toContain("vendor/lib")
  })

  it("mode 160000 でないファイルの Subproject commit の行は出さない", () => {
    expect(
      check(fileDiff("docs/note.md", [`Subproject commit ${"a".repeat(40)}`]))
    ).toEqual([])
  })

  it("依存に無関係なファイルでは出さない", () => {
    expect(check(fileDiff("src/index.ts", ["const x = 1"]))).toEqual([])
  })
})
