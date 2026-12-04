# cogni-code シンボルを調べる8つのツール Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `inspect`・`hover`・`definition`・`implementation`・`references`・`symbols`・`workspace_symbols`・`call_hierarchy` の8つのツールを MCP サーバーに加える(Issue #104)。`diagnostics` は #103 で実装済みなので、登録されるツールは合わせて9つになる。

**Architecture:** `position` が、行と識別子から LSP の位置を求める。`locations` が、言語サーバーの返した位置を `絶対パス:行:列` と行の内容に直す。`Diagnostics.prime` が、リクエストの前に診断を要求して、言語サーバーの読み込みを待つ。`symbol-tools` が、8つのツールの実行と整形を持ち、`tools.ts` の見出しとエラーの整形を使う。`register` が、9つのツールを MCP サーバーに登録する。

**Tech Stack:** TypeScript 6(ESM)、Node.js 26、`@modelcontextprotocol/sdk` 1.30、`zod`、vitest。

**Spec:** `harness-docs/design/2026-12-04-cogni-code-design.md` の次のセクション。

- 「ツールは読み取り専用の9つにする」のうち `diagnostics` を除く8つ
- 「位置を問うリクエストは、診断の要求を先に送ってから送る」
- 「テストは偽の言語サーバーで同期と診断の規則を確かめる」のうち `position` と `tools` の行、受け入れ試験3〜6。試験3と4は、この計画の `inspect` と、実装済みの `diagnostics` を組み合わせて行う

## 設計書から変える規則

Task 1 のコミットで、設計書も同じ内容に直す。

| 設計書の記述 | この計画の規則 | 理由 |
| --- | --- | --- |
| `symbol` の一致は、前後の文字が識別子の文字でない箇所に限る | 境界を確かめるのは、`symbol` の端が識別子の文字のときだけにする。`++` や `.` のような記号は、前後が識別子の文字でも一致する | `a.b` の `.` や `i++` の `++` を指定できなくなる |
| 位置は `絶対パス:行:列` の形にし、その行の内容を添える | `symbols`・`workspace_symbols` の行と、`call_hierarchy` の呼び出し元・呼び出し先のシンボルの行は、行の内容の代わりに、シンボルの種類と名前を添える | 一覧の行に、同じ内容を2度書くことになる |
| (記述なし) | リクエストの前の読み込み待ち(`prime`)は、診断を取る処理と別の規則にする。順3では、文書を開き直さず、`version` も確かめない | 目的は読み込みを待つことで、診断の内容は使わない |
| (記述なし) | 対応の有無は、`initialize` の応答の capabilities だけで判定する | クライアントの capabilities で、8つの操作の動的な登録を宣言していない |
| `didChange` で全文を送る | 差分の同期を宣言した言語サーバーには、古い内容の全体を範囲にした変更を送る。古い内容が、行の区切りに数えられることのある文字か、CR だけの改行を含むときは、閉じて開き直す | `vtsls` が、全文だけの変更で終了し、行が減る変更で古い行を残した。tsserver は U+2028 と U+2029 を行の区切りに数える |
| 識別子の文字は、Letter と Number と `_` | 結合文字も数える。`$` は、JavaScript・TypeScript の系統と、Java でだけ数える | `café` の中の `cafe` に一致した。`$` を全部の言語で数えると、シェルの `$name` を指定できない |
| `file:` でない URI の位置は、URI だけを返す | `URI "<URI>"` の形で返す | URI は言語サーバーが決めた文字列で、そのまま1行に出すと、結果のほかの行を偽装できる |
| hover の本文は `  | `、行の内容と定義の本文は4文字の字下げで始める | 言語サーバーとファイルの内容を載せる行は、どれも、字下げの後を `| ` で始める。cogni-code が作る行は、`|` で始めない。定義の範囲が分からないときは、その旨を書く | 印を行の種類ごとに決めたために、レビューの2巡で、偽装できる経路が4つ見つかった |
| (記述なし) | U+2028 か U+2029 を含む文書では、位置を問うツールは、エラーを返す。結果の位置のファイルが含むときは、行と列を `?` と書く。読まなかったファイルの位置を書いたときは、確かめていない旨を書く | `vtsls` と `typescript-language-server` が、別のシンボルの結果を返した |
| ほかのファイルを、1回の呼び出しで100件、1件2MiB まで読む | 合計8MiB の上限を加える。`/proc`・`/sys`・`/dev` の下は読まない | 書き方の違う URI で、同じファイルを何度も読ませられた。`/proc/self/environ` を読ませられた |

## Global Constraints

- 8つのツールは読み取り専用である。`annotations: { readOnlyHint: true }` を付ける。ファイルを書き換えるツールは作らない。
- 位置を問うツールとは、`inspect`・`hover`・`definition`・`implementation`・`references`・`call_hierarchy` の6つを指す。`symbols` と `workspace_symbols` は、位置を受け取らない。
- パスの検査(相対パス、存在しないファイル、対応表に無い拡張子、許可されていないワークスペース)は、`Context.withDocument` が行う。相対パスだけは、`withDocument` の前に「絶対パスで指定する」のエラーにする(`runDiagnostics` と同じ)。
- 結果はテキストで返す。位置は `絶対パス:行:列` の形にし、行と列は1始まり、列は Unicode の符号位置の数で数える。対象のファイルの中の位置でも、パスを省かない。
- 行は CR LF・CR・LF のどれでも区切る(`OpenDocument.lines` と同じ)。ファイルが改行で終わるとき、`lines` の最後の空の要素は、行に数えない。
- 結果の先頭は `headerLines(infoOf(doc))` で作る。エラーは `errorLines(err)` で作り、`context.documentInfoOf(err)` があれば見出しを付ける。
- 言語サーバーとリポジトリが決めた文字列(hover の本文、シンボル名、URI、サーバー名)は、結果の行を偽装できない形にする。
  - 1行に載せる値は、`oneLine` で行を分ける文字を空白にする。
  - 複数行の本文(hover)は、各行の先頭に `  | ` を付ける。
  - 行の内容と、定義の本文は、各行の先頭に4文字の字下げを付ける。
  - サーバー名は、`tools.ts` の `serverLabel(definition)` で書く。英数字と `_.-` だけの100文字までの名前はそのまま、ほかは JSON の形にする。
- 件数の表示は、数と「件」の間に空白を入れない(`参照 32件(先頭の20件)`、`200件を表示(全252件)`)。
- 結果の長さには上限を置き、打ち切ったことを結果に書く。上限は「打ち切りの上限」の表のとおり。
- 対応しない操作は、リクエストも診断の要求も送らずに、`言語サーバー <サーバー名> は <ツール名> に対応していない` と返す。
- 1回の呼び出しでは、対象のファイルをディスクから1度だけ読む(`withDocument` の `doc.text`)。ほかのファイルの行の内容は、1回の呼び出しの中で、ファイルごとに1度だけ読む。
- 通知待ちに使う時間は、呼び出しごとに `{ remainingMs: timings.pushBudgetMs }` を作って `prime` に渡す。
- 実装層は他プラグインの `src/` を import しない。配布物(`dist/server.mjs`)は手で編集しない。Task ごとに、コミットの前に `pnpm --filter "./plugins/cogni-code" build` で再生成し、同じコミットに入れる。
- バージョン(`0.1.0-dev`)は変えない。承認のダイアログ(`approval.ts`・`elicit.ts`)は変えない。
- README は書かない。cogni-code の README と、ルートの `README.md`・`marketplace.json` への掲載は、#105 で行う。

### 打ち切りの上限

| 対象 | 上限 | 超えたときの表示 |
| --- | --- | --- |
| `references` の位置 | 200件 | 見出しを `参照 200件を表示(全N件)` にする |
| `inspect` の参照 | 先頭20件 | 見出しを `参照 N件(先頭の20件)` にする |
| `inspect` の定義の本文 | 40行 | 本文の後に `    …(40行で打ち切り。全N行)` |
| `workspace_symbols` | 100件 | 見出しを `… 100件を表示(全N件)` にする |
| `symbols` | 500件 | 見出しを `シンボル 500件を表示(全N件)` にする |
| `call_hierarchy` の呼び出し元と呼び出し先 | それぞれ100件 | 見出しを `呼び出し元 100件を表示(全N件)` にする |
| `call_hierarchy` の、1件の呼び出しの位置 | 5件 | `    …ほかN件` |
| `definition`・`implementation` の位置 | 50件 | 見出しを `定義 50件を表示(全N件)` にする |
| hover の本文 | 100行、1行500文字 | 本文の後に `  | …(打ち切り)` |
| 位置に添える行の内容 | 字下げを除いて200文字(`MAX_LINE_CHARS`) | `oneLine` が `…` を付ける |
| 結果の合計 | 6万文字(`MAX_OUTPUT_CHARS`) | 行の単位で止め、末尾に `…(出力の上限を超えたので打ち切り)` |
| 行の内容を読むファイル | 1回の呼び出しで100件、1件2MiB | 超えた位置は、行の内容を添えない |

## Review Focus

1. 言語サーバーが返した位置が、ファイルの行数や行の長さを超える。範囲外の行は、行の内容を添えずに位置だけを返す。列は `columnOf` が行末に丸める。
2. 言語サーバーが、`Location`・`Location[]`・`LocationLink[]`・`null` のどれを返すかは、サーバーごとに違う。4つとも受け付け、形の違う値は「言語サーバーが、位置でない値を返した」のエラーにする。
3. 位置の URI が、ワークスペースの外のファイル(`node_modules` の型定義、標準ライブラリ)や、`file:` でない URI(`jdt://`)を指す。前者は行の内容を読んで添える。後者は URI だけを返す。
4. `symbol` に、正規表現の特殊な文字・行より長い文字列・サロゲートペアを渡される。照合は文字列の検索で行い、正規表現に組み立てない。空の文字列はスキーマで拒否する。
5. `inspect` の4つのリクエストのうち一部が、時間切れ・エラー・非対応になる。その部分に理由を書き、残りを返す。全部が失敗しても、見出しと各部分の理由を返す。

---

## File Structure

| ファイル | 責務 |
| --- | --- |
| `src/position.ts`(変更) | 行と識別子から LSP の位置を求める `findSymbol`・`locate` を加える |
| `src/locations.ts`(新規) | 言語サーバーの返した位置を読み、`絶対パス:行:列` と行の内容に直す。ほかのファイルの行を読む |
| `src/diagnostics.ts`(変更) | `Diagnostics.prime` を加える |
| `src/symbol-tools.ts`(新規) | 8つのツールの入力の形、説明文、実行、整形 |
| `src/tools.ts`(変更) | `oneLine`・`showPath`・`MAX_LINE_CHARS` を export する。`serverLabel` を加える。`INSTRUCTIONS` に、9つのツールの使いどころを書く |
| `src/register.ts`(新規) | 9つのツールを `McpServer` に登録する |
| `src/server.ts`(変更) | `register.ts` を呼ぶ |
| `src/language-server.ts`(変更) | 差分の同期を宣言した言語サーバーへの、変更の送り方 |
| `src/testing/fake-language-server.mjs`(変更) | 8つの操作の応答と、応答の差し替えを加える |

## 偽の言語サーバーに加える引数

偽の言語サーバーは、文書の内容から既定の応答を作る。`def NAME` で始まる行(字下げは可)を、`NAME` の定義とする。テストは、既定の応答で足りないとき、応答を `--replies` で差し替える。診断の返し方の引数(`--diag=…`、`--diag-delay` など)は、今あるものをそのまま使う。起動の失敗を作る今の `--fail` は、変えない。

| 引数 | 動き |
| --- | --- |
| `--lsp=<名前>`(複数可) | `hover`・`definition`・`implementation`・`references`・`documentSymbol`・`workspaceSymbol`・`callHierarchy` のうち、指定したものを capabilities に `<名前>Provider: true` として載せる。`--lsp=all` は全部 |
| `--replies=<パス>` | JSON のファイルを読む。形は `{ "<LSP の method>": [<応答>, …] }`。その method のリクエストが来るたびに、配列の先頭から1つずつ使い、最後の1つは繰り返し使う。応答は `{ "result": <値> }` か `{ "error": { "code": <数>, "message": <文字列> } }`。ファイルに無い method は、既定の応答を返す |
| `--hover-loading=<回数>` | hover の既定の応答のうち、最初のその回数だけ、本文の先頭に `(loading...)\n` を付ける |
| `--slow=<LSP の method>:<ミリ秒>`(複数可) | その method の応答を遅らせる |
| `--progress` | `initialized` の後に `$/progress` の `begin` を送り、終了を送らない |
| `--refs=<件数>` | 参照の既定の応答に、文書の1行目の先頭を指す位置を、その件数だけ足す |

既定の応答は次のとおり。位置の `character` は UTF-16 で数える。`<語>` は、リクエストの位置にある識別子(Letter・Number・`_` の並び)である。

- `textDocument/hover`: `{ contents: { kind: "markdown", value: "type of <語>\n\ndoc line" } }`
- `textDocument/definition`・`textDocument/implementation`: 開いている文書の中の `def <語>` の行の、`<語>` の範囲の `Location` の配列。無ければ `[]`
- `textDocument/references`: 開いている文書の中で、`<語>` が識別子の境界で現れる範囲の `Location` の配列
- `textDocument/documentSymbol`: `def NAME` の行ごとに、`DocumentSymbol`(`kind: 12`、`range` と `selectionRange` は `NAME` の範囲)。字下げされた `def` は、直前の字下げの無い `def` の `children` にする
- `workspace/symbol`: 開いている文書の `def NAME` のうち、`NAME` が `query` を含むもの。`SymbolInformation`(`kind: 12`、`location` は `NAME` の範囲)で返す
- `textDocument/prepareCallHierarchy`: `<語>` の `CallHierarchyItem` を1件(`kind: 12`、`uri` はリクエストの文書、`range` と `selectionRange` は `<語>` の範囲)
- `callHierarchy/incomingCalls`: `[{ from: <item>, fromRanges: [<範囲>] }]`。`from` は、名前が `caller_of_<語>` で、`uri` がリクエストの item と同じ、`selectionRange` が1行目の先頭の1文字。`fromRanges` は、item の `selectionRange` を1件
- `callHierarchy/outgoingCalls`: `[{ to: <item>, fromRanges: [<範囲>] }]`。`to` は、名前が `callee_of_<語>` で、ほかは `incomingCalls` の `from` と同じ

---

### Task 1: 行と識別子から、LSP の位置を求める

**Files:**
- Modify: `plugins/cogni-code/src/position.ts`
- Modify: `harness-docs/design/2026-12-04-cogni-code-design.md`(「設計書から変える規則」の4行)
- Test: `plugins/cogni-code/src/__test__/position.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export class PositionError extends Error {}
  /** lineText の中で、symbol が識別子の境界で現れる UTF-16 の位置(0始まり)を、左から順に返す */
  export function findSymbol(lineText: string, symbol: string, languageId: string): number[]
  /** 1始まりの line と occurrence から、LSP の位置を求める。lines は OpenDocument.lines */
  export function locate(
    lines: string[], line: number, symbol: string, occurrence: number | undefined, languageId: string
  ): { position: { line: number; character: number }; matches: number }
  ```

- [ ] **Step 1: 失敗するテストを書く**

  | テスト名 | 表明 |
  | --- | --- |
  | 識別子の境界で照合する | `findSymbol("const userId = id", "id", "typescript")` が `[15]` |
  | 前後が識別子の文字なら一致しない | `findSymbol("ids id_ 1id", "id", "typescript")` が `[]` |
  | 同じ行の複数の一致を、左から返す | `findSymbol("a(a, a)", "a", "typescript")` が `[0, 2, 5]` |
  | 日本語の識別子と、日本語の後ろの識別子 | `findSymbol("const 名前 = 値 + x", "x", "ts")` が `[15]`、`"名前"` が `[6]` |
  | サロゲートペアの後ろの位置 | `findSymbol("\u{1F600} x", "x", "ts")` が `[3]` |
  | CSS では `-` も識別子の文字 | `findSymbol("margin-top: top", "top", "css")` が `[12]`、`"typescript"` なら `[7, 12]`。`scss`・`less`・`html` も `css` と同じ |
  | 正規表現の特殊な文字を、文字として扱う | `findSymbol("a.b(x) a+b", "a.b", "ts")` が `[0]`、`"a+b"` が `[7]` |
  | 記号だけの symbol は、前後が識別子の文字でも一致する | `findSymbol("a.b", ".", "ts")` が `[1]`、`findSymbol("i++", "++", "ts")` が `[1]` |
  | 一致は重ならない | `findSymbol("+++", "++", "ts")` が `[0]`、`findSymbol("aaa", "aa", "ts")` が `[]` |
  | `locate` は1始まりの行と occurrence を受け取る | `locate(["x", "f(a, a)"], 2, "a", 2, "ts")` が `{ position: { line: 1, character: 5 }, matches: 2 }` |
  | occurrence を省くと左端 | `locate(["f(a, a)"], 1, "a", undefined, "ts")` の `position.character` が `2`、`matches` が `2` |
  | 行が範囲外なら、行数を書いたエラー | `locate(["x"], 2, "x", 1, "ts")` が `PositionError`。文面が `2行目は無い。ファイルは1行` を含む |
  | 末尾の改行でできた空の要素を、行に数えない | `locate(["x", ""], 2, "x", 1, "ts")` の文面が `ファイルは1行` を含む。`locate([""], 1, "x", 1, "ts")` の文面が `ファイルは0行` を含む |
  | symbol が行に無ければ、行の内容を添えたエラー | `locate(["const a = 1"], 1, "b", 1, "ts")` が `PositionError`。文面が `1行目に "b" は無い` と `const a = 1` を含む |
  | occurrence が一致の件数を超えたら、件数と行の内容を添えたエラー | `locate(["a a"], 1, "a", 3, "ts")` の文面が `"a" は2件` と `a a` を含む |
  | エラーに添える行の内容と symbol を、1行にして切る | 1000文字の行で、文面の長さが500未満。symbol の改行が、文面の行を増やさない |

- [ ] **Step 2: テストが失敗することを確かめる**

  Run: `pnpm vitest run plugins/cogni-code/src/__test__/position.test.ts`
  Expected: FAIL(`findSymbol` が無い)

- [ ] **Step 3: `findSymbol`・`locate`・`PositionError` を `position.ts` に実装する**

  `indexOf` で左から探す。一致の前の境界は、`symbol` の先頭の符号位置が識別子の文字のときだけ確かめる。後ろの境界は、`symbol` の末尾の符号位置が識別子の文字のときだけ確かめる。識別子の文字は `/[\p{L}\p{N}_]/u` で、言語 ID が `css`・`scss`・`less`・`html` のときは `-` も数える。一致を採ったら、その終わりから探し直す。採らなかったら、1符号位置進めて探し直す。エラーの文面に載せる `symbol` は JSON の形にし、行の内容は200文字で切る。

- [ ] **Step 4: テストが通ることを確かめる**

  Run: `pnpm vitest run plugins/cogni-code/src/__test__/position.test.ts`
  Expected: PASS

- [ ] **Step 5: 設計書を直し、ビルドして、コミットする**

  `feat(cogni-code): 行と識別子から LSP の位置を求める`

### Task 2: 偽の言語サーバーの8つの操作と、リクエストの前の読み込み待ち

**Files:**
- Modify: `plugins/cogni-code/src/testing/fake-language-server.mjs`
- Modify: `plugins/cogni-code/src/diagnostics.ts`
- Test: `plugins/cogni-code/src/__test__/diagnostics.test.ts`
- Test: `plugins/cogni-code/src/__test__/language-server.test.ts`

**Interfaces:**
- Consumes: `Diagnostics.chooseMethod(server)`、`OpenDocument.sync.opened`、`LanguageServer.published(file)`・`waitForPublish(ms)`、`PushBudget`
- Produces:
  ```ts
  /**
   * リクエストの前に、言語サーバーの読み込みを待つ。withDocument の fn の中から呼ぶ。
   * ready が false なら、読み込みが終わっていないかもしれない
   */
  async prime(doc: OpenDocument, budget: PushBudget): Promise<{ method: DiagnosticMethod; ready: boolean }>
  ```

`prime` の規則は次のとおり。

- 方法は `chooseMethod` で選ぶ。起動の直後の最初の呼び出しで登録を待つ動きは、`chooseMethod` が持っている。
- 順1と順2は、`collect` と同じ要求を送り、応答を捨てる。要求の失敗は握って、`ready: false` を返す。言語サーバーの終了(`ServerExitedError`)は握らずに投げる。
- 順3は、`doc.sync.opened` が真のときだけ待つ。`doc.server.published(doc.file)` が現れるまで、`waitForPublish` で待つ。待つ上限は `pushWaitMs` と `budget.remainingMs` の小さい方で、待った時間を `budget` から引く。現れなければ `ready: false` を返す。文書を開き直さず、`version` も確かめない。待つ前と後に、言語サーバーの終了を確かめる。
- 順3で `doc.sync.opened` が偽のときは、待たずに `ready: true` を返す。

- [ ] **Step 1: 偽の言語サーバーに、上の表の引数と既定の応答を加え、テストを書く**

  偽の言語サーバーはテストの土台なので、このテストは書いた時点で通る。

  | テスト名 | 表明 |
  | --- | --- |
  | 偽の言語サーバーは `--lsp=hover` で、hover に対応すると示し、位置の語を返す | `capabilities.hoverProvider` が真で、`definitionProvider` が無い。`textDocument/hover` の `contents.value` が `type of foo` で始まる |
  | 偽の言語サーバーは `--hover-loading=1` で、最初の hover にだけ `(loading...)` を付ける | 1回目が `(loading...)` で始まり、2回目は含まない |
  | 偽の言語サーバーは `--replies` で、応答を順に差し替え、最後の応答を繰り返す | `{ "textDocument/hover": [{ "result": null }, { "error": { "code": -32603, "message": "boom" } }] }` で、1回目が `null`、2回目と3回目が `boom` のエラー |
  | 偽の言語サーバーは、定義・参照・シンボル・呼び出しの階層の既定の応答を返す | `def foo` と `foo()` の文書で、定義が `def foo` の行の `foo` の範囲、参照が2件、`documentSymbol` が1件、`incomingCalls` の `from.name` が `caller_of_foo` |

- [ ] **Step 2: `prime` の失敗するテストを書く**

  テストごとに、`Timings` を差し替えた `Diagnostics` を作る。順3のテストは、`registrationMs` を20にする。既定の値では、登録を待つ間に通知が届き、待ちの有無を見分けられない。

  | テスト名 | 表明 |
  | --- | --- |
  | prime は、順1で診断を要求し、結果を捨てる | `--diag=static`。記録に `textDocument/diagnostic` が1件。戻り値が `{ method: "pull", ready: true }` |
  | prime は、順2で診断を要求する | `--diag=tsserver`。記録に `workspace/executeCommand` が3件。`ready` が真 |
  | prime は、順1の診断の要求が失敗しても、例外を投げない | `--diag=static` と、`textDocument/diagnostic` をエラーにする `--replies`。戻り値が `{ method: "pull", ready: false }` |
  | prime は、順3で文書を初めて開いた呼び出しでは、最初の通知を待つ | `--diag=push --diag-delay=300`、`pushWaitMs` は2000。250ミリ秒以上かかり、`ready` が真 |
  | prime は、順3で通知が届かなければ、開き直さずに ready を偽にする | `--diag=push --diag-delay=5000`、`pushWaitMs` は150。130ミリ秒以上、400ミリ秒未満で、`ready` が偽。記録に `textDocument/didClose` が無い。`budget.remainingMs` が、130以上減っている |
  | prime は、順3で開いたままの文書では、待たない | 上と同じ設定で、同じ文書への2回目の呼び出しが、50ミリ秒未満で `ready: true` を返す |
  | prime は、言語サーバーが終了していたら、ServerExitedError を投げる | 順3の待ちの途中でプロセスを止める |

- [ ] **Step 3: テストが失敗することを確かめる**

  Run: `pnpm vitest run plugins/cogni-code/src/__test__/diagnostics.test.ts`
  Expected: FAIL(`prime` が無い)

- [ ] **Step 4: `Diagnostics.prime` を実装する**

- [ ] **Step 5: テストが通ることを確かめる**

  Run: `pnpm vitest run plugins/cogni-code`
  Expected: PASS

- [ ] **Step 6: ビルドして、コミットする**

  `feat(cogni-code): リクエストの前に診断を要求して、読み込みを待つ`

### Task 3: 言語サーバーの返した位置を、結果の行にする

**Files:**
- Create: `plugins/cogni-code/src/locations.ts`
- Modify: `plugins/cogni-code/src/tools.ts`(`oneLine`・`showPath`・`MAX_LINE_CHARS` を export する)
- Test: `plugins/cogni-code/src/__test__/locations.test.ts`

**Interfaces:**
- Consumes: `columnOf`、`oneLine`、`showPath`、`MAX_LINE_CHARS`、`OpenDocument`
- Produces:
  ```ts
  export type Range = { start: { line: number; character: number }; end: { line: number; character: number } }
  /** uri と、選択の範囲。full は、定義の全体の範囲(LocationLink の targetRange) */
  export type Target = { uri: string; range: Range; full?: Range }
  export class LocationsError extends Error {}
  /** 形を確かめて Range にする。違えば LocationsError */
  export function readRange(value: unknown): Range
  /** Location・Location[]・LocationLink[]・null を、Target の配列にする。形が違えば LocationsError */
  export function readTargets(value: unknown): Target[]
  /** 1回の呼び出しの中で、ファイルの行を読んで覚える */
  export class LineReader {
    constructor(doc: OpenDocument)
    /** uri のパスと行。file: でない URI は path が undefined。読めないファイルと、上限を超えたファイルは lines が undefined */
    read(uri: string): Promise<{ path: string | undefined; lines: string[] | undefined }>
  }
  /** `絶対パス:行:列` の文字列。file: でない URI は、URI を1行にしたもの */
  export function positionText(reader: LineReader, uri: string, at: { line: number; character: number }): Promise<string>
  /** positionText の1行と、4文字の字下げを付けた行の内容。行の内容が無ければ1行だけ */
  export function locationLines(reader: LineReader, target: Target): Promise<string[]>
  ```

ファイルの読み方は次のとおり。`read-file.ts` の `readRegularFile` は、シンボリックリンクを通るパスを拒むので使わない。`node_modules` の型定義は、リンクを通る。

- URI は `fileURLToPath` でパスに直す。`file:` でない URI と、直せない URI は、`path` を `undefined` にする。
- パスが `doc.file` と同じか、`realpath` が `doc.file` と同じなら、`doc.lines` を返す。ディスクは読まない。
- ほかのファイルは、`O_RDONLY | O_NONBLOCK | O_NOCTTY` で開く。リンクはたどる。`fstat` で、通常のファイルであることと、大きさが2MiB 以下であることを確かめてから、UTF-8 で読む。行は CR LF・CR・LF で分ける。
- 読んだ結果は、URI ごとに覚える。読めなかった結果も覚える。101件目からの新しいファイルは、開かずに `lines` を `undefined` にする。
- 結果に書くパスは、URI から直したパスである。`doc` と同じファイルなら、`doc.file` を書く。`showPath` を通す。

- [ ] **Step 1: 失敗するテストを書く**

  | テスト名 | 表明 |
  | --- | --- |
  | readTargets は、Location を1件の配列にする | `{ uri, range }` → `[{ uri, range }]` |
  | readTargets は、LocationLink の targetSelectionRange を range に、targetRange を full にする | |
  | readTargets は、null と空の配列を、空の配列にする | |
  | readTargets は、位置でない値に LocationsError を投げる | `"x"`、`[{ uri: 1 }]`、`[{ uri: "file:///a", range: { start: {} } }]`、`character` が文字列のもの |
  | locationLines は、絶対パス・1始まりの行・符号位置の列と、行の内容を返す | `const 名前 = "あ"` の `character: 6` が `:1:7`。2行目が `    const 名前 = "あ"` |
  | locationLines は、doc の位置を、ディスクから読み直さずに doc.lines から引く | ディスクのファイルを書き換えた後でも、`doc.lines` の内容が出る |
  | locationLines は、doc を指すリンクの URI も、doc の位置として扱う | パスに `doc.file` が出る |
  | locationLines は、ほかのファイルの行を、ディスクから読む | 2件目のファイルの行の内容が出る |
  | LineReader は、同じファイルを1度だけ読む | 1回目の後にファイルを書き換えても、2回目が同じ内容を返す |
  | locationLines は、シンボリックリンクを通るファイルの行も読む | |
  | locationLines は、範囲外の行では、位置だけを返す | `line: 999` で1行だけ |
  | locationLines は、file: でない URI を、URI だけで返す | `jdt://x/Y.class` が1行。URI の中の改行が、行を増やさない |
  | locationLines は、読めないファイル・ディレクトリ・2MiB を超えるファイルでは、位置だけを返す | |
  | LineReader は、100件を超えるファイルを読まない | 101件目の `lines` が `undefined` |
  | 行の内容は、字下げを除いて200文字で切り、行を分ける文字を空白にする | |

- [ ] **Step 2: テストが失敗することを確かめる**

  Run: `pnpm vitest run plugins/cogni-code/src/__test__/locations.test.ts`
  Expected: FAIL(モジュールが無い)

- [ ] **Step 3: `locations.ts` を実装する**

- [ ] **Step 4: テストが通ることを確かめる**

  Run: `pnpm vitest run plugins/cogni-code`
  Expected: PASS

- [ ] **Step 5: ビルドして、コミットする**

  `feat(cogni-code): 言語サーバーの返した位置を、結果の行にする`

### Task 4: `hover`・`definition`・`implementation`・`references`

**Files:**
- Create: `plugins/cogni-code/src/symbol-tools.ts`
- Modify: `plugins/cogni-code/src/tools.ts`(`serverLabel` を加え、`describeServer` がそれを使う)
- Test: `plugins/cogni-code/src/__test__/symbol-tools.test.ts`

**Interfaces:**
- Consumes: `locate`・`PositionError`、`Diagnostics.prime`、`readTargets`・`LineReader`・`locationLines`・`positionText`、`headerLines`・`infoOf`・`errorLines`・`serverLabel`・`oneLine`、`Context.withDocument`・`Context.documentInfoOf`
- Produces:
  ```ts
  export const POSITION_INPUT = {
    file: z.string(), line: z.number().int().min(1),
    symbol: z.string().min(1).max(200), occurrence: z.number().int().min(1).optional()
  }
  export type PositionArgs = { file: string; line: number; symbol: string; occurrence?: number }
  export class SymbolTools {
    constructor(context: Context, diagnostics: Diagnostics, timings: Timings)
    hover(args: PositionArgs): Promise<string>
    definition(args: PositionArgs): Promise<string>
    implementation(args: PositionArgs): Promise<string>
    references(args: PositionArgs): Promise<string>
  }
  ```
- 内部の共通の口(Task 5・6 も使う):
  ```ts
  /** ツールが使う操作。provider は capabilities のキー */
  type Operation = { tool: string; provider: string }
  type Call = {
    doc: OpenDocument
    reader: LineReader
    /** 位置を問うツールだけ。LSP の位置 */
    position?: { line: number; character: number }
    symbol?: string
  }
  /** fn の結果。retry が真なら、run が prime をやり直して、fn をもう1度だけ呼ぶ */
  type Outcome = { lines: string[]; retry?: boolean }
  private run(
    file: string,
    at: PositionArgs | undefined,
    /** すべて対応していなければ、リクエストを送らずに返す。inspect は undefined を渡して、fn の中で確かめる */
    required: Operation[] | undefined,
    fn: (call: Call, second: boolean) => Promise<Outcome>
  ): Promise<string>
  ```

`run` の順序は次のとおり。

1. `file` が絶対パスでなければ、`showPath(file)` と「絶対パスで指定する」のエラーを返す。
2. `context.withDocument(file, …)` の中で、3から8を行う。
3. `at` があれば、`locate(doc.lines, at.line, at.symbol, at.occurrence, doc.languageId)` で位置を求める。`PositionError` は、見出しと `errorLines` にして返す。言語サーバーへは、何も送らない。
4. `required` があり、そのどれにも対応していなければ、見出しと「対応していない」の行を返す。言語サーバーへは、何も送らない。
5. `prime` を呼ぶ。
6. `fn(call, false)` を呼ぶ。`retry` が真なら、`prime` をもう1度呼び、`fn(call, true)` を呼ぶ。2度目の `retry` は見ない。
7. 注記を集める。順に、(a) `at.occurrence` を省いて一致が複数あったとき `<行>行目に <symbol> が<N>件あった。左端を使った`、(b) 最後の `prime` の `ready` が偽か、2度目の `fn` も `retry` を返したとき `読み込みが終わっておらず、結果が欠けているかもしれない`、(c) `doc.server.isBusy()` が真のとき `索引の作成中で、結果が欠けているかもしれない`。
8. `headerLines(infoOf(doc))`、注記、`fn` の行の順に並べる。合計が6万文字を超える行からを捨て、打ち切りの行を足す。
9. `withDocument` が投げたエラーは、`documentInfoOf(err)` があれば見出しを、無ければ `showPath(file)` を先頭にして、`errorLines(err)` を続ける。

結果の形は次のとおり。例示であり、値は実際の内容に置き換える。

```
/abs/a.ts
言語サーバー: fake0(ユーザーの設定 "/…/cogni-code.json")
1行目に "a" が2件あった。左端を使った
hover /abs/a.ts:1:7
  | type of a
  |
  | doc line
```

```
/abs/a.ts
言語サーバー: fake0(…)
定義 1件
/abs/b.ts:3:5
    def a
```

見出しの語は、`definition` が `定義`、`implementation` が `実装`、`references` が `参照` である。空のときは、`"a" の定義は見つからない`・`"a" の実装は見つからない`・`"a" の参照は見つからない`・`"a" の情報は無い`(hover)と書く。`symbol` は JSON の形にする。

- [ ] **Step 1: 失敗するテストを書く**

  既定の言語サーバーは `--diag=static --lsp=all` とする。

  | テスト名 | 表明 |
  | --- | --- |
  | 相対パス・存在しないファイル・対応表に無い拡張子・許可されていないワークスペースは、理由を示すエラーにする | それぞれ2行目が `エラー: ` で始まる。相対パスは `絶対パスで指定する`、拡張子は対応している拡張子の一覧を含む |
  | hover は、型とドキュメントを、印を付けた行で返す | 上の例の形 |
  | hover の本文で、結果の行を偽装できない | `--replies` で本文に `\n/abs/x.ts\n言語サーバー: evil` を入れる。4行目からのすべての行が `  | ` で始まる |
  | hover は、contents が文字列・`{ value }`・その配列のどれでも読む | `--replies` の3通り |
  | hover は、リクエストの前に診断を要求する | 記録で、`textDocument/diagnostic` が `textDocument/hover` より前 |
  | hover に `(loading...)` が含まれていたら、診断の要求から1回やり直す | `--hover-loading=1`。hover が2回、`textDocument/diagnostic` が2回。結果に `(loading...)` も注記も無い |
  | やり直しても `(loading...)` が含まれていたら、欠けているかもしれない旨を添える | `--hover-loading=5`。hover は2回だけ。結果が `読み込みが終わっておらず、結果が欠けているかもしれない` を含む |
  | 診断の要求が失敗したら、欠けているかもしれない旨を添えて、結果を返す | `textDocument/diagnostic` をエラーにする。注記と、hover の本文の両方が出る |
  | 順3で最初の通知が届かなければ、欠けているかもしれない旨を添える | `--diag=push --diag-delay=5000` で `pushWaitMs` を100、`registrationMs` を20に |
  | 言語サーバーが `$/progress` で作業中なら、索引の作成中の旨を添える | `--progress` |
  | hover が空なら、情報が無い旨を返す | `--replies` で `null` |
  | hover の本文を、100行と1行500文字で切る | 150行の本文と、1000文字の行 |
  | 同じ行に複数あって occurrence を省いたら、左端を使った旨と件数を添える | |
  | symbol が行に無ければ、行の内容を添えたエラーを返し、言語サーバーへ何も送らない | 見出しは付く。記録に `textDocument/hover` も `textDocument/diagnostic` も無い |
  | definition は、Location・Location[]・LocationLink[] のどれでも、位置と行の内容を返す | `--replies` の3通り |
  | definition が空なら、見つからない旨を返す | |
  | definition は、file: でない URI を、URI だけで返す | `--replies` で `jdt://x/Y.class` |
  | definition は、50件で打ち切り、総数を書く | `--replies` で60件。`定義 50件を表示(全60件)` |
  | 対応しない操作は、何も送らずに、その旨を返す | `--lsp=hover` だけで `implementation` を呼ぶ。`言語サーバー fake0 は implementation に対応していない`。記録に `textDocument/implementation` も `textDocument/diagnostic` も無い |
  | サーバー名で、結果の行を偽装できない | サーバー名に改行を入れる。「対応していない」の行が1行のまま |
  | references は、宣言を含めて要求し、位置を返す | リクエストの `context.includeDeclaration` が真。見出しが `参照 2件` |
  | references は、200件で打ち切り、総数を書く | `--refs=250`。見出しが `参照 200件を表示(全252件)`。位置の行が200件 |
  | 言語サーバーのエラーは、見出しを付けたエラーにする | `--replies` で `boom`。`エラー: ` の行が `boom` を含む |
  | 位置でない応答は、エラーにする | `--replies` で `"x"`。`言語サーバーが、位置でない値を返した` |
  | 結果の合計が6万文字を超えたら、行の単位で止めて、打ち切った旨を末尾に書く | 絵文字200文字の行と `--refs=200`。結果の長さが6万と100の間。最後の行が `…(出力の上限を超えたので打ち切り)` |

- [ ] **Step 2: テストが失敗することを確かめる**

  Run: `pnpm vitest run plugins/cogni-code/src/__test__/symbol-tools.test.ts`
  Expected: FAIL(モジュールが無い)

- [ ] **Step 3: `serverLabel`、`SymbolTools` の4つのメソッド、共通の `run` を実装する**

  `(loading...)` の判定は、本文がその文字列を含むかで行う。

- [ ] **Step 4: テストが通ることを確かめる**

  Run: `pnpm vitest run plugins/cogni-code`
  Expected: PASS

- [ ] **Step 5: ビルドして、コミットする**

  `feat(cogni-code): hover・definition・implementation・references を実装する`

### Task 5: `symbols`・`workspace_symbols`・`call_hierarchy`

**Files:**
- Modify: `plugins/cogni-code/src/symbol-tools.ts`
- Test: `plugins/cogni-code/src/__test__/symbol-tools.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const FILE_INPUT = { file: z.string() }
  export const WORKSPACE_SYMBOLS_INPUT = { file: z.string(), query: z.string().min(1).max(200) }
  symbols(args: { file: string }): Promise<string>
  workspaceSymbols(args: { file: string; query: string }): Promise<string>
  callHierarchy(args: PositionArgs): Promise<string>
  ```

3つとも `run` を通す。`symbols` と `workspace_symbols` は、`at` に `undefined` を渡す。`workspace_symbols` も、`file` を開いて `prime` を呼ぶ。設計書は、8つのどの呼び出しでも診断を先に要求すると定めている。

結果の形は次のとおり。見出しの後ろに続く部分だけを示す。例示であり、値は実際の内容に置き換える。

```
シンボル 3件
/abs/a.ts:1:5 function outer
  /abs/a.ts:2:7 function inner
/abs/a.ts:4:5 function other
```

```
"oo" に一致するシンボル 2件
/abs/a.ts:1:5 function foo
/abs/b.ts:3:5 function foo2(Bar)
```

```
呼び出し元 1件
/abs/a.ts:1:1 function caller_of_a
    呼び出しの位置
    /abs/a.ts:3:1
        a()
呼び出し先 1件
/abs/a.ts:1:1 function callee_of_a
    呼び出しの位置
    /abs/a.ts:3:1
        a()
```

- シンボルの行は、`<位置> <種類> <名前>` である。名前は `oneLine` で200文字までにする。`containerName` があれば、名前の後に `(<containerName>)` を添える。
- 位置は、`DocumentSymbol` と `CallHierarchyItem` では `selectionRange.start`、`SymbolInformation` と `WorkspaceSymbol` では `location.range.start` である。`location` に `range` が無ければ、パスだけを書く。
- 種類は、LSP の `SymbolKind` の1〜26 を、仕様の名前の小文字(`file`・`module`・`namespace`・`package`・`class`・`method`・`property`・`field`・`constructor`・`enum`・`interface`・`function`・`variable`・`constant`・`string`・`number`・`boolean`・`array`・`object`・`key`・`null`・`enum member`・`struct`・`event`・`operator`・`type parameter`)で書く。ほかは `kind <数>` と書く。
- `symbols` の階層は、1階層につき2文字の字下げで表す。500件は、階層をたどる順(親、その子、次の親)で数える。
- `call_hierarchy` の呼び出し元の「呼び出しの位置」は、`from.uri` の文書の中の `fromRanges` である。呼び出し先の「呼び出しの位置」は、`prepareCallHierarchy` が返した item の `uri` の文書の中の `fromRanges` である。LSP の仕様で、`fromRanges` は、どちらも呼び出す方の文書の中の範囲である。1件の呼び出しにつき5件まで書く。
- `prepareCallHierarchy` が複数の項目を返したら、先頭を使い、`呼び出しの階層の項目が<N>件あった。先頭を使った` を、結果の先頭に書く。空か `null` なら、`"a" の呼び出しの階層は取れない` と書き、残りを送らない。
- `incomingCalls` と `outgoingCalls` は、並列に送る。一方が失敗したら、その部分を `呼び出し元: エラー: <文面>` の1行にし、もう一方を返す。言語サーバーの終了(`ServerExitedError`)だけは、呼び出しの全体をエラーにする。
- 対応の確認に使う capabilities は、`symbols` が `documentSymbolProvider`、`workspace_symbols` が `workspaceSymbolProvider`、`call_hierarchy` が `callHierarchyProvider` である。

- [ ] **Step 1: 失敗するテストを書く**

  | テスト名 | 表明 |
  | --- | --- |
  | symbols は、階層を字下げで表し、位置・種類・名前を返す | 上の例の形 |
  | symbols は、SymbolInformation の配列も受け付ける | `--replies`。階層の無い一覧になる。`containerName` が括弧で付く |
  | symbols は、種類の番号を名前に直し、知らない番号は `kind N` と書く | `--replies` で `kind: 5` と `kind: 99`。`class` と `kind 99` |
  | symbols は、500件で打ち切り、総数を書く | `--replies` で600件 |
  | シンボル名で、結果の行を偽装できない | `--replies` で名前に改行。行が増えない |
  | symbols も、リクエストの前に診断を要求する | |
  | symbols の応答が配列でなければ、エラーにする | `言語サーバーが、シンボルでない値を返した` |
  | workspace_symbols は、検索語に一致するシンボルの位置を返す | 見出しが `"oo" に一致するシンボル 1件` |
  | workspace_symbols は、100件で打ち切り、総数を書く | `--replies` で150件 |
  | workspace_symbols は、location に range の無いシンボルを、パスだけで返す | `--replies` で `location: { uri }` |
  | workspace_symbols は、空の検索語をスキーマで拒否する | `z.object(WORKSPACE_SYMBOLS_INPUT).safeParse({ file, query: "" }).success` が偽 |
  | workspace_symbols が空なら、見つからない旨を返す | `"zz" に一致するシンボルは見つからない` |
  | call_hierarchy は、呼び出し元と呼び出し先の両方を、1回で返す | 上の例の形。記録に `prepareCallHierarchy`・`incomingCalls`・`outgoingCalls` が各1件 |
  | call_hierarchy は、呼び出し先の呼び出しの位置を、要求した文書の中の位置として書く | `--replies` で、`to.uri` を別のファイルにする。呼び出しの位置のパスが、要求した文書 |
  | call_hierarchy は、prepare が空なら、その旨を返し、残りを送らない | `--replies` で `[]` と `null` |
  | call_hierarchy は、一方が失敗しても、もう一方を返す | `--replies` で `incomingCalls` をエラーに。`呼び出し元: エラー: ` の行が `boom` を含み、呼び出し先の結果も出る |
  | call_hierarchy は、prepare が複数の項目を返したら、先頭を使い、件数を添える | |
  | call_hierarchy は、呼び出し元を100件、呼び出しの位置を5件で打ち切る | `--replies` で120件と、`fromRanges` が8件の1件 |
  | 対応しない操作は、その旨を返す | 3つのツールとも |

- [ ] **Step 2: テストが失敗することを確かめる**

  Run: `pnpm vitest run plugins/cogni-code/src/__test__/symbol-tools.test.ts`
  Expected: FAIL

- [ ] **Step 3: 3つのメソッドを実装する**

- [ ] **Step 4: テストが通ることを確かめる**

  Run: `pnpm vitest run plugins/cogni-code`
  Expected: PASS

- [ ] **Step 5: ビルドして、コミットする**

  `feat(cogni-code): symbols・workspace_symbols・call_hierarchy を実装する`

### Task 6: `inspect`

**Files:**
- Modify: `plugins/cogni-code/src/symbol-tools.ts`
- Test: `plugins/cogni-code/src/__test__/symbol-tools.test.ts`

**Interfaces:**
- Produces: `inspect(args: PositionArgs): Promise<string>`

結果の形は次のとおり。例示であり、値は実際の内容に置き換える。

```
/abs/a.ts
言語サーバー: fake0(…)
型とドキュメント
  | type of a
定義 1件
/abs/a.ts:1:5
    def a
    body line 1
    body line 2
参照 3件
/abs/a.ts:1:5
    def a
/abs/a.ts:5:1
    a()
実装: 言語サーバー fake0 は implementation に対応していない
```

- `inspect` は、`run` の `required` に `undefined` を渡す。4つの操作の対応は、`fn` の中で1つずつ確かめる。対応しない操作は、リクエストを送らずに、その部分を `<見出し>: 言語サーバー <サーバー名> は <ツール名> に対応していない` の1行にする。
- 対応する操作のリクエストを、`Promise.allSettled` で並列に送る。失敗した部分は、`<見出し>: エラー: <文面>` の1行にする。文面は `oneLine` で500文字までにする。言語サーバーの終了(`ServerExitedError`)だけは、呼び出しの全体をエラーにする。
- hover の本文が `(loading...)` を含むときは、`retry: true` を返す。2度目は、4つとも取り直す。
- 定義の本文は、先頭の1件にだけ添える。範囲は、`full` があれば `full.start.line` から `full.end.line` まで、無ければ `range.start.line` からである。どちらも40行までで、`full` の範囲が40行を超えたら、打ち切りの行を足す。`full` が無いときは、打ち切りの行を足さない。本文の各行は、字下げを保ったまま、`oneLine` で200文字までにし、4文字の字下げを付ける。2件目からの定義は、位置と行の内容を返す。
- 参照は、見出しに総数を書き、先頭の20件の位置と行の内容を返す。
- 空の結果の書き方は、Task 4 と同じである。型とドキュメントが空なら、`型とドキュメント: 情報は無い` と書く。

- [ ] **Step 1: 失敗するテストを書く**

  | テスト名 | 表明 |
  | --- | --- |
  | inspect は、型とドキュメント・定義・参照・実装を、1回で返す | 4つの見出しが、この順に出る |
  | inspect は、4つのリクエストを並列に送る | 4つの method に `--slow=<method>:300`。全体が900ミリ秒未満 |
  | inspect は、やり直しが無ければ、診断の要求を1回だけ、4つのリクエストより前に送る | |
  | 定義の本文は、LocationLink の targetRange の範囲を返す | `--replies`。範囲の行がすべて出る |
  | 定義の本文は、範囲が無ければ、定義の行から40行までを返す | 60行のファイルで、本文が40行。打ち切りの行は無い |
  | 定義の本文は、範囲が40行を超えたら打ち切り、全体の行数を書く | 60行の範囲で、`    …(40行で打ち切り。全60行)` |
  | 定義が複数あれば、本文は先頭の1件だけに添える | 2件目は、位置と1行だけ |
  | ほかのファイルの定義の本文も返す | `--replies` で、別のファイルの `targetRange` |
  | 参照は、件数と先頭の20件を返す | `--refs=30`。見出しが `参照 32件(先頭の20件)`。位置の行が20件 |
  | 一部が失敗したら、その部分に理由を書き、残りを返す | `--replies` で参照をエラーに。`参照: エラー: ` の行が `boom` を含み、ほかの3つの結果が出る |
  | 対応しない操作は、その部分に書き、残りを返す | `--lsp=hover --lsp=definition`。参照と実装の行が「対応していない」。記録に、その2つのリクエストが無い |
  | 全部が失敗しても、見出しと、各部分の理由を返す | 4つともエラーに |
  | どれにも対応していなくても、見出しと、各部分の行を返す | `--lsp` を付けない |
  | hover に `(loading...)` が含まれていたら、診断の要求から1回やり直し、4つとも取り直す | `--hover-loading=1`。4つの method が各2回、`textDocument/diagnostic` が2回 |
  | 定義の本文で、結果の行を偽装できない | 本文の各行が、4文字の字下げで始まる |

- [ ] **Step 2: テストが失敗することを確かめる**

  Run: `pnpm vitest run plugins/cogni-code/src/__test__/symbol-tools.test.ts`
  Expected: FAIL

- [ ] **Step 3: `inspect` を実装する**

- [ ] **Step 4: テストが通ることを確かめる**

  Run: `pnpm vitest run plugins/cogni-code`
  Expected: PASS

- [ ] **Step 5: ビルドして、コミットする**

  `feat(cogni-code): inspect を実装する`

### Task 7: ツールの登録と、使いどころの説明

**Files:**
- Create: `plugins/cogni-code/src/register.ts`
- Modify: `plugins/cogni-code/src/server.ts`
- Modify: `plugins/cogni-code/src/tools.ts`(`INSTRUCTIONS`)
- Modify: `plugins/cogni-code/src/symbol-tools.ts`(`DESCRIPTIONS`)
- Test: `plugins/cogni-code/src/__test__/register.test.ts`、`plugins/cogni-code/src/__test__/tools.test.ts`

**Interfaces:**
- Consumes: `SymbolTools` の8つのメソッド、`POSITION_INPUT`・`FILE_INPUT`・`WORKSPACE_SYMBOLS_INPUT`、`runDiagnostics`・`DIAGNOSTICS_INPUT`・`DIAGNOSTICS_DESCRIPTION`
- Produces:
  ```ts
  // symbol-tools.ts
  export const DESCRIPTIONS: Record<
    "inspect" | "hover" | "definition" | "implementation" | "references" | "symbols" | "workspace_symbols" | "call_hierarchy",
    string
  >
  // register.ts
  /** 9つのツールを server に登録する */
  export function registerTools(server: McpServer, context: Context, timings: Timings): void
  ```

- [ ] **Step 1: 失敗するテストを書く**

  ビルドした配布物は起動しない。`registerTools` を、SDK の `McpServer` と、メモリの中のトランスポートでつないだ `Client` で確かめる。

  | テスト名 | 表明 |
  | --- | --- |
  | registerTools は、9つのツールを、読み取り専用として登録する | `client.listTools()` の名前が、設計書の表の9つと一致する。どれも `annotations.readOnlyHint` が真で、説明文が空でない |
  | 登録したツールを、クライアントから呼べる | `hover` と `symbols` を `client.callTool` で呼び、結果のテキストが見出しで始まる |
  | 位置の入力を、スキーマで確かめる | `line: 0`、`symbol: ""`、201文字の `symbol`、`occurrence: 0` で、`callTool` がエラーになる |
  | instructions は、9つのツールの使いどころを書く | `INSTRUCTIONS` が、9つのツール名をすべて含む。`inspect` を最初に使う旨と、位置を行と識別子で指定する旨を含む |

  今ある「`INSTRUCTIONS` は8行以内」のテストは、上限を14行に変える。

- [ ] **Step 2: テストが失敗することを確かめる**

  Run: `pnpm vitest run plugins/cogni-code`
  Expected: FAIL(`register.ts` が無い)

- [ ] **Step 3: `register.ts`・`DESCRIPTIONS`・`INSTRUCTIONS` を書き、`server.ts` から `registerTools` を呼ぶ**

  ツール名は、設計書の表のとおり(`workspace_symbols`・`call_hierarchy` は下線)。`INSTRUCTIONS` は14行までとし、次を書く。シンボルを調べるときは `inspect` を最初に使う。位置は `file`・`line`・`symbol` で指定し、列は指定しない。同じ行に同じ識別子が複数あるときは `occurrence` を使う。ほかの7つのツールは、`inspect` の結果の一部だけが要るときと、`inspect` が返さないもの(ファイルやワークスペースのシンボルの一覧、呼び出しの階層)が要るときに使う。

- [ ] **Step 4: ビルドして、テストが通ることを確かめる**

  Run: `pnpm --filter "./plugins/cogni-code" build` の後に `pnpm run lint`・`pnpm run typecheck`・`pnpm run test`
  Expected: PASS

- [ ] **Step 5: コミットする**

  `feat(cogni-code): シンボルを調べる8つのツールを登録する`

## 実装の後に行うこと

- 実物の言語サーバー(`tsc --lsp --stdio`、`vtsls`、`pyright-langserver`)で、ビルドした MCP サーバーの8つのツールを呼び、結果を PR に書く。
- 設計書の受け入れ試験3〜6を、tmux の中の対話の Claude Code で行い、結果を PR に書く。
- 実装で設計書から変えた規則があれば、設計書と、この計画の「設計書から変える規則」に書く。
- `plugins/cogni-code/docs/decisions.md` に、決定・却下案・実測の結果を書く。
- PR を作り、レビューのループを回す。レビューの後に入れた修正は、レビューを通してから、マージの確認を取る。
- README(#105)に書く事項を、Issue #105 に引き継ぐ。
