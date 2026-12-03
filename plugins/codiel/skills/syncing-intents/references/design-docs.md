# 設計資料の更新

intent-sync で、run の変更をシステムの今の姿として `docs/intents/design/<種別>.md` へ書く。領域ファイルへの取り込みの後に、intent の `domains` の有無によらず行う。書式の正本は `<plugin-root>/references/intent-format.md` の「設計資料」のセクションである。

## 入力

- 標準の run(`state.scale` が `standard`): `<runsDir>/<slug>/design.md` と、run の差分(`git diff <baseBranch>...<branch>`)。
- 軽量の run(`state.scale` が `light`): run の差分と、intent の `## 実装方針`。
- 非機能要件だけは、intent の `## 受け入れ基準` と `## 意図的な制約`、標準の run では `design.md` で決めた目標値と方針から書く。

`scale`・`baseBranch`・`branch` は `codiel-state get --slug <slug>` で読む。state に `baseBranch` が無いときは、`capturing-intent` の手順 1 のベースブランチの解決規則で決める。その規則で人に聞くときは、`mark-ask intent-sync --slug <slug> --kind confirm` の後に聞き、答えを得たら `resume` する。

intent-sync の時点では実装が済んでいる。`design.md` や `## 実装方針` と差分が食い違うときは、差分(実装された姿)を書く。

## 種別の判定

入力を読み、run が次の変更を含む種別のファイルだけを更新する。

| 種別 | 当たる変更 |
| --- | --- |
| データモデル(`data-model.md`) | 永続化されるデータの構造の追加・変更・削除(スキーマ・マイグレーション・エンティティやモデルの定義) |
| API 一覧(`api.md`) | 外部から呼ばれる口の追加・変更・削除(ルーティング・ハンドラ・OpenAPI などの定義) |
| 画面遷移(`screen-flow.md`) | 画面の追加・削除と、画面間の遷移の変更 |
| システム構成(`architecture.md`) | コンポーネント・サービス・外部システム・インフラの構成と、それらの間の通信経路の変更 |
| シーケンス(`sequence.md`) | 複数のコンポーネントにまたがる処理の流れの追加・変更 |
| 非機能要件(`nfr.md`) | intent や `design.md` で決めた性能・可用性・セキュリティなどの目標値や方針の追加・変更 |

どの種別にも当たらない run(内部のリファクタリングなど)では、設計資料を更新しない。

## 置き場の切り替え

`.codiel/config.json` の `basicDesignDir`(無ければ `docs/design`)の下にファイルが 1 つでもあれば、設計資料は basic-design 側に書き、`docs/intents/design/` には書かない。

種別と、`basicDesignDir` の下のディレクトリの対応は次のとおりである。

| 種別 | ディレクトリ | 成果物 |
| --- | --- | --- |
| データモデル | `er/` | `.drawio`・`.html` |
| API 一覧 | `api/` | `.md` |
| 画面遷移 | `screen-flow/` | `.drawio`・`.html` |
| システム構成 | `architecture/` | `.drawio`・`.html` |
| シーケンス | `sequence/` | `.drawio`・`.html` |
| 非機能要件 | `nfr/` | `.md` |

- 手順 2〜4 の代わりに、種別のディレクトリにある成果物を編集し、run の差分が変えた箇所だけを今の姿に書き換える。
- ディレクトリに成果物が複数あるときは、run の差分に関わるものだけを直す。どれが関わるか決められなければ、人に聞く。
- 同じ名前の `.drawio` と `.html` が並ぶときは、両方を同じ内容に直す。`.html` は、埋め込まれた JSON(`design-spec`・`design-layout`)も同じ内容に直す。
- 図に要素を追加するときは、既にある要素と重ならない座標を決め、`.drawio` と `.html` で同じ座標にする。座標を決めきれないときは、人に聞く。
- 既にある `.spec.json` は編集せず、成果物の今の姿を決める元として扱わない。
- 成果物が無い種別は、basic-design プラグインのスキルで新しく作る。
  - 図の出力形式は、ほかの図の種別にある `.drawio` と `.html` の組み合わせに合わせる。図の成果物がまだ無ければ、人に聞く。
  - コミットはスキルの手順に従わず、codiel のゲート直後のコミットに含める。
  - スキルの最後にある Google Drive へのアップロードの確認は行わない。
- 人に聞くときは、`mark-ask intent-sync --slug <slug> --kind confirm` の後に聞き、答えを得たら `resume` する。

## 手順

1. 上の表で、更新する種別を決める。当たる種別が無ければ、手順 5 へ進む。
2. 種別ごとに、ファイルがあれば読み、run の差分が変えた箇所だけを今の姿に書き換える。無ければ、書式の正本どおりに新しく作る。`docs/intents/design/` が無ければ作る。
3. 書くのは、run の差分と、差分を読むのに要る既存のコードの範囲から分かることだけにする(非機能要件は上の入力から書く)。初めて作るファイルでも、既存のシステム全体を書き起こさない。初めて `nfr.md` を作るときは、この run で決まっていない分類を「未定」と書く。既にある `nfr.md` では、この run で決まった分類だけを書き換え、ほかの分類の値は消さない。
4. 変更の経緯は書かない。`## 由来` に、今回の intent のパスを `- docs/intents/YYYY-MM-DD-<slug>.md(取り込み日 YYYY-MM-DD)` の形で 1 行加える。同じ intent の行が既にあれば加えない。領域ファイルの `## 由来` と違い、改訂・削除の添え書きは付けない。
5. `.codiel/runs/<slug>/try-<n>/steps/intent-sync/report.md` の末尾に、`設計資料: <更新したパスを読点で区切る>` の 1 行を書き足す。更新しなかったときは `設計資料: 該当なし` と書く。ファイルが無ければ作る。この行は、設計資料の更新が済んだ印である。
