# adjust の運転

adjust は、run の規則に縛られずに人と会話し、修正や Issue の起票をする場である。adjust に入る前と、`reopen` が adjust へ戻した直後と、state に `adjust` がある run を続けるときに読む。adjust の間、run の `status` は `awaiting_human` である。

## 入り方

- triage の後は、state の `adjustEnabled` が false の run を除き、`filing-followup-issues` の最後の手順が `adjust-start` を呼ぶ。ここで呼び直さない。このとき `state.phase` は `adjust` になり、`state.adjust.from` は `adjust` になる。
- triage が `passed` で adjust が `pending` の run を再開したときは、`adjust-start --slug <slug>` を呼ぶ。state の `adjustEnabled` が false の run では呼ばず、`references/phase-finalize.md` に従う。
- 本文 §2.4 の割り込みの合図を受けたときは、`state.waits` が空であることを確かめて、`adjust-start --slug <slug>` を1回呼ぶ。
- `waits` が残るときは、`mark-ask` を挟まずに AskUserQuestion だけで、「完了を待ってから adjust に入る」「`TaskStop` で止めて待ちを片付けてから入る」を聞く。割り込みの前の状態を変えないためである。前者は、本文 §3 に従って全件の待ちが消えるまで完了通知を待ってから `adjust-start` を呼ぶ。後者は、`references/stop-cleanup.md` の手順1で待ちを片付けてから `adjust-start` を呼ぶ。どちらも `stop` は呼ばない。
- `reopen --to adjust` で戻った run は、`reopen` が `adjust-start` と同じ処理まで済ませている。`adjust-start` も `start-phase` も呼ばない。
- Workflow モードの Workflow の中のサブは、人と話さないので adjust に入らない。サブをやり直すときは、親の adjust の中で `sub-reset` を使う。

`state.adjust` は、入った時点を次の値で持つ。

| 項目 | 値 |
| --- | --- |
| `from` | 割り込まれたフェーズ。フェーズの間なら直前のフェーズ。triage の後の adjust では `adjust` |
| `fromRunStatus` | 割り込む前の run の `status`(`active` か `awaiting_human`) |
| `fromPhaseStatus` | 割り込む前の `from` のフェーズの `status` |
| `startHead` | `adjust-start` の時点の HEAD |

triage の後の adjust では、何を直したいか、聞きたい点があるかを人に聞き、人が終わりを告げるまで待つ。割り込みでは、要望の扱いが決まって直し終えたら、「終え方」に進む。

## 会話の間

- 人と会話し、頼まれた修正を run ブランチの作業ツリーで行い、`codiel(adjust): <要約> (<slug>)` でコミットする。
- 振る舞いを変えたら、対応する仕様のディレクトリの `spec.md`・`cases.md` とテストも直す。
- Issue は、`ticket-<state.ticket>.md` の「課題を起票する」が課題を起票するサービスなら、`<!-- codiel:generated -->` を含む本文で起票できる。
- `git push` と PR の作成は、hook が拒む。adjust で入れたコミットは、`adjust-end` の検査を通した後にだけ出せる。
- 使える `codiel-state` のコマンドは、`get`・`claim`・`subs`・`sub-reset`・`sub-drop`・`sub-update`・`stop`・`adjust-end` と、サブの待ちを解く `resume --slug <slug> --sub <サブ>` である。`start-phase`・`pass-gate`・`complete-phase`・`skip-phase`・`mark-ask`・`wait-add` と、`--sub` を付けない `resume` は失敗する。人への問いは、`mark-ask` を挟まずに AskUserQuestion だけで聞く。
- Workflow モードでは、未マージのサブの worktree にコミットしても、`sub-reset` で持ち越せない。サブを直すときは、`sub-reset` でサブを戻し、次の Workflow で直させる。サブを外すときは `references/phase-workflow.md` の「サブを外す」に従う。サブに `awaiting_human` のフェーズがあると `sub-reset`・`sub-drop` は失敗する。先に `resume --slug <slug> --sub <サブ>` で待ちを解いてから呼び直す。
- 止めるときは、先に `references/stop-cleanup.md` を読む。adjust の途中で止めた run が再開して `adjust-end` を通すまで、その run の作業ツリーでは、どの `git push` と PR の作成も hook が拒み、別の slug の run の `init` と `reopen` も失敗する。止める前に、このことと、再開せずに捨てるときは `reopen --to <adjust 以外のフェーズ>` の後に `stop` で止めることを人へ伝える。

## 要望の反映

ユーザーが足した要望で成果物の振る舞いが変わるときは、run に含めるかをユーザーに確かめ、次のとおり書く。

- 含める要望は、intent 文書には書かず、`.codiel/runs/<slug>/intent-drafts/<slug>.md` のドラフトの `## TOBE` と `## 変更履歴` に書く。ドラフトが無ければ、intent 文書の内容で作る。intent 文書へは、「終え方」の手順で承認を得て、`intent` に戻してから反映する。
- 含めない要望は、intent 文書の `## 非スコープ` と `## 変更履歴` に書く。ドラフトがあれば、同じ内容をドラフトにも書き、その要望の振る舞いをドラフトの `## TOBE` から除く。含める要望が残らなければ、ドラフトを消す。

adjust の間に intent 文書を変えたときは、コミットする時点を、`from` と `fromPhaseStatus` で決める。frontmatter の `language` を書き換えたときも同じである。

| 割り込んだ時点 | コミットする時点 |
| --- | --- |
| `from` が `adjust` か `finalize`。または `fromPhaseStatus` が `in_progress` か `awaiting_human` | adjust の間にコミットする |
| `fromPhaseStatus` が `passed`(フェーズの間) | コミットせずに残す。`adjust-end --to continue` の後、次のフェーズの `start-phase` の後にコミットする |

コード系フェーズの `pass-gate` の後で次の `start-phase` の前にコミットすると、連続性の検査が失敗する。表の扱いは、これを避けるためである。

## 終え方

1. 変えたものを調べる。`state.adjust.startHead` から HEAD までのコミットと、作業ツリーの変更(`git diff --name-only <startHead>..HEAD`、`git status --short`)に、会話で決めたことを合わせる。`intent-drafts/` のドラフトは git に出ないので、別に確かめ、run に含めると決めた要望として数える。`docs/chat/` の会話記録は変えたものに数えず、手順4でもコミットも退避もせずに残す。
2. 戻り先を決める。下の「戻り先の表」で、変えたものを最も早く作ったフェーズを選ぶ。変えたものが複数あれば、最も早い戻り先を選ぶ。表に無いものを変えたときは、同じ考え方でフェーズを選び、理由を添える。
   - 割り込みでは、最初の passed でないフェーズ(`SKIPPED` は passed に数える)より後ろへは戻れない。表の戻り先がそれより後ろなら、最初の passed でないフェーズを選ぶ。そのフェーズが `in_progress` なら、作業が最初からになることを人に伝える。
   - triage の後の adjust では、全フェーズが passed なので、この制限は無い。
3. AskUserQuestion で戻り先を聞く。決めた戻り先を先頭に置いて「(推奨)」を付け、最初の passed でないフェーズ以前の、`mode` に合うフェーズと `continue` から選んでもらう。`finalize` と `adjust` は選択肢に出さない。1問の選択肢は4件までなので、5件以上になるときは推奨と `continue` を含む4件を出し、残りの選べる戻り先を質問文に書いて「その他」で答えてもらう。変えたものが `continue` の行だけのときだけ、`continue` を推奨にする。含める要望のドラフトがあるのに `intent` 以外が選ばれたときは、その要望が今回の run に入らないことを伝え、「要望の反映」に従って含めない要望として書く。
4. `adjust-end` の直後は `mark-ask` が使えないので、確認をここで終える。
   - フェーズ名で戻すときは、コミットしていない変更をコミットするか退避するかを人に聞いて片付ける。未コミットの intent 文書の変更は、コミットする。
   - 未コミットの E2E のレポートをコミットし、戻すフェーズの単位の worktree とブランチを消す。未マージのサブの worktree とブランチは残す。
   - 戻り先が `intent` のときは、手順5の前に、ドラフトの作成と承認ゲートを済ませる。標準の run は `capturing-intent` の `SKILL.md` の手順3〜4、Workflow モードは `capturing-intent` の `references/workflow-intents.md` の「adjust で intent に戻す」の項目1〜4に従う。ドラフトは `.codiel/runs/<slug>/intent-drafts/` に置き、intent 文書へは書かない。
   - `vcs-<state.vcs>.md` の「PR の状態を読む」が「行わない」でなく、`state.pr.url` が null でないときは、「PR の状態を読む」で PR が開いているかを確かめる。`OPEN` でなく、戻り先が `review` 以降のときは、新しい PR が作られず直した内容が届かないことを人に伝え、`pr` を推奨にして選び直してもらう。戻り先が `pr` 以前なら、`pr` フェーズが新しい PR を作る。
5. `codiel-run codiel-state.mjs adjust-end --slug <slug> --to <フェーズ|continue>` を1回呼ぶ。失敗したときは、標準エラー出力の理由に従って直し、1回だけ呼び直す。`continue` が失敗したときは、戻り先を選び直す。
6. 呼んだ後の動きは、次のとおりである。

| `--to` | 動き |
| --- | --- |
| `continue` で、`from` が `adjust` | `references/phase-finalize.md` に従って finalize を進める。`start-phase` は呼ばない |
| `continue` で、`from` が `adjust` 以外、`fromRunStatus` が `active` | 割り込まれたフェーズの作業に戻る。`fromPhaseStatus` が `passed` なら次のフェーズの `start-phase` から進め、未コミットの intent 文書の変更は `start-phase` の後にコミットする。`fromPhaseStatus` が `in_progress` で、止めた単位や前のセッションの単位が `running` のまま残っているときは、`references/resume.md` の手順6に従って出し直す |
| `continue` で、`from` が `adjust` 以外、`fromRunStatus` が `awaiting_human` | 待っていた問いを AskUserQuestion で聞き直し、回答の後に `resume` を呼ぶ。聞き直す問いは、`references/resume.md` の手順7に従って決める |
| フェーズ名 | run は `active` になり、そのフェーズが `pending` になる。同じステージのフェーズを含めて `start-phase` で始め(test-spec が `pending` に戻ったときは、その前に `phase-test-spec.md` の「テストを作るかの判定」を行う)、本文 §2 に従って進める。戻り先が `intent` なら、標準の run は `capturing-intent` の `SKILL.md` の手順5の、`adjust-end` で戻った run の項目を、Workflow モードは `workflow-intents.md` の「adjust で intent に戻す」の項目6を続ける |

フェーズ名で戻したときの、`mode` が `workflow` の run のサブの作り直しと、戻した後の最初の test-code と `reports/` の番号は、`references/resume.md` の「止まった run の再開」の手順9と、その後の2つの段落に従う。

## 戻り先の表

表は目安である。

| adjust で変えたもの | 戻り先 |
| --- | --- |
| `## TOBE` が変わる要望を run に含めると決めた | `intent` |
| `agenda.md`・`discussion.md` の論点 | `discuss` |
| サブ intent の分け方(Workflow モード) | `workflow` |
| `design.md` | `design` |
| `spec.md`・`cases.md` | `test-spec` |
| `dev-plan.md` | `dev-plan` |
| テストのコード | `test-code` |
| 製品のコード。振る舞いの変更に合わせて直した `spec.md`・`cases.md` とテストを含む | `test-loop` |
| Workflow モードの親で、マージ済みのサブの成果物(設計書・テスト仕様・テスト・製品のコード) | `test-loop`。親は design〜implement をモードに合わないフェーズとして通しているので、そこへは戻れない |
| Workflow モードの親で、サブを作り直したい | `workflow`。直したい内容は新しいサブ intent にし、`sub-add` で足す。マージ済みのサブは作り直せない |
| 持続層の文書(`docs/intents/domains/`・`docs/intents/design/`) | `intent-sync` |
| run の外の文書だけ(README など) | `pr` |
| 新しい intent 草案 | `triage` |
| run に含めない要望の、intent 文書への記録だけ | `continue` |
| intent の frontmatter の `language` だけ | `continue` |
| ファイルを変えていない(Issue の起票と会話だけ) | `continue` |

## intent 草案と run の外の文書

- 新しい intent 草案を adjust でコミットすると、`continue` の検査が、intent 文書のほかのコミットを理由に失敗する。草案は triage が作るので、戻り先は `triage` にする。進め直す前に、adjust で草案を作った所見は、草案のパスを `review-<m>.md` の所見ブロックの末尾に追記する(triage が起票済みとして除く)。
- triage が見送った所見を起票するか草案にしたときは、所見ブロックの `→ 見送り:` の行を起票の記録(`→ フォローアップ: …` か草案のパス)に置き換える。
- 割り込みで、草案や run の外の文書(README など)を書くと、戻り先が最初の passed でないフェーズまで下がる。割り込みの間は書かず、triage の後の adjust で書くよう人に提案する。`adjustEnabled` が false の run では、run の終了後に書くよう提案する。

## PR 待ちから戻ったとき

`awaiting_outcome` の run を `reopen --to adjust` で戻すと、adjust と finalize が `pending` に戻る。人の直しが済んで `adjust-end` を終えたら、finalize を最初からやり直す。finalize の push は `references/phase-finalize.md` の手順7に従う。

## 途中で切れたとき

state に `adjust` があるとき(セッションの切れ目や compaction の後)は、`resume` を呼ばずに adjust を続ける。人の判断待ちのフェーズが無い `awaiting_human` の run に `resume` を呼ぶと、失敗する。

1. `codiel-state get --slug <slug>` で `adjust` を読む。
2. `git log <startHead>..HEAD` と `git status --short` で、会話の間に変えたものを確かめる。`.codiel/runs/<slug>/intent-drafts/` のドラフトは git に出ないので、別に確かめ、run に含めると決めた要望として数える。`docs/chat/` の会話記録は変えたものに数えない。
3. `from` と変えたものを人に示し、AskUserQuestion で「adjust の会話を続ける」「終え方に進む」を聞く。`continue` で戻った後に `running` の単位が残っていれば、「終え方」の手順6の表に従って出し直す。
