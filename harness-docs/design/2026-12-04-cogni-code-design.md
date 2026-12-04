# cogni-code は、プラグイン1つで LSP の読み取りが完結し、診断の取得とシンボルの一括調査も行える MCP サーバーである

Issue: #88(親 Story #87)

## 組み込みの LSP ツールの読み取り操作をすべて持ち、組み込みに無い機能を加える

当初の動機は「バックグラウンドのサブエージェントと、セッションの途中で作った worktree で LSP を使えない」ことだった。Claude Code 2.1.336 で実測したところ、この2つは組み込みの `LSP` ツールで満たされている。バックグラウンドのサブエージェントが `LSP` を持ち、`EnterWorktree` で作った worktree のファイルの hover が worktree の内容を返した。公式ドキュメントも、v2.1.280 より前はバックグラウンドのサブエージェントが `LSP` を使えなかったと書いている。

cogni-code は、組み込みの `LSP` ツールの読み取り操作をすべて持つ。組み込みの `LSP` ツールは言語ごとに LSP プラグインの導入が必要であり、併用を前提にすると「プラグイン1つで済む」利点が崩れる。そのうえで、組み込みに無い次の機能を加える。どちらもユーザーが選んだ。

| 機能 | 組み込みの `LSP` ツールの実測 |
| --- | --- |
| 診断を呼び出して取る | 操作は `goToDefinition`・`findReferences`・`hover`・`documentSymbol`・`workspaceSymbol`・`goToImplementation`・`prepareCallHierarchy`・`incomingCalls`・`outgoingCalls` の9つで、診断を返す操作が無い |
| シンボルを1回の呼び出しで調べる | 型・定義・参照を知るには、操作を3回呼ぶ |
| 行とシンボルの文字列で位置を指定する | `line` と `character` を指定する |
| 読み込みの完了を待って答える | 開いた直後の hover が `(loading...)` 付きで返った |
| 言語サーバーの対応表を内蔵する | 言語ごとに LSP プラグインを導入して有効にする |

編集後の診断は、1回の試行では、型エラーを書き込んだサブエージェントに届かず、後からメインエージェントに届いた。試行が1回なので、設計の根拠には数えない。

| 区分 | 内容 |
| --- | --- |
| 目標 | プラグインを1つ入れれば、PATH にある言語サーバーで LSP の読み取り操作と上の機能を、どのエージェントからもどの worktree からも使える。組み込みの LSP プラグインを入れなくて済む |
| 目標にしないこと | ファイルを書き換える操作(rename・コードアクション・整形)、言語サーバーの同梱と自動取得 |
| 避ける失敗 | エラーにならずに、古い内容や読み込み途中の欠けた内容を返すこと。AI は誤りに気付けない |

## 構成はセッション内の stdio MCP サーバー1つにする

MCP の接続はセッションが持ち、バックグラウンドのサブエージェントはすべての MCP ツールを使える。公式ドキュメントに記載があり、このセッションでも Serena の MCP ツールで確かめた。そのため MCP サーバー1つで、メインエージェントもサブエージェントも賄える。

| 案 | 構成 | 採否と理由 |
| --- | --- | --- |
| A | セッション内の stdio MCP サーバーが、言語サーバーを必要になった時点で起動して使い回す | 採用。常駐プロセスの管理が不要で、実装が最も小さい |
| B | セッションをまたぐ常駐デーモンが言語サーバーを保持し、MCP サーバーは中継する | 不採用。利点は複数セッションでのメモリの節約だけで、起動・停止・多重起動防止の実装が増える |
| C | Bash から呼ぶ CLI が、呼び出しのたびに言語サーバーを起動する | 不採用。呼び出しのたびに起動を数秒待つ |

案 A はユーザーが選んだ。

## ツールは読み取り専用の9つにする

| ツール | 返す内容 | 組み込みの `LSP` ツールで対応する操作 |
| --- | --- | --- |
| `diagnostics` | 指定したファイルについて、言語サーバーが返す診断。型エラー、構文エラー、未使用の指摘など | 無い |
| `inspect` | シンボルの型とドキュメント、定義の位置と本文、参照の件数と先頭20件、実装の位置 | 無い。3つの操作を呼ぶ |
| `hover` | シンボルの型とドキュメント | `hover` |
| `definition` | シンボルの定義の位置 | `goToDefinition` |
| `implementation` | インターフェースや抽象メソッドの実装の位置 | `goToImplementation` |
| `references` | シンボルを参照する位置の一覧。宣言を含む。200件で打ち切る | `findReferences` |
| `symbols` | ファイル内のシンボルの階層 | `documentSymbol` |
| `workspace_symbols` | 名前が検索語に一致する、ワークスペース全体のシンボル。100件で打ち切る | `workspaceSymbol` |
| `call_hierarchy` | シンボルを呼び出している箇所と、シンボルが呼び出している箇所。1階層分 | `prepareCallHierarchy`・`incomingCalls`・`outgoingCalls` |

- 位置を問うツールとは、`inspect`・`hover`・`definition`・`implementation`・`references`・`call_hierarchy` の6つを指す。
- `call_hierarchy` は、組み込みでは3回に分かれる操作を1回にまとめ、呼び出し元と呼び出し先の両方を返す。
- `workspace_symbols` の `file` は、ワークスペースルートと言語サーバーを決めるためだけに使う。

入力は次のとおりとする。

| 引数 | 使うツール | 内容 |
| --- | --- | --- |
| `files` | `diagnostics` | 絶対パスの配列。1〜20件 |
| `file` | `diagnostics` を除く8つ | 絶対パス |
| `line` | 位置を問うツール | 1始まりの行番号 |
| `symbol` | 位置を問うツール | その行にある識別子の文字列 |
| `occurrence` | 位置を問うツール | 同じ行に `symbol` が複数あるとき、左から何番目かを1始まりで指定する。省くと1 |
| `query` | `workspace_symbols` | 検索語。空の文字列は受け付けない |

- パスは絶対パスだけを受け付ける。相対パス、存在しないファイル、対応表に無い拡張子、許可されていないワークスペースのファイルは、理由を示すエラーにする。対応表に無い拡張子のエラーには、対応している拡張子の一覧を添える。
- `diagnostics` は、ファイルごとに結果を分けて返す。あるファイルがエラーでも、他のファイルの結果は返す。
- ファイルは UTF-8 として読む。行は LF で区切り、行末の CR は行の内容に含めない。
- 列を AI に指定させない。LSP の文字位置は UTF-16 の符号単位で数えるため、日本語を含む行では AI の数えた列がずれる。
- `symbol` はその行のテキストと照合する。コメントと文字列の中も対象になる。一致は、前後の文字が識別子の文字でない箇所に限る。識別子の文字は、Unicode の Letter と Number と `_` とする。言語 ID が `css`・`scss`・`less`・`html` のときは `-` も識別子の文字に数える。`const userId = id` の `id` は、`userId` の中の `id` に一致しない。
- `symbol` がその行に無いとき、`line` が範囲外のとき、`occurrence` が一致の件数を超えるときは、その行の内容を添えたエラーを返す。
- 同じ行に複数あって `occurrence` を省いたときは、左端を使い、一致が複数あった旨と件数を結果に添える。
- 結果はテキストで返す。位置は `絶対パス:行:列` の形にし、ディスクから読んだその行の内容を添える。行と列は1始まりで、列は Unicode の符号位置の数で数える。ディスクに無い URI(`jdt://` など)の位置は、URI だけを返す。
- `inspect` の定義の本文は、言語サーバーが定義全体の範囲(`LocationLink` の `targetRange`)を返したときはその範囲を、返さなかったときは定義の位置の行から、最大40行を返す。
- 1回の `inspect` が言語サーバーへ送る複数のリクエストは、並列に送る。一部が失敗したときと、言語サーバーが対応しないときは、その部分に理由を書き、残りを返す。
- 1回の呼び出しでは、ファイルをディスクから1度だけ読み、同じ内容を同期と `symbol` の照合の両方に使う。
- 結果には、答えた言語サーバーのサーバー名を書く。対応の有無は `initialize` の応答の capabilities で判定する。実測では `pyright-langserver` が実装の検索に対応しない。
- `references` を200件で打ち切ったときは、その旨と総数を結果に書く。

## 言語サーバーを起動するワークスペースは、セッションが許可したディレクトリに限る

ファイルのあるディレクトリで `git rev-parse --show-toplevel` を実行し、返ったパスをワークスペースルートにする。worktree は別のトップレベルを返すので、設定なしで別のワークスペースとして扱える。`rev-parse` が失敗するファイルはエラーにする。git に未追跡のファイルは、リポジトリの中にあれば対象にする。

言語サーバーは、ワークスペースの中のコードを実行することがある。`typescript-language-server` はワークスペースの `node_modules/typescript` を使い、`rust-analyzer` は `build.rs` を実行する。組み込みの `LSP` ツールも、スクラッチパッドのファイルを同じ理由で開かない。そのため、言語サーバーを起動するワークスペースルートを次のどれかに限る。

- 許可ディレクトリと同じか、その下にある。許可ディレクトリは、MCP の `roots/list` が返すディレクトリ(セッションの起動ディレクトリと、追加した作業ディレクトリ)である。
- 許可ディレクトリを含むリポジトリのトップレベルである。リポジトリの下位のディレクトリでセッションを起動した場合がこれに当たる。
- 許可ディレクトリで実行した `git worktree list --porcelain` に載っていて、git の共通ディレクトリ(`git rev-parse --git-common-dir`)が許可ディレクトリのリポジトリと同じである。リポジトリの外に置いた worktree がこれに当たる。

3つ目の条件は、2つの確認を両方求める。実装のレビューで、片方だけでは次の抜け道が残ると確かめた。2つ目の条件で起動ディレクトリより上を許可する点は、こちらで決めた。

- 一覧に載るだけでは足りない。worktree を `git worktree remove` せずに消し、同じパスに別のリポジトリを置いても、一覧にはパスが残る。
- 共通ディレクトリが同じだけでは足りない。`.git` ファイルを置くだけで、別のディレクトリが同じリポジトリを指せる。

ファイルがワークスペースルートの下に無いときもエラーにする。`core.worktree` の設定で、`rev-parse --show-toplevel` がファイルを含まないディレクトリを返すことがある。

- `roots/list` は呼び出しのたびに取らず、最初の呼び出しと `notifications/roots/list_changed` で取り直す。応答は5秒待つ。
- `roots/list` を取れないときは、環境変数 `CLAUDE_PROJECT_DIR` を唯一の許可ディレクトリにする。「取れない」は、応答が返らないか、エラーが返る場合を指す。どちらも無いときは、全ツールの全呼び出しをエラーにする。
- `roots/list` が空の一覧を返したときは、取れたものとして扱い、`CLAUDE_PROJECT_DIR` に進まない。許可ディレクトリが無いので、全ツールの全呼び出しがエラーになる。クライアントが許可を1つも示さないときに、範囲を広げないためである。
- パスの比較は、両方を `realpath` で実体のパスに直してから行う。
- git の子プロセスは10秒で打ち切り、エラーにする。

定義の位置として返ったリポジトリ外のファイル(標準ライブラリなど)は、位置だけを返す。中身は AI が Read で読む。git を使わないプロジェクトへの対応は、要望が出た時点で追加する。

## 言語サーバーはルートとサーバーの組ごとに起動し、呼び出しを1件ずつ処理する

- 言語サーバーのプロセスは、ワークスペースルートとサーバー名の組ごとに1つ持つ。最初の呼び出しで起動し、以後は使い回す。
- 起動するときのカレントディレクトリは、ワークスペースルートにする。セッションのリポジトリとその worktree では、PATH の先頭にワークスペースルートの `node_modules/.bin` を加える。プロジェクトが導入した言語サーバーと `tsc` が先に見つかる。
- 子プロセスに渡す PATH からは、絶対パスでない要素(空の要素と相対パス)を除く。カレントディレクトリがワークスペースルートなので、絶対パスでない要素はワークスペースの中を指す。除かないと、許可ディレクトリの下に置かれただけの別のリポジトリの実行ファイルが、コマンドの名前だけで起動する。
- 言語サーバーは、独立したプロセスグループで起動する。停止のシグナルをグループに送り、言語サーバーが起動した子プロセスも止める。
- 同じ組への同時の呼び出しが、プロセスを2つ起動しないようにする。起動中の呼び出しは同じ起動の完了を待つ。
- 1つのプロセスへのツールの呼び出しは、同期から最後の応答までを1件ずつ処理する。サブエージェントが並列に呼んでも、他の呼び出しの同期が割り込まない。プロセスが違う呼び出しは並列に処理する。
- 呼び出しが10分無かったプロセスは停止する。処理中か待機中の呼び出しがある間は停止しない。1分ごとに調べる。
- 停止は、`shutdown` のリクエスト、`exit` の通知、SIGTERM、SIGKILL の順に行い、各段階を2秒で打ち切る。
- MCP サーバーが終了するときは、起動した言語サーバーをすべて停止する。`initialize` の `processId` に MCP サーバーのプロセス ID を渡し、MCP サーバーが強制終了されたときは言語サーバーが自分で終了できるようにする。
- 起動の上限は、サーバー定義の `startupTimeout`(ミリ秒)とし、無ければ60秒とする。
- 次のどれかを起動の失敗とし、プロセスを止める。コマンドが PATH に無い、`initialize` の応答の前にプロセスが終了した、`initialize` がエラーを返した、起動の上限に達した、の4つである。
- 言語サーバーが `initialize` の応答の後に異常終了したら、その組の状態を捨て、待っている呼び出しをすべてエラーで返す。次の呼び出しで起動し直す。
- 言語サーバーへのリクエストは60秒で打ち切り、`$/cancelRequest` を送ってエラーを返す。`ContentModified`(-32801)と `ServerCancelled`(-32802)のエラーは、0.2秒おいて3回まで送り直す。
- 上限と間隔の数値は、テストで差し替えられるようにする。既定は本書の値とする。

### 同じ拡張子の候補を順に試す

1つの拡張子に、複数のサーバー定義を対応させられる。候補の順は「言語サーバーの定義」のセクションで定める。

- そのワークスペースルートで、候補のどれかのプロセスが稼働していれば、それを使う。
- 稼働していなければ、候補を先頭から順に起動する。起動に失敗したら次の候補へ進み、最初に起動できたものを使う。
- 候補がすべて失敗したら、候補ごとに、コマンド名と失敗の理由をまとめたエラーを返す。理由には、言語サーバーの標準エラー出力の末尾20行か、`initialize` のエラーの文面を添える。
- 失敗した候補は覚えない。稼働中のプロセスがアイドルで停止した後の呼び出しでは、先頭から試し直す。

実測では、TypeScript 6の `tsc --lsp --stdio` は未知のオプションとして即座に終了し、TypeScript 7が入った環境の `typescript-language-server` は `initialize` で即座にエラーを返した。失敗の判定に起動の上限は使われない。

### initialize で送る内容と、言語サーバーからのリクエストへの応答

送る内容しだいで、言語サーバーが診断を返す方法が変わる。実測では、`pyright-langserver` は `textDocument.diagnostic.dynamicRegistration` を広告すると、診断を要求して取る方式を動的に登録した。`bash-language-server` は `workspace/configuration` への応答の後に診断を送った。

| 項目 | 値 |
| --- | --- |
| `processId` | MCP サーバーのプロセス ID |
| `rootUri`・`workspaceFolders` | ワークスペースルート |
| `initializationOptions` | サーバー定義の `initializationOptions`。無ければ送らない |
| `capabilities.textDocument` | `synchronization`(`didSave: true`)、`publishDiagnostics`(`versionSupport: true`)、`diagnostic`(`dynamicRegistration: true`)、`hover`(`contentFormat` は markdown と plaintext)、`definition`(`linkSupport: true`)、`references`、`implementation`(`linkSupport: true`)、`documentSymbol`(`hierarchicalDocumentSymbolSupport: true`)、`callHierarchy` |
| `capabilities.workspace` | `configuration: true`、`workspaceFolders: true`、`didChangeWatchedFiles`(`dynamicRegistration: true`)、`symbol` |
| `capabilities.window` | `workDoneProgress: true` |

| 言語サーバーからのリクエスト | 応答 |
| --- | --- |
| `workspace/configuration` | 要求された項目ごとに、サーバー定義の `settings` から該当するセクションを返す。無ければ `null` を返す |
| `client/registerCapability`・`client/unregisterCapability` | 成功を返す。`textDocument/diagnostic` と `workspace/didChangeWatchedFiles` の登録を、登録の ID ごとに記録する。同じメソッドの登録が1件でも残っていれば、登録ありとする。それ以外の登録は使わない |
| `window/workDoneProgress/create`・`workspace/diagnostic/refresh` | 成功を返す |
| `workspace/workspaceFolders` | ワークスペースルートを返す |
| それ以外 | `MethodNotFound` のエラーを返す |

`initialized` の通知の後、サーバー定義に `settings` があれば `workspace/didChangeConfiguration` で送る。`$/progress` の通知は、開始と終了を数えて、作業中かどうかを持つ。

## 呼び出しのたびにディスクの変更を言語サーバーへ伝える

言語サーバーは、クライアントが開いた文書についてはディスクを読まず、通知された内容だけを使う。開いていないファイルの変更は、自分で監視する言語サーバーと、クライアントからの通知に頼る言語サーバーがある。実測では、`vtsls` は開いていないファイルの変更を次のリクエストで反映した。`pyright-langserver` は `workspace/didChangeWatchedFiles` を送るまで反映せず、送った直後のリクエストで反映した。

呼び出しのたびに、リクエストの前に次の順で同期する。

1. その言語サーバーで開いている文書をすべてディスクと照合する。最後に送った全文と内容が違う文書には全文の `didChange` を送り、ディスクから消えた文書には `didClose` を送る。
2. 対象の文書を開いていなければ、`didOpen` を送る。
3. `didOpen` と `didChange` には、文書ごとに1ずつ増やす `version` を付ける。閉じて開き直した文書でも、1に戻さずに増やし続ける。言語サーバーが `initialize` の応答で保存の通知を受けると宣言していれば、続けて `didSave` を送る。送る内容はディスクと同じなので、保存済みという通知は事実に合う。
4. 開いている文書は言語サーバーごとに50件までとし、超えたら最後に使った時刻の古いものから `didClose` を送る。
5. 言語サーバーが `workspace/didChangeWatchedFiles` を登録していれば、前回の呼び出しの後に変わったファイルを送る。

手順5の変わったファイルは、git から求める。プロセスごとに、`git --no-optional-locks status --porcelain -z --untracked-files=all` が挙げるパスとその更新時刻、`HEAD` のコミットを覚えておく。最初の一覧は、言語サーバーを起動する直前に取る。次の呼び出しで取り直し、次のどれかに当たるパスを変わったファイルとする。

- `--untracked-files=all` を付けないと、未追跡のディレクトリの中のファイルが個別に挙がらず、中身の変更を見落とす。
- `-z` を付けないと、日本語のファイル名がエスケープされて挙がる。
- `--no-optional-locks` を付けないと、エージェント自身の `git commit` が index のロックで失敗することがある。

変わったファイルの条件は次のとおりである。

- 一覧に加わったパス、一覧から消えたパス、更新時刻が変わったパス。
- `HEAD` が動いたときの、前の `HEAD` と今の `HEAD` の差分(`git diff --name-only`)に挙がるパス。

通知の種類は、前回の一覧に無く今は存在するパスを作成、存在しないパスを削除、それ以外を変更とする。

README の制限に、次の2点を書く。

- `.gitignore` が除外するパス(`node_modules` など)の変更は検出しない。依存を導入した後に結果が古いときは、言語サーバーがアイドルで停止するのを待つか、セッションを再起動する。
- `workspace/didChangeWatchedFiles` を登録しない言語サーバーでは、開いていないファイルの変更の反映は、その言語サーバー自身のファイル監視に任せる。`vtsls` と `typescript-language-server` がこれに当たる。

## 診断は要求して取り、要求できない言語サーバーでは通知を待つ

通知(`publishDiagnostics`)を待つ方式は、主経路にしない。実測では、`vtsls` はエラーの無いファイルに通知を一度も送らなかった。通知が来ないことから「指摘なし」と「未完了」を区別できない。

診断を取る方法は、言語サーバーが起動時に示した内容から、プロセスごとに次の順で選ぶ。サーバー名では選ばない。

| 順 | 条件 | 方法 | 実測 |
| --- | --- | --- | --- |
| 1 | `initialize` の応答に `diagnosticProvider` があるか、`textDocument/diagnostic` が動的に登録されている | `textDocument/diagnostic` を送る | TypeScript 7.0.2の `tsc --lsp --stdio` と `pyright-langserver` 1.1.411で、開いた直後・`didChange` の直後とも、その時点の内容の診断が返った |
| 2 | `executeCommandProvider.commands` に `typescript.tsserverRequest` がある | `workspace/executeCommand` で `syntacticDiagnosticsSync`・`semanticDiagnosticsSync`・`suggestionDiagnosticsSync` を送り、3つの結果を合わせる | `typescript-language-server` 6.1.0と `vtsls` 0.3.0で、開いた直後・`didChange` の直後とも、構文エラー・型エラー・未使用の指摘が返った |
| 3 | どちらでもない | 通知を待つ | `bash-language-server` 5.6.0が、解析の結果を `version` 付きの通知で送ることを確かめた |

方法は呼び出しのたびに、その時点の登録の状態から選ぶ。

### 順1と順2は、同期の後に要求して応答を返す

- 待機もキャッシュも持たない。エラーの無いファイルは、要求の応答が空であることから「指摘なし」と返す。
- 順1で動的な登録を使う言語サーバーは、`initialized` の後に登録が届く。プロセスを起動した直後の最初の呼び出しに限り、順1にも順2にも当たらなければ、登録を2秒待ってから選び直す。
- 順1の要求には `previousResultId` を付けない。付けると、言語サーバーが「前回から変化なし」とだけ返すことがある。
- 順2の `arguments` は、tsserver のコマンド名と `{ "file": <絶対パスの文字列> }` の2つとする。応答の `body` が診断の配列で、位置は1始まりの `line` と `offset` で入る。`offset` は UTF-16 の符号単位で数える。`body` が無い応答はエラーにする。

### 順3は通知を待ち、取れなければ「判定できなかった」と返す

順3は予備の経路であり、古い診断や欠けた診断を返す恐れを消せない。結果には必ず、通知を待つ方式で取ったことと、内容が古いか欠けているかもしれないことを書く。

- 文書の今の `version` と同じ `version` の通知を待つ。
- その言語サーバーから `version` 付きの通知を一度でも受け取っていれば、`version` の無い通知は捨てる。実測では、`bash-language-server` は文書を閉じるたびに、`version` の無い空の通知を送る。
- `version` 付きの通知を一度も送らない言語サーバーでは、その `version` を送った後に届いた通知を採る。
- 採った通知の後、1秒は後続の通知を待ち、最後に届いたものを返す。待つ上限は、後続の待ちを含めて10秒とする。
- 今の `version` に対応する通知を受け取り済みで、同じ呼び出しの同期でその文書に何も送らなかったときは、受け取り済みの診断を返す。
- 上限に達したら、その文書に `didClose` と `didOpen` を送り直して、もう1回だけ待つ。実測では、`bash-language-server` は起動の直後に続けて開いた2件のうち、後の1件にしか通知を送らなかった。
- それでも届かなければ、「言語サーバーから診断が届かず、判定できなかった」とそのファイルの結果に書く。「指摘なし」とは返さず、以前の診断も返さない。
- 1回の `diagnostics` の呼び出しで順3の待ちに使う時間は、合計30秒までとする。超えた後のファイルは、待たずに「判定できなかった」と返す。
- 通知の URI と文書の照合は、URI をファイルパスに戻し、`realpath` で実体のパスに直して行う。

### README の「確認済み」は、順1か順2で受け入れ試験に通った言語サーバーに限る

順3の言語サーバーは、受け入れ試験に通っても「確認済み」と書かず、「通知待ちで動作」と書く。それ以外は「未確認」と書く。最初に試験するのは、`tsc --lsp --stdio`・`typescript-language-server`・`vtsls`・`pyright-langserver`・`bash-language-server` の5つとする。

## 位置を問うリクエストは、診断の要求を先に送ってから送る

実測では、ファイルを開いた直後の hover は、`vtsls` では `(loading...)` 付き、`pyright-langserver` では空で、どちらもエラーにならなかった。同じ直後でも、診断の要求の応答を受け取った後に送った hover は、`tsc --lsp --stdio`・`typescript-language-server`・`vtsls`・`pyright-langserver` の4つとも完全な内容を返した。

`vtsls` はプロジェクトの読み込み中、hover・定義・参照のリクエストを、開いた文書しか知らない構文用のサーバーに回す。読み込み中かどうかは文書ごとではなく言語サーバーの状態で決まり、`tsconfig.json` を書き換えた後にも起こる。ソースで確かめた。そのため、診断の要求を先に送るのは初回に限らない。

- 順1と順2では、`diagnostics` を除く8つのツールのどの呼び出しでも、同期の後にその文書の診断を要求し、応答を受け取ってからリクエストを送る。取った診断は結果に含めない。
- 順3では、文書を初めて開いた呼び出しに限り、最初の通知を待ってからリクエストを送る。届かなかったときは、リクエストを送ったうえで、読み込みが終わっていないかもしれない旨を結果に添える。
- hover の応答に `(loading...)` が含まれていたら、診断の要求からやり直す。やり直しは1回とし、それでも含まれていれば、読み込みが終わっておらず結果が欠けているかもしれない旨を添える。
- 言語サーバーが `$/progress` で作業中を知らせている間に結果を返すときは、索引の作成中で結果が欠けているかもしれない旨を添える。

## 言語サーバーの定義は、内蔵の対応表と、プロジェクトとユーザーの3つの設定ファイルから得る

LSP プラグインは言語ごとに導入が必要だが、cogni-code はプラグイン1つで、PATH にある言語サーバーをすべて使える。

サーバー定義の形式は、Claude Code の LSP プラグインの `lspServers` に合わせる。

```json
{
  "lspServers": {
    "typescript": {
      "command": "typescript-language-server",
      "args": ["--stdio"],
      "extensionToLanguage": { ".ts": "typescript", ".tsx": "typescriptreact" }
    }
  }
}
```

| キー | 必須 | 内容 |
| --- | --- | --- |
| `command` | 必須 | 起動するコマンド。文字列 |
| `args` | 任意 | 引数。文字列の配列 |
| `extensionToLanguage` | 必須 | 拡張子から LSP の言語 ID への対応。1件以上。拡張子は大文字と小文字を区別する。`didOpen` の `languageId` に使う |
| `env` | 任意 | 追加する環境変数 |
| `initializationOptions` | 任意 | `initialize` で送る |
| `settings` | 任意 | `workspace/configuration` への応答と `workspace/didChangeConfiguration` に使う |
| `startupTimeout` | 任意 | 起動の上限。ミリ秒 |

上の表に無いキーは読み飛ばす。公式のサーバー定義をそのまま写して置ける。

内蔵の対応表は次の19件とする。

- `tsc` と `vtsls` を除く上の12件は、`~/.claude/plugins/marketplaces/claude-plugins-official/` にある公式マーケットプレイスの LSP プラグインが、2026-12-04の時点で持つ値を写した。
- `tsc` と `vtsls` は、TypeScript 7と6以前の両方を設定なしで扱うために加えた。3つの順はユーザーが選んだ。TypeScript 7は言語サーバーを同梱し、`typescript-language-server` では起動に失敗する。6以前の `tsc` は `--lsp` を持たず、即座に終了する。`vtsls` は TypeScript を同梱し、プロジェクトに TypeScript が無くても動く。
- 下の5件は、ユーザーが言語を指定し、コマンド・拡張子・言語 ID をこちらで決めた。`html`・`css`・`json`・`markdown` の4つのコマンドは、npm の `vscode-langservers-extracted` 4.10.0 が提供する。【要確認】この4つは実測しておらず、実装のときに導入して確かめる。

| サーバー名 | コマンドと引数 | 拡張子と言語 ID |
| --- | --- | --- |
| `tsc` | `tsc --lsp --stdio` | `typescript` と同じ |
| `typescript` | `typescript-language-server --stdio` | `.ts` `.mts` `.cts` は `typescript`。`.tsx` は `typescriptreact`。`.js` `.mjs` `.cjs` は `javascript`。`.jsx` は `javascriptreact` |
| `vtsls` | `vtsls --stdio` | `typescript` と同じ |
| `clangd` | `clangd --background-index` | `.c` `.h` は `c`。`.cpp` `.cc` `.cxx` `.hpp` `.hxx` `.C` `.H` は `cpp` |
| `csharp-ls` | `csharp-ls` | `.cs` は `csharp` |
| `gopls` | `gopls` | `.go` は `go` |
| `jdtls` | `jdtls`。`startupTimeout` は120000 | `.java` は `java` |
| `kotlin-lsp` | `kotlin-lsp --stdio`。`startupTimeout` は120000 | `.kt` `.kts` は `kotlin` |
| `lua` | `lua-language-server` | `.lua` は `lua` |
| `intelephense` | `intelephense --stdio` | `.php` は `php` |
| `pyright` | `pyright-langserver --stdio` | `.py` `.pyi` は `python` |
| `ruby-lsp` | `ruby-lsp` | `.rb` `.rake` `.gemspec` `.ru` は `ruby`。`.erb` は `erb` |
| `rust-analyzer` | `rust-analyzer` | `.rs` は `rust` |
| `sourcekit-lsp` | `sourcekit-lsp` | `.swift` は `swift` |
| `html` | `vscode-html-language-server --stdio` | `.html` `.htm` は `html` |
| `css` | `vscode-css-language-server --stdio` | `.css` は `css`。`.scss` は `scss`。`.less` は `less` |
| `json` | `vscode-json-language-server --stdio` | `.json` は `json`。`.jsonc` は `jsonc` |
| `markdown` | `vscode-markdown-language-server --stdio` | `.md` は `markdown` |
| `bash` | `bash-language-server start` | `.sh` `.bash` は `shellscript` |

- 言語サーバーは、利用者が導入して PATH に置いたものを起動する。同梱も自動取得もしない。ユーザーが選んだ。
- 設定ファイルは次の3つを読む。どれも無くてよい。ユーザーが、プロジェクトごとの設定と、その個人用の上書きを必要とした。

| 設定ファイル | 場所 | 適用される範囲 |
| --- | --- | --- |
| プロジェクトの個人用の設定 | ワークスペースルートの `.claude/cogni-code.local.json` | そのワークスペースの、その利用者だけ。コミットしない。Claude Code の `settings.local.json` と同じ使い分けである |
| プロジェクトの設定 | ワークスペースルートの `.claude/cogni-code.json` | そのワークスペース。リポジトリにコミットして共有できる。worktree は自分のチェックアウトにあるファイルを読む |
| ユーザーの設定 | 環境変数 `CLAUDE_CONFIG_DIR` があればそのディレクトリ、無ければ `~/.claude/` の `cogni-code.json` | そのユーザーが開くすべてのワークスペース |

- プロジェクトの個人用の設定は、コミットしないので、作ったばかりの worktree には無い。ワークスペースルートに無いときは、同じリポジトリのメインの worktree にあるものを読む。メインの worktree は `git worktree list --porcelain` の先頭である。こちらで決めた。
- README に、`.claude/cogni-code.local.json` を `.gitignore` に加えるよう書く。cogni-code は `.gitignore` を書き換えない。
- プロジェクトの2つの設定の `command` は、そのまま起動する。そのため、プロジェクトの2つの設定と `node_modules/.bin` の優先は、セッションのリポジトリとその worktree だけに適用する。許可の3条件のうち、2つ目か3つ目に当たるワークスペースである。ユーザーが選んだ。
- 許可ディレクトリの下に置かれただけの別のリポジトリ(1つ目の条件だけに当たるもの)は、ユーザーの設定と内蔵の対応表だけで動く。AI がセッションのディレクトリの中に clone した第三者のリポジトリで、その設定のコマンドを起動しないためである。
- README に、プロジェクトの設定がコマンドを起動することと、適用されるワークスペースの範囲を書く。
- 同じサーバー名があれば、プロジェクトの個人用の設定、プロジェクトの設定、ユーザーの設定、内蔵の対応表の順に優先し、サーバー定義を丸ごと置き換える。
- 同じ拡張子を複数のサーバーが持つときは、そのすべてを候補にする。候補の順も、プロジェクトの個人用の設定のサーバー、プロジェクトの設定のサーバー、ユーザーの設定のサーバー、内蔵の対応表の順とする。設定ファイルの中はファイルに書かれた順、内蔵の対応表は上の表の順に並べる。
- 設定ファイルは呼び出しのたびに読む。稼働中の言語サーバーは、起動したときのサーバー定義のまま使い続ける。
- 読めない JSON、最上位に `lspServers` の無いファイル、必須のキーが欠けたサーバー定義、型の違う値は、設定ファイルのパスと理由を示すエラーにする。ユーザーの設定のエラーは全ツールの全呼び出しで、プロジェクトの2つの設定のエラーはそのワークスペースへの全呼び出しで、設定を直すまで返す。

## 依存の無い worktree では、言語サーバーが返した結果と答えたサーバー名をそのまま返す

作ったばかりの worktree には `node_modules` が無い。TypeScript では次のようになる。

| 環境 | 動き |
| --- | --- |
| PATH に TypeScript 7の `tsc` がある | その `tsc --lsp --stdio` が答える。プロジェクトが6以前を使っていても、7で型検査する |
| PATH に `tsc` が無く、`typescript-language-server` がある | TypeScript が見つからず `initialize` に失敗し、`vtsls` へ進む |
| `vtsls` がある | `vtsls` が同梱の TypeScript で答える |

どの場合も、依存の import は「モジュールが見つからない」の診断になる。cogni-code は診断を加工せずに返し、答えたサーバー名を結果に書く。依存の導入は利用者とエージェントの作業であり、README の注意に書く。

依存が無いことを検出して警告を添える案は採らない。言語ごとに検出の規則が必要になり、診断の文面から AI が原因を読み取れる。

## プラグインの構成は jevriel と同じ形にする

```
plugins/cogni-code/
├── .claude-plugin/plugin.json   名前とバージョン(0.1.0-dev)
├── .mcp.json                    サーバー名 cogni-code で node ${CLAUDE_PLUGIN_ROOT}/dist/server.mjs を起動する
├── build.ts                     esbuild で src/server.ts を dist/server.mjs にバンドルする
├── dist/server.mjs              常駐プロセスなので dist/ に置く
├── package.json                 version は plugin.json と同じ値にする
├── README.md
└── src/
    ├── server.ts                MCP サーバーの入口。9つのツールの登録と、roots/list の取得
    ├── config.ts                内蔵の対応表と設定ファイルの読み込み、拡張子からの解決
    ├── workspace.ts             ワークスペースルートの解決と、許可の判定
    ├── changes.ts               git から、前回の呼び出しの後に変わったファイルを求める
    ├── jsonrpc.ts               Content-Length で区切る JSON-RPC の送受信
    ├── language-server.ts       1プロセス分の起動・initialize・文書の同期・リクエスト・停止
    ├── diagnostics.ts           診断を取る方法の選択と、3つの方法の実装
    ├── pool.ts                  ルートとサーバーの組ごとの保持、呼び出しの直列化、アイドル時の停止
    ├── position.ts              行と symbol から LSP の位置を求め、結果の列を符号位置の数に直す
    ├── tools.ts                 9つのツールの処理と結果の整形
    └── testing/fake-language-server.mjs   テスト用の偽の言語サーバー
```

- ランタイム依存は `@modelcontextprotocol/sdk` と `zod` だけにする。JSON-RPC の区切りは自前で書く。数十行で済み、依存を増やすほどの量ではない。他のプラグインの `src/` は import しない。
- LSP の型は `vscode-languageserver-protocol` を `devDependencies` に置き、型だけ import する。バンドルには入らない。
- MCP サーバーの `instructions` に、ツールの使いどころを数行で書く。スキルとフックは持たない。
- ツール名は `mcp__plugin_cogni-code_cogni-code__<ツール>` になる。Agent 定義の `tools` と権限の設定には、この名前を書いて許可する。書き方は README に載せる。
- README には、言語サーバーがワークスペースのコードを実行することがある点も書く。
- `.claude-plugin/marketplace.json`・`pnpm-workspace.yaml`・ルートの `README.md` に cogni-code を追加する。ディレクトリ構成と禁止事項は変わらず、`.mcp.json` を持つプラグインは既に jevriel があるので、ARCHITECTURE は更新しない。
- 完了の条件は、`pnpm run lint`・`pnpm run typecheck`・`pnpm run test` が通ることと、下の受け入れ試験に通ることである。

## テストは偽の言語サーバーで同期と診断の規則を確かめる

ユニットテストは、子プロセスとして起動する偽の言語サーバー(`src/testing/fake-language-server.mjs`)を相手に書く。実物の言語サーバーは CI に無いので使わない。偽の言語サーバーは、次を起動時の引数で切り替えられるようにする。

- 診断の返し方。静的な `diagnosticProvider`、動的な登録、`typescript.tsserverRequest`、`version` 付きの通知、`version` の無い通知、通知を送らない、の6通り。
- 通知と応答を送るまでの遅延。
- `workspace/configuration` と `workspace/didChangeWatchedFiles` の登録を要求するかどうか。
- 開いた直後の hover を欠けた内容で返すかどうかと、`(loading...)` 付きで返す回数。
- 起動の失敗のしかた。`initialize` の前に終了する、`initialize` でエラーを返す、応答しない、の3通り。
- 文書を閉じたときに、`version` の無い空の通知を送るかどうか。

| 対象 | 確かめること |
| --- | --- |
| `config` | プロジェクトの個人用の設定・プロジェクトの設定・ユーザーの設定・内蔵の対応表の優先順、worktree に個人用の設定が無いときにメインの worktree のものを読むこと、同じ拡張子の候補の順、読めない設定のエラーとその範囲、表に無いキーの読み飛ばし |
| `workspace` | git のトップレベルの解決、worktree が別のルートになること、`rev-parse` が失敗するファイルのエラー、許可の判定の3条件、`.git` ファイルだけを置いたディレクトリの拒否、シンボリックリンクを含むパス |
| `changes` | 変更・作成・削除の検出、未追跡のディレクトリの中のファイルの変更、日本語のファイル名、`HEAD` が動いたときの差分、`.gitignore` が除外するパスを挙げないこと |
| `jsonrpc` | 分割して届いたメッセージと、連結して届いたメッセージの切り出し。マルチバイト文字を含む長さの計算 |
| `language-server` | 開いたままの別の文書の再同期、消えた文書の `didClose`、50件の上限、`didSave` の送信の条件、言語サーバーからのリクエストへの応答、リクエストの打ち切りと送り直し、異常終了で待機中の呼び出しがエラーになること |
| `diagnostics` | 方法の選択の順、動的な登録を待つこと、登録の解除と再登録、順3の `version` による選別・`version` の無い通知を捨てること・開き直し・「判定できなかった」の返し方・合計30秒の上限、エラーの無いファイルが順1と順2で「指摘なし」になること |
| `pool` | 同時の呼び出しで起動が1回になること、同じプロセスへの呼び出しが1件ずつ処理されること、候補を順に試すことと全滅のエラー、アイドル時の停止と処理中に停止しないこと、停止の各段階の打ち切り |
| `position` | 識別子の境界での照合、`occurrence`、`-` を含む CSS の識別子、日本語を含む行での UTF-16 の位置と符号位置の列の変換 |
| `tools` | 相対パス・存在しないファイル・対応表に無い拡張子・許可されていないワークスペースの拒否、診断の要求を先に送ること、`(loading...)` のやり直し、対応しない操作と一部の失敗の表示、打ち切りの表示、答えたサーバー名の表示、結果の整形 |

受け入れ試験は実機で、最初に試験する5つの言語サーバーごとに行う。試験の前に、worktree に依存を導入する。順1か順2で1〜6のすべてに通った言語サーバーを「確認済み」とし、結果を PR に書く。順3の言語サーバーは、2の「待たされずに」を除いて確かめる。TypeScript は、7のプロジェクトと6のプロジェクトの両方で、候補の順どおりの言語サーバーが答えることも確かめる。

1. セッションの途中で worktree を作り、型エラーのあるファイルをその worktree だけに置く。バックグラウンドのサブエージェントに、そのファイルの `diagnostics` を呼ばせ、worktree の内容を反映した診断が返ることを確かめる。
2. そのファイルを Edit で直して呼び直し、待たされずに「指摘なし」が返ることを確かめる。
3. 2つのファイル A と B を用意し、A が B の型を使う。A と B の両方に `inspect` を呼んだ後、B の型を Edit で変え、A の `diagnostics` に反映されることを確かめる。
4. 一度も開いていないファイル C の型を Edit で変え、C を使う A の `diagnostics` に、直後の呼び出しで反映されることを確かめる。
5. 作ったばかりのセッションで最初に `inspect` を呼び、型が欠けずに返ることを確かめる。
6. `hover`・`definition`・`implementation`・`references`・`symbols`・`workspace_symbols`・`call_hierarchy` を1回ずつ呼び、結果が返るか、言語サーバーが対応していない旨が返ることを確かめる。

## 実装者に任せること

- 結果のテキストの細かな書式。
- 偽の言語サーバーの作り。

Serena からの移行は #89 で行い、本書の範囲に含めない。
