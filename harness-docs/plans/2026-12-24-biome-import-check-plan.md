# importの検査のBiomeへの置き換え 実装計画

> **エージェントへ:** この計画は superpowers:executing-plans で実装する。進み具合は `- [ ]` で記録する。

**目的:** 他プラグインの `src/` のimportを、`metatron check` の代わりにBiomeのlintで検出する(#833)。

**技術:** Biome 2.5(`noRestrictedImports`)、GitHub Actions

**設計書:** `harness-docs/design/2026-12-24-metatron-retirement-design.md` の「importの検査」と「進め方」の2行目

## 制約

- 検査の置き換え、`metatron check` の除去、`metatron:checks` の定義の削除は、1つのコミットにする。
- 次の5つは検出できなくなるが、塞がない。今のソースに違反は無く、間違えても直せる。
  - `require()`
  - `./../../` で始まるパスなどの変わった書き方
  - 型の位置に書く `import("...").Foo`
  - `.ts` と `.js` のほかの拡張子のファイル(`.mjs`・`.cjs`・`.tsx` など)
  - `src/` の下の `scripts`・`docs`・`dist`・`.vscode` という名前のフォルダの中のファイル
- `plugins/metatron/` は変えない。CLIの `check` は #836 で削除し、それを説明するルートの `README.md` の行もそのときに消す。
- プラグインのバージョンは上げない。変わるのはテストのimportだけで、利用者に届くファイルは変わらない。

## タスク1: 検査の置き換え

**変えるファイル**

- `biome.json`
- `package.json` の `lint`
- `.github/workflows/plugin-ci.yml` の「metatron check」のステップとそのコメント
- `ARCHITECTURE.md` の「依存と import」
- `plugins/chat-history/src/__test__/` の `commit-chat-recording-cli.test.ts`・`extract-conversation.test.ts`・`find-chat-records.test.ts`
- `plugins/gh-utility/src/__test__/check-issue-env.test.ts`

- [x] **1. `biome.json` の最上位に次を加える。**

```json
"overrides": [
  {
    "includes": ["plugins/*/src/**"],
    "linter": {
      "rules": {
        "style": {
          "noRestrictedImports": {
            "level": "error",
            "options": {
              "patterns": [
                {
                  "group": ["../**/src/**", "../**/src"],
                  "message": "他プラグインの src/ を import しない。同じ規則は各プラグインで独立に実装する。自分の src/ のファイルは、src/ を含まない相対パスで指す"
                }
              ]
            }
          }
        }
      }
    }
  }
]
```

- [x] **2. 失敗を確かめる。** `bun x biome lint --only=style/noRestrictedImports .` が、上の4つのテストの4件だけを報告して失敗する。
- [x] **3. 4件のimportを `../../src/testing/run-ts.js` から `../testing/run-ts.js` に直す。** パスが変わるとimportの並び順も変わるので、`bun x biome check --write` に4つのファイルを渡して並べ直す。`bun x biome check .` がパスする。
- [x] **4. 違反の検出を確かめる。** `plugins/gh-utility/src/lib/__test__/probe.test.ts` に、codielの `src/hooks/lib.js` を指す通常のimport・型だけのimport・再export・動的importを1件ずつ書く。`bun run lint` と、CIと同じ `bun x biome check plugins/gh-utility` が、どちらも `lint/style/noRestrictedImports` を4件報告して失敗する。並び順など、ほかの項目の報告は数えない。確かめたらファイルを消す。
- [x] **5. `metatron check` を外す。** `lint` を `biome check .` にし、`plugin-ci.yml` のステップとコメントを消す。
- [x] **6. 利用者の承認を得た差分のとおりに、`ARCHITECTURE.md` から `json metatron:checks` のコードブロックを消す。** その上の3つの箇条書きは残す。
- [x] **7. 検査を通してコミットする。** `bun run lint`・`bun run typecheck`・`bun run test` がパスし、`bun run build` の後に差分が出ない。`grep -rnE "metatron check|metatron:checks" package.json .github ARCHITECTURE.md` が0件になる。

## 完了の確認

- PRのCIで、`plugin-ci.yml` を使う全プラグインの検査がパスする。
- 違反を入れたときの `noRestrictedImports` の4件の報告と、消した後のパスを、PRの本文に書く。
