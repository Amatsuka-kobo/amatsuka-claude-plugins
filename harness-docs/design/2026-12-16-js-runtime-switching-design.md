# プラグインの CLI は、各プラグインの bin/ に置くランチャーが AMATSUKA_JS_RUNTIME を読んで Node.js・Bun・Deno を選ぶ

Epic #481 の全プラグインが同じ書き方で実行環境を切り替えるための取り決めである。Story #485 の「決める項目」の9項目を、この文書の1〜9のセクションで決める。プラグインごとの Story は、この文書に沿って実装する。

検証した環境は次のとおりである。根拠に挙げる結果は、どれも手元で動かしたものである。

| 項目 | 値 |
| --- | --- |
| OS | Linux(WSL2)。Windows の結果は、WSL2 から Windows 11 の powershell.exe 5.1・pwsh.exe 7.7・cmd.exe・node.exe 24.19 を呼んで取った |
| 実行環境 | Node.js 26.15.0・Bun 1.4.5・Deno 2.9.9(`mise.toml` で固定) |
| ハーネス | Claude Code 2.1.348〜2.1.349・Grok Build 1.0.106・Codex CLI 0.174.0 |
| 確かめた成果物 | agent-policy の `scripts/session-start.mjs`・`delegation-gate.mjs`・`setup-agents.mjs`、cogni-code の `dist/server.mjs`、native-japanese の `scripts/inject.mjs`、codiel の `scripts/guard-bash.mjs`、metatron の `scripts/metatron.mjs` |

## Git Bash の無い Windows でも、hook・スキル・MCP サーバーを切り替えて動かす

Windows の利用者に Git Bash を求めない。sh が動く環境では sh のランチャーを、Git Bash の無い Windows では PowerShell かネイティブのランチャーを使う。2026-12-17 に利用者が決めた。

- Git Bash を必須にする案は採らない。Git Bash の無い Windows では、失敗した PreToolUse の hook がツールの呼び出しを止める。matcher の無い PreToolUse の hook を持つプラグインを入れると、すべてのツールの呼び出しが拒否される。
- PowerShell では node だけを直接起動する案は採らない。Git Bash の無い Windows で実行環境を切り替えられず、案を採る目的が薄れる。
- `harness-docs/design/2026-12-08-multi-harness-load-check.md` の「`.mcp.json` で `sh` を使わない」という決定は、この文書でも守る。

Claude Code は、Git Bash があれば hook と Bash ツールのコマンドを Git Bash で、無ければ PowerShell で動かす。Git Bash があっても、claude.ai と Console のアカウントでは PowerShell ツールが既定で有効になる。そのため、スキル本文のコマンドは Bash ツールと PowerShell ツールの両方で同じ文字列のまま動く必要がある。

起動の箇所ごとの形は次のとおりである。

| 起動の箇所 | sh が動く環境 | Git Bash の無い Windows |
| --- | --- | --- |
| hook | 1行の sh の読み方で `bin/<plugin>-run` を呼ぶ | 同じ1行を PowerShell が読み、1行の中に書いた選択で実行環境を起動する |
| スキル本文・案内文 | `<plugin>-run <スクリプト>` を Bash ツールが `bin/<plugin>-run` に解決する | 同じ文字列を PowerShell ツールが `bin/<plugin>-run.ps1` に解決する |
| MCP サーバー | `.mcp.json` の command が `bin/<plugin>-mcp` を起動する | 同じ command を `bin/<plugin>-mcp.exe` に解決する |

## 1. AMATSUKA_JS_RUNTIME は、未設定と空文字列なら node にし、それ以外の不正な値なら止める

| 値 | 扱い |
| --- | --- |
| 未設定・空文字列 | `node` |
| `node`・`bun`・`deno` | その実行環境で起動する |
| それ以外(大文字の違い・絶対パス・空白やゼロ幅の文字を含む値を含む) | 標準エラーに理由を出し、終了コード1で終える |
| 指定した実行環境が PATH に無い | 標準エラーに理由を出し、終了コード1で終える |
| Windows で、実行環境が `.exe` 以外(`.cmd`・`.bat`・`.ps1` のシム)にしか解決されない | 標準エラーに理由を出し、終了コード1で終える |

- 値の判定はランチャーだけが行う。実装(`src/`)は AMATSUKA_JS_RUNTIME を読まない。
- 値は文字どおりに比べる。sh は `case`、PowerShell は `-cmatch '^(node|bun|deno)\z'`、C は文字ごとの比較を使う。PowerShell の `-ceq` も、ソフトハイフンやゼロ幅の文字を無視して一致した。Windows の `lstrcmpW` は言語の規則で比べ、ソフトハイフンやゼロ幅の文字を無視して `deno` と同じ値として受け付けた。
- Windows で `.exe` 以外を受け付けないのは、`.cmd` のシムに渡した引数を cmd.exe が解釈するためである。npm と同じ形の `bun.cmd` だけを PATH に置くと、引数の `&` の後ろが別のコマンドとして実行され、`%PATH%` が展開された。
- 失敗のメッセージには、何が起きたかと次に取れる手(値を直す・PATH に入れる・未設定にして node に戻す)を英語で書く。
- 終了コード1を返すと、Claude Code と Grok Build は hook の失敗を「止めない失敗」として扱い、動作を続ける。Git Bash の無い Windows の PreToolUse は例外で、0 と 2 以外の終了コードでツールの呼び出しを止める。
- PreToolUse・PermissionRequest の hook には、すべて `onFailure` を明示する。既定で有効で取り消しにくい操作を守るガードには `"block"` を付け、どの環境でも止める。それ以外には `"continue"` を付け、Git Bash の無い Windows でもランチャーの失敗でツールの呼び出しを止めない。`continue` を付けないと、matcher が `*` の guidepost の hook が1回失敗しただけで、すべてのツールの呼び出しが止まる。

| hook | 守る操作 | 止めなかったときの代償 | `onFailure: "block"` |
| --- | --- | --- | --- |
| codiel の `guard-bash` | フェーズに合わない push と GitHub への投稿 | リモートへの push と投稿が残り、取り消しにくい | 付ける |
| codiel の `guard-write` | run の `state.json` と `.codiel/config.json` への書き込み | run の状態が壊れ、run の成果物を信頼できなくなる | 付ける |
| metatron の `guard-docs` | ARCHITECTURE への直接編集(スキルの手順へ回す) | 直接の編集が1回通る。git で取り消せる | 付けない |
| agent-policy の `delegation-gate` | 保護対象への直接編集(委譲へ回す)。既定で無効 | 付けると、ゲートを使わない利用者でもランチャーの失敗で Edit と Write が止まる | 付けない |

`"continue"` を付けるのは、guidepost・pitcrew の `inject-pre-tool-use`、metatron の `inject-folder-context` と `guard-docs`、raphael の `inoculate`、agent-policy の `delegation-gate` である。2026-12-17 の時点の hooks.json から数えたもので、各 Story で PreToolUse・PermissionRequest の hook を数え直す。

- codiel の `guard-bash` の matcher は `Bash` だけなので、PowerShell ツールで実行したコマンドは検査しない。今もある制限で、`Bash|PowerShell` に広げるか(ガードに PowerShell の構文の解析が要る)は codiel の Story で決める。
- `onFailure: "block"` は、ランチャーの失敗のほか、ガード自体の例外による異常終了とタイムアウトでも止める。付ける Story では、ガードの例外がどの終了コードで終わるかを確かめ、止めてよいかを決める。
- `onFailure` は、Claude Code 2.1.295 以降と Codex 0.174.0 が読む。Codex の既定は `continue` で、`block` も効く(Codex の本体の文字列とソースで確認)。Grok Build が読むかは確かめていない【要確認】ので、`grok-hooks.json` にも同じ値を書き、読まない場合はガードが不正な値のときに止まらない。

ランチャーが終了コード2を返す案は採らない。UserPromptSubmit では全プロンプトが処理前に止まり、Stop では同じ失敗で続行を繰り返すおそれがあるためである。

実測した結果は次のとおりである。PreToolUse には、常に拒否を返すガードを置いた。

| ランチャーの失敗 | 終了コード | `onFailure` | ツール |
| --- | --- | --- | --- |
| 不正な値 | 1 | なし | 実行された |
| 不正な値 | 1 | `block` | 止まった |
| bun が PATH に無い | 1 | なし | 実行された |
| bun が PATH に無い | 1 | `block` | 止まった |
| 不正な値 | 2 | なし | 止まった。UserPromptSubmit に置くと、全プロンプトが処理前に止まった |

## 2. ランチャーは各プラグインの bin/ に手で書いて置く

各プラグインの `bin/` に、次のファイルを置く。`<plugin>` はプラグインの名前で、ランチャーの名前をプラグインごとに分ける。Claude Code は `bin/` を Bash ツールと PowerShell ツールの PATH に載せるので、名前が同じだと別のプラグインのランチャーが選ばれるためである。

| ファイル | 書き方 | 置くプラグイン |
| --- | --- | --- |
| `bin/<plugin>-run` | POSIX sh。拡張子なし・実行ビット付き・LF | スクリプトを持つ全プラグイン |
| `bin/<plugin>-run.ps1` | PowerShell 5.1 で読める ASCII だけの文 | 同上 |
| `bin/<plugin>-mcp` | POSIX sh。拡張子なし・実行ビット付き・LF | MCP サーバーを持つプラグイン(cogni-code・jevriel) |
| `bin/<plugin>-mcp.exe` | C のソースから zig で作る Windows x64 の実行ファイル | 同上 |

`bin/<plugin>-run` の中身は全プラグインで同じにする。

```sh
#!/bin/sh
# usage: <plugin>-run <scripts/ からの相対パス> [引数...]
[ $# -ge 1 ] || { echo "usage: <plugin>-run <script under scripts/> [args...]" >&2; exit 1; }
d=$(dirname -- "$0")
s=$1
shift
rt=${AMATSUKA_JS_RUNTIME:-node}
case $rt in
  node) set -- node "$d/../scripts/$s" "$@" ;;
  bun) set -- bun --config=/dev/null --no-env-file "$d/../scripts/$s" "$@" ;;
  deno) set -- deno run -A --no-config "$d/../scripts/$s" "$@" ;;
  *) echo "AMATSUKA_JS_RUNTIME must be node, bun or deno (got: $rt). Set one of them, or unset it to use node." >&2; exit 1 ;;
esac
command -v "$1" >/dev/null 2>&1 || { echo "$1 not found in PATH (AMATSUKA_JS_RUNTIME=$rt). Add $1 to the PATH of the process that starts the agent, or unset AMATSUKA_JS_RUNTIME to use node." >&2; exit 1; }
exec "$@"
```

- `exec` で置き換えるので、標準入出力と終了コードはそのまま呼び出し元へ通る。
- `scripts/` の外のファイル(cogni-code の `dist/server.mjs` など)は、`scripts/` からの相対パスで渡す。
- `bin/<plugin>-mcp` は、`bin/<plugin>-run ../dist/server.mjs` と同じ処理を行い、受け取った引数をそのままサーバーへ渡す。

`bin/<plugin>-run.ps1` は、`bin/<plugin>-run` と同じ判定を PowerShell で書き、次のことを加える。

- スクリプト名が無ければ使い方を出して終了コード1で終える。
- Windows かどうかは、`$PSVersionTable.PSEdition` が `Desktop`(5.1)か `$IsWindows`(7)で決める。環境変数 `OS` は使わない。
- パイプで受けた入力を子へ渡す間だけ、`$global:OutputEncoding` を BOM なしの UTF-8 にし、終わったら戻す。5.1 は既定の ASCII で日本語を `?` にし、スクリプトの中の `$OutputEncoding` への代入は効かなかった。UTF-8 にしても、CI の windows-latest の 5.1 では入力の先頭に BOM が付いた。スクリプトに JSON を渡すときは、パイプを使わず `--input` で渡す(4のセクション)。
- 先頭で `$global:LASTEXITCODE = 1` にし、末尾を `exit $global:LASTEXITCODE` にする。実行環境の起動に失敗したときに、終了コード0で終わらないようにするためである。`$global:` を付けないと、スクリプトの中では別の変数になり、子が0や2で終わっても終了コード1を返した(pwsh 7.7 と Windows の 5.1 で実測)。
- 実行環境は `Get-Command <名前> -CommandType Application -All` で探し、Windows では拡張子が `.exe` のものの先頭を使う。PATH の前の方に `.cmd` があっても、後ろの `.exe` を選ぶ。
- PowerShell がカンマ区切りの引数(`a,b`)を配列として渡すので、`-join ','` で1つの文字列に戻す。引数は添字のループで1つずつ取り出す。`$args | Select-Object -Skip 1` で回すと、カンマ区切りの引数が1つだけのときに2つに割れた。
- Unix の pwsh で `.ps1` を通すと、`'*'` のような値がファイル名に展開される。Unix の PowerShell ツールは拡張子の無い sh のランチャーを先に選ぶので、この経路は通らない。
- パイプで受けた入力があれば、子の標準入力へ渡す。

Claude Code の PowerShell ツールは既定で `-ExecutionPolicy Bypass` を付けて起動するので、`.ps1` は実行ポリシーに左右されない。利用者が `CLAUDE_CODE_POWERSHELL_RESPECT_EXECUTION_POLICY=1` を設定し、実行ポリシーが Restricted か AllSigned だと `.ps1` は読み込みエラーになる。エラーはスキルの実行結果に見える形で出るので、README に書く。

Windows PowerShell 5.1 は、子に渡す引数から空の引数と引数の中の `"` を落とす。ランチャーで引用し直す試作は、`"` と空白の両方を含む引数を割り、`0` を空文字列にしたので採らない。代わりに、スキル本文の引数に空の引数と `"` を含む値を使わない(4のセクション)。

`bin/<plugin>-mcp.exe` は、`bin/<plugin>-mcp` と同じ判定をする Windows のランチャーである。

- CRT を使わない C で書き、zig 0.17.1 で作る。コマンドは `zig cc -target x86_64-windows-gnu -Os -s -nostdlib -fno-stack-protector -fno-builtin -isystem <zigのlib>/libc/include/any-windows-any -isystem <zigのlib>/include -Wl,--entry,entry -lkernel32` である。試作は取り込む DLL が KERNEL32.dll だけで、大きさは6,656バイトだった。試作は値の比較に `lstrcmpW` を使っていたので、文字ごとの比較に直したソースで #505 が大きさと sha256 を測り直す。
- 実行環境は、PATH の絶対パスの要素だけを渡した `SearchPathW` で探す。カレントディレクトリと、PATH の `.`・空・相対の要素は探さない。
- 子は `CreateProcessW` に `CREATE_SUSPENDED` を付けて起動し、Job に入れてから再開する。標準入出力は `STARTF_USESTDHANDLES` と `GetStdHandle` の3つで明示的に渡す。渡さない試作は、親が `DETACHED_PROCESS` で起動したときに子が標準入出力を受け取れず、応答しなかった。
- 子を Job に入れ、ランチャーが止められたら子と孫も止める。
- 子は `CREATE_NO_WINDOW` で別のコンソールに置く。Ctrl+C はランチャーだけが受けて終わり、子は Job が止める。
- 終わるまで待ち、子の終了コードを返す。
- ソースは各プラグインの `src/native/mcp-launcher.c` に置き、2つのプラグインでバイト単位で同じにする。`.exe` は build.ts が zig で作る。テストはソースから `.exe` を作り直し、sha256 が置いてある `.exe` と一致することを確かめる。zig が PATH に無いときは、このテストを飛ばす。CI では mise で zig を入れて流す。同じソースを、ファイル名・時刻・zig のキャッシュを変えて4回作り、どれも同じ sha256 になった。

ARCHITECTURE の「ネイティブコードはバンドル・git に入れず、初回に取得する」は、配布するファイルの大きさを増やさないための規則である。`bin/<plugin>-mcp.exe` は1つ6,656バイトで、2つ合わせても約13KBなので、この規則の例外として git に入れる。2026-12-17 に利用者が認めた。

ランチャーの実行環境ごとの引数は、次の理由で決めた。

- Bun は、カレントディレクトリの `bunfig.toml` の `preload` と `.env` を読み込む。hook と MCP サーバーのカレントディレクトリは利用者のプロジェクトなので、`--config=<空の設定>`(Unix は `/dev/null`、Windows は `NUL`)と `--no-env-file` で読ませない。プロジェクトに preload を置いた実験では、引数なしでは preload が実行され `.env` の値も入った。引数を付けると、どちらも起きなかった。
- Deno は権限を `-A` で渡す。cogni-code は `/proc/self/fd` を読むので、`--allow-read` を含む個別の許可では「Requires all access」で失敗した。agent-policy の hook は、環境変数の許可を絞ると path.matchesGlob の内部が読む環境変数で失敗した。許可が足りないとエラーにならずに誤った結果を返すこともある(ガードが拒否を出さずに通る、`--list-mcp` が空の一覧を返す)。`-A` の権限は Node.js での実行と同じである。
- Deno は、スクリプトの置き場から上の階層の `deno.json` を探して読み、壊れていると起動に失敗した。`--no-config` で読ませない。
- Bun は、引数を付けてもカレントディレクトリと上の階層の `package.json` と `tsconfig.json` を読む。壊れていると、解析のエラーを標準エラーに出す。標準出力と終了コードは変わらず、ファイルの中身も実行されないので、制限として扱う。
- `-A` で起動すると権限の確認を出さないので、`--no-prompt` は付けない。

改行と実行ビットは次のように固定する。

- ルートの `.gitattributes` に `plugins/*/bin/*-run text eol=lf`・`plugins/*/bin/*-mcp text eol=lf`・`plugins/*/bin/*.ps1 text eol=lf`・`*.exe binary` を書く。CRLF の sh のランチャーは構文エラーになり、終了コード2で全 hook を止めた。`plugins/*/bin/*` のように広く書くと、行の順番しだいで `.exe` が text として扱われ、CR が消えた。
- sh のランチャーは git の mode を 100755 にする。Linux のローカルのマーケットプレイスでは、Claude Code・Codex・Grok Build のどれもキャッシュへのコピーで実行ビットを保った。
- 全プラグインのランチャーが同じ中身であることと CR を含まないことは、`plugins/agent-policy/src/__test__/launchers.test.ts` の1本で確かめる。このテストは全プラグインの `bin/` をファイルとして読んで比べ、import はしない。テストと `.gitattributes` は #504 で作り、後続の Story はこのテストを通す。

sh のランチャーを、agent-policy と cogni-code を空白を含むパスに置いて動かした。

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

## 3. hooks.json と grok-hooks.json の command は、sh と PowerShell の両方で読める1行にする

1行は、sh が読むと前半で `bin/<plugin>-run` を `exec` し、PowerShell が読むと前半をコメントとして飛ばして後半を実行する。例は metatron の `inject-context.mjs SessionStart` である。

```text
echo `# <#` >/dev/null; exec sh "${CLAUDE_PLUGIN_ROOT}/bin/metatron-run" inject-context.mjs SessionStart #> | Out-Null; $global:LASTEXITCODE = 1; $r = $env:AMATSUKA_JS_RUNTIME; if (!$r) { $r = 'node' }; $w = ($PSVersionTable.PSEdition -eq 'Desktop') -or $IsWindows; $n = '/dev/null'; if ($w) { $n = 'NUL' }; if (-not ($r -cmatch '^(node|bun|deno)\z')) { [Console]::Error.WriteLine("AMATSUKA_JS_RUNTIME must be node, bun or deno (got: $r). Set one of them, or unset it to use node."); exit 1 }; $p = @(); if ($r -ceq 'bun') { $p = "--config=$n", '--no-env-file' }; if ($r -ceq 'deno') { $p = 'run', '-A', '--no-config' }; $e = Get-Command $r -CommandType Application -All -ErrorAction Ignore | Where-Object { !$w -or $_.Extension -eq '.exe' } | Select-Object -First 1; if (!$e) { [Console]::Error.WriteLine("$r not found in PATH as an .exe (AMATSUKA_JS_RUNTIME=$r). Add $r to the PATH of the process that starts the agent, or unset AMATSUKA_JS_RUNTIME to use node."); exit 1 }; & $e.Source @p "${CLAUDE_PLUGIN_ROOT}/scripts/inject-context.mjs" SessionStart; exit $global:LASTEXITCODE
```

- sh では、バッククォートの中が空のコマンド置換になり、`#>` から後ろはコメントになる。PowerShell では、`` `# `` がエスケープした `#` になり、`<#` から `#>` までがブロックコメントになる。
- PowerShell の側は `.ps1` を呼ばず、実行環境の選択を1行に直接書く。`.ps1` を呼ぶ試作は、ファイルが無い・構文エラーのときに終了コード0で終わり、ガードが素通りになった。利用者が `CLAUDE_CODE_POWERSHELL_RESPECT_EXECUTION_POLICY=1` を設定すると、Claude Code は `-ExecutionPolicy Bypass` を付けずに起動し、5.1 の既定の Restricted で `.ps1` を読めなかった。
- 先頭の `$global:LASTEXITCODE = 1` で、どの失敗も終了コード1になる。`$global:` を付けるのは、ハーネスが1行をスクリプトブロックで包んだときにも同じ結果にするためである。`$global:` が無い1行を `& { … }` で包むと、子が0で終わっても終了コード1になった。
- 46件の1行は手で書かず、スクリプト名と引数から作る。作る関数は `plugins/agent-policy/src/__test__/helpers/hook-command.ts` に置き、全プラグインの hooks.json と grok-hooks.json の command がこの関数の出力と一致することを `launchers.test.ts` で確かめる。不一致のときは、期待する文字列をメッセージに出す。
- `args` を使う exec 形にはしない。exec 形では、Git Bash の無い Windows で拡張子の無いランチャーを起動できない。
- `timeout` などの他の項目は変えない。ガードの hook には、1の `onFailure` を足す。
- Codex 向けの `commandWindows` は付けない。Codex 0.174.0 は hook を利用者のシェルで `-c` か `-Command` を付けて起動し、Windows では PowerShell を選ぶので、同じ1行が PowerShell の側で動く。Windows で PowerShell を選ぶのはソースの記述で、実機は確かめていない。cmd.exe /C で起動する場合は1行が壊れる【要確認】。Unix の Codex は利用者のログインシェルで起動するので、fish など POSIX でないシェルでは1行が構文エラーになり、`continue` で素通りする(fish 3.7 で実測)。

確かめた結果は次のとおりである。

| 条件 | 結果 |
| --- | --- |
| Linux の Claude Code 2.1.349 で、shell 未指定(sh)と `"shell": "powershell"`(pwsh 7.7) | どちらも SessionStart の出力が一致し、Write の前のガードの終了コード2で止まった |
| Windows の powershell.exe 5.1 と pwsh.exe 7.7 に、Claude Code と同じ形で渡す | 日本語を含む20KB の標準入力・終了コード0/2/3・日本語の標準出力と標準エラーが、バイト単位で通った |
| 同じ起動で、ランチャーの欠落・構文エラー・実行ポリシー(Restricted・AllSigned・RemoteSigned)・不正な値・実行環境の欠落 | どれも終了コード1。実行ポリシーは結果を変えなかった |
| プロジェクトのディレクトリに偽の `node.bat` を置く | PATH に `.` が無ければ実行されなかった |

PreToolUse のガードが止めたとき、AI が受け取る結果には約930文字の1行がそのまま入る。

## 4. スキル・コマンド・agents・references・assets の本文は、ランチャーの名前で呼ぶ

```text
allowed-tools: Bash(agent-policy-run setup-agents.mjs *), PowerShell(agent-policy-run setup-agents.mjs *)
本文: agent-policy-run setup-agents.mjs --list-coverage --lang <lang> --scope <claude|custom>
埋め込み: !`raziel-run report.mjs $ARGUMENTS`
```

- 本文はパスを書かず、`<plugin>-run <スクリプト> [引数]` の1行で書く。Bash ツールは `bin/<plugin>-run` を、PowerShell ツールは `bin/<plugin>-run.ps1` を選ぶ。本文に Bash 用と PowerShell 用の2行を並べない。
- `allowed-tools` には、`Bash(…)` と `PowerShell(…)` の2つの規則を同じ行に書き、スクリプト名まで含める。
- パスを書くと、PowerShell ツールの規則に当たるのは引用符で囲まない形だけで、プラグインのパスに空白があると別のプログラムが承認なしに実行された。パスの無い名前なら、この問題は起きない。
- `--dir "$PWD"` は書かない。引用符の中の変数は、Bash と PowerShell の両方で「実行前に検査できない」として承認を求められた。setup-agents・setup・pick-delegate は `--dir` を省くとカレントディレクトリを使うので、省く。省けないものは `--dir .` と書く。
- `$CLAUDE_PROJECT_DIR` は Bash ツールと PowerShell ツールの環境に無い(実測で空)。本文の `--dir "$CLAUDE_PROJECT_DIR"` は省き、実装がカレントディレクトリを使う形にする。
- スクリプトに JSON を渡すときは、AI が一時ファイルに書き、`--input <パス>` で渡す。ヒアドキュメントは PowerShell で構文エラーになり、`echo '<JSON>' |` は macOS の zsh と dash で JSON の `\` を書き換えた。`--input` を持たないスクリプトには、そのプラグインの Story で加える。
- `printf … |` と `$(…)` は、PowerShell に無いか、承認を求められる。そのファイルの Story で、`--input` か引数で渡す形に書き直す。
- 引数に空の文字列と `"` を含む値を使わない。Windows PowerShell 5.1 が落とすためである。値に空白を含めるときは `'…'` で囲む。
- `-名前:値`・`-名前.値` の形と単独の `--` を使わない。PowerShell はこれらを分けるか捨て、sh のランチャーと届く引数が変わる。hook の1行を作る関数は、これらの形の引数を受け付けない。
- `node -e '…'` で書いた一行のコードは、`src/` のスクリプトにしてビルドし、ランチャーで呼ぶ。Deno には `-e` が無い。
- スキルの一時ファイルは `${CLAUDE_PLUGIN_DATA}/tmp/<名前>.json` に書く。Claude Code がスキル本文の `${CLAUDE_PLUGIN_DATA}` を置き換えるので、Bash と PowerShell で同じ文字列になる。agents の本文では置き換わるか確かめていないので、置き場はその Story で決める【要確認】。`allowed-tools` の `Write` 規則は、Read・Edit・Write の規則で単一の `/` が設定元基準になるため、絶対パスを `//` で始める形に合わせ、`Write(/${CLAUDE_PLUGIN_DATA}/tmp/**)` と書く。`allowed-tools` の中でも `${CLAUDE_PLUGIN_DATA}` が置き換わるか、この規則で確認が出ないかは実機で確かめていない【要確認】。パスに空白があれば一重引用符で囲む。
- スクリプトを起動する agents の `tools` には、`Bash` に加えて `PowerShell` を書く。`--input` を使うなら `Write` も書く。Git Bash の無い Windows には Bash ツールが無い。今の該当は chat-history の `chat-recorder` と raphael の `antibody-synthesizer` である。
- `$ARGUMENTS` のように利用者が入力した値をそのまま渡す箇所では、Windows PowerShell 5.1 で空の引数と `"` が落ちることを防げない。制限として README に書く。

`bin/` が PATH に載るのは Claude Code だけである。Codex CLI と Grok Build に向けて、プラグインのルートを `<plugin-root>` などの印で書いている本文は、その本文の印の書き方を残し、references に次の1文を加える。

- `<plugin>-run` が見つからないときは、Unix では `sh "<印>/bin/<plugin>-run" <スクリプト>`、Windows では `node "<印>/scripts/<スクリプト>"` で呼ぶ。

Windows の Codex は PowerShell を `-ExecutionPolicy` なしで起動し、5.1 の既定では `.ps1` を読めない。そのため、Windows の Codex と Grok Build では、スキルのスクリプトを node で起動し、実行環境を切り替えられない。印を使うプラグインは、codiel・metatron・guidepost・basic-design・gh-utility・prompt-smith・pitcrew である。

確かめた結果は次のとおりである。

| 条件 | 結果 |
| --- | --- |
| Linux の Claude Code で、Bash ツールと PowerShell ツール(Bash を禁止)に同じ1行を実行させる | どちらも確認なしで実行され、node・bun・deno のどれでも同じ引数と標準入力が届いた。Linux の PowerShell は拡張子なしの sh を `.ps1` より先に選ぶので、`.ps1` の中身はこの実行では動いていない |
| Windows の powershell.exe 5.1 と pwsh.exe 7 で `.ps1` を名前で呼ぶ | カンマ区切り・日本語・空白の引数が sh と同じ形で届いた。終了コードは `$global:` の版で0と2がそのまま返った |
| 空白を含むプラグインのパスに置き、親のディレクトリにおとりの実行ファイルを置く | おとりは動かなかった |
| `!` の埋め込みを、shell 未指定・`shell: powershell`・PowerShell ツールだけで実行する | 3通りとも動いた |
| PowerShell の規則を式の引数(`$(…)`・`[IO.File]::…`・`>`・`&`・`--%` など10通り)で崩す | すべて拒否され、ファイルは作られなかった |
| Windows の pwsh 7 で、`bin/` を PATH に足して名前を解決する | `.ps1` が選ばれた |

指示層の量は、起動コマンドの128行(43ファイル)を同じ行数のまま書き換え、1行ごとに短くなる。加える文は、`allowed-tools` の `PowerShell(…)` の規則5本と、印を使う7プラグインの references に1文ずつである。

## 5. .mcp.json は、ランチャーを拡張子なしのパスで指す

```json
{
  "mcpServers": {
    "cogni-code": {
      "command": "${CLAUDE_PLUGIN_ROOT}/bin/cogni-code-mcp",
      "cwd": "./",
      "env_vars": ["AMATSUKA_JS_RUNTIME"]
    }
  }
}
```

例は cogni-code の値である。jevriel では名前を変え、`env_vars` に今の `TYPESAFE_API_KEY` と `JEVRIEL_LOG_LEVEL` も残す。

- Unix では、command の拡張子なしのファイルを shebang の sh が動かす。
- Windows では、拡張子なしのパスに `.exe` を補って `bin/<plugin>-mcp.exe` を起動する。Claude Code の MCP の起動は cross-spawn を通すと推定する。cross-spawn と libuv は PATHEXT の `.exe` を補い、`.exe` は cmd.exe を通さずに直接起動する。Grok Build と Codex の Rust の `std::process::Command` も、区切りを含み拡張子の無いパスに `.exe` を補う(std 1.97.0 の `resolve_exe`)。
- `.cmd` のランチャーは採らない。cross-spawn は `.cmd` を cmd.exe に渡し、パスに空白・`;`・`,`・`=` があると起動せず、UNC のプロジェクトではサーバーのカレントディレクトリが `C:\Windows` に変わった。

Codex CLI は `.mcp.json` の `${…}` を展開しない。Codex 向けには、`.codex-plugin/plugin.json` の `mcpServers` から別のファイルを指し、次のように書く。

```json
{ "command": "./bin/cogni-code-mcp", "cwd": "./", "env_vars": ["AMATSUKA_JS_RUNTIME", "CODEX_HOME"] }
```

`.codex-plugin/plugin.json` には `"mcpServers": "./.codex-plugin/mcp.json"` を書き、上の宣言をそのファイルに置く。Codex は `CODEX_HOME` を MCP サーバーに渡さないので、`env_vars` に加える。Codex は `.codex-plugin/plugin.json` を `.claude-plugin/plugin.json` より先に読むので、jevriel では `skills/` が読まれ続けることを `codex plugin list` で確かめる。

Codex は `cwd: "./"` をプラグインのルートに解決する。同じ相対パスの形を `.mcp.json` に書くと、Claude Code はプロジェクトのディレクトリから解決し、プロジェクトに置いた同じ名前のファイルを承認なしで実行した。そのため、Codex 向けの宣言を分ける。

確かめた結果は次のとおりである。

| 条件 | 結果 |
| --- | --- |
| Linux の Claude Code 2.1.349 で、未設定・`bun`・`deno`・不正な値 | 前の3つは接続して9ツールを返し、不正な値は失敗した |
| Windows の node.exe と cross-spawn 7.0.6 で、空白・日本語・`; , = & % ^ ! ( ) '` を含む14通りのプラグインのルート | どれも cmd.exe を通さずに `.exe` が起動し、initialize と tools/list が通った。本物の cogni-code も9ツールを返した |
| 同じ起動で、UNC のプロジェクトをカレントディレクトリにする | サーバーのカレントディレクトリはプロジェクトのままだった |
| プロジェクトに偽の `node.exe`・`bun.exe`・`node.cmd` を置き、PATH に `.`・空・相対の要素を入れる | どれも実行されなかった |
| 終了コード0・3・255、9MB の日本語の往復 | そのまま返り、sha256 が一致した |
| ランチャーを止める | 標準入力を開いたままでも、サーバーと孫のプロセスが消えた |

`.exe` の制限は次のとおりで、各 README の動作環境に書く。

- PATHEXT に空の要素があると、cross-spawn は拡張子なしの sh のランチャーを選び、Git Bash が無ければ起動しない。
- PATH の node.exe が Volta などの `.cmd` を経由するシムだと、シムの中で cmd.exe を通る。今の `node -e` の宣言でも同じである。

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

「node を必須にしない」は、プラグイン自身のコードの起動についての決まりである。cogni-code が起動する言語サーバーは利用者が入れた別のソフトウェアで、node で動くもの(typescript-language-server など)はもともと node を必要とする。そのうえで、cogni-code には、bun と deno の下で言語サーバーを起動できない場合が2つある。どちらも変えずに、#505 で README に制限として書く。

- `src/language-server.ts` の `execDir`(`path.dirname(process.execPath)`)は、起動し直しではない。PATH に絶対パスの要素が無いとき、`#!/usr/bin/env node` の言語サーバーを探すために代わりに使うディレクトリである。bun と deno の下ではそのディレクトリに node が無いので、この場合の言語サーバーは起動に失敗する。
- Windows で `.cmd` から起動する言語サーバーは、実行環境によらず `node.exe` を探す(`src/windows-command.ts`)。node の無い環境では起動できない。

## 7. hook や CLI が出す案内文の起動コマンドも、ランチャーの名前で書く

案内文は実行環境とシェルを判定せず、4の本文と同じ形を出す。

```text
metatron-run metatron.mjs get architecture
```

- AI は案内文のコマンドをそのまま実行する。スキル本文と `allowed-tools` と同じ文字列にすれば、Bash ツールと PowerShell ツールのどちらでも確認なしで動く。
- 対象は metatron の `src/cli/paths.ts`・`src/guard-docs.ts`・`src/inject-context.ts`、raphael の `src/check-distill-needed.ts` の案内文と、basic-design・chat-history・metatron の使い方の文字列である。

metatron は、CLI の起動を外に出す契約を持つ。`get config` は `cli.path` に `metatron.mjs` の絶対パスを返し、注入文は「M = <パス>」と「node M get architecture」を出す。スキルと references(`references/cli-usage.md`・`references/check-format.md` など)は、このパスから `node <パス> <サブコマンド>` を組み立てさせている。

- `cli.path` は `metatron.mjs` の絶対パスのまま残す。Codex と Grok Build で、4の「見つからないとき」の呼び方に使う。
- 起動コマンドの前置き(`metatron-run metatron.mjs`)を返す項目を、`get config` に加える。
- 注入文とスキル・references は、その前置きを使う形に直す。
- `check-format.md` は書式の契約に当たるので、`plugins/metatron/docs/format-change-checklist.md` の項目をすべて追随させる。

案内文だけを実行環境に合わせる形は採らない。スキル本文と `allowed-tools` は静的な文字列なので、案内文と食い違う。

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
| `banner`(`createRequire`・`__filename`・`__dirname`) | 書かない。prompt-smith のライセンスの表示の banner は、`banner` でそのまま移す |
| `keepNames: true` | 書かない。Bun 1.4.5 には効く指定が無い |

- エントリーごとに呼ぶのは、名前をソースのファイル名と変えるためである。3つのエントリーを1回の呼び出しに渡すと、使われない関数が出力に残った。
- Bun は `createRequire` を自動で入れる。今の banner を移すと、CJS の依存の `__filename` を Bun が宣言する箇所と重なり、node で SyntaxError になった。
- Bun は、CJS の依存が参照する `__filename`・`__dirname` を、ビルドした機械の絶対パスの文字列に置き換える。pnpm は依存の実体をリポジトリのルートの `node_modules/.pnpm` に置くので、埋め込まれるのはそのパスである。build.ts はビルドの後に出力を読み、リポジトリのルートの絶対パス(`path.resolve(import.meta.dir, "../..")`)を含んでいたら失敗にする。
- 2026-12-16 の時点では、確かめた15プラグインの全エントリーを Bun.build で作った出力に、ホームディレクトリのパスは無かった。
- 今 `keepNames: true` を指定しているのは、cogni-code・jevriel・better-agentics の3つである。better-agentics の SDK は `new.target.name` を読む。この3つの Story は、クラスの名前を実行時に読むコードがあるかを調べ、あれば、ビルドした出力のクラス名をテストで確かめる。Bun.build では、名前の衝突する2つ目のクラスは `Foo2` のように改名された。
- テストの補助関数(`src/testing/run-ts.ts`)が esbuild の `buildSync` でスクリプトを作る形は、esbuild のまま残す。vitest は node で動き、テストの中から Bun.build を呼べないためである。esbuild と tsx はルートの devDependencies に残す。テストで作る出力と本番の出力は、ビルドに使うツールが違うことを許す。

cogni-code の出力で実行時に名前を読むのは zod の `constructor.name` だけで、バンドルしたクラスの名前は読まず、改名されたクラスも無かったので、テストは加えなかった。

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
- `src/` の型検査に Bun の型を入れない。ルートの `tsconfig.json` は `types: ["node"]` を明示しているので、`@types/bun` を入れても `src/` からは `Bun` のグローバルが見えない。

ビルドする人には Bun が必須になる。`mise.toml` に Bun と Deno を追加し、開発者の手元で3つの実行環境を試せるようにした。CI のワークフロー(`.github/workflows/cogni-code.yml`)はビルドを実行しないので、ビルドのためには Bun を入れなくてよい。

Bun.build は構文を古い形へ変えないので、出力が動く Node.js の下限は、依存とソースが使う構文で決まる。下限は今の ARCHITECTURE と同じ Node.js 22 とし、#504 で Node.js 22 で動かして確かめる。

## 実装の Story で合わせて直すこと

リポジトリのルートの変更は、すべて #504 が持つ。#505 と後続の Story は、#504 がマージされてから着手する。並列の worktree でルートのファイルを変えると衝突するためである。#504 が持つルートの変更は次のとおりである。

- `.gitattributes` の作成
- `mise.toml` に zig を加える(`.exe` を作り直すテストに必要になる)
- `tsconfig.json`・`tsconfig.build.json`・`package.json` の `typecheck` と `@types/bun`・lockfile の変更
- `launchers.test.ts` と、hook の1行を作る関数。テストが調べるのは `bin/<plugin>-run` を持つプラグインだけにし、まだ移していないプラグインでは落ちないようにする
- `.claude/settings.json` の許可に、全プラグインのランチャーの名前の形(`Bash(<plugin>-run *)` など)をまとめて加える
- hook の1行と `.ps1` を windows-latest の PowerShell 5.1 と 7 で流すワークフロー
- ARCHITECTURE の更新(`bin/` を配布物の層とドメインマップの bundle に加える、`.codex-plugin/` を配布宣言の層と manifest に加え、バージョンをそろえる対象に含める、ランチャーの手編集の例外、`.exe` を git に入れる例外、「esbuild の target は node22」を9の取り決めに直す)。metatron:updating-architecture を通す

各 Story で直すことは次のとおりである。

- 標準入力を読む hook が `process.stdin.destroy()` で待ちを打ち切る箇所は、直後に `process.exit(0)` を呼ぶ。Deno では、destroy の後も標準入力の EOF まで終了しなかった。該当は agent-policy の `src/hooks/delegation-gate.ts` と metatron の `src/lib/hook-input.ts` である。
- 各プラグインの `.claude-plugin/plugin.json`・`package.json`・`.grok-plugin/plugin.json` のバージョンのパッチを上げる。
- hooks.json を変えたら、新しいセッションで発火することを確かめる。
- README の動作環境に、次の3つを書く。
  - 選んだ実行環境は、Claude Code を起動するプロセスの PATH に入れる。mise で入れたときは、mise を有効にしたシェルから Claude Code を起動する。
  - Windows では、実行環境を `.exe` で入れる(公式のインストーラーか、mise の既定の `exe` のシム)。npm で入れた `.cmd` のシムは使えない。
  - サンドボックスの中の PowerShell ツールには `bin/` が PATH に載らず、ランチャーの名前が見つからない。

各プラグインの Story は、次のことを確かめて終える。

- node・bun・deno のそれぞれで、そのプラグインの hook・スキルのスクリプト・MCP サーバーが動く。
- hook は、sh と PowerShell(Linux の pwsh)の両方で動く。
- テストが vitest と `bun test --isolate` の両方で通る。
- `launchers.test.ts` が通る。

## Issue #485 から変えた点

- 「実装が自分を子プロセスとして起動し直すときの書き方(`process.execPath` の置き換え)」は、置き換えないことにした。3つの実行環境で今の書き方が動くためである。
- 置き換える `vi.*` は、リポジトリが今使っている6つとした。#485 の6つから、使用箇所の無くなった `vi.resetModules` を外し、`vi.stubEnv` を加えた。使用箇所の無い `vi.resetModules`・`vi.doMock`・`vi.doUnmock` の置き換えも書いた。
- vi.* のほかに bun test で失敗するテストの扱いを加えた。
- Git Bash の無い Windows でも切り替えられるよう、PowerShell のランチャーと Windows のネイティブのランチャーを加えた。
- スキル本文の起動コマンドは、パスを書かずにランチャーの名前で書く形にした。

## 却下した案

| 案 | 採らない理由 |
| --- | --- |
| Windows の利用者に Git Bash を必須にし、すべてを sh のランチャーにする | Git Bash の無い Windows で、hook の失敗がツールの呼び出しを止め、MCP サーバーも起動しない |
| PowerShell では node を直接起動する(切り替えない) | Git Bash の無い Windows で切り替えられない |
| hook の PowerShell の側で `.ps1` を呼ぶ | 読めないときに終了コード0で素通りし、実行ポリシーで読めない環境がある |
| hook の PowerShell の側で `.cmd` を呼ぶ | UNC のプロジェクトでカレントディレクトリが `C:\Windows` に変わり、ルートの `%` で動かない |
| Codex 向けに hook の `commandWindows` を付ける | Codex は Windows の hook を PowerShell で起動し、`commandWindows` の `.cmd` の形は PowerShell で構文エラーになった |
| スキル本文に Bash 用と PowerShell 用の2行を並べる | 128行が倍になり、ツールを選ばせる文が各スキルに必要になる。名前で呼ぶ形で足りる |
| スキル本文でランチャーをパスで呼ぶ | PowerShell の規則は引用符の無いパスにしか当たらず、空白を含むパスで別のプログラムが承認なしに動いた |
| `bin/` に `.cmd` のランチャーを置く | PowerShell は `.ps1` を先に選ぶので保険にならず、`.cmd` を直接呼ばれると cmd.exe の解釈で任意のコマンドが動く |
| `.ps1` で、5.1 のために引数を引用し直す | `"` と空白の両方を含む引数を割り、`0` を空文字列にした |
| MCP サーバーの Windows のランチャーを `.cmd` にする | 空白・`;`・`,`・`=` を含むパスで起動せず、UNC のプロジェクトでカレントディレクトリが変わる。Windows の Grok Build は `.cmd` に届かない |
| MCP サーバーを今の `node -e` の宣言から子プロセスで起動し直す | MCP サーバーに node が必須になる |
| `.mcp.json` の command を `sh` にする | Git Bash の無い Windows で起動しない |
| `.mcp.json` に相対パスの command を書き、Codex と同じ宣言にする | Claude Code はプロジェクトから解決し、プロジェクトのファイルを承認なしで実行した |
| `.mcp.json` の command に `${AMATSUKA_JS_RUNTIME:-node}` と書く | Codex は展開せず、Deno の `-A` と Bun の引数も書けない |
| hook の command に `${AMATSUKA_JS_RUNTIME:-node} "…/x.mjs"` と書く | Deno は `deno run -A` の形になり、1行で書けない。スキル本文では Claude Code が拒否する |
| ランチャーを `.mjs` で書く | 起動に node が要り、bun や deno だけの環境で動かせない |
| `allowed-tools` を `Bash(* "…/x.mjs" *)` にする | 先頭の `*` はどのプログラムにも一致し、Claude Code が起動時に警告する |
| Deno に個別の許可(`--allow-read` など)を渡す | cogni-code は `/proc` の読み取りに `-A` が必要である。許可が足りないと誤った結果を黙って返す |
| 実行環境を判定して子の起動コマンドを組み立てる関数を各プラグインに置く | 今の書き方が3つの実行環境で動き、置き換えても変わる箇所が無い |
| bun test が `vi.*` に対応するのを待つ | mise で入れられる最新は 1.4.5 で、時期が分からない |
| Bun.build に今の banner を移す | `__filename` の宣言が重なり、node で SyntaxError になった |
| Bun.build の1回の呼び出しに全エントリーを渡す | 名前をファイル名と変えられず、使われない関数が出力に残った |

## 確かめていないこと

#504 で、macOS の `/bin/sh`(CI の macos-latest)・`tsconfig.build.json` の型検査・Node.js 22 での agent-policy の出力を確かめ、表から外した。

#505 では、次のことを確かめて表から外した。

- Git Bash を PATH から外した Windows で、Bun の spawn が拡張子なしのパスから `.exe` を起動すること(CI の windows-latest)
- 本物の bun.exe・deno.exe が、ランチャーの付ける引数で MCP サーバーを起動すること(同上)
- 3つの OS と WSL2 で `.exe` を作り直し、同じ sha256 になること
- Bun の下でも、cogni-code が git を子に渡した PATH だけから探すこと

Windows の結果は、WSL2 から Windows の実行ファイルを呼び、ファイルを `\\wsl.localhost` に置いて取った。Windows の Claude Code・Codex・Grok Build の本体では、まだ動かしていない。

| 内容 | 確かめる Subtask |
| --- | --- |
| Git Bash の無い Windows の Claude Code の本体で、hook の1行・スキルの `.ps1`・MCP サーバーの `.exe` が動くか。MCP サーバーは、node.exe の親が `.exe` で、間に cmd.exe と sh.exe が無いことも見る【要確認】 | Windows の実機を用意できたとき(未定) |
| ローカルの NTFS(`C:\Users\<名 姓>\.claude\plugins\cache\…`)での起動【要確認】 | 同上 |
| Claude Code・Codex・Grok Build が Windows で MCP サーバーを起動するときの作成フラグ。`STARTF_USESTDHANDLES` の直しで `DETACHED_PROCESS` でも動くことは確かめた【要確認】 | 同上 |
| Codex が Windows で hook をどのシェルで起動するか。PowerShell なら1行が動き、cmd.exe なら壊れる【要確認】 | metatron・native-japanese・guidepost・webcraft・pitcrew の Story |
| Codex と Grok Build の Windows で、MCP サーバーの `.exe` が起動するか。Codex は相対の command を `cwd`(プラグインのルート)から解決することを、ソースで確かめた【要確認】 | Windows の実機を用意できたとき(未定) |
| Codex CLI の中で、MCP サーバーの handshake と `tools/list` が返るか。Linux ではランチャーをプラグインのルートで起動することまで確かめた【要確認】 | Codex の認証を用意できたとき(未定) |
| Grok Build の hook が、実機でランチャーから発火するか【要確認】 | metatron・native-japanese・webcraft の Story |
| Antigravity での hook と MCP サーバーの起動【要確認】 | Antigravity で配布するプラグインの Story |
| arm64 の Windows で、x64 の `.exe` が動くか。署名の無い `.exe` が SmartScreen や EDR に止められないか【要確認】 | Windows の実機を用意できたとき(未定) |
| native-japanese の子の `cwd` をプラグインのルートにしても、`fetch-morph.mjs` が動くか【要確認】 | native-japanese の Story |
| Bun の起動が node と deno より約170ms 遅い原因。WSL2 の測定である【要確認】 | 未定 |
| jevriel のブラウザのツールが、node の無い環境で動くか。npm と npx を名前で起動している【要確認】 | jevriel の Story |
