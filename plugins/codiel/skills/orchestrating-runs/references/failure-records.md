# 失敗の記録の書き残し

run の中で下表の条件に1回当たるごとに失敗の記録を1件書き残す(STOP を誤検知と裁定したときは `record_outcome` の `false-positive` に残るため書かない)。

| 条件 | 書く時点 |
| --- | --- |
| 人が Raguel の STOP を妥当と裁定した | `stop --reason raguel-stop` の直後(carry-over で「修正して再提出」を選んだときは `resume` の直後) |
| `record_outcome(incident)` を記録した | 記録の直後 |
| review で設計時に想定していなかった仕様漏れ・考慮漏れが見つかった | fix-loop の `pass-gate` の後 |

## 手元の記録

- `.codiel/runs/<slug>/try-<n>/reports/failure-records.md`(無ければ先頭行 `# 失敗の記録(<slug> try-<n>)` で新規作成。コミットしない)に追記する。incident では対象 run の `codiel-state get --slug <slug>` が返す `statePath` と同じディレクトリの `reports/failure-records.md` に追記し(`get --active` は終端 run を返さないため使わない)、末尾に `- 由来: incident` を付け `- 写し先:` は付けない。
- `mode` が `workflow` の run では、同じ slug の全 try の `subs/<サブ>/reports/failure-records.md` と `subs/<サブ>/archive/*/reports/failure-records.md` も、同じ slug の `reports/failure-records.md` として読み、写す。`- 写し先:` は、エントリのある元のファイルに書く。領域が決まらないときの `domains` の先頭は、親 intent のものを使い、親の `domains` が空なら、サブの登録の順で最初に `domains` を持つ intent のものを使う。
- エントリの書式は `<plugin-root>/references/intent-format.md` の「失敗の記録」に従う(`### <タイトル>` から次の見出しまで)。見出しと `mistake` の両方が一致する既存エントリが手元の記録にあれば追加せず、既存エントリは `- 写し先:` の追加・更新以外で書き換えない(旧 `reports/gotcha-candidates.md` は扱わない)。
- 以下のどちらかに当たるエントリを「未写し」とする(`写さない(<理由>)` は人が選んだ印として保ち、集め直さない)。
  - `- 写し先:` の行が無い。
  - `- 写し先: <領域ファイルのパス>(<slug>, <コミット>)` があるが、`<コミット>` が `state.baseBranch` と現在の HEAD のどちらの祖先でもなく(`git merge-base --is-ancestor <コミット> <ref>` が両方非ゼロ、またはコミット不明)、かつ `<slug>` の最新 try の `status`(`codiel-state get --slug <slug>`)が `completed` でも `awaiting_outcome` でもない。
- 領域ファイルへ写してそのコミットが完了した後に(intent-sync はゲート通過後のコミット後、finalize は intent 更新コミット後)、完全な SHA(`git rev-parse HEAD`)で `- 写し先: <領域ファイルのパス>(<写した run の slug>, <コミット>)` を追記または上書きする。

## 持続層への写し

- intent-sync(`syncing-intents` の `references/persistent-layer.md` の手順3):
  - 同じ slug の全 try の `reports/failure-records.md` から未写しのエントリを集め、`references/phase-intent-sync.md` で決めた取り込み先領域へ写す(取り込みを行わないときは写さない)。
  - 加えて Glob と Read で `.codiel/runs/*/try-*/reports/failure-records.md` から `- 由来: incident` を持つ未写しのエントリを集め(`get` や `git merge-base` が失敗したものは未写し扱い)、`task` と `mistake` に合う既存の `docs/intents/domains/*.md` を1つ選んで写す(今の run の取り込み先でなくてよく、選べなければ手元に残して結果レポートに理由を添えて一覧する)。
  - 写した領域ファイルはすべて intent-sync の `evaluate_design` の `paths` と通過直後のコミットに含め、コミット後に元の手元の記録へ `写し先` を書く。
- finalize:
  - 同じ slug の全 try の `reports/failure-records.md` から未写しのエントリを集め、`steps/intent-sync/report.md` の `取り込み:` にある領域ファイルへ写し(無ければ手元に残す)、`references/phase-finalize.md` の手順5のコミットに含める。
- 領域ファイルの選び方と書き方:
  - `task` と `mistake` が関わる領域を1つ選ぶ(決まらなければ取り込み先のうち intent の `domains` 先頭を選ぶ)。
  - 領域ファイルの `## 失敗の記録`(無ければ `intent-format.md` の位置に作成。旧 `## GOTCHAS 候補` は無視する)に見出しと `mistake` が同じエントリが既にあれば本文は足さず手元の記録に `写し先` だけを書き、無ければ `- 由来:` と `- 写し先:` を除いた全文を末尾に追記する。

## 一覧

- finalize の結果レポートには、この try の全エントリと前の try の未写しエントリについて、タイトル・`写し先` の値(未写しは「未」と理由: 取り込み未実施 / 領域選定不能 / 人が写さないと決定)・手元の記録のパスを一覧する(無ければ「なし」。`stop` 時は本文 §2.4 と `references/stop-cleanup.md` に従う)。
- incident を記録した outcome 同期の報告には、タイトルと手元の記録のパスを一覧し「次の intent-sync で写す」と添える。
