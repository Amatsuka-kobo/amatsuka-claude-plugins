---
name: capturing-architecture
description: アーキテクチャ文書(ARCHITECTURE)がまだ無いプロジェクトで初版を作るとき、ドメインマップだけの最小構成にセクションを足して通常の構成へ育てるときに必ず使用する。「アーキ文書を作って」「初期化したい」「全体像の文書が無い」「この構成をドキュメントに起こして」のような依頼が該当する。禁止事項・変更時の追随・テスト方針も併せて作る。既にある文書と実装の乖離を直す依頼は別のスキルが担当する。
---

# ARCHITECTURE の初回生成

## 目的

インタビューで内容を聞き出してから書く方式は取らない。解析でたたき台を作り、提示したものを承認させる。

## 共通規律

- CLI の呼び出しは `../../references/cli-usage.md` に従う。
- ARCHITECTURE のセクション構成と書式は `../../references/architecture-format.md` に従う。
- ドラフトの文体は `../../references/writing-discipline.md` に従い草案を書いたのち、サブエージェントに同じ規律を守った上でより簡潔にさせる。
- ARCHITECTURE と CLAUDE.md のどちらに書くかは `../../references/document-boundary.md` に従う。

## CLI の呼び出し

- 実行するコマンド行は `node <CLI の絶対パス> <サブコマンド>` の形にする。
- CLI の絶対パスは、SessionStart の hook が出す案内文か、文書の直接編集が拒否されたときのメッセージに現れる。コンテキストに現れたものをそのまま使う。`get config` の `cli.path` も同じ値を返す。
- 現れていないときはユーザーに絶対パスを尋ねる。インストール先を推測して組み立てない。
- `--input <path>` に渡す JSON は Write ツールで一時ファイルへ書いてから渡す。
- 引数へ本文を直接埋め込まず、一時ファイルのパスだけを渡す。
- ヒアドキュメントで stdin へ流さず、`--input` でパスを渡す。
- ARCHITECTURE の書き込みは CLI 経由だけで行う。Edit / Write で直接書き換えない。
- ARCHITECTURE の本文は hook が毎セッション注入する。CLAUDE.md に `@ARCHITECTURE.md` を書かない。

## 対象の文書

作る文書は、ルートの `ARCHITECTURE.md` か、`paths.architecture` に挙げたフォルダの文書のどれか 1 つである。手順 1 の `get config` の後に決める。

- 依頼が特定のフォルダ専用の文書を作るよう求めていれば(「`packages/mobile/` 専用の ARCHITECTURE を作って」)、そのフォルダの `ARCHITECTURE.md` を対象にする。
- フォルダやディレクトリを挙げただけの依頼(「`apps/` と `packages/` がある構成を文書にして」)は、ルートの文書を対象にする。どちらか決められないときは、ユーザーに選ばせる。
- フォルダの文書を対象にするとき、ルートの文書(`architecture.exists`)が無ければ、フォルダの文書は作らない。先にルートの文書を作るよう伝え、ルートの文書を対象にして進めるかを尋ねる。ルートの文書が無いままフォルダの文書を作ると、その文書が正本へ移す候補として扱われる。
- 名指しのパスは、起動したディレクトリから解決して docRoot からの相対パスに直し、その結果をユーザーに示してから使う。
- `migrationCandidates` に載った文書と、`folderArchitectures` に無い `docs/ARCHITECTURE.md` は、フォルダの文書として作らない。どちらもルートの文書へ移す候補なので、`/metatron:update` を案内して終える。
- 名指ししたフォルダの `ARCHITECTURE.md` が既にあるときは、設定に加えずに `/metatron:update` を案内して終える。
- 名指ししたフォルダが無いときは、フォルダ名を確かめてから進む。
- 名指ししたフォルダの文書が `get config` の `folderArchitectures` に無いときは、`get config` の `configPath` の `paths.architecture` に `<フォルダ>/ARCHITECTURE.md` を加える案を示す。
  - 値が文字列なら配列にして足す。設定ファイルが無ければ `{ "version": 1, "paths": { "architecture": ["<フォルダ>/ARCHITECTURE.md"] } }` で作る(値は実際のパスに置き換える)。
  - 承認を得てから Edit か Write で書き、`get config` を実行し直す。
- 加えても `folderArchitectures` に現れないとき(設定を読めない・`version` が未知)は、`warnings` と、設定に加えた要素が残っていることを示して終える。加えることを否認されたときは、ルートの文書を対象にするかを尋ねる。設定を書き換えたことは、どの終わり方でも報告する。
- 対象がフォルダの文書のときは、`get architecture`・`scan`・`stage-architecture` に `--architecture <対象の相対パス>` を付ける。`commit-architecture` は stage の出力の `next` をそのまま実行する。
- 手順 6 で diff を示す前に、stage の出力の `path` が対象の文書と一致するかを確かめる。一致しなければ、`--architecture` を付けて手順 5 からやり直す。
- 対象がフォルダの文書のときは、各セクションをそのフォルダの範囲で書く。ルートの文書に書いてあるリポジトリ全体の前提は書かない。ルートの文書の記述で足りる単位は、生成対象から外して完了報告に載せる。
- 対象がフォルダの文書のときは、手順 1 の移す候補の確認と、手順 3 の旧 rules を材料にする項目を行わない。どちらもルートの文書にだけ関わる。

## 手順

- [ ] 1. 現状確認
- [ ] 2. 事実の収集(`scan`)
- [ ] 3. ドラフトの起草
- [ ] 4. 対話ウォークスルー
- [ ] 5. stage(`stage-architecture` 1 回)
- [ ] 6. 提示と承認(1 回)
- [ ] 7. 書き込み(`commit-architecture` 1 回)
- [ ] 8. 設定ファイルの作成(`init-config`)
- [ ] 9. 完了報告

## 1. 現状確認

- `get config` で ARCHITECTURE の解決先パスと存在の有無を確認し、「対象の文書」に従って対象を決める。
- `get config` の `docRoot` が起動したディレクトリと違うときは、書き込みの前にユーザーへ伝える。
- ARCHITECTURE があれば `get architecture` で既存セクションの見出しと本文を取得する。
- 既存の内容は「既存の内容」としてウォークスルーに載せ、残りの単位を埋める。
- 既存の内容を勝手に上書きしない。書き換えが要ると判断したときは、変更案を提示してその単位単独で承認を得る。
- 対象の 8 単位(下記)がすべて埋まっているときは初回生成ではない。フォルダの文書では、ルートの記述で足りるとして外した単位を除いて判定する。`/metatron:update` を案内して終了する。
- 正本(`architecture.exists`)が無く、`get config` の `migrationCandidates` が空でないときは、候補の文書を正本へ移すか、新しく起こすかをユーザーに選ばせる。
  - 移すときは `/metatron:update` を案内して終了する。
  - 新しく起こすときは手順 2 へ進む。候補の文書はそのまま残る。
- 既存の ARCHITECTURE に旧見出し(`## レイヤー構造`・`## ディレクトリ構成と責務`・`## 保護パス`)のどれかがあるときも初回生成ではない。旧構成の移行として `/metatron:update` を案内して終了する。

## 2. 事実の収集

- `scan` を実行し、返った JSON をドラフトの材料にする。
- `scan` が返すのはファイルシステムから決定的に取れる事実だけである。事実に無いことをドラフトの根拠にしない。
- `warnings` が空でないときは、読めなかった範囲を把握したうえで進む。読めなかった範囲を推測で補わない。
- 既存の README・CLAUDE.md・`docs/` の文書は `documents` の見出し一覧で当たりを付け、必要なものだけ Read する。

## 3. ドラフトの起草

対象は次の 8 単位とする。

| ドラフト単位 | ドラフトの主な材料 |
| --- | --- |
| ARCHITECTURE `## システム概要` | `documents` と `tree` と `dependencies`。散文 1 段落と、必要な場合は Mermaid 図 |
| ARCHITECTURE `## 技術スタック` | `languages` / `dependencies`。言語・ランタイム・フレームワーク・データ層の技術だけを載せる |
| ARCHITECTURE `## ディレクトリ構成` | `tree` / `fileCount` / `domainCandidates` |
| ARCHITECTURE `## ドメインマップ` | `domainCandidates` |
| ARCHITECTURE `## コマンド定義` | `commands` / `scripts`。定義の名前から読めない使い分け・前提・引数の付け方だけを載せる |
| ARCHITECTURE `## テスト方針` | `../../docs/ARCHITECTURE.example.md` の記入例と既存の文書 |
| ARCHITECTURE `## 禁止事項` | `../../docs/ARCHITECTURE.example.md` の記入例と既存の設定ファイル |
| ARCHITECTURE `## 変更時の追随` | `../../docs/ARCHITECTURE.example.md` の記入例と既存の設定ファイル |

- `## 禁止事項`・`## 変更時の追随`・`## テスト方針` を `scan` の事実から起草しない。`../../docs/ARCHITECTURE.example.md` の該当セクションの記入例を型にして既定のドラフトを作り、指摘を受けて直す。
- docRoot に旧 rules の `.claude/rules/metatron/` が残っているときは、その `protected-paths.md` の触らないパスを `## 禁止事項`、変更に慎重を要するパスを `## 変更時の追随`、`testing-policy.md` の本文を `## テスト方針` の材料にする。
- 旧ファイルの移行と削除はこのスキルで行わず、手順 9 で `/metatron:update` を案内する。
- `document-boundary.md` で CLAUDE.md に当たる内容は起草しない。材料の中に見つけたときは、CLAUDE.md へ移す案として手順 9 で示す。CLAUDE.md は、手順 9 で頼まれて承認を得たとき以外は書き換えない。
- `## システム概要` に Mermaid 図を置くかどうかを含めてウォークスルーで問う。置く場合は解析結果から起草し、粒度も問う。
- ARCHITECTURE の各セクションの起草は `../../references/architecture-format.md` の該当節の要件を満たす形で行う。
- `../../references/writing-discipline.md` の「削れる内容」の 4 種類は起草しない。
- 情報が足りずドラフトを書けない単位は推測で埋めない。その単位だけ質問形式に切り替える。
- 質問しても材料が得られないときは、その単位を生成対象から外し、未記入であることを完了報告に載せる。

## 4. 対話ウォークスルー

- 1 ドラフト単位につき、ドラフト本文と確認すべき点 1〜3 個を 1 メッセージで提示する。
- 確認点は、誤りに気づける具体的な問いにする。「問題ないか」だけを尋ねない。
- 生成物のファイルを直読させず、提示はメッセージ本文で行う。
- 修正の指示を受けたらその単位を直して再提示し、確定を得てから次の単位へ進む。
- 確定していない単位が残っているときは、その単位のウォークスルーへ戻る。
- ドメインマップは解析候補として提示し、最終決定を必ずユーザーに確認する。
- ドメイン分割が馴染まないプロジェクトには `{ "generic": ["**"] }` への縮退を選択肢として示す。
- 既存の `## ドメインマップ` があるときは、既存の内容として提示し、変更の要否だけを問う。
- ユーザーが「まとめて全部見る」を希望したときは、全単位を一度に提示してよい。手順 5 から 7 は省略しない。

## 5. stage-architecture

- 生成対象のすべての単位の確定を得てから stage を始める。
- 確定したセクションを 1 回の `stage-architecture --input <path>` にまとめて渡す。生成対象から外した単位は渡さない。
- `stage-architecture` の入力の形は次のとおり。

```json
{
  "sections": [
    { "heading": "技術スタック", "body": "<本文>" }
  ],
  "reason": "初回生成"
}
```

- `heading` は書式のキーをそのまま書く。`##` を付けない。
- `body` は見出し行を含まない本文だけにする。
- `heading` に `規約` を指定しない。指定すると `unknown_heading` で返る。
- `## ドメインマップ` の `body` には `` ```json metatron:domains `` で始まるフェンスブロックをそのまま含める。
- 拒否されたら `error` と `message` を読み、該当の単位を直して stage をやり直す。拒否を握り潰して先へ進まない。

## 6. diff の全文提示と承認

- 承認は ARCHITECTURE の 1 回だけ得る。
- 提示の前に `diff.truncated` を見る。省略の有無を `diff.unified` の文面から判断しない。
- `diff.truncated` が `false` のときは `diff.unified` を**全文**提示する。要約・抜粋・変更行数の報告に置き換えない。
- `stage-architecture` の diff が `truncated` のときは `diff.unified` を提示に使わず、`diff.sections` の `before` / `after` をセクション単位で全文提示してから承認を得る。
- セクション単位でも一度に提示しきれないときは、`diff.sections` の `heading` を一覧で示し、どのセクションから見るかをユーザーに尋ねる。
- `warnings` があれば併せて提示する。
- 提示したうえで、書き込んでよいかの明示的な承認を得る。
- `stage-architecture` が exit 0 で返ったことを承認と読み替えない。
- 否認されたら該当単位のウォークスルーへ戻る。`stagingId` は使い回さない。stage からやり直す。

## 7. commit-architecture

- 承認を得た後に、その stage の出力の `next` に載っているコマンド行を実行する。
- `expired` で失敗したときは有効期限切れである。手順 5 からやり直す。
- `file_changed` で失敗したときは stage 後に対象ファイルが変化している。現行内容を読み直し、手順 5 からやり直す。
- `lock_timeout` で失敗したときは、同じ文書へ書く別プロセスの完了を待って再実行する。ロックファイルを手で消さない。

## 8. 設定ファイルの作成

ARCHITECTURE を書き込んだ後に `init-config` を実行する。入力もオプションも取らない。ARCHITECTURE がまだ無いとき(手順 6 で否認されたとき)は、この手順を飛ばす。

- `metatron.config.json` が無いときだけ `{ "version": 1 }` で作られる。codiel はこのファイルの有無で metatron の利用を判定する。
- 返った `configCreated` を手順 9 の報告に使う。
- `write_failed` で終わったときは `message` を示す。手順 9 で、ARCHITECTURE は書き込み済みであること、設定ファイルが無いと codiel が metatron の利用を判定できないこと、後から `/metatron:update` で作れることを報告する。

## 9. 完了報告

- CLAUDE.md へ移す案があれば、その文面を示す。CLAUDE.md への追記は、ユーザーに頼まれたときだけ、追記する位置を示して承認を得てから Edit で行う。
- 書き込んだファイルのパスと、確定した単位の一覧を報告する。
- 未記入のまま残した単位があれば一覧で報告する。
- 設定ファイルを作ったか書き換えたときは、そのパスと、コミットに含めることを報告する。`paths.architecture` に加えた後で手順 6 が否認されたときは、加えた要素が残っていることも報告する。
- ルートの文書は次のセッションから hook が注入し、フォルダの文書はそのフォルダのファイルを扱うときに注入することを報告する。
- 旧 rules の `.claude/rules/metatron/` が残っているときは、ルートの文書を対象にした `/metatron:update` で移行することを案内する。
- 「更新した(未コミット)。コミットするか」の確認を 1 行添える。
- 呼び出し元のフローがコミットまでを担っているとき(ハーネスの run の一部として起動されたとき)は、この確認を添えない。
