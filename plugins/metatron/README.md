# Metatron 📜

プロジェクトの技術的前提を管理するプラグインです。書く文書は、ルートの `ARCHITECTURE.md`・`CLAUDE.md`・`AGENTS.md` から選べます。既定は `ARCHITECTURE.md` で、本文は SessionStart と SubagentStart の hook が毎セッション注入し、サブエージェントにも届きます。`CLAUDE.md` に metatron 用の行は要りません。

名前は天の書記天使 Metatron に由来します。神の記録を司り、人の行いを書き留める役です。プロジェクトの前提を書き留め続けるという、このプラグインの役割そのものを表しています。

## 何をするか

- **記録**: 文書はスキルの手順の中で、承認を得た差分だけを通常の編集ツールで書きます。書いた後に、書式の誤りを CLI で確かめます。
- **更新**: `/metatron:init` と `/metatron:update` が、コードベース解析から起こしたドラフトをセクション単位で確認しながら文書を育てます。
- **読み込みと案内**: SessionStart hook が、CLI の起動コマンドと更新時のスキルの起動の案内に続けて、ARCHITECTURE の本文を注入します。SubagentStart hook はサブエージェントに本文を注入します。

## 管理する文書の選び方

`/metatron:init` が、どの文書に書くかを尋ねます。後から替えるときは `/metatron:update` で「CLAUDE.md に切り替えて」のように頼みます。設定は `metatron.config.json` の `document` に入ります。

| 文書 | 向くプロジェクト | 本文の届け方 | 編集 |
| --- | --- | --- | --- |
| `ARCHITECTURE.md`(既定) | チームで決まりを共有し、metatron を全員が入れる | hook が注入する | スキルの手順で更新する |
| `CLAUDE.md` | 誰でも編集できる公開の OSS で、Claude Code の利用者が多い | ハーネスが読む | 自由に編集する |
| `AGENTS.md` | 同じ公開の OSS で、複数のハーネスの利用者がいる | ハーネスが読む | 自由に編集する |

`CLAUDE.md` か `AGENTS.md` を選ぶと、metatron は本文を注入せず、普段の編集をスキルへ誘導しません。`/metatron:update` は、頼まれたときに実装との乖離を直すために使います。

本文が届く範囲は、ハーネスと文書の組み合わせで変わります。

| ハーネス | `ARCHITECTURE.md` | `CLAUDE.md` | `AGENTS.md` |
| --- | --- | --- | --- |
| Claude Code | metatron を入れた人に届く | 届く。組み込みの Explore と Plan には届かない | `CLAUDE.md` が無いか、`CLAUDE.md` が `@AGENTS.md` で取り込むときに届く。組み込みの Explore と Plan には届かない |
| Codex CLI | metatron を入れた人に届く | 既定では届かない | 届く |
| Grok Build | metatron を入れた人に届く | 届く | 届く |

- Claude Code は、`.claude/CLAUDE.md` か `CLAUDE.local.md` があるときと、上のディレクトリにこれらのファイルがあるときも、`AGENTS.md` を読みません。個人用の `~/.claude/CLAUDE.md` は数えません。取り込みの無い `AGENTS.md` を読むのは 2.1.277 以降です。
- `CLAUDE.md` と `AGENTS.md` には、ドメインマップと検査の定義を既定では書きません。ドメインマップが無いと、Codiel は新しい run のたびに、担当範囲を持たない実行でよいかを尋ねます。必要なら init か update で頼んでください。
- `document` は、metatron 0.9.0 と Codiel 1.5.3 から使えます。古い metatron は `document` を無視して `ARCHITECTURE.md` を探し、古い Codiel はドメインマップが無いものとして扱います。チームで使うときは、両方を更新してください。
- `CLAUDE.md` か `AGENTS.md` から `ARCHITECTURE.md` へ戻す手順はありません。

## 動作要件

フック(inject-context・inject-folder-context)は、Node.js(22 以上)・Bun・Deno(2.9 以上)のどれでも動作します。どれを使うかは環境変数 `AMATSUKA_JS_RUNTIME` に `node`・`bun`・`deno` のどれかを書いて選び、未設定なら Node.js を使います。スキルが実行する CLI は、Node.js(22 以上)で動作します。

- 選んだ実行環境は、Claude Code を起動するプロセスの PATH に入れてください。mise で入れたときは、mise を有効にしたシェルから Claude Code を起動します。
- `AMATSUKA_JS_RUNTIME` にそれ以外の値を書くと、フックは起動に失敗します。ARCHITECTURE は注入されませんが、ツールの呼び出しは止まりません。値を直すか、変数を消してください。
- Windows では、実行環境を `.exe` で入れてください(公式のインストーラーか、mise の既定の形)。npm で入れた `.cmd` の形は使えません。Git Bash が無いときは PowerShell で起動する作りですが、Git Bash の無い Windows の Claude Code 本体では、まだ確かめていません。
- `AMATSUKA_JS_RUNTIME=bun` では、プロジェクトの `package.json` か `tsconfig.json` が壊れていると、Bun の解析のエラーが標準エラーに出ます。動作は変わりません。

Claude Code 本体は実行環境を同梱しないため、未導入の場合は別途インストールしてください。

**常駐プロセスはありません。** metatron は MCP サーバーではなく、CLI も hook のスクリプトもいずれも短命プロセスです。そのため「サーバーが起動していないので動かない」という故障はそもそも起こりません。MCP サーバー化を撤回した経緯は [`docs/rationale.md`](./docs/rationale.md) に残しています。

## コマンド

### `/metatron:init`

対象プロジェクトの技術的前提を、選んだ文書に初めて書きます。`CLAUDE.md` か `AGENTS.md` が既にあるときは、足りないセクションだけを加え、既存の内容は変えません。文書を書く前に、`metatron.config.json` が無ければ作ります。まず CLI の `scan` がコードベースの事実(パッケージマネージャ・依存・スクリプト・ディレクトリ構造など)を集め、その事実からセクションごとのドラフトを起草します。ドラフトは「こう読み取ったが合っているか」という形で小見出しごとに示し、書き込みの承認を得ます。承認は小見出しごとに 1 回です。書いた後に、承認した文面のほかに変わった行が無いことと、書式の誤りが無いことを確かめます。否認された小見出しは、外すか直してから書き込みます。コーディング規約・ブランチ運用・完了条件は、init では起草しません。`ARCHITECTURE.md` を選んだプロジェクトでは `CLAUDE.md` に書きます。

フォルダの文書を作るときは、そのフォルダで Claude Code を起動して実行します。起動したフォルダに `metatron.config.json` が無ければ、init はそのフォルダを独立した docRoot にするかを尋ねます。独立させると、設定ファイルを置いて、選んだ文書をそのフォルダに作ります。そのフォルダで起動したセッションには、親の文書は注入されません。親もフォルダも `ARCHITECTURE.md` を選んでいるときは、親の `paths.architecture` に登録できます。登録は、親で `/metatron:update` を実行し、`<フォルダ>/ARCHITECTURE.md` を名指しして頼みます。

### `/metatron:update`

現在のコードベースと管理する文書の乖離を検出し、更新します。`paths.architecture` にフォルダの文書があるときは、ルートとフォルダの文書のどれを直すかを選ばせ、選んだ文書のフォルダを基準に検出します。CLI が決定的に検出するのは、ドメインマップの穴と死んだ glob です。無いセクションは、AI が見出しと本文を読んで判定し、加えるかを尋ねます。書かれたパスがどこを基準にした相対パスかは決められないため、ディレクトリの消失は CLI が断定しません。ルートから実在を確かめられなかったパスを並べて返し、AI がどこを指すかを読んで確かめます。技術スタックとコマンド定義は、要約として書くセクションです。CLI はこの 2 つを照合せず、定義のありか(マニフェスト・タスクランナー・コンテナ定義のパス)だけを返します。書かれた技術やコマンドが今も残っているかは、AI がそれらのファイルを読んで確かめます。候補を一覧提示し、選ばれた分だけ、草案を小見出しごとに示して承認を得てから書き込みます。書いた後の確認は `/metatron:init` と同じです。

`ARCHITECTURE.md` から `CLAUDE.md` か `AGENTS.md` への切り替えも、このコマンドで行います。全文を移し先に加え、設定を書き換え、欠けた内容が無いことを確かめてから `ARCHITECTURE.md` を消します。`paths.architecture` に挙げたフォルダの文書は、1 つずつ移すか残すかを選びます。

旧バージョンの rules(`.claude/rules/metatron/`)が残っているプロジェクトでは、1 件の「旧 rules の移行」として移します。保護パスとテスト方針は ARCHITECTURE へ、規約は `CLAUDE.md` へ移し、旧ファイルを消します。どの手順も承認を得てから行います。

### `/metatron:audit`

管理する文書を、書式と執筆規律の現行の規定に照らして監査します。metatron の更新で書式や規律が変わったときに、既存の文書を追随させるためのコマンドです。合わない箇所を当たった規定と一緒に一覧提示し、選ばれた分だけ書き直します。規定に合わせる候補は書き方だけを直し、書かれた事実は変えません。削れる内容(下記)の候補は、根拠を示したうえで消すか書き直します。

`/metatron:audit` と `/metatron:update` は、ARCHITECTURE から削れる内容も洗い出します。対象は、同じ決まりの重複(ARCHITECTURE の中と、プロジェクトの `CLAUDE.md` との間)、設定ファイルの写し、ドメインマップの glob の言い換え、古くなった記述の 4 種類です。消す案を選ばれた分だけ、承認を得てから消します。`CLAUDE.md` と重複するときは ARCHITECTURE から消し、`CLAUDE.md` の行は消しません。

3 つのコマンドは、起草した草案を示す前にサブエージェントで簡潔にします。サブエージェントは文面を書き直さず、削る行と縮める行を当たった基準と一緒に一覧で返します。目標は、対象の行(コードフェンスの中・空行・見出し・表の区切りを除く)の 3 割を削ることです。採るかどうかは AI が 1 件ずつ決め、更新しないと選ばれた行は削りません。

`ARCHITECTURE.md` は毎セッション注入されるため、行数の目安を 200 行にしています。`get architecture` は行数(`lineCount`)と目安(`lineLimit`)を返し、超えたときは警告を出します。

## 指示の置き場の判定

「今後はこうして」「覚えておいて」のように、置き場を指定せずに今後の振る舞いを残すよう頼まれたとき、`placing-instructions` スキルが置き場を判定して案を示します。AI がユーザーの訂正を受けて自分で memory などに残そうとするときも、書く前にこのスキルを起動します。

- 置き場は CLAUDE.md・`paths` 付きの rules・スキル・memory・ユーザー単位の `~/.claude/CLAUDE.md`・ARCHITECTURE と、書かない、の中から決めます。チーム全員が使う参照先は CLAUDE.md、期限のように古くなる事実は memory に置きます。判定表は `references/instruction-placement.md` にあります。
- 例外なく守らせる決まりには、hook・permissions の deny・検査による強制の案も添えます。
- 案はユーザーの承認を得てから進めます。`ARCHITECTURE.md` を選んだプロジェクトでは、ARCHITECTURE に当たる内容だけを `/metatron:update` の手順で書き込み、それ以外の書き込みはセッションに任せます。
- 承認された置き場が memory 以外の内容は、memory に重ねて保存しません。既に memory にあれば、消す案を示します。置き場を名指しした依頼は、その置き場に従います。

## ARCHITECTURE のセクション構成

metatron が書くセクションは次の 8 つで、この順に並べます。すべて任意で、欠けていても構いません。箇条書きが 7 項目を超えるセクションは、作業の対象ごとに `###` の小見出しで分け、`##` の直下に概要を 1 文で置きます。

| # | 見出し | 書くこと |
| --- | --- | --- |
| 1 | `## システム概要` | プロジェクトの目的・利用者・主要な技術的制約 |
| 2 | `## 技術スタック` | 役割ごとの採用技術 |
| 3 | `## ディレクトリ構成` | ツリーと各ディレクトリの責務、レイヤーと許される依存方向 |
| 4 | `## ドメインマップ` | ドメインごとのパスの glob(`metatron:domains` のブロック) |
| 5 | `## コマンド定義` | build・lint・typecheck・test などのコマンド |
| 6 | `## テスト方針` | テストの役割分担・配置・命名 |
| 7 | `## 禁止事項` | 禁止する依存方向・触らないパス・読まないパス。代わりの手段を同じ項目に併記する。検査にできる禁止には `metatron:checks` の定義を添える |
| 8 | `## 変更時の追随` | パスを変更したときに確かめること・同時に直すもの |

書くのは成果物の決まりです。ツールの選び方・Issue とブランチの運用・完了の判定・コーディング規約・作業に使う参照先のような作業の進め方は、`CLAUDE.md` に書きます。記入例は [`docs/ARCHITECTURE.example.md`](./docs/ARCHITECTURE.example.md) にあります。

### 文書の言語

日本語の文書では、上の表の見出しをそのまま使います。ほかの言語では、見出しも本文もその言語で書きます(英語なら `## System Overview`)。既にある文書は文書の言語に合わせ、新しく作る文書は会話で使っている言語に合わせます。

### 書式に無い内容

8 つに当たらないセクション、最初の `##` より前の本文、`@` の取り込み行、frontmatter があっても、metatron は警告せず、直す候補にも消す候補にも挙げません。変えたいときは AI に頼んでください。

## CLI

```
metatron-run metatron.mjs <サブコマンド> [オプション]
```

`metatron-run` は Claude Code が PATH に載せるランチャーで、`AMATSUKA_JS_RUNTIME` で選んだ実行環境で CLI を動かします。Codex CLI と Grok Build で見つからないときは、SessionStart の案内文に載る絶対パスで、`node <絶対パス> <サブコマンド>` と呼びます。

| サブコマンド | 種別 | 概要 |
| --- | --- | --- |
| `get config` | 読 | 解決済みの絶対パス、既定値が適用された項目、拒否された設定値 |
| `get architecture [--section <見出し>]` | 読 | 全文またはセクション単位の取得。全文では行数と目安も返し、目安の 200 行を超えると警告する |
| `get domains` | 読 | ドメインマップの構造化取得(パースの成否と理由も返す) |
| `scan` | 読 | コードベース解析の事実を返す(書き込みなし) |
| `diff-architecture` | 読 | 現行 ARCHITECTURE との乖離候補と、技術スタック・コマンドの定義のありかを返す。見出しの文言と、無いセクションは調べない |
| `init-config [--document <名前>]` | 書 | `metatron.config.json` が無ければ作る。`--document` で管理する文書を設定する |
| `move-architecture --from <path>` | 書 | 移動を促す警告の候補(`get config` の `migrationCandidates`)を正本の `ARCHITECTURE.md` へ移し、`paths.architecture` に挙げていればそこから外す |
| `check` | 検査 | `## 禁止事項` の `metatron:checks` の定義を LLM なしで実行し、違反を返す。違反があれば exit 1 |

### 文書の書き込み

ARCHITECTURE の本文は CLI で書かず、`/metatron:init` と `/metatron:update` の手順の中で、AI が通常の編集ツールを使って書きます。承認した行だけに触れるので、人やほかのツールが書いた内容は残ります。

書いた後に、AI は書く前の文書との差分を見て、承認した文面のほかに変わった行が無いことを確かめます。続けて CLI で、閉じていないコードフェンスと、読めないドメインマップ・検査の定義が無いかを調べます。

スキルを通さない編集は止めません。SessionStart の案内が、更新の前に `updating-architecture` スキルを起動するよう AI に伝えます。想定外の書き込みは git の差分で確かめ、git で戻してください。

CLI の出力は常に JSON です。読み取り系は「読めなかった」も事実として返すため常に exit 0、書き込み系は拒否・失敗で非 0 になり、理由は JSON の `error` に入ります。

## 検査(`check`)

禁止事項のうち、ECMAScript の相対パスの import で判定できるものには、検査の定義を添えられます。定義は `## 禁止事項` に `json metatron:checks` のフェンスで書きます。`check` は定義を LLM なしで実行し、違反をファイルと行番号つきで返します。

````
```json metatron:checks
[
  {
    "id": "no-cross-package-src-import",
    "kind": "no-import",
    "from": ["packages/<pkg>/src/**"],
    "to": ["packages/*/src/**"],
    "exceptTo": ["packages/<pkg>/src/**"],
    "message": "他パッケージの src/ を import しない。共有する処理は packages/shared に置く"
  }
]
```
````

種類は `no-import` だけです。`from` に一致するファイルが、相対パスで `to` に一致するファイルを import すると違反になります。`from` の `<pkg>` はその区間の値を覚え、`exceptTo` の `<pkg>` を覚えた値に置き換えて照合します。項目と glob の規則は `references/check-format.md` にあります。文書に書いたコマンドは実行しません。

`pnpm run lint` などに組み込むときは、既存の lint の後に `check` をつなぎます。CLI の絶対パスは `get config` の `cli.path` が返します。lint の設定は `metatron-run` を PATH に持たないので、絶対パスで呼びます。プラグインの入る場所はバージョンで変わるので、絶対パスを設定に固定したときは、更新のたびに直してください。検査の定義を持たないプロジェクトは、lint に `check` を入れません。ブロックが無いと exit 2 になります。

| 終了コード | 意味 |
| --- | --- |
| 0 | 違反が無い |
| 1 | 違反がある |
| 2 | ARCHITECTURE が無い、`metatron:checks` のブロックが無い、定義が読めない、`from` に一致するファイルが無い、走査が 20,000 件を超えた |
| 3 | 想定外の内部エラー |

標準出力に JSON、標準エラーに `<file>:<line>: <message>(<specifier>)` の形の違反を 1 件 1 行で出します。hook からは実行しません。

限界は次のとおりです。

- 見るのは ECMAScript(`.ts` `.tsx` `.mts` `.cts` `.js` `.jsx` `.mjs` `.cjs`)の相対パス(`./` か `../`)の import だけです。他の言語のファイルは `skipped` に数えます。
- パッケージ名(workspace の名前や tsconfig の paths)を経由した import は見ません。
- 拡張子の補完とディレクトリの index の解決はしません。`vi.mock("x")` のような import でない参照も見ません。

## 4 つのイベントに掛ける 2 つのスクリプト

| hook | 役割 |
| --- | --- |
| **SessionStart**(`scripts/inject-context.mjs`) | 案内の後に ARCHITECTURE の本文を注入します。案内には CLI の起動コマンドと、委譲の依頼文への注意が載ります。ARCHITECTURE の更新は、`updating-architecture` スキルの起動へ誘導します。旧 rules が残っているときは、`/metatron:update` での対応を促します。今後の振る舞いを残す前に `placing-instructions` スキルを起動するよう 1 行で案内します |
| **SubagentStart**(`scripts/inject-context.mjs`) | サブエージェントに ARCHITECTURE の本文を注入します。`metatron.config.json` の `injection.excludeAgentTypes` に挙げた `agent_type` のサブエージェントには注入しません。サブエージェントの再開やチームメイトのメッセージでも発火しますが、同じサブエージェントには 1 回だけ注入します |
| **PreToolUse**(`scripts/inject-folder-context.mjs`) | `paths.architecture` に挙げたフォルダの中のファイルを Read・Write・Edit・NotebookEdit・Bash で扱うとき、そのフォルダの文書の本文を注入します(下の「フォルダごとの文書」) |
| **PostCompact**・**SessionStart** の clear と compact(`scripts/inject-folder-context.mjs`) | 会話を圧縮した後にフォルダの文書をもう一度注入できるよう、その会話で注入した記録を消します |

## 設定ファイル `metatron.config.json`(任意)

リポジトリのルート直下に置くと、ルートとは別にフォルダごとの ARCHITECTURE を登録できます。無くても全項目が既定値で動きます。旧既定の `docs/ARCHITECTURE.md` があるときだけ、下に書く移動の警告が出ます。`/metatron:init` と `/metatron:update` は、設定ファイルが無ければ `{ "version": 1 }` で作ります。Codiel はこのファイルの有無で Metatron の利用を判定するので、消さずにコミットしてください。

0.6 までの `CLAUDE.md` の `@ARCHITECTURE.md` の行は不要です。残っていると本文が二重に読み込まれるので、手で消してください。metatron はこの行を探しません。

```json
{
  "version": 1,
  "document": "ARCHITECTURE.md",
  "paths": {
    "architecture": ["packages/app/ARCHITECTURE.md"]
  }
}
```

`document` には、管理する文書を `ARCHITECTURE.md`・`CLAUDE.md`・`AGENTS.md` から選んで書きます。省くと `ARCHITECTURE.md` になり、ほかの値は警告を出して `ARCHITECTURE.md` として扱います。`CLAUDE.md` か `AGENTS.md` のときは `paths.architecture` を無視します。

`paths.architecture` には、ルートとは別にフォルダごとに置く `ARCHITECTURE.md` を、パスの文字列か配列で挙げます。ファイル名が `ARCHITECTURE.md` でないものは無視します。本文は、そのフォルダのファイルを扱うときに注入します(下の「フォルダごとの文書」)。フォルダの文書は、そのフォルダで起動した `/metatron:init` で作り、親の `/metatron:update` で直します。update は、ルートとフォルダの文書のどちらを直すかを選び、CLI に `--architecture <パス>` を渡します。旧バージョンの `paths.rulesDir`・`paths.gotchas`・`injection.enabled`・`injection.maxChars` は無視されます。

`injection.excludeAgentTypes` に `agent_type` を挙げると、そのサブエージェントには本文を注入しません(例: `["chat-history:chat-recorder"]`)。毎ターン起動される記録用のエージェントのように、技術的前提が要らないものを外すのに使います。

注入する本文は 10,000 文字までです。超えるときは、全文、見出しと各セクションの要約 1 行、見出しだけ、ファイルパスの案内だけ、の順に短くして収めます。案内の部分は短くしません。

0.6.3 までは `paths.architecture` が正本の位置で、既定値は `docs/ARCHITECTURE.md` でした。次のどちらかに当たると、`/metatron:update` でルートの `ARCHITECTURE.md` へ移すよう警告します。

- `docs/ARCHITECTURE.md` があり、`paths.architecture` に挙げていない。`docs/` のフォルダの文書として残すなら、`paths.architecture` に挙げます。
- ルートに `ARCHITECTURE.md` が無く、`paths.architecture` に挙げた文書がある(0.6.3 までに独自のパスを正本にしていた構成)。

`/metatron:update` は、ルートに正本が無いときは承認を得てから候補の文書を `ARCHITECTURE.md` へ移し、`paths.architecture` に挙げていたならそこから外します。ルートに正本があるのに残った文書は、フォルダの文書として `paths.architecture` に挙げるか、正本にまとめてから消すかを選ばせます。

### フォルダごとの文書

モノレポのように前提の違うプロジェクトを 1 つのリポジトリに置くときは、各プロジェクトのフォルダに `ARCHITECTURE.md` を置き、`paths.architecture` に挙げます。ルートの `ARCHITECTURE.md` には、リポジトリ全体に共通する前提だけを書きます。

```
.
├── ARCHITECTURE.md                 毎セッション注入する
├── metatron.config.json            "paths": { "architecture": ["packages/app/ARCHITECTURE.md", "packages/app/api/ARCHITECTURE.md"] }
└── packages/app/
    ├── ARCHITECTURE.md             packages/app/ の中のファイルを扱うときに注入する
    └── api/
        └── ARCHITECTURE.md         packages/app/api/ の中のファイルを扱うときに注入する
```

- 注入するのは、フォルダの中のファイルを Read・Write・Edit・NotebookEdit・Bash で扱うときです。
- 文書が symlink のときは、挙げたフォルダとリンク先のフォルダのどちらのファイルを扱っても注入します。
- 文書の実体が `metatron.config.json` のあるフォルダの中の通常のファイルでないとき(その外を指す symlink など)は、注入せずに警告を出します。ルートの `ARCHITECTURE.md` も同じです。警告はその会話で1回だけ出します。
- CLI も、実体がそのフォルダの外にある文書・フォルダと、`package.json` などの走査で読む設定ファイルを読みません。`get architecture` などは本文を返さず、`outside_root` で理由を返します。`metatron.config.json` がそのフォルダの外を指すときは、読まずに既定値を使い、警告を出します。
- Bash は、コマンドの語のうちパスに見えるものと `cd` の移動先で判定します。パスに見える語とは、`/` を含む語と、そのときのディレクトリにある名前の語です。
  - 引用符と行継続を解き、`;`・`&&`・`|`・サブシェル・バッククォートで区切られた各コマンドを見ます。
  - リダイレクトの先(`>`・`>>`・`&>`・`>&`・`<`)と `--opt=value` の value も見ます。
  - `cd` の移動先は、後に続く語の基準になります。サブシェル `( … )` の中の `cd` は、閉じた後には残りません。
  - コメント(`#` から行末)と heredoc の本文は見ません。
- 次の書き方は判定から漏れ、注入しません。シェルを動かさないと、どのファイルを扱うかが分からないためです。
  - 変数を含むパス(`cat $DIR/a.ts`・`cat $(pwd)/a.ts`)
  - glob(`cat pkg/*.ts`)
  - コマンドの先頭の語(`./pkg/run.sh` のように、フォルダの中のスクリプトを直接実行する場合)
  - スクリプトや別のプログラムの中で開くファイル(`node build.js` が中で読む `pkg/` のファイルなど)
  - オプションと値を続けて書いた形(`make -Cpkg`)
  - `pushd` や `git -C` で移った先からの相対パス(`pushd pkg && cat a.ts` の `a.ts`)。移った先のフォルダそのもの(`pkg`)は判定します
  - 前の Bash の呼び出しで `cd` した先からの相対パス。hook は Claude Code から作業ディレクトリを受け取ります。その値が前の `cd` を反映しないときに漏れます
- 逆に、ファイルを扱わない語でも注入することがあります。
  - 引用符の中の文字列(`git commit -m "pkg/a.ts を直す"`)
  - `/` を含む語は、ファイルでなくてもパスとして解決します。作業ディレクトリがフォルダの中にあると、`git log origin/main` の `origin/main` でもそのフォルダの文書が載ります
  - 害は、その会話で 1 回、本文が載ることだけです。
- 1 つのコマンドから拾うパスは先頭の 500 個までで、4,096 バイトを超える語は見ません。`paths.architecture` にフォルダの文書が無いときは、コマンドを解析しません。
- 同じ文書は、メインセッションとサブエージェントのそれぞれで 1 回だけ注入します。会話を圧縮した後(PostCompact と、SessionStart の clear・compact)は、もう一度注入します。
- フォルダが入れ子のときは、扱うファイルを含むフォルダの文書をすべて、外側から内側の順に注入します。上の例で `packages/app/api/` のファイルを扱うと、`packages/app/` と `packages/app/api/` の 2 つの文書が載ります。
- 本文は全体で 10,000 文字までです。複数の文書を全文のまま載せると上限を超えるときだけ、上限を文書の数で等分し、ルートの文書と同じ順に短くして収めます。
- 扱うファイルのパスと挙げた文書のパスは、どちらもシンボリックリンクを辿った実体で判定します。フォルダの文書そのものを扱うときは注入しません。
- `injection.excludeAgentTypes` に挙げたサブエージェントには、フォルダの文書も注入しません。`claude --agent` で起動したメインセッションは外しません。
- 注入した記録はプラグインのデータ領域(`${CLAUDE_PLUGIN_DATA}/folder-injected/`)に、会話ごとのディレクトリで置きます。データ領域が使えないときは、扱うたびに注入します。
- `--fork-session` で分けた会話は新しいセッションとして数えるので、元の会話で注入した文書がもう一度載ります。
- 記録を消すのは圧縮と `/clear` のときだけで、終わった会話の記録は残ります。1 件は空のファイルなので、増えて困ったら `folder-injected/` ごと消してください。
- サブエージェントの会話の圧縮で PostCompact がサブエージェントの `agent_id` 付きで発火するかは、公式文書に書かれていません。発火しないときは、そのサブエージェントには圧縮の後に注入し直しません。

### パスの書き方

- パスは設定ファイルのある位置(git リポジトリルートにフォールバック)からの**相対パス**です。絶対パスとルート外へ出るパスは拒否され、その要素だけ無視します。ルートの外かどうかは字句で判定し、symlink の実体がルートの外でも拒否しません。
- 環境変数によるパス指定はありません。共有資産の位置は、リポジトリにコミットされる場所で宣言します。
- 壊れた JSON や未知の `version` でも停止せず、既定値で動作します。

## 他プラグインとの関係

### Codiel

Codiel は **metatron が無くても動きます。** `/codiel:init` は ARCHITECTURE を作りません。ARCHITECTURE が無いか、ドメインマップが読めないときは、`/codiel:run` がドメイン別の境界を設けずに進めてよいかを確かめ、許可されればドメイン分割なしで進みます。metatron を併用すると、`/metatron:init` がシステム概要・ディレクトリ構成・ドメインマップ・テスト方針・禁止事項まで含む前提を作り、Codiel はそれをそのまま利用します。両者が共有するのはファイルの書式だけで、Codiel が metatron のインストール位置を参照することはありません。

Codiel の `capturing-intent` スキルによる ASIS 探索も、ARCHITECTURE を材料に使います。ドメインマップは探索スコープの決定にも使えます。こちらもファイルを直読するだけで、metatron の CLI には依存しません。

## 移行の注意

以前のバージョンを使っていたプロジェクトでは、次を確かめてください。

- 0.9.0 で、ARCHITECTURE への直接編集の拒否と、CLI の `stage-*`・`commit-*` のサブコマンドを廃止しました。これらを呼ぶ計画書やスクリプトがあれば、`/metatron:update` に置き換えてください。
- 以前の ADR と GOTCHAS の機能は廃止しました。`AMATSUKA_METATRON_ENABLE_ADR` と `AMATSUKA_METATRON_ENABLE_GOTCHAS` は読まれません。`.claude/settings.json` の `env` に書いてあるときは削除して構いません。
- `metatron.config.json` の `paths.gotchas` は無視されます。警告は出ません。
- 0.9.0 で、旧見出し(`## レイヤー構造`・`## ディレクトリ構成と責務`・`## 保護パス`・`## ADR 一覧`)の検出と移行を廃止しました。残っていてもそのまま使えます。新しい見出しへ移すか消したいときは、`/metatron:update` で頼んでください。
- `link-claude-md` が過去に `CLAUDE.md` へ足した `@docs/GOTCHAS.md` の行は、metatron は消しません。手で消してください。

## 対応するハーネス

Claude Code のほか、Codex CLI と Grok Build に対応しています。Antigravity には対応していません。

| 働き | Claude Code | Codex CLI 0.174.0 | Grok Build 1.0.106 |
| --- | --- | --- | --- |
| セッションの最初に案内と `ARCHITECTURE.md` の本文を注入する | 届く | 届く | 最初のツールの呼び出しの後に届く |
| サブエージェントに本文を注入する | 届く | 届く | サブエージェントの最初のツールの呼び出しの後に届く |
| フォルダのファイルを扱う前に、そのフォルダの文書を注入する | 届く | 届く | 届く |

- Codex CLI のサブエージェントは、親のセッションの文脈を引き継ぎます。サブエージェントの起動のイベントも発火し、本文はサブエージェントにも届きます。`codex exec` に `--ephemeral` を付けると、サブエージェントが起動しません。
- Codex CLI は、ファイルの作成と編集を `apply_patch` という1つのツールで行います。フォルダの文書の注入は、パッチの文面からパスを取り出して判定します。
- Codex CLI は、プラグインの hook を、対話の画面で信頼するまで実行しません。導入した後に `codex` を起動し、「Hooks need review」の画面で信頼してください。プラグインを入れ直すと、未信頼に戻ることがあります。信頼するまでは、エラーを出さず、注入も行われません。
- Grok Build は、セッションの開始とサブエージェントの起動のイベントが返した文面を、モデルに渡しません。本文は、セッションごとに最初のツールの呼び出しで1回だけ注入します。ツールを呼ばないセッションには届きません。Grok Build 向けの hook の宣言は `hooks/grok-hooks.json` にあり、`.grok-plugin/plugin.json` から指しています。
- Antigravity は、サブエージェントの起動のイベントも、ツールを通したまま文面を足す手段も持ちません。対象外にしています。
- `/metatron:init` などのコマンドとスキルは、Codex CLI と Grok Build では確かめていません。

## 文書の置き場

- `README.md`(このファイル): 利用者が読まなければこのプラグインを使えない情報
- `docs/rationale.md`: 設計根拠(MCP サーバー化を撤回した経緯を含む)
- `references/`: AI が実行時に読む正本(ARCHITECTURE の書式、ARCHITECTURE と `CLAUDE.md` の境界、設定スキーマ、CLI の使い方、執筆規律)
