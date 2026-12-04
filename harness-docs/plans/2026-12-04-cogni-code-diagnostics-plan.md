# cogni-code diagnostics ツール Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `diagnostics` ツールを MCP サーバーに登録し、ファイルごとの診断を、言語サーバーに合った方法で取って返す(Issue #103)。

**Architecture:** `diagnostics` が、言語サーバーが起動時に示した内容から診断の取り方を選ぶ。`changes` が、git から前回の呼び出しの後に変わったファイルを求める。`Context` が、同期の後に変わったファイルを言語サーバーへ通知する。`tools` が、入力の検証・ファイルごとの実行・結果の整形を担い、`server.ts` がツールを登録する。

**Tech Stack:** TypeScript 6(ESM)、Node.js 26、`@modelcontextprotocol/sdk` 1.30、`zod`、vitest。

**Spec:** `harness-docs/design/2026-12-04-cogni-code-design.md` の次のセクション。

- 「診断は要求して取り、要求できない言語サーバーでは通知を待つ」
- 「呼び出しのたびにディスクの変更を言語サーバーへ伝える」の手順5
- 「ツールは読み取り専用の9つにする」のうち `diagnostics`
- 「プロジェクトの設定のサーバー定義は、利用者がダイアログで承認してから起動する」のうち、結果に添える内容

## 実装の後に変えた規則

この計画は、着手の前に書いたものである。実物の言語サーバーでの確認と、レビューで、次の規則を変えた。食い違うときは、設計書が正しい。

| 計画の記述 | 実装の後の規則 |
| --- | --- |
| 変わったファイルの種類を、git の一覧にあったかどうかで決める | 前回の時点でファイルが存在したかで決める。`Snapshot` は、`HEAD` に無いパスの集合 `added` を持つ |
| 状態を `git status --porcelain` と `git rev-parse` で取る | `git status --porcelain=v2 --branch` の1回で取る |
| 開き直しの後の待ちでは、`version` の無い空の通知を採らない | 開き直した文書は、次に内容を送るまで、`version` の無い空の通知を採らない。状態は文書に持たせる(`DocumentState.reopened`) |
| `version` の無い空の通知を採ったら、`status` を `ok` にする | `status` を `unverified` にし、「指摘なし」とは書かない |
| 変わったファイルを、どのワークスペースでも git から求める | セッションのリポジトリとその worktree でだけ求める。`OpenDocument.changesTracked` で伝える |
| エラーの結果は、パスとエラーの行だけにする | `Context.documentInfoOf` でエラーから文書の情報を引き、見出しを付ける |
| 通知(`Published`)を、ファイルごとにすべて記録する | 開いている文書の通知だけを記録し、閉じたら消す |
| 同じ鍵の保留の状態は、上書きする | 同時の起動では、先に取った状態を残す。起動の上限より古い保留だけを取り直す |
| 受け取り済みの診断を返すのは、対象の文書に何も送らなかったとき | 開いているどの文書にも何も送らなかったとき |
| エラーの文面を、そのまま結果に載せる | 2行目から印を付け、20行までにする。候補がすべて使えなかったエラーは、候補ごとの理由を3行に絞り、飛ばした候補と読み飛ばした設定を必ず載せる |
| 結果の合計の上限は、次のファイルの前に確かめる | 1件のファイルの結果も、合計の残りの長さに収める |
| `HEAD` が動いたら、2つのコミットの差分を取る | `HEAD` のコミットが無くなったときは、前の `HEAD` のファイルを、存在したものとして扱う。差分を取れなければ、通知せず、基準も進めない |
| 行を LF で分ける | CR LF・CR・LF で分ける |
| 診断が100件を超えたら、先頭の100件を載せる | 重大度の高い順に100件を載せ、省いた分を重大度別の件数で書く |
| 結果の見出しの行を `formatResult` の中で作る | `headerLines` と `errorLines` に分け、エラーの結果にも見出しを付ける |

## Global Constraints

- ランタイム依存を増やさない。
- 他のプラグインの `src/` を import しない。
- テストは `plugins/cogni-code/src/__test__/<対象ファイル名>.test.ts` に置く。起動する言語サーバーは、`src/testing/fake-language-server.mjs` だけにする。
- `dist/` を手で編集しない。各 Task のコミットの前に `pnpm --filter "./plugins/cogni-code" build` を実行し、`plugins/cogni-code/dist/` の差分を同じコミットに入れる。
- バージョンは `0.1.0-dev` のまま据え置く。
- コメントとコミットメッセージは日本語で書く。コミットメッセージの末尾に `Refs #103` を書く。
- 各 Task の終わりに、`pnpm vitest run plugins/cogni-code`・`pnpm run typecheck`・`pnpm run lint` が通る。
- 待ち時間はすべて `Timings` から取る。テストは短い値を渡す。git の打ち切りは、既にある `Timings.gitMs` を使う。
- 時間を比べるテストは、`collect` と `chooseMethod` の呼び出しだけを測る。`withDocument` の全体は git の実行を含むので、測らない。
- 更新時刻に頼るテストは、`fs.utimesSync` で時刻をずらす。
- 診断の文面は、結果のテキストにそのまま載せる。AI が読むためである。ただし、制御文字(Unicode のカテゴリ Cc)と U+2028・U+2029 は、空白1つに置き換える。
- プロジェクトの設定が決めた値(サーバー名、設定ファイルのパス)は、`JSON.stringify` の形で載せる。結果の行を偽装できなくする。
- 承認(`Approvals`)と、飛ばした候補・読み飛ばした設定の受け渡しは、#119 で実装済みである。この計画では作らない。
- MCP の SDK のツールの登録の書き方は、実装の前に Context7 で確かめる。
- この worktree のシェルは、`git` の語を含む複合コマンドとヒアドキュメントを拒否する。git を使う検証は、テストコードの中から行う。
- この worktree では、Serena の編集ツールが元のチェックアウトのファイルを書き換える。ファイルの作成と編集には Write と Edit を使う。
- Write と Edit は、` ` のような一部のエスケープを実際の文字に変えることがある。そのような文字が要るテストは、`String.fromCodePoint` で作る。

## Review Focus

仕様が暗に求めるが、仕様のテストの表に無い入力。各行のテストは、括弧内の Task に入れてある。

1. 日本語と絵文字を含む行の診断。列が、UTF-16 の符号単位ではなく符号位置の数で返ることを期待する(Task 2)。
2. 診断の文面に改行が入っている。結果の1件が1行に収まり、次の診断の行と区別できることを期待する(Task 5)。
3. `files` に同じファイルを2回、または存在しないファイルと正しいファイルを混ぜて渡す。正しいファイルの結果が返ることを期待する(Task 5)。
4. 順1の言語サーバーが、応答に `kind: "unchanged"` や、形の違う値を返す。「指摘なし」とは返さず、エラーとして返ることを期待する(Task 2)。
5. git の管理下に、名前に改行や日本語を含むファイルと、名前を変えたファイルがある。変わったファイルの一覧が壊れないことを期待する(Task 4)。

---

## File Structure

| ファイル | 変更 |
| --- | --- |
| `src/timings.ts` | 診断の待ち時間を加える |
| `src/position.ts` | 追加。UTF-16 の位置を、符号位置の列に直す |
| `src/language-server.ts` | `publishDiagnostics` の通知を記録する。文書の今の `version` を読めるようにする。その `version` を送った時点の、通知の通し番号も読めるようにする |
| `src/diagnostics.ts` | 追加。診断の取り方の選択と、3つの方法 |
| `src/changes.ts` | 追加。git から、前回の後に変わったファイルを求める |
| `src/pool.ts` | 起動の直前に呼ぶ関数を受け取る |
| `harness-docs/design/2026-12-04-cogni-code-design.md` | 順3の待ちの上限と、開き直しの後に採る通知の規則を書き足す |
| `src/context.ts` | 同期の後に、変わったファイルを通知する |
| `src/tools.ts` | 追加。`diagnostics` ツールの入力の検証・実行・結果の整形 |
| `src/server.ts` | ツールを登録する。`instructions` を書く |
| `src/testing/fake-language-server.mjs` | 診断の返し方の引数を加える |
| `docs/decisions.md` | 決定を足す |

パスはすべて `plugins/cogni-code/` からの相対である。

既存の型のうち、この計画が使う形は次のとおりである。

```ts
// language-server.ts
export type SyncResult = { uri: string; version: number; opened: boolean; sentAny: boolean }
export class LanguageServer {
  readonly name: string
  readonly root: string
  readonly definition: ServerDefinition
  get capabilities(): ServerCapabilities
  hasRegistration(method: string): boolean
  sync(file: string, languageId: string, text: string): Promise<SyncResult>
  request<T>(method: string, params: unknown): Promise<T>
  notify(method: string, params: unknown): void
  onNotification(method: string, handler: (params: unknown) => void): () => void
  closeDocument(file: string): void
}
// context.ts
export type OpenDocument = {
  server: LanguageServer; file: string; uri: string; languageId: string
  text: string; lines: string[]; sync: SyncResult
  skipped: SkippedCandidate[]; unreadableConfigs: UnreadableConfig[]
}
export class Context { withDocument<T>(file: string, fn: (doc: OpenDocument) => Promise<T>): Promise<T> }
// workspace.ts
export function runGit(cwd: string, args: string[], timeoutMs: number): Promise<string>
// config.ts と pool.ts
export function unreadableNote(configs: UnreadableConfig[]): string
export function skippedNote(skipped: SkippedCandidate): string
```

## 偽の言語サーバーに加える引数

表の引数は、すべて Task 1 で実装する。後の Task で足りない動きが見つかったら、その Task で足してよい。

| 引数 | 動き |
| --- | --- |
| `--diag=static` | `initialize` の応答に `diagnosticProvider` を入れ、`textDocument/diagnostic` に答える |
| `--diag=dynamic` | `initialized` の後に `textDocument/diagnostic` を、登録の ID `diag-0` で動的に登録し、答える。`--diag-register-delay=<ms>` で登録を遅らせる |
| `--diag=tsserver` | `executeCommandProvider.commands` に `typescript.tsserverRequest` を入れ、`workspace/executeCommand` に答える |
| `--diag=push` | `didOpen` と `didChange` のたびに、`version` 付きの `publishDiagnostics` を送る |
| `--diag=push-unversioned` | 同じ通知を、`version` を付けずに送る |
| 指定なし | 診断を返さない |
| `--diag-delay=<ms>` | 応答と通知を遅らせる |
| `--diag-skip-first=<n>` | `push` の最初の n 回の通知を送らない |
| `--diag-only-first=<n>` | `push` の最初の n 回だけ通知を送り、その後は送らない |
| `--diag-again=<ms>` | `push` の通知の後、指定の時間をおいて、同じ `version` の通知をもう1度送る。2度目は、文面が `late` の診断を1件足す |
| `--stale-then=<ms>` | `push` で、まず1つ前の `version` の通知を送り、指定の時間の後に今の `version` の通知を送る |
| `--diag-uri-via=<リンクのディレクトリ>` | `push` の通知の uri を、文書の uri のディレクトリの部分を指定のディレクトリに置き換えたものにする |
| `--diag-unchanged` | `textDocument/diagnostic` に `{ "kind": "unchanged", "resultId": "r" }` を返す |
| `--diag-bad-items` | `textDocument/diagnostic` に `{ "kind": "full", "items": "x" }` を返す |
| `--diag-no-body` | `typescript.tsserverRequest` に、`body` の無い応答を返す |
| `--close-publishes-empty` | `didClose` のたびに、`version` の無い空の `publishDiagnostics` を送る |

`--diag` は複数回渡せる。`--diag=static --diag=tsserver` は、両方の方法に答える。

通知 `$/test/register` を受け取ったら、`textDocument/diagnostic` を登録の ID `diag-1` で登録する。既存の `$/test/unregister` は、`--register` の登録だけを解除する。`--diag=dynamic` の登録を解除するために、通知 `$/test/unregister-diag` を足す。受け取ったら、登録の ID `diag-0` と `diag-1` を解除する。

診断の内容は、文書の本文から決める。行が次の語を含むごとに、その語の先頭(UTF-16 の符号単位)を位置にした診断を1件返す。文面は `bad: <行の内容>`、`source` は `"fake"` とする。

| 行が含む語 | `severity` | `code` |
| --- | --- | --- |
| `ERR` | 1 | `"E1"` |
| `WARN` | 2 | `"E1"` |
| `INFO` | 3 | `"E1"` |
| `HINT` | 4 | `"E1"` |
| `NOSEV` | 付けない | `"E1"` |
| `NUMCODE` | 1 | 数値の `7` |

`tsserver` では、コマンドごとに次の行を返す。1件の形は `{ "start": { "line", "offset" }, "end": { "line", "offset" }, "text", "category", "code" }` で、`line` と `offset` は1始まり、`offset` は UTF-16 の符号単位で数える。`code` は数値の `2322` とする。

| コマンド | 返す行 | `category` |
| --- | --- | --- |
| `syntacticDiagnosticsSync` | `ERR` を含む行 | `error` |
| `semanticDiagnosticsSync` | `WARN` を含む行 | `warning` |
| `suggestionDiagnosticsSync` | `HINT` を含む行と、`MSG` を含む行 | `HINT` は `suggestion`、`MSG` は `message` |

---

### Task 1: 通知の記録と、偽の言語サーバーの診断

**Files:**
- Modify: `src/timings.ts`、`src/language-server.ts`、`src/testing/fake-language-server.mjs`
- Create: `src/position.ts`
- Test: `src/__test__/position.test.ts`、`src/__test__/language-server.test.ts`

**Interfaces:**
- Produces:

```ts
// timings.ts に加える項目と既定
/** 動的な登録を待つ時間 */ registrationMs: 2_000
/** 採った通知の後に、後続の通知を待つ時間 */ pushSettleMs: 1_000
/** 1件の文書で通知を待つ上限 */ pushWaitMs: 10_000
/** 1回の呼び出しで通知待ちに使う合計の上限 */ pushBudgetMs: 30_000

// position.ts
/** 行の中の UTF-16 の位置(0始まり)を、符号位置の数で数えた列(1始まり)に直す。行の長さを超える位置は、行末の次の列にする */
export function columnOf(lineText: string, utf16Offset: number): number

// language-server.ts
/** 受け取った publishDiagnostics の1件 */
export type Published = {
  /** 通知の uri をファイルパスに戻し、realpath で実体のパスに直したもの。直せなければ uri のまま */
  file: string
  version: number | undefined
  diagnostics: unknown[]
  /** 受け取った順の通し番号。1始まり */
  seq: number
}
/** 開いている文書の、今の状態 */
export type DocumentState = {
  /** 最後に送った version */
  version: number
  /** その version を送った時点で、最後に受け取っていた通知の通し番号。まだ無ければ0 */
  sentAfterSeq: number
}
export class LanguageServer {
  /** file を開いていれば、その今の状態。開いていなければ undefined */
  documentState(file: string): DocumentState | undefined
  /** file の、最後に受け取った通知。無ければ undefined */
  published(file: string): Published | undefined
  /** version 付きの通知を一度でも受け取っていれば true */
  get sawVersionedPublish(): boolean
  /** 次の publishDiagnostics を受け取るか、ms が過ぎるまで待つ */
  waitForPublish(ms: number): Promise<void>
}
```

- [ ] **Step 1: 失敗するテストを書く**

```ts
// position.test.ts
test("ASCII だけの行では、位置に1を足した値になる")
test("日本語の行では、UTF-16 の位置と同じ数え方になる")          // "あいう" の位置2 → 列3
test("絵文字の後ろでは、サロゲートペアを1文字と数える")          // "😀a" の位置2 → 列2
test("行の長さを超える位置は、行末の次の列になる")
// language-server.test.ts
test("publishDiagnostics を受け取ると、published がファイルごとの最後の1件を返す")
test("version 付きの通知を受け取ると、sawVersionedPublish が true になる")
test("documentState は、今の version と、それを送った時点の通知の通し番号を返す")
test("内容の変わらない文書を sync しても、documentState は変わらない")
test("開いていない文書の documentState は undefined")
test("waitForPublish は、通知が届いたら待ちを終え、届かなければ時間で終える")
test("偽の言語サーバーは --diag=push で、ERR の行ごとに1件の診断を version 付きで送る")
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/position.test.ts plugins/cogni-code/src/__test__/language-server.test.ts`
Expected: FAIL

- [ ] **Step 3: 実装する**

- 偽の言語サーバーは、開いた文書の本文と `version` を uri ごとに持つ。
- `LanguageServer` は、`publishDiagnostics` を `receive` の中で記録する。記録は、他の通知のハンドラより先に行う。`receive` は同期の処理なので、`Published.file` の実体のパスは `realpathSync` で求める。
- `SyncResult` は変えない。
- 既存のテストが使う `Timings` の定数に、加えた項目の短い値を足す。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm vitest run plugins/cogni-code && pnpm run typecheck && pnpm run lint`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): 診断の通知を記録し、偽の言語サーバーに診断を足す`

---

### Task 2: 診断を要求して取る(順1と順2)

**Files:**
- Create: `src/diagnostics.ts`
- Modify: `src/testing/fake-language-server.mjs`(足りない動きがあれば)
- Test: `src/__test__/diagnostics.test.ts`

**Interfaces:**
- Consumes: `OpenDocument`、`LanguageServer`、`columnOf`、`Timings`(Task 1)。偽の言語サーバーの引数は、冒頭の表による
- Produces:

```ts
export type DiagnosticMethod = "pull" | "tsserver" | "push"
export type Severity = "error" | "warning" | "info" | "hint"
export type Diagnostic = {
  /** 1始まり */
  line: number
  /** 1始まり。符号位置の数で数える */
  column: number
  severity: Severity
  message: string
  code?: string
  source?: string
}
export type DiagnosticsResult = {
  method: DiagnosticMethod
  /** undetermined は、通知が届かず判定できなかった */
  status: "ok" | "undetermined"
  diagnostics: Diagnostic[]
}
/** 順3の待ちに使える残り時間。1回の diagnostics の呼び出しで1つ作り、ファイルをまたいで使う */
export type PushBudget = { remainingMs: number }
/** 言語サーバーが、診断として想定しない形の応答を返した */
export class DiagnosticsError extends Error {}
export class Diagnostics {
  constructor(timings: Timings)
  /** 言語サーバーの今の状態から、診断の取り方を選ぶ。起動の直後の最初の呼び出しだけ、動的な登録を待つ */
  chooseMethod(server: LanguageServer): Promise<DiagnosticMethod>
  /** doc の診断を取る。withDocument の fn の中から呼ぶ */
  collect(doc: OpenDocument, budget: PushBudget): Promise<DiagnosticsResult>
}
```

この Task では、`collect` は `push` を選んだとき `DiagnosticsError("通知待ちは未実装")` を投げる。Task 3 で実装する。

- [ ] **Step 1: 失敗するテストを書く**

テストは、`Context` に偽の言語サーバーの設定を渡し、`withDocument` の中から `collect` を呼ぶ。

```ts
// 方法の選択
test("diagnosticProvider があれば pull を選ぶ")
test("textDocument/diagnostic が動的に登録されていれば pull を選ぶ")
test("typescript.tsserverRequest があれば tsserver を選ぶ")
test("diagnosticProvider と tsserverRequest の両方があれば pull を選ぶ")
test("どちらも無ければ push を選ぶ")
test("最初の呼び出しでは、動的な登録を registrationMs まで待ってから選ぶ")     // 登録が 100ms 後 → pull
test("2回目の呼び出しでは、登録を待たない")                                    // 登録の無い言語サーバーで、2回目が registrationMs より早く終わる
test("登録が解除された後は push を選び、登録し直されたら pull を選ぶ")
// pull
test("pull は、ERR の行の診断を、1始まりの行と符号位置の列で返す")            // "あ😀 ERR" → 列4。Review Focus 1
test("pull は、エラーの無いファイルに status ok と空の配列を返す")
test("tsserver は、エラーの無いファイルに status ok と空の配列を返す")
test("pull は、要求に previousResultId を付けない")                            // 偽の言語サーバーのログで確かめる
test("pull は、kind が unchanged の応答を DiagnosticsError にする")            // Review Focus 4
test("pull は、items が配列でない応答を DiagnosticsError にする")
test("severity の1〜4が error・warning・info・hint になり、無ければ error になる")
test("code が数値でも文字列として返る")
// tsserver
test("tsserver は、構文・型・提案の3つを取って合わせる")                       // ERR・WARN・HINT の3行 → 3件
test("tsserver の arguments は、コマンド名と { file: 絶対パス } の2つ")
test("tsserver は、start の中の1始まりの offset を、符号位置の列に直す")       // "あ😀 ERR" の offset 5 → 列4
test("tsserver は、body の無い応答を DiagnosticsError にする")
test("category の error・warning・suggestion・message が error・warning・hint・info になる")
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/diagnostics.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/diagnostics.ts` を実装する**

- 最初の呼び出しかどうかは、`LanguageServer` をキーにした `WeakSet` で持つ。
- `pull` は `textDocument/diagnostic` に `{ textDocument: { uri } }` を送る。応答が `{ kind: "full", items: [...] }` のときだけ受け入れる。
- `tsserver` は `workspace/executeCommand` に `{ command: "typescript.tsserverRequest", arguments: [<コマンド名>, { file }] }` を送る。3つは順に送る。
- 列は、`doc.lines` のその行と `columnOf` で求める。`pull` の `range.start.character` は0始まりなので、そのまま渡す。`tsserver` の `start.offset` は1始まりなので、1を引いて渡す。行が `doc.lines` の範囲外なら、列は0始まりの位置に1を足した値にする。
- `tsserver` の診断は、`start.line` を行、`text` を文面、数値の `code` を文字列にしたものを `code` にする。
- 診断は、行、列の順に並べる。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm vitest run plugins/cogni-code && pnpm run typecheck && pnpm run lint`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): 診断を要求して取る2つの方法を追加する`

---

### Task 3: 通知を待って診断を取る(順3)

**Files:**
- Modify: `src/diagnostics.ts`、`src/__test__/diagnostics.test.ts`
- Modify: `src/testing/fake-language-server.mjs`(足りない動きがあれば)
- Modify: `harness-docs/design/2026-12-04-cogni-code-design.md`

**Interfaces:**
- Consumes: `documentState`・`published`・`sawVersionedPublish`・`waitForPublish`(Task 1)、`Diagnostics`・`PushBudget`(Task 2)
- Produces: `collect` が `push` を選んだときの動き。型は変えない。

- [ ] **Step 1: 失敗するテストを書く**

`Timings` は `pushSettleMs: 50`、`pushWaitMs: 300`、`pushBudgetMs: 700` を渡す。

```ts
test("push は、今の version と同じ version の通知を採る")
test("push は、1つ前の version の通知を採らず、今の version の通知を待つ")     // --stale-then=100
test("version 付きの通知を受け取った言語サーバーでは、version の無い通知を捨てる")   // --close-publishes-empty と push
test("version を付けない言語サーバーでは、今の内容を送った後に届いた通知を採る")   // --diag=push-unversioned
test("version を付けない言語サーバーでは、今の内容を送る前に届いていた通知を採らない")
test("version を付けない言語サーバーでも、内容の変わらない2回目の呼び出しは、受け取り済みの通知を待たずに返す")
test("起動の直後でも、1つ前の version の通知を採らない")                       // 最初の呼び出しで --stale-then=100
test("採った通知の後、pushSettleMs の間に届いた通知があれば、最後のものを返す")   // --diag-again=20 → late の1件を含む
test("今の version の通知を受け取り済みで、同期で何も送らなかったら、待たずに返す")   // 2回目の呼び出しが pushSettleMs より早く終わる
test("pushWaitMs の間に届かなければ、文書を閉じて開き直し、もう1回待つ")       // --diag-skip-first=1 → 2回目で届く
test("開き直しても届かなければ、status が undetermined で、診断は空になる")     // --diag=none
test("undetermined のとき、以前の診断を返さない")                              // --diag-only-first=1。1回目は届き、内容を変えた2回目は届かない
test("開き直しの後は、version の無い空の通知を採らない")                       // --diag=push --diag-skip-first=9 --close-publishes-empty → undetermined
test("開き直しの後でも、version の無い空でない通知は採る")                     // --diag=push-unversioned --diag-skip-first=1
test("残り時間が尽きた後のファイルは、待たずに undetermined になる")           // PushBudget を0にして呼ぶ
test("待った時間を、PushBudget から引く")
test("通知の uri がシンボリックリンクを通るパスでも、文書と照合できる")         // --diag-uri-via
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/diagnostics.test.ts`
Expected: FAIL

- [ ] **Step 3: 実装する**

- 採る条件は、通知を受け取るたびに、`published(doc.file)` と `documentState(doc.file)` から評価する。
  - 通知に `version` があれば、`documentState` の `version` と同じであること。
  - 通知に `version` が無ければ、`sawVersionedPublish` が偽で、通知の `seq` が `sentAfterSeq` より大きいこと。
- 待ちは、次の順に進める。
  1. 条件に合う通知が既にあれば、手順3へ進む。
  2. 条件に合う通知を、`pushWaitMs` と `budget.remainingMs` の小さい方まで待つ。
  3. 採った後、`pushSettleMs` の間は後続の通知を待つ。届くたびに、条件に合えばそれを採り直す。この待ちも、手順2の上限に含める。受け取り済みの通知を、対象の文書に何も送らずに採ったとき(手順1)は、この待ちを飛ばす。
  4. 手順2で届かなければ、`server.closeDocument(doc.file)` の後に `server.sync(doc.file, doc.languageId, doc.text)` を呼び、手順2と3をもう1回だけ行う。上限は、もう1度 `pushWaitMs` と残り時間の小さい方である。
  5. それでも届かなければ、`status` を `undetermined` にし、診断を空にする。
- 開き直しの後の待ちでは、`version` の無い通知は、診断が1件以上あるものだけを採る。文書を閉じたときに空の通知を返す言語サーバーがあり、それを「指摘なし」と取り違えないためである。
- 待った時間は、`budget.remainingMs` から引く。残り時間が0以下なら、待たずに `undetermined` を返す。
- 設計書の「順3は通知を待ち、取れなければ『判定できなかった』と返す」に、次の2文を足す。「待つ上限の10秒は、待ち1回ごとの上限である。開き直しの後の待ちを含めると、1件の文書で最長20秒になる」「開き直しの後の待ちでは、`version` の無い通知は、診断が1件以上あるものだけを採る」。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm vitest run plugins/cogni-code && pnpm run typecheck && pnpm run lint`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): 通知を待って診断を取る方法を追加する`

---

### Task 4: 変わったファイルを言語サーバーへ伝える

**Files:**
- Create: `src/changes.ts`
- Modify: `src/pool.ts`、`src/context.ts`
- Test: `src/__test__/changes.test.ts`、`src/__test__/context.test.ts`、`src/__test__/pool.test.ts`

**Interfaces:**
- Consumes: `runGit`、`LanguageServer.hasRegistration`・`notify`
- Produces:

```ts
// changes.ts
/** ある時点の、git が挙げるパスの状態 */
export type Snapshot = {
  head: string
  /** 絶対パスから更新時刻(ミリ秒)。存在しないパスは null */
  paths: Map<string, number | null>
}
/** 1: 作成、2: 変更、3: 削除。LSP の FileChangeType と同じ値 */
export type FileChange = { file: string; type: 1 | 2 | 3 }
/** root の今の状態を取る。git が失敗したら undefined */
export function takeSnapshot(root: string, gitMs: number): Promise<Snapshot | undefined>
/** before から after までに変わったファイルを返す。HEAD が動いていれば、2つのコミットの差分も含める */
export function changedFiles(root: string, before: Snapshot, after: Snapshot, gitMs: number): Promise<FileChange[]>

// pool.ts
export type RunOptions = {
  // これまでの項目に加える
  /** 候補を起動する直前に、その候補の定義を渡して呼ぶ。承認の後、プロセスを作る前である */
  beforeStart?: (definition: ServerDefinition) => Promise<void>
}
```

`Context` の公開の面は変えない。

- [ ] **Step 1: 失敗するテストを書く**

`changes.test.ts` は、一時ディレクトリに git のリポジトリを作って確かめる。

```ts
test("前の時点で変更済みだったファイルをさらに変えると、type 2で挙がる")
test("前の時点できれいだった追跡済みのファイルを変えると、type 1で挙がる")     // 前の一覧に無く、今は存在するため
test("新しく作ったファイルが type 1で挙がる")
test("消したファイルが type 3で挙がる")
test("未追跡のディレクトリの中のファイルの変更が挙がる")                       // 2回の間に中身だけを変える
test("日本語と改行を含むファイル名が、そのままの絶対パスで挙がる")             // Review Focus 5
test("名前を変えたファイルは、古い名前が type 3、新しい名前が type 1で挙がる")  // Review Focus 5
test("HEAD が動いたら、2つのコミットの差分のファイルが挙がる")                 // コミットして作業ツリーがきれいになった後でも
test("名前を変えてコミットしたファイルは、古い名前が type 3で挙がる")           // Review Focus 5
test(".gitignore が除外するパスの変更は挙がらない")
test("変わっていなければ空の配列を返す")
test("git のリポジトリでないディレクトリでは、takeSnapshot が undefined を返す")
```

`pool.test.ts` と `context.test.ts` に足すテストは次のとおり。

```ts
// pool.test.ts
test("beforeStart は、起動する候補ごとに、承認の後、起動の前に1度呼ばれる")
test("起動に失敗して次の候補へ進むと、次の候補でも beforeStart が呼ばれる")
test("稼働中の候補を使う呼び出しでは、beforeStart を呼ばない")
test("beforeStart を待つ間に他の呼び出しが同じ候補を起動しても、プロセスは1つになる")
// context.test.ts
test("didChangeWatchedFiles を登録した言語サーバーに、前回の後に変わったファイルを通知する")   // --register=workspace/didChangeWatchedFiles。ログで changes を確かめる
test("最初の呼び出しでは通知せず、起動の直前の状態を基準にする")
test("言語サーバーの起動の間に変わったファイルを通知する")
test("起動中の言語サーバーに後から合流した呼び出しが先に進んでも、起動の直前の状態を基準にする")
test("登録していない間の変更は、登録された後の呼び出しでまとめて通知する")
test("登録していない言語サーバーには通知しない")
test("変わったファイルが無ければ通知しない")
test("通知は、対象の文書の同期の後、fn の前に送る")
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/changes.test.ts`
Expected: FAIL

- [ ] **Step 3: 実装する**

- 状態は `git --no-optional-locks status --porcelain -z --untracked-files=all` で取る。名前の変更の項目は、新しいパスの後に古いパスが続く。両方を一覧に入れる。
- `HEAD` は `git rev-parse HEAD` で取る。コミットの無いリポジトリでは、空の文字列にする。
- 差分は `git diff --name-only --no-renames -z <前の HEAD> <今の HEAD>` で取る。`--no-renames` を付けないと、名前を変えたファイルの古い名前が挙がらない。どちらかが空の文字列なら、差分は取らない。
- 種類は、前の一覧に無く今は存在するパスを1、存在しないパスを3、それ以外を2にする。
- `Context` は、言語サーバーごとの基準の状態を `WeakMap<LanguageServer, Snapshot>` で持つ。
- `beforeStart` では、その時点の状態を取り、ワークスペースルートと `canonicalDefinition(definition)` の組を鍵にして、保留の状態として持つ。同じ鍵の保留は上書きする。
- `withDocument` の fn の中では、対象の文書の同期の後に、次の順で進める。
  1. その言語サーバーの基準が無ければ、同じ鍵の保留の状態を基準にして、保留を消す。保留も無ければ、その時点の状態を基準にする。
  2. 言語サーバーが `workspace/didChangeWatchedFiles` を登録していなければ、ここで終える。基準は進めない。
  3. その時点の状態を取り、基準からそこまでに変わったファイルを求めて、基準をその状態に替える。
  4. 変わったファイルが1件以上あれば、通知する。
- 登録していない間は基準を進めないので、後から登録された言語サーバーには、起動の後の変更をまとめて通知する。登録しない言語サーバーでは、呼び出しごとの git の実行が要らない。
- 通知は `workspace/didChangeWatchedFiles` に `{ changes: [{ uri, type }] }` を送る。
- git が失敗したときは、通知せず、基準も変えない。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm vitest run plugins/cogni-code && pnpm run typecheck && pnpm run lint`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): 前回の呼び出しの後に変わったファイルを言語サーバーへ伝える`

---

### Task 5: diagnostics ツール

**Files:**
- Create: `src/tools.ts`
- Modify: `src/server.ts`、`docs/decisions.md`
- Test: `src/__test__/tools.test.ts`

**Interfaces:**
- Consumes: `Context`・`OpenDocument`、`Diagnostics`・`DiagnosticsResult`・`PushBudget`(Task 2・3)、`skippedNote`・`unreadableNote`
- Produces:

```ts
/** diagnostics ツールの入力の上限 */
export const MAX_FILES = 20
/** 1件のファイルで結果に載せる診断の上限 */
export const MAX_DIAGNOSTICS = 100
/** diagnostics ツールの入力の形。registerTool の inputSchema に渡す。文字列の配列で、1〜20件であることだけを確かめる */
export const DIAGNOSTICS_INPUT: { files: z.ZodType<string[]> }
/** files のそれぞれの診断を取り、結果のテキストを返す。あるファイルが失敗しても、他のファイルの結果を返す */
export function runDiagnostics(context: Context, diagnostics: Diagnostics, files: string[], timings: Timings): Promise<string>
/** MCP サーバーの instructions */
export const INSTRUCTIONS: string
```

結果のテキストは、ファイルごとに次の形にする。例示であり、値は実際の内容に置き換える。

```
/abs/path/a.ts
言語サーバー: typescript(内蔵の対応表)、診断の取り方: 要求(textDocument/diagnostic)
2件
/abs/path/a.ts:12:5 error TS2322: Type 'string' is not assignable to type 'number'.
    const n: number = name
/abs/path/a.ts:30:1 warning 'x' is declared but its value is never read.
    const x = 1

/abs/path/b.sh
言語サーバー: bash(内蔵の対応表)、診断の取り方: 通知待ち。内容が古いか、欠けているかもしれない
指摘なし

/abs/path/c.txt
エラー: 拡張子 ".txt" に対応する言語サーバーが無い。対応する拡張子: .ts .js
```

- 診断の1件は、`<絶対パス>:<行>:<列> <severity> <code>: <文面>` の行と、その行の内容を字下げした行の2行にする。`code` が無ければ、コロンごと省く。行の内容は `doc.lines` から取り、前後の空白を除いて、200文字を超えたら切り詰める。行が範囲外なら、内容の行を省く。
- 診断の取り方は、次の表の文面で書く。

| 方法 | 文面 |
| --- | --- |
| `pull` | `要求(textDocument/diagnostic)` |
| `tsserver` | `要求(typescript.tsserverRequest)` |
| `push` | `通知待ち。内容が古いか、欠けているかもしれない` |

- 出どころは、`builtin` を「内蔵の対応表」、`user` を「ユーザーの設定」、`project` と `projectLocal` を「プロジェクトの設定」と書く。`builtin` のほかは、設定ファイルのパスを `JSON.stringify` の形で添える。サーバー名は、英数字と `.`・`_`・`-` だけならそのまま、ほかは `JSON.stringify` の形で書く。
- `status` が `undetermined` のときは、件数の行の代わりに「言語サーバーから診断が届かず、判定できなかった」と書く。
- 診断が `MAX_DIAGNOSTICS` を超えたら、先頭の100件を載せ、「ほか<件数>件」と書く。件数の行には、総数を書く。
- `skipped` があれば、言語サーバーの行の後に、`skippedNote` の文面を1件1行で書く。`unreadableConfigs` があれば、`unreadableNote` の文面を1行で書く。
- 絶対パスかどうかは、`runDiagnostics` がファイルごとに確かめる。入力の形(zod)で確かめると、相対パスが1件あるだけで、呼び出しの全体が失敗する。
- 重複は、渡された文字列が同じものを1件として数える。

- [ ] **Step 1: 失敗するテストを書く**

```ts
test("エラーのあるファイルは、件数と、絶対パス:行:列 severity code: 文面の行と、その行の内容を返す")
test("エラーの無いファイルは「指摘なし」を返す")
test("結果に、答えた言語サーバーのサーバー名・出どころ・診断の取り方を書く")
test("通知待ちで取った結果には、内容が古いか欠けているかもしれないと書く")
test("判定できなかったファイルは「判定できなかった」と書き、「指摘なし」とは書かない")
test("相対パスは、言語サーバーを起動せずにエラーにする")
test("存在しないファイル・対応表に無い拡張子・許可されていないワークスペースは、理由のあるエラーにする")
test("あるファイルがエラーでも、他のファイルの結果を返す")                     // Review Focus 3
test("同じファイルを2回渡すと、結果を1回だけ返す")                             // Review Focus 3
test("診断の文面の改行は、空白に置き換える")                                   // Review Focus 2
test("飛ばした候補と読み飛ばした設定を、結果に添える")
test("複数のファイルの通知待ちは、合計が pushBudgetMs を超えない")
test("入力の形は、文字列の配列で、1〜20件")                                    // DIAGNOSTICS_INPUT.files が0件と21件を拒む
test("診断が100件を超えたら、100件を載せて、残りの件数を書く")
test("プロジェクトの設定のサーバー名に改行があっても、結果の行が増えない")
test("長い行の内容は、200文字で切り詰める")
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/tools.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/tools.ts` を実装し、`src/server.ts` で登録する**

- ファイルは、渡された順に1件ずつ処理する。重複は、最初の1件だけを残す。
- `server.ts` は、`DIAGNOSTICS_INPUT` を `registerTool` の `inputSchema` に渡してツールを登録する。`INSTRUCTIONS` は、`McpServer` の第2引数の `instructions` に渡す。
- ツールの説明には、絶対パスを渡すこと、編集の後に型エラーを確かめるために使うこと、1回に20件までであることを書く。
- `INSTRUCTIONS` には、`diagnostics` の使いどころを数行で書く。

- [ ] **Step 4: 決定の文書を直す**

`docs/decisions.md` の「決定」の表に、次を加える。

- 変わったファイルの基準は、言語サーバーを起動する直前の git の状態にする。
- 変わったファイルの基準は、通知したときだけ進める。登録していない言語サーバーでは git を実行せず、後から登録されたら、起動の後の変更をまとめて通知する。
- 順3の待ちの上限は、待ち1回ごとに10秒とする。
- 開き直しの後の待ちでは、`version` の無い空の通知を採らない。
- 1件のファイルで結果に載せる診断は、100件までにする。

- [ ] **Step 5: 全体の検査を通す**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm run lint && pnpm run typecheck && pnpm run test`
Expected: すべて成功する。

- [ ] **Step 6: Commit**

`feat(cogni-code): diagnostics ツールを登録する`

---

## 実装の後に行うこと

- 設計書の受け入れ試験は、対話のできるセッションに cogni-code を導入して行う。この Subtask では、`diagnostics` に関わる1〜2と、#119 から引き継いだ承認の試験を行う。3〜6は `inspect` などが要るので、#104 の後に行う。
- 試験の手順と、導入の方法を、実装の後にユーザーへ示す。試験はユーザーの操作が要る。
- README は #105 で書く。この Subtask では書かない。
