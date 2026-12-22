# agent-policy

Claude Code を使うときのエージェント運用方針を、スキルとして配布する Claude Code プラグインです。

モデル別または役割別の担当表、設計/実装フロー、差し戻しの経路、並列原則を定めます。Claude モデルだけで完結するプロファイルと、プロジェクト固有の Agent 定義を使う custom プロファイルを選べます。`AMATSUKA_AGENT_AUTO_INJECTION` を設定すれば、任意のプロジェクトへ同じ運用を持ち込めます。

## 動作要件

方針スキル自体に依存はありません。

SessionStart フック・delegation gate・`/agent-policy:setup-agents` のスクリプトは、Node.js(22 以上)・Bun・Deno(2.9 以上)のどれでも動作します。どれを使うかは環境変数 `AMATSUKA_JS_RUNTIME` で選び、未設定なら Node.js を使います。

- 選んだ実行環境は、Claude Code を起動するプロセスの PATH に入れてください。mise で入れたときは、mise を有効にしたシェルから Claude Code を起動します。
- Windows では、実行環境を `.exe` で入れてください(公式のインストーラーか、mise の既定の形)。npm で入れた `.cmd` の形は使えません。
- Windows では、Git Bash が無いときに PowerShell で起動する作りです。Git Bash の無い Windows の Claude Code 本体では、まだ確かめていません。サンドボックスの中の PowerShell ツールからは、スキルのスクリプトを起動できません。
- `AMATSUKA_JS_RUNTIME=bun` では、プロジェクトの `package.json` か `tsconfig.json` が壊れていると、Bun の解析のエラーが標準エラーに出ます。動作は変わりません。
- 実行ポリシーに従わせる設定(`CLAUDE_CODE_POWERSHELL_RESPECT_EXECUTION_POLICY=1`)で、実行ポリシーが Restricted か AllSigned だと、PowerShell ツールからスキルのスクリプトを起動できません。

Claude Code 本体は実行環境を同梱しないため、未導入の場合は別途インストールしてください。

## 導入

Claude Code で Marketplace を追加します。

```text
/plugin marketplace add https://github.com/Amatsuka-kobo/amatsuka-claude-plugins
```

Marketplace から `agent-policy` をインストールします。

```text
/plugin agent-policy
```

プロジェクト単位またはユーザー単位で導入する場合はスコープを指定します。

```text
/plugin agent-policy --scope project
/plugin agent-policy --scope user
```

## プロファイル

環境変数 `AMATSUKA_AGENT_AUTO_INJECTION` の値を trim・小文字化して判定し、SessionStart フックがセッション開始時の方針を注入します。通常使う値は `none`、`claude`、`custom` の 3 つです。

| 値 | プロファイルと注入内容 |
| --- | --- |
| `none` または未設定 | 方針スキルと役割マーカーの対応表を注入しません。 |
| `claude` | `agent-policy:claude-model-policy` を注入します。役割の一覧は共通規律にあり、その「Claude モデル」列で役割を固定します。Agent 定義のセットアップは不要です。 |
| `custom` | プロジェクトの役割マーカー付き Agent 定義を検査します。構成が成立すれば、`agent-policy:custom-policy` と役割マーカーの対応表を注入します。 |

`custom` では、役割マーカー付き定義の外部モデルがプロキシの `/v1/models` に実在することを検証します。すべて存在すると確認できた場合は `custom-policy` と対応表を注入します。役割マーカー付き定義が無い、モデルが見つからない、または照会に失敗した場合は、セッション全体を `claude` プロファイルへフォールバックし、その理由を起動時に通知します。

自動注入を使わない場合は、CLAUDE.md に方針スキルへ従う旨を直接書けます。たとえば custom 構成では、次のように書きます。

```markdown
- 最初に `agent-policy:custom-policy` スキルを使用する。スキルの規律に従う。
```

## 環境変数

| 変数名 | 用途 | 既定値 |
| --- | --- | --- |
| `AMATSUKA_AGENT_AUTO_INJECTION` | 注入プロファイルの選択(`none` / `claude` / `custom`) | 未設定(`none` と同じ) |
| `AMATSUKA_JS_RUNTIME` | hook とスクリプトを動かす実行環境(`node` / `bun` / `deno`)。それ以外の値ではスクリプトを起動しない | 未設定(`node` と同じ) |
| `ANTHROPIC_BASE_URL` | custom 構成の外部モデルを照会するプロキシのベース URL | 未設定 |
| `ANTHROPIC_AUTH_TOKEN` | `/v1/models` 照会の Bearer 認証トークン | 未設定 |
| `ANTHROPIC_API_KEY` | Bearer トークンが無い場合の `/v1/models` 照会用 API キー | 未設定 |
| `AMATSUKA_AGENT_DELEGATION_GATE` | delegation gate の有効化 | 未設定(無効) |
| `CLAUDE_CODE_SUBAGENT_MODEL` | Claude Code が全サブエージェントへ適用するモデル | 未設定 |

`CLAUDE_CODE_SUBAGENT_MODEL` を設定すると、Agent 定義の frontmatter にある `model` より優先されます。定義ごとに選んだモデルを使う場合は設定しないでください。

`effort` も同様です。環境変数 `CLAUDE_CODE_EFFORT_LEVEL` と設定 `maxEffortLevel` は、Agent 定義の frontmatter にある `effort` より優先されます。

### 役割の設定を上書きする環境変数の警告

方針を注入するとき(`claude`・`custom`・custom の旧値)、SessionStart は次の環境変数を見つけると警告の文を足します。方針の注入は止めません。`none` と未設定では警告しません。

| 変数 | 警告する条件 | 起きること |
| --- | --- | --- |
| `CLAUDE_CODE_SUBAGENT_MODEL_FORCE` | 空・`0`・`false` 以外 | 全サブエージェントが同じモデルで動き、役割ごとのモデル(外部ベンダーの定義を含む)が使われません |
| `CLAUDE_CODE_EFFORT_LEVEL` | 空でない値 | 役割ごとの effort が使われません |
| `FORCE_PROMPT_CACHING_5M` | 空でない値で、`experimental.cacheTtl: 1h` を書いた定義がある | レビュアーの 1 時間のキャッシュが効きません |
| `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL` | `5m` で、`experimental.cacheTtl: 1h` を書いた定義がある | 同上 |

- `CLAUDE_CODE_SUBAGENT_MODEL` だけの設定は警告しません。定義と呼び出しの `model` が勝つためです。
- 設定ファイルの `env` に書いた変数も、SessionStart のフックから見えます。
- 設定ファイルの `maxEffortLevel`・`subagentPromptCacheTtl`・`availableModels` と、組織の effort の上限は検出しません。
- サブスクリプションの使用クレジットを消費している間は、1 時間のキャッシュの指定が無視されます。これも検出しません。

### プロキシを使う custom 構成

外部モデルの実在を検証する custom 構成では、`ANTHROPIC_BASE_URL` がフックの実行環境から見える必要があります。シェル環境に設定した値がフックへ継承されることは実測で確認しています。プロジェクトごとに固定したい場合などは、Claude Code の `settings.json` / `settings.local.json` の `env` に置くこともできます。プロジェクト単位では、そのプロジェクトの `.claude/settings.json` に書きます。

```json
{
  "env": {
    "AMATSUKA_AGENT_AUTO_INJECTION": "custom",
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:8317"
  }
}
```

`/v1/models` の照会では、`ANTHROPIC_AUTH_TOKEN` を `Authorization: Bearer` として最初に使います。これが無い場合は `ANTHROPIC_API_KEY` を `x-api-key` として使い、どちらも無い場合は無認証で 1 回試行します。これらの認証変数はいずれも必須ではありません。

外部モデルの検証が必要な custom 構成で `ANTHROPIC_BASE_URL` が無い場合、照会は行われず、セッションは claude プロファイルへフォールバックします。この理由は起動時に通知されます。`AMATSUKA_AGENT_AUTO_INJECTION` に未知の値を設定した場合も、方針は注入されず、値が未知である旨を通知します。

## 役割を選んで自分の定義を作る

`agent-policy:setup-agents` は、custom プロファイルで使う Agent 定義を、実在するモデルと役割からまとめて作る対話ウィザードです。claude プロファイルはセットアップ不要です。custom プロファイルを使う場合は、プロジェクトの `.claude/agents/` に定義を生成してください。

```text
/agent-policy:setup-agents
```

対話モードでは、会話の使用言語を確認した後、`/v1/models` を照会して実在する外部モデルと Claude enum を候補にします。既存定義の役割被覆を確認し、作るモデル・役割・定義名・ベンダーを選んで差分を確認してから生成します。モデルと役割の組合せは拘束しません。推奨から外れる組合せは警告として表示されます。

プロキシを照会できない場合も、Claude enum と推奨モデルの既定エイリアスから定義を生成できますが、外部モデルの実在は保証されません。次の SessionStart で検証できるようになったときに、不在のモデルは検出されます。

日本語と英語の役割断片は同梱されています。それ以外の言語では `.claude/agent-policy/roles/<lang>/` に英語の雛形を作り、翻訳してから生成します。

MCP サーバーの検出には `claude mcp list` を使い、接続済みまたはキャッシュ済みのサーバーだけを候補にします。WebSocket 経由の MCP サーバーは検出対象外です。読み取り役割へ MCP を付ける場合は、外部状態を変更するツールを `disallowedTools` へ入れる案を確認してから生成します。

MCP は既定で全役割に付与します。読み取り役割には、書き込み系ツールを `disallowedTools` に入れて付与します。

### 既存定義の点検

setup-agents を再実行すると、生成の前に役割マーカー付きの既存定義を点検します。役割に許可されていない組み込みツール(`Agent` など)と、廃止済みの役割 ID を宣言する定義を一覧にし、定義ごとに直すかどうかを確認します。新規に作る役割では、役割ごとにモデル・定義名・MCP サーバーを尋ねます。

既存定義が担っている役割は、既定名とは違うファイル名でも、その定義を作成先にして再生成します。同じ役割を 2 件以上の定義が担っているときは、どれを再生成するかを尋ねます(`--yes` では再生成せず報告します)。

再生成では、既存定義の description と前置き(最初の見出しより前の本文)を既定で保持します。生成した定義には、書き込んだ description と前置きのハッシュを `agent-policy-description-hash` / `agent-policy-preamble-hash` として記録し、役割の断片の更新で内容が変わったときだけテンプレートへの置き換えを勧めます。置き換えるものは `--replace description,preamble` で指定します(`--merge` が必要で、`--recommended` とは併用できません)。

点検で直すと決めた定義は、次の 2 つの操作で frontmatter の 1 行だけを書き換えます。他の行は変わりません。どちらも `--dir` だけを受け付け、`--scope` と `--lang` は受け付けません。

```bash
# tools 行から指定したツールを外す。--tools '*' は、tools 欄の無い定義に役割の既定ツールの行を足す
agent-policy-run setup-agents.mjs --prune-tools --name <定義のファイル名> --tools Agent
# agent-policy-role 行を指定した役割 ID の並びに置き換える。--roles の代わりに --clear-roles を渡すと行を消す
agent-policy-run setup-agents.mjs --rewrite-roles --name <定義のファイル名> --roles code-review
```

`--prune-tools` が扱うのは、`tools` が 1 行のカンマ区切りで書かれた定義だけです。block 配列・flow 配列・引用符や括弧や `#` を含む定義と、同じキーが複数行ある定義は書き換えず、手で直す箇所として報告します。`--rewrite-roles` は、廃止済みの ID と解決できない ID を受け付けません。改行コードが CRLF の定義は、点検と書き換えの対象外です。

`AMATSUKA_AGENT_AUTO_INJECTION=custom` で定義の検証が成立したセッションでは、生成後に CLAUDE.md へ方針の読み込みを追記する必要はありません。未設定・`none`・未知の値では自動注入されないため、必要に応じて「[プロファイル](#プロファイル)」の例を CLAUDE.md へ書けます。`claude` で生成した custom 定義を役割マーカーから使いたい場合は、環境変数を `custom` に変更してください。

`--yes` を渡す非対話モードでは、既存定義から役割に許可されていないツールを確認なしで外してから、`--recommended` により役割ごとに 1 定義ずつ保持マージ生成します。全ツール継承の定義、`tools` の書式が 1 行のカンマ区切りでない定義、廃止済みの役割 ID を持つ定義は変更せず、報告に載せます。既存定義の MCP サーバーと `disallowedTools` は、接続を再検証したうえで引き継ぎます。新規に作る定義には MCP ツールを付けません。照会に失敗した場合は各役割の先頭候補を使い、実在確認を行わなかった警告とともに生成します。

組み込みの役割 ID は次の 14 種です。

| 役割 ID | 内容 |
| --- | --- |
| `complex-impl` | 複雑または重要な実装 |
| `normal-impl` | 通常の実装 |
| `light-impl` | 軽量な実装 |
| `escalation` | 行き詰まり時のエスカレーション |
| `general` | その他のタスク |
| `explore` | コードベース探索 |
| `realtime-research` | リアルタイム情報調査 |
| `e2e-verify` | E2E 動作検証・ブラウザ/GUI 操作 |
| `design-review` | 設計書・実装計画書のレビュー |
| `knowledge-elicitation` | 暗黙知の抽出・理解レビュー |
| `code-review` | コードレビュー |
| `complex-review` | 重要な実装・高リスク設計書の最終レビュー |
| `adversarial-review` | 敵対的レビュー |
| `advisor` | 設計・計画・実装のアドバイザー |

setup-agents が扱う推奨モデル ID は次の 9 種です。

| モデル ID | 表示名 |
| --- | --- |
| `opus` | Opus |
| `sonnet` | Sonnet |
| `haiku` | Haiku |
| `fable` | Fable |
| `gpt-sol` | GPT Sol |
| `gpt-terra` | GPT Terra |
| `gpt-luna` | GPT Luna |
| `gpt-astra` | GPT Astra |
| `grok` | Grok |

実際に使うエイリアスは、プロキシの `/v1/models` と、次に書く部分一致の規則で決まります。現在の既定値と、live のエイリアスとの一致は、次のコマンドで確かめられます。

```bash
agent-policy-run setup-agents.mjs --list-live-models --scope custom
```

外部モデルは、プロキシの `/v1/models` にあるエイリアスを部分一致で認識します。既定の `model` 値と名前が違っていても(`claude-gpt6-sol`、`claude-gpt-6.1-sol-pro` など)同じモデルとして扱います。

- エイリアスは `claude-` で始まる必要があります。大文字と小文字は区別しません。
- `gpt` と `grok` は名前のどこに含まれていても当たります。
- GPT の系統名(`sol` / `terra` / `luna` / `astra`)は、名前を `-` `.` `_` で区切った語と完全一致したときだけ当たります。GPT は `gpt` と系統名の両方がそろったときに認識します。
- 同じモデルに複数のエイリアスが当たったときは、既定の `model` 値と同じもの、短いもの、辞書順で先のものの順に推奨します。
- 定義に書く `model` 値はエイリアスそのものです。SessionStart の実在検証は、その値が `/v1/models` にあるかを完全一致で確かめます。

ベンダーは `gpt` / `grok` / `claude` / `none` の 4 値です。
生成した定義の frontmatter には、選んだ役割を記録する `agent-policy-role` マーカーが入ります。

```yaml
agent-policy-role: normal-impl, explore
```

このほか、役割とモデルの組に応じて `effort` が frontmatter に入る場合があります。

SessionStart フックはプロジェクトの `.claude/agents/` を走査し、このマーカーから「役割 → Agent 名」の対応をセッションへ注入します。注入される役割マーカー表の各行は `- 役割名 [RoleId]: 定義名` の形です。同じ役割に定義が 2 件以上あるときは、その行の直後に `  - 定義名: description` の行を定義ごとに足します。役割名は日本語表記で、`[RoleId]` は `agent-policy-role` マーカーに書く値と同じです。生成した定義の共通規律は、言語によらずこの RoleId で行を引きます。`--lang en` などで生成した定義でも、役割名の言語に関係なく対応表を照合できます。`custom` と旧互換値の設定では、検証が成立した場合にすべてのマーカー付き定義を載せます。`claude` の設定と、custom から claude へフォールバックした場合は、`model` が Claude のモデルで実行され、かつ外部ベンダーを宣言していない定義だけを載せます。`none` と未設定では対応表を注入しません。

このマーカーは、その役割の委譲先候補になることに加えて、外部 Agent を名指しで dispatch するときにプロジェクト最適化(MCP tools と適応本文)を届ける合成ホストの候補になることも表します。合成ホストにしたくない定義からは、マーカーを外してください。

### 同じ役割に複数の定義を置く

同じ役割マーカーを宣言する定義を、複数置けます。たとえば `frontend-general-implementer` と `backend-general-implementer` に、どちらも `agent-policy-role: normal-impl` を付けられます。定義を分けるときは、担当するディレクトリ・技術領域・機能領域を `description` と本文に書いてください。frontmatter に新しい欄は要りません。

オーケストレーターは委譲のたびに、次の順で委譲先を選びます。

1. 同じ役割の定義のうち、担当に作業が含まれるもの
2. 同じ役割の定義のうち、担当を限っていないもの(汎用定義)
3. 「その他のタスク」(`general`)の役割の定義。選び方は 1 と 2 と同じです
4. ビルトインの `Explore`(読み取り専用の役割)または `general-purpose`

担当の限定を書かない定義は汎用定義として扱われます。どの定義にも当たらない作業を受けさせたい定義は、担当を限らずに書いてください。

プロジェクト固有の役割断片は `.claude/agent-policy/roles/` に Markdown ファイルとして置けます。断片の frontmatter には `id`、`label`、`description`、`default-name`、`tools`、`kind` を指定します。`default-name` は未カバーの役割を個別に作るときの既定名 `<model-id>-<default-name>` に使われます。`kind` は `impl` または `readonly` です。独自の `id` は setup の選択肢に追加され、既存の役割と同じ `id` を指定すると組み込み断片を置き換えます。

断片の節見出しは、生成時に選んだ言語の見出し集合と一致させてください。`--lang ja` では `## 作業手順` / `## 制約`、それ以外では `## Procedure` / `## Constraints` を使います。一致しない見出しの節は合成結果に現れません。`ja` / `en` 以外の翻訳断片でも見出しは英語のままにし、翻訳するのは本文と frontmatter の `label` / `description` です。

断片の `## 制約` には、役割名を前置きせずにその役割の制約だけを書いてください。複数の役割を 1 つの定義に合成すると、役割ごとの制約は `### <label>` の小見出しの下に出ます。

SessionStart フックは独自役割の表示名を解決するとき、`.claude/agent-policy/roles/<id>.md` に加えて `.claude/agent-policy/roles/*/<id>.md` も走査します。同じ役割 ID が複数の言語ディレクトリにある場合、フックは会話言語を知らないため、どの表示名が使われるかは決まりません。

## delegation gate

Delegation gate は、メインセッションから保護対象を直接編集しようとしたときに deny し、担当表に従った委譲を促す PreToolUse フックです。既定では無効です。有効にするには、次の 2 つを必ず揃えます。

1. `AMATSUKA_AGENT_DELEGATION_GATE` を `1`、`true`、`on` のいずれかに設定する。
2. 対象プロジェクトに `.claude/agent-policy/delegation-gate.json` を置く。

設定ファイルは次をひな形にしてください。`denyGlobs` は必須で、空ではない文字列配列にします。`mcpTools` は任意です。

```json
{
  "denyGlobs": ["plugins/*/src/**", "plugins/*/skills/**"],
  "mcpTools": {
    "mcp__example__edit": {
      "pathParam": "relative_path",
      "absolute": false
    }
  }
}
```

`denyGlobs` には、プロジェクトで直接編集から保護したいパスをプロジェクトルート相対の glob で指定します。`mcpTools` には gate の対象に加える MCP ツール名と、パス引数の名前(`pathParam`)・絶対パスかどうか(`absolute`)を指定します。`mcpTools` を省略した場合、MCP ツールは対象になりません。

組み込みの `Edit`、`Write`、`NotebookEdit` は宣言不要で、常に対象です。それぞれ `file_path`、`file_path`、`notebook_path` の絶対パスを検査します。

一時的に無効にするときは `AMATSUKA_AGENT_DELEGATION_GATE` を外し、Claude Code を再起動します。

このフックには既知の限界があります。Bash 経由の書き込みは技術的に止められません。

gate は、このプラグインの外のスキルやコマンドが定める手順(外側の手順)のうち、次の運用と両立しません。

- 外側の手順のスクリプトがエージェントを起動して書き込ませる運用、外側の手順がメインセッションに書き込ませる運用。書き込む先が `denyGlobs` に当たると、gate は拒否します。gate が拒否するのは、プロジェクトのルートに設定ファイルがあり、書き込む先が `denyGlobs` に当たるときだけです。
- スクリプトが起動したエージェントの tool 呼び出しに `agent_id` が入るかは確かめていません。入らなければ、その書き込みも拒否されます。
- 断られた作業の選び直しで候補が尽きると、規律はオーケストレーターに自分で作業させます。その書き込みも、`denyGlobs` に当たれば拒否されます。

こうした運用のセッションでは、`AMATSUKA_AGENT_DELEGATION_GATE` を外して gate を無効にしてください。gate のコードは変えていません。

## 0.22.0-dev の改修で変わる挙動

### advisor の役割と相談

- 組み込みの役割に `advisor`(設計・計画・実装のアドバイザー)を戻しました。読み取り専用の役割で、記録を根拠にした推奨か、判断できない事項と足りない情報を返します。Claude のモデルは `Fable`、effort は `high`、tools は `Read` / `Grep` / `Glob` です。
- オーケストレーターは、記録を根拠に決められるはずの判断を自分で決められないときに advisor へ相談します。結論はオーケストレーターが出します。
- サブエージェントはこれまでどおり相談せず、オーケストレーターへ差し戻します。

### 定義と翻訳断片

- advisor の定義を作るには、`agent-policy:setup-agents` を再実行します。`--yes` と `--recommended` は advisor を含む 14 役割を対象にします。
- 対応表にも候補の定義にも担当が無ければ、ビルトインの `Explore` に `Fable` で委譲します。`Fable` が使えない環境では、使えるモデルを指定した advisor の定義を作ってください。
- 0.20 系以前に作った `agent-policy-role: advisor` の定義が残っていると、対応表に載ります。本文は当時のままなので、setup-agents で再生成するか、マーカーを外してください。
- プロジェクトに `.claude/agent-policy/roles/advisor.md` があると、同梱の断片の代わりに使われます。
- ja・en 以外の言語では、`advisor.md` の訳が無いか古いと setup-agents が生成を止めます。`--scaffold-fragments` で英語の雛形を作り、訳してから再実行してください。古い訳は雛形で上書きされます。

## 0.21.8-dev の改修で変わる挙動

この改修でも、バージョンは `0.21.8-dev` のままです。

### オーケストレーターの規律

規律(`references/orchestration-discipline.md`)の変更は、プラグインの更新ですぐ届きます。方針スキルは、作業の前に規律の全文を読むよう求めるようになりました。

- **レビュー**: 規律が求めるレビューは、設計書・実装計画書を書いた後の暗黙知の抽出だけになりました。設計レビュー・コードレビュー・再レビュー・修正のループの規律は廃止しました。
- **fork**: 仕様を文書に固定できない `complex-impl` の作業の全体を任せ、`complex-impl` の委譲先のモデルがオーケストレーター自身のモデルと同じで、外側の手順の外にいるときだけ、fork で委譲します。fork は親のモデルと effort で動き、`complex-impl` の effort(medium)は使いません。定義の `tools` と本文を通らないので、制約は依頼文の冒頭の指示で届けます。`CLAUDE_CODE_FORK_SUBAGENT=0` や `permissions.deny` の `Agent(fork)` で fork を止めた環境では、起動がエラーになり、通常の起動に戻ります。
- **外側の手順**: ユーザーか、CLAUDE.md・rules・hook の注入文が名前で起動したスキルやコマンドの手順とは、両方に従います。両立しないとき(同じ目的の手順が重なるときを含む)だけ、外側の手順を優先します。Claude が自分から読み込んだスキルが規律の手順(レビュー・委譲・ユーザーの承認など)を省くと定めていても、省きません。
- **人に聞く場面**: 指摘の対立と要件確定の `AskUserQuestion` の条項を外しました。委譲先の起動のエラーは、別のモデルで起動し直さずに報告します(custom 構成では、担当表のモデルへの読み替えの後も起動できないとき)。
- **並列**: 書き込むファイルの集合が重ならず、互いの成果を入力にしない作業だけを並列に起動します。並列中は対象を指定した検査だけを行わせ、全体の検査(ビルド・型検査)は後でまとめて行います。
- **断られた作業の選び直し**: 委譲先が役割の制約を理由に断ったら、実装の役割は差し戻しの経路で上げ、それ以外は同じ役割の候補の順で次を選びます。候補が尽きたら委譲せず、外側の手順の外ではオーケストレーターが自分で行います。
- **light-impl と全セッションの設定**: light-impl が、全セッションに作用する設定(hooks など)の変更を引き受けるようになりました。プロジェクトの規約が hooks の設定ファイルに変更の手順を定めていれば、引き続き断ります。
- **サブエージェントの規律**: 「サブエージェントは、Agent ツールでさらに委譲しない」を足しました。`general-purpose` と fork へは依頼文で届きます。機械的に止めたいときは、`CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1` で入れ子の起動を止められます。

### 生成する定義

生成済みの定義には、setup-agents を再実行するまで届きません。

- **共通の制約(`_common.md`)**: 依頼文が判断を任せた不明点は自分で決め、依頼文が列挙した作業と外部への操作(push・PR の作成など)は引き受けるようになりました。役割断片の「引き受けない」「差し戻す」「成果物を作らない」の条項は、列挙があっても外れません。出力の形の条項と、断るときに役割 ID を添える条項を足しました。
- **Output Format**: 13 役割に結果が無いときの書き方を、レビューの 5 役割に指摘ごとの重大度(critical・high・medium・low)を足しました。
- **前置きの役割 ID**: 前置きの役割名に役割 ID を添えます(例: 「コードレビュー」(code-review))。役割 ID は依頼文からも届きます。
- **`omitClaudeMd`**: 付けると、プロジェクトの CLAUDE.md・`.claude/rules/`・ユーザーの rules がその定義の委譲先に届かなくなり、起動時の負荷が減ります。setup-agents が役割ごとに聞き、推奨は knowledge-elicitation だけに付けることです。質問しない経路(`--yes`・`--recommended`・個別に調整しない再生成)では、既にある定義の値を保ち、新しく作る定義には推奨どおり付けます。Claude Code v2.1.271 以降で効きます。
- **`experimental.cacheTtl: 1h`**: レビューの 5 役割の定義のうち、Claude のモデルで動くものに書きます。外部ベンダーのモデルの定義には書かず、外部ベンダーに変えた定義からは消します。Claude Code v2.1.248 以降で効きます。ビルトインへの委譲には当たりません。

再実行の注意:

1. 保持マージで再実行すると、`_common.md` の制約と Output Format の変更が入ります。
2. 前置きの役割の指定の条項と役割 ID は、対話モードで再実行し、前置きの置き換えの質問で「テンプレートに置き換える」を選んだときだけ入ります。前置きを編集した定義(`userEdited`)と非対話モード(`--yes`)では入らないので、前置きを手で直してください。
3. プロジェクトの `.claude/agent-policy/roles/<RoleId>.md` は同梱の断片より優先されるので、Output Format の変更を手で写してください。
4. プロジェクトの `.claude/agent-policy/roles/_common.md` は、セクション単位で同梱の `_common.md` を上書きします。`## 制約` や `## Preamble` を差し替えていれば、再実行しても新しい条項は入りません。差し替えたファイルへ手で写してください。
5. ja・en 以外の言語では、変えた断片(`_common.md` と 13 役割の断片)の訳が古くなり、訳し直すまで setup-agents は生成を止めます。訳し直してから再実行してください。

### スキルの渡し方と Read の許可

オーケストレーターは、委譲先に使わせるスキルを、名前と SKILL.md の絶対パスで渡します。Skill ツールの無い委譲先は、そのパスを Read で読みます。

プラグインのスキルはプロジェクトの外(`~/.claude/plugins/cache/` の下)にあり、委譲先の Read に許可の確認が出ることがあります。バックグラウンドの委譲先で止まらないよう、`permissions.allow` に Read の許可を足してください。

```json
{
  "permissions": {
    "allow": ["Read(//home/<user>/.claude/plugins/cache/**)"]
  }
}
```

`<user>` は実際のユーザー名に置き換えてください。示されたスキルを読めない委譲先は、作業に入らず差し戻します。

## 0.21.12-dev の改修で変わる挙動

- hook と `/agent-policy:setup-agents` のスクリプトを、`AMATSUKA_JS_RUNTIME` で選んだ実行環境(Node.js・Bun・Deno)で動かします。プラグインの `bin/` に置いたランチャー(`agent-policy-run`)が実行環境を選びます。
- スクリプトはプロジェクトのルートから実行し、`--dir` を省くとカレントディレクトリを対象にします。
- `--rewrite-roles` で `agent-policy-role` 行を消すときは、`--roles ""` の代わりに `--clear-roles` を渡します。Windows PowerShell 5.1 は空の引数を落とすためです。

## 0.21.11-dev の改修で変わる挙動

- Claude が自分から読み込んだスキルも、名前で起動したスキルと同じく外側の手順として扱い、規律と両立しないときは優先します。
- ultracode の指定か、ユーザーが Workflow ツールの使用を求めたときは、作業を Workflow ツールに移します。規律より優先するのは Workflow に移すことだけです。スクリプトの `agent()` で起動する委譲先は、規律の委譲先の解決で決めます。
- 名前で起動した手順(Codiel の run など)と両立しない部分では、Workflow に移さずその手順に従います。
- 外側の手順が挙げるエージェントの種類とモデル(`general-purpose` など)は、委譲先の指定とみなしません。

## 旧バージョンからの移行

0.20 系から 0.21 系へ移行する場合は、次を確認してください。

1. `design-plan` / `advisor` / `final-review` / `gate-review` を廃止し、`complex-review` を追加しました。`advisor` は 0.22.0-dev で組み込みの役割に戻しました。ほかの 3 つの旧 ID のマーカーは組み込み役割として認識されず、対応表に出ません。SessionStart が廃止として通知します。定義を削除するか、`agent-policy-role` を書き換えるか、再生成してください。
2. サブエージェントは相談せず、オーケストレーターへ差し戻すようになりました。
3. 全役割で Agent Tool を付与しなくなりました。生成する定義の tools に `Agent` が入りません。setup-agents の再実行で、役割に許可されていないツールの削除を確認します。
4. 保持マージで再生成すると、既存の定義に `## アドバイザーへの相談` と `## Agent tool の制約` の節が残ります。手で削除するか、差分方針で「完全上書き」を選んでください。
5. 生成する定義に `effort` を付けるようになりました。役割とモデルの表に無い組には付きません。テンプレートに無く既存定義にだけある `effort` は、保持マージで残ります。`effort` は、名指しで起動したときに合成するかどうかの判定を変えません。合成したときは、ホスト定義の `effort` で動きます。
6. 推奨モデル(`RECOMMENDED`)と Claude 割当を変更しました。custom で採用されるモデルが変わる場合があります。
7. 実装 4 役割の選定基準を変更しました。変更量ではなく、仕様確定度・設計新規性・変更影響度・検証困難度・分解可能性の 5 軸で判断します。生成済みの定義の本文へ反映するには再生成してください。
8. MCP の既定付与の列挙から `design-plan` を外しました。
9. `--check` / `--write` の応答の `roles` から `agentTool` を削除しました。
10. `ja` / `en` 以外の翻訳断片を使う場合は、`_common.md` の更新に合わせて再翻訳してください。削除した役割の翻訳断片(`design-plan.md` / `final-review.md` / `gate-review.md`)は削除してください。残っていても、廃止済みの ID は役割として扱いません。`advisor.md` は「0.22.0-dev の改修で変わる挙動」に従って訳し直してください。
11. SubagentStart フックと並列促しフックを廃止しました。delegation gate の一時解除(`--direct`)も廃止しました。
12. 「設計書・実装計画書のレビュー」の定義が対応表に無いとき、構成を問わずレビューを省略せず、他の役割と同じ順でフォールバックするようになりました。0.18 で入れた省略を取り消しました。
13. Haiku の定義にも `effort` を付けるようになりました。あわせて、「設計書・実装計画書のレビュー」の Claude モデルを Opus に変え、役割ごとの `effort` と推奨モデルを見直しました。生成済みの定義へ反映するには `agent-policy:setup-agents` を再実行してください。
14. 役割の定義が無く、ビルトインの `Explore` / `general-purpose` へ委譲するとき、オーケストレーターが役割断片の本文を依頼文へ転記し、Agent tool の `effort` を役割ごとの値で指定するようになりました。この機能には、Agent tool が `effort` を受け付ける Claude Code が必要です。プロジェクトの `.claude/agent-policy/roles/` に同じ ID の断片があれば、そちらを使います。
15. 役割の制約から「〜として依頼されたときは」の前置きを外しました。複数の役割を合成した定義では、役割ごとの制約を `### <label>` の小見出しで区切ります。あわせて共通の制約を整理しました。実装向けの差し戻し条件と命名の規律は実装系の断片へ、ブラウザ操作の制約は `e2e-verify` へ移し、残りの重複を統合しています。生成済みの定義へ反映するには `agent-policy:setup-agents` を再実行してください。`ja` / `en` 以外の翻訳断片と、プロジェクトの `.claude/agent-policy/roles/` の断片も同じ形に直してください。

0.19 系から 0.20 系へ移行する場合は、次を確認してください。

1. 役割 ID `independent-review` を `design-review` に、`doc-review` を `knowledge-elicitation` に変更しました。生成済み定義の `agent-policy-role` を書き換えるか、setup-agents で再生成してください。旧 ID は組み込み役割として認識されません。「設計書・実装計画書のレビュー」は `doc-review` ではなく `design-review` を指すようになりました。
2. `doc-writing` 役割を廃止しました。生成済みの `doc-writing` 定義を削除してください。オーケストレーターは文書を自分で書きます。
3. `explore-lead` と context-map を廃止しました。`explore-lead` 定義は削除するか、その役割マーカーを外してください。`.claude/context-maps/` の内容は今後読まれないため、残すか削除するかはプロジェクトで決めてください。
4. `explore` の役割名を「コードベース探索実働」から「コードベース探索」へ変更しました。
5. `adversarial-review` 役割を追加しました。標準フローには含まれません。
6. setup-agents の `--models` を廃止し、`--recommended` を追加しました。推奨生成は役割ごとに 1 定義を作ります。応答から `modelsDropped` を削除し、代替キーはありません。`--recommended` は `--model-id` / `--name` / `--model` / `--vendor` / `--keep` と併用できません。推奨候補の順を変更したため、custom で採用されるモデルが変わる場合があります。
7. 実装 4 役割と advisor の選定基準を変更しました。生成済み定義の本文へ反映するには再生成してください。
8. `e2e-verify` の推奨モデルから `gpt-astra` を外しました。
9. `ja` / `en` 以外の翻訳断片を使う場合は、`_common.md` の更新に合わせて再翻訳してください。削除・改名された役割の翻訳断片(`doc-writing.md` / `explore-lead.md` / `independent-review.md` / `doc-review.md`)が残っているとプロジェクト独自の役割として扱われるため、翻訳ディレクトリから削除してください。
10. 推奨モデル ID `gemini-flash` とベンダー `gemini` を削除しました。`--vendor` は `gpt` / `grok` / `claude` / `none` の 4 値です。Gemini のエイリアスは `unknown` と推定されます。使う場合は個別調整で `--model` にエイリアスを指定し、`--vendor none` または別のベンダーを選んでください。
11. 0.20.1 で、生成する定義の共通部分から「## 文書の執筆」(英語は「## Writing」)の節を削除しました。日本語の書き方の規律は、このプラグインでは扱いません。生成済みの定義からこの節を消すには、定義ファイルから節を手で削除するか、setup-agents の差分方針で「完全上書き」を選んでください。「保持マージ」では、テンプレートに無い節として残ります。

0.18 系から 0.19 系へ移行する場合は、次を確認してください。

1. 役割 ID に `doc-writing`(文書作成)を追加しました。AI が読む文書 —— 引継ぎ書・Skills・Agents 定義・Rules・CLAUDE.md・フックが注入する文 —— とコードコメントの執筆を担う役割です。断片には、直訳を避ける・その言語の文法と慣用に従う・簡潔に書く・過剰な引用と冗長な表現を避ける、という執筆規律が入っています。設計書・実装計画書・context-map については、内容が確定した後の文章化・推敲・翻訳だけを担います。内容の決定と初稿は従来どおり `design-plan` と `explore-lead` の役割が担います。
2. `general`(その他のタスク)から文書の責務を外しました。定型メンテナンスと、他の役割に当てはまらない作業が担当範囲になります。生成済みの定義の本文は自動では変わりません。文言を追随させるには `agent-policy:setup-agents` を再実行してください。
3. `doc-writing` の Agent Tool は「否」です。この役割だけを持つ定義には Agent Tool が付きません。
4. custom プロファイルで、生成済みの定義に `doc-writing` のマーカーが無い場合は、担当表の「Claude モデル」列(`Sonnet`)へ読み替えられます。委譲先を定義で固定したい場合は `agent-policy:setup-agents` を再実行してください。
5. 推奨モデル ID に `gemini-flash`(`claude-gemini-3-8-flash`)を、ベンダーに `gemini` を追加しました。`--vendor` は `gpt` / `grok` / `gemini` / `claude` / `none` の 5 値になります。`gemini` の色は green です。
6. **impl 役割のサブエージェントは、ファイルとして残す文書を書くときに「文書作成」の定義があればそこへ再委譲するようになりました。** 対応表に無ければ自分で書きます。報告の本文は対象外です。生成する定義の共通部分(`_common.md`)で、`Agent` tool の用途を「アドバイザーへの相談」と「文書作成への再委譲」の 2 つに広げています。**`doc-writing` は単独の定義として作ることを勧めます。** 実装役割と兼ねた定義は Agent Tool が「可」になり、名指しで起動したときに再委譲を frontmatter の段階では止められません。
7. **`light-impl`(軽量な実装)の Agent Tool を「可」にしました。** あわせてモデルによる Agent Tool の除外を廃止したため、**Haiku を指定した定義でも、Agent Tool が「可」の役割を持つものには Agent tool が付きます**(従来はモデルが Haiku というだけで外れていました)。Agent の可否は役割だけで決まります。既存の生成済み定義は自動では変わりません。`agent-policy:setup-agents` を再実行してください。
8. **オーケストレーターも、ファイルとして残す文書を自ら書かず「文書作成」の役割へ委譲するようになりました。** 対象は AI が読む文書・引継ぎ書・goal コマンドのプロンプト・内容が確定した後の設計書や実装計画書の文章化・コードコメントです。要件や判断の箇条書きを依頼文の中に書くことは対象外です。
9. プロキシの `/v1/models` が返す `owned_by` が `antigravity` のモデルを `gemini` と判定します。`antigravity` のプロバイダで Gemini 以外のモデルも配っている場合、それらも `gemini` と推定されます。ウィザードは推定値を提示して確認を取るため、違うときはその場で選び直すか `--vendor` で上書きしてください。プロキシ側で Gemini のエイリアスを設定していない場合、この追加による影響はありません。
10. **役割マーカー対応表の各行に RoleId を併記するようにしました。** 行は `- 文書作成 [doc-writing]: writer` の形になります。生成する定義の共通規律(`_common.md`)は、アドバイザーの照合と文書作成への再委譲を、役割名ではなく RoleId で行うようになりました。これにより `--lang en` など日本語以外で生成した定義でも対応表を照合できます。生成済みの定義は自動では変わりません。文言を追随させるには `agent-policy:setup-agents` を再実行してください。再生成しなくても、日本語で生成した定義は役割名で照合し続けられます(役割名は行に残るため)。
11. **オーケストレーターが「文書作成」へ委譲するときの依頼文の形を定めました。** 依頼文には、事実・決定事項・制約・受け入れ基準・章立て・用語・参照先を、箇条書き・表・キーワードで渡します。対象ファイルの文体で書いた段落や、そのまま貼り付けられる完成文は載せません。文章を考えることが文書作成の役割だからです。文書作成の役割には、完成文を渡された場合も下書きとして自分の言葉で書き直す規律を加えました。生成する定義の共通規律にも、再委譲の依頼文へ完成文を載せない項目を加えています。生成済みの定義は自動では変わりません。文言を追随させるには `agent-policy:setup-agents` を再実行してください。

0.17 系から 0.18 系へ移行する場合は、次を確認してください。

1. 委譲先の候補という考え方を導入しました。claude 構成では `model` が Claude のモデル(`sonnet` / `opus` / `haiku` / `fable` / `inherit` / 未宣言)で実行され、かつ `agent-policy-vendor` が未宣言・`claude`・`none` のいずれかである定義を候補にします。custom 構成では、これに加えて外部ベンダーのモデルを指定した定義も候補に含めます。
2. claude 構成でも役割マーカーの対応表を注入するようになりました。表の 2 行目に候補の範囲が書かれます。
3. `model` に `sonnet` などの enum ではなく実際の API モデル ID(`claude-sonnet-4-6` 等)を書いた定義は、claude 構成の候補に入りません。`model` を enum で書き直すか、`agent-policy:setup-agents` で生成し直してください。
4. 委譲先の解決順を共通規律の「委譲先の解決」節へ 1 つにまとめ、両方針スキルから同種の記述を削除しました。旧記述の「`readonly` の役割はビルトイン `Explore`、`impl` の役割は `general-purpose` へ委譲する」は誤りでした。ビルトインは、対応表にも候補のプロジェクト定義にも該当が無いときの最後の受け皿です。
5. SubagentStart フックが配布していたサブエージェント向けの規律断片(`references/subagent-discipline.md`)を廃止しました。同フックが注入するのは対応表だけになります。規律は、サブエージェントを起動する側が依頼文へ転記します。共通規律の「サブエージェントは〜」で始まる 9 条項がその対象です。`AMATSUKA_AGENT_AUTO_INJECTION` が `none` または未設定の環境では、これまで断片が届いていましたが、今後は生成した定義の本文だけが規律の経路になります。
6. `agent-policy:setup-agents` に `--scope claude|custom` を足し、ウィザードの冒頭で構成を選べるようにしました。`--scope claude` ではプロキシへ照会せず、Claude のモデルだけで定義を生成します。**`--scope` を省略したときの既定は `AMATSUKA_AGENT_AUTO_INJECTION` から決まります(`custom` / `with-codex` / `with-grok` / `with-codex-grok` とその大文字小文字違いなら `custom`、それ以外と未設定は `claude`)。0.17 以前の CLI はこの環境変数を読んでいなかったため、これは挙動の変化です。** 環境変数を設定していないプロジェクトで `--scope` を省略して `--list-live-models` を叩くと、プロキシを照会せず空の `models` が返ります。従来どおり外部モデルを扱うときは `--scope custom` を明示してください。
7. claude 構成では「設計書・実装計画書の独立レビュー」の役割が**省略**されるようになりました。0.17 以前はビルトイン `Explore` へ送っていましたが、同じベンダーのモデルによるレビューは独立性を持たないため、対応表に該当する定義が無ければ省略し、他の役割で代行しません。外部ベンダーの定義でこの役割を埋めたい場合は `custom` 構成を使ってください。
8. 役割 ID・役割断片・生成される定義の frontmatter・フックの登録は変更していません。既存の定義はそのまま使えます。

0.16 系から 0.17 系へ移行する場合は、次を確認してください。

1. 役割の一覧(役割名・役割 ID・種別・Agent Tool の可否・Claude モデル)を `references/orchestration-discipline.md` の「担当表」節へ集約しました。`claude-model-policy` と `custom-policy` の表は削除しています。両方針スキルは以前から共通規律を必読としているため、動作は変わりません。
2. `custom-policy` の推奨モデル列を廃止しました。推奨は `agent-policy:setup-agents` の提示(`--list-live-models` の `recommendedFor`、`--list-coverage` の `models`)だけで参照します。セッション中に推奨モデルの一覧が要るときは setup-agents を使ってください。
3. custom プロファイルで対応表に無い役割を読み替えるとき、読み替え先は共通規律の「担当表」の「Claude モデル」列になりました。以前は `claude-model-policy` の表を参照する記述でしたが、custom が成立したセッションではその方針が注入されないため、参照が解決できませんでした。
4. 役割 ID・役割断片・フックの動作は変更していません。生成済みの Agent 定義はそのまま使えます。setup-agents の再実行も不要です。ただし共通断片 `_common.md`(日本語)のアドバイザー相談の項で、参照先の呼称を「担当表」から「対応表」へ直しました。サブエージェントへ届くのは役割マーカーの対応表だけであるためです。この変更は次回以降に生成する定義へ反映されます。
5. 役割の区分を指す語を「帯」から「役割」へ改めました(0.17.1)。共通規律の節名は「担当表」、表の列名は「役割名」になっています。方針スキルの節名は「実行役割の解決順」でしたが、0.18 で共通規律の「委譲先の解決」へ統合しました。フックが注入する文言と生成断片も同じ語に揃えています。生成済みの Agent 定義には「帯」が残りますが、動作は変わりません。

0.15 系から 0.16 系へ移行する場合は、次を確認してください。

1. 役割 ID に `design-plan`(設計書・実装計画書(WBS)の作成)と `explore-lead`(コードベース探索統括)を追加しました。これまでオーケストレーター自身が担うとしていた 2 つの作業を、Opus 推奨のサブエージェント役割として委譲します。担当表のすべての役割はサブエージェントが担い、オーケストレーターは dispatch・要件確定・採否判断・承認・分析だけを担います。
2. custom プロファイルで既存の生成済み定義を使っている場合、新 2 役割のマーカーが無いため `claude-model-policy` の同じ役割(`Opus`)へ読み替えられます。委譲先を定義で固定したい場合は `agent-policy:setup-agents` を再実行してください。
3. `context-map-template.md` の「作成者」欄は `Opus(探索統括)` の固定値から記入欄に変わりました。
4. claude プロファイルの「設計・計画・実装のアドバイザー」の役割から `Opus` を外し、`Fable` のみにしました。`Fable` が使えない環境ではアドバイザーへの相談を省き、差し戻しで解決してください。

0.13 系から 0.14 系へ移行する場合は、次を確認してください。

1. 同梱プリセット 4 定義(`agent-policy:gpt-sol` / `agent-policy:gpt-terra` / `agent-policy:gpt-luna` / `agent-policy:grok`)を廃止しました。これらを名指しで呼び出していた場合は動かなくなります。代わりに `agent-policy:setup-agents` を実行し、推奨構成を生成してください。非対話で推奨構成をまとめて作る場合は `/agent-policy:setup-agents --yes` を使えます。
2. 方針スキル `with-codex-policy` / `with-grok-policy` / `codex-grok-policy` を廃止しました。custom 構成の方針は `custom-policy` に統合されています。
3. `AMATSUKA_AGENT_AUTO_INJECTION` の旧値 `with-codex` / `with-grok` / `with-codex-grok` は custom として扱われるため、動作は継続します。ただし SessionStart は `custom` へ変更するよう通知します。環境変数を `custom` に更新してください。
4. エイリアス変数 `AMATSUKA_AGENT_GPT_SOL_ALIAS`、`AMATSUKA_AGENT_GPT_TERRA_ALIAS`、`AMATSUKA_AGENT_GPT_LUNA_ALIAS`、`AMATSUKA_AGENT_GROK_ALIAS` は参照されなくなりました。モデルは setup-agents が `/v1/models` の実応答から選ぶため、定義の `model` を変えたいときは setup-agents を再実行してください。
5. 以前の `claude-researcher.md`、`gpt-researcher.md`、`grok-researcher.md`、`grok-implementer.md` は廃止済みです。プロジェクトの `.claude/agents/` に残っていれば削除してください。
6. `setup-gpt` と `setup-grok` は `setup-agents` へ統合されています。0.14 系の setup-agents は custom プロファイル専用です。
7. MCP ツールは setup-agents で定義ごとに付与します。既定では付きません。`claude mcp list` で接続済みのサーバーを検出し、許可するものを選べます。
8. 役割定義から `LSP` を外しました。背景で起動するサブエージェントでは Claude Code が `LSP` を除去するため、定義に書いても機能しません。
9. `_common.md` の共通規律では、GitHub の名指しを「外部システムへの不可逆な副作用」という一般則へ変更しました。プロジェクト独自の制約が必要な場合は `.claude/agent-policy/roles/_common.md` の `## 制約` 節で差し替えられます。アドバイザーの相談先は担当表の「設計・計画・実装のアドバイザー」の役割の定義を優先し、無い場合は `model` 上書きで `Fable` を使います。
10. 役割マーカー(`agent-policy-role`)は、役割の委譲先候補に加え、外部 Agent を名指しで dispatch するときの合成ホスト候補も表します。合成ホストにしたくない定義からはマーカーを外してください。
11. setup が提案する既定の定義名は役割ベースです。旧版で生成した定義がある状態で、すべてのモデルを選び直すと役割が重複する場合があります。未カバーの役割だけを作るか、旧名の定義を先に整理してください。
12. SubagentStart フックは、サブエージェント起動時に役割マーカーの対応表を注入します。Claude Code 2.0.43 以降で動作します。
