---
name: running-regression-tests
description: Codiel の test-loop フェーズ、および /codiel:test による単独の回帰実行で、オーケストレーターが記録された全テストの回帰を実行し green・red・broken の判定を出すときに使う。`e2e/` のテストの実行だけは仕様のディレクトリごとの実行の単位にする。orchestrating-runs と /codiel:test が名指しで起動する。
---

# 回帰テスト運転規約

test-loop フェーズ(run 経由)と `/codiel:test`(単独実行モード)で、記録されたテストの回帰を実行して `green`・`red`・`broken` を判定する。テストコードを新しく書く手順や NG・broken を修正する手順は持たず、判定とレポート作成までを担う。このスキルのベースディレクトリの2階層上を `<plugin-root>` とする。

## 起動モードと回帰の範囲

- 共通の対象は `<testsDir>/**/spec.md` の `tests` に記録された全テストと、プロジェクトの test コマンド(コンテキストの宣言、無ければ `package.json` の `scripts` から取り、どちらも無ければ対象外)であり、影響の有無で絞らない。`tests` を持たない仕様のディレクトリは「テストコードなし」と扱い、テストは書かない。
- 記録されたテストが0件のときは、test コマンドの結果だけで判定する。test コマンドも無いか対象外のとき、単独実行モードは判定を出さず報告して終え、run 経由は `green` としてレポートに対象が無いことを書く。
- run 経由(test-loop): レポートを `.codiel/runs/<slug>/reports/test-run-<n>.md` に書く。NG が残ったら仕様のディレクトリごとにまとめて報告し、修正の開始・`record-attempt`・state 更新は `orchestrating-runs` に委ねる。
- run 経由(adjust): 回帰の範囲とレポートの書き方は test-loop と同じにする。`<n>` は既にある最大の番号の続きにする。NG は adjust の中で直し、`record-attempt` は呼ばない。
- 単独実行モード(`/codiel:test`): run の有無によらず state を変えず、報告だけを行う。会話はユーザーが使っている言語で書き、コマンドの引数の文もユーザーの言葉とみなす。ユーザーの言葉がまだ無ければ、最初の発話の前に `../../references/output-language.md` の「決め方」に従って言語を決める。レポートも同じファイルに従って同じ言語で書く。
  - 起動時に1回だけ、コマンドを受けたセッションが `<plugin-root>/skills/orchestrating-runs/references/outcome-sync.md` を読んで実行し、run の中で読むオーケストレーターと `e2e/` の作業者は実行しない。
  - 引数(`testsDir` からの相対パス)があればその配下の仕様のディレクトリのテストだけに絞り、プロジェクトの test コマンドは実行しない。
  - active な run があるときに委譲した待ちは、`adhoc-` で始まる id で記録する(`orchestrating-runs` §3)。
  - `<日時>` はローカルタイムゾーンの `YYYYMMDD-HHMMSS`(`date +%Y%m%d-%H%M%S`)とし、レポートは `.codiel/reports/test-run-<日時>.md` に、E2E のレポートは `.codiel/reports/test-run-<日時>/<仕様のディレクトリの ID>/` にだけ置く(`testsDir` の `reports/` には書かない)。`failure.md` の直し方には「なし」と単独実行は報告だけを行う旨を書く。

## 実行の分担と環境の失敗

- プロジェクトの test コマンドと `units/` で始まる仕様のディレクトリのテストは、オーケストレーターが自分で直列に実行する。
- `e2e/` で始まる仕様のディレクトリのテストは、仕様のディレクトリごとにフレームワークを1回起動する実行の単位にする。`spec.md` に `parallel: true` がある単位だけを上限4件で同時に進めてよい(`../orchestrating-runs/references/delegation-env.md` の「並列に進める場合」に従う)。
- `e2e/` の実行の単位は、作業の契約が報告の記録を作業に含めるときを除き、報告ファイルを書かず `git add` もせず、1行目に `result: done` を添えて `../../references/e2e-report-format.md` の「作業者が返す項目」を最終の返答で返す。オーケストレーターは(run 経由で委譲したときは返答を `waits/<id>.md` に書いてから)自分の実行結果と統合してレポートを書く。
- 環境起因の失敗(サーバー未起動・接続拒否・ポート競合・必要サービスの不在)は broken・NG に数えず、環境の失敗だけ1回実行し直す(`e2e/` は動いている単位が無いときに単独で行う)。結果はレポートの `## 実行し直し` に書き、再開時はこのセクションの有無で実行し直し済みかを判定する。それでも残れば run 経由は `orchestrating-runs` に従い、単独実行は `mark-ask` を使わず報告に挙げてユーザーに示す。環境の失敗以外は実行し直さない。2回目に通った結果だけを採用して OK にしない。

## 判定基準

- `green`: 全テストが OK で、test コマンドも成功し(コマンドが無ければテストの OK のみ)、環境の失敗が残っていない。
- `red`: 期待結果と異なる失敗(NG)が1件以上残っている、または test コマンドに失敗がある。
- `broken`: 判定が出ないケース(NG か broken か判断がつかないケースを含む)が1件以上残っている。

## レポート書式(`test-run-<n>.md` / `test-run-<日時>.md`)

見出しは変えない。`ja` 以外の出力の言語では、`../../references/output-language.md` に従って文言だけを訳す。以下は形の例であり、`<>` の値は実際の出力と内容に置き換える。

```markdown
## サマリ

- 実行時の HEAD: <`git rev-parse HEAD` の値>
- OK: <件数> / NG: <件数> / 異常終了(broken): <件数> / 環境の失敗: <件数>
- test コマンド: <pass 件数> pass / <fail 件数> fail

## ケース別結果

### <ケース ID>: <判定 OK|NG|broken|環境の失敗>

<OK は実行出力の抜粋のみ。NG は次の3項目を書く>
- 再現手順: <手順>
- 期待結果: <cases.md の記載>
- 実際の結果: <実行出力の抜粋>

<broken は「判定不能」と理由を書く>
<環境の失敗は理由と出力の抜粋を書く>

## E2E のレポート

<E2E の仕様のディレクトリごとに1項目で、その回の `summary.md` か `failure.md` へのリポジトリ相対リンクを書く。無ければ「なし」>

## test コマンドの結果

<test コマンドの結果と失敗時の出力抜粋。コマンドが無ければ「test コマンドなし」、パス指定の単独実行では「対象外」>

## 実行し直し

<環境の失敗を実行し直したときだけ置き、対象と結果を書く>

## 判定

<green | red | broken>
```

## 完了報告

`e2e/` の実行の単位は `../../references/e2e-report-format.md` の「作業者が返す項目」を返す。オーケストレーターは最終の返答とレポートのサマリに次の項目を書く。長さの上限は設けない。

- OK・NG・broken・環境の失敗の件数(`units/` と `e2e/` の合計)
- test コマンドの pass・fail の件数
- 判定(`green`・`red`・`broken`)
- レポートのパス
