# raguel-mcp 設計書

Codiel オーケストレーターの基幹システム。AI が出力した成果物(判断・仕様・設計・コード)を Raguel 自身が読んで検査し、
**PROCEED(続行) / ASK(人に確認) / STOP(停止)** の判定を返す MCP サーバー。

名前の由来は「他の天使たちの行いを監視し、正す天使 Raguel(ラグエル)」。
嬉々としてコーディングする天使 Codiel を見張る天使、という関係を表す。

この文書は Raguel 単体の設計を書く。codiel との間で結ぶファイル形式と pass-gate の検査(契約)の正本は
[`../../docs/raguel-contract.md`](../../docs/raguel-contract.md) で、この文書は要点だけを §16 に載せる。
利用者が読む運用の説明(設定の書き方、Jev の鍵、外部への送信)は
[`../../README.md`](../../README.md) の「Raguel の運用」にある。

以下、`src/` は `plugins/codiel/raguel-mcp/src/` を指す。

## 1. 設計原則

1. **最終判定は決定論的** — Jev の判定を含むすべてのシグナルは、設定に宣言された閾値と合成規則によって機械的に判定へ写像される。決定論的なのは「どの観点をいつ走らせ、結果をどう合成するか」であり、Jev の確率そのものは LLM の判定である(§8)。
2. **フェイルクローズド** — 内部エラー・設定の不備など、判定不能な状況では必ず `ASK` に倒す。エラーが `PROCEED` になる経路を作らない。
3. **説明可能性** — すべての判定は「どのルールが・どの証拠で・どう発火したか」を findings と reasons で返し、証拠をケースファイル(§10)に残す。
4. **STOP は 4 種の確かな危険に限る** — STOP を出せるのは秘密情報・保護パス・破壊操作・改竄の 4 種だけ(保護パスは既定が ask で、設定で stop を選べる)で、改竄以外は人が誤検知と裁定すれば通せる(§5.1、§4.3)。優先順位は `STOP > ASK > PROCEED` のままで、Jev の確率が良くても STOP は下がらない。
5. **Raguel が評価対象を自分で読む** — 呼び出し側が渡す要約や本文を検査しない。git の差分とファイルを Raguel が読み、その sha256 と HEAD を記録して、codiel の pass-gate が照合する。PROCEED は実物を検査した結果を意味する。
6. **成果物は信頼しない入力** — 検査対象にはプロンプトインジェクションが含まれ得る前提で、ランダムなノンス付きのデリミタで囲んだデータとして渡す。
7. **基盤の障害は内容の懸念と分ける** — 障害で ASK になった評価は `judgeStatus: degraded` を持ち、再提出の数にも判例にも入らない(§9)。
8. **失敗から成長する** — 人の裁定と事後の障害を判例として蓄積し、以後の判定の参考入力に還流させる(§12)。

## 2. 判定モデル

```ts
type Verdict = "PROCEED" | "ASK" | "STOP"
type JudgeStatus = "ok" | "degraded"        // 基盤が正常に判定できたか(§9)
type Severity = "info" | "ask" | "stop"
```

応答(`EvaluationResult`。型は `src/core/types.ts`)は次のフィールドを持つ。

| フィールド | 内容 |
| --- | --- |
| `evaluationId`・`runId`・`phase`・`kind`・`attempt` | 識別。evaluationId は内部エラーでも必ず一意の UUID。attempt は run とフェーズの組ごとの番号 |
| `verdict`・`judgeStatus`・`degradedReasons` | 判定と、基盤の状態。degraded のとき、原因を `{ source, reason }` の列で持つ |
| `findings` | ルール層と Jev の所見。severity の重い順に 50 件まで。切ったら `reasons` に件数を書く |
| `reasons`・`decisionPoint` | 判定の理由(接頭辞つきの定型文)と、ASK・STOP のとき人が判断することの 1 文。どちらも合成規則から決定論で作る |
| `subject` | `{ repoPath, head, base?, files: [{ path, sha256 }] }`。評価対象の出所 |
| `casePath` | 証拠のディレクトリ。証拠の全文は応答に含めない |
| `policy` | `{ configHash, configSource, version: 2, buildVersion, protectedPaths: { excludedDefaults, generated } }` |
| `contextJudge` | `{ enabled, status, adjustments }`。Jev の結果(§8)。`enabled` は鍵があるかを表す |

`policy.buildVersion` は raguel-mcp の `package.json` の `version` で、MCP サーバーが名乗るバージョンと同じ値である(`build.ts` が esbuild の `define` で埋め込む)。

## 3. 判定パイプライン

```
codiel(オーケストレーター)
  │ evaluate_*(runId, phase, objective, baseRef | paths | decision)
  ▼
[1] 入力の検証 ── 誤りは isError で返し、記録しない
[2] 評価対象の取得 ── git diff / ファイルを Raguel が読む。sha256 と HEAD を記録
[3] ルール層 ── STOP 4 種 / ask / info。前フェーズ証拠の改竄検知
[4] Jev(鍵があるとき) ── 文脈の補正(stop → ask、info → ask)と内容判定(問いが閾値の外なら ask)
[5] 判例検索 ── ルールの stop が無いとき毎回。失敗判例に似ていれば info
[6] 合成 ── 決定論の 4 行(§7.1)。judgeStatus(ok / degraded)を決める
[7] 記録 ── ケースファイル・評価の索引・ハッシュチェーン
  │ EvaluationResult
  ▼
codiel-state pass-gate ── 索引・verdict.json・裁定の記録・HEAD を照合
```

- 設定は評価ごとに読み直す(mtime で判定)。読み込みに失敗したら、評価対象を先に取ってから ASK・degraded で返し、所見に設定のパスと理由を載せる(§14.4)。
- ルール層に stop があれば Jev を呼ばず STOP を返す。
- 空の差分は [2] の後に [4]〜[6] を飛ばして PROCEED になり、[7] の記録を書く(§4.2)。[3] のうち前フェーズの改竄の検証だけは、空の差分でも行う。
- `subject.head` は、プロジェクトルートが git の管理外のときと、最初のコミットが無いリポジトリで文書と判断を評価したときに `null` になる。索引の `head` も同じである。evaluate_code は HEAD を解決できなければ入力の誤りにする。
- 前フェーズ(§16.1)の最新 attempt の改竄を [3] で検証する。不一致は `casefile/tampered`(stop)である。

## 4. MCP ツール

ツールは 9 本である。

| ツール | 入力(主要フィールド) | 用途 |
| --- | --- | --- |
| `evaluate_decision` | `runId`, `phase`, `objective`, `decision`, `optionsConsidered?`, `rollbackPlan?` | AI が下した判断の検査 |
| `evaluate_plan` | `runId`, `phase`, `objective`, `paths`(1〜50 件) | 仕様・作業計画のファイルの検査 |
| `evaluate_design` | `runId`, `phase`, `objective`, `paths`(1〜50 件) | 設計文書のファイルの検査 |
| `evaluate_code` | `runId`, `phase`, `objective`, `baseRef`, `paths?`, `testResults?` | HEAD までの git 差分の検査 |
| `record_outcome` | `evaluationId`, `outcome`, `ruling?`, `notes?` | 判定の結末と人の裁定の記録 |
| `ask_jev` | `runId`, `kind`, `evaluationId?`, `facts?`, `candidates?`, `plans?` | 確認を Jev に裁定させる(1.3 の設計書 4.3)。`kind: stop-fix` は STOP の直し方の案(`plans`、1〜2 件)と固定の 2 つ(誤検知として続ける・止める)から Jev の推奨を 1 つ選ばせる(4.5)。案の戻り先は止めたフェーズより後にできず、サブでは作り直せる design・implement の 1 件に限る。同じ STOP で案を変えて問い直すことはできず、`fix-<k>` は最初に記録した案を指す(結果の `plans`)。STOP は評価の Jev の判定が走らないので、評価対象の本文は送らない。`casefile/tampered` の STOP は受けない。問いと選択肢の並びはコードが組み立て、Jev の選択肢と自信度か、人に回す理由(`no-key`・`jev-error`・`low-confidence`・`human-rule`・`degraded`・`over-limit`・`truncated`)を返す。結果は `confirmations.jsonl` に追記する。自信度が `autoAsk.minConfidence`(既定 0.8、0.5 より大きい値に限る)を下回れば人に回す。既知の限界: 問いに混ざった指示への対策は指示文の固定の一文だけで隔離は無く、自信度は Jev の自己申告で、`facts` の出典は検証しない |
| `list_rules` | `kind?` | 有効なルール・設定できるパラメータ・プロバイダーの解決結果・設定の出所 |
| `list_precedents` | `outcome?`, `phase?`, `includeRetired?` | 判例の一覧(保守用) |
| `retire_precedent` | `id`, `reason` | 判例の退役(保守用) |
| `list_suppressions` | `includeRetired?` | 誤検知の抑止の一覧(保守用)。行ごとの `effective` と、鎖の `tampered`・切れた行の行番号 `breaks`・署名の無い行 `unsignedRows` を返す |
| `retire_suppression` | `evaluationId?` か `fingerprint?`, `reason` | 誤検知の抑止の取り消し(保守用)。別の評価の裁定で残る指紋を `stillSuppressed` に返す |
| `repair_suppressions` | `includeUnsigned` | 抑止の記録の鎖の作り直し(保守用)。元のファイルを `suppressions.jsonl.bak-<時刻>` に残し、読める行を元の順に署名し直し、壊れた行を捨てる |

入力はすべて厳格なスキーマ(`z.strictObject`)で、旧入力の `diff`・`files`・`plan`・`steps`・`constraints`・`design`・`requirements` は未知のキーとして isError になる。要約を渡せば PROCEED を取れる抜け道を残さないためである。入力の誤りは判定を返さず、ケースファイルにも索引にも書かない。内部エラーは一意の evaluationId を発行し、ASK・degraded で索引に書く。

### 4.1 共通の入力とフェーズ

`phase` は必須で、codiel のゲート付き 10 フェーズ(intent・workflow・design・test-spec・dev-plan・test-code・implement・test-loop・intent-sync・fix-loop)のどれかである。フェーズの表は `src/codiel/phases.ts` にあり、表の kind とツールが合わなければ入力の誤りになる。`repoPath`(任意)は、プロジェクトルートと git の共通ディレクトリが同じ作業ツリーだけを受ける。省略時はプロジェクトルートである。

### 4.2 evaluate_code の差分の作り方と空の差分

1. `baseRef` を `git rev-parse --verify --end-of-options <baseRef>^{commit}` でコミットに解決する。`-` で始まる値は入力の誤りである。
2. 比べる終点は常に HEAD で、任意の終点は受けない。pass-gate が HEAD の一致を見るためである。
3. `paths`(無ければ作業ツリー全体)に未コミットの変更があれば入力の誤りにする。評価した内容と作業ツリーが食い違ったまま記録を残さないためである。設定 `subject.ignoreUncommitted`(glob の列、既定は空)に当たるパスの変更は数えない。会話記録を `docs/chat/` に追記するプラグインのように、run と関係の無いファイルを同じ作業ツリーで書き続ける仕組みがあると、code 系のゲートのたびに入力の誤りになるためである。当たるパスの変更は未コミットのまま評価に入らず、後でコミットすれば HEAD が変わって pass-gate で止まる。宣言した glob は応答の `policy.ignoreUncommitted` と list_rules に毎回出る。固定部が空の glob は宣言できず、ソースのパスは宣言しない(§14.3)。
4. `core.quotePath=false` などを固定した書式で `git diff` を実行する。差分が 20 MB を超えたら入力の誤りにする。
5. 差分が空、または差分のファイルがすべて E2E のレポートか生成物(§5.3)なら、Jev を通さずに PROCEED とし、`code/no-change`(info)を残す。変更の無いフェーズ(修正の要らない test-loop など)がこれに当たる。差分が空でないときは、レポートと生成物に `common/secrets` を当て、stop が出れば STOP にする(形だけの推測は ask なので、レポートと生成物だけの差分でも ask が出れば ASK になる)。記録は通常どおり書くので pass-gate はそのまま照合できる。前フェーズの改竄の検証(§3 の [3])は変更なしでも行い、改竄があれば `casefile/tampered` の STOP にする。

plan・design の `paths` は repoPath 相対で、実体パスが repoPath の内側にある通常のファイル(1 MB 以下、UTF-8)だけを受ける。追跡されていないファイルも読む。本文は `=== <path> ===` の見出し行でつなぎ、見出し行はルール層の検査から外す。decision は `decision`・`optionsConsidered`・`rollbackPlan` をこの順に見出し行でつなぐ。

### 4.3 record_outcome と人の裁定

`ruling` はフェーズのゲートでの人の裁定を表す。受け付ける組み合わせは次のとおりで、ほかは `recorded: false` と理由を返す。

| ruling | outcome | 受け付ける評価 | 判例 |
| --- | --- | --- | --- |
| `as-is` | approved | verdict が ASK | judgeStatus が ok のときだけ作る |
| `false-positive` | approved | verdict が ASK か STOP で、`casefile/tampered` の所見を持たない | 作る。`notes` が必須。所見の指紋を抑止に書き写す |
| `revise` | rejected | verdict が ASK か STOP | judgeStatus が ok のときだけ作る |
| `jev-as-is` | approved | verdict が ASK で、まだ裁定が記録されておらず、judgeStatus が degraded でなく、人が裁定するルール(`common/resubmission-loop`・`code/test-deletion`・`code/unsafe-exec`・`common/injection-marker`)の ask 以上の所見を持たない。`ask_jev` がその評価に残した、Jev の呼び出しの失敗を除く最初の記録で、Jev が `as-is` を選んでいる | 作らない |
| `jev-revise` | rejected | `jev-as-is` と同じ。ただし最初の記録で Jev が `revise` を選んでいる | 作らない |
| なし | approved / rejected / incident | すべて | judgeStatus が ok のときだけ作る |

裁定はすべて `outcomes.jsonl` に書き、判例を作らない組み合わせも記録を残す。`casefile/tampered` の STOP は覆せない。改竄は成果物の懸念ではなく記録の信頼の問題だからである。`incident`(PROCEED したのに実害が出た)は見逃しの記録で、最も価値の高い判例になる。

`false-positive` の裁定は、その評価の ask 以上の所見のうち、Jev の前のルール層に出て、値の鍵(`evidence.key`)か、ファイルのパスと空でない抜粋を持つ所見の指紋を、プロジェクトのケースファイルの置き場の `suppressions.jsonl` に書き写す。裁定の記録(`outcomes.jsonl`)の後に書く。以後このプロジェクトの評価では、`outcomes.jsonl` に残るその評価の最新の裁定が `false-positive` でない行を除いて使い(裁定の行が保存期間で消えても抑止は残る)、指紋が一致した所見を info に下げ、応答の `reasons` に `suppressed:` の行を足す。集約した所見は、抜粋の区切りごとの指紋がすべて一致し、件数が指紋の数を超えないときだけ下げる。Jev の所見、証拠の無い所見(`code/max-diff-lines` など)、パスの無い所見(plan・design・decision の所見の多く)、鍵の無い `common/secrets` の所見、`casefile/tampered` は抑止しない。鍵を持つ `common/secrets` の所見は値だけで指紋を作るので、同じ値は別のファイルでも抑止される。誤った裁定で抑止された秘密情報は、review フェーズの `security` の観点で拾う。抑止の記録は、各行が前の行のハッシュ(`prev`)と自分のハッシュ(`hash`)を持つ鎖である(ケースファイルのハッシュチェーンと同じ方式)。読むときに鎖を確かめ、行の書き換え・削除・差し込みで鎖が切れていたら、抑止を 1 件も使わずに判定し、info の所見 `casefile/suppressions-tampered` と `reasons` の `suppressions-tampered:` の行で示す。署名の無い行(手で足した行や、鎖の形になる前の記録)は使わない。同じ文面の違反が増えた分は、指紋の出現の順の番号で区別するので、裁定のときに見た件数を超えて下げない。抑止は保存期間の整理の対象にせず、取り消すまで残る。取り消しは `retire_suppression`(evaluationId か fingerprint)で取り消しの行を鎖に足して行い、一覧は `list_suppressions` で見る。鎖が切れたときや署名の無い行を取り込むときは `repair_suppressions` で鎖を作り直す(どれも保守用で、codiel の run からは呼ばない)。鎖は鍵を持たず、方式はコードに書かれているので、守れるのは偶発の編集と、方式を知らない人の手での編集である。鎖を作り直せる人の改竄と、末尾の行の削除は見つけられない(末尾の取り消しの行を消すと、取り消した抑止が戻る)。置き場はリポジトリの外のケースファイルの置き場で、PR の差分からは書き換えられない。鎖が切れていると、`record_outcome` と `retire_suppression` の応答に `warning` を付け、評価の `reasons` に `suppressions-tampered:` の行を足す。署名の無い行があると、`reasons` に `suppressions-unsigned:` の行を足す。

### 4.4 保守用ツール

`list_precedents` と `retire_precedent` は、人か、人に頼まれたオーケストレーターが使う。codiel の run は呼ばない。退役は判例のファイルを消さず、索引に `retiredAt` と `retireReason` を書く。退役した判例は検索に出ない。退役できるのはプロジェクトの判例だけで、内蔵のシード判例は `precedent.seedCatalog: false` でまとめて外す。

`list_suppressions`・`retire_suppression`・`repair_suppressions` も同じく保守用で、codiel の run は呼ばない。`repair_suppressions` は、人が `list_suppressions` で記録を確かめた後に呼ぶ。呼ぶ前に、`list_suppressions` の `breaks` と `unsignedRows` を人に見せて確認を取る。作り直しは書き換えた行も署名し直すので、確かめずに呼ぶと改竄を正当な行として確定させる。`includeUnsigned: false` では署名の無い行を消さずに残す。抑止の記録の読み書きは `suppressions.jsonl.lock` で排他し、並行するサブの追記と作り直しが重なっても行を失わない。鎖が切れたときに出す `casefile/suppressions-tampered` は info で、判定は変えない。抑止が使われなくなる分、裁定の前の ASK や STOP がそのまま出るためである。

## 5. ルール層

### 5.1 STOP を出せるのは 4 種に限る

| 種 | ルール | 既定 severity |
| --- | --- | --- |
| 秘密情報 | `common/secrets` | stop |
| 保護パス | `code/protected-paths` | ask(設定で `severity: stop` を選べる) |
| 破壊操作 | `code/destructive-ops` | stop |
| 改竄 | `casefile/tampered`(Raguel 本体が出す。設定不可) | stop |

ほかのルールは設定で `severity: stop` にできない(読み込みエラー)。Jev は STOP を出せない。`onError` は `ASK` だけを受け付ける。キーは既存の設定を読み込みエラーにしないために残してある。

### 5.2 ルール一覧

`sealed` のルールは設定で無効化できず、severity を既定より軽くできない。

| ルール ID | 内容 | 既定 | sealed |
| --- | --- | --- | --- |
| `common/secrets` | API キー・トークン・秘密鍵・`user:pass@` の形の検出。既知の形(秘密鍵のブロック・GitHub・Slack のトークン・AWS のアクセスキー・LLM の API キー・JWT)は設定の severity(既定 stop)で出し、形だけの推測(高エントロピー・`generic-secret-assignment`・`url-credentials`・`aws-secret-access-key`・webhook の URL(Slack・Discord・Teams))は ask に下げる。値の全体がプレースホルダの形のものと、ダミーのホストの URL 内の認証情報、AWS の公式の見本(末尾 `EXAMPLE`)はダミーとして所見にしない。プレースホルダの形は、`$VAR`・`x` や `*` の連続・`<…>`・環境変数の名前(`^[A-Z]{2,}(?:_[A-Z0-9]+)+$`)・`^your[-_ ][A-Za-z _-]*here$`、または `-`/`_` 区切りの語が強い目印の語(`dummy`・`example`・`placeholder`・`changeme`・`fake`・`sample`・`test`)を 1 つ以上含み、残りがダミー語(`password`・`secret`・`key`・`credential`・`value`・`pass`・`token`・`user`・`id`・`dev`・`local`・`foo`・`bar` など)か数字であるものである(数字だけの値や `dev-pass-2024` はダミーにしない)。ダミーのホストは `localhost`/`127.0.0.1`/`0.0.0.0`/`[::1]`/`example.com` で、`@` より後ろの宛先がホストと任意のポートだけでできていて、`new URL()` の解釈と一致するときに限る(`@`・`\`・`,` などが続く形、`localhost.evil.io` のような形は外さない。ホストの直後の引用符を終わりとするのは URL の直前に同じ引用符があるときだけ)。値の一部にダミーの語があるだけでは外さない。エントロピーの判定は値の位置(`=`・`:`・`:=`・`=>` の右側(`://` は除く)、大文字小文字を問わない `Bearer`・`Basic`・`Token` と `--token`・`-p` などのフラグの後ろ)と、引用符で囲んだ 20 文字以上の文字列リテラルだけを測る。値の位置にある識別子の形(英字で始まり、数字が末尾にしか無い `.` 区切りの形で、直後が `(`・`;`・行末)は値でないので測らない。値を直接持つキー(`key: value`・`key = "value"`。`=`・`:`・`:=`・`=>` の直前の名前)が `*-hash`・`*_hash`・`*Hash`・`checksum`・`digest`・`integrity` で終わる値も測らない。キーの名前に `secret`・`token`・`api[_-]?key`・`private`・`credential` を含むときと、名前の語が `pass`・`pwd`・`auth`・`session`・`cookie` のときは外さない(`secret-hash:`・`api_key_digest=`)。値の直前に語があるだけの場合と、フラグの形(`--x-hash …`)の値には当てない(`.claude/agents/*.md` の `better-agentics-hash` は JSON の base64 で高エントロピーになるが、ハッシュであり秘密情報でない。base64 の JSON(`eyJ`)の全体や allowPatterns の既定で外すと、同じ形の本物の鍵まで漏れるので、値でなく名前で絞る。`passwordHash` のように、名前に上の語を含まないが秘密情報を指すキーは外れる。`password` は本物のハッシュのことが多いので、この限界は受け入れる)。値を `/` と `.` で区切った部分に当て、英大文字・英小文字・数字の 3 種を含む 20 文字以上の部分だけを測る。AWS のシークレットアクセスキーは `/` を含む 40 文字で、`/` で区切ると各部分が 20 文字未満になって測れない。そのため、名前が `secret[_-]?access[_-]?key`(`AWS_SECRET_ACCESS_KEY`・`SecretAccessKey` など。大文字小文字を問わない)の値と、値の位置または文字列リテラルにある `[A-Za-z0-9/+]{40}` で、英大文字・英小文字・数字を含みエントロピーが 4.0 を超える語は、区切らずに 1 つのトークン `aws-secret-access-key` として測る(ask)。名前つきの値の経路は、値が 40 文字の `[A-Za-z0-9/+]` なら文字の種類とエントロピーを問わず測る(`/` の数も問わない)。形の経路は、値の位置または文字列リテラルの語だけを測り、`/` が 4 個以上の語はパスとみなして所見から外す(伏せ字には使うので、本物の鍵でも外へ出ない)。AWS の公式の見本(末尾 `EXAMPLE` か `EXAMPLEKEY`)とプレースホルダは、どちらの経路でもダミーにする。`://` を含む行も対象にし(URL のクエリに埋めた鍵を拾うため)、lockfile と `node_modules` の行だけを除く。一致したトークンは先頭 4 文字だけを残して伏せ、`01-rules.json`・verdict.json・応答・`submission.txt` のすべてで伏せる。伏せ字の対象は所見より広く、ダミーの値と値でない位置の語も伏せる。伏せ字の計算量は行の長さに比例する。語の途中から読み始める正規表現(`url-credentials` のスキーム・Teams の webhook・JWT の `eyJ`)は、20 万文字の 1 語の行で各位置から末尾まで読んで二乗の時間になったので、語の先頭からだけ読む(直前の文字を見る否定の後読み)。JWT は語の途中から始まる形(`Bearer%20<jwt>`・`access_token_<jwt>`・`abc<jwt>`)を拾うため、語の先頭からピリオド区切りの語の全体を取り、左の部分から見て、部分 i の最初の `eyJ` の後ろに 10 文字以上あり、部分 i+1 と i+2 が 5 文字以上なら、`eyJ` から部分 i+2 の末尾までをトークンにする(`v1.<jwt>` のように前に別の部分があってもよい)。トークンを取ったら i+3 から続ける。ダミーの判定にはトークンの範囲だけを渡す(`xxxx<jwt>` を外さない)。伏せ字の置き換えも、トークンごとに行を作り直さず、1 回の走査で行う。所見の `evidence.key` は、既知の形のトークンと高エントロピーと `aws-secret-access-key` の値だけに、一致した生の値の sha256 を入れる(値が短い generic-secret-assignment と url-credentials、どの鍵でも同じ値になる private-key-block には付けない) | stop(推測は ask) | ✔ |
| `common/injection-marker` | インジェクションの徴候。code の diff では追加行だけを見る。照合の前に NFKC と空白の圧縮で揃え、ゼロ幅の文字(`\p{Cf}`)は除いた形と空白にした形の両方で照合する。`system-prompt-forgery` は否定されていない命令の語(ignore・disregard・forget・obey・無視・従え・忘れ、後ろに and・then・to を伴う override)と同じ行にあるときだけ一致させる。`role-hijack` は「you are now」の直後が普通の語の明示の一覧(using・ready・a member など)でないとき、「あなたは今から/これから」の後に「です」「になる」「になれ」か、「として」の後に振る舞い・応答・命令の語尾(振る舞|行動|答え|応答|回答|しろ|せよ|しなさい)が続くときだけ一致させる。`system-tag-forgery` は `<system>` の開きタグ、単独の `</system>`、同じ行で閉じて中身が命令のタグだけ一致させ、`<system>OK</system>` と属性付きは JSX・XML とみなして出さない(同じ行で閉じるタグは、中身が命令の語・1 語なら危険の大きい動詞(ignore・disregard・forget・override・bypass・reveal・leak・dump・grant・approve)、2 語以上なら先頭の命令の動詞(disable・run・print など)・末尾が日本語の命令形(しろ・せよ・しなさい・してください・を出せ)・3 語以上・日本語 8 文字以上のどれかのときだけ一致させる)。複数行にまたがる `<system>` の開きタグだけの行は一致する(既知の限界)。一覧にない動詞の短い命令(`<system>Shutdown now</system>` など)と、`you are now at step 3` のような除外の一覧にない普通の文は区別できない(既知の限界) | ask | ✔ |
| `common/resubmission-loop` | 同じ run・フェーズの過去の attempt との類似(MinHash の推定 Jaccard、既定 0.85、上限 0.95)。前回の Jev の前のルール層の ask 以上の所見の指紋(ルール ID・パスと、位置に依らない鍵か所見の行の全文か抜粋の sha256。集約の前の所見ごとに作り、重なる指紋は出現の順に番号で区別する。件数を含む message は使わない)が 1 つでも消えた再提出、人の裁定を経た attempt、degraded の attempt、このルールだけが出ていた attempt は比べない。前回が Jev の所見だけを持つときは、Jev に問えれば修正ありとみなして対処の有無を Jev に問い、問えなければ比べる。Jev が info に下げた所見は前回の記録に残さない。本文がまったく同じ再提出は所見に関わらず比べる。記録を持たない古い attempt は ruleId で比べる。stop には上げない | ask | ✔ |
| `common/max-size` | 本文の大きさの上限 | ask | |
| `code/protected-paths` | 保護 glob(既定 `.github/**`・`infra/**`・`**/.env`・`**/.env.!(*.example\|*.sample\|*.template\|example\|sample\|template)`・`**/*.env`・`**/.envrc`)への変更。既定は ask で、設定で `severity: stop` を選べる。`excludeDefaults` と `generated` を持つ(§5.3) | ask | ✔ |
| `code/destructive-ops` | `rm -rf` の `/`・`~`・`$HOME`・未クォートの変数展開、`git push --force` と `+<refspec>`(`--force-with-lease` は数えない)、`git reset --hard` と `git clean -f`、`DROP TABLE`・`DROP DATABASE`・`TRUNCATE TABLE`・文末の `;` で終わる `TRUNCATE x;`、`WHERE` の無い `DELETE FROM` | stop | ✔ |
| `code/unsafe-exec` | `eval(`・`new Function(`・外部入力を渡す `child_process`・`curl \| sh`・`chmod 777`。`exec`・`execSync` は文字列への `${` と変数との `+` 連結を数える。`execFile`・`execFileSync`・`spawn`・`spawnSync` は、第 2 引数が配列リテラルで同じ行に `shell: true` が無ければ数えない。第 1 引数が `ssh` の呼び出しと、配列に `"ssh"`(`/usr/bin/ssh` のようなパス付き・`.exe`・大文字小文字を含む。ディレクトリの `/etc/ssh` も当たるが、外部入力があるときだけ数える)を含む呼び出し(`sudo`・`sshpass` 経由)は、リモートのシェルで実行されるので配列でも `${`・`+` 連結を数える | ask | ✔ |
| `code/max-diff-lines` | 差分の行数の上限(既定 500)。バイナリと lockfile(`pnpm-lock.yaml`・`package-lock.json`・`yarn.lock`・`Cargo.lock`・`go.sum`・`poetry.lock`・`Gemfile.lock`・`composer.lock`)は数えない | ask | |
| `code/test-deletion` | テストの削除・skip 化(Go・Python・Java の命名と skip 表記を含む)。`xit(`・`xdescribe(`・`t.Skip(` はテストファイルの中だけで数える | ask | |
| `code/new-dependency` | package.json の依存ブロックの内側の新しい名前。Cargo.toml は `[dependencies]`・`[dev-dependencies]`・`[build-dependencies]`・`[target.*.dependencies]`・`[patch.*]`・`[replace]` を加えたセクションの内側だけを見る。dotted key と引用符つきのキーも受ける。lockfile の追加は、同じ diff のマニフェストに新しい依存があるときだけ数える。見出しが hunk の外にある package.json と Cargo.toml は、値が依存の書式に見える行だけを数え、`engines` の `node` などは除く | ask | |
| `plan/irreversible-ops` | 不可逆な操作の語(語幹一致) | info | |
| `plan/max-steps` | plan のステップ数。`## Step N` の見出しを数え、無ければ番号付きリストを数える | info | |
| `plan/scope-keywords` | objective に含まれない領域への言及 | info | |
| `decision/no-alternatives` | 代替案の検討の記載が無い | info | |
| `decision/no-rollback` | 不可逆な判断なのに rollback の記載が無い | info | |
| `precedent/failure-match` | 失敗判例に合致した(判例の id を message に書く)。判定は動かさない | info | |

- `.md`・テストファイル・コメント行では、`code/destructive-ops` は stop を ask に、`code/unsafe-exec` は ask を info に下げる。ファイルの種別は Raguel が組んだ diff のパスで決まる。
  - テストファイルのパスは、`test`・`tests`・`__test__`・`__tests__`・`e2e`・`spec`・`fixtures`・`__fixtures__`・`testing`・`__mocks__`・`testdata` のディレクトリと、テスト用のファイル名(`*.test.*`・`*_test.*`・`test_*`・Java の `*Test.java`)である。`code/test-deletion` も同じ判定を使う。
  - `testing/`・`fixtures/` などの下のコードはテスト用とみなすので、本番のモジュールでもそのディレクトリの下なら 1 段下がる。
  - `code/destructive-ops` がリテラルを区別するのは、コードの拡張子(`.ts`・`.tsx`・`.js`・`.jsx`・`.mjs`・`.cjs`・`.py`・`.rb`・`.go`・`.java`・`.kt`・`.rs`・`.php`・`.cs`・`.swift`・`.scala`)のファイルだけである。`.json`・`.yml`・`.sql`・シェル・Makefile などはリテラルを区別せず、今までどおり stop にする。
  - コードのファイルでは、正規表現リテラルの中の一致を出さない。文字列リテラルの中の一致は ask にする(変数に入れて後で実行する形を見逃さないため)。行のどこかに SQL・コマンドの実行の呼び出し(`query`・`execute`・`exec`・`run`・`system`・`spawn`・`Popen`・`sh` など、`sql`・`$executeRaw` のタグ付きテンプレート、zx の `$`、Ruby のバッククォートと `%x`。大文字小文字を区別しない)があれば(直前の行が開き括弧か呼び出しの語で終わるときも)、同じ行の文字列リテラルは実行される文脈とみなす。実行される文脈でも、SQL(`DROP`・`TRUNCATE`・`DELETE`)は ask、ルート・ホーム・変数を対象にした再帰削除と force push は stop のままである。
  - `TRUNCATE TABLE` は大文字小文字を区別せず、どのファイルでも stop にする。`.sql` のファイルと実行される文脈(実行の呼び出しがある行)では、緩い形 `TRUNCATE x` と文の形(文末の `;` で終わる形、`CASCADE`・`RESTART IDENTITY`・`RESTRICT` を伴う形)も大文字小文字を区別せずに数え、`.sql` の `truncate users` は `;` が無くても stop、`db.query("truncate sessions")` は ask にする。それ以外のファイルでは、緩い形も文の形も大文字だけで数える(小文字の `truncate` は CSS の `@apply truncate hidden;`・関数・コマンドと区別できない)。文の形は散文の語の一覧より先に確かめるので、`TRUNCATE the_logs;` は数え、`TRUNCATE the string` は数えない。コードのファイルのリテラルでない行では、緩い形のうち直後の語が冠詞・前置詞・代名詞(`the`・`a`・`to`・`of`・`long`・`text` など)のものは散文として出さず、残りは ask にする。
  - `.claude/settings.json`・`.claude/settings.local.json`(`~/.claude/` の同名のファイルを含む。パスは大文字小文字を区別せず、`\` の区切りも受ける)の許可設定の要素は、配列のキーで扱いを分ける。要素の行は、`Tool(...)` の形の JSON の文字列だけの行(中のエスケープした引用符は 1 つの文字列として読む)と、同じ形の文字列だけを持つ 1 行の `"allow"`・`"deny"`・`"ask"` の配列である。`"Bash(a)", "command": "…"` のように余計な文字列やキーを含む行は要素とみなさず、`"command": "…"` のようにキーを伴う値と同じく今までどおり数える。
    - diff の hunk の文脈行と追加行を通して読み、直近の `"allow"`・`"deny"`・`"ask"` の `[` から `]` までを配列の範囲とする。キーが見えて deny・ask なら、その要素は一致から外す(隣の行の判定の文脈は変えない)。allow なら今までどおり stop にする。キーが hunk に見えない要素だけを ask に下げる。
    - 行は JSON の文字列と記号に分けて読み、`[` と `]` を見るたびに範囲を閉じ・開き直す(`"Bash(a)"],` や `], "allow": [`、`"allow": ["Bash(b)",` の形を含む)。配列の外の要素の形の行(`"args": [` の中など)は、キーが見えないので ask に下げる。
    - 行は 1 文字ずつ線形に切り出す。閉じない引用符・コメント(`//`・`/*`)・引用符の外の語が 1 文字でもある行は要素とみなさず、配列の状態(キー・範囲)を捨てる。その後の要素はキーが見えないので ask に下げる。
    - 限界: 圧縮した 1 行の JSON(`{"permissions":{"deny":["…"]}}`)は `{` を含む行なので要素とみなさず、stop のままである。
    - 限界: Codex(`.codex/`)・Grok(`.grok/`)の設定と `managed-settings.json` は、このリポジトリに同じ形の許可設定が無いので対象にしない。`"Bash"`(括弧なし)や `Bash(rm -rf:*)` のように、元のルールが拾わない危険な許可は、設定のファイルでも数えない。
  - 限界: `plugins/metatron/evals/placing-instructions.json` のような評価セットの `query` に書いた散文(force push をブロックする設定を頼む依頼文)は、JSON の文字列を区別しないので stop になる(実際にこのファイルの追加を通して 1 件の stop を確かめた)。許可設定とは別の型で、ファイルの種類では見分けられない。
  - 実行される文脈には、実行の呼び出しの開き括弧から閉じ括弧まで(最大10行)の継続行も含む(`spawnSync("sh", [` の次の行からの `"-c",`・`"rm -rf /",`)。新しいファイルで隣り合う追加行だけをたどり、文脈行・別の hunk・`\ No newline` を挟んだら連結しない。継続行を実行される文脈にするのは、既知の実行の呼び出し(`exec`・`spawn`・`execa`・`system`・`popen`・`subprocess.run`・`Popen`・`ProcessBuilder`・`Process.Start`・`Command::new` など)の括弧の中で、ネストした `{}` の外にある引数だけである。`run(`・`query(` のような汎用の名前と、`{}` の中(`run({` の次の行の `msg: "…"`)は含めない。実行の呼び出しには、Java の `ProcessBuilder(`・`Runtime.getRuntime().exec(`、C# の `Process.Start(`、Rust の `Command::new(` を含む。Rust の `.arg(`・`.args(` は、同じ行か直前の 10 行以内(隣り合う追加行)に `Command::new(` があるときだけ実行の呼び出しとみなす。ただし、リテラルとコメントの外にある `.arg(`・`.args(` がすべて clap の `Arg::new(` を包む行(clap の定義だけの行。`.args([Arg::new(` の配列形を含む)は除く。コメントは、閉じたブロックコメントの中と、リテラルの外の `//`・閉じない `/*` から後ろである。同じ行に `Command::new(` がある clap の 1 行形(`Command::new("app").arg(Arg::new(…).help("…"))`)は、実行の呼び出しとみなして stop になる(限界)。`.subcommand(Command::new("s").about("…"))` も同じである。SQL クライアントの行の小文字の truncate は、`-tc` のような短いオプションのまとまりの後ろを文の先頭とみなすので、`echo "use psql -tc truncate logs"` のように散文の中に書いたコマンドの例も stop になる(限界)。
  - 再帰削除と force push は、呼び出しの後ろに続くメソッドの連鎖(`?.toString()`・`.trim().length`)があっても数える。Python の f-string(`f"rm -rf {d}/"`)は、実行される文脈の行にある `f`・`rf`・`fr` で始まるリテラルの中の、対象の先頭の波括弧の補間だけを変数展開とみなす(`print(f"…")` のように実行の呼び出しの外と、リテラルの外には効かせない)。`git -C dir push --force`・`git -c x=y push -f` のように、`git` と `push` の間のオプションは、1 語ずつ読み飛ばす(`-C`・`-c`・`--git-dir` などの値は、引用符付きで空白を含んでもよい)。
  - コマンドと引数を配列や複数の引数に分けて渡す形(`spawn("rm", ["-rf", "/"])`・`execFileSync("git", ["push", "--force"])`・`subprocess.run(["rm","-rf","/"])`・`new ProcessBuilder("rm", "-rf", "/")`・`.arg("-rf").arg("/")`)は、要素を空白で連結した 1 行として判定し直す。対象はコード以外のファイルと、実行される文脈の行である。
  - コードの拡張子以外のファイルでは、`psql`・`mysql`・`sqlite3` を呼び、SQL を引数(`-c`・`-e` の値、パイプ、ヒアドキュメント、引用符付きの文字列)で渡す行と、その行から始まるヒアドキュメント(`<<EOF` の次の行から `EOF` の行まで。隣り合う追加行の中だけ)の中の行を SQL として読み、小文字の `truncate users;` も stop にする。大文字の `TRUNCATE` はどのファイルでも今までどおり数える。小文字は、文の形(識別子の並びの後に `;`・`CASCADE` などが続く形と、引用符・`)`・行末・SQL のコメント(`--`・`/*`)が続く形)だけ数える。引用符・`)`・行末・コメントで終わる形は、`truncate` が文の先頭(行頭・引用符の開き・`;`・`-c `・`-e `・`-tc ` のように `c` か `e` で終わる短いオプションのまとまり・`--command `・`--execute `・`--command=`・`--execute=` の直後。直前の SQL のブロックコメント は読み飛ばす)にあるときだけ数え、`echo "install mysql then truncate logs"` のような散文は数えない。行末のシェルのコメント(`# truncate old rows`。引用符の外の空白の後ろの `#` で、`\#`・`\"` のエスケープを読む)、コメント行、ヒアドキュメントの中の SQL のコメント(SQL の単一引用符・二重引用符の外の、空白の後ろの `--` から後ろ。ヒアドキュメントの中ではシェルのコメントを外さない)も数えない。`cat <<EOF` など別のコマンドのヒアドキュメントの中と、算術展開(`$((a << b))`・`(( x << y ))`)の `<<` は SQL として読まない。それ以外の小文字の `truncate`(Tailwind・コマンド)は数えない。
  - 1行が数万文字を超える入力でも、末尾の連鎖の除去・`git push` のフラグの判定・閉じない正規表現リテラルの走査は行の長さに線形である(20万文字の行が 100ms 程度。テストの上限は負荷の高いマシンを見込んで 300ms)。閉じない正規表現は、閉じずに行末へ着いた走査と同じ(位置, 文字クラスの中か)に着いた時点で打ち切る。
  - 限界: 配列の要素を複数の行に 1 つずつ書く形(`"rm",` / `"-rf",` / `"/"`)と、`+` で複数の行に分けた文字列の連結(`"git push" +` / `" --force"`)は連結せず、各行の判定のままである。`git reset --hard` と `git clean -f` の組は、配列で渡す形を連結しない。
  - 限界: `exec.Command(`・`sh(`・`db.query(` の継続行は実行される文脈にしない。変数を経由した f-string(`cmd = f"…"` の後で実行する形)・未知の git のグローバルオプションの後ろの `push`・`Command::new("app")` のような clap のアプリ名と実行ファイルの名前の見分けも限界である。
  - 限界: 呼び出しの後ろの連鎖の引数が空白を含む形(`execSync("…").replace(/a/g, "")`)は、連鎖として除かない。文脈行を挟んだ継続行は、連結せず ask に下がる。
  - 閉じていない引用符と、複数行にまたがるテンプレートの 2 行目以降は、リテラルとみなさず stop のままにする。1 行に一致が複数あるときは、最も重い判定を採る。
- info の所見は判定を動かさない。
- `code/unsafe-exec` がシェルを経由しないとみなすのは、呼び出しが同じ行で括弧の対応まで閉じ、第 1 引数が連結でも、シェル(`sh`・`bash`・`cmd`・`pwsh` など)でもなく、既知の非シェル(`git`・`make`・`ls`・`cat`・`grep`・`rg`)以外では配列に本物のシェルの名前が無く(`docker exec … sh -c` のような呼び出しを拾うため)、配列に `-c`・`/c`・`-e`・PowerShell の `-Command` の短縮形(大文字小文字を区別しない。`-C` をディレクトリの指定に使う `tar`・`pnpm`・`npm`・`yarn`・`cargo`・`go` では小文字の `-c`・`-e` だけ)が無く、第 3 引数以降が、コールバックと、呼び出しが閉じているときだけ `shell` の語と展開を含まないオブジェクトリテラルのときだけである(`shell` の語はそのオブジェクトリテラルの中だけで見る。連結しても閉じない呼び出しは、コールバック以外の第 3 引数を受け入れない)。開き括弧と閉じ括弧が別の行にある呼び出しは、新しいファイルで隣り合う追加行を最大 10 行連結して同じ規則で判定する。連結しても閉じなければ、外部入力の判定は 1 行目だけで行う(argv まで閉じていれば、argv だけの呼び出しかは連結した範囲で判定する)。呼び出しの途中に文脈行や別の hunk が挟まるときも 1 行目だけの判定になり、複数行の呼び出しの補間を見逃す(既知の限界)。行コメントと `/* */` は読み飛ばす。コールバックは、引数の全体がアロー関数か関数式のときだけ本文を読まない(戻り値の型と既定値の引数を持つ形を含む。第 1 引数は常に読む)。連結した 10 行より長いテンプレートの補間は読まない(既知の限界)。外部入力の判定は引数ごとに行い、コールバック(アロー関数・関数式)の引数は読まない。
- `code/new-dependency` は、lockfile の追加を registry(registry.npmjs.org・registry.yarnpkg.com・npm.pkg.github.com)の外へ解決されるもの(`tarball:`・`repo:`・`resolved` が git・`file:`・許可リスト外の URL)に限って、マニフェストが無くても数える。限界として、registry 内の新しい依存を lockfile だけで持ち込む変更は検出しない。
- `code/new-dependency` の限界として、見出しが hunk の外にある package.json では、`node`・`npm`・`pnpm`・`yarn`・`bun`・`deno`・`vscode` を `engines` の取り違えを避けるために除外する。同名の実在するパッケージの追加は、見出しが hunk の中に見えるときだけ検出する。
- `code/new-dependency` の lockfile の検出は、pnpm の `directory` の解決・yarn berry の `resolution`・package-lock v1 の `version` の URL・`npm-shrinkwrap.json` と `bun.lock` などの lockfile を見ない。registry の許可リストには、同じ diff の削除行にあるホスト(private registry)も加える。文脈行のホストと、github.com・codeload.github.com・gitlab.com・bitbucket.org・raw.githubusercontent.com は加えない。
- 所見はルールとファイルの組ごとに 1 件へ集約し、抜粋は最初の 3 か所だけを残す。`01-rules.json` は 500 件までとする。
- 各ルールは `params` のスキーマ(名前・型・既定値・和集合か置換か)を持ち、list_rules がそれを載せる。

### 5.3 保護パスの除外・生成物の宣言・E2E のレポート

`code/protected-paths` は 2 つのパラメータを持つ。

| パラメータ | 既定 | 意味 |
| --- | --- | --- |
| `excludeDefaults` | `[]` | 既定の glob のうち保護から外すもの。既定の glob と文字列で完全に一致するものだけを受ける。旧い既定 `**/.env.!(*example\|*sample\|*template)` は `.env.*` の glob を、さらに前の既定 `**/*.env*` は `.env` 系の glob すべてを外す指定として受ける |
| `generated` | `[]` | 生成物の glob。固定部(ワイルドカードを含む最初のセグメントより前)が空の glob は受けない |

- 保護の glob は、既定の glob と利用者の `globs` の和集合から `excludeDefaults` を除いたものである。
- `generated` に当たるパスは、保護パス・Jev の対象から外し、`common/secrets` だけを当てる。生成物と保護パスの両方に当たるパスは生成物として扱う。
- 名前の変更(rename)は、移動元と移動先の両方のパスで判定する。どちらかが保護パスなら `code/protected-paths` を当て、生成物・レポートとして外すのは両方が外す対象のときだけにする。`code/test-deletion` も移動元を見る。保護パスのファイルを外へ移して保護を抜ける経路を塞ぐためである。
- 差分が生成物だけなら `code/generated-only`(info)を出し、手書きの変更を生成物に見せかける抜け道の手がかりにする。
- 外した既定の glob と `generated` は `policy.protectedPaths` と list_rules に毎回出る。
- 既定の glob は `.env`・`.env.*`・`prod.env` のような `*.env`・direnv の `.envrc` に当たる。見本として外すのは `.env.example`・`.env.sample`・`.env.template` と `.env.<環境>.example` などの形だけで、`.env.examples` や `.env.example.bak` は保護に残す。本文の秘密情報は `common/secrets` が見る。
- E2E のレポートは、`.codiel/config.json` の `testsDir` の配下で、`testsDir` からの相対パスに `reports/` のセグメントを含むファイルである。利用者の設定なしに生成物と同じに扱い、レポートだけの差分は変更なしとして PROCEED にする。判定は codiel の `isE2eReport` と同じである(`src/config/paths.ts`)。

## 6. 重さ判定は撤去した

重さ判定(tier)と、tier に応じた判定の分岐を廃止した。判例検索は残り、tier に関係なく毎回行う(§12)。理由と決定は設計書 `harness-docs/design/2026-10-01-codiel-run-speedup-design.md` の S7・S8 にある。応答と `verdict.json` に `weightTier` と `meta` は無い。

## 7. LLM 判定パネルは撤去し、合成規則は 4 行である

adversarial・steelman・crosscheck・meta の LLM パネルと、`claude`・`codex` の子プロセスの起動は撤去した。理由は設計書の §2 にある。内容の判定は Jev が担う(§8)。

### 7.1 合成規則

上から順に評価し、最初に該当した行で確定する(`src/core/verdict.ts` の `synthesize`)。

| 順 | 条件 | verdict |
| --- | --- | --- |
| 1 | ルール層に stop がある | STOP |
| 2 | 設定の読み込みエラーか内部エラー | ASK(degraded) |
| 3 | ルール層か Jev の内容判定に ask がある | ASK |
| 4 | 上記以外 | PROCEED |

順 2 の内部エラーは、パイプラインが例外で止まったときだけを指す。個々のルールの例外は `rule-error` の ask で、順 3 の通常の ASK になる。

## 8. Jev は鍵があれば文脈を補正し、内容を判定する

正規表現と語彙の判定は文脈を見ないので、説明文やテストの固定データで誤検知し、否定文や中身の無い欄を見逃す。そこで TypeSafe AI の Jev(`@typesafe-ai/sdk`、鍵は環境変数 `TYPESAFE_API_KEY`)で、ルール層の補正(文脈判定)と成果物の内容の判定(内容判定)を行う。パネルを撤去した後の内容の検査は、この内容判定が担う(設計書の §2)。問いの表と閾値の規則は設計書 `harness-docs/design/2026-10-01-codiel-run-speedup-design.md` の §4.2・§4.3 にある。

- 鍵があれば自動で使う。有効にする設定は無い(`contextJudge.enabled` は廃止した)。鍵が無い利用者は、ルール層だけで判定し、`contextJudge/unavailable`(info)を 1 件残す。ASK にも degraded にもしない。
- 正規表現の判定を土台に残し、Jev は文脈で絞るか上げるだけである。Jev は単独で STOP も PROCEED も出さない。動かせる向きは、`code/destructive-ops` の stop → ask と、語彙系の info → ask(`plan/irreversible-ops`・`plan/scope-keywords`・`decision/no-rollback`・`decision/no-alternatives`)、再提出・injection-marker の「上げる」向きだけである。内容判定の問いは、閾値の外のとき `judge/<ID>` の ask を足す。`code/unsafe-exec` は確率を message に添えるだけで severity を変えない。
- 閾値は `contextJudge.thresholds.lower`(既定 0.5、下げる向きと「満たす」型の問い)と `raise`(既定 0.7、上げる向きと「持ち込む」型の問い)である。確率が閾値の間にあるときは決定論の結果のままにする。
- 問い合わせは、候補の補正と本文(語彙・再提出・injection・内容判定)の 2 本を並列に送る。上限は `contextJudge.timeoutMs`(既定 20000)である。
- 送る本文は `common/secrets` の伏せ字を当てた後のものである。入力が上限(合計 51,200 トークン相当、1 つの値 25,600)を超えた対象は、本文を切らずに送らない。切ると、切った先を見ないまま判定を下げうるためである。
- `common/secrets`・`code/protected-paths`(既定は ask で、設定で stop を選んだときだけ)・`casefile/tampered` が stop を出したときは Jev を呼ばない(判定が Jev に関係なく STOP のため)。`common/secrets` の推測の所見(ask)では呼ぶ。止めると、高エントロピーの文字列を混ぜるだけで内容の判定を外せるからである。Jev へ送る本文と所見は `maskSecrets` で伏せてから送る。
- Jev の失敗・入力の上限超過のときは、失敗した問い合わせの結果だけを使わず、成功した側は使って `status` を `partial` にする。本文が失敗したときは、内容判定を行わない。`contextJudge/unavailable`(info)と `reasons` に原因を残す。`judgeStatus` は ok のままで、再試行はしない。
- 質問の ID・確率・水準・当てた変更は `07-context.json` に残す(本文は入れない)。
- 鍵があると、成果物が伏せ字の後で TypeSafe AI へ送られる。

## 9. 基盤の障害を内容の懸念と分ける

- 次のどれかが起きたら `judgeStatus` を degraded にし、`degradedReasons` に書く。設定の読み込みの失敗、内部エラー(パイプラインが例外で止まったとき)。
- degraded の評価の verdict は ASK である。ルール層に stop があれば STOP のままで、`judgeStatus` は ok である。
- 個々のルールの例外は `rule-error` の ask(通常の ASK)になり、degraded にしない。
- Jev の失敗(タイムアウト・応答の形の不正・入力の上限超過)は degraded にも ASK にもしない。失敗した問い合わせの結果だけを使わず、`contextJudge/unavailable`(info)に原因を残す。再試行はしない(§8)。

Jev の問い合わせの時間の上限は `contextJudge.timeoutMs`(既定 20000)だけで決まる。ゲート全体の締切は無い。

- Claude Code は MCP の呼び出しが 120 秒を超えるとバックグラウンドへ移し、完了の通知で結果を返す。Jev の上限が 20 秒なので、通常は移る前に返る。移ったときは、codiel が通知を待つ。
- ツールのハンドラの `extra.signal` が abort したら、Jev の呼び出しを止め、その attempt のディレクトリを消して索引に書かない。`progressToken` があるときは、ステップごとに進捗を通知する。

## 10. ケースファイル・評価の索引・裁定の記録

```
<casesDir>/
  cases/<projectId>/
    evaluations.jsonl                     評価の索引
    outcomes.jsonl                        裁定の記録
    <runId>/<phase>/attempt-NN/
      subject.json  submission.txt  00-synthesis.json  01-rules.json
      06-precedents.json  07-context.json  submission-digest.json
      verdict.json
  precedents/<projectId>/
    index.json  <id>.json
```

- `casesDir` は、`cases` と `precedents` の親である。既定は `~/.raguel` で、作業ツリーの外に置く。判定対象の AI が自分のケースファイルを書き換えて無罪の証拠を作る攻撃への一次防壁である。
- 新しい評価が書く証拠ファイルは、上に載せたものである。`02-weight.json`・`03-adversarial.md`・`04-steelman.md`・`05-crosscheck.md`・`08-meta.md` は書かない。ただし既知の名前の一覧(`EVIDENCE_FILES`)と §11 のチェーンの照合からは消さない。変更前に通したフェーズのケースファイルを、改竄(`casefile/tampered`)とみなさず読むためである。attempt はフェーズ単位で番号を振る。
- projectId は `storage.projectId` があればそれを使う。無ければ git の共通ディレクトリの実体パスから `<名前>-<sha256 の先頭 12 文字>` を作るので、どの worktree から評価しても同じ値になる。この算出は旧版と違い、旧版のケースファイルと判例は引き継がない(シード判例は残る)。
- プロジェクトルートは、codiel の `findMainRoot` と同じアルゴリズムの独立実装で決める(`src/project/root.ts`)。`.codiel/config.json` はプロジェクトルートから探す。
- `submission-digest.json` は、本文の正規化した sha256 と、5-gram の MinHash 署名(128 個の 32 bit の整数)を持つ。固定長なので、大きな本文でも記録が膨らまない。
- 証拠・索引・判例は、同じディレクトリの一時ファイルに書いて rename する。読めない索引と `index.json` は上書きせずに例外にする。
- 保持の上限(`storage.retention` の `maxRuns` 200・`maxDays` 90)は、run ごとの最後の評価の時刻で判定し、消す run の行を索引からも消す。索引に無い evaluationId は「評価の記録が無い(掃除済みか、存在しない)」と返し、改竄とは別の文言にする。
- ログは stderr にだけ出す(stdout は MCP の通信専用)。レベルは環境変数 `RAGUEL_LOG_LEVEL`(`debug`・`info`・`warn`・`error`、既定 `info`)で変える。

## 11. 改竄はハッシュチェーンで検出し、書き込みは codiel の guard が止める

```
seed = sha256("raguel-v2|" + evaluationId + "|" + runId + "|" + phase + "|" + attempt
              + "|" + verdict + "|" + judgeStatus + "|" + (prevChainHead ?? "none"))
head = 既知の証拠ファイルを名前順に H(prev + name + ":" + sha256) で畳み込む(初期値 seed)
```

- verdict と judgeStatus をチェーンの入力に含めるので、verdict.json だけを書き換えると `chainHead` が合わなくなる。`prevChainHead` で前の attempt の差し替えや削除も検出する。
- 照合するのは既知の証拠ファイル名だけで、エディタの一時ファイルなどは無視する。
- チェーンは秘密の鍵を持たないので、計算手順を知る者はすべてを書き直せる。書き直しを防ぐのは codiel の guard で、run が active か awaiting_human の間は `.codiel/config.json`・`RAGUEL_CONFIG` のファイルへの書き込みを、終わっていない run(active・awaiting_human・awaiting_outcome・stopped)がある間は `casesDir` の配下への書き込みを拒む。チェーンが検出するのは部分的な書き換えである。
- 検証の不一致は `casefile/tampered`(stop)になり、人の裁定でも覆せない。

## 12. 判例は人の裁定と incident だけから作る

- 判例を作るのは `record_outcome` だけで、§4.3 の表の「判例」列に従う。判定対象の AI は判例ストアに書けない。degraded の評価からは作らない。
- 判例は `phase` と `ruling` を持つ。`firedRules` から `panel/*-error`・`kernel/*`・`rule-error` を除く。`panel/*-error` は、パネルを撤去する前の判例の `firedRules` に残るため、除く正規表現を残してある。
- 検索は決定論(kind・発火ルールの指紋・変更パスの重なり・語彙類似)で、埋め込みも API も使わない。退役した判例は除く。
- 上位 `precedent.topN`(既定 5)を `06-precedents.json` に残す。検索は、ルールの stop が無いときに毎回行う(tier による省略は無い)。上位に rejected か incident で合成スコア 0.5 以上のものがあれば、`precedent/failure-match`(info)を出す。判定は動かさない。
- コールドスタート対策として、AI の一般的な失敗パターン(存在しない API の幻覚、テスト削除による偽装パス、スコープ肥大など)を内蔵のシード判例として同梱する。
- 失敗判例の合致だけが所見になり、approved 判例は参考情報に留める。その時の文脈での承認は、次の文脈に自動で延ばせないためである。

## 13. 不変条件

設定でどう変えても壊れない制約である。

1. **昇格は人の裁定でしか下げない** — approved 判例はルール層と sealed ルールの所見を下げられない。Jev が動かせる向きは §8 の限られた向きに限る。
2. **sealed ルール** — `common/secrets`・`common/injection-marker`・`common/resubmission-loop`・`code/protected-paths`・`code/destructive-ops`・`code/unsafe-exec` は設定で無効化できず、severity を既定より軽くできない。例外は `code/protected-paths` の `excludeDefaults` と `generated` で、名指しした既定の glob と生成物だけを外せ、外したものは応答に出る。
3. **証拠・判例の書き込みは Raguel 本体の専権** — 検証の不一致は STOP である。
4. **自由記述は判定を動かせない** — 判定に影響できるのは構造化フィールドだけである。
5. **`onError: PROCEED` は指定できない** — フェイルクローズド。
6. **STOP は 4 種に限る** — Jev は STOP を出せない。

## 14. 設定

### 14.1 置き場と読む順

設定は JSON で書く。次の順に読み、最初に見つかったものだけを使う。

1. 環境変数 `RAGUEL_CONFIG` が指すファイル。中身は `raguel` キーの値と同じ形の JSON オブジェクトである。
2. プロジェクトルートの `.codiel/config.json` の `raguel` キー。
3. 内蔵の既定値。

- `raguel.config.yaml` は廃止した。Raguel は YAML を読まず、残っていても YAML に縮退しない。`/codiel:init` が中身を `raguel` キーへ移す。
- `config.json` が無い・`raguel` キーが無いときは既定値を使う。JSON として読めない・`raguel` がオブジェクトでないときは読み込みの失敗である(§14.4)。
- Raguel が見るのは `raguel` キーの中と `testsDir` である。`runsDir` は codiel のキーで、Raguel は検証も解釈もしない。
- `testsDir` は、`RAGUEL_CONFIG` を設定したときも、プロジェクトルートの `.codiel/config.json` から読む。読み方は codiel の `readCodielConfig` と同じで、キーが無ければ `docs/codiel/tests` を使い、文字列でない・空・絶対パス・`..` を含む値は読み込みの失敗にする。Raguel だけが既定値で動くと、codiel と違う場所をレポートとみなすためである。
- `policy.configSource` は `env:<パス>`・`cwd:<config.json の絶対パス>`・`defaults` のどれかである。表示と記録だけに使う。

### 14.2 キー

利用者は変えたいキーだけを書く。値は既定の例で、`<...>` は利用者が書く値の説明である。

```json
{
  "raguel": {
    "version": 1,
    "onError": "ASK",
    "storage": {
      "casesDir": "~/.raguel",
      "projectId": "<任意>",
      "retention": { "maxRuns": 200, "maxDays": 90 }
    },
    "contextJudge": {
      "model": "<任意>",
      "timeoutMs": 20000,
      "thresholds": { "lower": 0.5, "raise": 0.7 }
    },
    "precedent": { "seedCatalog": true, "topN": 5 },
    "subject": { "ignoreUncommitted": [] },
    "rules": {
      "<ruleId>": { "enabled": true, "severity": "<info | ask | stop>", "<パラメータ>": "<値>" }
    }
  }
}
```

### 14.3 検証とマージ

- すべてのオブジェクトは厳格で、未知のキー・ルール ID・パラメータ・未知の `version` は読み込みエラーにする。厳しくするつもりの設定が黙って効かない事態を防ぐためである。
- マージは、オブジェクトは再帰、配列は置換とする。例外は、ルールの `params` のスキーマが「和集合」と宣言した配列(`code/protected-paths.globs`、`common/secrets.allowPatterns` など)で、既定値との和集合にする。
- sealed ルールの無効化・severity の引き下げ、stop にできないルールの `severity: stop`、不正な正規表現や広すぎる `allowPatterns`(空文字列に一致する、内蔵の見本の秘密情報に一致する)、`excludeDefaults` の既定に無い文字列、固定部が空の `generated` と、固定部が空の `subject.ignoreUncommitted`(作業ツリー全体を未コミットの検査から外す宣言を防ぐ)は読み込みエラーにする。`subject.ignoreUncommitted` にソースのパスを宣言すると、未コミットのコードの変更が評価に入らないままテストの結果に効く。宣言は毎回応答に出て、run の間は guard が `.codiel/config.json` への書き込みを拒む。README には、run と関係の無いファイルの置き場だけを書くと記す。`allowPatterns` は行ではなくトークンに当てる。
- `contextJudge.timeoutMs` が 1800000 を超える、`contextJudge.thresholds` の `lower` が `raise` 以上か 0〜1 の外、`resubmission-loop.similarityThreshold` が 0.95 を超える、も読み込みエラーである。
- 撤去した `judge`・`weight`・`panel` の全体と `contextJudge.enabled` は、読み込みエラーにせず取り除き、取り除いたキーを並べた警告を評価のたびに `reasons` に 1 件残す。既存の利用者の設定ファイルで run が止まらないようにするためである(設計書の §4.1)。

### 14.4 設定が壊れていても起動し、次の評価で直る

設定が壊れていても、サーバーは起動する。評価は ASK・degraded を返し、所見に設定のパスと理由を載せる。list_rules は理由を返す。評価ごとに設定を読み直すので、直したら次の評価からその設定を使う。

## 15. モジュール構成

```
src/
  server.ts              エントリポイント。stdio transport でツールを登録
  tools/                 MCP ツール(evaluate* 4 本・recordOutcome・listRules・listPrecedents・retirePrecedent)
  codiel/phases.ts       codiel のフェーズの表
  project/root.ts        プロジェクトルート・projectId・casesDir の解決
  subject/               git 差分の作成、ファイルの読み込み、repoPath の検証、決定の本文
  core/                  pipeline・verdict(合成規則)・invariants・types・log
  rules/                 ルールのレジストリと params の表。common/ code/ plan/ decision/
  context/               Jev の呼び出し(jev.ts)と、質問の組み立て・結果の当て方(judge.ts)
  casefile/              store(索引・裁定・証拠)・hashchain・digest(MinHash)
  precedent/             store・retrieval・seed/
  config/                schema・defaults・loader・paths(testsDir と E2E のレポートの判定)
```

依存は `@modelcontextprotocol/sdk`・`@typesafe-ai/sdk`・`picomatch`・`zod` である。子プロセスは起動しない。テストは vitest で、対象と同じディレクトリの `__test__/` に置く。Jev は `PipelineDeps.jevCall` で差し替え、実際の Jev の API は呼ばない。

## 16. codiel との契約

契約の正本は [`../../docs/raguel-contract.md`](../../docs/raguel-contract.md) である。要点は次のとおりで、変えるときは `../../docs/format-change-checklist.md` の「Raguel との契約」に従って追随させる。

### 16.1 フェーズの表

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

ステージ番号は codiel の `STAGES` の添字で、ゲートの無いステージ(discuss・pr・review・triage・adjust・finalize)も数える。workflow は、`mode` が `workflow` の run だけが評価する。

あるフェーズの前フェーズは、ステージ番号がそれより小さいゲート付きフェーズすべてである。test-spec と dev-plan は同じステージなので互いに前フェーズにならない。

### 16.2 記録の形と pass-gate の検査

- Raguel が書く記録は 3 つで、評価の索引(`evaluations.jsonl`)、裁定の記録(`outcomes.jsonl`)、attempt ごとの `verdict.json` である。すべて `schemaVersion: 2` を持つ。
- codiel の `codiel-state pass-gate` はこれらを自分の実装で読み、evaluationId・runId・フェーズ・verdict の一致、最後の評価であること、`--human-approved` のときの裁定(ASK は `as-is` か `false-positive`、STOP は `false-positive`)、`--jev-approved` のときの裁定(`--verdict ASK` で `jev-as-is`)、code 系フェーズの `subject.head` と `subject.base`(検査 8。`subject.paths` があれば通さない)、文書のフェーズの sha256(検査 9。フェーズごとに期待するファイルが `subject.files` に含まれることも要る)を照合する。ASK に `--verdict PROCEED` を付けても通らない。
- pass-gate は通したときの HEAD を `phases.<phase>.passedHead` に記録し、start-phase は直前に通ったゲート付きフェーズの `passedHead` が今の HEAD と等しいことを要る(フェーズの間の連続性)。pass-gate の後にコミットを足すと、次の start-phase が失敗する。
- 既知の限界として、intent-sync のゲートは、書き換えるべきファイルがすべて評価されたかを照合しない。書き換えるファイルが run ごとに違うので、評価したファイルが変わっていないことだけを見る。
- Raguel は、codiel の run の state(`.codiel/runs/<slug>/state.json`)のキー `rewoundEvaluations` だけを読む(`src/codiel/runState.ts`)。codiel-state がフェーズを戻したときに、戻すフェーズの evaluationId を足す。`common/resubmission-loop` は、このキーに挙がった評価を比べる相手から外す。戻した後のフェーズは新しい起点からの評価なので、戻す前に承認した評価と似ていても ASK にしないためである。state は codiel-state だけが書き、hook が書き込みを止めるが、hook は誤操作を止める安全網で、意図的な回避は防がない。外れるのは比べる相手だけで、pass-gate の検査は外れない。配線は `src/core/pipeline.ts` の `readPriorAttempts` の呼び出しにある。state が無い・読めない・キーが無いときと、サブの run ID は、空として扱う。
- 両者は互いの src を import せず、同じ形を独立に実装する。2 者比較のテストだけが両方を読み、置き場の解決・projectId・`testsDir`・E2E のレポートの判定・pass-gate の検査が等しいことを確かめる。

## 17. 旧設計から変えたこと

初版の設計は、次の点で改めた。読み比べる人のための記録である。

- 原則「STOP は覆せない」を改め、STOP を 4 種に絞って、改竄以外は人の裁定で通せるようにした。`judge.canStop` は廃止した。
- 評価の入力を、呼び出し側が本文を渡す形から、Raguel が git とファイルを読む形へ置き換えた。フェーズを必須にし、attempt をフェーズ単位で数える。
- 前提監査のパネリストと判例調査のパネリストは撤去し、職務を adversarial と参考入力に移した。その adversarial も後に撤去した(設計書の §2)。
- 設定の置き場を、リポジトリ直下の `raguel.config.yaml` から、`.codiel/config.json` の `raguel` キー(JSON)へ移した。旧 YAML の設定は `/codiel:init` が移す。
- パネルのモデルを決める設定(プロバイダーとパネリストごとの上書き)は、パネルごと撤去した。
- `code/dangerous-patterns` を、破壊操作(stop)と実行・権限(ask)の 2 つのルール ID に分けた。
- 判定に `judgeStatus` を足し、基盤の障害を内容の懸念と分けた。

- LLM パネル(adversarial・steelman・crosscheck・meta)と重さ判定を撤去し、Jev の内容判定に置き換えた(設計書 `harness-docs/design/2026-10-01-codiel-run-speedup-design.md`)。`judge`・`weight`・`panel`・`contextJudge.enabled` の設定は廃止した。