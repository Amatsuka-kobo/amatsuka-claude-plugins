# metatronを、ARCHITECTURE.mdをアーキテクチャだけの文書に保つプラグインに絞る

- 対象のプラグイン: metatronと、同じ文書を読むcodiel
- 2026-12-23の設計(`2026-12-23-metatron-document-target-and-language-design.md`)から引き継ぐのは、文書の言語の規則と、編集ツールで直接書く方式だけである。ほかの規定はこの設計で置き換える

## 目的

ARCHITECTURE.mdを、作っているものの構造だけが書かれた普通の文書にする。作業の決まりはCLAUDE.mdかAGENTS.mdに置く。metatronは、この分け方の基準を持つ短いスキル1本だけになる。

### 達成したいこと

- ARCHITECTURE.mdを読めば、何をどう作っているかが分かる。
- 作業の決まりは、CLAUDE.mdかAGENTS.mdの1か所だけにある。
- metatronを入れていない人とほかのハーネスにも、同じ文書がそのまま使える。
- metatronがhook・CLI・設定ファイルを持たない。

### 行わないこと

- ARCHITECTURE.mdを読むよう促す仕組みを、別の形で残すこと
- CLAUDE.mdとAGENTS.mdの全体の点検。標準の `/doctor` に任せる
- codielでのドメインマップの使い方と、書式の変更
- 利用者のプロジェクトを自動で移行すること

## 方針を変える根拠

### 標準機能と公式の推奨

- `/doctor` は、ディレクトリ構成・依存の一覧・全体像の説明をCLAUDE.mdから削るよう提案する(https://code.claude.com/docs/en/commands)。
- `/doctor prompt-audit` は、存在しないファイルやコマンドへの参照と、矛盾を報告する(同上)。
- 公式の記事は、ルートの指示書を参照先と重大な落とし穴に絞り、詳細を必要なときに読ませる形を勧めている(https://claude.com/blog/how-claude-code-works-in-large-codebases-best-practices-and-where-to-start)。

### 2026-12-24の試験

| 確かめたこと | 条件 | 結果 |
| --- | --- | --- |
| 注入が無くても文書を開くか | Opus 5.6、題材3つ、注入の有無で各2回 | 注入なしの6回すべてで開いた。判定できた決まりは、注入ありと同じく守られた |
| スキルが無くても実装とのずれを直せるか | OpusとSonnetで各1回。3か所をわざと古くした | どちらも3か所を直し、元からあった食い違いも見つけた |
| スキルが無くても作業の決まりを分けられるか | 同上 | どちらも分けず、作業の決まりを新しく加えた |

- 試験したリポジトリでは、`AGENTS.md` に文書の名前が2か所あり、手がかりになった可能性がある。
- 文書が無い状態から作らせる試験も行ったが、リポジトリにあるmetatronの書式を読んで写したので、判断に使わない。

この結果から、スキルには分け方の基準だけを持たせ、ずれを探す手順を書かない。

## 方式の比較

| 案 | 内容 | 利点 | 欠点 |
| --- | --- | --- | --- |
| A | 注入だけを外す | 変更が最も小さい | 標準機能と重なるスキルと、使われない設定が残る |
| B(採用) | 分け方の基準を持つスキル1本に絞る | モデルだけではできなかった部分だけが残る | codielも直す |
| C | プラグインを廃止し、分け方を各プロジェクトのAGENTS.mdに書く | 保守が無くなる | 基準とドメインマップの書式を、プロジェクトごとに書く必要がある |

## 決定事項

| 項目 | 決定 | 決めた人 |
| --- | --- | --- |
| 本文の注入 | 全てやめる | 利用者 |
| ARCHITECTURE.mdの内容 | 作っているもののアーキテクチャだけにする | 利用者 |
| 作業の決まりの置き場 | CLAUDE.mdかAGENTS.md。シンボリックリンクの構成も扱う | 利用者 |
| 管理する文書の選択 | 廃止し、ARCHITECTURE.mdに固定する | 設計者 |
| hook・CLI・`metatron.config.json` | 廃止する | 設計者 |
| スキル | `/metatron:architecture` の1本にする。init・update・auditと、指示の置き場を判定するスキルは廃止する | 設計者 |
| importの検査 | metatronから外し、このリポジトリではBiomeの標準ルールで行う | 設計者 |
| ドメインマップ | ARCHITECTURE.mdに残す | 設計者 |

## 2つの文書の分け方

作業する人がいなくても成り立つ事実はARCHITECTURE.mdに、作業への指示はCLAUDE.mdかAGENTS.mdに書く。禁止・手順・「〜を変えたら〜も直す」・テストの置き方は、作業への指示である。1つの決まりに両方が含まれるときは、事実と指示に分ける。

| 元の記述 | ARCHITECTURE.md | CLAUDE.mdかAGENTS.md |
| --- | --- | --- |
| 配布物を手で編集せず、`src/` から再生成する | `scripts/` と `dist/` は `src/` からビルドで生成される | 配布物を手で編集せず、`src/` を直してビルドする |
| ネイティブコードを配布物に入れない | ネイティブコードは初回に取得し、プラグインのデータ領域に置く。配布物を大きくしないためである | なし |
| テストを `__test__/` に置く | なし | テストは対象と同じディレクトリの `__test__/` に置く |

### 作業の決まりの移し先

設定は持たず、プロジェクトにあるファイルで決める。CLAUDE.mdは、ルートのものと `.claude/CLAUDE.md` を指す。先にシンボリックリンクを実体までたどり、実体が同じものは1つのファイルとして扱う。

| 順 | 状態 | 移し先 |
| --- | --- | --- |
| 1 | リンク先がリポジトリの外にあるか、リンクが切れている | 書かずに利用者に尋ねる |
| 2 | 実体が1つだけである(一方が他方へのリンク、両方が同じファイルへのリンク、片方だけがある) | その実体 |
| 3 | CLAUDE.mdが `@AGENTS.md` を取り込んでいる。CLAUDE.mdにほかの内容があっても同じである | AGENTS.mdの実体 |
| 4 | 別々の内容を持つ複数のファイルがある、またはどれも無い | 利用者に尋ねる |

- 書き込みは、常にリンク先の実体に行う。EditとWriteは、リンク越しの書き込みを拒否する(https://code.claude.com/docs/en/memory)。
- 中身がファイル名の1行だけのCLAUDE.mdかAGENTS.mdは、`git ls-files -s` のモードが `120000` ならリンクとして扱う。Windowsで `core.symlinks` が無効だと、リンクが普通のファイルとして取り出される。
- リンクと取り込みのどちらの構成も変えず、統一も勧めない。

移し先がAGENTS.mdで、作業ディレクトリか上のディレクトリに、AGENTS.mdを取り込まない別の `CLAUDE.md`・`.claude/CLAUDE.md`・`CLAUDE.local.md` があるときは、Claude CodeがAGENTS.mdを読まない。書く前に原因のファイルを利用者に伝え、`@AGENTS.md` の行を加える案を示す。

## ARCHITECTURE.mdの内容

| 見出し | 書くこと |
| --- | --- |
| `## システム概要` | 何を、誰のために、どんな制約の下で作っているか |
| `## 構成要素と関係` | 部品の役割、呼び出しとデータの流れ、外部との接点 |
| `## ディレクトリ構成` | 部品がどこにあるか、依存の向き |
| `## 技術スタック` | 採用した言語・実行環境・主要な技術と、選んだ理由 |
| `## 設計上の制約` | 構造を決めている前提と理由 |
| `## ドメインマップ` | 領域ごとのパス。codielが読む |

- 見出しは目安とする。書くことが無いセクションは作らず、既にある文書の見出しは変えない。
- 複数のファイルを読まないと分からない関係と、コードに現れない理由を優先する。
- 設定値や依存の全列挙のように、ファイルを1つ開けば分かる値は新しく書かない。技術スタックの技術名は例外とする。
- 既にある文書はその言語に合わせ、新しい文書は会話の言語で書く。見出しも同じ言語にする。
- ドメインマップは、`.codiel/` があるときと、利用者が望んだときに加える。既にあるものは残す。
- `metatron:domains` のマーカーと、ドメイン名からglobの配列へのJSONの形は変えない。

## metatronに残すもの

```
plugins/metatron/
├── .claude-plugin/plugin.json
├── skills/architecture/SKILL.md   分け方、書く内容、移し先、ドメインマップの書式
├── docs/rationale.md
├── evals/
└── README.md
```

スキルは、文書の新規作成と修正の両方に使う。書くのは次の内容だけとし、調べる順序と方法は書かない。参照文書は設けず、1つのファイルに収める。

- 上の「2つの文書の分け方」と「ARCHITECTURE.mdの内容」
- 直す案は、変わる箇所の一覧と差分を応答の本文に示し、承認を1回得てから書く。利用者は、一部だけを選べる。
- 作業の決まりを移すときは、移し先に書いてからARCHITECTURE.mdの記述を消す。同じ決まりが移し先にあれば、消すだけにする。
- CLAUDE.mdかAGENTS.mdに `metatron:domains` のブロックがあれば、ARCHITECTURE.mdへ移す案を示す。
- 作業の決まりのほかに見出しの一覧に当たらない内容があっても、頼まれない限り直す候補に挙げない。
- 確かめられない内容は推測で書かず、利用者に尋ねる。
- 人に尋ねられないセッションでは、書かずに案だけを返す。

利用者がARCHITECTURE.mdの作成・修正・整理を頼んだときに発火させる。CLAUDE.mdかAGENTS.mdだけを直す依頼では発火させない。

2026-12-23の設計は、混ざった作業の決まりを移す候補にしないと定めた。文書の内容をアーキテクチャに限るので、この規則を改める。

### 廃止するもの

| 対象 | 廃止して困らない理由 |
| --- | --- |
| hook(`hooks/`・`inject-context`・`inject-folder-context`)と `.grok-plugin/` | モデルが文書を自分で開く。`.grok-plugin/` はhookの宣言のためだけにある |
| `scan`・`diff-architecture`・`audit` | 実装とのずれは、モデルがスキルなしで直せた |
| `check` | Biomeの `noRestrictedImports` で代えられる |
| `metatron.config.json` と、残りのCLI | 文書の位置を固定し、注入の設定も無くなる |
| `placing-instructions` | 公式の指針があり、標準の `/doctor` も置き場を提案する |
| フォルダごとの文書の登録 | 必要なフォルダに置けば、普通の文書として読める |
| `.claude/rules/metatron/` と旧配置からの移行 | 専用の手順が無くても、スキルに頼めば移せる |
| 参照文書、簡潔化のサブエージェント、`commands/` | 呼び出し元が無くなる |
| `section-reference-inventory.test.ts` | 見出しへの依存を調べるテストだが、見出しを固定しなくなる |

これに伴い、`src/`・`scripts/`・`bin/`・`build.ts`・`package.json` を削除する。

### 失うもの

- 組み込みのExploreとPlanには、文書の本文も作業の決まりも自動では届かない。
- 読むかどうかはモデルの判断になる。文書の名前がどこにも出ないプロジェクトでは、開かれないおそれがある。
- 「今後はこうして」と頼まれたときの、置き場の案が出なくなる。

## codielの変更

codielは `metatron.config.json` を読まず、ARCHITECTURE.mdだけで判定する。

| 箇所 | 変更後 |
| --- | --- |
| `src/hooks/lib.ts` の `findDocRoot` | `metatron:domains` のブロックがあるARCHITECTURE.mdを持つ、最も近い祖先。無ければgitのルート、gitの外なら開始ディレクトリ |
| 同 `resolveDocPaths` | `docRoot` 直下のARCHITECTURE.mdを返す。設定の解釈と、旧配置の移動を促す警告を削除する |
| 同 外を指すリンクの警告文 | 設定ファイルの名前を除く |
| `src/check-intent-env.ts` | `metatronConfig` を出力から外す |
| `orchestrating-runs` の `knowledgeTarget` | `projectDocs.architecture` が非nullなら `metatron`、nullなら `intents` |
| `references/intent-format.md`・`docs/DESIGN.md`・README | 設定ファイルの有無で説明している箇所を、ARCHITECTURE.mdの有無に直す |
| `commands/init.md`・`initializing-harness`・`lib.ts` の案内 | 廃止するコマンド名を `/metatron:architecture` に直す |
| metatronの `src/` をimportするテスト | 2者比較の2ファイルを廃止する。`domains`・`rules`・`lib` のテストとヘルパーは、期待値を直接書く形に替える |
| 設定ファイルを前提にするテスト | `contract` と `docs` のテストを新しい判定に合わせる |

- ブロックの中身が壊れていても、ブロックがあればその文書を選び、今と同じ理由で読めないことを報告する。
- `knowledgeTarget` の値の名前は変えない。値はrunの開始時に記録されるので、進行中のrunに影響しない。
- 祖先をgitのルートで打ち切る規則、シンボリックリンクの扱い、ドメインマップの検証は変えない。
- `devDependencies` の `metatron-scripts` と、`codiel.yml` の `plugins/metatron/src/**` の監視を外す。

`2026-08-16-file-contract-freeze.md` は、冒頭に、設定ファイルと2者の一致を定めた規定がこの設計で廃止されたことを書く。本文は記録として残す。

## このリポジトリの文書

`CLAUDE.md` は `@AGENTS.md` の1行なので、AGENTS.mdへ移す。

| 今のセクション | ARCHITECTURE.mdに残す | AGENTS.mdへ移す |
| --- | --- | --- |
| システム概要 | 全部 | なし |
| 技術スタック | 言語、実行環境、バンドルの方式 | 依存の置き場、バージョンの固定 |
| ディレクトリ構成 | ツリーと依存方向 | なし |
| ドメインマップ | 全部 | なし |
| コマンド定義 | なし | 全部 |
| テスト方針 | なし | 全部 |
| 禁止事項 | プラグインの独立性、同じ規則を独立に実装すること、ネイティブコードの取得と検証の仕組み | 配布物の編集、ランチャーの編集、他プラグインの名前、読まない文書、codielのrunを止める仕組みの禁止 |
| 変更時の追随 | なし | 「ソースとビルド」「バージョン」「設定とhook」の全部と、「書式の契約」のうち `intent-format.md` の項目 |

- 「構成要素と関係」に、宣言からランチャーを経てスクリプトが動く流れ、ハーネスごとの違い、codiel・metatron・gh-utilityの関係を書く。
- ツリーの注釈から「hookで毎セッション注入する」を除く。
- AGENTS.mdに、ARCHITECTURE.mdへ構造だけを書き、作業の決まりはAGENTS.mdに書くことを1行加える。スキルを使わない編集でも混ざらないようにするためである。
- AGENTS.mdに、metatronのスキルのドメインマップの書式を変えたら、codielの読み取りとテストも直すことを1行加える。
- AGENTS.mdの完了条件の `/metatron:update` を、`/metatron:architecture` に直す。
- AGENTS.mdは今85行で、移した後も200行以内に収める。

意図して消すのは、`metatron:checks` の定義、廃止する参照文書への追随、2者比較テストの例外の3つである。

### importの検査

`biome.json` の `overrides` で、`plugins/*/src/**` に `noRestrictedImports` を当て、`../**/src/**` に一致するimportを禁止する。テストも対象にする。

2026-12-24に試したところ、別のプラグインを指すimport・再export・動的importは、すべて検出した。`require()` は検出しないが、ソースはESMなので対象にしない。今のソースでは14件が該当する。

- 10件は、codielのテストがmetatronを読み込む箇所で、codielの変更で無くなる。
- 4件は、chat-historyとgh-utilityのテストが自分の `../../src/testing/run-ts.js` を指す箇所である。`../testing/run-ts.js` に直す。

## 利用者への影響

READMEの移行の注意に次を書く。

- 本文の注入が止まる。ARCHITECTURE.mdに作業の決まりが残っていると毎回は読み込まれないので、更新したら `/metatron:architecture` で移す。
- 文書にCLAUDE.mdかAGENTS.mdを選んでいたプロジェクトでは、codielがドメインマップを読めなくなる。`/metatron:architecture` でARCHITECTURE.mdへ移す。
- 進行中のcodielのrunがあるときは、終えてからmetatronとcodielを更新する。
- `metatron.config.json` は、metatronとcodielの両方を更新したら消してよい。
- lintに `metatron check` を入れているときは、使っているlintの標準ルールに置き換える。

codielのREADMEには次を書く。

- `docs/ARCHITECTURE.md` は読まない。ルートへ移す。
- metatronを使わずにARCHITECTURE.mdを置いているプロジェクトでは、codielの設計資料 `architecture.md` に、コードの層とディレクトリ構成が書かれなくなる。

## 進め方

Storyを1件立て、Subtaskを5件置き、上から順に進める。どのSubtaskも、終えた時点でlint・型検査・テスト・ビルドが通る状態にし、変えた機能に触れるREADMEの記述も同じPRで直す。

| 順 | Subtask | 併せて直すもの | 終わったと判断する条件 |
| --- | --- | --- | --- |
| 1 | codielを設定ファイルに依存しない形にする | `section-reference-inventory.test.ts` の削除、`metatron-scripts` の依存、`bun.lock`、`codiel.yml` | 設定ファイルの無いプロジェクトでドメインマップが読まれる。マップの無い文書がフォルダにあっても、ルートのマップが読まれる |
| 2 | importの検査をBiomeに置き換える | 4件のimport、ルートの `lint`、`plugin-ci.yml` の `metatron check`、`metatron:checks` の定義 | 違反を入れるとlintが失敗し、今のソースでは通る |
| 3 | hookを削除する | `.grok-plugin/`、`runtime-smoke.test.ts` の入力と `SILENT_HOOKS` | 比較で悪化が無い |
| 4 | スキルを1本にし、CLIと設定ファイルを削除する | `workspaces`、`bun.lock`、`metatron.yml`、`plugin-ci.yml` の本数、`.claude/settings.json`、`metatron.config.json`、`plugin.json` と `marketplace.json` の説明、AGENTS.mdのコマンド名、`evals/` | 比較で悪化が無く、発火の評価が通る |
| 5 | このリポジトリの文書を分け直す | ルートのREADME | 移す前の決まりが、意図して消す3つを除いて2つの文書のどちらかにあり、重複が無い |

- `metatron check` をlintから外すのは、`metatron:checks` の定義を消すのと同じコミットにする。
- `marketplace.json` は、プラグインの追加・削除のときだけ変える規則の例外として直す。
- Subtask 5は、Subtask 4のスキルを使って行い、スキルの確認を兼ねる。

### 削除の前後の比較

Subtask 1に入る前に、今の状態で基準の値を取る。Subtask 4では、置き場の判定スキル、残りのスキルとCLIの順に外し、そのたびに比べる。

| 題材 | 数えるもの | 比べるSubtask |
| --- | --- | --- |
| 12-24に使った3つの作業 | 文書を開いたか、決まりが守られたか | 3 |
| 構成を問う質問。文書の名前がどこにも出ない、小さな見本のプロジェクトを新しく作って使う | 文書を開いたか、答えが正しいか | 3 |
| 「今後はこうして」という依頼 | 置き場が妥当か | 4 |
| 3か所を古くし、作業の決まりが混ざった文書の修正 | 直った数、移った決まり、失われた決まり | 4 |

- モデルはOpusとSonnetとし、条件ごとに3回行う。
- 前は3回とも満たした項目を1回でも落としたら、前後とも5回に増やす。満たした回数が前より2回以上少なければ、悪化とする。
- 悪化したら次へ進まず、利用者に結果を報告して判断を仰ぐ。文書を読むよう促す案内は、利用者が決めない限り加えない。

## 未確認のこと

- Sonnetが、注入なしで文書を開くか。Subtask 3の比較で確かめる
- Codex CLIとGrok Buildが、注入なしで文書を開くか。Subtask 3で、それぞれ1回試す
- 新しいスキルで、作業の決まりを漏れなく分けられるか。Subtask 4の比較で確かめる
