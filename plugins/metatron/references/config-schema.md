# metatron.config.json のスキーマとパス解決規則

## 設定ファイル

| 項目 | 値 |
| --- | --- |
| ファイル名 | `metatron.config.json` |
| 置き場 | `docRoot` 直下 |
| 形式 | JSON |
| 存在の要否 | 任意 |

設定ファイルが無いときは全項目を既定値として扱う。「設定ファイルが無い」はエラーではなく、ユーザーへの報告対象でもない。

## スキーマ

```json
{
  "version": 1,
  "document": "ARCHITECTURE.md",
  "paths": {
    "architecture": ["packages/app/ARCHITECTURE.md"]
  },
  "injection": {
    "excludeAgentTypes": ["chat-history:chat-recorder"]
  }
}
```

| キー | 型 | 既定値 | 意味 |
| --- | --- | --- | --- |
| `version` | number | `1` | スキーマバージョン |
| `document` | string | `ARCHITECTURE.md` | 管理する文書。`ARCHITECTURE.md`・`CLAUDE.md`・`AGENTS.md` のどれか |
| `paths.architecture` | string または string の配列 | 無し | ルートとは別にフォルダごとに置く ARCHITECTURE のパス |
| `injection.excludeAgentTypes` | string の配列 | `[]` | SubagentStart で本文を注入しないサブエージェントの `agent_type` |

`injection.excludeAgentTypes` が空でない文字列の配列でなければ、理由を `warnings` へ積んで空の一覧として扱う。各要素は前後の空白を除き、SubagentStart の入力の `agent_type` と大文字小文字を区別して完全一致で照合する。プラグインのエージェントは `<プラグイン名>:<エージェント名>` の形で書く。

未知キーは無視する。`$schema` が書かれていても未知キーとして無視する。廃止したキーの `paths.gotchas`・`injection.enabled`・`injection.maxChars` も未知キーと同じく、警告を出さずに無視する。この規則により、`paths` にキーを足しても、そのキーを知らない他プラグインの config 実装は追随を要さない。

## 管理する文書(document)

管理する文書(正本)は、`docRoot` 直下にある `document` の名前のファイルである。

- 名前は大文字と小文字を区別する。3 つの名前のほかの値は、理由を `warnings` へ積んで `ARCHITECTURE.md` として扱う。
- `CLAUDE.md` か `AGENTS.md` のとき、`paths.architecture` は無視し、移動を促す警告も出さない。`paths.architecture` が空(未設定・空文字列・空の配列)でなければ、無視したことを `warnings` へ 1 件積む。
- 行数の目安の警告は、`ARCHITECTURE.md` のときだけ出す。

本文が届く範囲は、選んだ文書で変わる。`ARCHITECTURE.md` の本文は metatron の hook が注入し、ほかの 2 つは各ハーネスが自分で読む。

| ハーネス | `ARCHITECTURE.md` | `CLAUDE.md` | `AGENTS.md` |
| --- | --- | --- | --- |
| Claude Code | metatron を入れた人に届く。サブエージェントにも届く | 届く。組み込みの Explore と Plan には届かない | 下の条件に当たらなければ届く。組み込みの Explore と Plan には届かない |
| Codex CLI | metatron を入れた人に届く | 既定では届かない | 届く |
| Grok Build | metatron を入れた人に届く | 届く | 届く |

### AGENTS.md が読まれない条件

Claude Code は、`docRoot` か、その上のどれかのディレクトリに `CLAUDE.md`・`.claude/CLAUDE.md`・`CLAUDE.local.md` のどれかがあると、`AGENTS.md` を読まない。

- 利用者個人の `~/.claude/CLAUDE.md` は数えない。
- `docRoot` の `CLAUDE.md` が `@AGENTS.md` で取り込んでいれば読む。
- `docRoot` の `CLAUDE.md` が `AGENTS.md` と同じ実体(一方がもう一方へのリンク)なら、内容は届く。条件に当たらないものとして扱い、`@AGENTS.md` の行を加えない。
- 利用者が Claude Code の「Project instructions」の設定を変えていると、この条件も変わる。
- 2.1.277 より前の Claude Code は、取り込みが無ければ読まない。

## 壊れた設定の扱い

「壊れた JSON」は次の 2 つを指す。

- JSON として解析できない。
- 解析できるが、トップレベルがオブジェクトでない(配列・`null`・数値・文字列)。

- 壊れた JSON のときは全項目を既定値として扱い、理由を `warnings` へ積む。例外は投げない。
- `version` が `1` 以外のときは全項目を既定値として扱い、警告を 1 行添える。
- 個々のキーの型不整合は壊れた JSON に含めない。その項目だけを既定値へ落として理由を積む。
- `paths` がオブジェクトでないときは、その配下の項目だけを既定値へ落とす。
- 設定ファイルが存在するのに読めなかったときは、全項目を既定値として扱い理由を積む。
- 設定ファイルの実体が docRoot の中の通常のファイルでないとき(外を指す symlink など)は、読まずに全項目を既定値として扱い、理由を 1 行積む。

## ルート解決(docRoot)

開始ディレクトリから上方向に探索し、最初に見つかったものを `docRoot` とする。

1. `metatron.config.json` を持つ最も近い祖先ディレクトリ(git の toplevel まで。toplevel より上は見ない)
2. 無ければ `git rev-parse --show-toplevel` の出力
3. それも無ければ開始ディレクトリ

細目は次のとおり。

- 開始ディレクトリは、引数が与えられていればその値、無ければ `process.cwd()` とする。
- 探索を始める前に、開始ディレクトリを `fs.realpathSync` で実体パスへ解決する。解決できないときは解決前のパスをそのまま使う。
- 探索は開始ディレクトリ自身を候補に含める。真の親から始めない。
- 開始ディレクトリに `metatron.config.json` があれば、git を実行せずにそこを `docRoot` とする。
- 段 1 の探索は、段 2 の git の toplevel に達したら打ち切る。toplevel 自身は候補に含める。git 管理外なら、ファイルシステムのルートに達したら打ち切る。親リポジトリの中に置いた worktree が、親の設定ファイルを拾わないためである。
- リポジトリの外(ワークスペースの直下など)に置いた設定ファイルと、ネストした独立リポジトリの外側に置いた設定ファイルは拾わない。設定ファイルは、文書を置くリポジトリの中に置く。
- git の実行が失敗したときは、段 1 の探索を、`.git`(ディレクトリかファイル)を持つディレクトリに達したところで打ち切る。そのディレクトリ自身は候補に含める。
- 段 2 は必ず `git rev-parse --show-toplevel` を実行して得る。`.git` の祖先探索で代替しない。
- git の実行が失敗したときは、原因を区別せず段 3 へ進む。git 未インストール・git 管理外・その他の非 0 終了・タイムアウトのいずれも「無かった」として扱い、例外を外へ投げない。
- 解決結果はキャッシュしない。呼ばれるたびに解決し直す。

## パス解決

- `paths.architecture` が文字列なら要素 1 つの配列として扱い、要素ごとに `docRoot` からの相対パスとして解決する。
- 判定の前に区切り文字を `/` へ正規化する。
- 絶対パスは拒否する。POSIX の先頭 `/`、Windows のドライブレター、UNC のいずれも絶対パスとみなす。
- `..` で `docRoot` の外へ出るパスは拒否する。`docRoot` 自身を指すパスも拒否する。
- 空文字列と文字列でない値は拒否する。
- ファイル名が `ARCHITECTURE.md` でない要素は拒否する。
- 拒否した要素だけを捨て、理由を `warnings` へ積む。他の要素は捨てない。
- `docRoot` 直下の `ARCHITECTURE.md` と同じパスの要素と、重複した要素は捨てる。警告は積まない。

## 移動を促す警告

`document` が `ARCHITECTURE.md` で、次のどちらかに当たる文書があれば、`/metatron:update` で正本へ移すよう促す警告を `warnings` へ 1 件積む。当たる文書が複数あっても 1 件にまとめる。

- `docs/ARCHITECTURE.md` のファイルがあり、`paths.architecture` に挙げていない。未設定・無効な値・壊れた設定はどれも「挙げていない」に当たる。`docs/ARCHITECTURE.md` が正本か挙げた文書と同じ実体(それらを指すリンクなど)のときは当たらない。
- 正本のファイルが無く、`paths.architecture` に挙げた文書のファイルがある。ファイル名が `CLAUDE.md`・`AGENTS.md`・`CLAUDE.local.md` の要素は、大文字と小文字によらず当たらない。

## 既定パス

| 文書 | 既定パス | 基準 |
| --- | --- | --- |
| 管理する文書(正本) | `ARCHITECTURE.md` | `docRoot`。`document` で名前を選ぶ |
| intent 文書 | `docs/intents/YYYY-MM-DD-<slug>.md` | `repoRoot`(git ルート)。設定を持たない |
| 持続層 | `docs/intents/domains/<領域>.md` | `repoRoot`(git ルート)。設定を持たない。置き場の正本は codiel `references/intent-format.md` |

`docRoot` は設定ファイルの位置で変わる。管理する文書の絶対パスを参照するときは `get config` の出力から取る。
