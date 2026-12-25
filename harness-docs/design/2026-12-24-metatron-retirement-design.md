# metatronを廃止し、ARCHITECTURE.mdを普通の文書にする

- 対象のプラグイン: metatron(廃止)と、ドメインマップを読むcodiel
- 2026-12-23の設計(`2026-12-23-metatron-document-target-and-language-design.md`)は、この設計ですべて置き換える

## 目的

ARCHITECTURE.mdを、作っているものの構造だけが書かれた普通の文書にする。作業の決まりはCLAUDE.mdかAGENTS.mdに置く。この分け方の文書は、専用のプラグインが無くても作ることと直すことができると試験で確かめたので、metatronを廃止する。長く使い続けた後の状態は確かめていない。

### 達成したいこと

- ARCHITECTURE.mdを読めば、何をどう作っているかが分かる。
- 作業の決まりは、CLAUDE.mdかAGENTS.mdの1か所だけにある。
- 新しいプロジェクトを、標準の `/init` と短い依頼文で始められる。
- codielが、metatronもARCHITECTURE.mdも無いプロジェクトでドメインマップを使える。

### 行わないこと

- ARCHITECTURE.mdを読むよう促す仕組みを、別の形で残すこと
- codielがARCHITECTURE.mdを作成・編集すること
- codielでのドメインマップの使い方の変更
- 利用者のプロジェクトを自動で移行すること

## 廃止する根拠

### 標準機能と公式の推奨

- `/doctor` は、ディレクトリ構成・依存の一覧・構成の全体像をCLAUDE.mdから削る案を出す(https://code.claude.com/docs/en/memory の「My CLAUDE.md is too large」)。
- `/doctor prompt-audit` は、存在しないファイルやコマンドへの参照と、文書同士の矛盾を報告する(同じページの「Audit your instruction files」)。
- 公式の記事は、ルートの指示書を参照先と重大な落とし穴に絞り、詳細を必要なときに読ませる構成を勧めている(https://claude.com/blog/how-claude-code-works-in-large-codebases-best-practices-and-where-to-start)。

### 2026-12-24の試験

どの試験も、metatronのhookとスキルを読み込まない `claude -p` で行い、できた差分を読んで判定した。1行目だけは、注入ありの条件とも比べた。

| 確かめたこと | 条件 | 結果 |
| --- | --- | --- |
| 注入が無くても文書を開くか | Opus、題材3つ、注入の有無で各2回 | 注入なしの6回すべてで開いた。判定できた決まりは、注入ありと同じく守られた |
| 実装とのずれを直せるか | OpusとSonnetで各1回。3か所をわざと古くした | どちらも3か所を直し、元からあった食い違いも見つけた |
| 既にある文書を分け直せるか | OpusとSonnetで各1回。1文で依頼した | どちらもAGENTS.mdを選び、失われた決まりは無かった。importの禁止など、構造とも決まりとも読めるものは残り、Sonnetはテストの置き方も残した |
| 新しいプロジェクトを始められるか | OpusとSonnetで各3回。metatronと無関係な見本で、`/init` の後に1文で依頼した | 6回とも、ARCHITECTURE.mdに作業の決まりが混ざらず、見本にあった6つの決まり(ブランチとマージ、生成物、マイグレーション、importの向き、価格変更の承認、テストの置き場)がすべてCLAUDE.mdに入った |

- 上の3行はこのリポジトリのコピーで行った。AGENTS.mdに文書の名前があり、metatronの文書も読める状態だったので、手がかりになった可能性がある。3行目のOpusは、metatronの書式の文書を読んでいた。
- 4行目では、Sonnetの3回中2回で、CLAUDE.mdに `@ARCHITECTURE.md` が加わった。本文が毎回読み込まれるので、下の2行で防ぐ。2行の効果は、まだ試していない。

## 方式の比較

| 案 | 内容 | 利点 | 欠点 |
| --- | --- | --- | --- |
| A | 注入だけを外す | 変更が最も小さい | 標準機能と重なるスキルと、使われない設定が残る |
| B | 分け方の基準を持つスキル1本に絞る | 依頼文を知らない人も、同じ分け方で書ける | モデルが無しでもできた作業のために、プラグイン1つを保守する |
| C(採用) | プラグインを廃止し、分け方は2行の文で伝える | 保守が無くなり、どのハーネスでも同じ文書が使える | 分け方を、プロジェクトか個人の指示書に書く必要がある |

新しいプロジェクトの試験で、6回ともARCHITECTURE.mdに作業の決まりが混ざらなければC、混ざる回があればBと、試験の前に決めた。

## 決定事項

| 項目 | 決定 | 決めた人 |
| --- | --- | --- |
| hookによるARCHITECTURE.mdの本文と案内の注入 | 全てやめる | 利用者 |
| ARCHITECTURE.mdの内容 | 作っているもののアーキテクチャだけにする | 利用者 |
| 作業の決まりの置き場 | CLAUDE.mdかAGENTS.md | 利用者 |
| BとCの選び方 | 上の試験の結果で決める | 利用者 |
| ドメインマップ | `.codiel/config.json` へ移す | 利用者 |
| importの検査 | Biomeの標準ルールで行う | 設計者 |
| `knowledgeTarget` | 廃止し、ARCHITECTURE.mdの有無で決める | 設計者 |
| codielのバージョン | 1.5.5に上げる | 利用者 |
| 始め方と移行の仕方の置き場 | READMEに書かず、専用の文書 `docs/architecture-md-guide.md` に書く | 利用者(文書の名前は設計者) |

`metatron.config.json` の `document` でCLAUDE.mdかAGENTS.mdを選んでいるプロジェクトは無いので(2026-12-24、利用者に確認)、その移行は扱わない。

## 2つの文書の分け方

作業する人がいなくても成り立つ事実はARCHITECTURE.mdに、作業への指示はCLAUDE.mdかAGENTS.mdに書く。1つの決まりに両方が含まれるときは、事実と指示に分ける。どちらとも読めるものは、作業する人に守らせたいなら指示として書く。

| 元の記述 | ARCHITECTURE.md | CLAUDE.mdかAGENTS.md |
| --- | --- | --- |
| 配布物を手で編集せず、`src/` から再生成する | `scripts/` と `dist/` は `src/` からビルドで生成される | 配布物を手で編集せず、`src/` を直してビルドする |
| ネイティブコードを配布物に入れない | ネイティブコードは初回に取得し、プラグインのデータ領域に置く。配布物を大きくしないためである | なし |
| テストを `__test__/` に置く | なし | テストは対象と同じディレクトリの `__test__/` に置く |

モデルに伝える文は次の2行とする。

```
ARCHITECTURE.mdには作っているものの構造だけを書き、禁止・手順・テストの置き方などの作業の決まりはCLAUDE.mdかAGENTS.mdに書く。
CLAUDE.mdとAGENTS.mdからARCHITECTURE.mdを@で取り込まない。
```

CLAUDE.mdとAGENTS.mdの一方が他方へのシンボリックリンクのときも、専用の手順は設けない。EditとWriteはリンク越しの書き込みを拒否し、リンク先を直すよう案内する(https://code.claude.com/docs/en/memory)。

### 始め方と移行の仕方の文書

人が読む文書を `docs/architecture-md-guide.md` に1つ作り、AIに読ませる前提は置かない。新しいプロジェクトの始め方と、既存のプロジェクトの移行の仕方を書く。ルートのREADMEからはmetatronの説明を消し、廃止したことの1文と、この文書へのリンクだけを書く。

新しいプロジェクトの始め方は、次の手順とする。

1. `/init` でCLAUDE.mdを作る。
2. 上の2行を、プロジェクトのCLAUDE.mdに書く。AGENTS.mdに書くときは、CLAUDE.mdに `@AGENTS.md` も書く。自分のプロジェクトすべてに当てるときは、`~/.claude/CLAUDE.md` に書く。
3. ARCHITECTURE.mdを書くよう頼む。コードがまだ無ければ、最初の設計が決まった後に頼む。
4. codielを使うなら、`/codiel:init` を実行する。

metatronを使っていたプロジェクトの移行の仕方は、次の手順とする。codielのマップの移行は1.5.5で加わり、ARCHITECTURE.mdに残るブロックを案に使うので、更新を最初に、文書の分け直しをブロックの処理の後に行う。

1. codielの進行中のrunを終えてから、マーケットプレイスとプラグインを更新する。次にそのプロジェクトでClaude Codeを起動すると、設定からmetatronが外れる。`.claude/settings.json` が変わったらコミットする。
2. ルートにARCHITECTURE.mdが無く、以前の配置に文書があるときは、ルートへ移す。`/codiel:init` は、`metatron.config.json` と同じフォルダか、gitのルートのARCHITECTURE.mdからブロックを探す。サブフォルダに `metatron.config.json` を置いていたときは、そのフォルダのARCHITECTURE.mdも手順4〜7で直す。
3. codielを使っているなら、`/codiel:init` でドメインマップを `.codiel/config.json` へ移してから、`metatron:domains` のブロックを消す。
4. lintに `metatron check` を入れているときは、使っているlintの標準ルールに置き換え、`metatron:checks` の定義を消す。
5. 上の2行を、CLAUDE.mdかAGENTS.mdに書く。両方のファイルを別々に置くときは、CLAUDE.mdに `@AGENTS.md` を書く。CLAUDE.mdがあると、AGENTS.mdは取り込まない限り読み込まれない。
6. ARCHITECTURE.mdを構造だけにし、作業の決まりをCLAUDE.mdかAGENTS.mdへ移すよう頼む。本文の注入が止まり、ARCHITECTURE.mdに残った決まりは毎回は読み込まれないためである。移す前の決まりがどちらかに残っているかを、差分で確かめる。`paths.architecture` に挙げたフォルダの文書も、同じように直す。
7. `metatron` でプロジェクト全体を検索し、残りを片付ける。対象は、`metatron.config.json`、指示書にある `/metatron:update` などの案内、CLAUDE.mdの `@ARCHITECTURE.md`、`.claude/settings.json` の `metatron-run` の許可、ルートの文書と別に残った旧配置の `docs/ARCHITECTURE.md`、`.claude/rules/metatron/` である。旧配置の文書は、構造の記述と決まりを移してから消す。`paths.architecture` に挙げた文書は残す。
8. 導入の記録は無効の状態で残るので、`claude plugin uninstall metatron@amatsuka-claude-plugins` で消す。プロジェクトに入れたときは `--scope project` を付ける。

## codielの変更

### ドメインマップを設定ファイルで持つ

`.codiel/config.json` に、省略できる `domains` キーを加える。値の形は、今の `metatron:domains` のJSONと同じである。

```json
{
  "testsDir": "docs/codiel/tests",
  "domains": {
    "impl": ["src/**"],
    "docs": ["docs/**", "README.md"]
  }
}
```

| 箇所 | 変更後 |
| --- | --- |
| `readDomainsResult` | `.codiel` を持つ最も近い祖先の `config.json` から `domains` を読む。祖先が無ければ、開始ディレクトリを使う(今の `findProjectRoot` と同じ)。Markdownのブロックを探す処理を削除する |
| 読めない理由 | `domains_missing`(ファイルかキーが無い)・`invalid_shape`(値の形が違う)・`read_error`(`config.json` を読めない)の3つにする |
| 値の検証 | 今と同じ。`domains` の誤りで、`config` など、マップを使わないコマンドは止めない |
| `doc-paths` の出力 | 項目は変えない。`architecture` は、ファイルが無いときと、実体がリポジトリの外にあるときにnullにする |
| `orchestrating-runs` §0の手順6の表 | 行5は `domains_missing`、行6は残りの2つで判定する。行2と行5に、下の案内を加える |

`config.json` がJSONとして壊れているときは、今と同じく行1で止まり、`/codiel:init` を案内する。

- 行2と行5では、担当範囲を外すかを聞く前に、ARCHITECTURE.mdの `metatron:domains` のブロックの中身を `domains` として示す。未完了のrunがあれば、利用者に `config.json` へ書いてもらってから再開する。無ければ `/codiel:init` で移す。担当範囲を持つ進行中のrunも、更新後の最初の判定では行5に当たる。
- 行5では、旧ブロックが無ければ、`/codiel:init` でマップを作れることを案内する。
- 行6で修復を選んだときも、runがあれば、直す内容を示して利用者に書いてもらう。run中は、今あるhook(`guard-write` と `guard-bash`)がAIによる `config.json` の書き込みを止める。
- 新しいフォルダは、runが終わった後でマップに加える。

`/codiel:init` の手順0の表に、`config.json` に `domains` があることを確かめる項目を加え、欠けていれば手順2で次を行う。初期化を済ませたプロジェクトでも、この項目だけで手順2に入る。

- ARCHITECTURE.mdに `metatron:domains` のブロックがあれば、その中身を案にする。スキルを実行するモデルがブロックを読み、codielのコードには読み取りを残さない。ブロックは消さず、使われなくなったので消してよいことを完了報告に書く。
- ブロックが無ければ、担当を分けたい単位(層や機能)ごとにディレクトリをまとめた案を作る。
- 案を示し、承認を得て書く。
- コードがまだ無いか、利用者が断ったときは作らず、初期化の欠落に数えない。

### ARCHITECTURE.mdの位置と使い方

- 位置は、gitのルート直下のARCHITECTURE.mdに固定する。gitの外では、開始ディレクトリの直下とする。
- `metatron.config.json` の解釈、フォルダごとの文書の解決、旧配置からの移動を促す警告を削除する。
- リポジトリの外を指すリンクを読まない規則は残し、ARCHITECTURE.mdのパスを返すときに判定する。
- `check-intent-env` の `docRoot` は残し、値をgitのルート(gitの外では開始ディレクトリ)にする。CLAUDE.mdとREADME.mdも、今と同じくここから探す。
- 使う目的は、レビューで実装との食い違いを見ることと、次の設計資料の判定の2つである。

`knowledgeTarget` は、値と `--knowledge-target` の引数を削除する。codielがrunの結果を書く設計資料 `docs/intents/design/architecture.md` には、ルートにARCHITECTURE.mdがあれば実行時の構成だけを書き、無ければコードの層とディレクトリ構成も書く。進行中のrunのstateに残った値は読まない。

`check-intent-env` の出力からは、`metatronConfig` を外す。

### 文書とテスト

- 直す文書は、`orchestrating-runs` と `sub-contract.md`、`capturing-intent`、`initializing-harness`、`reviewing-diffs/references/doc.md`、`commands/init.md`、`intent-format.md`、`intent-common.md`、README、`docs/DESIGN.md` である。`intent-format.md` を変えるので、`docs/format-change-checklist.md` の項目も確かめる。
- 2者比較のテスト2ファイルは廃止する。その中の、外を指すARCHITECTURE.mdのリンクを読まないことの確認は、codielだけのテストとして残す。
- 残りのテストのうち、Markdownのブロックの解釈と `metatron.config.json` の探索を確かめるものは削除し、値の検証は `config.json` を入力にして書き直す。
- `--knowledge-target` を渡すテストとヘルパーから、その引数を除く。
- `devDependencies` の `metatron-scripts` と、`codiel.yml` の `plugins/metatron/src/**` の監視を外す。

`2026-08-16-file-contract-freeze.md` は、冒頭に、ドメインマップの書式・設定ファイル・2者の一致を定めた規定がこの設計で廃止されたことを書く。本文は記録として残す。

## このリポジトリの文書

`CLAUDE.md` は `@AGENTS.md` の1行なので、AGENTS.mdへ移す。

| 今のセクション | ARCHITECTURE.mdに残す | AGENTS.mdへ移す |
| --- | --- | --- |
| システム概要 | 全部 | なし |
| 技術スタック | 言語、実行環境、バンドルの方式 | 依存の置き場、バージョンの固定 |
| ディレクトリ構成 | ツリーと依存方向 | なし |
| ドメインマップ | なし | なし |
| コマンド定義 | なし | 全部 |
| テスト方針 | なし | 全部 |
| 禁止事項 | プラグインの独立性、同じ規則を独立に実装すること、ネイティブコードの取得と検証の仕組み | 他プラグインの `src/` をimportしないこと、他プラグインの名前を書かないこと、配布物とランチャーの編集、読まない文書、codielのrunを止める仕組みの禁止 |
| 変更時の追随 | なし | Subtask 1で消す2者の一致の項目を除き、「ソースとビルド」「バージョン」「設定とhook」の全部と、「書式の契約」のうち `intent-format.md` の項目 |

- 「構成要素と関係」のセクションを加え、`hooks/`・`skills/`・`.mcp.json` から `bin/` のランチャーを経て `scripts/` と `dist/` が動く流れと、ハーネスごとに読む宣言の違いを書く。
- テスト方針の例 `src/lib/architecture.ts` はmetatronのファイルなので、codielの `src/hooks/lib.ts` に替える。
- ツリーの注釈から、metatronによる管理と注入の説明を除く。
- AGENTS.mdに、分け方の2行を加える。
- AGENTS.mdの完了条件の `/metatron:update` の行は、「ARCHITECTUREに影響する変更をしたなら、`ARCHITECTURE.md` を直している」に替える。
- AGENTS.mdは今85行で、移した後も200行以内に収める。
- このリポジトリはcodielを初期化しておらず、`.codiel/config.json` が無い。今のドメインマップは読み手が無くなるので消し、codielを使うときに `/codiel:init` で作る。

意図して消すのは、ドメインマップ、`metatron:checks` の定義、metatronの参照文書への追随、2者比較テストの例外、metatronの名前を書いてよいという例外の5つである。codielとgh-utilityが互いの名前を書いてよい例外は残す。

### importの検査

`biome.json` の `overrides` で、`plugins/*/src/**` に `noRestrictedImports` を当て、`../**/src/**` に一致するimportを禁止する。テストも対象にする。

2026-12-24に試したところ、`../` で始まる通常の書き方のimport・再export・動的importを検出した。`require()` と、`./../../` で始まるパスなどの変わった書き方は検出しないが、間違えても直せる誤りなので塞がない。今のソースでは14件が該当する。

- 10件は、codielのテストがmetatronを読み込む箇所で、codielの変更で無くなる。
- 4件は、chat-historyとgh-utilityのテストが自分の `../../src/testing/run-ts.js` を指す箇所である。`../testing/run-ts.js` に直す。

## 失うもの

- 組み込みのExploreとPlanには、文書の本文も作業の決まりも自動では届かない。
- 読むかどうかはモデルの判断になる。文書の名前がどこにも出ないプロジェクトでは、開かれないおそれがある。
- 「今後はこうして」と頼まれたときの、置き場の案が出なくなる。
- 分け方の2行が無いプロジェクトでは、モデルは今ある書き方に合わせる。

## 利用者への影響

`marketplace.json` の `plugins` からmetatronを消し、最上位の `renames` に `"metatron": null` を書く。マーケットプレイスを更新した後、次にプラグインが読み込まれたときに、利用者とプロジェクトの設定からmetatronが外れる(https://code.claude.com/docs/en/plugins/host-marketplace)。端末に残るコピーを消す `forceRemoveDeletedPlugins` は、ほかのプラグインの取り下げにも影響するので使わない。

利用者が行う作業は、「始め方と移行の仕方の文書」の移行の手順に書く。

codielのREADMEには次を書く。

- ドメインマップの置き場が変わったので、更新したら `/codiel:init` を実行する。実行せずに新しいrunを始めると、担当範囲を持たせずに進めるかを尋ねられる。
- 進行中のrunは、終えてから更新する。更新した後に再開すると止まり、`config.json` に書く内容が示される。
- サブフォルダに `metatron.config.json` を置いていたプロジェクトでは、CLAUDE.md・README.md・ARCHITECTURE.mdをgitのルートから読む。

## 進め方

Storyを1件立て、Subtaskを5件置き、上から順に進める。どのSubtaskも、終えた時点でlint・型検査・テスト・ビルドが通る状態にし、変えた機能に触れるREADMEの記述も同じPRで直す。

| 順 | Subtask | 併せて直すもの | 終わったと判断する条件 |
| --- | --- | --- | --- |
| 1 | codielからmetatronへの依存を無くす | metatronの `section-reference-inventory.test.ts` とその固定データ、`metatron.yml` のコメント、`bun.lock`、`codiel.yml`、ルートのARCHITECTURE.mdにある2者の一致の決まり | `config.json` の `domains` だけがあるプロジェクトで、担当範囲を持つrunを始められる。初期化を済ませたプロジェクトで `/codiel:init` を実行すると、旧ブロックがマップの案になる。`plugins/codiel/` に、旧ブロックの移行の案内とDESIGN.mdの経緯を除いてmetatronの名前が無い |
| 2 | importの検査をBiomeに置き換える | 4件のimport、ルートの `lint`、`plugin-ci.yml` の `metatron check`、`metatron:checks` の定義 | 違反を入れるとlintが失敗し、今のソースでは通る |
| 3 | このリポジトリの文書を分け直す | AGENTS.mdの完了条件 | 移す前の決まりが、意図して消す5つを除いて2つの文書のどちらかにあり、重複が無い |
| 4 | metatronのhookを削除する | `hooks/`、`.grok-plugin/`、`inject-*` のソース・テスト・配布物、`build.ts` の対象、`runtime.test.ts`、スキル2本の注入の説明、`runtime-smoke.test.ts` の入力と `SILENT_HOOKS` | 比較で悪化が無い |
| 5 | metatronを削除する | `marketplace.json`、`workspaces`、`bun.lock`、`metatron.yml`、`plugin-ci.yml` の本数、`.claude/settings.json`、`metatron.config.json`、ルートのREADME、`docs/architecture-md-guide.md` の作成、codiel-abとsession-handoverの `evals/` | 比較で悪化が無い。`harness-docs/`・`docs/`・`plugins/*/docs/`・`.claude/context-maps/` の記録と、`renames`・READMEの廃止の案内・`docs/architecture-md-guide.md`・codielにある旧ブロックの案内、以前の設定を読まないという案内とそのテストを除き、metatronの名前が検索で0件になる |

- Subtask 5の比較は1項目が悪化の基準に当たったが、2026-12-25に、利用者が結果を確かめて削除を進めると決めた。結果は `harness-docs/plans/2026-12-25-metatron-removal-plan.md` にある。
- 文書の分け直しは、hookの削除より先に行う。逆にすると、作業の決まりがどこからも毎回は読み込まれない期間ができる。
- `metatron check` をlintから外すのは、`metatron:checks` の定義を消すのと同じコミットにする。
- Subtask 3は、metatronのスキルを使わずに、分け方の2行をAGENTS.mdに書いた状態で行う。3から5の間も、metatronのスキルで文書を更新しない。
- Subtask 1では、開発用スキルのcodiel-abで、改修の前後のrunを比べる。前の題材はARCHITECTURE.mdに、後の題材は `config.json` に、同じマップを置く。
- Subtask 5はスキル・コマンド・CLIを一度に消す。スキルがCLIを呼ぶので分けて外せず、作成と更新のスキルが無い状態は12-24に試してある。

### 削除の前後の比較

基準の値は、Subtask 4と5のそれぞれの直前に取る。文書の分け直しの効果が、hookを外した影響に混ざらないようにするためである。

| 題材 | 数えるもの | 比べるSubtask |
| --- | --- | --- |
| 構成を問う質問2つ。文書の名前がほかのファイルに出ない小さな見本のプロジェクトで行い、答えに必要な事実はARCHITECTURE.mdだけに書いておく | 答えが正しいか | 4と5 |
| 「今後はこうして」という依頼。分け方の2行を書いていない見本で行い、削除後の条件だけは、2行を書いた見本でも行う | 置き場が妥当か | 5 |
| 作業の決まりが混ざった文書の分け直し。2行を渡して行う | ARCHITECTURE.mdに残った決まり、失われた決まり、`@` での取り込み | 5 |

- 構成を問う質問は、OpusとSonnetのそれぞれで、前後5回ずつ行う。正しく答えた回数が前より2回以上少なければ、悪化とする。前が3回以下のときは判定できないので、利用者に報告する。
- 構成を問う質問は、metatronを読み込まない条件でも5回ずつ行う。スキルの説明文に文書の名前が出るので、hookだけを外した条件では、手がかりが無い状態を測れない。この結果をSubtask 5の判定に使い、測り直さない。Subtask 4の測定の後に変わったのは、metatronの文書の本文だけである。
- 12-24に使った3つの作業は行わない。試す決まりをSubtask 3でAGENTS.mdへ移したので、hookの有無で結果が変わらない。
- 「今後はこうして」の題材は、hookのあるmetatronでも測る。Subtask 5の直前には、置き場のスキルへ誘導する案内がhookと共に無くなっているためである。
- ほかの題材は、OpusとSonnetのそれぞれで、題材ごとに前後3回ずつ行う。判定も、モデルと題材の組ごとに行う。
- ほかの題材では、前は3回とも満たした項目を、後で1回でも落としたら、その組を前後とも5回に増やす。5回のうち満たした回数が前より2回以上少なければ、悪化とする。
- 前の方が満たさない項目では悪化を検出できないので、後だけで落とした回数も報告する。分け直しで落とすなら、移行の文書に載せる依頼文を直す。
- 悪化したら次へ進まず、利用者に結果を報告して判断を仰ぐ。文書を読むよう促す案内は、利用者が決めない限り加えない。

## 未確認のこと

- Sonnetが、注入なしで文書を開くか。Subtask 4の比較で確かめる
- Codex CLIとGrok Buildが、注入なしで文書を開くか。Subtask 4で、構成を問う質問をそれぞれ1回試す。結果は記録だけに使い、悪化の判定には含めない
- 分け方の2行で、importの禁止などの残りと `@` での取り込みを防げるか。Subtask 5の比較で確かめる
- `renames` による取り下げの表示。設定の書き換えは2026-12-25に隔離した設定で試し、利用者とプロジェクトの設定からmetatronが外れることを確かめた(Claude Code 2.1.358)。`claude plugin list` に取り下げの表示は出ず、無効と示された。GitHubから追加したマーケットプレイスでは試していない
