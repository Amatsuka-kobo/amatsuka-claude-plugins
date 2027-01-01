# 引数ごとの取り込み

手順2で起動時の引数が Issue 番号または intent パスのときに読む(以後の正本は intent 文書になる)。

## Issue 番号

Workflow モードの取り込みのほかでは、Issue を読む前に、`.codiel/runs/*/state.json` から、`issue` がこの番号で、`status` が `stopped` か `awaiting_outcome` の run を探す。`docs/intents/` の frontmatter の `issue` がこの番号の intent についても、その run を同じ条件で確かめる。あれば、slug・`status`・intent のパスを示し、AskUserQuestion で「その run の続きを進める」「新しい run を始める」を聞く。続きを進めるなら、入口をその intent のパスに替えて、`SKILL.md` の手順0からやり直す。

`../../../references/services/ticket-<ticket>.md` の「課題を読む」で本文とコメントを取得し、`../../../references/intent-format.md` の「intent-issue の本文」に従って初稿と材料にする。Issue の URL を `## 出典` に書く。

## intent パス

frontmatter `run` または `state.intent` で未終端の run が見つかれば、`orchestrating-runs` の `references/resume.md` で再開する(`state.intent` だけで一致した run は slug・intent パス・現在フェーズを示して確認してから続ける)。

- 未終端の run が無く作業ツリーにもファイルが無いときは、パス不在を示してユーザーに確認する。
- ファイルが `docs/intents/` の直下に無いか、frontmatter に `intent` が無いときは、intent 文書でないものとして扱う。元のファイルは書き換えずに材料として読み、そのパスを `## 出典` に書いて、新しい intent を作る。Workflow モードでは「依頼から始める」に従う。
- run が無く、intent の `status` が `done` のときは、達成済みであることを示し、AskUserQuestion で「この intent でもう一度進める」「やめる」を聞く。
- ファイルがあれば、記載済み内容を確定扱いにして不足分から手順3を始める。
- frontmatter の `intent` が `v2` か `v1` なら、`../../../references/intent-format.md` の「v2 と v1 の読み方」で読む。v3 に直すかも、同じセクションに従って決める。直すときは、手順5の (1) で元のファイルを書き換え、`## 変更履歴` に書式を直したことを1行記録する。
