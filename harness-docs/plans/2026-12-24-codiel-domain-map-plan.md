# codielのドメインマップの移動 実装計画

> **エージェントへ:** この計画は superpowers:executing-plans か superpowers:subagent-driven-development でタスクごとに実装する。進み具合は `- [ ]` で記録する。

**目的:** codielがドメインマップを `.codiel/config.json` の `domains` から読み、metatronが無くても動くようにする(#832)。

**構成:** `src/hooks/lib.ts` の文書の探索とMarkdownの解釈を削除し、`config.json` の読み取りとgitのルートの `ARCHITECTURE.md` の確認に置き換える。`doc-paths` と `check-intent-env` は同じ関数を使い続ける。スキルは、案内と初期化の項目だけを変える。

**技術:** TypeScript 6.0、`bun:test`、Bun.build、Biome

**設計書:** `harness-docs/design/2026-12-24-metatron-retirement-design.md` の「codielの変更」と「進め方」の1行目

## 全タスク共通の制約

- `domains` の値の形は、今の `metatron:domains` のJSONと同じにする。
- `domains` の誤りで、`config`・`gitignore` など、マップを使わないコマンドを止めない。
- `doc-paths` の出力の項目は `architecture`・`domains`・`unreadable`・`warnings` のまま変えない。
- `unreadable` は `domains_missing`・`invalid_shape`・`read_error` の3つにする。
- `plugins/codiel/` にmetatronの名前を残してよいのは、旧ブロックの移行の案内と `docs/DESIGN.md` の経緯だけである。
- 新しい依存と、runを途中で止める仕組みを追加しない。
- 指示書(`skills/`・`references/`・`commands/`・`harness-docs/`)は、prompt-smithの規律で書く。
- `scripts/` は `bun run build` で作り直し、ソースと同じコミットに入れる。

## 確かめる入力

| 入力 | 期待する動作 | タスク |
| --- | --- | --- |
| `ticket` など別のキーが誤っている `config.json` | マップは読める。逆に `domains` が誤っていても `config` は成功する | 1 |
| gitのルートの下の `app/.codiel` から実行する | マップは `app/.codiel/config.json`、ARCHITECTURE.mdはgitのルートから読む | 1 |
| `ARCHITECTURE.md` が外を指すリンク・切れたリンク・フォルダ | パスを返さず、警告を1件返す | 1 |
| 1.5.4までのrunのstateに残る `knowledgeTarget` | 読み飛ばし、runを続けられる | 2 |
| 担当範囲を持つrunの途中で更新した | 止まり、旧ブロックの中身を `config.json` に書く内容として示す | 3・5 |

## タスク1: マップを `config.json` から読む

**ファイル:**

- 変更: `src/hooks/lib.ts`、`src/codiel-state.ts`(`readConfigObject` と `doc-paths`)、`src/check-intent-env.ts`
- 変更: `src/hooks/__test__/lib.test.ts`、`src/__test__/backlog.test.ts`、`src/__test__/check-intent-env.{contract,docs,domains}.test.ts`、`src/__test__/codiel-state.v1-config-domain.test.ts`、`src/__test__/helpers/check-intent-env-fixtures.ts`
- 削除: `src/__test__/check-intent-env.{rules,twoway-config,twoway-crlf}.test.ts`
- 変更: `package.json`(`devDependencies`)、`bun.lock`、`.github/workflows/codiel.yml`

(`src/` と `package.json` は `plugins/codiel/` からの相対パスである)

**後のタスクが使う型(`src/hooks/lib.ts`):**

```ts
export type DomainsUnreadableReason =
  | "domains_missing" // config.jsonかdomainsキーが無い
  | "invalid_shape" // 値の形が違う
  | "read_error" // config.jsonを読めないか、JSONのオブジェクトでない
export interface DomainsRead {
  domains: Record<string, string[]> | null
  unreadable: DomainsUnreadableReason | null
}
export interface DocPaths {
  docRoot: string
  architecture: string | null
  warnings: string[]
}
export function readConfigObject(codielRoot: string): Record<string, unknown>
export function readDomainsResult(startDir: string): DomainsRead
export function resolveDocPaths(startDir: string): DocPaths
```

- [ ] **1. 失敗するテストを書く。** `check-intent-env.domains.test.ts` を次の表のテストに書き換える。どれも `readDomainsResult` と `runScript` の両方で確かめる。

| テスト名 | `config.json` | 期待値 |
| --- | --- | --- |
| domainsを読む | `{"domains":{"impl":["src/**"],"docs":["docs/**","README.md"]}}` | 値がそのまま返り、`unreadable` はnull、`domainCount` は2 |
| 無いとき | ファイル無し、`{}` | `domains_missing` |
| 形が違うとき | `domains` が `null`・`{}`・`[]`・`["src/**"]`・`{"x":[]}`・`{"x":[1]}`・`{"x":"src/**"}` | `invalid_shape` |
| 読めないとき | `{ "domains":`、`[]` | `read_error` |
| 別のキーが誤っているとき | `{"ticket":"jira","domains":{"impl":["src/**"]}}` | マップが読める |
| サブフォルダから実行する | `app/.codiel/config.json` にマップ、gitのルートにARCHITECTURE.md。`app/src` から実行 | マップが読め、`architecture` はgitのルートのパス |
| 旧ブロックは読まない | 無し。ARCHITECTURE.mdに `metatron:domains` のブロック | `domains_missing` |

- [ ] **2. ARCHITECTURE.mdのパスのテストを書く。** `check-intent-env.docs.test.ts` の「ケース 12」から「ケース 16e」までを削除し、次を加える。`out` は `runScript(dir)` の戻り値である。

```ts
test("ARCHITECTURE.md が使えないファイルなら null と警告を返す", () => {
  // 外の既存ファイル・外のまだ無いパス・循環・中のまだ無いパス・フォルダ の5通り
  expect(out.projectDocs.architecture, label).toBe(null)
  expect(out.configWarnings, label).toHaveLength(1)
})
test("中を指すリンクの ARCHITECTURE.md は、ルートのパスを返す", () => {
  expect(out.projectDocs.architecture).toBe(path.join(dir, "ARCHITECTURE.md"))
  expect(out.configWarnings).toEqual([])
})
test("projectDocs の項目", () => {
  expect(Object.keys(out.projectDocs).sort()).toEqual([
    "architecture", "domainCount", "domainsReadable"
  ])
})
```

`contract.test.ts` では、`metatron.config.json` を使う3件を削除し、gitのルート・リンク越し・gitなし・入れ子のリポジトリの4件を残す。「ケース 20」と「ケース 24」の `domainsReadable` は、`config.json` にマップを置いて確かめる。`backlog.test.ts` の `doc-paths` のテストには、`architecture` がnullで `unreadable` が `domains_missing` になる確認を加える。`v1-config-domain.test.ts` には、`domains` の値が誤っていても `config` と `gitignore` が成功する確認を加える。

- [ ] **3. テストが失敗することを確かめる。** `bun test plugins/codiel/src/__test__/check-intent-env.domains.test.ts plugins/codiel/src/__test__/check-intent-env.docs.test.ts` を実行し、新しいテストが失敗する。
- [ ] **4. `lib.ts` を実装する。**
  - `readConfigObject` を `codiel-state.ts` から移し、`codiel-state.ts` はimportして使う。
  - `readDomainsResult` は `readConfigObject(findProjectRoot(startDir))` の `domains` を `validateDomainsValue` で検証する。
  - `resolveDocPaths` の `docRoot` は `findRepoRoot(startDir)` の値にする。`docRoot` 直下の `ARCHITECTURE.md` を `lstat` できなければ、警告なしでnullを返す。`realpath` の先が `docRoot` の実体の中の通常のファイルでなければ、次の警告を1件付けてnullを返す。
    `ARCHITECTURE.md の実体が、リポジトリの外にあるか通常のファイルでないため、読みません。`
  - `findDocRoot`・`readDomains`・`metatron.config.json` の解釈・Markdownのブロックの解釈と、それだけが使う関数と定数を削除する。
- [ ] **5. 呼び出し側を直す。** `check-intent-env.ts` は `metatronConfig` の出力を削除し、`configWarnings` に `resolveDocPaths` の警告を入れる。`doc-paths` の `warnings` も同じにする。
- [ ] **6. 残りのテストを直す。** `lib.test.ts` は `findProjectRoot`・`findMainRoot`・`gitToplevel`・`subForPath` のテストを残し、消した関数と2者の一致のテストを削除する。ヘルパーから `expectTwoWayMatch`・`DUPLICATE_DOMAINS_ARCHITECTURE`・`UNCLOSED_DOMAINS_ARCHITECTURE`・metatronのimportを削除する。
- [ ] **7. metatronへの依存を外す。** `package.json` の `devDependencies` と `codiel.yml` の `plugins/metatron/src/**` の行を削除し、`bun install` で `bun.lock` を更新する。
- [ ] **8. 検査する。** `bun run --filter "./plugins/codiel" build`、`bun run typecheck`、`bun run lint`、`bun test plugins/codiel` がすべて通る。`grep -rn metatron plugins/codiel/src` の結果は、「旧ブロックは読まない」のテストだけになる。
- [ ] **9. コミットする。** `feat(codiel): ドメインマップを設定ファイルから読む`

## タスク2: `knowledgeTarget` を廃止する

**ファイル:**

- 変更: `src/codiel-state.ts`(型・`newState`・サブのstate・`readSubState`・`init`)
- 変更: `src/__test__/codiel-state.init.test.ts`、`src/__test__/codiel-state-cli.test.ts`、`src/__test__/helpers/codiel-state-fixtures.ts`、`src/hooks/__test__/stop-guard.test.ts`、`src/hooks/__test__/helpers/{run-setup,guard-write-fixtures}.ts`
- 変更: `skills/orchestrating-runs/SKILL.md`(§0の手順3の引数の列と表の行)、`skills/capturing-intent/SKILL.md`(28行目・117行目)、`references/intent-format.md`(244行目・292行目)

- [ ] **1. 失敗するテストを書く。** `codiel-state.init.test.ts` の `--knowledge-target` を必須とするテストを、次に置き換える。

```ts
test("state は knowledgeTarget を持たず、1.5.4 までの state に残る値は読み飛ばす", () => {
  // init した state.json に knowledgeTarget が無い
  expect("knowledgeTarget" in saved).toBe(false)
  // state.json に "knowledgeTarget": "metatron" を書き足しても get と start-phase が成功する
  expect(run(root, ["get", "--slug", "demo"]).code).toBe(0)
  expect(run(root, ["start-phase", "intent", "--slug", "demo"]).code).toBe(0)
})
```

- [ ] **2. 失敗を確かめ、実装する。** `init` から引数を外し、`RunState` から項目を外す。テストとヘルパーの `--knowledge-target` も外す。
- [ ] **3. スキルと書式を直す。** `intent-format.md` の244行目は削除し、292行目は次の文にする。

```markdown
- リポジトリのルートに `ARCHITECTURE.md` があるときは、`architecture.md` に実行時の構成(ゾーン・ノード・通信経路・外部システム)だけを書き、コードの層やディレクトリ構成は書かない。
```

`docs/format-change-checklist.md` の「設計資料の書式」の2項目を確かめ、`design-docs.md` に合わない記述があれば直す。

- [ ] **4. 検査する。** タスク1の手順8と同じ検査が通り、`grep -rniE "knowledge-?target" plugins/codiel --include=*.ts --include=*.mjs --include=*.md` の結果が、新しいテストと `docs/DESIGN.md` だけになる。
- [ ] **5. コミットする。** `refactor(codiel): knowledgeTargetを廃止する`

## タスク3: 案内と初期化の手順を直す

**ファイル:** `skills/orchestrating-runs/SKILL.md`、`skills/orchestrating-runs/references/sub-contract.md`、`skills/initializing-harness/SKILL.md`、`skills/reviewing-diffs/references/doc.md`、`references/intent-common.md`、`commands/init.md`

- [ ] **1. `orchestrating-runs` §0の手順6の表を直す。**

| 行 | 変更後の内容 |
| --- | --- |
| 2 | 今の文に加える。ARCHITECTURE.mdに `metatron:domains` のブロックがあれば、その中身を `config.json` の `domains` に書くJSONとして示す。利用者に書いてもらってから再開する |
| 5 | 条件は `domains_missing`。確認の文に、`/codiel:init` でマップを作れることを加える |
| 6 | 条件は `invalid_shape`・`read_error`。(a) を選び、runがあるときは、直す内容を示して利用者に書いてもらう |

- [ ] **2. `sub-contract.md` の105行目を直す。** `architecture` がnullのときは「なし」とする、と加える。
- [ ] **3. `initializing-harness` を直す。**
  - 手順0の表に、記号Mの行を加える。確認対象は `config.json` の `domains`、条件は `codiel-state doc-paths` の `unreadable` がnullであること。「5点」は「6点」に直す。
  - 手順2に「(c) ドメインマップ」を加える。内容は設計書の「ドメインマップを設定ファイルで持つ」の `/codiel:init` の4項目とする。`config.json` を読めないときは、修復が済んでから行う。
  - 欠落に数えないものに、(c) を断られた場合、コードがまだ無い場合、runがactive・awaiting_humanのため書かなかった場合を加える。
  - 手順5に、`doc-paths` の `domains` が書いた値と一致することの確認を加える。手順6の報告に、マップの結果と、消してよい旧ブロックを加える。
  - 54行目は「ARCHITECTURE.mdは確認対象に含めず、作成と更新を行わない」に直す。
- [ ] **4. 残りを直す。** `doc.md` の7行目は、ARCHITECTURE.mdの記述と実装の乖離を確かめる文にする。`intent-common.md` の「metatron 未導入」の行と、`commands/init.md` の「metatron が行う」を削除し、`init.md` の説明にマップを加える。
- [ ] **5. コミットする。** `feat(codiel): /codiel:initでドメインマップを作る`

## タスク4: 文書とバージョン

**ファイル:** `plugins/codiel/README.md`、`plugins/codiel/docs/DESIGN.md`、ルートの `README.md`・`ARCHITECTURE.md`、`harness-docs/design/2026-08-16-file-contract-freeze.md`、`plugins/codiel/.claude-plugin/plugin.json`・`package.json`、`plugins/metatron/src/__test__/section-reference-inventory.test.ts`、`plugins/metatron/src/fixtures/section-reference-inventory.json`、`.github/workflows/metatron.yml`

- [ ] **1. READMEを直す。** `config.json` の表に `domains` を加え、55〜64行目を、マップと `ARCHITECTURE.md` の使い方に書き直す。「以前の版からの移行」に、設計書の「利用者への影響」にあるcodielのREADMEの3項目を加える。
- [ ] **2. `DESIGN.md` を直す。** 今の仕様として書かれた箇所(stateの例、`knowledgeTarget` の段落、`/codiel:init` の対象、設定の変更で既定パスが変わるという文)を今の動きに直す。§18の「既知の限界」の前に「ドメインマップを設定ファイルで持つ(#832)」を加え、理由と、消した `outside_root` などの理由の扱いを書く。過去の経緯の記述は変えない。
- [ ] **3. ファイル契約の文書の冒頭に注記を加える。** ドメインマップの書式・`metatron.config.json`・2者の一致の規定が、廃止の設計書によって無効になったことを書く。
- [ ] **4. metatronの照合テストとその固定データを削除する。** `metatron.yml` のコメントのうち、このテストを説明する行も削除する。
- [ ] **5. ルートの `ARCHITECTURE.md` を直す。** metatron:updating-architecture を起動し、次の2項目を削除する。
  - 「依存と import」の、2者比較テストのために `__test__/` のimportを許す項目
  - 「書式の契約」の、`config-schema.md` を変えたら2者比較テストを通す項目

  `metatron:checks` の `exceptFrom` は、metatronのテストが使わないことを `metatron check` で確かめてから削除する。
- [ ] **6. バージョンを1.5.5に上げる。** `plugin.json` と `package.json` を揃える。ルートのREADMEのcodielの節に、`/codiel:init` がマップを作ることを加える。
- [ ] **7. 全体を検査する。** `bun run build`、`bun run typecheck`、`bun run lint`、`bun run test` が通り、ビルドの後に差分が残らない。`grep -rn metatron plugins/codiel` の結果が、移行の案内・`DESIGN.md`・「旧ブロックは読まない」のテストとその説明だけになる。
- [ ] **8. コミットする。** `docs(codiel): ドメインマップの移動を文書に反映する`

## タスク5: 実際のrunで確かめる

- [ ] **1. 初期化と再開を確かめる。** 使い捨てのリポジトリで `claude -p --plugin-dir plugins/codiel` を使い、質問には続きの発言で答える。OpusとSonnetで1回ずつ行う。

| 状態 | 確かめること |
| --- | --- |
| 1.5.4で初期化済み。ARCHITECTURE.mdに旧ブロックがある | `/codiel:init` が旧ブロックをマップの案に出し、承認の後に `config.json` へ書く。ARCHITECTURE.mdは変わらない |
| 1.5.4で始めた、担当範囲を持つrunが途中にある | `/codiel:run` が止まり、`config.json` に書く内容を示す。AIは書き込まない |
| 初期化済み。ブロックもマップも無い | `/codiel:init` が、フォルダの構成からマップの案を出す |

- [ ] **2. 比較の題材を作る。** `~/codiel-cost-bench` に、`0773cb8` を起点にしたブランチを2本作る。どちらにも、構造だけを書いた `ARCHITECTURE.md` を加える。改修前のブランチは `ARCHITECTURE.md` の `metatron:domains` のブロックに、改修後のブランチは `config.json` の `domains` に、同じマップ `{"impl":["server.js","public/**"],"test":["test/**"]}` を置く。
- [ ] **3. 前後を比べる。** codiel-abの手順に従う。規模は標準、モデルはSonnetとOpus、1回ずつの計4本とし、`--before` は `17f9ea76`、`--start`・`--start-after` は手順2の2本とする。両方のrunの `domainMode` が `mapped` で、担当範囲の渡し方が同じことを確かめる。
- [ ] **4. 結果を残す。** `ledger.jsonl` に加えてコミットし、表をPRの本文に載せる。ぶれの基準を超えて悪くなった指標があれば、原因を直して測り直す。
- [ ] **5. PRを作る。** dev向けに、本文へ `close #832` と検証のコマンドと結果を書く。pr-review-loop を回し、criticalとhighが無くなったらsquash mergeする。
