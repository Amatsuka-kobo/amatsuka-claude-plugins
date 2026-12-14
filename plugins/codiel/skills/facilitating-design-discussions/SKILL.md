---
name: facilitating-design-discussions
description: Codiel の discuss フェーズで、オーケストレーター本体が agenda.md を基にユーザーと論点を議論し合意を discussion.md に記録するとき、および design フェーズのウォークスルーで design.md をユーザーに確認し新しい画面の名前を決めるときに使う。orchestrating-runs が名指しで起動する。
---

# ディスカッション進行規約

discuss フェーズの進行と `<runsDir>/<slug>/discussion.md` への合意記録、および design フェーズの設計ウォークスルーを担う。質問の前の `mark-ask <phase> --slug <slug> --kind confirm` と回答後の `resume --slug <slug>` は `orchestrating-runs` §2.4に従う(`<phase>` は discuss では `discuss`、ウォークスルーでは `design`)。

## チェックリスト(discuss フェーズ)

1. `agenda.md` の論点を一覧にして本文に書く。各論点について、背景を1行、推奨案とその理由を1行で書く。
2. 「論点ごとに議論する」か「すべて推奨案で進める」かを AskUserQuestion で聞く。後者が選ばれたら5へ進む。
3. 論点を1つずつ、本文で説明してから AskUserQuestion で聞く。
   - 本文には、`agenda.md` のその論点の背景、選択肢ごとの概要とトレードオフを並べた比較表、推奨案と理由を書く。比較表の列は「選択肢・概要・トレードオフ」とする。
   - 質問文は論点を一言で問う短い文にし、本文の説明を繰り返さない。各選択肢の説明は1行に収める。
   - 選択肢のラベルは短い名前にする。推奨案を先頭に置き、ラベルの末尾に「(推奨)」を付ける。
   - 後に論点が残り、選択肢が合計4件に収まるときは、「残りの論点をすべて推奨案で進める」を選択肢に含める。収まらないときは含めず、ユーザーが自由記述で一括採用を伝えたら5へ進む。
   - 選択肢に収まらない議論をユーザーが求めたら、通常の対話に切り替える。
   - `agenda.md` に無い論点をユーザーが持ち出したら、その場で決定しない。`preparing-design-agendas` の書式で `agenda.md` に追記し、他の論点と同じく本文で説明してから聞く。
4. 回答ごとに決定・理由・却下案を `discussion.md` に記録する。ユーザーが明示していない内容は決定にせず、回答が曖昧なときは聞き直すか `- 状態: 未決` にする。保留された論点も `- 状態: 未決` で残す。
5. 一括採用が選ばれた残りの論点は、推奨案を決定とし、理由を「ユーザーが推奨案の一括採用を選択」として記録する。
6. 全論点の記録後、決定の一覧と未決の有無を示し、確定して design へ進むか最終確認を取る(修正があれば該当論点に戻る)。
7. 未決の論点が残るときは、未決を前提に設計して設計ウォークスルーで再提示することを示し、了解を得る。
8. `<runsDir>/<slug>/` の `agenda.md` と `discussion.md` を `orchestrating-runs` §2.1の形でコミットし、`node <plugin-root>/scripts/codiel-state.mjs complete-phase discuss --slug <slug>` でフェーズを完了する。

## discussion.md の書式

項目名は変えない。以下は形の例であり、`<>` の値は実際の内容に置き換える。

```markdown
# discussion: <intent のゴール>

## 論点 1: <agenda.md と同じ論点名>

- 状態: 決定 | 未決
- 決定: <ユーザーが選んだ内容。未決なら「-」>
- 理由: <ユーザーの発言に基づく理由>
- 却下案: <却下された選択肢と却下理由。なければ「なし」>
```

## 設計ウォークスルー(design フェーズ)

`design.md` を書き終えたら、`raguel-gating` の `evaluate_design` を呼ぶ前にこのスキルの `references/design-walkthrough.md` を読んで従う。作業の契約が設計ウォークスルーを行わないと定めるときは、行わない。

## 中断再開(discuss フェーズ)

- `agenda.md` が無く、`discussion.md` に「論点なし」の記録も無いときはアジェンダ作成から始める。
- `agenda.md` が無く、`discussion.md` に「論点なし」の記録があるときは discuss を終えて design へ進む。
- `agenda.md` があり、`discussion.md` が無いか「状態: 未決」の論点が残るときはチェックリスト3に戻り、未決の論点を本文で説明し直してから聞く。
- 全論点が決定済みのときは最終確認から再開する。

## 待機

ユーザーの回答を待つときは、「discuss フェーズ: 論点 <N> の回答待ち」のように待つ理由を最後のメッセージに書いてから停止する。
