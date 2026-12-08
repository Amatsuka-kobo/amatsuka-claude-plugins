# intent 共通規律

`capturing-intent` と `orchestrating-runs` に適用する。経路の選択はグレースフルデグラデーションとし、承認ゲートと外部公開行為(起票・ラベル付与)の明示承認はフェイルクローズドとする。

- 使えない経路はエラーで止めず選択肢から外し、理由と有効化方法を1行添えて畳む。残った経路の承認は省略しない。
- 停止するときは理由と次にユーザーが取る行動を伝えて終える。

## 畳む経路の対応表

| 条件 | 畳む経路 | 添える案内 |
| --- | --- | --- |
| `isGitRepo: false` | Issue 経路と作業ブランチ作成 | intent 文書はカレントディレクトリ基準の保存先を絶対パスで示し、確認を得て保存する |
| `repoSlug: null` | Issue 経路 | remote 未設定または GitHub 以外である旨 |
| `ghInstalled: false` | Issue 経路(GitHub 操作系 MCP ツールが使えればそちらを使い畳まない) | `gh` の導入 |
| `ghAuthenticated: false` | 同上 | `gh auth login` で Issue 起票が使える旨 |
| 利用可能スキルに `issue-craft` が無い | 委譲(下の「自前起票」に切り替える) | なし |
| `blankIssuesEnabled: false` かつ `templates` が非空 | なし | 自前起票でテンプレートと衝突するときは衝突内容を示して3択でユーザーに選ばせる |
| metatron 未導入 | なし | なし |
| 利用可能ツールに `mcp__plugin_codiel_raguel__*` が無い | なし | `/codiel:run` は Raguel MCP が無いと開始しない旨 |

## 畳んだことの報告

畳んだ経路があるときは、無言で選択肢を減らさず、理由と使えるようにする方法を1行で報告する。

## 自前起票

Issue 本文を一時ファイルに書き、`gh issue create --title "<title>" --body-file <一時ファイル>`(`capturing-intent` の手順5の (2) で `codiel` ラベルがあれば `--label codiel` を追加)で起票する。

## 失敗時

生のエラーと処理済みの範囲(intent 文書が保存済みならそこから再実行できる旨を含む)をそのままユーザーに報告し、リトライや代替手段への切り替えをせず指示を待つ(`codiel` ラベルの作成・付与の失敗だけは `capturing-intent` の手順5の (2) に従う)。
