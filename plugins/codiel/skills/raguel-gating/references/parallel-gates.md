# 並列に進めるフェーズの ASK・STOP

test-spec と dev-plan のゲートで `ASK`・`STOP`・degraded の `ASK` が出たとき、および Raguel の不通や `pass-gate` 拒否の繰り返しで `mark-ask --kind confirm` を呼ぶときに適用する。

- もう片方の委譲の待ちが残っている間は、`awaiting_human` で `guard-write` のフェーズ制御が外れるため `mark-ask` を呼ばず、もう片方のゲート結果が出てから2つの結果をまとめて人に示す。
- 数えるのは、人に回った `ASK`・`STOP` だけである。Jev が承認して通した `ASK` は数えない。
- 両方とも人に回った `ASK`・`STOP` のときは、(1) 両方に `mark-ask` する → (2) 人に聞く → (3) 裁定ごとに `record_outcome` を記録する → (4) `resume` を1回だけ呼ぶ(`awaiting_human` の全フェーズが一括で戻るため片方だけでは呼ばない) → (5) 各裁定の続き(再評価または `pass-gate`)を行う。裁定 A の `resume` → `record_outcome` の順序は、この場面だけこの順に読み替える。
