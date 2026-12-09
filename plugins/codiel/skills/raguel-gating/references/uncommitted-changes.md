# 未コミットの変更で入力の誤りが返ったとき

`evaluate_code` が未コミットの変更を理由に入力エラー(`isError`)を返したときは、パスごとに分けて扱う。

- このフェーズで変更した成果物なら、コミットしてから呼び直す。
- 会話記録など run と無関係なファイルは run ブランチへコミットしない。`.codiel/config.json` の `raguel.subject.ignoreUncommitted` に宣言済みのパスは検査対象外なので、未宣言のパスだけを扱う。未宣言の無関係ファイルがあるときは `mark-ask <phase> --slug <slug> --kind confirm` で `awaiting_human` にしてから AskUserQuestion で、人が run の外で `ignoreUncommitted` に追加するか(ソースのパスは宣言しない)、そのファイルを退避するかを聞く。
