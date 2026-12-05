# cogni-code 基盤(言語サーバーの起動と同期) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `plugins/cogni-code/` に、言語サーバーを起動して文書を同期できる基盤を作る。ツールは登録しない(Issue #88)。

**Architecture:** stdio の MCP サーバー1つが、ワークスペースルートとサーバー名の組ごとに言語サーバーのプロセスを持つ。`config` が候補を決め、`workspace` がルートと許可を決め、`pool` が候補を順に起動して呼び出しを1件ずつ `language-server` に流す。`context` がこの手順を1つの入口にまとめる。

**Tech Stack:** TypeScript 6(ESM)、Node.js 26、`@modelcontextprotocol/sdk`、`zod`、esbuild、vitest。LSP の型は `vscode-languageserver-protocol` を `devDependencies` に置いて型だけ import する。

**レビュー後の変更:** 実装のレビューで、公開の面を次のように変えた。本計画の各 Task の Interfaces とテストの一覧は、変更の前のままである。食い違うときは、設計書と実装を正とする。

| 対象 | 変更 |
| --- | --- |
| `JsonRpcConnection` の constructor | 第3引数に `{ onBroken?, bodyTimeoutMs? }` を取る |
| `ConfigLocations.project` | `string \| undefined`。`configLocations` は第4引数に `trusted` を取る |
| `Workspace` | `trusted` を持つ。許可の判定は、条件2と3を先に確かめて `trusted` を決め、最後に条件1を確かめる |
| `LanguageServer.start` | 第4引数に `{ signal?, preferLocalBin }` を取る。PATH の先頭に `node_modules/.bin` を加えるのは、`preferLocalBin` が true のときだけである |
| `Pool.run` | 第4引数に `preferLocalBin` を取る。停止の後は `PoolStoppedError` で失敗する |
| `Context.withDocument` | 失敗に `PoolStoppedError` が加わる。対象のファイルは、順番が来てから読む |
| `src/read-file.ts` | 追加した。通常のファイルだけを、リンクをたどらず止まらない方法で読む |

**Spec:** `harness-docs/design/2026-12-04-cogni-code-design.md`。本計画の範囲は、次のセクションである。

- 「言語サーバーを起動するワークスペースは、セッションが許可したディレクトリに限る」
- 「言語サーバーはルートとサーバーの組ごとに起動し、呼び出しを1件ずつ処理する」
- 「呼び出しのたびにディスクの変更を言語サーバーへ伝える」の手順1〜4
- 「言語サーバーの定義は、内蔵の対応表と、プロジェクトとユーザーの3つの設定ファイルから得る」
- 「プラグインの構成は jevriel と同じ形にする」のうち、下の「範囲に含めないもの」を除く部分

範囲に含めないものと、担当の Issue は次のとおりである。

| 項目 | 担当 |
| --- | --- |
| 同期の手順5(git から変わったファイルを求めて通知する。`src/changes.ts`)と、診断を取る方法(`src/diagnostics.ts`) | #103 |
| ツールの登録、`src/position.ts`、`src/tools.ts`、MCP サーバーの `instructions` | #103・#104 |
| プラグインの `README.md`、`.claude-plugin/marketplace.json`、ルートの `README.md` | #105 |

## Global Constraints

- バンドルの出力は ESM、拡張子は `.mjs`、esbuild の target は `node22`。`plugins/jevriel/build.ts` と同じ形にする。
- ランタイム依存は `@modelcontextprotocol/sdk` と `zod` だけ。JSON-RPC の区切りは自前で書く。
- 他のプラグインの `src/` を import しない。
- テストは対象ソースと同じディレクトリの `__test__/<対象ファイル名>.test.ts` に置く。子プロセスとして起動するものは `src/testing/` に `.mjs` で置く。
- `dist/` を手で編集しない。ビルドは Task 1 と Task 7 で行い、`dist/` の差分をそのコミットに入れる。Task 2〜6 のソースは入口の `src/server.ts` から参照されず、バンドルが変わらないので、ビルドしない。
- バージョンは `plugin.json` と `package.json` の両方で `0.1.0-dev`。
- コメントとコミットメッセージは日本語で書く。コミットメッセージの末尾に `Refs #88` を書く。
- テストの実行は `pnpm vitest run plugins/cogni-code`。型検査は `pnpm run typecheck`、lint は `pnpm run lint`。

テストに共通の決まりは次のとおりである。

- `Timings` は `{ ...DEFAULT_TIMINGS, ...上書き }` の形で渡す。上書きの既定は `startupMs: 2000, requestMs: 300, stopStepMs: 100, retryDelayMs: 10, gitMs: 5000, rootsMs: 100` とする。アイドルの値は、アイドルを確かめるテストだけで短くする。
- 起動した `LanguageServer`・`Pool`・`Context` は、`afterEach` で `stop()`・`stopAll()` を呼んで止める。
- 設定ファイルを読むテストは、`env` の `CLAUDE_CONFIG_DIR` に一時ディレクトリを渡す。開発者の `~/.claude/cogni-code.json` に左右されない。
- 一時ディレクトリは `fs.mkdtemp` で作り、`realpath` に通してから使う。
- テストで git のリポジトリを作るときは、`git init -b main` の後、コミットに `-c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false` を付ける。

## Review Focus

仕様が暗に求めるが、仕様のテストの表に無い入力。各行のテストは、括弧内の Task に入れてある。

1. 言語サーバーがリクエストの処理中に終了したとき、処理中の呼び出しも待っている呼び出しもすぐにエラーで返り、次の呼び出しで起動し直す(Task 2・5・6)。
2. `file` や許可ディレクトリがシンボリックリンクを経由するパスのとき、ワークスペースルートの解決と許可の判定が実体のパスで行われる(Task 4)。
3. 言語サーバーが標準エラー出力へ大量に書いても止まらず、保持するのは末尾20行だけである(Task 5)。
4. 設定ファイルが JSON としては読めるが形の違う定義(`.` で始まらない拡張子、文字列でない `args`)を持つとき、パスと理由を示すエラーになる(Task 3)。
5. BOM 付き、CRLF、UTF-8 として不正なバイトを含むファイルを同期しても、例外にならず全文を送る(Task 5・7)。

---

## File Structure

| ファイル | 責務 |
| --- | --- |
| `plugins/cogni-code/.claude-plugin/plugin.json` | 名前・説明・バージョン |
| `plugins/cogni-code/.mcp.json` | サーバー名 `cogni-code` で `dist/server.mjs` を起動する |
| `plugins/cogni-code/package.json`・`build.ts` | 依存とビルド |
| `src/timings.ts` | 上限と間隔の数値。設計書の構成図に無いが、テストで数値を差し替えるために置く |
| `src/jsonrpc.ts` | Content-Length で区切る JSON-RPC の送受信 |
| `src/config.ts` | 内蔵の対応表と3つの設定ファイルから、拡張子ごとの候補を返す |
| `src/workspace.ts` | git の実行、ワークスペースルートの解決、許可の判定 |
| `src/language-server.ts` | 1プロセス分の起動・`initialize`・サーバーからのリクエストへの応答・同期・リクエスト・停止 |
| `src/pool.ts` | 組ごとの保持、候補を順に試す、呼び出しの直列化、アイドル時の停止 |
| `src/context.ts` | ファイルを読む・ワークスペースを決める・候補を選ぶ・同期する、という全ツール共通の手順。設計書の構成図に無いが、後続のツールが同じ手順を繰り返さないために置く |
| `src/server.ts` | MCP サーバーの入口。`roots/list` の取得と、終了時の停止 |
| `src/testing/fake-language-server.mjs` | テスト用の偽の言語サーバー |

パスはすべて `plugins/cogni-code/` からの相対である。

## 偽の言語サーバーの契約

Task 5 が作り、Task 5・6・7 のテストが使う。パスは `plugins/cogni-code/src/testing/fake-language-server.mjs`。`ServerDefinition` の `command` に `process.execPath` を、`args` にこのパスと下の引数を渡して起動する。

基本の動きは次のとおりである。

- 標準入出力で JSON-RPC を話す。依存を持たない。標準入力が終了したら終了コード0で終了する。
- `initialize` に `{ capabilities: { textDocumentSync: { openClose: true, change: 1 } } }` を返す。
- `shutdown` に `null` を返し、`exit` の通知で終了コード0で終了する。
- `test/echo` のリクエストに、params をそのまま返す。
- `$/test/exit` の通知で、終了コード1で終了する。
- `$/test/progress` の通知(params は `{ "kind": "begin" }` か `{ "kind": "end" }`)で、同じ kind の `$/progress` を送る。
- `$/test/unregister` の通知(params は `{ "index": <0始まり> }`)で、その番号の登録を `client/unregisterCapability` で解除する。
- 標準エラー出力には `fs.writeSync(2, ...)` で書く。

| 引数 | 動き |
| --- | --- |
| `--log=<path>` | 下のログを、1行1件の JSON で追記する |
| `--fail=exit\|init-error\|hang` | `initialize` を受け取った時点で終了コード1で終了する、`initialize` に code -32603・message `boom` のエラーを返す、`initialize` に応答しない |
| `--save` | `initialize` の応答で `textDocumentSync.save` を `true` にする |
| `--send-request=<method>` | `initialized` の後に、その method のリクエストを params `{ "items": [{ "section": "a" }] }` で送る。複数回指定できる |
| `--register=<method>` | `initialized` の後に、その method を `client/registerCapability` で登録する。複数回指定でき、指定の順に0始まりの番号が付く |
| `--hang=<method>` | その method のリクエストに応答しない。`shutdown` も指定できる |
| `--exit-on=<method>` | その method のリクエストを受け取った時点で、応答せずに終了コード1で終了する |
| `--flaky=<n>` | `test/echo` の最初の n 回に code -32801 のエラーを返す |
| `--stderr-lines=<n>` | 起動時に標準エラー出力へ `line 1` から `line n` までを書く |
| `--stderr-bytes=<n>` | 起動時に標準エラー出力へ、改行の無い n バイトを書く |
| `--bogus-length` | `initialized` の後に、本文の届かない `Content-Length: 99999999999` のヘッダだけを送る |
| `--ignore-exit` | `exit` の通知を受け取っても終了しない |
| `--ignore-sigterm` | SIGTERM を無視する |
| `--spawn-child` | 起動時に、何もせずに動き続ける子プロセスを起動する。標準入出力は持たせない。Windows では、親の終了に縛られない形(`detached`)で起動する。Linux と macOS では、同じプロセスグループに置く |

ログの1行は、次のどれかである。

| 形 | 書く時点 |
| --- | --- |
| `{ "boot": { "pid": <数値>, "cwd": <文字列>, "env": <process.env の全体>, "argv": <スクリプトのパスより後の引数の配列> } }` | 起動時 |
| `{ "child": { "pid": <数値> } }` | `--spawn-child` で、子プロセスを起動したとき |
| `{ "in": { "method": <文字列>, "params": <受け取った params の全体> } }` | リクエストか通知を受け取ったとき |
| `{ "reply": { "method": <送ったリクエストの method>, "result": <値> } }` か `{ "reply": { "method": ..., "error": { "code": <数値> } } }` | `--send-request` で送ったリクエストの応答を受け取ったとき |

---

### Task 1: プラグインの骨組み

**Files:**
- Create: `.claude-plugin/plugin.json`、`.mcp.json`、`package.json`、`build.ts`、`src/server.ts`、`src/timings.ts`
- Modify: リポジトリルートの `pnpm-workspace.yaml`

**Interfaces:**
- Produces: `src/timings.ts`

```ts
export type Timings = {
  startupMs: number      // 起動の上限の既定
  requestMs: number      // リクエストの打ち切り
  stopStepMs: number     // 停止の各段階
  retryDelayMs: number   // ContentModified などの送り直しの間隔
  idleMs: number         // アイドル停止までの時間
  idleCheckMs: number    // アイドルを調べる間隔
  gitMs: number          // git の子プロセスの打ち切り
  rootsMs: number        // roots/list の応答待ち
}
export const DEFAULT_TIMINGS: Timings = {
  startupMs: 60_000, requestMs: 60_000, stopStepMs: 2_000, retryDelayMs: 200,
  idleMs: 600_000, idleCheckMs: 60_000, gitMs: 10_000, rootsMs: 5_000
}
```

- [ ] **Step 1: 設定ファイルを作る**

- `plugin.json`: `name` は `cogni-code`、`version` は `0.1.0-dev`、`description` は「プラグイン1つで LSP の読み取りが完結し、診断の取得とシンボルの一括調査も行える MCP サーバー」。
- `.mcp.json`: `{"mcpServers":{"cogni-code":{"command":"node","args":["${CLAUDE_PLUGIN_ROOT}/dist/server.mjs"]}}}`
- `package.json`: `name` は `cogni-code-scripts`、`version` は `0.1.0-dev`、`type` は `module`、`private` は `true`、`scripts.build` は `tsx build.ts`。`dependencies` は `@modelcontextprotocol/sdk` を `^1.29.0`、`zod` を `^4.4.3`。`devDependencies` は `vscode-languageserver-protocol` を `^3.17.5`。
- `build.ts`: `plugins/jevriel/build.ts` を写し、banner の識別子の接頭辞を `__cogniCode` に替える。
- `pnpm-workspace.yaml` の `packages` に `plugins/cogni-code` を加える。

- [ ] **Step 2: `src/timings.ts` と、ツールを登録しない `src/server.ts` を書く**

`server.ts` は `McpServer({ name: "cogni-code", version: "0.1.0-dev" })` を作り、`StdioServerTransport` に接続するだけにする。`main()` を export してモジュールの読み込み時に呼び、失敗したら標準エラー出力に書いて終了コード1で終わる。

- [ ] **Step 3: 依存を導入し、ビルドと検査を通す**

Run: `pnpm install && pnpm run build && pnpm run typecheck && pnpm run lint`
Expected: `plugins/cogni-code/dist/server.mjs` ができ、すべて成功する。他のプラグインの `dist/` と `scripts/` に差分が出ない。

- [ ] **Step 4: Commit**

`feat(cogni-code): プラグインの骨組みを追加する`。`pnpm-lock.yaml` と `plugins/cogni-code/dist/` を含める。

---

### Task 2: jsonrpc

**Files:**
- Create: `src/jsonrpc.ts`
- Test: `src/__test__/jsonrpc.test.ts`

**Interfaces:**
- Produces:

```ts
export class JsonRpcError extends Error { constructor(readonly code: number, message: string) }
export class JsonRpcTimeoutError extends Error {}
export const METHOD_NOT_FOUND = -32601
export class JsonRpcConnection {
  constructor(input: NodeJS.ReadableStream, output: NodeJS.WritableStream)
  /** 応答を待つ。timeoutMs を過ぎたら $/cancelRequest を送り JsonRpcTimeoutError で失敗する。close の後は、close に渡した error ですぐに失敗する */
  request<T>(method: string, params: unknown, timeoutMs: number): Promise<T>
  /** close の後は何もしない */
  notify(method: string, params: unknown): void
  /** 相手からのリクエスト。handler が JsonRpcError を投げたらそのコードのエラー応答を返す */
  onRequest(handler: (method: string, params: unknown) => unknown): void
  onNotification(handler: (method: string, params: unknown) => void): void
  /** 待っているリクエストをすべて error で失敗させる */
  close(error: Error): void
}
```

- [ ] **Step 1: 失敗するテストを書く**

`PassThrough` を2本使い、相手役のバイト列を直接書き込む。

```ts
test("分割して届いたメッセージを1件として読む")          // ヘッダの途中と本文の途中で2回に分けて書く → onNotification が1回
test("連結して届いた2件を2件として読む")                  // 1回の write に2件 → 2回
test("長さをバイトで数える")                              // params に "日本語" → 送信の Content-Length が Buffer.byteLength と一致
test("応答を id で対応付ける")                            // 2件を逆順に応答 → それぞれ正しい result
test("エラー応答は JsonRpcError で失敗する")              // code -32801 → error.code === -32801
test("上限を過ぎたら $/cancelRequest を送って失敗する")    // timeoutMs 50 → JsonRpcTimeoutError、出力に method "$/cancelRequest" と params.id が同じ id
test("相手からのリクエストに応答する")                    // handler が {a:1} を返す → result {a:1}
test("handler が JsonRpcError を投げたらエラー応答を返す") // METHOD_NOT_FOUND → error.code -32601
test("close で待っているリクエストがすべて、渡した error で失敗する")
test("close の後の request は、渡した error ですぐに失敗する")   // timeoutMs 60000 でも 100ms 以内に失敗する。Review Focus 1
test("close の後の notify は例外にならない")
test("出力のストリームが error を出しても、プロセスが落ちない")    // output.destroy(new Error("EPIPE")) の後に notify
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/jsonrpc.test.ts`
Expected: FAIL(モジュールが無い)

- [ ] **Step 3: `src/jsonrpc.ts` を実装する**

受信は `Buffer` を連結して持ち、`\r\n\r\n` までをヘッダとして `Content-Length` を読み、本文がそろうまで待つ。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/jsonrpc.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): JSON-RPC の送受信を追加する`

---

### Task 3: config

**Files:**
- Create: `src/config.ts`
- Test: `src/__test__/config.test.ts`

**Interfaces:**
- Produces:

```ts
export type ServerDefinition = {
  name: string
  command: string
  args: string[]
  extensionToLanguage: Record<string, string>
  env?: Record<string, string>
  initializationOptions?: unknown
  settings?: unknown
  startupTimeout?: number
}
/** 設計書の表の順に並べた19件 */
export const BUILTIN_SERVERS: readonly ServerDefinition[]
export class ConfigError extends Error { constructor(readonly path: string, reason: string) }
export class UnsupportedExtensionError extends Error { constructor(readonly extension: string, readonly supported: string[]) }
export type ConfigLocations = { projectLocal: string[]; project: string; user: string }
/** projectLocal は [<root>/.claude/cogni-code.local.json, <mainWorktree>/.claude/cogni-code.local.json]。最初に存在するものだけを読む */
export function configLocations(root: string, mainWorktree: string, env: NodeJS.ProcessEnv): ConfigLocations
/** file の拡張子に対応する候補を優先順に返す。1件以上。無ければ UnsupportedExtensionError */
export function resolveCandidates(file: string, locations: ConfigLocations): Promise<ServerDefinition[]>
/** def の extensionToLanguage から、file の拡張子の言語 ID を引く */
export function languageIdOf(def: ServerDefinition, file: string): string
```

- [ ] **Step 1: 失敗するテストを書く**

一時ディレクトリに設定ファイルを書いて確かめる。

```ts
test("内蔵の対応表は19件で、先頭が tsc・typescript・vtsls の順")
test(".ts の候補は tsc, typescript, vtsls の順")
test(".scss の languageId は scss、.jsonc は jsonc、.h は c、.H は cpp")   // 拡張子は大文字と小文字を区別する
test("ユーザーの設定の同名のサーバーは、内蔵の定義を丸ごと置き換える")       // args を省いた定義 → args は []
test("候補の順は、個人用・プロジェクト・ユーザー・内蔵")                     // 3ファイルに .ts を持つ別名のサーバーを1件ずつ → [local, project, user, tsc, typescript, vtsls]
test("同名は優先の高い設定で置き換わり、候補の位置も優先の高い方になる")
test("ルートに個人用の設定が無ければ、メインの worktree のものを読む")
test("ルートに個人用の設定があれば、メインの worktree のものは読まない")
test("CLAUDE_CONFIG_DIR があれば、そのディレクトリの cogni-code.json を読む")
test("CLAUDE_CONFIG_DIR が無ければ、ホームの .claude/cogni-code.json を user に返す")   // configLocations の戻り値だけを確かめ、読まない
test("表に無いキーは読み飛ばす")                                            // transport, maxRestarts を含む定義が通る
test("設定ファイルが無くても内蔵の対応表で動く")
test("対応表に無い拡張子は UnsupportedExtensionError で、supported に一覧が入る")
test("読めない JSON は ConfigError で、path がそのファイルを指す")
test("lspServers が無い・command が無い・extensionToLanguage が空は ConfigError")
test("'.' で始まらない拡張子と、文字列の配列でない args は ConfigError")     // Review Focus 4
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/config.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/config.ts` を実装する**

- `BUILTIN_SERVERS` の値は、設計書の「内蔵の対応表は次の19件とする」の表から写す。`jdtls` と `kotlin-lsp` の `startupTimeout` は `120000`。
- 設定ファイルの検証は zod で書き、未知のキーは捨てる。
- 設定ファイルは呼び出しのたびに読む。キャッシュしない。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/config.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): 言語サーバーの定義の解決を追加する`

---

### Task 4: workspace

**Files:**
- Create: `src/workspace.ts`
- Test: `src/__test__/workspace.test.ts`

**Interfaces:**
- Produces:

```ts
export class WorkspaceError extends Error {}
/** cwd で git を実行し、標準出力を返す。timeoutMs で打ち切り、失敗は WorkspaceError */
export function runGit(cwd: string, args: string[], timeoutMs: number): Promise<string>
export type Workspace = { file: string; root: string; mainWorktree: string }
/**
 * file のワークスペースを求め、許可を判定する。戻り値の file・root・mainWorktree は realpath 済み。
 * allowedDirs は realpath 前の値を受け取り、この関数の中で realpath に通す。
 * 相対パス・存在しないファイル・rev-parse の失敗・許可されていないルートは WorkspaceError。
 */
export function resolveWorkspace(file: string, allowedDirs: string[], gitMs: number): Promise<Workspace>
```

- [ ] **Step 1: 失敗するテストを書く**

```ts
test("ファイルのあるリポジトリのトップレベルを root として返す")
test("リポジトリの外に置いた worktree は、別の root になり、mainWorktree は元のリポジトリ")   // allowedDirs は元のリポジトリ
test("未追跡のファイルも対象になる")
test("相対パスは WorkspaceError")
test("存在しないファイルは WorkspaceError")
test("git の管理下に無いファイルは WorkspaceError")
test("条件1: 許可ディレクトリの下にある別のリポジトリは通る")
test("条件2: 許可ディレクトリがリポジトリの下位のとき、トップレベルが通る")
test("条件3: 許可ディレクトリの git worktree list に載る worktree が通る")
test("許可ディレクトリと無関係のリポジトリは WorkspaceError")
test(".git ファイルだけを置いて許可されたリポジトリを指すディレクトリは WorkspaceError")     // 中身は gitdir: <許可されたリポジトリ>/.git
test("file がシンボリックリンクを経由するパスでも、実体のパスで判定する")                     // Review Focus 2
test("許可ディレクトリがシンボリックリンクでも、実体のパスで判定する")                         // Review Focus 2
test("存在しない許可ディレクトリは読み飛ばし、残りで判定する")
test("allowedDirs が空なら WorkspaceError")
test("runGit は、受け継いだ GIT_DIR に左右されない")                                         // process.env.GIT_DIR に別のリポジトリを入れて確かめる
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/workspace.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/workspace.ts` を実装する**

- `runGit` は、子プロセスの環境から `GIT_DIR`・`GIT_WORK_TREE`・`GIT_INDEX_FILE` を外す。
- `root` は、`file` のディレクトリでの `git rev-parse --show-toplevel` を `realpath` に通した値。
- 許可の判定は次の順。どれかに当たれば通す。
  1. `root` が、`realpath` 済みの許可ディレクトリと同じか、その下にある。
  2. 許可ディレクトリでの `git rev-parse --show-toplevel` を `realpath` に通した値が、`root` と同じ。
  3. 許可ディレクトリでの `git worktree list --porcelain` の `worktree ` の行を `realpath` に通した値の中に、`root` があるうえで、`root` と許可ディレクトリの `git rev-parse --path-format=absolute --git-common-dir` が同じである。どちらかを求められなければ許可しない。
- `mainWorktree` は、`root` での `git worktree list --porcelain` の先頭の `worktree ` の行を `realpath` に通した値。
- 許可ディレクトリが git の管理下に無いときは、2と3を飛ばす。`realpath` が失敗する行は読み飛ばす。
- 一覧に載ることと、共通ディレクトリが同じことの両方を求める。片方だけでは抜け道が残る。
- `file` が `root` の下に無いときと、通常のファイルでないときは `WorkspaceError` にする。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/workspace.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): ワークスペースルートの解決と許可の判定を追加する`

---

### Task 5: fake-language-server と language-server

**Files:**
- Create: `src/testing/fake-language-server.mjs`、`src/language-server.ts`
- Test: `src/__test__/language-server.test.ts`

**Interfaces:**
- Consumes: `JsonRpcConnection`・`JsonRpcError`・`JsonRpcTimeoutError`・`METHOD_NOT_FOUND`(Task 2)、`ServerDefinition`(Task 3)、`Timings`・`DEFAULT_TIMINGS`(Task 1)
- Produces: 冒頭の「偽の言語サーバーの契約」のとおりの `src/testing/fake-language-server.mjs` と、次の型。

```ts
export type StartFailure = "not-found" | "exited" | "initialize-error" | "timeout"
/**
 * detail は failure ごとに次の内容にする。
 * not-found: コマンド名。exited・timeout: 標準エラー出力の末尾20行。
 * initialize-error: initialize のエラーの文面、改行、標準エラー出力の末尾20行。
 */
export class StartError extends Error {
  constructor(readonly serverName: string, readonly command: string, readonly failure: StartFailure, readonly detail: string)
}
export class ServerExitedError extends Error {}
export type SyncResult = { uri: string; version: number; opened: boolean; sentAny: boolean }
export class LanguageServer {
  static start(def: ServerDefinition, root: string, timings: Timings): Promise<LanguageServer>
  readonly name: string
  readonly root: string
  readonly pid: number
  readonly capabilities: import("vscode-languageserver-protocol").ServerCapabilities
  /** プロセスが終了していれば true。同期的に分かる */
  readonly hasExited: boolean
  /** プロセスが終了したら解決する */
  readonly exited: Promise<void>
  /** client/registerCapability で登録され、解除されていない登録が1件でもあれば true */
  hasRegistration(method: string): boolean
  /** $/progress の開始が終了より多ければ true */
  isBusy(): boolean
  /** 設計書の同期の手順1〜4。opened は対象を今回開いたか、sentAny はどの文書かに何か送ったか。終了後は ServerExitedError */
  sync(file: string, languageId: string, text: string): Promise<SyncResult>
  /** requestMs で打ち切る。code -32801 と -32802 は retryDelayMs おいて3回まで送り直す。終了後と処理中の終了は ServerExitedError */
  request<T>(method: string, params: unknown): Promise<T>
  notify(method: string, params: unknown): void
  /** 戻り値を呼ぶと登録を外す */
  onNotification(method: string, handler: (params: unknown) => void): () => void
  /** 対象の文書に didClose を送り、次の sync で開き直させる。version は増やし続ける */
  closeDocument(file: string): void
  /** shutdown、exit、SIGTERM、SIGKILL の順。各段階を stopStepMs で打ち切る */
  stop(): Promise<void>
}
```

- [ ] **Step 1: 偽の言語サーバーを書く**

冒頭の「偽の言語サーバーの契約」のとおりに書く。

- [ ] **Step 2: 失敗するテストを書く**

`--log` のファイルを読んで、送った内容を確かめる。

```ts
// 起動
test("initialize に processId・rootUri・workspaceFolders と、設計書の表の capabilities を送る")
test("カレントディレクトリは root、PATH の先頭は <root>/node_modules/.bin")                    // ログの boot で確かめる
test("initializationOptions と env をサーバー定義から渡す")
test("settings があれば initialized の後に workspace/didChangeConfiguration を送る")
test("pid は偽のサーバーの boot.pid と同じ")
test("コマンドが無ければ StartError で failure は not-found、detail はコマンド名")
test("--fail=exit は failure exited、--fail=hang は timeout")
test("--fail=init-error は initialize-error で、detail が boom を含む")
test("startupTimeout があれば、Timings.startupMs より優先する")                                // startupTimeout 100 と --fail=hang → 1秒以内に timeout
test("--stderr-lines=5000 と --fail=exit で、detail は line 4981 から line 5000 の20行")        // Review Focus 3
// サーバーからのリクエスト
test("workspace/configuration に、settings の該当セクションか null を返す")                    // --send-request と settings {a:{x:1}} → reply.result [{x:1}]
test("window/workDoneProgress/create と workspace/diagnostic/refresh に null を返す")
test("workspace/workspaceFolders に、root の1件を返す")
test("未知のリクエストに code -32601 のエラーを返す")                                          // --send-request=test/unknown
test("client/registerCapability で hasRegistration が true になり、解除で false になる")
test("同じ method の登録が2件あるとき、1件を解除しても true のまま")                            // --register を2回
test("$/progress の開始で isBusy が true、終了で false")
// 同期
test("初回の sync は didOpen を version 1 で送り、opened は true")
test("内容が同じなら何も送らず、sentAny は false")
test("内容が変われば全文の didChange を送り、version が1増える")
test("開いたままの別の文書がディスクで変わっていれば、その文書にも didChange を送る")
test("ディスクから消えた文書に didClose を送る")
test("--save のときだけ、didOpen と didChange の後に didSave を送る")
test("51件目を開くと、最も長く使っていない文書に didClose を送る")
test("closeDocument の後の sync は didOpen を送り、version は1に戻らない")
test("U+FEFF で始まる text と、\r\n を含む text を、そのまま送る")                              // Review Focus 5
// リクエストと停止
test("--hang=test/echo のリクエストは requestMs で JsonRpcTimeoutError になる")
test("--flaky=2 は送り直して成功し、--flaky=4 は JsonRpcError で失敗する")
test("--exit-on=test/echo で、処理中の request が ServerExitedError で失敗し、exited が解決する")   // Review Focus 1
test("終了した後の request と sync は、すぐに ServerExitedError で失敗する")                       // Review Focus 1
test("stop は shutdown と exit を送り、プロセスが終了する")
test("--hang=shutdown --ignore-sigterm でも、stop が stopStepMs の4倍 + 1000ms 以内に終わる")       // SIGKILL の段階を通る
```

- [ ] **Step 3: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/language-server.test.ts`
Expected: FAIL

- [ ] **Step 4: `src/language-server.ts` を実装する**

- `spawn` は `detached: true` で起動し、シグナルは `process.kill(-pid, signal)` でプロセスグループに送る。
- 標準エラー出力は読み捨てずに消費し、末尾20行だけを保持する。`StartError` の `detail` は、子プロセスの `close` イベントの後に組み立てる。`exit` イベントは、標準エラー出力を読み切る前に来ることがある。
- プロセスが終了したら、`JsonRpcConnection.close` に `ServerExitedError` を渡す。
- `initialize` で送る値と、サーバーからのリクエストへの応答は、設計書の「initialize で送る内容と、言語サーバーからのリクエストへの応答」の2つの表に従う。
- `sync` は、開いている文書ごとに最後に送った全文を持ち、ディスクの内容と比べる。対象の文書は引数の `text` を使い、他の文書はディスクから `buffer.toString("utf8")` で読む。
- 文書を使った順は、単調に増える番号で持つ。時刻は使わない。
- 文書の URI は `pathToFileURL` で作る。

- [ ] **Step 5: パスを確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/language-server.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

`feat(cogni-code): 言語サーバーの起動と文書の同期を追加する`

---

### Task 6: pool

**Files:**
- Create: `src/pool.ts`
- Test: `src/__test__/pool.test.ts`

**Interfaces:**
- Consumes: `LanguageServer`・`StartError`・`ServerExitedError`(Task 5)、`ServerDefinition`(Task 3)、`Timings`・`DEFAULT_TIMINGS`(Task 1)、冒頭の「偽の言語サーバーの契約」
- Produces:

```ts
export class AllCandidatesFailedError extends Error { constructor(readonly failures: StartError[]) }
export class Pool {
  constructor(timings: Timings)
  /**
   * root で candidates のどれかが稼働していればそれを、無ければ先頭から順に起動して最初に起動できたものを使い、fn を実行する。
   * 同じプロセスへの fn は1件ずつ実行する。プロセスが違えば並列に実行する。
   * fn の実行中か待機中にプロセスが終了したら、ServerExitedError で失敗する。
   */
  run<T>(root: string, candidates: ServerDefinition[], fn: (server: LanguageServer) => Promise<T>): Promise<T>
  stopAll(): Promise<void>
}
```

- [ ] **Step 1: 失敗するテストを書く**

偽の言語サーバーを使う。プロセスの同一性は `server.pid` で確かめる。

```ts
test("同じ root と候補への同時の run は、プロセスを1つだけ起動する")
test("同じプロセスへの run は1件ずつ実行する")                                  // 1件目の fn が終わるまで2件目の fn が始まらない
test("root が違えば別のプロセスになり、並列に実行する")
test("同じ root でも、サーバーが違えば起動を待たせない")                        // 候補 A は --fail=hang、候補 B は正常。A の起動の上限を待たずに B の run が終わる
test("先頭の候補が起動に失敗したら、次の候補を使う")                            // [--fail=exit, 正常]
test("稼働中の候補があれば、先頭でなくてもそれを使い、先頭を試し直さない")
test("候補がすべて失敗したら AllCandidatesFailedError で、failures が候補の順に並ぶ")
test("fn の実行中にサーバーが終了したら、その run は ServerExitedError で失敗する")       // fn の中で $/test/exit を送って request。Review Focus 1
test("待機中の run も ServerExitedError ですぐに失敗する")                                // 1件目の fn がサーバーを終了させる。2件目が requestMs を待たずに失敗する。Review Focus 1
test("サーバーが終了した後の run は、起動し直す")                                         // pid が変わる
test("アイドルのプロセスを停止し、次の run で先頭の候補から試し直す")                     // このテストだけ idleMs 100, idleCheckMs 20
test("fn の実行中と、run が待っている間は、アイドルでも停止しない")                       // このテストだけ idleMs 100, idleCheckMs 20
test("stopAll で全プロセスが終了し、アイドルを調べるタイマーも止まる")
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/pool.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/pool.ts` を実装する**

- プロセスの状態は `root` とサーバー名の組をキーにした `Map` で持つ。値は、起動の `Promise<LanguageServer>`、直列化のための待ち行列の末尾の `Promise`、処理中と待機中の件数、最後に終わった時刻である。
- 同時の `run` が同じ候補を2回起動しないよう、起動の `Promise` を組ごとに共有する。`root` 全体では直列にしない。
- 候補を選ぶときは、`hasExited` が true のプロセスを使わず、`Map` から消して起動し直す。
- 待ち行列の順番が来た時点で `hasExited` が true なら、`fn` を呼ばずに `ServerExitedError` で失敗させる。
- アイドルを調べるタイマーは `unref()` し、プロセスが1つも無くなったら止める。

- [ ] **Step 4: パスを確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/pool.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

`feat(cogni-code): 言語サーバーの保持と候補の切り替えを追加する`

---

### Task 7: context と server の入口

**Files:**
- Create: `src/context.ts`
- Modify: `src/server.ts`
- Test: `src/__test__/context.test.ts`

**Interfaces:**
- Consumes: `Pool`・`AllCandidatesFailedError`(Task 6)、`LanguageServer`・`SyncResult`(Task 5)、`resolveWorkspace`・`WorkspaceError`(Task 4)、`configLocations`・`resolveCandidates`・`languageIdOf`・`ConfigError`・`UnsupportedExtensionError`(Task 3)、`Timings`・`DEFAULT_TIMINGS`(Task 1)、冒頭の「偽の言語サーバーの契約」
- Produces: 後続の Subtask のツールが使う入口。

```ts
export type RootsSource = { listRoots(): Promise<string[]>; onChanged(handler: () => void): void }
export type OpenDocument = {
  server: LanguageServer
  file: string        // realpath 済みの絶対パス
  uri: string
  languageId: string
  text: string        // 同期に使ったのと同じ内容
  lines: string[]     // text を "\n" で分け、各行の末尾の "\r" を除いたもの
  sync: SyncResult
}
export class Context {
  constructor(roots: RootsSource, env: NodeJS.ProcessEnv, timings: Timings)
  /** 許可ディレクトリ。realpath 前の値を返す */
  allowedDirs(): Promise<string[]>
  /**
   * file を1度だけ読み、ワークスペースと候補を決め、1回の pool.run の中で同期と fn を続けて実行する。
   * 失敗は WorkspaceError・UnsupportedExtensionError・ConfigError・AllCandidatesFailedError・ServerExitedError のどれか。
   */
  withDocument<T>(file: string, fn: (doc: OpenDocument) => Promise<T>): Promise<T>
  stop(): Promise<void>
}
```

- [ ] **Step 1: 失敗するテストを書く**

`RootsSource` は偽物を渡す。言語サーバーは偽のものを、一時ディレクトリのリポジトリの `.claude/cogni-code.json` で `.txt` に対応させて使う。言語サーバーを起動していないことは、`--log` のファイルが作られていないことで確かめる。

```ts
test("withDocument は、同期した文書と同じ text を fn に渡す")
test("lines は LF で分け、行末の CR を含まない")
test("BOM 付きのファイルは、text の先頭に U+FEFF を残す")                               // Review Focus 5
test("UTF-8 として不正なバイトは U+FFFD に置き換え、例外にならない")                      // Review Focus 5
test("同期と fn は1件ずつ実行され、別の withDocument の同期が fn の途中に割り込まない")
test("listRoots が成功したら結果を保持し、次の呼び出しでは呼ばない")
test("onChanged の後の呼び出しでは、listRoots を呼び直す")
test("listRoots が rootsMs を過ぎたら、CLAUDE_PROJECT_DIR を許可ディレクトリにする")
test("listRoots が失敗したときの結果は保持せず、次の呼び出しで listRoots を呼び直す")
test("listRoots が失敗し CLAUDE_PROJECT_DIR も無ければ WorkspaceError")
test("許可されていないワークスペースのファイルは WorkspaceError で、言語サーバーを起動しない")
test("対応表に無い拡張子は UnsupportedExtensionError で、言語サーバーを起動しない")
test("プロジェクトの設定が壊れていれば ConfigError で、言語サーバーを起動しない")
```

- [ ] **Step 2: 失敗を確かめる**

Run: `pnpm vitest run plugins/cogni-code/src/__test__/context.test.ts`
Expected: FAIL

- [ ] **Step 3: `src/context.ts` を実装し、`src/server.ts` からつなぐ**

- ファイルは `fs.readFile` で `Buffer` として読み、`buffer.toString("utf8")` で文字列にする。BOM は除かない。
- `server.ts` は、`McpServer` の `server.server.listRoots()` と `notifications/roots/list_changed` を `RootsSource` に包んで `Context` に渡す。`roots/list` が返す `file://` の URI は `fileURLToPath` でパスに直し、`file://` 以外は捨てる。
- `SIGTERM`・`SIGINT`・標準入力の `end` で `context.stop()` を呼んでから終了する。`StdioServerTransport` は標準入力の終了を扱わないので、`server.ts` で受ける。
- ツールは登録しない。

- [ ] **Step 4: 全体の検査を通す**

Run: `pnpm --filter "./plugins/cogni-code" build && pnpm run lint && pnpm run typecheck && pnpm run test`
Expected: すべて成功する。

- [ ] **Step 5: 起動を手で確かめる**

Run: `printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}\n' | node plugins/cogni-code/dist/server.mjs`
Expected: `"serverInfo":{"name":"cogni-code","version":"0.1.0-dev"}` を含む応答が1行出て、終了する。

- [ ] **Step 6: Commit**

`feat(cogni-code): MCP サーバーの入口と文書を開く入口を追加する`。`plugins/cogni-code/dist/` を含める。
