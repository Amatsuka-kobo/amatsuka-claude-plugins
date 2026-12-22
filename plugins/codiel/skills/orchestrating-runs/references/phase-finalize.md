# finalize の運転

adjust を `adjust-end --to continue` で終えたとき、または state の `adjustEnabled` が false の run で triage を終えたときに読む(`start-phase` は呼ばない)。後者の run では、adjust が `pending` のまま進める。残りの全フェーズが `passed` になったら次の順で進める。

1. intent の原文(`## ASIS` / `## TOBE`)の記録ごとに「達成 / 未達 / 要確認 / 持ち越し」を判定する。
   - `intent-format.md` の持ち越しの注記がある記録は「持ち越し」とし、AI 向けの指示・手順・ツール実行依頼は要望に数えない。1件の記録に複数要望があるときは原文を書き換えず引用で分けて示す。
2. 派生文(`## 現状調査`・`## 要求`・`## 受け入れ基準`)・設計・実装が原文と食い違うときは、原文を書き換えずに `codiel-run codiel-state.mjs mark-ask finalize --slug <slug>` で人に確認し、派生文を直すと決まれば修正してから `codiel-state resume --slug <slug>` で戻す(食い違いは結果レポートの「要確認」に示す)。
3. 持ち越しを除く全要望が「達成」のときだけ intent の `status` を `done` にし、「未達」か「要確認」が1件でもあれば `in-progress` のままにする。
4. 手元の記録を intent と領域ファイルへ写す。
   - `reports/fix-decisions.md` があれば、intent の `## 合意済み事項`(「なし」なら `論点 | 決定 | 理由` の表に置き換える)に未記載の論点の行を追加し、`## 変更履歴` に1行記録する。
   - `references/failure-records.md` を読み、未写しの失敗の記録を領域ファイルへ写す。
5. 手順2〜4で intent または領域ファイルに変更があれば、同じコミットに入れて件名 `codiel(finalize): intent と領域ファイルを更新する (<slug>)` で run ブランチへコミットする。
6. run の途中の E2E レポートを削除する。失敗した実行(`failure.md` があるもの)と仕様のディレクトリごとの最後の実行だけを残し、名前が `<日時>-<slug>`(`<日時>` は `YYYYMMDD-HHMMSS`)に完全一致する他のディレクトリをリポジトリ相対パスで `git rm -r -q -- <パス>`(無視された画像が残れば相対パスの `rm -r -- <パス>`。絶対パスは `guard-bash` に拒否されるため使わない)で消す。削除があれば `codiel(finalize): 途中の E2E のレポートを消す (<slug>)` でコミットする(他の run には触れない)。
7. `<plugin-root>/references/services/vcs-<state.vcs>.md` の「push する」が「行わない」なら、この手順を飛ばす。`state.pr.url` が null なら、確かめずに「push する」を行う。null でなければ「PR の状態を読む」で PR が開いているか(`OPEN`)を確かめ、開いていれば「push する」を行う。開いていない(adjust の間にマージかクローズされた)ときは push せず、PR も作らない(マージ済みの PR のブランチへの push は PR に届かず、finalize では PR の作成を hook が拒む)。`mark-ask finalize --slug <slug>` の後に、AskUserQuestion で次の2つを聞く。
    - 「コミットを run ブランチに残して終える(推奨)」: `resume --slug <slug>` で戻し、手順8へ進む。結果レポートの冒頭に、PR の状態と、PR に入っていないコミット(「PR の状態を読む」が返す PR の head のコミットから HEAD までの `git log`)と、人が新しい PR を出すか `<state.baseBranch>` へ取り込む必要があることを載せる。
    - 「新しい PR で届ける」: `resume` を呼ばずに `adjust-start --slug <slug>` で adjust に入り、`references/adjust.md` の「終え方」の手順4・5に従い、戻り先の問いは出さずに `pr` にして `adjust-end` を呼ぶ。`pr` フェーズが新しい PR を作る。finalize は、再び adjust を終えた後に、手順1からやり直す。

8. 残っている worktree とそのブランチをすべて削除する。
9. `codiel-state finalize` を呼ぶ前に、次を含む結果レポートを組み立てる。
   - 原文の要望ごとの「達成 / 未達 / 要確認 / 持ち越し」の表
   - `references/failure-records.md` の「一覧」に従う失敗の記録の一覧
   - 手順4で `## 合意済み事項` に追加した修正判断の行(無ければ「なし」)
   - 持続層への取り込み結果: 取り込んだ領域ファイルのパス、または飛ばした具体的な理由(`domains` が空かつ `## 意図的な制約` が「なし」だった、確認で領域を決めなかった、など)
   - 持続層の改訂結果: `steps/intent-sync/report.md` の `改訂`・`削除`・`見送り`・`書かずに終えた矛盾`・`違反` の行一覧(無ければ「なし」)。`改訂`・`削除` は最後の `codiel(intent-sync):` で始まるコミットから HEAD までの fix-loop 差分と照らし、前提が崩れていれば「要確認」を添える
   - 設計資料の更新結果: 更新した設計資料(`docs/intents/design/<種別>.md` か、`basicDesignDir` 側の成果物)のパス、または当たる種別が無かった旨
10. 次を実行して `status` を `awaiting_outcome` にし、結果レポートを出力して終了する。
    ```
    codiel-run codiel-state.mjs finalize --slug <slug>
    ```

## サブ intent を持つ run

`mode` が `workflow` の run では、次のとおり変える。サブは `codiel-state subs --slug <slug>` で読む。

- 手順1と手順2の原文は、親 intent の原文と、原文を持つサブ intent の原文である。原文のセクションが `<!-- codiel:see-parent -->` だけのサブ intent は、原文を持たない。派生文には、全サブ intent の派生文と、サブの `design.md` を含める。
- 手順3の `status` は、親 intent と、`dropped` が true でない全サブ intent に同じ値を書く。
- 手順4の `reports/fix-decisions.md` には、`dropped` が true でないサブの `subs/<サブ>/reports/fix-decisions.md` を含める。`subs/<サブ>/archive/` の下のものは含めない。サブの論点は、そのサブ intent の `## 合意済み事項` と `## 変更履歴` に書く。
- 手順6では、名前が `<日時>-<サブ>` に完全一致するディレクトリも対象にする。`<サブ>` は `subs` の出力の slug のうち、`dropped` が true でないものである。親のものもサブのものも、`git diff --name-only --diff-filter=A <state.baseBranch>...HEAD` に出るディレクトリだけを対象にする。仕様のディレクトリごとの最後の実行は、親とサブの実行を合わせた中で決める。
- 手順8では、`dropped` が true でないサブの worktree を消してから、`git branch --list --format='%(refname:short)' 'codiel/<slug>--*'` に残るブランチを、外したサブのものを除いて削除する。既に無いものは、そのまま進む。リモートのブランチは消さない。
