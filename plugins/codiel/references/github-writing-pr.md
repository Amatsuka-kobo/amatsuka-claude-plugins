## PR 本文

PR を作るときに適用する(「PR を作る」が「行わない」の pr フェーズは本文を書かない)。PR 本文は行った変更の説明を中心に書き、intent の `## TOBE` の転記や run の経緯(フェーズ進行・ゲート記録・修正の往復)と `## 出典` は入れない。

- 変更の説明: `git diff <base>...<run ブランチ>` と `dev-plan.md` から、何をどう変えたかを書く。サブ intent を持つ run(`state.mode` が `workflow`)では、サブごとの `<runsDir>/<slug>/<サブ>/dev-plan.md` を使う。
- 併せて載せる項目は次に限る。
  - `state.issue` があるときの、`ticket-<state.ticket>.md` の「PR の本文に書く課題」(「行わない」なら載せない)
  - 変更を示す画像(`github-writing-images.md` に従う)
  - intent 文書へのリンク: `vcs-<state.vcs>.md` の「ファイルへのリンク」で、`<state.intent>` を書く
  - テスト結果(test-loop の最終 `test-run-<n>.md` のサマリ)
  - サブ intent を持つ run(`state.mode` が `workflow`)では、サブの slug とサブ PR の URL の一覧と、`issue` を持つサブごとの「PR の本文に書く課題」
  - `<!-- codiel:generated -->`
