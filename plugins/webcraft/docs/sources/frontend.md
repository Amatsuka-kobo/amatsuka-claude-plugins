# frontend の規律の出典と採否

`skills/frontend/SKILL.md` の規律を選んだ記録である。調査日は2026-12-04。候補は `docs/candidates.md` の frontend の35件で、採否は次のとおりである。

| 採否 | 行数 | 本文の規律 |
| --- | --- | --- |
| 維持(言い方を現行の規格に合わせたものを含む) | 30 | 32 |
| 他の規律へ統合 | 2 | |
| 削除 | 3 | |
| 追加 | 9 | 13 |
| 追加を見送り | 3 | |
| security へ | 3 | |

- 維持・統合・削除の計35行が、候補の35件に当たる。
- 表の1行が、本文の複数の規律に当たる行がある。本文の規律は計45件である。
- 「印」の列は、本文で `(既存より優先)` を付けたかを表す。
- 出典の URL は、調査の担当が開いて内容を確かめたものである。出典が「慣行」の規律は、規格や公的なガイドで確かめていない。バージョンか日付を公式のページで確かめられなかった出典は、末尾の表に【要確認】と書いた。

## 置き場

領域をまたぐ規律は、その規律を守るために変更するコードがある領域に置く。

- 画面の XSS・CSP・LLM の出力の描画は、変更するコードが画面にあるので frontend に置いた。
- トークンの扱いは、画面のコードで守れる部分だけを frontend に置いた。ブラウザのストレージに保存しない規律と、状態を変える要求に CSRF トークンを付ける規律である。
- トークンをサーバー側で保持する構成、Cookie の属性、サーバーでの CSRF の検証は、変更するコードがサーバーにあるので security に置く。
- ログイン後の戻り先のリダイレクトの許可リストは、サーバーでも画面でも実装されるので security に置く。

## アクセシビリティ

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| WCAG 2.2のレベル AA に適合させる | 維持 | | AI は2.1までの知識で書き、2.2で加わった基準を落とす見込みがある。WCAG 3は草案で、2.2を置き換えない | WCAG 2.2 |
| 意味を持つ HTML 要素で作る | 維持 | | div にクリックの処理を付ける実装を、既存のコードから写しやすい | APG Read Me First |
| role を付けた要素にキーボード操作を実装する | 維持 | | 候補の「ARIA は意味を補う場面に限る」を、合否を言える形に直した。role は付けただけではキーボード操作が付かない | APG Read Me First |
| キーボードだけで完結でき、フォーカスが抜け出せない箇所が無い | 維持 | | クリック専用の自作部品を作りやすい | WCAG 2.2の2.1.1・2.1.2 |
| outline を消すときは代わりの表示を与える | 維持 | | 見た目を整えるときに outline を消しやすい | WCAG 2.2の2.4.7 |
| フォーカスを受けた要素が固定表示の要素で覆われない | 維持 | | 2.2で加わった基準である | WCAG 2.2の2.4.11 |
| 操作の対象は24×24 CSS px 以上 | 維持 | | 数値の基準を持つ。候補の「距離で同じだけの余白」を、基準が定める円の考え方に直した | WCAG 2.2の2.5.8 |
| ドラッグに別の手段を用意する | 維持 | | 並べ替えをドラッグだけで作りやすい | WCAG 2.2の2.5.7 |
| 認証の入力欄で貼り付けとパスワードマネージャーを妨げない | 維持 | | 貼り付けを禁じる既存の実装を写しやすい。候補の言い方を、実装で起こる形に絞った | WCAG 2.2の3.3.8 |
| 入力済みの情報の再入力を求めない | 追加 | | 2.2で加わったレベル A の基準で、手順をまたぐ入力で省きやすい。基準が定める例外を書いた | WCAG 2.2の3.3.7 |
| 見えるラベルを付ける。誤りを文章で示す。autocomplete を付ける | 追加 | | プレースホルダーだけをラベルにする実装を書きやすい。本文では3件に分けた | WCAG 2.2の3.3.1・3.3.2・1.3.5 |
| 通知を role="status" で、重要で急ぎの内容を role="alert" で伝える | 追加 | | 視覚の表示だけを作りやすい。入力エラーを role="alert" で伝える方法と、フォーカスを移して伝える方法は、どちらも W3C が認める。本文では2件に分けた | WCAG 2.2の4.1.3、ARIA19 |
| コントラスト比は4.5:1以上、大きな文字と部品は3:1以上 | 追加 | | 数値の基準を持つ。配色を選ぶときに比を確かめない | WCAG 2.2の1.4.3・1.4.11 |
| 幅320 CSS px で横スクロールなし。200%の拡大で欠けない | 追加 | | 数値の基準を持つ。固定幅の実装を書きやすい。本文では2件に分けた | WCAG 2.2の1.4.10・1.4.4 |
| モーダルは dialog 要素で作る | 追加 | | 自作のモーダルは、フォーカスの閉じ込めと復帰を落としやすい | APG Dialog (Modal)、MDN dialog |

## 表示性能

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| Core Web Vitals の閾値 | 維持 | | 数値の基準を持つ。2026年3月に基準が厳しくなったという記述は二次情報だけにあり、公式のページは変わっていないので採らない | web.dev Web Vitals、web.dev INP |
| ラボ計測の値は目安として報告し、INP は実利用者のデータで判定する | 維持 | | ラボ計測は問題のある操作を見落とす。候補の「長いタスク」は、ラボでの代わりの指標である TBT に直した。本文では2件に分けた | web.dev INP |
| 代表的な OS とブラウザでの確認が済んでいないことを報告する | 削除 | | 特定の開発環境の事情から来た規律である。「ラボの値だけで達成を言い切らない」が同じ働きをする | 慣行 |
| 寸法を与え、後から差し込む内容の領域を確保する | 維持 | | 寸法の指定を省きやすい | web.dev CLS |
| 50ms を超える処理を分割する | 維持 | | 数値の基準を持つ。`isInputPending()` は現在は勧められていないので書かない | web.dev 長いタスク |
| 初期表示に使わないコードを遅延して読み込む | 削除 | | 合否の判断が主観に寄り、AI が指示なしで行う | 慣行 |
| LCP の候補の画像を遅延させない | 追加 | | 画像へ一律に `loading="lazy"` を付けやすい | web.dev LCP |
| 離脱の処理に unload を使わない | 追加を見送り | | 規律が無いと AI が違う実装をする、という見込みが低い。離脱の処理を書く場面が少ない | web.dev bfcache |
| アニメーションは transform で動かす | 追加を見送り | | AI が指示なしで行う見込みが高い | web.dev CLS |

## 状態

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 表示するだけの取得データを UI の状態へ複製しない | 維持 | | 取得結果を自前の状態に複製しやすい。編集中の下書きは複製して始めるので、対象外と書いた | 慣行 |
| キャッシュと再検証は既存の仕組みに任せる | 維持 | | 自前のキャッシュを書きやすい | 慣行 |
| 算出できる値を状態として保持しない | 維持 | | 状態同士を同期させる実装を書きやすい | 慣行 |
| 読み込み中・データなし・エラー・権限なしの表示を作る | 維持 | | 成功時の表示だけを作りやすい | 慣行 |
| 401と403の表示を分ける | 維持 | | 再認証と権限なしで動きが分かれる。画面の状態の網羅なので frontend に置いた | 慣行 |
| 送信中は再送信を受け付けず、処理中と示す | 維持 | | 候補にあった「送信ボタンは aria-disabled にする」は外した。規格の裏付けが無く、実務上の推奨にとどまる | 慣行 |

## 権限と秘密情報

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 権限の判定をクライアントのロールやフラグだけで完結させない | 維持 | 付ける | クライアントだけの制御は、エンドポイントを直接呼べば迂回される。画面の差分で合否を言えるよう、画面のコードの形で書いた | OWASP Top 10:2025の A01 |
| 隠す処理は見た目の調整にとどめる | 統合 | | 上の規律に統合した | 同上 |
| バンドルと公開される環境変数に秘密情報を入れない | 維持 | 付ける | API キーを公開される変数へ入れやすい | 慣行 |
| トークンをブラウザのストレージに保存しない | 維持 | | 候補の「HttpOnly Cookie に保存」のうち、画面のコードで守れる部分である。既存の構成の作り替えを求めないよう、印は付けない | RFC 10017(BCP 212) |
| トークンをサーバー側で保持し、Cookie に属性を付ける | security へ | | 置き場のセクションのとおり。候補の同じ1件の、サーバーで実装する部分である | RFC 10017(BCP 212) |
| 状態を変える要求に CSRF トークンかカスタムヘッダーを付ける | 追加 | | 候補のトークンの置き場の規律が、CSRF 対策を含んでいた。画面の差分で合否を言える部分を1件にした。サーバーが別の手段で検証する構成もあるので、印は付けない | OWASP CSRF Prevention Cheat Sheet |
| サーバーで CSRF を検証する | security へ | | 置き場のセクションのとおり | OWASP CSRF Prevention Cheat Sheet、RFC 10017 |

## 信頼できない内容の描画

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 文字列をテキスト用の API で描画する | 削除 | | フレームワークの標準で守られ、AI が指示なしで守る | OWASP XSS Prevention Cheat Sheet |
| 信頼できない HTML はサニタイザを通す | 維持 | 付ける | 守らないと XSS になる | OWASP XSS Prevention Cheat Sheet |
| LLM やツールの出力をサニタイザを通して描画する | 維持 | 付ける | LLM の出力は入力で操作できる。候補には印が無かったが、XSS に直結するので付けた。候補の「信頼できない入力として描画する」を、合否を言える形に直した | OWASP Top 10 for LLM Applications の Improper Output Handling |
| URL のスキームは http と https に限る | 維持 | 付ける | `javascript:` による XSS を防ぐ。文字列の前方一致では抜けるので、URL として解析すると書いた。範囲は信頼できない内容に限った | OWASP XSS Prevention Cheat Sheet |
| 外部の画像は操作まで読み込まない。リンクは遷移先を見せる | 維持 | 画像に付ける | 画像の自動の読み込みは、URL に埋めた会話の内容を外部へ送る。本文では画像とリンクの2件に分けた。リンクは利用者の操作を経るので、印は付けない | OWASP Top 10 for LLM Applications の Improper Output Handling |
| URL を経由して会話の内容が外部へ送られないようにする | 統合 | | 上の画像とリンクの規律に統合した。合否を言える形にするため、経路ごとの規律にした | 同上 |
| postMessage のオリジンを確かめる | 追加 | 付ける | 別オリジンからの入力で XSS になる | OWASP ASVS 5.0.0の3.5.5 |
| CSP で実行を許すスクリプトを絞る | 維持 | | 候補の「すべてのスクリプトに nonce を付ける」は、攻撃者が注入したタグにも nonce を付ける実装を招くので直した。CSP は多層防御で、欠けても単独では事故にならないので印は付けない | MDN CSP、OWASP ASVS 5.0.0の3.4.3 |
| HTML を受ける箇所への代入を Trusted Types に限る | 追加を見送り | | 既存のコード全体の変更を伴い、1つの変更のレビューで合否を言える形に書けない | Trusted Types |
| リダイレクトは許可リストの宛先に限る | security へ | | 置き場のセクションのとおり | OWASP ASVS 5.0.0の3.7.2 |

## テスト

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 利用者に見える手がかりで要素を取得する | 維持 | | テスト用の ID や CSS セレクターを選びやすい | Testing Library の query の優先順位 |
| 画面に現れる振る舞いを検証する | 維持 | | 内部の状態や呼び出しの回数を検証しやすい | 慣行 |
| キーボードだけでの操作を確かめる | 維持 | | 自動の検査だけでは、キーボード操作の漏れが残る | 慣行 |

## 出典の一覧

| 名前 | バージョン・状態 | 発行日 | URL |
| --- | --- | --- | --- |
| WCAG 2.2 | W3C Recommendation | 2023-10-05(2024-12-12に更新) | https://www.w3.org/TR/WCAG22/ |
| Understanding 4.1.3 Status Messages | WCAG 2.2の解説 | 【要確認】 | https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html |
| WCAG 3.0 | W3C Working Draft | 2026-09-10【要確認】 | https://www.w3.org/TR/wcag-3.0/ |
| ARIA Authoring Practices Guide(APG) | バージョンの記載なし | 【要確認】 | https://www.w3.org/WAI/ARIA/apg/ |
| APG Read Me First | 同上 | 【要確認】 | https://www.w3.org/WAI/ARIA/apg/practices/read-me-first/ |
| APG Dialog (Modal) | 同上 | 【要確認】 | https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ |
| MDN dialog | 日付の記載なし | 【要確認】 | https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/dialog |
| web.dev Web Vitals | | 2024-10-31更新 | https://web.dev/articles/vitals |
| web.dev INP | | 2025-09-02更新 | https://web.dev/articles/inp |
| web.dev CLS | | 2025-02-07更新 | https://web.dev/articles/optimize-cls |
| web.dev LCP | | 2025-03-31更新 | https://web.dev/articles/optimize-lcp |
| web.dev 長いタスク | | 2024-12-19更新 | https://web.dev/articles/optimize-long-tasks |
| web.dev bfcache | | 2026-10-16更新 | https://web.dev/articles/bfcache |
| RFC 10017(BCP 212)OAuth 2.0 for Browser-Based Applications | RFC | 2026-08 | https://www.rfc-editor.org/rfc/rfc10017.html |
| OWASP ASVS | 5.0.0 | 2025-05-30 | https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x12-V3-Web-Frontend-Security.md |
| OWASP Top 10 | 2025 | 【要確認】 | https://top10.owasp.org/2025/A01_2025-Broken_Access_Control |
| OWASP Top 10 for LLM Applications | 2025年版の LLM05を開いて確かめた。2026年版が出ている | 【要確認】 | https://genai.owasp.org/llmrisk/llm052025-improper-output-handling/ |
| OWASP XSS Prevention Cheat Sheet | 日付の記載なし | 【要確認】 | https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html |
| OWASP CSRF Prevention Cheat Sheet | 日付の記載なし | 【要確認】 | https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html |
| MDN CSP | 日付の記載なし | 【要確認】 | https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP |
| Trusted Types | W3C Working Draft | 2026-10-07【要確認】 | https://www.w3.org/TR/trusted-types/ |
| Testing Library の query の優先順位 | 日付の記載なし | 【要確認】 | https://testing-library.com/docs/queries/about/#priority |
