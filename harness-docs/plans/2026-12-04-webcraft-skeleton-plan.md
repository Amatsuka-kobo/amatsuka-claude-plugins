# webcraft の骨組みと better-agentics の規律の改修 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** webcraft プラグインの骨組みと、案内文の注入 hook を作る。あわせて better-agentics の規律を改め、委譲先が案内文のスキルを読めるようにする。

**Architecture:** hook のスクリプトは `references/guide.md` を読み、目印を `skills` ディレクトリの絶対パスに置き換えて `additionalContext` に出す。入力の解釈と出力の組み立ては純粋関数 `run` に置き、入出力だけをエントリポイントに置く。better-agentics は参照文書・orchestration スキル・README の文面だけを変える。

**Tech Stack:** TypeScript(ESM)、esbuild、vitest、biome、pnpm workspace。

**Spec:** `harness-docs/design/2026-12-04-webcraft-design.md`

対象の Issue は #95 と #96 である。次の作業はこの計画の対象外で、括弧内の Issue で行う。

- 5領域の規律の本文と `docs/sources.md`(#97〜#101)。
- description の作り直しと `evals/`、marketplace への登録、ルートの README、Serena のメモリ、ARCHITECTURE の追随(#102)。
- プラグインのキャッシュにある `SKILL.md` の Read に許可の確認が出るかの実機確認(#102)。キャッシュに入るのは marketplace への登録後である。

## Global Constraints

- webcraft のバージョンは `0.1.0-dev` で、`plugin.json` と `package.json` で同じ値にする。
- 案内文 `references/guide.md` は日本語で書き、コードポイントで2,000文字以内に収める。
- 目印は `{{SKILLS_DIR}}` である。
- 5つのスキルの名前は `frontend`・`backend`・`infra`・`data`・`security` である。
- 印は `(既存より優先)` である。
- `SKILL.md` の frontmatter に `allowed-tools`・`disallowed-tools`・`hooks` を書かない。
- `plugins/webcraft/references/` と `skills/` の文書には、他のプラグインの名前とリポジトリルート固有のパスを書かない。
- 次の文書を書く前に `prompt-smith:prompt-smith` を起動する。対象は webcraft の `references/guide.md` と5つの `SKILL.md`、better-agentics の `references/subagent-policy.md` と `skills/orchestration/SKILL.md` である。
- webcraft の `SKILL.md` の description は `prompt-smith:skill-creator` の担当なので、この計画では仮の1文を置き、#102 で作り直す。
- TypeScript と Markdown の編集は Serena の編集ツールで行う。
- `scripts/` は手で編集せず、ビルドで生成する。
- コードは biome の整形に合わせる。各 Task のコミットの前に `pnpm exec biome check --write plugins/webcraft` を実行し、整形の差分をそのコミットに入れる。
- `tsx`・`esbuild`・`vitest` はルートの開発依存を使う。webcraft の `package.json` に依存を書かない。
- 移行元プロジェクトの固有名を、ファイル・コミットメッセージ・PR に書かない。

## Review Focus

- hook の入力が配列・文字列・`null` の JSON でも、`hook_event_name` が無いか文字列でないときも、何も出力しない。Task 1 のテストで確かめる。
- `references/guide.md` が空か空白だけのときは、何も出力しない。Task 1 のテストで確かめる。
- プラグインのパスが `$&` のような置換パターンの文字を含んでも、パスがそのまま埋め込まれる。Task 1 のテストで確かめる。
- プラグインのパスに空白や日本語が含まれても、埋め込んだパスが符号化されない。`run` の範囲は Task 1 で確かめる。エントリポイントがパスを求める範囲は、Task 2 の結線のテストで、パスの指すファイルが実在することで確かめる。
- ビルドした `scripts/inject.mjs` から見た `../references/guide.md` と `../skills` が、ソースから見た場所と同じである。Task 2 の Step 6 で確かめる。

---

### Task 1: 案内文を組み立てる関数 `run`

**Files:**
- Create: `plugins/webcraft/src/lib/run.ts`
- Test: `plugins/webcraft/src/lib/__test__/run.test.ts`

**Interfaces:**
- Produces: `run(stdin: string, readGuide: () => string, skillsDir: string): string`。出力する JSON の1行を改行つきで返す。何も出力しないときは空文字列を返す。

- [ ] **Step 1: 依存を入れる**

Run: `pnpm install`
Expected: worktree に `node_modules` ができる。

- [ ] **Step 2: 失敗するテストを書く**

```ts
import { expect, test } from "vitest"
import { run } from "../run.js"

const guide = () =>
  "読む: {{SKILLS_DIR}}/frontend/SKILL.md と {{SKILLS_DIR}}/data/SKILL.md\n"
const input = (event: unknown) => JSON.stringify({ hook_event_name: event })

test.each([
  "SessionStart",
  "SubagentStart"
])("%s では目印をすべて絶対パスに置き換えて出力する", (event) => {
  const out = JSON.parse(run(input(event), guide, "/p/日本 語/skills"))
  expect(out).toEqual({
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext:
        "読む: /p/日本 語/skills/frontend/SKILL.md と /p/日本 語/skills/data/SKILL.md\n"
    }
  })
})

test("置換パターンの文字を含むパスをそのまま埋め込む", () => {
  const out = JSON.parse(run(input("SessionStart"), guide, "/p/$&/$1"))
  expect(out.hookSpecificOutput.additionalContext).toContain(
    "/p/$&/$1/frontend/SKILL.md"
  )
})

test("出力は改行で終わる1行である", () => {
  expect(run(input("SessionStart"), guide, "/s")).toMatch(/^[^\n]+\n$/)
})

test.each([
  ["対象外のイベント", input("UserPromptSubmit")],
  ["イベント名が文字列でない", input(1)],
  ["イベント名が無い", "{}"],
  ["JSON が null", "null"],
  ["JSON が配列", "[]"],
  ["JSON が文字列", '"SessionStart"'],
  ["JSON として読めない", "not json"]
])("%s では何も出力しない", (_, stdin) => {
  expect(run(stdin, guide, "/s")).toBe("")
})

test("案内文を読めないときは何も出力しない", () => {
  const broken = () => {
    throw new Error("ENOENT")
  }
  expect(run(input("SessionStart"), broken, "/s")).toBe("")
})

test.each(["", " \n\t"])("案内文が空白だけのときは何も出力しない", (body) => {
  expect(run(input("SessionStart"), () => body, "/s")).toBe("")
})
```

- [ ] **Step 3: テストが失敗することを確かめる**

Run: `pnpm exec vitest run plugins/webcraft`
Expected: `../run.js` を解決できず FAIL。

- [ ] **Step 4: `run` を `plugins/webcraft/src/lib/run.ts` に実装する**

- 対象のイベントかを判定した後で `readGuide` を呼ぶ。
- 置き換えは `replaceAll("{{SKILLS_DIR}}", () => skillsDir)` で行う。置き換える値を関数で渡し、置換パターンとして解釈させない。
- 案内文の前後の空白は削らず、そのまま `additionalContext` に入れる。

- [ ] **Step 5: テストと整形を通す**

Run: `pnpm exec vitest run plugins/webcraft && pnpm exec biome check --write plugins/webcraft`
Expected: テストが PASS し、biome がエラーを出さない。

- [ ] **Step 6: コミットする**

```bash
git add plugins/webcraft
git commit -m "feat(webcraft): 案内文を組み立てる関数を追加する"
```

### Task 2: 案内文・スキルの雛形・hook・README

**Files:**
- Create: `plugins/webcraft/references/guide.md`
- Create: `plugins/webcraft/skills/{frontend,backend,infra,data,security}/SKILL.md`
- Create: `plugins/webcraft/src/inject.ts`
- Create: `plugins/webcraft/build.ts`
- Create: `plugins/webcraft/package.json`
- Create: `plugins/webcraft/scripts/inject.mjs`(ビルドの出力)
- Create: `plugins/webcraft/hooks/hooks.json`
- Create: `plugins/webcraft/.claude-plugin/plugin.json`
- Create: `plugins/webcraft/README.md`
- Modify: `pnpm-workspace.yaml`(`packages` に `plugins/webcraft` を追加)
- Test: `plugins/webcraft/src/__test__/inject.test.ts`

**Interfaces:**
- Consumes: Task 1 の `run(stdin, readGuide, skillsDir)`。

- [ ] **Step 1: 失敗するテストを書く**

`src/inject.ts` を子プロセスで起動し、実物の案内文とスキルの雛形で結線を確かめる。

```ts
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"

const TSX_CLI = createRequire(import.meta.url).resolve("tsx/cli")
const SCRIPT = fileURLToPath(new URL("../inject.ts", import.meta.url))
const DOMAINS = ["frontend", "backend", "infra", "data", "security"]

function inject(event: string): string {
  return execFileSync(process.execPath, [TSX_CLI, SCRIPT], {
    encoding: "utf8",
    input: JSON.stringify({ hook_event_name: event })
  })
}

const context: string = JSON.parse(inject("SubagentStart")).hookSpecificOutput
  .additionalContext

test("案内文は2,000文字以内で、目印を残さない", () => {
  expect([...context].length).toBeLessThanOrEqual(2000)
  expect(context).not.toContain("{{")
})

test.each(DOMAINS)("案内文は %s のスキル名と、実在する SKILL.md のパスを持つ", (domain) => {
  expect(context).toContain(`webcraft:${domain}`)
  const found = context.match(
    new RegExp(`\\S+/skills/${domain}/SKILL\\.md`)
  )?.[0]
  expect(found && fs.existsSync(found)).toBe(true)
})

test.each(DOMAINS)("%s の SKILL.md は確認の出る frontmatter のキーを持たず、印の意味を持つ", (domain) => {
  const skill = fs.readFileSync(
    new URL(`../../skills/${domain}/SKILL.md`, import.meta.url),
    "utf8"
  )
  const frontmatter = skill.split("---")[1]
  expect(frontmatter).toContain(`name: ${domain}`)
  expect(frontmatter).not.toMatch(/^(allowed-tools|disallowed-tools|hooks):/m)
  expect(skill).toContain("(既存より優先)")
})

test("対象外のイベントでは何も出力しない", () => {
  expect(inject("Stop")).toBe("")
})
```

パスの検査は、案内文がパスを空白で区切って書くことを前提にする。パスに空白を含む場所で開発するときは、この検査が失敗する。

- [ ] **Step 2: テストが失敗することを確かめる**

Run: `pnpm exec vitest run plugins/webcraft`
Expected: `inject.ts` が無く FAIL。

- [ ] **Step 3: `references/guide.md` を書く**

`prompt-smith:prompt-smith` を起動してから書く。次の内容を、この順で持たせる。

- 読む条件。Web システムのコードや構成を変更するかレビューするとき、作業の前に、当たる領域のベストプラクティスを読む。
- 領域の判定規則3項目。設計書のセクション4の箇条書きのとおりにする。
- 5領域の表。列は領域・範囲・スキル名(`webcraft:<領域>`)・パス(`{{SKILLS_DIR}}/<領域>/SKILL.md`)とする。範囲は設計書のセクション4の表のとおりにする。
- 読み方3項目。Skill ツールがあればスキル名で起動する。無ければパスを Read で読む。Read が拒否されたら本文なしで作業を続け、読めなかった領域を報告に書く。

- [ ] **Step 4: 5つの `SKILL.md` の雛形を書く**

`prompt-smith:prompt-smith` を起動してから書く。

- frontmatter は `name: <領域>` と `description` の2つだけにする。
- description は「<設計書のセクション4の表の範囲> を実装またはレビューするときのベストプラクティス。」の形の仮の1文にする。
- 本文は見出し `# <領域> のベストプラクティス` と、次の意味の2項目だけにする。
  - 文末に `(既存より優先)` のある規律は、既存のパターンに反しても守る。
  - `(既存より優先)` の無い規律が既存のパターンと食い違うときは、既存のパターンに合わせ、食い違いを作業の報告に書く。

- [ ] **Step 5: `src/inject.ts`・`build.ts`・`package.json`・`hooks/hooks.json`・`plugin.json` を作る**

- `src/inject.ts` は、標準入力の全文、`../references/guide.md` を読む関数、`../skills` の絶対パスを `run` に渡し、戻り値を標準出力へ書く。2つのパスは `fileURLToPath(new URL(<相対パス>, import.meta.url))` で求める。標準入力の読み込みに失敗したときは、何も出力せずに終了コード0で終わる。
- `build.ts` は `plugins/native-japanese/build.ts` と同じ設定で、`entryPoints` を `{ inject: "./src/inject.ts" }` だけにする。
- `package.json` は `name` を `webcraft-scripts`、`version` を `0.1.0-dev`、`private` を `true`、`type` を `module`、`scripts.build` を `tsx build.ts` にする。
- `pnpm-workspace.yaml` の `packages` に `plugins/webcraft` を追加し、`pnpm install` を実行する。
- `hooks/hooks.json` は `plugins/native-japanese/hooks/hooks.json` の `SessionStart` と `SubagentStart` の形に合わせ、`node "${CLAUDE_PLUGIN_ROOT}/scripts/inject.mjs"` を `timeout: 10` で登録する。matcher は付けない。`description` は「セッションの開始時とサブエージェントの起動時に、Web システム開発のベストプラクティスのスキルの案内を注入する」にする。
- `plugin.json` は `name` を `webcraft`、`version` を `0.1.0-dev` にする。`description` は「Web システム開発のベストプラクティスを、フロントエンド・バックエンド・インフラ・データ・セキュリティの5領域のスキルで提供し、メインセッションとサブエージェントに作業の領域に合うものを読ませるプラグイン」にする。

- [ ] **Step 6: ビルドし、ビルドの出力で動作を確かめる**

Run: `pnpm run build`
Expected: 全プラグインのビルドが成功する。

Run: `echo '{"hook_event_name":"SubagentStart"}' | node plugins/webcraft/scripts/inject.mjs`
Expected: 1行の JSON が出る。`additionalContext` に `{{SKILLS_DIR}}` が残らず、5つのパスが実在するファイルを指す。

Run: `echo '{"hook_event_name":"Stop"}' | node plugins/webcraft/scripts/inject.mjs; echo "exit=$?"`
Expected: `exit=0` だけが出る。

- [ ] **Step 7: README を書く**

- 見出しは「概要」「インストール」「使い方」「許可の設定」とする。
- 「インストール」は、ルートの README にある他のプラグインと同じ手順を webcraft の名前で書く。
- 「許可の設定」には、キャッシュの `SKILL.md` に対する Read の許可ルールの例を載せる。このルールは Skill ツールの無いエージェントに必要である。
  - 例は `~/.claude/plugins/cache/` の下の webcraft のディレクトリを指し、バージョンのディレクトリをワイルドカードにする。
  - ルールの書式は、Context7 で Claude Code の permissions の文書を引いて確かめてから書く。
  - 確認が出る許可モードは実機で未確認なので、README には「許可の確認が出る環境では」という条件を付けて書く。

- [ ] **Step 8: 検査を通す**

Run: `pnpm exec biome check --write plugins/webcraft && pnpm run lint && pnpm run typecheck && pnpm run test`
Expected: すべて成功する。

- [ ] **Step 9: 新しいセッションで hook の発火を確かめる**

`claude -p --plugin-dir plugins/webcraft` で新しいセッションを起動し、メインセッションとサブエージェントの両方に、案内文の「領域の判定」の1項目目を引用させる。依頼文に書いた文字列の有無を尋ねると、注入が無くても「ある」と答えるので、案内文にしか無い文を引用させる。

Expected: 両方が案内文の1項目目を引用する。どちらかが引用できなかったときは、hook の定義とスクリプトの出力を調べる。

- [ ] **Step 10: コミットする**

```bash
git add plugins/webcraft pnpm-workspace.yaml pnpm-lock.yaml
git commit -m "feat(webcraft): 案内文の注入 hook とスキルの雛形を追加する"
```

### Task 3: better-agentics の規律の改修(#96)

**Files:**
- Modify: `plugins/better-agentics/references/subagent-policy.md`(「スキル」のセクション)
- Modify: `plugins/better-agentics/skills/orchestration/SKILL.md`(「依頼文」のセクションの、スキルを使わせる項目)
- Modify: `plugins/better-agentics/README.md`(「更新で変わる挙動」のセクションを追加)
- Modify: `plugins/better-agentics/.claude-plugin/plugin.json` と `plugins/better-agentics/package.json`(`0.0.6-dev` から `0.0.7-dev`)

実装後のレビューを受けて、この Task の「起動時に注入された文」は「hook が起動時に注入した文」に絞った。MCP サーバーの説明文や CLAUDE.md が示したスキルは対象にしない。

スキルの読み込みの規律を書いているのは、上の `subagent-policy.md` と orchestration スキルの2か所だけである。役割断片(`assets/roles/`)に同じ規律は無いので、言語ごとの文面の追随は要らない。`subagent-policy.md` は実行時に読まれるので、ビルドの出力は変わらない。

- [ ] **Step 1: `subagent-policy.md` の「スキル」のセクションを書き換える**

`prompt-smith:prompt-smith` を起動してから書く。3項目の意味を次のとおりにする。

- 読んでよいのは、依頼文か、起動時に注入された文が、名前と SKILL.md のパスで示したスキルである。読み方(Skill ツールがあればロードし、無ければパスから Read で読む)は変えない。
- description が作業に当てはまっても、どちらにも示されていないスキルは読まない。
- 3項目目の「必要なら報告して差し戻す」は変えない。

- [ ] **Step 2: orchestration スキルの記述を追随させる**

`prompt-smith:prompt-smith` を起動してから書く。「依頼文」のセクションにある文「示していないスキルを、委譲先は読まない。」を、次の意味に直す。

- 委譲先は、依頼文も起動時に注入された文も示していないスキルを読まない。

同じ項目の他の文と、配下の箇条書きは変えない。

- [ ] **Step 3: README に「更新で変わる挙動(0.0.7-dev)」を追加する**

「更新で変わる挙動(0.0.6-dev)」のセクションの直後に置き、次の1項目を書く。

- 起動時に注入された文が、スキルを名前と SKILL.md のパスで示すことがある。委譲先は、このスキルも読むようになった。description を見て自分から読み込む動きは、今までどおり行わない。

- [ ] **Step 4: バージョンを上げ、検査を通す**

Run: `pnpm run build && pnpm run lint && pnpm run typecheck && pnpm run test`
Expected: すべて成功する。`plugins/better-agentics/scripts/` に差分が出ない。

- [ ] **Step 5: コミットする**

```bash
git add plugins/better-agentics
git commit -m "fix(better-agentics): 起動時に注入された文が示すスキルを委譲先が読めるようにする"
```
