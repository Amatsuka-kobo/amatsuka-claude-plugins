---
name: initializing-harness
description: Codiel のハーネス初期化で、セッション本体が保護パスをユーザーに確認しながら .codiel/・config.json の raguel・.gitignore・CLAUDE.md の ## Codiel を生成・補完するときに使う。/codiel:init が名指しで起動する。
---

# Codiel ハーネス初期化

対象プロジェクト(カレントディレクトリ)に `/codiel:run` を開始できる状態を作る。このスキルのベースディレクトリ(`<plugin-root>/skills/initializing-harness`)の2階層上を `<plugin-root>` とする。

## チェックリスト

- [ ] 0. 現状調査(4点すべて揃っていれば「初期化済み。作業なし」と報告して終了する)
- [ ] 1. `.codiel/` の配置
- [ ] 2. `.codiel/config.json` の `raguel` の生成
- [ ] 3. `.gitignore` の整備
- [ ] 4. `CLAUDE.md` の `## Codiel` の追記・置き換え、旧セクション・旧 `.claude/rules/codiel.md` の削除、`codiel`・`story`・`subtask` ラベルの作成
- [ ] 5. 検証
- [ ] 6. コミット確認と完了報告

## 承認と既存記述の規律

- ファイルの書き込み・新規作成・置換・削除とラベルの作成は、承認を聞く前に必ず対象を応答の本文に出してから承認を得る(既存への書き込みは差分、新規作成は全文、削除はパス、置換は変更前後、ラベルは作成コマンドを出す。AskUserQuestion の質問文や思考内の整理は提示に数えず、質問文には本文に出したどれを承認するかだけを書く)。
- 既存ファイルの記述は、承認を得た不足分の追記、手順2の `raguel.config.yaml` 削除、手順4の `## Codiel` 置き換え・旧 `## Codiel ハーネス運用ルール` 削除・旧 `.claude/rules/codiel.md` 削除、および `.codiel/config.json` や `raguel.config.yaml` が構文不正で読めないときに問題箇所と修正案を示して承認を得た該当キーのみの修復を除き、削除・改変しない。

## 0. 現状調査

下表の4点を確認し、欠けている項目に対応する手順だけを実施する(4点すべて揃っていれば何も書き込まず終了する)。

| # | 確認対象 | 揃っている条件 |
|---|---|---|
| B | `CLAUDE.md` / `.claude/rules/codiel.md` | 下の比較コマンドが成功し、かつ `.claude/rules/codiel.md` が存在しない |
| C | `.codiel/config.json` | JSON オブジェクトとして読め、`raguel` がオブジェクトである(空でよい。`raguel.config.yaml` は見ない) |
| D | `.codiel/runs`・`.codiel/reports`・`.gitignore` | 2ディレクトリが存在し、`node <plugin-root>/scripts/codiel-state.mjs gitignore` の `missing` が空である(`config.json` 不正で失敗したときは理由を控えて未充足とする) |
| L | GitHub の `codiel`・`story`・`subtask` ラベル | `gh repo view` が失敗するか、`gh label list --search <名前> --json name` の結果に、3つの名前それぞれと一致する名前(大文字小文字不問)がある |

- B の比較コマンド(`## Codiel` 行から次の `## ` 見出し直前または末尾までを取り、CR と空行差を除いて比べる):
  ```bash
  sec() { awk '{sub(/\r$/,"")} /^[[:space:]]*## Codiel[[:space:]]*$/{f=1;print;next} f&&/^[[:space:]]*## /{f=0} f' "$1"; }
  diff -B <(sec CLAUDE.md) <(sec <plugin-root>/CLAUDE.example.md)
  ```
- 手順4(a) の置き換え拒否、手順4(c) の削除拒否・未確認、手順4(d) のラベル作成拒否・失敗は初期化の欠落に数えず、他が揃えば「初期化済み」とし完了報告に経緯と次回(`/codiel:init` や pr フェーズ)での再確認を添える。
- ARCHITECTURE は確認対象に含めず、作成と更新は metatron が行う。git 管理外でも警告を1行添えて実行する。

## 1. `.codiel/` の配置

`.codiel/config.json`・`.codiel/runs`・`.codiel/reports` のいずれかが無いときは、手順2の前にカレントディレクトリで次を自分で実行する。このスクリプトは `.codiel/runs`・`.codiel/reports` と、無ければ既定値 `testsDir`(`docs/codiel/tests`)・`runsDir`(`docs/codiel/runs`)で `.codiel/config.json` を作る(既存 `config.json` の中身は変わらない)。

```
bash <plugin-root>/scripts/install-harness.sh
```

## 2. `.codiel/config.json` の `raguel` の生成

保護パスの正本は `.codiel/config.json` の `raguel` とし、他ファイルと突き合わせない。書く前に同梱の `config.example.json` を Read し、変更したいキーだけを書く(書き込みは run が active・awaiting_human でないときに行い、既存キーは変えない)。

- マージ規則: オブジェクトは再帰マージ、配列は置換とし、`code/protected-paths` の `globs` と `common/secrets` の `allowPatterns` だけは既定値との和集合になる。
- 主なキー(固定部が空の glob `**/*`・`*.js` は `generated` と `ignoreUncommitted` で読込エラーになる):
  - `storage.projectId`: リポジトリ移動後もケースファイル・判例の履歴を引き継ぐため名前を固定したいときだけ文字列で指定する。
  - `code/protected-paths` の `excludeDefaults`: 既定の保護 glob(`.github/**`・`infra/**`・`**/.env`・`**/.env.!(*.example|*.sample|*.template|example|sample|template)`・`**/*.env`・`**/.envrc`)と完全一致する文字列を指定して保護から外す。旧い既定の `**/.env.!(*example|*sample|*template)` と `**/*.env*` も、対応する `.env` の glob を外す指定として読める。IaC や CI を直す理由が回答にあるときだけ書く。
  - `code/protected-paths` の `generated`: コミットする生成物の glob 配列(既定は空。秘密情報検査は掛かる)。生成物をコミットする理由が回答にあるときだけ書く。
  - `subject.ignoreUncommitted`: 会話記録など他の仕組みが作業ツリーに書き続ける run 外ファイルの置き場の glob 配列(既定は空。ソースのパスは書かない)。
- 出所を上から順に判定し、最初に当たる1つを行う。
  1. `config.json` に `raguel` がある: 何もしない。
  2. `raguel.config.yaml` が YAML として読める: 撤去済みキー(`judge`・`weight`・`panel` 全体、`contextJudge.enabled`)と読込エラーになる `common/resubmission-loop` の `stopAfter` を除いた中身を `raguel` に写す差分(除外キーも明記)を示し、承認を得て書く。Read で一致を確かめた後、`raguel.config.yaml` の削除を示して承認を得たら `rm` で消す(断られたら残し、Raguel が読まない旨を報告する)。
  3. どちらも無い: AskUserQuestion で「触ってはいけない/特に慎重を要するパスの glob」を1回聞き、回答だけから `version` と `rules."code/protected-paths".globs`(理由があれば `excludeDefaults`・`generated` も)を作って差分を示し承認を得て書く(コードベースの解析結果で補ったり置き換えたりせず、既定全量もコピーしない。保護パスなしと答えたら `"raguel": {}` にする)。

## 3. `.gitignore` の整備

1. カレントディレクトリの `.gitignore` に対し `node <plugin-root>/scripts/codiel-state.mjs gitignore` を実行する(`{ path, required, missing }` が返る)。
2. `missing` が空でなければ、既存行を変えずに末尾へ `# codiel` と `missing` の行を追加する差分(新規は全文)を示し、承認を得て書く(`<runsDir>/` は共有資産のため追加しない)。
3. `git check-ignore -q .codiel/config.json` が成功するとき(`.codiel/` 行などで `config.json` まで無視されるとき)は、自動変更せず事実を示して扱いを AskUserQuestion で聞く。

## 4. `CLAUDE.md`・旧ルール・ラベルの整備

使う前に `<plugin-root>/CLAUDE.example.md` の `## Codiel` セクションを Read する。以下の承認済み操作以外で `CLAUDE.md` の他セクションは変更しない。

- (a) `CLAUDE.md` の `## Codiel`: 同梱の文面を固定文言のまま使う。前後の空白を除き行全体が `## Codiel` と一致する行が無ければ末尾への追記差分(`CLAUDE.md` 不在なら `# CLAUDE.md` + 同梱文面の全文)を示して承認後に書く。行があり手順0の比較コマンドに差分があれば、置き換え差分を示して AskUserQuestion で聞き、承認後にそのセクションだけを同梱文面で置き換える。
- (b) 旧セクションの削除: `CLAUDE.md` に `## Codiel ハーネス運用ルール` があれば削除差分を示し、承認後に取り除く。
- (c) 旧 `.claude/rules/codiel.md` の削除: ファイルが存在し、かつ (a) の後に手順0の比較コマンドが成功するときだけ、パスを示して AskUserQuestion で聞き、承認後に `rm` で消す((a) の置き換えを断られたときは削除を聞かずに残す)。
- (d) ラベルの作成: 手順0で L が欠けていれば、欠けた名前の作成コマンドをまとめて本文に出し、AskUserQuestion を1回で、欠けたラベルをすべて作るかを聞いて、承認後に実行する。失敗時はエラー文言を控えて続行する。
  - `gh label create codiel --color 1D76DB --description "codiel が対応する Issue と PR"`
  - `gh label create story --color 5319E7 --description "codiel が対応する親 Issue"`
  - `gh label create subtask --color 0E8A16 --description "codiel が対応するサブ Issue"`

## 5. 検証

実施した手順について次を確かめ、失敗があれば修正して再検証してから完了報告へ進む。

- 手順2: `.codiel/config.json` を Read し、承認内容が `raguel` に入り既存キーが不変であること。
- 手順3: `codiel-state gitignore` の `missing` が空であること。
- 手順4: (a) 実施時は比較コマンドが成功すること、(c) 削除時は `.claude/rules/codiel.md` が無いこと、(d) 作成成功時は `gh label list --search <名前> --json name` で、作ったラベルの名前を確認できること。
- `test -n "$TYPESAFE_API_KEY"` で環境変数 `TYPESAFE_API_KEY` の設定有無だけを確かめる(値は表示せず、未設定でも失敗にしない)。

## 6. コミット確認と完了報告

今回実際に変更・削除したファイル(`.codiel/config.json`・`.gitignore`・`CLAUDE.md`・`.claude/rules/codiel.md`)があれば、コミットしてよいかを AskUserQuestion で聞く。承認されたら対象パスだけを指定して `git add -- <パス>` と `git commit -m "codiel(init): ハーネスを初期化する" -- <パス>` を実行し、断られたら未コミットのまま run を始めると `evaluate_code` が未コミット変更で止まる旨を添えて利用者に任せる。

最後に次を報告して終了する。

- 配置・生成・追記・削除したファイルと skip した項目、未記入で残した項目
- 承認されず残した `raguel.config.yaml`(Raguel は読まない旨)・`## Codiel` の差分・旧セクション・`.claude/rules/codiel.md`、および `codiel`・`story`・`subtask` ラベルの結果(未作成や失敗エラーと再確認の時点)
- 変更ファイル(run 外のファイル)をコミットしたか利用者に任せたか
- `TYPESAFE_API_KEY` のシェルでの設定の有無。Raguel MCP は Claude Code の起動時の環境変数を使うので、この結果は Raguel MCP の状態と違うことがある。鍵を設定した後や外した後は Claude Code を再起動する旨を添える。
- `TYPESAFE_API_KEY` が Raguel MCP に届いていないと、Raguel は Jev による内容判定・文脈補正を行わずルール層だけで判定し、ASK などの確認は Jev に回らず人に聞くこと
- `/codiel:run [<Issue番号> | <Issue の URL> | <intent パス> | <やりたいこと> | 省略]` で run を開始できること
