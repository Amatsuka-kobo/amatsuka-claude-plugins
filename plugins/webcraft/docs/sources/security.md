# security の規律の出典と採否

`skills/security/SKILL.md` の規律を選んだ記録である。調査日は2026-12-04。候補は `docs/candidates.md` の security の42件で、採否は次のとおりである。

| 採否 | 行数 | 本文の規律 |
| --- | --- | --- |
| 維持(言い方を現行の規格に合わせたものを含む) | 27 | 32 |
| 他の規律へ統合 | 3 | |
| 削除 | 3 | |
| 他の領域へ | 9 | |
| 追加 | 14 | 16 |
| 追加を見送り | 3 | |

- 維持・統合・削除・他の領域への計42行が、候補の42件に当たる。
- 表の1行が、本文の複数の規律に当たる行がある。本文の規律は計48件である。
- 「印」の列は、本文で `(既存より優先)` を付けたかを表す。
- 出典の URL は、調査の担当が開いて内容を確かめたものである。出典が「慣行」の規律は、規格や公的なガイドで確かめていない。バージョンか日付を公式のページで確かめられなかった出典は、末尾の表に【要確認】と書いた。
- OWASP Top 10 for LLM Applications の2026年版と OWASP Top 10:2025は、項目の表題だけを確かめた項目がある。該当の行に「表題のみ」と書いた。

## 置き場

領域をまたぐ規律は、その規律を守るために変更するコードがある領域に置く。変更するコードが複数の領域にあり、1つに決まらない規律は security に置く。security に置いたのは、次の規律である。

- トークンの検証、OAuth のフロー、セッションと Cookie、状態の ID。認証と認可の仕組みそのものを作るコードで守る。
- サーバーが取得する URL の制限、注入の防止、アップロードされたファイルの扱い。API のハンドラーにも、バッチにも、MCP サーバーにも現れる。
- AI とエージェントの入力と出力の扱い。モデルを呼ぶコードは、どの領域にも現れる。
- 依存と MCP サーバーの導入。どの領域の作業でも起こる。

他の領域の本文にある規律は、security に載せない。

- 利用者の特定、既定の拒否、リソース単位の認可、判定ができないときの扱い、利用者ごとのキャッシュ、エラーの応答、CORS、ログインの試行の上限、ログのマスクは backend にある。
- 最小権限のロール、秘密情報の保管先、監査ログの保管先、CI のサプライチェーンは infra にある。
- 監査ログに個人情報の値を書かない規律、検索や AI 向けのデータの閲覧権限、個人情報の保持は data にある。
- 信頼できない内容の描画、CSP、バンドルに秘密情報を入れない規律は frontend にある。

他の領域の記録が security に置くとした規律は、次のとおり受け取った。

- frontend から、トークンのサーバー側での保持、Cookie の属性、サーバーでの CSRF の検証、リダイレクトの宛先の制限を受け取った。
- backend から、リダイレクトの追従先の制限を受け取った。サーバーが取得する URL の規律に含めた。
- data から、機密のデータを URL に入れない規律、システムプロンプトに秘密情報を入れない規律、パラメータにできない箇所の SQL の組み立てを受け取った。
- backend のログのマスクとの区別として、監査ログの利用者 ID と対象の ID はマスクしない、と書いた。

## 印

印を付けたのは、条件を1文で書けて例外が要らず、守らないと事故や情報漏えいにつながる規律である。本文の48件のうち12件に付けた。

- 宛先が一致しないアクセストークンを拒否する。
- トークンは、署名か MAC を検証してから中身を使う。
- 受け取ったトークンを、宛先に含まれない API へ転送しない。
- アクセストークン・API キー・パスワードを、URL に入れない。
- Cookie で認証する状態を変える要求は、サーバーで CSRF を検証する。
- 外部の入力から決まる URL の取得で、IANA の特殊用途アドレスの登録にあるアドレスのうち、グローバルに到達できるとされたもの以外への接続を拒否する。
- 外部の入力を引数に含むコマンドを、シェルを介さずに実行する。
- 外部の入力を、SQL の文字列へ連結しない。
- 認可とポリシーの強制を、LLM の外のコードで行う。
- システムプロンプトとモデルへ渡す文脈に、秘密情報を入れない。
- 新しい依存を追加する前に、パッケージの実在と公開元を確かめる。
- MCP サーバーとプラグインの導入では、出所と起動コマンドを示して承認を得る。

印の付いた規律の条件は、対象ではなく操作で書いた。トークンの転送は、連携先という対象ではなく、トークンの宛先に含まれない API へ送る操作で書いた。同じ信頼の範囲の中でトークンを引き回す既存の構成は、条件に当たらない。

候補で印が付いていた規律のうち、例外が要るものからは印を外した。

- redirect_uri の完全一致は、ネイティブアプリの loopback のポート番号という例外がある。
- 人の承認は、承認なしで動くことが役目のエージェントで例外が要る。
- セッションの識別子の再発行と、PKCE は、多くのフレームワークとライブラリが既定で行う。既存の構成が行っていないときは、認証の仕組みの作り直しになる。

## トークンの検証

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 自分のサーバーを宛先とするトークンだけを受け入れる | 維持 | 付ける | 宛先の検証は、呼び出すコードが設定しないと省くライブラリがある。MCP の仕様は必須とする | MCP 2026-07-28の Authorization、OWASP ASVS 5.0.0の9.2.3・10.3.1、RFC 9700の2 |
| 署名を検証し、アルゴリズムと鍵の取得元を固定し、有効期間を確かめる | 維持 | 署名の検証に付ける | 候補の「署名・発行者・有効期限」を、ASVS 5.0.0の項目に合わせた。ASVS の V9に発行者の検証を求める項目は無く、鍵の取得元の固定が近い。本文では2件に分けた | OWASP ASVS 5.0.0の9.1.1〜9.1.3・9.2.1 |
| 受け取ったトークンを宛先に含まれない API へ転送しない | 維持 | 付ける | 受け取ったヘッダーを下流へ流す実装に倣いやすい。MCP の仕様は転送を禁じる。条件を宛先で書いた理由は、印のセクションに書いた | MCP 2026-07-28の Security Best Practices、Authorization の Security Considerations |

## OAuth

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| PKCE を使い、S256にする | 維持 | | RFC 9700は、認可サーバーに PKCE の対応を必須とする。ASVS 5.0.0は plain を拒否する。OAuth 2.1はドラフトなので、根拠にしない。本文では2件に分けた | RFC 9700の2、OWASP ASVS 5.0.0の10.4.6 |
| redirect_uri を文字列の完全一致で照合する | 維持 | | RFC 9700が必須とする。例外は、ネイティブアプリの loopback のポート番号だけである | RFC 9700の2、OWASP ASVS 5.0.0の10.4.1 |
| 認可応答を PKCE か state で確かめる | 維持 | | 候補の「state を必須にする」は、RFC 9700では PKCE でも代えられる。どちらかで確かめる形に直した | RFC 9700の2、OWASP ASVS 5.0.0の10.1.2・10.2.1 |
| state を1回で破棄し、短い期間で失効させる | 他の規律へ統合 | | 上の規律に統合した。期間の数値は、MCP の仕様が例として挙げるだけなので載せない | MCP 2026-07-28の Security Best Practices |
| 同意を、利用者とクライアントの組ごとに確かめる | 削除 | | 当たるのは、静的な client ID で第三者の認可サーバーへ中継するプロキシに限られる。MCP 2026-07-28は、動的なクライアント登録を非推奨にした。言語やツールを問わない規律として載せるには、当たる構成が狭い | MCP 2026-07-28の Security Best Practices |
| 同意画面のフレームの中への表示を禁じ、CSRF 対策を施す | 維持 | | ASVS 5.0.0は X-Frame-Options を信頼できないとするので、frame-ancestors で書いた | RFC 9700の4.16、OWASP ASVS 5.0.0の3.4.6 |
| 複数の認可サーバーを使うクライアントは、iss を比べる | 追加 | | MCP 2026-07-28が必須に加えた。PKCE では防げない | MCP 2026-07-28の Authorization、RFC 9700の2 |
| リフレッシュトークンを入れ替えるか送信者に結び付ける | 追加 | | RFC 9700が必須とする。トークンを発行する実装で省かれやすい | RFC 9700の4.14.2、RFC 10017の6.3.2.3 |
| スコープを操作ごとに分け、必要なものに限る | 維持 | | 操作に必要な分より広いスコープを要求しやすい | MCP 2026-07-28の Security Best Practices、OWASP ASVS 5.0.0の10.2.3・10.4.11 |
| スコープをワイルドカードや包括的なものにしない | 他の規律へ統合 | | 上の規律に統合した | MCP 2026-07-28の Security Best Practices |
| スコープが足りない要求に、必要なスコープを示して返す | 維持 | | 候補の「到達した時点で追加で要求する」を、サーバーの応答の形で書いた | MCP 2026-07-28の Authorization |

## URL に入れない値

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| トークンと機密のデータを URL に入れない | 追加 | トークン・API キー・パスワードの規律に付ける | URL は、ログ・履歴・Referer に残る。ヘッダーを付けにくい接続で、クエリ文字列にトークンを載せる実装に流れやすい。RFC 9700と MCP の仕様は、アクセストークンをクエリ文字列に入れることを禁じる。個人情報は、検索の条件のように URL に入る既存の設計があるので、印を付けない。本文では2件に分けた | RFC 9700の4.3.2、MCP 2026-07-28の Authorization、OWASP ASVS 5.0.0の14.2.1 |

## セッションとブラウザ

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| ブラウザで動く画面のトークンをサーバー側で保持する | 追加 | | frontend の候補の「HttpOnly Cookie に保存」のうち、サーバーで守る部分である。RFC 10017は、機密のデータを扱うアプリにこの構成を強く勧めるが、ブラウザでの保持を禁じてはいない。サーバーを持たない構成があるので、印を付けない | RFC 10017(BCP 212) |
| セッションの Cookie に属性と接頭辞を付ける | 追加 | | SameSite と接頭辞は省かれやすい。`__Host-` はサブドメインで共有する Cookie に使えないので、条件を書いた | OWASP ASVS 5.0.0の3.3.1〜3.3.4、RFC 10017の6.1.3.2 |
| Cookie で認証する状態を変える要求の CSRF をサーバーで検証する | 追加 | 付ける | 同じサイトの別のサブドメインがあると、SameSite だけでは足りない。検証の手段は、Origin と Fetch Metadata を含めて4つ挙げた | RFC 10017の6.1.3.3、OWASP ASVS 5.0.0の3.5.1〜3.5.3 |
| セッションの識別子を再発行し、ログアウトで無効にする | 追加 | | セッションの固定を防ぐ。印を付けない理由は、印のセクションに書いた。本文では2件に分けた | OWASP ASVS 5.0.0の7.2.4・7.4.1・7.4.2 |
| 自動のリダイレクトの宛先を限る | 追加 | | 宛先を限らないリダイレクトは、フィッシングと認可コードの漏えいにつながる | OWASP ASVS 5.0.0の3.7.2、RFC 9700の4.11 |
| パスワードに文字の種類の規則と定期の変更を課さない | 追加 | | 大文字・数字・記号の強制や定期の変更を入れやすい。NIST はどちらも禁じる。最小の長さは、NIST が単一の要素で15文字、ASVS 5.0.0が8文字で割れているので、低い方を下限にした | NIST SP 800-63B-4の3.1.1、OWASP ASVS 5.0.0の6.2.1・6.2.4・6.2.5・6.2.12 |
| アカウントの有無を応答で漏らさない | 追加 | | 「このメールアドレスは登録されていません」のような文面を書きやすい。応答の時間の差は、差分から合否を言えないので載せない。試行の上限は backend にある | OWASP ASVS 5.0.0の6.3.8 |

## 状態の ID

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 状態の ID を乱数で生成する | 維持 | | DB の連番を流用する実装に倣いやすい。MCP 2026-07-28は、セッション ID を状態のハンドルに替えた | MCP 2026-07-28の Security Best Practices |
| 状態の ID を利用者に結び付け、別の利用者の要求を拒否する | 他の領域へ | | backend の認可のセクションにある「ID で指定されたリソースは、その利用者に操作が許されていることを確かめるまで、内容を返さず、操作にも使わない」が受ける。security に置いた規律は、レビューの5巡のうち4巡で反例が出た。条件を、対象、認証の有無、経路の性質、要求の送り手と書き換えたが、どの条件にも、拒否してはならない要求か、通してはならない要求が残った。決済の webhook、本人宛てのメールの確認のリンク、共同で編集する状態が当たる | MCP 2026-07-28の Security Best Practices |
| ID を持っていることを認証の代わりにしない | 他の領域へ | | 上の行と同じく、backend の認可の規律が受ける。backend は、認可の規則を定義していないエンドポイントを拒否し、認証なしで公開するものを公開と明示するよう定める | MCP 2026-07-28の Security Best Practices |

## サーバーが取得する URL

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| スキームを限り、宛先を許可リストで限る | 維持 | | 候補は許可リストを一律に求めていた。webhook の登録や URL のプレビューのように、宛先を前もって列挙できない機能があるので、限れる機能に限った。スキームは、一般の Web の取得を妨げないよう http と https にした | OWASP API Security Top 10 2023の API7、OWASP ASVS 5.0.0の13.2.4・13.2.5 |
| グローバルに到達できるアドレス以外への接続を拒否し、検証した IP アドレスへ接続する | 維持 | 接続の拒否に付ける | 拒否する範囲を、プライベート・ループバック・リンクローカルと列挙すると、未指定のアドレス、IPv4を写した IPv6、通信事業者の共有のアドレスが抜ける。レビューの担当が、列挙の3分類では 0.0.0.0 がループバックのサービスへ届くことを実行して確かめた。許す範囲で書いた。「グローバル」という語だけでは、プライベートのアドレスも真にする標準ライブラリの判定を選ばせるので、判定の根拠を IANA の特殊用途アドレスの登録に限った。登録に載るのは特殊用途のアドレスだけなので、拒否する対象は、登録にあるアドレスのうち、グローバルに到達できるとされたもの以外である。登録に無い通常のアドレスは許す。クラウドのメタデータのアドレスへ届くと、資格情報が漏れる。検証の後に名前を解決し直すと、DNS の書き換えで検証を抜けられる。条件を「外部の入力から決まる URL」にした。設定で決めた内部の宛先は当たらない。本文では2件に分けた | MCP 2026-07-28の Security Best Practices |
| リダイレクトの先にも同じ検証を当てる | 維持 | | 自動のリダイレクトで、内部の宛先へ抜けられる。backend の記録が security に置くとした規律である | MCP 2026-07-28の Security Best Practices |
| IP アドレスの判定を自作しない | 維持 | | 8進や16進の表記、IPv4を写した IPv6で、自作の判定が破られる | MCP 2026-07-28の Security Best Practices |

## 注入とファイル

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| SQL・コマンド・パスの注入を防ぐ | 維持 | SQL の連結の規律に付ける | 候補の「起きないかを確かめる」は合否を言えないので、操作ごとの規律に分けた。パラメータで渡すことは AI が指示なしで行うが、既存のコードが文字列を連結していると倣う。本文では、SQL の連結、パラメータにできない箇所、ファイルのパスの3件である | OWASP Top 10:2025の A05(表題のみ)、OWASP ASVS 5.0.0の5.3.2・5.3.3 |
| コマンドをシェルを介さずに実行する | 維持 | 付ける | 既存のコードにシェルの文字列の連結があると倣う。条件を、外部の入力を引数に含むコマンドに限った | OWASP Top 10:2025の A05(表題のみ) |
| アップロードされたファイルを安全に置く | 追加 | | 手間がかかり省かれやすい | OWASP ASVS 5.0.0の5.2.1・5.2.2・5.3.1・5.3.2 |
| LLM の出力を、外部の入力と同じ検証に通す | 追加 | | モデルの出力は入力で操作できる。画面への描画は frontend にある | OWASP Top 10 for LLM Applications 2026の LLM10(表題のみ)、OWASP Top 10 for Agentic Applications 2026の ASI05 |

## AI とエージェント

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 認可とポリシーの強制を、LLM の外のコードで行う | 追加 | 付ける | プロンプトに書いた制限を認可の代わりにする実装が出やすい | OWASP Top 10 for LLM Applications 2026の LLM08、OWASP AI Agent Security Cheat Sheet |
| エージェントの操作が、利用者に許された範囲であることを確かめる | 維持 | | 候補の「超えていないことを確かめる」を、実行の前にコードで確かめる形にした。エージェントに強い共通のアカウントを持たせる構成に流れやすい | OWASP ASVS 5.0.0の8.3.3、OWASP Top 10 for Agentic Applications 2026の ASI03 |
| システムプロンプトとモデルへ渡す文脈に秘密情報を入れない | 維持 | 付ける | 候補の「秘密情報の露出」のうち、他の領域の本文に無い部分である。コード・ログ・エラーの応答・バンドルは、backend・infra・frontend にある。2026年版は、文脈に入れた内容は取り出されるものとして扱うよう求める | OWASP Top 10 for LLM Applications 2026の LLM08 |
| 外部由来のテキストを、指示と区別できる形でモデルへ渡す | 維持 | | 候補の「データとして扱う」は合否を言えないので、渡し方と、変えてはならないものを書いた | OWASP Top 10 for LLM Applications 2026の LLM01(表題のみ)、OWASP Top 10 for Agentic Applications 2026の ASI01 |
| 取り消せない操作の前に、人の承認を得る | 維持 | | 承認を、示した操作だけに有効にする条件を加えた。印を付けない理由は、印のセクションに書いた | OWASP AI Agent Security Cheat Sheet、MCP 2026-07-28の Tools |
| 人による確認をどちらで行うかを明記する | 維持 | | サーバーとクライアントが互いに任せると、確認なしで実行される | MCP 2026-07-28の Tools |
| 外部へデータが流れる経路に、許可リストか承認を置く | 維持 | | 候補の「経路を塞ぐ」を、置くもので書いた。画面での画像とリンクの扱いは frontend にある | OWASP LLM Prompt Injection Prevention Cheat Sheet、OWASP AI Agent Security Cheat Sheet |
| ツールの呼び出しに、利用者ごとの回数の上限を設ける | 維持 | | 連鎖する呼び出しは、止める条件が無いと続く | OWASP AI Agent Security Cheat Sheet |
| 回数を、相関 ID ごとか一定の時間ごとに数える | 他の規律へ統合 | | 上の規律に統合した。相関 ID はクライアントが変えられるので、認証した利用者ごとに数える | 慣行 |
| エージェントの記憶を、利用者ごとに分ける | 追加 | | 記憶が利用者の間で共有されると、他の利用者の会話へ内容が混ざる。「書き込む前に内容を検証する」は合否を言えないので載せない | OWASP Top 10 for Agentic Applications 2026の ASI06 |

## 依存と導入

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 新しい依存の実在と公開元を確かめる | 維持 | 付ける | AI は、実在しない名前や紛らわしい名前のパッケージを書く恐れがある。その名前を第三者が登録すると、任意のコードが実行される。候補の「保守の状況・既知の脆弱性」は、合否の基準を決められないので外した。脆弱性の検出は infra のスキャンの規律にある | OWASP Top 10:2025の A03、OWASP Top 10 for Agentic Applications 2026の ASI04 |
| 依存をロックファイルで固定する | 削除 | | パッケージマネージャーが既定で行う | 慣行 |
| MCP サーバーとプラグインの出所と起動コマンドを確かめる | 維持 | 付ける | 起動コマンドは、利用者の権限で任意のコードを実行する。MCP の仕様は、実行の前にコマンドの全文を示して承認を得ることを必須とする | MCP 2026-07-28の Security Best Practices |

## 監査ログ

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 誰が、何を、どの対象に行い、結果が何だったかを記録する | 維持 | | 何を記録するかは、指示が無いと決まらない。backend のログのマスクは利用者 ID を対象外とするので、ID をマスクせずに記録すると書いた | OWASP ASVS 5.0.0の16.2.1・16.3.2、OWASP Top 10:2025の A09 |
| 急増を検知して通知する | 維持 | | 候補の「急増」は基準が無いので、閾値を超えたときの通知の定義にした。閾値をエージェントが選ばないよう、判断を仰ぐと書いた | OWASP Top 10:2025の A09 |

## 他の領域へ

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 認可の判定を、検証済みのトークンから特定した利用者で行う | 他の領域へ | | backend の認可のセクションにある | OWASP API Security Top 10 2023の API1 |
| 許可されていない操作を既定で拒否する | 他の領域へ | | backend の認可のセクションにある | OWASP ASVS 5.0.0の8.2.1 |
| 利用者ごとのキャッシュのキーと認可 | 他の領域へ | | backend のキャッシュのセクションにある | OWASP API Security Top 10 2023の API1 |
| 監査ログに引数と結果の本文を入れない | 他の領域へ | | data の個人情報と保持のセクションにある | OWASP ASVS 5.0.0の16.2.5 |
| 監査ログを改ざんできない保管先に送る | 他の領域へ | | infra の可観測性のセクションにある | OWASP ASVS 5.0.0の16.4.2・16.4.3 |
| 検証・認可が失敗したときは拒否する | 他の領域へ | | backend の認可のセクションにある | OWASP Top 10:2025の A10 |
| 例外が起きた経路でも権限の確認を通す | 他の領域へ | | backend の同じ規律が受ける | OWASP ASVS 5.0.0の16.5.3 |

## 見送った追加と、削除した候補

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 照合の基準を列挙する | 削除 | | 規律ではなく、合否を言えない。出典はこの記録に書く | |
| パスキーを提供する | 追加を見送り | | NIST の要件は連邦機関が対象で、ASVS 5.0.0は最も高い水準に置く。一般の Web システムの規律にする根拠が弱い | NIST SP 800-63B-4、W3C Web Authentication Level 3 |
| トークンを送信者に結び付ける | 追加を見送り | | RFC 9700は推奨にとどめ、ASVS 5.0.0は最も高い水準に置く | RFC 9700、RFC 9449 |
| CORS の許可を固定の値か許可リストで決める | 追加を見送り | | backend の API の契約のセクションにある | OWASP ASVS 5.0.0の3.4.2 |

## 出典の一覧

| 名前 | バージョン・状態 | 発行日 | URL |
| --- | --- | --- | --- |
| OWASP Top 10 | 2025 | 【要確認】 | https://top10.owasp.org/2025 |
| OWASP ASVS の V3 Web Frontend Security | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x12-V3-Web-Frontend-Security.md |
| OWASP ASVS の V5 File Handling | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x14-V5-File-Handling.md |
| OWASP ASVS の V6 Authentication | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x15-V6-Authentication.md |
| OWASP ASVS の V7 Session Management | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x16-V7-Session-Management.md |
| OWASP ASVS の V8 Authorization | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x17-V8-Authorization.md |
| OWASP ASVS の V9 Self-contained Tokens | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x18-V9-Self-contained-Tokens.md |
| OWASP ASVS の V10 OAuth and OIDC | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x19-V10-OAuth-and-OIDC.md |
| OWASP ASVS の V13 Configuration | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x22-V13-Configuration.md |
| OWASP ASVS の V14 Data Protection | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x23-V14-Data-Protection.md |
| OWASP ASVS の V16 Security Logging and Error Handling | 5.0.0 | 2025-05-30 | https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x25-V16-Security-Logging-and-Error-Handling.md |
| OWASP API Security Top 10 | 2023 | 【要確認】 | https://api-security.owasp.org/editions/2023/en/0x11-t10 |
| OWASP Top 10 for LLM Applications | 2026 | 2026-10-27【要確認】 | https://genai.owasp.org/llm2026/ |
| OWASP Top 10 for LLM Applications の LLM08 | 2026 | 【要確認】 | https://genai.owasp.org/llm2026/llm082026-hidden-context-exposure/ |
| OWASP Top 10 for Agentic Applications | 2026 | 2025-12-09 | https://genai.owasp.org/top-10-for-agentic-applications-2026/ |
| OWASP AI Agent Security Cheat Sheet | バージョンの表記なし | 【要確認】 | https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html |
| OWASP LLM Prompt Injection Prevention Cheat Sheet | バージョンの表記なし | 【要確認】 | https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html |
| RFC 9700 OAuth 2.0 Security Best Current Practice | RFC(BCP 240) | 2025年1月 | https://www.rfc-editor.org/rfc/rfc9700.html |
| RFC 10017 OAuth 2.0 for Browser-Based Applications | RFC(BCP 212) | 2026年8月 | https://www.rfc-editor.org/rfc/rfc10017.html |
| RFC 9449 DPoP | RFC | 2023年9月 | https://www.rfc-editor.org/rfc/rfc9449.html |
| MCP の仕様の Security Best Practices | 2026-07-28 | 2026-07-28 | https://modelcontextprotocol.io/specification/2026-07-28/basic/security_best_practices |
| MCP の仕様の Authorization | 2026-07-28 | 2026-07-28 | https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization |
| MCP の仕様の Authorization の Security Considerations | 2026-07-28 | 2026-07-28 | https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations |
| MCP の仕様の Tools | 2026-07-28 | 2026-07-28 | https://modelcontextprotocol.io/specification/2026-07-28/server/tools |
| NIST SP 800-63B | Revision 4 | 2025年7月 | https://pages.nist.gov/800-63-4/sp800-63b.html |
| W3C Web Authentication | Level 3(勧告) | 2026-08-25 | https://www.w3.org/TR/webauthn-3/ |

MCP の仕様は、調査の担当が `/specification/latest/` のパスで開いた。一覧の URL は、同じページをバージョンの入ったパスで書いたものである【要確認】。
