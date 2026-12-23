# metatron CLI の使い方

```bash
metatron-run metatron.mjs <subcommand> [options]
```

`metatron-run` が見つからないときは、`node "<cli.path>" <subcommand>` で呼ぶ。`<cli.path>` は、SessionStart の案内文か deny hook の拒否メッセージに載る `scripts/metatron.mjs` の絶対パス(`get config` の出力の `cli.path` と同じ値)をそのまま使う。インストール先を推測して組み立てない。

## サブコマンド

| サブコマンド | 種別 | 返すもの |
| --- | --- | --- |
| `get config` | 読 | `docRoot`・文書の絶対パス・既定値を適用した理由・正本へ移す候補(`migrationCandidates`)・挙げたフォルダの文書と存在の有無(`folderArchitectures`)・CLI の絶対パス(`cli.path`)と起動コマンド(`cli.command`)・入力書式 |
| `get architecture [--section <見出し>]` | 読 | 全文と見出し一覧と行数(`lineCount`・`lineLimit`)、または指定セクションの本文。全文の行数が `lineLimit` を超えると `warnings` に 1 行が加わる |
| `get domains` | 読 | `metatron:domains` を構造化したもの。読めないときは理由 |
| `scan` | 読 | コードベース解析の事実 |
| `diff-architecture` | 読 | `scan` と現行 ARCHITECTURE の乖離候補(`findings`)と、技術スタックとコマンドの定義が置かれうるファイルの一覧(`sources`)。残った旧見出し(`## レイヤー構造`・`## ディレクトリ構成と責務`・`## 保護パス`・`## ADR 一覧`)は、見出しごとに移し先を載せた `legacy_section` の所見として返す |
| `stage-architecture --input <path>` | 段階 | diff と `stagingId` と書き込み後の行数(`lineCount`・`lineLimit`)。書き込みはしない。行数が `lineLimit` を超えると `warnings` に 1 行が加わる |
| `commit-architecture --staging-id <id>` | 書 | `stagingId` を消費して ARCHITECTURE へ書き込む |
| `init-config` | 書 | `metatron.config.json` が無ければ `{ "version": 1 }` で作る。作ったか(`configCreated`)を返す |
| `move-architecture --from <path>` | 書 | 承認後に移す候補の文書を正本の `ARCHITECTURE.md` へ移す。`paths.architecture` に挙げていた文書なら、そこから外したか(`configUpdated`)も返す |
| `check` | 検査 | ARCHITECTURE の `metatron:checks` の定義を実行し、違反(`violations`)を返す。終了コードで結果を返す |

## 対象の文書

`get architecture`・`get domains`・`scan`・`diff-architecture`・`stage-architecture`・`commit-architecture`・`check` は、`--architecture <path>` で対象の文書を選ぶ。

- `<path>` には docRoot からの相対パスを渡す。受け付けるのは、ルートの `ARCHITECTURE.md` と、`get config` の `folderArchitectures` に載った文書だけである。
- 省くとルートの `ARCHITECTURE.md` を対象にする。
- 受け付けない文書は `unknown_architecture` で拒否される。読み取り系は exit 0、`stage-architecture`・`commit-architecture`・`check` は exit 2 で終わる。
- 文書かそのフォルダの実体が docRoot の中に無いとき、または文書が通常のファイルでないときは、`outside_root` で拒否され、本文は返らない。読み取り系は exit 0、`stage-architecture`・`commit-architecture` は exit 1、`check` は exit 2 で終わる。
- `outside_root` で拒否された文書は、Read などで直接読まず、外を指すシンボリックリンクかフォルダになっていることをユーザーへ伝える。
- `get config` の `exists` は、docRoot の中の文書が存在するかだけを示し、読めるかは問わない。外を指す文書では false になる。`architecture.outside` か `folderArchitectures[].outside` が true の文書は、未作成や移動の候補として扱わず、同じくユーザーへ伝える。
- フォルダの文書の `scan`・`diff-architecture`・`check` は、その文書のあるフォルダを基準に走査し、パスと glob を解決する。
- `commit-architecture` の書き込み先は staging が決める。`--architecture` を渡したときは、staging の書き込み先と違えば `architecture_mismatch` で拒否される。

## 入出力の規約

- 出力は常に JSON を stdout へ返す。人間向けの補足と警告は stderr へ出る。判断は stdout の JSON だけで行う。
- `check` は検査の層で、違反なしで exit 0、違反ありで 1、定義や走査の問題で 2、内部エラーで 3 を返す。書式と判定は `check-format.md` に従う。
- 読み取り系は常に exit 0 で終わる。読めなかったことも `ok: false` と `error` を持つ JSON で返るため、exit code で読み取りの成否を判定しない。
- 読み取り系の `error: "not_created"` は「文書が未作成」という事実であって異常ではない。
- 書き込み系は成功で exit 0、拒否・失敗で非 0 で終わる。理由は JSON の `error` に入る。
- 非 0 は 1(内容の拒否)と 2(呼び出し方の誤り。サブコマンド不明・必須オプション欠落・入力を読めない)に分かれる。
- 書き込み系が非 0 で終わったとき、対象ファイルは 1 バイトも変わっていない。書き込みの途中で失敗しても同じである。例外は `move-architecture` の `config_write_failed` と `source_remove_failed` で、このとき文書は正本へ写っている(`written: true`)。
- ただし `commit-architecture` が `write_failed` で終わったとき、その staging は消費済みになっている。`stage-architecture` からやり直す。
- `lock_timeout` が返ったときは、同じ文書へ書く別プロセスの完了を待って再実行する。ロックファイルを手で消さない。

## 長い入力の渡し方

`--input <path>` を取るサブコマンドには、入力 JSON を一時ファイルへ書いてからそのパスを渡す。一時ファイルは Write ツールで作る。

- 引数へ本文を直接埋めない。引用符・バッククォート・`$`・改行がシェルで解釈されて壊れる。
- ヒアドキュメントで stdin へ流さない。終端トークンが本文に現れたときとインデントの扱いで壊れる。
- Write ツールで書けばファイルの書き込みがシェルを通らず、CLI に渡るのはパス 1 個だけになる。
- 置き場は OS の一時ディレクトリとする。CLI は読み取り後に削除しない。

## 書き込み系の入力

### stage-architecture

```json
{ "sections": [{ "heading": "ディレクトリ構成", "body": "..." }], "reason": "更新の理由" }
```

- `heading` は ARCHITECTURE の見出しキーのいずれか。一覧は `get config` の `inputSchemas["stage-architecture"].headings` から取る。未知の見出しは拒否される。
- 許可リストに無い見出し(残った旧見出しと `## ADR 一覧` を含む)は、本文の差し替えが `unknown_heading` で拒否される。削除だけを受け付ける。旧見出しのときは、`message` に本文の移し先が載る。
- `body` は見出し行を含まない本文。同じ `heading` を 2 回書くと拒否される。
- 差し替えた後の全文に閉じていないフェンスがあれば `unclosed_fence`、読めない `metatron:domains` ブロックがあれば `invalid_domains`、読めない `metatron:checks` ブロックがあれば `invalid_checks`(どちらも変更前から読めない文書では拒否しない)で拒否される。
- `reason` は任意。
- 最後のセクションを削除または差し替えると、文書の末尾の空行を除き、改行を 1 つにそろえる。削除では、新しく最後になるセクションの末尾の空行も消える。それ以外の変更では、指定していないセクションのバイト列は変わらない。

セクションを消すときは `body` の代わりに `remove: true` を書く。

```json
{ "sections": [{ "heading": "規約", "remove": true }], "reason": "規約は CLAUDE.md へ移した" }
```

- `remove: true` と `body` を同時に指定すると拒否される。削除では `body` を書かない。
- 削除は見出し許可リストの制限を受けない。許可リストから外した見出しのセクションも消せる。
- 対象ファイルに当該セクションが無いときは `section_not_found` で拒否される。何も起きなかったことを成功として返さない。

### init-config

入力 JSON を持たない。オプションも取らない。

- `metatron.config.json` が無いときだけ `{ "version": 1 }` で作る。既存の設定は上書きしない。
- codiel はこのファイルの有無で metatron の利用を判定する。

### move-architecture

入力 JSON を持たない。`--from` に移す文書の docRoot からの相対パスを渡す。

- 移せるのは `get config` の `migrationCandidates` に載った文書だけである。それ以外は `not_a_candidate` で拒否される。
- 候補でも、移す元の拡張子が `.md` でないときは `not_markdown` で拒否される。
- 正本の `ARCHITECTURE.md` が既にあるときは `architecture_exists` で拒否される。中身を突き合わせて 1 つにまとめてから、移す元を消す。
- 移す元の中身を正本へ写してから、元を消す。元が symlink のときはリンク先の中身を写す。リンク先が docRoot の中の通常のファイルでないときは `source_outside_root` で拒否される。
- 移した文書を `paths.architecture` に挙げていたときは、そこから外す。外した後に空になった `paths.architecture` と `paths` は消す。字下げは元の設定ファイルに合わせる。未知の `version` の設定は書き換えない。
- 写した後に元を消せなかったときは `source_remove_failed` で、設定の書き換えだけが失敗したときは `config_write_failed` で終わる。どちらも文書は正本へ写っている。`get config` を実行し直し、残った元の文書か `paths.architecture` の要素をユーザーに示す。
- 成功の出力の `warnings` は、移した後の設定で取り直したものである。設定を書き換えられず、移した元が `paths.architecture` に残ったときは `stillListed` が `true` になる。
- `--from` が無いときは、呼び出し方の誤りとして exit 2 で終わる。
- 実行の前に、移す元と移す先を示してユーザーの承認を得る。尋ね方は `asking-the-user.md` に従う。

## stage から commit の 2 段階

ARCHITECTURE の書き込みは 2 段階で行う。

`stage-architecture` と `commit-architecture` は、`updating-architecture` か `capturing-architecture` のスキルの手順の中で実行する。スキルの外で更新が要るときは、Skill ツールで `updating-architecture` を起動してから実行する。

1. ユーザーの承認を得た文面を `stage-architecture` に渡し、`stagingId` と diff を得る。
2. diff を承認された文面と照合する。
3. `commit-architecture --staging-id <id>` を実行して書き込む。

`commit-architecture` が受けるのは `stage-architecture` の staging である。

### stage が返す diff

| フィールド | 内容 |
| --- | --- |
| `diff.unified` | unified 形式の差分。差分が無いときは空文字列。省略されたときは案内文だけが入る |
| `diff.truncated` | 行数が上限を超えて `diff.unified` を省略したかどうか |
| `diff.truncatedReason` | 省略の理由。省略していなければ `null` |
| `diff.beforeLines` / `diff.afterLines` | 変更前・変更後の行数 |
| `diff.maxLines` | 省略の判定に使った上限行数 |
| `diff.sections` | 変更対象セクションごとの `heading` / `mode` / `before` / `after` / `subsections`。`before` / `after` は省略が起きたときも完全な本文が入る |
| `diff.sections[].subsections` | `###` の小見出しごとの `heading` / `before` / `after` / `changed` / `unified` / `truncated`。`heading` が `null` の要素は最初の小見出しより前の本文である。小見出しの分け方・名前・並び(冒頭の散文の有無を含む)が変わるセクション、小見出しの無いセクション、どの要素にも出ない空行の差は、セクション全体を `heading` が `null` の要素 1 つで返す |

### 承認した文面との照合

ユーザーの承認は、`stage-architecture` の前に草案の小見出しごとに得る。`stage-architecture` に渡すのは、承認された文面だけとする。

- `body` は、小見出しごとの本文を `### <見出し>` の行に続けてつなげて作る。小見出しの間は空行 1 つで区切る。変えない小見出しと最初の小見出しより前の本文も、現行のまま入れる。
- 否認された単位には現行の本文を使う。新しく足す単位が否認されたときは、その単位を入れない。
- 単位がすべて否認されたセクションは、`sections` から外す。
- `remove: true` は、削除を承認されたセクションにだけ使う。
- 承認した単位が 1 つも無いときは、stage せずに書き込みをやめる。

`stage-architecture` が返したら、`diff.sections` のセクションごとに次の 3 点を確かめる。本文の先頭と末尾の空行の違いは無視する。

- 承認された単位を持つセクションである。
- `before` が、承認を求めたときの現行の本文と一致する。新しく足すセクションでは `null` である。
- `after` が、承認された文面と現行のまま残す部分をつないだ本文と一致する。削除を承認されたセクションでは `null` である。

続けて、承認された単位と削除がすべて、`changed` が `true` の要素か、それを含むセクション全体の要素に現れていることを確かめる。現れていないものがあれば、`sections` を組み直して stage し直し、もう一度照合する。

承認された単位がすべて現れ、すべてのセクションが 3 点を満たせば、承認を取り直さずに `commit-architecture` を実行する。どれかを満たさないセクションは一致しないものとして扱い、そのセクションだけを次のとおり示して承認を得る。

- 示すのは `diff.sections[].subsections` のうち `changed` が `true` の要素である。要素ごとに、何が変わるかの 1 行の要約、diff、承認の順で 1 メッセージに示す。尋ね方は `asking-the-user.md` に従う。
- diff は要素の `unified` を、バッククォート 4 つの ````diff のコードブロックに全文書き写す。文書のコードブロックの閉じ行で、3 つのフェンスが途中で閉じる。
- 要素の `truncated` が `true` のときは、`unified` の代わりに `before` / `after` を、それぞれバッククォート 4 つのコードブロックに全文書き写す。
- `heading` が `null` の要素は、セクション名に「(冒頭)」を付けて示す。セクションの唯一の要素なら、セクション名だけで示す。
- 省略されたまま承認を求めない。`diff.unified` と `diff.truncated` は提示に使わない。
- 否認されたら、その要素を `before` に戻して stage し直し、もう一度照合する。
- 書き込むのは最後に stage した `stagingId` だけで、それより前の `stagingId` は使わない。

`warnings` に行数以外の警告があるときは、照合が一致しても、書き込む前に警告を示してこのまま書き込んでよいかを尋ねる。

対象セクションの外の書式の変更(新規作成時のタイトル行・セクションの間の空行・文書末尾の空行)は、`diff.sections` に出ない。

### 保証されるもの

機械的に保証されるのは次の 5 点だけである。

1. diff を計算せずに書き込むことはできない。`commit-architecture` は `stagingId` 無しでは失敗する。
2. staging は単回使用かつ有効期限つき(既定 30 分)である。使い回しと古い案の遅延適用ができない。
3. stage 後に対象ファイルが変化していたら、commit は `file_changed` で失敗する。
4. staging レコードを書き換えて commit すると `tampered` で失敗する。レコードは自身の内容ハッシュ(`recordHash`)を持ち、commit の前に再計算して照合する。`nextContent` だけ・`targetPath` だけ・`expiresAt` だけの差し替えは、いずれも書き込みに至らない。
5. 消費の印は書き込みの**前**に付く。印を保存できなかった commit は `staging_unavailable` で失敗し、対象ファイルは 1 バイトも変わらない。変更前後が同一の stage(no-op)でも、同じ `stagingId` が 2 度書き込みに至ることはない。

### 保証されないもの

保証されないのは次の 3 点である。

1. **人間が実際に diff を見て承認したか。** CLI は承認の有無を判定できない。`stage-architecture` が exit 0 で返ったことを承認と読み替えない。承認された文面との一致を確かめるまで `commit-architecture` を実行しない。
2. **`recordHash` まで整合的に打ち直した改変。** 同じユーザー権限で動くプロセスは正しい `recordHash` を計算できるため、検知できない。`recordHash` の照合が捕まえるのは、偶発的な破損と CLI を経由しない書き換えまでである。staging の内容を変えるときは、保存されたレコードを直接編集せず `stage-architecture` からやり直す。
3. **commit が失敗した staging を再実行できること。** 消費の印を付けた後に書き込みが失敗すると、その staging は消費済みのまま残る。`write_failed` で失敗した `stagingId` を再実行しない。`stage-architecture` からやり直す。

staging の保存先は `<tmpdir>/metatron-staging/<プロジェクトパスのハッシュ>/<id>.json` であり、プロジェクト内には置かれない。
