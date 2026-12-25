# ARCHITECTURE.mdの始め方と移行

ARCHITECTURE.mdには作っているものの構造を書き、CLAUDE.mdかAGENTS.mdには作業の決まりを書きます。この文書では、新しいプロジェクトでの始め方と、廃止したプラグインmetatronからの移行の手順を説明します。

## 書き分けの指示

新しく始めるときも移行するときも、次の指示をCLAUDE.mdかAGENTS.mdに書きます。

```
ARCHITECTURE.mdには作っているものの構造だけを書き、禁止・手順・テストの置き方などの作業の決まりはCLAUDE.mdかAGENTS.mdに書く。
CLAUDE.mdとAGENTS.mdからARCHITECTURE.mdを@で取り込まない。
```

Claude Codeは、CLAUDE.mdを毎回のセッションで読み込み、ARCHITECTURE.mdは必要なときだけ開きます。この指示が無いと、「今後はこうして」と頼んだ決まりが、毎回は読み込まれない文書に書かれることがあります。

AGENTS.mdに書くときは、CLAUDE.mdに `@AGENTS.md` の行も書いてください。CLAUDE.mdがあるプロジェクトでは、この行が無いとAGENTS.mdは読み込まれません。

自分のすべてのプロジェクトで使うときは、`~/.claude/CLAUDE.md` に書きます。

## 何をどちらに書くか

作業する人がいなくても成り立つ事実はARCHITECTURE.mdに、作業する人への指示はCLAUDE.mdかAGENTS.mdに書きます。1つの決まりに事実と指示の両方が含まれるときは、次のように分けます。

| 元の決まり | ARCHITECTURE.md | CLAUDE.mdかAGENTS.md |
| --- | --- | --- |
| 配布物を手で編集せず、`src/` から再生成する | `scripts/` と `dist/` は `src/` からビルドで生成される | 配布物を手で編集せず、`src/` を直してビルドする |
| ネイティブコードを配布物に入れない | ネイティブコードは初回に取得し、プラグインのデータ領域に置く | なし |
| テストを `__test__/` に置く | なし | テストは対象と同じディレクトリの `__test__/` に置く |

どちらとも読める決まりは、作業する人に守らせたいなら指示として書きます。

## 新しいプロジェクトを始める

1. `/init` でCLAUDE.mdを作ります。
2. [書き分けの指示](#書き分けの指示)を書きます。
3. 次のように頼み、ARCHITECTURE.mdを書いてもらいます。コードがまだ無ければ、最初の設計が決まってから頼みます。

   ```
   作っているもののアーキテクチャだけをARCHITECTURE.mdに書いて。作業の決まりはCLAUDE.mdかAGENTS.mdに書いて。
   ```

4. codielを使うなら、`/codiel:init` を実行します。

## metatronから移行する

次の手順を上から順に進めます。ARCHITECTURE.mdにある `metatron:domains` のブロックはcodielの設定を移すときに使うので、先に消さないでください。

### 1. プラグインを更新する

codielを使っているときは、進行中のrunを終えてから始めます。

```
claude plugin marketplace update amatsuka-claude-plugins
```

codielを使っているときは、続けてcodielも更新します。

```
claude plugin update codiel@amatsuka-claude-plugins
```

更新した後にそのプロジェクトでClaude Codeを起動すると、有効なプラグインの設定からmetatronが外れます。`.claude/settings.json` が変わったら、コミットしてください。

### 2. ARCHITECTURE.mdをルートに置く

ルートに `ARCHITECTURE.md` が無く、`docs/ARCHITECTURE.md` などに文書があるときだけ行います。文書をルートへ移し、文書の中の相対リンクを直します。

```
git mv docs/ARCHITECTURE.md ARCHITECTURE.md
```

### 3. codielのドメインマップを移す

codielを使っているときだけ行います。ドメインマップは、codielが作業を分けるときの担当範囲の一覧です。

`/codiel:init` を実行すると、`.codiel/config.json` に書くドメインマップの案が示されます。案が `metatron:domains` のブロックの中身と合っていれば承認し、書き込まれた後にブロックを消します。

### 4. lintの検査を置き換える

lintで `metatron check` を実行しているときだけ行います。importの制限を、使っているlintの標準ルールで書き直し、ARCHITECTURE.mdの `metatron:checks` のブロックを消します。

Biomeでは [noRestrictedImports](https://biomejs.dev/linter/rules/no-restricted-imports/) を使います。`metatron check` と違い、`require()` での読み込みは検出されません。

### 5. 書き分けの指示を書く

[書き分けの指示](#書き分けの指示)を書きます。CLAUDE.mdかAGENTS.mdに `@ARCHITECTURE.md` の行があれば消します。

### 6. 作業の決まりをARCHITECTURE.mdから移す

metatronは、ARCHITECTURE.mdを毎回のセッションに読み込ませていました。廃止後は読み込まれないので、残っている作業の決まりを次のように頼んで移します。

```
ARCHITECTURE.mdを、作っているもののアーキテクチャだけを書いた文書にして。作業の決まりはCLAUDE.mdかAGENTS.mdへ移して。
```

終わったら、元の決まりがどちらかの文書に残っているかを差分で確かめます。

サブフォルダにもARCHITECTURE.mdがあるときや、`metatron.config.json` の `paths.architecture` にほかの文書を挙げていたときは、それらも同じように直します。

### 7. metatronの設定と案内を消す

プロジェクト全体を `metatron` で検索し、残っているものを消します。

- `metatron.config.json`
- `metatron:domains` と `metatron:checks` のブロック
- CLAUDE.mdなどにある `/metatron:update` などの案内
- `.claude/settings.json` の `metatron-run` の許可

`.claude/rules/metatron/` と、ルートの文書とは別に残った `docs/ARCHITECTURE.md` は、中身を移してから消します。構造の記述はルートの `ARCHITECTURE.md` へ、作業の決まりはCLAUDE.mdかAGENTS.mdへ移してください。`paths.architecture` に挙げていた文書は残します。

### 8. metatronをアンインストールする

無効の状態で残っているmetatronを、次のコマンドで消します。

```
claude plugin uninstall metatron@amatsuka-claude-plugins
```

プロジェクトに導入していたときは、そのプロジェクトで `--scope project` を付けて実行します。自分だけの設定としてプロジェクトに導入していたときは、`--scope local` を付けます。

Codex CLIでは `codex plugin remove metatron@amatsuka-claude-plugins`、Grok Buildでは `grok plugin uninstall metatron` を実行します。
