# cogni-code

言語サーバー(LSP)に問い合わせて、コードの診断とシンボルの情報を返す MCP プラグインです。プラグイン1つで、PATH にある言語サーバーをすべて使えます。バックグラウンドのサブエージェントからも、セッションの途中で作った worktree のファイルにも使えます。

## 1. 概要

cogni-code は、読み取り専用の9つのツールを提供します。どのツールもファイルを書き換えません。

- `diagnostics` は、編集した後のファイルに型エラーや構文エラーが残っていないかを返します。
- `inspect` は、シンボルの型・定義・参照・実装を1回の呼び出しで返します。
- 言語サーバーは同梱しません。利用者が導入して PATH に置いたものを、cogni-code が起動します。

スキルとフックは持ちません。ツールの使いどころは、MCP サーバーの `instructions` が AI に伝えます。

## 2. 要件

- Node.js 22以上・Bun・Deno 2.9以上のどれか。環境変数 `AMATSUKA_JS_RUNTIME` に `node`・`bun`・`deno` のどれかを書いて選びます。未設定なら Node.js を使い、それ以外の値では MCP サーバーを起動しません。選んだ実行環境は、エージェントを起動するプロセスの PATH に入れてください。Windows では `.exe` で入れてください(公式のインストーラーか、mise の既定の形)。npm で入れた `.cmd` のシムは使えません。mise で入れたときは、mise を有効にしたシェルから Claude Code を起動してください。
- git。ワークスペースの判定と、変更されたファイルの検出に使います。git の管理下に無いファイルは扱えません。
- 使う言語の言語サーバー(「5. 対応する言語サーバー」を参照)

## 3. セットアップ

Marketplace を追加した後、Claude Code でプラグインをインストールします。

```text
/plugin cogni-code --scope project
```

### ツールの許可

ツール名は `mcp__plugin_cogni-code_cogni-code__<ツール>` です。確認なしで呼べるようにするには、`settings.json` の `permissions.allow` に次の規則を書きます。

```json
{
  "permissions": {
    "allow": ["mcp__plugin_cogni-code_cogni-code__*"]
  }
}
```

バックグラウンドのサブエージェントに使わせるときは、この規則を書いておきます。受け入れ試験では、同じ規則を、起動の引数(`--allowedTools`)で与えました。`settings.json` に書いた形では、確かめていません。

### Agent 定義の `tools`

`tools` を絞っている Agent 定義では、次のどれかを `tools` に加えます。3つの書き方とも、サブエージェントから `symbols` を呼べることを確かめています。どれも書かなかったサブエージェントは、呼べませんでした。確かめたのは、起動の引数(`--agents`)で渡した定義です。

| 書き方 | 対象 |
| --- | --- |
| `mcp__plugin_cogni-code_cogni-code` | 9つのツールすべて |
| `mcp__plugin_cogni-code_cogni-code__*` | 9つのツールすべて |
| `mcp__plugin_cogni-code_cogni-code__diagnostics` | 名前を書いたツールだけ |

### Claude Code 以外のハーネス

Codex CLI・Grok Build・Antigravity からも、同じ9つのツールを使えます。Antigravity での起動は、0.2.1-dev ではまだ確かめていません。各ハーネスのプラグインの導入手順で、このプラグインをインストールします。

調べてよいディレクトリと、「7. プロジェクトの設定の承認」の記録の置き場は、ハーネスごとに次のように決まります。

| ハーネス | 調べてよいディレクトリ | 承認の記録 |
| --- | --- | --- |
| Claude Code | セッションのプロジェクト | `${CLAUDE_PLUGIN_DATA}/approvals.json` |
| Antigravity | セッションのプロジェクト | `${PLUGIN_DATA}/approvals.json` |
| Codex CLI | サンドボックスの作業ディレクトリ | `~/.codex/cogni-code-approvals.json` |
| Grok Build | Grok Build を起動したディレクトリ | `~/.grok/cogni-code-approvals.json` |

- Codex CLI は、`.codex-plugin/` の宣言から MCP サーバーを起動します。`CODEX_HOME` を変えていれば、承認の記録はその下に置きます。
- Codex CLI と Grok Build では、ホームディレクトリとその上のディレクトリでセッションを起動すると、全ツールがエラーになります。
- Antigravity のヘッドレス実行(`agy -p`)は、MCP のツールの呼び出しを許可の設定なしでは通しません。
- どのハーネスでも、ヘッドレス実行では承認のダイアログに答えられないので、承認の必要な定義は飛ばされます。

## 4. ツール

| ツール | 返すもの |
| --- | --- |
| `diagnostics` | ファイルの診断(型エラー、構文エラー、未使用の指摘など)。1回に20件までのファイルを渡せます |
| `inspect` | シンボルの型とドキュメント、定義の位置と本文、参照の件数と先頭の20件、実装の位置 |
| `hover` | シンボルの型とドキュメント |
| `definition` | シンボルの定義の位置 |
| `implementation` | インターフェースや抽象メソッドの実装の位置 |
| `references` | シンボルを参照している位置の一覧(宣言を含む) |
| `symbols` | ファイルの中のシンボルの階層 |
| `workspace_symbols` | 名前に一致するシンボルの一覧 |
| `call_hierarchy` | 関数の呼び出し元と呼び出し先 |

シンボルを調べるときは、`inspect` を最初に使います。`hover`・`definition`・`implementation`・`references` は、`inspect` の結果の一部だけが必要なときに使います。

### 位置の指定

位置は、`file`(絶対パス)・`line`(1始まりの行番号)・`symbol`(その行にある識別子)で指定します。列は指定しません。

- 同じ行に同じ識別子が複数あるときは、`occurrence` に左から何番目かを1始まりで指定します。
- 識別子に数える文字は、Letter・Number・結合文字・`_` です。`$` は JavaScript・TypeScript の系統の言語と Java でだけ数えます。シェルと PHP の `$name` は、`name` で指定します。CSS・SCSS・LESS・HTML では `-` も数えます。
- `symbol` と `query` は200文字までです。

### 結果の形

- 結果の先頭に、答えた言語サーバーの名前と、定義の出どころ(内蔵の対応表か、どの設定ファイルか)が出ます。`diagnostics` では、診断の取り方も出ます。
- 言語サーバーが返した文字列と、ファイルの内容を載せる行は、字下げの後が `| ` で始まります。
- Windows のパスは `C:\src\a.ts:3:5` の形で出ます。

### 打ち切りの上限

上限を超えた結果は打ち切り、総数を結果に書きます。

| 対象 | 上限 |
| --- | --- |
| `diagnostics` | 1回に20ファイル、1ファイルに100件 |
| `references` | 200件 |
| `workspace_symbols` | 100件 |
| `symbols` | 500件 |
| `definition`・`implementation` | 50件 |
| `inspect` | 参照は20件、定義の本文は40行 |
| `call_hierarchy` | 呼び出し元と呼び出し先がそれぞれ100件、1件につき呼び出しの位置は5件 |
| hover の本文 | 100行、1行500文字、合計8000文字 |
| 結果の合計 | 6万文字 |

型定義と標準ライブラリを指す位置があるので、言語サーバーが返した位置のファイルは、ワークスペースの外でも、行の内容を読んで結果に載せます。読むのは通常のファイルだけで、1件2MiB、1回の呼び出しで100件、合計8MiB までです。`/proc`・`/sys`・`/dev` の下は読みません。ワークスペース・許可ディレクトリ・`node_modules` の外は、言語サーバーの言語の拡張子(`.ts`・`.py` など)のファイルと、C・C++・Swift の言語サーバーではヘッダーの拡張子(`.h`・`.tcc` など)のファイルだけを読み、シンボリックリンクを通る位置は読みません。拡張子は大文字と小文字を区別しません。読まない位置は、パスと位置だけを返します。拡張子の無い C++ の標準ヘッダー(`vector` など)も、外にあれば読みません。ホームディレクトリやルートを許可ディレクトリにしていても、その全体を許可ディレクトリとしては扱わず、外として扱います。

## 5. 対応する言語サーバー

次の18件を、設定なしで使えます(内蔵の対応表)。同じ拡張子に複数の候補があるときは、表の上から順に試し、起動できたものが答えます。

状態の意味は次のとおりです。

| 状態 | 意味 |
| --- | --- |
| 確認済み | ヘッドレスの Claude Code(`claude -p`)のセッションで、受け入れ試験に通った。診断は、言語サーバーに要求して取る |
| 通知待ちで動作 | 受け入れ試験に通った。診断は、言語サーバーの通知を待って取るので、内容が古いか欠けているかもしれない。結果にその旨が出る |
| 未確認 | 受け入れ試験をしていない |

受け入れ試験では、バックグラウンドのサブエージェントが worktree のファイルの診断を取ること、編集の直後に診断が変わること、開いていないファイルの変更が反映されること、9つのツールが結果か「対応していない」旨を返すことを確かめています。場所は Linux(WSL2)で、Claude Code は2.1.337です。対話の画面では、確かめていません。

| サーバー名 | コマンド | 拡張子 | 状態 | 導入の例 |
| --- | --- | --- | --- | --- |
| `tsc` | `tsc --lsp --stdio` | `.ts` `.mts` `.cts` `.tsx` `.js` `.mjs` `.cjs` `.jsx` | 確認済み(TypeScript 7.0.2) | `npm install -D typescript@7` |
| `typescript` | `typescript-language-server --stdio` | `tsc` と同じ | 確認済み(6.1.0、TypeScript 6.0.3) | `npm install -g typescript-language-server` |
| `vtsls` | `vtsls --stdio` | `tsc` と同じ | 確認済み(0.3.0、同梱の TypeScript 5.9.3) | `npm install -g @vtsls/language-server` |
| `clangd` | `clangd --background-index` | `.c` `.h` `.cpp` `.cc` `.cxx` `.hpp` `.hxx` `.C` `.H` | 未確認 | OS のパッケージ |
| `csharp-ls` | `csharp-ls` | `.cs` | 未確認 | `dotnet tool install --global csharp-ls` |
| `gopls` | `gopls` | `.go` | 未確認 | `go install golang.org/x/tools/gopls@latest` |
| `jdtls` | `jdtls` | `.java` | 未確認 | 配布元の手順 |
| `kotlin-lsp` | `kotlin-lsp --stdio` | `.kt` `.kts` | 未確認 | 配布元の手順 |
| `lua` | `lua-language-server` | `.lua` | 未確認 | 配布元の手順 |
| `intelephense` | `intelephense --stdio` | `.php` | 未確認 | `npm install -g intelephense` |
| `pyright` | `pyright-langserver --stdio` | `.py` `.pyi` | 確認済み(1.1.411) | `npm install -g pyright` |
| `ruby-lsp` | `ruby-lsp` | `.rb` `.rake` `.gemspec` `.ru` `.erb` | 未確認 | `gem install ruby-lsp` |
| `rust-analyzer` | `rust-analyzer` | `.rs` | 未確認 | `rustup component add rust-analyzer` |
| `sourcekit-lsp` | `sourcekit-lsp` | `.swift` | 未確認 | Swift のツールチェーンに同梱 |
| `html` | `vscode-html-language-server --stdio` | `.html` `.htm` | 未確認 | `npm install -g vscode-langservers-extracted` |
| `css` | `vscode-css-language-server --stdio` | `.css` `.scss` `.less` | 未確認 | 同上 |
| `json` | `vscode-json-language-server --stdio` | `.json` `.jsonc` | 未確認 | 同上 |
| `bash` | `bash-language-server start` | `.sh` `.bash` | 通知待ちで動作(5.6.0) | `npm install -g bash-language-server` |

未確認の言語サーバーのうち、一部のツールだけを呼んで確かめたものがあります。

- `html`・`css`・`json`(`vscode-langservers-extracted` 4.10.0)は、`diagnostics` が要求で診断を取れることと、`symbols` が結果を返すことを確かめました。`html` と `css` は `hover` も、`css` は `definition` と `references` も確かめました。
- `clangd`・`gopls`・`rust-analyzer` は、`symbols`・`hover`・`diagnostics` だけを呼びました。
- 未確認の言語サーバーの導入の例は、こちらでは実行していません。

言語サーバーごとの違いは次のとおりです。

- TypeScript は、プロジェクトの TypeScript のバージョンで答える言語サーバーが変わります。TypeScript 7は言語サーバーを同梱し、`tsc` が答えます。6以前の `tsc` は `--lsp` を持たないので、`typescript-language-server`、`vtsls` の順に進みます。`vtsls` は TypeScript を同梱し、プロジェクトに TypeScript が無くても動きます。既定では、プロジェクトの TypeScript でなく、同梱の TypeScript で検査します。
- `pyright` は、実装の検索に対応しません。定義の範囲を返さないので、`inspect` の定義の本文は、定義の行から40行になり、定義の後ろの行も含みます。結果にその旨が出ます。
- `bash-language-server` は、`implementation` と `call_hierarchy` に対応しません。診断には `shellcheck` が必要です。`shellcheck` が PATH に無いと、誤りのあるスクリプトにも診断が出ません。受け入れ試験は、`shellcheck` 0.12.0で行いました。
- `vscode-html-language-server` は、閉じていないタグを指摘しません。指摘するのは、`<style>` の中の CSS などです。
- Markdown は、内蔵の対応表に入れていません。`vscode-markdown-language-server` は VS Code 専用の要求をクライアントへ送るので、VS Code の外では、シンボルも診断も取れません。Markdown の言語サーバーを使うときは、設定ファイルで加えます。

## 6. 設定ファイル

内蔵の対応表に無い言語サーバーを加えるときと、コマンドや引数を変えるときに書きます。どれも無くて構いません。

| 設定ファイル | 場所 | 適用される範囲 | 起動の前の承認 |
| --- | --- | --- | --- |
| プロジェクトの個人用の設定 | ワークスペースルートの `.claude/cogni-code.local.json` | そのワークスペースの、その利用者だけ | 必要 |
| プロジェクトの設定 | ワークスペースルートの `.claude/cogni-code.json` | そのワークスペース。コミットして共有できます | 必要 |
| ユーザーの設定 | `~/.claude/cogni-code.json`(`CLAUDE_CONFIG_DIR` があれば、そのディレクトリ) | そのユーザーが開くすべてのワークスペース | 不要 |

- 優先の順は、表の上から、プロジェクトの個人用の設定、プロジェクトの設定、ユーザーの設定、内蔵の対応表です。同じ拡張子の候補を、この順に試します。
- 同じ名前のサーバー定義があっても置き換えず、優先の低い方を予備の候補として残します。
- `.claude/cogni-code.local.json` は、`.gitignore` に加えてください。cogni-code は `.gitignore` を書き換えません。
- 作ったばかりの worktree に個人用の設定が無いときは、同じリポジトリのメインの worktree のものを読みます。
- 設定ファイルは呼び出しのたびに読みます。稼働中の言語サーバーは、起動したときの定義のまま使い続けます。

書式は、Claude Code の LSP プラグインの `lspServers` と同じです。

```json
{
  "lspServers": {
    "marksman": {
      "command": "marksman",
      "args": ["server"],
      "extensionToLanguage": { ".md": "markdown" }
    }
  }
}
```

| キー | 必須 | 内容 |
| --- | --- | --- |
| `command` | 必須 | 起動するコマンド |
| `args` | 任意 | 引数の配列 |
| `extensionToLanguage` | 必須 | 拡張子から LSP の言語 ID への対応。拡張子は大文字と小文字を区別します |
| `env` | 任意 | 追加する環境変数 |
| `initializationOptions` | 任意 | `initialize` で送る値 |
| `settings` | 任意 | 言語サーバーからの設定の問い合わせ(`workspace/configuration`)への応答 |
| `startupTimeout` | 任意 | 起動の上限(ミリ秒)。既定は60000 |

- 表に無いキーは読み飛ばします。
- 読めないユーザーの設定は、直すまで全ツールがエラーになります。読めないプロジェクトの設定は読み飛ばし、結果にその旨が出ます。
- `vscode-css-language-server` を自分の定義で使うときは、`settings` に、扱う言語 ID ごとの値を書きます。`.css`・`.scss`・`.less` を扱うなら、`{ "css": {}, "scss": {}, "less": {} }` です。値は、空でもオブジェクトなら足ります。書かなかった言語のファイルは、誤りがあっても「指摘なし」になります。
- `vscode-html-language-server` を自分の定義で使うときは、`settings` に `{ "css": {} }` を書きます。無いと、`<style>` のある HTML で、`<style>` と `<script>` の診断が出ません。
- 内蔵の `css` と `html` は、同じ形の `settings` を持っています。同じ名前の定義を設定ファイルに書くと、その定義が先に試されるので、`settings` も書いてください。
- 上の `marksman` は書式の例です。こちらでは動作を確かめていません。

### コマンドの探し方

- 名前だけのコマンド(`gopls`)は、PATH から探します。セッションのリポジトリとその worktree では、ワークスペースの `node_modules/.bin` を先に探します。
- PATH は、Claude Code を起動した環境のものです。mise などで PATH が場所ごとに変わる環境では、起動した場所で、使われる言語サーバーが変わります。
- PATH の要素のうち、絶対パスでないもの(空の要素、`.`、`bin` など)は、言語サーバーにも `git` にも使いません。カレントディレクトリが、問い合わせるファイルのあるディレクトリか、ワークスペースルートになるためです。Linux の `/proc/self/cwd` を通る要素と、`/proc` か `/dev` の下で `..` を含む要素(`/dev/fd/../cwd` など)も、同じです。Linux と macOS で、PATH に絶対パスの要素が1つも無いと、`git` を起動できず、どのツールも使えません。
- プロジェクトの2つの設定と `node_modules/.bin` の優先が適用されるのは、セッションのリポジトリとその worktree だけです。許可ディレクトリの下に clone しただけの別のリポジトリと、サブモジュールは、ユーザーの設定と内蔵の対応表だけで動きます。この場合も、起動した言語サーバーは、そのリポジトリのコードを実行することがあります(「8. 制限と注意」を参照)。
- ユーザーの設定の `command` に相対パス(`.venv/bin/pyright-langserver`)を書いた言語サーバーも、セッションのリポジトリとその worktree でだけ起動します。ほかのワークスペースでも使うには、名前か絶対パスで書きます。候補が1つも残らないときは、失敗の種類 `untrusted-path` と理由が結果に出ます。

## 7. プロジェクトの設定の承認

プロジェクトの2つの設定のサーバー定義は、起動する直前に、ターミナルのダイアログで利用者に尋ねます。AI はこのダイアログに答えられません。バックグラウンドのサブエージェントの呼び出しでも、ダイアログはメインの画面に出ます。

- 承認は、サーバー定義の内容ごとに記録します。定義のどの値が変わっても、もう一度尋ねます。
- 承認は、同じリポジトリの worktree で共有します。
- 断ると、MCP サーバーを再起動するまで尋ね直しません。Esc で閉じると、次の呼び出しでもう一度尋ねます。
- 承認されなかった定義は飛ばし、ユーザーの設定か内蔵の対応表の候補が残っていれば、それで結果を返します。
- 2分あまり答えが無いと、その候補を飛ばして結果を返します。1度でもこの上限を過ぎると、MCP サーバーを再起動するまで、承認の必要な定義をどれも尋ねません。そのとき出ているほかのダイアログも打ち切り、画面に残ったダイアログで承認しても届きません。承認するには、MCP サーバーを再起動します。
- 記録は `${CLAUDE_PLUGIN_DATA}/approvals.json` にあります。Claude Code 以外での置き場は「Claude Code 以外のハーネス」を参照してください。記録から承認を消しても、稼働中の言語サーバーは、アイドルで止まるか MCP サーバーを再起動するまで動き続けます。

### ダイアログに見えるもの

ダイアログは、文面の先頭の3行ほどだけを表示し、各行を端末の幅で切ります。

| 行 | 内容 |
| --- | --- |
| 1行目 | 確かめる設定ファイルの名前と、サーバー名 |
| 2行目 | 引数の件数、コマンドの探し方(名前・絶対パス・相対パス。Windows では「場所の決まらないパス」もあります)、コマンド、引数。パスが `.`・`..`・`//` を含むときは、その旨も出ます |
| 3行目 | `env` の件数、`settings` と `initializationOptions` の有無、`env` のキー名 |

- 保証できるのは、設定ファイルの名前・件数・有無・探し方までです。コマンド・引数・`env` のキー名は、端末の幅で切れます。`env` の値と `settings` の中身は出ません。値の全体は、設定ファイルを開いて確かめてください。
- 日本語のサーバー名と引数は、`\uXXXX` の並びで出ます。
- 「相対パス」のコマンドは、ワークスペースの中のファイルを起動します。「絶対パス」でも、シンボリックリンクなどを通って、ワークスペースの中のファイルを指す場合があります。

### 承認が防がないこと

- 承認した後に、コマンドが指すファイルの中身が書き換えられること。worktree は承認を共有するので、別の worktree では、同じ相対パスが違う中身を指すことがあります。
- AI が Bash でコマンドを直接実行することと、AI がファイルの書き込みで記録を作ること。これらは Claude Code の権限の仕組みが扱います。
- elicitation に自動で答えるフックを置いた環境。

## 8. 制限と注意

### 言語サーバーは、ワークスペースのコードを実行します

- 言語サーバーは、ワークスペースの中のコードを実行することがあります。`typescript-language-server` はワークスペースの `node_modules/typescript` を使い、`rust-analyzer` は `build.rs` を実行します。信頼できないリポジトリでは使わないでください。
- ワークスペースの `node_modules/.bin` にある言語サーバーは、承認なしで起動します。
- 許可ディレクトリの下に clone したリポジトリとサブモジュールのファイルを調べるときも、同じです。PATH の `typescript-language-server` は、そのリポジトリの `node_modules/typescript` を、承認なしで実行します。cogni-code は、この経路を止めません。信頼できないリポジトリを、セッションのディレクトリの下に置かないでください。
- 言語サーバーを起動するのは、セッションが許可したディレクトリ(起動ディレクトリと、追加した作業ディレクトリ)の下、それを含むリポジトリ、そのリポジトリの worktree だけです。
- worktree のディレクトリを、`git worktree remove` を使わずに消したときは、`git worktree prune` を実行してください。消したパスに、同じリポジトリを指す `.git` ファイルを持つディレクトリが置かれると、信頼するワークスペースとして扱われます。git から見ると、修復した worktree と見分けられません。cogni-code は、動いている間に、無くなっていることを見た worktree を、後で現れても、信頼しません。信頼させるには、`git worktree prune` の後に、`git worktree add` で作り直してください。作り直したことは、リポジトリの中の、worktree の管理用のディレクトリが、別のものになったことで見分けます。cogni-code が動く前に消した worktree は、この仕組みでは、見分けられません。

### 変更の検出

- 呼び出しのたびに、前の呼び出しの後に変わったファイルを git から求めて、言語サーバーへ伝えます。`.gitignore` が除外するパスの変更は検出しません。`node_modules` などの依存を導入した後に結果が古いときは、言語サーバーがアイドルで止まるのを待つか、MCP サーバーを再起動してください。
- 変更の通知を登録しない言語サーバーでは、開いていないファイルの変更の反映を、その言語サーバーに任せます。
- 通知待ちの言語サーバーのうち、変更の通知を登録せず、通知に `version` を付けるものでは、ほかのファイルが変わった後の `diagnostics` で、対象の文書を開き直して、検査し直させます。`bash-language-server` は、`source` 先が変わっても、検査し直さないためです。
  - 開き直した文書は、1件につき1秒以上待ちます。変更の後に多数のファイルを渡すと、合計30秒の上限に当たり、後ろのファイルが「判定できなかった」になります。実測では、20件のうち4件がそうなりました。もう1度呼ぶと、返ります。複数のファイルを編集してからまとめて渡したときと、コミットした直後も、開いている文書を1回ずつ開き直します。
  - 開いていないファイルのうち、`.gitignore` が除外するもの、ワークスペースのルートの外にあるもの、サブモジュールの中のものが変わったときは、開き直さないので、古い診断が返ります。
  - 変わったファイルを git から求めないワークスペース(clone しただけのリポジトリなど)では、開いていないファイルの変更が分かりません。その呼び出しで内容を送っていない文書に診断が無いときは、「指摘なし」の代わりに「今の内容に対する結果かは確かめられない」と返します。編集した直後の呼び出しは「指摘なし」を返し、編集せずに呼び直すと「確かめられない」になります。診断が1件以上あるときは、古い内容に対するものでも、そのまま返します。
  - 変更の通知を登録する言語サーバーと、`version` を付けない言語サーバーでは、開き直しません。ほかのファイルの変更の反映は、その言語サーバーに任せます。送り直しが遅い言語サーバーでは、変更の直後の呼び出しが、古い診断を返すことがあります。`gopls` は、変更の通知を登録しますが、開き直します。実物で、変更の直後の呼び出しが、古い診断を返したためです。
- セッションのリポジトリとその worktree の外にあるファイルでは、開いていないファイルの変更を言語サーバーへ伝えません。結果にその旨が出ます。
- 最初の呼び出しの後に変わったファイルと、`.gitignore` が除外するファイルを開くと、`pyright` の全体の再解析が、ファイルごとに1回走ります。セッションのリポジトリとその worktree の外にあるワークスペースでは、どのファイルを開いても、走ります。大きなワークスペースでは、次の呼び出しが数秒遅くなります。

### 依存の無い worktree

作ったばかりの worktree には `node_modules` などの依存がありません。cogni-code は、言語サーバーが返した結果と、答えたサーバー名をそのまま返します。依存の import は「モジュールが見つからない」の診断になります。依存の導入は、利用者とエージェントが行ってください。導入した後も同じ診断が返るときは、言語サーバーがアイドルで止まるのを待つか、MCP サーバーを再起動してください。

### 診断

- 通知待ちの言語サーバーでは、通知が届かないと「判定できなかった」と返します。1回の `diagnostics` の呼び出しで待つ時間は、合計30秒までです。
- `version` の無い通知しか送らない言語サーバーでは、「指摘なし」の代わりに「今の内容に対する結果かは確かめられない」と返します。

### ファイルの内容による制限

- CR だけの改行(LF が続かない CR)、U+2028、U+2029 のどれかを含むファイルでは、位置を問う6つのツール(`inspect`・`hover`・`definition`・`implementation`・`references`・`call_hierarchy`)がエラーを返します。結果の位置のファイルが含むときは、行と列が `?` になります。改行を LF か CR LF にそろえると答えます。
- `diagnostics` は、CR だけの改行を含むファイルでも結果を返します。CR を改行に数えない言語サーバーでは、添える行の内容がずれるかもしれません。確かめていません。
- BOM のあるファイルでは、開いた文書とほかのファイルで、1行目の列が1ずれることがあります。
- ほかのホストを指す `file:` の URI の位置には、行の内容を添えません。

### プロセス

- 言語サーバーは、ワークスペースとサーバー定義の組ごとに1つ起動し、10分使わないと止めます。
- 設定を変えた後に言語サーバーを起動し直すには、アイドルで止まるのを待つか、MCP サーバーを再起動します。
- MCP の `roots` に対応しないクライアントでは、Codex CLI と Grok Build を除いて、全ツールがエラーになります。`roots` に対応していて `roots/list` が空の一覧を返すクライアントでも、全ツールがエラーになります。
- git の管理下に無いディレクトリでセッションを起動すると、その下のリポジトリではプロジェクトの設定が使われません。
- Linux で `/proc` を読めない環境では、どの文書も読めません。

### 実行環境

MCP サーバーは、`bin/cogni-code-mcp` のランチャーから起動します。Unix ではこの sh のスクリプトが、Windows では同じ場所の `cogni-code-mcp.exe` が動きます。

- 言語サーバーは、`AMATSUKA_JS_RUNTIME` に関係なく、それぞれの言語サーバーが求める実行環境で動きます。Node.js で動く言語サーバー(`typescript-language-server` など)には Node.js が必要です。
- PATH に絶対パスの要素が1つも無いとき、cogni-code は `#!/usr/bin/env node` の言語サーバーを、実行中の実行環境のディレクトリから探します。Bun と Deno では、そこに `node` が無いので起動できません。
- Windows で、環境変数 `PATHEXT` に空の要素があると、拡張子の無い sh のランチャーが選ばれ、Git Bash が無ければ MCP サーバーが起動しません。
- PATH の `node.exe` が Volta などの `.cmd` を通るシムだと、シムの中で cmd.exe を通ります。ネットワーク上のプロジェクトではカレントディレクトリが変わり、インストール先のパスに `%`・`&`・`^` を含むと起動しません。
- `AMATSUKA_JS_RUNTIME=bun` では、プロジェクトの `package.json` か `tsconfig.json` が壊れていると、Bun の解析のエラーが標準エラーに出ます。動作は変わりません。

### Windows と macOS

Windows と macOS は、GitHub Actions のランナーでテストを通しています。実機では確かめていません。受け入れ試験は Linux だけで行いました。

- Windows では、名前だけのコマンドを、PATH の要素のうちドライブか共有で始まるものから探します。`\tools`・`bin`・`.` のような要素は使いません。引用符で囲まれた要素は、引用符を外して使います。設定の `env` に `Path` と書いても `PATH` と書いても、探す場所として使います。拡張子は `.com`・`.exe`・`.bat`・`.cmd` の順に付けて探し、環境変数の `PATHEXT` は見ません。
- Windows では、npm・pnpm・yarn 1 で入れた言語サーバー(`.cmd` の形)を、名前だけのコマンドで起動できます。シェルは通さず、`.cmd` を読んで、指すスクリプトを node で直接起動します。確かめたのは、`typescript-language-server` と `pyright-langserver` です。
- 読める `.cmd` は、npm・pnpm・yarn 1 が今作る、Node.js のスクリプトを起動する形だけです。実行ファイルを指す `.cmd`(実行ファイルを npm のパッケージとして配る言語サーバー)、手で書いた `.cmd` と `.bat`、古いバージョンの npm と pnpm が作る形は読めません。そのときは、失敗の種類 `unsupported-script` と理由が結果に出ます。指している実行ファイルか、`node` とスクリプトのパスを、設定の `command` と `args` に書いてください。
- yarn 4 は、Windows で `.cmd` を作りません。yarn 4 で入れた言語サーバーは、名前だけのコマンドでは見つかりません。`node` とスクリプトのパスを、設定に書いてください。
- Windows のアプリ実行エイリアス(`WindowsApps` の下の `python.exe` など)は、コマンドとして見つけません。実体の実行ファイルの絶対パスを、設定の `command` に書いてください。
- Windows では、`pyright` に、PATH で見つけた `python.exe` の絶対パスを、設定(`python.pythonPath`)として渡します。`pyright` は、設定が無いと、`python` という名前のコマンドを、ワークスペースのルートから先に探すので、ルートに置かれた `python.exe` を起動します。PATH に無ければ、`pyright` は、Python の情報なしで動きます。Microsoft Store から入れた Python(アプリ実行エイリアス)は、見つけません。使う Python を選ぶには、設定の `settings` に、`{ "python": { "pythonPath": "<絶対パス>" } }` を書いてください。対象は、内蔵の `pyright` と、コマンドの名前か引数が `pyright` の言語サーバー(`pyright-langserver`、`basedpyright-langserver`、`pyright-python-langserver`、`pyright` のパッケージの `langserver.index.js` と `dist/pyright-langserver.js`、`python -m pyright.langserver`)を指す定義です。ほかの形で `pyright` を起動する定義では、設定の `python.pythonPath` に、絶対パスを書いてください。`${workspaceFolder}` のような変数を含む値と、相対パスは、置き換えます。
- Windows は、言語サーバーが読み込む DLL を、ワークスペースのルートからも探します。PATH より先です。言語サーバーが読み込む DLL のうち、実行ファイルと同じディレクトリにも、Windows のシステムのディレクトリにも無いものは、ワークスペースに置かれた同じ名前の DLL が、承認なしで読み込まれます。DLL を、実行ファイルと別のディレクトリに置いて、PATH で見つけさせる入れ方をした言語サーバーが当たります。信頼できないリポジトリでは、そういう言語サーバーを使わないでください。
- `.cmd` を起動するには、`.cmd` の隣か PATH に `node.exe` が必要です。インストール先のパスに `&` や `%` などの記号を含むと、pnpm の `.cmd` を読めません。
- Windows では、`git` も PATH から探します。PATH に `git.exe` が無いと、どのツールも使えません。
- macOS と Windows では、ファイルを読む処理に競合が残ります。読む直前に親のディレクトリが入れ替わると、別のファイルを読みます。
- Windows の未確認の点は、[#179](https://github.com/Amatsuka-kobo/amatsuka-claude-plugins/issues/179) にあります。

残っている検討事項の全体は、[docs/decisions.md](docs/decisions.md) にあります。
