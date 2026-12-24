# metatron CLI の使い方

```bash
metatron-run metatron.mjs <subcommand> [options]
```

`metatron-run` が見つからないときは、`node "<cli.path>" <subcommand>` で呼ぶ。`<cli.path>` は、SessionStart の案内文に載る `scripts/metatron.mjs` の絶対パス(`get config` の出力の `cli.path` と同じ値)をそのまま使う。インストール先を推測して組み立てない。

## サブコマンド

| サブコマンド | 種別 | 返すもの |
| --- | --- | --- |
| `get config` | 読 | `docRoot`・管理する文書の名前(`document`)と絶対パス(`architecture`)・既定値を適用した理由・正本へ移す候補(`migrationCandidates`)・挙げたフォルダの文書と存在の有無(`folderArchitectures`)・CLI の絶対パス(`cli.path`)と起動コマンド(`cli.command`) |
| `get architecture [--section <見出し>]` | 読 | 全文と見出し一覧と行数(`lineCount`・`lineLimit`)、または指定セクションの本文。`document` が `ARCHITECTURE.md` のとき、全文の行数が `lineLimit` を超えると `warnings` に 1 行が加わる |
| `get domains` | 読 | `metatron:domains` を構造化したもの。読めないときは理由 |
| `scan` | 読 | コードベース解析の事実 |
| `diff-architecture` | 読 | `scan` と管理する文書の乖離候補(`findings`)と、技術スタックとコマンドの定義が置かれうるファイルの一覧(`sources`)。見出しが書式のどの役割に当たるかと、無いセクションは判定しない |
| `init-config [--document <名前>]` | 書 | `metatron.config.json` が無ければ作り、`--document` があれば管理する文書を設定する。作ったか(`configCreated`)、書いたか(`written`)、管理する文書(`document`)を返す |
| `move-architecture --from <path>` | 書 | 承認後に移す候補の文書を正本の `ARCHITECTURE.md` へ移す。`paths.architecture` に挙げていた文書なら、そこから外したか(`configUpdated`)も返す |
| `check` | 検査 | 管理する文書の `metatron:checks` の定義を実行し、違反(`violations`)を返す。終了コードで結果を返す |

## 対象の文書

`get architecture`・`get domains`・`scan`・`diff-architecture`・`check` は、`--architecture <path>` で対象の文書を選ぶ。

- `<path>` には docRoot からの相対パスを渡す。受け付けるのは、管理する文書(`get config` の `architecture.relative`)と、`get config` の `folderArchitectures` に載った文書だけである。
- 省くと管理する文書を対象にする。
- 受け付けない文書は `unknown_architecture` で拒否される。読み取り系は exit 0、`check` は exit 2 で終わる。
- 文書かそのフォルダの実体が docRoot の中に無いとき、または文書が通常のファイルでないときは、`outside_root` で拒否され、本文は返らない。読み取り系は exit 0、`check` は exit 2 で終わる。
- `outside_root` で拒否された文書は、Read などで直接読まず、外を指すシンボリックリンクかフォルダになっていることをユーザーへ伝える。
- `get config` の `exists` は、docRoot の中の文書が存在するかだけを示し、読めるかは問わない。外を指す文書では false になる。`architecture.outside` か `folderArchitectures[].outside` が true の文書は、未作成や移動の候補として扱わず、同じくユーザーへ伝える。
- フォルダの文書の `scan`・`diff-architecture`・`check` は、その文書のあるフォルダを基準に走査し、パスと glob を解決する。

## 入出力の規約

- 出力は常に JSON を stdout へ返す。人間向けの補足と警告は stderr へ出る。判断は stdout の JSON だけで行う。
- `check` は検査の層で、違反なしで exit 0、違反ありで 1、定義や走査の問題で 2、内部エラーで 3 を返す。書式と判定は `check-format.md` に従う。
- 読み取り系は常に exit 0 で終わる。読めなかったことも `ok: false` と `error` を持つ JSON で返るため、exit code で読み取りの成否を判定しない。
- 読み取り系の `error: "not_created"` は「文書が未作成」という事実であって異常ではない。
- 書き込み系は成功で exit 0、拒否・失敗で非 0 で終わる。理由は JSON の `error` に入る。
- 非 0 は 1(内容の拒否)と 2(呼び出し方の誤り。サブコマンド不明・必須オプション欠落)に分かれる。
- 書き込み系が非 0 で終わったとき、対象ファイルは 1 バイトも変わっていない。書き込みの途中で失敗しても同じである。例外は `move-architecture` の `config_write_failed` と `source_remove_failed` で、このとき文書は正本へ写っている(`written: true`)。

## 書き込み系のサブコマンド

### init-config

`--document` に管理する文書の名前(`ARCHITECTURE.md`・`CLAUDE.md`・`AGENTS.md`)を渡す。省いてもよい。

- `metatron.config.json` が無いときは `{ "version": 1 }` で作り、`--document` の値があれば加える。
- 設定があるときは、`--document` の値だけを書き、ほかのキー・字下げ・改行コードを保つ。1 行に書いた配列やオブジェクトは、複数行に整形される。`--document` を省くか、既に同じ値なら書き換えない。
- 3 つの名前のほかの値は `invalid_option` で拒否される。
- `--document` を付けたとき、設定が JSON として読めない、トップレベルがオブジェクトでない、`version` が未知、実体が docRoot の中の通常のファイルでないときは `invalid_config` で拒否される。設定を直してからやり直す。
- codiel はこのファイルの有無で metatron の利用を判定する。

### move-architecture

`--from` に移す文書の docRoot からの相対パスを渡す。

- 移せるのは `get config` の `migrationCandidates` に載った文書だけである。それ以外は `not_a_candidate` で拒否される。
- 候補でも、移す元の拡張子が `.md` でないときは `not_markdown` で拒否される。
- `docRoot` の `CLAUDE.md` か `AGENTS.md` が移す元へのリンクのときは `source_linked` で拒否される。リンクを通常のファイルに置き換えてからやり直す。
- 正本の `ARCHITECTURE.md` が既にあるときは `architecture_exists` で拒否される。中身を突き合わせて 1 つにまとめてから、移す元を消す。
- 移す元の中身を正本へ写してから、元を消す。元が symlink のときはリンク先の中身を写す。リンク先が docRoot の中の通常のファイルでないときは `source_outside_root` で拒否される。
- 移した文書を `paths.architecture` に挙げていたときは、そこから外す。外した後に空になった `paths.architecture` と `paths` は消す。字下げは元の設定ファイルに合わせる。未知の `version` の設定は書き換えない。
- 写した後に元を消せなかったときは `source_remove_failed` で、設定の書き換えだけが失敗したときは `config_write_failed` で終わる。どちらも文書は正本へ写っている。`get config` を実行し直し、残った元の文書か `paths.architecture` の要素をユーザーに示す。
- 成功の出力の `warnings` は、移した後の設定で取り直したものである。設定を書き換えられず、移した元が `paths.architecture` に残ったときは `stillListed` が `true` になる。
- `--from` が無いときは、呼び出し方の誤りとして exit 2 で終わる。
- 実行の前に、移す元と移す先を示してユーザーの承認を得る。尋ね方は `asking-the-user.md` に従う。

## 文書への書き込み

`updating-architecture` と `capturing-architecture` のスキルは、管理する文書とフォルダの文書を、次の手順で通常の編集ツールを使って書く。`ARCHITECTURE.md` の更新がスキルの外で要るときは、Skill ツールで `updating-architecture` を起動してから書く。

ユーザーの承認は、書く前に草案の小見出しごとに得る。承認された単位が 1 つも無いときは、文書に触れず、スキルの次の手順へ進む。

1. `mktemp` で docRoot の外に一時ファイルを作り、書く前の文書を写す。文書が無いときは空のまま使う。
2. 承認された文面だけを、Edit で該当する行に書く。文書が無いときは Write で作る。
3. `diff -u <一時ファイル> <文書>` で、承認された文面のほかに変わった行が無く、承認された文面がすべて入ったことを確かめる。差分があると終了コード 1 で返るが、失敗ではない。
4. `get architecture` の `warnings` に、閉じていないコードフェンスの警告が無く、`headings` に文書の `##` の見出しがすべて載ることを確かめる。見出しが欠けていれば、その前のコードフェンスが閉じていない。
5. `metatron:domains` のブロックがある文書では `get domains`、`metatron:checks` のブロックがある文書では `check` を実行し、ブロックを読めることを確かめる。`check` が返す違反と `no_match` は書式の誤りに当たらない。
6. 誤りがあれば直し、3 から確かめ直す。確かめ終えたら一時ファイルを消す。

- 対象がフォルダの文書のときは、4 と 5 のサブコマンドに `--architecture <対象の相対パス>` を付け、`get architecture` の `path` が書いた文書と一致することを確かめる。
- 自分が承認の範囲を越えて書いた差分が見つかったら、一時ファイルの内容を使い、文書の該当行を書く前の状態に戻す。一時ファイルは変えない。
- 自分が書いた覚えの無い変更は、他の人が書いた可能性があるので戻さず、ユーザーに示して扱いを尋ねる。
- 誤りを直した文面が承認された内容と変わるときは、書く前に承認を取り直す。
- 書く前から読めないブロックと閉じていないフェンスは、勝手に直さず、ユーザーに示して直すかを尋ねる。
- 新しく作った文書のタイトル行と末尾の改行、自分が書いたセクションの前後の空行は、承認を取り直さずに整えてよい。既にある文書のタイトル行と、ほかの空行は変えない。
