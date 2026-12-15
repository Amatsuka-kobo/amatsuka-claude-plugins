---
name: initializing-harness
description: Codiel のハーネス初期化で、セッション本体が .codiel/・config.json(連携するサービスの設定を含む)・.gitignore・CLAUDE.md の ## Codiel を生成・補完し、旧 Raguel の設定を取り除くときに使う。/codiel:init が名指しで起動する。
---

# Codiel ハーネス初期化

対象プロジェクト(カレントディレクトリ)に `/codiel:run` を開始できる状態を作る。このスキルのベースディレクトリ(`<plugin-root>/skills/initializing-harness`)の2階層上を `<plugin-root>` とする。

## チェックリスト

- [ ] 0. 現状調査(5点すべて揃っていれば「初期化済み。作業なし」と報告して終了する)
- [ ] 1. `.codiel/` の配置
- [ ] 2. `.codiel/config.json` の整備(旧 Raguel の設定の撤去、連携するサービスの設定)
- [ ] 3. `.gitignore` の整備
- [ ] 4. `CLAUDE.md` の `## Codiel` の追記・置き換え、旧セクション・旧 `.claude/rules/codiel.md` の削除、`codiel`・`story`・`subtask` ラベルの作成
- [ ] 5. 検証
- [ ] 6. コミット確認と完了報告

## 承認と既存記述の規律

- ファイルの書き込み・新規作成・置換・削除とラベルの作成は、承認を聞く前に必ず対象を応答の本文に出してから承認を得る(既存への書き込みは差分、新規作成は全文、削除はパス、置換は変更前後、ラベルは作成コマンドを出す。AskUserQuestion の質問文や思考内の整理は提示に数えず、質問文には本文に出したどれを承認するかだけを書く)。
- 既存ファイルの記述は、承認を得た不足分の追記、手順2(a) の `raguel` キーと `raguel.config.yaml` の削除、手順4の `## Codiel` 置き換え・旧 `## Codiel ハーネス運用ルール` 削除・旧 `.claude/rules/codiel.md` 削除、および `.codiel/config.json` が構文不正で読めないときに問題箇所と修正案を示して承認を得た該当キーのみの修復、手順2(b) の不正な値の修正を除き、削除・改変しない。

## 0. 現状調査

下表の5点を確認し、欠けている項目に対応する手順だけを実施する(5点すべて揃っていれば何も書き込まず終了する)。

| # | 確認対象 | 揃っている条件 |
|---|---|---|
| B | `CLAUDE.md` / `.claude/rules/codiel.md` | 下の比較コマンドが成功し、かつ `.claude/rules/codiel.md` が存在しない |
| C | `.codiel/config.json`・`raguel.config.yaml` | `config.json` が JSON オブジェクトとして読め、`raguel` キーが無く、`raguel.config.yaml` が無い |
| D | `.codiel/runs`・`.codiel/reports`・`.gitignore` | 2ディレクトリが存在し、`node <plugin-root>/scripts/codiel-state.mjs gitignore` の `missing` が空(`config.json` 不正で失敗したときは理由を控えて未充足とする) |
| S | `.codiel/config.json` の `ticket`・`vcs` | `config.json` に `ticket` と `vcs` のキーがどちらもあり、`node <plugin-root>/scripts/codiel-state.mjs config` が成功する |
| L | GitHub の `codiel`・`story`・`subtask` ラベル | `gh repo view` が失敗するか、`gh label list --search <名前> --json name` の結果に、3つの名前それぞれと一致する名前(大文字小文字不問)がある |

- B の比較コマンド(`## Codiel` 行から次の `## ` 見出し直前または末尾までを取り、CR と空行差を除いて比べる):
  ```bash
  sec() { awk '{sub(/\r$/,"")} /^[[:space:]]*## Codiel[[:space:]]*$/{f=1;print;next} f&&/^[[:space:]]*## /{f=0} f' "$1"; }
  diff -B <(sec CLAUDE.md) <(sec <plugin-root>/CLAUDE.example.md)
  ```
- 手順2(b) の不正な値を直さずに残したときは、初期化の欠落として報告する。
- 次は初期化の欠落に数えない。他が揃えば「初期化済み」とし、完了報告に経緯と次回(`/codiel:init` や pr フェーズ)での再確認を添える。
  - 手順2(a) の `raguel` キー・`raguel.config.yaml` の削除拒否
  - 手順2(b) の `ticket`・`vcs` を書き加えることを断られた場合
  - run が active・awaiting_human のため、`raguel` キーを残した場合と、`ticket`・`vcs` を書かなかった場合
  - 手順4(a) の置き換え拒否
  - 手順4(c) の削除拒否・未確認
  - 手順4(d) のラベル作成拒否・失敗
- ARCHITECTURE は確認対象に含めず、作成と更新は metatron が行う。git 管理外でも警告を1行添えて実行する。

## 1. `.codiel/` の配置

`.codiel/config.json`・`.codiel/runs`・`.codiel/reports` のいずれかが無いときは、手順2の前にカレントディレクトリで次を自分で実行する。このスクリプトは `.codiel/runs`・`.codiel/reports` と、無ければ既定値 `testsDir`(`docs/codiel/tests`)・`runsDir`(`docs/codiel/runs`)で `.codiel/config.json` を作る(既存 `config.json` の中身は変わらない)。

```
bash <plugin-root>/scripts/install-harness.sh
```

## 2. `.codiel/config.json` の整備

`.codiel/config.json` の書き込みは run が active・awaiting_human でないときに行う。該当する run があるときは、(a) の `raguel` キーを残し、(b) を聞かずに飛ばして、どちらも完了報告に書く。

### (a) 旧 Raguel の設定の撤去

次のうち存在するものを、変更前後の差分またはパスを示して承認を得てから消す。中身は移さない。断られた項目は残し、同じ実行の中で聞き直さない。

- `.codiel/config.json` の `raguel` キー: そのキーだけを消し、ほかのキーは変えない。断られたら残し、Codiel が読まない旨を報告する。
- カレントディレクトリの `raguel.config.yaml`: `rm` で消す。断られたら残し、Codiel が読まない旨を報告する。

### (b) 連携するサービス

手順0の S が欠けているときに、チケット(Issue・課題)を置くサービス(`ticket`)と、コードを置くサービス(`vcs`)を決める。キーが片方だけあるときは、無い方だけを聞き、ある方の値は変えない。`codiel-state config` が `ticket`・`vcs`・`ticketProject`・`hosts` 以外の理由で失敗しているときは、(b) を飛ばし、その理由を欠落として報告する。

1. `codiel-state config` が `ticket`・`vcs`・`ticketProject`・`hosts` の値を理由に失敗していたら、その理由と修正案を示し、承認を得て直す。理由は1件ずつしか出ないので、`config` が成功するまで繰り返す。成功して S が揃ったら (b) を終える。断られたら (b) の残りを飛ばして手順3へ進み、その値のままでは `/codiel:run` が始められないことを完了報告に書く。
2. `git remote get-url origin` のホストを確かめ、AskUserQuestion で次のどちらにするかを聞く。ホストが `github.com` か `*.ghe.com` のときと、remote が無いときは前者を、それ以外は後者を先頭に置いて推奨とする。
   - 自動判定のままにする: run の開始時に remote から GitHub を使えるかを判定し、使えなければ Issue と PR を作らない。値を `auto` にして6へ進む。
   - サービスを選ぶ: 次へ進む。
3. AskUserQuestion の1回の呼び出しで、次のうち決めていないものを聞く。remote のホストから分かるサービスを先頭に置く。
   - チケットを置くサービス: GitHub・GitLab・Backlog・使わない
   - コードを置くサービス: GitHub・GitLab・Backlog・Cloudflare Artifacts。質問文に、どれも使わないときは自由記述で「使わない」と答えるよう書く。
   - 一覧に無いサービスを答えられたら、対応していないことを伝えて聞き直す。
4. 次のうち当たるものを AskUserQuestion の1回の呼び出しで聞く。remote から分かる値は選択肢に出す。
   - GitLab を選び、`hosts.gitlab` が無い: GitLab の URL。`https://gitlab.com` を選択肢に入れ、そのほかは自由記述で答えてもらう。
   - Backlog を選び、`hosts.backlog` が無い: スペースの URL(`https://<スペース>.backlog.com` など)。
   - チケットを置くサービスが remote のサービスと違う: チケットを置くプロジェクト。GitHub は `owner/repo`(`*.ghe.com` は `<ホスト>/owner/repo`)、GitLab は `group/project`、Backlog はプロジェクトキーで答えてもらう。
5. 答えの URL を `https://<ホスト>` の形(ホストは小文字、ポートは既定でないときだけ付ける。`http` も可)に直す。認証情報は取り除き、応答の本文にも出さない。パスの下に置いた GitLab には対応していないことを伝え、3から聞き直す。
6. 下表の値で `ticket`・`vcs` を、4で聞いた値で `hosts`・`ticketProject` を加える差分を示し、承認を得て書く。`https://gitlab.com` は `hosts` に書かない。既にあるキーの値は変えない。

| 答え | 値 |
|---|---|
| 自動判定のままにする | `auto` |
| GitHub | `github` |
| GitLab | `gitlab` |
| Backlog | `backlog` |
| Cloudflare Artifacts(`vcs` だけ) | `artifacts` |
| 使わない | `none` |

次は例示であり、値は実際の答えに置き換える。`hosts` に書けるキーは `gitlab` と `backlog` だけである。聞かなかった `hosts` と `ticketProject` は書かない。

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

## 3. `.gitignore` の整備

1. カレントディレクトリの `.gitignore` に対し `node <plugin-root>/scripts/codiel-state.mjs gitignore` を実行する(`{ path, required, missing }` が返る)。
2. `missing` が空でなければ、既存行を変えずに末尾へ `# codiel` と `missing` の行を追加する差分(新規は全文)を示し、承認を得て書く(`<runsDir>/` は共有資産のため追加しない)。
3. `git check-ignore -q .codiel/config.json` が成功するとき(`.codiel/` 行などで `config.json` まで無視されるとき)は、自動変更せず事実を示して扱いを AskUserQuestion で聞く。

## 4. `CLAUDE.md`・旧ルール・ラベルの整備

使う前に `<plugin-root>/CLAUDE.example.md` の `## Codiel` セクションを Read する。以下の承認済み操作以外で `CLAUDE.md` の他セクションは変更しない。

- (a) `CLAUDE.md` の `## Codiel`: 同梱の文面を固定文言のまま使う。前後の空白を除き行全体が `## Codiel` と一致する行が無ければ末尾への追記差分(`CLAUDE.md` 不在なら `# CLAUDE.md` + 同梱文面の全文)を示して承認後に書く。行があり手順0の比較コマンドに差分があれば、置き換え差分を示して AskUserQuestion で聞き、承認後にそのセクションだけを同梱文面で置き換える。
- (b) 旧セクションの削除: `CLAUDE.md` に `## Codiel ハーネス運用ルール` があれば削除差分を示し、承認後に取り除く。
- (c) 旧 `.claude/rules/codiel.md` の削除: ファイルが存在し、かつ (a) の後に手順0の比較コマンドが成功するときだけ、パスを示して AskUserQuestion で聞き、承認後に `rm` で消す((a) の置き換えを断られたときは削除を聞かずに残す)。
- (d) ラベルの作成: `config.json` の `ticket` が `auto`・`github` のどちらでもないときは、L が欠けていても行わず、初期化の欠落に数えない。それ以外で手順0の L が欠けていれば、欠けた名前の作成コマンドをまとめて本文に出し、AskUserQuestion を1回で、欠けたラベルをすべて作るかを聞いて、承認後に実行する。失敗時はエラー文言を控えて続行する。
  - `gh label create codiel --color 1D76DB --description "codiel が対応する Issue と PR"`
  - `gh label create story --color 5319E7 --description "codiel が対応する親 Issue"`
  - `gh label create subtask --color 0E8A16 --description "codiel が対応するサブ Issue"`

## 5. 検証

実施した手順について次を確かめ、失敗があれば修正して再検証してから完了報告へ進む。

- 手順2(a): `raguel` キーを消したときは、`.codiel/config.json` を Read し、`raguel` キーが無く既存のほかのキーが不変で、JSON のオブジェクトとして読めること。`raguel.config.yaml` を消したときは、ファイルが無いこと。
- 手順2(b): `ticket`・`vcs` を書いたときは、`codiel-state config` が成功し、出力が書いた値と一致すること。
- 手順3: `codiel-state gitignore` の `missing` が空であること。
- 手順4: (a) 実施時は比較コマンドが成功すること、(c) 削除時は `.claude/rules/codiel.md` が無いこと、(d) 作成成功時は `gh label list --search <名前> --json name` で、作ったラベルの名前を確認できること。

## 6. コミット確認と完了報告

今回実際に変更・作成したファイルと、削除したファイルのうち git が追跡していたもの(`.codiel/config.json`・`.gitignore`・`CLAUDE.md`・`.claude/rules/codiel.md`・`raguel.config.yaml`)があれば、コミットしてよいかを AskUserQuestion で聞く。承認されたら対象パスだけを指定して `git add -- <パス>` と `git commit -m "codiel(init): ハーネスを初期化する" -- <パス>` を実行し、断られたら未コミットのまま利用者に任せる。

最後に次を報告して終了する。

- 配置・生成・追記・削除したファイルと skip した項目、未記入で残した項目
- 承認されず残した `raguel` キー・`raguel.config.yaml`(Codiel は読まない旨)
- 連携するサービスの設定(書いた値、断られて書かなかったこと、直さずに残した不正な値)
- run が active・awaiting_human のため残した `raguel` キーと、書かなかったサービスの設定
- 承認されず残した `## Codiel` の差分・旧セクション・`.claude/rules/codiel.md`
- `codiel`・`story`・`subtask` ラベルの結果(未作成や失敗エラーと再確認の時点)
- 変更ファイル(run 外のファイル)をコミットしたか利用者に任せたか
- `/codiel:run [<Issue番号> | <Issue の URL> | <intent パス> | <やりたいこと> | 省略]` で run を開始できること
