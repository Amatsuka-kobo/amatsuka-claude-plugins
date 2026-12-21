import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { runTs } from "../../testing/run-ts.js"
import {
  candidateAgents,
  frontmatter,
  markerTable,
  parseToolsField,
  projectAgentsDir,
  roleLabel,
  scanAgents
} from "../marker-scan"

const HOOK = fileURLToPath(new URL("../session-start.ts", import.meta.url))
const PLUGIN_ROOT = fileURLToPath(new URL("../../../", import.meta.url))
const TABLE_HEADING =
  "次の Agent は役割マーカーを宣言している。担当表の該当する役割は、これらを優先して使う。同じ役割に複数あるときは、共通規律の §同じ役割の候補から選ぶ に従う。"

const projects: string[] = []

afterEach(() => {
  for (const project of projects) {
    fs.rmSync(project, { recursive: true, force: true })
  }
  projects.length = 0
})

function temporaryProject(): string {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "agent-policy-marker-"))
  projects.push(project)
  return project
}

function agentsDir(project: string): string {
  const dir = path.join(project, ".claude", "agents")
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function writeDefinition(
  project: string,
  file: string,
  metadata: string[]
): string {
  const target = path.join(agentsDir(project), file)
  fs.writeFileSync(
    target,
    ["---", ...metadata, "---", "", "本文", ""].join("\n")
  )
  return target
}

function writeRoleFragment(
  project: string,
  id: string,
  label: string,
  language?: string
): string {
  const dir = path.join(
    project,
    ".claude",
    "agent-policy",
    "roles",
    ...(language === undefined ? [] : [language])
  )
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, `${id}.md`)
  fs.writeFileSync(
    target,
    ["---", `id: ${id}`, `label: ${label}`, "kind: readonly", "---", ""].join(
      "\n"
    )
  )
  return target
}

function environment(overrides: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const base: NodeJS.ProcessEnv = { ...process.env }
  for (const key of Object.keys(base)) {
    if (key.startsWith("AMATSUKA_AGENT_")) delete base[key]
  }
  delete base.CLAUDE_PROJECT_DIR
  return { ...base, CLAUDE_PLUGIN_ROOT: PLUGIN_ROOT, ...overrides }
}

function hookContext(project: string, injection: string): string {
  const output = runTs(HOOK, [], {
    env: environment({
      CLAUDE_PROJECT_DIR: project,
      AMATSUKA_AGENT_AUTO_INJECTION: injection
    })
  }).trim()
  const parsed = JSON.parse(output.split("\n").at(-1) ?? "{}")
  return parsed.hookSpecificOutput?.additionalContext ?? ""
}

function tableBlock(context: string): string | undefined {
  return context.split("\n\n").find((block) => block.startsWith(TABLE_HEADING))
}

describe("parseToolsField", () => {
  it("カンマ区切りを trim と引用符除去して解釈する", () => {
    expect(parseToolsField(" Read, \"Agent\", 'Grep', , ")).toEqual([
      "Read",
      "Agent",
      "Grep"
    ])
  })

  it("引用符なしの flow 配列を解釈する", () => {
    expect(parseToolsField("[Read, Agent]")).toEqual(["Read", "Agent"])
  })

  it("引用符ありの flow 配列を解釈する", () => {
    expect(parseToolsField("[\"Read\", 'Agent']")).toEqual(["Read", "Agent"])
  })

  it("block 配列の要素列を解釈する", () => {
    expect(parseToolsField([" Read ", '"Agent"', "'Grep'"])).toEqual([
      "Read",
      "Agent",
      "Grep"
    ])
  })

  it("明示的な空 flow 配列は空配列を返す", () => {
    expect(parseToolsField("[]")).toEqual([])
  })

  it("値空で block 要素が無いとき undefined を返す", () => {
    expect(parseToolsField("")).toBeUndefined()
  })

  it("解釈不能な object と block scalar は undefined を返す", () => {
    expect(parseToolsField("{ Read: true }")).toBeUndefined()
    expect(parseToolsField("| multiline")).toBeUndefined()
    expect(parseToolsField("> folded")).toBeUndefined()
  })

  it("閉じていない flow 配列は undefined を返す", () => {
    expect(parseToolsField("[Read, Agent")).toBeUndefined()
  })

  it("欄なしは undefined を返す", () => {
    expect(parseToolsField(undefined)).toBeUndefined()
  })
})

describe("frontmatter", () => {
  it("tools の直後に連続する block 配列だけを収集する", () => {
    const project = temporaryProject()
    const file = writeDefinition(project, "block-tools.md", [
      "name: block-tools",
      "tools:",
      "  - Read",
      '  - "Agent"',
      "description: ここで連続が切れる",
      "  - Bash",
      "agent-policy-role: explore"
    ])

    const meta = frontmatter(file)

    expect(meta.get("tools")).toEqual(["Read", '"Agent"'])
    expect(parseToolsField(meta.get("tools"))).toEqual(["Read", "Agent"])
  })

  it("agent-policy-role の block 記法は空値のままにする", () => {
    const project = temporaryProject()
    const file = writeDefinition(project, "block-role.md", [
      "agent-policy-role:",
      "  - complex-impl",
      "model: sonnet"
    ])

    expect(frontmatter(file).get("agent-policy-role")).toBe("")
    expect(scanAgents(agentsDir(project))).toEqual([
      {
        name: "block-role",
        model: "sonnet",
        roles: [],
        tools: undefined,
        vendor: undefined,
        description: undefined,
        cacheTtl1h: false
      }
    ])
  })
})

describe("scanAgents", () => {
  it("marker と model を抽出し roles の CSV を正規化する", () => {
    const project = temporaryProject()
    writeDefinition(project, "custom-file.md", [
      "name: custom-name",
      "model: claude-custom",
      "agent-policy-role: complex-impl, , explore,"
    ])
    writeDefinition(project, "fallback-name.md", [
      "agent-policy-role: normal-impl"
    ])

    expect(scanAgents(agentsDir(project))).toEqual([
      {
        name: "custom-name",
        model: "claude-custom",
        roles: ["complex-impl", "explore"],
        tools: undefined,
        vendor: undefined,
        description: undefined,
        cacheTtl1h: false
      },
      {
        name: "fallback-name",
        model: undefined,
        roles: ["normal-impl"],
        tools: undefined,
        vendor: undefined,
        description: undefined,
        cacheTtl1h: false
      }
    ])
  })

  it("agent-policy-vendor を文字列として抽出する", () => {
    const project = temporaryProject()
    writeDefinition(project, "vendor-agent.md", [
      "name: vendor-agent",
      "agent-policy-role: normal-impl",
      "agent-policy-vendor: gpt"
    ])

    expect(scanAgents(agentsDir(project))).toEqual([
      {
        name: "vendor-agent",
        model: undefined,
        roles: ["normal-impl"],
        tools: undefined,
        vendor: "gpt",
        description: undefined,
        cacheTtl1h: false
      }
    ])
  })

  it("agent-policy-vendor が無い定義では vendor が undefined になる", () => {
    const project = temporaryProject()
    writeDefinition(project, "without-vendor.md", [
      "name: without-vendor",
      "agent-policy-role: normal-impl"
    ])

    expect(scanAgents(agentsDir(project))[0]?.vendor).toBeUndefined()
  })

  it("存在しないディレクトリでは throw せず空配列を返す", () => {
    const project = temporaryProject()
    expect(scanAgents(path.join(project, "missing"))).toEqual([])
  })

  it("壊れた symlink を skip して他の定義を積む", () => {
    const project = temporaryProject()
    const dir = agentsDir(project)
    fs.symlinkSync("/nonexistent/marker-agent.md", path.join(dir, "broken.md"))
    writeDefinition(project, "healthy.md", [
      "name: healthy",
      "agent-policy-role: explore"
    ])

    expect(scanAgents(dir)).toEqual([
      {
        name: "healthy",
        model: undefined,
        roles: ["explore"],
        tools: undefined,
        vendor: undefined,
        description: undefined,
        cacheTtl1h: false
      }
    ])
  })

  it("tools を MarkedAgent に載せる", () => {
    const project = temporaryProject()
    writeDefinition(project, "with-tools.md", [
      "name: with-tools",
      "tools:",
      "  - Read",
      "  - Agent",
      "agent-policy-role: complex-impl"
    ])

    expect(scanAgents(agentsDir(project))[0]?.tools).toEqual(["Read", "Agent"])
  })

  describe("description の形式", () => {
    function read(metadata: string[]): string | undefined {
      const project = temporaryProject()
      writeDefinition(project, "d.md", ["name: d", ...metadata])
      return scanAgents(agentsDir(project))[0]?.description
    }

    it("普通の 1 行", () => {
      expect(read(["description: 一行 の説明"])).toBe("一行 の説明")
    })

    it("> 形式は字下げ行を空白 1 つで連結する", () => {
      expect(
        read(["description: >", "  一行目: あり", "  二行目", "model: x"])
      ).toBe("一行目: あり 二行目")
    })

    it(">- と | と |- も同じ", () => {
      expect(read(["description: >-", "  a", "  b"])).toBe("a b")
      expect(read(["description: |", "  a", "  b"])).toBe("a b")
      expect(read(["description: |-", "  a", "  b"])).toBe("a b")
    })

    it("続きの行の model: を model キーとして読まない", () => {
      const project = temporaryProject()
      writeDefinition(project, "d.md", [
        "name: d",
        "model: real",
        "description: >",
        "  説明",
        "  model: x"
      ])
      const [agent] = scanAgents(agentsDir(project))
      expect(agent?.model).toBe("real")
      expect(agent?.description).toBe("説明 model: x")
    })

    it("二重引用符と単一引用符を外す", () => {
      expect(read(['description: "引用 符"'])).toBe("引用 符")
      expect(read(["description: '引用 符'"])).toBe("引用 符")
    })

    it("二重引用符の \\n は空白 1 つにする", () => {
      expect(read(['description: "一行目\\n二行目"'])).toBe("一行目 二行目")
    })

    it("空の値は undefined", () => {
      expect(read(["description:"])).toBeUndefined()
    })
  })
})

describe("projectAgentsDir", () => {
  it("プロジェクトパスだけを組み、未設定と空値は undefined にする", () => {
    expect(projectAgentsDir({})).toBeUndefined()
    expect(projectAgentsDir({ CLAUDE_PROJECT_DIR: "" })).toBeUndefined()
    expect(projectAgentsDir({ CLAUDE_PROJECT_DIR: "/project" })).toBe(
      path.join("/project", ".claude", "agents")
    )
  })
})

describe("roleLabel", () => {
  it("既知の ROLES の label を返す", () => {
    expect(roleLabel({}, "complex-impl")).toBe("複雑または重要な実装")
    expect(roleLabel({}, "escalation")).toBe("行き詰まり時のエスカレーション")
    expect(roleLabel({}, "e2e-verify")).toBe("E2E 動作検証・ブラウザ/GUI 操作")
    expect(roleLabel({}, "complex-review")).toBe(
      "重要な実装・高リスク設計書の最終レビュー"
    )
    expect(roleLabel({}, "explore")).toBe("コードベース探索")
  })

  it("プロジェクト直下と言語別の役割断片から label を解決する", () => {
    const project = temporaryProject()
    writeRoleFragment(project, "triage", "障害の切り分け")
    writeRoleFragment(project, "translate", "Uebersetzung", "de")
    const env = { CLAUDE_PROJECT_DIR: project }

    expect(roleLabel(env, "triage")).toBe("障害の切り分け")
    expect(roleLabel(env, "translate")).toBe("Uebersetzung")
  })

  it("未知の役割は undefined を返す", () => {
    expect(roleLabel({}, "no-such-role")).toBeUndefined()
  })

  it("廃止済み ID の断片がプロジェクトに残っていても解決せず、対応表に載せない", () => {
    const project = temporaryProject()
    writeRoleFragment(project, "final-review", "最終レビュー")
    const env = environment({ CLAUDE_PROJECT_DIR: project })

    expect(roleLabel(env, "final-review")).toBeUndefined()
    expect(
      markerTable(
        env,
        [
          {
            name: "old-reviewer",
            model: undefined,
            roles: ["final-review"],
            tools: undefined,
            vendor: undefined,
            description: undefined,
            cacheTtl1h: false
          }
        ],
        "with-external"
      )
    ).toBeUndefined()
  })

  it("同一 ID を別 env で解決しても結果を共有しない", () => {
    const first = temporaryProject()
    const second = temporaryProject()
    writeRoleFragment(first, "triage", "最初のラベル")
    writeRoleFragment(second, "triage", "二番目のラベル")

    expect(roleLabel({ CLAUDE_PROJECT_DIR: first }, "triage")).toBe(
      "最初のラベル"
    )
    expect(roleLabel({ CLAUDE_PROJECT_DIR: second }, "triage")).toBe(
      "二番目のラベル"
    )
  })
})

describe("roleLabels", () => {
  it("既知の ROLES の label を返す", () => {
    expect(roleLabel({}, "complex-impl")).toBe("複雑または重要な実装")
    expect(roleLabel({}, "escalation")).toBe("行き詰まり時のエスカレーション")
    expect(roleLabel({}, "e2e-verify")).toBe("E2E 動作検証・ブラウザ/GUI 操作")
    expect(roleLabel({}, "complex-review")).toBe(
      "重要な実装・高リスク設計書の最終レビュー"
    )
    expect(roleLabel({}, "explore")).toBe("コードベース探索")
  })

  it("プロジェクト直下と言語別の役割断片から label を解決する", () => {
    const project = temporaryProject()
    writeRoleFragment(project, "triage", "障害の切り分け")
    writeRoleFragment(project, "translate", "Uebersetzung", "de")
    const env = { CLAUDE_PROJECT_DIR: project }

    expect(roleLabel(env, "triage")).toBe("障害の切り分け")
    expect(roleLabel(env, "translate")).toBe("Uebersetzung")
  })

  it("未知の役割は undefined を返す", () => {
    expect(roleLabel({}, "no-such-role")).toBeUndefined()
  })

  it("同一 ID を別 env で解決しても結果を共有しない", () => {
    const first = temporaryProject()
    const second = temporaryProject()
    writeRoleFragment(first, "triage", "最初のラベル")
    writeRoleFragment(second, "triage", "二番目のラベル")

    expect(roleLabel({ CLAUDE_PROJECT_DIR: first }, "triage")).toBe(
      "最初のラベル"
    )
    expect(roleLabel({ CLAUDE_PROJECT_DIR: second }, "triage")).toBe(
      "二番目のラベル"
    )
  })
})

describe("candidateAgents", () => {
  const marked = [
    {
      name: "sonnet-claude",
      model: "sonnet",
      roles: ["normal-impl"],
      tools: undefined,
      vendor: "claude",
      description: undefined,
      cacheTtl1h: false
    },
    {
      name: "sonnet-gpt-vendor",
      model: "sonnet",
      roles: ["normal-impl"],
      tools: undefined,
      vendor: "gpt",
      description: undefined,
      cacheTtl1h: false
    },
    {
      name: "implicit",
      model: undefined,
      roles: ["normal-impl"],
      tools: undefined,
      vendor: undefined,
      description: undefined,
      cacheTtl1h: false
    },
    {
      name: "inherit",
      model: "inherit",
      roles: ["normal-impl"],
      tools: undefined,
      vendor: undefined,
      description: undefined,
      cacheTtl1h: false
    },
    {
      name: "vendor-none",
      model: "opus",
      roles: ["normal-impl"],
      tools: undefined,
      vendor: "none",
      description: undefined,
      cacheTtl1h: false
    },
    {
      name: "external-model",
      model: "gpt-5.3-codex",
      roles: ["normal-impl"],
      tools: undefined,
      vendor: "claude",
      description: undefined,
      cacheTtl1h: false
    }
  ]

  it("with-external は全定義を候補に含める", () => {
    expect(candidateAgents(marked, "with-external")).toEqual(marked)
  })

  it("claude-only は Claude 上で動く定義だけを候補に含める", () => {
    expect(
      candidateAgents(marked, "claude-only").map((entry) => entry.name)
    ).toEqual(["sonnet-claude", "implicit", "inherit", "vendor-none"])
  })
})

describe("markerTable", () => {
  it("ベンダーの有無を保ったまま役割マーカー対応表を出力する", () => {
    const result = markerTable(
      environment({}),
      [
        {
          name: "gpt-terra-general-implementer",
          model: undefined,
          roles: ["normal-impl"],
          tools: undefined,
          vendor: "gpt",
          description: undefined,
          cacheTtl1h: false
        },
        {
          name: "grok-worker",
          model: undefined,
          roles: ["normal-impl"],
          tools: undefined,
          vendor: "grok",
          description: undefined,
          cacheTtl1h: false
        },
        {
          name: "local-implementer",
          model: undefined,
          roles: ["normal-impl"],
          tools: undefined,
          vendor: undefined,
          description: undefined,
          cacheTtl1h: false
        },
        {
          name: "sonnet-code-reviewer",
          model: undefined,
          roles: ["code-review"],
          tools: undefined,
          vendor: undefined,
          description: undefined,
          cacheTtl1h: false
        }
      ],
      "with-external"
    )

    expect(result).toBe(
      [
        TABLE_HEADING,
        "表に無い役割の委譲先は、外部ベンダーのモデルを指定した定義も含めて選んでよい。",
        "- 通常の実装 [normal-impl]: gpt-terra-general-implementer (gpt) / grok-worker (grok) / local-implementer",
        "  - gpt-terra-general-implementer: (description なし)",
        "  - grok-worker: (description なし)",
        "  - local-implementer: (description なし)",
        "- コードレビュー [code-review]: sonnet-code-reviewer"
      ].join("\n")
    )
  })

  it("同じ役割に候補が 2 件あるとき、役割行の直後に定義ごとの description 行を出す", () => {
    const result = markerTable(
      environment({}),
      [
        {
          name: "gpt-impl",
          model: undefined,
          roles: ["normal-impl"],
          tools: undefined,
          vendor: "gpt",
          description: "backend の実装を担当する。",
          cacheTtl1h: false
        },
        {
          name: "ui-impl",
          model: undefined,
          roles: ["normal-impl"],
          tools: undefined,
          vendor: undefined,
          description: "frontend の実装を担当する。",
          cacheTtl1h: false
        }
      ],
      "with-external"
    )

    expect(result?.split("\n").slice(2)).toEqual([
      "- 通常の実装 [normal-impl]: gpt-impl (gpt) / ui-impl",
      "  - gpt-impl: backend の実装を担当する。",
      "  - ui-impl: frontend の実装を担当する。"
    ])
  })

  it("候補が 1 件の役割には description 行を足さない", () => {
    const result = markerTable(
      environment({}),
      [
        {
          name: "reviewer",
          model: undefined,
          roles: ["code-review"],
          tools: undefined,
          vendor: undefined,
          description: "差分をレビューする。",
          cacheTtl1h: false
        }
      ],
      "with-external"
    )

    expect(result?.split("\n").slice(2)).toEqual([
      "- コードレビュー [code-review]: reviewer"
    ])
  })

  it("description が無い定義は (description なし) と出す", () => {
    const result = markerTable(
      environment({}),
      [
        {
          name: "a-impl",
          model: undefined,
          roles: ["normal-impl"],
          tools: undefined,
          vendor: undefined,
          description: undefined,
          cacheTtl1h: false
        },
        {
          name: "b-impl",
          model: undefined,
          roles: ["normal-impl"],
          tools: undefined,
          vendor: undefined,
          description: "b の説明",
          cacheTtl1h: false
        }
      ],
      "with-external"
    )

    expect(result?.split("\n").slice(3)).toEqual([
      "  - a-impl: (description なし)",
      "  - b-impl: b の説明"
    ])
  })

  it("役割行に RoleId を角括弧で併記する", () => {
    const project = temporaryProject()
    writeRoleFragment(project, "my_role", "プロジェクト独自役割")
    const result = markerTable(
      environment({ CLAUDE_PROJECT_DIR: project }),
      [
        {
          name: "implementer",
          model: "sonnet",
          roles: ["normal-impl"],
          tools: undefined,
          vendor: undefined,
          description: undefined,
          cacheTtl1h: false
        },
        {
          name: "project-worker",
          model: "sonnet",
          roles: ["my_role"],
          tools: undefined,
          vendor: undefined,
          description: undefined,
          cacheTtl1h: false
        }
      ],
      "with-external"
    )
    if (result === undefined) throw new Error("marker table fixture is empty")

    const roleLines = result.split("\n").slice(2)
    expect(roleLines).toHaveLength(2)
    for (const line of roleLines) {
      expect(/^- .+ \[[^\]]+\]: /.test(line)).toBe(true)
    }
  })

  it.each([
    ["claude-only", "それ以外の定義は委譲先にしない"],
    ["with-external", "外部ベンダーのモデルを指定した定義も含めて選んでよい"]
  ] as const)("%s の候補範囲を冒頭行の直後へ出力する", (scope, scopeText) => {
    const renderMarkerTable = markerTable
    const result = renderMarkerTable(
      environment({}),
      [
        {
          name: "implementer",
          model: "sonnet",
          roles: ["normal-impl"],
          tools: undefined,
          vendor: undefined,
          description: undefined,
          cacheTtl1h: false
        }
      ],
      scope
    )
    if (result === undefined) throw new Error("marker table fixture is empty")

    const lines = result.split("\n")
    expect(lines[0]).toBe(TABLE_HEADING)
    expect(lines[1]).toContain(scopeText)
    expect(lines[1]?.startsWith("- ")).toBe(false)
  })

  it.each([
    "custom",
    "with-codex-grok"
  ])("%s の SessionStart 注入と同一の対応表を返す", (injection) => {
    const project = temporaryProject()
    writeDefinition(project, "multi-role.md", [
      "name: multi-role",
      "model: sonnet",
      "agent-policy-role: complex-impl, explore"
    ])
    writeDefinition(project, "second.md", [
      "name: second",
      "agent-policy-role: explore, normal-impl"
    ])
    const env = environment({
      CLAUDE_PROJECT_DIR: project,
      AMATSUKA_AGENT_AUTO_INJECTION: injection
    })
    const expected = markerTable(
      env,
      scanAgents(projectAgentsDir(env)),
      "with-external"
    )

    expect(expected).toBeDefined()
    expect(tableBlock(hookContext(project, injection))).toBe(expected)
  })
})

describe("scanAgents の cacheTtl1h", () => {
  it("experimental のブロックの下に cacheTtl: 1h があるときだけ真にする", () => {
    const project = temporaryProject()
    writeDefinition(project, "a.md", [
      "name: a",
      "experimental:",
      "  cacheTtl: 1h"
    ])
    writeDefinition(project, "b.md", [
      "name: b",
      "experimental:",
      "  cacheTtl: 5m"
    ])
    writeDefinition(project, "c.md", ["name: c", "other:", "  cacheTtl: 1h"])
    writeDefinition(project, "d.md", ["name: d", "cacheTtl: 1h"])
    writeDefinition(project, "e.md", [
      "name: e",
      "experimental:",
      "  other: x",
      '  cacheTtl: "1h"'
    ])
    const flags = Object.fromEntries(
      scanAgents(agentsDir(project)).map((agent) => [
        agent.name,
        agent.cacheTtl1h
      ])
    )
    expect(flags).toEqual({ a: true, b: false, c: false, d: false, e: true })
  })

  it("空行・コメント・末尾コメントを挟んでも読み、入れ子の同名キーは数えない", () => {
    const project = temporaryProject()
    writeDefinition(project, "blank.md", [
      "name: blank",
      "experimental:",
      "",
      "  # note",
      "  cacheTtl: 1h"
    ])
    writeDefinition(project, "comment.md", [
      "name: comment",
      "experimental: # c",
      "  cacheTtl: 1h # why"
    ])
    writeDefinition(project, "nested.md", [
      "name: nested",
      "experimental:",
      "  foo:",
      "    cacheTtl: 1h"
    ])
    const flags = Object.fromEntries(
      scanAgents(agentsDir(project)).map((agent) => [
        agent.name,
        agent.cacheTtl1h
      ])
    )
    expect(flags).toEqual({ blank: true, comment: true, nested: false })
  })
})
