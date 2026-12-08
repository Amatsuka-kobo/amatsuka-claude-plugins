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
| スキル | 生成物は要らない。本文に、変数が無いハーネス用の指し方を加える。書き方は「確認点2」の未確認が残る |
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

直し方は決まっていない。シェルのコマンドに書いた相対パスは、SKILL.md の位置ではなくシェルの cwd を起点に解決するので、`../../scripts/x.mjs` と書くだけでは届かない。2つのモデルは、導入先にあるスクリプトの場所を自分で答えた。モデルは SKILL.md のあるディレクトリを知っているので、そこを起点に絶対パスを組み立てさせる書き方なら届くと推定する。この書き方は試していない。

## 確認点3: SessionStart による注入は Codex CLI と Grok Build で届かなかった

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

## Claude Code での挙動は変えず、他のハーネス用の設計を別に足す

利用者の方針である(2026-12-08)。

- Claude Code で今動いている挙動は変えない。SessionStart や SubagentStart のように他のハーネスで使えない仕組みは、Claude Code 用として残す。
- 他のハーネスで同じ目的を果たす手段は、そのハーネス限定の設計として別に足す。
- 既存の hooks.json・`.mcp.json`・スキル本文を書き換えるときは、Claude Code での動きが変わらないことを確かめる。

## 残りの作業の分け方

| 作業 | 対象 | 内容 |
| --- | --- | --- |
| スクリプトと参照文書の指し方の追加 | gh-utility、basic-design | 本文と `references/` にある `${CLAUDE_PLUGIN_ROOT}` は、Claude Code 用に残す。変数が無いハーネスで同じスクリプトと文書に届く指し方を加える。basic-design は `references/` も同じ変数で指している。書き方を1つ決めて gh-utility で試し、3つのハーネスでスクリプトまで届くことと、Claude Code での動きが変わらないことを確かめる。ツール名の扱いは #236 と #238 に揃える |
| 変数を使わないスキルの導入確認 | test-driven-development、prompt-smith の本体 | 3つのハーネスでスキルが一覧に出て、`../../references/` の文書を読めることを確かめる |
| MCP サーバーの対応 | cogni-code、jevriel、codiel の raguel-mcp | Codex CLI で変数が展開されない原因を特定し、起動の設定の形を決める。3つのハーネスでツールを呼び、`CLAUDE_PROJECT_DIR` と `CLAUDE_PLUGIN_DATA` が無いときの動きを確かめる |
| hook の可否の判断 | metatron、native-japanese、guidepost、pitcrew、raphael、codiel の guard、prefetch の hook、webcraft の案内の注入 | Codex CLI の対話画面で信頼した後の発火、Grok Build の PreToolUse・PostToolUse・Stop の発火、Antigravity の SessionStart・PreToolUse・PostToolUse・Stop の発火を確かめる。結果から、プラグインごとに対応するハーネスと、そのハーネス限定の手段を決める。Claude Code 用の hooks.json は変えない。これらのプラグインの skills・commands・agents にある `${CLAUDE_PLUGIN_ROOT}` の扱いも、ここで決める |
| 導入手順と対象外の記載 | README、ARCHITECTURE | ハーネスごとの導入コマンドと信頼の操作、対象外のプラグインと理由を書く。Antigravity を Git の URL から導入できるかを確かめ、できなければ Antigravity 用のマーケットプレイスの一覧を用意するかを決める |

プロジェクトのスキル5件を `.agents/skills` へ移す作業は、#242 で扱う。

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
