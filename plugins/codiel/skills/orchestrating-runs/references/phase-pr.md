# pr の運転

`start-phase pr` の直後に読む(開始前の `git status --short` は本文 §2.1 に従う)。本文 §0 の連携モードで分岐する。

## github

1. `find . -maxdepth 2 -iname 'pull_request_template.*'` で PR テンプレートを探す。対象は `.github/` → リポジトリルート → `docs/` の `pull_request_template.md` / `.txt`(大文字小文字不問)とし、最初に見つかったものを使う(`PULL_REQUEST_TEMPLATE/` 配下のみのヒットは使わない)。
2. `<plugin-root>/references/github-writing-pr.md` と `<plugin-root>/references/github-writing.md`(画像は `state.imageUpload` に応じて `<plugin-root>/references/github-writing-images.md` の「Issue・PR・コメント全般」の縮退順)に従って本文を組み立て、`<!-- codiel:generated -->` を含めて `.codiel/runs/<slug>/reports/pr-body.md` に Write で書く。
   - テンプレートを使うときは見出し構成を保って案内用 HTML コメントを消し(codiel のマーカーは残す)、必須項目(変更の説明、intent 文書へのリンク、`state.issue` があるときの `Closes #<N>`、テスト結果)の見出しが無ければ末尾に追加する。要望・受け入れ基準・原文・run の経緯を求める見出しには intent 文書へのリンクだけを置き、同意・署名・人の確認のチェックボックスは付けずに人が確認する項目である旨を添える。
   - `state.mode` が `workflow` の run では、本文に各サブの slug とサブ PR の URL の一覧を含める。URL は `codiel-state subs --slug <slug>` の `prUrl` である。`prUrl` が null のサブは、slug だけを書く。`issue` を持つサブごとに、`Closes #<N>` も含める。`dropped` が true のサブは、slug・サブ PR の URL・`Closes #<N>` のどれも載せない。テンプレートに合う見出しが無ければ、末尾に追加する。
   - PR テンプレートが見つからなければ、`github-writing.md` の執筆規則だけに従って書く。
3. `gh label list --search codiel --json name` で `codiel` ラベル(大文字小文字不問の完全一致)の有無を確かめる(コマンド失敗時は手順4の失敗時と同様に扱う)。
   - 無ければ `node <plugin-root>/scripts/codiel-state.mjs mark-ask pr --slug <slug> --kind confirm` の後に AskUserQuestion で「作る(推奨)」「自分で用意してから続ける」「中止」を聞く。「作る」は `gh label create codiel --color 1D76DB --description "codiel が対応する Issue と PR"` を実行し(失敗時はエラーを示して聞き直す)、「作る」「自分で用意してから続ける」の後は `resume` してラベルを再確認し(無ければ再度聞く)、「中止」は `references/stop-cleanup.md` を経て `stop --slug <slug> --reason ask-aborted` で止める。
   - ラベル確認後、`state.issue` があり `gh issue view <番号> --json labels` に `codiel` が無ければ `gh issue edit <番号> --add-label codiel` で付与する(失敗時はエラーを伝えて続行する)。
4. `git push -u origin <state.branch>` を実行し、別の Bash 呼び出しで `gh pr list --head <state.branch> --state all --json url,state` を確認する。
   - `OPEN` の PR があれば `gh pr edit <URL> --title "<タイトル>" --body-file .codiel/runs/<slug>/reports/pr-body.md --add-label codiel` で更新し、無いか `CLOSED`・`MERGED` のみなら次で新規作成する(`-T` / `--template`・`--fill` 系・`--web` / `-w` は使わない)。
   - 新規作成の前に、`state.pr.url` と同じ URL の PR が `MERGED` で、`OPEN` の PR が無いか確かめる。当たるとき(adjust で `pr` 以前へ戻した run)は、`<plugin-root>/skills/raguel-gating/references/outcome-sync.md` の「adjust で戻した run の古い PR」に従って古い PR の結末を記録してから、新しい PR を作る。
     ```
     gh pr create --title "<タイトル>" --label codiel --body-file .codiel/runs/<slug>/reports/pr-body.md
     ```
   - `gh pr create` が `already exists` で失敗したら示された URL に上の `gh pr edit` を行い、認証切れや原因不明の失敗は `mark-ask pr --slug <slug> --kind confirm` でエラーを示して人の対応・指示を待ってから `resume` してやり直す。
5. `node <plugin-root>/scripts/codiel-state.mjs complete-phase pr --slug <slug> --pr-url <URL>` を実行する。

## local

push せず、`node <plugin-root>/scripts/codiel-state.mjs complete-phase pr --slug <slug>` を `--pr-url` なしで実行し、完了報告に `state.branch` から `state.baseBranch` へのマージ手順を載せる。
