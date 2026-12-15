# 書式・規則を変更するときのチェックリスト

metatron が定める書式と規則を変更したときに、同じコミットで追随させる先を並べる。
この文書は metatron の開発時に読む。metatron を利用するプロジェクトの作業では読まない。

## ARCHITECTURE の書式(`references/architecture-format.md`)

- [ ] 見出し許可リストは `src/lib/architecture.ts` の `ARCHITECTURE_HEADINGS` と `src/lib/scan.ts` の `ARCHITECTURE_SECTIONS` の 2 箇所にある。同じコミットで直す
- [ ] 旧見出しと移し先の対応表は `src/lib/architecture.ts` の `LEGACY_HEADINGS` と `src/lib/scan.ts` の `LEGACY_SECTIONS` の 2 箇所にある。同じコミットで直す。`ADR 一覧` は移し先が無いので `LEGACY_SECTIONS` にだけ置く
- [ ] セクションを追加・削除したら、`docs/ARCHITECTURE.example.md` に記入例と記入ガイドを置き、`skills/capturing-architecture/SKILL.md` の起草の単位を揃える
- [ ] 契約凍結文書 `harness-docs/design/2026-08-16-file-contract-freeze.md` の §4
- [ ] codiel: `src/hooks/lib.ts` の `readDomains`、`initializing-harness` / `orchestrating-runs`、`src/check-intent-env.ts`、`references/handoff-contract.md`
- [ ] `plugins/metatron/src/lib/architecture.ts` の全文の読み直し(`rejectBrokenResult`)と、`references/cli-usage.md` の `stage-architecture` のエラーコード
- [ ] `## 技術スタック` と `## コマンド定義` の規定を変えたら、`src/lib/scan.ts` の `SOURCE_FILE_RES`(`diff-architecture` の `sources`)、`src/lib/__test__/scan.test.ts` の sources のテスト、`skills/updating-architecture/SKILL.md` の手順 2 の sources の読み方、`skills/capturing-architecture/SKILL.md` の起草の材料、`docs/ARCHITECTURE.example.md` を揃える
- [ ] 書式や執筆規律を変えたら、利用者の既存の文書を追随させる。見出しの変更は `/metatron:update` の旧構成の移行で、書き方の変更は `/metatron:audit` で追随させる。見出しを廃止したら `LEGACY_HEADINGS` と `LEGACY_SECTIONS` に旧見出しを足し、`skills/updating-architecture/SKILL.md` の旧構成の移行と README の `/metatron:update` と `/metatron:audit` の説明が変更後の規定と食い違わないかを確かめる
- [ ] 小見出しの規定(`### 小見出し`)を変えたら、`docs/ARCHITECTURE.example.md` の `## 変更時の追随` の記入例と、`skills/capturing-architecture/SKILL.md` の手順 3、`skills/updating-architecture/SKILL.md` の手順 5 と監査、`references/condensing-drafts.md` の当て直しを揃える。`###` は見出し許可リストの対象外で、`ARCHITECTURE_HEADINGS` と `ARCHITECTURE_SECTIONS` は変えない。注入の要約は `src/lib/render-architecture.ts` の `summarizeSection` が作る。`##` の直下からフェンス・表・見出し・`<!--` で始まる行を除き、最初の行(箇条書きは記号を除く)を使う
- [ ] ARCHITECTURE と CLAUDE.md の境界(`references/document-boundary.md`)を変えたら、`skills/capturing-architecture/SKILL.md` と `skills/updating-architecture/SKILL.md` の参照と起草の規律を揃える
- [ ] 行数の目安(`src/lib/architecture.ts` の `ARCHITECTURE_LINE_LIMIT`)を変えたら、`references/cli-usage.md` の `get architecture`・`stage-architecture`、README の行数の説明、CLI のテスト S16 を揃える

## 指示の置き場の判定表(`references/instruction-placement.md`)

- [ ] 判定表の行を変えたら、`skills/placing-instructions/SKILL.md` の提示の形の例と、README の「指示の置き場の判定」を揃える
- [ ] `references/document-boundary.md` の境界を変えたら、判定表の 3 行目と 6 行目が参照する区別と食い違わないかを確かめる

## 検査の定義の書式(`references/check-format.md`)

- [ ] `plugins/metatron/src/lib/checks.ts`(定義の検証・glob の照合・`no-import` の判定)と、`src/lib/__test__/checks.test.ts`、`src/cli/__test__/check.test.ts`
- [ ] `references/architecture-format.md` の `## 禁止事項` と、書き込み経路が拒否する条件(`invalid_checks`)
- [ ] `skills/updating-architecture/SKILL.md` の起草の手順(禁止事項の文が `no-import` に当たるときの定義の案)
- [ ] `docs/ARCHITECTURE.example.md` の `## 禁止事項` の記入例
- [ ] 契約凍結文書 `harness-docs/design/2026-08-16-file-contract-freeze.md` の §1・§4・§12

## metatron.config.json のスキーマとパス解決規則(`references/config-schema.md`)

この規則を変更したら、次をすべて更新して 2 者比較テストを通す。

- [ ] `plugins/metatron/src/lib/config.ts`(正本の実装)
- [ ] `plugins/codiel/src/hooks/lib.ts` の `findDocRoot` / `resolveDocPaths` / `loadPathsConfig`(`injection.excludeAgentTypes` の検査)
- [ ] 2 者比較テスト(metatron のテスト R4・C2b・C15〜C20 / codiel のケース 16f・16g)
- [ ] 外を指す symlink の判定(リンク 40 個の上限、無い要素の後の `..`)を変えたら、metatron の `src/lib/inside-root.ts` の `resolveLoose`・`pathInside`・`realFileInside`・`readRealFile` と `src/lib/config.ts` の `readConfigText`、codiel の `src/hooks/lib.ts` の `targetInsideDocRoot`・`readTextInside`
- [ ] `injection` のキーを変えたら、`src/inject-context.ts` の SubagentStart の判定とテスト I18
- [ ] 保護するパス(`ResolvedConfig.protectedPaths`)が変わるなら、`src/guard-docs.ts` とテスト D26

2 つのプラグインはこの規則を独立に実装している。写しが割れると、同じカレントディレクトリから別のファイルへ辿り着く。

## writing-discipline の追随(`references/writing-discipline.md`)

prompt-smith の `plugins/prompt-smith/skills/prompt-smith/SKILL.md` を改訂したら、このセクションに沿って `writing-discipline.md` を見直す。

最後に追随した prompt-smith のコミット: `e12d5736`(2026-11-12)。次の見直しでは、`git log e12d5736..HEAD -- plugins/prompt-smith/skills/prompt-smith/SKILL.md` で差分を確かめる。

- [ ] 削る基準・残す基準・書き方の基準・引くための記述の例外を、prompt-smith の現行規律に追随させる
- [ ] ARCHITECTURE 向けの特化(適用の強さ、図の基準、削れる内容)は変えない
- [ ] `skills/{capturing-architecture,updating-architecture}/SKILL.md` と `references/condensing-drafts.md` の writing-discipline への参照が、見出し名と揃っているかを確認する
- [ ] `plugins/metatron/references/writing-discipline.md` の既存の `##` 見出しの行を変えない
