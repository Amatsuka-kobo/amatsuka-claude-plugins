# Claude Code 以外のハーネスの Agent 定義の仕様

Codex CLI・Grok Build・Antigravity の Agent 定義を書くときに引く。Claude Code の定義は `agent-definition-spec.md` に従う。

出典: https://learn.chatgpt.com/docs/agent-configuration/subagents / https://docs.grok.com/build/features/subagents / https://docs.grok.com/build/agents-window/subagents / https://antigravity.google/docs/subagents / https://antigravity.google/docs/build-plugins (2026-12-09 時点)

- 「実機」の列が「確認済み」の行は、Codex CLI 0.174.0・Grok Build 1.0.106・Antigravity 1.5.27 で確かめた。
- 「文書のみ」の行は公式文書の記述であり、実機では確かめていない。
- この文書と実際の挙動が食い違うときは、実機の挙動を正とする。

## 形式と置き場

| ハーネス | 形式 | プロジェクトの置き場 | 利用者の置き場 |
| --- | --- | --- | --- |
| Codex CLI | TOML。1ファイルに1定義 | `.codex/agents/*.toml` | `~/.codex/agents/*.toml` |
| Grok Build | Markdown と YAML frontmatter。本文がシステムプロンプトになる | `.grok/agents/*.md`・`.claude/agents/*.md` | `~/.grok/agents/*.md` |
| Antigravity | Markdown と YAML frontmatter。本文がシステムプロンプトになる | `.agents/agents/<name>.md`・`.agents/agents/<name>/agent.md` | `~/.gemini/config/agents/<name>.md` |

| 項目 | 実機 |
| --- | --- |
| Codex CLI が利用者の置き場の定義を読む | 確認済み |
| Codex CLI がプロジェクトの置き場の定義を読む | 信頼していないプロジェクトでは読まない。信頼したプロジェクトでは文書のみ |
| Grok Build が `.grok/agents/` と `.claude/agents/` の定義を読む | 確認済み |
| Grok Build が利用者の置き場の定義を読む | 文書のみ |
| Antigravity が `.agents/agents/<name>.md` の定義を読む | 確認済み |
| Antigravity が残りの置き場の定義を読む | 文書のみ |

- Codex CLI は、`codex exec --trust` か対話の画面で信頼したプロジェクトでだけ、プロジェクトの設定を読む。
- Codex CLI のサンドボックス(`workspace-write`)は、`.codex/` への書き込みを止める。書き込めないときは、定義の文面と置く先のパスをユーザーに示す。
- 同じ名前の定義が複数の置き場にあるときの優先順位は、3つのハーネスとも公式文書に無い。同じ名前を2か所に置かない。

## Codex CLI のフィールド

| フィールド | 必須 | 値 | 省略時 | 実機 |
| --- | --- | --- | --- | --- |
| `name` | 必須 | 起動のときに指す名前。ファイル名ではなくこの値で識別される | なし | 確認済み |
| `description` | 必須 | いつこの定義を使うか | なし | 確認済み |
| `developer_instructions` | 必須 | 振る舞いを決める指示。`"""` で囲む複数行の文字列で書く | なし | 確認済み |
| `model` | 任意 | モデルの ID | 親のモデル | 文書のみ |
| `model_reasoning_effort` | 任意 | `low` / `medium` / `high` / `xhigh` / `max` / `ultra`。使える値はモデルで決まる | 親の値 | 文書のみ |
| `model_reasoning_summary` | 任意 | `auto` / `concise` / `detailed` / `none` | 親の値 | 文書のみ |
| `model_verbosity` | 任意 | `low` / `medium` / `high` | 親の値 | 文書のみ |
| `[[skills.config]]` | 任意 | `path` と `enabled = false` で、スキルを1件ずつ無効にする | すべて有効 | 文書のみ |
| `features.<名前>` | 任意 | `false` で機能を外す。`shell_tool`・`apps`・`plugins`・`memories`・`request_permissions_tool` | 親の値 | 文書のみ |

- 使えるツールを列挙する項目は無い。機能を減らすときは `features.<名前> = false` を書く。
- `sandbox_mode`・`approval_policy`・`model_provider`・`mcp_servers` は、定義に書いても親の設定を上書きしない。
- 読み取りだけに絞る手段は無い。書き込みを避けさせるときは `developer_instructions` に書く。
- モデルは、起動のときの指定、定義の `model`、設定の `[agents] default_subagent_model`、親のモデルの順に決まる。

## Grok Build のフィールド

| フィールド | 必須 | 値 | 省略時 | 実機 |
| --- | --- | --- | --- | --- |
| `name` | 任意 | 小文字の英字とハイフン | ファイル名 | 確認済み(書いた値で起動できた) |
| `description` | 任意 | いつこの定義へ委譲するか | なし | 確認済み |
| `tools` | 任意 | 使えるツールの列挙 | すべてのツール | 確認済み |
| `model` | 任意 | `inherit` かモデルの ID。`claude-opus-5[effort=high]` のように括弧で引数を付ける | `inherit` | 文書のみ |
| `readonly` | 任意 | `true` で、ファイルの編集と状態を変えるコマンドを禁じる | `false` | 文書のみ |
| `is_background` | 任意 | `true` でバックグラウンドで動かす | `false` | 文書のみ |

- `tools` は、Grok Build の名前(`read_file`)でも Claude Code の名前(`Read`)でも絞り込める。どちらも、サブエージェントに残ったのは `read_file` と、ツールを探して呼ぶための2つ(`search_tool`・`use_tool`)だった。
- `disallowedTools: Bash` は働かなかった。シェルのツールが残り、コマンドが実行された。ツールを減らすときは `tools` で列挙する。
- `model` に `haiku` や実在しない名前を書いても、エラーにならずに起動した。どのモデルで動いたかは確かめていない。Claude Code の別名は書かず、`inherit` か Grok Build のモデルの ID を書く。
- `model`・`readonly`・`is_background` の表は、デスクトップアプリ向けのページの記述である。CLI 向けのページには、フィールドの表が無い。
- `.claude/agents/` の定義は、Claude Code 向けの `tools: Read` と `model: haiku` を書いたままで起動できた。

Grok Build のツールの名前は次のとおりである。

| Claude Code の名前 | Grok Build の名前 |
| --- | --- |
| `Read` | `read_file` |
| `Write` | `write` |
| `Edit` | `search_replace` |
| `Bash` | `run_terminal_command` |
| `Grep` | `grep` |
| `Agent` | `spawn_subagent` |

## Antigravity のフィールド

| フィールド | 必須 | 値 | 省略時 | 実機 |
| --- | --- | --- | --- | --- |
| `name` | 必須 | 小文字の英字とハイフン | なし | 確認済み |
| `description` | 必須 | いつこの定義へ委譲するか | なし | 確認済み |
| `tools` | 任意 | 使えるツールの列挙 | すべてのツール | 文書のみ |
| `mainAgent` | 任意 | `true` で、セッションのエージェントとして選べる | `true` | 確認済み(省略して選べた) |
| `subagent` | 任意 | `true` で、サブエージェントとして起動できる | `true` | 確認済み(省略して起動できた) |
| `model` | 任意 | `inherit` / `flash_lite` / `flash` / `pro` | `inherit` | 文書のみ |
| `commandExecutionPolicy` | 任意 | `off` / `auto` / `eager` / `sandbox` | `sandbox` | 文書のみ |
| `mcpServers` | 任意 | このサブエージェントだけが使う MCP サーバーの配列 | なし | 文書のみ |
| `skills` | 任意 | スキルのパスの配列 | なし | 文書のみ |
| `inheritMcp` | 任意 | `true` で、ワークスペースの MCP サーバーを引き継ぐ | `true` | 文書のみ |
| `inheritCustomizations` | 任意 | `true` で、スキル・ルール・hook を引き継ぐ | `true` | 文書のみ |

- `tools` に書く名前は Antigravity のものである。公式文書に出てくるのは `read_file`・`edit_file`・`write_file`・`run_command`・`search_web`・`send_message` で、一覧は無い。
- `tools` に存在しない名前や綴りの誤った名前を書くと、サブエージェントが止まったままになると公式文書にある。Claude Code の名前(`Read`・`Bash`)を書かない。
- `tools` の省略時の値と `model` の値は、公式文書の2つのページで食い違う。表には、プラグインの作り方のページの記述を載せた。
- `inheritMcp` と `inheritCustomizations` は、プラグインの作り方のページにだけある。

## 起動の方法

| ハーネス | サブエージェントを起動するツール | 定義を選ぶ引数 | 組み込みの定義 | セッションのエージェントにする方法 |
| --- | --- | --- | --- | --- |
| Codex CLI | `spawn_agent` | `agent_type` に `name` の値 | `default`・`worker`・`explorer` | なし |
| Grok Build | `spawn_subagent` | `subagent_type` に `name` の値 | `general-purpose`・`explore`・`plan` | `grok --agent <name>` |
| Antigravity | `invoke_subagent` | 公式文書に無い | 公式文書に無い | `agy --agent <name>` |

- 3つのハーネスとも、依頼文で定義の名前を挙げてサブエージェントの起動を頼むと、その定義で起動した。
- Antigravity は、`agy --agent <name>` でセッションのエージェントにする形でも動いた。
- Codex CLI は、組み込みの定義と同じ名前の定義を置くと、置いた定義を使うと公式文書にある。
- Grok Build は、`.grok/agents/` に組み込みと同じ名前の定義を置くと、置いた定義を使うと公式文書にある。
- Grok Build のサブエージェントは、さらにサブエージェントを起動できないと公式文書にある。

## プラグインに同梱する定義

| ハーネス | 置き場 | 起動のときの名前 | 実機 |
| --- | --- | --- | --- |
| Codex CLI | 公式文書に無い | なし | 確かめていない |
| Grok Build | プラグインの `agents/*.md` | `<プラグイン名>:<name>` | 確認済み(定義の一覧に現れた。起動は確かめていない) |
| Antigravity | プラグインの `agents/<name>.md`・`agents/<name>/agent.md` | 公式文書に無い | 文書のみ |

Codex CLI のプラグインの文書は、スキル・MCP サーバー・hook だけを挙げている。Codex CLI 向けの定義は、プラグインに入れずに `.codex/agents/` か `~/.codex/agents/` へ置く。

## 検証手段

| ハーネス | 手段 | 分かること |
| --- | --- | --- |
| Codex CLI | 依頼文で、起動のツールが受け付ける `agent_type` の一覧を答えさせる | 定義が読み込まれたか |
| Grok Build | `grok inspect --json` の `agents` | 読み込まれた定義の名前・説明・置き場 |
| Antigravity | `agy --agent <name> -p "<問い>"` | 定義が読み込まれ、本文が働くか |

- `agy agents` は、定義を置いたプロジェクトで実行しても何も出力しなかった。読み込みの確認には使わない。
- 本文が働いたかは、本文にだけ書いた語を答えさせて確かめる。
