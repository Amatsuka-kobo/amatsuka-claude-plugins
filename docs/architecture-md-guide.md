# ARCHITECTURE.mdの始め方と移行

ARCHITECTURE.mdには、作っているもののアーキテクチャだけを書きます。禁止事項や手順のような作業の決まりは、CLAUDE.mdかAGENTS.mdに書きます。

ARCHITECTURE.mdを管理していたプラグインのmetatronは廃止しました。この文書では、新しいプロジェクトの始め方と、metatronからの移行の仕方を説明します。

どちらの場合も、次の2行をCLAUDE.mdかAGENTS.mdに書いてください。

```
ARCHITECTURE.mdには作っているものの構造だけを書き、禁止・手順・テストの置き方などの作業の決まりはCLAUDE.mdかAGENTS.mdに書く。
CLAUDE.mdとAGENTS.mdからARCHITECTURE.mdを@で取り込まない。
```

Claude Codeは、CLAUDE.mdを毎回のセッションで読み込みます。ARCHITECTURE.mdは、必要になったときに自分で開きます。

この2行が無いと、「今後はこうして」と頼んだ決まりが、毎回は読み込まれない文書に書かれることがあります。2行の無い見本で「今後、列を足すときは既定値を付けて」と頼んだ試験では、10回のうち4回がCONTRIBUTING.mdにだけ書かれました。2行を書いた見本では、6回ともCLAUDE.mdに書かれました。

## 何をどちらに書くか

作業する人がいなくても成り立つ事実はARCHITECTURE.mdに、作業する人への指示はCLAUDE.mdかAGENTS.mdに書きます。1つの決まりに両方が含まれるときは、次のように分けます。

| 元の記述 | ARCHITECTURE.md | CLAUDE.mdかAGENTS.md |
| --- | --- | --- |
| 配布物を手で編集せず、`src/` から再生成する | `scripts/` と `dist/` は `src/` からビルドで生成される | 配布物を手で編集せず、`src/` を直してビルドする |
| ネイティブコードを配布物に入れない | ネイティブコードは初回に取得し、プラグインのデータ領域に置く。配布物を大きくしないためである | なし |
| テストを `__test__/` に置く | なし | テストは対象と同じディレクトリの `__test__/` に置く |

どちらとも読めるものは、作業する人に守らせたいなら指示として書きます。

## 新しいプロジェクトを始める

1. `/init` でCLAUDE.mdを作ります。
2. 冒頭の2行を、CLAUDE.mdに書きます。AGENTS.mdに書くときは、CLAUDE.mdに `@AGENTS.md` の行も書きます。自分のすべてのプロジェクトに当てたいときは、`~/.claude/CLAUDE.md` に書きます。
3. 次のように頼み、ARCHITECTURE.mdを書いてもらいます。コードがまだ無ければ、最初の設計が決まった後に頼みます。

   ```
   作っているもののアーキテクチャだけをARCHITECTURE.mdに書いて。作業の決まりはCLAUDE.mdかAGENTS.mdに書いて。
   ```

4. codielを使うなら、`/codiel:init` を実行します。

## metatronを使っていたプロジェクトを移行する

上から順に進めてください。ARCHITECTURE.mdに残っている `metatron:domains` は手順3で使うので、先に消さないでください。

サブフォルダに `metatron.config.json` を置き、そのフォルダだけをmetatronで管理していたときは、そのフォルダでClaude Codeを起動して進めます。以下の「ルート」は、そのフォルダに読み替えてください。

### 1. プラグインを更新する

codielの進行中のrunがあれば、終えてから更新します。Claude Codeでは、次のコマンドでマーケットプレイスを更新します。

```
claude plugin marketplace update amatsuka-claude-plugins
```

codielを使っているときは、続けてcodielも更新します。

```
claude plugin update codiel@amatsuka-claude-plugins
```

更新の後にそのプロジェクトでClaude Codeを起動すると、有効なプラグインの設定からmetatronが外れます。`.claude/settings.json` が変わったら、コミットしてください。

### 2. ARCHITECTURE.mdをルートに置く

ルートに `ARCHITECTURE.md` が無く、以前の配置の `docs/ARCHITECTURE.md` などに文書があるときだけ行います。その文書をルートへ移し、文書の中の相対リンクを直します。

```
git mv docs/ARCHITECTURE.md ARCHITECTURE.md
```

### 3. codielのドメインマップを移す

codielを使っているときだけ行います。`/codiel:init` を実行し、ドメインマップを `.codiel/config.json` へ移します。サブフォルダを管理していたときは、globをgitのルートからの相対パスに直すよう伝えてください。移した後に、ARCHITECTURE.mdの `metatron:domains` のブロックを消します。

### 4. lintの検査を置き換える

lintに `metatron check` を入れているときだけ行います。使っているlintの標準ルールに置き換え、`metatron:checks` のブロックを消します。

Biomeでは `noRestrictedImports` を使います。次の例は、`src/domain/` から `src/api/` と `src/db/` のimportを禁じます。`metatron check` が調べていた `require()` は、この例では検出されません。`src/domain/` の中に `api` や `db` という名前のフォルダがあると、そこを指すimportも検出されます。設定はBiome 2.5.3で確かめました。

```json
{
  "overrides": [
    {
      "includes": ["src/domain/**"],
      "linter": {
        "rules": {
          "style": {
            "noRestrictedImports": {
              "level": "error",
              "options": {
                "patterns": [
                  {
                    "group": ["../**/api", "../**/api/**", "../**/db", "../**/db/**"],
                    "message": "src/domain/ から src/api/ と src/db/ を import しない"
                  }
                ]
              }
            }
          }
        }
      }
    }
  ]
}
```

### 5. 分け方の2行を書く

冒頭の2行を、CLAUDE.mdかAGENTS.mdに書きます。

CLAUDE.mdとAGENTS.mdを別々に置くときは、CLAUDE.mdに `@AGENTS.md` の行も書いてください。CLAUDE.mdがあると、AGENTS.mdは取り込まない限り読み込まれません。

### 6. ARCHITECTURE.mdを分け直す

metatronは、ARCHITECTURE.mdの本文を毎回のセッションに読み込ませていました。今は読み込まれないので、残っている作業の決まりを次のように頼んで移します。

```
ARCHITECTURE.mdを、作っているもののアーキテクチャだけを書いた文書にして。作業の決まりはCLAUDE.mdかAGENTS.mdへ移して。
```

終わったら、元の決まりがどちらかの文書に残っているかを差分で確かめます。`metatron.config.json` の `paths.architecture` にフォルダの文書を挙げていたら、それらも同じように直します。

### 7. 残った設定と案内を消す

プロジェクト全体を `metatron` で検索し、次のものを片付けます。

- `metatron.config.json`
- ARCHITECTURE.mdに残った `metatron:domains` と `metatron:checks` のブロック
- CLAUDE.mdなどにある `/metatron:update` などの案内
- `.claude/settings.json` の `metatron-run` の許可
- ルートの `ARCHITECTURE.md` と別に残った、以前の配置の `docs/ARCHITECTURE.md`
- 以前の配置の `.claude/rules/metatron/`

以前の配置の文書と `.claude/rules/metatron/` は、構造の記述をルートの `ARCHITECTURE.md` に、決まりをCLAUDE.mdかAGENTS.mdに移してから消します。`paths.architecture` に挙げていたフォルダの文書は、消さずに残します。CLAUDE.mdかAGENTS.mdに `@ARCHITECTURE.md` の行があれば、それも消します。

### 8. 導入の記録を消す

metatronの導入の記録は、無効の状態で残ります。次のコマンドで消せます。

```
claude plugin uninstall metatron@amatsuka-claude-plugins
```

プロジェクトに入れていたときは、そのプロジェクトで `--scope project` を付けて実行します。自分だけの設定としてプロジェクトに入れていたときは `--scope local` を付けます。

Codex CLIでは `codex plugin remove metatron@amatsuka-claude-plugins`、Grok Buildでは `grok plugin uninstall metatron` で外します。
