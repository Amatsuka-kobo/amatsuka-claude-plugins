# bun test への移行の事前検証(2026-12-15)

今のテスト290ファイルを書き換えずに bun test で動かすと、270ファイルが通り、20ファイルが失敗する。20ファイルは vitest では全449件が通るので、失敗はどれも移行が原因である。Epic #481 の Story を練るための材料として残す。

## 検証の条件

Bun 1.4.5(mise で導入済み)を使い、dev ブランチの dd5671dd で実行した。

| 項目 | 値 |
| --- | --- |
| コマンド | `TZ=Asia/Tokyo bun test --isolate --timeout=20000 ./<ファイル>` |
| 実行の単位 | 1ファイルごとに別のプロセス(8並列) |
| 対象 | `plugins/**/__test__/**/*.test.ts` の290ファイル |
| 比べた相手 | 失敗した20ファイルを `pnpm exec vitest run` で実行した結果 |

テストファイルは `vitest` から `vi`・`expect` などを import している。bun test はこの import を自前の実装に読み替えるので、ファイルを書き換えずに動く。

## プラグインごとの実行

workspace を組んだ検証用のリポジトリで、指定したプラグインのテストだけを走らせられることを確かめた。

| 方法 | コマンド | 結果 |
| --- | --- | --- |
| ルートからパスで絞る | `bun test plugins/a` | `a` のファイルだけ実行 |
| workspace の名前で絞る | `bun run --filter a test` | `a` の `test` スクリプトだけ実行 |
| プラグインのディレクトリで実行 | `cd plugins/b && bun test` | `b` のファイルだけ実行 |
| 全 workspace を一度に実行 | `bun run --filter '*' test` | 各 workspace を実行し、出力の行頭に名前が付く |

- 入れ子の workspace(`plugins/codiel/raguel-mcp` に当たるもの)も、ルートの `workspaces` に書けば同じ形で扱える。
- `run` を省いた `bun --filter a test` はテストを動かさず、`bun add` のヘルプを表示した。
- ルートの `bunfig.toml` の `[test] timeout = 20000` は効かず、既定の5秒で時間切れになった。CLI の `--timeout=20000` は効いた。

## テストファイル間の分離

既定ではファイル間で状態が残る。`--isolate` か `--parallel` を付けると残らない。

| オプション | `process.env`・`globalThis` | `process.chdir` |
| --- | --- | --- |
| 指定なし | 前のファイルの値が残る | 未確認 |
| `--isolate` | ファイルごとに元に戻る | ファイルごとに元に戻る |
| `--parallel=N` | ファイルごとに元に戻る | ファイルごとに元に戻る |

今の vitest の `pool: "forks"` に近い分離は、`--isolate` か `--parallel` で得られる。モジュールの状態とタイマーが分離されるかは確かめていない。

## 一度に実行すると途中で止まる

290ファイルを1回の `bun test --isolate plugins` で実行すると、5分17秒で集計を出さずに終わった。ファイルごとに別のプロセスで実行すると全件が完走した。止まったファイルは特定していない。テストが読み込む実装が `process.exit` を呼び、ランナーのプロセスごと終わったと推定する。

## bun test に無い vitest の機能

テストファイルに出てくる `vi.*` のうち、次の6つが Bun 1.4.5 に無く、8ファイルが失敗した。

| 無い機能 | 使っているファイル |
| --- | --- |
| `vi.waitFor` | `plugins/codiel/raguel-mcp/src/tools/__test__/tools.test.ts`・`plugins/jevriel/src/browser/__test__/driver.test.ts`・`plugins/jevriel/src/browser/__test__/playwright.test.ts` |
| `vi.advanceTimersByTimeAsync` | `plugins/prompt-smith/src/__test__/claude-cli.test.ts`・`plugins/prompt-smith/src/__test__/run-trigger-eval.test.ts` |
| `vi.hoisted` | `plugins/native-japanese/src/__test__/morph-runtime.test.ts` |
| `vi.resetModules` | `plugins/codiel/raguel-mcp/src/rules/__test__/registry.test.ts` |
| `vi.mocked` | `plugins/jevriel/src/browser/__test__/loop.test.ts` |
| `vi.unstubAllEnvs` | `plugins/jevriel/src/jev/__test__/client.test.ts` |

`vi.fn`(243箇所)・`vi.spyOn`(29箇所)・`vi.useFakeTimers`・`vi.advanceTimersByTime`・`vi.mock`・`vi.restoreAllMocks` と、インラインのスナップショット(559箇所)は動いた。

## Bun と Node.js の挙動の違い

残る12ファイルは、テストの書き方ではなく、プラグインの実装が Bun の上で Node.js と違う動きをして失敗した。Epic #481 の本題である「Bun で CLI を動かす」にも当たる。

| 違い | 失敗したテスト |
| --- | --- |
| `PATH` を空にしても `spawnSync("git")` が git を起動できる | `plugins/codiel/src/hooks/__test__/lib.test.ts` の R1-g1・`plugins/metatron/src/lib/__test__/config.test.ts` の R1-g0 ほか |
| `readdir` が名前順に並ばない | `plugins/basic-design/src/__test__/cli.test.ts` の out-dir |
| `node:worker_threads` の `Worker` を作れない | `plugins/basic-design/src/layout/__test__/graph.test.ts`・`overlap.test.ts` |
| 実行中に `HOME` を変えても、`.raguel` の置き場がテスト用のホームの下にならない | `plugins/codiel/raguel-mcp/src/core/__test__/pipeline.golden.test.ts` |
| 内部エラーの終了コードが3ではなく2になる | `plugins/metatron/src/cli/__test__/check.test.ts` の K3 |
| 確かめた後にシンボリックリンクを差し替えるテストの結果が違う | `plugins/metatron/src/__test__/inject-folder-context.test.ts` の F18 |
| 設定の解決が例外で失敗しても案内を出す | `plugins/metatron/src/__test__/inject-context.test.ts` の I7 |
| 原因は未調査 | `plugins/guidepost/src/lib/__test__/http-handler.test.ts` の POST /api/questions |
| `test.each` の引数を完了のコールバックと取り違えて時間切れになる(推定) | `plugins/raphael/src/lib/__test__/stats-store.test.ts` |

`HOME` の項目は、`os.homedir()` が実行中の `HOME` の変更に追随しないためと推定する。metatron の I7 は、`PATH` を空にする前提が崩れたためと推定する。

## 次に確かめること

- 一度に実行すると止まるファイルの特定
- bun test に無い6つの `vi.*` の置き換え方
- 挙動の違う項目のうち、テストだけの問題と実装を直す必要がある問題の切り分け
- guidepost の http-handler の失敗の原因
