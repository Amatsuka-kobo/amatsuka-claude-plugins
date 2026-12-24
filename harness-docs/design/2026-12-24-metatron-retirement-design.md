# metatronを廃止し、ARCHITECTURE.mdを普通の文書にする

- 対象のプラグイン: metatron(廃止)と、ドメインマップを読むcodiel
- 2026-12-23の設計(`2026-12-23-metatron-document-target-and-language-design.md`)は、この設計ですべて置き換える

## 目的

ARCHITECTURE.mdを、作っているものの構造だけが書かれた普通の文書にする。作業の決まりはCLAUDE.mdかAGENTS.mdに置く。この状態は、専用のプラグインが無くても作って保てることを試験で確かめたので、metatronを廃止する。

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

どの試験も、metatronのhookとスキルを読み込まない `claude -p` で行った。1行目だけは、注入ありの条件とも比べた。

| 確かめたこと | 条件 | 結果 |
| --- | --- | --- |
| 注入が無くても文書を開くか | Opus、題材3つ、注入の有無で各2回 | 注入なしの6回すべてで開いた。判定できた決まりは、注入ありと同じく守られた |
| 実装とのずれを直せるか | OpusとSonnetで各1回。3か所をわざと古くした | どちらも3か所を直し、元からあった食い違いも見つけた |
| 既にある文書を分け直せるか | OpusとSonnetで各1回。1文で依頼した | どちらもAGENTS.mdを選び、失われた決まりは無かった。importの禁止など、構造とも決まりとも読めるものは残り、Sonnetはテストの置き方も残した |
| 新しいプロジェクトを始められるか | OpusとSonnetで各3回。metatronと無関係な見本で、`/init` の後に1文で依頼した | 6回とも、ARCHITECTURE.mdに作業の決まりが混ざらず、見本にあった6つの決まりがすべてCLAUDE.mdに入った |

- 上の3行はこのリポジトリのコピーで行った。AGENTS.mdに文書の名前があり、metatronの文書も読める状態だったので、手がかりになった可能性がある。3行目のOpusは、metatronの書式の文書を読んでいた。
- 4行目では、Sonnetの3回中2回で、CLAUDE.mdに `@ARCHITECTURE.md` が加わった。本文が毎回読み込まれるので、下の依頼文で防ぐ。

## 方式の比較

| 案 | 内容 | 利点 | 欠点 |
| --- | --- | --- | --- |
| A | 注入だけを外す | 変更が最も小さい | 標準機能と重なるスキルと、使われない設定が残る |
| B | 分け方の基準を持つスキル1本に絞る | 依頼文を知らない人も、同じ分け方で書ける | モデルが無しでもできた作業のために、プラグイン1つを保守する |
| C(採用) | プラグインを廃止し、分け方は2行の文で伝える | 保守が無くなり、どのハーネスでも同じ文書が使える | 分け方を、プロジェクトか個人の指示書に書く必要がある |

新しいプロジェクトの試験で6回とも分け方どおりの文書ができればC、混ざる回があればBと、試験の前に決めた。

## 決定事項

| 項目 | 決定 | 決めた人 |
| --- | --- | --- |
| 本文の注入 | 全てやめる | 利用者 |
| ARCHITECTURE.mdの内容 | 作っているもののアーキテクチャだけにする | 利用者 |
| 作業の決まりの置き場 | CLAUDE.mdかAGENTS.md | 利用者 |
| BとCの選び方 | 上の試験の結果で決める | 利用者 |
| ドメインマップ | `.codiel/config.json` へ移す | 利用者 |
| importの検査 | Biomeの標準ルールで行う | 設計者 |
| `knowledgeTarget` | 廃止し、ARCHITECTURE.mdの有無で決める | 設計者 |

CLAUDE.mdかAGENTS.mdを管理対象に選んでいるプロジェクトは無いので(2026-12-24、利用者に確認)、その移行は扱わない。

## 2つの文書の分け方

作業する人がいなくても成り立つ事実はARCHITECTURE.mdに、作業への指示はCLAUDE.mdかAGENTS.mdに書く。1つの決まりに両方が含まれるときは、事実と指示に分ける。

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

### プロジェクトの始め方

ルートのREADMEのmetatronの説明を、次の手順に置き換える。

1. `/init` でCLAUDE.mdを作る。
2. 上の2行を、プロジェクトのCLAUDE.mdかAGENTS.mdに書く。自分のプロジェクトすべてに当てるときは、`~/.claude/CLAUDE.md` に書く。
3. ARCHITECTURE.mdを書くよう頼む。コードがまだ無ければ、最初の設計が決まった後に頼む。
4. codielを使うなら、`/codiel:init` を実行する。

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
| `readDomainsResult` | `.codiel` を持つ最も近い祖先の `config.json` から `domains` を読む。Markdownのブロックを探す処理を削除する |
| 読めない理由 | `domains_missing`(ファイルかキーが無い)・`invalid_json`・`invalid_shape`・`read_error` の4つにする |
| 値の検証 | 今と同じ。`domains` の誤りで、`config` など、マップを使わないコマンドは止めない |
| `doc-paths` の出力 | 項目は変えない |
| `orchestrating-runs` §0の手順6 | 行5は `domains_missing`、行6は残りの3つで判定する |

- 行5では、`/codiel:init` でマップを作れることも案内する。
- run中は、hookがAIによる `config.json` の書き込みを止める。再開時に行6で修復を選んだときは、直す内容を示して利用者に書いてもらう。
- 新しいフォルダは、runが終わった後でマップに加える。

`/codiel:init` の手順2に、マップを作る項目を加える。

- `domains` が無ければ、プロジェクトのディレクトリから案を作り、承認を得て書く。
- ARCHITECTURE.mdに `metatron:domains` のブロックがあれば、その中身を案にする。ブロックは消さず、使われなくなったので消してよいことを完了報告に書く。
- コードがまだ無いか、利用者が断ったときは作らない。マップが無いことは、初期化の欠落に数えない。

### ARCHITECTURE.mdの位置と使い方

- 位置は、gitのルート直下のARCHITECTURE.mdに固定する。gitの外では、開始ディレクトリの直下とする。
- `metatron.config.json` の解釈、フォルダごとの文書の解決、旧配置からの移動を促す警告を削除する。
- リポジトリの外を指すリンクを読まない規則は残す。
- 使う目的は、レビューで実装との食い違いを見ることと、次の設計資料の判定の2つである。

`knowledgeTarget` は、値と `--knowledge-target` の引数を削除する。設計資料の `architecture.md` は、ルートにARCHITECTURE.mdがあれば実行時の構成だけを書き、無ければコードの層とディレクトリ構成も書く。進行中のrunのstateに残った値は読まない。

`check-intent-env` の出力からは、`metatronConfig` を外す。

### 文書とテスト

- 直す文書は、`orchestrating-runs` と `sub-contract.md`、`capturing-intent`、`initializing-harness`、`reviewing-diffs/references/doc.md`、`commands/init.md`、`intent-format.md`、`intent-common.md`、README、`docs/DESIGN.md` である。
- metatronの `src/` をimportするテストのうち、2者比較の2ファイルは廃止する。残りは期待値を直接書く。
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
| 変更時の追随 | なし | 「ソースとビルド」「バージョン」「設定とhook」の全部と、「書式の契約」のうち `intent-format.md` の項目 |

- 「構成要素と関係」のセクションを加え、宣言からランチャーを経てスクリプトが動く流れと、ハーネスごとの違いを書く。
- ツリーの注釈から、metatronによる管理と注入の説明を除く。
- AGENTS.mdに、分け方の2行を加える。
- AGENTS.mdの完了条件の `/metatron:update` の行は、「ARCHITECTUREに影響する変更をしたなら、`ARCHITECTURE.md` を直している」に替える。
- AGENTS.mdは今85行で、移した後も200行以内に収める。
- このリポジトリには `.codiel/config.json` が無いので、ドメインマップは移さずに消す。`/codiel:init` を実行するときに作る。

意図して消す決まりは、`metatron:checks` の定義、metatronの参照文書への追随、2者比較テストの例外、metatronの名前を書いてよいという例外の4つである。

### importの検査

`biome.json` の `overrides` で、`plugins/*/src/**` に `noRestrictedImports` を当て、`../**/src/**` に一致するimportを禁止する。テストも対象にする。

2026-12-24に試したところ、別のプラグインを指すimport・再export・動的importは、すべて検出した。`require()` は検出しないが、ソースはESMなので対象にしない。今のソースでは14件が該当する。

- 10件は、codielのテストがmetatronを読み込む箇所で、codielの変更で無くなる。
- 4件は、chat-historyとgh-utilityのテストが自分の `../../src/testing/run-ts.js` を指す箇所である。`../testing/run-ts.js` に直す。

## 失うもの

- 組み込みのExploreとPlanには、文書の本文も作業の決まりも自動では届かない。
- 読むかどうかはモデルの判断になる。文書の名前がどこにも出ないプロジェクトでは、開かれないおそれがある。
- 「今後はこうして」と頼まれたときの、置き場の案が出なくなる。
- 分け方の2行が無いプロジェクトでは、モデルは今ある書き方に合わせる。

## 利用者への影響

ルートのREADMEに、metatronを廃止したことと次の内容を書く。

- 本文の注入が止まる。ARCHITECTURE.mdに作業の決まりが残っていると毎回は読み込まれないので、「プロジェクトの始め方」の2行を使って分け直す。
- `metatron.config.json` は消してよい。
- lintに `metatron check` を入れているときは、使っているlintの標準ルールに置き換える。

codielのREADMEには、ドメインマップの置き場が変わったので `/codiel:init` を実行することを書く。実行しなくてもrunは始められるが、担当範囲を持たせずに進めるかを尋ねられる。

## 進め方

Storyを1件立て、Subtaskを5件置き、上から順に進める。どのSubtaskも、終えた時点でlint・型検査・テスト・ビルドが通る状態にし、変えた機能に触れるREADMEの記述も同じPRで直す。

| 順 | Subtask | 併せて直すもの | 終わったと判断する条件 |
| --- | --- | --- | --- |
| 1 | codielからmetatronへの依存を無くす | metatronの `section-reference-inventory.test.ts` の削除、`bun.lock`、`codiel.yml` | `config.json` の `domains` だけがあるプロジェクトで、担当範囲を持つrunを始められる。`plugins/codiel/` に、旧ブロックの移行とDESIGN.mdの経緯を除いてmetatronの名前が無い |
| 2 | importの検査をBiomeに置き換える | 4件のimport、ルートの `lint`、`plugin-ci.yml` の `metatron check`、`metatron:checks` の定義 | 違反を入れるとlintが失敗し、今のソースでは通る |
| 3 | このリポジトリの文書を分け直す | なし | 移す前の決まりが、意図して消す4つを除いて2つの文書のどちらかにあり、重複が無い |
| 4 | metatronのhookを削除する | `.grok-plugin/`、`runtime-smoke.test.ts` の入力と `SILENT_HOOKS` | 比較で悪化が無い |
| 5 | metatronを削除する | `marketplace.json`、`workspaces`、`bun.lock`、`metatron.yml`、`plugin-ci.yml` の本数、`.claude/settings.json`、`metatron.config.json`、ルートのREADME、AGENTS.mdの完了条件、開発用スキルの `evals/` | 比較で悪化が無い。`harness-docs/`・`docs/`・`.claude/context-maps/` などの記録と、上の移行の案内を除き、metatronの名前が検索で0件になる |

- 文書の分け直しは、hookの削除より先に行う。逆にすると、作業の決まりがどこからも毎回は読み込まれない期間ができる。
- `metatron check` をlintから外すのは、`metatron:checks` の定義を消すのと同じコミットにする。
- Subtask 3は、metatronのスキルを使わずに、分け方の2行をAGENTS.mdに書いた状態で行う。3から5の間も、metatronのスキルで文書を更新しない。
- Subtask 1では、開発用スキルのcodiel-abで、改修の前後のrunを比べる。

### 削除の前後の比較

Subtask 1に入る前に、今の状態で基準の値を取る。

| 題材 | 数えるもの | 比べるSubtask |
| --- | --- | --- |
| 12-24に使った3つの作業 | 文書を開いたか、決まりが守られたか | 4 |
| 構成を問う質問。文書の名前がどこにも出ない小さな見本のプロジェクトで行う | 文書を開いたか、答えが正しいか | 4 |
| 「今後はこうして」という依頼 | 置き場が妥当か | 5 |
| 作業の決まりが混ざった文書の分け直し。2行を渡して行う | ARCHITECTURE.mdに残った決まり、失われた決まり、`@` での取り込み | 5 |

- モデルはOpusとSonnetとし、条件ごとに3回行う。
- 前は3回とも満たした項目を1回でも落としたら、前後とも5回に増やす。満たした回数が前より2回以上少なければ、悪化とする。
- 悪化したら次へ進まず、利用者に結果を報告して判断を仰ぐ。文書を読むよう促す案内は、利用者が決めない限り加えない。

## 未確認のこと

- Sonnetが、注入なしで文書を開くか。Subtask 4の比較で確かめる
- Codex CLIとGrok Buildが、注入なしで文書を開くか。Subtask 4で、それぞれ1回試す
- 分け方の2行で、importの禁止などの残りと `@` での取り込みを防げるか。Subtask 5の比較で確かめる
- マーケットプレイスから消したプラグインが、導入済みの環境でどう扱われるか。Subtask 5の前に公式文書と実機で確かめ、必要なら外し方をREADMEに書く
