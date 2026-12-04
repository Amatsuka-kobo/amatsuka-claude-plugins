# infra の規律の出典と採否

`skills/infra/SKILL.md` の規律を選んだ記録である。調査日は2026-12-04。候補は `docs/candidates.md` の infra の35件で、採否は次のとおりである。

| 採否 | 行数 | 本文の規律 |
| --- | --- | --- |
| 維持(言い方を現行の規格に合わせたものを含む) | 31 | 34 |
| 他の規律へ統合 | 1 | |
| 削除 | 3 | |
| 追加 | 13 | 15 |
| 追加を見送り | 5 | |

- 維持・統合・削除の計35行が、候補の35件に当たる。
- 表の1行が、本文の複数の規律に当たる行がある。本文の規律は計49件である。
- 「印」の列は、本文で `(既存より優先)` を付けたかを表す。
- 出典の URL は、調査の担当が開いて内容を確かめたものである。出典が「慣行」の規律は、規格や公的なガイドで確かめていない。バージョンか日付を公式のページで確かめられなかった出典は、末尾の表に【要確認】と書いた。
- NIST SP 800-190は PDF を機械で読めなかったので、規律の根拠にしていない。コンテナの規律は、OWASP Docker Security Cheat Sheet と Kubernetes の Pod Security Standards を根拠にした。

## 置き場

領域をまたぐ規律は、その規律を守るために変更するコードがある領域に置く。次の規律は、変更するコードが IaC・CI の定義・コンテナの定義にあるので infra に置いた。

- 実行ロールとサービスアカウントの最小権限、CI の資格情報、CI のジョブのトークンの権限。
- 秘密情報の保管先と、リポジトリやイメージへの混入の防止。コードから秘密情報を読むときの決まりは backend に置いた。
- CI のスクリプトへの信頼できない入力の展開。
- バックアップの保持期間、ログの保持期間、監査ログの保管先。候補の一覧の security にある「監査ログを改ざんできない保管先に送る」は、security の本文には載せない。

次の3件は、アプリのコードの変更でも守る規律である。標準出力へのログ、終了のシグナルの処理、同じ成果物へ環境ごとの設定を与える形が当たる。実行環境の定義と組で成り立つので infra に置いた。backend の本文との重複は、5領域の本文が揃った後の工程で確かめる。

## 印

印を付けたのは、条件を1文で書けて例外が要らず、守らないと事故や情報漏えいにつながる規律である。本文の49件のうち11件に付けた。

- データを保持する資源の削除か置き換えを含む差分は、適用せずに判断を仰ぐ。
- 本番で永続するデータを保持する資源を新しく作るときは、削除と置き換えを防ぐ保護を設定する。
- 新しく作る実行ロールとサービスアカウントには、必要な操作と対象の資源だけを許可する。
- 新しく作るワークフローとジョブでは、トークンの権限の既定を読み取り専用にする。
- 秘密情報の平文の値を、git の管理下のファイル・イメージ・ビルドのログに書かない。
- 本番の資格情報を、開発と検証の環境から使えるようにしない。
- 新しく作る資源への受信の通信は、既定をすべて拒否にする。
- ダイジェストとコミットの識別子は、実際に取得した値を書く。
- 外部の人が書ける値を、CI のスクリプトへ直接展開しない。
- 秘密情報や書き込みの権限を持つ起動条件では、信頼できない PR のコードをチェックアウトしない。
- 堅牢化の設定が原因でアプリのサンドボックスが動かないときは、サンドボックスを無効にせず、判断を仰ぐ。

既存の構成の作り直しになり得る規律は、条件を「新しく作る」に限った。例外をいくつも足さないと害が出る規律からは、印を外した。外したのは、ワイルドカード、CI の資格情報、不変の識別子での固定、root 以外のユーザー、特権モード、権限の昇格、seccomp の規律である。印の無い規律は、既存のパターンと食い違うときに既存へ合わせて報告するので、既存の妥当な構成を壊さない。

エージェントが値を自分で選ぶと害になる規律には、判断を仰ぐ動きを書いた。保持期間、取り消せないロックの期間、スキャンで止める重大度、固定する識別子の値が当たる。

## IaC

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 環境の変更を IaC の変更として行う | 維持 | | 障害対応や動作確認の場面で、手作業のコマンドに流れる恐れがある | 慣行 |
| 適用する前に差分を確かめ、データを保持する資源の削除と置き換えは判断を仰ぐ | 維持 | 判断を仰ぐ規律に付ける | 確認を省くと、データを持つ資源の置き換えや削除を見逃す。置き換えはほぼ毎回の差分に出るので、対象をデータを保持する資源に限った。本文では2件に分けた | 慣行 |
| 本番で永続するデータの資源に削除と置き換えの保護を設定する | 維持 | 付ける | 設定が無いと、IaC の差分1つで本番のデータが失われる。使い捨ての環境では保護が破棄を妨げるので、条件を限った | 慣行 |
| バックアップの保持期間を設定する | 維持 | | 設定は IaC にあるので infra に置いた | 慣行 |
| ログの保持期間を種類ごとに IaC に書く | 維持 | | 指示が無いと、既定の期間のままにする | 慣行 |
| バックアップの間隔と保持期間は要件から決め、決まっていなければ判断を仰ぐ | 追加 | | エージェントが短い期間を自分で選ぶと、バックアップとログが失われる | 慣行 |,| バックアップを、本番と別の資格情報と保管先に置く | 追加 | | 本番の資格情報が奪われると、バックアップも同時に消される。data の調査から出た案で、設定は IaC にあるので infra に置いた | CISA の StopRansomware Guide |,| バックアップからの復元を実際に行って確かめる | 追加 | | 復元できないバックアップは、取っていないのと同じである。data の候補から移した。本番のデータを復元するので、検証は本番と同じ保護の環境で行うと書いた | CISA の StopRansomware Guide |

## 権限と秘密情報

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 実行ロールとサービスアカウントに必要な操作と資源だけを許可する | 維持 | 付ける | 動かすことを優先して広い権限を付けやすい | OWASP CI/CD Security Cheat Sheet |
| 資源の識別子の全体をワイルドカードにしない | 維持 | | 候補の「対象の資源を列挙する」は、接頭辞での範囲の指定や、動的に作られる資源で成り立たない。接頭辞での指定という例外が要るので、印を付けない | OWASP CI/CD Security Cheat Sheet |
| CI の資格情報を OpenID Connect の短期のものにする | 維持 | | 長期の鍵を CI のシークレットに入れる実装が多い。対応していない相手では判断を仰ぐと書いた。相手が対応していない場面の例外が要るので、印を付けない | GitHub Docs の Security hardening for GitHub Actions |
| CI のジョブのトークンの権限を既定で読み取り専用にする | 追加 | 付ける | 侵害されたトークンに書き込みの権限があると、悪意のあるコードを公開できる。既存のワークフローに当てると他のジョブが壊れるので、新しく作るものに限った | OpenSSF Scorecard の Token-Permissions |
| 秘密情報を専用の管理の仕組みに保管し、実行時に参照する | 維持 | | 暗号化してリポジトリに置く仕組みで配る構成もあるので、対象外と書いた。既存の構成の作り替えを求めないよう、印は付けない | OWASP CI/CD Security Cheat Sheet |
| 平文の値を git の管理下のファイル・イメージ・ログに書かない | 維持 | 付ける | 平文の環境ファイルに値を書く既存のパターンに流されやすい。イメージの層とログへの混入は見落とされやすい | OWASP CI/CD Security Cheat Sheet、OWASP Docker Security Cheat Sheet |
| ローテーションしても設定の変更が要らない形で参照する | 統合 | | 「実行時に参照する」に統合した | 慣行 |
| 本番の資格情報を開発と検証から使えるようにしない | 追加 | 付ける | 候補の「環境を分ける」のうち、事故に直結する部分を1件にした | OWASP CI/CD Security Cheat Sheet |

## ネットワーク

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 受信の通信の既定を拒否にする | 維持 | 付ける | 新しく作る資源が、全開放の既存のパターンに流されやすい。送信を含めると外部の API に出られなくなるので、受信に限った | NIST SP 800-207、Kubernetes の Network Policies |
| 外向きの通信を許可リストで制限する | 維持 | | 外向きは全開放が既定で、省かれやすい。全部を拒否すると名前解決も止まるので、別に許可すると書いた | Kubernetes の Network Policies |
| 内部システムへの経路をゲートウェイに限る | 削除 | | 特定の構成に固有の事情である | 該当なし |
| メタデータの提供先へ到達できないようにする | 削除 | | 特定の事業者の設定名に依存する。事業者を問わない形は、サーバーが URL を取得するときの宛先の制限に含まれる | 該当なし |

## CI とサプライチェーン

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| ベースイメージと CI の部品を不変の識別子で固定する | 維持 | | 可変のタグを書きやすい。参照先が書き換えられると、悪意のあるコードがビルドに入る。本文では2件に分けた。タグで参照して更新の仕組みを回す既存の運用があるので、印を付けない | OpenSSF Scorecard の Pinned-Dependencies |
| 実際に取得した値を書く | 追加 | 付ける | ダイジェストやコミットの識別子を、記憶や推測で書く恐れがある | 慣行 |
| 固定した参照に更新の提案を組み合わせる | 追加 | | 固定だけを入れると、更新されないまま古くなる | OpenSSF Scorecard の Dependency-Update-Tool |
| 依存パッケージをロックファイルで固定する | 削除 | | パッケージマネージャが既定でロックファイルを作り、AI が指示なしで守る | OWASP CI/CD Security Cheat Sheet |
| CI のスクリプトへ信頼できない入力を展開しない。特権のある起動条件で信頼できないコードをチェックアウトしない | 追加 | 付ける | コマンドの注入と秘密情報の流出につながる。経路は PR のタイトルに限らないので、外部の人が書ける値と書いた。本文では2件に分けた | OpenSSF Scorecard の Dangerous-Workflow、OWASP Top 10 CI/CD Security Risks |
| 脆弱性スキャンで止める条件を決める | 維持 | | スキャンを置くだけで、止める条件を決めない実装が多い。マージを止める設定はリポジトリの設定にあるので、本文はジョブの失敗までを求める | OWASP Docker Security Cheat Sheet |
| SBOM を生成して保管する | 維持 | | 指示が無いと生成しない | SPDX 3.0.1、CycloneDX 1.7 |
| 来歴をビルドの基盤に生成させて署名させる | 維持 | | 候補の「署名と来歴を付ける」は、ビルドの手順が来歴を自作する実装も許す。SLSA の Build L2が求める形に直した | SLSA v1.2 |
| デプロイの前に署名と来歴を検証する | 追加を見送り | | デプロイの仕組みを書く場面に限られ、合否を言える形にすると条件が長くなる | SLSA v1.2 |
| パイプラインの定義の変更にレビューを必須にする | 追加を見送り | | リポジトリの設定の話で、コードの変更で守れない | OWASP CI/CD Security Cheat Sheet |

## コンテナ

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| root 以外のユーザーで動かす | 維持 | | 既定は root である。既存のイメージのユーザーを変えるとポートやボリュームの権限が壊れるので、新しく作るイメージに限った。名前のユーザーは root 以外かを検証できないので、数値の UID と書いた。root が要るイメージがあるので、印を付けない | Kubernetes の Pod Security Standards、OWASP Docker Security Cheat Sheet |
| 特権モードとホストの資源のマウントを使わない | 追加 | | ビルドや動作確認を通す近道として足しやすく、ホストの乗っ取りにつながる。ローカルの開発用の定義ではソースのマウントが普通に使われるので、対象外とした。ビルドやテスト、ローカルの開発用の定義という例外が要るので、印を付けない | Kubernetes の Pod Security Standards、OWASP Docker Security Cheat Sheet |
| 権限を昇格できないようにし、seccomp の既定のプロファイルを有効にする | 追加 | | Pod Security Standards の Restricted の必須の項目で、省かれやすい。Restricted はプロファイルの明示を求めるので、有効にする向きで書いた。本文では2件に分けた。実行環境によって設定できない項目があるので、印を付けない | Kubernetes の Pod Security Standards |
| サンドボックスを無効にせず判断を仰ぐ | 維持 | 付ける | コンテナ内のブラウザで、サンドボックスを無効にする引数を足す近道を取りやすい | 慣行 |
| capability をすべて外す | 維持 | | 既定の capability のままのことが多い | Kubernetes の Pod Security Standards |
| ルートファイルシステムを読み取り専用にする | 維持 | | 書き込み先の洗い出しという手間が要り、省かれやすい | OWASP Docker Security Cheat Sheet |
| 最終のイメージに実行に要るものだけを入れる | 維持 | | 候補の「最小構成のベースイメージ」は合否を言いにくいので、最終のイメージの中身で書いた | 慣行 |
| メモリの上限と、CPU の要求する量を設定する | 維持 | | 上限なしの既存のパターンに流されやすい。CPU の上限は処理を遅らせる場合があるので、CPU は要求する量にした | OWASP Docker Security Cheat Sheet |

## デプロイと可用性

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| 生存の確認と、要求を受けられるかの確認を分け、生存の確認に外部への依存を含めない | 維持 | | 1つの確認に両方を詰める実装が多い。候補の「依存先の障害は要求の停止で扱う」は、共有の DB が一瞬止まると全部のインスタンスが要求を受けなくなる読み方ができるので、生存の確認の中身で書いた。本文では2件に分けた | Kubernetes の Configure Liveness, Readiness and Startup Probes |
| 起動の完了を見る確認を別に定義する | 追加 | | 起動の途中で生存の確認に失敗し、再起動を繰り返す | 同じ Kubernetes の文書 |
| 終了のシグナルで処理中の要求を終えてから終了する | 追加 | | 既定の実装は、シグナルを処理せず強制終了になる場合がある。終わらない接続があるので、猶予の時間に上限を設けると書いた | The Twelve-Factor App |
| 小さな割合へ先に展開する | 維持 | | 一括の展開が既存のパターンになりやすい | Google SRE Workbook の Canarying Releases |
| 戻す手順を用意し、データの移行を伴う変更は戻せるかを確かめる | 維持 | | 手順を書くだけで、戻せるかを確かめない実装が多い | Google SRE Book の Release Engineering |
| 同じ成果物を昇格させる | 維持 | | 環境ごとにビルドする実装がある | The Twelve-Factor App、Google SRE Book の Release Engineering |
| 環境を分ける | 維持 | | 候補の「アカウントまたはプロジェクトの単位で分ける」は事業者の用語なので、分ける対象で書いた | OWASP CI/CD Security Cheat Sheet |
| カナリアを対照群と比べて判定する | 追加を見送り | | カナリアの判定の仕組みを書く場面が少ない | Google SRE Workbook の Canarying Releases |
| 本番へのデプロイに人の承認を挟む | 追加を見送り | | 組織の運用で決まる事柄である | OWASP CI/CD Security Cheat Sheet |

## 可観測性

| 規律 | 採否 | 印 | 理由 | 出典 |
| --- | --- | --- | --- | --- |
| ログを標準出力へ出す | 追加 | | コンテナ内のファイルへ書く実装に流れやすい。読み取り専用のルートファイルシステムとも合う | The Twelve-Factor App |
| ログ・メトリクス・トレースを1か所へ集める | 維持 | | インスタンス内のファイルに残すだけの実装が多い | OWASP CI/CD Security Cheat Sheet |
| 監査ログを保持期間のあいだ書き換えと削除ができない保管先に送る | 維持 | | 保管先の設定は IaC にあるので infra に置いた。取り消せないロックを長い期間で設定すると元に戻せないので、期間は判断を仰ぐと書いた | 慣行 |
| SLO を利用者に見える指標で定義する | 維持 | | SLO を書かない実装と、内部の値で書く実装に分かれる | Google SRE Book の Service Level Objectives |
| 通知をエラーバジェットの消費速度で設定する | 維持 | | 候補の「SLO に基づいて設定する」だけでは実装が分かれる。調査の案にあった窓と倍率の数値は、予算の期間が30日の場合の値なので載せない | Google SRE Workbook の Alerting on SLOs |
| 遅延・トラフィック・エラー・飽和を測る | 追加を見送り | | 計装の中身は backend の可観測性と重なる | Google SRE Book の Monitoring Distributed Systems |

## 出典の一覧

| 名前 | バージョン・状態 | 発行日 | URL |
| --- | --- | --- | --- |
| SLSA | v1.2 | 2025-11-24 | https://slsa.dev/spec/v1.2/build-requirements |
| Kubernetes の Pod Security Standards | 記載なし | 【要確認】 | https://kubernetes.io/docs/concepts/security/pod-security-standards/ |
| Kubernetes の Network Policies | 記載なし | 【要確認】 | https://kubernetes.io/docs/concepts/services-networking/network-policies/ |
| Kubernetes の Configure Liveness, Readiness and Startup Probes | 記載なし | 【要確認】 | https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/ |
| OWASP Docker Security Cheat Sheet | 記載なし | 【要確認】 | https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html |
| OWASP CI/CD Security Cheat Sheet | 記載なし | 【要確認】 | https://cheatsheetseries.owasp.org/cheatsheets/CI_CD_Security_Cheat_Sheet.html |
| OWASP Top 10 CI/CD Security Risks | 記載なし | 【要確認】 | https://owasp.org/www-project-top-10-ci-cd-security-risks/ |
| OpenSSF Scorecard | 記載なし | 【要確認】 | https://github.com/ossf/scorecard/blob/main/docs/checks.md |
| SPDX | 3.0.1 | 2024-12-17 | https://spdx.dev/use/specifications/ |
| CycloneDX | 1.7(ECMA-424) | 2025-10-21 | https://cyclonedx.org/specification/overview/ |
| NIST SP 800-207 Zero Trust Architecture | 最終版 | 2020-08-11 | https://csrc.nist.gov/pubs/sp/800/207/final |
| NIST SP 800-190 | 最終版。本文は読めていない | 2017-09-25 | https://csrc.nist.gov/pubs/sp/800/190/final |
| GitHub Docs の Security hardening for GitHub Actions | 記載なし | 【要確認】 | https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions |
| Google SRE Book | 2017年版 | 2017 | https://sre.google/sre-book/service-level-objectives/ |
| Google SRE Workbook | 記載なし | 【要確認】 | https://sre.google/workbook/alerting-on-slos/ |
| The Twelve-Factor App | 改訂の作業中。現行のページは2017年の更新のまま | 【要確認】 | https://12factor.net/ |
