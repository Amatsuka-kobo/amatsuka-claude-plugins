# test-loop の運転

`start-phase test-loop` の直後に読む。worktree と単位の並べ方は `references/delegation-env.md` に従う。回帰の判定は `running-regression-tests`、修正は `fixing-failures` が定める。

test-loop はテストを書く手順を持たない。記録された全テストの回帰の確認と修正を、全件が通るまで繰り返す。

1. `<testsDir>/**/spec.md` の `tests` に記録された全テストと、プロジェクトの test コマンドを実行する。影響の有無で絞らない。
   - プロジェクトの test コマンドと、ID が `units/` で始まる仕様のディレクトリは、オーケストレーターが run ブランチ上で直列に実行する。
   - ID が `e2e/` で始まる仕様のディレクトリは、ディレクトリごとに 1 回の実行の単位にし、出力を `references/e2e.md` の置き場へ出す。
2. 判定が出ないもの(broken)はテストの欠陥の疑いとし、判定が出て期待と違うもの(NG)はプロダクトのバグとする。理由が環境にある失敗は broken にも NG にも数えず、`references/delegation-env.md` の環境の失敗として扱う。
3. NG は仕様のディレクトリごとにまとめ、`step-add --kind test-loop --id <ID>` で `testLoop.units` に登録し、worktree(名前は `test-loop-<k>`)で修正の単位を進める。
   - worktree を作った後で、`step-update --slug <slug> --kind test-loop --id <ID> --status running --worktree <repoRoot 相対のパス> --branch <ブランチ名> --base <worktree を作った HEAD>` を 1 回だけ実行する。修正の単位が終わったら、報告を `steps/test-loop-<k>/report.md` に書いてから `--status reviewing --report <report.md のパス>` にし、run ブランチへマージした後で `--status merged --head <worktree のブランチの HEAD>` で記録する。マージが衝突したら `git merge --abort` し、`--status failed` にする。残りのマージが済んだ後、worktree を後始末し、`--status pending` で戻してから新しい HEAD で作り直してやり直す。
   - 前の巡で `merged` になった要素は、次の巡で登録し直す(k は変わらない)。
   - brief と report は `steps/test-loop-<k>/` に置き、登録し直しても同じディレクトリに書き直す。
   - 修正の単位の契約には、失敗した仕様のディレクトリの最新のレポートの絶対パスを渡す(`references/e2e.md`)。
4. どの仕様のディレクトリにも属さない失敗(プロジェクトの test コマンドだけが見つけた失敗)は、run ブランチ上で直列に修正の単位を進める。報告は `steps/test-loop-project/report.md` に書き、次の巡でも同じ置き場に書き直す。
5. broken はテストが保護されているので、`mark-ask test-loop --kind confirm` の後に人に確かめてから直す。直す単位の書き込みは ask になり、人が承認する。
6. 要素のドメインは、ID が `units/<パス>` のとき、そのパスがドメインマップのどのドメインの glob に収まるかで決め、`step-add --domain` で渡す。E2E の ID と、1 つのドメインに決まらないものには境界を課さない。

## 試行の数え方

- 修正の 1 巡(修正・マージ・全体の再実行)ごとに、全体の再実行の後で `record-attempt test-loop --slug <slug>` を 1 回呼ぶ。修正の単位を 1 つも始めなかった巡は数えない。これから出す修正のラウンドは、記録された回数 + 1 である。`record-attempt` はオーケストレーターだけが呼ぶ。
- `record-attempt` は回数を数えるためだけに呼び、修正のループに上限は無い。1 巡を 1 ラウンドと数える。
- 1〜3 ラウンドは、同じ作業者が文脈を保ったまま続ける。委譲したときは同じ委譲先を続投させる。
- 4 ラウンド以上は、2 ラウンドごとに(4・5、6・7、…)、作業内容を「行き詰まりの打開」と明記した新しい単位にする。委譲するときの委譲先の選び方は運用方針に任せる。自分で作業するときは、新しい単位に移るたびに、それまでの修正の方針を捨てて原因の調べ直しから始める。
