# Codiel オーケストレーター設計書

成果物の振る舞いを定義した intent 文書を起点に、discuss → design → テスト仕様 → 開発計画 →
実装 → 回帰テスト → intent-sync → PR → レビュー → 修正を一気通貫で行うオーケストレーターと、
それを支える skills / hooks / docs の設計。起点は GitHub Issue に限らず、Issue 番号・
確定済み intent 文書のパス・省略のいずれからも始められる(§2)。

各フェーズの成果物は、discuss での人との合意と、design の1回のレビューと、review フェーズの観点別のレビューと
fix-loop で確かめる。intent 文書は承認を取らずに確定し、方向の違いは discuss と adjust で直す(§19)。
`codiel-state` が確かめるのはフェーズの状態で、人が合意した証拠は受け取らず、記録もしない。hooks も合意の有無を見ない。
フェーズの遷移は `codiel-state` が機械的に検証し、書き込みと投稿は hooks が止める。
AI の暴走のうち、フェーズ飛ばしとテストの改竄は `codiel-state` と hooks が抑え、discuss の合意を得ずに先へ進むことは手順が抑える(§18)。
この組み合わせで抑えるハーネスエンジニアリングを行う。

- スキルの記述様式は superpowers を模倣する(チェックリスト・プロセスフローチャート)。HARD-GATE と Red Flags は廃止した(§6 に理由)。
  ただし superpowers への依存はなく、プラグインとして自己完結する。
- **設計工程は人間と共同で行う**: run が止まらずに進む間の常設の人間参加ポイントは、discuss(論点の合意)と
  ベースブランチへのマージの2つである。軽量な run は discuss を skip するので、マージだけになる。
  adjust(人との会話)は既定で無効で、有効にした run(§3)だけ triage の後に加わる。
  このほかに人を待つのは、§2「人への確認」に挙げる種類の確認と、ユーザーの割り込みのときである。
- **Claude Code 上で完結するプラグインである**(下記「実行環境の制約」)。

## 0. 実行環境の制約(最重要)

本プラグインは **Anthropic API を使用できないユーザーも使える**ことを必須要件とする。

- **Anthropic API を呼ぶ実装は一切持たない**。`ANTHROPIC_API_KEY` を前提にしない。
  LLM が必要な処理はすべて Claude Code の機構(メインセッション・サブエージェント)で賄う。
- **CLI 単体での運用(Python スクリプトや独自 CLI をユーザーが直接叩く運用)は想定しない**。
  ユーザーとの接点は Claude Code のスラッシュコマンド(`/codiel:init`, `/codiel:run`, `/codiel:test`)のみ。
- 同梱スクリプト(`codiel-state`、hooks、install-harness.sh)は **node / bash のみ**で書く
  (Claude Code が既に依存しているランタイムに閉じる。Python 等の追加ランタイムを要求しない)。
  これらはオーケストレーターや hooks が内部的に呼ぶ決定論的な補助であり、LLM 呼び出しを含まない。
- この制約に反する設計変更(API クライアントの追加、外部 LLM サービス連携、
  ユーザーに CLI 操作を要求するフロー)は、実装フェーズでどれだけ便利に見えても採用しない。

## 1. 決定済みの前提(ブレインストーミングでの合意)

| 論点 | 決定 |
|---|---|
| 実行環境 | Claude Code 上で完結。Anthropic API 不使用・Python 等の追加ランタイム不使用・ユーザーへの CLI 操作要求なし(§0) |
| superpowers の扱い | スタイルのみ模倣。依存しない自前スキル群 |
| 人間の参加 | 常設の人間参加ポイントは、discuss とベースブランチへのマージの2つ。intent 文書の承認は 1.6 で廃止した(§19)。triage の後の adjust は既定で無効で、有効にした run だけで人を待つ。それ以外は、§2「人への確認」に挙げる種類の確認だけで、自律 |
| 成果物の置き場 | 対象プロジェクトの `.codiel/` 配下。feature ブランチにコミットする |
| コマンド構成 | `/codiel:run [--workflow] [<Issue番号> \| <IssueのURL> \| <intentパス> \| <やりたいこと>] [<規模や起票の指定>]`(省略可。オーケストレーター)+ `/codiel:test`(単独テスト実行)。state による再開機能 |
| 連携するサービス | 課題を置くサービス(`ticket`)と、コードを置くサービス(`vcs`)を別々に持つ。`none` は、投稿せず記録だけで終える。§0 で `.codiel/config.json` の設定か自動判定から決め、run の間固定する。設定に書かれたサービスを使えないときは、`none` に替えずに止まる(§2) |
| 実行モデル | メインセッション=オーケストレーター。文書(agenda.md・design.md・dev-plan.md・discussion.md・intent 文書と、持続層の領域ファイル・設計資料)の執筆と、テストコマンドの実行は、オーケストレーターが自分で行う。spec.md / cases.md・テストコード・実装・レビュー・E2E の実行は作業の単位とし、委譲するかは運用方針に任せる(1.1。§7) |
| テスト仕様書 | run 使い捨てではなく**機能単位の永続資産**。機能更新時に仕様書を更新しテストケースを再生成する |
| テスト体系 | 仕様書駆動テストは **Playwright 等の E2E** とユニットテストの両方。どちらも `spec.md`・`cases.md` を持ち、test-code フェーズが実装より先に書く(決定 73) |
| 実装の単位 | frontend / backend / data のドメイン別に分ける |
| レビューの単位 | application / doc / security / generic の観点別に分ける。application は画面・API・スキーマ・インフラの変更をまとめて見る(1.3) |
| ドメイン縮退 | ドメイン分割が馴染まないプロジェクトは、ドメインマップを `generic` 1 つに縮退させ、実装とレビューの単位も汎用の 1 つで回す |
| runId / 再開 | runId は intent フェーズで決めた **slug**(英小文字ケバブケース)。1 つの run は `.codiel/runs/<slug>/` に state を 1 つだけ持ち、止まった run も同じ state のまま `reopen` で戻して再開する |
| 結末の記録 | **マージ検知を自動化**: codiel コマンド起動時に未確定 run の PR 状態を、コードを置くサービスに応じた手順で走査し、`codiel-state record-outcome` で自動記録。incident と、自動で判定できない run の approved・rejected は、人間の明示申告 |
| 役割別書き込み制御 | guard-write が **deny** するのは、取り消しにくい操作と、テストの保護に要る書き込みである。git で戻せる書き込みは通す(分岐の一覧は `guard-write-policy.md`。投稿系のフェーズ・マーカー・ラベルの検査は guard-bash が deny する。§8)。hooks が機械的に制御するのはフェーズ単位まで(エージェント個体を識別できないため)。ドメイン単位の規律はエージェント定義とレビューで担保 |
| 設計ディスカッション | 常に実施・アジェンダ駆動型(論点抽出・進行・記録=オーケストレーター、決定=ユーザー)。discuss は非 GATED、ウォークスルーは design フェーズ内。詳細は `harness-docs/superpowers/specs/2026-07-10-codiel-discuss-phase-design.md` |

## 2. 全体フロー(フェーズと `pass-gate`)

コード上の `STAGES`(正本 `plugins/codiel/src/codiel-state.ts`)は次の 15 ステージである。`workflow` は 1.2 で、`adjust` は 1.3 で足したステージである。`adjust` は、state の `adjustEnabled` が false の run を除き、triage の後に進める(§3)。`workflow` を進めるのは、`mode` が `workflow` の run だけである。標準の run では `init` が `SKIPPED` にし、`mode` が `workflow` の run では design から implement までを `SKIPPED` にする(§13)。テスト駆動の
順序(決定 73)により、test-code フェーズが test-spec / dev-plan と implement の間に入る。

```
/codiel:run [--workflow] [<Issue番号> | <IssueのURL> | <intentパス> | <やりたいこと>] [<規模や起票の指定>]
   │
   ▼
[intent]       オーケストレーター本体がチケットとプロジェクトを調べて ASIS(現状)を書き、TOBE に
               成果物の振る舞いを定義して、intent 文書 `docs/intents/<slug>.md` に確定する
               (capturing-intent の手順)。規模も自分で決める。連携するサービス(`ticket` と `vcs`)は §0 でこのフェーズより前に判定し、run の間
               固定する。
               ▶ intent 文書のコミットの後に `pass-gate`。振る舞いの一覧と規模を会話に示し、承認は待たない
   ▼
[discuss]      オーケストレーターが論点リスト agenda.md を作成(選択肢・トレードオフ・推奨案。
               intent の不明点と、AI が仮に決めた振る舞いを論点化)→ ユーザーとディスカッション
               (「すべて推奨案で進める」ショートカットあり)→ 合意を discussion.md に記録し、
               同じコミットで intent 文書の `## TOBE` などを合意に合わせる
               (軽量な run では skip)
               ▶ `complete-phase`(ゲートなし)
   ▼
[workflow]     `mode` が `workflow` の run だけが進める(標準の run では init が SKIPPED にする)。
               サブ intent ごとに、design からサブ PR までを Workflow で並列に進め、レビューと
               修正の後に親ブランチへ入れる。この run では、下の design から implement までを
               init が SKIPPED にする(§13)
               ▶ `pass-gate`(全サブのマージの後に 1 回。サブのフェーズはサブの state で `pass-gate` を通す)
   ▼
[design]       設計書 design.md を執筆(軽量な run では skip し、intent と持続層を直接使う)。
               `## 影響を受ける機能単位` にテストの仕様のディレクトリ(§4)の ID を列挙し、既に
               ある画面の仕様を更新するときはその名前を、新しい画面には決めた名前を書く
               (決定 81)。各項目には失敗したときの振る舞いを書く。対象は利用者に見える失敗と
               データを失う失敗である。軽量な run と軽量のサブでは intent の `## 実装方針` に書く。
               執筆後、読み取りだけの単位が design.md を discussion.md の決定と照らして
               1 回だけレビューし、オーケストレーターが採否と理由を `steps/design-review/review.md` に
               書いて、採った指摘を直す。要点はユーザーに示すが、承認は待たない。未決の論点は
               オーケストレーターが決めて理由とともに design.md に書く。discuss の決定や持続層の制約と
               衝突する事実があるときだけユーザーに聞く。
               ▶ レビューの指摘を直した後に `pass-gate`
   ▼
[test-spec ∥ dev-plan]  並列(設計書 2026-10-01-codiel-run-speedup-design.md §10.3):
               1. オーケストレーターが仕様のディレクトリを同定する(軽量でなければ design.md の
                  一覧を使い、軽量な run では新しい画面の名前もここで決める)
               2. test-spec: 影響を受ける機能単位ごとにテスト仕様書 spec.md を新規作成 or 更新し、
                  続けて ID 付きテストケース表 cases.md を(再)生成する単位を始める(委譲したら待ちを記録する)
                  (§4)
               3. dev-plan: test-spec の単位を委譲したらその間に、オーケストレーターが開発手順書 dev-plan.md を
                  書く。各ステップにドメイン(frontend/backend/data)タグ・触るファイル・前提
                  ステップ・通すテスト(仕様のディレクトリの ID)を書く。文書の先頭に
                  `## 環境準備`(worktree で依存をインストールするコマンド)と `## 生成物`
                  (ビルド生成物を各ステップでコミットする方式 a か、全 wave の後の最終ステップで
                  まとめる方式 b か)を置く
               4. spec の単位が終わったら(委譲したときは完了通知を受けたら)、報告を書いて待ちを消し、
                  全仕様のディレクトリの spec.md・cases.md を、ゲートの前に 1 回だけレビューする。
                  指摘はオーケストレーターが採否を決め、採った指摘をすべて直す(レビューはし直さない)
               (観点: ケースの根拠と必要性・ケースの数・役割の重なり・設計書に書いた振る舞いの
               ケースの有無)
               ▶ `pass-gate` ×2(dev-plan と test-spec をそれぞれ独立に通す)
               TOBE に観測可能な振る舞いの変化が無く、既存のテストの変更も、変更前の振る舞いを固定するテストの追加も要らない run は、
               オーケストレーターがそう判定して理由を記録し、test-spec を `skip-phase` してから dev-plan を進める。dev-plan の各ステップの
               通すテストは「なし」、検証コマンドは既存のテストにする。dev-plan のゲートと文書の
               コミットの後に test-code も `skip-phase` し、test-loop は既存のテストを回帰として回す
               (記録されたテストが 0 件なら test コマンドの結果で判定する)
   ▼
[test-code]    仕様のディレクトリごとに worktree を作り、cases.md からテストコード(ユニットと
               E2E)を実装より先に並列で書いて実行し、失敗すること(Red)を確かめる。テストを
               通すコードはまだ書かない。置いたテストファイルのパスを spec.md の frontmatter
               `tests` に記録し、完了したディレクトリから run ブランチへ順に
               マージする。cases.md の誤りを見つけたら、直すかをオーケストレーターが決め、
               直すときは直す単位を挟んでからやり直す。
               全ディレクトリのマージ後、ゲートの前に、テストコードの差分を 1 回だけレビューする
               (観点: ケースとテストの 1 対 1・Red の理由・置き場・テストの整理の制約・
               テストの書き方・実行時間・
               実行するケースの範囲)。指摘はオーケストレーターが採否を決め、採った指摘を
               すべて直す(レビューはし直さない)
               ▶ `pass-gate`(全ディレクトリのマージ後に 1 回)
   ▼
[implement]    `codiel-state waves` が計算した実行順(触るファイルが重ならない範囲で最大 4 ステップ
               の wave に分け、lockfile を触るステップは単独の直列グループにする)で、各 wave を
               worktree に並列実装する。各ステップは、そのステップまでで通る仕様のディレクトリ
               (ユニットと E2E の両方。E2E も除外しない。決定 80)を「通すテスト」として通す
               (Green)。wave のマージの後、そのグループの通すテストを run ブランチで実行して確かめる
               (プロジェクトの test コマンドと `units/` はオーケストレーターが自分で、`e2e/` は実行の単位にする)
               全 wave の後に、implement の差分の保守性のレビューを 1 回だけ行い、採った指摘を直して
               通すテストを実行し直す(レビューはし直さない)
               ▶ `pass-gate`(全 wave の後に 1 回)
   ▼
[test-loop]    記録された全テスト(各 spec.md の `tests`)とプロジェクトの test コマンドで回帰を
               確認し、全件が通るまで修正を繰り返す。判定が出て期待と違うもの(NG)は仕様の
               ディレクトリごとに worktree で修正し、判定が出ないもの(broken)は原因が
               テスト側と確かめたら `set-test-edit` で保護を外して直し、プロダクト側なら NG として直し、
               決められなければ人に聞く。テストを書く手順は持たない(§5)
               ▶ 全件が通ったら `pass-gate`
   ▼
[intent-sync]  run の間に決まった TOBE の変更と、実装方針などの変更を intent 文書へ反映する。
               `docs/intents/domains/` の持続層と、run が当たる種別の `docs/intents/design/` の設計資料を更新する
               (当たる種別が無い run では更新しない)。`basicDesignDir`(既定 `docs/design`)の下にファイルがあれば、
               設計資料は `basicDesignDir` の下の成果物を更新し、`docs/intents/design/` には書かない(1.1.1)。
               既にある成果物は直接編集し、無い種別だけを `basicDesignDir` の下に新しく作る(1.1.8)。
               どちらもオーケストレーターが書き、ゲート通過の直後にコミットする。intent の `status` は変えない
               (`done` を付けるのは finalize だけである)。
               ▶ `pass-gate`
   ▼
[pr]           `vcs` が none 以外: `codiel` ラベルの有無を確かめ(無ければ作り、作れないときは人に聞く。
               ラベルの無いサービスでは省く)、`git push` して PR を作成する(本文に intent パスを書く。artifacts は push だけ)
               / none: push せず、run ブランチと base を state に記録するだけで終える
               ▶ hooks が「pr フェーズであること + test-loop が passed」を state で検証してから許可
   ▼
[review]       diff(`git diff <base>...<branch>`)の変更パスと内容に当たる観点
               (application)+ 毎回選ぶ観点(doc/security)ごとに
               レビューの単位を作る(並列に進めてよい)。application に当たらず、
               doc の担当でもない変更パスがあるときだけ generic を足す。intent の `## TOBE` の振る舞いが未達なら
               severity high、持続層の制約に反していても、この diff が誤動作や既存の振る舞いの回帰を起こしていても high とする。所見を統合し、
               概要と全所見を1件のコメントで PR に投稿し(artifacts は課題にコメントし、none は投稿しない)、
               severity(critical / high / medium / low)を付ける
   ▼
[fix-loop]     review フェーズの review-<m>.md の所見は重大度によらずすべて直し、再レビューの
               所見は critical/high を直して medium/low を直さない。所見ごとに採用か不採用と
               理由を記録する。該当ドメインの実装の単位で修正 → 回帰テスト再実行 → 再レビューし、
               再レビューに critical/high が無ければ終える(上限は置かない。
               4 ラウンド以上は 2 ラウンドごとに「行き詰まりの打開」の新しい単位にする)
               不採用にした critical/high は反論を記録して反論済み一覧に加え、不採用にした
               medium/low は triage へ持ち越す。対応・反論・再主張は、レビュー1回につき1件のコメントで報告する
               レビューで所見が重大度によらず 0 件なら fix-loop は開始せず
               `codiel-state skip-phase fix-loop --slug <slug> --reason ...` でスキップする
               ▶ 採用した所見がすべて直り、採否が未決の critical/high が無くなったら `pass-gate`
   ▼
[triage]       fix-loop で不採用にした medium / low の指摘のうち、後で直す価値が
               あるものを、人に聞かずに起票する。ほかは見送って理由を記録する。
               `ticket` が none 以外: 起票対象の指摘を別 Issue として起票する
               / none: `status: proposed` の intent 草案として `docs/intents/` に書く
               ▶ `complete-phase`(ゲートなし)
   ▼
[adjust]       triage の後、人と AI が run の規則に縛られずに会話し、修正や Issue の起票をする。
               state の `adjustEnabled` が false の run は、triage の後の adjust を行わず finalize へ進む。
               `adjust-start` で入り(`status` は `awaiting_human`)、人が終わりを告げると、
               `adjust-end` で出て finalize へ進む。
               adjust はゲートを持たず、`start-phase`・`complete-phase`・`skip-phase` で出入りできない。
               どのフェーズの途中でも、ユーザーの発言(待っている問いへの答えでない、
               成果物か進め方を変える要望)で割り込める。割り込みでは、作成済みの成果物を
               adjust の中で直し終え、人の合図を待たずに割り込む前の続きから再開する(§14、§19)
               ▶ ゲートなし(人間が直接指示するフェーズのため)
   ▼
[finalize]     intent の `## TOBE` の振る舞いごとに「達成 / 未達 / 要確認」を
               判定する。すべて達成のときだけ
               intent の `status` を `done` にする。未達・要確認が残れば `in-progress` の
               ままにする。PR がマージかクローズ済みなら、push も新しい PR の作成もせず、
               コミットを run ブランチに残す。結果レポートには、人の判断が必要な事柄と
               人が次に行う操作だけを載せる。state を `awaiting_outcome` にして終了する
               ▶ `codiel-state finalize`
```

- 各フェーズは `start-phase` で始め、作業と成果物の確認(成果物のファイルが存在し、空でないこと)の後に、
  `GATED` のフェーズは `pass-gate`、それ以外は `complete-phase` で終える。
  `GATED`(`pass-gate` で通すフェーズ)は intent / workflow / design / test-spec / dev-plan / test-code /
  implement / test-loop / intent-sync / fix-loop の 10 フェーズである。discuss・pr・review・triage は
  `complete-phase` で、finalize は `codiel-state finalize` で進む。adjust は `adjust-start` と `adjust-end` だけで出入りする。
  `pass-gate` は成果物の中身を検査しない。成果物は、discuss での人との合意と、design の1回のレビューと、
  review フェーズの観点別のレビューと fix-loop が確かめる。人が見ない test-spec と dev-plan の誤りは、
  review が `## TOBE` と照らすときに見つかる。
  `pass-gate` は、フェーズが `in_progress` であることを確かめ(workflow は全サブのマージも確かめ)、
  通した時点の HEAD を記録する。フェーズの順序は次のフェーズの `start-phase` が検査し、
  その HEAD を使う連続性の検査は、コードを書くフェーズを最初に `start-phase` したときと、
  test-code とサブのコード系のフェーズを `skip-phase` するときだけが行う(§3)。
- review の security 観点は、秘密情報と破壊的な操作を、差分の文脈を読んで所見にする(§18)。
- 修正のループ(implement・test-code のステップの修正、test-loop、fix-loop)に上限は置かない(1.1)。
  `record-attempt` は回数を数えるだけで、止める働きは持たない。

### 人への確認

フェーズの途中でユーザーに確認するときは、次の順で行う。

1. `codiel-state mark-ask <phase> --slug <slug>` で run を `awaiting_human` にする。
2. AskUserQuestion で聞く。選択肢には、続ける答えのほかに「中止」を入れる。
3. 答えを得たら `codiel-state resume --slug <slug>` で戻す。

- 「中止」が選ばれたら、`resume` を呼ばず、`orchestrating-runs` の `references/stop-cleanup.md` の後片付けを経て `stop --slug <slug> --reason ask-aborted` で止める。
- `mark-ask` が受け付けるのは、`in_progress` か `awaiting_human` のフェーズと、`pending` の finalize である。
  次のフェーズが `pending` の合間で確認するときは、先にそのフェーズを `start-phase` してから `mark-ask` する。
- 委譲の待ちが 1 件でも残る間は、どのフェーズにも `mark-ask` を呼ばない。`awaiting_human` の間は
  `guard-write` のフェーズ制御が外れるためである。
- 常設の人間参加ポイントは、discuss(design で見つかった discuss の決定や持続層の制約との衝突の再協議を
  含む)とベースブランチへのマージである。このほかに残る確認は、次の種類である。

  | 種類 | 主な場面 |
  | --- | --- |
  | 始める対象を決められないとき | 引数が無く会話からも作るものが分からないとき、既存の intent と重なるとき、同じ Issue の run が止まっているか PR の結末を待っているとき、サブ intent のパスを渡されたとき、進行中の標準の run に `--workflow` を付けたとき、親の候補になる intent が複数あるとき |
  | 再開と復旧 | 再開する run と戻り先のフェーズ、進行中の run を止めて文書だけを直すか、達成済みの intent でもう一度進めるか、連携するサービスの変更、ほかの未完了の run の終端、`.codiel/worktrees/` の外の worktree の削除 |
  | 待ちを捨てて止める操作 | 委譲の完了を待たずに止める `--abandon-waits`、待ちが残る間の adjust への割り込み |
  | run 開始前の未コミットの変更 | コミットしてから始めるか、退避するか、持ち越すか |
  | 読めないドメインマップ | run の開始前か再開時に、担当範囲を持たせずに進めるか、マップを直すか |
  | 記録から答えが出ないときの問い | 作業者が `undecided` か `declined` で返したとき、委譲や環境の失敗が続いたとき、test-loop の broken の原因を決められないとき、Workflow のサブが返した問い、intent-sync の持続層の記述の改訂・削除、finalize で設計・実装が `## TOBE` と食い違うとき、設計資料の対象や形式を決められないとき |
  | `## TOBE` の振る舞いを変える判断 | run の差分が持続層の制約と食い違い、intent に合意を足して制約を改訂するかを決めるとき |
  | 人の操作でしか直らない失敗 | `codiel` ラベルを作れないとき、認証切れなどで push や PR の作成が失敗したとき、未解決のスレッドでマージできないとき、Workflow の起動の失敗 |
  | hook の確認 | hook が確認か拒否を返したとき |

- triage の起票の判断は聞かず、オーケストレーターが決める。
- pr フェーズの前に run の外のファイルが残るときは、聞かずに残したまま進み、finalize の結果レポートに
  一覧する。test-code の `cases.md` の誤りの報告は、オーケストレーターが `## TOBE` と design.md に
  照らして決め、判断の記録に残す。
- 次の場面では、`mark-ask` の前にアドバイザーサブエージェントへ相談し、「記録に無いので人に回す」が返った問いだけを聞く
  (手順は `orchestrating-runs` の `references/advisor.md`)。作業者が `undecided` か `declined` で返したとき、
  委譲が 2 回続けて失敗したとき、環境の失敗が実行し直しても残るとき、Workflow のサブが問いを返したとき、
  intent-sync で持続層との矛盾・古い記述・違反を確認するとき、finalize で設計・実装が
  `## TOBE` と食い違うときである。認証切れのように人の操作でしか直らない失敗、`## TOBE` の振る舞いを変える判断、
  hook が確認か拒否を返した問いは相談しない。サブエージェントは相談せず、差し戻す。
- run の途中の発言が、待っている問いへの答えでなく、成果物か進め方を変える要望のときは、
  adjust への割り込みとして扱う(§14)。

### 結末の自動同期

- finalize 後の run は state `awaiting_outcome` で残る。
- **`/codiel:run` は起動時に `awaiting_outcome` の run を走査**し(`/codiel:test` では `running-regression-tests` が
  同じ同期を行う)、`state.vcs` に応じて次のとおり自動記録する。手順の正本は
  `skills/orchestrating-runs/references/outcome-sync.md` である。
  - github・gitlab・backlog: PR の現況を確認する(`state.pr.url` が null の run は none と同じに扱う)。
    - マージ済み → `codiel-state record-outcome --outcome approved`
    - マージされずクローズ → `record-outcome --outcome rejected`
    - オープンのまま → 何もしない(次回また確認)。backlog では、run ブランチが origin のベースブランチに入っていれば approved とする
  - artifacts: origin のベースブランチに run のコミットが入っているかで判定し、確かめられなければ「未確定」として記録せず、次の同期で判定し直す。
  - none: `git merge-base --is-ancestor <run ブランチ> <ベースブランチ>` が真なら取り込み済み
    として `record-outcome --outcome approved`。偽なら squash merge・未取り込み・却下を履歴だけでは
    区別できないため、人に聞かず「未確定」として理由だけを残し、次の同期で判定し直す。人が申告すればその結末を記録する。
- 取り込み済みの run の課題を、PR のマージで閉じない構成では codiel が閉じる(§18)。
- **incident(マージした変更で実害が出た場合)は自動検知できない**ため、人間が明示的に申告したときに
  `record-outcome --outcome incident` を記録する。記録の直後に、`- 由来: incident` の失敗の記録を手元へ書き、
  次の intent-sync が持続層へ写す(§9)。

## 3. 成果物と state 管理

### 置き場と git の扱い(run の文書と intent 文書は feature ブランチにコミットする)

```
docs/intents/<slug>.md      # 確定した intent 文書(ASIS・TOBE の振る舞い・実装方針など)[git で共有]
docs/intents/domains/       # 持続層(領域ごとの意図的な制約・非ゴール)[git で共有]
docs/intents/design/        # 持続層の設計資料(種別ごとに 1 ファイル。システムの今の姿。`basicDesignDir` の下に成果物があれば使わない)[git で共有]
<runsDir>/<slug>/           # run の文書(既定 docs/codiel/runs)。フェーズを戻したときは同じパスへ書き直す [git で共有]
  agenda.md                 # ディスカッション論点リスト(選択肢・トレードオフ・推奨案)
  discussion.md             # ユーザーとの合意記録(論点毎の決定・理由・却下案)
  design.md                 # 設計書(影響を受ける機能単位の列挙を含む)
  dev-plan.md               # 開発手順書(ステップ毎にドメインタグ・触るファイル・前提ステップ・通すテスト)
<testsDir>/                 # ★永続テスト資産(既定 docs/codiel/tests。run を跨いで蓄積・更新される。§4)[git で共有]
  units/<対象ファイルの repoRoot 相対パス>/  # ユニットテストの仕様のディレクトリ
  e2e/frontend/<画面名>/             # 画面ごとの E2E の仕様のディレクトリ
  e2e/backend/<API のルートパス>/    # API ルートごとの E2E の仕様のディレクトリ
  e2e/cli/<コマンド名>/              # 画面でも API でもない入口(CLI 等)の仕様のディレクトリ
    spec.md                         # テスト仕様書(振る舞い・TOBE との対応・tests の記録)
    cases.md                        # ID 付きテストケース表(前提・操作・期待結果)。仕様書から生成
    reports/<日時>-<slug>/          # E2E のレポート(実行ごと)。results.json・summary.md・failure.md だけ共有し、画像などは共有しない
.codiel/
  config.json               # testsDir・runsDir のキーを持つ設定(basicDesignDir と、連携するサービスの ticket・vcs・ticketProject・hosts も置ける。キーが無ければ既定値。§4)[git で共有]
  worktrees/<slug>/<名前>/  # 並列実装・test-code・test-loop が作る一時 worktree(マージ後・run 終了時に削除)[.git/info/exclude で外す]
  reports/                  # /codiel:test(単独実行)のレポートと E2E のレポート [.gitignore で外す]
  runs/<slug>/              # slug は intent フェーズで決める識別子 [.gitignore で外す]
    state.json              # フェーズ進捗・ゲートを通した時点の HEAD・試行カウンタ(直接編集は hooks で禁止)
    steps/                  # ステップ・仕様のディレクトリ毎の brief.md / report.md
      step-<k>/              # implement の直列グループ・最終ステップ・run ブランチ上の修正
      test-code-<k>/         # test-code の仕様のディレクトリごとの単位
      test-loop-<k>/         # test-loop の NG 修正の単位
      merge-fix-<g>/         # implement の wave のマージ後の run ブランチ上の修正
      test-loop-project/     # test-loop のどの仕様のディレクトリにも属さない修正
    waits/                  # 委譲したときの待ちごとの返答(<id>.md)
    reports/
      test-run-<n>.md       # 各回のテスト実行結果
      review-<n>.md         # 各回のレビュー所見
      decisions.md          # 人に聞かず決めた判断(サブの分は subs/<サブ>/reports/)とアドバイザーへの相談
    rewinds/<m>/            # フェーズを戻す前の state と、戻したフェーズの steps・waits(reopen が移す)
    subs/<サブ>/            # Workflow モードのサブごとの state・steps・reports(§13)
```

- `.codiel/runs` と `.codiel/reports` の行、E2E のレポートの `results.json`・`summary.md`・`failure.md` を戻す 4 行は、
  `/codiel:init` が承認を得て `.gitignore` に足す。`.codiel/runs/` の下のファイルはコミットしない。
  末尾に `/` を付けないのは、`/` 付きの行を git がシンボリックリンクに当てないためである(Issue #758)。
  1.5.0 までの `/` 付きの行は、パスがリンクでないときだけ満たすとみなす。
  pr の前の確認で run の外のファイルが残っていたら、コミットも退避もせずに残したまま進む。
- intent 文書は run の文書の外、`docs/intents/` に置く。state の `intent` フィールド
  (repoRoot 相対パス)が指す。
- **報告はオーケストレーターが書く**: 報告のファイル(`report.md`・`test-run-<n>.md` など)はオーケストレーターが書く。委譲したときは、委譲先が報告の本文を最終の返答で返し、
  完了通知を受けた直後にオーケストレーターが `waits/<id>.md` と一緒に `.codiel/runs/` の下へそのまま書く。自分で作業したときは自分の結果から書く。
  Claude Code 本体がサブエージェントによる報告ファイルの Write を拒否するためである(決定 95)。
- **E2E のレポート**: 仕様のディレクトリごとに 1 回の実行を、メインの作業ツリーの `reports/<日時>-<slug>/`
  に置く。日時は実行する機械のローカルのタイムゾーンで `YYYYMMDD-HHMMSS` とする。`results.json` はテスト
  フレームワークの出力、`summary.md`(成功と Red の確認)と `failure.md`(失敗)はオーケストレーターが返答から書く。
  書式は `references/e2e-report-format.md`。オーケストレーターが、コード系フェーズの `pass-gate` の前と
  `codiel-state stop` の直前にコミットし、finalize で途中のパスした実行と Red の確認の実行を消して、失敗した実行と
  仕様のディレクトリごとの最後の実行だけを残す。`/codiel:test` の単独実行のレポートは
  `.codiel/reports/test-run-<日時>/` にだけ置く。
- **run の再開**: `/codiel:run` 実行時、同じ slug の run が未完了(active / awaiting_human)なら**その run を再開**する。
  `stopped` の run と、文書だけ残して終えた `completed` の run は、`codiel-state reopen` が同じ state のまま戻り先のフェーズから再開する。
  `awaiting_outcome` の run は、PR が開いている間(PR の無い run では git の履歴から取り込みを確かめられない間)だけ adjust に戻して再開できる。PR の結果が決まった後は、結末が記録されるのを待つ。それ以外の `completed` と `rejected` の run は、新しい slug の intent で始める。
  フェーズを戻すと、戻す前の state と戻したフェーズの記録は `rewinds/<m>/` へ移り、`reports/` の番号は続きから数える。
  run のブランチは slug ごとに 1 本(`codiel/<slug>`)で、戻した後は戻した時点の HEAD から続ける。ブランチに残ったコードはそのまま残る。
  run の文書は同じパスへ書き直すので、前の文書は同じブランチの履歴(`git log -p -- <runsDir>/<slug>/<ファイル名>`)で読む。
  1.2 までの `try-<n>/` の置き場の run は 1.3 で続けない。`codiel-state get --active` が `legacyRuns` で知らせ、読み取り(`get`・`subs`)と、`stop` と `record-outcome` だけを受け付ける。
  1.3 で始めた run は、1.4 でそのまま続けられる(§18)。
- サブのブランチは `codiel/<親>--<サブ>[.r<m>]` である(作り直した後は `.r<m>` を足す)。
- テストの仕様の置き場(`testsDir`)と run の文書の置き場(`runsDir`)は `.codiel/config.json` で設定する。
  既定は `docs/codiel/tests` と `docs/codiel/runs`。ファイルが無い、またはキーが無ければ既定値を使う。
  値は repoRoot 相対で、run が active・awaiting_human の間は書き換えない(hooks が拒否する。§8)。
- 連携するサービスは `.codiel/config.json` の `ticket`(`auto`・`github`・`gitlab`・`backlog`・`none`)と
  `vcs`(`auto`・`github`・`gitlab`・`backlog`・`artifacts`・`none`)で別々に設定する。GitLab(remote が
  `gitlab.com` でないとき)と Backlog のスペースの URL は `hosts` に、チケットを置くプロジェクトは `ticketProject` に書く(無ければ remote のリポジトリと同じ)。
  `auto` とキーが無いときは、remote からの自動判定に従う。
  一覧に無い値と、パスか認証情報を含む URL は `readCodielConfig` が例外にする。認証情報の貼り間違いがありうるので、書かれた値は
  エラーの文面に出さない。hooks・`codiel-state gitignore`・連続性の検査は `readCodielDirs` で読み、
  サービスの設定の誤りでは止めない。`codiel-state config` は run の開始時に誤りを見つけるため、失敗させる。
- 並列実装・test-code・test-loop の並列の単位は 1 ステップ(または 1 仕様のディレクトリ)につき 1 worktree
  (`.codiel/worktrees/<slug>/<名前>`)で行い、報告を受けたものから run ブランチへ
  `git merge --no-ff` する。worktree はマージ後、または run の終了時(finalize / stop)に削除する。

- フェーズ間の引き継ぎは**すべてファイル経由**。作業者には「入力ファイルパス」と
  「出力ファイルパス」を渡す。コンテキストが切れても壊れない。
- PR に intent・設計書・テスト仕様書・テストケースが含まれるため、人間のレビュアーが要望の出所・
  設計意図・テスト根拠を diff 上で確認できる(PR の仕組みを持つ `vcs` だけの手順。none は push しない)。

### state.json とフェーズ遷移の保護

```jsonc
{
  "version": 2,
  "runId": "add-dark-mode-toggle",       // slug。intent フェーズで決める
  "issue": null,                          // 課題の番号。Backlog では課題キーの文字列("PROJ-123")。課題が無い run では null
  "intent": "docs/intents/2026-09-27-add-dark-mode-toggle.md",
  "branch": "codiel/add-dark-mode-toggle",   // ブランチは slug ごとに 1 本。止まった run を戻した後も同じブランチを使う
  "ticketProject": null,                  // 課題のプロジェクト。null は origin と同じ。init が config.json から写す
  "ticketHost": null,                     // 課題のサービスの URL(gitlab と backlog だけ)。init が config.json から写す
  "ticket": "github",                     // 課題を置くサービス。"github" | "gitlab" | "backlog" | "none"。§0 で決め run の間固定
  "vcs": "github",                        // コードを置くサービス。"github" | "gitlab" | "backlog" | "artifacts" | "none"。1.3 までの integration は、読むときにこの 2 つへ直す
  "scale": "standard",                    // "standard" | "light"
  "imageUpload": { "ghAttach": true, "browser": false },
  "status": "active",                     // run の状態。active | awaiting_human | awaiting_outcome | completed | rejected | stopped
  "phase": "implement",            // 現在フェーズ
  // phases の各フェーズは、status・attempts・verdict・note を持つ。verdict は skip・モードに合わず飛ばしたときの
  // "SKIPPED" だけで、それ以外は null。passedHead は pass-gate を通した時点の HEAD(test-code か、サブでコード系のフェーズを
  // skip-phase したときは、skip した時点の HEAD)、startHead は
  // コードを書くフェーズ(workflow・test-code・implement・test-loop・fix-loop)を始めた時点の HEAD
  "phases": {
    "intent":    { "status": "passed", "attempts": 0, "verdict": null, "note": null, "passedHead": "<コミット>" },
    "design":    { "status": "passed", "attempts": 0, "verdict": null, "note": null, "passedHead": "<コミット>" },
    "test-spec": { "status": "passed", "attempts": 0, "verdict": null, "note": null, "passedHead": "<コミット>" },
    "dev-plan":  { "status": "passed", "attempts": 0, "verdict": null, "note": null, "passedHead": "<コミット>" },
    "test-code": { "status": "passed", "attempts": 0, "verdict": null, "note": null, "startHead": "<コミット>", "passedHead": "<コミット>" },
    "implement": { "status": "in_progress", "attempts": 1, "verdict": null, "note": null, "startHead": "<コミット>" }
  },
  // 並列実装のステップと、test-code・test-loop の仕様のディレクトリの進捗(任意フィールド)。
  // キーは implement.steps がステップ番号、testCode.units / testLoop.units が仕様のディレクトリの ID。
  // 各要素は状態(pending/running/reviewing/merged/failed)・触るファイル・前提ステップ・
  // wave の位置・worktree のパスとブランチ・コミット範囲・修正ラウンド数を持つ
  "implement": { "steps": { "1": { "status": "merged", "worktree": null, "branch": null,
    "attempts": 0 } } },
  "testCode": { "units": {} },
  "testLoop": { "units": {} },
  "pr": { "url": null },
  // run を進めている作業ツリーの実体パス。hooks が、別の作業ツリーの run を除くのに使う(§18)
  "worktreeRoot": "<絶対パス>"
}
```

- **state.json は AI が直接書けない**。フェーズ遷移は同梱スクリプト `codiel-state`(Bash 経由で実行)
  だけが行い、スクリプトが遷移の正当性を機械的に検証する:
  - ゲート必須フェーズ(`GATED`)は `complete-phase` では通せず、`pass-gate` で通す
    (skip できる design・test-spec・test-code・fix-loop と、モードに合わず init が飛ばすフェーズを除く)。
    `pass-gate` は `in_progress` のフェーズだけを通す
  - フェーズ順序のスキップ不可(intent → discuss → workflow → design → … の順序を強制)
  - 試行カウンタは `record-attempt` で増やすだけで、減らす操作は無い。フェーズを戻したとき(`reopen`・`sub-reset`)だけ、戻したフェーズの分が 0 に戻る
  - フェーズの連続性: `pass-gate` が通した時点の HEAD を `passedHead` に記録し、コードを書くフェーズ
    (workflow・test-code・implement・test-loop・fix-loop)を最初に `start-phase` したときに、直前のゲートの `passedHead` と今の HEAD を照らす。
    開始し直すときは照らさない。test-code を `skip-phase` するときと、サブでコード系のフェーズを `skip-phase` するときも同じに照らし、skip した時点の HEAD をそのフェーズの `passedHead` に記録する。
    直前のゲートに `passedHead` が無ければ照らさない(`skip-phase` したフェーズは、test-code とサブのコード系のフェーズのほかは持たない)。ただし workflow の開始は、`passedHead` を持つ最も近いゲートまで遡り、持つゲートが無ければ開始できない。
    照らし方は直前のゲートで分かれる。コードを書くフェーズなら、今の HEAD が `passedHead` と等しいことを求める。
    文書のフェーズなら、`passedHead` が今の HEAD の祖先で、`passedHead` から HEAD までの変更のパスが、
    run の文書・テスト仕様(`testsDir`)・設計資料(`basicDesignDir`)・intent 文書(サブの分を含む)・
    持続層(`docs/intents/domains/`・`docs/intents/design/`)の下だけであることを求める。
    workflow の開始は、変更が discuss の文書と intent 文書だけであることを求める。
    外れたときは、コミットを残すなら `stop` の後に `reopen --to <フェーズ>` でそのフェーズをやり直すよう案内して失敗する。
    `reopen` と `sub-reset` は戻した時点の HEAD を `rebaseHead` に記録し、戻した後の最初の検査は `passedHead` でなく `rebaseHead` と照らす。
    次の `pass-gate` か test-code の `skip-phase` が `rebaseHead` を消す。
    `adjust-end` は、adjust の間に HEAD が進んでいれば、`passed` のフェーズの `passedHead` と、値のある `rebaseHead` を今の HEAD に書き換える(§19)。
    この検査は、コミットの時点が決まっていることを前提にする。コード系のフェーズでは、成果物を `pass-gate` の前にコミットし、
    `pass-gate` の後は次の `start-phase` までコミットを足さない。文書のフェーズでは、成果物を `pass-gate` の直後にコミットし、
    その後に足してよいのは、上に挙げた許可のパスの下のファイルだけである。
    test-code を `skip-phase` で飛ばすときは、文書のコミットを先に済ませ、implement の `start-phase` までコミットを足さない。
    正本は `skills/orchestrating-runs/SKILL.md` の §2.1 である。
- **並列実装・test-code・test-loop のステップ**は `step-add --kind step|test-code|test-loop` で登録し、
  `reviewing` へ進むときは単位の報告(`--report`)を求める(下の「報告の検査」)。
  `pending → running → reviewing → merged / failed` の順でのみ遷移する(test-loop は `merged` の要素を
  次の巡で `pending` に登録し直せる)。実行順は `codiel-state waves` が、触るファイルの重なり・前提
  ステップ・lockfile の有無から wave(最大 4 ステップの並列グループ、または 1 ステップの直列グループ)
  にトポロジカル順で分け、循環依存は非ゼロで終了する。
- Edit / Write ツールによる state.json への直接変更は hooks で拒否(§8)。
  これが、state.json を直接書き換えてフェーズの順序や状態を偽る操作への構造的防壁である。
  discuss の合意を得ずにフェーズを進める操作は止めない(§18)。
- **adjust の有効・無効**: `init` は、環境変数 `AMATSUKA_CODIEL_ENABLE_ADJUST_PHASE` が `1`・`true`・`on`
  のときに state の `adjustEnabled` を true、それ以外は false にする。以降は環境変数を読まない。false の run は、
  `codiel-state finalize` が pending の adjust を `SKIPPED` で通し、Stop hook は triage の後に finalize を案内する。
  項目を持たない state は有効として扱う。割り込みの adjust は、この値に関係なく使える。
  triage まで済んだ run を `stop` して `reopen` したときも、戻り先を人に聞いた後なので、この値に関係なく adjust に入る。
- **再開**: `/codiel:run` を Issue 番号・Issue の URL・intent パス・自由記述・省略のいずれかで再実行すると、対応する
  run の state.json を読み、未完了フェーズから自動再開する(解決の手順は orchestrating-runs)。

### 報告の検査(Issue #144)

1.2 までは「報告とタスクレビューの検査」だった。1.3 で PR の前のタスクレビューを廃止したので(Issue #369)、`reviewing` → `merged` の遷移が求めていたタスクレビューの結果(`--review`)と、サブの `--review-summary` の検査は無くなった。この 2 つのフラグを渡すと、廃止した旨のエラーで止まる。報告の検査は残る。

`step-update` は、次の遷移の前にファイルを確かめる。

| 遷移 | 求めるファイル | 対象 |
| --- | --- | --- |
| `running` → `reviewing` | `--report` で渡す `steps/<単位の名前>/report.md` | step・test-code・test-loop |

- 置き場が run のディレクトリの `steps/<単位の名前>/` の直下でないとき、ファイルが無いとき、
  空のときは失敗する。エラーメッセージは、書くべきファイルの置き場を示す。
- worktree を記録した要素では、`<単位の名前>` が worktree の名前と同じであることを確かめる。
  別の単位のファイルを使い回せない。worktree を持たない `serial` グループと `final` の
  ステップでは、名前を確かめない。
- 渡されたパスは state に記録しない。
- サブの中の単位(`--sub`)は、ファイルを求めない。`running` → `reviewing` で `--summary` を求め、
  単位の `summary` に残す。`--report` と、その遷移が受けない要約のフラグは拒否する。Workflow の中の
  エージェントは、`report` で始まる名前の `.md` を Write で書けない。

報告の検査を入れた理由は、オーケストレーターが自分で作業した run で、報告が省かれたことである。
標準の規模の run を数えると、Sonnet の 10 本のうち 4 本が、test-code と implement の
報告を 1 件も書いていなかった(Opus の 4 本はすべて書いていた。2026-12-04 に `codiel-ab` の
採取の出力を数えた)。省いた run では、`running`・
`reviewing`・`merged` の記録を 1 つのスクリプトで続けて実行していた。遷移の順だけを見る
検査では、これを止められない。

検査が見るのは、ファイルの置き場・名前・存在と、空でないことだけである。次は見ない。

- 内容。中身の無いファイルを書けば通る。報告の項目は単位の種類で違い、機械で判定できる形に
  決めていない。
- 報告の新しさ。修正のラウンドの後に `report.md` を書き直さなくても、前のラウンドのファイルで
  通る。test-loop の要素を登録し直したときも同じである。
- シンボリックリンクの先。パスは字句で解決する。

#### 廃止したタスクレビュー

1.2 までは、test-code と implement の単位が `reviewing` から `merged` へ進む前に、オーケストレーターが
単位の差分をレビューし(タスクレビュー)、結果を `steps/<単位の名前>/task-review-<回>.md` に書く決まりだった。
検査を入れた後の run では、結果が 6 単位すべてに書かれたが、どれも「所見なし」で、`reviewing` と `merged` の
記録と同じスクリプトの中で書かれていた。作業した文脈と別の単位でレビューさせる案は、単位ごとに委譲が増え、
差分全体を観点ごとに委譲して見る review フェーズと役割が重なるので、採らなかった(2026-12-05、依頼者の決定)。

1.3 では、タスクレビューを廃止し、レビューを次の 2 つに置き換えた。

- test-spec は、全仕様のディレクトリの `spec.md`・`cases.md` が揃った後、ゲートの前に 1 回だけレビューする。
  ケースが `## TOBE` か設計の振る舞いに結び付くか、多すぎないか、役割が重ならないか、設計書に書いた振る舞いにケースがあるかを見る。
- test-code は、全ディレクトリを run ブランチへマージした後、ゲートの前に 1 回だけレビューする。
  ケースとテストの 1 対 1・Red の理由・置き場・テストの整理の制約・テストの書き方・実行時間・実行するケースの範囲を見る。
- どちらも、指摘の採否と理由をオーケストレーターが `steps/test-spec-review/review.md`・
  `steps/test-code-review/review.md` に書き、採った指摘をすべて直してからゲートへ進む。直した後に
  レビューはし直さない。test-code の整理の制約への違反は、このレビューが見る。implement の単位は、
  報告を受けたらレビューせずにマージする。Workflow モードのサブは、test-code の後に別のレビュアーを
  1 回だけ起動し、採否と修正はサブの担当が行う。

1.5 で、全 wave の後、`pass-gate implement` の前に、保守性の観点(`maintainability`)の
レビューを 1 回だけ追加した(Issue #698)。テストが通ることは実装の読みやすさを保証しないためである。
単位ごとのタスクレビューと違い、作業した文脈とは別の読み取りだけの単位が implement の差分全体を見る。
採否と理由はオーケストレーターが `steps/implement-review/review.md` に書き、採った指摘を直して通すテストを
実行し直す。レビューはし直さない。ゲートの後にコミットを積むと `start-phase test-loop` の連続性の検査で
失敗するので、ゲートの前に置く。Workflow モードのサブでは、別のレビュアーが同じレビューを 1 回行う。

### 持続層(`docs/intents/domains/<領域>.md`)

変更ごとの intent は 1 回の要望を記録して終わるが、意図的な制約は複数の intent をまたいで効き続ける。
この差を吸収するのが持続層で、領域(`frontend` など)ごとに 1 ファイルへ蓄積する。基準は `repoRoot` に
固定し、設定では変えない。`## ASIS` と `## TOBE` は置かず、変更ごとの intent にだけ残す。

書式は `# <領域名>` の下に `## 目的` / `## 意図的な制約` / `## 非ゴール` / `## 由来` / `## 出典` の
5 セクションを持つ(正本は `references/intent-format.md`)。run が失敗の記録を書いた領域ファイルだけは、
`## 非ゴール` と `## 由来` の間に `## 失敗の記録` を持つ。キーは英語で書き、値とセクション名は出力の言語で書く。
`## 意図的な制約` の小見出しは `constraint`・`reason`・`sourceIntent` を持ち、失敗の記録の小見出しは
`date`・`run`・`task`・`mistake`・`cause`・`countermeasure` を持つ。

見送った所見(直さず起票もしないと決めた medium・low の所見)がある領域ファイルは、`## 由来` の直前に
`## 見送った所見` を持つ。小見出しは `date`・`target`・`finding`・`reason` を持つ。手元の `review-<m>.md` は git に載らず、
次の run のレビューが同じ所見を出し直すため、1.5 で加えた。領域は所見の対象のパスで選び、intent の `domains` が空の run でも
書き先が決まるようにした。後の run が別の領域から同じファイルを変えることもあるので、レビューは全領域ファイルのこのセクションを読む。

読み手と書き手は次のとおりである。

| フェーズ | 扱い |
| --- | --- |
| intent | 読む。関係する領域の制約を intent の `## 意図的な制約` の初稿にする |
| design(標準)/ test-spec・dev-plan(軽量) | 読む。制約を設計・仕様・手順の前提にする |
| review | 読む。制約への違反は severity high の所見にする。`## 見送った所見` と同じ対象・内容の指摘は、新しい根拠が無ければ所見に出さない |
| intent-sync | 書く。取り込みを行う唯一のフェーズ。intent の `## 意図的な制約` の表の行を、確認で取り込まないと答えた行を除いてすべて取り込み、未写しの失敗の記録を写す。今回の変更で古くなった `## 目的`・`## 意図的な制約`・`## 非ゴール`・`## 失敗の記録`・`## 見送った所見` の記述を、人かアドバイザーの承認を得て改訂・削除する |
| finalize | 最後の intent-sync より後に出た失敗の記録を `## 失敗の記録` に、triage で見送った所見を `## 見送った所見` に書き足す。ほかのエントリとセクションは書き換えない(見送り直したエントリの `date` と `reason` を除く) |

2026-11-19 までは、ADR の 3 条件を満たす判断を `[ADR 候補]` の印つきで持続層に書き、metatron が ADR へ
移して参照形に縮めていた。metatron の ADR 機能の廃止に合わせてこの分担をやめた。経緯は
`harness-docs/design/2026-11-19-codiel-drop-adr-candidates-design.md` にある。改修前の形のエントリは
通常の制約として読み、移行はしない。

### intent issue のマーカー検知の根拠

intent issue を検知するときは、マーカーの位置制約を課さず、フェンス内の例示マーカーも検知する。ARCHITECTURE への言及は、`intent-format.md` から本書へ退避した根拠である。

- 位置制約を課さないのは、Issue テンプレートのヘッダが前置されてマーカーが本文の中ほどに来ることがあり、「先頭 N 行以内」の条件では intent issue を取りこぼすからである。
- フェンス内の例示マーカーも検知するのは、取りこぼしの損失(写像が効かず精度が落ちる)が誤検知の損失より大きいからである。ARCHITECTURE 側のフェンス除外と規律が異なるのは、意図した非対称である。

## 4. テスト資産モデル(永続・仕様のディレクトリ単位)

テストの仕様は run の使い捨て成果物ではなく、`<testsDir>`(既定 `docs/codiel/tests`。`.codiel/config.json` の
`testsDir` で変更できる。§3)配下に、仕様のディレクトリ単位で蓄積する永続資産である(決定 74)。

- **仕様のディレクトリの系統と ID**: `testsDir` からの相対パスがそのディレクトリの ID になる。

  | 系統 | 仕様のディレクトリ | 例(値は説明用) |
  | --- | --- | --- |
  | ユニットテスト | `units/<対象ファイルの repoRoot 相対パス>/` | `units/src/lib/foo.ts/` |
  | E2E(画面) | `e2e/frontend/<画面名>/` | `e2e/frontend/login/` |
  | E2E(API) | `e2e/backend/<API のルートパス>/` | `e2e/backend/api/users/{id}/` |
  | E2E(画面でも API でもない入口) | `e2e/cli/<コマンド名>/` | `e2e/cli/codiel-state/` |

  画面名・コマンド名は英小文字のケバブケースの 1 セグメント、API のルートパスはパラメータを `{id}`
  の形にそろえてディレクトリの並びにする(ルート `/` は `e2e/backend/_root/`)。命名と置き場の
  唯一の正式な定義元は `writing-test-specs` である。

- **画面名の決め方(決定 81)**: `<testsDir>/e2e/frontend/` に既にある画面の仕様を更新するときは
  その名前を使う。intent から新しい画面が見込めるときは、画面名を discuss の論点に入れる。
  discuss で決まっていない新しい画面には、オーケストレーター(Workflow のサブではサブの担当)が
  英小文字のケバブケースの**名前の候補を 2〜3 個**出して 1 つを決め、名前と理由を `decisions.md` に
  書く。画面名は後から変えられるので、ユーザーに聞いて run を止めることはしない。決める時点は、標準の
  run では design.md を書くとき、軽量の run では test-spec の開始時である。コマンド名と API の
  ルートパスはコードから機械的に決まる。

- **三層構造**: `spec.md`(振る舞い仕様。frontmatter に `parallel` と `tests` を持つ)→ `cases.md`
  (仕様から導出した ID 付きテストケース表)→ テストコード(ユニットと E2E)。上流が変わったら
  下流を再生成する。

- **作る仕様の決め方(決定 78・79)**: プロジェクトの規約(`CLAUDE.md`・`.claude/rules/**/*.md` の
  テスト方針)に定めがあれば従う。無ければ、E2E はユーザーから観測できる振る舞いが変わるときだけ
  (画面の表示・操作が変わる画面ごとに `e2e/frontend`、API の応答が変わるルートごとに
  `e2e/backend`、コマンドの入出力が変わるコマンドごとに `e2e/cli`)、ユニットテストは分岐・計算・
  変換などのロジックを持つ追加・変更ファイルにだけ作る。設定・型定義・表示だけのファイルには
  作らない。

- **テストコードの置き場(決定 76)**: codiel は場所を決めず、test-code フェーズの作業者が
  「`CLAUDE.md`・`.claude/rules/**/*.md` の定め → 同じ種類の既存のテストの配置 → フレームワークの
  既定」の順で決める。置いたパスは `spec.md` の frontmatter `tests` に記録する。`tests` の各行は
  repoRoot 相対のファイルパスを 1 つ持ち、glob は使わない。

- **更新フロー**: 機能に更新が入る run では、design(標準)または test-spec 開始時の同定の単位
  (軽量)が対象の仕様のディレクトリを列挙し、test-spec が該当ディレクトリの `spec.md` を更新
  (なければ新規作成)して `cases.md` を再生成し、test-code フェーズがテストコードを追随させる。

- **役割分担による捏造防止**: 期待結果(`cases.md`)を書くのは test-spec、テストコードを書くのは
  test-code、コードを直すのは implement・test-loop・fix-loop である。期待結果を書く者とテストを
  書く者とコードを直す者が全員別人なので、「期待値を書き換えて合格させる」改竄には最低 2 フェーズの
  同時汚染が必要になる。三層構造(`spec.md` → `cases.md` → テストコード)のうち、`scripting-tests` が担当するのはテストコードの作成と実行である。

- **実装より先にテストを書く(決定 73)**: test-code フェーズが `cases.md` から実装より先に
  テストコード(ユニットと E2E)を書いて実行し、失敗すること(Red)を確かめる。E2E も implement
  で通し、除外しない(決定 80)。implement の各ステップは、そのステップと前提ステップが終わった
  時点で通る仕様のディレクトリを「通すテスト」として通し(Green)、wave のマージの後に
  オーケストレーターが run ブランチでそのグループの通すテスト(E2E を含む)を実行して確かめる。
  test-loop は記録された全テストの回帰の確認と修正を、全件が通るまで繰り返す(§5)。
- **Red を確かめないテスト(Issue #703)**: テストを直すだけの run で intent が名指ししたテストと、
  テストの無いコードを振る舞いを変えずに直す前に書くテストは、未実装による失敗を作れない。
  どちらも test-code で書き、Red の確認を当てない。implement は記録済みのテストを書き換えられない
  ので、直す場所は test-code である。名指ししたテストは直す前後の結果を報告し、test-code の
  レビューは変更対象として扱う。変更前の振る舞いを固定するケースは、test-spec が `spec.md` に
  書き、test-code は `spec.md` の差分の追加行で見分ける。`cases.md` の書式は変えない。
- **パスした後の整理(Refactor)**: implement の作業者は、通すテストがパスした後に、ステップの
  実装をコミットする。このステップで変更した行に重複や読みにくい箇所があれば、振る舞いを
  変えずに整理し、パスを確かめた通すテストを再実行する。「触るファイル」に前からあるコードと
  重複するときは、その重複も解消する。パスしたら整理だけを別のコミットにし、
  パスしなければ整理を取り消す。パスを確かめた通すテストが無いステップでは整理しない。
  フェーズ構造はケースごとの循環にしない。エージェントでは循環 1 回がターンとコンテキストの
  再読み込みを消費し、run のコストがケース数に比例して増える。
  - 「触るファイル」に前からあるコードとの重複も整理の対象にする(Issue #139)。最初の形は
    対象を明示せず、整理の手順を持つ run 4 本と作業者の試行 4 本で、整理のコミットが 1 度も
    出なかった(Issue #128)。作業者は書いた直後のコードに重複を残さず、重複は run をまたいで
    溜まる。
  - 整理で変えてよい行は 2 種類である。このステップで変更した行と、前からある行のうち、
    パスを確かめた通すテストが実行している行である。テストコードは変えない。
    条件ごとの理由は次のとおりである。
    - ステップの検証コマンドはそのステップの通すテストだけを実行する。通すテストが実行しない
      行を変えると、壊しても整理がコミットされる。
    - 「触るファイル」は glob で書くので、`spec.md` の `tests` に記録されていない既存のテストが
      範囲に入り得る。そのテストは `guard-write` が保護しない。
  - 「前からある行は変えない」という形も試した(2026-12-04)。関数の中に日付の整形を直接書いた
    既存の実装を持つ題材で、作業者の試行 3 本とも重複に気づいて報告に挙げたが、整理は
    しなかった。過去の run のコードは、呼べる関数になっていないことが多い。上の条件に直した
    試行では、3 本とも既存の関数を新しい関数を呼ぶ形に直して整理のコミットを出した。
    - 通すテストが行を実行していても、アサーションがその結果を確かめているとは限らない。
      前からある関数の引数と戻り値を変えないことで、「触るファイル」の外の呼び出し元を守る。
  - 通すテストが実行していない行との重複は解消できない。
- **変更の前のテストの整理**: test-code の作業者は、既存のテストファイルに新しいケースを書く
  前に、新しいケースで使う準備コードとヘルパーを整理する。整理の前後でテストを実行し、同じ
  件数のパスを確かめてから、整理だけを別のコミットにする。テストを整理するのは test-code
  だけである。制約は `scripting-tests` の「テストの整理(既存のテストの整理・書いた後の整理)」に書き、test-code の
  レビューの 4 つ目の観点(`phase-test-code.md`)は同じセクションを参照する。制約ごとの理由は次のとおりである。
  - パスしたままでもテストは弱められる。アサーションを変えなくても、準備コードの入力値を
    変えると検出力が落ちる。そのため、アサーション・期待値・入力値・フィクスチャの値・
    テスト名を変えない。
  - 書き換えるのは、新しいケースを書くテストファイルだけである。ほかのテストファイルが
    import するヘルパーを書き換えると、整理の前後に実行しないテストが壊れ得る。並列の単位が
    同じヘルパーを書き換えると、マージで衝突する。
  - ファイルの追加・削除・移動はしない。ヘルパーのファイルを新しく作ると、
    `spec.md` の `tests` に記録されないファイルになり、implement 以降の保護から外れる。
    テストファイルを別のパスへ移したときも、新しいパスは `tests` に記録されず、guard-write は
    記録されたパスだけを守るので、同じく保護から外れる。削除を禁じる根拠は確かめられていない(§18)。
    複数のテストファイルにまたがる重複は、この手順では解消できない。
  - 整理の前の実行で動かなかったコードは変えない。skip されたテストと、そのテストから呼ぶ
    ヘルパーは、壊しても前後の実行では検出できない。
  - test-code のレビューが整理に所見を挙げたときは、所見の箇所だけを整理の前の内容に戻す。
    整理のコミットを丸ごと取り消すと、整理の後のヘルパーを使う新しいケースのテストが壊れる。
  - test-code のレビューの 4 つ目の観点は、整理のコミットの有無によらず、単位を始める前からある行の
    変更と削除を見る。既存のテストの変更を新しいケースのコミットに混ぜても見逃さない。
    追加した行だけの変更(`spec.md` の `tests` への追記、新しいケースのための import)は
    対象に入らない。
  - 対象を「新しいケースで使う準備コードとヘルパー」に限るのは、整理の範囲を今回の変更に
    必要な分に留めるためである。
- **書いた後のテストの整理(Issue #148)**: test-code の作業者は、テストコードを書いて Red を
  確かめた後に、そのファイルの準備コードの重複を整理する。対象は、新しいテスト同士、新しい
  テストと既存のテストの間、既存のテスト同士の重複である。
  - 加えた理由は、変更の前の整理だけでは働かない場面があったことである。本番の run を 2 回
    採ったが、新しいケースが既存のテストと別のデータを使い、「新しいケースで使う準備コードと
    ヘルパー」が無かった。新しいテスト同士は、同じ形の準備コードを 4 回繰り返していた。
  - Red のテストを含む状態で整理するので、「パスしたまま」では安全を確かめられない。整理の
    前後で、テストごとの結果と失敗の理由が同じことを確かめる。
  - この比較で確かめられるのは、準備コードが例外を投げないことと、Red の理由が変わらない
    ことだけである。未実装で失敗するテストは、準備コードの値が変わっても同じ理由で失敗する。
    準備コードの値を変えていないことは、「変えないもの」の制約と test-code のレビューの 4 つ目の
    観点に頼る。
  - どのテストの本体も実行されないとき(import・コンパイル・テストの収集の失敗、環境の
    失敗)は整理しない。整理の前も後も全件が同じ理由で失敗し、比較が何も確かめない。
  - Red の対象でないテストが失敗しているときも整理しない。変更の前の整理と同じ条件である。
  - テストコードをコミットした後に整理する。整理を取り消すときに戻る先があり、整理だけを
    別のコミットにできる。
  - Red のテストでは、失敗した文より後の行を、動かなかったコードとして扱う。その行は
    整理の前後の実行で確かめられない。
  - 書き換える範囲と変えないものは、変更の前の整理と同じである。
  - 新しいケースが既存のテストと別のデータを共有する題材で、作業者の試行を 3 本行った
    (2026-12-05)。1 本は、同じ準備を 5 回書いた後に、書いた後の整理で 1 つのヘルパーに
    まとめ、別のコミットにした。整理の前後でテストごとの結果は同じだった。残りの 2 本は、
    書く時点で共通のヘルパーを使い、書いた後に整理する重複が残らなかった。3 本とも、
    新しいテスト同士の重複は残っていない。
  - その 1 本は、変更の前の整理の条件に当たらないと判断し、既存のテスト同士の重複を
    残した。そのため、書いた後の整理の対象に既存のテスト同士の重複も含めた。この文面での
    試行は行っていない。
  - 別の題材は、同じ準備コードを 4 回繰り返す既存のテストと、skip のテストを持つ。この題材で
    作業者の試行を 3 本行った(2026-12-04)。3 本とも新しいケースの前に整理のコミットを出し、入力値・
    アサーション・テスト名・skip のテストを変えなかった。
- **テストダブルの方針は持たない**: 1.1.8 の開発中に、test-code の規約へテストダブルの方針
  (規約に従い、無ければ実物を使い、外部サービス・時刻・乱数のようなものだけを置き換える)を
  加えたが、外した。方針を書いた `scripting-tests` と書いていない `scripting-tests` で、
  テストコードを各 4 本書かせたところ、8 本とも協調するオブジェクトは実物を使い、置き換えたのは
  時刻だけだった。この題材では、方針が無くても同じ振る舞いだった。題材は、設計書が時刻を
  受け取る形を決めており、協調するオブジェクトはメモリ上の配列を持つ保管場所だった。時刻の
  置き換え方を作業者が選ぶ余地は小さく、保管場所を置き換える動機も弱い。規約か既存のテストが
  テストダブルを使うプロジェクトでの振る舞いは試していない。

- **テストの保護(決定 77)**: workflow・implement・test-loop・intent-sync・pr・review・fix-loop・triage・finalize の間、`<testsDir>/**/{spec,cases}.md`
  と `spec.md` の `tests` に載ったファイルへの書き込みは guard-write が deny する。test-spec と
  test-code は通す。test-loop の `broken` の修正と、fix-loop で所見がテストに向くときは、
  `set-test-edit` を立てている間、保護を外す(§8)。intent-sync は `<testsDir>/` の下を書ける。hooks は文書フェーズの `<testsDir>/` 配下への書き込みを止めず、呼び出し元の作業者も識別できないので、これ以外の境界は作業者自身の規律で守る。

## 5. test-loop の詳細と `/codiel:test`

test-loop はテストを書く手順を持たない(決定 73。テストを書くのは §4 の test-code)。記録された
全テスト(`<testsDir>/**/spec.md` の `tests`)とプロジェクトの test コマンドで回帰を確認し、全件が
通るまで修正を繰り返す。

- **判定**: 判定が出ないケース(broken)はテストの欠陥の疑いとし、判定が出て期待と違うケース
  (NG)はプロダクトのバグとする。理由が環境にある失敗(下記)は broken にも NG にも数えない。
- **NG の修正**: 仕様のディレクトリごとにまとめ、`step-add --kind test-loop --id <ID>` で
  `testLoop.units` に登録し、worktree(名前は `test-loop-<k>`)で該当ドメインの担当が修正する。
  前の巡で `merged` になった要素は次の巡で登録し直せる(k は変わらない)。どの仕様のディレクトリ
  にも属さない失敗(プロジェクトの test コマンドだけが見つけた失敗)は、run ブランチ上で直列に
  修正する。
- **broken の修正**: 原因がテスト側と確かめた broken は、人に聞かず `set-test-edit` でテストの
  保護(§4)を外して直し、`clear-test-edit` で戻す。直した理由はコミットメッセージに残す。原因が
  プロダクト側なら NG として直し、決められなければ人に聞く。
- **同時実行(決定 30)**: `spec.md` の frontmatter `parallel: true` を持つ仕様のディレクトリの
  テストだけを同時に実行し(上限 4 件)、持たないもの(ポート・データベースなど共有資源を使う
  テスト)は直列に実行する。frontmatter やキーが無ければ直列とする。この規則は test-loop・
  `/codiel:test`・implement の wave のマージ後の実行に共通で当てる。
- **並列に進める場合(1.1 で単位の語に改めた)**: 単位を並列に進めるかは運用方針に任せ、並列に進めるときは、書き込むファイルが重ならず、互いの成果を入力にしない単位に限る。中でテストを実行する単位(test-code・implement・
  test-loop の単位、run ブランチ上の修正の単位、環境の失敗の実行し直しの単位)は、`parallel: true`
  の仕様のディレクトリだけを実行する「並列可の単位」と、それ以外の「単独の単位」に分ける。
  並列可の単位は、動いている単位が無いか並列可の単位だけのときに、4 件まで同時に進める。単独の単位は、
  動いている単位が無いときだけ始め、終わるまで同じフェーズのほかの単位を始めない。
- **テストの実行環境と環境の失敗**: E2E の実行に要る準備(サーバー起動・データベースの用意など)
  はプロジェクトの規約とテストの設定に従い、codiel は準備の手順を持たない。サーバーが起動しない・
  接続が拒否される・ポートが使用中・必要なサービスが無い、といった理由の失敗は「環境の失敗」とし、
  未実装による失敗にもプロダクトの失敗にも数えない。作業者は理由と出力の抜粋を報告に挙げ、
  動いている単位が無いときに 1 回だけ単独で実行し直す(この扱いは
  test-code・implement・test-loop・`/codiel:test` に共通)。run の中で実行し直しても環境の失敗なら、
  アドバイザーに相談し、記録に無ければ人に確かめる。報告のファイルはオーケストレーターが書く(§3)。
- **E2E のレポート(決定 103〜105)**: E2E は仕様のディレクトリごとに 1 回の実行にし、`results.json` と
  スクリーンショットを、オーケストレーターが契約に書いた `<testsDir>/e2e/…/reports/<日時>-<slug>/`
  へ出す(worktree の中で実行しても、出力はメインの作業ツリーに出す)。実行の結果から
  オーケストレーターが `summary.md` か `failure.md` を書く。test-code の Red の確認の実行は、結果に
  かかわらず失敗した実行に数えず、`summary.md` を置く。NG を直す単位の契約には、失敗した仕様のディレクトリの
  最新のレポートの絶対パスを渡し、作業者が `failure.md`・`results.json`・画像から直し方を決める。
  PR などの証拠の画像とログにも、このレポートを使う。
- テストコードの差分は、test-code のゲートの前の 1 回だけのレビュー(§3)が見る。ケースとテストが
  1 対 1 か、既存のテストのアサーション・期待値・入力値を変えていないかも、このレビューの観点である。

### /codiel:test(オーケストレーター外の単独テスト実行)

- `/codiel:test [<testsDir> からの相対パス>]` — 引数を省略すると `<testsDir>` 全体、指定時は
  その配下の仕様のディレクトリだけを対象にする。
- `<testsDir>/**/spec.md` の `tests` に記録されたテストを実行し、結果を
  `.codiel/reports/test-run-<日時>.md`(日時は実行する機械のローカルのタイムゾーンで
  `YYYYMMDD-HHMMSS`。決定 109)に保存して要約を報告する。E2E は仕様のディレクトリごとに実行し、
  そのレポートは `.codiel/reports/test-run-<日時>/<仕様のディレクトリの ID>/` にだけ置いて、
  報告からリンクする。`tests` を持たない仕様の
  ディレクトリは「テストコードなし」と報告し、テストは書かない。
- run 中でなくても使える(手動回帰・CI 前チェック用)。state を遷移させないので、NG があっても
  コード修正の単位は始めず(報告のみ)、broken も直さず、ユーザーに直接
  示す。環境の失敗は、実行し直しても残れば報告に挙げてユーザーに示す。
- 単独実行中も hooks の書き込み制御は有効(アクティブ run がない場合も、テスト作業の
  書き込み先は `<testsDir>/**` の `spec.md`・`cases.md` とテストコード、`.codiel/reports/` に
  限られる)。

## 6. Skills(superpowers スタイルの自前スキル群)

すべて以下の superpowers 文法で記述する:

- frontmatter(`name` / `description`(発動条件を含む))
- **チェックリスト**(実行者はタスク化して順に消化)

越えてはならない一線は、その操作をする手順の中へ条件付きの 1 文として書く。`HARD-GATE` と `Red Flags` のセクションは持たない(理由は「HARD-GATE と Red Flags を廃止した理由」)。

プロセスフローチャート(dot 形式)は SKILL.md 本文には置かず、`docs/skill-flowcharts.md` に集約する。

### オーケストレーター用(メインセッションが読む)

| スキル | 内容 |
|---|---|
| `orchestrating-runs` | `/codiel:run` の本体プロセス。§0 の冒頭で、Claude が自分で起動した文書だけの依頼を run を作らずに抜ける判定(§15)。state 駆動のフェーズ進行(test-code フェーズを含む)、並列実装(dev-plan のステップを `codiel-state waves` で wave に分け、依存の無いステップを worktree で並列実装してから run ブランチへ順にマージする)の運転、作業の単位と契約(担当スキル名・入出力パスを必ず含める・ARCHITECTURE のパスは review の単位にだけ渡す・返し方と決めずに返したときの受け方)、再開手順、人への確認の取り方(§2)、修正のラウンドの数え方。本文はフェーズ別・共有の手順を `skills/orchestrating-runs/references/`(`phase-<フェーズ名>.md`・`delegation-env.md`・`review-common.md`・`e2e.md`・`resume.md`・`failure-records.md`・`outcome-sync.md`・`adjust.md`・`sub-contract.md`・`stop-cleanup.md`・`undecided.md`・`advisor.md`)へ切り出し、フェーズに入るときに読む。本文の規律:「委譲するかは運用方針に任せる」 |
| `capturing-intent` | intent フェーズの進行規約。ASIS(現状)の調査、TOBE の振る舞いの定義と解釈の決定、規模・終え方・Issue 起票の決定、`docs/intents/` への保存、run の作成、会話に示す内容の手順 |
| `facilitating-design-discussions` | discuss フェーズの進行規約。論点の提示順序、質問の前に本文で示す論点の説明(背景・比較表・推奨案と理由)、AskUserQuestion と自由議論の使い分け、決定の一覧とウォークスルーの要点の表の形、「すべて推奨案で進める」ショートカット、discussion.md の記録書式、design フェーズの設計ウォークスルー手順(design.md のレビューを含む)。本文の規律:「合意の捏造禁止」「アジェンダの改変禁止」 |

### フェーズ用(各単位の作業者が読む)

| スキル | 模倣元 | 内容 |
|---|---|---|
| `preparing-design-agendas` | (独自) | intent・既存コードから、ユーザーと合意すべき振る舞いと実現方法の論点を抽出し agenda.md に構造化する。選択肢 2 つ以上+トレードオフ+推奨案。intent の `## 未確定事項` は全件論点化。失敗したときの振る舞いは、利用者に見える選択が分かれるものだけを論点にする。新しい画面が見込めるときは、その名前も論点にする(決定 81)。`## TOBE` の振る舞いのうち、AI が仮に決めていて別の選択でも依頼を満たせるものも論点にする(§19)。本文の規律:「不明点を agenda から落とさない」 |
| `writing-design-docs` | brainstorming(設計部) | intent + discussion.md + 持続層(意図的な制約)を入力に設計書を執筆。YAGNI、既存パターン踏襲、変更対象ファイルの明示、**影響を受ける機能単位(仕様のディレクトリの ID)の列挙**(新しい画面の名前は決定 81 に従って決める)、機能単位ごとの失敗したときの振る舞い、代替案の検討記録 |
| `writing-test-specs` | (独自) | 仕様のディレクトリの同定・命名規則(§4)、`<testsDir>/<ID>/` の spec.md → cases.md の新規作成・**更新と再生成**の手順。実装詳細ではなく振る舞いをテストする。期待結果は `## TOBE` か設計書に書いた振る舞いから導出する。新しい画面の名前の決め方を定める(決定 81)。テストコードには触れない(test-code フェーズの `scripting-tests` が書く)。軽量な run では design.md の代わりに intent の `## TOBE`・`## 実装方針` と持続層を入力にする。本文の規律:「書き込みは `<testsDir>/<ID>/` の spec.md と cases.md だけ」「テストコードに触れない」「Bash を使わない」 |
| `writing-dev-plans` | writing-plans | 設計書を工程分解した開発手順書。各ステップに「触るファイル・前提ステップ・内容・**通すテスト(仕様のディレクトリの ID)**・完了条件・検証コマンド・**ドメインタグ(frontend/backend/data)**」を書き、文書の先頭に `## 環境準備`(worktree での依存インストール)と `## 生成物`(ビルド生成物を方式 a/b のどちらで扱うか)を置く。オーケストレーターはこの手順書を `codiel-state waves` で wave に分割する。軽量な run では design.md の代わりに intent の `## 実装方針` と持続層を入力にする |
| `implementing` | executing-plans + test-driven-development | dev-plan の対象ステップの「通すテスト」(ユニットと E2E の両方。決定 80)を通す実装。依存の無いステップは worktree で並列に進み、環境の失敗は理由と出力の抜粋を報告に挙げ、報告は最終の返答で返す(`report.md` はオーケストレーターが書く)。手順逸脱の禁止。手順 4-5 の範囲の整理は行い(§4)、その範囲の外の「ついでのリファクタ」は禁止。3 ドメインの実装に共通の規律 + ドメイン別の注意事項と infra の観点(`skills/implementing/references/` に記載)。観点ファイルは、オーケストレーターが変更の中身から選んで契約に書く |
| `scripting-tests` | (独自) | test-code フェーズで、`cases.md` から実装より先にテストコード(ユニットと E2E)を書いて実行し、失敗すること(Red)を確かめる規約。既存のテストファイルに書くときは、新しいケースの前に準備コードとヘルパーを整理し、別のコミットにする(§4)。置いたパスを `spec.md` の `tests` に記録する。期待結果が変わらず通ってしまったケースは「cases.md の誤り」として報告し、cases.md 自体は書き換えない。本文の規律:「Red を消すための実装の先取り・期待値の緩和の禁止」「`cases.md`・`spec.md` の本文・プロダクトコードを変更しない」 |
| `running-regression-tests` | verification-before-completion | 記録された全テスト(`<testsDir>/**/spec.md` の `tests`)とプロジェクトの test コマンドの回帰を確認し、判定(green/red/broken)を出す規約(§5)。テストを書く手順は持たない。NG と broken の修正はオーケストレーターが担う。`/codiel:test` の単独実行にも使う。本文の規律:「出力を見ずに合格を主張しない」「broken と NG を混同しない」「単独実行では修正の単位を始めない」 |
| `fixing-failures` | systematic-debugging | test-loop の NG 修正、implement と fix-loop のレビュー所見修正を担う。根本原因特定→最小修正。**テストコード・`spec.md`・`cases.md` を触る修正の禁止**(所見がテストに向くときは `set-test-edit` の間だけ解除される)。「テストの方が間違っている」と思ったら、修正せずに報告する(`implementing` の `references/fix-mode.md`) |
| `reviewing-diffs` | requesting-code-review | design.md・テスト仕様書・intent の `## TOBE` を基準に diff をレビュー。severity 定義(critical/high/medium/low、`## TOBE` の振る舞いの未達・持続層の制約違反・この diff が起こした誤動作と回帰は high)、PR か課題への投稿(`vcs` が none なら投稿しない)。観点ごとのレビューに共通のプロセス(観点別の焦点は `skills/reviewing-diffs/references/` に記載)。軽量な run では design.md の代わりに intent と dev-plan.md を入力にする |
| `fixing-review-findings` | receiving-code-review | 指摘の技術的検証→妥当なら修正、不当なら根拠を添えて反論コメント。盲目的追従の禁止。review フェーズの所見は重大度によらず直し、再レビューの所見は critical / high を直す。所見ごとに採否を記録し、不採用にした critical / high は反論を記録する。不採用にした medium / low は triage へ持ち越す |
| `syncing-intents` | (独自) | intent-sync フェーズの運転規約。run の間に決まった TOBE の変更と、実装方針などの変更を intent 文書へ反映する。持続層(`docs/intents/domains/`)と設計資料(`docs/intents/design/`。`basicDesignDir` の下に成果物があればそちら)の更新。本文の規律:「`## TOBE` は、ユーザーが決めた変更だけを反映する」「intent の `status` を `done` にしない(finalize だけが付ける)」 |
| `filing-followup-issues` | (独自) | triage フェーズの運転規約。medium / low 指摘の起票の基準(後で直す価値があるか)と、見送りの記録。起票・集約・見送りは人に聞かない。`ticket` が none 以外: Issue 本文の書式(intent 草案の形。所見の内容・severity・根拠・対象ファイル・元 PR へのリンク)とラベル付け、既存 Issue との重複確認、**ISSUE_TEMPLATE の活用**(`ticket-<ticket>.md` の「テンプレートを探す」で探し、指摘の種類に最も合うテンプレートを選択、テンプレートがない場合のみ既定書式で起票)。none: `status: proposed` の intent 草案として `docs/intents/` に書く。本文の規律:「起票か見送りかは、人に聞かずに決める」 |

### スキル本文に置かない根拠(退避)

各スキルが「なぜその規律が必要か」を述べていた記述を、指示から分離してここに残す。

- `preparing-design-agendas`: agenda に挙げた論点がそのままディスカッションの議題になり、合意結果(discussion.md)は design フェーズの設計を拘束する。論点を漏らすと、その分岐はユーザーに諮られないまま architect の独断で設計されることになる。
- `orchestrating-runs`(2026-10-02 まであった `references/failures.md` の失敗の記録): 当時は、`docs/GOTCHAS.md` を全フェーズのサブエージェントが作業前に必読する共有資産とした。記録の判断・書式・採番・タグは metatron の `recording-gotchas` に委ね、codiel は記録の条件と、記録の手段が無いときの退避だけを持っていた。2026-09-27 までは codiel も同名のスキルで書式契約の写しを持っていたが、二重管理になるため削除した。K12 で条件と退避も外した(§9「ARCHITECTURE と GOTCHAS を codiel の指示層から外した理由(K12)」)。
- `writing-design-docs`: design.md で設計を誤ったり影響 unit を漏らすと、その誤りはテスト仕様書の漏れ・実装漏れとしてそのまま後続フェーズに伝播する。
- `capturing-intent`(出力の言語): intent 文書と issue 本文の言語が食い違うと、issue への転記に翻訳が入り、2つの文書の内容がずれる。そのため、どちらも intent の `language` の言語で書く。
- `preparing-design-agendas`(合意済み事項の再提示): 同じ分岐を二度議論させると、前回と違う結論が出ることがある。そうなると、intent 文書と discussion.md の内容が食い違う。
- `syncing-intents`: `## TOBE` を実装に合わせて直すと、実装の誤りが完了判定で「達成」になる。そのため、ユーザーが決めた変更だけを反映する。`## 変更履歴` は変更のきっかけを残す記録で、省くと後から変更の経緯を追えない。持続層との矛盾の確認は `mark-ask` の後の AskUserQuestion で取り、待たずに書き換えると確認の意味が失われる。
- `fixing-review-findings`(修正の push): push は再レビューの diff に影響しない。guard-bash は、fix-loop のフェーズで test-loop が passed なら push を許可する。
- `implementing`: 期待値を書く単位と直す単位を分ける設計(§4)を、実装の側で崩さない。
- `writing-dev-plans`: `dev-plan.md` は implement が読む唯一の実行手順書である。`[domain: ...]` タグは担当範囲の決定と実装のドメイン規律の 2 箇所から機械的に参照される。タグを誤るか複数ドメインを 1 ステップに混ぜると、誤ったドメインの実装が呼ばれるか、担当範囲が実際の変更と合わなくなる。両者ともタグを機械的にしか読まないため、曖昧・複合のタグは下流のどこかで必ず事故になる。
- `preparing-design-agendas`(論点の数): ユーザーの手間を理由に論点の数を絞らない。議論のテンポは `facilitating-design-discussions` の「残りの論点をすべて推奨案で進める」が調整する。
- `preparing-design-agendas`(合意済みとして継承): 継承の一覧は体験を良くするためのものである。合意した事項は intent 文書の本文に残るので、継承が働かなくても discuss は成り立つ。
- `implementing`(コミット件名): 件名の末尾の `(<slug>)` は、`orchestrating-runs` が run の diff を辿るときの識別子になる。
- `filing-followup-issues`(起票済みの除外): `→ フォローアップ: #N` の付いた所見を先に除くのは、triage の途中で再開したときに二重に起票しないための一次防壁である。`gh issue list --search` はキーワードの一致に頼るので、これだけでは防げない(コミット 22eab352)。
- `filing-followup-issues`(intent 草案。起票する Issue の本文と `ticket` が none の run の文書): 草案の `## ASIS` にはレビューの所見を、`## TOBE` には直した後の振る舞いを書く。起票した Issue から run を始めると、各セクションを初稿として引き継ぐ。
- `syncing-intents`(領域を外したとき): `resume` の後に `domains` から外れた領域の失敗の記録を消しても、手元の記録にはまだ `写し先` の行が付いていないので、後の run が写し直せる。
- `syncing-intents`(`steps/intent-sync/report.md`): 領域ごとの行を1回の追記で書き、`取り込み:` を末尾に置くのは、途中で止まったときに `取り込み:` の有無だけで全行が揃っているかを判定できるようにするためである。
- `reviewing-diffs`(application 観点の「スキーマとデータ」。1.2 までは data 観点): 不可逆な操作は、観点ファイルが、design.md に根拠と既存データの移行・切り戻しの手順があるかを確かめる。
- `orchestrating-runs`(active な run の数): 同時に active にできる run を1つに限るのは、hooks の `findActiveRun` が、1つの作業ツリーで active な run は1つだけという前提で動くためである。`.codiel/runs` をリンクで共有する作業ツリーの run も数える。
- `orchestrating-runs`(`skip-phase`): `codiel-state` の `SKIPPABLE` は `discuss`・`design`・`test-spec`・`test-code`・`fix-loop` の5フェーズだけを持ち、`discuss` と `design` の `skip-phase` は `state.scale` が `light` のときだけ成功する。
- `orchestrating-runs`(`stop` の後片付けの順): `waits` が空になってから worktree を削除するのは、委譲が止まる前に、書き込み中の worktree を消さないためである。
- `orchestrating-runs`(待ちの消し忘れ): 待ちの記録が残っている間は `stop-guard` が停止を止めないので、消し忘れた待ちがあると、未完了のままの停止を検出できなくなる。
- `orchestrating-runs`(`codiel-state` の並列呼び出し): `codiel-state` を並列の Bash で呼ばないのは、state の読み書きにファイルロックが無く、並列に呼ぶと更新が失われるためである。
- `orchestrating-runs`(`references/delegation-env.md`、空の worktree ディレクトリの削除): 空になった `.codiel/worktrees/<slug>/` を `rmdir` で消すのは、`rmdir` は空でないと失敗するので、残っている他の worktree を巻き込まないためである。
- `orchestrating-runs`(`references/delegation-env.md`、単独の単位の実行中): 単独の単位が動いている間にオーケストレーターがテストを実行しないのは、単独の単位が他のテストと共有資源を取り合い、run ブランチ上の単独の単位は作業ツリーも書き換えるためである。
- `orchestrating-runs`(`references/failure-records.md`、持続層への写し済みの判定): 手元の失敗の記録で、HEAD の祖先であることと、run の `completed` / `awaiting_outcome` の両方を見る。戻した後の run は同じ run ブランチで続いて HEAD の祖先になる一方、squash merge では元のコミットがベースブランチの祖先にならないので、run の完了をもって取り込み済みと判定する。
- `orchestrating-runs`(`references/failure-records.md`、`- 写し先:` の追加): 領域ファイルのコミットが完了してから `- 写し先:` を追加するのは、再開で領域ファイルの変更が失われ得る間に、取り込み済みと記録しないためである。
- `orchestrating-runs`(`references/resume.md`、古い run の判定): `phases` に `test-code` を持たない state は M4 より前に作られた run である。`state.status` が `awaiting_human` なのに `awaiting_human` のフェーズが0件の run は、旧バージョンが修正回数の上限で止めた run である。
- `orchestrating-runs`(`references/phase-finalize.md`、結果レポートの組み立て順): `codiel-state finalize` を呼ぶ前に結果レポートを組み立てるのは、`finalize` の直後に compaction が起きても、レポートの出力だけで終えられるようにするためである。
- `orchestrating-runs`(`references/phase-finalize.md`、開いていない PR): push も新しい PR の作成もしないのは、どちらも取り消しにくく、PR を閉じたのは人の判断だからである。マージ済みの PR のブランチへの push は PR に届かず、finalize では PR の作成を hook が拒む。
- `orchestrating-runs`(`references/outcome-sync.md`、`codiel-state get --active`): `codiel-state get --active` は、codiel 0.x(`state.version === 1`)の run については `awaiting_outcome` のものだけを返す。
- `capturing-intent`(現状調査の委譲): 現状調査を委譲するときに `CLAUDE.md` などの解決済みの絶対パスを渡すのは、コンテキスト注入が委譲先に継承されないためである。
- `capturing-intent`(`references/intent-only.md`): 退避切り替えで `git restore --source=HEAD --staged --worktree` を使うのは、止まった run の intent が run ブランチで追跡対象になっており、index まで戻さないと `git switch` が拒否されるためである。書き戻した後に `git add` するのは、ベースブランチで未追跡のままだとパス指定のコミットの対象にならないためである。
- `capturing-intent`(`references/uncommitted-changes.md`): `git stash push -u -m <タグ> -- <パス>` で `-u` とパス指定を組にするのは、`-u` が無いと未追跡のパスの指定が失敗し、パス指定が無いと intent まで退避されるためである。
- `github-writing-pr.md`・`intent-format.md`(PR 本文のリンクと同日重複のファイル名): PR 本文の intent リンクに HEAD の SHA を使うのは、マージ後にブランチを削除してもリンクが切れないようにするためである。同日に重複したときの接尾辞つきのファイル名に run の slug を揃えるのは、`.codiel/runs/<slug>/` の衝突を避けるためである。

### HARD-GATE と Red Flags を廃止した理由

2026-10-02 のコスト改修(設計書 `harness-docs/design/2026-10-02-codiel-run-cost-design.md` の K2)で、各スキルの `HARD-GATE` と `Red Flags` のセクションを廃止した。評価の担当とオーケストレーターは「HARD-GATE は縮めて残す」を推奨したが、採らなかった(ユーザーの決定)。

- 両セクションの条項の多くは、本文の手順と同じ内容を重ねて書いていた。run が開始から読むスキル本文の量が増え、毎ターンのキャッシュ読み出しが増える。
- 条項を削る前に、本文の手順に同じ内容があるかを 1 条項ずつ確かめた。本文に無い条項だけを、その操作をする手順の中へ条件付きの 1 文として移した。意味は変えていない。
- 直前の設計書 `2026-10-01-codiel-run-speedup-design.md` §5.4 が定めた、オーケストレーターが自分で書かない物(コード・spec.md / cases.md・レビューの所見)の規律は、`orchestrating-runs` の本文に残している。置き場を HARD-GATE から手順へ移しただけで、中身は同じである。
- 合理化への反論の表(Red Flags)は、反論が手順の条件と重なるので持たない。規律が弱まっていないかは、改修後の run の transcript で、オーケストレーターがコードや spec を自分で書いていないかを見て確かめる。
- `filing-followup-issues` の HARD-GATE が引いていた出典は、本書の §2 の [triage] に書いてある。

## 7. Agents(同梱しない。作業の単位と契約だけを書く)

Codiel は Agent 定義を同梱せず、作業の担い手(委譲するか、誰に委譲するか)も書かない。1.1 から、
codiel が書くのは各フェーズの作業の単位・入出力・書いてよい範囲の契約だけである。単位を委譲するか、
どの定義に委譲するかは、セッションに注入された運用方針に任せ、方針が無ければ Claude Code の既定の判断に任せる。
方針が無いときの既定の委譲先(1.0.x の `general-purpose` / `Explore`)は置かない。
ドメインの境界(どのパスが frontend/backend/data か)は `.codiel/config.json` の**ドメインマップ**(§18)で
宣言し、dev-plan のドメイン分割と、担当への契約で渡す担当範囲に使う。

以前は frontmatter の `tools` で権限を最小化した Agent を同梱し、「できないことは暴走もできない」を
原則としていた。2026-09-23 の決定(`docs/old/metatron/ADR.md` の ADR-004)で同梱を 2 体に絞り、intent 駆動化(2026-09-27)で残る
`codiel-analyst`(init フェーズの廃止に伴い削除)と `codiel-test-designer` も撤去した。
test-designer の「Bash を持たず、テスト仕様のディレクトリの spec.md と cases.md だけを書く」という
権限のうち書き込み先の制限は、test-spec の契約の書いてよい範囲の条項と `writing-test-specs` 本文の規律が代わりに担う。
使ってよいツールを列挙して限る条項は、利用者の環境に入っているツールが決まっていないため置かない(#222)。
成果物をオーケストレーターがコミットする責務の分配は、「Bash を持たない」ではなく
「文書系フェーズの単位では git 操作をしない」という規約を根拠にする。

### MCP ツールの付与方針

codiel の指示層は特定の MCP サーバーやツールを名指しせず、「ドキュメントを調べるツール」「ブラウザを操作できるツール」のように働きで書く(#222)。
サービスの操作は CLI(gh・glab・bee・git)で行い、GitHub MCP を前提にしない(1.3.2。§16)。ブラウザを操作できるツールは、テスト・実装・レビューの作業を受ける委譲先に必要に応じて付与する。
どの委譲先に MCP を付与するかは、委譲先の定義側で判断する。未接続の MCP エントリは他に解決する
ツールがあるため無視されるだけで、未接続環境でも動作に支障はない。

### 作業の単位と契約

各単位の契約の項目は `skills/orchestrating-runs/SKILL.md` §3 が定める。
項目は、作業内容、作業者に任せる判断、作業者が読むスキルと観点ファイル、入出力、前提(実行モード・担当範囲など)、
書き込みの範囲、完了の条件、返し方である。
委譲するときは契約を依頼文にし、自分で作業するときは契約を自分への作業指示として使う。
作業者は報告の 1 行目に `result: done`・`result: undecided`・`result: declined` のどれかを書く。
委譲先が `undecided` か `declined` で返したら、契約の不備なら契約を直してやり直し、それ以外は
アドバイザーに相談する。「記録に無いので人に回す」と返ったら、同じフェーズの待ちがすべて消えてから人に聞く(「判断を示して続ける」「委譲先を変えて続ける」「中止」)。
実装・テストのドメイン別注意事項は
`skills/implementing/references/{frontend,data,infra}.md` に置く(backend は行動を変える規律が無いので 2026-12-08 に外した)。`infra` は、IaC・
Kubernetes のマニフェスト・Dockerfile・CI の定義など、インフラをコードで管理する変更に当てる。
レビューの観点別の焦点は
`skills/reviewing-diffs/references/{application,doc,security,generic,maintainability}.md` に置く。1.3 で frontend・backend・data・infra の4観点を
application にまとめた(Story #363)。`maintainability` は implement の後のレビューで使う観点で、review フェーズが選ぶ観点には含めない。

| 単位の種類 | 主な作業 | 担保する境界 |
|---|---|---|
| 成果物を書く単位 | テスト仕様・テストスクリプト・実装・修正 | 契約の書いてよい範囲の条項、hooks、各作業スキルの本文の規律 |
| 読み取りだけの単位 | 現状調査、diff のレビュー、再レビュー | ファイルを変更しないという契約の条項、`reviewing-diffs` 本文の規律 |

コミットと worktree の扱いは codiel が定める。コード系フェーズでは、作業者が自分の変更を作業しているブランチ
(並列の単位は worktree のブランチ、直列の単位は run ブランチ)にコミットする。オーケストレーター自身が作業者のときも同じである。
並列の単位として登録した要素は、作業者によらず worktree で作業する。作業の単位の待ちの記録(`wait-add`・出し直し)は、委譲したときだけ使う。

実装・テストの単位では、開発手順書のドメインタグと契約で渡す担当範囲(担当タグの glob 配列)に
従う。`mapped` では担当範囲外を書き込まず、`unscoped` では担当範囲を持たせない。
hooks は担当範囲を確かめず、範囲の外の変更は後の test-loop と review で見つける(§18)。
ドメインを跨ぐステップは、開発手順書の段階でドメイン単位に分割することを
`writing-dev-plans` が要求する。

担保するのは固定した Agent 名ではなく、契約の書いてよい範囲の条項、各作業スキル本文の規律、hooks によるフェーズ単位の制御である。
自分で作業すると review の独立性が下がり、test-code・implement・review の作業が 1 つのセッションの文脈に載る。
独立した目で読むかは、運用方針の review の規律に任せる。

## 8. Hooks(決定論的な外壁)

hooks が見るのは「行動」(ツールの呼び出しとコマンド)だけで、成果物の中身は見ない。
秘密情報と、成果物に含まれる破壊的な操作は、hooks に検査を持たず、review の security 観点が差分の文脈を読んで所見にする(§18)。
`hooks/hooks.json` + 同梱スクリプト(node)で実装する。

| フック | 対象 | 内容 |
|---|---|---|
| PreToolUse | Bash(`gh pr create`, `git push` 等の投稿系コマンド) | state.json を参照し、`gh pr create` は「pr フェーズかつ test-loop が passed」、`git push` は「pr・fix-loop・triage・finalize のフェーズかつ test-loop が passed」でなければ **deny**。passed は、`pass-gate` を通った状態を指す。テストの結果そのものと implement の passed は検査せず、フェーズの順序が test-loop の前に implement の合格を保証する。ほかの投稿系コマンドは、次のマーカーだけを検査する。保護ブランチ(main 等)への push は常に deny。`gh issue create`・`gh pr create`・`gh pr comment`・`gh issue comment`・`gh pr edit`・`gh issue edit`・`gh pr review`・`gh api` の本文を持つ呼び出しに、本文へ `<!-- codiel:generated -->` マーカーを含むことを求める(active run が無ければ通す)。`--fill` 系・`-T`/`--template`・`--web`/`-w` を持つ呼び出しは、本文が検査できないため deny。`gh issue create` は、フェーズを理由に拒まない。adjust の間は、`gh pr create` と `git push` を、割り込みでもステージとしての adjust でも deny する(直しかけの変更を PR へ出さないため)。adjust の途中で止めた run があるときも、`reopen` で戻るまで、どの run の `git push` と PR の作成も deny する。追補(1.1): run 中の `gh pr create` は、フェーズとマーカーの検査の後で、`--label`・`-l` の値(繰り返しとカンマ区切り)に `codiel` が無ければ **deny**。`gh pr edit` と `gh issue create` にはラベルを求めない。`gh api` などで PR を作る経路はラベルを付けられないので、run 中は deny する(追補(#435))。追補(決定 96・99): push の拒否の理由文は「push は pr・fix-loop・triage・finalize のフェーズで、test-loop の合格の後にだけ実行できます(現在: <フェーズ>)」の形にし、`gh api` の本文に `@` で始まる `-f` の値があるときは、マーカー欠落の理由文に「`-f` は値をそのまま送る。ファイルの中身を本文にするには `-F body=@<パス>` を使う」旨を添える(deny の判定は変えない)。追補(#435): `gh api` と `curl` による PR の作成(`pulls` への POST・GraphQL の `createPullRequest`)と、コミットを運ぶ書き込み(`contents/` への PUT・DELETE、`git/refs` への POST・`git/refs/<ref>` への PATCH、`merges`・`merge-upstream`・`branches/<b>/rename`・`pulls/N/update-branch`、GraphQL の `createCommitOnBranch`・`createRef`・`updateRef`・`updateRefs`・`mergeBranch`・`updatePullRequestBranch`)も、それぞれ `gh pr create` と `git push` と同じに判定する。ref の削除と PR のマージは push とみなさない。GraphQL の中身を読めない送信は両方とみなす。run 中のこの経路の PR の作成はラベルを付けられないので deny する。git の alias(cwd と、`cd`・`-C` で指したディレクトリの設定から読む。同じコマンドで alias を定義するときは、設定に無いので未知のサブコマンドを push とみなす)・変数と置換のサブコマンド・コマンドの位置と `xargs`・`find -exec` の後ろの `git-push`・`env -S` の値・`git submodule foreach` の値と `git rebase` の `-x`・`--exec` の値・受け手がシェルの heredoc と here-string の本文と `-c` の値(`-ce` の束・`-c -e`・su・runuser・fish・pwsh を含む)・`send-pack`・`subtree push`・hub・gh の alias・インタプリタの `-c`・`-e` の値の中の push と PR の作成も同じに扱う。`gh pr new`・`gh issue new` は `create` の別名として読み、`create` と同じに判定する(#594)。フェーズの判定に使う push は、字句解析で読んだコマンドの起動だけを数え、引用符・引数・heredoc の本文の中の `git push` は読まない。force push と保護ブランチへの push は、行の走査でも読むので、引用符の中でも deny する。1 つのコマンドに本文付きの投稿が複数あるときも、コマンドのどこかにマーカーがあれば通す(#594)。run は cwd のほかに `cd` と `-C` で指したプロジェクトでも探し、見つかった active な run をすべて照らす |
| PreToolUse | Bash(危険コマンド) | `rm -rf`(取り消しにくい場所。コマンドの位置と前置き・`eval`・`xargs`・`find -exec` の後ろの `rm` で、再帰と強制のオプションが揃っているとき、`/`・`~`・`$HOME` で始まる引数だけを判定する。相対パスと、ほかの変数・コマンド置換で始まる引数は判定しない。変数・コマンド置換・グロブ・`{}` を含む区切りがあれば、その手前までを消す対象とし、`..` と symlink を解決して判定する。止めるのは、`/`・ホームかその祖先、ほかのユーザーのホーム、システムの最上位のディレクトリ(`/etc`・`/usr` など)・`/tmp`・ドライブのルートそのものと、cwd や `cd` の行き先の作業ツリーとその主の作業ツリーのルートかその祖先、`.git`・`.claude/worktrees`・`.codiel/worktrees` かその中か祖先(cwd の worktree の中は除く)だけで、それ以外の場所は通す。`find -exec` は始点を判定し、絞り込みが無ければ始点そのものを消すものとして扱う。#594・#651)、`curl \| sh`、`git push --force` 等を deny。見るのは実行コマンドそのものである。追補(決定 96): state.json へのシェル経由の書き込みも deny する。対象は、クォートの外のリダイレクトの行き先と、同じコマンドの区切りの中の `tee`・`sed -i` の引数が state.json のパスのとき。コミットの trailer の `>` から後ろのコマンドのパスへ誤って当たらないよう、判定を区切りの中に限る。run が active・awaiting_human の間は、`.codiel/config.json` へのシェル経由の書き込み(リダイレクト・`tee`・`sed -i`・`cp`・`mv`・`rm`・`dd`・`install`)も deny する。`testsDir` と `runsDir` を書き換えて、テストの保護を外すのを防ぐためである。run が無いときと、run が終わった後の書き込みは通す |
| PreToolUse | Edit / Write(`.codiel/runs/**/state.json`・`.codiel/config.json`) | **deny**。state.json とサブの `archive/*.json` は、state 遷移を `codiel-state` スクリプト経由のみにするため(§3)。`.codiel/config.json` は、run が active・awaiting_human の間、`testsDir` と `runsDir` を書き換えてテストの保護を外すのを防ぐため。run が無いときと、run が終わった後の書き込みは通す。Bash からの書き込みの判定は Bash の行に書く |
| PreToolUse | Edit / Write(フェーズ別書き込み制御) | アクティブ run の現在フェーズを参照し、テストの保護に当たる書き込みを **deny** する。ほかの書き込みは git で戻せるので通す。テストの保護は、workflow・implement・test-loop・intent-sync・pr・review・fix-loop・triage・finalize で、`<testsDir>/**` の spec.md / cases.md(期待値)と、`spec.md` の `tests` に記録されたテストコードに当てる(test-spec と test-code は通す。test-loop と fix-loop は `set-test-edit` を立てている間だけ通す。§4)。worktree(`.codiel/worktrees/<slug>/<名前>`)の中への書き込みは、そのメインの作業ツリーと worktree のルートを基準に同じ規則を当てる。ドメイン単位の制御は置かない(§18)。判定の順序は state.json の deny → `.codiel/config.json` の deny(run が active・awaiting_human の間)→ active run → サブの state(読めないか形が欠けていれば deny)→ `docs/intents/**`(通す)→ phase が null と intent〜dev-plan(通す)→ 先に通す範囲(intent-sync は `.codiel/`・`docs/`・`<testsDir>/`・`<runsDir>/`、pr・review・triage・finalize は `.codiel/`)→ テストの保護(config.json が不正なら deny)→ 通す。内部エラーも deny する。deny の理由の文には、何が起きたか・原因・次の行動を書く。分岐ごとの行き先と理由は `guard-write-policy.md` にある |
| PermissionRequest | Edit / Write(許可の確認が出る直前) | 書き込み先の実体が、active・awaiting_human の run の `.codiel/runs/<slug>/` の中なら **allow** を返し、利用者への確認を省く。`state.json` とサブの `archive/*.json`、指す先の無いリンクを通る書き込み、plan モードは対象にしない。条件を満たさないときと内部エラーでは何も返さず、確認に任せる(§18) |
| Stop | メインセッション | アクティブ run が `completed` / `stopped` / `awaiting_human` / `awaiting_outcome` 以外の状態で停止しようとしたら block し「run が未完了。継続するか、明示的に中止せよ」と通知(尻切れ完了宣言の防止)。委譲は常にバックグラウンドで動くので、待ちが 1 件以上記録されている間は止めずに通す。待ちが無く `in_progress` のときは、委譲の完了を待つなら `codiel-state wait-add` で待ちを記録してから停止するよう案内する(設計書 2026-10-01-codiel-run-speedup-design.md §10.2) |

投稿の本文のマーカーは、スキルの規律で付け、hook で強制する。付け忘れた投稿は deny され、付けて投稿し直す。run が active なセッションの本文は、人のアカウントから投稿されても マーカーで AI が生成した文だと見分けられる。intent の承認時の任意の起票は run の作成前なので hook は掛からないが、規律でマーカーを付ける。

dev-plan のドメインも同じ考え方である。hooks はエージェント個体を識別できないので、`[domain: ...]` タグが決める担当ドメインの規律は、作業者自身の規律で担保する。

## 9. docs(プロジェクト毎に成長するハーネス資産)

対象プロジェクトに配置するハーネス資産。`/codiel:init`(`initializing-harness` スキル)が
初期化する: `.codiel/` 配下のディレクトリは同スキルが呼ぶ `scripts/install-harness.sh` が
機械的に配置する(`.codiel/config.json` は無ければ既定の 2 つのキーで作る)。以前のバージョンが残した旧設定は、
承認を得て消す(§18)。`.gitignore` には `codiel-state gitignore` の `missing` の行を、差分を示して
承認を得てから足す。以前のバージョンが書いた CLAUDE.md の「## Codiel」「## Codiel ハーネス運用ルール」と
`.claude/rules/codiel.md` は、承認を得て消す。
ARCHITECTURE は `/codiel:init` の対象ではない。ドメインマップは `/codiel:init` が案を作り、承認を得て
`.codiel/config.json` に書く(§18)。
GOTCHAS は `/codiel:init` の対象ではない。codiel は台帳を作らない。
`/codiel:run` は資産配置を行わず、C + D が揃っていることを初期化済みと判定する。`/codiel:init` は、これに加えて B(以前のバージョンが書いた CLAUDE.md のセクションと `.claude/rules/codiel.md` が無いこと)を見る。C は `.codiel/config.json` が JSON のオブジェクトとして読めること。`/codiel:init` の C は、これに加えて旧設定が無いことを見る(§18)。D は `.codiel/runs` / `.codiel/reports` の 2 ディレクトリが存在し、`codiel-state gitignore` の `missing` が空であること。D は `/codiel:run` と `/codiel:init` で同じ条件にする。テストの仕様の置き場と run の文書の置き場(`testsDir`・`runsDir`)は、キーが無くても既定値(`docs/codiel/tests`・`docs/codiel/runs`)で動くため、C の判定には含めない。連携するサービス(`ticket`・`vcs`)も、キーが無ければ自動判定で動くため、`/codiel:run` は見ない。`/codiel:init` だけが、キーが無ければサービスを聞く。いずれかが揃っていないときは未初期化として、欠けた項目を名指しして `/codiel:init` を案内して終了する。ドメインマップ(`domains`)は C・D に含めない。無ければ `/codiel:init` が案を作り、`/codiel:run` は §0 の表で進め方を決める。

本節が記す ARCHITECTURE の節構成と GOTCHAS のエントリ書式は執筆当時の設計であり、
ARCHITECTURE の構成は codiel では定めず、GOTCHAS は廃止した。
**以下の列挙は当時の決定の記録として残し、現在の仕様として参照しない。**

### ARCHITECTURE(既定 `docs/ARCHITECTURE.md`)

プロジェクトの技術的前提を宣言する。**Codiel はこれがないと run を開始しない**(フェイルクローズド)。

執筆当時は次の項目を置くと決めた。

- 技術スタック(言語・フレームワーク・主要ライブラリとバージョン方針)
- ディレクトリ構成と各領域の責務
- **ドメインマップ**: frontend / backend / data それぞれのパス glob。
  実装とレビューの委譲先の選択と、担当への契約で渡す担当範囲の基準になる。
  ドメイン分割が馴染まないプロジェクトは `generic` 1 つに縮退でき、その場合
  実装もレビューも汎用 1 体構成で動く
- **コマンド定義**: test / lint / build / typecheck の実行コマンド
  (テストスクリプトの作成とオーケストレーターの検証はここを読む)
- **テスト方針**: E2E フレームワーク(Playwright 等)と実行方法、
  ユニットテストの要否・フレームワーク・配置規約(test-code が書くテストコードはこの宣言に従う)
- コーディング規約・ブランチ/PR 規約(命名・ベースブランチ)・Definition of Done

このうち**ドメインマップの役割**(実装とレビューの委譲先の選択と担当範囲の基準、
`generic` への縮退)は現在も生きている判断である。置き場は 1.5.5 で `.codiel/config.json` の
`domains` に移した(§18)。

### GOTCHAS(既定 `docs/GOTCHAS.md`)

プロジェクト固有の落とし穴台帳。**失敗を記録してプラグインをプロジェクト毎に成長させる仕組み**の生成側。

- エントリ書式: 執筆当時は 日付 / 発生フェーズ / 症状 / 根本原因 / 予防策 / 関連ファイル と決めた。
  **この旧書式は廃止され、互換読みも設けない**(契約 §6)。現行の書式・挿入位置・採番・タグは
  契約 §6-1〜§6-4 が正本である
- 記録の条件(執筆当時): ゲートの STOP(1.4 で廃止した。§18)、ループ上限超過、incident の記録、レビューで発覚した設計漏れ
- 執筆当時は、全フェーズのサブエージェントが作業前に必読とした(ディスパッチプロンプトで強制)

2026-09-27 から 2026-10-02 までは、codiel が上の条件が成り立ったときに metatron の `recording-gotchas` を起動し、CLI の案内が無い環境では「未記録の GOTCHAS」を `<runsDir>/<slug>/unrecorded-gotchas.md`(run が無いときは `.codiel/reports/unrecorded-gotchas.md`)へ退避していた(`orchestrating-runs` の `references/failures.md`)。K12 でこの手順と必読の規律を外した。理由は次の「ARCHITECTURE と GOTCHAS を codiel の指示層から外した理由(K12)」に書く。guard-write の退避先の免除(§8)も外した。2026-10-03 からは、同じ条件で台帳へ書かずに GOTCHAS 候補を残す(次の K12 の説明の「失敗の記録を持続層に残す理由」)。

### ARCHITECTURE と GOTCHAS を codiel の指示層から外した理由(K12)

K12 は 2026-10-02 のユーザー決定で、正本は設計書 `harness-docs/design/2026-10-02-codiel-run-cost-design.md` にある。この決定で、codiel の指示層(`skills/`・`references/`・`commands/`)から 2 種類の規則を外した。1 つは ARCHITECTURE と GOTCHAS を読ませる規則で、もう 1 つはそれらに書き込ませる規則である。対象はオーケストレーターと委譲先の両方である。

- ARCHITECTURE と GOTCHAS は metatron の資産である。読み方・書き方・更新の時点は metatron が伝える。ARCHITECTURE と GOTCHAS は CLAUDE.md の @メンションで読み込まれ、メインセッションも委譲先も CLAUDE.md 経由で読む。codiel が別に規則を持つと、同じ資産の扱いが 2 か所に分かれ、食い違ったときにどちらに従うかが決まらない。
- 失敗の台帳への追記は metatron の担当になる。codiel は条件の判定・記録・退避の手順を持たない。

残したのは次の 2 つだけである。

1. §0 のドメインマップの読み取り。`mapped` / `unscoped` の判定と、担当範囲の割り当てに使う。1.5.5 からは `.codiel/config.json` を読む(§18)。
2. review の単位に ARCHITECTURE のパスを渡すこと。`reviewing-diffs/references/doc.md` の観点が、ARCHITECTURE と実装の乖離を見るためである。作業の契約の「前提」の ARCHITECTURE の行は、レビューの単位(implement・review・再レビュー)のときだけ書く。

外した規則は、各フェーズの入力列の ARCHITECTURE・GOTCHAS、`implementing`・`writing-design-docs`・`preparing-design-agendas`・`writing-dev-plans`・`capturing-intent` の読む規則、finalize の乖離の一覧化、`references/failures.md` とそれを指す参照(ゲートの STOP(1.4 で廃止した。§18)・誤検知の退避・incident・fix-loop の設計漏れ)である。

#### 失敗の記録を持続層に残す理由

K12 の直後の codiel は、run の中で起きた失敗を何も残さなかった。2026-10-03 のユーザー決定で、失敗を metatron の
台帳へ移す前の「GOTCHAS 候補」として残すことにした。2026-11-19 に metatron の GOTCHAS 機能の廃止が決まり、
候補という形をやめて、持続層の領域ファイルの `## 失敗の記録` に通常の記述として残す形に変えた。手順の正本は
`orchestrating-runs` の `references/failure-records.md`、書式の正本は `references/intent-format.md` の
「失敗の記録」である。

- 失敗を学びに変える入力は、失敗が起きた run にしか無い。
- 有効・無効の切り替えは持たない。2026-10-08 から 2026-11-19 までは、metatron と同じ環境変数で切り替えていた。
- 条件は、incident と、review で見つかった設計の漏れの 2 つである。
- 持続層へ写すのは intent-sync と finalize の 2 時点である。コード系フェーズの中では、pass-gate から次のフェーズの
  `start-phase` までコミットできない。そこで、どの条件でもまず
  run の手元の記録(`.codiel/runs/<slug>/reports/failure-records.md`。git に載せない)へ書き、intent-sync で
  未写しの記録(ほかの run の incident を含む)をまとめて写し、finalize で最後の intent-sync より後の記録を写す。finalize は
  `start-phase` を呼ばない。guard-write は `docs/intents/**` をフェーズを問わず通す。
- incident の記録は、finalize の後の結末の同期で起きる。手元の記録に `由来: incident` を付けて書き、次の run の
  intent-sync が他の slug の記録も含めて写す。
- 写す領域が決まらない記録は、手元に残して結果レポートに一覧する(2026-11-19 ユーザー判断)。

#### ADR 候補をやめ、修正判断を intent 文書に残す理由

2026-10-03 から 2026-11-19 までは、ADR の 3 条件を満たす判断を run の手元の記録(`reports/adr-candidates.md`)に書き、
`intents` の run では持続層へ `[ADR 候補]` として写していた。metatron の ADR 機能の廃止で移す先が無くなり、
次のとおりに変えた(2026-11-19 ユーザー判断)。

- intent の `## 意図的な制約` の表の行は、3 条件で選別せず、すべて持続層へ取り込む。
- intent の `## 合意済み事項` と `design.md` の採用案は、持続層へ取り込まない。intent 文書と run の `design.md` に残る。
- fix-loop の修正判断は、intent にも `design.md` にも書かれないので、intent の `## 合意済み事項` に
  1 行ずつ加える。fix-loop の分は finalize で加える。fix-loop の pass-gate の後は
  次のフェーズまでコミットできないので、手元の `reports/fix-decisions.md` に書いておき、finalize の intent の
  コミットにまとめる。
- 設計資料(`docs/intents/design/`)に置かないのは、書式が変更の経緯を書かないと決めていて、fix-loop が
  intent-sync の後に走るためである。

2026-12-22 から(Issue #671)、人に聞かず決めた判断(`reports/decisions.md`)も、`.codiel/runs/` が git に
載らないので、finalize で intent の `## 合意済み事項` へ加える。専用の見出しを追加すると書式のバージョンを
上げる必要があるので、既存の表を使い、取り消し方は理由の列に入れる。Workflow モードのサブの判断は親 intent に
まとめ、論点の頭にサブの slug を付ける。

### CLAUDE.md に `## Codiel` を書かない理由

1.5.0 までは、置き場の地図・コマンド・運用の決まりを、`CLAUDE.example.md` の固定文言のまま対象プロジェクトの
`CLAUDE.md` に書いていた。1.1.7 までは、決まりを `.claude/rules/codiel.md` に分けていた(決定 70、Issue #116 で統一)。
1.5.1 でこの追記を廃止した(2026-12-22 ユーザー判断、Issue #760)。

毎セッション読み込まれるのに、内容のほとんどが run で読むスキル・`codiel-state` の出力・hook と重なっていたためである。
重なっていなかったのは「持続層を intent-sync の外で書き換えない」だけで、`orchestrating-runs` の §2.1 へ移した。
adjust はテスト仕様のフェーズを通らないので、テスト仕様を合わせて直す規則を `references/adjust.md` に書いた。
作業の単位には、契約の「`docs/intents/` の文書は書き換えない」で伝える。

run の外で作業する AI には、テスト仕様の追随・持続層の書き換えの制限・incident の申告が伝わらなくなる。
Codiel を使わない作業まで縛る規則なので、代わりの仕組みは置かない。必要なプロジェクトは自分の `CLAUDE.md` に書く。

ARCHITECTURE / GOTCHAS を読む規律と、失敗を台帳へ記録する手順は、codiel のどこにも置かない(K12)。
失敗は持続層の `## 失敗の記録` に残す(「失敗の記録を持続層に残す理由」)。
`orchestrating-runs` に残るのは、1.5.4 までのドメインマップの移し方の案内(§18)と、review の単位へ
ARCHITECTURE のパスを渡す作業の契約の行だけである。

## 10. ディレクトリ構成(プラグイン側)

```
plugins/codiel/
  .claude-plugin/plugin.json
  commands/
    init.md                    # /codiel:init(薄い入口。initializing-harness を起動)
    run.md                     # /codiel:run [--workflow] [<Issue番号> | <IssueのURL> | <intentパス> | <やりたいこと>](薄い入口。orchestrating-runs を起動)
    test.md                    # /codiel:test [パス](testsDir からの相対パス。省略時は全体)
  skills/
    initializing-harness/SKILL.md
    orchestrating-runs/SKILL.md
    capturing-intent/SKILL.md
    facilitating-design-discussions/SKILL.md
    preparing-design-agendas/SKILL.md
    writing-design-docs/SKILL.md
    writing-test-specs/SKILL.md
    writing-dev-plans/SKILL.md
    implementing/SKILL.md
    scripting-tests/SKILL.md
    running-regression-tests/SKILL.md
    fixing-failures/SKILL.md
    reviewing-diffs/SKILL.md
    fixing-review-findings/SKILL.md
    syncing-intents/SKILL.md
    filing-followup-issues/SKILL.md
  references/
    intent-format.md          # 変更 intent と持続層の書式(持続層の書式は §3「持続層」)
    intent-writing.md         # intent 文書・持続層の執筆規則
    github-writing.md         # Issue・PR・コメント・レビュー本文の執筆規則
    github-writing-images.md  # 画像の載せ方と縮退の順序
    github-writing-pr.md      # PR 本文の書式
    readable-writing.md       # 人が読む文書の共通の執筆規則(intent-writing.md・github-writing.md が共有)
    handoff-contract.md       # gh-utility issue-craft への持ち込みモードの契約
    intent-common.md          # 経路選択・畳む経路の共通規律
    e2e-report-format.md      # E2E のレポート(summary.md・failure.md)の書式と、作業者が返す項目(§3)
    services/                 # サービスごとの操作。課題は ticket-<サービス>.md、コードと PR は vcs-<サービス>.md(§18)
  hooks/
    hooks.json                # イベントとフックスクリプトの対応(スクリプトは scripts/ にある)
  scripts/
    codiel-state.mjs          # state 遷移の検証つき CLI(§3)
    guard-bash.mjs            # PreToolUse(Bash)のフックスクリプト(§8)
    guard-write.mjs           # PreToolUse(Edit / Write)のフックスクリプト(§8)
    allow-run-write.mjs       # PermissionRequest(Edit / Write)のフックスクリプト(§8)
    stop-guard.mjs            # Stop のフックスクリプト(§8)
    lib.mjs                   # フックスクリプトと環境判定が共有する関数
    check-intent-env.mjs      # 前提確認と、連携するサービスの判定に使う環境判定スクリプト
    install-harness.sh        # .codiel/ 配下のディレクトリを機械的に配置(initializing-harness から呼ばれる)
    link-sub-issue.mjs        # サブ Issue を親 Issue の Sub-issues につなぐ(§13)
  workflows/
    implement-subs.js         # サブ intent ごとに、design からサブ PR までを1体が進める Workflow(§13)
    review-fix-subs.js        # サブ intent ごとに、観点のレビューと修正を繰り返す Workflow(§13)
  docs/
    DESIGN.md                 # 本書
    skill-flowcharts.md       # スキルのプロセスフローチャート(§6)
    format-change-checklist.md
```

## 11. 実装マイルストーン(案)

1. **M1 基盤**: `codiel-state` スクリプト(state 遷移検証)+ hooks 一式 + docs 3 点セットの example + install-harness.sh
2. **M2 骨格**: `/codiel:run` コマンド + `orchestrating-runs` スキル + 文書系フェーズ(intent〜dev-plan)のスキル・エージェント
3. **M3 実装系**: implementer 3 体 + `implementing` スキル + implement フェーズ
4. **M4 テスト系**: テスト資産モデル(specs/)+ tester + `scripting-tests` / `running-regression-tests` / `fixing-failures` + `/codiel:test` コマンド
5. **M5 レビュー系**: PR 作成 + reviewer 5 体 + `reviewing-diffs` / `fixing-review-findings` + fix-loop + triage(`filing-followup-issues`)
6. **M6 成長機構**: `recording-gotchas` + outcome 自動同期 + 止まった run の再開フロー

## 12. capturing-intent の設計根拠(旧 sandalphon から統合)

このセクションは、旧 `sandalphon` プラグインの `docs/rationale.md` にあった設計根拠を統合したものである。
`sandalphon` の `capturing-intent` スキルは codiel の同名スキルへ移り、`bridging-execution` と
`executing-intent` は廃止された(移設の全体は
`harness-docs/design/2026-09-27-codiel-intent-driven-design.md` §7.1 が正本)。
以下は sandalphon が独立したプラグインだった時点で固まった判断の記録であり、経緯として残す。
現在の codiel の挙動を知りたいときは、このセクションではなく本書の他のセクションと実装を見る。

### 承認ゲートを 2 点に絞った基準

ゲートは「取り消しコストが跳ね上がる直前」だけに置く。この基準に照らすと 2 点になる。

- **ゲート 1(intent 文書)**: ここを誤ると以降のすべてが誤る。単一の最重要ゲートである。
- **ゲート 2(テスト仕様)**: 自前実行での「完了の定義」を固定する箇所であり、ここを過ぎるとコードが書かれる。

ゲート 2 以降(テストコードの作成 → 実装 → ドキュメント更新 → 報告)を自律実行にしたのは、テスト仕様が承認済みなら
実装は仕様への追従作業であり、そこに人間の判断を挟んでも情報が増えないためである。

数え方の注意として、issue の起票はゲートではない。ゲートはフェーズを進めてよいかの判断点であり、
起票は数えない。1.5.0 は、intent フェーズの起票を除き、起票に人の明示承認を求めない前提を取り、hook も起票をフェーズで拒まない。

### 状態の永続化・中断再開機構を持たない理由

Codiel の `.codiel/` state 機構は、10 個以上のフェーズとゲートを持つ長い run の長さに見合うコストである。
sandalphon の自前実行はワンセッションで終わる軽量フローであり、ここに state 機構を持ち込むと、
sandalphon は「小さい Codiel」に育つ。state を持てば状態遷移の検証・不整合の修復・再開時の整合確認が
順に必要になり、それらはいずれも intent を固定するという本来の価値に寄与しない。

再開は intent 文書という成果物を入力に、別セッションでやり直す形で足りる。
旧 `/sandalphon:run <intent 文書のパス>` を渡せば、Phase 1 は既存文書を読み込んだ状態から始まった。
intent 文書は承認済みの合意そのものであり、セッションの中間状態より価値が高く、寿命も長い。

再開の粒度はフェーズ単位であり、中間状態は表現しない。Phase 2 の途中(起票の一部だけ完了)や
Phase 3 の途中(3 件中 1 件だけ実装済み)は復元されない。これは state を持たないという決定の直接の帰結である。
中間状態の復元が必要な規模の作業は、そもそも Codiel 委譲が適する。

### プラグインの導入有無をスクリプトで検出しない理由

Claude Code のプラグイン導入状態は `~/.claude/plugins/installed_plugins.json` に記録されるが、
これは内部形式であり公開された契約ではない。形式が変わればこの検出は壊れる。

さらに、同ファイルはキーが `plugin@marketplace` 形式かつ `projectPath` スコープ付きであり、
`--plugin-dir` による直接指定や設定側の有効/無効(`enabledPlugins`)は反映されない。
「ファイルに載っている」と「そのセッションで使える」は同じ意味にならない。

知りたい情報は「導入されているか」ではなく「このセッションで実際に呼べるか」であり、
それを正確に知っているのはモデル自身である。検出は二段構えにする。

- **呼べるか**(プラグイン・MCP): スキル本文で「自分の利用可能なスキル・コマンド・ツールの一覧を確認する」と
  指示する。
- **対象プロジェクトが受け入れ可能か**: これはファイルシステムの事実なので `check-intent-env.mjs` が決定的に返す。

### ハーネス検出を単一条件にした理由

`codielHandoffCandidate` は `.codiel/` の存在だけで判定していた。環境スクリプトの責務は、Codiel の器を
委譲先の候補として検出した事実を返すことにあり、実行可否の判定は Codiel の preflight が担う。

Codiel はドメインマップを読めないときも、`unscoped` モードで汎用担当の単位を始められる。
そのため `projectDocs.domainsReadable: false` は、委譲が必ず失敗することを意味しない。
ドメイン定義の可読性を委譲候補の条件に含めると、Codiel が受け入れられる正当な委譲経路まで塞ぐ。
`codielHandoffCandidate` と `codielHarness.dirExists` の同値は、委譲判断用の事実と生の検出事実を分けるために残していた。

文書と Codiel 固有資産をフィールドとして分けたのも同じ理由による。ARCHITECTURE は Codiel 専属の
資産ではなく、metatron が管理し Codiel 単体環境でも最小構成が存在しうるプロジェクトの文書である。
`codielHarness` に文書の可読性を混ぜると、metatron だけを使う環境で「Codiel のハーネス」という名前の
フィールドが文書の有無を語ることになる。

記法の変更に対しては安全側に倒す設計だった。ドメイン定義ブロックの記法が変わったときに壊れるのは
`domainsReadable` の判定だけで、`dirExists` は残るため、誤って「初期化済み」と判定する側には倒れない。

`codielHandoffCandidate`・`codielHarness`・`testRunner` の 3 フィールドは、本改修で codiel の
`check-intent-env` から削った(`harness-docs/design/2026-09-27-codiel-intent-driven-design.md` §6.9.3)。
capturing-intent はもう Codiel への委譲可否を自分で判定しない。ここに残すのは、なぜ当時この形にしたかの記録である。

### 不採用案

#### フェーズ別コマンドに分ける案

`/sandalphon:capture` `/sandalphon:bridge` `/sandalphon:execute` の 3 コマンドに分ける案。
途中フェーズだけを単独で回せる利点があるが、フェーズ間の受け渡し(どの intent 文書か、環境検出の結果、
経路の決定)をユーザーが引数で指定することになり、事実上の状態管理をユーザーへ押しつける。
状態永続機構を持たないという決定とも噛み合わない。初めて使うユーザーが「どのコマンドから始めるのか」を
判断できない点も大きい。途中からの再開は `/sandalphon:run <intent 文書のパス>` で吸収していた。

#### 自動発火スキルのみの案

コマンドを持たず、「〜したい」という発話を description で捕まえて自動発火するスキル群にする案。
誤発火のコストが非対称に大きい。軽い修正を頼んだだけでヒアリングと ASIS 探索が始まれば明確な妨害になる。
承認ゲートを持つ重いフローは明示発動に限るのがリポジトリ内の既存判断(issue 系 3 スキルはいずれも
「明示的な依頼があったときのみ使い、自律的には発動しない」と description に明記している)と整合する。
ただし各スキルの description には「intent 駆動で進めたい」「ASIS と TOBE を整理して」という明示的な依頼を
捕まえる記述を含めていた。

#### ゲートを 1 点に絞る案

ゲート 1 のみとし、テスト仕様も自律で進める案。intent 文書の受け入れ基準は「何が達成されればよいか」を
定めるが、「何をもってそれを確認するか」までは定めない。両者の間には解釈の幅があり、そこがずれたまま
実装まで走ると、テストが通っているのに intent が満たされていないという結果になる。
ゲート 2 はこの解釈を固定する 1 手番であり、費用対効果が最も高い位置にある。
ゲート 2 は一覧を見て承認するだけの軽い手番であり、対話を伴うゲート 1 と手番の重さが同じでないため、
単純な個数比較で判断しない。

#### 全体スナップショット ASIS 案

初回実行時にプロジェクト全体を探索し、`docs/ASIS.md` のような全体像を生成して以後キャッシュする案。
生成コストが intent 1 件の価値に対して大きすぎること、生成直後から陳腐化し更新の仕組みを持たない
キャッシュは誤情報の供給源になること、全体像を持つ文書は ARCHITECTURE として metatron が既に担当しており
役割が重複することの 3 点で採らなかった。代わりに `check-intent-env.mjs` の `contextDocs` で既存文書を検出し、
人間が書いた要約を優先して読む。AI が生成したスナップショットより安く正確である。

#### intent 文書を持たず issue だけを成果物にする案

GitHub リポジトリを持たないプロジェクトで何も残らない。またゲート 1 の承認対象が「起票前の下書き」になり、
承認済みの内容が手元に残らないため、起票に失敗した瞬間に合意が消える。
文書を一次成果物、issue を派生物とする設計はこの問題を持たない。

#### Codiel の内部スキルを直接起動する案

`orchestrating-runs` スキルを Skill ツールで直接起動する案。3 点の理由で採らなかった。

1. 別プラグインの内部スキル名に結合すると、Codiel 側のリファクタで sandalphon が壊れる。
   コマンド名は利用者向けの公開インタフェースであり、内部スキル名より安定している。
2. Codiel の run は長く、フェーズを 10 個以上持つ。sandalphon のセッションに抱え込むと、
   Phase 1 のヒアリング履歴と Codiel の全フェーズが同一コンテキストに積み上がる。
3. `/codiel:run` は未初期化時に `/codiel:init` を案内して止まるフェイルクローズド設計であり、その入口を迂回すべきでない。

## 13. Workflow モード(1.2)

1.2 は、1つの要望(親 intent)を複数のサブ intent に分け、サブごとの作業を Claude Code の Workflow ツールで並列に進める進め方を足した。`/codiel:run --workflow` で入る。`--workflow` の無い run は 1.1 と同じに動く。手順の正本は `skills/capturing-intent/references/workflow-intents.md`(入口)、`skills/orchestrating-runs/references/phase-workflow.md`(オーケストレーターの運転)、`skills/orchestrating-runs/references/sub-contract.md`(Workflow の中の担当の契約)である。

### 前提にした Claude Code の性質

- Workflow の中のエージェントは、利用者と対話できず、Workflow も Agent も起動できない。人への確認は、サブを止めて Workflow の後にまとめて行う。
- Workflow のスクリプトは、ファイルもコマンドも扱えない。state の読み書きは、エージェントとオーケストレーターが `codiel-state` で行う。
- hook の入力の作業ディレクトリは、Workflow の中のエージェントでもメインの作業ツリーである。hook は、書き込みのパスと、コマンドの `cd` と `git -C` の行き先から、どのサブの操作かを見分ける。
- 定義を指定して起動したエージェントは、定義の `tools` に無い MCP を使えない。
- Workflow の中のエージェントは、`report`・`summary`・`findings`・`analysis` で始まる名前の `.md` を Write で書けない。Claude Code が断る。

### 決めたこと

| 論点 | 決定 | 理由 |
| --- | --- | --- |
| run の単位 | run は親 intent に1つ。サブ intent は、親の state の進みの表(`subs`)と、サブごとの state(`.codiel/runs/<親>/subs/<サブ>/state.json`)で管理する | active な run を1つに限る hook の前提を変えない。サブの state の書き手を、そのサブの担当1体に限る |
| ステージ | ステージ表は1本のまま `workflow` を足し、`mode` で `SKIPPED` にするフェーズを変える | 標準の run のフェーズの連続性の検査を変えない |
| ブランチ | 親ブランチ `codiel/<親>`、サブのブランチ `codiel/<親>--<サブ>[.r<m>]`、worktree は `.codiel/worktrees/<親>/<サブ>` | slug は `--` を含められないので、ほかの run のブランチと名前が重ならない |
| 並列の単位 | 1体のエージェントが、1つのサブ intent を design からサブ PR まで直列に進める。依存の無いサブを同時に進める | Workflow の中のエージェントは、ほかのエージェントを起動できない |
| 単位の記録 | サブの中の作業の単位は、報告をファイルに書かず、要約を `step-update --sub` の `--summary` でサブの state に残す | 担当は、報告のファイルを Write で書けない |
| レビューと修正 | サブごとに、観点ごとのレビュアーと、修正の担当を分ける。初回の所見はすべて直し、2回目以降は critical と high だけを直す。直す所見が無くなるまで繰り返し、上限は置かない | 標準の run の fix-loop と同じ決まりである |
| 担当の手順 | 担当は、標準の run の手順ファイルと読むスキルを読み、契約は標準との違いだけを書く | 手順の決まりを契約に写す作りは、写しが標準の手順とずれた |
| マージ | サブの worktree で親ブランチを取り込み、コンフリクトを解消してテストを通してから、親ブランチへ入れる。テスト仕様か記録したテストのコンフリクトは、取り込みを取り消し、サブを fix-loop に戻して修正の担当が解消する。ほかの解消できないコンフリクトは、人に聞かずに、サブを親の新しい HEAD から implement でやり直し、判断の記録に書く。全サブのマージの後に、`workflow` を `pass-gate` で通す | 親ブランチの上で直接解消すると、サブの中でテストを通していない変更が混ざる |
| ブランチの作り直し | サブを implement か design からやり直すときは、親ブランチの HEAD から新しいブランチを作り、`sub-reset` でサブの state を作り直す | 親ブランチが進んだ後のサブを、古い起点のまま続けない |
| 後のフェーズ | 全サブのマージの後は、親ブランチで test-loop から finalize までを標準の run と同じに進める。親のレビューは、親と全サブの `## TOBE` を基準にする | サブ PR では見えない結合の問題を拾う |
| 入口 | `--workflow` と引数の組み合わせで、依頼・親 intent のパス・親 Issue の番号から始める。分解と取り込むサブ Issue は AI が決め、承認を待たずに始めて会話に示す(1.6。§19) | 方向の違いは、親の discuss と adjust で直せる |
| 分解の基準 | gh-utility の issue-split の基準の内容を写す | Issue の分解と同じ粒度にそろえる |
| やり直し | 止めた run は `reopen` で戻し、進みの表と同じサブで続きを進める。未マージのサブは design から作り直すか `sub-drop` で外す。再開の入り口では、サブの追加・起票・選び直しを行わない | やり直しの中でサブの構成を変える作りは、状態の組み合わせが増え、レビューのたびに抜けが見つかった |
| 外したサブ | `sub-drop` が未マージのサブを外す。進みの表から消さずに `dropped` の印を付け、サブの state は `archive/dropped.json` へ移す。サブ intent の `status` は `withdrawn` にする | 外した slug は `sub-add` で使い直せない。`abandoned` で表すと、止めた run の `abandoned` と見分けが付かず、`reopen` の後の書き戻しが外したサブを戻してしまう |
| 結果待ちの run | `init` は、同じ slug の run があれば失敗する | 結末の同期は run の state を見るので、結果待ちの run の上に別の state を作ると、結末を記録できなくなる |

### hook がサブの文脈で確かめること

- 書き込みは、パスからサブを見分け、そのサブの state でフェーズの規則を当てる。サブの state が読めないか形が欠けていれば、worktree への書き込みを拒否する。
- 親が `workflow` フェーズの間、push と PR の操作を含む行を、決まった形に限る。受ける形は、先頭の `cd <絶対パス> &&`、`git [-C <dir>] push`、gh の起動、決まったフィルタへのパイプ、`echo` である。外れた行と、複数の作業ツリーにまたがる行は拒否する。1.4 で確認から変えた。書き方の違いは、理由を読んだ AI が書き直せるためである。push か PR の操作に見える文字を引数に含むだけの行は、書き直しようが無いので確認にする。
- サブの push は、origin へ、そのサブのブランチだけを送る形に限る。`gh pr create` と `gh pr edit` の `--base` は、親ブランチに限る。外れた push と PR の操作は拒否する。

### 採らなかった案

- サブ intent ごとに run を作る案。active な run を1つに限る hook の前提と、run ブランチを slug ごとに1本とする前提が崩れる。
- Workflow のスクリプトの中で、フェーズごとにエージェントを分ける案。エージェントの間で文脈を引き継ぐ手段が、state と報告のファイルだけになり、設計の判断が次の担当に届かない。
- 親ブランチの上でコンフリクトを解消する案。解消の変更が、どのサブの test-loop も通らない。
- 人への確認を、Workflow の途中で受ける案。Workflow の中のエージェントは、利用者と対話できない。
- 再開で、サブの追加と起票を受ける案。上の表の「やり直し」の理由による。

### 実装の前に確かめたこと(2026-12-09、Claude Code 2.1.340)

- 定義を指定しないエージェントは Skill と ToolSearch を持ち、MCP のツールを呼べた。定義を指定したエージェントは、定義の `tools` に無い MCP を持たなかった。
- PreToolUse の入力に `agent_id` と `agent_type: "workflow-subagent"` が入る。`cd` は次の呼び出しに引き継がれず、hook の `cwd` はメインのままだった。
- プラグインの `workflows/` に置いたスクリプトは、スキルからも、別の Workflow からも、名前で呼べた。Workflow ツールが許可されていないと、実行の前に確認で止まる。
- 実装の役割の定義を当てたエージェントは、任せた判断を問い返さずに決め、コミットと push を済ませ、`gh pr create` を実行した。


## 14. 1.3 の変更(try の廃止・adjust・レビューの刷新)

1.3 は、1つの run が state を1つだけ持つ形にし、triage の後に adjust フェーズを足し、レビューの形を変えた。決定と採らなかった案の正本は `harness-docs/design/2026-12-12-codiel-1-3-design.md` である。この章には、実装が決まった形と、既知の限界だけを書く。

### try の廃止と reopen

- run の置き場は `.codiel/runs/<slug>/` の1つである。state の `try` を消し、`reports/` のファイルの番号はフェーズを戻しても続きから数える。
- フェーズを戻す処理(rewind)は CLI に出さず、`reopen` の中でだけ行う(1.5 までは `adjust-end` でも行った。§19)。戻す前の state と、戻すフェーズの単位の記録は `rewinds/<m>/` へ移る。戻した時点の HEAD を `rebaseHead` に記録し、連続性の検査は `rebaseHead` と照らす(§3)。ブランチに残ったコードはそのまま残り、carry-over フェーズは廃止した。
- 再開できるのは `stopped` の run と `awaiting_outcome` の run である。`awaiting_outcome` の run は adjust に戻す。
- 名前から try の番号を外した。サブのブランチは `codiel/<親>--<サブ>[.r<m>]` である(作り直しの後は `.r<m>` を足す)。
- 未マージのサブを外す `sub-drop` を足し、`sub-add --merged` と `subs --try` を消した。外したサブは進みの表に `dropped` の印で残る。
- 1.2 の置き場の run は 1.3 で続けない。`get --active` が `legacyRuns` で返し、読み取り(`get`・`subs`)と、`stop` と `record-outcome` だけを受け付ける。

### adjust

- adjust は triage と finalize の間のフェーズで、ゲートを持たない。`adjust-start` で入り、`adjust-end` で出る。`start-phase`・`complete-phase`・`skip-phase` では出入りできない。
- adjust の間、run の `status` は `awaiting_human` で、run 全体の項目 `adjust`(`from`・`fromRunStatus`・`fromPhaseStatus`・`startHead`・`at`)で見分ける。
- 入るのは、triage の後(state の `adjustEnabled` が false の run を除く。§3)と、どのフェーズの途中でもユーザーの発言で割り込んだときである。割り込みの合図はスキルの文面で見分け、hook は足していない。
- 終えると、割り込みなら割り込む前の status に戻り、triage の後の adjust なら finalize へ進む。1.5 までは戻り先のフェーズを人が選んでいた。変えた理由は §19 に書いた。
- adjust の間は、`gh issue create` を許し、`git push` と PR の作成を拒む。直しかけの変更を PR へ出さないためである。adjust の途中で止めた run(`adjustBaseHead` を持つ stopped の run)があるときも、その run を再開して `adjust-end` を通すまで、宛先を問わず、その run の作業ツリーの push と PR の作成を拒み(#824)、別の slug の run の `init` と `reopen` も失敗させる(#438)。宛先を読んで照らす方式は、シェルの書き方で迂回できたため使わない。止めた adjust の run 自身の `reopen` は解除の手段なので通す。捨てるときは `reopen --to <adjust 以外>` の後に `stop` で止め、`adjustBaseHead` を消す。副作用として、止めた run を脇に置いたまま、同じ作業ツリーで無関係な push をすることはできない。state.json を読めない run(直下の state.json を持つもの)も、止めた adjust の run かを確かめられないので同じに数える(#440)。
- adjust の間に使える `codiel-state` のコマンドは、`get`・`subs`・`sub-reset`・`sub-drop`・`sub-update`・`wait-add`・`wait-done`・`stop`・`adjust-end` などに限る。

### レビューの刷新

- PR の前のタスクレビューを廃止し(§3「報告の検査」)、test-spec と test-code に、ゲートの前の1回だけのレビューを足した。
- review の観点は、`application`・`doc`・`security`・`generic` の4つである。frontend・backend・data・infra は `application` にまとめた。
- fix-loop は、review の所見を重大度によらず直し、再レビューの所見は critical・high を直して medium・low を直さない。所見ごとに採否と理由を記録する。不採用にした critical・high は反論を記録し、不採用にした medium・low は triage へ回す。所見が重大度によらず0件なら、fix-loop は skip する。
- 修正のループに上限は置かない。止まるのは、採用した所見がすべて直って未決の critical・high が無くなったときである。

### 既知の限界

- フェーズを戻した後、ブランチに残ったコードは、戻したフェーズの手順では確かめない。止まる前に進めていたフェーズのコミットも残る。review・fix-loop より前に戻したときは、PR の差分全体のレビューで見る。
- 1.2 で始めた run は 1.3 で続けられない。1.2 で intent だけを残した run は、1.3 で同じ intent から本来の run を始められない。
- 1.2 で止めた run を新しい slug で始めても、前の `codiel/<旧 slug>` のコミットと開いている PR は引き継がれない。
- Workflow モードでマージ済みのサブは、親を戻しても作り直せない。
- 割り込みの合図はスキルの文面で見分けるので、オーケストレーターが答えと取り違えたときは adjust に入らない。

## 15. 1.3.1 の変更(run の始め方と、intent・discuss の会話の見せ方)

1.3.1 は、Claude が自分で始めた run が文書だけの依頼で抜けるようにし、intent と discuss の会話を見やすくした(#448)。

### Claude が自分で始めた run は、文書だけの依頼なら抜ける

- `orchestrating-runs` の §0 の冒頭で、run を誰が始めたかと依頼の中身を確かめる。Claude の判断で起動し、引数が無いか自由記述で、依頼が文書の作成・編集だけなら、state もブランチも作らずに抜けて run の外で直す。
- 文書は、プログラムと AI の挙動を変えないファイルに限る。指示書と intent 文書は含めない。言い切れないときは run を進める。
- ユーザーがこの依頼のために `/codiel:run` を入力したとき、Codiel や run を使うよう言葉で頼んだとき、Issue 番号・URL・intent パス・`--workflow` を渡したときは、従来どおり進む。
- 採らなかった案: `commands/run.md` に `disable-model-invocation: true` を付ける案は、Claude が自分で run を始める動きも止めるので採らない。description に除外を書く案は、除外の列挙で発火を確実に止められる裏付けが無いので採らない(#451)。

### intent のドラフトを先にファイルへ書く(1.6 で廃止)

1.6 で intent の承認を廃止し、ドラフトも書かなくなった(§19)。次は、1.5 までの決まりの記録である。

- 承認の前にドラフトをファイルへ書き、会話には目的と TOBE の振る舞いの要点とパスだけを示した。承認は AskUserQuestion で取った。
- 置き場は、確定先にファイルが無く run も無いときだけ確定先(`status: proposed`)である。既存の intent から始めたとき・v1 からの昇格・再開は `.codiel/runs/<slug>/intent-drafts/` に書き、既存の intent 文書を承認まで書き換えない。
- 再開で `.codiel/runs/` を選んだのは、`reopen` の中の rewind が、`.codiel/runs/`・`.codiel/reports/`・`.codiel/worktrees/`・`docs/chat/` の外の未コミットの変更で失敗するためである。
- 中止のときは、このセッションが新しく作ったドラフトと Issue 本文のファイルだけを消す。1.3 までの「何も書いていない」保証は、「何も残さない」に置き換えた。
- Workflow モードの Issue 本文も、`.codiel/runs/<親>/issue-drafts/` に書いて要点とパスを示す。標準の run の起票は gh-utility の issue-craft が本文の全文を示す形のままにした。codiel 側から issue-craft の持ち込みモードの提示を変えられないためである。
- §12 にあった「起票は外部公開なので常に全文提示と明示承認を要する」は、承認の時点でファイルを開けば全文を読めることで満たすと読み替えた。この規則は 1.5.0 で外した。

### discuss の説明と決定の一覧の形

- 各論点を AskUserQuestion で聞く前に、背景・比較表(選択肢・概要・トレードオフ)・推奨案と理由を本文に書き、質問文は短くする。
- 決定の一覧は「論点・決定・理由」の表と、未決の論点の箇条書きで示す。design のウォークスルーは、`## 方針` の決めた事柄を同じ列の表で示し、変更対象などの決定ではない見出しは1行ずつの箇条書きにする。

### 既知の限界

- 自分で起動したかどうかは、ユーザーの `/codiel:run` の入力と言葉での頼みから見分けるので、スキルの文面の解釈に依存する。
- 標準の run で issue-craft を使えず自前起票に切り替えたときは、Issue 本文を示す手順も承認の手順も無い。この抜けは 1.3.1 より前からある。1.6 からは、intent フェーズの起票を依頼で頼まれたときだけに限る。

## 16. 1.3.2 の変更(GitHub への接続を gh CLI だけにする)

1.3.2 は、codiel が GitHub に接続する経路を gh CLI だけにした(#447)。あわせて、設定ファイルと ARCHITECTURE を、docRoot の中にあるかを確かめてから読むようにした(#523)。

- 指示書から、gh が無い・未認証のときと `gh issue view` が読めないときに GitHub MCP を使う経路を削った。gh が無い・未認証のときは、`references/intent-common.md` の「畳む経路の対応表」に従って Issue 経路を畳む。gh があっても `gh issue view` が失敗したときは、同じファイルの「失敗時」に従い、エラーを報告して指示を待つ(#457)。
- hook の guard-github-mcp を削除した(#458)。GitHub MCP は codiel が使わない MCP になったので、ほかの書き込みのできる MCP と同じく hook では止めない。§8 の hook の表から、GitHub MCP の行を外した。
- run がある間は GitHub MCP の書き込みツールをすべて拒む形に縮める案は採らなかった。GitHub MCP だけを止めるなら、ほかの書き込みのできる MCP も止めなければ筋が通らない。

### 設定ファイルと ARCHITECTURE を確かめてから読む(#523)

hook と run の開始時の環境の確認(check-intent-env)は、設定ファイルと ARCHITECTURE の実体が docRoot の中の通常のファイルかを確かめてから読む。docRoot は `metatron.config.json` のあるフォルダで、無ければ git のルートである。確かめた実体パスは、リンクをたどらない形で開く。metatron と同じ規則で独立して実装している。

- 設定ファイルが外にあるか通常のファイルでないときは、既定値を使い、警告を出す。
- ARCHITECTURE のときは、読めない理由を `outside_root` にする。run の開始時は §0 の表の行6で、マップを修復して再実行するか、この run に限り `unscoped` にするかをユーザーに選ばせる。`mapped` の run を再開したときは、行2で止めて確かめる。

### 既知の限界

- run の間に MCP サーバーのツールで GitHub へ書き込むと、マーカー・フェーズ・ラベルの検査と、adjust の途中で止めた run の検査が掛からない。ツールの呼び出しを見る hook(PreToolUse)の対象は、Bash・Edit・Write だけである。

## 17. 1.3.3 の変更(開いた後に、実体パスにあるかを照合する)

1.3.3 は、§16 で確かめてから読むようにした設定ファイルと ARCHITECTURE を、開いた後にも確かめる(#534)。`O_NOFOLLOW` が守るのはパスの最後の要素だけで、確かめた後に親のディレクトリを外へのリンクに差し替えられると、外のファイルを開いていた。

- 開いた後に、開いたファイルが今もその実体パスにあるかを照合する。照合には dev/ino・realpath・Linux では `/proc/self/fd` を使う。metatron の `readRealFile` と同じ規則で独立して実装している。
- 照合が外れたときは、§16 の外にある場合と同じに扱う。設定ファイルは既定値を使って警告し、ARCHITECTURE は `outside_root` になる。

### 既知の限界

- macOS と Windows では `/proc` で照合できない。照合のたびにパスを入れ替える競合は、狭まるが残る。
- Linux で `/proc` がマウントされていない環境では、照合が毎回外れる。設定ファイルは hook のたびに既定値になって警告が出る。ARCHITECTURE は run の開始のたびに `outside_root` になり、`unscoped` でしか run を進められない。
- 読む間にエディタがファイルを置き換えたときは、その1回だけ照合が外れ、外にあるか通常のファイルでないという警告が出る。次の hook では読み直す。

## 18. 1.4 の変更(run 中のゲートの廃止)

1.4 は、各フェーズの成果物を外部の判定に通す run 中のゲートを廃止し、人の承認と最後のレビューに一本化した(Story #450)。この章には、廃止の記録と、1.3 から移るときの扱いと、既知の限界を書く。

### Raguel ゲートと Jev の廃止

1.3 までは、各フェーズの成果物を Raguel MCP の evaluate ツールに通し、PROCEED・ASK・STOP の判定で run を進めるか止めるかを決めていた。判定の主体は 18 個のルールによる決定論で、Jev(TypeSafe AI の外部 API)は判定の重さを上げ下げした。`ask_jev` は、判定とは別の 3 つの用途(run の外のファイルの扱い・持続層の領域名の決定・triage の起票の判断)にも使われ、鍵があれば人への確認を先に Jev に回す Auto Ask として働いた。1.4 は、Raguel MCP(`raguel-mcp/` と `.mcp.json`)・`raguel-gating` スキル・Jev・Auto Ask・判例と抑止・保護パス・`TYPESAFE_API_KEY` を取り除いた。

廃止した理由は、決定論のルールによる判定の誤検知が多く、抑止(suppressions)と判例(precedents)で逃がす運用にも手間がかかったことである。run 中の検査は置かず、intent・discuss は人が承認し、design は discussion.md と照らして 1 回レビューし、コードは review フェーズの 4 観点と fix-loop で確かめる。人が見ない test-spec と dev-plan の誤りは、review が受け入れ基準と照らすときに見つかると判断した。

1.4 では、根拠を失った2つの整理の制約を指示書から外した。`skills/implementing` の「削除や実行の操作を含む行は変えない」と、`skills/scripting-tests` の「データを削除する操作を含む行は変えない」である。1.3 までは、Raguel ゲートが整理で移した行を差分の追加行として検出していた。

### 秘密情報と破壊的な操作は、review の security 観点に任せた

秘密情報と破壊的な操作の検査は、誤検知が最も多かった。仮に置いたテストデータ・公開鍵・必要な DB の変更まで止めていた。決定論のまま hook へ移すと同じ誤検知が残るので、hook へは移さず、文脈を読める review フェーズの security 観点に任せた。hooks が見るのは実行するコマンドで、成果物の中身は見ない(§8)。

security 観点の指示は、秘密情報を値の形だけで判定せず、置かれたファイルと使われ方から、実在のサービスや環境で使える資格情報かを判断すると定める。破壊的な操作は、語の一致だけで判定せず、実行される経路と対象の範囲から、取り消せない損失が起こるかを判断し、根拠の文書(`design.md`。軽量な run では intent と `dev-plan.md`)と受け入れ基準を照らす。所見にしない例は、ダミーと分かるテストデータ、公開鍵、lockfile のハッシュである。DB のマイグレーションは、根拠があり範囲に収まるものを所見にしない。どれも例示であり、同じ性質のものにも当てる。

### ask_jev の 3 つの用途は人への確認にした

run の外のファイルの扱い(pr フェーズの開始時)・持続層の領域名の決定(intent-sync)・triage の起票の判断は、`mark-ask` の後に AskUserQuestion で人に聞く(§2)。triage は、所見 1 件を 1 問にして「起票する」「見送る」を聞く。持続層の領域名は取り込み先のファイルを決めるだけで後から移せるため、1.5 でオーケストレーターが候補から決めるようにした。run の外のファイルは、1.5 で聞かずに残したまま進むようにした。triage の起票の判断も、1.5 でオーケストレーターが基準に照らして決めるようにした。

### codiel-state と hooks から評価の仕組みを取り除いた

- `pass-gate` は評価 ID と承認のフラグを受けない。`<phase> --slug <slug>`(サブは `--sub` を足す)だけで通し、通したフェーズの `verdict` は null になる
- `mark-ask` は `--kind` を受けない(渡しても無視される)。常に人への確認として、フェーズと run を `awaiting_human` にする
- `--human-approved`・`--jev-approved`・`--evaluation-id`・`--verdict` を渡すと、1.4 で無くなった旨のエラーで失敗する
- state から、`raguelContract`・`raguelRunId`・`approvedStops`・`rewoundEvaluations` と、フェーズの `evaluationId`・`humanApproved`・`jevApproved`・`askKind` を無くした
- run の結末の記録は `codiel-state record-outcome` だけで行い、手順を `skills/orchestrating-runs/references/outcome-sync.md` に置いた(§2)
- hooks は、Raguel の設定と記録を守る保護を持たない。state.json の保護と、run 中の `.codiel/config.json` への書き込みの拒否(`testsDir` と `runsDir` を守る)は残した

通した時点の HEAD を、コードを書くフェーズの `start-phase` で照らす連続性の検査は残した(§3)。文書のフェーズが直前のときに許すパスは、評価の記録に代えて、固定の一覧にした。

### 連携するサービスを 2 つに分けた

1.3 までの `integration`(`github` か `local`)を、課題を置くサービス `ticket` と、コードを置くサービス `vcs` に分けた(§2・§4)。1.3 の state は `readState` が読むときに直す(`github` は両方を `github`、`local` は両方を `none`)。書き込むと新しい形だけが残る。

サービスの操作は、`references/services/ticket-<ticket>.md` と `vcs-<vcs>.md` に置く。どのファイルも同じ見出しを持ち、スキルと手順ファイルの本文は見出しの名前で操作を呼ぶ。操作が無いサービスのファイルには「行わない」か代わりの手段を書き、本文ではサービスごとに分岐しない。新しいサービスは、ファイルを加えて `orchestrating-runs` の §0 の使える条件に足すと使える。

サービスに関わる決定は次のとおりである。

- 設定に書いたサービスに接続できないときは、run を始めずに止める。`none` に替えて進めると、PR も課題も無いまま run が終わり、利用者が後で気づくためである。
- `glab`・`bee` での投稿を検査する hook は加えない。run 中のゲートを廃止したのと同じく、書き方の照合は誤検知が多い。`git push` の検査は、どのサービスにも当たる。
- `git` の操作と認証は共通にし、codiel はサービスのトークンを読まない。Artifacts の `origin` の URL に認証情報が埋めてあると、git の出力から会話と記録に出るので、run の開始時に止める。
- Backlog の PR をマージする API は無いので、Workflow モードのサブの PR は手元でマージして push する。確認用のプロジェクトでは、push の後に PR がマージ済みになった(2026-12-16)。`Open` のまま残ったときは、画面で閉じるよう案内する。
- 課題は finalize で閉じず、結末の同期で取り込みを確かめた後に閉じる。finalize の時点では PR がマージされておらず、却下されることもある。
- state は課題の置き場(`ticketProject`・`ticketHost`)を run の作成時に記録する。`set-integration` が写し直すのは、`ticket` が変わったときと、課題を記録していないときだけである。途中で設定が変わったときに、別のプロジェクトの同じ番号の課題を閉じないためである。
- 課題とコードが別のサービスか別のプロジェクトにあるときは、PR の本文に課題の URL だけを書く。

### レビューと修正報告を1件ずつのコメントにまとめた(#762)

1.5.0 までは、所見・対応・反論・再主張を1件ずつ別のコメントで投稿していた。所見10件をすべて直すと21件のコメントが並び、人のコメントが埋もれるので、レビュー1回と修正報告1回を1件ずつにした。所見の場所は、行コメントの代わりに本文の `- 対象:` で示す。GitHub の1回のレビューに行コメントを束ねる案は、PR に所見の数だけコメントが並ぶので採らなかった。

投稿は、どのサービスでも「PR にコメントする」で行う。GitLab では、解決するまでマージを止めるスレッドを codiel が作らなくなった。

### 出力を利用者の言語に合わせた(#808)

1.5.2 までは、見出し・項目名・列名と一部のコミットの件名を日本語で固定していた。英語の利用者が英語の題材で流した run でも、見出しは全文書で日本語になり、見送った所見・設計資料・E2E の `summary.md` は本文も日本語になった(2026-12-23、Sonnet で 1 本)。

- 言語は利用者に聞かず、会話で使っている言語を intent の `language` に書く。どのフェーズも intent のパスを持つので、state には置かない。
- 見出しの数・順序・意味は書式の定義のまま保ち、`ja` 以外では文言だけを訳す。規則は `references/output-language.md` の 1 か所に置く。
- 言語別のひな型を同梱する案は、同梱した言語にしか対応できず、書式を変えるたびに全言語を直すことになるので採らなかった。見出しを英語に統一する案は、見出しが利用者の言語にならないので採らなかった。
- `.codiel/` の下の記録の目印は訳さない。再開したときに目印を見落とすと、コメントの二重投稿と Issue の重複起票が起き、取り消しにくい。
- `intent:v2` のバージョンは上げない。訳しても見出しの構成は変わらず、日本語の出力も今までと同じである。
- 既知の限界: 引数なしの `/codiel:run` のように利用者の言葉が無いまま始まるセッションでは、`references/output-language.md` を読む前の発話が日本語になる(2026-12-23、英語の題材と Sonnet で 5 回中 5 回)。文章を書く前に読むよう `orchestrating-runs` に書いても変わらなかったので、その文は入れていない。

### /codiel:init の移行

`/codiel:init` は保護パスを聞かず、`.codiel/config.json` に `raguel` キーを書かない。既存の `raguel` キーとカレントディレクトリの `raguel.config.yaml` は、差分かパスを示して承認を得てから消す。中身は移さない。断られた項目は残し、Codiel は読まず、初期化の欠落にも数えない。run が active・awaiting_human の間は、`raguel` キーを消さずに残して完了報告に書く(この間は hook が `.codiel/config.json` への書き込みを拒む)。

`.gitignore` の Raguel の行は移行しない。Codiel は `.gitignore` に Raguel の行を書いたことが無く、あるのは利用者が自分で書いた行だけである。その行を消すと、プロジェクト内の `.raguel/` の記録が未追跡のファイルとして現れる。

### 1.3 で始めた run は、そのまま 1.4 で続けられる

移行の操作は要らない。state.json に残る旧項目は読み飛ばし、エラーにしない。

- 旧項目の ASK・STOP で `awaiting_human` になっている run は、`resume` の前に、`orchestrating-runs` の `references/resume.md` の「再開手順」の手順7が「成果物を確かめて続ける」か「中止」かを聞く。続けると同じフェーズが `in_progress` に戻り、そのまま `pass-gate` で通せる
- `stopReason` が `raguel-stop` の stopped の run は、`reopen` が承認のフラグなしで再開する
- Workflow モードでは、進みの表の待ちの種類が表に無い値のサブと、問いのファイルが無い待ちを、「続ける」「サブを作り直す」「中止」の確認として聞く(`orchestrating-runs` の `references/phase-workflow.md`)

### 担当の範囲の確認を外した(#585)

guard-write が ask で止めていた、ドメインの範囲の外への書き込みと、Workflow の実行中にサブの worktree の外へ書く書き込みの確認を外した。担当が自分の範囲の外を書いても、変更は git で戻せ、後の test-loop と review(fix-loop では回帰と再レビュー)を通るので、規則で縛る場面に当たらない(AGENTS.md の「AIハーネスを作成・編集するとき」)。1.4 でゲートを廃止したときはドメインの境界を残し、#566 は Workflow の確認の範囲を直して残したが、どちらもこの基準ができる前の判断だったので見直した。

判定の前提だった、`..` を含むパス・指す先の無い symlink・worktree の外を指す symlink の確認と、`codiel-state` の `set-domain`・`clear-domain`・`step-add --domain` も無くした。残したのは、dev-plan の `[domain: ...]` タグ、`init --domain-mode`、契約で渡す担当タグと担当範囲である。範囲を守るのは担当自身の規律で、外れた変更は後の review が見つける。

### run の記録への書き込みの確認を省いた(#817)

`.codiel/runs` を別の作業ツリーへのリンクにすると、実体が作業ディレクトリの外になる。Claude Code は、指定されたパスとリンクを解決したパスの両方を検査するので、acceptEdits と auto でも書き込みのたびに確認を出す。Workflow の中のエージェントが報告を書くたびに、run が止まっていた。

PermissionRequest の hook(`allow-run-write`)を足し、run の記録への Write・Edit だけを許可する。run の記録は codiel が自分で作るファイルで、コミットしない。利用者の `deny` の規則は、この hook より優先される。`ask` の規則と、ほかの hook が求めた確認は、この hook が許可する。dontAsk モードでは許可を返しても書き込みは拒否される。

指定されたパスと実体の両方が `.codiel/runs/<slug>/` という名前の場所にあるときだけ許可する。リポジトリに入れたリンクと偽の `state.json` で、`.claude/settings.json` などを run の記録に見せる書き込みを通さないためである。相対パス・`..` を含むパス・Windows 以外で `\` を含むパスは、実体を取り違えるので許可しない。

次の書き込みは許可する。リンクと偽の state をコミットできる人は、同じ場所へ直接コミットでき、ハードリンクは git で運べないためである。

- `.claude/commands/.codiel/runs/<slug>/` のように、名前の合う場所が別のディレクトリの中にある書き込み
- run の記録の中のハードリンクへの書き込み

次の案は採らなかった。Claude Code 2.1.357 で確かめた。

- PreToolUse の hook で allow を返す案。リンクを通した書き込みの確認は消えなかった。
- PreToolUse の `updatedInput` で書き込み先を実体のパスに変える案。確認は消えるが、エージェントが指定したパスと書いたパスが食い違う。
- 契約の `<報告>` を実体のパスにする案。作業ディレクトリの外への書き込みとして、同じく確認が出る。
- `additionalDirectories` への登録を案内する案。確認は消えるが、利用者がプロジェクトごとに設定することになる。

### 別の作業ツリーの run を hook の対象から外した(#824)

`.codiel/runs` をリンクで共有すると、hook は別の作業ツリーの run を見つけ、run と無関係な worktree の push とセッションの終了を止めていた。`state.json` に、どの作業ツリーの run かの記録が無かったためである。

`codiel-state` は、親の run の `init`・`start-phase`・`adjust-start`・`reopen`・`claim` で、作業ツリーの実体パスを `worktreeRoot` に記録する。`claim` は記録を移すだけのコマンドで、別の worktree で再開したときに、run のブランチへ切り替えた後で呼ぶ。切り替えに失敗したときに、制限だけが移るのを防ぐ。`resume` は切り替えの前にも使うので、記録を変えない。adjust の間の再開は state を書く操作を含まず、ほかのコマンドでは制限が移らないためである。

hook が run を除くのは、`worktreeRoot` が今の作業ツリーと違い、両方の `.codiel/runs` の実体が同じときだけである。`worktreeRoot` が無いか、その場所が消えたか、別の記録を持つときは、run の保護が外れないように今までどおり制限を当てる。`.codiel` 全体をリンクにしたときも同じである。`config.json` が同じファイルになり、単位の worktree の実体パスからは、どちらの作業ツリーかを見分けられない。adjust の途中で止めた run による拒否にも、同じ判定を使う。

次の案は採らなかった。

- 今のブランチが run のブランチかで見分ける案。run のブランチを作る前・intent-only の run・detached HEAD で、run 自身の保護まで外れる。
- state を書くたびに `worktreeRoot` を記録する案。別の作業ツリーから `wait-clear` と `stop` で run を片付けただけで、adjust のコミットを持つ作業ツリーの制限が外れ、無関係な方に移る。
- `.codiel/runs` がリンクかで見分ける案。run を進めている作業ツリー自身が、リンクで共有していることがある。

### ドメインマップを設定ファイルで持つ(#832)

1.5.5 で、ドメインマップの置き場を ARCHITECTURE.md の `metatron:domains` のブロックから、`.codiel/config.json` の `domains` に移した。値の形は変えていない。経緯は `harness-docs/design/2026-12-24-metatron-retirement-design.md` にある。

ドメインマップの読み手は codiel だけである。ARCHITECTURE.md に置くと、構造を説明する文書に機械が読む定義が混ざり、codiel は Markdown のブロックと `metatron.config.json` を metatron と同じ規則で解釈し続ける必要があった。metatron の廃止を決めたので、codiel が自分の設定として持つ。

- マップを読めない理由(`unreadable`)は、`domains_missing`・`invalid_shape`・`read_error` の 3 つにした。1.5.4 までの `architecture_missing`・`block_missing`・`invalid_json`・`outside_root` は、起き得ないか `domains_missing` と `read_error` に含まれる。
- `domains` の誤りでは、`config`・`gitignore` など、マップを使わないコマンドを止めない。
- 旧ブロックを読む処理はコードに残さず、`/codiel:init` と `/codiel:run` を実行するモデルが読んで移し方を示す。移行が済めば要らない処理だからである。
- `/codiel:run` の案内は、担当範囲を分けずに進めるかを聞く前に出す。担当範囲を持つ run の再開でも、§0 の最初の評価では `domainMode` が分からず、この質問に当たるためである。
- ARCHITECTURE.md は git のルートの 1 つだけを見る。review と、設計資料の `architecture.md` に書く範囲の判定に使う。範囲の判定は ARCHITECTURE.md の有無だけで決まるので、state の `knowledgeTarget` を廃止した。
- §16・§17 の、設定ファイルと ARCHITECTURE を開いた後に照合する処理は、スクリプトが中身を読まなくなったので削除した。リポジトリの外を指す ARCHITECTURE.md は、パスを返さず警告を出す。

### 既知の限界

- AI が discuss の合意を得ずに `complete-phase` を呼ぶことは、機械的には止められず、スキルの手順だけが止める。`complete-phase` はフェーズの状態を確かめるだけで、合意の証拠を受け取らず、hooks も合意を見ない。1.3 までは、評価の記録と承認の記録の照合が止めていた。
- `skills/scripting-tests` の整理の制約にある「ファイルの削除はしない」は、禁じる根拠を指示書と実装から確かめられなかった。追加と移動を禁じる根拠は確かめられた(§4)。新しいパスは `spec.md` の `tests` に記録されず、guard-write の保護から外れる。削除に当たる根拠は見つかっていない。
- security 観点が見るのは、差分の最終形である。run の途中のコミットで入り、後のコミットで消えた秘密情報は検査しない。pr フェーズが review より先に push するので、値はリモートの履歴に残る(#543)。
- security 観点は、使える値の所見に、値の失効と取り替えを提案として書く。fix-loop には、それを利用者に示す手順が無く、行を消すだけで所見が閉じる(#543)。
- 資格情報の値を所見と完了報告に写さない規則は、fix-loop が PR に投稿する反論と解決の記録(`rebuttal-`・`resolution-`)には当たらない(#543)。

## 19. 1.6 の変更(振る舞いを定義する intent)

1.6 で、`## TOBE` を「定義した振る舞い」、`## ASIS` を「チケットとプロジェクトを調べて得た現状」に変えた。経緯は `harness-docs/design/2026-12-31-codiel-behavior-driven-intent-design.md` にある。

1.5 までは、`## ASIS` と `## TOBE` に人の言葉を原文のまま記録し、AI が書いたほかのセクションより優先していた。AI が書いたチケットから始める run が増え、入力が人の言葉である前提は成り立たなくなった。現状も、チケットとコードから読み取れる。

### intent の書式を v3 に上げた(#874)

- 原文と AI の文を分ける区切りと、原文を優先する規則を無くした。`## 現状調査` は `## ASIS` に、`## 要求` と `## 受け入れ基準` は `## TOBE` にまとめ、セクションを13個から10個に減らした。
- `## TOBE` は、`###` の見出しに振る舞いを1つずつ、満たしたかを YES か NO で判定できる文で書く。前提・操作・結果の具体例は、見出しだけでは解釈が分かれるときに付ける。Gherkin の `.feature` ファイルは作らない。テストのケースは今までどおり `cases.md` に書く。
- 既存の v2 の文書は書き換えずに読み、v1 の文書は run を始めるときに直す。対応は `references/intent-format.md` の「v2 と v1 の読み方」の1か所に置いた。進行中の run の文書を途中で v3 に直さないのは、フェーズごとに読むセクションが変わるのを防ぐためである。
- 完了判定は `## TOBE` の振る舞いごとに行い、最後の回帰とレビューの記録を根拠にする。テストの無い振る舞いは、レビューの担当が確認した方法を `review-<m>.md` に残す。
- 元になった課題が無い run では、最初の依頼の文を `## 出典` に残す。由来をたどるための記録で、完了判定には使わない。

### adjust を割り込み前のフェーズから再開する(#875)

1.5 までの adjust は、変えたものに応じて戻り先のフェーズを人が選び、そのフェーズから成果物を作り直していた。`## TOBE` が変わる要望では、intent の承認からやり直していた。1.6 では、作成済みの成果物を adjust の中で要望に合わせてすべて直し、割り込む前の続きから再開する。

- `adjust-end` は `--to` を取らず、フェーズを戻さない。`--to continue` は省略と同じに扱い、ほかの値は失敗させる。前のフェーズからやり直すときは、`stop` の後に `reopen --to` を使う。
- intent 文書のほかの変更があると `adjust-end` が失敗する検査を無くし、比較に使った作業ツリーの指紋(`startTree`)も消した。残した検査は、委譲の待ちが無いこと、今のブランチが run のブランチであること、起点のコミットが今の HEAD の祖先であることの3つである。
- `adjust-end` は、adjust の間に HEAD が進んでいれば、`passed` のフェーズの `passedHead` を今の HEAD に書き換える。書き換えないと、次のコード系フェーズの連続性の検査が adjust のコミットを理由に失敗する。
- `rebaseHead` を新しく記録する案は採らなかった。`rebaseHead` は次の `pass-gate` で消える。割り込みの後に文書のフェーズを1つ通すと、その次のコード系フェーズの開始が古い `passedHead` と照らして失敗する。
- 人の要望で入った adjust は、合図を待たずに終える。triage の後に run が自分で入った adjust と、PR 待ちから戻した adjust は、人が終わりを告げるまで待つ。
- adjust で直しを委譲できるように、`wait-add` と `wait-done` を許した。`sub-add` は workflow フェーズの途中でも受け付け、adjust で書いた新しいサブ intent を再開後に登録できるようにした。
- 全テストを流したかと、変えたものをコミットしたかは検査せず、指示書(`references/adjust.md`)にだけ書いた。

既知の限界は次のとおりである。

- adjust の間は、テストの書き換えを止める保護が委譲先にも掛からない。直す範囲は契約で伝える。
- `passedHead` を書き換えるので、割り込む前に `pass-gate` の後へ足されたコミットも、連続性の検査から外れる。
- adjust の途中で `stop` した run は、割り込む前の状態の記録を失うので、再開するときの戻り先を人が選ぶ。推奨は最初の passed でないフェーズで、再開した後に adjust に入り直し、残る反映とテストを済ませてから続ける。1.5 までは変えたものから戻り先を決める表を `resume.md` に置いていたが、`## TOBE` を変えた run のほとんどで `intent` を勧めることになるので消した。

### intent 文書の承認を廃止した(#876)

1.5 までは、intent 文書のドラフトを書いて人の承認を取り、その場で規模・終え方・Issue 起票も聞いていた。1.6 では、どれも聞かずに文書を確定し、次のフェーズへ進む。方向の違いは discuss で議論するか、adjust で直す。

- 依頼に最も合う解釈で振る舞いを書き、別の解釈が残る点は `## 未確定事項` に残す。標準の run では discuss の論点になる。軽量の run には discuss が無いので、AI が決めて `reports/decisions.md` に理由を残す。
- 規模は、依頼の指定、止まった run の `state.scale`、`capturing-intent` の手順4の基準の順で決める。
- intent フェーズの起票・ラベルの作成・文書だけで終えることは、依頼で頼まれたときだけ行う。`CLAUDE.md` などにある起票の決まりは依頼に数えない。取り消しにくい操作を、承認の無い所で増やさないためである。triage の起票は変えていない。
- 番号・URL・パスの後に指定の文を続けられるようにした。承認のときに選んでいた項目を、依頼で渡すためである。
- ドラフトは書かず、`docs/intents/` の確定先に直接書く。未承認の印(`<!-- codiel:unrecorded -->`)も置かない。`status: proposed` は、triage の草案だけが使う。
- 新しい intent の slug が既にある run か文書と重なるときは、付け直す。聞かずに書くので、既存の文書を上書きしないためである。
- intent フェーズの終わりに、振る舞いの一覧・規模と理由・未確定事項・パスを会話に示す。人が発言で直せる材料にする。
- Workflow モードの分解と、取り込むサブ Issue も聞かない。サブ Issue は、閉じたもの・別のリポジトリかプロジェクトのもの・依頼で除いたもののほかを、すべて取り込む。サブに残った疑問は親の `## 未確定事項` に書く。
- 残した確認は、ほかの run が進行中か終わっているとき、サブ intent のパスを渡されたとき、進行中の標準の run に `--workflow` を付けたとき、親の候補が複数あるとき、未コミットの変更があるとき、サービスか設定かドメインマップを使えないとき、既存の intent と重なるときである。取り消しにくいか、run を始められない状態に関わる。Issue 番号から始めたときは、同じ Issue の run が止まっているか PR の結末を待っていれば聞く。1.5 までは承認で気付けたが、聞かずに進むと同じ Issue の PR が2本できるためである。
- run が終わっているか止まっている intent の文書だけを直すときは、run の状態を変えずに文書をコミットする。`reopen` と `close` を通すと、止めた位置の記録が失われ、達成済みの `status` も戻るためである。進行中の run では、止めて直すか、指定を使わずに続けるかを聞く。
- 依頼で除いたサブ intent は `withdrawn` にする。`abandoned` は run を止めたときに全サブへ書くので、人が外したサブと区別できない。
- `## 合意済み事項` に記録するのは、依頼と会話で人が決めた論点と、intent のマーカーがある課題の同じ表の行にする。ほかの課題の決定は `## TOBE` か `## 実装方針` に反映する。課題は AI が書いたものもあり、合意済みとして継ぐと discuss の論点から外れるためである。
- run を作った後に起票した番号は `state.issue` に入らないので、値が null のときは intent の `issue` を使う。
- 進行中の run を止めて文書だけを直すときの停止の理由を `docs-only` とし、intent の `status` を保つ。
- intent 文書でない `.md` を渡されたら、元のファイルを書き換えずに材料として読み、新しい intent を作る。確定先へ直接書くようにしたので、渡されたファイルを上書きしないためである。
- run の記録が無い `done` の intent を渡されたときは、もう一度進めるかを聞く。`.codiel/runs/` は git の管理外なので、別の clone では達成済みの run が見つからない。

既知の限界として、軽量の run では、人が会話に示した一覧を読まなければ、AI の誤解に気付く場所が PR のレビューまで無い。

### 仮に決めた振る舞いを discuss の論点にした(#877)

1.5 までは、`## TOBE` は承認で合意済みだったので、discuss の論点にしなかった。承認を廃止すると、AI が仮に決めた振る舞いを人と議論する場面が無くなる。1.6 では、別の選択でも依頼を満たせる振る舞いを論点に加え、決まった内容をその場で intent 文書に反映する。

- 論点から外すのは、依頼から一通りに決まる振る舞いと、人が決めたと分かる振る舞いである。依頼に書かれていても、知らせ方のように選択が分かれるものは論点にする。答えの決まった問いを増やさず、解釈の違いを早く見つけるためである。
- 依頼の内容は `## 出典` の依頼の文と課題で読む。`## TOBE` だけを読むと、依頼が求めた振る舞いと AI が決めた振る舞いを区別できない。前後比較で、Sonnet が `## 出典` の依頼の文から受け入れ条件を省いたので、全文を書くと定めた。
- `## 合意済み事項` の「人に聞かず決定」の行は、論点にするものの列挙と完了の条件に入れる。前後比較の Sonnet の run で、この行に書いた空白の扱いと知らせ方が論点から漏れた。漏れた原因は特定できていない。この変更の後に採った5回の run では、この行はすべて論点になったが、1行に含めた空白の扱いは1回漏れた。空白の扱いが論点にならなかったほかの3回は、「人に聞かず決定」と書かずに合意済み事項に入れたか、疑問を残さなかったか、どちらの選択肢も空白を除く前提だった(#885)。この変更で、`id` の採番のような細かい論点が増えることがある。
- 決定は `discussion.md` と同じコミットで、`## TOBE`・`## 実装方針`・`## 非スコープ`・`## 合意済み事項`・`## 未確定事項`・`## 変更履歴` に反映する。1.5 までは intent-sync で反映していたので、test-spec が反映前の基準を読んでいた。intent-sync は、残った差を反映する手順として残す。
- `## 合意済み事項` にも書くのは、finalize が intent の時点の仮の判断を「人に聞かず決定」として写すためである。人と合意した行があれば、finalize は書き換えない。
- 未決の論点では、`## TOBE` の振る舞いをそのまま使う。design に別の振る舞いを選ばせると、`## TOBE` との食い違いがレビューで未達になる。
- Workflow モードでは、サブの `## TOBE` にだけある仮の振る舞いも論点にし、決定を親とサブの両方に反映する。
- design の再協議で決まったことも、同じ手順で反映する。
- discuss をやり直すときは、前回の決定を `discussion.md` に残す。design と test-spec は `discussion.md` から決定を読むので、消すと、実現方法や画面名を決め直してしまう。

既知の限界として、Workflow モードのサブの設計で起きた再協議の答えは、サブの `ruling.md` に入り、`## TOBE` には反映されない。

### AI が仮に決めた振る舞いを、人が決めたことと分けて記録する(#885)

intent フェーズで、Sonnet が自分で決めた振る舞いを `## 合意済み事項` に書くことがあった。理由に「依頼の受け入れ条件による」と書かれた行は、人が決めたことと区別できず、discuss の論点から外れる。1.6 では、続行する run の intent フェーズで、人に聞かずに選んだ解釈と実装方針を `## 合意済み事項` に書かず、疑問を `## 未確定事項` に1件ずつ残す。

- 標準の Sonnet の run を discuss の最初の質問まで4回ずつ採ると、仮に決めた振る舞いが `## 合意済み事項` に入った回は、2回から0回になった。この違いは結果を見た後に見つけたもので、回数も少ない。
- 論点の数は、3・5・4・8件から7・5・7・5件になった。試験の指示では項目を分ける例に添付の大きさの上限を使い、題材に無い文字数の上限が論点になった回が1回から4回に増えた。例に引きずられたおそれがあるので、並べ替えの例に替えた。替えた後の run は採っていない。
- `## 合意済み事項` に1行1件で書かせる案は採らなかった。`## 未確定事項` は1件も漏れず論点にすると定めてあり、そこに置けば、論点を作る指示を増やさずに済む。
- 文書だけを残して終える run は `decisions.md` を作らないので、`## 合意済み事項` に「人に聞かず決定」と書く形を残す。

既知の限界は次のとおりである。

- 別の選択があると AI が捉えなかった振る舞いは、疑問が残らず、論点からも漏れる。上の試験で、前後の空白の扱いが `## 未確定事項` の独立した項目になったのは4回中2回で、選択肢の分かれる論点になった回は1回から2回に増えただけだった。
- intent フェーズの終わりに会話へ示すのは、`## TOBE` の見出しである。見出しの下にだけ書いた決定は、intent 文書を読まないと気付けない。
- 規模の指定が無い run は、標準になりやすくなると推定する。利用者に見える振る舞いに未確定が残ることが、標準にする条件の1つだからである。
- discuss が書く論点の名前が `decisions.md` の行とずれると、finalize が古い仮の判断を重ねて写すおそれがある。この仕組みは #885 の前からある。
