---
name: initializing-harness
description: Codiel のハーネス初期化で、セッション本体が .codiel/・config.json(連携するサービスの設定とドメインマップを含む)・.gitignore を生成・補完し、以前のバージョンが残した CLAUDE.md の Codiel セクション・旧ルール・旧 Raguel の設定を取り除くときに使う。/codiel:init が名指しで起動する。
---

# Codiel ハーネス初期化

対象プロジェクト(カレントディレクトリ)に `/codiel:run` を開始できる状態を作る。会話は、質問と完了報告も含めてユーザーが使っている言語で書く。ユーザーの言葉がまだ無ければ、最初の発話の前に `../../references/output-language.md` の「決め方」に従って言語を決める。このスキルのベースディレクトリ(`<plugin-root>/skills/initializing-harness`)の2階層上を `<plugin-root>` とする。

## チェックリスト

- [ ] 0. 現状調査(6点すべて揃っていれば「初期化済み。作業なし」と報告して終了する)
- [ ] 1. `.codiel/` の配置
- [ ] 2. `.codiel/config.json` の整備(旧 Raguel の設定の撤去、連携するサービスの設定、ドメインマップ)
- [ ] 3. `.gitignore` の整備
- [ ] 4. `CLAUDE.md` の旧セクション・旧 `.claude/rules/codiel.md` の削除、`codiel`・`story`・`subtask` ラベルの作成
- [ ] 5. 検証
- [ ] 6. コミット確認と完了報告

## 承認と既存記述の規律

- ファイルの書き込み・新規作成・置換・削除とラベルの作成は、承認を聞く前に必ず対象を応答の本文に出してから承認を得る(既存への書き込みは差分、新規作成は全文、削除はパス、置換は変更前後、ラベルは作成コマンドを出す。AskUserQuestion の質問文や思考内の整理は提示に数えず、質問文には本文に出したどれを承認するかだけを書く)。
- 既存ファイルの記述は、承認を得た不足分の追記、手順2(a) の `raguel` キーと `raguel.config.yaml` の削除、手順4の `CLAUDE.md` の旧セクションと旧 `.claude/rules/codiel.md` の削除、および `.codiel/config.json` が構文不正で読めないときに問題箇所と修正案を示して承認を得た該当キーのみの修復、手順2(b) の不正な値の修正、手順2(c) の形が誤った `domains` の修正を除き、削除・改変しない。

## 0. 現状調査

下表の6点を確認し、欠けている項目に対応する手順だけを実施する(6点すべて揃っていれば何も書き込まず終了する)。

| # | 確認対象 | 揃っている条件 |
|---|---|---|
| B | `CLAUDE.md` / `.claude/rules/codiel.md` | `CLAUDE.md` に、前後の空白を除き行全体が `## Codiel` か `## Codiel ハーネス運用ルール` と一致する行が無く(`CLAUDE.md` 不在を含む)、かつ `.claude/rules/codiel.md` が存在しない |
| C | `.codiel/config.json`・`raguel.config.yaml` | `config.json` が JSON オブジェクトとして読め、`raguel` キーが無く、`raguel.config.yaml` が無い |
| D | `.codiel/runs`・`.codiel/reports`・`.gitignore` | 2ディレクトリが存在し、`codiel-run codiel-state.mjs gitignore` の `missing` が空(`config.json` 不正で失敗したときは理由を控えて未充足とする) |
| S | `.codiel/config.json` の `ticket`・`vcs` | `config.json` に `ticket` と `vcs` のキーがどちらもあり、`codiel-run codiel-state.mjs config` が成功し、手順2(b) の2の表で必要な値が揃っている |
| M | `.codiel/config.json` の `domains` | `codiel-run codiel-state.mjs doc-paths` の `unreadable` が null である |
| L | 連携するサービスの `codiel`・`story`・`subtask` ラベル | 下の L の対象ごとに、「リポジトリを確かめる」が確かめられないと返すか、「ラベルを確かめる」の結果に要るラベルそれぞれと一致する名前がある。対象が無ければ揃っている |

- L の対象は、`config.json` の `ticket`・`vcs` で決まる。キーが無いときは `auto` とみなす。「リポジトリを確かめる」「ラベルを確かめる」「ラベルを作る」は、課題の対象では `../../references/services/ticket-<ticket>.md` の、PR の対象では `../../references/services/vcs-<vcs>.md` の見出しである(`auto` は `github` として読む)。対象が `ticketProject` のリポジトリのときは、その見出しに `ticketProject` を渡す。

  | 条件 | 対象のリポジトリ | 要るラベル |
  |---|---|---|
  | `ticket` が `none` でなく、`ticketProject` が無い | カレントディレクトリ | `codiel`・`story`・`subtask` |
  | `ticket` が `none` でなく、`ticketProject` がある | `ticketProject` | `codiel`・`story`・`subtask` |
  | `vcs` が `none` でない | カレントディレクトリ | `codiel` |

  見出しが「行わない」と書く対象は、揃っているとみなす。`auto` でない対象で「リポジトリを確かめる」が確かめられないと返したときは、揃っているとみなしたうえで、リポジトリを確かめられなかったことと理由を完了報告に書く。
- `config` が失敗したままか、手順2(b) の2の表で必要な値が足りないままか、形が誤った `domains` を直さないまま終えたときは、初期化の欠落として報告する。
- 手順2(b) で値を書いたときは、L が揃っていても手順4(b) を行う。
- 次は初期化の欠落に数えない。他が揃えば「初期化済み」とし、完了報告に経緯を添える。`vcs` の `codiel` ラベルには、pr フェーズか workflow フェーズで無ければ確認せずに作ることも添える。
  - 手順2(a) の `raguel` キー・`raguel.config.yaml` の削除拒否
  - 手順2(b) の `ticket`・`vcs` を書き加えることを断られた場合
  - 手順2(c) で、無い `domains` を書き加えることを断られた場合と、コードがまだ無い場合
  - run が active・awaiting_human のため、`raguel` キーを残した場合と、無い `ticket`・`vcs`・`domains` のキーをそのままにした場合
  - 手順4(a) の削除拒否
  - 手順4(b) のラベル作成拒否・失敗
- ARCHITECTURE.md は確認対象に含めず、作成と更新を行わない。git 管理外でも警告を1行添えて実行する。

## 1. `.codiel/` の配置

`.codiel/config.json`・`.codiel/runs`・`.codiel/reports` のいずれかが無いときは、手順2の前にカレントディレクトリで次を自分で実行する。このスクリプトは `.codiel/runs`・`.codiel/reports` と、無ければ既定値 `testsDir`(`docs/codiel/tests`)・`runsDir`(`docs/codiel/runs`)で `.codiel/config.json` を作る(既存 `config.json` の中身は変わらない)。

```
bash <plugin-root>/scripts/install-harness.sh
```

## 2. `.codiel/config.json` の整備

`.codiel/config.json` の書き込みは run が active・awaiting_human でないときに行う。該当する run があるときは、(a) の `raguel` キーを残し、(b) を聞かずに飛ばし、(c) は案を作るだけで書かない。どれも完了報告に書く。

### (a) 旧 Raguel の設定の撤去

次のうち存在するものを、変更前後の差分またはパスを示して承認を得てから消す。中身は移さない。断られた項目は残し、同じ実行の中で聞き直さない。

- `.codiel/config.json` の `raguel` キー: そのキーだけを消し、ほかのキーは変えない。断られたら残し、Codiel が読まない旨を報告する。
- カレントディレクトリの `raguel.config.yaml`: `rm` で消す。断られたら残し、Codiel が読まない旨を報告する。

### (b) 連携するサービス

チケット(Issue・課題)を置くサービス(`ticket`)と、コードを置くサービス(`vcs`)を利用者に決めてもらい、`codiel-state config` が成功して、下の表で必要な値がすべて揃った `config.json` にする。`config` が `ticket`・`vcs`・`ticketProject`・`hosts` 以外の理由で失敗しているときは、(b) を飛ばし、その理由を欠落として報告する。

値は利用者の答えか、remote から確かに分かるものだけを使い、推測で決めない。既に正しく書かれている値は聞かずに残す。

1. `ticket`・`vcs` のうち、キーが無いか、書ける値でないものを聞く。どちらも正しければ2へ進む。
   - 最初に、自動判定にするか、サービスを選ぶかを AskUserQuestion で聞く。自動判定(`auto`)は、run の開始時に remote から GitHub を使えるかを判定し、使えなければ Issue と PR を作らない。remote のホストが `github.com` か `*.ghe.com` のときと、remote が無いときは、自動判定を推奨とする。
   - サービスを選ぶなら、チケットを置くサービスとコードを置くサービスを、1回の AskUserQuestion で聞く。コードの質問文には、どれも使わないときは自由記述で「使わない」と答えるよう書く。

   | キー | 書ける値 |
   |---|---|
   | `ticket` | `auto`・`github`・`gitlab`・`backlog`・`none`(使わない) |
   | `vcs` | `auto`・`github`・`gitlab`・`backlog`・`artifacts`(Cloudflare Artifacts)・`none`(使わない) |

2. 次の表で必要な値のうち、無いものと書き方に合わないものを聞く。候補が remote から分かるときは AskUserQuestion の選択肢に出し、分からないときは応答の本文で入力を求めてターンを終える。

   | 値 | 必要な条件 | 書き方 |
   |---|---|---|
   | `hosts.gitlab` | `ticket` か `vcs` が `gitlab` で、remote が `gitlab.com` でない | GitLab の Web の URL。`gitlab.com` を使うときも書く |
   | `hosts.backlog` | `ticket` か `vcs` が `backlog` | スペースの URL(`https://<スペース>.backlog.com` など。git のホストの `.git.` は含めない) |
   | `ticketProject` | `ticket` が `github`・`gitlab`・`backlog` で、remote のサービスかホストと違うか、remote が無い | GitHub は `owner/repo`(`*.ghe.com` は `<ホスト>/owner/repo`)、GitLab は `group/project`、Backlog は大文字のプロジェクトキー |

   - URL は `https://<ホスト>` の形(`http` も可)で、ホストは小文字にし、日本語のドメインは `xn--` の形にし、ポートは既定でないときだけ付ける。SSH の remote のポートは使わない。
   - `ticket` と `vcs` がどちらも `gitlab` か、どちらも `backlog` のときは、チケットとコードが同じホストにあるかを確かめる。
   - 答えの URL にパスがあるときは、ホストだけを使ってよいかを確かめる。
   - 表で必要でない値が書き方に合わないときは、直すか消すかを聞く。`ticket` が `auto`・`none` のときの `ticketProject` は消す。
3. 決めた値の差分をまとめて示し、承認を得て書く。差分と応答の本文では、URL の認証情報を `[伏せた値]` に置き換える。
4. `codiel-state config` を実行する。失敗したら、理由に挙がった値を2と同じく聞き、差分の承認を得て直す。直すことを断られたら、(b) で書いた分を書く前の内容に戻す。

次のどちらかのときは、書かずに (b) を終え、(c) へ進む。`config` が失敗したままのときは `/codiel:run` を始められないこと、必要な値が足りないときはそのサービスを使えないことを、完了報告に書く。

- 利用者が差分の承認か回答を断った
- 利用者の構成に対応しておらず、ほかのサービスや自動判定を選ばない。対応していないのは、パスの下に置いた GitLab、`*.ghe.com` 以外の GitHub Enterprise Server、ホストの違う2つの GitLab か2つの Backlog のスペースに、チケットとコードを分けて置く構成、表に無いサービスである

次は例示であり、値は実際の答えに置き換える。

```json
{
  "ticket": "backlog",
  "vcs": "gitlab",
  "ticketProject": "PROJ",
  "hosts": {
    "gitlab": "https://gitlab.example.com",
    "backlog": "https://example.backlog.com"
  }
}
```

### (c) ドメインマップ

ドメインマップは、担当範囲の名前をキー、その範囲のファイルの glob の配列を値にしたもので、`config.json` の `domains` に書く。`/codiel:run` は、これに沿って作業をドメインごとに分ける。手順0の M が揃っていれば (c) を飛ばす。`config.json` を JSON として読めないときは、修復を終えてから行い、修復を断られたら飛ばす。

1. 次の順で、最初に当たったものから案を作る。
   - `domains` の形が誤っている: 今の値の意図を保って形を直した案
   - 旧ブロック(`metatron:domains` のコードブロック)がある: ブロックの中身をそのまま写した案。ブロックは消さない。旧ブロックは、今のディレクトリから git のルートまで上へ探して最初に見つかる `metatron.config.json` と同じフォルダの `ARCHITECTURE.md` にある。`metatron.config.json` が無ければ、git のルートの `ARCHITECTURE.md` を見る
   - コードがまだ無い: 案を作らずに (c) を終える
   - それ以外: 担当を分けたい単位(層や機能)ごとに、今あるディレクトリをまとめた案。分ける単位が無ければ `{ "generic": ["**"] }` とする
2. 案の差分を示し、承認を得て書く。`domains` のほかのキーは変えない。断られたら書かずに終える。

次は例示であり、値は実際のディレクトリに置き換える。

```json
{
  "domains": {
    "impl": ["src/**"],
    "docs": ["docs/**", "README.md"]
  }
}
```

## 3. `.gitignore` の整備

1. カレントディレクトリの `.gitignore` に対し `codiel-run codiel-state.mjs gitignore` を実行する(`{ path, required, missing }` が返る)。
2. `missing` が空でなければ、既存行を変えずに末尾へ `# codiel` と `missing` の行を追加する差分(新規は全文)を示し、承認を得て書く(`<runsDir>/` は共有資産のため追加しない)。
3. `git check-ignore -q .codiel/config.json` が成功するとき(`.codiel/` 行などで `config.json` まで無視されるとき)は、自動変更せず事実を示して扱いを AskUserQuestion で聞く。

## 4. 旧セクション・旧ルール・ラベルの整備

- (a) 以前のバージョンが書いた規律の削除: 次のうち存在するものを、差分かパスを示して AskUserQuestion で聞き、承認を得たものだけを消す。断られたものは残す。
  - `CLAUDE.md` の `## Codiel` と `## Codiel ハーネス運用ルール`: 見出しの行から、次の `# ` か `## ` の見出しの直前か末尾までを範囲とする。範囲のうち、見出しと、置き場・コマンド・Codiel の規則を述べる行だけを消し、ほかの行(`@` で始まる読み込みの行など)は残す。`CLAUDE.md` のほかの箇所は変えず、ファイルも残す。
  - `.claude/rules/codiel.md`: `rm` で消す。
- (b) ラベルの作成: 手順2(b) を終えた後の `config.json` で手順0の L を判定し直し、欠けていれば、リポジトリと欠けた名前の組ごとに1回ずつ、「ラベルを作る」のコマンドをまとめて本文に出し、AskUserQuestion を1回で、欠けたラベルをすべて作るかを聞いて、承認後に実行する。失敗時はエラー文言を控えて続行する。

## 5. 検証

実施した手順について次を確かめ、失敗があれば修正して再検証してから完了報告へ進む。

- 手順2(a): `raguel` キーを消したときは、`.codiel/config.json` を Read し、`raguel` キーが無く既存のほかのキーが不変で、JSON のオブジェクトとして読めること。`raguel.config.yaml` を消したときは、ファイルが無いこと。
- 手順2(b): 値を書いたときは、`codiel-state config` が成功し、出力が書いた値と一致すること。
- 手順2(c): 値を書いたときは、`codiel-state doc-paths` の `domains` が書いた値と一致すること。
- 手順3: `codiel-state gitignore` の `missing` が空であること。
- 手順4: (a) 削除時は、消したセクションの見出しの行とファイルが無く、`CLAUDE.md` のほかの箇所が不変であること、(b) 作成成功時は、作った先のリポジトリの「ラベルを確かめる」で、作ったラベルの名前を確認できること。

## 6. コミット確認と完了報告

今回実際に変更・作成したファイルと、削除したファイルのうち git が追跡していたもの(`.codiel/config.json`・`.gitignore`・`CLAUDE.md`・`.claude/rules/codiel.md`・`raguel.config.yaml`)があれば、コミットしてよいかを AskUserQuestion で聞く。承認されたら対象パスだけを指定して `git add -- <パス>` と `git commit -m "codiel(init): ハーネスを初期化する" -- <パス>` を実行し(件名の言語は `../../references/output-language.md` に従う)、断られたら未コミットのまま利用者に任せる。

最後に次を報告して終了する。

- 配置・生成・追記・削除したファイルと skip した項目、未記入で残した項目
- 承認されず残した `raguel` キー・`raguel.config.yaml`(Codiel は読まない旨)
- 連携するサービスの設定(書いた値、断られて書かなかったこと、直さずに残した不正な値)
- ドメインマップの結果(書いた値、断られたか、コードが無くて書かなかったこと、直さずに残した誤った値)
- `ARCHITECTURE.md` に残る `metatron:domains` のブロックは、Codiel が読まないので消してよいこと(マップを写したときだけ)
- run が active・awaiting_human のため残した `raguel` キーと、書かなかったサービスの設定・ドメインマップ。ドメインマップは、書く JSON と、run の間も利用者が自分で書けること、書いた変更は run が終わるまでコミットせずに残すこと、adjust の間は `adjust-end` の後に書くことを添える
- 承認されず残した `CLAUDE.md` の旧セクションと `.claude/rules/codiel.md`(残っていても run を始められる旨)
- `codiel`・`story`・`subtask` ラベルの結果(未作成や失敗エラーと、作成する時点)
- 変更ファイル(run 外のファイル)をコミットしたか利用者に任せたか
- `/codiel:run [<Issue番号> | <Issue の URL> | <intent パス> | <やりたいこと> | 省略]` で run を開始できること(`codiel-state config` が失敗したままのときは、直すまで開始できないこと)
