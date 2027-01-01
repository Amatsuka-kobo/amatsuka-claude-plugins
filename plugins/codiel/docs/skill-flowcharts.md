# Codiel スキルのプロセスフローチャート

各スキルの手順を dot 形式で図示したもの。SKILL.md 本文から分離して集約している。
図の正は各 SKILL.md の本文(手順と判定の規則)であり、手順を変更したときは本文を直してから図を追随させる。

## preparing-design-agendas

```dot
digraph preparing_design_agendas {
  rankdir=TB;
  node [fontname="sans-serif"];

  read_issue [label="intent と依頼の文・課題を読む\n(Workflow モードでは全サブも)", shape=box];
  read_code [label="影響しそうな既存コードを Read", shape=box];
  extract [label="論点を抽出\n(未確定事項/人に聞かず決定した行/\n仮に決めた振る舞い/実現方法の分岐/スコープの線引き。\n失敗時の振る舞いは利用者に見える\n選択が分かれるものだけ。\n新しい画面が見込めればその名前も)", shape=box];
  unknowns [label="intent の未確定事項を全件論点化し、\n全振る舞いと人に聞かず決定した行を\n依頼と照らしたか?", shape=diamond];
  options [label="各論点に選択肢2つ以上+\nトレードオフ+推奨を書く", shape=box];
  write [label="agenda.md を出力書式で作成", shape=box];
  selfcheck [label="各論点の根拠を即答できるか?\n漏れた分岐は無いか?", shape=diamond];
  fix [label="根拠不明な論点を削除/修正\n漏れた分岐を追加", shape=box];
  done [label="agenda.md を書き終える\n(agenda.md パス + 論点数)\n※コミットもオーケストレーター", shape=ellipse, style=filled, fillcolor="#ccffcc"];

  read_issue -> read_code -> extract -> unknowns;
  unknowns -> extract [label="No: 落ちている不明点あり"];
  unknowns -> options [label="Yes"];
  options -> write -> selfcheck;
  selfcheck -> fix [label="問題あり"];
  fix -> write;
  selfcheck -> done [label="OK"];
}
```

## facilitating-design-discussions

```dot
digraph facilitating_design_discussions {
  rankdir=TB;
  node [fontname="sans-serif"];

  read [label="agenda.md を読む", shape=box];
  overview [label="論点一覧(背景+推奨案と理由)を提示\n進め方を確認(個別 or 一括推奨)", shape=box];
  mode [label="進め方?", shape=diamond];
  present [label="論点を一つ本文で説明\n(背景/比較表/推奨と理由)\nしてから短い質問で聞く", shape=box];
  record [label="決定/理由/却下案を\ndiscussion.md に記録", shape=box];
  more [label="未提示の論点が残る?", shape=diamond];
  bulk [label="残り全論点に推奨案を\n採用として記録", shape=box];
  confirm [label="決定の表(論点/決定/理由)\n+未決の箇条書きを提示\n最終確認", shape=diamond];
  reflect [label="決定を intent 文書に反映\n(TOBE/実装方針/非スコープ/\n合意済み事項/未確定事項/変更履歴)", shape=box];
  commit [label="agenda.md/discussion.md/intent 文書を\n1つのコミットにまとめる\ncomplete-phase discuss --slug <slug>", shape=ellipse, style=filled, fillcolor="#ccffcc"];

  read -> overview -> mode;
  mode -> present [label="個別に議論"];
  mode -> bulk [label="一括推奨"];
  present -> record -> more;
  more -> present [label="Yes"];
  more -> confirm [label="No"];
  present -> bulk [label="途中で一括推奨を選択", style=dashed];
  bulk -> confirm;
  confirm -> present [label="修正あり(該当論点へ)"];
  confirm -> reflect [label="承認"];
  reflect -> commit;

  review [label="設計ウォークスルー(design フェーズ)\n読み取り単位が design.md を\ndiscussion.md の決定と照らして\n1 回だけレビュー", shape=box];
  adopt [label="採否と理由を\nsteps/design-review/review.md に書き、\n採った指摘を design.md に反映", shape=box];
  show [label="要点を本文に示す\n(回答は待たない)", shape=box];
  conflict [label="再協議事項がある?", shape=diamond];
  reask [label="ユーザーに聞き、discussion.md →\nintent 文書 → design.md の順に反映", shape=box];
  gate [label="pass-gate design", shape=ellipse, style=filled, fillcolor="#ccffcc"];

  commit -> review [label="design.md を書き終えた後", style=dashed];
  review -> adopt -> show -> conflict;
  conflict -> reask [label="Yes"];
  conflict -> gate [label="No"];
  reask -> gate;
}
```

## writing-design-docs

```dot
digraph writing_design_docs {
  rankdir=TB;
  node [fontname="sans-serif"];

  read_issue [label="intent を読む\n(TOBE/未確定事項)", shape=box];
  read_discussion [label="discussion.md を読む\n(合意の決定/未決を確認)", shape=box];
  read_existing [label="変更対象の既存ファイルを Read", shape=box];
  map_criteria [label="TOBE の振る舞いを\n方針/変更対象に対応付け", shape=box];
  check_criteria [label="満たされない振る舞いが\n残っていないか?", shape=diamond];
  alternatives [label="## 方針 に、分岐がある箇所だけ選択肢の比較と\n採用理由を書く", shape=box];
  targets [label="## 変更対象 を列挙\n(既存パターン踏襲)", shape=box];
  units [label="## 影響を受ける機能単位 を\nディレクトリの ID で列挙\n(units/<パス>/、e2e/frontend/<画面名>/、\ne2e/backend/<ルートパス>/、e2e/cli/<コマンド名>/。\n新しい画面は候補から名前を決める)\n各項目に失敗したときの振る舞いを書く", shape=box];
  yagni [label="intentにない機能を\n足していないか?", shape=diamond];
  trim [label="要件にない項目を削る", shape=box];
  risk [label="## データ・API の変更 /\n## リスクと可逆性 を書く", shape=box];
  write [label="design.md を出力書式で作成", shape=box];
  selfcheck [label="各変更対象の根拠を\nintent上で即答できるか?", shape=diamond];
  demote [label="根拠不明な行を削るか\n要件との対応を書き直す", shape=box];
  done [label="design.md を書き終える\n(design.md パス + 影響 unit 数)\n※コミットもオーケストレーターが行う", shape=ellipse, style=filled, fillcolor="#ccffcc"];
  gate [label="pass-gate design\n(成果物の確認と設計ウォークスルー\n(レビューを含む)の後に\nオーケストレーターが呼ぶ)", shape=ellipse];

  read_issue -> read_discussion -> read_existing -> map_criteria -> check_criteria;
  check_criteria -> map_criteria [label="No: 未対応の振る舞いあり"];
  check_criteria -> alternatives [label="Yes"];
  alternatives -> targets -> units -> yagni;
  yagni -> trim [label="Yes: 過剰な項目あり"];
  trim -> yagni;
  yagni -> risk [label="No"];
  risk -> write -> selfcheck;
  selfcheck -> demote [label="根拠不明な行がある"];
  demote -> write;
  selfcheck -> done [label="全行 OK"];
  done -> gate;
}
```

## writing-test-specs

```dot
digraph writing_test_specs {
  rankdir=TB;
  node [fontname="sans-serif"];

  read_design [label="design.md の\n影響を受ける機能単位を読む\n(軽量な run では intent と持続層、\nオーケストレーターが同定した一覧)", shape=box];
  read_criteria [label="intent の TOBE と\n設計の振る舞いを読む\n(軽量な run では intent の実装方針)", shape=box];
  for_each_unit [label="仕様のディレクトリ(ID)ごとに処理", shape=box];
  exists [label="<testsDir>/<ID>/\nが既存か?", shape=diamond];
  create_spec [label="spec.md を新規作成\n(frontmatter に parallel)", shape=box];
  read_spec [label="既存 spec.md を Read", shape=box];
  update_spec [label="spec.md を Edit で更新\n(tests は既存値を保つ。\n変更履歴に記録)", shape=box];
  gen_cases [label="cases.md を(再)生成\nID: case-NNN", shape=box];
  keep_id [label="挙動不変のケース ID は維持", shape=box];
  removed [label="消える機能のケースは\n変更履歴に削除理由を記録して除去", shape=box];
  no_code [label="テストコードには触れない\n(test-code フェーズが書く)", shape=box];
  selfcheck [label="各期待結果の根拠を TOBE か\n設計の振る舞いで即答できるか?", shape=diamond];
  fix [label="実装詳細混入のケースを\n振る舞い記述に書き直す", shape=box];
  more_units [label="未処理の仕様のディレクトリが\n残っているか?", shape=diamond];
  done [label="作業者の報告\n(仕様のディレクトリごとの\nspec.md / cases.md のパス)\n※コミットはオーケストレーターが行う", shape=ellipse, style=filled, fillcolor="#ccffcc"];
  gate [label="pass-gate test-spec\n(全仕様が揃った後のレビューの後に\nオーケストレーターが呼ぶ)", shape=ellipse];

  read_design -> read_criteria -> for_each_unit -> exists;
  exists -> create_spec [label="新規"];
  exists -> read_spec [label="既存"];
  read_spec -> update_spec;
  create_spec -> gen_cases;
  update_spec -> gen_cases;
  gen_cases -> keep_id -> removed -> no_code -> selfcheck;
  selfcheck -> fix [label="根拠不明あり"];
  fix -> selfcheck;
  selfcheck -> more_units [label="OK"];
  more_units -> for_each_unit [label="Yes"];
  more_units -> done [label="No"];
  done -> gate;
}
```

## writing-dev-plans

```dot
digraph writing_dev_plans {
  rankdir=TB;
  node [fontname="sans-serif"];

  read_design [label="design.md を読む\n(目的/方針/変更対象/影響unit)", shape=box];
  read_arch [label="§0 で決めた実行モードと\nドメインマップを使う", shape=box];
  group [label="変更対象をドメインマップの\nglob で突き合わせグルーピング", shape=box];
  split_check [label="1件の変更が\n複数ドメインにまたがる?", shape=diamond];
  split [label="ドメインごとに変更内容を分割", shape=box];
  order [label="依存関係を踏まえ\nステップ順序を決める", shape=box];
  write_steps [label="各ステップを出力書式で記述\n(触るファイル/前提ステップ/内容/\n通すテスト/完了条件/検証コマンド)", shape=box];
  check_commands [label="検証コマンドは\nコマンド定義に存在するか?", shape=diamond];
  fix_commands [label="コマンド定義にある\nコマンドに差し替え", shape=box];
  coverage [label="design.mdの変更対象が\n全てステップに現れるか?", shape=diamond];
  add_step [label="漏れたファイルを含む\nステップを追加", shape=box];
  yagni [label="design.mdにない作業を\n足していないか?", shape=diamond];
  trim [label="要件外のステップ/項目を削る", shape=box];
  write [label="dev-plan.md を出力書式で作成", shape=box];
  done [label="planner 報告\n(dev-plan.md パス + ステップ数 + ドメイン内訳)\n※コミットはオーケストレーターが行う", shape=ellipse, style=filled, fillcolor="#ccffcc"];
  gate [label="pass-gate dev-plan\n(成果物の確認の後に\nオーケストレーターが呼ぶ)", shape=ellipse];

  read_design -> read_arch -> group -> split_check;
  split_check -> split [label="Yes"];
  split -> group;
  split_check -> order [label="No"];
  order -> write_steps -> check_commands;
  check_commands -> fix_commands [label="No: 未定義コマンド"];
  fix_commands -> check_commands;
  check_commands -> coverage [label="Yes"];
  coverage -> add_step [label="No: 漏れあり"];
  add_step -> coverage;
  coverage -> yagni [label="Yes"];
  yagni -> trim [label="Yes: 過剰なステップあり"];
  trim -> yagni;
  yagni -> write [label="No"];
  write -> done -> gate;
}
```

## implementing

```dot
digraph implementing {
  rankdir=TB;
  node [fontname="sans-serif"];

  read_plan [label="dev-plan.md を読み\n自ステップの通すテストを確認\n(worktree なら brief.md も Read)", shape=box];
  read_arch [label="渡された実行モード・\n担当タグ・担当範囲を確認", shape=box];
  mode [label="呼び出しモードは?", shape=diamond];

  install [label="worktree の中で\n依存をインストール\n(brief の環境準備、無ければ既定)", shape=box];
  next_step [label="担当ステップに着手\n(テスト・仕様は書き換えない)", shape=box];
  implement_code [label="通すテストを通すように\nプロダクトコードを実装", shape=box];
  run_tests [label="brief/依頼文が挙げた\n通すテスト(ユニット+E2E)を実行", shape=box];
  env_check [label="失敗の理由は環境か?", shape=diamond];
  env_report [label="環境の失敗として\n最終の返答の報告に挙げる\n(通すテストの失敗にも\nプロダクトの失敗にも数えない)", shape=box, style=filled, fillcolor="#fff2cc"];
  verify [label="完了条件を満たすか?", shape=diamond];
  commit_step [label="worktree の中で git commit\ncodiel(implement): <ステップ名> (<slug>)", shape=box];
  tidy [label="このステップで変更した行の重複・読みにくい箇所と\n触るファイルに前からあるコードとの重複を\n振る舞いを変えずに整理\n(変えてよい行は implementing の手順 4-5)\n通すテストを再実行\nパスしたら整理だけを git commit\nパスしなければ整理を取り消す", shape=box];
  more_steps [label="ほかに未完了ステップが残る?", shape=diamond];

  receive_a [label="(a)test-loop の NG 由来:\nNGケースID+再現手順+\n期待結果+実際の結果", shape=box];
  receive_b [label="(b)レビュー所見由来:\n所見(severity/対象/内容/根拠/提案)\n+対象ファイル", shape=box];
  reproduce [label="再現する\n(fixing-failures スキルの手順)", shape=box];
  root_cause [label="根本原因を特定する", shape=box];
  spec_wrong [label="テストの方が\n間違っていると判断?\n(implementing の\nreferences/fix-mode.md の規律)", shape=diamond];
  escalate [label="修正せず報告", shape=box, style=filled, fillcolor="#ffe0b3"];
  minimal_fix [label="最小修正を実装する\n(テストコードには触れない)", shape=box];
  verify_fix [label="通すテストを再実行し\n通るか確認", shape=diamond];
  commit_fix [label="git commit\ncodiel(<implement|test-loop|fix-loop>): <修正内容> (<slug>)", shape=box];

  report [label="完了報告\n(実施ステップ/変更ファイル/\n実行した通すテストと結果/\n実行しなかった通すテスト/\nコミットハッシュ(整理を含む全件)/\n整理した内容(無ければその旨))", shape=ellipse, style=filled, fillcolor="#ccffcc"];

  read_plan -> read_arch -> mode;
  mode -> install [label="通常モード(worktree で並列)"];
  mode -> receive_a [label="修正モード(a)\ntest-loop\n(references/fix-mode.md)"];
  mode -> receive_b [label="修正モード(b)\nfix-loop・implement のレビュー後"];

  install -> next_step -> implement_code -> run_tests -> env_check;
  env_check -> env_report [label="Yes"];
  env_check -> verify [label="No"];
  env_report -> verify;
  verify -> implement_code [label="No"];
  verify -> commit_step [label="Yes"];
  commit_step -> tidy -> more_steps;
  more_steps -> next_step [label="Yes"];
  more_steps -> report [label="No"];

  receive_a -> reproduce;
  receive_b -> reproduce;
  reproduce -> root_cause -> spec_wrong;
  spec_wrong -> escalate [label="Yes"];
  spec_wrong -> minimal_fix [label="No"];
  minimal_fix -> verify_fix;
  verify_fix -> minimal_fix [label="No"];
  verify_fix -> commit_fix [label="Yes"];
  commit_fix -> report;
  escalate -> report;
}
```

## scripting-tests

```dot
digraph scripting_tests {
  rankdir=TB;
  node [fontname="sans-serif"];

  read_inputs [label="cases.md / spec.md /\ndesign.md(または intent)/\ndev-plan.md を読む", shape=box];
  decide_place [label="置き場を決める\n(規約 → 既存の配置 →\nフレームワーク既定)", shape=box];
  install [label="worktree(test-code-<k>)の中で\n依存をインストール", shape=box];
  exists [label="テストコードが既存か?", shape=diamond];
  create [label="新規作成\n(1 ケース ID = 1 テスト)", shape=box];
  tidy_tests [label="そのファイルのテストを実行\n(失敗があれば整理せず報告)\n新しいケースで使う準備コードとヘルパーを整理\n(制約は scripting-tests の「テストの整理(既存のテストの整理・書いた後の整理)」)\n再実行でパスしたら整理だけをコミット", shape=box];
  update [label="既存を Read してから\nEdit で追随", shape=box];
  map_expect [label="期待結果を cases.md から\n一字も改変せず写像", shape=box];
  run [label="テストを実行\n(Red の対象は git diff で決まる。\nテストを直すだけの run の名指しのテストと\n変更前の振る舞いを固定するケースは外す)", shape=box];
  reason [label="失敗・成功の理由は?", shape=diamond];
  env_fail [label="環境の失敗として\n最終の返答の報告に挙げる\n(Red にも NG にも数えない)", shape=box, style=filled, fillcolor="#fff2cc"];
  test_bug [label="テストの記述の誤りを\n直して再実行", shape=box];
  red_ok [label="未実装による失敗\n= Red(期待どおり)", shape=box];
  tidy_after [label="書いた後の整理\nそのファイルの準備コードの重複を整理\n(どのテストの本体も実行されないときと\nRed の対象でないテストが失敗しているときは整理しない)\n(制約は scripting-tests の「テストの整理(既存のテストの整理・書いた後の整理)」)\nテストごとの結果と失敗の理由が同じなら\n整理だけをコミット", shape=box];
  cases_wrong [label="Red の対象なのに通った\n(期待結果を検出していてなお通る)\n=> cases.md の誤りとして記録\n(cases.md は書き換えない)", shape=box, style=filled, fillcolor="#ffe0b3"];
  record_tests [label="spec.md の frontmatter tests に\nテストファイルのパスを Edit で追記", shape=box];
  commit [label="worktree の中で\ncodiel(test-code): ... とコミット", shape=box];
  report [label="結果・理由・置き場の根拠・\n出力抜粋を最終の返答に挙げる\n(report.md はオーケストレーターが書く)", shape=box];
  done [label="作業者の報告\n(テストコードのパス・tests の記録・\nRed の確認・コミットハッシュ)\n※オーケストレーターが\nrun ブランチへマージ(全件のマージ後に\n差分を1回だけレビュー)", shape=ellipse, style=filled, fillcolor="#ccffcc"];
  gate [label="pass-gate test-code\n(全ディレクトリのマージ後の差分のレビューと\nE2E レポートのコミットの後に1回)", shape=ellipse];

  read_inputs -> decide_place -> install -> exists;
  exists -> create [label="なし"];
  exists -> tidy_tests [label="あり"];
  tidy_tests -> update;
  create -> map_expect;
  update -> map_expect;
  map_expect -> run -> reason;
  reason -> env_fail [label="環境"];
  reason -> test_bug [label="テスト自身の誤り"];
  reason -> red_ok [label="未実装(Red の対象)"];
  reason -> cases_wrong [label="Red の対象が通った"];
  test_bug -> run;
  red_ok -> record_tests;
  cases_wrong -> record_tests;
  env_fail -> record_tests;
  record_tests -> commit -> tidy_after -> report -> done -> gate;
}
```

## running-regression-tests

```dot
digraph running_regression_tests {
  rankdir=TB;
  node [fontname="sans-serif"];

  mode [label="起動モードは?\n(run 経由 test-loop / 単独 /codiel:test)", shape=diamond];
  scope [label="回帰範囲を決定\n(<testsDir>/**/spec.md の tests\n+ プロジェクトの test コマンド。\n記録が0件なら test コマンドの結果で判定。\n単独実行で引数があればその配下だけで、test コマンドは対象外)", shape=box];
  split [label="e2e/ の仕様のディレクトリを\nspec.md の frontmatter parallel で並列可否に仕分ける", shape=box];
  run_tests [label="自分で実行するテスト(test コマンドと units/)は直列、\ne2e/ の実行の単位は parallel: true だけ同時実行(4 件まで)", shape=box];
  judge [label="ケースごとに判定\n(OK / NG / broken / 環境の失敗)", shape=box];
  env_fail [label="環境の失敗は broken にも\nNG にも数えない", shape=box, style=filled, fillcolor="#fff2cc"];
  retry_env [label="自分で実行したものは、動いている単位が\n無いとき 1 回だけ自分で実行し直す\n(e2e/ も動いている単位が無いときに単独で実行し直す)", shape=box];
  run_cmd [label="プロジェクトの test コマンドを実行", shape=box];
  verdict [label="判定を決める\n(green / red / broken)", shape=box];
  report [label="レポート作成\n(実行出力の抜粋・NG は3項目)", shape=box];
  standalone_end [label="単独実行(/codiel:test):\nNG があっても修正の単位を始めず\n報告のみで終了", shape=ellipse, style=filled, fillcolor="#ccffcc"];
  report_ng [label="run 経由: NG を仕様のディレクトリ\nごとにまとめてオーケストレーターへ報告\n(修正の単位はオーケストレーターが始める)", shape=box];
  broken_gate [label="原因がテスト側の broken は\n保護を外して直す\n(プロダクト側は NG として直し、\n決められなければ人に聞く)", shape=box, style=filled, fillcolor="#fff2cc"];
  done [label="最終の返答で報告\n(レポート本文 / 実行したテストの件数 /\nOK・NG・broken・環境の失敗の内訳)", shape=ellipse, style=filled, fillcolor="#ccffcc"];

  mode -> scope;
  scope -> split -> run_tests -> judge;
  judge -> env_fail [style=dashed];
  env_fail -> retry_env -> judge [label="実行し直す"];
  judge -> run_cmd -> verdict -> report;
  report -> standalone_end [label="単独実行"];
  report -> report_ng [label="run経由(NGまたはbrokenあり)"];
  report -> done [label="run経由(NGもbrokenも無し)"];
  report_ng -> broken_gate [style=dashed, label="broken を含む場合"];
  report_ng -> done;
  broken_gate -> done;
}
```

## fixing-failures

```dot
digraph fixing_failures {
  rankdir=TB;
  node [fontname="sans-serif"];

  receive [label="入力系統(a)test-loopの4項目 または\n(b)implement・fix-loopの\nレビュー所見+対象ファイルを受け取る", shape=box];
  complete_input [label="入力契約の項目は揃っているか?\n(a)4項目 / (b)所見5項目+対象ファイル", shape=diamond];
  request_more [label="不足分を添えて\nresult: undecided で返す\n(推測で埋めない)", shape=box];

  reproduce [label="再現手順どおりに\n再現する", shape=box];
  reproduced [label="再現したか?", shape=diamond];
  narrow [label="再現条件を絞り込む", shape=box];

  hypothesize [label="根本原因を1文で言語化", shape=box];
  verify_cause [label="言語化した原因で\n再現結果を説明できるか裏取り", shape=diamond];

  spec_wrong [label="テストの方が\n間違っていると判断?\n(implementing の\nreferences/fix-mode.md の規律)", shape=diamond];
  escalate [label="修正せず報告", shape=box, style=filled, fillcolor="#ffe0b3"];

  minimal_fix [label="最小修正を実装\n(原因と1対1で対応する変更のみ)", shape=box];
  verify_target [label="対象ケースを再実行し\n実行出力でOKを確認", shape=diamond];
  regress_all [label="回帰範囲全体を再実行\n(running-regression-tests)", shape=box];
  regress_ok [label="回帰は全てOKか?", shape=diamond];

  commit [label="git commit\ncodiel(implement|test-loop|fix-loop): <修正内容> (<slug>)", shape=box];
  report [label="完了報告\n(修正内容/根本原因/変更ファイル/再実行結果/コミットハッシュ)", shape=ellipse, style=filled, fillcolor="#ccffcc"];

  receive -> complete_input;
  complete_input -> request_more [label="No"];
  complete_input -> reproduce [label="Yes"];

  reproduce -> reproduced;
  reproduced -> narrow [label="No"];
  narrow -> reproduce;
  reproduced -> hypothesize [label="Yes"];

  hypothesize -> verify_cause;
  verify_cause -> hypothesize [label="説明できない\n(仮説を再検討)"];
  verify_cause -> spec_wrong [label="説明できる"];

  spec_wrong -> escalate [label="Yes"];
  spec_wrong -> minimal_fix [label="No"];

  minimal_fix -> verify_target;
  verify_target -> minimal_fix [label="No"];
  verify_target -> regress_all [label="Yes"];

  regress_all -> regress_ok;
  regress_ok -> minimal_fix [label="No\n(別ケースが壊れた=\n原因の特定をやり直す)"];
  regress_ok -> commit [label="Yes"];

  commit -> report;
  escalate -> report;
}
```

## reviewing-diffs

```dot
digraph reviewing_diffs {
  rankdir=TB;
  node [fontname="sans-serif"];

  read_docs [label="design.md / spec.md・cases.md /\nintent の TOBE、\n持続層の制約と見送った所見を読む\n(軽量な run では intent と dev-plan.md。\n再レビュー時は反論済み一覧も)", shape=box];
  get_diff [label="git diff <base>...<branch> で\n全ファイルの diff を取得", shape=box];
  scope [label="自分の観点に該当する\n変更点を洗い出す", shape=box];
  check_missing [label="未達方向: 基準や intent の TOBE に\nあるのに実装が見当たらないか?", shape=diamond];
  check_deviation [label="逸脱方向: 基準にないのに\n実装されていないか?", shape=diamond];
  verify [label="必要なら入力の review-checks と\ntest-run を読んで裏取り(実行しない)", shape=box];
  classify [label="severity を定義表に沿って判定\n(critical/high/medium/low。\nTOBE の振る舞いの未達・この diff が起こした\n誤動作や回帰は high)", shape=box];
  write_finding [label="所見書式で記述\n(反論済み一覧と見送った所見は\n新根拠なければ除外)", shape=box];
  more [label="未確認の観点・変更点が残っているか?", shape=diamond];
  zero_findings [label="所見ゼロの観点がある場合、\n確認項目と確認方法を記録", shape=box];
  report [label="所見(または確認記録)を\nテキストで返す(ファイル書き込みなし)", shape=ellipse, style=filled, fillcolor="#ccffcc"];
  orchestrator [label="オーケストレーターが統合し review-<n>.md 記録\n(PR か課題にも1件のコメントで投稿。vcs が none なら投稿しない)", shape=box];

  read_docs -> get_diff -> scope -> check_missing;
  check_missing -> write_finding [label="未達あり"];
  check_missing -> check_deviation [label="なし"];
  check_deviation -> write_finding [label="逸脱あり"];
  check_deviation -> verify [label="なし(裏取りへ)"];
  write_finding -> classify -> more;
  verify -> more;
  more -> scope [label="残りあり"];
  more -> zero_findings [label="なし"];
  zero_findings -> report;
  report -> orchestrator;
}
```

## fixing-review-findings

```dot
digraph fixing_review_findings {
  rankdir=TB;
  node [fontname="sans-serif"];

  findings [label="review-<n>.md の\n所見を一覧化", shape=box];
  verify [label="review フェーズの所見はすべて直す。\n再レビューは critical/high を直し、\nmedium/low は直さない。\n直す所見は技術的に検証し、\n所見ごとに採否と理由を記録する\n(必要なら読み取り調査の単位にする)", shape=box];
  valid [label="採否は?", shape=diamond];
  dispatch [label="修正の単位を始める\n(fix-mode の (b): 所見+根拠+提案+対象ファイル)", shape=box];
  rebut [label="不採用の critical/high:\n反論を記録\n(修正しない)\n反論済み一覧に追記", shape=box, style=filled, fillcolor="#ffe0b3"];
  defer [label="不採用の medium/low:\n「→ 採否: 不採用」の行だけを残し\ntriage へ持ち越す", shape=box, style=filled, fillcolor="#ffe0b3"];
  record_attempt [label="record-attempt fix-loop --slug <slug>\n(1 サイクルの修正がすべて返った時点で 1 回。\n上限なし。4 ラウンド以上は 2 ラウンドごとに\n「行き詰まりの打開」の新しい単位)", shape=box];
  regress [label="running-regression-tests で\n回帰全体を再実行", shape=box];
  push [label="git push で\nPRブランチを最新化し、\n対応・反論・再主張を\n1件のコメントで報告\n(再レビューの diff には影響しない)", shape=box, style=filled, fillcolor="#d9e8ff"];
  rereview [label="観点を選び直して再レビューの単位を始める\n(reviewing-diffs)\n反論済み一覧は契約に載せない\nreview-<n+1>.md 作成", shape=box];
  remaining [label="採用した所見が\nすべて直り、採否が未決の\ncritical/high が無いか?\n(反論済み一覧は除く。\n新根拠の再主張は未決に戻す)", shape=diamond];
  passgate [label="pass-gate fix-loop --slug <slug>\n(E2E レポートなどのコミットの後、\nループの最後に1回)", shape=box, style=filled, fillcolor="#ccffcc"];
  triage [label="triageフェーズへ\n(不採用の medium/low はここで)", shape=ellipse, style=filled, fillcolor="#ccffcc"];
  skip [label="所見が重大度によらず最初から0件\n=> skip-phase fix-loop --slug <slug>\n(orchestrating-runs 本文の\nfix-loop をスキップする規則)", shape=ellipse, style=filled, fillcolor="#ccffcc"];

  findings -> verify -> valid;
  valid -> dispatch [label="採用"];
  valid -> rebut [label="不採用\n(critical/high)"];
  valid -> defer [label="不採用\n(medium/low)"];
  dispatch -> record_attempt;
  record_attempt -> regress;
  regress -> push -> rereview -> remaining;
  remaining -> verify [label="残りあり"];
  remaining -> passgate [label="Yes"];
  rebut -> regress;
  defer -> remaining;
  passgate -> triage;

  findings -> skip [style=dashed, label="そもそも0件なら\n本スキル自体不発動"];
}
```

## filing-followup-issues

```dot
digraph filing_followup_issues {
  rankdir=TB;
  node [fontname="sans-serif"];

  read_report [label="reports/review-<n>.md の\nfix-loop で不採用にした\nmedium/low 所見を抽出", shape=box];
  any [label="対象の所見が\n1件以上あるか?", shape=diamond];
  judge [label="所見ごとに起票の基準に照らす\n(後で直す価値があるか。\n人に聞かない)", shape=diamond];
  skip [label="review-<n>.md に\n「→ 見送り: <理由>」を追記\n(持続層へは finalize が写す)", shape=box];
  for_each [label="起票対象ごとに処理\n(同じ箇所か原因の所見は1件にまとめる)", shape=box];
  mode [label="ticket?", shape=diamond];
  find_template [label="「テンプレートを探す」で\nテンプレートの一覧を得る", shape=box];
  select_template [label="所見の種類に最も合う\nテンプレートを選択\n(なければ intent 草案の形の\n既定書式)", shape=box];
  dup_check [label="「似た課題を探す」で\n重複確認", shape=box];
  dup_found [label="重複あり?", shape=diamond];
  decide_dup [label="新規・集約・見送りを決める", shape=diamond];
  aggregate [label="既存の課題に所見をコメントし\nreview-<n>.md に番号を追記", shape=box];
  create [label="「課題を起票する」\n(テンプレート項目を最大限埋める。\n本文に <!-- codiel:generated -->)", shape=box];
  record [label="review-<n>.md に Issue 番号追記\n+ PR にフォローアップをコメント", shape=box];
  draft_local [label="docs/intents/ に status: proposed の\nintent 草案を書く\n(intent-writing.md に従う)", shape=box];
  record_local [label="review-<n>.md に草案パスを追記", shape=box];
  more [label="未処理の起票対象が\n残っているか?", shape=diamond];
  complete [label="codiel-state complete-phase triage --slug <slug>", shape=box, style=filled, fillcolor="#ccffcc"];
  adjust [label="adjust-start で adjust に入る\n(人が終わりを告げるまで finalize へ進まない)", shape=ellipse, style=filled, fillcolor="#fff2cc"];
  finalize [label="finalize へ進む", shape=ellipse, style=filled, fillcolor="#ccffcc"];

  read_report -> any;
  any -> judge [label="Yes"];
  any -> complete [label="No: 0件"];
  judge -> for_each [label="当たる"];
  judge -> skip [label="当たらない"];
  skip -> more;
  for_each -> mode;
  mode -> find_template [label="none 以外"];
  mode -> draft_local [label="none"];
  find_template -> select_template -> dup_check -> dup_found;
  dup_found -> decide_dup [label="あり"];
  dup_found -> create [label="なし"];
  decide_dup -> create [label="新規"];
  decide_dup -> aggregate [label="集約"];
  decide_dup -> skip [label="見送り"];
  aggregate -> more;
  more -> judge [label="未判定の所見あり"];
  create -> record -> more;
  draft_local -> record_local -> more;
  more -> for_each [label="残りあり"];
  more -> complete [label="なし"];
  complete -> adjust [label="adjustEnabled が false の run を除く"];
  complete -> finalize [label="adjustEnabled が false"];
}
```

## orchestrating-runs

```dot
digraph codiel_run {
  rankdir=TB;
  node [fontname="sans-serif"];

  start [label="/codiel:run [--workflow]\n[<Issue番号> | <IssueのURL> | <intentパス> | <やりたいこと>]\n[<規模や起票の指定>]", shape=ellipse];
  docexit [label="ユーザーの入力や頼みが無く\nClaude の判断で起動し、\n引数が無いか自由記述で、\n依頼が文書だけ?", shape=diamond];
  docdone [label="run を作らずに抜け、\n文書を直接直す", shape=ellipse];
  precheck [label="前提チェック\nC + D / check-intent-env", shape=box];
  sync [label="結末の同期(awaiting_outcome の run に\nrecord-outcome を記録。\nreferences/outcome-sync.md。PR があれば PR の状態、\n無ければ git の履歴で判定。\n取り込みを確かめられないときは未確定のまま次の同期で判定し直す。\n取り込んだ run の課題を閉じる)", shape=box];
  resolve [label="run を解決\n(引数の frontmatter run /\n未完了 run の走査)", shape=diamond];
  resume [label="未完了の run を再開\n(state.phase から続行。\nticket・vcs を再判定し set-integration)", shape=box];
  reopen [label="止まった run を再開\ncodiel-state reopen --slug <slug>\n--to <フェーズ>(戻したフェーズを pending にする)", shape=box];

  intent [label="[intent]\nオーケストレーター本体\n+capturing-intent の手順\n(振る舞いと規模を自分で決める。\n終え方と Issue 起票は依頼に従う)", shape=box];
  intent_init [label="codiel-state init --slug <slug>\n--intent <パス> --ticket <値> --vcs <値>\n--scale <standard|light> ...\n(続行で run ブランチが無ければ git switch -c codiel/<slug>)", shape=box];
  discuss [label="[discuss]\nオーケストレーターが agenda.md を書き、\n進行する+ユーザー", shape=box, style=filled, fillcolor="#e6f2ff"];
  workflow [label="[workflow]\nサブ intent ごとに、design から pr フェーズまでを\nWorkflow で並列に進め、親ブランチへ入れる\n(references/phase-workflow.md)", shape=box, style=filled, fillcolor="#e6f2ff"];
  design [label="[design]\nオーケストレーターが design.md を書く\n+レビュー 1 回と指摘の反映\n(承認は待たない)", shape=box];
  behavior [label="TOBE に観測可能な\n振る舞いの変化があるか、\n既存のテストの変更か、\n振る舞いを固定するテストの追加が要るか?\n(オーケストレーターが判定し、\n無ければ理由を記録)", shape=diamond];
  testspec [label="[test-spec]\n仕様のディレクトリの同定は自分で行い、\nspec.md / cases.md を書く単位を始める\n(委譲したら待ちを記録し、待つ間に dev-plan を書く。\n全仕様が揃ったらゲートの前に1回だけ\nレビューして、採った指摘を直す)", shape=box];
  devplan [label="[dev-plan]\nオーケストレーターが書く\n(dev-plan.md。触るファイル・前提ステップ・\n通すテスト・環境準備・生成物)", shape=box];
  testcode [label="[test-code]\n仕様のディレクトリごとに worktree で\nテストコードを書き Red を確認\n(順にマージし、全件のマージ後に\n差分を1回だけレビューして、\n採った指摘を直す)", shape=box];
  waves [label="codiel-state waves で\nwave(依存の無いステップの最大4件の\n並列グループ)に分ける", shape=note];
  implement [label="[implement]\nwave ごとに worktree で並列実装\n(通すテストを Green にする。\nE2E も含む。wave のマージ後に\nrun ブランチで通すテストを実行。\n全 wave の後に保守性のレビューを1回行い、\n採った指摘を直して通すテストを再実行)", shape=box];
  testloop [label="[test-loop]\n記録された全テストと test コマンドの回帰を確認\n(units/ と test コマンドは自分で、e2e/ は実行の単位)\nNG は worktree で修正\n(broken は原因がテスト側なら保護を外して直し、\nプロダクト側なら NG、決められなければ人に聞く)", shape=box];
  intentsync [label="[intent-sync]\nオーケストレーターが書く\n(決まった振る舞いと実装方針などの変更を\nintent 文書へ反映。持続層と\n設計資料 docs/intents/design/ を更新。\nbasicDesignDir の下に成果物があれば\n成果物の側を更新)", shape=box];
  pr [label="[pr]\ncodiel ラベルを確かめ(無ければ作る)、\npush して PR を作る\n(vcs が none なら state に記録するだけ)", shape=box];
  review [label="[review]\napplication+doc/security の観点で\nレビューの単位(並列に進めてよい)\n(PR か課題にも1件のコメントで投稿)", shape=box];
  fixloop [label="[fix-loop]\n修正・再レビューは作業の単位、回帰は\nunits/ を自分で・e2e/ は実行の単位", shape=box];
  triage [label="[triage]\nfix-loop で不採用にした medium/low を、\nfiling-followup-issues が基準で起票か見送りか決める\n(Issue 起票 / ticket が none なら intent 草案)", shape=box];
  adjust [label="[adjust]\n人と AI が run の規則に縛られずに会話し、\n修正や Issue の起票をする。\ntriage の後は人が終わりを告げるまで待つ。\n割り込みでは作成済みの成果物を直し終えたら戻る\n(adjust-start で入り adjust-end で出る)", shape=box, style=filled, fillcolor="#fff2cc"];
  finalize [label="[finalize]\nTOBE の振る舞いごとに達成/未達/要確認を\n判定し status を決める", shape=box];

  human [label="人の判断待ち(awaiting_human)\n決めずに返った単位などは先にアドバイザーへ\n相談し、記録に無い問いだけを聞く\nmark-ask <フェーズ> の後に AskUserQuestion\n(選択肢に「中止」を入れる)", shape=box, style=filled, fillcolor="#fff2cc"];
  stopped [label="run 停止", shape=box, style=filled, fillcolor="#ffcccc"];
  outcome [label="run 完了\n(awaiting_outcome)\n次回起動時に結末の同期", shape=ellipse];
  intentonly [label="run 完了\n(intent-only。close --reason intent-only)", shape=ellipse];

  start -> docexit;
  docexit -> docdone [label="yes"];
  docexit -> precheck [label="no"];
  precheck -> sync -> resolve;
  resolve -> resume [label="未完了 run あり"];
  resolve -> reopen [label="stopped /\nPR 待ち(PR が開いている間は adjust へ)/\nintent だけの run"];
  resolve -> intent [label="なし(新規)"];
  resume -> intent [label="intent フェーズ以降を継続"];
  reopen -> intent [label="戻り先のフェーズから継続"];

  intent -> intent_init [label="承認を待たずに進む"];
  intent_init -> discuss [label="続行"];
  intent_init -> intentonly [label="intent-only"];
  discuss -> design [label="合意記録+complete-phase\n(標準の run)"];
  discuss -> workflow [label="合意記録+complete-phase\n(mode が workflow の run)"];
  workflow -> workflow [label="サイクル\n(実装の Workflow → レビューと修正の Workflow\n→ 相談と人への確認 → 親ブランチへのマージ)"];
  workflow -> testloop [label="全サブがマージ済み\npass-gate workflow\n(design から implement までは SKIPPED)"];
  design -> behavior [label="pass-gate design"];
  behavior -> testspec [label="あり"];
  behavior -> devplan [label="なし\nskip-phase test-spec"];
  testspec -> devplan [label="同定の一覧を渡す"];
  devplan -> testcode [label="dev-plan と test-spec の\n両方 pass-gate"];
  devplan -> waves [label="test-spec を飛ばした run\npass-gate dev-plan と文書のコミットの後に\nskip-phase test-code"];
  testcode -> waves [label="pass-gate test-code"];
  waves -> implement;
  implement -> testloop [label="全 wave 完了と保守性のレビュー\npass-gate implement"];
  testloop -> testloop [label="NG(worktree で修正)\nrecord-attempt"];
  testloop -> intentsync [label="全テスト green\npass-gate test-loop"];
  intentsync -> pr [label="pass-gate intent-sync"];
  pr -> review;
  review -> fixloop [label="所見あり"];
  review -> triage [label="所見が重大度によらず0件\nskip-phase fix-loop"];
  fixloop -> fixloop [label="record-attempt\n(再レビューで残あり)"];
  fixloop -> triage [label="採用した所見がすべて直り、\n未決の critical/high なし\npass-gate fix-loop"];
  triage -> adjust [label="adjust-start\n(adjustEnabled が false の run を除く)"];
  triage -> finalize [label="adjustEnabled が false"];
  adjust -> finalize [label="triage の後の adjust\nadjust-end"];
  adjust -> { intent discuss workflow design testspec devplan testcode implement testloop intentsync pr review fixloop triage } [label="割り込みの adjust\nadjust-end で割り込む前の続きへ", style=dashed];
  finalize -> outcome;
  outcome -> adjust [label="PR が開いている間\nreopen --to adjust", style=dashed];
  { intent discuss workflow design testspec devplan testcode implement testloop intentsync pr review fixloop triage } -> adjust [label="ユーザーの発言で割り込み\n(adjust-start)", style=dashed];

  { discuss workflow design testspec devplan testcode implement testloop intentsync pr review fixloop triage finalize } -> human [label="人の判断が要る場面\n(決めずに返った単位など)", style=dashed];
  human -> stopped [label="「中止」の答え\n(stop --reason ask-aborted)"];
  human -> { discuss workflow design testspec devplan testcode implement testloop intentsync pr review fixloop triage finalize } [label="続ける答え\n(resume で元のフェーズに戻る)", style=dashed];
}
```
