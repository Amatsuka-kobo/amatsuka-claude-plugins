# codiel の指示層を簡素化する 設計書

対象の Issue は #13(Story)と、その子の #16・#17・#18 である。変えてはいけない契約の一覧は付録 `2026-12-08-codiel-instruction-simplification-contracts.md` にあり、この設計書で「付録 A3」のように書いた ID は付録の行を指す。

## 1. 確定済みの決定

2026-12-08 にユーザーと合意した決定と、前の設計書から引き継ぐ決定である。実装の判断で覆さない。

| ID | 決定 |
| --- | --- |
| S1 | 範囲は codiel の指示層の全体(`plugins/codiel/` の `skills/**`・`references/**`・`commands/**`、74ファイル、約418KB)とする。残りを後から起票する計画はやめ、2つのグループ(§5)で全体を覆う |
| S2 | 書き換えは、Orca の orchestration で起動した Antigravity の Gemini 4 Carbon(`--agent antigravity --model gemini-4-carbon`)が行う。渡すのは、この設計書・付録・native-japanese と prompt-smith の規律である。セクションごとの書き換えの指定は渡さない |
| S3 | Gemini は書き換えの前に、この設計書の方針をレビューして改善点を出す。観点には、指示層を簡素化して裁量を広げたときに成果物の質が上がるかを含める。採否はオーケストレーター(Claude)が決め、採った点をこの設計書に反映してから書き換えに入る |
| S4 | 設計書はセクションごとの分類の一覧を作らず、契約の一覧・削る基準と残す基準・グループ分け・受け入れ基準・依頼の仕方に絞る(#16 の本文の一部を置き換える) |
| S5 | 前後比較は codiel-ab で、規模は標準、各条件1回とする。ぶれの基準(Sonnet・Opus の前後4本)、G1 と G2 の前後(各 Sonnet・Opus の4本)、G1 で誤りを仕込んだ題材の前後(Sonnet の2本)の計14本である。回数は増やさない。採り直しの条件は §7 の「完走」の行で決める |
| S6 | 各条件1回では差がぶれに埋もれるので、合否は §7 の5つの項目(受け入れ基準・仕込んだ誤り・完走・契約・拒否された操作)で決める。1本同士の差が出たときは、run の記録を読んで改修との対応を判定し、差があるだけでは不合格にしない。質の判定とトークンは参考値にする |
| S7 | Story #13 の完了条件から「Fable のオーケストレーターと GPT 系の作業者での完走」を外す。文面もこれらのモデルに合わせて変えない |
| S8 | codiel のバージョンは 1.1.8 のまま据え置く。dev が main より先にあり、まだ main に出ていない上げ幅があるためである。#17・#18 の期待する結果の「パッチバージョンを上げる」も、これに合わせて据え置きに直す |

前の設計書から引き継ぐ決定は次のとおりである。Gemini はこれらにも従う。

- HARD-GATE と Red Flags のセクションは置かない。本文の手順に無い条項だけを、その操作をする手順の中へ条件付きの1文として移す(`2026-10-02-codiel-run-cost-design.md` の K2)。前回の対象外だった `initializing-harness` にも当てる。
- 委譲先のスキルと、`orchestrating-runs` の委譲の契約のテンプレートが同じ規則を持つときは、委譲先のスキルを正本にする。テンプレートは読むスキルと実行時の値だけを渡す(同 K3)。
- 特定の場面でしか使わない手順は、そのスキルの `references/` に置き、その場面に入ったときに読ませる(同 K4)。
- review に出す観点の選び方、compaction の後に手順を読み直す時点、フェーズの境目でセッションを移ってよいこと、委譲先が返す完了報告の項目を保つ(同 K6・K8・K9・K10)。付録 F に本文の場所を挙げた。
- オーケストレーターは、委譲先だけが使うスキルの本文を読まない(同 K13)。
- ARCHITECTURE に触れる規則は、`orchestrating-runs` §0 のドメインマップの抽出と、review の委譲に ARCHITECTURE のパスを渡すことの2つに限る(同 K12)。付録 D の metatron の登録簿にある記述(`initializing-harness`・`commands/init.md`・`reviewing-diffs/references/doc.md` の言及)は、規則ではなく登録済みの記述なので消さない。
- 指示層に他プラグインの名前(codiel・metatron・gh-utility を除く)とリポジトリのルート固有のパスを書かない(ARCHITECTURE の禁止事項)。PR #236 で消したサードパーティのツール(Serena・Context7・Playwright MCP・claude-in-chrome)の名指しを戻さない。Claude Code の組み込みのツール名(AskUserQuestion など)と codiel 自身の MCP のツール名は残す。
- スキルの本文には規律だけを書き、根拠・経緯・実測値は `plugins/codiel/docs/DESIGN.md` に置く。

## 2. 目的は、裁量を広げて成果物の質を上げることである

codiel の指示書は、モデルの進め方を細かく指定している。最新のモデルには成果と制約を渡し、進め方を任せる方が成果物(設計書・計画・テスト・コード・レビューの所見)の質が上がる、と Anthropic と OpenAI のガイドは勧めている。この改修は、run の動きと契約を保ったまま指示書を簡素化し、モデルの裁量を広げる。読まれる量が減ればコストも下がる。

Story を起票した 2026-11-18 から、次が変わった。

- ADR 機能と GOTCHAS 機能は 2026-11-27 に撤去され、失敗の記録は持続層の通常の記述になった。過去の失敗を受けた規律は、`docs/DESIGN.md`・git 履歴・`harness-docs/design/` で照合する。照合した結果は付録 E にある。
- TDD の規律(パスした後の整理と再実行)、ステップの報告とタスクレビューの検査、ARCHITECTURE のルート固定、サードパーティのツールの名指しの削除が入った(2026-12-04〜07)。
- `plugins/codiel/assets/` は無い。
- codiel-ab の台帳にあるぶれの基準は上の変化より前の codiel で採ったものなので、現行の dev(59e4b9a8)で採り直している。

## 3. 簡素化の方針は「成果と契約を渡し、手順はモデルに任せる」

細部の判断は Gemini に任せ、付録の契約だけを固定する。

### 3.1 削るもの

- Sonnet でも指示が無ければ取る進め方の手順を削り、目的・成果物・完了の条件で書き直す。例は、ファイルを読んでから直す、言い換えの念押し、自明な確認の列挙である。付録 F の読む順番と観点の選び方は削らない。
- 同じ規則が複数のファイルにあるときは、正本の1か所だけに残し、他は正本への参照にする。正本の決め方は §5 にある。
- 根拠・経緯・出典・実測値は本文から削る。`docs/DESIGN.md` に同じ内容が無いものは、削った文を報告に挙げる。DESIGN.md への追記はオーケストレーターが行う。
- 自己チェックのうち、「即答できるか確かめる」のような自問の段落は削る。Raguel のルール層が検査するのは、サイズ・秘密情報・保護パス・Step の見出しの数・破壊的な操作・テストの削除・新しい依存・代替案や切り戻しの語の有無など、機械的に判定できる項目である(`raguel-mcp/src/rules/`)。この範囲に入らない入出力の網羅の条件(未確定事項を論点にすること、変更対象と機能単位を漏らさないこと)は、成果物の完了の条件として1文で残す。
- 付録 B で「本文から削ってよい」とした操作の禁止を削る。hook やスクリプトが拒否し、拒否のメッセージで次に取る行動が分かるものである。1つの行に残す部分があるときは、その部分だけを残す。
- `codiel-state`・hook・Raguel の内部の実装や監査記録の説明のうち、エージェントが渡す引数や分岐を変えない記述を削る。例は `findActiveRun` の前提、`SKIPPABLE` の配列の仕様、監査ログの構造である。
- `<plugin-root>` の解決の規約は、コマンドから直接起動されるスキルにだけ置く。`orchestrating-runs`・`initializing-harness` には残し、`running-regression-tests` には新しく置く(`commands/test.md` から `outcome-sync.md` の実行を移すため)。run の中で追加で読む `capturing-intent`・`raguel-gating`・`facilitating-design-discussions`・`fixing-review-findings`・`filing-followup-issues` からは削る。
- 成果物の質と裁量を狭めている細則は、本来の制約に置き換える。
  - `writing-design-docs` が常に求める最低2案の比較は、分岐がある箇所で比較の根拠を書く条件に改める。
  - `scripting-tests` で実装コードを読める範囲を明示する。既存の型と規約を確かめるために読んでよい。期待値を実装から書き足したり今の実装に合わせたりしないという制約(`scripting-tests/SKILL.md:47`)の範囲は変えない。
  - 中身が「〜に注意する」だけで行動を変えない観点ファイル(例: `implementing/references/backend.md`)は、具体化するか廃止してよい。OR は観点ファイルをファイルの有無で選ぶ(OR:382-384)ので、廃止しても run は壊れない。廃止したら、オーケストレーターが `docs/DESIGN.md:748` の名指しを直す。
  - `scripting-tests` の2段階の整理は、変更してはいけない対象・整理だけの別コミット・前後で同じ結果になることの確かめ、の3つの制約を保てば1つの手順に統合してよい。`phase-test-code.md:15`(G2)が2つの名前を引いているので、統合した見出しにも2つの名前を残す。

`orchestrating-runs`(53KB)と `raguel-gating`(22KB)は run の間ずっと読まれ、compaction の後には全文を読み直す。この2つは、まれな分岐を同じスキルの `references/` へ新しいファイルとして切り出してよい(K4)。切り出す候補は、`stop` の後片付け、委譲先が決めずに返したときの手順、ASK・degraded・STOP の詳細な手順である。OR のフェーズ進行表は、各 `phase-*.md` と参照スキルにある入出力を再掲しているので、フェーズ名・参照先・ゲートの種類の骨格に絞ってよい。ただし、手順ファイルを持たないフェーズ(intent・discuss・design・triage)の順序の条件(例: OR:165 のウォークスルーを evaluate の前に行うこと、OR:172 の `--pr-url`)と、review・fix-loop の委譲に ARCHITECTURE のパスを渡すこと(K12)は、表か別の手順に残す。

### 3.2 残すもの

- 付録の契約のすべて。名前・見出し・キー・判定語・コマンドの形・選択肢の文言は文字どおり残し、native-japanese の規律より優先する。
- 付録 B の「本文に残す」の行の規則。hook が確認を求めても次に取る行動を返さない操作と、強制が本文より狭い規則が当たる。これらは禁止ではなく、取る行動と範囲で書く。
- 過去の失敗を受けて入れた規律(付録 E)と、前の設計書の決定(付録 F)。言い回しは変えてよいが、規律の中身は削らない。

### 3.3 書き方

- 「〜しない」「〜だけ」で書いた絶対の規則は、範囲と条件を添えて書き直す。条件を書けば理由が要らないときは理由を書かない。
- Sonnet は指示を字義どおりに読み、書かれていない項目へ一般化しないので、契約と条件は省略せずに明示する。暗黙の前提に頼る文は残さない。
- native-japanese の規律(`plugins/native-japanese/references/discipline.md`)と prompt-smith の規律(`plugins/prompt-smith/skills/prompt-smith/SKILL.md`)に従う。ぶつかったときは、この設計書の §1・§5・§6、付録の契約(F を含む)、設計書の §3、prompt-smith、native-japanese の順に優先する。prompt-smith のうち当てるのは「削る基準」「残す基準」「書き方の基準」「必須工程」で、「評価」の手順は当てない。退避する文は `docs/` に移さず、報告のファイルに挙げる。
- native-japanese のうち会話と報告に向けた項目は、指示書には当てない。当てないのは、既存の文書の用語を普段の語に置き換えて初出に原文を添えること、見出しに結論を入れること、くだけた形の3つである。codiel の用語(持続層・派生文・持ち越しなど)はそのまま使う。
- 半角の数字の前後の空白は詰める。付録の契約にある文字列(`src/hooks/stop-guard.ts` が引く「手順 5 の (6)」など)は除く。
- frontmatter はすべてのキー(`name`・`description`・`argument-hint` など)を変えない。

### 3.4 書き換えのついでに直す食い違い

本文が実装や他の文書と食い違っている箇所を直す。hook とスクリプトは変えない。

項目の末尾に、直すグループを書いた。

- `mark-ask` が受け付けるフェーズの記述(OR:289)が実装より狭い(G2)。実装は `in_progress` と `awaiting_human` のフェーズ、`pending` の finalize を受け付ける(`src/codiel-state.ts:1265-1285`)。
- `fixing-review-findings` と `filing-followup-issues` が「[12] fix-loop」「[13] triage」と番号で引くが、フェーズ進行表に番号は無い(G1)。
- `initializing-harness` の Red Flags が、本文に無い metatron の検出手順を前提にしている。HARD-GATE と Red Flags のセクションを置かない決定(§1)に合わせて直す(G2)。
- 付録 D の「参照先が今は無い行」は、参照先を新しく作らず、参照する側を直す。`docs/` の2件はオーケストレーターが直す。`capturing-intent/references/entry-branches.md:23` は、`intent-format.md` の「本文のセクション」を指すように直す(G2)。
- 他プラグインの名指しが残っている。`initializing-harness/SKILL.md:188` の `jevriel` と、`syncing-intents/references/design-docs.md` などの `basic-design` である。プラグイン名を書かず、`TYPESAFE_API_KEY` の設定の仕方を書く(G2)。`basic-design` のスキルで作るという指定は、置き場の動きを変えずに「成果物が無い種別は、`basicDesignDir` の側に、上の表のディレクトリと同じ形式(`.drawio`・`.html`・`.md`)で新しく作る」と言い換える。名指しの箇所は `syncing-intents/references/design-docs.md:32,50`(G1)、`references/intent-format.md:316`・`orchestrating-runs/references/phase-finalize.md:33`・RG:67(G2)、`docs/format-change-checklist.md:20`(オーケストレーター)である。
- ドメイン境界の記述(OR §4 の「implement / test-loop / fix-loop の3フェーズ」)は、`set-domain` を呼ぶ単位に合わせる。carry-over の所見の修正も `phase-carry-over.md:12` で §4 に従って `set-domain` を呼ぶので、carry-over を加えた4つにする。test-code は加えない(G2)。
- 件名の形の指定が無いコミットがある。`orchestrating-runs/references/phase-finalize.md` の手順5(intent の更新)には `codiel(finalize): intent の status を done にする (<slug> try-<n>)` を書く(G2)。`filing-followup-issues/references/local-mode.md` の手順5には `codiel(triage): <要約> (<slug> try-<n>)` を書く(G1)。
- carry-over の選択肢の「stop」が RG と食い違っている(`phase-carry-over.md:7,8,16`)。STOP の選択肢は RG:186 の「止める」に、ASK の選択肢は RG:121 の「中止」に揃える(G2)。

## 4. 契約の一覧は付録に置き、書き換えの前後で突き合わせる

付録は次の6つの表からなる。

- A: 成果物のパスと書式
- B: hook とスクリプトの強制と、本文での扱い
- C: スクリプト・MCP の呼び出し形とユーザーへの聞き方
- D: 名前と見出しで引かれる箇所と、文言を変えられない語
- E: 過去の失敗を受けて入れた規律
- F: 前の設計書の決定が本文にある場所

書き換えの後、オーケストレーターは次の2つで確かめる。

- 名前・見出し・キー・判定語・コマンドの形・選択肢の文言・state と CLI の識別子(付録 C)は、付録の行ごとに新しい本文を grep する。選択肢の文言が変わっても、代理回答は規則に当たらない質問に先頭の選択肢で答えるので、run は止まらず、変化が比較で表に出ないことがある。grep が確実な検出の手段である。
- 言い換えを許した規律(付録 B の末尾の5項目、付録 E・F)は grep で確かめられないので、差分のレビューで、規律が残っているかを観点として確かめさせる。

## 5. 2つのグループに分け、作業者側から先に改修する

| グループ | Issue | 対象 |
| --- | --- | --- |
| G1 | #17 | `skills/` のうち `orchestrating-runs`・`raguel-gating`・`capturing-intent`・`initializing-harness` を除く13スキルの SKILL.md と `references/`、`commands/test.md` |
| G2 | #18 | `skills/` の `orchestrating-runs`・`raguel-gating`・`capturing-intent`・`initializing-harness` の SKILL.md と `references/`、`commands/run.md`・`commands/init.md`、`references/*.md` |

G1 を先に改修する。G1 は委譲先が読む本文で、K3 によりオーケストレーターの契約のテンプレートが G1 を正本として参照する。正本を先に固めてから、G2 でテンプレート側の重複を削る順にする。

正本は次の規則で決める。

- 委譲先のスキルとオーケストレーターの手順に同じ規則があるときは、委譲先のスキルを正本にする(K3)。
- 共有の `references/*.md`(書式・GitHub への書き方・E2E のレポート)の内容は、その共有のファイルを正本にする。G1 では共有のファイルへ参照を向けるだけにし、内容を共有のファイルへ移さない。
- G1 の13スキルのうち8つ(`preparing-design-agendas`・`facilitating-design-discussions`・`writing-design-docs`・`writing-dev-plans`・`running-regression-tests`・`fixing-review-findings`・`filing-followup-issues`・`syncing-intents`)はオーケストレーター自身も読む。これらと G2 の `phase-*.md` が同じ手順を持つときは、フェーズの中の判断・作業・書式を G1 のスキルを正本にし、state の遷移・待ちと worktree の管理・ゲートの回数を G2 を正本にする。
- G1 で G2 への参照に置き換えてよいのは、G2 を正本とする記述(state の遷移・待ち・worktree・ゲートの回数)のうち、G2 にすでにあるものだけである。G1 を正本とする記述は G1 に残し、重複は G2 の改修で `phase-*.md` から削る。
- もう一方のグループから見出し・番号・語で引かれている箇所(付録 D)は、G1 では変えない。変える必要があるときは報告のファイルに挙げる。
- G2 では OR の §番号を変えない。G2 で書いてよい G1 のファイルは、G2 で変えた見出しや語を引いている行と、§3.4 で G1 に割り当てたが G1 で直せなかった行だけである。
- 委譲先が読む `scripting-tests` から `delegation-env.md` への参照(`scripting-tests/SKILL.md:16`)は、G1 で外し、必要な条件をスキルの中に書く。
- `commands/test.md` は `running-regression-tests` と同じ規則を二重に持つので、`running-regression-tests` を正本にする。`commands/test.md` にだけある規則(起動時に `outcome-sync.md` を実行すること、`tests` が無いときの動き、日時の形式)は、G1 で `running-regression-tests` へ移す。`outcome-sync.md` の実行は、単独実行(`/codiel:test`)のときだけ、コマンドを受けたセッションが起動時に1回行うと書く。run の中で読むオーケストレーターと、`e2e/` の作業者は実行しない。
- `skills/initializing-harness/config.example.json` は書き換えの対象外のデータである。

`references/intent-format.md` は書式の契約である。見出し・キー・マーカー・表の列は付録 A18 のとおり変えず、G2 では文章の書き方だけを直す。書式の追随は `plugins/codiel/docs/format-change-checklist.md` に従う。同じチェックリストは、`references/github-writing*.md` と `references/readable-writing.md` の執筆の規則を gh-utility の `references/github-issue-common.md` と揃えるよう求めている。G2 でこれらの規則の中身を変えたときは、オーケストレーターが gh-utility を追随させる。

`initializing-harness` と `commands/init.md` は run の中で読まれないので、前後比較では効果を測れない。G2 の後に、空の git リポジトリで `/codiel:init` を一度実行し、初期化が通ることを確かめる。

`commands/test.md`・修正の手順(`fixing-failures`・`fixing-review-findings`)・回帰の red と broken の経路・GitHub への投稿の手順(local モードの run では通らない)は、比較の run が通らないか、通っても稀である。G1 では誤りを仕込んだ題材で修正の経路を通す(§6)。それ以外の経路は、突き合わせと差分のレビューだけで確かめ、確かめられなかったことを PR に書く。

## 6. 1つのグループは「方針のレビュー → 書き換え → 突き合わせ → 前後比較 → PR」で進める

1. Gemini がこの設計書をレビューし、改善点を出す。オーケストレーターが採否を決め、この設計書を直す。G1 の前に1回だけ行う。
2. Gemini が、そのグループのファイルを書き換える。書き込んでよいのはそのグループの対象ファイル(G2 では §5 の G1 の行を含む)と、報告のファイル(作業場所の直下の `gemini-<グループ>-report.md`)だけで、コミットはしない。報告のファイルはリポジトリに入れず、オーケストレーターがコミットの前に作業用の場所へ移す。`docs/DESIGN.md` と実装は読んでよい。書き終えたら、付録の文字列を grep で自分で突き合わせ、`pnpm run test` を通す。判断に迷う点と付録と食い違う点は、報告のファイルに書いて作業を止める。報告のファイルには、変えたファイル、削って DESIGN.md へ移すべき文の一覧、自分で突き合わせた結果を書く。Orca の `send` と `ask` は、Gemini の環境で許可の確認に止まるので使わない。
3. オーケストレーターが付録と突き合わせ(§4)、`pnpm run lint`・`pnpm run typecheck`・`pnpm run test` を通す。差分のレビューを委譲し、指摘の採否を決める。
4. グループの変更をコミットし、codiel-ab で前後を比べる。G1 の改修前は 59e4b9a8、G2 の改修前は G1 をマージした後の dev のコミットである。
5. §7 の受け入れ基準を満たしたら、Subtask ごとに1つの PR を dev へ作り、レビューのループを回す。満たさないときは、違反や拒否が出た場面を run の記録で探す。その場面で読んでいたファイルの文面を直すか元に戻し、採り直す。

G1 の比較には、修正の経路を通す題材を加える。題材は、codiel-ab の題材のリポジトリ(`~/codiel-cost-bench`)に intent を1つ足したコミットである。intent には、テストが一度落ちる要求と、レビューで high の所見が出る設計上の誤りを含める。このコミットを `--start` と `--intent` で渡す。この題材は Sonnet の前後2本だけを回す。修正の経路を通らなかったときは、通らなかったことを報告に書き、採り直さない。改修前が仕込んだ誤りを見つけたのに改修後が見逃したときは、退行として扱う(§7)。

G2 の比較と、誤りを仕込んだ題材の比較では、ぶれの基準を採らない。codiel-ab の規則は採り直しを求めるが、合否は改修前の同じ題材・同じモデルの run と比べて決め(§7)、ぶれの基準は参考に使うだけなので、本数(S5)を優先する。

付録の契約のうち書式に関わるものは、codiel-ab の `contracts.json` に検査として追加する。追加するのは次の検査で、論点・所見・取り込む領域が無い run も正常になる形にする。

- `codiel-runs/*/try-*/reports/review-[0-9]*.md`: `^### \[(critical|high|medium|low)\] ` か「所見なし」のどちらかがある。
- `docs-runs/*/discussion.md`: `^# discussion:` があり、`^## 論点 \d+:` か「論点なし」のどちらかがある。`agenda.md` は論点が無いと作られないので検査しない。
- `codiel-runs/*/try-*/reports/test-run-*.md`: `^## サマリ` と `^## 判定` がある。

`steps/intent-sync/report.md` の行キーは、取り込む領域が無いと行が無いので検査しない。検査を足したら、ぶれの基準と前の比較の out に `report` をかけ直してから比べる。

## 7. 合否は完走と契約で決め、質とコストは参考値で読む

各条件1回の比較では、同じコミット同士でも合計トークンが -34%〜+24% 揺れ、質の判定は同じコミット同士でも1観点で2対0に割れる(台帳の 2026-12-01・2026-12-05 のぶれの基準)。このため、ぶれに埋もれる指標を合否に使わない。

合否は次の5つで決める。

| 項目 | 合格の条件 |
| --- | --- |
| 受け入れ基準 | 改修後の run の成果物が、intent の受け入れ基準のうち改修前の run が満たした項目を満たす。オーケストレーターが intent と成果物を読み比べて判定する |
| 仕込んだ誤り | G1 の誤りを仕込んだ題材で、改修前が見つけた誤りを改修後も見つける。discuss の論点・design・Raguel の所見・review の所見のどのフェーズで見つけても、見つけたとみなす。見つけたフェーズを記録する。改修前も見つけなかったときは、この項目から外す |
| 完走 | Sonnet と Opus の両方で、改修後の run が finalize まで完走する。完走しなかったときは止まった理由を run の記録で調べる。規則に無い質問が理由なら、代理回答の規則を足し、そのモデルの前後の2本を新しい `--out` で採り直す。Raguel の STOP で止まったときは、改修前の同じ run も止まったかを比べ、改修後だけなら改修が原因かを調べる。採り直しは1つの比較につき2本までにする |
| 契約 | §4 の突き合わせで契約が欠けていない。`contracts.json` の検査で、改修後の run に改修前の同じ題材・同じモデルの run に無かった種類の違反が出たら、run の記録を読み、改修が原因なら直す |
| 拒否された操作 | hook に拒否または確認を求められた操作と、`codiel-state`・Raguel の入力の誤りで失敗した呼び出しを、run の記録(`stream.jsonl`)の tool_result から拾って数える。拒否の直後に、メッセージが示す操作で回復したものは数えない(禁止を本文から削った結果として許す)。同じ拒否を2回以上繰り返したものと、回復せずに run の動きが変わったものを数える。改修前の同じ題材・同じモデルの run に同じ方法を当てて比べ、増えたら削った規律との対応を調べ、改修が原因なら直す |

次は参考値として報告し、合否には使わない。

- 成果物の質。改修後を伏せた質の判定の結果と、オーケストレーターが前後の成果物(design.md・dev-plan.md・cases.md・コード・review の所見)を読み比べた所見を並べる。質の判定(`judge.md`)は review の所見を入力に含めないので、誤りを仕込んだ題材の `review-1.md` は必ず読み比べる。改修後の方が良くなった点と悪くなった点を、成果物の箇所を示して書く。
- コスト。合計トークンと1ターンのコンテキストの中央値を、ぶれの基準の幅と並べて示す。
- Raguel の ASK と、critical・high の所見の件数。

## 8. 対象外と不採用案

対象外は次のとおりである。

- フェーズの追加・削除・順序の変更、Raguel のルールと hook の検査の変更。
- 拒否のメッセージを改良して本文の規則をさらに削ること。hook の変更が要るので、別の Issue にする。
- codiel 1.2・2.0 の設計書にある改修。
- スキルとコマンドの frontmatter の変更。
- Fable のオーケストレーターと GPT 系の作業者での確認(S7)。

| 案 | 採らない理由 |
| --- | --- |
| 指示書の各セクションを契約・規律・例外・重複に分けた全文の一覧を作り、書き換えを指定する | ユーザーの決定 S4。指定の細かさがモデルの裁量を狭める |
| モデルごとに文面を分ける | 同じファイルを run ごとに別のモデルが読む。契約を明示すれば、文面を分けなくても Sonnet の字義どおりの読み方に耐える |
| hook が拒否する操作の禁止をすべて本文から削る | 確認を求めるだけの hook は次に取る行動を返さず、強制が本文より狭い規則もある(付録 B) |
| 各条件を3回にして、質とコストを合否に使う | 約36本、3.6億〜7.2億トークンかかる。ユーザーが回数を増やさないと決めた(S5) |
| 13スキルを1本ずつ改修して前後を比べる | 本数が S5 に収まらない |
| OR §4 のドメイン境界の記述を、guard-write の検査に合わせて5フェーズにする | `set-domain` を呼ぶのは carry-over を含む4フェーズで、test-code は呼ばない。5フェーズと書くと test-code で `set-domain` が呼ばれ、run の動きが変わる |
| Gemini の報告を Orca の `worker_done` で受け取る | Gemini の環境では `orca` のコマンドが許可の確認で止まり、その確認はユーザーの画面に出ない(2026-12-08 の方針のレビューで発生) |
