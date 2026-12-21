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

## 追記: 途中で止まった原因と切り替え後の結果(2026-12-21、#507)

1回の実行が途中で止まった原因は、`--isolate` の実行中にテストのファイルが `process.exit` を呼ぶと、ランナーごと終了コード0で終わることである。`--parallel` はこれをワーカーの異常終了として失敗に数え、終了コード1で終わるので、`test` スクリプトは `--parallel` で動かす。

### 止まったファイル

12-15 に使った dd5671dd の木を取り出し、Bun 1.4.5 の `bun test --parallel --timeout=20000 plugins` で動かすと、290ファイルが75秒で終わり、1ファイルだけが「worker crashed: exit code 0」になった。

| 項目 | 値 |
| --- | --- |
| ファイル | `plugins/codiel/src/__test__/raguel-records.test.ts` |
| 終わり方 | import した `hooks/guard-write.ts` が、読み込んだ時点で hook の本体を動かし、空の標準入力を読んで `process.exit` を呼んだ |
| `--isolate` で同じファイルと別のファイルを並べた結果 | 集計を出さず、後ろのファイルを動かさずに終了コード0で終わった |
| 今の木 | このファイルは 37b60255(#537)で無くなっている |

`process.exit(0)` を呼ぶだけのテストで、Bun 1.4.5 と 1.5.0 の両方の動きを確かめた。

| オプション | 結果 | 終了コード |
| --- | --- | --- |
| `--isolate` | 集計を出さずに終わる | 0 |
| `--parallel=2` | 「worker crashed: exit code 0」を失敗に数え、集計を出す | 1 |

`/tmp` は原因ではない。この機械の `/tmp`(tmpfs)の直下は約1万800エントリー、深さ3までで約11万エントリーだった。今の木を `--isolate` で動かすと、`TMPDIR` が `/tmp` のときは470秒、`$HOME` の下の空のディレクトリのときは448秒で、どちらも全266ファイルが完走した。

### 切り替え後の全件の実行

Bun 1.5.0 で、`TMPDIR` を `/var/tmp` の下の空のディレクトリにし、PATH の先頭に pwsh 7.7.1・Bun 1.5.0・Deno 2.9.9・Node.js 26.15.1 を置いて動かした。`$HOME` の下を `TMPDIR` にすると、prompt-smith の sandbox のテスト3件が、祖先の `~/.claude` を見つけて失敗する。

| コマンド | ファイル | テスト | pass | skip | fail | 時間 |
| --- | --- | --- | --- | --- | --- | --- |
| 切り替え前の `vitest run` | 266 | 5398 | 5362 | 36 | 0 | 120秒 |
| `bun test --isolate`(参考、import を置き換える前の木、`TMPDIR=/tmp`) | 266 | 5398 | 5349 | 48 | 1 | 470秒 |
| `bun run test` | 266 | 5398 | 5350 | 48 | 0 | 96秒 |
| `LAUNCHERS_REQUIRE_ALL_RUNTIMES=1 bun run test` | 266 | 5398 | 5363 | 35 | 0 | 96秒 |

- `--isolate` の1件の失敗は、codiel の `get --active` が返す `legacyRuns` の並びである。Bun の `readdirSync` は名前順に並べず、tmpfs では作った順の逆になる。テストで並びを揃えてから比べる形に直した。
- `LAUNCHERS_REQUIRE_ALL_RUNTIMES=1` で増える13件は、「CI では node・bun・deno が揃っている」を確かめるテストである。
- 故障を NODE_OPTIONS で子プロセスに入れるテストが13件ある。metatron の12件(I7・I29 の3件・F18・F19 の2件・K3・OR5・OR5b の2件・OR5c)と、Windows の CI だけで動く cogni-code の `cmd-shim.test.ts` の python.exe の1件である。bun は NODE_OPTIONS を読まないので、子プロセスを PATH の node で起動して Bun でも動かす。metatron の12件は node が PATH に無いときだけ飛ぶ。
- cogni-code の Windows のテストは、npm の本体と .cmd が起動する node を `process.execPath` の隣から探していたので、bun test では8件が失敗した。PATH の node から引く形に直した。

### 設定の置き場

| 設定 | 置き場 | 理由 |
| --- | --- | --- |
| 分離 | `test` スクリプトの `--parallel` | `process.exit` を失敗に数える |
| 時間切れの20秒 | `test` スクリプトの `--timeout=20000` | `bunfig.toml` の `[test] timeout` は読まれない |
| `TZ=Asia/Tokyo` | `bunfig.toml` の `preload`(`test-preload.ts`) | 指定しないと bun test は UTC で動く |
| テストの型 | `tsconfig.json` の `types` の `bun-types/test` | `bun` を入れると `fetch` などの大域の型が Bun のものに変わり、Node.js と Deno でも動く `src/` の型検査が緩む |

bun-types の `toBe`・`toEqual`・`toStrictEqual`・`toContain` は、期待値の型を実際の値の型に合わせるよう求める。vitest では通っていた31箇所は、期待値の型を `<unknown>` で外した。raphael の `detect-edit-churn.test.ts` の `test.each` は、bun-types が残余引数の末尾に完了のコールバックを含めるため、引数を配列の型に変換した。
