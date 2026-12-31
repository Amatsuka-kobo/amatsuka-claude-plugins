# finalize の運転

triage の後の adjust を `adjust-end` で終えたとき、または state の `adjustEnabled` が false の run で triage を終えたときに読む(`start-phase` は呼ばない)。後者の run では、adjust が `pending` のまま進める。残りの全フェーズが `passed` になったら次の順で進める。

1. intent の `## TOBE` の振る舞いを、`###` の見出しごとに判定する。`### 変えない振る舞い` は、箇条書きの項目ごとに判定する。「未達」の条件に当たる振る舞いは、「達成」の条件にも当たっていても「未達」にする。反論を記録して不採用にした所見は、残っている所見に数えない。

   | 判定 | 条件 |
   | --- | --- |
   | 達成 | 対応するテストが最後の回帰で通っている。または、対応するテストが無く、番号が最大の `reports/review-<m>.md` の先頭段落にその振る舞いを確認した記録があり、critical・high の所見が残っていない |
   | 未達 | 対応するテストが失敗しているか、満たさないと示す所見が残っている |
   | 要確認 | どちらでも決まらない。最後のレビューの後に変わり、対応するテストも無い振る舞いを含む |

2. 設計か実装が `## TOBE` と食い違うときは、`references/advisor.md` に従って扱いを決める。人に確認するときは `codiel-run codiel-state.mjs mark-ask finalize --slug <slug>` を呼び、決まった内容を反映した後に `codiel-state resume --slug <slug>` で戻す。`## TOBE` を直したときは `## 変更履歴` に1行記録し、手順1の判定をやり直す。
3. 全部の振る舞いが「達成」のときだけ intent の `status` を `done` にし、「未達」か「要確認」が1件でもあれば `in-progress` のままにする。判定する振る舞いが1件も無いときも `in-progress` のままにし、結果レポートに「要確認」として書く。
4. 手元の記録を intent と領域ファイルへ写す。
   - `reports/fix-decisions.md` があれば、intent の `## 合意済み事項`(「なし」なら `論点 | 決定 | 理由` の表に置き換える)に未記載の論点の行を追加し、`## 変更履歴` に1行記録する。
   - `reports/decisions.md` があれば、各行を `intent-format.md` の「本文のセクション」の形に直し、`reports/fix-decisions.md` と同じに写す。
   - `decisions.md` に同じ論点の行が複数あるときは、最後の行を写す。intent に同じ論点の「人に聞かず決定」の行が既にあれば、その行を書き換える。人と合意した行は書き換えない。
   - `references/failure-records.md` を読み、未写しの失敗の記録を領域ファイルへ写す。
   - 番号が最大の `reports/review-<m>.md` で `→ 見送り:` の行がある所見を、`<plugin-root>/references/intent-format.md` の「見送った所見」に従って領域ファイルの `## 見送った所見` へ写す。`reason` には `→ 見送り:` の理由を書く。
5. 手順2〜4で intent または領域ファイルに変更があれば、同じコミットに入れて件名 `codiel(finalize): intent と領域ファイルを更新する (<slug>)` で run ブランチへコミットする。
6. run の途中の E2E レポートを削除する。失敗した実行(`failure.md` があるもの)と仕様のディレクトリごとの最後の実行だけを残し、名前が `<日時>-<slug>`(`<日時>` は `YYYYMMDD-HHMMSS`)に完全一致する他のディレクトリをリポジトリ相対パスで `git rm -r -q -- <パス>`(無視された画像が残れば相対パスの `rm -r -- <パス>`。絶対パスは `guard-bash` に拒否されるため使わない)で消す。削除があれば `codiel(finalize): 途中の E2E のレポートを消す (<slug>)` でコミットする(他の run には触れない)。
7. `<plugin-root>/references/services/vcs-<state.vcs>.md` の「push する」が「行わない」なら、この手順を飛ばす。`state.pr.url` が null なら、確かめずに「push する」を行う。null でなければ「PR の状態を読む」で PR が開いているか(`OPEN`)を確かめ、開いていれば「push する」を行う。開いていない(マージかクローズされた)ときは、push も新しい PR の作成もせず、コミットを run ブランチに残して手順8へ進む。push した後、pr フェーズを通した後の `codiel(adjust):` のコミットに `## TOBE` の変更があれば、`references/phase-pr.md` の手順3に従って `reports/pr-body.md` を直し、「PR を作る」の、既にある PR を更新する手順を行う。
8. 残っている worktree とそのブランチをすべて削除する。
9. `codiel-state finalize` を呼ぶ前に、結果レポートを組み立てる。載せるのは人の判断が必要な事柄と人が次に行う操作だけで、当たるものが無い項目は省く。
   - 人が次に行う操作
     - PR が開いている: PR の URL と、レビューしてマージすること
     - PR が開いていない: レポートの冒頭に、PR の状態と、PR に入っていないコミット(「PR の状態を読む」が返す PR の head のコミットから HEAD までの `git log`)と、新しい PR を出すか `<state.baseBranch>` へ取り込む必要があること。マージ済みで、PR に入っていないコミットが無ければ、PR の状態だけを書く
     - PR が無い: `vcs-<state.vcs>.md` の「取り込みの手順を報告する」の内容
     - `vcs-<state.vcs>.md` が完了報告に書くと定めた、人が閉じるサブの PR と、消せずに残ったリモートのブランチ
   - 人の判断が必要な事柄
     - `## TOBE` の振る舞いのうち「未達 / 要確認」の表
     - `references/failure-records.md` の「一覧」に従う未写しの失敗の記録
     - `steps/intent-sync/report.md` の `改訂:`・`削除:` のうち、最後の `codiel(intent-sync):` で始まるコミットから HEAD までの fix-loop 差分と照らして前提が崩れているもの(「要確認」を添える)
     - 同じ report.md の `違反:` のうち、食い違いが `<state.baseBranch>...HEAD` の差分に残るもの
     - intent の `## 意図的な制約` に行があるのに、領域が決まらず領域ファイルへの取り込みを飛ばしたときは、その理由
     - `git status --short` を取り直し、残っている run の外のファイルのパス(コミットにも PR にも入っていない)
10. 次を実行して `status` を `awaiting_outcome` にし、結果レポートを出力して終了する。
    ```
    codiel-run codiel-state.mjs finalize --slug <slug>
    ```

## サブ intent を持つ run

`mode` が `workflow` の run では、次のとおり変える。サブは `codiel-state subs --slug <slug>` で読む。

- 手順1と手順2の `## TOBE` は、親 intent と、`dropped` が true でない全サブ intent のものである。手順1の `review-<m>.md` は、親の `reports/` のものを読む。手順2の設計には、サブの `design.md` を含める。
- 手順3の `status` は、親 intent と、`dropped` が true でない全サブ intent に同じ値を書く。
- 手順4の `reports/fix-decisions.md` には、`dropped` が true でないサブの `subs/<サブ>/reports/fix-decisions.md` を含める。`subs/<サブ>/archive/` の下のものは含めない。サブの論点は、そのサブ intent の `## 合意済み事項` と `## 変更履歴` に書く。
- 手順4の `reports/decisions.md` には、`dropped` が true でないサブの `subs/<サブ>/reports/decisions.md` を含める。`subs/<サブ>/archive/` の下のものは含めない。サブの判断は、親 intent の `## 合意済み事項` と `## 変更履歴` に書く。
- 手順4の `→ 見送り:` の行は、`dropped` が true でないサブの `subs/<サブ>/reports/` にある番号が最大の `review-<m>.md` からも集める。
- 手順6では、名前が `<日時>-<サブ>` に完全一致するディレクトリも対象にする。`<サブ>` は `subs` の出力の slug のうち、`dropped` が true でないものである。親のものもサブのものも、`git diff --name-only --diff-filter=A <state.baseBranch>...HEAD` に出るディレクトリだけを対象にする。仕様のディレクトリごとの最後の実行は、親とサブの実行を合わせた中で決める。
- 手順8では、`dropped` が true でないサブの worktree を消してから、`git branch --list --format='%(refname:short)' 'codiel/<slug>--*'` に残るブランチを、外したサブのものを除いて削除する。既に無いものは、そのまま進む。リモートのブランチは消さない。
- 手順9の run の外のファイルには、`dropped` が true でないサブの `subs/<サブ>/reports/outside-files.md` のパスを含め、コピーの場所 `subs/<サブ>/reports/outside-files/` を添える。
