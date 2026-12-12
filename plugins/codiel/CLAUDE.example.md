# CLAUDE.md

<!-- 記入ガイド
このファイルの「## Codiel」セクションは、Codiel ハーネス(`.codiel/` 配下・run の状態管理・
変更ごとの intent 文書)の置き場の地図・入口のコマンド・運用の規律を、対象プロジェクトの
CLAUDE.md へ常駐させるための雛形です。このセクションは `/codiel:init`(initializing-harness スキル)が
対象プロジェクトの CLAUDE.md に反映します。CLAUDE.md が無ければ新規作成し、同セクションが無ければ
末尾に追記します。同セクションが同梱の文面と違えば、差分を示して置き換えるかを聞きます。
`/codiel:init` は「## Codiel」の見出しから、次の「## 」見出しの直前(無ければファイルの末尾)までを
このセクションとして扱います。文面を変えるときは、`plugins/codiel/docs/DESIGN.md` の「9. docs」の
「CLAUDE.md の `## Codiel`」セクションと対応させ、置き場の情報は削らないこと。
-->

## Codiel

- `docs/intents/`: 変更ごとの intent 文書。`domains/` は持続層
- `.codiel/config.json`: `testsDir`・`runsDir`・`raguel`(Raguel の保護パス)の設定。git で共有する
- `<testsDir>`(既定は `docs/codiel/tests`): 仕様のディレクトリごとのテスト仕様書
- `<runsDir>/<slug>/`(既定は `docs/codiel/runs/<slug>/`): run の文書(`agenda.md`・`design.md` など)。git で共有する
- `.codiel/runs/`・`.codiel/reports/`: run の状態(codiel-state で管理)とレポート。`.gitignore` で git に載せない
- 入口: `/codiel:run`・`/codiel:init`・`/codiel:test`

### 文書の扱い

- intent 文書の原文のセクション(`## ASIS` / `## TOBE`)は、ユーザーが自分で書いた・語った言葉の記録である。
  記録は要約も言い換えもせず、原文のまま残す。言葉を足すときは、日付・話者・出所の行を添えて末尾に追記する。
- 持続層(要件と意図的な制約の `docs/intents/domains/`、システムの今の姿の `docs/intents/design/`)は
  長く残す資産であり、intent-sync フェーズの外では書き換えない。例外は、finalize の作業中に
  `docs/intents/domains/` の `## 失敗の記録` へ記録を書き足す作業だけである。
- 振る舞いを変えたら、対応する仕様のディレクトリの `spec.md` と `cases.md` を直し、テストコードを追随させる。

### 規則

- すべてのフェーズ(intent〜finalize)で、作業を始める前に run から渡された前提を使う。
- run の状態(フェーズの遷移・ゲートの通過・人の判断待ちの印)は、同梱スクリプト `codiel-state` の操作だけで更新する。
  `.codiel/runs/**/state.json` への Edit / Write は hooks が拒否する。別名でのコピー→上書きなどで迂回せず、`codiel-state` を使う。
- 各フェーズで定められた Raguel の evaluate ツールは、PROCEED の見込みや前回の判定にかかわらず呼ぶ。
- ASK が出たら、Raguel の手順で Jev の裁定を受ける。Jev を使えないとき、または Jev が人に回したときは、人間の裁定を待つ。
- STOP が出たら、人間の裁定を待つ。人間が止めると決めたら、run を停止する。
- マージ・リリース後の障害やリグレッションの原因が、Codiel で PROCEED と判定された変更にあると
  分かったら、人間(または気づいたエージェント)は incident としてその旨を明示的に申告する。
