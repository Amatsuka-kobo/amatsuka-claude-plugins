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
- ドラフトの文体は `../../references/writing-discipline.md` に従う。
- ARCHITECTURE と CLAUDE.md のどちらに書くかは `../../references/document-boundary.md` に従う。
- ユーザーに尋ねるときは、`../../references/asking-the-user.md` に従う。

## CLI の呼び出し

- 実行するコマンド行は `metatron-run metatron.mjs <サブコマンド>` の形にする。
- `metatron-run` が見つからないときは、`../../references/cli-usage.md` の呼び方に従う。
- 絶対パスは、SessionStart の hook が出す案内文か、文書の直接編集が拒否されたときのメッセージに現れたものを使う。現れていないときはユーザーに絶対パスを尋ねる。インストール先を推測して組み立てない。
- `--input <path>` に渡す JSON は Write ツールで一時ファイルへ書いてから渡す。
- 引数へ本文を直接埋め込まず、一時ファイルのパスだけを渡す。
- ヒアドキュメントで stdin へ流さず、`--input` でパスを渡す。
- ARCHITECTURE の書き込みは CLI 経由だけで行う。Edit / Write で直接書き換えない。
- ARCHITECTURE の本文は hook が毎セッション注入する。CLAUDE.md に `@ARCHITECTURE.md` を書かない。

## 起動したフォルダ

init が作るのは、`get config` の `docRoot` の `ARCHITECTURE.md` だけである。`paths.architecture` に挙げるフォルダの文書は、そのフォルダで起動した init で作る。

- 依頼が起動したフォルダ以外のフォルダ専用の文書を求めているとき(ルートで起動して「`packages/mobile/` 専用の ARCHITECTURE を作って」)は、そのフォルダで Claude Code を起動して init するよう案内して終える。

起動したディレクトリを実体パス(`pwd -P`)に直してから `docRoot` と比べる。違い、かつ起動したフォルダに `metatron.config.json` が無いときは、次の順で扱う。

1. `<起動したフォルダ>/ARCHITECTURE.md` が `folderArchitectures` に `exists: true` で載っていれば、既に親の文書がある。親の docRoot で `/metatron:update` を実行するよう案内して終える。
2. `folderArchitectures` の要素のフォルダが、起動したフォルダの祖先にあれば、そのフォルダで起動するよう案内して終える。
3. `exists: false` で載っていて、親のルートの文書(`architecture.exists`)が無ければ、先に親のルートの文書を用意するよう案内して終える。用意の仕方は、`migrationCandidates` があれば親の `/metatron:update` で移し、無ければ親の `/metatron:init` で作る。親にルートの文書が無いと、作ったフォルダの文書が親の正本へ移す候補になる。
4. 起動したフォルダが `docRoot` 直下の `docs` なら、独立した docRoot にしない。`docs/ARCHITECTURE.md` は親で正本へ移す候補として扱われるので、別の名前のフォルダを使うよう伝えて終える。
5. どれでもなければ、AskUserQuestion で尋ねる。問うのは、起動したフォルダを独立した docRoot にするかである。
   - 選択肢は「独立した docRoot にして、このフォルダに作る」と「今の docRoot(`docRoot` のパス)の文書を対象にする」の 2 つとする。
   - 問いには、作る設定ファイル(`<起動したフォルダ>/metatron.config.json` に `{ "version": 1 }`)と、その影響を書く。
   - 影響は 2 つある。このフォルダで起動したセッションには親の文書が注入されず、親の文書の直接編集も止まらない。親で起動したセッションも、このフォルダへ移って作業する間は同じになる。
   - 独立した docRoot にするときは、Write で設定ファイルを作り、`get config` を実行し直す。`docRoot` が起動したフォルダの実体パスに変わったことを確かめてから進む。
   - 今の docRoot を対象にするときで、依頼がこのフォルダの文書を作ることだったときは、独立した docRoot にしないと作れないことを伝えて終える。それ以外は今の `docRoot` の文書を対象にして進む。

- init は親の設定を書き換えない。作ったフォルダの文書を親の文書と組み合わせるには、親の docRoot で `/metatron:update` を実行し、`<フォルダ>/ARCHITECTURE.md` を名指しして `paths.architecture` への登録を頼む。
- 起動したフォルダに設定ファイルを作ったときは、どの終わり方でも手順 9 で報告する。ARCHITECTURE を書き込まずに終えたときは、設定ファイルが残っていることと上の影響を伝え、消すかを尋ねる。

## 手順

- [ ] 1. 現状確認
- [ ] 2. 事実の収集(`scan`)
- [ ] 3. ドラフトの起草
- [ ] サブエージェントによる簡潔化
- [ ] 4. 対話ウォークスルーと承認(小見出しごと)
- [ ] 5. stage(`stage-architecture` 1 回)
- [ ] 6. 承認した文面との照合
- [ ] 7. 書き込み(`commit-architecture` 1 回)
- [ ] 8. 設定ファイルの作成(`init-config`)
- [ ] 9. 完了報告

## 1. 現状確認

- `get config` で ARCHITECTURE の解決先パスと存在の有無を確認し、「起動したフォルダ」に従って docRoot を決める。
- `architecture.outside` か、対象の `folderArchitectures[].outside` が true なら、未作成として扱わずに終える。その文書が外を指すシンボリックリンクかフォルダになっていることをユーザーへ伝える。
- ARCHITECTURE があれば `get architecture` で既存セクションの見出しと本文を取得する。
- 既存の内容は「既存の内容」としてウォークスルーに載せ、残りの単位を埋める。
- 既存の内容を勝手に上書きしない。書き換えが要ると判断したときは、手順 4 で変更案を示し、その単位単独で承認を得る。
- 対象の 8 単位(下記)がすべて埋まっているときは初回生成ではない。`/metatron:update` を案内して終了する。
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
- ARCHITECTURE の各セクションの起草は `../../references/architecture-format.md` の該当節の要件と、同じ文書の「小見出し」の規定を満たす形で行う。
- 草案の項目が入れ子を含めて 7 を超えるときだけ記入例の分け方に倣い、小見出しはプロジェクトの対象で名付ける。
- `../../references/writing-discipline.md` の「削れる内容」の 4 種類は起草しない。
- 情報が足りずドラフトを書けない単位は推測で埋めない。その単位だけ質問形式に切り替える。
- 質問しても材料が得られないときは、その単位を生成対象から外し、未記入であることを完了報告に載せる。

## サブエージェントによる簡潔化

手順 3 のドラフトをすべて、`../../references/condensing-drafts.md` に従って簡潔にしてから、手順 4 で使う。手順 1 の既存の内容は、外す行として指定する。

## 4. 対話ウォークスルーと承認

- `###` の小見出しごとに、何を書いたかの 1 行の要約、差分かドラフト本文の全文、確認すべき点 1〜3 個、この文面で書き込んでよいかの問いの順で 1 メッセージに提示する。小見出しの無いドラフト単位は、単位を 1 つとして同じ順で示す。
- 小見出しのあるセクションの、最初の小見出しより前の本文も 1 つの単位として示す。
- 差分とドラフト本文を、要約・抜粋・変更行数の報告に置き換えない。
- この承認が書き込みの承認になる。手順 6 の照合で一致した文面は、尋ね直さずに書き込む。
- 手順 1 の既存の内容を書き換える単位と削る単位は、`../updating-architecture/SKILL.md` の手順 7 と同じ方法で作った差分を示す。
- 確認点は、誤りに気づける具体的な問いにする。「問題ないか」だけを尋ねない。
- 生成物のファイルを直読させず、提示はメッセージ本文で行う。
- 修正の指示を受けたらその単位を直して再提示し、明示的な承認か否認を得てから次の単位へ進む。
- 承認も否認もされていない単位が残っているときは、その単位のウォークスルーへ戻る。
- ドメインマップは解析候補として提示し、最終決定を必ずユーザーに確認する。
- ドメイン分割が馴染まないプロジェクトには `{ "generic": ["**"] }` への縮退を選択肢として示す。
- 既存の `## ドメインマップ` があるときは、既存の内容として提示し、変更の要否だけを問う。
- ユーザーが「まとめて全部見る」を希望したときは、全単位を一度に提示してよい。手順 5 から 7 は省略しない。

## 5. stage-architecture

- 生成対象のすべての単位の承認か否認を得てから stage を始める。
- 承認された文面だけを 1 回の `stage-architecture --input <path>` にまとめて渡す。生成対象から外した単位は渡さない。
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

## 6. 承認した文面との照合

- 返った diff を、`../../references/cli-usage.md` の「承認した文面との照合」に従って手順 4 で承認された文面と照合する。
- 一致しないセクションだけを示し、書き込んでよいかの明示的な承認を得る。

## 7. commit-architecture

- 手順 6 で一致したか、一致しないセクションの承認を取り直した後に、その stage の出力の `next` に載っているコマンド行を実行する。
- `expired` で失敗したときは有効期限切れである。承認された文面のまま手順 5 からやり直す。
- `file_changed` で失敗したときは stage 後に対象ファイルが変化している。現行内容を読み直し、手順 5 からやり直す。承認は、手順 6 の照合で一致しないセクションだけ取り直す。
- `lock_timeout` で失敗したときは、同じ文書へ書く別プロセスの完了を待って再実行する。ロックファイルを手で消さない。

## 8. 設定ファイルの作成

ARCHITECTURE を書き込んだ後に `init-config` を実行する。入力もオプションも取らない。ARCHITECTURE がまだ無いとき(すべての単位が否認されたとき)は、この手順を飛ばす。

- `metatron.config.json` が無いときだけ `{ "version": 1 }` で作られる。codiel はこのファイルの有無で metatron の利用を判定する。
- 返った `configCreated` を手順 9 の報告に使う。
- `write_failed` で終わったときは `message` を示す。手順 9 で、ARCHITECTURE は書き込み済みであること、設定ファイルが無いと codiel が metatron の利用を判定できないこと、後から `/metatron:update` で作れることを報告する。

## 9. 完了報告

- CLAUDE.md へ移す案があれば、その文面を示す。CLAUDE.md への追記は、ユーザーに頼まれたときだけ、追記する位置を示して承認を得てから Edit で行う。
- 書き込んだファイルのパスと、承認された単位の一覧を報告する。
- `stage-architecture` の `lineCount` が `lineLimit` を超えていたら、行数と目安を報告する。
- 未記入のまま残した単位があれば一覧で報告する。
- 設定ファイルを作ったとき(手順 8 の `configCreated` か、「起動したフォルダ」での Write)は、そのパスと、ARCHITECTURE を書き込めたならコミットに含めることを報告する。
- ARCHITECTURE の本文は次のセッションから hook が注入することを報告する。
- 起動したフォルダを独立した docRoot にしたときは、親の docRoot で `/metatron:update` を実行し、`<フォルダ>/ARCHITECTURE.md` を名指しすると、親の `paths.architecture` に加えられることを報告する。
- 旧 rules の `.claude/rules/metatron/` が残っているときは、`/metatron:update` で移行することを案内する。
- 「更新した(未コミット)。コミットするか」の確認を 1 行添える。
- 呼び出し元のフローがコミットまでを担っているとき(ハーネスの run の一部として起動されたとき)は、この確認を添えない。
