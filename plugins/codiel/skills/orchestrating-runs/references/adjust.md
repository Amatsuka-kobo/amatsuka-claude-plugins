# adjust の運転

adjust は、run の規則に縛られずに人と会話し、途中で出た要望を作成済みの成果物へ反映し終える場である。終えると、割り込む前の続きに戻る。adjust に入る前と、`reopen` が adjust へ戻した直後と、state に `adjust` がある run を続けるときに読む。adjust の間、run の `status` は `awaiting_human` である。

## 入り方

- triage の後は、state の `adjustEnabled` が false の run を除き、`filing-followup-issues` の最後の手順が `adjust-start` を呼ぶ。ここで呼び直さない。このとき `state.phase` は `adjust` になり、`state.adjust.from` は `adjust` になる。
- triage が `passed` で adjust が `pending` の run を再開したときは、`adjust-start --slug <slug>` を呼ぶ。state の `adjustEnabled` が false の run では呼ばず、`references/phase-finalize.md` に従う。
- 本文 §2.4 の割り込みの合図を受けたときは、`state.waits` が空であることを確かめて、`adjust-start --slug <slug>` を1回呼ぶ。
- `waits` が残るときは、`mark-ask` を挟まずに AskUserQuestion だけで、「完了を待ってから adjust に入る」「`TaskStop` で止めて待ちを片付けてから入る」を聞く。割り込みの前の状態を変えないためである。前者は、本文 §3 に従って全件の待ちが消えるまで完了通知を待ってから `adjust-start` を呼ぶ。後者は、`references/stop-cleanup.md` の手順1で待ちを片付けてから `adjust-start` を呼ぶ。どちらも `stop` は呼ばない。
- Workflow の完了を待ったときは、`adjust-start` の前に、`references/phase-workflow.md` の「戻り値の扱い」を済ませる。
- `reopen --to adjust` で戻った run は、`reopen` が `adjust-start` と同じ処理まで済ませている。`adjust-start` も `start-phase` も呼ばない。
- Workflow モードの Workflow の中のサブは、人と話さないので adjust に入らない。サブを直すときは、親の adjust の中で「要望の反映」の「Workflow モード」に従う。

`state.adjust` は、入った時点を次の値で持つ。

| 項目 | 値 |
| --- | --- |
| `from` | 割り込まれたフェーズ。フェーズの間なら直前のフェーズ。triage の後の adjust では `adjust` |
| `fromRunStatus` | 割り込む前の run の `status`(`active` か `awaiting_human`) |
| `fromPhaseStatus` | 割り込む前の `from` のフェーズの `status` |
| `startHead` | `adjust-start` の時点の HEAD |

要望を受けずに入った adjust では、何を直したいか、聞きたい点があるかを人に聞く。

## 会話の間

- 人と会話し、頼まれた修正を run ブランチの作業ツリーで行い、`codiel(adjust): <要約> (<slug>)` でコミットする。
- Issue は、`ticket-<state.ticket>.md` の「課題を起票する」が課題を起票するサービスなら、`<!-- codiel:generated -->` を含む本文で起票できる。
- `git push` と PR の作成は、直しかけの変更を PR へ出さないために hook が拒む。どちらも、adjust を終えた後のフェーズが行う。
- 使える `codiel-state` のコマンドは、`get`・`claim`・`subs`・`sub-reset`・`sub-drop`・`sub-update`・`wait-add`・`wait-done`・`wait-clear`・`set-integration`・`clear-test-edit`・`stop`・`adjust-end` と、サブの待ちを解く `resume --slug <slug> --sub <サブ>` である。`start-phase`・`pass-gate`・`complete-phase`・`skip-phase`・`mark-ask`・`step-add`・`step-update`・`sub-add` と、`--sub` を付けない `resume` は失敗する。
- 人への問いは、`mark-ask` を挟まずに AskUserQuestion だけで聞く。
- 直しを委譲するときは、本文 §3 のとおり契約を作り、`wait-add` と `wait-done` で待ちを記録する。
- 止めるときは、先に `references/stop-cleanup.md` を読む。adjust の途中で止めた run が再開して `adjust-end` を通すまで、その run の作業ツリーでは、どの `git push` と PR の作成も hook が拒み、別の slug の run の `init` と `reopen` も失敗する。止める前に、このことと、再開せずに捨てるときは `reopen --to <adjust 以外のフェーズ>` の後に `stop` で止めることを人へ伝える。

## 要望の反映

要望は今回の run に含め、割り込んだ時点までに作った成果物をすべて要望に合わせて直す。後のフェーズで作る成果物は、そのフェーズに任せる。人が今回に含めないと決めた要望は、intent 文書の `## 非スコープ` と `## 変更履歴` に書く。

| 割り込んだ時点までにあるもの | adjust で行うこと |
| --- | --- |
| intent 文書 | 要望で成果物の振る舞いが変わるなら `## TOBE` を直す。要望で決定が変わった `## 合意済み事項` の行も直す。要望の内容を `## 変更履歴` に1行書く |
| `discussion.md`・`design.md`・`dev-plan.md` | 要望で変わる箇所を直す |
| `spec.md`・`cases.md` とテスト | 変わる振る舞いのケースとテストを直す |
| 製品のコード | 下の表の通すテストが通るまで直す |
| 領域ファイルと設計資料 | intent-sync が取り込んだ箇所を直す |
| PR の本文 | adjust では直さない。pr フェーズの途中で割り込んだときは、再開した後に `references/phase-pr.md` の手順3から行い直す。pr フェーズを通した後に `## TOBE` を変えたときは、finalize が push と一緒に直す |

- 規模は run の途中で変えない。軽量の run で設計の議論が必要になったら、adjust の中で話し合い、決まったことを intent 文書に書く。人が規模そのものを変えたいときは、run を止めて、戻り先を `intent` にして再開すると変えられることを伝える。
- 人が製品のコードの変更を直接頼んだときは、implement を始める前でも変えてよい。
- test-spec を飛ばした run で仕様が必要になったら、`writing-test-specs` に従って `spec.md` と `cases.md` を作る。test-code を通す前なら、テストは test-code フェーズで書く。通した後なら、テストも adjust で書き、そのテストを `dev-plan.md` の通すテストに加える。
- `dev-plan.md` の `## 生成物` が方式 b で、`final` ステップがマージ済みのときは、製品のコードを直した後、テストを通す前に生成コマンドを実行し直し、生成物も adjust でコミットする。
- レビューは、人が頼んだときだけ、変えた範囲について行う。

adjust を終える前に、割り込んだ時点に応じて次のテストを通す。文書だけを変えたときは実行しない。

| 割り込んだ時点 | 通すテスト |
| --- | --- |
| implement を始める前 | なし |
| implement の途中 | マージ済みのステップの通すテスト |
| implement を通した後、test-loop を通す前 | adjust で変えた範囲のテスト |
| test-loop を通した後 | `running-regression-tests` に従う全テストの回帰。結果は `reports/test-run-<n>.md` に続きの番号で書く |

### Workflow モード

- 着手済みでマージ前のサブを直すときは、次の順で行う。直しは、adjust を終えた後の Workflow が行う。サブの worktree に直接コミットしても持ち越せない。
  1. サブ intent を直し、run ブランチにコミットする。
  2. 直す内容を `<サブの置き場>/ruling.md` に書く。
  3. `references/phase-workflow.md` の「ブランチの作り直し」を design から行い、`--ruling` に `ruling.md` のパスを渡す。
- 着手していないサブは、サブ intent だけを直してコミットする。`scale` か `depends` が変わるときは、そのサブを外し、別の slug で新しいサブ intent を書く。進みの表は、登録した後の変更を読まない。
- サブを外すときは、`references/phase-workflow.md` の「サブを外す」に従う。
- `sub-reset`・`sub-drop` は、サブに `awaiting_human` のフェーズがあると失敗する。先に `resume --slug <slug> --sub <サブ>` で待ちを解く。
- workflow フェーズを通す前に新しいサブが必要になったら、サブ intent を `<plugin-root>/references/intent-format.md` の書式で書き、frontmatter の `parent` と `run` に親の slug、`status` に `in-progress` を入れてコミットする。登録は、adjust を終えた後の workflow フェーズが行う。
- マージ済みのサブの成果物と、workflow フェーズを通した後の要望は、run ブランチで直接直す。

## 終え方

1. 終えてよいかを決める。
   - triage の後に run が自分で入った adjust と、`reopen` で戻した adjust は、人が終わりを告げるまで待つ。
   - 人の要望を受けて入った adjust は、要望を反映し終えたら、合図を待たずに終える。
   - どちらで入ったか分からないときは、人に聞く。
2. adjust で変えたものをすべてコミットする。割り込む前から残る書きかけと、`docs/chat/` の会話記録は、コミットせずに残してよい。
3. `state.waits` に残る待ちを、返答を受け取って `wait-done` で消す。
4. `codiel-run codiel-state.mjs adjust-end --slug <slug>` を呼ぶ。失敗したときは、標準エラー出力の理由に従って直し、呼び直す。
5. 返った state を次の表に上から当てはめ、最初に当たった行の動きで再開する。

| 返った state | 動き |
| --- | --- |
| `phase` が `finalize` で、`adjust` のフェーズが `passed` | `references/phase-finalize.md` に従って finalize を最初から行う。`start-phase` も `resume` も呼ばない |
| `status` が `awaiting_human` | 待っていた問いを AskUserQuestion で聞き直し、回答の後に `resume` を呼ぶ。問いは `references/resume.md` の手順7に従って決める。要望で答えが決まった問いは、聞かずに `resume` を呼んで進む |
| `in_progress` のフェーズがある | 下の「作業中の単位」を行ってから、そのフェーズの続きを進める |
| どれにも当たらない | 次の `pending` のフェーズを本文 §2 に従って始める |

test-loop の途中で割り込み、製品のコードかテストを変えたときは、再開した後に test-loop を全テストの回帰からやり直す。

## 作業中の単位

adjust を終えた直後に、test-code の仕様のディレクトリ、implement のステップ、test-loop の修正のうち、マージ前のものを確かめる。

- 要望の影響を受ける単位は、新しい HEAD から作り直す。`running` か `reviewing` の単位は、`step-update` で `failed`、`pending` の順に戻し、worktree とブランチを消す。`dev-plan.md` で触るファイルか前提ステップが変わったステップは、`step-add` で登録し直す。
- 影響を受けない単位は、そのまま続ける。止めた単位か前のセッションの単位が `running` のまま残るときは、`references/resume.md` の手順6に従って出し直す。
- 要望で増えたステップは、adjust で `dev-plan.md` に書き、再開した後に `step-add` で登録する。`waves` を取り直して続きを進める。
- test-code の途中で、要望で増えた仕様のディレクトリは、再開した後に `step-add --kind test-code` で登録する。
- `final` ステップがマージ済みのときは、増えたステップをマージした後に生成コマンドを実行し直し、生成物を run ブランチにコミットする。
- 要望で不要になったステップは、adjust で `dev-plan.md` に「作業なし」と書き、変更を加えずに `merged` まで進める。
- マージ済みの単位の成果は、adjust の中で run ブランチの上で直す。

## 起票と intent 草案の記録

- 新しい intent 草案を adjust で作った所見は、草案のパスを `review-<m>.md` の所見ブロックの末尾に追記する。triage が起票済みとして除く。
- triage が見送った所見を起票するか草案にしたときは、所見ブロックの `→ 見送り:` の行を起票の記録(`→ フォローアップ: …` か草案のパス)に置き換える。

## PR 待ちから戻ったとき

`awaiting_outcome` の run を `reopen --to adjust` で戻すと、adjust と finalize が `pending` に戻る。人の直しが済んで `adjust-end` を終えたら、finalize を最初からやり直す。finalize の push は `references/phase-finalize.md` の手順7に従う。

## 途中で切れたとき

state に `adjust` があるとき(セッションの切れ目や compaction の後)は、`--sub` を付けない `resume` を呼ばずに adjust を続ける。

1. `codiel-state get --slug <slug>` で `adjust` を読む。
2. 前のセッションの待ちが `waits` に残っていれば、`waits/<id>.md` があるものを `wait-done` で消す。残りは `wait-clear` で消し、同じ作業を新しい回の `id` で委譲し直す。
3. `git log <startHead>..HEAD` と `git status --short` で、会話の間に変えたものを確かめる。`docs/chat/` の会話記録は変えたものに数えない。
4. 変えたものと、反映が残っている成果物を人に示し、AskUserQuestion で「adjust を続ける」「終え方に進む」を聞く。
