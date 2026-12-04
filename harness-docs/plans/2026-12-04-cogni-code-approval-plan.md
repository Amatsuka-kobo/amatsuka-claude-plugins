# cogni-code プロジェクトの設定の承認 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** プロジェクトの設定(`.claude/cogni-code.json` と `.claude/cogni-code.local.json`)のサーバー定義を、利用者がダイアログで承認してから起動するようにする(Issue #119)。

**Architecture:** `config` がサーバー定義に出どころを付け、同じ名前の定義を置き換えずに返す。`approval` が鍵の計算・記録・尋ねる処理を担う。`Pool` が候補を起動する直前に承認を確かめ、承認されない候補を飛ばす。尋ねる処理は `server.ts` が MCP の SDK の `elicitInput` で渡す。

**Tech Stack:** TypeScript 6(ESM)、Node.js 26、`@modelcontextprotocol/sdk` 1.30、`zod`、vitest。

**Spec:** `harness-docs/design/2026-12-04-cogni-code-design.md` のセクション「プロジェクトの設定のサーバー定義は、利用者がダイアログで承認してから起動する」と、その前のセクション「言語サーバーの定義は、内蔵の対応表と、プロジェクトとユーザーの3つの設定ファイルから得る」。

## 実装の後に変えた規則

この計画は、着手の前に書いたものである。レビューで次の規則を変えた。食い違うときは、設計書が正しい。

| 計画の記述 | 実装の後の規則 |
| --- | --- |
| 稼働中の候補を探すループでは、`approve` を呼ばない | 予備の候補が稼働していても、優先の高い候補のうち、承認が必要で答えの出ていないものは尋ね直す |
| `display` が置き換える文字を、1つずつ挙げる | Unicode のカテゴリと性質で決める |
| 設定ファイルの読み方に触れていない | ブロックしない開き方で種類を確かめ、1MiB と入れ子64階層を上限にする |
| 同じ内容の定義の扱いに触れていない | 承認が必要な定義は、1回の呼び出しで1度だけ尋ねる。承認の要らない定義は、同じ内容のプロジェクトの定義が承認されなくても起動する |
| `spawn` の同期の例外に触れていない | `StartError` にして、次の候補へ進む |

## Global Constraints

- ランタイム依存を増やさない。ハッシュは `node:crypto` を使う。
- 他のプラグインの `src/` を import しない。
- テストは `plugins/cogni-code/src/__test__/<対象ファイル名>.test.ts` に置く。
- `dist/` を手で編集しない。各 Task のコミットの前に `pnpm --filter "./plugins/cogni-code" build` を実行し、`plugins/cogni-code/dist/` の差分を同じコミットに入れる。
- バージョンは `0.1.0-dev` のまま据え置く。dev から main にまだ出ていない。
- コメントとコミットメッセージは日本語で書く。コミットメッセージの末尾に `Refs #119` を書く。
- 各 Task の終わりに、`pnpm vitest run plugins/cogni-code`・`pnpm run typecheck`・`pnpm run lint` が通る。
- テストは、記録の置き場と `CLAUDE_CONFIG_DIR` に一時ディレクトリを渡す。開発者のホームの記録を読み書きしない。
- テストで起動する言語サーバーは、`src/testing/fake-language-server.mjs` だけにする。実物の言語サーバーが開発者の PATH にあっても、テストの結果が変わらない。
- この worktree のシェルは、`git` の語を含む複合コマンドとヒアドキュメントを拒否する。ファイルは Write で書き、git を使う検証はテストコードの中から行う。
- Task 1〜3 のコミットの時点では、プロジェクトの設定のサーバー定義は、この計画の前と同じく承認なしで起動する。承認がつながるのは Task 4 である。PR は Task 5 まで揃えてからマージする。

## Review Focus

仕様が暗に求めるが、仕様のテストの表に無い入力。各行のテストは、括弧内の Task に入れてある。

1. 承認の後に、設定ファイルのサーバー定義を1文字だけ変える(`settings` の中の値など)。尋ね直すことを期待する(Task 2)。
2. 記録のファイルが、承認を確かめている最中に別のプロセスから書き換わる。確かめるたびに読み直し、消された承認を使わないことを期待する(Task 2)。
3. サーバー名・設定ファイルのパス・定義の値に、改行・制御文字・文字の向きを変える文字が入っている。ダイアログの表示を偽装できないことを期待する(Task 2)。
4. プロジェクトの設定が、ユーザーの設定と同じ名前を使い、利用者が断る。ユーザーの設定の定義で結果が返ることを期待する(Task 3・4)。
5. 承認が必要な候補への呼び出しが、同時に複数来る。ダイアログが1つだけ出て、起動も1回であることを期待する(Task 2・3)。

---

## File Structure

| ファイル | 変更 |
| --- | --- |
| `src/config.ts` | サーバー定義に出どころを付ける。同じ名前の定義を置き換えずに返す。壊れたプロジェクトの設定を読み飛ばす。定義の正規の JSON を作る関数を置く |
| `src/approval.ts` | 追加。鍵の計算、文面、記録の読み書き、尋ねる処理の呼び出し、断りの記憶、同時の呼び出しの共有 |
| `src/pool.ts` | 組の区別に定義の正規の JSON を使う。候補を起動する直前に承認を確かめ、飛ばした候補を返す |
| `src/language-server.ts` | `definition` を公開する |
| `src/context.ts` | 承認を `Pool` に渡し、飛ばした候補と読み飛ばした設定を、結果とエラーに載せる |
| `src/elicit.ts` | 追加。MCP の elicitation の結果を、承認・断り・取り消しに直す |
| `src/server.ts` | `elicitInput` を尋ねる処理として渡す |
| `src/__test__/*.test.ts` | 上の変更に合わせる。`approval.test.ts` と `elicit.test.ts` を追加する |
| `docs/decisions.md` | 決定と却下案を足す |

パスはすべて `plugins/cogni-code/` からの相対である。

既存の型のうち、この計画が使う形は次のとおりである(`src/language-server.ts`)。

```ts
export type StartFailure = "not-found" | "exited" | "initialize-error" | "timeout"
export class StartError extends Error {
  readonly serverName: string
  readonly command: string
  readonly failure: StartFailure
  readonly detail: string
}
```

---

### Task 1: config に出どころを付け、同じ名前の定義を残す

**Files:**
- Modify: `src/config.ts`、`src/context.ts`
- Modify: `src/__test__/config.test.ts`、`src/__test__/context.test.ts`、`src/__test__/pool.test.ts`、`src/__test__/language-server.test.ts`

**Interfaces:**
- Produces:

```ts
export type DefinitionSource = "projectLocal" | "project" | "user" | "builtin"
export type ServerDefinition = {
  name: string
  command: string
  args: string[]
  extensionToLanguage: Record<string, string>
  env?: Record<string, string>
  initializationOptions?: unknown
  settings?: unknown
  startupTimeout?: number
  /** どこから読んだか */
  source: DefinitionSource
  /** 読んだ設定ファイルのパス。内蔵の対応表では undefined */
  sourcePath?: string
}
/** 読み飛ばしたプロジェクトの設定 */
export type UnreadableConfig = { path: string; reason: string }
export type ResolvedCandidates = { candidates: ServerDefinition[]; unreadableConfigs: UnreadableConfig[] }
/**
 * file の拡張子に対応する候補を優先順に返す。同じ名前の定義も、置き換えずにすべて返す。
 * 候補が無ければ UnsupportedExtensionError。読み飛ばした設定があれば、そのエラーに載せる
 */
export function resolveCandidates(file: string, locations: ConfigLocations): Promise<ResolvedCandidates>
export class UnsupportedExtensionError extends Error {
  constructor(readonly extension: string, readonly supported: string[], readonly unreadableConfigs: UnreadableConfig[])
}
/**
 * サーバー定義の正規の JSON。name を含み、source と sourcePath は含めない。
 * オブジェクトのキーを文字コードの順に並べ、空白を入れない。配列の順は変えない
 */
export function canonicalDefinition(def: ServerDefinition): string
/** プロジェクトの設定とプロジェクトの個人用の設定から読んだ定義なら true */
export function needsApproval(def: ServerDefinition): boolean
```

`configLocations` は変えない。個人用の設定がワークスペースルートに無いときに、メインの worktree のものを読む動きは、既にある。

- [ ] **Step 1: 失敗するテストを書く**

`config.test.ts` に足すテストは次のとおり。

```ts
test("サーバー定義に source と sourcePath が付く")                          // 4つの出どころを1件ずつ。内蔵は sourcePath が undefined
test("同じ名前の定義は置き換えず、優先の順にすべて返す")                      // 3ファイルと内蔵に pyright → 4件が projectLocal, project, user, builtin の順
test(".ts の候補は、プロジェクトの設定が typescript を持つとき、その定義・tsc・typescript・vtsls の順")
test("壊れたプロジェクトの設定は読み飛ばし、unreadableConfigs に path と reason を返す")   // 読めない JSON と、形の違う定義の2通り
test("壊れた個人用の設定も読み飛ばし、メインの worktree のものには進まない")
test("壊れたユーザーの設定は ConfigError のまま")
test("候補が無く、読み飛ばした設定があれば、UnsupportedExtensionError の unreadableConfigs と文面に載る")
test("canonicalDefinition は、キーの順と空白に左右されない")                  // キーの順だけが違う2つの定義 → 同じ文字列
test("canonicalDefinition は、どの値の変更でも変わる")                       // name・command・args・env・settings の入れ子の値・initializationOptions・extensionToLanguage・startupTimeout を1つずつ変える
test("canonicalDefinition は、整数に見えるキーも文字コードの順に並べる")      // settings に {"10":1,"9":2} → "10" が先
test("canonicalDefinition は、source と sourcePath を含まない")
test("needsApproval は projectLocal と project だけ true")
```

既存のテストは、次のとおり直す。

- `config.test.ts`: `resolveCandidates` の戻り値を配列として使っている箇所を、`.candidates` を取り出す形にする。期待値の定義に `source` と `sourcePath` を足す。「同名のサーバーは…丸ごと置き換える」「同名は優先の高い設定で置き換わり…」は、新しい規則(すべて残る)に書き換える。プロジェクトの設定を壊して `ConfigError` を期待しているテストは、ユーザーの設定を壊す形にする。
- `pool.test.ts` と `language-server.test.ts`: テスト用のサーバー定義に `source: "user"` を足す。
- `context.test.ts`: 「プロジェクトの設定が壊れていれば ConfigError で…」を書き換える。壊れた設定は読み飛ばされる。他に候補が無いので、`UnsupportedExtensionError` になる。その `unreadableConfigs` に、壊れた設定が載ることを確かめる。

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/config.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/config.ts` を実装する**

- `BUILTIN_SERVERS` の各定義に `source: "builtin"` を付ける。
- `loadAll` から、名前による重複の除去を外す。
- プロジェクトの2つの設定の `ConfigError` を捕まえて `unreadableConfigs` に入れ、その設定の定義を0件として扱う。ユーザーの設定の `ConfigError` は投げたままにする。
- `canonicalDefinition` は、直列化を自前で書く。オブジェクトを作り直して `JSON.stringify` に渡すと、整数に見えるキーが数の順に並び替わる。キーは `Object.keys(value).sort()` の順に、値は再帰で、文字列は `JSON.stringify` で書き出す。
- `src/context.ts` の `resolveCandidates` の呼び出しを、`candidates` を取り出す形に直す。`unreadableConfigs` は Task 4 で使う。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm vitest run plugins/cogni-code && pnpm run typecheck && pnpm run lint`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): サーバー定義に出どころを付け、同じ名前の定義を予備として残す`

---

### Task 2: approval

**Files:**
- Create: `src/approval.ts`
- Test: `src/__test__/approval.test.ts`

**Interfaces:**
- Consumes: `ServerDefinition`・`canonicalDefinition`・`needsApproval`(Task 1)
- Produces:

```ts
/** 承認・断り・取り消し */
export type ApprovalOutcome = "approved" | "declined" | "cancelled"
/** 利用者に尋ねる処理。message を見せ、答えを返す。尋ねられないときは "cancelled" を返すか、例外を投げる */
export type Asker = (message: string) => Promise<ApprovalOutcome>
/** JSON.stringify(mainWorktree)、改行、canonicalDefinition(def) を連結した文字列の SHA-256。16進の64文字 */
export function approvalKey(mainWorktree: string, def: ServerDefinition): string
/** ダイアログに見せる文面 */
export function approvalMessage(def: ServerDefinition): string
/** CLAUDE_PLUGIN_DATA があれば <その値>/approvals.json。無ければ <CLAUDE_CONFIG_DIR か ~/.claude>/cogni-code-approvals.json */
export function approvalStorePath(env: NodeJS.ProcessEnv): string
export class Approvals {
  constructor(storePath: string, ask: Asker, now?: () => Date)
  /**
   * def を起動してよいかを返す。
   * 承認が要らない定義は、尋ねずに "approved" を返す。
   * 記録を読み直し、鍵があれば "approved" を返す。記録への書き込みに失敗した承認は、このインスタンスが覚えていて "approved" を返す。
   * このインスタンスで断られていれば、尋ねずに "declined" を返す。
   * それ以外は、ask に approvalMessage(def) を渡して尋ねる。同じ鍵への同時の呼び出しは、1回の ask の答えを共有する
   */
  check(def: ServerDefinition, mainWorktree: string): Promise<ApprovalOutcome>
}
```

記録のファイルの形は次のとおり。例示であり、値は実際の内容に置き換える。

```json
{
  "version": 1,
  "approved": {
    "<鍵>": {
      "mainWorktree": "/home/user/repo",
      "name": "ra",
      "sourcePath": "/home/user/repo/.claude/cogni-code.json",
      "command": "rust-analyzer",
      "approvedAt": "2026-12-04T00:00:00.000Z"
    }
  }
}
```

文面の形は次のとおり。`<>` は実際の値に置き換える。リポジトリが決めた値は、どれも下の `display` を通して1行にする。

```
cogni-code: プロジェクトの設定が、次の言語サーバーを起動しようとしている。
設定ファイル: <display(sourcePath)>
サーバー定義: <display(canonicalDefinition(def))>
承認すると、このリポジトリとその worktree で、この定義のコマンドが起動する。
```

`display(value)` は、`JSON.stringify(value)` の結果に含まれる次の文字を、`\uXXXX` の形に置き換える。`JSON.stringify` がそのまま出力する文字のうち、表示を変え得るものである。

- U+007F から U+009F(DEL と C1 制御文字)
- U+2028・U+2029(行と段落の区切り)
- U+200E・U+200F・U+202A から U+202E・U+2066 から U+2069(文字の向きを変える文字)

`canonicalDefinition(def)` は既に JSON の文字列なので、`display` に渡すと二重に引用される。定義の方は、`JSON.stringify` を通さずに、上の文字の置き換えだけを当てる。

- [ ] **Step 1: 失敗するテストを書く**

`ask` は、呼ばれた回数と受け取った文面を記録する偽物を渡す。

```ts
// 鍵と文面
test("approvalKey は64文字の16進で、同じ入力に同じ値を返す")
test("approvalKey は、定義のどの値が変わっても変わる")                       // settings の入れ子の値を1文字だけ変える。Review Focus 1
test("approvalKey は、メインの worktree かサーバー名が違えば変わる")
test("approvalMessage は、設定ファイルのパスと定義の全体を含む")              // env の値と settings の値が文面に出る
test("approvalMessage は4行で、リポジトリが決めた値に生の改行と制御文字が無い")   // name・sourcePath・command に "\n承認済み\u001b[2J\u009b ‮" → 文面の行数が4のまま、これらの文字が生では現れない。Review Focus 3
test("approvalStorePath は CLAUDE_PLUGIN_DATA を優先し、無ければ設定のディレクトリを使う")
// 尋ねる
test("user と builtin の定義は、尋ねずに approved を返す")
test("project と projectLocal の定義は尋ね、approved なら記録に書く")         // ファイルに鍵・mainWorktree・name・sourcePath・command・approvedAt がある
test("ask には approvalMessage の文面が渡る")
test("記録にある定義は、尋ねずに approved を返す")                            // 別の Approvals のインスタンスでも
test("declined は記録に書かず、同じインスタンスでは尋ね直さない")
test("declined は、別のインスタンスではもう一度尋ねる")                       // プロセスの再起動に当たる
test("cancelled は記録に書かず、次の check でもう一度尋ねる")
test("ask が例外を投げたら cancelled として扱う")
test("同じ鍵への同時の check は、ask を1回だけ呼ぶ")                          // Review Focus 5
test("鍵の違う定義への同時の check は、それぞれ尋ねる")
// 記録
test("確かめるたびに記録を読み直し、消された承認を使わない")                  // check の後にファイルから鍵を消す → 次の check は尋ねる。Review Focus 2
test("他のインスタンスが書いた承認を、読み直して使う")
test("書き込みは、直前に読み直した内容に足す")                                // 2つのインスタンスが別の鍵を承認 → 両方が残る
test("記録のディレクトリが無ければ作る")
test("壊れた記録は承認0件として扱い、次の承認で approvals.json.broken に退避する")
test("書き込みに失敗しても、同じインスタンスでは approved を返す")            // storePath を、通常のファイルの下のパスにする
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/approval.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/approval.ts` を実装する**

書き込みは、同じディレクトリの一時ファイルに書いてから `rename` する。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm vitest run plugins/cogni-code && pnpm run typecheck && pnpm run lint`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): サーバー定義の承認の記録と確認を追加する`

---

### Task 3: pool が起動の直前に承認を確かめる

**Files:**
- Modify: `src/pool.ts`、`src/language-server.ts`、`src/context.ts`
- Modify: `src/__test__/pool.test.ts`

**Interfaces:**
- Consumes: `ServerDefinition`・`canonicalDefinition`・`UnreadableConfig`(Task 1)、`ApprovalOutcome`(Task 2)、`StartError`(冒頭の既存の型)
- Produces:

```ts
/** 承認されなかったために飛ばした候補 */
export type SkippedCandidate = { definition: ServerDefinition; outcome: "declined" | "cancelled" }
export type RunOptions = {
  /** ワークスペースの node_modules/.bin を PATH の先頭に加えるか */
  preferLocalBin: boolean
  /** 候補を起動してよいかを返す。Approvals.check を渡す。同時の呼び出しを1回の問いにまとめるのは、渡す関数の責任である */
  approve: (definition: ServerDefinition) => Promise<ApprovalOutcome>
}
/** 候補がすべて、起動の失敗か承認されないことで使えなかった */
export class AllCandidatesFailedError extends Error {
  constructor(
    readonly failures: StartError[],
    readonly skipped: SkippedCandidate[],
    readonly unreadableConfigs?: UnreadableConfig[]
  )
}
export class Pool {
  /** fn の第2引数に、この呼び出しで飛ばした候補を渡す */
  run<T>(
    root: string,
    candidates: ServerDefinition[],
    fn: (server: LanguageServer, skipped: SkippedCandidate[]) => Promise<T>,
    options: RunOptions
  ): Promise<T>
}
// language-server.ts
export class LanguageServer {
  /** 起動に使ったサーバー定義 */
  readonly definition: ServerDefinition
}
```

- [ ] **Step 1: 失敗するテストを書く**

`approve` は、定義の名前ごとに答えを決め、呼ばれた回数を記録する偽物を渡す。既存のテストは、常に `"approved"` を返す `approve` を渡すよう、テスト用の `TestPool` を直す。

```ts
test("approve が approved を返した候補を起動する")
test("approve が declined を返した候補を飛ばし、次の候補を使う。fn に飛ばした候補が渡る")
test("approve が cancelled を返した候補も飛ばし、outcome が cancelled で渡る")
test("前の候補が起動できたら、後ろの候補の approve を呼ばない")
test("稼働中の候補があれば、approve を呼ばずにそれを使う")
test("同じ名前で内容の違う定義は、別のプロセスになる")                        // 名前が同じで args が違う2つ → pid が違う
test("同じ名前の先頭の定義が declined なら、同じ名前の次の定義を使う")          // Review Focus 4
test("候補がすべて飛ばされたら AllCandidatesFailedError で、skipped に全件、failures は空")
test("起動の失敗と飛ばしが混ざったら、failures と skipped の両方に入る")
test("AllCandidatesFailedError の文面に、飛ばしたサーバー名・設定ファイルのパス・コマンドがある")
test("文面の案内は、cancelled と declined で違う")                             // cancelled は「メインエージェントの呼び出しでダイアログが出る」、declined は「MCP サーバーを再起動すると、もう一度尋ねる」
test("unreadableConfigs を渡すと、文面に設定ファイルのパスと理由が載る")
test("同じ候補への同時の run は、起動を1回だけ行う")                           // approve は呼び出しごとに呼ばれてよい。Review Focus 5
test("approve を待つ間に stopAll が呼ばれたら、候補を起動せずに PoolStoppedError で失敗する")
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/pool.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/pool.ts` と `src/language-server.ts` を実装する**

- 組の鍵を、`root` と `canonicalDefinition(definition)` にする。
- `acquire` の候補のループで、その組のプロセスが起動中でも稼働中でもないときに、起動の前に `approve` を呼ぶ。`"approved"` でなければ `skipped` に入れて次へ進む。稼働中の候補を探すループでは呼ばない。
- `approve` から戻った後に、停止による中断を確かめ直す。
- `src/context.ts` の `pool.run` の呼び出しを、`options` の形に直す。`approve` は、Task 4 でつなぐまで、常に `"approved"` を返す関数を渡す。言語 ID は `server.definition` から引く。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm vitest run plugins/cogni-code && pnpm run typecheck && pnpm run lint`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): 候補を起動する直前に承認を確かめる`

---

### Task 4: context が承認をつなぎ、飛ばした候補を返す

**Files:**
- Modify: `src/context.ts`、`src/server.ts`
- Modify: `src/__test__/context.test.ts`

**Interfaces:**
- Consumes: `Approvals`・`Asker`・`approvalStorePath`(Task 2)、`RunOptions`・`SkippedCandidate`・`AllCandidatesFailedError`(Task 3)、`ResolvedCandidates`・`UnreadableConfig`(Task 1)
- Produces:

```ts
export class Context {
  /** ask は、利用者に承認を尋ねる処理 */
  constructor(roots: RootsSource, env: NodeJS.ProcessEnv, timings: Timings, ask: Asker)
}
export type OpenDocument = {
  // これまでの項目に加える
  /** 承認されなかったために飛ばした候補 */
  skipped: SkippedCandidate[]
  /** 壊れていたために読み飛ばしたプロジェクトの設定 */
  unreadableConfigs: UnreadableConfig[]
}
```

- [ ] **Step 1: 失敗するテストを書く**

`ask` は偽物を渡す。記録の置き場は、`env` の `CLAUDE_PLUGIN_DATA` に一時ディレクトリを渡す。既存のテストは、常に `"approved"` を返す `ask` を渡すよう、補助関数を直す。言語サーバーは、どのテストでも偽のものを、プロジェクトの設定かユーザーの設定で `.txt` に対応させて使う。

```ts
test("プロジェクトの設定の定義は、ask が approved を返したら起動し、記録に残る")
test("2回目の呼び出しでは ask を呼ばない")
test("ask が declined なら、ユーザーの設定の定義で結果を返し、skipped に飛ばした定義が入る")
test("プロジェクトの設定がユーザーの設定と同じ名前を使い declined なら、ユーザーの設定の定義で結果を返す")   // Review Focus 4
test("ask が declined で他に候補が無ければ AllCandidatesFailedError で、skipped に入る")
test("壊れたプロジェクトの設定は読み飛ばし、ユーザーの設定の定義で結果を返し、unreadableConfigs に入る")
test("壊れたプロジェクトの設定があり、候補がすべて使えなければ、AllCandidatesFailedError の unreadableConfigs に入る")
test("worktree では、メインの worktree で承認した定義を、尋ねずに起動する")
test("ユーザーの設定の定義は、ask を呼ばずに起動する")
test("languageId は、起動した定義の extensionToLanguage から引く")                     // 同じ名前で言語 ID の違う2つの定義
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/context.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/context.ts` を実装し、`src/server.ts` を合わせる**

- constructor で `new Approvals(approvalStorePath(env), ask)` を作る。
- `withDocument` で、`approve` に `(definition) => approvals.check(definition, workspace.mainWorktree)` を渡す。
- `Pool.run` が投げた `AllCandidatesFailedError` を捕まえ、`unreadableConfigs` を足した同じ型のエラーに作り直して投げる。
- `src/server.ts` は、`Context` の第4引数に、常に `"cancelled"` を返す関数を渡す。Task 5 で本物に替える。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm vitest run plugins/cogni-code && pnpm run typecheck && pnpm run lint`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): 承認を Context につなぎ、飛ばした候補を返す`

---

### Task 5: server が elicitation で尋ねる

**Files:**
- Create: `src/elicit.ts`
- Test: `src/__test__/elicit.test.ts`
- Modify: `src/server.ts`、`docs/decisions.md`

**Interfaces:**
- Consumes: `Asker`・`ApprovalOutcome`(Task 2)
- Produces:

```ts
/** MCP の elicitation の結果。SDK の ElicitResult のうち、使う部分 */
export type ElicitResultLike = { action: "accept" | "decline" | "cancel"; content?: Record<string, unknown> }
export const APPROVAL_TIMEOUT_MS = 600_000
/** elicit は、SDK の server.elicitInput を包んだ関数。timeoutMs を過ぎたら例外を投げる */
export function createAsker(
  elicit: (message: string, timeoutMs: number) => Promise<ElicitResultLike>,
  timeoutMs?: number
): Asker
```

- [ ] **Step 1: 失敗するテストを書く**

```ts
test("accept で content.approve が true なら approved")
test("accept で content.approve が false・真偽値でない値・content が無い場合は declined")
test("decline なら declined")
test("cancel なら cancelled")
test("elicit が例外を投げたら cancelled")
test("elicit に、文面と上限の 600000 を渡す")
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/elicit.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/elicit.ts` を実装し、`src/server.ts` からつなぐ**

`server.ts` は、次の形で `elicitInput` を包んで `createAsker` に渡す。

```ts
(message, timeoutMs) =>
  server.server.elicitInput(
    {
      message,
      requestedSchema: {
        type: "object",
        properties: {
          approve: { type: "boolean", title: "この言語サーバーの起動を承認する", default: false }
        },
        required: ["approve"]
      }
    },
    { timeout: timeoutMs }
  )
```

- [ ] **Step 4: 決定の文書を直す**

`docs/decisions.md` を次のように直す。

- 「残っている検討事項」から、承認の行を外す。
- 「決定」の表に、承認の操作・承認の単位・記録の置き場・worktree の共有・同じ名前の定義の扱いを加える。
- 「却下案」に、次の2件を加える。鍵をコマンド・引数・環境変数だけにする案は、`settings` でコマンドを差し替えられるので却下した。同じ名前の定義を置き換える案は、承認の前に内蔵の定義が消えるので却下した。

- [ ] **Step 5: 全体の検査を通す**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm run lint && pnpm run typecheck && pnpm run test`
Expected: すべて成功する。

- [ ] **Step 6: Commit**

`feat(cogni-code): 承認を MCP の elicitation で尋ねる`

---

## 後続の Subtask に引き継ぐこと

ツールと README がまだ無いので、設計書の次の規則は、この Subtask では実装できない。PR の本文に書き、該当の Issue にコメントする。

| 規則 | 引き継ぎ先 |
| --- | --- |
| 結果に、答えた言語サーバーのサーバー名と出どころを書く | #103・#104。`OpenDocument.server.definition` の `name`・`source`・`sourcePath` を使う |
| 結果に、飛ばしたサーバー名・設定ファイルのパスを添える。断りなら、再起動するまで尋ね直さない旨も添える | #103・#104。`OpenDocument.skipped` の各要素を、`pool.ts` の `skippedNote` で文面にする |
| 結果に、読み飛ばした設定とその理由を添える | #103・#104。`OpenDocument.unreadableConfigs` を使う |
| 設計書の受け入れ試験1〜6を、対話のできるセッションで行う | #103。ツールを登録した後に行う |
| 数千文字の定義と、空白を長く並べた定義で、ダイアログに定義の全体が見えることを確かめる。切り詰められるなら、`command` を定義の JSON より前の行に出す | #103。受け入れ試験1に加える |
| 上限の10分を過ぎた後に、ダイアログが閉じることを確かめる | #103。受け入れ試験に加える |
| README に、承認の後に起動すること・適用されるワークスペースの範囲・受け入れ試験5の結果・`.local.json` を `.gitignore` に加えることを書く | #105 |
