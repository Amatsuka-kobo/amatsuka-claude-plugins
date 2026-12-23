# あまつか Claude Plugins

あまつか工房産 Claude Code 用プラグインを管理・配布するための Marketplace です。
各プラグインを利用する前に、[利用規約](TERMS.md)をよく読み、これを必ず守ってください。

### 開発者へ

環境構築やその他開発手法などは[ここ](ONBOARDING.md)に記載してあります。

## 利用方法

ここには簡易的に利用方法を記載します。詳しくは[公式のドキュメント](https://code.claude.com/docs/ja/discover-plugins)を参照してください。

### JavaScript の実行環境のインストール

プラグインに同梱したスクリプトはバンドル済みの JavaScript なので、npm install などは要りません。
スクリプトを動かすために、Node.js 22 以上・Bun・Deno 2.9 以上のどれか1つを入れてください。
Windows では Git Bash は要らず、hook は PowerShell で動きます。

どの実行環境で動かすかは、環境変数 `AMATSUKA_JS_RUNTIME` に `node`・`bun`・`deno` のどれかを設定して選びます。未設定なら Node.js で動きます。
Claude Code では、`~/.claude/settings.json` の `env` に書くと、hook と MCP サーバーにも渡ります。

```json
{
  "env": {
    "AMATSUKA_JS_RUNTIME": "bun"
  }
}
```

ほかの値を設定すると、hook とスクリプトはエラーで止まります。

### Marketplace の追加

あまつか Claude Plugins のように、非公式コミュニティ産の Marketplace は以下のようにして Claude Code に追加することができます。

```bash
/plugin marketplace add <このリポジトリのURL>
```

### プラグインのインストール

Marketplace を追加後、このリポジトリにあるプラグインをインストールすることができます。

```bash
# プラグインの一覧を表示
/plugin

# プラグインをインストール
/plugin <plugin-name>

# スコープを指定してインストール
/plugin <plugin-name> --scope project
/plugin <plugin-name> --scope user
```

## Claude Code 以外のハーネスで使う

一部のプラグインは、Codex CLI・Grok Build・Antigravity でも使えます。Codex CLI 0.174.0・Grok Build 1.0.106・Antigravity 1.5.27 で確かめています。JavaScript の実行環境が必要な点と、`AMATSUKA_JS_RUNTIME` で選べる点は Claude Code と同じです。

### Codex CLI

```bash
# Marketplace を追加
codex plugin marketplace add Amatsuka-kobo/amatsuka-claude-plugins

# プラグインをインストール
codex plugin add <plugin-name>@amatsuka-claude-plugins
```

hook を持つプラグイン(native-japanese・guidepost・webcraft・metatron・pitcrew)は、信頼するまで hook が実行されません。インストールした後に `codex` を起動し、「Hooks need review」の画面で信頼してください。プラグインを入れ直すと、未信頼に戻ることがあります。

### Grok Build

```bash
# Marketplace を追加
grok plugin marketplace add Amatsuka-kobo/amatsuka-claude-plugins

# プラグインをインストール(--trust を付けないと、信頼の確認が出ます)
grok plugin install <plugin-name> --trust
```

### Antigravity

```bash
# プラグインを1つインストール
agy plugin install https://github.com/Amatsuka-kobo/amatsuka-claude-plugins/tree/main/plugins/<plugin-name>
```

- プラグインのフォルダまでの URL を渡してください。リポジトリの URL だけを渡すと、対応していないものを含めて、すべてのプラグインがインストールされます。
- 信頼の操作はありません。

### ハーネスごとに使えるプラグイン

| プラグイン | Codex CLI | Grok Build | Antigravity |
| --- | --- | --- | --- |
| gh-utility | ○ | ○ | ○ |
| basic-design | ○ | ○ | ○ |
| test-driven-development | ○ | ○ | ○ |
| prompt-smith | ○ | ○ | ○ |
| cogni-code | ○ | ○ | ○ |
| jevriel | ○ | ○ | ○ |
| native-japanese | ○ | ○ | × |
| GuidePost | ○ | ○ | × |
| webcraft | ○ | ○ | × |
| Metatron | ○ | ○ | × |
| Pitcrew | ○ | ○ | × |
| Raphael | × | ○ | × |

- ○ のプラグインにも、ハーネスによって欠ける働きがあります。native-japanese・GuidePost・webcraft・Metatron・Pitcrew・Raphael は、各プラグインの README の「対応するハーネス」に書いています。prompt-smith は、README の「`skill-creator` のスクリプト」に書いています。
- Antigravity の × は、hook の違いによります。Antigravity は、利用者の入力やサブエージェントの開始のイベントを持たず、ツールを通したまま文面を足す手段もありません。
- Raphael の Codex CLI の × は、コマンドの失敗を見分けられないためです。Codex CLI は、失敗したコマンドの終了コードを hook に渡しません。

次のプラグインは、Claude Code だけを対象にしています。

| プラグイン | 理由 |
| --- | --- |
| agent-policy・better-agentics | Claude Code のサブエージェントの仕組みと、セッションの開始時の注入を前提にしている |
| chat-history | Claude Code のセッションの記録の形式と、Stop の hook からのサブエージェントの起動を前提にしている |
| raziel | Claude Code のセッションの記録を集計する |
| Codiel・Prefetch | 移植の対象から外している |

## 配布プラグイン

**⚠注意⚠** 開発中ステータスのプラグインは破壊的変更を行う可能性があります。


| 名前              | 説明                                                                                                                | ステータス |
| --------------- | ----------------------------------------------------------------------------------------------------------------- | ----- |
| Codiel 👀🌿     | 変更ごとの intent 文書を起点に、設計・開発・テスト・PR起票・レビューを一気通貫で行うオーケストレーター                                                          | リリース   |
| Metatron 📜     | プロジェクトアーキテクチャを管理し、hook で毎セッション AI に注入するプラグイン                                                                             | 開発中   |
| agent-policy    | エージェント運用を最適化するプラグイン。Claude のモデル名で役割を固定する "claude" プロファイルと、プロジェクトの Agent 定義に付いた役割マーカーで委譲先を決める "custom" プロファイルを提供する | 開発中   |
| prompt-smith    | エージェントに渡すプロンプトの無駄を省き、AIが読んでより理解しやすく出力の品質を上げるプロンプト設計・改善・最適化のためのプラグイン                                               | 開発中   |
| jevriel         | TypeSafe AI の判断モデル Jev を利用し、分類・順位付け・主張の確認・操作の安全性評価とブラウザ・API の動作確認を行う MCP プラグイン                                    | 開発中   |
| native-japanese | 日本語の出力に翻訳調や決まり文句を避けて結論から書く規律をセッション開始時とサブエージェント起動時に注入し、コメントと文書は書き込んだ後に検査して直させ、AIが正しい日本語を書けるようにするプラグイン                                   | 開発中   |
| better-agentics | オーケストレーターが調査・設計・実装を自分で行い、レビュー・分担・行き詰まり・判断の相談のときだけ、サブエージェントへ委譲するプラグイン。委譲先は TypeSafe AI の Jev(任意)かオーケストレーターが選ぶ | 開発中   |
| webcraft        | Web システム開発のベストプラクティスを、frontend・backend・infra・data・security の5つのスキルとして提供し、メインセッションにもサブエージェントにも、作業の領域に合うスキルを読ませるプラグイン | 開発中   |
| cogni-code      | プラグイン1つで、PATH にある言語サーバー(LSP)に問い合わせ、診断の取得とシンボルの一括調査を行う MCP プラグイン。バックグラウンドのサブエージェントと、セッションの途中で作った worktree でも使える | 開発中   |
| chat-history    | チャットの履歴を保存・検索するためのプラグイン                                                                                           | リリース  |
| gh-utility      | GitHub関連のユーティリティスキル群                                                                                              | 開発中   |
| test-driven-development | テストを先に書いて失敗を確かめてから実装し、パスした後に構造を整えるテスト駆動開発の進め方を、エージェント向けのスキルで渡すプラグイン | 開発中   |
| basic-design    | 基本設計フェーズの成果物(図4種・API一覧・非機能要件)をブレインストーミングで作成するオーケストレーター付きツール群                                                      | 開発中   |
| Raphael         | 失敗を感染記録→抗体→発火時だけ注入へ変換し、広さ検査と効果フィードバックで質を選別して再発を防止するプラグイン                                                          | 開発中   |
| Prefetch        | ユーザー入力待ちの直前に、次に必要となる読み取り主体の作業をバックグラウンドで先行実行し、回答後の待ち時間を短縮するプラグイン                                                   | 開発中   |
| Pitcrew         | オーケストレーション実行中の成果物(diff・設計書・テスト結果)を .pitcrew/ のレビューキューへ逐次書き出し、人間の並走レビューを可能にするプラグイン                                 | 開発中  |
| GuidePost       | コミット範囲や PR の diff を、依存順に並べた AI 同行のコードリーディングツアーに変換し、読中の疑問をその場でセッションへ届ける                                            | 開発中   |
| raziel          | セッションの記録を集計し、hook・スキル・エージェント・指示書の量と利用の実績、指示どうしの矛盾と重複を示す                                                    | 開発中   |


各プラグインの詳しい説明は、それぞれのフォルダ内（`plugins/<plugin-name>/`）にあるREADMEを参照してください。

---

## 主力プラグイン

### Codiel 👀🌿

ユーザーの「やりたいこと」を聞き取り、それを起点に設計・開発・テスト・PR 起票・レビューを一気通貫で行う、Intent-Driven Development (Intent駆動開発) をフルサポートするプラグインです。設計書・実装計画書・intent 文書の執筆とテストコマンドの実行はオーケストレーターが自分で行い、テスト仕様・テストコード・実装・レビュー・E2E の実行は作業の単位に分け、単位ごとの入出力と書いてよい範囲を契約として渡します。単位を委譲するか、どの定義に委譲するかは、プロジェクトの運用方針(better-agentics・agent-policy など)に任せます。

変更ごとの intent とは別に、領域ごとの持続層(`docs/intents/domains/<領域>.md`)に目的と意図的な制約を残し、次の run の聞き取り・設計・レビューの前提にします。runの変更で古くなった持続層の記述は改訂・削除し、intentとdiscussの記録から判断できないときは人の承認を得ます。run で決まった設計は、データモデル・API 一覧・画面遷移などの種別ごとに `docs/intents/design/` の設計資料へ残します。basic-design の設計資料があるプロジェクトでは、`docs/intents/design/` の代わりに basic-design の成果物を更新します。課題とコードは、GitHub・GitLab・Backlog のどれにも置けます。課題とコードを別々のサービスに置くことも、コードを Cloudflare Artifacts に置くこともできます。どのサービスとも連携せずに、手元だけで進めることもできます。

Codiel を使って開発するには、`/codiel:init` で Codiel 専用の設定ファイル、.gitignore などの最低限のハーネスを構築することが前提になります。

`/codiel:run` で開発を始めます。Issue の番号(Backlog では課題キー)か URL、前回の run で作成された intent 文書のパス、やりたいことを書いた文を渡すことができます。文を渡すと、その文を原文として聞き取りを始めます。何も渡さない場合、何を達成したいか(TOBE)と、現在何が問題か(ASIS)の聞き取りが発生します。Issue の内容と聞き取りの内容から Intent 文書としてユーザーがこの run を通して何をしたいかを最初に確定させます。Intent 文書のドラフトは先にファイルへ書き、会話には要点とパスだけを示して承認を取ります。Claude が自分の判断で `/codiel:run` を起動し、依頼が README や設計書のような文書の作成・編集だけのときは、run を作らずに抜けて直接直します。run が書く文書・Issue・PR・コミットメッセージは、見出しも含めて会話で使っている言語になります。

実装はテスト駆動で進みます。利用者に見える失敗とデータを失う失敗は、起きたときの振る舞いを設計書に書きます。軽量な run と軽量のサブでは、intent の実装方針に書きます。テストのケースは、受け入れ基準か、この振る舞いを根拠にします。確定した仕様からユニットテストと E2E テストを先に書いて失敗を確かめ、そのテストに合格するように実装を行います。テスト仕様とテストコードは、ゲートの前に1回ずつレビューします。実装を終えた後は、保守性の観点でも1回レビューします。受け入れ基準に観測できる振る舞いの変化が無く、既存のテストを変える必要も、変更前の振る舞いを固定するテストを追加する必要も無いrunでは、テスト仕様とテストコードの作成を飛ばし、既存のテストで回帰を確かめます。PR のレビューの後の fix-loop は、review の所見を重大度によらずすべて直し、再レビューの所見は critical と high を直します。PRのレビューの観点は application・doc・security・generic の4つです。

run が止まっても、同じ state のまま `/codiel:run` で戻り先のフェーズから再開できます(1.2 までの try は廃止しました)。人と AI が run の規則に縛られずに会話して修正や Issue の起票をする adjust フェーズは、既定で無効です。環境変数 `AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE` を `1`・`true`・`on` にして作った run では、triage の後に adjust を行います。どのフェーズの途中でも、発言で adjust に割り込めます。1.2 で始めた run は 1.3 で続けられません。上げ方は [`plugins/codiel/README.md`](./plugins/codiel/README.md) の「以前の版からの移行」にあります。

`/codiel:run --workflow` で始めると、1つの要望を複数のサブ intent に分け、サブごとの設計・実装・レビューを Claude Code の Workflow ツールで並列に進めます。依存の無いサブは同時に進み、レビューを終えたサブから親ブランチへ入ります。すべてのサブが入った後に、親ブランチで全体のテストを行い、レビューします。PR のあるサービスと連携する run では、サブごとの PR と親 PR を作ります。

各フェーズの成果物は、人の承認と最後のレビューで確かめます。intent・discuss は人が承認し、design はレビューし、コードは review フェーズの4観点と fix-loop で確かめます。秘密情報の混入と取り消せない操作は、security 観点が差分の文脈を読んで所見にします。レビューの所見と修正の報告は、レビュー1回につき1件ずつのコメントにまとめてPRに投稿します。

runが順調に進む間に人が関わるのは、intentの承認・discuss・ベースブランチへのマージの3つです。それ以外の判断はClaudeが決め、選んだ案と理由を `.codiel/runs/<slug>/reports/decisions.md` に残します。レビューの所見を直すかどうかと、直さなかった所見をIssueに起票するかどうかもClaudeが決め、レビューの記録に残します。作業者が判断できずに返した問いなどは、先にアドバイザーのサブエージェントへ相談し、intentとdiscussの記録から答えが出ないときに人へ質問します。中断したrunの再開や、認証切れのように人の操作が必要な失敗でも確認します。確認する場面の一覧は [`plugins/codiel/README.md`](./plugins/codiel/README.md) の「人に確認する場面」にあります。

※ Codiel とは、Code + el（ヘブライ語で神を意味する、大天使の名前に付く接尾辞）の造語です。天使（👀🌿）が嬉々としてコーディングする様をイメージしています。

### Metatron 📜

プロジェクトアーキテクチャの文書を管理するプラグインです。

- プロジェクトアーキテクチャ: `ARCHITECTURE.md`(ディレクトリ構成・禁止事項・テスト方針を含む)

ARCHITECTURE の本文は、SessionStart hook が CLI の絶対パスと更新の案内に続けて毎セッション注入し、SubagentStart hook がサブエージェントにも注入します。`CLAUDE.md` に Metatron 用の行は要りません。コーディング規約などのプロジェクトの規約は、Metatron の管理外で `CLAUDE.md` に書きます。

AI による上記文書への書き込み口を CLI に一本化し、書式の検証と差分の承認を機械的に保証します。直接編集は PreToolUse hook が拒否し、CLI の絶対パス付きで正しい書き込み口へ案内します。

`/metatron:init` でコードベース解析を行い、ルートに ARCHITECTURE.md を生成します。フォルダ専用の文書は、そのフォルダで Claude Code を起動して init すると作れます。init はそのフォルダを独立した docRoot にするかを尋ね、独立させるときはそのフォルダに `metatron.config.json` を置きます。親の `paths.architecture` への登録は、親の `/metatron:update` でフォルダの文書を名指しして行います。

`/metatron:update` は現行コードとの乖離を検出して更新します。フォルダの文書があるときは、どの文書を直すかを選べます。旧バージョンの rules(`.claude/rules/metatron/`)が残っていれば、ARCHITECTURE と `CLAUDE.md` への移行も行います。0.6 までの配置(`docs/ARCHITECTURE.md` や `paths.architecture` で指定した場所)の文書は、ルートに正本が無ければルートへ移し、正本があればフォルダの文書として残すか正本にまとめるかを選ばせます。拡張子が `.md` でないファイルは移しません。`CLAUDE.md` に残った `@ARCHITECTURE.md` の行と、移した後に指す先が無くなった @行は消します。

コードベースの解析と乖離の検出は、`.gitignore` などで git の ignore に当たるファイルとディレクトリを走査しません。

`/metatron:audit` は既存の文書を書式と執筆規律の現行の規定に照らして監査し、合わない箇所を書き直します。CLAUDE.md との重複や設定ファイルの写しのような削れる内容も洗い出し、200 行の目安を超えたら知らせます。

3 つのコマンドは、箇条書きが 7 項目を超えるセクションを、作業の対象ごとに `###` の小見出しで分けます。起草した草案は、サブエージェントが削る行と縮める行の一覧を返し、AI が採った分だけを当てて短くします。草案は小見出しごとに、何が変わるかの 1 行の要約・現行との差分・確認してほしい点の順で示し、書き込みの承認を得ます。承認は小見出しごとに 1 回です。書き込む前に CLI の差分を承認済みの文面と照合し、食い違ったセクションだけ承認を取り直します。小見出しの構成が変わるセクションは、セクション全体を 1 つの差分で示します。

`## 禁止事項` に `metatron:checks` の定義を添えると、`metatron check` が ECMAScript の相対パスの import の禁止を LLM なしで検査し、違反をファイルと行番号つきで返します。`bun run lint` などに組み込めます。

「今後はこうして」「覚えておいて」と頼まれたときは、`placing-instructions` スキルが CLAUDE.md・rules・スキル・hook・memory・ARCHITECTURE のどこに置くかを判定して案を示します。

この文書の正本は常にルートの `ARCHITECTURE.md` です。ルートの `metatron.config.json` の `paths.architecture` に、フォルダごとに置く `ARCHITECTURE.md` を挙げられます。既定値は無しです。挙げた文書の本文は、そのフォルダのファイルを Read・Write・Edit・NotebookEdit・Bash で扱うときに PreToolUse hook が注入します。

※ Metatron とは、神の記録を司り人の行いを書き留める天の書記天使の名前です。

### Codiel / Metatron の関係

この 2 つのプラグインは連携することができます。(それぞれ独立して使用することも可)

Codiel は、intent をまたいで効き続ける意図的な制約と、run で起きた失敗の記録を、intent の持続層に残します。Metatron の有無によらず、すべての run で残します。

Metatron も Codiel が無いところで、ARCHITECTURE を管理するプラグインとして単体でハーネス資産を提供します。

Metatron を併用した Codiel は、システム概要・ディレクトリ構成・禁止事項・テスト方針を含むプロジェクト知識をもって効率的かつ安全に開発を進められます。

2つのプラグインは、プラグインの生成ファイル(ARCHITECTURE / intent 文書)とコンテキストで相互補完を行います。

---

## 準主力プラグイン

### agent-policy

Claude Code を使う時のエージェント運用を最適化するプラグインです。モデル別役割分担・大まかな設計/実装フロー・並列原則をスキルとして配布します。

#### カスタムエージェント

14種類の役割を定義し、それぞれを `/agent-policy:setup-agents` でプロジェクト定義のエージェントとして作成します。

Claude モデルだけの `claude` プロファイルと、GPT / Grok を含めた `custom` プロファイルを提供します。`custom` プロファイルで利用するモデルは、`/agent-policy:setup-agents` がプロキシーサーバーの `/v1/models` の実応答から選びます。

各エージェントはプロジェクトの状況や用途によって中身を編集でき、同じ役割定義を複数用意することも可能です。(観点毎の実装エージェントなど) 同じ役割の定義を複数置くと、オーケストレーターが依頼内容に合う定義を委譲のたびに選びます。既存定義がある状態で `/agent-policy:setup-agents` を実行すると、差分を確認したうえで利用者が加えた編集を保持できます。

#### 規律の要点

- 規律が求めるレビューは、設計書・実装計画書を書いた後の暗黙知の抽出だけです。
- 仕様を文書に固定できない複雑な実装は、委譲先のモデルがオーケストレーターと同じときに限り、fork で会話の文脈ごと渡します。
- 他のプラグインのスキルやコマンドが定める手順(外側の手順)とは両方に従い、両立しないときだけ外側の手順を優先します。Claude が自分から読み込んだスキルも外側の手順に含みます。
- ultracode の指定か、Workflow ツールの使用を求められたときは、作業を Workflow に移します。スクリプトで起動する委譲先は、規律で決めます。
- 生成する定義には、レビューの役割の 1 時間のキャッシュ(`experimental.cacheTtl: 1h`)と、CLAUDE.md を読み込まない設定(`omitClaudeMd`、推奨は暗黙知の抽出の役割だけ)が入ります。

#### 環境変数

環境変数 `AMATSUKA_AGENT_AUTO_INJECTION` にプロファイルを指定することで、SessionStart hookで規律スキルを使用するように促すことができます。 `none(規定値)` / `claude` / `custom` から選んでください。

hook とスクリプトは、環境変数 `AMATSUKA_JS_RUNTIME` で Node.js・Bun・Deno のどれで動かすかを選べます。未設定なら Node.js です。

### prompt-smith

AI が読み手となる指示書(CLAUDE.md・SKILL.md・コマンド定義・Agents 定義・`references/` 配下の文書・他)を、無駄なく理解しやすい形に設計・改善するプラグインです。

スクリプトは、環境変数 `AMATSUKA_JS_RUNTIME` で Node.js・Bun・Deno のどれで動かすかを選べます。未設定なら Node.js です。

AI 向け指示書の作成・改善は `prompt-smith`、スキルとコマンド定義の作成・description の評価・改善は `skill-creator`、Agent 定義の作成・検証は `agent-creator` が担当します。

`skill-creator` は、スキルの発火測定と description の改善ループ機構を持ち、CLI 組み込みのスキルだけが同席する隔離された一時環境で実行します。

### jevriel

TypeSafe AI の判断モデル Jev を Claude Code から使う MCP プラグインです。全 11 ツールを提供します。

Claude Code のほか、Codex CLI・Grok Build・Antigravity からも使えます。MCP サーバーは、環境変数 `AMATSUKA_JS_RUNTIME` で Node.js・Bun・Deno のどれで動かすかを選べます。未設定なら Node.js です。

判断系のツールで分類・順位付け・主張の確認・操作の安全性評価を行い、ブラウザ系・API 系のツールで動作確認を支援します。API 系のツールは OpenAPI 文書からの操作の列挙と値埋めにも対応します。

利用には、環境変数 `TYPESAFE_API_KEY` にTypeSafe AI の API キーを設定する必要があります。料金や提供状況は公式情報を確認してください。

### native-japanese

日本語で書く出力に、翻訳調や決まり文句を避けて結論から書く規律を渡すプラグインです。

Claude Code のほか、Codex CLI と Grok Build でも使えます。届く働きはハーネスごとに違い、プラグインの README に表があります。

規律の本文は、セッションの開始時、`/clear` でコンテキストをリセットしたとき、`/compact` でコンテキストを圧縮したときにコンテキストへ加えます。サブエージェントにも、起動時に同じ本文を加えます。文書のファイルを読んだ後には、文書の語の置き換え方を示す文を加えます。会話の返答・コードコメント・コミットメッセージ・文書のすべてが対象です。

敬体と常体などの口調を別の指示で決めている場合は、下のモードを選んだときを除き、その項目だけ別の指示が優先されます。

環境変数 `AMATSUKA_JAPANESE_MODE` で、会話の口調を `normal`(既定)・`business`(くだけた形を使わない敬体)・`friendly`(タメ口)から選べます。`business` と `friendly` は、`CLAUDE.md` や output style の口調の指定より優先するよう注入文で伝えます。ほかの指示が自分を最優先と定めていると、モードの口調にならないことがあります。一覧に無い値は `normal` になります。

コード内のコメントと文書は、Write・Edit などで書き込んだ直後に形態素解析と規律に従って検査し、規律違反が見つかれば差し戻して書き直させます。文の組み立ての検査に使う形態素解析の辞書(約 13MB)は、初回のセッション開始時に取得します。

### better-agentics

オーケストレーターが調査・設計・実装を自分で進め、レビュー・作業の分担・行き詰まり・判断の相談の 4 つの場面でだけサブエージェントへ委譲するプラグインです。

委譲先は 14 の役割の選択基準をもとに選びます。`TYPESAFE_API_KEY` を設定すると TypeSafe AI の判断モデル Jev が選び、オーケストレーターは「いつ委譲するか」だけを判断します。キーが無いときは、オーケストレーターが候補と選択基準を見て選びます。

環境変数 `AMATSUKA_AGENT_ENABLE_ORCHESTRATION=1` を設定すれば、定義を作らなくても、役割ごとのモデルと effort で `general-purpose` に委譲します(Standard Agent モード)。定義を調整したい役割と、使わない役割は `/better-agentics:setup` で決めます。定義を作った役割は、その定義で起動します(Custom Agent モード)。会話の文脈が要る分担は、fork か自分で行います。作業の単位が 2 つ以上あれば、書き込むファイルが重ならず、互いの成果を待たず、2 件以上のファイルを書く単位を並列に分担します。単位が別々のブランチに属すときは、単位ごとに worktree を作って委譲し、委譲先が PR の作成まで行います。ultracode の指定か、Workflow ツールの使用を求められたときは、作業を Workflow に移し、スクリプトで起動する委譲先を `pick-delegate` で決めます。agent-policy の自動注入(`AMATSUKA_AGENT_AUTO_INJECTION`)とは同時に使えません。

### webcraft

Web システム開発のベストプラクティスを、領域ごとのスキルとして提供するプラグインです。スキルは frontend・backend・infra・data・security の5つで、言語・フレームワーク・クラウド事業者を問いません。

セッションの開始時とサブエージェントの起動時に、5つのスキルの一覧と読み方を短い案内文として注入します。エージェントは、変更またはレビューする対象から領域を判定し、当たる領域のスキルだけを読みます。領域ごとの Agent 定義を作らなくても、どのエージェントも同じ規律で作業できます。

規律のうち文末に `(既存より優先)` とあるものは、新しく書くコードと動きを変えるコードで、既存のパターンに反していても守ります。それ以外の規律は、既存のパターンと食い違うときに既存へ合わせ、食い違いを報告します。

### cogni-code

言語サーバー(LSP)に問い合わせて、コードの診断とシンボルの情報を返す MCP プラグインです。読み取り専用の9つのツールを提供します。

Claude Code のほか、Codex CLI・Grok Build・Antigravity からも使えます(Antigravity は 0.2.3-dev で未確認)。MCP サーバーは、環境変数 `AMATSUKA_JS_RUNTIME` で Node.js・Bun・Deno のどれで動かすかを選べます。未設定なら Node.js です。

言語ごとの LSP プラグインを入れなくても、プラグイン1つで、PATH にある言語サーバーを使えます。18の言語サーバーの定義を内蔵し、設定ファイルで追加できます。言語サーバー自体は同梱しないので、利用者が導入します。

`diagnostics` は、編集した後のファイルに型エラーが残っていないかを返します。`inspect` は、シンボルの型・定義・参照・実装を1回の呼び出しで返します。バックグラウンドのサブエージェントからも、セッションの途中で作った worktree のファイルにも使えます。

受け入れ試験に通った言語サーバーは、`tsc`(TypeScript 7)・`typescript-language-server`・`vtsls`・`pyright`・`bash-language-server` の5つです。言語サーバーはワークスペースのコードを実行することがあるので、信頼できないリポジトリでは使わないでください。

---

## ユーティリティープラグイン

### chat-history

セッション記録をドキュメントに残して「過去に何をしていたか」を把握できるようにし、再開や参照を容易にするプラグインです。

### gh-utility

GitHub への起票・Issue 分解・Issue 整理など、GitHubでの開発業務を包括的に支援するためのプラグインです。Issue 分解では、1つのタスクとしてまとまり、子 Issue 同士の作業内容が重ならず、依存のできるだけ少ない単位で切ります。人間が AI を使わずに作業したときの時間で上限8時間を目安にし、まとまったタスクは時間を理由に分けません。CLAUDE.md などの指示が「Story は子 Issue に分解する」と定めていれば、起票した親 Issue をそのまま Issue 分解に引き継ぎ、子 Issue を親の Sub-issues としてリンクします。Issue やコメントは、情報を落とさず簡潔に書く執筆規則に従って書きます。関連する画像は、`gh --attach` か、ブラウザを操作できるツールで本文に載せます。GitHub Enterprise Cloud(`*.ghe.com`)のリポジトリにも対応します。

### basic-design

ER 図、シーケンス図、システム構成図、画面遷移図、API 一覧、非機能要件を整理するなど、基本設計を包括的に支援するためのプラグインです。API 一覧と非機能要件の文書は、情報を落とさず簡潔に書き、書き終えた後に抜け・正確さ・規律の 3 点を確認してから提示します。設計のたたき台を初めて作るところまでを担い、生成した資料はその後自由に編集できます。

### test-driven-development

テスト駆動開発の進め方を、スキル(`test-driven-development:tdd`)で渡すプラグインです。機能の追加・変更やバグ修正を依頼すると、テストを先に書いて失敗を確かめてから実装し、パスした後に構造を整えて再実行します。バグ修正では不具合を再現するテストを、テストの無い既存コードでは現状の振る舞いを記録するテストを先に書きます。変更する箇所の既存のコードとテストが今回の変更と重複するときは、変更の前に整えます。見た目だけの調整や設定値だけの変更には当てません。

---

## 実験的なプラグイン

### Raphael

失敗や差し戻しを感染記録として蓄積し、蒸留した抗体を発火条件に一致した操作へだけ注入する、再発防止プラグインです。抗体を作る際は trigger の広さを検査して広すぎるものを拒否し、注入後の再発(misses)を数えて効いていない抗体を候補として提示します。AI に同じ失敗を繰り返させないようにする仕組みを提供します。

### Prefetch

設計承認や質問回答などでユーザーの入力を待つ間に、「承認後に高確率で必要になる読み取り主体の作業」をバックグラウンドで投機的に先行実行するプラグインです。
回答が届いた時点で有効な成果だけを回収して即利用し、外れた予測は破棄します。

※ 外れた予測分のトークンはちゃんと消費するので注意！

### Pitcrew

オーケストレーション実行中の成果物(diff・設計書・テスト結果)を .pitcrew/ のレビューキューへ逐次書き出し、人間の並走レビューを可能にするプラグインです。

hook と `/pitcrew:serve` は、環境変数 `AMATSUKA_JS_RUNTIME` で Node.js・Bun・Deno のどれで動かすかを選べます。未設定なら Node.js です。

### Guildpost

コミット範囲や PR の diff を、依存順に並べた AI 同行のコードリーディングツアーに変換し、読中の疑問をその場でセッションへ届けるプラグインです。ユーザーが AI の変更に対する理解を深めるのに役立ちます。

### raziel

プロジェクトのセッションの記録を集計するプラグインです。hook の注入・スキル・エージェント・指示書について、読み込まれた量と使われた実績を示します。プラグインを増やして毎ターンのコンテキストが膨らんだときに、外す候補を探すのに使います。`/raziel:usage` で報告を出し、使われなかったプラグインや、同じ本文を繰り返し注入している hook を、無効にする方法と一緒に示します。`/raziel:conflicts` は、hook の注入文・output style・指示書・MCP サーバーの指示を比べ、互いに矛盾する指示と重複する指示を、解消の案と一緒に挙げます。使い方は `plugins/raziel/README.md` にあります。
