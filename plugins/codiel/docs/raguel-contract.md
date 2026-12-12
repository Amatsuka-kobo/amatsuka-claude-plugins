# codiel と Raguel の契約

codiel の run が Raguel(`raguel-mcp`)に評価を頼み、結果を記録から読み戻すときの取り決めの正本である。codiel の `codiel-state` は `raguel-mcp` の src を import しない。両者が同じ形を独立に実装し、2 者比較テストで一致を確かめる。この文書を変えるときは `format-change-checklist.md` の「Raguel との契約」に従う。

以下、`R/` は `plugins/codiel/raguel-mcp/src/`、`C/` は `plugins/codiel/src/` を指す。

## 1. フェーズの表

Raguel は codiel のゲート付きフェーズを定数として持つ(`R/codiel/phases.ts` の `GATED_PHASES`)。値は codiel の `STAGES`・`GATED`(`C/codiel-state.ts`)と同じである。

| フェーズ | ステージ番号 | kind | ツール |
| --- | --- | --- | --- |
| intent | 0 | decision | evaluate_decision |
| workflow | 2 | code | evaluate_code |
| design | 3 | design | evaluate_design |
| test-spec | 4 | plan | evaluate_plan |
| dev-plan | 4 | plan | evaluate_plan |
| test-code | 5 | code | evaluate_code |
| implement | 6 | code | evaluate_code |
| test-loop | 7 | code | evaluate_code |
| intent-sync | 8 | design | evaluate_design |
| fix-loop | 11 | code | evaluate_code |

- ステージ番号は `STAGES` の添字で、ゲートの無いステージ(discuss・pr・review・triage・adjust・finalize)も数える。
- workflow は、親 intent をサブ intent に分けて進める run(state の `mode` が `workflow`)だけが評価する。標準の run では `init` が `SKIPPED` で通し、Raguel は評価を受けない。
- evaluate_* は `phase` を必須で受ける。表の kind とツールが合わなければ入力の誤り(isError)になる。
- あるフェーズの前フェーズは、ステージ番号がそれより小さいゲート付きフェーズすべてである。test-spec と dev-plan は同じステージなので、互いに前フェーズにならない。
- attempt の番号と再提出の比較は、run とフェーズの組ごとに扱う。

## 2. ケースファイルの配置と置き場の解決

### 配置

```
<casesDir>/
  cases/<projectId>/
    evaluations.jsonl                     評価の索引
    outcomes.jsonl                        裁定の記録
    <runId>/<phase>/attempt-NN/
      subject.json  submission.txt  00-synthesis.json  01-rules.json
      06-precedents.json  07-context.json(Jev を使ったときだけ)
      submission-digest.json  verdict.json
  precedents/<projectId>/
    index.json
    <id>.json
```

`01-rules.json` は `findings` に加えて、Jev の調整の前の ask 以上の ruleId の列を `askRuleIdsBeforeJudge` として持つ。再提出の比較で今回側(Jev の前)と前回側を同じ基準にそろえるためのキーで、変更前のケースファイルには無い(無ければ `findings` の ask 以上を読む)。あわせて、ask 以上の所見の記録の列を `askFindings` として持つ。各要素は `{ruleId, fingerprint, origin}` で、`origin` は Jev の前のルール層の所見なら `rule`、Jev が作った所見(`judge/*` と、Jev が足した ruleId の所見)なら `judge` である。指紋はルール ID・パスと同一性の元の sha256 の hex である。同一性の元は、位置に依らない鍵(`evidence.key`)、所見の行の全文(行番号を持つ所見。抜粋の 300 文字の切り詰めの影響を受けない)、行番号を外した抜粋の順に選び、どれも無い所見はルール ID とパスだけで作る(件数や確率を含む message は使わない)。指紋はルール層が集約の前の所見ごとに作り、同じ指紋が重なるときは出現の順に番号を付けて区別する。集約した所見は、まとめた全件の指紋を `evidence.fingerprints` に持つ。`common/resubmission-loop` 自身は記録しない。再提出の比較は、`rule` の指紋が 1 つでも今回のルール層から消えていれば修正ありとみなし、`rule` が無く `judge` だけを持つ前回は、Jev に問えるときは修正ありとみなして対処の有無を Jev に問い、Jev に問えない(鍵が無い)ときは修正なしとみなして比べる。`rule` には、Jev の前に出て Jev の後も ask 以上で残った所見だけを記録する。集約した所見は、抜粋の区切りごとに指紋を作る。`askFindings` の無い古いケースファイルは `askRuleIdsBeforeJudge` で比べる。pass-gate は `01-rules.json` を読まない。

既知の証拠ファイルの名前は 12 件に固定される(`R/casefile/store.ts` の `EVIDENCE_FILES`)。`02-weight.json`・`03-adversarial.md`・`04-steelman.md`・`05-crosscheck.md`・`08-meta.md` は新しい評価では書かないが、改竄の検査では既知として扱う。変更前に通したフェーズのケースファイルが、改竄とみなされないようにするためである。`verdict.json` は証拠の 12 件に含まれず、その `evidence` の列と `chainHead` が、書かれた証拠を束ねる。attempt の番号は run とフェーズの組ごとに 1 から振り、ディレクトリ名の `NN` は 2 桁で、並べるときは数値で比べる。

### 置き場の解決

`casesDir` は次の順で決め、最初に見つかったものを使う。

1. 環境変数 `RAGUEL_CONFIG` が指す JSON ファイルの `storage.casesDir`。中身は `raguel` の値と同じ形のオブジェクトである。
2. プロジェクトルートの `.codiel/config.json` の `raguel.storage.casesDir`。
3. 既定値 `~/.raguel`。`~` はホームディレクトリに展開する(`R/project/root.ts` の `resolveCasesDir`)。

`RAGUEL_CONFIG` を設定すると、設定は 1 のファイルだけを見て、`.codiel/config.json` の `raguel` は読まない。`config.json` が無いとき、または `raguel` キーが無いときは既定値になる。JSON として読めないとき、`raguel` の値がオブジェクトでないときは読み込みの失敗である。Raguel は YAML を読まない。

### プロジェクトルートと projectId

プロジェクトルートは `.codiel/config.json` を探すディレクトリで、codiel の `findMainRoot`(`C/hooks/lib.ts`)と同じ手順で決める。起点は codiel-state ではコマンドの cwd、Raguel ではサーバーの cwd である。

1. 起点のパスが `/.codiel/worktrees/` を含むなら、最初に現れるその位置より前を返す。git は呼ばず、実体化もしない。
2. 起点から親へたどり、`.codiel` を持つ最初のディレクトリを返す。
3. 見つからなければ起点を返す。

利用者が自分で作った worktree(パスが `/.codiel/worktrees/` を含まないもの)は、メインの作業ツリーへ付け替えない。その worktree が `.codiel` を持てばそこがプロジェクトルートになり、持たなければ起点になる。

projectId は、ケースファイルと判例を束ねるキーである。プロジェクトルートとは別に決める。

- `raguel.storage.projectId` があればそれを使う。
- 無ければ `<名前>-<sha256(共通ディレクトリの実体パス) の先頭 12 文字>` を作る。共通ディレクトリは `git rev-parse --path-format=absolute --git-common-dir` の実体パスである。`<名前>` は、共通ディレクトリの basename が `.git` ならその親の basename、そうでなければ末尾の `.git` を除いた basename である。
- git の管理外では、プロジェクトルートの実体パスで同じ形を作る。

共通ディレクトリだけから決まるので、どの worktree から評価しても同じ値になる。

### testsDir の読み方と E2E のレポートの判定

`testsDir` は、`RAGUEL_CONFIG` を設定したときも、プロジェクトルートの `.codiel/config.json` から読む。読み方は codiel の `readCodielConfig`(`C/codiel-state.ts`)と Raguel の `resolveTestsDir(projectRoot)`(`R/config/paths.ts`)で同じである。

- `config.json` かキーが無ければ既定値 `docs/codiel/tests` を使う。
- 値が文字列でない・空・絶対パス・`..` のセグメントを含むときは不正とし、読み込みの失敗にする。Raguel だけが既定値で動くと、codiel とは別の場所をレポートとみなす。評価から外す範囲がずれるので、既定値には縮退しない。
- 使うときは `./` と末尾の `/` を落とす。`.` はリポジトリ全体を指す。

E2E のレポートは、`testsDir` の配下で、`testsDir` からの相対パスに `reports/` のセグメントを含むファイルである(R24)。判定は codiel の `isE2eReport`(`C/hooks/guard-write.ts`)と Raguel の `isE2eReport(repoRel, testsDir)`(`R/config/paths.ts`)で同じにする。`testsDir` の外にある `reports/` は、名前が同じでもレポートにならない。

Raguel はこの判定を `classifyPath(repoRel, config, testsDir)` で使い、レポートを先に、次に生成物(`code/protected-paths` の `generated`)を判定する。レポートと生成物には `common/secrets` だけを当て、保護パス・重さ・パネル・Jev の入力から外す。レポートだけの差分は変更なしとして PROCEED にし、`code/no-change` を出す。呼び出し側の入力は要らない。

## 3. 記録の形

すべての記録は `schemaVersion: 2` を持つ。

### evaluations.jsonl

評価ごとに 1 行を `appendFileSync` の 1 回の書き込みで追記する。

| フィールド | 内容 |
| --- | --- |
| `schemaVersion` | `2` |
| `evaluationId`・`runId`・`phase`・`kind`・`attempt` | 識別 |
| `casePath` | attempt のディレクトリの絶対パス |
| `verdict` | `PROCEED` / `ASK` / `STOP` |
| `judgeStatus` | 判定の基盤の状態。`ok` のときだけ判例の材料になる |
| `head` | 評価時点の `git rev-parse HEAD`。取れなければ `null` |
| `at` | ISO 8601 |

読めない行は例外にし、上書きしない。索引に evaluationId が無いときの文言は `評価の記録が無い(掃除済みか、存在しない)` で、改竄とは別に扱う(`R/casefile/store.ts` の `NO_EVALUATION_RECORD`)。

### outcomes.jsonl

`record_outcome` が記録したものごとに 1 行を追記する。

| フィールド | 内容 |
| --- | --- |
| `schemaVersion` | `2` |
| `evaluationId`・`runId`・`phase` | 識別 |
| `outcome` | `approved` / `rejected` / `incident` |
| `ruling` | `as-is` / `false-positive` / `revise` / `jev-as-is` / `jev-revise`。無ければ `null` |
| `notes` | 任意 |
| `precedentId` | 作った判例の id。無ければ `null` |
| `at` | ISO 8601 |

同じ evaluationId に複数の行があれば、後の行を正とする。

### verdict.json

| フィールド | 内容 |
| --- | --- |
| `schemaVersion` | `2` |
| `evaluationId`・`runId`・`phase`・`kind`・`attempt` | 識別 |
| `verdict`・`judgeStatus`・`degradedReasons` | 判定 |
| `findings`・`reasons` | 判定の中身 |
| `subject` | `subject.json` と同じ内容 |
| `policy` | `{ configHash, configSource, version: 2, buildVersion }`。`protectedPaths` は含まない |
| `at` | ISO 8601 |
| `prevChainHead` | 同じ run・同じフェーズの 1 つ前の attempt の `chainHead`。無ければ `null` |
| `evidence` | 既知の証拠ファイルの `{ name, sha256 }` の列 |
| `chainHead` | 改竄の検出に使うハッシュチェーンの先頭 |

`configSource` は `env:<パス>`・`cwd:<config.json の絶対パス>`・`defaults` のどれかである。

### subject.json

```jsonc
{
  "repoPath": "/abs/path/to/repo",
  "head": "<40 桁のコミット。git の管理外なら null>",
  "base": "<40 桁のコミット>",        // evaluate_code だけ
  "paths": ["src/a.ts"],               // 指定があったときだけ
  "files": [{ "path": "src/a.ts", "sha256": "<64 桁。削除は null>", "isNew": false }]
}
```

- evaluate_code の `files` は差分に現れたファイルで、`sha256` は HEAD の blob の内容の sha256 である。
- evaluate_plan・evaluate_design の `files` は読んだファイルで、`sha256` は読んだバイト列の sha256 である。pass-gate の検査 9 が、この値と現在のファイルを比べる。
- evaluate_decision は `files` を空にし、`contentSha256` に本文の sha256 を持つ。

### run の state の `rewoundEvaluations`

Raguel が codiel の run の state を読む唯一の場所である。codiel-state がフェーズを戻すとき(`reopen` と `adjust-end` の rewind)に、戻すフェーズの evaluationId を、run の state(`<プロジェクトルート>/.codiel/runs/<slug>/state.json`)の `rewoundEvaluations`(文字列の配列)へ足す。足すのは、評価の索引にある、この run ID の行のうち戻すフェーズのものである。索引とケースファイルの記録は消さない。

Raguel は、`common/resubmission-loop` が比べる相手(同じ run・フェーズの過去の attempt)から、`rewoundEvaluations` に挙がった評価を外す(`R/casefile/store.ts` の `readPriorAttempts` の除外)。戻した後のフェーズは、戻した時点の HEAD を起点にする新しい評価なので、戻す前に承認した評価と似た提出でも、再提出として ASK にしないためである(1.3 設計書の 8章 S5)。

- Raguel が読むのは、この 1 つのキーだけである(`R/codiel/runState.ts`)。run ID が slug の形(`[a-z0-9]+(-[a-z0-9]+)*`)でないとき、state が無いとき、読めないとき、キーが無いときは、空として扱い、評価は止めない。サブの run ID(`<slug>.s<k>`)は slug の形でないので、サブの評価は対象にならない。
- state は codiel-state だけが書く。hook が state への書き込みを止めるので、オーケストレーターの申告に頼らずに済む。hook は誤操作を止める安全網で、意図的な回避は防がない。この記録で外れるのは `common/resubmission-loop` の比べる相手だけで、ゲート(pass-gate の検査)は外れない。
- この読み書きは 2 者比較のテストを持たず、`R/codiel/__test__/runState.test.ts`(読み)と `C/__test__/codiel-state.reopen.test.ts`(書き)が別々に確かめる。キーの名前か値の形を変えたら、両方と、配線の `R/core/pipeline.ts`、`R/core/__test__/pipeline.golden.test.ts` を同じコミットで追随させる。

## 4. 裁定の組み合わせ

`record_outcome` の `ruling` は、フェーズのゲートでの人の裁定を表す。無いときは run 全体の結末(PR のマージ・却下・incident)を表す。受け付ける組み合わせは次のとおりで、ほかは `recorded: false` と理由で返す。

| ruling | outcome | 受け付ける評価 | 判例 |
| --- | --- | --- | --- |
| `as-is` | approved | verdict が ASK | judgeStatus が ok のときだけ作る |
| `false-positive` | approved | verdict が ASK か STOP で、`casefile/tampered` の所見を持たない | 作る。`notes` が必須。所見の指紋を抑止に書き写す |
| `revise` | rejected | verdict が ASK か STOP | judgeStatus が ok のときだけ作る |
| `jev-as-is` | approved | verdict が ASK で、まだ裁定が記録されておらず、judgeStatus が degraded でなく、人が裁定するルール(`common/resubmission-loop`・`code/test-deletion`・`code/unsafe-exec`・`common/injection-marker`)の ask 以上の所見を持たない。`ask_jev` がその評価に残した、Jev の呼び出しの失敗を除く最初の記録で、Jev が `as-is` を選んでいる | 作らない |
| `jev-revise` | rejected | `jev-as-is` と同じ。ただし最初の記録で Jev が `revise` を選んでいる | 作らない |
| なし | approved / rejected / incident | すべて | judgeStatus が ok のときだけ作る |

- 裁定はすべて `outcomes.jsonl` に書く。判例を作らない組み合わせも記録は残り、pass-gate がそれを読む。
- `casefile/tampered` の STOP は覆せない。改竄は成果物の懸念ではなく、記録の信頼の問題だからである。
- 再提出の比較(`common/resubmission-loop`)から外れるのは、`as-is`・`false-positive`・`jev-as-is` の裁定を持つ attempt だけである。`revise` と `jev-revise` は「直して再提出せよ」の指示なので、比較の相手に残る。
- `false-positive` の裁定は、その評価の ask 以上の所見のうち、Jev の前のルール層に出て、値の鍵(`evidence.key`)か、ファイルのパスと空でない抜粋を持つ所見の指紋を、プロジェクトのケースファイルの置き場の `suppressions.jsonl` に書き写す。裁定の記録(`outcomes.jsonl`)の後に書く。以後このプロジェクトの評価では、`outcomes.jsonl` に残るその評価の最新の裁定が `false-positive` でない行を除いて使い(裁定の行が保存期間で消えても抑止は残る)、指紋が一致した所見を info に下げ、応答の `reasons` に `suppressed:` の行を足す。集約した所見は、抜粋の区切りごとの指紋がすべて一致し、件数が指紋の数を超えないときだけ下げる。Jev の所見、証拠の無い所見(`code/max-diff-lines` など)、パスの無い所見(plan・design・decision の所見の多く)、鍵の無い `common/secrets` の所見、`casefile/tampered` は抑止しない。鍵を持つ `common/secrets` の所見は値だけで指紋を作るので、同じ値は別のファイルでも抑止される。誤った裁定で抑止された秘密情報は、review フェーズの `security` の観点で拾う。抑止の記録は、各行が前の行のハッシュ(`prev`)と自分のハッシュ(`hash`)を持つ鎖である(ケースファイルのハッシュチェーンと同じ方式)。読むときに鎖を確かめ、行の書き換え・削除・差し込みで鎖が切れていたら、抑止を 1 件も使わずに判定し、info の所見 `casefile/suppressions-tampered` と `reasons` の `suppressions-tampered:` の行で示す。署名の無い行(手で足した行や、鎖の形になる前の記録)は使わない。同じ文面の違反が増えた分は、指紋の出現の順の番号で区別するので、裁定のときに見た件数を超えて下げない。抑止は保存期間の整理の対象にせず、取り消すまで残る。取り消しは `retire_suppression`(evaluationId か fingerprint)で取り消しの行を鎖に足して行い、一覧は `list_suppressions` で見る。鎖が切れたときや署名の無い行を取り込むときは `repair_suppressions` で鎖を作り直す(どれも保守用で、codiel の run からは呼ばない)。鎖は鍵を持たず、方式はコードに書かれているので、守れるのは偶発の編集と、方式を知らない人の手での編集である。鎖を作り直せる人の改竄と、末尾の行の削除は見つけられない(末尾の取り消しの行を消すと、取り消した抑止が戻る)。置き場はリポジトリの外のケースファイルの置き場で、PR の差分からは書き換えられない。鎖が切れていると、`record_outcome` と `retire_suppression` の応答に `warning` を付け、評価の `reasons` に `suppressions-tampered:` の行を足す。署名の無い行があると、`reasons` に `suppressions-unsigned:` の行を足す。
- 応答は `{ recorded, precedentId, suppressed, reason? }` で、判例を作らなければ `precedentId` は `null` である。`suppressed` は抑止に書き写した指紋の数である。
- 判例の id は `prec-<evaluationId の先頭 8 文字>-<ruling か run>-<outcome>` である。

## 5. pass-gate の検査

`codiel-state pass-gate` は、次の検査をすべて通ったときだけゲートを通す。番号と順序は `C/codiel-state.ts` の実装と同じにする。

1. 索引に `--evaluation-id` の行がある。
2. 行の `runId` が state の `raguelRunId`、`phase` がコマンドのフェーズと等しい。
3. その行が、同じ run・同じフェーズの索引の最後の行である。後の評価で ASK が出た後に、前の PROCEED で通さないためである。
4. 行の `verdict` が `--verdict` と等しい。
5. 行の `casePath` の `verdict.json` が読め、`evaluationId`・`runId`・`phase`・`verdict` が索引の行と等しい。
6. `--human-approved` も `--jev-approved` も無ければ、verdict が PROCEED である。
7. `--human-approved` があれば、裁定の記録に同じ evaluationId の行があり、verdict が ASK なら `ruling` が `as-is` か `false-positive`、STOP なら `false-positive` である。`--jev-approved` があれば、`--verdict ASK` で、裁定の記録の `ruling` が `jev-as-is` である。`--jev-approved` と `--human-approved` は同時に付けられず、state のフェーズには `jevApproved` を `humanApproved` と分けて残す。
8. code 系フェーズ(workflow・test-code・implement・test-loop・fix-loop)では、`verdict.json` の `subject.head` が現在の `git rev-parse HEAD` と等しく、`subject.base` がフェーズの `startHead` と等しい。`startHead` は `start-phase` が 5 フェーズで記録する開始時の HEAD である。さらに `subject.paths` が無いことを要り、`paths` で範囲を絞った評価では通さない。空の配列も絞った評価として扱う。
9. 文書のフェーズ(design・test-spec・dev-plan・intent-sync)では、`subject.files` の各ファイルの現在の sha256 が記録と等しい。加えて、フェーズごとに期待するファイルが `subject.files` に含まれる。design は run の文書の置き場の `design.md`、dev-plan は `dev-plan.md`、test-spec は `testsDir` 配下の `spec.md` か `cases.md` が 1 件以上である。intent-sync は書き換えるファイルが run ごとに違うので、期待するファイルを照合しない。
10. state に `raguelContract: 2` が無い run(この作り直しより前に作った run)では、検査の代わりに次の文言で失敗する。

```
codiel: この run は Raguel の記録の形式が古い(raguelContract なし)ため、このバージョンではゲートを通せない。`codiel-state stop --slug <slug> --reason migrate` で止めてから、新しい slug の intent で始める。
```

`<slug>` は state の値に置き換えて出す。

STOP を記録したフェーズの `--human-approved` の無い pass-gate は、検査の前に codiel 側で拒否する。ただし、`reopen --human-approved` で人がやり直しを承認した STOP(state の `approvedStops`、サブは進みの表の `approvedStops`)は数えない。同じ run ID でフェーズをやり直しても、前の STOP でゲートが止まらないようにするためである。Raguel の側の検査は変わらない。

検査 8 の `subject.base` の照合と `paths` の拒否は、範囲を絞ってフェーズの差分の一部だけを評価させる抜け道を塞ぐ。検査 9 の sha256 の照合は、ゲートの後で文書を書き換える抜け道を塞ぎ、期待するファイルの照合は、無関係なファイルを評価させて通す抜け道を塞ぐ。

`mode` が `workflow` の run は、サブ intent ごとに state を持つ(`.codiel/runs/<slug>/subs/<サブ slug>/state.json`)。`--sub <サブ slug>` を付けた pass-gate は、サブの state に対して同じ検査を行い、基準だけを次のように替える。

- 評価の記録は、サブの state の `raguelRunId`(`<slug>.s<k>`、作り直した後は `.r<m>` が付く)で引く。親の run ID の記録では通らない。
- 検査 8 の HEAD と、検査 9 の sha256 は、サブの worktree(`.codiel/worktrees/<slug>/<サブ slug>`)で照らす。
- 検査 9 が期待する文書の置き場は、`<runsDir>/<runId>/<サブ slug>/<フェーズ>.md` である。
- `start-phase` の連続性も、サブの worktree の HEAD で照らす。

Raguel の置き場と projectId は git の共通ディレクトリから決まるので、`repoPath` にサブの worktree を渡した評価も、親の run と同じ置き場に記録される。

pass-gate は、通したときの HEAD を `phases.<phase>.passedHead` に記録する(すべてのゲート付きフェーズ。git の管理外では記録しない)。`start-phase` は、`startHead` を記録するときに、直前に passed になったゲート付きフェーズの `passedHead` と今の HEAD を照らす(フェーズの間の連続性)。照らし方は直前のフェーズの種類で変わる。

- code 系フェーズ: 今の HEAD が `passedHead` と等しいことを要る。等しくなければ「評価の後にコミットがある」旨で失敗する。code 系フェーズの pass-gate の後は、次のフェーズの `start-phase` までコミットしない。
- 文書のフェーズ(design・test-spec・dev-plan・intent-sync): `git diff --name-only --no-renames <passedHead> HEAD` の変更が、すべてそのフェーズの `verdict.json` の `subject.files` にあることを要る。名前の変更は移動元と移動先の両方を照らす。外れたら、許されないファイルのパスを挙げて失敗する。評価した文書だけは、ゲート通過の直後にコミットしてよい。
- 同じステージの test-spec と dev-plan は、両方の `subject.files` を合わせて許す。起点は、2 つの `passedHead` のうち、もう一方の祖先であるほう(先に通したほう)にする。

`init` がモードに合わないために `SKIPPED` で通したフェーズ(標準の run の workflow、`mode` が `workflow` の run の design・test-spec・dev-plan・test-code・implement)は、直前のフェーズに数えず、その前のゲート付きフェーズと照らす。

workflow の `start-phase` は、`passedHead` を持つ最も近いゲート付きフェーズ(intent)と照らす。そのフェーズの種類によらず、`passedHead` が今の HEAD の祖先であることと、その後の変更が `<runsDir>/<runId>/agenda.md`・`discussion.md`・intent 文書だけであることを要る。

`skip-phase` で通したフェーズは `passedHead` を持たないので、照合しない。

`sub-reset` と `reopen` の後は、写したか戻さなかったフェーズの `passedHead` の代わりに、作り直した時点か戻した時点の HEAD(state の `rebaseHead`)と照らす。workflow の `start-phase` も同じである。`rebaseHead` を消すのは、ゲート付きフェーズの `pass-gate` だけである。戻した時点でブランチに残っていたコミットは、ゲートを通らない。

Raguel の側では、`head` が `null` になる場合がある。プロジェクトルートが git の管理外のとき、または最初のコミットが無いリポジトリで文書と判断を評価したときで、索引の `head` と `subject.head` が `null` になる。evaluate_code は HEAD を解決できなければ入力の誤りにするので、code 系フェーズの `subject.head` は `null` にならない。

差分が空のときと、レポートと生成物しかないときも、Raguel は前フェーズの改竄の検証を行う。改竄があれば `casefile/tampered` の STOP にする。変更なしを理由に、改竄の検証を飛ばさない。

関連する `codiel-state` の変更は 3 つある。`mark-ask --kind raguel` は `--evaluation-id` を必須にし、索引の行があり、`runId`・`phase` が合い、`verdict` が `--verdict`(既定 ASK)と等しいことを確かめる。`reopen` は、この run ID と各サブの run ID の索引に、judgeStatus が ok の STOP で `false-positive` の裁定を持たず、`approvedStops` に無いものがあれば `--human-approved` を要る。また `init` は、新しい state に `raguelContract: 2` を記録する。
