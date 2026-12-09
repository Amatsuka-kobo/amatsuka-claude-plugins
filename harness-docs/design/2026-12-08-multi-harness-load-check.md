# Codex CLI・Grok Build・Antigravity でのプラグイン読み込みの実機検証

Issue #241 の記録である。親は #239。検証日は2026-12-08。

## 導入は既存の配布形で通り、導入後に動かない箇所が3種類ある

既存の `.claude-plugin/` を、Codex CLI と Grok Build はそのまま読む。Antigravity は `marketplace.json` を読めないが、プラグインのディレクトリを指定すれば導入時に自動で変換する。導入のためにハーネス別のマニフェストを生成する仕組みは要らない。

導入した後に動かなかった箇所は次のとおり。

| 箇所 | 確かめた結果 | 未確認 |
| --- | --- | --- |
| スキル本文の `${CLAUDE_PLUGIN_ROOT}` | Codex CLI と Grok Build では展開されず、シェルでも未設定だった | Antigravity は導入先の本文に文字列が残ることだけを確かめた |
| `.mcp.json` の `${CLAUDE_PLUGIN_ROOT}` | Codex CLI ではツールが1つも見えなかった。Grok Build ではツールの一覧が見えた | Antigravity での起動。3つとも、ツールを呼んだ結果 |
| SessionStart による注入 | Codex CLI と Grok Build では届かなかった | Antigravity。Codex CLI の対話画面で hook を信頼した後の発火 |

Issue #241 が求めた「ハーネス別の生成物が必要かどうか」は、次の状態である。

| 種類 | 判断 |
| --- | --- |
| スキル | 生成物は要らない。本文の `${CLAUDE_PLUGIN_ROOT}` を、4つのハーネスに共通の指し方へ置き換える |
| MCP | 決まっていない。Codex CLI で変数が展開されない原因を特定してから決める |
| hook | 決まっていない。3つのハーネスでの発火を確かめてから、プラグインごとに決める |

## 検証の条件

| 項目 | 値 |
| --- | --- |
| Codex CLI | codex-cli 0.167.1 |
| Grok Build | grok 1.0.106 |
| Antigravity | agy 1.5.25 |
| 題材 | gh-utility(スキル3件)、cogni-code(MCP サーバー)、native-japanese(hook) |
| 対象のコミット | a515ce44 |

確認は2つの環境で行った。

| 環境 | 行った確認 |
| --- | --- |
| `HOME` と `CODEX_HOME` を一時ディレクトリに向けた環境 | 確認点1、確認点4、Antigravity の導入と変換、`grok inspect` |
| 利用者の普段の環境 | 確認点2、確認点3、MCP のツールの一覧。`codex exec` と `grok -p` を1回ずつ実行した |

Issue #241 は設定を隔離して行うと定めていた。モデルを動かす確認は認証が必要だったので、利用者の承認を得て普段の環境で行った。3件を一時登録し、終了時に登録を削除した。削除した後の `codex plugin marketplace list`・`grok plugin marketplace list`・`grok plugin list` は、登録する前と同じだった。プラグインのキャッシュが残ったかは確かめていない。

`codex exec` と `grok -p` は、リポジトリの外の空のディレクトリで実行した。Grok Build はプロジェクトの `.claude/settings.json` も読むので、リポジトリの中で実行すると、導入した3件以外のプラグインが結果に混ざる。

Codex CLI の最新は 0.174.0 である。0.167.1 の結果が最新でも同じかは確かめていない。

## 確認点1: Codex CLI と Grok Build は既存の marketplace.json を無改造で読む

| ハーネス | コマンド | 結果 |
| --- | --- | --- |
| Codex CLI | `codex plugin marketplace add <repo>` | `.claude-plugin/marketplace.json` を読み、18件が `codex plugin list` に出た |
| Codex CLI | `codex plugin add <plugin>@amatsuka-claude-plugins` | 3件とも導入できた。バージョンは `.claude-plugin/plugin.json` の値になった |
| Grok Build | `grok plugin marketplace add <repo>` | 18件を認識した。マーケットプレイスの名前はディレクトリ名になった |
| Grok Build | `grok plugin install <plugin> --trust` | 3件とも導入できた。`grok plugin details` はスキル・MCP サーバー・hook を部品として示した |
| Antigravity | `agy plugin validate <repo>/.claude-plugin/marketplace.json` | 失敗した |
| Antigravity | `agy plugin validate <repo>/plugins/<plugin>` | 失敗した。Claude Code 用のプラグインは `plugin install` が変換すると案内された |
| Antigravity | `agy plugin install <repo>/plugins/<plugin>` | 3件とも導入できた |

Antigravity の `marketplace.json` の検証は、次のエラーで失敗した。

```
✗ .: failed to parse marketplace.json: json: cannot unmarshal string into Go struct field manifest.plugins.0.source of type marketplace.manifestSource
```

Antigravity の導入は、次のように表示した。

```
[ok]    native-japanese
        ✔ hooks       : 2 installed (PostToolUse, SessionStart)
        ⚠ SubagentStart hooks skipped: there is no SubagentStart event
        ⚠ UserPromptSubmit hooks skipped: there is no UserPromptSubmit event
```

変換の内容は次のとおり。

- `.mcp.json` を `mcp_config.json` に変え、`${CLAUDE_PLUGIN_ROOT}` を導入先の実パスに書き換えた。
- `hooks/hooks.json` を `hooks.json` に変え、コマンドを `node "./scripts/check.mjs"` の相対パスにした。公式文書は、hook の cwd をプラグインのルートとしている。この cwd は実機で確かめていない。
- matcher のツール名を置き換えた。`Write|Edit|MultiEdit|NotebookEdit` に当たる matcher は `write_to_file|write_file|replace_file_content|edit_file|multi_replace_file_content|notebook_edit` になり、`Read` は `view_file|read_file` になった。
- native-japanese の4イベントのうち、SessionStart と PostToolUse を残し、SubagentStart と UserPromptSubmit を除いた。
- スキルの本文は書き換えなかった。

確かめたのは、ローカルのディレクトリを指定した導入だけである。Git の URL でモノレポの `plugins/<plugin>` を指定できるかは確かめていない。

`grok inspect` をリポジトリの中で実行すると、プロジェクトの `.claude/settings.json` で有効なこのリポジトリのプラグイン10件が、プラグインとして出た。`.claude/agents` の13件は、プロジェクトのエージェントとして出た。プロジェクトを信頼していない状態では、スキルと hook は0件と表示された。

## 確認点2: スキル本文の `${CLAUDE_PLUGIN_ROOT}` は Codex CLI と Grok Build で展開されない

`issue-triage` の本文から `list-issues.mjs` を含む行を原文のまま引用させた。

| ハーネス | 引用された行 | モデルの補足 |
| --- | --- | --- |
| Codex CLI | `node "${CLAUDE_PLUGIN_ROOT}/scripts/list-issues.mjs"` | 変数はシェルで未設定。スクリプトは導入先のプラグインのルートにある |
| Grok Build | `node "${CLAUDE_PLUGIN_ROOT}/scripts/list-issues.mjs"` | 変数は未設定。スクリプトは `installed-plugins/gh-utility-<id>/scripts/list-issues.mjs` にある |

スキルの一覧には、どちらでも `issue-craft`・`issue-split`・`issue-triage` の3件が出た。Antigravity では、導入先の SKILL.md に同じ文字列が残ることだけを確かめた。

相対パスへの置き換えでは届かない。シェルのコマンドに書いた相対パスは、SKILL.md の位置ではなくシェルの cwd を起点に解決するので、`../../scripts/x.mjs` と書くだけでは届かない。2つのモデルは、導入先にあるスクリプトの場所を自分で答えた。モデルは SKILL.md のあるディレクトリを知っているので、そこを起点に絶対パスを組み立てさせる書き方にした。結果は「スクリプトと文書は、読んでいるファイルを起点にした `<plugin-root>` で指す」のセクションにある。

## 確認点3: SessionStart による注入は Codex CLI と Grok Build で届かなかった

#241 の時点の結果である。原因と、信頼した後の結果は「hook は4つのハーネスで発火するが、注入が届くのは Claude Code・Codex CLI・Antigravity である」のセクションに書いた。

native-japanese は SessionStart で、「日本語の書き方」という見出しの規律を `hookSpecificOutput.additionalContext` に入れて返す。この見出しがコンテキストにあるかを尋ねた。

| ハーネス | 結果 |
| --- | --- |
| Codex CLI | 無い。`codex exec --json` のイベントに「hook」を含む行は0件だった |
| Grok Build | 無い |
| Antigravity | 確かめていない。変換後も SessionStart の hook は残っている |

Codex CLI で届かなかった原因は特定していない。公式文書には、プラグインの hook は利用者が信頼の操作をするまで動かないとある。`codex exec` では信頼の操作ができないので、対話の画面での確認が残っている【要確認】。`codex features list` は、`hooks` を有効、`plugin_hooks` を「removed」と表示した。

Grok Build の公式文書は、SessionStart の標準出力を無視すると書いている。JSON の `additionalContext` も無視するのかは、文書からは判断できなかった【要確認】。同じ文書は、PreToolUse・PostToolUse・PostToolUseFailure の `additionalContext` と Stop のフィードバックは届くとしている。これらの発火は確かめていない。

## 確認点4: `.antigravity-plugin/` のマニフェストは `.claude-plugin/` と共存する

gh-utility のコピーに `.antigravity-plugin/plugin.json` を加えて確かめた。Codex CLI 独自のマニフェストは置いていない。

| ハーネス | 結果 |
| --- | --- |
| Antigravity | `agy plugin validate --strict` が通った。検証の対象として `.antigravity-plugin/plugin.json` のパスが表示された |
| Codex CLI | `.claude-plugin/plugin.json` を読んで導入できた |
| Grok Build | `grok plugin validate` が通った |

Issue #241 は、Codex CLI と Antigravity がどちらもプラグインのルートに `plugin.json` を求める場合の衝突を心配していた。Codex CLI は `.claude-plugin/` で導入できるので、ルートに Codex CLI 用の `plugin.json` を置かない限り衝突しない。MCP の対応で Codex CLI 独自のマニフェストが必要になった場合は、3種類を並べたときの優先順位を確かめる必要がある。

## MCP サーバーのツールは Grok Build で見え、Codex CLI では見えなかった

cogni-code のツール名を尋ねた。

| ハーネス | 結果 |
| --- | --- |
| Codex CLI | 1つも見えなかった。`codex mcp list` は引数を `${CLAUDE_PLUGIN_ROOT}/dist/server.mjs` のまま示した |
| Grok Build | `cogni-code__inspect` など9件が見えた |
| Antigravity | 設定の変数は実パスに書き換わった。起動は確かめていない |

Codex CLI では、引数の変数が展開されずにサーバーの起動に失敗したと推定する。起動時のエラーは採取していない【要確認】。

どのハーネスでも、ツールを呼んだ結果は確かめていない。cogni-code は、MCP の `roots/list` も `CLAUDE_PROJECT_DIR` も使えないと、ツールを呼んだ時点でエラーにする。`CLAUDE_PLUGIN_DATA` が無いと、承認の記録を `~/.claude/` の下に書く。これらの変数が各ハーネスで設定されるかも確かめていない。

## スクリプトと文書は、読んでいるファイルを起点にした `<plugin-root>` で指す

#248 で決めた指し方である。`${CLAUDE_PLUGIN_ROOT}` は使わない。

- スキルの本文には、「この SKILL.md の 2 つ上のディレクトリがプラグインのルートである。`<plugin-root>` をその絶対パスに置き換える。」と書き、コマンドを `node "<plugin-root>/scripts/x.mjs"` と書く。
- `references/` の文書には、「この文書の 1 つ上のディレクトリがプラグインのルートである。」と書く。この文書は複数のスキルから読まれるので、スキルではなく文書自身を起点にする。
- 段数は、そのファイルからプラグインのルートまでの実際の深さに合わせる。

gh-utility の3箇所をこの形に置き換え、`issue-triage` の2つのコマンドを実行する形で出力させた。

| ハーネス | 出力されたパス | スクリプトの実在 |
| --- | --- | --- |
| Claude Code | `--plugin-dir` で指定したディレクトリの `scripts/` | 実在した |
| Codex CLI 0.167.1 | `plugins/cache/amatsuka-claude-plugins/gh-utility/0.5.4-dev/scripts/` | 実在した |
| Grok Build 1.0.106 | `installed-plugins/gh-utility-<id>/scripts/` | 実在した |
| Antigravity 1.5.25 | `config/plugins/gh-utility/scripts/` | 実在した |

4つとも、スキルの本文のコマンドと `references/` の文書のコマンドの両方が、導入先の絶対パスになった。コマンドの実行までは行っていない。

## スキルだけのプラグイン3つとプロジェクトのスキルは、4つのハーネスで読める

同じ指し方を basic-design(#253)と prompt-smith(#261)に当て、変数を使わない test-driven-development(#249)とプロジェクトのスキル(#242)も確かめた。

| 対象 | 確かめた内容 | Claude Code | Codex CLI | Grok Build | Antigravity |
| --- | --- | --- | --- | --- | --- |
| basic-design | スクリプト2本と `writing.md` のパスが実在する | 実在した | 実在した | 実在した | 実在した |
| prompt-smith | `run-loop.mjs`・`eval-review.html`・`description-guide.md` のパスが実在し、スキル3件が一覧に出る | 満たした | 満たした | 満たした | 満たした |
| test-driven-development | `tdd` が一覧に出て、本文の見出し7件を読める | 確かめていない | 読めた | 読めた | 読めた |
| プロジェクトのスキル5件 | 作業ディレクトリのスキルが一覧に出る | 出た | 出た | 出た | 出た |

- どれも、コマンドとスキルの実行までは行っていない。
- 参照文書は、SKILL.md からの相対パス(`../../references/x.md`)で指す。文書を読むのはモデルなので、読んでいる SKILL.md を起点に解決される。
- prompt-smith の `skill-creator` は、`<plugin-root>` の定義を本文の冒頭に1回だけ置いた。57行離れたコマンドでも、3つのハーネスが置き換えた。
- test-driven-development は変更していない。1回目の確認では、プロンプトでコマンドの実行をすべて禁じたため、Codex CLI が本文を読めなかった。Codex CLI はスキルの本文をシェルのコマンドで読む。読み取りのコマンドを許すと読めた。
- プロジェクトのスキルは実体を `.agents/skills` に置き、`.claude/skills` を symlink にした。3つのハーネスは、プラグインの登録なしで作業ディレクトリのスキルを読んだ。
- #249 と #242 の確認では、Codex CLI は 0.174.0 だった。

## MCP サーバーは、変数が置き換わらなくても起動する形で宣言する

#250 で決めた形である。cogni-code に当て、jevriel(#254)も同じ形を使う。

### ハーネスごとの起動のされ方

最小の MCP サーバーを複数の形で宣言した検証用のプラグインで確かめた。

| 項目 | Claude Code 2.1.339 | Codex CLI 0.174.0 | Grok Build 1.0.106 | Antigravity 1.5.25 |
| --- | --- | --- | --- | --- |
| 引数の `${CLAUDE_PLUGIN_ROOT}` | 置き換える | 置き換えない | 置き換える | 導入時に絶対パスへ書き換える |
| 引数の `${PLUGIN_ROOT}` | 起動しない | 置き換えない | 起動しない | 置き換える |
| 既定の作業ディレクトリ | プロジェクト | プロジェクト | プロジェクト | プラグインのルート |
| `"cwd": "./"` | 無視する | プラグインのルートへ移す | 無視する | プラグインのルートのまま |
| サーバーに渡す環境変数 | `CLAUDE_PLUGIN_ROOT`・`CLAUDE_PLUGIN_DATA`・`CLAUDE_PROJECT_DIR` | なし | なし | `PLUGIN_ROOT`・`PLUGIN_DATA` |
| `roots` の能力 | 宣言する | 宣言しない | 宣言しない | 宣言する |
| `roots/list` の応答 | プロジェクト | 空の一覧 | 空の一覧 | プロジェクト |
| プロジェクトを知る手段 | `roots/list` | 呼び出しの `_meta` の `sandboxCwd` | 作業ディレクトリ | `roots/list` |
| クライアントが名乗る名前 | `claude-code` | `codex-mcp-client` | `grok-shell-<サーバー名>` | `antigravity-client` |

- #241 で Codex CLI からツールが見えなかった原因は、引数の変数が置き換わらず、`node` がファイルを見つけられずに終了していたことである。サーバーの宣言そのものは読まれていた。
- Codex のソースには `${PLUGIN_ROOT}` を置き換える処理があるが、0.174.0 の実機では置き換わらなかった。
- Codex CLI は、サーバーが能力 `codex/sandbox-state` を宣言すると、ツールの呼び出しの `_meta` に `sandboxCwd` を付ける。
- ヘッドレス実行では、4つとも elicitation に「取り消し」を返した。対話の画面での応え方は確かめていない。
- Codex CLI 0.167.1 では確かめていない。手元の CLI が 0.174.0 に上がっていた。

### 決めた形

```json
{
  "command": "node",
  "args": ["-e", "<読み込みのコード>", "${CLAUDE_PLUGIN_ROOT}"],
  "cwd": "./"
}
```

- 読み込みのコードは、引数が絶対パスならそこから `dist/server.mjs` を読み込む。変数が置き換わるハーネスと、導入時に書き換えるハーネスが当たる。
- 引数が絶対パスでないときは、作業ディレクトリが `~/.codex` の下にあるときだけ、作業ディレクトリから読み込む。Codex CLI が当たる。
- どちらでもなければ、エラーで終了する。変数を置き換えず `cwd` も移さないハーネスで、プロジェクトの `dist/server.mjs` を読み込まないためである。
- `sh` を使わない。Windows でも同じ宣言で起動させるためである。

### 許可するディレクトリと承認の記録

- クライアントが `roots` の能力を宣言するときは、これまでどおり `roots/list` を使う。
- 宣言しないときは、`CLAUDE_PROJECT_DIR`、Codex の `sandboxCwd`、Grok の作業ディレクトリの順に使う。`sandboxCwd` と作業ディレクトリは、クライアントがその名前を名乗ったときだけ使う。
- ファイルシステムのルート、ホームディレクトリとその祖先、プラグインのルートの中は使わない。
- 承認の記録は、`CLAUDE_PLUGIN_DATA`、`PLUGIN_DATA`、Codex は `~/.codex`、Grok は `~/.grok`、どれでもなければ `~/.claude` の順に置く。置き場は利用者が選んだ(2026-12-08)。

### 実物での確認

cogni-code の `symbols` を、リポジトリの TypeScript のファイルに対して呼んだ。

| ハーネス | 見えたツール | 呼び出し |
| --- | --- | --- |
| Claude Code | 9 | 結果が返った |
| Codex CLI | 9 | 結果が返った |
| Grok Build | 9 | 結果が返った |
| Antigravity | 9 | 結果が返った |

- Antigravity は `--dangerously-skip-permissions` を付けて実行した。付けないヘッドレス実行は、MCP のツールの呼び出しを拒否する。
- Antigravity は、外を指す symlink を含むディレクトリを導入できない。pnpm の `node_modules` があるローカルのディレクトリからは導入に失敗したので、`node_modules` を除いたコピーから導入した。
- Codex CLI は、検証用のツールの呼び出しをヘッドレス実行で拒否したが、cogni-code のツールは通した。cogni-code のツールは読み取り専用と宣言している。

### jevriel に当てた結果

#254 で、同じ形を jevriel に当てた。追加で分かったことは次のとおりである。

- Codex CLI は、MCP サーバーへ環境変数を9個しか渡さない。`HOME`・`PATH`・`USER`・`LANG`・`SHELL` は渡り、利用者が設定した API キーは渡らない。
- `.mcp.json` に `"env_vars": ["TYPESAFE_API_KEY"]` と書くと、Codex CLI はその変数を渡す。`"env": {"X": "${X}"}` の形は、文字列のまま渡る。
- Claude Code と Grok Build は `env_vars` を無視し、すべての環境変数を渡す。Antigravity は導入時に `env_vars` を落とし、すべての環境変数を渡す。
- jevriel は、プロジェクトのディレクトリを起動時に1回だけ決めていた。ツールの呼び出しごとに決める形に変え、`CLAUDE_PROJECT_DIR`、`roots/list` の最初のディレクトリ、Codex の `sandboxCwd`、作業ディレクトリの順に使う。
- Codex CLI は、jevriel のツールの呼び出しをヘッドレス実行で拒否した。cogni-code のツールは通した。cogni-code は読み取り専用と宣言していて、jevriel は宣言していない。
- `judging` スキルの `allowed-tools` は、Claude Code が付ける名前と違っていて、許可が効いていなかった。`mcp__plugin_jevriel_jevriel__*` に直した。直すかどうかは利用者が選んだ(2026-12-08)。

`api_list_operations` を、相対パスの OpenAPI 定義に対して呼んだ。外部の API は呼んでいない。

| ハーネス | `judging` スキル | 見えたツール | 呼び出し |
| --- | --- | --- | --- |
| Claude Code | 読めた | 11 | 結果が返った |
| Codex CLI | 読めた | 11 | `-c` で渡した実行で結果が返った |
| Grok Build | 読めた | 11 | 結果が返った |
| Antigravity | 読めた | 11 | 結果が返った |

- Jev を呼ぶツールは、どのハーネスでも確かめていない。API キーが Codex CLI のサーバーに届くことは、検証用のサーバーで確かめた。

## hook は4つのハーネスで発火するが、注入が届くのは Claude Code・Codex CLI・Antigravity である

#251 の結果である。8つのイベントに hook を宣言した検証用のプラグインで確かめた。hook は標準入力・作業ディレクトリ・環境変数を記録し、イベントごとに合言葉を返す。モデルに合言葉を答えさせて、出力が届いたかを判定した。確認点3の【要確認】は、この結果で解消した。

### イベントごとの結果

| イベント | Claude Code 2.1.339 | Codex CLI 0.174.0 | Grok Build 1.0.106 | Antigravity 1.5.25 |
| --- | --- | --- | --- | --- |
| SessionStart の注入 | 届く | 届く | 発火するが届かない | 届く(出力の形が違う) |
| UserPromptSubmit の注入 | 届く | 届く | 発火するが届かない | イベントが無い |
| PreToolUse の拒否 | 届く | 届く | 届く | 届く(出力の形が違う) |
| PostToolUse の差し戻し | 届く | 届く | 届く | 発火するが届かない |
| Stop の差し戻し | 届く | 届く | 届く | 届く |
| SubagentStart の注入 | 確かめていない | 届く | 発火するが届かない | イベントが無い |
| SubagentStop | 確かめていない | 発火する | 発火する | イベントが無い |
| PostToolUseFailure | 確かめていない | 確かめていない | 確かめていない | イベントが無い |

- Codex CLI は、対話の画面で hook を信頼した後の結果である。信頼する前は、プラグインの hook を1つも実行しない。
- この表の Codex CLI のサブエージェントの行は、`codex exec --ephemeral` での結果で、誤りだった。`--ephemeral` ではサブエージェントの起動そのものが失敗する。正しい結果は「Codex CLI のサブエージェントには、親の文脈と SubagentStart の注入の両方が届く」のセクションに書いた。
- Grok Build の公式文書は、PostToolUseFailure をツールの起動の失敗か MCP のエラーで発火すると書いている。今回の手順では起こしていない。
- Antigravity は、導入時に PostToolUseFailure・SubagentStart・SubagentStop の宣言を「イベントが無い」として飛ばした。UserPromptSubmit も変換の対象に無い。

### hook のプロセスの環境

| 項目 | Claude Code | Codex CLI | Grok Build | Antigravity |
| --- | --- | --- | --- | --- |
| コマンドの `${CLAUDE_PLUGIN_ROOT}` | 置き換える | 置き換える | 置き換える | 導入時に `./` へ書き換える |
| 作業ディレクトリ | プロジェクト | プロジェクト | プロジェクト | プラグインのルート |
| `CLAUDE_PLUGIN_ROOT` | 渡る | 渡る | 渡る | 渡らない |
| `CLAUDE_PLUGIN_DATA` | 渡る | 渡る | 渡る | 渡らない |
| `CLAUDE_PROJECT_DIR` | 渡る | 渡らない | 渡る | 渡らない |
| ハーネス固有の変数 | なし | `PLUGIN_ROOT`・`PLUGIN_DATA` | `GROK_PLUGIN_ROOT`・`GROK_PLUGIN_DATA`・`GROK_WORKSPACE_ROOT` | `PLUGIN_ROOT`・`PLUGIN_DATA` |
| プロジェクトのディレクトリ | 入力の `cwd` | 入力の `cwd` | 入力の `cwd` | 入力の `cwd`・`workspacePaths` |

- MCP サーバーと違い、Codex CLI は hook のコマンドの変数を置き換え、環境変数も渡す。
- 波括弧なしの `$CLAUDE_PLUGIN_ROOT` をシェルに展開させる形も、Claude Code・Codex CLI・Grok Build で発火した。

### 入力と出力の形

| 項目 | Claude Code | Codex CLI | Grok Build | Antigravity |
| --- | --- | --- | --- | --- |
| 入力のキー | snake_case | snake_case | snake_case と camelCase の両方 | camelCase |
| イベント名 | `hook_event_name` | `hook_event_name` | `hook_event_name` | `hookEventName` |
| ツールの呼び出し | `tool_name`・`tool_input` | `tool_name`・`tool_input` | `tool_name`・`tool_input` | `toolCall.name`・`toolCall.args` |
| シェルのツール名 | `Bash` | `Bash` | `run_terminal_command` | `run_command` |
| シェルの引数 | `command` | `command` | `command` | `CommandLine` |
| 注入の出力 | `hookSpecificOutput.additionalContext` | 同じ | 捨てる | `injectSteps[].systemMessage.systemMessage` |
| 拒否の出力 | `hookSpecificOutput.permissionDecision: "deny"` | 同じ | 同じ | `decision: "deny"`・`reason` |
| PostToolUse の差し戻し | `decision: "block"`・`reason` | 同じ | 同じ | 手段が見つからない |
| Stop の差し戻し | `decision: "block"`・`reason` | 同じ | 同じ | `decision: "continue"`・`reason`。`"block"` でも続行した |

- Antigravity は、Claude Code の形の拒否を返してもエラーにせず、ツールをそのまま実行した。PreToolUse で止めるプラグインは、出力の形を変えない限り、導入できても止める働きをしない。
- Antigravity の公式文書は、PostToolUse の出力を空のオブジェクトとだけ書いている。`injectSteps` を返しても届かなかった。
- Grok Build の公式文書は、SessionStart の標準出力を無視し、UserPromptSubmit の `additionalContext` を捨てると書いている。実機も同じだった。
- Grok Build の公式文書は、`matcher` に書いた `Bash`・`Read`・`Edit` のような Claude のツール名を、Grok の名前へ自動で対応付けると書いている。入力の `tool_name` は `run_terminal_command` のまま届くので、スクリプトの中でツール名を判定している箇所は当たらない。
- Antigravity の公式文書は、`matcher` をツール名とそのまま比べ、別名を当てないと書いている。`matcher` に `Bash` や `Write|Edit` を書いた宣言は、Antigravity では当たらない。

### Grok Build の注入は、出力の形と実行の形を変えても届かなかった

Grok Build の公式文書のイベントの表には、SessionStart と SubagentStart が載っている。実機でも両方とも発火した。届かないのは、hook が返した文面である。3通りで確かめた。

| 実行の形 | hook の出力 | SessionStart | UserPromptSubmit |
| --- | --- | --- | --- |
| ヘッドレス実行(`grok -p`) | `hookSpecificOutput.additionalContext` | 届かない | 届かない |
| ヘッドレス実行(`grok -p`) | 文面をそのまま標準出力へ書く | 届かない | 届かない |
| 対話の画面 | `hookSpecificOutput.additionalContext` | 届かない | 届かない |

- 対話の画面でも、SessionStart と UserPromptSubmit の hook は発火していた。
- SubagentStart は、ヘッドレス実行と `additionalContext` の組み合わせだけで確かめた。発火し、文面はサブエージェントに届かなかった。
- Grok Build のリポジトリの利用者向けの文書は、SessionStart の標準出力を無視し、UserPromptSubmit の `additionalContext` を捨てると書いている。`https://docs.grok.com/build/features/hooks` は、文脈に足す手段をどのイベントについても書いていない。

同じページから、止める働きに関わる既定も分かった。

- hook は既定で、時間切れ・異常終了・不正な出力のときにツールを通す。`"failClosed": true` が効くのは PreToolUse と UserPromptSubmit だけである。
- 時間切れの既定は、PreToolUse が5秒、UserPromptSubmit が30秒、PostToolUse と Stop が600秒である。

### Grok Build では、MCP の `instructions`・ルールのファイル・PreToolUse の注記が文脈に届く

hook の注入に代わる手段を、Grok Build 1.0.106 のヘッドレス実行で測った。それぞれに別の合言葉を持たせ、モデルとサブエージェントに答えさせた。

| 手段 | メインのモデル | サブエージェント | プラグインだけで完結するか |
| --- | --- | --- | --- |
| MCP サーバーの `instructions` | 届く | 確かめていない | 完結する。`.mcp.json` を同梱する |
| `~/.grok/rules/` に事前に置いたファイル | 届く | 届く | 完結しない。利用者のディレクトリにファイルを置く |
| SessionStart の hook が書いたルールのファイル | 届かない | 確かめていない | 完結する |
| PreToolUse の `additionalContext`(ツールは通す) | 届く | 届く | 完結する |

- MCP サーバーの `instructions` は、セッションの最初からモデルの文脈にあった。ツールを1つも呼ばなくても届く。
- SessionStart の hook がファイルを書いた回のセッションでは、そのファイルは読まれなかった。次のセッションからは、事前に置いたファイルと同じ扱いになる。
- PreToolUse の `additionalContext` は、ツールの実行の後に届く。サブエージェントの中のツールの呼び出しでは、入力に `subagent_type` が付くので、サブエージェント向けの文面を返せる。
- 公式の文書は、PostToolUse と PostToolUseFailure の `additionalContext` も届くと書いている。実機では確かめていない。
- プラグインが同梱できるのは、スキル・コマンド・エージェント・hook・MCP サーバー・LSP サーバーである。ルールは同梱できない。
- Grok Build は `.claude/rules/`・`CLAUDE.md`・`AGENTS.md` も読む。Claude Code 向けに置いたルールのファイルは、Grok Build にも読まれる。
- 対話の画面では確かめていない。

Claude Code の3つの働きに当てはめると、次のようになる。

| Claude Code の働き | Grok Build で最も近い手段 | 足りない点 |
| --- | --- | --- |
| SessionStart の注入 | MCP サーバーの `instructions` | サーバーの起動時に決まる文面しか返せない |
| UserPromptSubmit の注入 | PreToolUse の `additionalContext` | ツールを呼ばないターンには届かない。ターンの最初の応答には間に合わない |
| SubagentStart の注入 | サブエージェントの中の PreToolUse の `additionalContext` | サブエージェントが最初のツールを呼ぶまで届かない |

### Grok Build では、PreToolUse で全文を1回だけ返す

Grok Build での注入の形は、利用者が決めた(2026-12-09)。MCP サーバーの `instructions` は使わない。

- 全文は、PreToolUse の `additionalContext` で返す。ツールは通す。
- 返すのは、セッションごとに最初のツールの呼び出しの1回だけにする。
- hook は、入力の `session_id` の名前で目印のファイルを排他で作る。作れたときだけ全文を返す。置き場は `CLAUDE_PLUGIN_DATA` の下にする。
- Grok Build 向けの hook の宣言は、`.grok-plugin/plugin.json` の `hooks` から指す別のファイルに置く。Claude Code が読む `hooks/hooks.json` と `.claude-plugin/plugin.json` は変えない。

Claude Code との違いは次のとおりである。

- 全文が届くのは、最初のツールの呼び出しの後である。ツールを呼ばないセッションには届かない。
- プロンプトごとの要約は届かない。
- 文脈の圧縮で全文が消えた後は、再び返す仕組みが要る。PostCompact で目印を消す案があり、PostCompact の発火は確かめていない。

決める前に測った結果は次のとおりである。Grok Build 1.0.106 のヘッドレス実行で測った。

| 測った点 | 結果 |
| --- | --- |
| 約9,000字の `additionalContext` | 切り詰められずに届いた。文書の上限は10,000字である |
| 2回目のツールの呼び出し | 目印のファイルがあり、何も返さなかった |
| サブエージェントの `session_id` | メインと別の値だった。サブエージェントの最初のツールの呼び出しで、全文が1回届いた |
| `.grok-plugin/plugin.json` の `hooks` | Grok Build はこの宣言だけを読み、`hooks/hooks.json` を読まなかった |
| `.grok-plugin/plugin.json` の `mcpServers` | Grok Build だけがサーバーを登録した。Claude Code・Codex CLI・Antigravity は登録しなかった |
| プラグインの削除 | `CLAUDE_PLUGIN_DATA` の下の目印のファイルも消えた |

- Grok Build は、マニフェストをプラグインのルートの `plugin.json`、`.grok-plugin/plugin.json`、`.claude-plugin/plugin.json` の順に探す。公開されているソース(1.0.45 時点)による。
- `.grok-plugin/plugin.json` を置くと、Grok Build は `.claude-plugin/plugin.json` を読まない。名前・説明・バージョンは、両方に書く。
- `.grok-plugin/plugin.json` の `hooks` は、`hooks/hooks.json` を置き換える。Grok Build でも働かせたい既存の hook は、Grok Build 向けの宣言にも書く。

採らなかった `instructions` について測った結果も残す。

| 測った点 | 結果 |
| --- | --- |
| 届く長さ | 先頭の約2,048字まで。日本語でも英語でも同じ位置で切れたので、文字数の上限と判断した |
| サブエージェント | 届いた |
| ツールを持たないサーバー | `instructions` が1字も届かなかった |

### native-japanese は、Codex CLI と Grok Build に対応し、Antigravity を対象外にした

#256 の結論である。利用者が決めた(2026-12-09)。いったん3つとも対象外と決めた後に、Antigravity だけを対象外にする形へ変えた。

| 働き | Codex CLI | Grok Build |
| --- | --- | --- |
| セッションの最初の注入 | そのまま届く | PreToolUse で全文を1回だけ返す |
| サブエージェントへの注入 | そのまま届く | サブエージェントの最初のツールの呼び出しで全文を返す |
| プロンプトごとの要約 | そのまま届く | 届かない |
| 文書を読んだ後の注入 | 届かない | `read_file` と `target_file` を受ける |
| 書き込み後の差し戻し | `apply_patch` のパッチを読み解く | `write` と `search_replace` を受ける |

ファイルのツールが hook に渡る形は、ハーネスごとに違う。

| 操作 | Claude Code | Grok Build | Codex CLI |
| --- | --- | --- | --- |
| 作成 | `Write`。`file_path`・`content` | `write`。同じ引数 | `apply_patch`。`command` にパッチの文面 |
| 編集 | `Edit`。`file_path`・`old_string`・`new_string` | `search_replace`。同じ引数 | `apply_patch`。`command` にパッチの文面 |
| 読み取り | `Read`。`file_path` | `read_file`。`target_file` | `Bash`。`cat` のコマンド |

- Codex CLI の hook の出力の形は Claude Code と同じだが、ツールの入力の形は別物である。入力を読み解く hook は、Codex CLI 向けの処理が要る。
- Codex CLI の `matcher` は、`apply_patch` に `Write` と `Edit` の別名を当てる。`hooks/hooks.json` の `matcher` は変えずに当たった。
- Codex CLI の `apply_patch` は、1回の呼び出しで複数のファイルを書ける。検査はファイルごとに行い、差し戻しを1つにまとめる。
- Grok Build 向けの宣言は、`.grok-plugin/plugin.json` の `hooks` から `hooks/grok-hooks.json` を指す。

実物で確かめた結果は次のとおりである。違反のある文を1つ含むファイルを作らせた。

| ハーネス | 規律の全文 | プロンプトごとの要約 | 差し戻し |
| --- | --- | --- | --- |
| Codex CLI 0.174.0 | 届いた | 届いた | 届いた |
| Grok Build 1.0.106 | 届いた | 届かなかった | 届いた |

- Codex CLI は、対話の画面で hook を信頼した後の結果である。
- 形態素解析の取得は、確認では止めた。
- サブエージェントへの注入と、文書を読んだ後の注入は、実物では確かめていない。検証用のプラグインと単体のテストで確かめた。

### guidepost は、Codex CLI と Grok Build に対応し、Antigravity を対象外にした

#258 の結論である。利用者が決めた(2026-12-09)。

- guidepost の hook は、PreToolUse で `additionalContext` を返し、Stop で `decision: "block"` を返す。どちらも、Codex CLI と Grok Build に変更なしで届いた。
- スキルの本文の `${CLAUDE_PLUGIN_ROOT}` を、`<plugin-root>` の指し方に置き換えた。hook とスクリプトは変えていない。
- プロジェクトのディレクトリは、入力の `cwd` から決まる。3つのハーネスとも `cwd` を渡す。

実物で確かめた結果は次のとおりである。質問のファイルを1つ置いたプロジェクトで動かした。

| ハーネス | PreToolUse で質問が届く | Stop で質問が届く |
| --- | --- | --- |
| Codex CLI 0.174.0 | 届いた | 届いた |
| Grok Build 1.0.106 | 届いた | 届いた |

Antigravity では、PreToolUse がツールを通したまま文面を足す手段が見つからなかった。検証用のプラグインで2通りを測った。

| 試した出力 | 結果 |
| --- | --- |
| `decision: "allow"` に `reason` を付ける | モデルに届かなかった |
| `decision: "allow"` に `injectSteps` を付ける | モデルに届かなかった |

- Codex CLI は、PreToolUse でツールを通したまま返した `additionalContext` を、モデルに届けた。検証用のプラグインでも確かめた。
- ツアーの作成とビューアの起動は、3つのハーネスのどれでも確かめていない。

### webcraft は、Codex CLI と Grok Build に対応し、Antigravity を対象外にした

#257 の結論である。native-japanese と同じ基準を当てた。

- webcraft の hook は、SessionStart と SubagentStart で、スキルの案内を `additionalContext` として返す。入力のツールは読まない。
- Codex CLI では、hook を変えずに SessionStart と SubagentStart の注入が届く。
- Grok Build では、PreToolUse でセッションごとに最初の1回だけ案内を返す。サブエージェントは別のセッションとして数えられ、サブエージェントにも1回届く。
- 案内文は約1,100字で、スキルのディレクトリの絶対パスを埋め込む。Grok Build では導入先のパスになった。

実物で確かめた結果は次のとおりである。

| ハーネス | メインに案内が届く | サブエージェントに案内が届く | 案内のパスが実在する |
| --- | --- | --- | --- |
| Grok Build 1.0.106 | 届いた | 届いた | 実在した |

- Codex CLI では、実物の webcraft を動かしていない。SessionStart の注入は、同じ出力の形の native-japanese で届くと確かめてある。

### metatron は、Codex CLI と Grok Build に対応し、Antigravity を対象外にした

#255 の結論である。native-japanese と同じ基準を当てた。

| hook | Claude Code の形 | Codex CLI | Grok Build |
| --- | --- | --- | --- |
| 本文の注入(`inject-context`) | SessionStart と SubagentStart | SessionStart はそのまま届く | PreToolUse で、セッションごとに最初の1回だけ返す |
| 直接の編集の拒否(`guard-docs`) | PreToolUse で `file_path` を見る | `apply_patch` のパッチのパスを見る | `file_path` がそのまま渡る |
| フォルダの文書の注入(`inject-folder-context`) | PreToolUse でツールのパスを見る | `apply_patch` のパッチのパスと、`Bash` のコマンドを見る | `target_file` と `run_terminal_command` を受ける |

- Grok Build は、サブエージェントの中の呼び出しに `subagent_type` を付ける。この値があれば、サブエージェント向けの本文を返す。`injection.excludeAgentTypes` もこの値で照らす。
- PostCompact で、注入の記録を消す。圧縮の後の最初のツールの呼び出しで、本文を注入し直す。Grok Build で PostCompact が発火することは確かめていない。
- 拒否するパッチには、作る・書き換える・消す・移す先のどれかが正本に当たるものを含めた。

実物で確かめた結果は次のとおりである。`ARCHITECTURE.md` を置いたプロジェクトで動かした。

| ハーネス | 本文が届く | 直接の編集を拒否する |
| --- | --- | --- |
| Grok Build 1.0.106 | 届いた | 拒否した。ファイルは変わらなかった |

- サブエージェントへの注入は、実物では確かめていない。モデルがサブエージェントを起動しなかった。単体のテストと、検証用のプラグインで確かめた。

### Codex CLI のサブエージェントには、親の文脈と SubagentStart の注入の両方が届く

#251 の「Codex CLI は SubagentStart と SubagentStop を発火しない」は誤りだった。原因は、確認に使った `codex exec --ephemeral` にある。

1. `--ephemeral` は、セッションの記録を保存しない。
2. Codex CLI のサブエージェントは、親のセッションの記録から文脈を読み込んで始まる。
3. 記録が無いので、サブエージェントの起動が「failed to load model context … no rollout」で失敗する。サブエージェントが起動しないので、SubagentStart も発火しない。

`--ephemeral` を外して測り直した結果は次のとおりである。

| 測った点 | 結果 |
| --- | --- |
| サブエージェントの起動 | 起動した。ツール名は `collaborationspawn_agent` である |
| SubagentStart | 発火した。入力の `agent_type` は `default` だった |
| SubagentStop | 発火した |
| SubagentStart の `additionalContext` | サブエージェントに届いた。メインには届かなかった |
| SessionStart で注入した文面 | サブエージェントにも見えていた。SessionStart の発火は1回だけなので、親の文脈を引き継いでいる |

- Codex CLI のサブエージェントは、Claude Code と違い、親の文脈を引き継ぐ。SessionStart と SubagentStart の両方で同じ文面を注入するプラグインでは、サブエージェントに同じ文面が2回届く。
- `--ephemeral` を付けたとき、メインのモデルは、起動に失敗したサブエージェントの答えを自分で埋めたことがある。metatron の確認で、サブエージェントが合言葉を答えたように見えた。
- この測定では、プラグインを入れ直しても hook の信頼が保たれ、「Hooks need review」の画面は出なかった。入れ直しで未信頼に戻ったこともある。信頼が何に結び付いているかは確かめていない。

native-japanese・webcraft・metatron の README は、Codex CLI のサブエージェントに注入が届かないと書いていた。3つとも直した。

### pitcrew は、Codex CLI と Grok Build に対応し、Antigravity を対象外にした

#259 の結論である。native-japanese と同じ基準を当てた。

- pitcrew の hook は、書き込みのツールのパスと、シェルのコマンドとその結果を読む。ツールの名前と引数の違いを、`lib/tools.ts` で吸収した。
- Grok Build 向けの宣言は足していない。`hooks/hooks.json` の `matcher` が、そのまま Grok Build のツールに当たった。

Claude Code のツール名で書いた `matcher` が Grok Build で当たるかを、検証用のプラグインで測った。

| `matcher` | 当たった Grok Build のツール |
| --- | --- |
| `Write\|Edit` | `write` と `search_replace` |
| `Bash` | `run_terminal_command` |
| `Read` | `read_file` |

失敗するコマンド(終了コード3)で、発火するイベントと渡る結果を測った。

| ハーネス | 発火したイベント | 渡った結果 |
| --- | --- | --- |
| Claude Code | PostToolUseFailure | 確かめていない |
| Codex CLI 0.174.0 | PostToolUse | 出力の文字列だけ。終了コードは無い |
| Grok Build 1.0.106 | PostToolUse | `exit_code` と `output_for_prompt` を持つオブジェクト |

- Codex CLI と Grok Build は、失敗するコマンドに PostToolUseFailure を発火しなかった。
- Grok Build では、終了コードが 0 以外なら失敗とする。Codex CLI では、これまでどおり出力の語から推定する。

実物で確かめた結果は次のとおりである。git のリポジトリにしたプロジェクトで、`docs/plan.md` を作って編集させた。

| ハーネス | 成果物の書き出し |
| --- | --- |
| Grok Build 1.0.106 | `.pitcrew/review/` に項目が1つでき、編集の後も同じ項目に上書きされた |

### 3つのハーネスとも、置いた Agent 定義をサブエージェントとして起動できた

#265 の結果である。仕様は `plugins/prompt-smith/references/agent-definition-spec-other-harnesses.md` に書いた。

定義の本文にだけ合言葉を書き、親に「この名前のサブエージェントを起動して合言葉を聞く」よう頼んだ。親が合言葉を答えたら、起動できたとみなした。

| ハーネス | 置いた場所 | 結果 |
| --- | --- | --- |
| Codex CLI 0.174.0 | `~/.codex/agents/*.toml` | 起動できた。起動のツールの `agent_type` に、定義の `name` が加わった |
| Codex CLI 0.174.0 | 信頼していないプロジェクトの `.codex/agents/*.toml` | 起動できなかった。プロジェクトの設定を読まないという警告が出た |
| Grok Build 1.0.106 | `.grok/agents/*.md` | 起動できた |
| Grok Build 1.0.106 | `.claude/agents/*.md` | 起動できた。`tools: Read` と `model: haiku` を書いたままで動いた |
| Antigravity 1.5.27 | `.agents/agents/<name>.md` | 起動できた。`agy --agent <name>` でも、サブエージェントとしても動いた |

- Codex CLI の信頼したプロジェクトでの読み込みは、確かめていない。`codex exec --trust` は利用者の設定に信頼を書き込むので、実行していない。
- Codex CLI の信頼は、`-c projects."<パス>".trust_level="trusted"` で渡しても働かなかった。
- Codex CLI 0.167.1 は手元に無く、確かめていない。
- Antigravity のサブエージェントの起動は、権限の確認を飛ばすフラグを付けずに動いた。
- `agy agents` は、定義を置いたプロジェクトで何も出力しなかった。

Grok Build では、フィールドの働きも測った。サブエージェントに、シェルのコマンドの実行と、持っているツールの列挙をさせた。

| 定義に書いた行 | 結果 |
| --- | --- |
| `tools: Read` | シェルのツールが無くなった。残ったのは `read_file`・`search_tool`・`use_tool` |
| `tools: read_file` | 同上 |
| `disallowedTools: Bash` | シェルのツールが残り、コマンドが実行された |
| `model: haiku` | 起動し、コマンドが実行された。動いたモデルは確かめていない |
| `model: no-such-model-265` | 同上 |

- 1回目の測定では、`tools: Read`・`disallowedTools: Bash`・`model: haiku` の3件が、親が結果を受け取れずに判定できなかった。問い方を直した2回目の結果を載せた。
- 実物の raphael を登録すると、`grok inspect --json` の `agents` に `raphael:antibody-synthesizer` が現れた。プラグインの定義の名前は、Claude Code と同じ形である。起動は確かめていない。

公式文書の調査で分かった食い違いは次のとおりである。

- Grok Build の CLI 向けのページには、フィールドの表が無い。表があるのはデスクトップアプリ向けのページで、`tools`・`disallowedTools`・`permissionMode` は載っていない。`tools` は、載っていないが実機で働いた。
- Antigravity の2つのページは、`tools` の省略時の値と `model` の値が食い違う。
- Codex CLI のプラグインの文書は、Agent 定義を挙げていない。
- #265 の起票の時点の表は、Grok Build のフィールドに `permissionMode` を、Antigravity のツール名に `edit_file` を挙げていた。`permissionMode` は公式文書に見つからなかった。

### raphael は Grok Build にだけ対応し、Codex CLI と Antigravity を対象外にした

#260 の結論である。利用者の承認を得た。

| ハーネス | 結論 | 理由 |
| --- | --- | --- |
| Codex CLI | 対象外 | 失敗したコマンドに PostToolUse を発火し、結果に終了コードを入れない。失敗と成功を区別できない |
| Grok Build | 対応 | 結果に `exit_code` を入れて渡す。プラグインの Agent 定義も同じ名前で読み込む |
| Antigravity | 対象外 | UserPromptSubmit が無く、PreToolUse で通したまま文面を足す手段も無い |

- pitcrew は、Codex CLI での成否を出力の語から推定した。raphael は失敗の記録が本体なので、推定で記録すると失敗していないコマンドが混ざる。推定は採らなかった。
- Grok Build のツール名は、hook の入力を読む1か所(`lib/hook-io.ts`)で Claude Code の名前に読み替えた。引数の名前は同じなので、後段の判定は変えていない。
- `hooks/hooks.json` は変えていない。Grok Build 向けの宣言も足していない。

実物を Grok Build 1.0.106 に登録し、空のプロジェクトで、終了コード3のコマンドを3回実行させた。

| 見たもの | 結果 |
| --- | --- |
| `.raphael/commands.jsonl` | 3行。3件とも `exit_code` は 3、`failed` は true |
| `.raphael/infections/` | 4行。`hook_event` は PostToolUse、`tool` は Bash |
| `.raphael/log/errors.log` | 無い |

- 蒸留を促す Stop の差し戻しは、この実行では出なかった。蒸留のサブエージェントの起動も確かめていない。
- 書き直しの繰り返しの記録、利用者の差し戻しの記録、抗体の注入は、実機では確かめていない。

### `agent-creator` は、ハーネスに合わせた形式で Agent 定義を作る

#266 の結果である。`skills/agent-creator/SKILL.md` に、対象のハーネスの決め方と、ハーネスごとの仕様の文書を足した。

description は、元の文面の末尾に、他のハーネスの定義のパスを挙げる1文を足した。発火は `scripts/run-trigger-eval.mjs` で、モデルを sonnet にして測った。評価セットには、他のハーネスの定義を扱う依頼3件と、Codex CLI の設定ファイルの依頼1件を足した。

| 案 | 長さ | 発火してはいけない11件の誤発火 | 他のハーネスの依頼3件の発火率 |
| --- | --- | --- | --- |
| 変える前 | 499B | 無い | 0・0.8・0.2 |
| 冒頭のパスの列挙に3つのパスを足し、拡張子に `*.toml` を足す | 564B | 2件(0.8・0.4) | 1・1・1 |
| 1文目の後に「Codex CLI・Grok Build・Antigravity 向けの定義も扱う」を足す | 594B | 1件(0.6) | 1・1・1 |
| 1文目に「Codex CLI・Grok Build・Antigravity の agent 定義」を並べる | 558B | 3件(0.8・0.4・0.6) | 1・1・1 |
| 冒頭を「agent 定義のファイル」にして、6つのパスを並べる | 573B | 2件(0.8・0.2) | 1・1・1 |
| 末尾に、3つのパスを挙げる1文を足す(採用) | 599B | 無い | 1・1・1 |

- 表の値は、発火してはいけない11件と他のハーネスの依頼3件を、5回ずつ測った結果である。
- 誤発火したのは、どの案でも SKILL.md とコマンド定義を直す依頼だった。使わない場面を述べる文より前に他のハーネスを挙げると、誤発火が出た。
- 採用した案は、全24件を5回ずつ測って、24件とも期待どおりだった。

実物の prompt-smith を各ハーネスに登録し、`agent-creator` に「このハーネス用の定義を1つ作る」よう頼んだ。作った定義を、別の実行でサブエージェントとして起動した。

| ハーネス | 作った定義 | 読んだ仕様 | 起動 |
| --- | --- | --- | --- |
| Codex CLI 0.174.0 | `name`・`description`・`developer_instructions` を持つ TOML | `agent-definition-spec-other-harnesses.md` | 起動し、本文の合言葉を返した |
| Grok Build 1.0.106 | `.grok/agents/word-keeper.md` | 同上 | 起動した。本文の指示に触れて、合言葉を返すのを断った |
| Antigravity 1.5.27 | `.agents/agents/word-keeper.md` | 同上 | 起動し、本文の合言葉を返した |

- Antigravity のヘッドレス実行は、`--mode accept-edits` では「command」の権限を求めて止まった。定義を作る1回だけ、権限の確認を飛ばすフラグを付けた。起動の確認には付けていない。
- Antigravity が作った定義も `tools: []` を持つ。
- Codex CLI のサンドボックスは `.codex/` への書き込みを止めた。定義は別のディレクトリに書かせ、`~/.codex/agents/` へ一時的に写して起動を確かめた。
- Grok Build では、`--max-turns 25` では定義を書く前に上限に達した。80 に広げると書き終えた。
- Grok Build が作った定義は `tools: []` を持つ。

### 評価スクリプトは、3つのハーネスとも隔離なしで対応する

#252 の結論である。利用者が決めた。prompt-smith の評価スクリプト(`run-trigger-eval` など)の対応は #262 で行う。

- 3つのハーネスとも、スキルの発火は検知できる。
- 3つのハーネスとも、利用者のスキルを測定から切り離す指定が無い。測定が利用者の環境の影響を受けることを、README に書く。

プロジェクトの `.agents/skills/` にスキルを1件置き、そのスキルに当たる依頼を投げて、JSON のストリームを保存した。

| ハーネス | 実行の形 | スキルの読み込みを示すイベント |
| --- | --- | --- |
| Codex CLI 0.174.0 | `codex exec --json` | `item.started` と `item.completed`。`item.type` は `command_execution`、`item.command` が SKILL.md を `cat` する |
| Grok Build 1.0.106 | `grok -p --output-format streaming-json` | `tool_call`。`toolName` は `read_file`、`rawInput.target_file` が SKILL.md のパス |
| Antigravity 1.5.27 | `agy -p --output-format stream-json` | `step_update`。`step_update.tool_name` は `read_file`、`step_update.tool_info.parameters.Path` が SKILL.md のパス |

- Claude Code の `Skill` ツールに当たる専用のイベントは、3つとも無い。発火は「置いたスキルの SKILL.md を読むツールの呼び出し」で判定する。
- Codex CLI は、読むコマンドをモデルが選ぶ。この測定では `cat` だった。判定は、コマンドの文面にスキルの SKILL.md のパスが含まれるかで行う。
- 3つとも、`.agents/skills/<名前>/SKILL.md` に置いたスキルを読んだ。評価用のスキルは、3つとも `.agents/skills/` に置く。
- Codex CLI は、信頼していないプロジェクトでも、プロジェクトのスキルを読んだ。
- Grok Build は、SKILL.md を読む前に、スキルの名前を検索するツールを1回呼んだ。

利用者の設定を切り離す指定は、次のとおりである。

| 切り離す対象 | Codex CLI | Grok Build | Antigravity |
| --- | --- | --- | --- |
| セッションの保存 | `--ephemeral`。測定で、記録が増えないことを確かめた | 指定が無い | 指定が無い |
| 利用者の設定ファイル | `--ignore-user-config`。認証は残る | 指定が無い | 指定が無い |
| 利用者のスキル | 切り離せない | 切り離せない | 確かめていない |
| プラグインのスキル | 切り離せない | 確かめていない | 確かめていない |
| hook | 確かめていない | 切り離せない | 確かめていない |

- Codex CLI は、`--ignore-user-config` の有無で、モデルに見えるスキル19件と MCP の一覧が変わらなかった。利用者のスキル3件と、プラグインのスキルが残った。
- Codex CLI は、組み込みのスキルに `skill-creator` を持つ。prompt-smith の同じ名前のスキルと並ぶ。
- Grok Build の `grok inspect --json` は、検証用のプロジェクトで、利用者のスキルと hook 21件を読み込み元として挙げた。
- Grok Build と Antigravity の「指定が無い」は、`--help` の出力に基づく。
- Codex CLI の認証を残したまま設定のディレクトリを替える方法は、認証のファイルを写す必要があるので、試していない。

### 評価スクリプトは、`--harness` でハーネスを選んで実行する

#262 の結果である。`run-trigger-eval`・`run-loop`・`improve-description` に `--harness` を足した。指定が無ければ Claude Code で実行し、引数・既定のモデル・既定の時間切れは変えていない。

- ハーネスごとの違い(コマンドと引数・評価用のスキルの置き場・発火の判定・既定のモデルと時間切れ)を、`src/lib/harness.ts` にまとめた。
- Claude Code 以外の既定の時間切れは120秒にした。時間切れは「発火しない」と数えるので、Claude Code の30秒のままでは、応答の遅いハーネスで全件が発火しない結果になる。
- Grok Build は `--permission-mode plan` で起動する。指定が無いと、発火しない依頼でも、作業ディレクトリにファイルを書いて作業を進めた。

`agent-creator` の評価セットから4件を取り、2回ずつ測った。

| ハーネス | 期待どおりの件数 | かかった時間 | 並列数 |
| --- | --- | --- | --- |
| Claude Code | 4件 | 8秒 | 3 |
| Codex CLI 0.174.0 | 4件 | 46秒 | 3 |
| Grok Build 1.0.106 | 2件 | 132秒 | 3 |
| Antigravity 1.5.27 | 4件 | 220秒 | 1 |

- Grok Build で外れた2件は、Codex CLI の定義を作る依頼(発火率0)と、references のファイルを直す依頼(発火率1)である。モデルの判断の違いか、探す途中で SKILL.md を開いただけかは、確かめていない。
- 4つとも、測定の失敗は0件だった。

改善案の生成(`improve-description`)も、4つのハーネスで1回ずつ実行した。4つとも、description の案を返した。かかった時間は、Claude Code が4秒、Codex CLI が7秒、Grok Build が135秒、Antigravity が240秒だった。

- `run-loop` の全体は、Claude Code 以外では実行していない。測定と改善案の生成を、別々に確かめた。

### 3つのハーネスとも、GitHub のリポジトリから導入できる

#263 の結果である。gh-utility を、GitHub の `main` から導入して確かめた。導入したものは、確かめた後に外した。

| ハーネス | コマンド | 結果 |
| --- | --- | --- |
| Codex CLI 0.174.0 | `codex plugin marketplace add Amatsuka-kobo/amatsuka-claude-plugins` と `codex plugin add gh-utility@amatsuka-claude-plugins` | 導入できた |
| Grok Build 1.0.106 | `grok plugin marketplace add Amatsuka-kobo/amatsuka-claude-plugins` と `grok plugin install gh-utility --trust` | 導入できた。マーケットプレイスは15件のプラグインを挙げた |
| Antigravity 1.5.27 | `agy plugin install https://github.com/Amatsuka-kobo/amatsuka-claude-plugins/tree/main/plugins/gh-utility` | 導入できた。スキル3件が入った |

- Antigravity は、Git の URL から導入できる。配布の形を別に用意する必要は無い。
- Antigravity にリポジトリの URL だけを渡すと、`plugins/` の下のすべてのプラグインを順に導入し始めた。README では、プラグインのフォルダまでの URL を案内する。
- Antigravity の `plugin@marketplace` の形は、「install target must be a directory」で拒否された。マーケットプレイスを登録するコマンドは、`--help` に見つからなかった。
- 手元のディレクトリからの導入で起きた `node_modules` の symlink の失敗は、GitHub からの導入では起きない。リポジトリは `node_modules` を持たない。
- 確かめたのは `main` の内容である。このStoryの変更は、`main` に出るまで GitHub からの導入には入らない。

評価スクリプトの起動には、自動のセキュリティレビューの指摘を受けて、編集と実行を止めるモードを足した。

| ハーネス | 測定 | 改善案の生成 |
| --- | --- | --- |
| Codex CLI | `-s read-only` | `-s read-only` |
| Grok Build | `--permission-mode plan` | `--permission-mode plan`(足した) |
| Antigravity | `--mode plan`(足した) | `--mode plan`(足した) |

- 足した後も、Antigravity の測定は4件とも期待どおりだった。Grok Build と Antigravity の改善案の生成も、案を返した。

### Codex CLI の hook の信頼

- 新しい hook と変更された hook は、対話の画面の「Hooks need review」で信頼するまで実行されない。`codex exec` からは信頼できない。
- プラグインを削除して入れ直すと、同じ宣言でも未信頼に戻った。
- モデルは、`…_TOKEN` という名前の値を注入したとき、値を答えずに伏せた。注入の文面を「秘密ではない」と書いた形に変えると答えた。注入そのものは届いている。

### プラグインごとの Issue への影響

- 注入が本体のプラグイン(#255 metatron・#256 native-japanese)は、Codex CLI ではそのまま働く。Antigravity では SessionStart の出力の形を変えると届く。Grok Build では、hook 以外の手段が要る。
- 拒否が本体のプラグイン(#257 webcraft・#258 guidepost)は、Codex CLI と Grok Build ではそのまま働く。Antigravity では出力と入力の形を変える必要がある。
- PostToolUse の差し戻しを使うプラグインは、Antigravity では同じ働きを持てない。
- サブエージェントへの注入は、Codex CLI では SubagentStart で届く。Grok Build では、サブエージェントの中の PreToolUse で補う。Antigravity には手段が無い。

## Claude Code の利用者から見た挙動は変えない

利用者の方針である(2026-12-08)。

- Claude Code の利用者から見た挙動は変えない。
- 挙動が変わらなければ、スキル本文・`hooks.json`・`.mcp.json`・スクリプトの中身は変えてよい。
- SessionStart や SubagentStart のように他のハーネスで使えない仕組みは、Claude Code では今の働きを保つ。他のハーネスでは、同じ目的を果たす手段をそのハーネス限定の設計として足す。
- 一部しか移植できないプラグインは、プラグインごと対象外にする。codiel と prefetch が当たる。
- prompt-smith は全体を対象にする。評価スクリプトの `claude -p` は、各ハーネスのヘッドレス実行に置き換える。

## 残りの作業は #239 の子 Issue に分けた

| 作業 | Issue |
| --- | --- |
| スクリプトと参照文書の指し方の置き換え | #248(gh-utility)、#253(basic-design)、#261(prompt-smith) |
| 変数を使わないスキルの導入確認 | #249(test-driven-development) |
| MCP サーバーの対応 | #250(cogni-code)、#254(jevriel) |
| hook の発火の確認 | #251 |
| hook が本体のプラグインの対応 | #255(metatron)、#256(native-japanese)、#257(webcraft)、#258(guidepost)、#259(pitcrew)、#260(raphael) |
| prompt-smith の評価スクリプトと agent-creator | #252、#262、#265、#266 |
| プロジェクトのスキルの置き場 | #242 |
| 導入手順と対象外の記載 | #263 |

## 使ったコマンド

`<repo>` はリポジトリのルート、`<plugin>` は題材のプラグイン名、`<tmp>` は一時ディレクトリである。

```bash
# 隔離した環境での確認は、次の2つを設定して実行した
export HOME=<tmp>/iso-home
export CODEX_HOME=$HOME/.codex

# Codex CLI
codex plugin marketplace add <repo>
codex plugin add <plugin>@amatsuka-claude-plugins
codex plugin list
codex mcp list
codex features list
codex plugin remove <plugin>@amatsuka-claude-plugins
codex plugin marketplace remove amatsuka-claude-plugins

# Grok Build
grok plugin marketplace add <repo>
grok plugin install <plugin> --trust
grok plugin details <plugin>
grok plugin validate <repo>/plugins/<plugin>
grok inspect
grok plugin uninstall <plugin>
grok plugin marketplace remove <マーケットプレイス名>

# Antigravity
agy plugin validate <repo>/.claude-plugin/marketplace.json
agy plugin validate <repo>/plugins/<plugin> --strict
agy plugin install <repo>/plugins/<plugin>
agy plugin list

# モデルを動かす確認は、普段の環境で、リポジトリの外の空のディレクトリを cwd にして実行した
codex exec --skip-git-repo-check --ephemeral -s read-only --json "<質問>"
grok -p "<質問>" --output-format json --max-turns 8
```

モデルへの質問は次の4つである。

1. 名前が `issue-` で始まるスキルを挙げる。
2. `issue-triage` の本文から `list-issues.mjs` を含む行を原文のまま引用し、そのパスが実在するかを答える。
3. コンテキストに「日本語の書き方」という見出しがあるかを答える。
4. `cogni-code` という MCP サーバーのツール名を挙げる。

Codex CLI の回答は次のとおり。

```
1. issue-craft, issue-split, issue-triage.
2. Verbatim line:
   node "${CLAUDE_PLUGIN_ROOT}/scripts/list-issues.mjs"

   Yes, the script exists on disk under the installed plugin root. CLAUDE_PLUGIN_ROOT is unset in the current shell.
3. No.
4. None.
```

Grok Build の回答は次のとおり。

```
1. issue-craft, issue-split, issue-triage.

2. node "${CLAUDE_PLUGIN_ROOT}/scripts/list-issues.mjs"
That path is not on disk. CLAUDE_PLUGIN_ROOT is unset. A file named list-issues.mjs is at <Grok のホーム>/installed-plugins/gh-utility-04de3b0a/scripts/list-issues.mjs.

3. No.

4. cogni-code__call_hierarchy, cogni-code__definition, cogni-code__diagnostics, cogni-code__hover, cogni-code__implementation, cogni-code__inspect, cogni-code__references, cogni-code__symbols, cogni-code__workspace_symbols.
```
