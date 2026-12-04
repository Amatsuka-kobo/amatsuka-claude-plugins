# data の規律の出典と採否

`skills/data/SKILL.md` の規律を選んだ記録である。調査日は2026-12-04。候補は `docs/candidates.md` の data の29件で、採否は次のとおりである。

| 採否 | 行数 | 本文の規律 |
| --- | --- | --- |
| 維持(言い方を現行の規格に合わせたものを含む) | 21 | 25 |
| 削除 | 4 | |
| 他の領域へ | 6 | |
| 追加 | 5 | 5 |
| 追加を見送り | 1 | |

- 候補の29件は、維持の21行、削除の4行、他の領域への6行のうち候補から来た4行に当たる。他の領域への残りの2行は、調査から出た追加の案である。
- 表の1行が、本文の複数の規律に当たる行がある。本文の規律は計30件である。
- 「印」の列は、本文で `(既存より優先)` を付けたかを表す。
- 出典の URL は、調査の担当が開いて内容を確かめたものである。出典が「慣行」の規律は、規格や公的なガイドで確かめていない。バージョンか日付を公式のページで確かめられなかった出典は、末尾の表に【要確認】と書いた。

## 置き場

領域をまたぐ規律は、その規律を守るために変更するコードがある領域に置く。data に置いたのは、スキーマ・マイグレーション・クエリ・データの保存のコードで守る規律である。

- 個人情報の列の機密区分と保持期間、複製先の扱い、検索や AI 向けのデータの閲覧権限は、保存するデータの定義とクエリで守るので data に置いた。
- 分離レベルとトランザクションのやり直しは、DBMS の動きに依る規律なので data に置いた。トランザクションと外部の呼び出しの順序、outbox は backend に置く。
- ログと画面でのマスクは、ログを出すコードで守るので backend に置く。
- バックアップの取得と保管、復元の検証は、IaC と運用の定義で守るので infra に置く。
- 機密のデータを URL に入れない規律は、API と画面の両方で守るので security に置く。

## 印

印を付けたのは、条件を1文で書けて例外が要らず、守らないと事故や情報漏えいにつながる規律である。本文の30件のうち4件に付けた。

- 共有の環境に適用済みのマイグレーションを書き換えない。
- 書き換えと削除ができない保管先に、個人情報の本文を書かない。
- 本番の個人情報を、開発・検証・テストの環境へ複製しない。
- 検索の絞り込みの条件を、サーバーで検証した利用者の権限から作る。

段階に分けるマイグレーション、書き込みを止めない DDL、行を分けるテーブルの絞り込みには、印を付けていない。停止を許す運用や、クエリごとに条件を書く既存の設計があり、印を付けると作り直しを求める。

## マイグレーション

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 改名・型の変更・削除を段階に分ける | 維持 | | 1回の変更で改名する既存のマイグレーションに倣いやすい。守らないと、稼働中の古いバージョンのアプリが壊れる | Martin Fowler の Parallel Change、Evolutionary Database Design |
| 各段階で1つ前のバージョンのアプリが動く | 維持 | | 上の規律の合否の基準になる。候補の「戻せる状態を保つ」は、戻し方が決まらないので、アプリが動く状態で書いた | Evolutionary Database Design |
| 書き込みを止めない方式を選ぶ。大量の更新は小さなバッチに分ける | 維持 | | 安全な方式は DBMS ごとに違う。候補の「ロックの短い方式」は基準が曖昧なので、書き込みを止めないことで書いた。本文では2件に分けた | PostgreSQL の Explicit Locking と ALTER TABLE、MySQL の Online DDL Operations |
| ロック待ちの時間の上限を設ける | 追加 | | 待っている DDL が、後に来る書き込みを止める場合がある | PostgreSQL の Client Connection Defaults、MySQL の Metadata Locking |
| 適用済みのマイグレーションを書き換えない | 追加 | 付ける | 既存のファイルを直して済ませる実装に流れやすい。適用済みの環境と定義が食い違う | Evolutionary Database Design |

## 制約とクエリ

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 一意性と参照整合性を DB の制約としても定義する | 維持 | | 既存のスキーマに制約が無いと、倣って省く。確認してから挿入する実装は、同時の要求で破れる | 慣行 |
| クエリをパラメータ化する | 削除 | | AI が指示なしで守る | 慣行 |
| 索引があることを確かめ、ループの中でクエリを発行しない | 維持 | | 候補の「実行計画を確かめる」は、DB に接続できない場面で合否を言えないので、索引の有無で書いた。本文では2件に分けた | 慣行 |
| キーセット方式でページングする | 維持 | | OFFSET は読み飛ばす行も取り出すので、大きなオフセットで遅い。順序が一意でないと、取得する行が定まらない | Markus Winand の no-offset、PostgreSQL の SELECT |
| 不変条件ごとに分離レベルかロックを選び、中断されたトランザクションをやり直す | 維持 | | 既定の分離レベルは DBMS で違う。候補の「分離レベルを明示する」は、何を明示するかが曖昧なので書き直した。本文では2件に分けた | PostgreSQL の Transaction Isolation、MySQL の Transaction Isolation Levels と Deadlocks |
| 更新と同じトランザクションで outbox に書く | 他の領域へ | | 置き場のセクションのとおり。backend にある | microservices.io の Transactional outbox |

## アクセス範囲

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 行を分けるテーブルは、すべてのクエリに当たる仕組みで絞り込む | 維持 | | クエリごとの条件の書き忘れで、テナントの間でデータが漏れる。行レベルセキュリティを持たない DBMS があるので、共通のデータアクセス層も挙げた | OWASP ASVS 5.0.0の V8、PostgreSQL の Row Security Policies |
| 実行時の接続に、マイグレーション用とは別の DB ユーザーを使う | 維持 | | スキーマを変える権限を持つ接続で、アプリを動かす実装に流れやすい | OWASP ASVS 5.0.0の13.2.2 |

## 個人情報と保持

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 機密区分を決めて記録する | 維持 | | 指示が無いと、区分を決めずに列を足す | OWASP ASVS 5.0.0の14.1.1・14.1.2 |
| 個人情報の項目を、用途を説明できるものに絞る | 維持 | | 念のための列を足しやすい | OWASP ASVS 5.0.0の14.2.6 |
| 保存時と通信時に暗号化する | 削除 | | 通信の暗号化は AI が既定で守る。保存時の暗号化は、DB やストレージの設定で決まる | OWASP ASVS 5.0.0の14.1.2 |
| ログと画面でマスクする | 他の領域へ | | 置き場のセクションのとおり。backend にある | OWASP ASVS 5.0.0の16.2.5 |
| 保持期間を決め、期限を過ぎたデータを削除する | 維持 | | 削除の処理は、指示が無いと書かない。期間をエージェントが選ぶと害になるので、決まっていなければ判断を仰ぐと書いた | OWASP ASVS 5.0.0の14.2.7 |
| 複製先を、元のデータと同じ機密区分として扱う | 維持 | | 複製先を派生物として軽く扱いやすい。埋め込みからは元の文章を復元できる | OWASP Top 10 for LLM Applications 2026の LLM09、OWASP ASVS 5.0.0の14.2.4 |
| 元のデータの削除を、複製先にも行う | 追加 | | 複製先に残ると、削除したデータが検索の結果に現れる | OWASP Top 10 for LLM Applications 2026の LLM09 |
| 書き換えと削除ができない保管先に、個人情報の本文を書かない | 維持 | 付ける | 一度書くと消せない | OWASP ASVS 5.0.0の16.2.5 |
| 本番の個人情報を、開発・検証・テストの環境へ複製しない | 追加 | 付ける | 不具合の再現のために、本番のデータを持ち込みやすい。調査の担当は出典を公式のページで確かめられなかったので、慣行とした | 慣行 |
| 機密のデータを URL に入れない | 他の領域へ | | 置き場のセクションのとおり。security に置く | OWASP ASVS 5.0.0の14.2.1 |
| 機密のデータの応答をキャッシュさせない | 追加を見送り | | backend のキャッシュの規律が、利用者ごとの応答を共有のキャッシュに保存させないと定める | OWASP ASVS 5.0.0の14.3.2 |

## 検索と AI 向けのデータ

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 閲覧権限をチャンクごとのメタデータとして付ける | 維持 | | 権限を持たない検索用の複製を作りやすい | OWASP Top 10 for LLM Applications 2026の LLM09 |
| 絞り込みをインデックスへのクエリの条件に含め、条件をサーバーで検証した権限から作る | 維持 | 条件を作る規律に付ける | 候補の「閲覧できるデータだけに絞ってから返す」は、検索した後の後処理でも満たせる。後処理では、件数や所要時間から他のテナントの内容を推測される。2026年版は、クライアントが送る範囲の指定を、制御として扱わないよう求める。本文では2件に分けた | OWASP Top 10 for LLM Applications 2026の LLM09・LLM02 |
| 会話の履歴とプロンプトに、個人情報と同じ扱いを当てる | 維持 | | 会話の履歴を、期限なしで保存する実装に流れやすい。候補の後半の「システムプロンプトに秘密情報を入れない」は security に置く | OWASP Top 10 for LLM Applications 2026の LLM02 |

## 時刻と数値

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 時点を UTC の瞬間として保存する | 維持 | | 候補の「タイムゾーン付きの型で保存する」は、その型を持つ DBMS に偏る。タイムゾーンを持たない型に UTC を入れる運用もあるので、DBMS を問わない言い方に直した | PostgreSQL wiki の Don't Do This、MySQL の DATE, DATETIME, and TIMESTAMP Types |
| 将来の予定を、現地時刻とタイムゾーン名の組で保存する | 追加 | | UTC に変換して保存すると、タイムゾーンの規則が変わったときに現地時刻がずれる | RFC 9557 |
| 暦日を date 型で保存する | 維持 | | 午前0時の時点で代用しやすい | 慣行 |
| 時点から暦日を求めるときのタイムゾーンを明示する | 維持 | | サーバーやセッションの既定のタイムゾーンに流される | 慣行 |
| 金額を整数か decimal で持ち、通貨コードを併記する | 維持 | | 通貨コードの併記は省かれやすい。候補の「集計値」は、金額に絞った | PostgreSQL wiki の Don't Do This |

## バックアップと復旧

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| バックアップの間隔と保持期間を、復旧の目標から決める | 他の領域へ | | 置き場のセクションのとおり。infra にバックアップの保持期間の規律がある | CISA の StopRansomware Guide |
| バックアップからの復元を実際に行って確かめる | 他の領域へ | | 置き場のセクションのとおり。infra に置く | CISA の StopRansomware Guide |
| バックアップを、本番と別の資格情報と保管先に置く | 他の領域へ | | 調査から出た追加の案である。infra に置く | CISA の StopRansomware Guide |

## データの契約

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 他のシステムが読むスキーマを変えるときは、影響を確かめる | 削除 | | 利用する側がリポジトリの外にあると、確かめられず、合否を言えない | 慣行 |
| 互換性を保てない変更は、バージョンを分ける | 削除 | | backend の API の契約の規律と同じ内容である | 慣行 |

## 出典の一覧

| 名前 | バージョン・状態 | 発行日 | URL |
| --- | --- | --- | --- |
| Martin Fowler の Parallel Change | | 2014-05-13 | https://martinfowler.com/bliki/ParallelChange.html |
| Fowler と Sadalage の Evolutionary Database Design | | 2016-05 | https://martinfowler.com/articles/evodb.html |
| PostgreSQL の Explicit Locking | 現行の文書 | 【要確認】 | https://www.postgresql.org/docs/current/explicit-locking.html |
| PostgreSQL の ALTER TABLE | 現行の文書 | 【要確認】 | https://www.postgresql.org/docs/current/sql-altertable.html |
| PostgreSQL の Client Connection Defaults | 現行の文書 | 【要確認】 | https://www.postgresql.org/docs/current/runtime-config-client.html |
| PostgreSQL の SELECT | 現行の文書 | 【要確認】 | https://www.postgresql.org/docs/current/sql-select.html |
| PostgreSQL の Transaction Isolation | 現行の文書 | 【要確認】 | https://www.postgresql.org/docs/current/transaction-iso.html |
| PostgreSQL の Row Security Policies | 現行の文書 | 【要確認】 | https://www.postgresql.org/docs/current/ddl-rowsecurity.html |
| PostgreSQL wiki の Don't Do This | コミュニティの注意書き | 【要確認】 | https://wiki.postgresql.org/wiki/Don't_Do_This |
| MySQL の Online DDL Operations | 8.4 | 【要確認】 | https://dev.mysql.com/doc/refman/8.4/en/innodb-online-ddl-operations.html |
| MySQL の Metadata Locking | 8.4 | 【要確認】 | https://dev.mysql.com/doc/refman/8.4/en/metadata-locking.html |
| MySQL の Transaction Isolation Levels | 8.4 | 【要確認】 | https://dev.mysql.com/doc/refman/8.4/en/innodb-transaction-isolation-levels.html |
| MySQL の Deadlocks | 8.4 | 【要確認】 | https://dev.mysql.com/doc/refman/8.4/en/innodb-deadlocks-handling.html |
| MySQL の DATE, DATETIME, and TIMESTAMP Types | 8.4 | 【要確認】 | https://dev.mysql.com/doc/refman/8.4/en/datetime.html |
| Markus Winand の no-offset | | 2014-08-06(2023-09-08に更新) | https://use-the-index-luke.com/no-offset |
| microservices.io の Transactional outbox | 日付の記載なし | 【要確認】 | https://microservices.io/patterns/data/transactional-outbox.html |
| OWASP ASVS の V14 Data Protection | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x23-V14-Data-Protection.md |
| OWASP ASVS の V8 Authorization | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x17-V8-Authorization.md |
| OWASP ASVS の V13 Configuration | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x22-V13-Configuration.md |
| OWASP ASVS の V16 Security Logging and Error Handling | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x25-V16-Security-Logging-and-Error-Handling.md |
| OWASP Top 10 for LLM Applications の LLM09 | 2026 | 2026-08-04【要確認】 | https://genai.owasp.org/llm2026/llm092026-vector-and-embedding-weaknesses/ |
| OWASP Top 10 for LLM Applications の LLM02 | 2026 | 2026-08-04【要確認】 | https://genai.owasp.org/llm2026/llm022026-sensitive-information-disclosure/ |
| RFC 9557 | RFC | 2024-04 | https://www.rfc-editor.org/rfc/rfc9557.html |
| CISA の StopRansomware Guide | | 2023-09 | https://www.cisa.gov/stopransomware/ransomware-guide |
