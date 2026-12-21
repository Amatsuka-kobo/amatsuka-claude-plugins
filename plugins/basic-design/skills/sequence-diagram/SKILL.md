---
name: sequence-diagram
description: ユーザーがシーケンス図(処理フローの時系列図)の作成を依頼したときに必ず使用するスキル。ユーザーとのブレインストーミングで対象ユースケースの登場アクターとメッセージの流れを練り上げ、Draw.io 形式(.drawio)またはインタラクティブ HTML として docs/design/sequence/ に生成する。明示的な依頼があったときのみ使い、自律的には発動しない。
allowed-tools: Bash(basic-design-run design-gen.mjs *), PowerShell(basic-design-run design-gen.mjs *), Bash(basic-design-run check-drive-config.mjs *), PowerShell(basic-design-run check-drive-config.mjs *)
---

# Sequence Diagram — シーケンス図の作成

## 目的

ユーザーから与えられた情報を出発点に、ブレインストーミングで対象ユースケースの登場アクターとメッセージの流れを練り上げ、シーケンス図として生成する。

## 大原則

- **ディスカッションはユーザーが使用する言語を厳守する**
- **ユーザーの明示的な承認を得るまで生成・保存しない**
- STOP するときは必ず「理由+次にユーザーがすべきこと」を伝えて終了する
- 生成に失敗したら生のエラーをそのまま報告する。spec JSON を修正して再実行する以外の勝手な代替手段への切り替えをしない

## 手順

### 1. 最初の確認(1 回の質問にまとめる)

AskUserQuestion で次を確認する:

- **出力形式**: Draw.io(.drawio)/ インタラクティブ HTML / 両方
- **保存先**: `docs/design/sequence/` を既定として提案し、変更希望を確認する

すでに入口スキル(basic-design)から出力形式・保存先を引き継いでいる場合、この確認は省略する。

### 2. ブレインストーミング

自由対話で進めつつ、次の観点がすべて埋まるまで、**不足している観点だけを 1 問ずつ**質問する。選択式で聞ける場面では AskUserQuestion を使う。

| 観点 | 埋まる状態 |
| --- | --- |
| 対象ユースケース | どの処理フローを図にするか(1 図 1 ユースケース) |
| 登場アクター・システム | 関与する人・システム・外部サービスが列挙されている |
| メッセージの順序 | 誰から誰へ、どの順番で何が送られるか |
| 同期・非同期・応答の別 | 各メッセージが同期(省略)/ 非同期(async)/ 応答(return)のどれか |

先行する成果物・用語集(入口スキルの概要ブレストなど)がある場合、アクター名・システム名はそれに従う。

**制約**: 自己メッセージ(from と to が同一)は未対応。必要な場合は処理内容をメッセージラベルに含めるよう案内する。

### 3. ドラフト提示 → 明示承認

図を生成する前に、内容をテキストで**全文**提示し承認を得る:

- アクター一覧(id・ラベル・kind)
- メッセージ一覧(順番、from → to、ラベル、style)

### 4. spec JSON の書き出しと生成

- 各ノードの視覚種別 `kind` を確認する。ユーザーが判断しない場合はラベル・icon・ゾーンから推定候補を提示して確認し、確定値を spec に明示する。人は `user`、内部システムは `generic`、外部サービスは `external` を推奨する。

承認された内容を `references/spec-schema.md` のスキーマに従って spec JSON にまとめ、Write で `${CLAUDE_PLUGIN_DATA}/tmp/<図の名前>.spec.json` に書き出す。ファイル名はケバブケース(例: `order-system.spec.json`)。spec は保存先に置かない。同名の spec が前回から残っているときは、先に Read してから Write で上書きする。`${CLAUDE_PLUGIN_DATA}` が置き換わらない環境では、プラグインのディレクトリの外にある書き込み可能なディレクトリに spec を置く。生成物の名前は、spec のファイル名から `.spec.json` を除いたものになる。保存先に同名の `.drawio` / `.html` が既にあるときは、上書きせず別の名前をユーザーと決める。

この SKILL.md の 2 つ上のディレクトリがプラグインのルートである。`<plugin-root>` をその絶対パスに置き換える。

```bash
basic-design-run design-gen.mjs '${CLAUDE_PLUGIN_DATA}/tmp/<名前>.spec.json' --out-dir <保存先> --format <drawio|html|both>
```

`basic-design-run` が見つからないときは、Unix では `sh "<plugin-root>/bin/basic-design-run" <スクリプト> [引数...]`、Windows では `node "<plugin-root>/scripts/<スクリプト>" [引数...]` で呼ぶ。

- 出力 JSON が `ok: true` なら、生成されたファイル一覧を確認する。spec JSON は消さずに残す
- `ok: false` なら `errors` を読み、spec JSON を修正して再実行する。2 回修正しても解消しない場合は、エラー全文をユーザーに報告して STOP

### 5. 完了報告

生成したファイルのパス一覧と開き方を報告し、以後は `.drawio` / `.html` を直接編集できると伝える:

- `.drawio`: app.diagrams.net で「File > Open from > Device」、または GitHub 連携(「Open from GitHub」)で開ける
- `.html`: ブラウザでそのまま開ける(ダブルクリック / `file://`)

git コミットはユーザーの指示があったときのみ行う。

ローカル保存の完了後、`../../references/drive-upload.md` の手順で Google Drive へのアップロードを確認する(設定が無ければ何も起きない)。
