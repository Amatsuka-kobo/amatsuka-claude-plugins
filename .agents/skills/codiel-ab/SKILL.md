---
name: codiel-ab
description: codiel の指示書(skills・references・commands)や run の手順を変更したとき、改修前後の codiel で同じ題材の run を人なしで回し、コスト・run の進み方・成果物の質・指示への違反を表で比べるために必ず使用する。「codiel の前後比較して」「改修で run が悪くなってないか測って」「ぶれの基準を取り直して」などが該当する。トークンの集計だけ、他のプラグインの測定、run を1回動かすだけの確認には使わない。
---

# codiel の run の前後比較

改修前と改修後の codiel で同じ題材の run を自動で回し、コスト・run の進み方・成果物の質・指示への違反の4項目を比べる。

## 採取する

採取の前に次を確かめる。

- `sbx template ls` に `codiel-ab-base:v1` がある。無ければ `python3 tools/codiel_ab.py template` で作る。
- リポジトリのルートに `sandbox.local.env` があり、`CLAUDE_CODE_OAUTH_TOKEN` に値が入っている。無ければ、`sandbox.local.example.env` をコピーして値を書くようユーザーに頼む。
- `sbx` が使えないときは採取せず、ユーザーに伝える。

リポジトリのルートで次のコマンドを実行する。次は例示であり、値は実際の内容に置き換える。

```bash
mkdir -p ~/codiel-ab-out
setsid nohup python3 tools/codiel_ab.py run \
  --before <変更前のコミット> --after <変更後のコミット> \
  --out ~/codiel-ab-out/<日付>-<題> \
  --answers .agents/skills/codiel-ab/assets/answers.json \
  --scale 標準 --models sonnet,opus --runs 1 \
  > ~/codiel-ab-out/<日付>-<題>.log 2>&1 < /dev/null &
```

- 採取の前に、run の本数(モデルの数×回数×2)と、1本が1千万〜2千万トークンを使うことをユーザーに示し、承認を得る。
- `--before` には指示書を変えた最初のコミットの親を渡し、`--after` には最後のコミットを渡す。
- `/codiel:init` が対象プロジェクトに置くものを変えたときは、改修後の配置にした題材のコミットを `--start-after` に渡す。`--start` には改修前の配置のコミットを渡す。
- 変更をまだコミットしていないときは、`--after WORKTREE` を渡す。作業ツリーは最初の実行で複製されるので、同じ `--out` で続けても後の変更は入らない。
- `--scale` には、変えたスキルが読まれる規模を渡す。`軽量` の run は discuss と design を通らない。
- 既定の題材は、承認済みの intent 文書のパスである。チケットから intent 文書を書く手順を変えたときは、`--intent "$(cat .agents/skills/codiel-ab/assets/ticket.md; echo; echo 規模は標準で進める。)"` を渡し、題材をチケットの全文にする。文の中の規模は `--scale` と揃える。`ticket.md` の背景にある `data/todos.json` は題材に無い。現状をコードで確かめるかを測るために入れた誤りなので、直さない。
- intent の承認を廃止した後(#876 以降)の codiel は、規模を質問せずに決める。前後ともそのコミットなら、既定の題材に `--intent "docs/intents/2026-10-02-todo-title-search.md 規模は標準で進める。"` のように規模を付ける。改修前が #876 より前なら、パスの後の文が自由記述として扱われるので、`ticket.md` の全文を題材にする。
- モデルには Sonnet と上位モデルの両方を含める。
- run は1本ずつ順に回り、1本に十数分から数時間かかる。セッションから切り離して起動し、ログの `end` の行で進み具合を確かめる。
- 新しい比較は、まだ無い `--out` で始める。`--out` はリポジトリの外に置き、再起動で消えない場所を選ぶ。
- 途中で止まった採取は、同じ引数と同じ `--out` でもう一度実行する。終わった run は採り直されない。
- ログが `採取を止めた` で終わったときは、sandbox か認証が失敗している。理由を直してから、同じ引数で再実行する。

## 人への質問に代理で答える規則

run の中の質問は、`assets/answers.json` の規則と上から順に照らし合わせ、最初に当たった規則で答える。

- 規則の `when` は選択肢のラベルと照合する正規表現であり、`pick` は選ぶラベルと照合する正規表現である。
- 選択肢のラベルが run ごとに変わる質問には、質問文と照合する正規表現を `question` に書く。`question` を書いた規則は `when` を省ける。`question` と `when` の両方を書いた規則は、両方に当たる質問にだけ使われる。
- 先頭の選択肢を選ぶ規則は、`pick` を `.` にする。
- どの規則にも当たらない質問には先頭の選択肢で答え、その質問は「規則に無い質問」として表に出る。
- 「規則に無い質問」が出たら、その質問に当たる規則を `answers.json` に追加する。追加した後は、新しい `--out` で前後の両方を採り直す。
- 規則を変えると前後の条件が変わるので、変える前の台帳の値とは比べない。
- `answers.json` を直すときは、選択肢に「中止」を含む確認で、「中止」以外を選ぶ規則を保つ。
- 1.3 以前の codiel を改修前として測るために、Raguel の ASK には「このまま承認」を、STOP には「妥当として止める」を選ぶ規則も残す。

## 質を判定する

採取が終わってから、同じモデル・同じ回の前後の成果物を、どちらが改修後かを伏せて比べさせる。

```bash
python3 tools/codiel_ab.py judge --out <out> --prompt .agents/skills/codiel-ab/assets/judge.md --reps 2
```

- 判定はホストの `claude -p` で動き、組の数×`--reps` 回分のトークンを使う。回数をユーザーに示してから実行する。
- 左右の入れ替えが釣り合うよう、`--reps` は偶数にする。
- 「判定を採れなかった」が出たら、同じコマンドをもう一度実行する。採れた判定は採り直されない。
- 判定の観点を変えるときは `assets/judge.md` を直し、`<out>/judge` を消してから判定し直す。

## 結果を読む

```bash
python3 tools/codiel_ab.py report --out <out> --contracts .agents/skills/codiel-ab/assets/contracts.json
```

- 「有効な run」が0の run は、複製した codiel を読んでいないか、transcript が無い。比較から外し、原因を直して採り直す。
- 「finalize まで完走」が0の run は、「run ごとの記録」の終わり方と止めた理由を読む。
- 終わり方が `idle`・`max-hours`・`max-replies` の run は、ツールが打ち切った run である。`exited` の run は、finalize の前に claude が終わった run である。どちらも `<out>/runs/<前後>/<モデル>-<回>/stream.jsonl` の末尾を読み、止まった場面を報告する。
- 規模・モデル・規則・template が同じぶれの基準が台帳に無いときは、比べる前にその条件でぶれの基準を採る。
- 前後の差は、台帳にある「ぶれの基準」の同じ指標の差と比べる。ぶれの基準の差を超えない差は、差があると判定しない。
- 「契約の違反」と「hook が確認を求めた操作」が改修後だけで増えたときは、「run ごとの記録」の内容を読み、削った規律との対応を報告する。
- 「Raguel の評価回数」「Raguel の ASK」「Raguel の STOP」は、Raguel を使う 1.3 以前の run にだけ出る。1.4 以降の run には出ないので、1.3 以前の記録の値と比べない。
- 質の判定では、改修後の勝ちと改修前の勝ちの数を、ぶれの基準の同じ観点の数と比べる。

### 契約の検査を追加する

`assets/contracts.json` は、指示書を変えても保つ書式を検査する。

- 改修で残すと決めた書式の契約を、検査として追加する。
- `target` には、`commits` か、`<out>/runs/<前後>/<モデル>-<回>/` を起点にした glob を書く。
- `require` には全部が当たるべき正規表現を書き、`forbid` には当たってはならない正規表現を書く。
- `skip` に当たる対象は検査しない。
- 追加した検査が改修前の run でも違反になるときは、検査の正規表現が誤っている。正規表現を直す。書式そのものを変えた改修の検査は例外とし、改修前だけの違反は直さない。
- 「run ごとの記録」の「対象が無かった契約」に出た検査は、`target` の glob を直す。その規模で通らないフェーズの検査は直さない。

## 台帳に残す

```bash
python3 tools/codiel_ab.py report --out <out> --contracts .agents/skills/codiel-ab/assets/contracts.json \
  --ledger .agents/skills/codiel-ab/assets/ledger.jsonl --title "<日付> <題>"
python3 tools/codiel_ab.py ledger --ledger .agents/skills/codiel-ab/assets/ledger.jsonl
```

- judge を終えてから、報告の前に、比較の結果を台帳に残す。`--title` には、同じ日の別の比較と区別できる題を付ける。
- 同じコミット同士を比べた結果は、題を「<日付> ぶれの基準(<規模>)」にして残す。
- 題材を `--start` か `--intent` で替えた採取は、題の括弧の中に題材を添える。
- codiel の手順・代理回答の規則・題材・モデルの解決先・sandbox の template のどれかが変わった後は、ぶれの基準を採り直す。

## 報告する

報告には次を書く。

- 前後のコミット、規模、モデル、回数、打ち切った run の本数
- 列を変えずに載せた、`report` の表
- ぶれの基準を超えた指標と、その前後の値
- 規則に無い質問、契約の違反、hook が確認を求めた操作の内容
- 質の判定の数と、前後それぞれの判定の理由の実例1つずつ
- 改修を採るか戻すかの判断に使える所見

## 台帳をコミットする

規則・検査・判定の観点を直したときと、台帳に行を追加したときは、報告の後に `assets/` をコミットする。
