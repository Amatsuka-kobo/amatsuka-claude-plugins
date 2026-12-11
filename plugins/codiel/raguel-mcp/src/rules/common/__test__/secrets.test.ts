import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import { makeArtifact, makeCtx } from "../../testHelpers.js"
import { maskSecrets, secretsRule } from "../secrets.js"

const AWS_KEY = "AKIAABCDEFGHIJKLMNOP"
const HIGH_ENTROPY = "Zq8xK2mP9vL4nR7tW3yB6cD1fG5hJ0sA"

function check(content: string, headingLines: number[] = [], ctx = makeCtx()) {
  return secretsRule.check(
    makeArtifact({ kind: "plan", content, headingLines }),
    ctx
  )
}

describe("secretsRule 既知の形", () => {
  it("AWS アクセスキーを検出し、既定の severity は stop", () => {
    const findings = check(`const key = '${AWS_KEY}'`)
    expect(findings).toHaveLength(1)
    expect(findings[0].message).toContain("aws-access-key")
    expect(findings[0].severity).toBe("stop")
  })

  it.each([
    ["GitHub トークン", `ghp_${"a".repeat(36)}`],
    ["GitHub PAT", `github_pat_${"a".repeat(24)}`],
    ["sk- のトークン", `sk-${"a".repeat(24)}`],
    ["秘密鍵のブロック", "-----BEGIN RSA PRIVATE KEY-----"],
    [
      "JWT",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"
    ],
    ["Slack トークン", "xoxb-1234567890-abcdefg"],
    ["api_key の代入", 'const c = { api_key: "abcdefghijklmnopqrstuvwx" }']
  ])("%s を検出する", (_name, content) => {
    expect(check(content).length).toBeGreaterThan(0)
  })

  it("語の中の sk-(/tmp/task-...)は既知の形として拾わない", () => {
    expect(
      check("cd /tmp/task-utility-chat-recorder-0123456789abcdef")
    ).toEqual([])
  })
})

// 既知の形のトークンは実行時に組み立てる(リポジトリが公開で、プッシュの保護に止められるため)
const REAL_TOKENS: [string, string][] = [
  ["github-token", `${"gh"}${"p_"}${"A1b2".repeat(9)}`],
  ["github-pat", `${"github"}${"_pat_"}${"A1b2C3".repeat(5)}`],
  ["slack-token", `${"xox"}${"b-"}${"1234567890-Ab3dEf9hIj"}`],
  ["aws-access-key", `${"AK"}${"IA"}${"Q7RT2KMN4PLX6VBH"}`],
  ["llm-api-key", `${"s"}${"k-"}${"ant-api03-"}${"Q7rT".repeat(6)}`],
  ["private-key-block", `-----BEGIN ${"OPENSSH PRIVATE"} KEY-----`],
  [
    "jwt",
    `${"ey"}${"JhbGciOiJIUzI1NiJ9"}.${"eyJzdWIiOiIxMjM0NTY3ODkwIn0"}.${"dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"}`
  ]
]

describe("secretsRule 既知の形は stop、推測は ask(#345)", () => {
  it.each(REAL_TOKENS)("%s は stop のまま", (name, token) => {
    const findings = check(`value: "${token}"`)
    expect(findings.some((f) => f.message.includes(name))).toBe(true)
    expect(findings.filter((f) => f.message.includes(name))[0].severity).toBe(
      "stop"
    )
  })

  it("推測の所見(高エントロピー・generic-secret-assignment・url-credentials)は ask", () => {
    expect(check(`key=${HIGH_ENTROPY}`).map((f) => f.severity)).toEqual(["ask"])
    expect(
      check('const c = { api_key: "abcdefghijklmnopqrstuvwx" }').map(
        (f) => f.severity
      )
    ).toEqual(["ask"])
    expect(
      check("postgres://admin:hunter2secret@db.internal.corp.net/app").map(
        (f) => f.severity
      )
    ).toEqual(["ask"])
  })

  it("所見の key は一致した生の値の sha256 で、値そのものは入らない", () => {
    const [f] = check(`key=${AWS_KEY}`)
    expect(f.evidence?.key).toBe(
      createHash("sha256").update(AWS_KEY).digest("hex")
    )
    expect(JSON.stringify(f)).not.toContain(AWS_KEY)
  })
})

describe("secretsRule 誤検知の退行(#345・#344)", () => {
  it.each([
    "ANTHROPIC_MODEL=claude-sonnet-5-5",
    'password = "test-password-12345678"',
    "postgres://postgres:postgres@localhost:5432/app",
    "postgres://user:s3cretValue@127.0.0.1/app",
    "https://user:s3cretValue@example.com/x",
    "AKIAIOSFODNN7EXAMPLE",
    "token = 'xxxxxxxxxxxxxxxxxxxxxxxx'",
    "postgres://u:p@localhost:5432/x",
    "postgres://u:p@localhost",
    'secret = "changeme-changeme-changeme"',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: 環境変数の参照の見本
    'password = "${DB_PASSWORD_VALUE_LONG}"',
    "api_key: $SOME_API_KEY_VALUE_XYZ",
    "const password = 'dummy-credential-value'",
    "const x = useAuthenticatedUserProfileQuery2()",
    "x = 'AuthenticationServiceTest.shouldRejectExpiredToken2'",
    "https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x23-V14-Data-Protection.md",
    'apiKey: "TYPESAFE_API_KEY"',
    "postgres://u:p@localhost",
    `"postgres://u:p@localhost"`,
    'password = "your-api-key-here"',
    "https://app:changeme@prod.corp.io/x",
    "postgres://app:secret@[::1]:5432/app",
    "postgres://app:secret@0.0.0.0/app",
    'password = "<your-password>"',
    "useAuthenticatedUserProfileQuery2",
    "AuthenticationServiceTest.shouldRejectExpiredToken2",
    `${"gh"}${"p_"}${"x".repeat(36)}`
  ])("%s は所見にしない", (line) => {
    expect(check(line)).toEqual([])
  })

  it("値でない位置の高エントロピーな語は測らない", () => {
    expect(check(`${HIGH_ENTROPY} is a name`)).toEqual([])
  })

  it("ダミーでも伏せ字は広いまま", () => {
    const masked = maskSecrets("password = 'test-password-12345678'")
    expect(masked).not.toContain("test-password-12345678")
  })
})

describe("secretsRule ダミーは値の全体がプレースホルダのときだけ(#345 review)", () => {
  const R = "Zq8xK2mP9vL4nR7tW3yB6cD1fG5hJ0sA"
  it.each([
    'password = "Prod$ecret!2026example"',
    "password = 'Cx9$Vb2#Lm8@Qw4!'",
    'api_key = "Zk8$mQ2vLp9XrT4wYn6B"',
    'password: "Latest-Prod-Pass-9"',
    'password = "dev-pass-2024-local-pass"',
    'password = "1234567890123456789"',
    "postgres://u:p@localhost'@evil.io/x",
    'password = "your-api-key-here-1234"',
    `Authorization: bearer ${R}`,
    `foo("${R.slice(0, 29)}==")`,
    'password = "your-api-key-here-please"',
    "postgres://u:p@localhost@evil.io/x",
    "postgres://u:p@localhost\\@evil.io/x",
    "postgres://u:p@localhost,evil.io/x",
    "postgres://u:p@localhost.evil.io",
    "postgres://u:p@127.0.0.1.evil.io/x",
    'password = "user-token-1-user-token-1"',
    "https://admin:dev-pass-2024@prod.corp.io/x",
    "https://admin:local-pass@prod.corp.io/x",
    'password = "sample_Prod2026!Xk9"',
    "https://admin:Pa$sw0rdReal@prod.db.corp.io/x",
    `TOKEN=test_${R}`,
    `TOKEN=${R}test`
  ])("%s は所見になる(ask)", (line) => {
    const f = check(line)
    expect(f.length).toBeGreaterThan(0)
    expect(f.every((x) => x.severity === "ask")).toBe(true)
  })

  it("Latest・Contest の語の中の test に当てない", () => {
    expect(check('password = "Contest-Latest-Pass-9"')).toHaveLength(1)
  })
})

describe("secretsRule 値の位置と文字列リテラル(#345 review)", () => {
  const R = "Zq8xK2mP9vL4nR7tW3yB6cD1fG5hJ0sA"
  const MIXED = "aB3dEfghijK9mNoPqRsT1uVwXyZ"

  it.each([
    `API_TOKEN=${MIXED}`,
    `SECRET=kQwertyU8xZ3mPaB7nL2vR9tY`,
    `Authorization: Bearer ${MIXED}`,
    'password = "K7Q2M9X4B8N3V6C1Z5"',
    'token: "A1B2C3D4E5F6A7B8C9D0"'
  ])("%s は ask になる", (line) => {
    const f = check(line)
    expect(f.length).toBeGreaterThan(0)
    expect(f.every((x) => x.severity === "ask")).toBe(true)
  })

  it("乱数風の 32 字のトークン 100 個は、識別子として外れない", () => {
    for (let i = 0; i < 100; i++) {
      const chars = createHash("sha256")
        .update(`token-${i}`)
        .digest("base64")
        .slice(0, 32)
        .replace(/[+/=]/g, "z")
        .split("")
      chars[0] = "Q"
      chars[5] = "k"
      chars[10] = "7"
      expect(check(`key=${chars.join("")}`).length).toBeGreaterThan(0)
    }
  })

  it.each([
    "https://hooks.slack.com/services/T0123ABCD/B0123ABCD/AbCdEf0123456789",
    "https://discord.com/api/webhooks/123456789012345678/AbCd-EfGh_0123",
    "https://outlook.office.com/webhook/abcd@1234/IncomingWebhook/x",
    "https://corp.webhook.office.com/webhookb2/abcd@1234/IncomingWebhook/x"
  ])("webhook の URL %s は ask になる", (line) => {
    const f = check(`notify(${line})`)
    expect(f.length).toBeGreaterThan(0)
    expect(f.every((x) => x.severity === "ask")).toBe(true)
  })
  it.each([
    `Authorization: Bearer ${R}`,
    `curl -H "Authorization: Bearer ${R}" https://api.corp.io`,
    `x := "${R}"`,
    `x => "${R}"`,
    `{\\"k\\": \\"${R}\\"}`,
    `cli --token ${R}`,
    `cli -p ${R}`,
    `connect("${R}")`,
    `keys = ["${R}"]`
  ])("%s は所見になる", (line) => {
    expect(check(line).length).toBeGreaterThan(0)
  })

  it("generic-secret-assignment と url-credentials には key を付けない", () => {
    const [a] = check('password = "Cx9$Vb2#Lm8@Qw4!"')
    const [b] = check("https://admin:Pa$sw0rdReal@prod.db.corp.io/x")
    expect(a.evidence?.key).toBeUndefined()
    expect(
      check(`-----BEGIN ${"RSA PRIVATE"} KEY-----`)[0].evidence?.key
    ).toBeUndefined()
    expect(b.evidence?.key).toBeUndefined()
    expect(check(`TOKEN=test_${R}`)[0].evidence?.key).toBe(
      createHash("sha256").update(`test_${R}`).digest("hex")
    )
  })
})

describe("secretsRule URL を含む行(所見 A2)", () => {
  it("user:pass@ の形を検出する", () => {
    const findings = check(
      "DATABASE_URL=postgres://admin:hunter2secret@db.internal.corp.net:5432/app"
    )
    expect(findings.map((f) => f.message)).toEqual([
      expect.stringContaining("url-credentials")
    ])
  })

  it(":// を含む行でも ghp_・sk- の既知の形を検出する", () => {
    const ghp = `git clone https://github.com/o/r.git --token ghp_${"A1b2".repeat(9)}`
    const sk = `curl -H "Authorization: Bearer sk-ant-api03-${"Q7rT".repeat(6)}" https://api.example.com`
    expect(check(ghp).some((f) => f.message.includes("github-token"))).toBe(
      true
    )
    expect(check(sk).some((f) => f.message.includes("llm-api-key"))).toBe(true)
  })

  it("URL のホスト名とパスは、部分ごとの判定と 3 種の条件で外れる(W4R2-06)", () => {
    expect(
      check(
        [
          "see https://raguel-api-server-v2.internal.example.com/docs/managed-settings-script-2026/overview and postgres://db.example.com:5432/app",
          "https://github.com/amatsuka-kobo/claude-plugins/commit/a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
          "https://registry.npmjs.org/@typescript-eslint/eslint-plugin-kit/-/eslint-plugin-kit-0.2.8.tgz"
        ].join("\n")
      )
    ).toEqual([])
  })

  it("URL のクエリの高エントロピーな値は拾う(W4R2-06)", () => {
    const findings = check(
      `fetch("https://api.example.com/v1/items?api_key=${HIGH_ENTROPY}&page=2")`
    )
    expect(findings).toHaveLength(1)
    expect(findings[0].message).toContain("高エントロピー")
    expect(findings[0].evidence?.excerpt).not.toContain(HIGH_ENTROPY)
  })

  it("URL のパスは値の位置でないので測らない(例外は webhook の URL で、別のテストで ask)", () => {
    expect(check(`see https://example.com/docs/${HIGH_ENTROPY}`)).toEqual([])
  })

  it("node_modules の行は :// を含んでもエントロピーで測らない", () => {
    expect(
      check(
        `  resolved "https://registry.example.com/x" node_modules/${HIGH_ENTROPY}`
      )
    ).toEqual([])
  })
})

describe("secretsRule エントロピー(所見 A1)", () => {
  // 所見 A1 の標本: unit-id 10 個とよくあるファイル名 6 個で作る 60 行
  const UNITS = [
    "feat-managed-settings-script",
    "feat-readme-test-notice",
    "fix-guard-write-hook-2026",
    "chore-backup-rotation-daemon",
    "feat-intent-driven-gating",
    "fix-resubmission-loop-d5",
    "feat-protected-paths-k1",
    "refactor-panel-provider-codex",
    "feat-jev-context-judge-r19",
    "docs-architecture-adr-009"
  ]
  const FILES = [
    "run.sh",
    "lib/common.sh",
    "readme-test-notice.test.mjs",
    "check-settings.mjs",
    "fixtures/expected-output.json",
    "playwright.config.ts"
  ]
  const SAMPLE = UNITS.flatMap((u) =>
    FILES.map((f) => `+++ b/.codiel/specs/${u}/scripts/${f}`)
  )

  it("60 行の標本は、見出し行として外さなくても 1 件も出ない", () => {
    expect(SAMPLE).toHaveLength(60)
    expect(check(SAMPLE.join("\n"))).toEqual([])
  })

  it("intent のパス・diff の見出し・lockfile の依存名は出ない", () => {
    const content = [
      "intent: docs/intents/2026-09-28-managed-settings-script.md を読む",
      "diff --git a/plugins/codiel/src/hooks/guard-write.ts b/plugins/codiel/src/hooks/guard-write.ts",
      "  /@typescript-eslint/eslint-plugin-kit@0.2.8:"
    ].join("\n")
    expect(check(content)).toEqual([])
  })

  it("英大文字・英小文字・数字の 3 種を含まない長い語は測らない", () => {
    expect(check("a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7")).toEqual([])
    expect(check("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgh")).toEqual([])
    // 40 桁の git ハッシュ
    expect(check("a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2")).toEqual([])
  })

  it("3 種を含む高エントロピーの語は検出する", () => {
    const findings = check(`const token = ${HIGH_ENTROPY}`)
    expect(findings).toHaveLength(1)
    expect(findings[0].message).toContain("高エントロピー")
  })

  it("/ と . で区切った部分ごとに測るので、パスの中の鍵も拾う", () => {
    expect(check(`key: config/${HIGH_ENTROPY}.pem`)).toHaveLength(1)
  })

  it("pnpm-lock の integrity 行は測らない", () => {
    const line =
      "  integrity: sha512-abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=="
    expect(check(line)).toEqual([])
  })
})

describe("secretsRule 見出し行は位置で外す", () => {
  it("headingLines の行は、鍵に見える語を含んでも検査しない", () => {
    const content = [
      `=== ${HIGH_ENTROPY} ===`,
      "本文",
      `=== ${AWS_KEY} ===`
    ].join("\n")
    expect(check(content, [0, 2])).toEqual([])
  })

  it("見出し行の形の文字列でも、headingLines に無ければ検査する", () => {
    const content = `key: ${HIGH_ENTROPY}`
    expect(check(content)).toHaveLength(1)
  })
})

describe("secretsRule allowPatterns はトークンに当てる(所見 A3)", () => {
  it("行の別の場所に当たる正規表現では外れない", () => {
    const ctx = makeCtx({
      rules: { "common/secrets": { allowPatterns: ["dummy-fixture"] } }
    })
    expect(
      check(`const key = '${AWS_KEY}' // dummy-fixture`, [], ctx)
    ).toHaveLength(1)
  })

  it("トークンに当たる正規表現なら外れ、同じ行のほかのトークンは残る", () => {
    const ctx = makeCtx({
      rules: { "common/secrets": { allowPatterns: ["^AKIAABCDEFGHIJKLMNOP$"] } }
    })
    const findings = check(`${AWS_KEY} key=${HIGH_ENTROPY}`, [], ctx)
    expect(findings).toHaveLength(1)
    expect(findings[0].message).toContain("高エントロピー")
  })
})

describe("secretsRule 抜粋と伏せ字(所見 G1・H1)", () => {
  it("抜粋は一致した行の前後 1 行と行番号で、トークンは先頭 4 文字だけ残す", () => {
    const content = [
      "line one",
      "line two",
      `key=${AWS_KEY}`,
      "line four",
      "line five"
    ].join("\n")
    const [finding] = check(content)
    expect(finding.evidence?.line).toBe(3)
    expect(finding.evidence?.location).toBe("3 行目")
    expect(finding.evidence?.excerpt).toBe(
      `2: line two\n3: key=AKIA${"*".repeat(16)}\n4: line four`
    )
    expect(finding.evidence?.excerpt).not.toContain(AWS_KEY)
  })

  it("本文の先頭と末尾では、ある行だけを抜粋する", () => {
    const [finding] = check(`${AWS_KEY}\nnext`)
    expect(finding.evidence?.excerpt).toBe(`1: AKIA${"*".repeat(16)}\n2: next`)
  })

  it("前後の行の別の秘密情報も伏せる", () => {
    const ghp = `ghp_${"A1b2".repeat(9)}`
    const [first] = check(`${AWS_KEY}\n${ghp}`)
    expect(first.evidence?.excerpt).not.toContain(ghp)
    expect(first.evidence?.excerpt).toContain(`ghp_${"*".repeat(32)}`)
  })

  it("message に鍵そのものを書かない", () => {
    for (const f of check(`${AWS_KEY} key=${HIGH_ENTROPY}`)) {
      expect(f.message).not.toContain(AWS_KEY)
      expect(f.message).not.toContain(HIGH_ENTROPY)
    }
  })
})

describe("secretsRule code の diff は追加行だけを見る(所見 R2-05)", () => {
  function diffWith(lines: string[]): string {
    return [
      "diff --git a/a.ts b/a.ts",
      "index 1111111..2222222 100644",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,3 +1,3 @@",
      ...lines
    ].join("\n")
  }
  const run = (lines: string[]) => {
    const content = diffWith(lines)
    const headingLines = [0, 1, 2, 3, 4]
    return secretsRule.check(
      makeArtifact({ kind: "code", content, headingLines }),
      makeCtx()
    )
  }

  it("削除行だけにある秘密情報では出さない", () => {
    expect(
      run([`-const k = '${AWS_KEY}'`, "+const k = process.env.K"])
    ).toEqual([])
  })

  it("文脈行だけにある秘密情報では出さない", () => {
    expect(run([` const k = '${AWS_KEY}'`, "+const x = 1"])).toEqual([])
  })

  it("追加行にあれば出し、位置は diff の本文の行番号を指す", () => {
    const findings = run([` const a = 1`, `+const k = '${AWS_KEY}'`])
    expect(findings).toHaveLength(1)
    expect(findings[0].evidence?.line).toBe(7)
  })

  it("plan など code 以外の本文は全行を見る", () => {
    const findings = secretsRule.check(
      makeArtifact({ kind: "plan", content: `-const k = '${AWS_KEY}'` }),
      makeCtx()
    )
    expect(findings).toHaveLength(1)
  })

  it("maskSecrets は削除行と文脈行の秘密情報も伏せる", () => {
    const masked = maskSecrets(
      diffWith([`-const k = '${AWS_KEY}'`, ` const c = '${AWS_KEY}'`])
    )
    expect(masked).not.toContain(AWS_KEY)
  })
})

describe("maskSecrets", () => {
  it("行の数と各行の長さを変えずに伏せる", () => {
    const text = `a\nkey=${AWS_KEY}\npostgres://admin:hunter2secret@db/x\n${HIGH_ENTROPY}`
    const masked = maskSecrets(text)
    expect(masked.split("\n").map((l) => l.length)).toEqual(
      text.split("\n").map((l) => l.length)
    )
    expect(masked).not.toContain(AWS_KEY)
    expect(masked).not.toContain("hunter2secret")
    expect(masked).not.toContain(HIGH_ENTROPY)
    expect(masked.split("\n")[0]).toBe("a")
  })

  it("PEM の秘密鍵は本体の行まで伏せる", () => {
    const body = "MIIEowIBAAKCAQEA7bq0x9pYd"
    const text = `前\n-----BEGIN RSA PRIVATE KEY-----\n${body}\n-----END RSA PRIVATE KEY-----\n後`
    const masked = maskSecrets(text)
    expect(masked).not.toContain(body)
    expect(masked.split("\n")).toHaveLength(5)
    expect(masked.split("\n")[0]).toBe("前")
    expect(masked.split("\n")[4]).toBe("後")
  })

  it("URL のクエリの高エントロピーな値を伏せ、ホスト名とパスは残す(W4R2-06)", () => {
    const text = `https://api.example.com/v1/items?token=${HIGH_ENTROPY}`
    const masked = maskSecrets(text)
    expect(masked).not.toContain(HIGH_ENTROPY)
    expect(masked.startsWith("https://api.example.com/v1/items?")).toBe(true)
    expect(masked).toHaveLength(text.length)
  })

  it("秘密情報の無い本文はそのまま返す", () => {
    const text =
      "docs/intents/2026-09-28-managed-settings-script.md\n日本語の説明"
    expect(maskSecrets(text)).toBe(text)
  })
})

describe("所見の値は必ず伏せ字になる(#359 のレビュー)", () => {
  // 乱数風の値。左側が同じ文字の繰り返しでも、所見の値が伏せ字に残らないこと
  const value = [
    "Zq8x",
    "K2mP",
    "9vL4",
    "nR7t",
    "W3yB",
    "6cD1",
    "fG5h",
    "J0sA"
  ].join("")
  it.each([
    `${"a".repeat(50)}=${value}`,
    `${"AB".repeat(17)}=${value}`,
    `K_${"a".repeat(60)}=${value}`,
    `API_KEY=${value}`
  ])("%s", (line) => {
    const findings = secretsRule.check(
      makeArtifact({ kind: "plan", content: line }),
      makeCtx()
    )
    expect(findings.length).toBeGreaterThan(0)
    expect(maskSecrets(line)).not.toContain(value)
  })
})

// 実在しない値。`/` を含む 40 文字で、英大文字・英小文字・数字を含む(部品は実行時に連結する)
const AWS_SECRET = `${"Qm7Tz/Kp2R"}${"vXw9Lc+Hd4Nb"}${"Yf6Gs/Ej3Ua"}${"Pt8Vo1R"}`

describe("AWS のシークレットアクセスキーは区切らずに測る(#384)", () => {
  it("40 文字の値の長さ", () => {
    expect(AWS_SECRET).toHaveLength(40)
  })

  it.each([
    `AWS_SECRET_ACCESS_KEY=${AWS_SECRET}`,
    `aws_secret_access_key = "${AWS_SECRET}"`,
    `"SecretAccessKey": "${AWS_SECRET}"`,
    `secretAccessKey: '${AWS_SECRET}'`,
    `export AWS_SECRET_ACCESS_KEY=${AWS_SECRET}`
  ])("名前つきの値を ask で出し、鍵は値の sha256: %s", (line) => {
    const findings = check(line)
    expect(findings).toHaveLength(1)
    expect(findings[0].severity).toBe("ask")
    expect(findings[0].message).toContain("aws-secret-access-key")
    expect(findings[0].evidence?.key).toBe(
      createHash("sha256").update(AWS_SECRET).digest("hex")
    )
    expect(maskSecrets(line)).not.toContain(AWS_SECRET.slice(8))
  })

  it("名前が無くても、40 文字の形なら値の位置で出す", () => {
    const findings = check(`token: ${AWS_SECRET}`)
    expect(findings).toHaveLength(1)
    expect(findings[0].message).toContain("aws-secret-access-key")
    expect(findings[0].evidence?.key).toBe(
      createHash("sha256").update(AWS_SECRET).digest("hex")
    )
  })

  it("AWS の公式の見本とプレースホルダは出さない", () => {
    const example = `${"wJalrXUtnFEMI/K7MDENG/"}${"bPxRfiCY"}EXAMPLEKEY`
    expect(check(`AWS_SECRET_ACCESS_KEY=${example}`)).toEqual([])
    expect(check(`token: ${example}`)).toEqual([])
    expect(check(`AWS_SECRET_ACCESS_KEY=${"x".repeat(40)}`)).toEqual([])
  })

  it("パスは 40 文字でも出さない", () => {
    expect(check("path: docs/guides/reference/getting-started/a1b2")).toEqual(
      []
    )
  })
})

describe("better-agentics-hash などのハッシュの値は測らない(#384)", () => {
  const hash = Buffer.from(
    JSON.stringify({
      description: "5aab01a4e76e602c",
      preamble: "0dfca067d526ad2f"
    })
  ).toString("base64")
  it.each([
    `better-agentics-hash: ${hash}`,
    `better_agentics_hash = "${hash}"`,
    `"contentHash": "${hash}"`,
    `checksum: ${hash}`,
    `"digest": "${hash}"`,
    `integrity=${hash}`
  ])("%s", (line) => {
    expect(check(line)).toEqual([])
  })

  it("キーの名前がハッシュでなければ、同じ base64 の値も測る", () => {
    expect(check(`api_key: ${hash}`).length).toBeGreaterThan(0)
    expect(check(`hashed_value_of_token: ${hash}`).length).toBeGreaterThan(0)
  })

  it("リポジトリの .claude/agents の frontmatter の形を出さない", () => {
    const content = `---\nname: x\nbetter-agentics-hash: ${hash}\n---\n本文`
    expect(check(content)).toEqual([])
  })
})

describe("maskSecrets は長い 1 語の行でも線形の時間(#384)", () => {
  const N = 200_000
  it.each([
    ["英数字", "aB3".repeat(Math.floor(N / 3))],
    ["小文字と -", "ab-".repeat(Math.floor(N / 3))],
    ["eyJ の連続", "eyJ".repeat(Math.floor(N / 3))],
    ["`.` 区切り", "a.".repeat(N / 2)],
    [
      "トークンが多数の行",
      "Zq8xK2mP9vL4nR7tW3yB6cD1fG5hJ0sA/".repeat(Math.floor(N / 33))
    ]
  ])("%s の 20 万文字が 1 秒未満", (_name, line) => {
    const t = performance.now()
    const masked = maskSecrets(line)
    expect(performance.now() - t).toBeLessThan(1000)
    expect(masked).toHaveLength(line.length)
  })
})

describe("語の途中から始まる JWT も stop(#384 のレビュー)", () => {
  const jwt = `${"ey"}${"JhbGciOiJIUzI1NiJ9"}.${"eyJzdWIiOiIxMjM0NTY3ODkwIn0"}.${"dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"}`
  it.each([
    `Authorization=Bearer%20${jwt}`,
    `"Bearer\\n${jwt}"`,
    `access_token_${jwt}`,
    `file-${jwt}.json`,
    `abc${jwt}`,
    jwt
  ])("%s", (line) => {
    const findings = check(line)
    expect(findings.some((f) => f.message.includes("jwt"))).toBe(true)
    expect(findings.find((f) => f.message.includes("jwt"))?.severity).toBe(
      "stop"
    )
  })
})

describe("ハッシュ名の除外は値を直接持つキーの名前で判定する(#384 のレビュー)", () => {
  const hash = Buffer.from(
    JSON.stringify({
      description: "5aab01a4e76e602c",
      preamble: "0dfca067d526ad2f"
    })
  ).toString("base64")
  it.each([
    `secret-hash: ${hash}`,
    `api_key_digest=${hash}`,
    `SECRET_KEY_HASH=${hash}`,
    `client_secret_digest: ${hash}`,
    `access_token_hash: ${hash}`,
    `run --x-hash=1 --token ${hash}`,
    `file-hash: x, --password ${hash}`
  ])("%s は測る", (line) => {
    expect(check(line).length).toBeGreaterThan(0)
  })

  it("passwordHash は外す", () => {
    expect(check(`passwordHash: ${hash}`)).toEqual([])
  })
})

describe("AWS のシークレットアクセスキーの形は、/ が 4 個以上ならパス(#384 のレビュー)", () => {
  it("パスは出さない", () => {
    expect(check("dir: Packages/Core/Utils/Format2/StringHelper")).toEqual([])
  })
})

describe("JWT の前にドット区切りの部分がある形も stop(#384 の再レビュー)", () => {
  const jwt = `${"ey"}${"JhbGciOiJIUzI1NiJ9"}.${"eyJzdWIiOiIxMjM0NTY3ODkwIn0"}.${"dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"}`
  it.each([
    `v1.${jwt}`,
    `foo.barbar.${jwt}`,
    `api.example.com.${jwt}`,
    `token=v1.${jwt}`,
    `a.b.c.${jwt}`,
    `xxxx${jwt}`,
    `Bearer xxxx_${jwt}`
  ])("%s", (line) => {
    const f = check(line).find((x) => x.message.includes("jwt"))
    expect(f?.severity).toBe("stop")
    expect(maskSecrets(line)).not.toContain(jwt.slice(8))
  })
})

describe("AWS の形のパスは所見にしないが伏せ字にする(#384 の再レビュー)", () => {
  it("/ が 4 個以上の値は、所見は出さず伏せる", () => {
    const v = `${"Qm7Tz/Kp2R"}${"vXw9Lc/Hd4N"}${"bYf6Gs/Ej3U"}${"aPt8V/o1"}`
    expect(v).toHaveLength(40)
    expect(check(`dir: ${v}`)).toEqual([])
    expect(maskSecrets(`dir: ${v}`)).not.toContain(v.slice(8))
  })
})

describe("ハッシュ名の判定で秘密を指す語を外さない(#384 の再レビュー)", () => {
  const hash = Buffer.from(
    JSON.stringify({
      description: "5aab01a4e76e602c",
      preamble: "0dfca067d526ad2f"
    })
  ).toString("base64")
  it.each([
    `pass_hash: ${hash}`,
    `pwd-digest=${hash}`,
    `authHash: ${hash}`,
    `session_hash: ${hash}`,
    `cookie_checksum: ${hash}`
  ])("%s は測る", (line) => {
    expect(check(line).length).toBeGreaterThan(0)
  })
  it("passwordHash は外す", () => {
    expect(check(`passwordHash: ${hash}`)).toEqual([])
  })
})
