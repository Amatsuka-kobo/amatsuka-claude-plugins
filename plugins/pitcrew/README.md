# pitcrew

オーケストレーション実行中の「待ち時間」を人間の並走レビュー時間に変えるプラグイン。

サブエージェントが完了するたびの diff、設計書等の成果物ファイル(`docs/**/*.md`、
`docs/chat/` は除外)、テスト・ビルド結果を `.pitcrew/review/` に逐次書き出します。人間はエディタでそれを
開いてその場でレビューできます(ブラウザビューアと TUI ビューアを利用できます)。

テスト・ビルドの成功したコマンドは `PostToolUse`、失敗したコマンドは
`PostToolUseFailure` で捕捉します。

設計書: `harness-docs/superpowers/specs/2026-07-16-pitcrew-design.md`

## 動作要件

フック(capture-subagent-stop・capture-post-tool-use・inject-pre-tool-use・inject-stop)は、Node.js(22 以上)・Bun・Deno(2.9 以上)のどれでも動作します。どれを使うかは環境変数 `AMATSUKA_JS_RUNTIME` に `node`・`bun`・`deno` のどれかを書いて選び、未設定なら Node.js を使います。`/pitcrew:serve` のスクリプト(serve.mjs)も3つの実行環境で動き、コマンド本文は `pitcrew-run` で呼ぶので `AMATSUKA_JS_RUNTIME` で選べます。

- 選んだ実行環境は、Claude Code を起動するプロセスの PATH に入れてください。mise で入れたときは、mise を有効にしたシェルから Claude Code を起動します。
- `AMATSUKA_JS_RUNTIME` にそれ以外の値を書くと、フックは起動に失敗します。コメントの注入と成果物の捕捉が止まるだけで、ツールの呼び出しは止まりません。値を直すか、変数を消してください。
- Windows では、実行環境を `.exe` で入れてください(公式のインストーラーか、mise の既定の形)。npm で入れた `.cmd` の形は使えません。Git Bash が無いときは PowerShell で起動する作りですが、Git Bash の無い Windows の Claude Code 本体では、まだ確かめていません。
- Codex CLI と Grok Build では `pitcrew-run` が PATH に無く、コマンド本文は `bin/pitcrew-run` を `sh` で呼ぶ形に落ちます。Unix では実行環境を切り替えられますが、Windows は Node.js 固定です。
- サンドボックスの中の PowerShell ツールからは、`pitcrew-run` を起動できません。
- `/pitcrew:serve` の停止・再起動・既存サーバーの確認は、Bash の `kill`・`kill -0`・`until` で書いてあります。Git Bash の無い Windows の PowerShell ツールでは動きません。
- `/pitcrew:watch` が案内する起動コマンドは、利用者のターミナルには `pitcrew-run` が無いので、`node` を直接呼ぶ形です。`AMATSUKA_JS_RUNTIME` は読みません。Bun と Deno では、`bun <path>/scripts/watch.mjs` と `deno run -A <path>/scripts/watch.mjs` で、画面の表示・`fs.watch` による更新・`q` での終了を Linux の端末で確かめました。
- git は PATH の絶対パスの要素だけから探します。`AMATSUKA_JS_RUNTIME=bun` で PATH が空でも、Bun の既定の PATH で git を起動しません。

Claude Code 本体は実行環境を同梱しないため、未導入の場合は別途インストールしてください。

## 使い方(Stage 1: エディタ直接方式)

1. プラグインを有効にしてオーケストレーションを実行する
2. サブエージェントの完了やテスト実行のたびに `.pitcrew/review/NNN-*.md` が増える
3. エディタで開いてレビューする
   - frontmatter に種別(diff / artifact / test)・発生元エージェント・対象パス・base/head が入っている
   - レビューし終えた項目は `.pitcrew/reviewed/` に手で移動する(任意)
4. コメントは各項目末尾のテンプレートに従い `.pitcrew/comments/c-<連番>.md` に保存する
   (Stage 1 ではまだセッションに注入されない。Stage 2 で注入層が入る)

## コメントの注入(Stage 2)

`.pitcrew/comments/c-<連番>.md` に置いたコメントは、次のタイミングでセッションに注入される:

| urgency | タイミング | 届き先 |
| --- | --- | --- |
| `urgent` | 対象パスに一致する Write/Edit の直前(PreToolUse) | そのファイルを触るエージェント(早い者勝ちで 1 エージェント) |
| `normal` | メインのターン境界(Stop) | メインセッション(まとめて差し戻し) |

- パスに一致しないまま残った `urgent` も、ターン境界で `normal` と一緒に回収される
- 注入済みコメントは `.pitcrew/comments/processed/` へ移動する(再注入されない)。
  取り消したいコメントは注入前に `comments/` から削除すればよい
- 注入は at-most-once: 注入直前にセッションが落ちた場合など、まれに未注入のまま
  `processed/` に移ることがある。届いていない様子なら `processed/` から `comments/` に
  戻せば再注入される

## 並行動作について(Stage 2)

- 複数サブエージェントの同時終了に備え、`run.json` の更新は `.pitcrew/run.lock` で
  直列化される(取得できない場合はロックなしで続行し、まれに重複 diff が出ることを許容)
- `run.lock` が残留してもロック待ちで止まることはない(10 秒より古いロックは自動回収される)

## ブラウザビューア(Stage 4: /pitcrew:serve)

`/pitcrew:serve` でローカル HTTP サーバーが起動し、トークン付き URL が表示される。
ブラウザで開くと 2 ペインのレビュー画面(左: キュー、右: 詳細+コメント欄)が使える。

- レビューキューは `.pitcrew/` の変更を SSE で自動反映(リロード不要)。一覧は新しい順(ID 降順)で表示
- 「レビュー待ち」の各項目はチェックボックスで選択でき、「全選択」トグルと「選択を既読 (N)」ボタンで確認後に一括既読
- diff は行単位で色分け表示。「承認して既読」で `reviewed/` へ移動
- コメントは 📮 通常 / 🚨 緊急 を選んで送信すると `.pitcrew/comments/` に保存され、
  Stage 2 の注入層がセッションへ届ける(選択中項目の paths / reviewId / base が自動で付く)。
  `Ctrl+Enter` / `Cmd+Enter` でも送信できる
- ⚙ 設定パネルからすべての設定をブラウザで変更できる。`port` / `theme` の変更はビューアの再起動で反映される
- テーマはライト / ダーク / デバイス追従。優先順位は
  「画面での手動切替(localStorage)> config の `theme` > デバイス設定」
- サーバーは `127.0.0.1` のみで待ち受け、URL のトークンが無いと 401 を返す。
  起動情報は `.pitcrew/serve.json`(停止時に削除)
- 停止は `/pitcrew:serve stop`。再起動は `/pitcrew:serve restart`

## TUI ビューア(pitcrew watch)

ブラウザの代わりにターミナル上でレビューするビューアです。
**ユーザー自身のターミナルで直接実行します**(Claude には起動させない):

```bash
node "<プラグインの絶対パス>/scripts/watch.mjs" --dir "<プロジェクトルート>"
```

別の実行環境で動かすときは、`node` を `bun` か `deno run -A` に替えます。

`/pitcrew:watch` で、自分の環境に合わせた起動コマンドを Claude に案内させられます。

| キー | 動作 |
|---|---|
| `j` / `k` | 選択の移動(下 / 上) |
| `c` | 選択項目へのコメント作成(`$EDITOR` / `$VISUAL` で編集) |
| `a` | 承認して既読(`reviewed/` へ移動) |
| `q` | 終了 |

- 一覧は `.pitcrew/review/`(未レビュー)のみを新しい順に表示します
- `.pitcrew/` の変更は自動で反映されます(ライブリロード)
- コメントの緊急度を上げたい場合は、エディタで開いたテンプレートの
  `urgency: normal` を `urgency: urgent` に書き換えてください

## 設定(Stage 3: /pitcrew:config)

`/pitcrew:config` の対話で `.claude/pitcrew.local.md` に保存する(手で編集してもよい。
次の hook 起動から反映される)。設定ファイルが無い・壊れている場合は既定値で動く。

| キー | 既定値 | 意味 |
| --- | --- | --- |
| `viewer` | `files` | ビューア。`browser` / `tui` はいずれも実装済み(`viewer` の値は捕捉・注入の既定挙動の選択であり、どのビューアも常に起動できる) |
| `capture_targets` | `[diff, artifact, test]` | 捕捉対象。外した種別は捕捉しない |
| `artifact_globs` | `["docs/**/*.md"]` | 成果物 glob(設定時は既定を置き換え。空配列は既定のまま。`docs/chat/` は常に除外。成果物の捕捉自体を止めたい場合は `capture_targets` から `artifact` を外す) |
| `test_commands` | `[]` | テスト・ビルド判定の追加コマンド接頭辞(既定リストに追加) |
| `injection_timing` | `hybrid` | `hybrid` / `turn-boundary`(全コメントをターン境界で注入)/ `immediate`(全コメントを即時照合。取り残しはターン境界で回収) |
| `theme` | `device` | ブラウザビューアの初期テーマ(後続ステージで使用) |
| `port` | `7373` | ブラウザビューアの待受ポート(後続ステージで使用) |

frontmatter はフラットな key-value とインライン配列のみ(ネスト不可)。
glob など `*` を含む値と `port` は `"` で囲む。

## `.pitcrew/` の構造

```
.pitcrew/
├── run.json     # 実行状態(diff の base・レビュー ID 採番)
├── serve.json   # ブラウザビューア起動情報(serve 起動中のみ)
├── review/      # レビューキュー(捕捉層が書く)
├── reviewed/    # レビュー済み(人間が移動)
├── comments/    # コメント(人間が書く)
└── log/         # 捕捉スクリプトのエラーログ
```

- `.pitcrew/` は `.gitignore` への追加を推奨
- リセットしたいときは `.pitcrew/` を丸ごと削除(全状態がこの配下に閉じている)

## 対応するハーネス

Claude Code のほか、Codex CLI と Grok Build に対応しています。Antigravity には対応していません。

| 働き | Claude Code | Codex CLI 0.174.0 | Grok Build 1.0.106 |
| --- | --- | --- | --- |
| 書いた成果物を `.pitcrew/review/` に書き出す | 働く | 働く | 働く |
| テストとビルドの結果を書き出す | 働く | 働く。成否は出力から推定する | 働く。成否は終了コードで決める |
| サブエージェントの終了時に diff を書き出す | 働く | 働く | 働く |
| 人のコメントをセッションへ注入する | 働く | 働く | 働く |

- Codex CLI は、ファイルの作成と編集を `apply_patch` という1つのツールで行います。成果物の書き出しとコメントの注入は、パッチの文面からパスを取り出して判定します。編集の前後の文面は、項目に載りません。
- Codex CLI は、失敗したコマンドにも成功と同じイベントを発火し、終了コードを渡しません。テストとビルドの成否は、出力の語から推定します。
- Codex CLI は、プラグインの hook を、対話の画面で信頼するまで実行しません。導入した後に `codex` を起動し、「Hooks need review」の画面で信頼してください。プラグインを入れ直すと、未信頼に戻ることがあります。
- Grok Build は、失敗したコマンドの終了コードを渡します。0 以外を失敗として扱います。
- Antigravity は、サブエージェントの終了のイベントも、ツールを通したまま文面を足す手段も持ちません。対象外にしています。
- `/pitcrew:serve` と `/pitcrew:watch` のコマンドは、Codex CLI と Grok Build では確かめていません。

## 開発

- ソース: `src/`(TypeScript)。`pnpm build` で `scripts/*.mjs` にバンドル(git 管理)
- テスト: リポジトリルートで `pnpm test`(vitest)
- 依存: Node.js 互換の標準ライブラリと git CLI のみ。`pnpm build` は Bun の `Bun.build` で `scripts/*.mjs` を作る
