# 設計資料の更新

run の変更をシステムの今の姿として `docs/intents/design/<種別>.md`(切り替え条件に当たるときは `basicDesignDir` の下)へ書く。`domains` の有無によらず行い、書式は `<plugin-root>/references/intent-format.md` の「設計資料」セクションに従う。人に聞くときは `mark-ask intent-sync --slug <slug> --kind confirm` の後に聞き、回答後に `resume` する。

## 入力

- 標準の run(`state.mode` が `workflow` でなく、`state.scale` が `standard`): `<runsDir>/<slug>/design.md` と `git diff <baseBranch>...<branch>`
- 軽量の run(`state.mode` が `workflow` でなく、`state.scale` が `light`): `git diff <baseBranch>...<branch>` と intent の `## 実装方針`
- サブ intent を持つ run(`state.mode` が `workflow`): `git diff <baseBranch>...<branch>` と、サブごとの文書。標準のサブは `<runsDir>/<slug>/<サブ>/design.md`、軽量のサブはサブ intent の `## 実装方針` である。サブと `scale` は `codiel-state subs --slug <slug>` で読む。`## 由来` の行は、親 intent の行だけを書く。非機能要件では、全サブ intent の `## 受け入れ基準`・`## 意図的な制約` と、標準のサブの `design.md` の目標値と方針も読む
- 非機能要件(`nfr.md`): intent の `## 受け入れ基準`・`## 意図的な制約`、および標準の run では `design.md` の目標値と方針

`scale`・`baseBranch`・`branch` は `codiel-state get --slug <slug>` で読む(`baseBranch` が無ければ `capturing-intent` の手順1の解決規則で決める)。設計文書と差分が食い違うときは、実装された差分の姿を書く。

## 種別の判定

run が下表の変更を含む種別だけを更新し、どれにも当たらないときは更新しない。

| 種別 | 当たる変更 |
| --- | --- |
| データモデル(`data-model.md`) | 永続化されるデータ構造の追加・変更・削除(スキーマ・マイグレーション・エンティティ定義) |
| API 一覧(`api.md`) | 外部から呼ばれる口の追加・変更・削除(ルーティング・ハンドラ・OpenAPI 定義など) |
| 画面遷移(`screen-flow.md`) | 画面の追加・削除と画面間の遷移の変更 |
| システム構成(`architecture.md`) | コンポーネント・サービス・外部システム・インフラの構成と通信経路の変更 |
| シーケンス(`sequence.md`) | 複数コンポーネントにまたがる処理の流れの追加・変更 |
| 非機能要件(`nfr.md`) | intent や `design.md` で決めた性能・可用性・セキュリティなどの目標値や方針の追加・変更 |

## 置き場の切り替え

`.codiel/config.json` の `basicDesignDir`(無ければ `docs/design`)の下にファイルが1つでもあれば、設計資料は下表の `basicDesignDir` 配下の成果物に書き、`docs/intents/design/` には書かない。

| 種別 | ディレクトリ | 成果物 |
| --- | --- | --- |
| データモデル | `er/` | `.drawio`・`.html` |
| API 一覧 | `api/` | `.md` |
| 画面遷移 | `screen-flow/` | `.drawio`・`.html` |
| システム構成 | `architecture/` | `.drawio`・`.html` |
| シーケンス | `sequence/` | `.drawio`・`.html` |
| 非機能要件 | `nfr/` | `.md` |

- 手順2〜4の代わりに該当ディレクトリの成果物を編集し、run の差分が変えた箇所だけを今の姿に書き換える(複数ファイルがあって対象を絞れないときは人に聞く)。
- 同名の `.drawio` と `.html` が並ぶときは両方を同じ内容に直し、`.html` 内の埋め込み JSON(`design-spec`・`design-layout`)も揃える。図に要素を追加するときは既存要素と重ならない同じ座標を両方に設定する(座標を決めきれないときは人に聞く)。既存の `.spec.json` は編集せず入力にもしない。
- 成果物が無い種別は、上表のディレクトリと成果物の形式(`.drawio`・`.html`・`.md`)で新規に作る。図の出力形式は他の図の種別にある `.drawio`・`.html` の組み合わせに合わせる(図の成果物がまだ無ければ人に聞く)。その形式の設計資料を作るスキルがセッションで使えれば使ってよいが、コミットはゲート通過直後のコミットに含め、外部ストレージへのアップロード確認は行わない。

## 手順

1. 「種別の判定」の表で更新する種別を決める。当たる種別が無ければ手順5へ進む。
2. 種別ごとに既存ファイルがあれば run の差分が変えた箇所だけを書き換え、無ければ書式の正本どおりに新規作成する(`docs/intents/design/` が無ければ作る)。
3. 書く範囲は run の差分とそれを読むのに必要な既存コードから分かる範囲に限る(新規作成でも既存システム全体を書き起こさない)。`nfr.md` を新規作成するときは未決定の分類を「未定」とし、既存の `nfr.md` では今回決まった分類だけを書き換えて他は保つ。
4. 変更の経緯は書かず、`## 由来` に `- docs/intents/YYYY-MM-DD-<slug>.md(取り込み日 YYYY-MM-DD)` を1行追加する(同じ intent の行が既にあれば追加せず、改訂・削除の添え書きも付けない)。
5. `.codiel/runs/<slug>/try-<n>/steps/intent-sync/report.md` の末尾に `設計資料: <更新したパスを読点で区切る>`(更新しなかったときは `設計資料: 該当なし`)を1行追記する(ファイルが無ければ作る)。
