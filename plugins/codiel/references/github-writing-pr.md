## PR 本文

github モードで PR を作るときに適用する(local モードの pr フェーズは本文を書かない)。PR 本文は行った変更の説明を中心に書き、要望・受け入れ基準・原文の転記や run の経緯(フェーズ進行・ゲート記録・修正の往復)と `## 出典` は入れない。

- 変更の説明: `git diff <base>...<run ブランチ>` と `dev-plan.md` から、何をどう変えたかを書く。サブ intent を持つ run(`state.mode` が `workflow`)では、サブごとの `<runsDir>/<slug>/<サブ>/dev-plan.md` を使う。
- 併せて載せる項目は次に限る。
  - `Closes #<N>`(`state.ticket` が `github` で `state.issue` があるとき)
  - 変更を示す画像(`github-writing-images.md` に従う)
  - intent 文書へのリンク: `https://<remoteHost>/<repoSlug>/blob/<SHA>/<state.intent>`(`remoteHost` と `repoSlug` は環境判定の出力、`<SHA>` は本文作成直前の run ブランチの HEAD)
  - テスト結果(test-loop の最終 `test-run-<n>.md` のサマリ)
  - サブ intent を持つ run(`state.mode` が `workflow`)では、サブの slug とサブ PR の URL の一覧と、`state.ticket` が `github` なら `issue` を持つサブごとの `Closes #<N>`
  - `<!-- codiel:generated -->`
