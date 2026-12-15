# pr の運転

`start-phase pr` の直後に読む(開始前の `git status --short` は本文 §2.1 に従う)。`<plugin-root>/references/services/vcs-<state.vcs>.md` の見出しの名前で操作を呼ぶ。課題の操作は `<plugin-root>/references/services/ticket-<state.ticket>.md` の見出しの名前で呼ぶ。

1. 「PR を作る」が「行わない」のときは、「push する」を行い(「行わない」なら飛ばす)、`node <plugin-root>/scripts/codiel-state.mjs complete-phase pr --slug <slug>` を `--pr-url` なしで実行し、完了報告に「取り込みの手順を報告する」の内容を載せて終える。以降の手順は行わない。
2. 「テンプレートを探す」で PR テンプレートを探す。
3. `<plugin-root>/references/github-writing-pr.md` と `<plugin-root>/references/github-writing.md`(画像は `state.imageUpload` に応じて `<plugin-root>/references/github-writing-images.md` の縮退順)に従って本文を組み立て、`<!-- codiel:generated -->` を含めて `.codiel/runs/<slug>/reports/pr-body.md` に Write で書く。
   - テンプレートを使うときは見出し構成を保って案内用 HTML コメントを消し(codiel のマーカーは残す)、必須項目(変更の説明、intent 文書へのリンク、`state.issue` があるときの「PR の本文に書く課題」(「行わない」なら無し)、テスト結果)の見出しが無ければ末尾に追加する。要望・受け入れ基準・原文・run の経緯を求める見出しには intent 文書へのリンクだけを置き、同意・署名・人の確認のチェックボックスは付けずに人が確認する項目である旨を添える。
   - `state.mode` が `workflow` の run では、本文に各サブの slug とサブ PR の URL の一覧を含める。URL は `codiel-state subs --slug <slug>` の `prUrl` である。`prUrl` が null のサブは、slug だけを書く。`issue` を持つサブごとに「PR の本文に書く課題」も含める(「行わない」なら無し)。`dropped` が true のサブは、slug・サブ PR の URL・「PR の本文に書く課題」のどれも載せない。テンプレートに合う見出しが無ければ、末尾に追加する。
   - PR テンプレートが見つからなければ、`github-writing.md` の執筆規則だけに従って書く。
4. 「ラベルを確かめる」で `codiel` ラベルの有無を確かめる(コマンド失敗時は手順5の失敗時と同様に扱う)。
   - 無ければ `node <plugin-root>/scripts/codiel-state.mjs mark-ask pr --slug <slug>` の後に AskUserQuestion で「作る(推奨)」「自分で用意してから続ける」「中止」を聞く。「作る」は「ラベルを作る」を実行する(失敗時はエラーを示して聞き直す)。「自分で用意してから続ける」は、人が済んだと伝えるまで待つ。「作る」と「自分で用意してから続ける」の後は、`resume` してラベルを確かめ直し、無ければ再度聞く。
   - ラベル確認後、`state.issue` があれば、`ticket-<state.ticket>.md` の「課題にラベルを付ける」を行う(「行わない」なら飛ばす。失敗時はエラーを伝えて続行する)。
5. 「push する」を実行し、別の Bash 呼び出しで「PR を作る」を行う。認証切れや原因不明の失敗は `mark-ask pr --slug <slug>` でエラーを示して人の対応・指示を待ってから `resume` してやり直す。
6. `node <plugin-root>/scripts/codiel-state.mjs complete-phase pr --slug <slug> --pr-url <URL>` を実行する。
