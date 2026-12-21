# guidepost

コミット範囲や PR の diff を、依存順に並べた AI 同行のコードリーディングツアーに変換し、読中の疑問をその場でセッションへ届けるプラグインです。

```text
/guidepost <範囲> ──→ ツアー生成 ──→ ブラウザで巡回
                        (tour.json)      │
        回答を追記 ◀── 質問を注入 ◀── 質問ボックス
      (answers/)     (Stop hook)    (queue/questions/)
```

`/guidepost` は対象の diff を、型・データモデル、コアロジック、呼び出し側、テストのような理解しやすい依存順で案内します。ブラウザで各ストップの diff と解説を読み、疑問を書き込むと、Claude Code セッションからの回答をツアー上で受け取れます。

## 動作要件

フックとスクリプトは、Node.js(22 以上)・Bun・Deno(2.9 以上)のどれでも動作します。どれを使うかは環境変数 `AMATSUKA_JS_RUNTIME` で選び、未設定なら Node.js を使います。

- 選んだ実行環境は、Claude Code を起動するプロセスの PATH に入れてください。mise で入れたときは、mise を有効にしたシェルから Claude Code を起動します。
- Windows では、実行環境を `.exe` で入れてください(公式のインストーラーか、mise の既定の形)。npm で入れた `.cmd` の形は使えません。
- Windows では、Git Bash が無いときに PowerShell で起動する作りです。Git Bash の無い Windows の Claude Code 本体では、まだ確かめていません。サンドボックスの中の PowerShell ツールからは、スキルのスクリプトを起動できません。

Claude Code 本体は実行環境を同梱しないため、未導入の場合は別途インストールしてください。

## 使い方

### 導入

1. Marketplace を追加します。

   ```text
   /plugin marketplace add https://github.com/Amatsuka-kobo/amatsuka-claude-plugins
   ```

2. guidepost をインストールします。

   ```text
   /plugin install guidepost@amatsuka-claude-plugins
   ```

3. Claude Code のセッションを再起動します。質問をセッションへ届ける hook を有効にするために必要です。

### ツアーを作成して巡回する

1. 対象プロジェクトで `/guidepost` を実行します。
   - 引数なしでは直近のコミット (`HEAD~1..HEAD`) を対象にします。
   - コミット範囲は `/guidepost HEAD~3..HEAD` のように指定できます。
   - PR は `/guidepost #42` のように指定できます。
2. Claude が表示するローカル URL をブラウザで開きます。
3. 左ペインのストップを選び、右ペインの diff と「何をしているか」「なぜこの設計か」「壊すと何が起きるか」を読みます。
4. 疑問があれば質問ボックスから送信します。回答が届くと該当ストップに表示されます。

ビューアの既定ポートは `4870` です。使用中の場合は `4871` から最大 10 回、自動で空いているポートを探します。

## ビューア操作

- **次へ / 前へ**: ボタン、`j` / `k`、または矢印キーでストップを移動します。
- **既読**: 表示したストップは既読になります。既読状態はブラウザの localStorage に保存され、再読み込み後も維持されます。
- **質問**: 質問ボックスに入力して送信します。`Ctrl+Enter` または `Cmd+Enter` でも送信できます。
- **回答の反映**: 2 秒ごとに回答を確認し、到着した回答を現在の表示状態を保ったまま追加します。

## `.guidepost/` の構造

ツアーと質問・回答は、対象プロジェクトの `.guidepost/` に保存されます。

```text
.guidepost/
├── tours/<tour-id>/
│   ├── tour.json                 # ツアー本体
│   └── answers/<stop-id>-<ts>.md # 質問への回答
└── queue/
    └── questions/
        ├── <ts>.md               # 未処理の質問
        └── processed/            # 注入済みの質問
```

通常はプロジェクトの `.gitignore` に次を追加することを推奨します。

```gitignore
.guidepost/
```

## 質問から回答まで

質問はまず `queue/questions/` にファイルとして保存されます。`PreToolUse` hook はターン中に質問を見つけるとセッションの追加コンテキストへ注入し、`Stop` hook は未処理の質問があればセッションを差し戻して届けます。

質問ファイルは注入時に `processed/` へアトミックに移動するため、同じ質問が複数回注入されない at-most-once の動作です。セッションが閉じている間の質問はキューに残り、次のセッションで遅延配送されます。

## 対応するハーネス

Claude Code のほか、Codex CLI と Grok Build に対応しています。Antigravity には対応していません。

| ハーネス | ツールの実行前に質問を届ける | ターンの終わりに質問を届ける |
| --- | --- | --- |
| Claude Code | 届く | 届く |
| Codex CLI 0.174.0 | 届く | 届く |
| Grok Build 1.0.106 | 届く | 届く |
| Antigravity 1.5.25 | 届かない | 届く |

- Codex CLI は、プラグインの hook を、対話の画面で信頼するまで実行しません。導入した後に `codex` を起動し、「Hooks need review」の画面で信頼してください。プラグインを入れ直すと、未信頼に戻ることがあります。信頼するまでは、エラーを出さずに、質問が届かない状態で動きます。
- Antigravity は、ツールの実行前のイベントから、ツールを通したままモデルへ文面を渡す手段を持ちません。長い作業の途中で質問が届かないので、対象外にしています。

## 制限事項

- ツアーのストップは最大 20 件です。超過分は最後の概要ストップにまとめます。
- diff が 10,000 行を超える場合は生成を中断し、範囲を分けるよう案内します。
- rebase 後でも `diffText` をツアー自身に保存しているため表示は壊れません。ただし、現在のブランチとの SHA 一致警告は初版では未実装です。
- ツアーの共有機能、理解度の記録、履歴の蓄積は初版の対象外です。

## ビューアの手動テスト

以下は、サンプルの `tour.json` を `.guidepost/tours/<tour-id>/tour.json` に置いたプロジェクトディレクトリを `<project-dir>` として確認する手順です。

1. サーバーを起動します。

   ```bash
   guidepost-run serve.mjs --dir "<project-dir>"
   ```

   `bin/` を PATH に載せていない環境では、`guidepost-run` の代わりに `bin/guidepost-run` のパスを使います。表示された URL を開き、ツアーが一覧に現れ、選択時にストップ 1 が表示されることを確認します。

2. **次へ** と **前へ**（または `j` / `k`）でストップを移動します。ページを再読み込みして、既読チェックが維持されることを確認します。

3. TypeScript、JSON、Markdown の diff を含むストップを開き、追加行・削除行・hunk・文脈行が色分け表示されることを確認します。

4. 質問ボックスから質問を送信し、次のコマンドで質問ファイルが生成されたことを確認します。

   ```bash
   find "<project-dir>/.guidepost/queue/questions" -maxdepth 1 -name '*.md'
   ```

5. 表示中のストップに対応する回答ファイルを手で置きます。

   ```bash
   printf '回答のテスト' > "<project-dir>/.guidepost/tours/<tour-id>/answers/stop-01-20260727T120000000.md"
   ```

   2 秒以内に該当ストップへ回答が表示されることを確認します。

6. ブラウザの開発者ツールの Network タブを開き、ページ操作・質問送信・polling の間に外部ドメインへのリクエストが 1 件もないことを確認します。

## 開発

ソースは `src/` にあります。ソースを変更したらリポジトリルートで次を実行し、git 管理する `scripts/` のバンドル成果物を更新してください。

```bash
pnpm build
```

テスト、型検査、lint はそれぞれ `pnpm test`、`pnpm typecheck`、`pnpm lint` で実行できます。
