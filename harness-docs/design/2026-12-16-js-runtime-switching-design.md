# プラグインの CLI は、各プラグインに置く sh のランチャーが AMATSUKA_JS_RUNTIME を読んで Node.js・Bun・Deno を選ぶ

Epic #481 の全プラグインが同じ書き方で実行環境を切り替えるための取り決めである。Story #485 の「決める項目」の9項目を、この文書の1〜9のセクションで決める。プラグインごとの Story は、この文書に沿って実装する。

検証した環境は次のとおりである。根拠に挙げる結果は、どれもこの環境で手元で動かしたものである。

| 項目 | 値 |
| --- | --- |
| OS | Linux(WSL2) |
| 実行環境 | Node.js 26.15.0・Bun 1.4.5・Deno 2.9.9(`mise.toml` で固定) |
| ハーネス | Claude Code 2.1.348・Grok Build 1.0.106・Codex CLI 0.174.0 |
| 確かめた成果物 | agent-policy の `scripts/session-start.mjs`・`delegation-gate.mjs`・`setup-agents.mjs`、cogni-code の `dist/server.mjs`、native-japanese の `scripts/inject.mjs`、codiel の `scripts/guard-bash.mjs`、metatron の `scripts/metatron.mjs` |

## Windows の利用者には Git Bash を必須にする

起動はすべて sh を通す。2026-12-16 に利用者が費用対効果を比べて決めた。

- sh を通さずに切り替えると、各プラグインに sh と PowerShell の2つのランチャーが必要になる。スキル本文と `allowed-tools` も2通りになり、Codex 向けの MCP の宣言も別に必要になる。
- Claude Code は、Git Bash があれば hook とスキルのコマンドを Git Bash で動かす。無ければ PowerShell で動かす。
- 今もスキル本文のコマンドは Bash ツールに頼っており、Git Bash の無い環境では一部しか動かない。
- `harness-docs/design/2026-12-08-multi-harness-load-check.md` の「`.mcp.json` で `sh` を使わない」という決定は、この文書で改める。

Git Bash の無い Windows では、hook が PowerShell で動いて失敗する。Claude Code は、Git Bash が見つからずに失敗した PreToolUse・PermissionRequest・PreSkillShellCommand の hook を、`onFailure` が無くてもツールの呼び出しを止める失敗として扱う。matcher の無い PreToolUse の hook を持つプラグイン(metatron など)を入れると、すべてのツールの呼び出しが拒否される。

各プラグインの README の動作環境に、次の2つを書く。

- Windows では Git Bash(Git for Windows)が必要である。無いと、ツールの呼び出しが拒否され、MCP サーバーも起動しない。
- MCP サーバーを持つプラグインでは、`sh.exe` のあるディレクトリ(`Git\usr\bin` か `Git\bin`)を Windows の PATH に入れる。MCP サーバーは Git Bash を通さずに `sh` を起動するためである。

Git for Windows は、既定の設定では `Git\cmd` だけを PATH に入れると推定する。`.mcp.json` の `sh` が PATH から見つかるかは、Windows で確かめる(「確かめていないこと」を参照)。

## 1. AMATSUKA_JS_RUNTIME は、未設定と空文字列なら node にし、それ以外の不正な値なら止める

| 値 | 扱い |
| --- | --- |
| 未設定・空文字列 | `node` |
| `node`・`bun`・`deno` | その実行環境で起動する |
| それ以外(絶対パスを含む) | 標準エラーに理由を出し、終了コード1で終える |
| 指定した実行環境が PATH に無い | 標準エラーに理由を出し、終了コード1で終える |

- 値の判定はランチャーだけが行う。実装(`src/`)は AMATSUKA_JS_RUNTIME を読まない。
- 終了コード1を返すと、Claude Code と Grok Build は hook の失敗を「止めない失敗」として扱い、動作を続ける。PreToolUse のガードの hook だけは、hooks.json に `"onFailure": "block"` を付けて止める。
- `onFailure: "block"` を付けるのは、既定で有効で、取り消しにくい操作を守る PreToolUse のガードだけである。

| hook | 守る操作 | 止めなかったときの代償 | `onFailure: "block"` |
| --- | --- | --- | --- |
| codiel の `guard-bash` | フェーズに合わない push と GitHub への投稿 | リモートへの push と投稿が残り、取り消しにくい | 付ける |
| codiel の `guard-write` | run の `state.json` と `.codiel/config.json` への書き込み | run の状態が壊れ、run の成果物を信頼できなくなる | 付ける |
| metatron の `guard-docs` | ARCHITECTURE への直接編集(スキルの手順へ回す) | 直接の編集が1回通る。git で取り消せる | 付けない |
| agent-policy の `delegation-gate` | 保護対象への直接編集(委譲へ回す)。既定で無効 | 付けると、ゲートを使わない利用者でもランチャーの失敗で Edit と Write が止まる | 付けない |

- 止めないことを設計にしている hook と、既定で無効のガードには付けない。
- `onFailure: "block"` は、ランチャーの失敗のほか、ガード自体の例外による異常終了とタイムアウトでも止める。付ける Story では、ガードの例外がどの終了コードで終わるかを確かめ、止めてよいかを決める。
- `onFailure` は Claude Code 2.1.295 以降だけが読む。Grok Build には無いので、`grok-hooks.json` には付けない。Grok Build のガードは不正な値のときに止まらず、これを許容する。

ランチャーが終了コード2を返す案は採らない。UserPromptSubmit では全プロンプトが処理前に止まり、Stop では同じ失敗で続行を繰り返すおそれがあるためである。

実測した結果は次のとおりである。PreToolUse には、常に拒否を返すガードを置いた。

| ランチャーの失敗 | 終了コード | `onFailure` | ツール |
| --- | --- | --- | --- |
| 不正な値 | 1 | なし | 実行された |
| 不正な値 | 1 | `block` | 止まった |
| bun が PATH に無い | 1 | なし | 実行された |
| bun が PATH に無い | 1 | `block` | 止まった |
| 不正な値 | 2 | なし | 止まった。UserPromptSubmit に置くと、全プロンプトが処理前に止まった |

## 2. ランチャーは各プラグインの scripts/run.sh に手で書いて置く

ランチャーの中身は全プラグインで同じにする。

```sh
#!/bin/sh
# usage: sh run.sh <scripts/ からの相対パス> [引数...]
d=$(dirname -- "$0")
s=$1
shift
rt=${AMATSUKA_JS_RUNTIME:-node}
case $rt in
  node) set -- node "$d/$s" "$@" ;;
  bun) set -- bun --config=/dev/null --no-env-file "$d/$s" "$@" ;;
  deno) set -- deno run -A --no-config "$d/$s" "$@" ;;
  *) echo "AMATSUKA_JS_RUNTIME must be node, bun or deno (got: $rt). Set one of them, or unset it to use node." >&2; exit 1 ;;
esac
command -v "$1" >/dev/null 2>&1 || { echo "$1 not found in PATH (AMATSUKA_JS_RUNTIME=$rt). Add $1 to the PATH of the process that starts the agent, or unset AMATSUKA_JS_RUNTIME to use node." >&2; exit 1; }
exec "$@"
```

- 呼び出しは `sh "<プラグインのルート>/scripts/run.sh" <スクリプト> [引数...]` の形にする。`sh` に渡すので、実行ビットは要らない。
- `exec` で置き換えるので、標準入出力と終了コードはそのまま呼び出し元へ通る。
- 失敗のメッセージには、何が起きたかと次に取れる手(値を直す・PATH に入れる・未設定にして node に戻す)を書く。メッセージは、今の `.mcp.json` の起動のメッセージに合わせて英語にする。
- `scripts/` の外のファイルは、`scripts/` からの相対パスで渡す(`../dist/server.mjs`)。
- `scripts/` は配布物の層で手編集を禁じている。`run.sh` は codiel の `install-harness.sh` と同じ例外として ARCHITECTURE に書く。ARCHITECTURE は、最初にランチャーを置く Subtask(#504)で metatron:updating-architecture を通して直す。
- 改行は LF に固定する。CRLF の `run.sh` は sh で構文エラーになり、終了コード2で全 hook を止めた。Git for Windows は既定で `core.autocrlf=true` にすると推定するので、ルートの `.gitattributes` に `*.sh text eol=lf` を書く。
- 全プラグインの `run.sh` がバイト単位で同じで、CR を含まないことは、`plugins/agent-policy/src/__test__/run-sh.test.ts` の1本で確かめる。このテストは全プラグインの `scripts/run.sh` をファイルとして読んで比べ、import はしない。テストと `.gitattributes` は #504 で作り、後続の Story はこのテストを通す。
- `bin/` には置かない。Claude Code は `bin/` を Bash ツールの PATH に載せるので、同じ名前の `run.sh` が全プラグイン分並ぶ。

実行環境ごとの引数は、次の理由で決めた。

- Bun は、カレントディレクトリの `bunfig.toml` の `preload` と `.env` を読み込む。hook と MCP サーバーのカレントディレクトリは利用者のプロジェクトなので、`--config=/dev/null --no-env-file` で読ませない。プロジェクトに preload を置いた実験では、引数なしでは preload が実行され `.env` の値も入った。引数を付けると、どちらも起きなかった。
- Deno は権限を `-A` で渡す。cogni-code は `/proc/self/fd` を読むので、`--allow-read` を含む個別の許可では「Requires all access」で失敗した。agent-policy の hook は、環境変数の許可を絞ると path.matchesGlob の内部が読む環境変数で失敗した。許可が足りないとエラーにならずに誤った結果を返すこともある(ガードが拒否を出さずに通る、`--list-mcp` が空の一覧を返す)。`-A` の権限は Node.js での実行と同じである。
- Deno は、スクリプトの置き場から上の階層の `deno.json` を探して読み、壊れていると起動に失敗した。`--no-config` で読ませない。
- `-A` で起動すると権限の確認を出さないので、`--no-prompt` は付けない。

agent-policy と cogni-code を空白を含むパスに置き、このランチャーで動かした。

| 条件 | 結果 |
| --- | --- |
| 未設定・`node`・`bun`・`deno` で `session-start.mjs` | 4通りとも終了コード0で、標準出力が一致した |
| 同じ4通りで `delegation-gate.mjs`(ゲートを有効にし、保護対象への Write を標準入力に渡す) | 4通りとも同じ拒否の JSON と終了コード0 |
| 同じ4通りで cogni-code の MCP サーバー | 4通りとも initialize に応答し、9ツールを返した |
| プロジェクトに `bunfig.toml` の preload・`.env`・壊れた `deno.json` | preload は実行されず、どの実行環境も起動した |
| `AMATSUKA_JS_RUNTIME=python` | メッセージを出して終了コード1 |
| bun が PATH に無いときの `bun` | メッセージを出して終了コード1 |
| `process.exit(2)` を呼ぶスクリプト | 3つとも終了コード2が呼び出し元に返った |

Deno の下限は 2.9 とする。2.9 から、`node:` の付かない組み込みモジュールの指定(`from "module"`)が解決される。確かめたのは 2.9.9 だけである。

## 3. hooks.json と grok-hooks.json の command は、ランチャーを呼ぶ1行にする

```json
"command": "sh \"${CLAUDE_PLUGIN_ROOT}/scripts/run.sh\" session-start.mjs"
```

- 今の `node "${CLAUDE_PLUGIN_ROOT}/scripts/<名前>.mjs" [引数]` の `node` と `scripts/` までを置き換え、引数はそのまま後ろに付ける。
- `args` を使う exec 形(`"command": "sh", "args": [...]`)にはしない。exec 形でも環境変数はランチャーが読める。ただし Windows では Git Bash を通さずに PATH から `sh` を探すことになり、Grok Build で動くかも確かめていない。
- `timeout` などの他の項目は変えない。ガードの hook には、1の `onFailure` を足す。
- Grok Build の `grok-hooks.json` も同じ文字列にする。Grok Build の文書には、シェルの記号を含む command を `sh -c` に渡すとある。実機では確かめていない。

Claude Code 2.1.348 で、この形の SessionStart の hook が発火した。未設定・`node` では Node.js 26.15.0、`bun` では Bun 1.4.5、`deno` では Deno 2.9.9 で動いた。native-japanese の `inject.mjs` も、3つの実行環境で同じ注入文を返した。

## 4. スキル・コマンド・references の本文と allowed-tools も、ランチャーを呼ぶ形にする

```text
allowed-tools: Bash(sh "${CLAUDE_PLUGIN_ROOT}/scripts/run.sh" setup-agents.mjs *)
本文: sh "${CLAUDE_PLUGIN_ROOT}/scripts/run.sh" setup-agents.mjs --list-coverage --lang <lang> --dir "$PWD"
埋め込み: !`sh "${CLAUDE_PLUGIN_ROOT}/scripts/run.sh" report.mjs $ARGUMENTS`
```

- 本文と `allowed-tools` の文字列は、実行環境を切り替えても変わらない。
- `allowed-tools` にはスクリプト名まで書き、今と同じ粒度の許可にする。
- `${CLAUDE_PLUGIN_ROOT}` が展開されないハーネス向けに、プラグインのルートを `<plugin-root>`・`<metatron-plugin-root>`・`<CLAUDE_PLUGIN_ROOT の絶対パス>` などの置き場所の印で書いている本文がある。これらも `sh "<印>/scripts/run.sh" <スクリプト>` にし、パスの組み立ては今どおり AI が行う。印は各プラグインの今の書き方を変えない。
- 本文に `node -e '…'` で書いた一行のコードは、bun と deno で書き方が違う。Deno には `-e` が無く、`deno eval` では `process.argv[1]` が評価用の仮のファイル名になる。そこで、そのコードを `src/` のスクリプトにしてビルドし、ランチャーから呼ぶ。作業はそのプラグインの Story が持つ。
- 印と `node -e` の箇所は、各 Story で指示層を `node -e`・`node "`・`node <` で grep して洗い出す。2026-12-16 の時点で見つかった箇所の例は、次のとおりである。
  - 印: codiel・metatron・guidepost・basic-design・gh-utility・prompt-smith・pitcrew
  - `node -e`: codiel の `skills/orchestrating-runs/SKILL.md`・`skills/orchestrating-runs/references/sub-contract.md`・`references/services/ticket-backlog.md`、raphael の `agents/antibody-synthesizer.md`

本文に `${AMATSUKA_JS_RUNTIME:-node}` を書く形は採らない。Claude Code 2.1.348 で、先頭に変数を置いたコマンドは「A variable in braces in this command can't be checked before it runs.」で拒否された。`allowed-tools` に同じ文字列を書いても拒否された。ランチャーの形は、`bun` と `deno` を選んでも、`!` の埋め込みと `$ARGUMENTS` を使っても、確認なしで実行された。

## 5. .mcp.json は sh の一行でプラグインのルートを求めてから、ランチャーを呼ぶ

```json
{
  "mcpServers": {
    "cogni-code": {
      "command": "sh",
      "args": [
        "-c",
        "case \"$1\" in /*|[A-Za-z]:[\\\\/]*) amk_root=\"$1\";; *) case \"$PWD\" in \"$HOME\"/.codex/*) amk_root=\"$PWD\";; *) echo \"cogni-code: cannot locate the plugin root\" >&2; exit 1;; esac;; esac; exec sh \"$amk_root/scripts/run.sh\" ../dist/server.mjs",
        "cogni-code",
        "${CLAUDE_PLUGIN_ROOT}"
      ],
      "cwd": "./",
      "env_vars": ["AMATSUKA_JS_RUNTIME"]
    }
  }
}
```

例は cogni-code の値である。jevriel では、メッセージの名前を変え、今の `env_vars` に `AMATSUKA_JS_RUNTIME` を足す。

- 今の `node -e` のランチャーと同じく、引数が絶対パスならそこをルートとする。Windows のドライブ文字で始まるパス(`C:\…`・`C:/…`)も絶対パスとして扱う。絶対パスでなければ、カレントディレクトリが `~/.codex` の下にあるときだけカレントディレクトリをルートとする。どちらでもなければ止める。
- スクリプトの中の `${…}` は、Claude Code と Grok Build が読み込み時に展開する。意図して書く参照は、引数の `${CLAUDE_PLUGIN_ROOT}` だけにする。
- Grok Build は `$HOME` と `$PWD` も読み込み時に置き換える。置き換えられても動くよう、二重引用符で囲む。
- スクリプトの変数は `amk_` で始め、利用者の環境変数と重ねない。
- Codex CLI は、`env_vars` に挙げた環境変数だけを MCP サーバーに渡す。Claude Code と Grok Build は `env_vars` を読まずに無視し、利用者の環境変数をそのまま MCP サーバーに渡す。

この一行のスクリプトを `sh -c` で実行し、ルートの判定を確かめた。`/home/x/plug`・`C:\Users\x\plug`・`C:/Users/x/plug` はルートとして受け付けた。展開されないままの `${CLAUDE_PLUGIN_ROOT}` と相対パスは、カレントディレクトリが `~/.codex` の下に無いので止まった。

ハーネスごとに確かめた結果は次のとおりである。

| ハーネス | 確かめたこと |
| --- | --- |
| Claude Code | node・bun・deno のそれぞれだけを PATH に置き、MCP サーバーが接続して9ツールを返した |
| Grok Build | `grok mcp doctor` で、3つの実行環境とも handshake と9ツールを返した。HOME に空白を含む環境でも通った |
| Codex CLI | `.mcp.json` の `${…}` をどれも展開せず、`cwd: "./"` をプラグインのルートに解決した。sh に渡る `$1`・`$PWD`・AMATSUKA_JS_RUNTIME を記録して確かめた |

`"command": "${AMATSUKA_JS_RUNTIME:-node}"` の形は採らない。Codex CLI が command を展開せずに起動に失敗し、Deno の `-A` と Bun の引数も書けないためである。Claude Code は `cwd` の値を使わずに MCP サーバーをプロジェクトのディレクトリで起動するので、Bun の設定の読み込みも防げない。

## 6. 実装が自分を子プロセスとして起動し直すときは、process.execPath をそのまま使う

`spawn(process.execPath, [スクリプト, ...引数])` と `execFileSync(process.execPath, …)` は変えない。

- 実行ファイルには `process.execPath` を渡し、引数はスクリプトのパスから始める。
- 実行ファイルを `"node"`・`"deno"` などの名前や AMATSUKA_JS_RUNTIME の値で選ばない。
- スクリプトより前に実行環境の引数(`run`・`-A`)を置かない。
- 子のカレントディレクトリは、利用者のプロジェクトのままにせず、プラグインのルートにする。子にはランチャーの `--config=/dev/null --no-env-file` が渡らず、Bun の子はカレントディレクトリの `bunfig.toml` の preload と `.env` を読み込む。子が利用者のプロジェクトで動く必要があるときは、プロジェクトのパスを引数か環境変数で渡す。

Bun の親から子を起動した実験では、子のカレントディレクトリがプロジェクトのとき、プロジェクトの preload が子で実行された。プラグインのディレクトリにすると、実行されなかった。

Deno の子にも `--no-config` は渡らず、スクリプトの置き場から上の階層の `deno.json` を読む。プラグインのスクリプトの上の階層に壊れた `deno.json` があると、子は起動に失敗する。プラグインの置き場の上の階層に `deno.json` を置く利用者は少ないと推定し、制限として扱う。

Bun と Deno では、この書き方で親と同じ実行環境が子として動く。

- Bun の `process.execPath` は bun の実行ファイルで、子も bun で動く。Bun の文書も、この書き方を勧めている。
- Deno 2.9.9 の node:child_process は、実行ファイルが `process.execPath` と一致すると、引数を `deno run -A --unstable-bare-node-builtins --unstable-detect-cjs <スクリプト>` に書き換える。親の権限によらず、子は全権限で動いた。
- 名前の `deno` で起動した子と `Deno.Command` で起動した子は書き換えられず、権限が無く失敗した。
- スクリプトより前に `-A` を置くと、「V8 did not recognize flag '-A'」で失敗した。

Deno の書き換えは文書に無い挙動である。`mise.toml` の Deno を上げるときは、`deno run -A` で起動した agent-policy の `setup-agents.mjs --list-mcp` が、node で起動したときと同じ結果を返すことを確かめる。

対象は次の箇所である。

| 箇所 | 中身 | 変えること |
| --- | --- | --- |
| `plugins/native-japanese/src/morph-runtime.ts` | 切り離した子プロセスとして自分を起動する。今は `cwd` を指定していない | `cwd` をプラグインのルートにする |
| `plugins/agent-policy/src/agents/mcp.ts` | テスト用の `AGENT_POLICY_CLAUDE_BIN` があるときだけ、そのスクリプトを起動する | なし |
| `plugins/better-agentics/src/lib/mcp.ts` | 同上 | なし |

cogni-code には、bun と deno の下で言語サーバーを起動できない場合が2つある。どちらも変えずに、#505 で README に制限として書く。

- `src/language-server.ts` の `execDir`(`path.dirname(process.execPath)`)は、起動し直しではない。PATH に絶対パスの要素が無いとき、`#!/usr/bin/env node` の言語サーバーを探すために代わりに使うディレクトリである。bun と deno の下ではそのディレクトリに node が無いので、この場合の言語サーバーは起動に失敗する。
- Windows で `.cmd` から起動する言語サーバーは、実行環境によらず `node.exe` を探す(`src/windows-command.ts`)。node の無い環境では起動できない。

## 7. hook や CLI が出す案内文の起動コマンドも、ランチャーを呼ぶ形にする

案内文は実行環境を判定せず、4の本文と同じ形を出す。

```text
sh "<プラグインのルートの絶対パス>/scripts/run.sh" metatron.mjs get architecture
```

- ルートの絶対パスは、今どおり `import.meta.url` から求める。
- パスは二重引用符で囲む。今の metatron の `commandLine()` は引用符なしで出しており、`allowed-tools` の形と食い違っている。
- 対象は metatron の `src/cli/paths.ts`・`src/guard-docs.ts`・`src/inject-context.ts`、raphael の `src/check-distill-needed.ts` の案内文と、basic-design・chat-history・metatron の使い方の文字列である。

metatron は、CLI の起動を外に出す契約を持つ。`get config` は `cli.path` に `metatron.mjs` の絶対パスを返し、注入文は「M = <パス>」と「node M get architecture」を出す。スキルと references(`references/cli-usage.md`・`references/check-format.md` など)は、このパスから `node <パス> <サブコマンド>` を組み立てさせている。

- `cli.path` は `metatron.mjs` の絶対パスのまま残す。
- 起動コマンドの前置き(`sh "<ルート>/scripts/run.sh" metatron.mjs`)を返す項目を、`get config` に加える。
- 注入文とスキル・references は、その前置きを使う形に直す。
- `check-format.md` は書式の契約に当たるので、`plugins/metatron/docs/format-change-checklist.md` の項目をすべて追随させる。

案内文だけを実行環境に合わせる形は採らない。AI は案内文のコマンドをそのまま実行し、スキル本文と `allowed-tools` は静的な文字列なので、案内文と食い違う。

## 8. bun test に無い vi.* は、ヘルパーかテストの書き方の変更で置き換える

Bun 1.4.5 の `vi` には、#485 の6つのほか `vi.stubEnv`・`vi.doMock`・`vi.doUnmock` も無い。`bun test` の中で `import { vi } from "bun:test"` のキーを出すと、15個だけで、これらはどれも無かった。Bun の文書は `vi.mocked`・`vi.hoisted`・`vi.resetModules`・`vi.advanceTimersByTimeAsync` があると書くが、1.4.5 には無かった。

2026-12-16 の時点でリポジトリが使っているのは、`waitFor`(5箇所)・`advanceTimersByTimeAsync`(2箇所)・`hoisted`・`mocked`・`stubEnv`・`unstubAllEnvs`(各1箇所)の6つである。`resetModules`・`doMock`・`doUnmock` の使用箇所は無く、表の置き換えは今後使うときのために書く。

| vitest の機能 | 置き換え |
| --- | --- |
| `vi.waitFor` | 同じ名前の関数 `waitFor` を `__test__/helpers/wait.ts` に置く。`performance.now()` で期限を測り、10ms ごとに試す |
| `vi.advanceTimersByTimeAsync` | 同じ名前の関数を `__test__/helpers/fake-timers.ts` に置く。読み込んだ時点の本物の `setImmediate` で Promise の続きを流し、`vi.advanceTimersByTime` で進め、もう一度流す |
| `vi.hoisted` | 使わない。モックの関数を先に宣言し、`vi.mock` の後に対象を `await import` で読む |
| `vi.resetModules`・`vi.doMock`・`vi.doUnmock` | 依存を差し替えるケースだけを別のテストファイルに移し、ファイルの先頭で `vi.mock` する |
| `vi.mocked` | 偽物を作る関数の戻り値を型注釈で広げず、`satisfies <型>` にして `vi.fn` の型を残す |
| `vi.stubEnv`・`vi.unstubAllEnvs` | 元の値を取っておき、`afterEach` で戻す。元の値が無ければ `delete` する |

- ヘルパーは使うプラグインごとに置く。他のプラグインの `src/` は import しない。
- `advanceTimersByTimeAsync` の置き換えでは、vitest の偽のタイマーが `setImmediate` も差し替えるので、本物を読み込んだ時点で取っておく。進める途中で新しく登録されたタイマーは拾わないので、その形のテストは細かく刻んで進める。
- `vi.mock` の差し替えは、bun test では `--isolate` を付けないと次のファイルに残る。bun test は常に `--isolate` を付けて実行する。
次の7ファイルのコピーに置き換えを当て、vitest 4.1.10 と `bun test --isolate` の両方で122件が通り、型検査も通った。

| ファイル | 件数 |
| --- | --- |
| `plugins/jevriel/src/browser/__test__/driver.test.ts` | 7 |
| `plugins/jevriel/src/browser/__test__/playwright.test.ts` | 19 |
| `plugins/jevriel/src/browser/__test__/loop.test.ts` | 14 |
| `plugins/jevriel/src/jev/__test__/client.test.ts` | 11 |
| `plugins/prompt-smith/src/__test__/claude-cli.test.ts` | 13 |
| `plugins/prompt-smith/src/__test__/run-trigger-eval.test.ts` | 16 |
| `plugins/native-japanese/src/__test__/morph-runtime.test.ts` | 42 |

テストは各プラグインで次のコマンドで通す。

```sh
pnpm exec vitest run plugins/<plugin>
TZ=Asia/Tokyo bun test --isolate --timeout=20000 plugins/<plugin>
```

- vitest は `vitest.config.ts` で `TZ` と時間切れを渡している。bun test にはその設定が無いので、引数と環境変数で同じ値を渡す。
- `bunfig.toml` の `[test] timeout` は、置いても効かなかった。

### vi.* のほかに bun test で失敗するテストの扱い

全プラグインのテストを `bun test --isolate` で流すと、4848件が通り42件が失敗した。vi.* の不足のほかに、失敗には次の2種類がある。

| 種類 | 例 | 扱い |
| --- | --- | --- |
| node の仕組みに頼る故障の注入 | metatron と cogni-code のテストが `NODE_OPTIONS="--import <注入>"` で子プロセスに故障を入れる。bun と deno は `NODE_OPTIONS` の `--import` を読まない | bun test では `test.skipIf(process.versions.bun !== undefined)` で飛ばし、飛ばす理由をコメントに書く |
| 実行環境による実装の挙動の違い | `readdir` の並び順(basic-design)、PATH を空にしても `spawnSync("git")` が起動する(codiel・metatron)、時間切れ(raphael・codiel) | テストを飛ばさず、実装かテストを直して bun でも通す。実装の違いは本番で bun を選んだ利用者にも起きるためである |

- 飛ばしてよいのは1行目の種類だけである。飛ばしたテストは、PR の本文に一覧で書く。
- 2行目の種類で、直し方を決められないものは、そのプラグインの Story で設計書を直す提案として報告する。

## 9. ビルドは Bun.build をエントリーごとに呼び、banner と keepNames を書かない

```ts
// build.ts — `bun run build.ts` で実行する
const entries: Record<string, string> = {
  "delegation-gate": "./src/hooks/delegation-gate.ts",
  "session-start": "./src/hooks/session-start.ts",
  "setup-agents": "./src/setup-agents.ts"
}
for (const [name, entry] of Object.entries(entries)) {
  await Bun.build({ entrypoints: [entry], outdir: "./scripts", naming: `${name}.mjs`, target: "node", format: "esm" })
}
```

例は agent-policy の値である。package.json の `scripts.build` は `bun run build.ts` にする。

| esbuild の設定 | Bun.build での扱い |
| --- | --- |
| `entryPoints` の名前付きオブジェクトと `outExtension` | エントリーごとに Bun.build を呼び、`naming: "<名前>.mjs"` にする |
| `platform: "node"`・`target: "node22"` | `target: "node"`。構文を古い形へ変える指定は無い |
| `bundle: true`・`sourcemap: false` | 既定と同じなので書かない |
| `banner`(`createRequire`・`__filename`・`__dirname`) | 書かない |
| `keepNames: true` | 書かない。Bun 1.4.5 には効く指定が無い |

- エントリーごとに呼ぶのは、名前をソースのファイル名と変えるためである。3つのエントリーを1回の呼び出しに渡すと、使われない関数が出力に残った。
- Bun は `createRequire` を自動で入れる。今の banner を移すと、CJS の依存の `__filename` を Bun が宣言する箇所と重なり、node で SyntaxError になった。
- Bun は、CJS の依存が参照する `__filename`・`__dirname` を、ビルドした機械の絶対パスの文字列に置き換える。pnpm は依存の実体をリポジトリのルートの `node_modules/.pnpm` に置くので、埋め込まれるのはそのパスである。build.ts はビルドの後に出力を読み、リポジトリのルートの絶対パス(`path.resolve(import.meta.dir, "../..")`)を含んでいたら失敗にする。
- 2026-12-16 の時点では、全15プラグインの全エントリーを Bun.build で作った出力に、ホームディレクトリのパスは無かった。
- 今 `keepNames: true` を指定しているのは、cogni-code・jevriel・better-agentics の3つである。better-agentics の SDK は `new.target.name` を読む。この3つの Story は、クラスの名前を実行時に読むコードがあるかを調べ、あれば、ビルドした出力のクラス名をテストで確かめる。Bun.build では、名前の衝突する2つ目のクラスは `Foo2` のように改名された。
- テストの補助関数(`src/testing/run-ts.ts`)が esbuild の `buildSync` でスクリプトを作る形は、esbuild のまま残す。vitest は node で動き、テストの中から Bun.build を呼べないためである。esbuild と tsx はルートの devDependencies に残す。テストで作る出力と本番の出力は、ビルドに使うツールが違うことを許す。

cogni-code と agent-policy を Bun.build で作った出力は、node・bun・deno のどれでも esbuild の出力と同じ結果を返した。

| 確かめたこと | 結果 |
| --- | --- |
| agent-policy の `session-start` を3つの設定で、2つのビルド × 3つの実行環境 | 18回とも標準出力の md5 が一致 |
| cogni-code の MCP サーバーで `symbols` を呼ぶ | 6通りとも同じ82件を返した |
| Bun 固有の出力(`import.meta.require`・`Bun.`・`// @bun`) | 0件 |
| 同じ入力を2回ビルド | バイト単位で同じ |

cogni-code の出力は、esbuild が残していた zod の75ファイルが落ち、1,602,334B から 875,796B に減った。`tools/list` の入力スキーマは一致した。

型検査は次のように分ける。

- ルートの `tsconfig.json` の `include` から `plugins/*/build.ts` を外す。
- `tsconfig.build.json` を作り、`plugins/*/build.ts` を `types: ["node", "bun"]` で検査する。
- ルートの devDependencies に `@types/bun` を足し、`typecheck` を `tsc --noEmit && tsc --noEmit -p tsconfig.build.json` にする。
- `src/` の型検査に Bun の型を入れない。`src/` は3つの実行環境で動く必要があるので、`Bun` のグローバルを書けないようにしておく。

ビルドする人には Bun が必須になる。`mise.toml` に Bun と Deno を追加し、開発者の手元で3つの実行環境を試せるようにした。CI のワークフロー(`.github/workflows/cogni-code.yml`)はビルドを実行しないので、ビルドのためには Bun を入れなくてよい。

Bun.build は構文を古い形へ変えないので、出力が動く Node.js の下限は、依存とソースが使う構文で決まる。下限は今の ARCHITECTURE と同じ Node.js 22 とし、#504 で Node.js 22 で動かして確かめる。

## 実装の Story で合わせて直すこと

リポジトリのルートの変更は、すべて #504 が持つ。#505 と後続の Story は、#504 がマージされてから着手する。並列の worktree でルートのファイルを変えると衝突するためである。#504 が持つルートの変更は次のとおりである。

- `.gitattributes` の作成
- `tsconfig.json`・`tsconfig.build.json`・`package.json` の `typecheck` と `@types/bun`・lockfile の変更
- `run.sh` の同一性のテスト
- ARCHITECTURE の更新

各 Story で直すことは次のとおりである。

- 標準入力を読む hook が `process.stdin.destroy()` で待ちを打ち切る箇所は、直後に `process.exit(0)` を呼ぶ。Deno では、destroy の後も標準入力の EOF まで終了しなかった。該当は agent-policy の `src/hooks/delegation-gate.ts` と metatron の `src/lib/hook-input.ts` である。
- ARCHITECTURE の「esbuild の target は node22 に揃える」を、9の取り決めに合わせて直す。`scripts/run.sh` の例外も書く。どちらも #504 で metatron:updating-architecture を通す。
- リポジトリの `.claude/settings.json` の `Bash(node *)` の許可は、`sh "…/scripts/run.sh" *` の形にも合わせる。
- 各プラグインの `.claude-plugin/plugin.json`・`package.json`・`.grok-plugin/plugin.json` のバージョンのパッチを上げる。
- hooks.json を変えたら、新しいセッションで発火することを確かめる。
- `bun`・`deno` を使うには、Claude Code を起動するプロセスの PATH にその実行環境が入っている必要がある。README の動作環境にこれを書き、mise で入れたときは mise を有効にしたシェルから起動すると添える。

各プラグインの Story は、次のことを確かめて終える。

- node・bun・deno のそれぞれで、そのプラグインの hook・スキルのスクリプト・MCP サーバーが動く。
- テストが vitest と `bun test --isolate` の両方で通る。
- 全プラグインの `run.sh` が同じであることを確かめるテストが通る。

## Issue #485 から変えた点

- 「実装が自分を子プロセスとして起動し直すときの書き方(`process.execPath` の置き換え)」は、置き換えないことにした。3つの実行環境で今の書き方が動くためである。
- 置き換える `vi.*` は、リポジトリが今使っている6つとした。#485 の6つから、使用箇所の無くなった `vi.resetModules` を外し、`vi.stubEnv` を加えた。使用箇所の無い `vi.resetModules`・`vi.doMock`・`vi.doUnmock` の置き換えも書いた。
- vi.* のほかに bun test で失敗するテストの扱いを加えた。
- Windows の利用者に Git Bash を必須にした。

## 却下した案

| 案 | 採らない理由 |
| --- | --- |
| hook の command に `${AMATSUKA_JS_RUNTIME:-node} "…/x.mjs"` と書く | Deno は `deno run -A` の形になり、1行で書けない。スキル本文では Claude Code が拒否する |
| hook ごとに `sh -c 'case …'` を直接書く | 46件に同じ分岐を複製し、扱いを変えるたびに全件を直すことになる |
| ランチャーを `.mjs` で書く | 起動に node が要り、bun や deno だけの環境で動かせない |
| `allowed-tools` を `Bash(* "…/x.mjs" *)` にする | 先頭の `*` はどのプログラムにも一致し、Claude Code が起動時に警告する |
| `allowed-tools` に node・bun・`deno run -A` の3本を並べる | 本文のコマンドが1つに定まらず、AI が実行環境を判定する規律が全スキルに必要になる |
| 案内文だけを `process.versions` で判定した実行環境に合わせる | スキル本文と `allowed-tools` は静的なので食い違う |
| Deno に個別の許可(`--allow-read` など)を渡す | cogni-code は `/proc` の読み取りに `-A` が必要である。許可が足りないと誤った結果を黙って返す |
| 環境変数を2つにして Deno の `-A` を渡す | 利用者の設定が増え、Codex CLI では展開されず、Bun の設定の読み込みも防げない |
| Codex 向けに `.codex-plugin/plugin.json` から別の MCP 定義を指す | 動くことは確かめたが、配布の宣言が増える。sh の1つの定義で足りる |
| 実行環境を判定して子の起動コマンドを組み立てる関数を各プラグインに置く | 今の書き方が3つの実行環境で動き、置き換えても変わる箇所が無い |
| bun test が `vi.*` に対応するのを待つ | mise で入れられる最新は 1.4.5 で、時期が分からない |
| Bun.build に今の banner を移す | `__filename` の宣言が重なり、node で SyntaxError になった |
| Bun.build の1回の呼び出しに全エントリーを渡す | 名前をファイル名と変えられず、使われない関数が出力に残った |

## 確かめていないこと

| 内容 | 確かめる Subtask |
| --- | --- |
| Git Bash の Windows で、`--config=/dev/null` が bun に正しく渡るか【要確認】 | #505。Windows の CI を持つのは cogni-code だけなので、`cogni-code.yml` に bun と deno の導入とランチャーからの起動を加える |
| Windows・macOS で、hook と MCP サーバーがランチャーから起動するか【要確認】 | 同上 |
| Windows で、`.mcp.json` の `sh` が PATH から見つかるか。Claude Code が `${CLAUDE_PLUGIN_ROOT}` を `C:\…` と `C:/…` のどちらで渡すか【要確認】 | 同上 |
| CRLF で取り出した `run.sh` が `.gitattributes` で LF になるか【要確認】 | 同上。CI は `core.autocrlf false` で取り出しているので、確かめる間はこれを外す |
| cogni-code は、git に渡す PATH を絶対パスの要素に絞り、PATH が空なら git を起動しない。Bun は PATH を空にしても git を起動できたので、Bun の下でもこの守りが効くか【要確認】 | #505 |
| `tsconfig.build.json` の `types: ["node", "bun"]` で、全プラグインの build.ts の型検査が通るか【要確認】 | #504 |
| スキル本文の `--dir "$PWD"` のような変数を含む引数が、ランチャーの形の `allowed-tools` に当たるか。変数を先頭に置いた形が拒否されることだけを確かめた【要確認】 | #504 |
| native-japanese の子の `cwd` をプラグインのルートにしても、`fetch-morph.mjs` が動くか【要確認】 | native-japanese の Story |
| Codex CLI で、MCP サーバーの handshake と `tools/list` が返るか。今回は起動の引数・カレントディレクトリ・環境変数までを確かめた【要確認】 | #505 |
| Antigravity での hook と MCP サーバーの起動【要確認】 | Antigravity で配布するプラグインの Story |
| Grok Build の hook が、実機でランチャーから発火するか。文書だけで確かめた【要確認】 | metatron・native-japanese・webcraft の Story |
| Node.js 22 で Bun.build の出力が動くか。esbuild で構文を比べた推定にとどまる【要確認】 | #504 |
| Bun の起動が node と deno より約170ms 遅い原因。WSL2 の測定である【要確認】 | 未定 |
| jevriel のブラウザのツールが、node の無い環境で動くか。npm と npx を名前で起動している【要確認】 | jevriel の Story |
