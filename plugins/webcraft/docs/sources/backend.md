# backend の規律の出典と採否

`skills/backend/SKILL.md` の規律を選んだ記録である。調査日は2026-12-04。候補は `docs/candidates.md` の backend の39件で、採否は次のとおりである。

| 採否 | 行数 | 本文の規律 |
| --- | --- | --- |
| 維持(言い方を現行の規格に合わせたものを含む) | 31 | 35 |
| 他の規律へ統合 | 2 | |
| 削除 | 6 | |
| 追加 | 14 | 15 |
| 追加を見送り | 1 | |
| security へ | 1 | |

- 維持・統合・削除の計39行が、候補の39件に当たる。
- 表の1行が、本文の複数の規律に当たる行がある。本文の規律は計50件である。
- 「印」の列は、本文で `(既存より優先)` を付けたかを表す。
- 出典の URL は、調査の担当が開いて内容を確かめたものである。出典が「慣行」の規律は、規格や公的なガイドで確かめていない。バージョンか日付を公式のページで確かめられなかった出典は、末尾の表に【要確認】と書いた。

## 置き場

領域をまたぐ規律は、その規律を守るために変更するコードがある領域に置く。次の規律は、変更するコードが API のハンドラーやサービス層にあるので backend に置いた。候補の一覧の security と data にも同じ規律があり、security と data の本文には載せない。

- 認可の強制。共通の層、既定の拒否、利用者の特定、リソース単位とプロパティ単位の確認、判定の失敗時の拒否が当たる。security の候補の「認可と最小権限」「例外時の安全側」と重なる。
- 利用者ごとのキャッシュのキーと認可。security の候補の「認可と最小権限」と重なる。
- ログのマスク。security と data の候補と重なる。
- コードから秘密情報を読むときの決まり。設計書は「秘密情報をコードで扱うときの決まり」を security の例に挙げるが、平文で書かないことと、未設定のときの起動の失敗は、アプリの設定を読むコードで守るので backend に置いた。保管先は infra に置く。
- トランザクションと外部の呼び出しの順序、outbox。data の候補の「トランザクションとイベント」と重なる。
- MCP のツールの出力の扱い。設計書は「AI への入力と出力」を security の例に挙げるが、ツールの出力を組み立てるコードは MCP サーバーにあるので backend に置いた。

リダイレクトの追従先の制限は、サーバーが URL を取得するときの宛先の制限と同じ規律なので security に置く。

## 印

印は、守らないと事故や情報漏えいにつながる規律に付けた。重複した書き込みにつながる規律には、すべて付けた。書き込みのリトライ、結果が不明な失敗の返し方、重複して届く webhook とメッセージの処理が当たる。

印の付いた規律は、既存の妥当な設計を作り直させないよう、条件を狭く書いた。

## API の契約

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 契約を OpenAPI で定義し、実装と食い違わせない | 維持 | | 契約を先に決めるか、コードから後追いで作るかで実装が分かれる | OpenAPI Specification 3.2.1 |
| 入力を境界でスキーマと照合する | 削除 | | AI が指示なしで行う | 慣行 |
| 未知のフィールドの扱いを明示する | 維持 | | 既存のコードの流儀に流されやすく、更新系で素通しにすると項目の上書きにつながる | OWASP API Security Top 10 2023の API3 |
| 後方互換を損なう変更はバージョンを分ける | 維持 | | 手間がかかり省かれやすい | 慣行 |
| Deprecation と Sunset のヘッダーを付ける | 追加 | | 手間がかかり省かれやすい。Deprecation ヘッダーは2025年3月に標準化された。非推奨にする時点と、提供を終える日が決まった時点で、条件を分けた | RFC 9745、RFC 8594 |
| REST の API のエラーを `application/problem+json` で返す | 維持 | | 独自のエラーの形式が出やすい。RFC 9457は RFC 7807を置き換えた現行版である。MCP サーバーのエラーは別の規律が定めるので、範囲を REST の HTTP API に限った | RFC 9457 |
| エラーの応答に内部の情報を載せない | 維持 | 付ける | 例外のメッセージをそのまま返す既存の実装を写しやすい。候補の「内部の ID」は範囲が決まらないので、載せないものを具体的に書いた。問い合わせに使うリクエスト ID は載せてよい | RFC 9457、OWASP API Security Top 10 2023の API8 |
| 資格情報を伴う API の CORS を許可リストにする | 追加 | 付ける | 事故につながるのは、資格情報を許しながら Origin をそのまま返す設定である。資格情報を伴わない公開の API では全オリジンの許可が正しいので、条件を限った | OWASP API Security Top 10 2023の API8 |
| 冪等キーを利用者ごとに区切り、本文が違う要求を拒否する | 追加 | | Idempotency-Key ヘッダーは Internet-Draft のままなので、ヘッダーの名前と状態コードは規律に固定しない | draft-ietf-httpapi-idempotency-key-header-09 |

## 認可

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 認証と認可を共通の層で強制する | 維持 | 付ける | ハンドラーごとの確認は漏れやすい | OWASP API Security Top 10 2023の API5 |
| 既定で拒否する | 維持 | 付ける | 漏れると権限の突破につながる | 同上 |
| 利用者を検証済みのトークンかサーバー側のセッションから特定する | 維持 | 付ける | リクエストの本文の ID を信じる既存の実装を写させない。サーバー側のセッションで特定する構成もあるので、加えた | OWASP API Security Top 10 2023の API1 |
| 利用者のいない経路は送信元を認証して受ける | 追加 | | 利用者の特定と既定の拒否を字義どおりに当てると、webhook の受け口やキューの処理が受けられなくなる | 慣行 |
| リソースへの操作が許されていることを確かめる | 維持 | 付ける | ID で取得するだけの実装を書きやすい。基準は所有ではなく、操作が許されているかである。取得の条件に含める方法も、読み込んだ後に確かめる方法も認めた | OWASP API Security Top 10 2023の API1 |
| 返す項目と更新を許す項目をスキーマで限る | 維持 | 付ける | モデルをそのまま返す、そのまま更新する実装を写しやすい | OWASP API Security Top 10 2023の API3 |
| 判定が失敗したときは許可として扱わない | 維持 | 付ける | 候補の「連携先の呼び出しが失敗したときは拒否して終える」は、通知のような必須でない呼び出しにも当たり、縮退の処理を消させる。対象を、検証と認可の判定と、判定に必要な呼び出しに限った | 慣行 |

## 連携先の呼び出し

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 接続と応答にタイムアウトを設定する | 維持 | | タイムアウトを書かずに呼ぶ実装が出やすい | Google SRE Book の Addressing Cascading Failures |
| 残りの期限を引き継ぐ | 追加 | | 引き継がないと、呼び出し元が諦めた後も処理が資源を使い続ける | 同上 |
| リトライに上限を設け、指数バックオフとジッタを使う | 維持 | | 調査の案にあった「試行は3回まで、リトライの割合は10%未満」は、Google の運用の例なので載せない | Google SRE Book の Handling Overload |
| 一時的な失敗だけをリトライし、Retry-After に従う | 追加 | | 全部の例外を一律にリトライする実装が出やすい。本文では2件に分けた。Retry-After が残りの期限を超えるときは打ち切る | Google SRE Book、RFC 9110、RFC 6585 |
| リトライは1つの層だけで行う | 追加 | | 層ごとにリトライすると、試行の回数が掛け算で増える | Google SRE Book、AWS Builders' Library |
| 処理されたかを判別できない書き込みは、重複を防げるときだけリトライする | 維持 | 付ける | 重複した書き込みは事故になる。候補の2件を1件にした。処理されていないと判別できる失敗は、リトライしてよいと書いた。outbox の再送と両立させるためである | RFC 9110の9.2.2 |
| 冪等にできない書き込みはリトライしない | 統合 | | 上の規律に統合した | 同上 |
| 結果が不明な失敗を区別して返す | 維持 | 付ける | 失敗とだけ返すと、呼び出し元が再実行して二重に書き込む。分類の軸を「処理されたかどうか」にし、対象を書き込みに限った | 慣行 |
| サーキットブレーカを置く | 削除 | | 置くべき条件を合否の言える形に書けない。確かめた一次情報にも、この名前での規定は無かった | 慣行 |
| 連携先の応答を検証する | 追加 | 付ける | 連携先の応答を信頼して素通しにする実装が出やすい | OWASP API Security Top 10 2023の API10 |
| リダイレクトは許可した宛先にだけ追従する | security へ | | 置き場のセクションのとおり | OWASP API Security Top 10 2023の API10 |
| webhook の署名を検証する | 追加 | 付ける | 検証を省くと、偽のイベントを受け入れる。署名の方式は提供元ごとに違うので、提供元が定める方式で検証すると書いた。定数時間の比較は、HMAC の照合に当たる | Standard Webhooks |
| 重複して届く前提で処理する | 追加 | 付ける | 配信が1回だけと仮定した実装が出やすい。処理済みの ID を別のトランザクションで記録すると、処理が失われるか重複する | Standard Webhooks、慣行 |

## 資源の上限

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| レートとリクエストに上限を設ける | 維持 | | 上限は省かれやすい。レートは利用者かクライアントごと、他はリクエストごとの上限である。本文では2件に分けた | OWASP API Security Top 10 2023の API4 |
| 超過の種類ごとに状態コードを返す | 追加 | | 400や500を返す実装が出やすい。サイズの超過に429を返すと、クライアントが待ってから同じ要求を送り直す。RateLimit ヘッダーは標準化が未了なので載せない | RFC 6585、RFC 9110 |
| 待ち行列と同時実行数に上限を置く | 追加を見送り | | 上限の値を合否の言える形に書けない | Google SRE Book |

## キャッシュ

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| キーに結果を変える要素を含め、共有のキャッシュに保存させない | 維持 | 付ける | URL だけをキーにする実装が出やすく、他の利用者へ情報が漏れる。本文では2件に分けた。既存の `no-store` を弱めないよう、`private` か `no-store` と書いた | RFC 9111 |
| キャッシュから返すときも認可を通す | 維持 | 付ける | 権限を失った利用者に返し続ける | 慣行 |

## 並行性とトランザクション

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| トランザクションの境界を明示する | 削除 | | 合否を言える形に書けない | 慣行 |
| 外部の呼び出しをトランザクションの内側で行わない | 維持 | | 外部の呼び出しの待ちでロックを保持し続ける実装が出やすい。与信のように結果を見てから書き込む呼び出しは、トランザクションを開く前に行うと書いた | 慣行 |
| outbox などの仕組みを使う | 維持 | | 更新と送信の一方だけが成立する実装が出やすい。再送で重複し得るので、送信先が重複を防げることを確かめると書いた | 慣行 |
| 書き戻す更新の競合を防ぐ | 維持 | | 候補の「楽観ロックなどで検出する」を、手段の列挙に直した。行のロックも認めた | RFC 9110の13.1.1 |

## 可観測性

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 構造化した形式でログを出す | 維持 | | 文字列を連結したログが出やすい。構造化は、改行によるログの偽造の対策にもなる | OWASP Logging Cheat Sheet |
| ログとテレメトリーでマスクする | 維持 | 付ける | リクエスト全体や例外をそのまま出すログを写しやすい。監査ログに残す識別子との区別は、security の本文と合わせて決める | OWASP Logging Cheat Sheet、OpenTelemetry の Handling sensitive data |
| OpenTelemetry で記録する | 維持 | | 計装は指示が無いと入らない | OpenTelemetry Semantic Conventions 1.45.0 |
| スパンの名前とメトリクスの属性に取り得る値の少ない値を使う | 追加 | | 生のパスや利用者 ID を使う実装が出やすい。スパンの属性の `url.path` はセマンティック規約で必須なので、対象を名前とメトリクスの属性に限った | OpenTelemetry の HTTP spans |
| `traceparent` を付け、信頼できる呼び出し元のものを引き継ぐ | 維持 | | 候補の「相関 ID を伝える」を標準のヘッダーに直した。信頼できないクライアントのものを引き継ぐと、サンプリングを操作される | W3C Trace Context Level 1 |

## 秘密情報

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 設定値を実行環境から注入する | 削除 | | AI が指示なしで行う | 慣行 |
| 秘密情報を平文で書かず、必須のものが未設定なら起動を失敗させる | 維持 | 付ける | 環境変数の読み出しに開発用の既定値を付ける実装が出やすい。暗号化してリポジトリに置く設計と、管理の仕組みから実行時に取得する設計を妨げないよう、「平文で書かない」と書いた。本文では2件に分けた | 慣行 |

## エラーの後始末

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 取り消せる副作用を取り消してから終える | 削除 | | 「取り消せる」の範囲が規律から決まらず、合否を言えない | 慣行 |
| 取り消せない書き込みの後の失敗は、自動で補償せず人の判断に委ねる | 削除 | | 特定の運用の方針から来た規律である。補償の処理を設計に持つシステムでは、守ると害になる | 慣行 |

## MCP サーバー

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 1つのツールが担う責務は1つにする | 統合 | | 「読み取りと書き込みを分ける」に統合した。仕様の条文ではなく、合否を言いにくい | 慣行 |
| 読み取りと書き込みのツールを分ける | 維持 | | 分けないと注釈を正しく付けられない | 慣行 |
| inputSchema に型・範囲・列挙値を書く | 維持 | | 範囲と列挙値は省かれやすい。仕様は、サーバーに全部の入力の検証を求める | MCP 2026-07-28の Tools |
| 注釈を実際の動作のとおりに設定する | 維持 | 付ける | 書き込みのツールに readOnlyHint を付けると、クライアントが確認を省く | MCP 2026-07-28の schema |
| 出力の外部由来のテキストを区別できる項目に分け、URL と画像の記法を必要なものに限る | 維持 | 付ける | 仕様が求めるのは出力の無害化である。候補の「外部の URL・画像の記法・制御文字を除く」は、URL を返すことが役目のツールを壊し、改行まで除く。本文では2件に分けた | MCP 2026-07-28の Tools |
| エラーを `isError: true` で返す | 追加 | | 例外を投げてプロトコルのエラーにすると、モデルが引数を直して再試行できない | MCP 2026-07-28の Tools |
| stdout に MCP のメッセージ以外を書かない | 追加 | | デバッグの出力が stdout に混ざると通信が壊れる | MCP 2026-07-28の stdio |

## テスト

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 正常系以外のケースを書く | 維持 | | 正常系のテストに偏りやすい | 慣行 |

## 出典の一覧

| 名前 | バージョン・状態 | 発行日 | URL |
| --- | --- | --- | --- |
| OWASP API Security Top 10 | 2023 | 2023年【月は要確認】 | https://api-security.owasp.org/editions/2023/en/0x11-t10 |
| RFC 9457 Problem Details for HTTP APIs | RFC | 2023年7月 | https://www.rfc-editor.org/info/rfc9457 |
| RFC 9110 HTTP Semantics | RFC | 2022年6月 | https://www.rfc-editor.org/rfc/rfc9110.txt |
| RFC 9111 HTTP Caching | RFC | 2022年6月 | https://www.rfc-editor.org/rfc/rfc9111.txt |
| RFC 6585 Additional HTTP Status Codes | RFC | 2012年4月 | https://www.rfc-editor.org/rfc/rfc6585.txt |
| RFC 8594 The Sunset HTTP Header Field | RFC(Informational) | 2019年5月 | https://www.rfc-editor.org/rfc/rfc8594.txt |
| RFC 9745 The Deprecation HTTP Response Header Field | RFC | 2025年3月 | https://www.rfc-editor.org/info/rfc9745 |
| Idempotency-Key ヘッダー | draft-ietf-httpapi-idempotency-key-header-09。標準化は未了 | 2026-11-21【要確認】 | https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/ |
| RateLimit ヘッダー | draft-ietf-httpapi-ratelimit-headers-12。標準化は未了 | 2026-11-20【要確認】 | https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/ |
| MCP の仕様の Tools | 2026-07-28 | 【要確認】 | https://modelcontextprotocol.io/specification/2026-07-28/server/tools |
| MCP の仕様の stdio | 2026-07-28 | 【要確認】 | https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio |
| OpenAPI Specification | 3.2.1 | 2026-09-10 | https://spec.openapis.org/oas/latest.html |
| OpenTelemetry Semantic Conventions | 1.45.0 | 【要確認】 | https://opentelemetry.io/docs/specs/semconv/ |
| OpenTelemetry の HTTP spans | Stable | 【要確認】 | https://opentelemetry.io/docs/specs/semconv/http/http-spans/ |
| OpenTelemetry の Handling sensitive data | 記載なし | 【要確認】 | https://opentelemetry.io/docs/security/handling-sensitive-data/ |
| W3C Trace Context | Level 1は Recommendation | 2021-11-23 | https://www.w3.org/TR/trace-context/ |
| Google SRE Book の Handling Overload | 記載なし | 【要確認】 | https://sre.google/sre-book/handling-overload/ |
| Google SRE Book の Addressing Cascading Failures | 記載なし | 【要確認】 | https://sre.google/sre-book/addressing-cascading-failures/ |
| AWS Builders' Library の Timeouts, retries, and backoff with jitter | 記載なし | 【要確認】 | https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter |
| Standard Webhooks | 記載なし | 【要確認】 | https://raw.githubusercontent.com/standard-webhooks/standard-webhooks/main/spec/standard-webhooks.md |
| OWASP Logging Cheat Sheet | 記載なし | 【要確認】 | https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html |
