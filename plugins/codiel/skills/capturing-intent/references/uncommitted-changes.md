# intent 以外の未コミットの変更の扱い

手順5の (3) で intent 以外の未コミット変更があるときに読む。変更内容をユーザーに示して扱いを決める。

- 終える(intent-only)とき: 他の変更には触れず作業ツリーに残す旨を伝える。
- 続行するとき: 後続の `git switch -c` で未コミット変更が run ブランチへ持ち越されることを示し、AskUserQuestion で「コミットしてから始める(推奨)」「退避する」「持ち越す」を聞く。
  - コミットしてから始める: 変更内容を示し、対象パスを指定して `git add -- <パス>` とコミットを行う(他の変更を巻き込まない)。
  - 退避する: この (3) の中で `git stash push -u -m <タグ> -- <intent 以外のパス>` を実行する(`-u` とパス指定を必ず組にする)。
  - 持ち越す: `evaluate_code` の未コミット検査と pr フェーズ前の `git status --short` 確認(`orchestrating-runs` §2.1)で止まること、および run と無関係なファイルなら run 作成前のこの (3) の中で `.codiel/config.json` の `raguel.subject.ignoreUncommitted` に glob を宣言できることを伝えて進む。
