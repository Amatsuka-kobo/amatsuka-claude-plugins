# metatronの文書の選択・言語・直接編集 実装計画書

> **実装の進め方:** SessionStartが注入する方針スキルに従い、タスクごとに進める。各ステップのcheckbox(`- [ ]`)で進捗を記録する。

**Goal:** metatronが管理する文書を `ARCHITECTURE.md`・`CLAUDE.md`・`AGENTS.md` から選べるようにし、利用者の言語と書式外の内容を受け入れ、通常の編集ツールで直接書く形に変える。

**Architecture:** 書き込みの処理(`stage-architecture`・`commit-architecture`・`guard-docs`)を削除し、CLIは読み取りと検査に絞る。見出しの役割の判定はCLIからスキルへ移す。文書の選択は設定キー `document` を `loadConfig` で解決し、残る処理は `architecturePath` と `document` だけを見る。

**Tech Stack:** TypeScript(ESM)、`Bun.build`、`bun:test`、biome

**Spec:** `harness-docs/design/2026-12-23-metatron-document-target-and-language-design.md`(以下「設計書」)

- Story: #809
- Subtask: #810(タスク1〜5)・#811(タスク6〜8)・#812(タスク9〜14)

設計判断は設計書を正本とする。タスクが設計書のセクション名を挙げるときは、そのセクションの全項目を実装し、タスクに書いた点で補う。設計書と計画書のどちらでも決まらない食い違いを見つけた担当は、実装を止めてオーケストレーターへ報告する。

## Global Constraints

- 1 Subtaskを1 PRにし、devから切ったworktreeで作業する。前のSubtaskがdevに入ってから次に着手する。
- PRの本文に `close #<Subtaskの番号>` と、実行した検証のコマンドと結果を書く。
- `plugins/*/scripts/` は手で編集せず、`src/` を変えたコミットで `bun run --filter "./plugins/<plugin>" build` を実行して生成物を含める。
- 指示層と参照層には、codiel・metatron・gh-utility以外のプラグインの名前と、設計書・計画書の番号を書かない。
- `skills/`・`references/`・`commands/` を書く前に `prompt-smith:prompt-smith` を起動する。descriptionは `prompt-smith:skill-creator` で書く。
- スキルのdescriptionは680バイト(UTF-8)までに収める。
- CLIとhookの文言、スキルと参照文書は日本語のまま残す。
- `metatron.config.json` の `version` は1のまま変えない。
- `get config` と残るサブコマンドの既存の出力キーは、設計書が消すと定めたもの以外は変えない。
- 契約文書 `harness-docs/design/2026-08-16-file-contract-freeze.md` は、変更の影響を受ける記述だけを直す。
- バージョンは、#810 で metatronを `0.9.0-dev`(利用者の指定)、codielを `1.5.3-dev` に上げる。#811 と #812 では、そのバージョンがまだmainに出ていなければ据え置き、出ていればパッチを上げる。`.claude-plugin/plugin.json`・`package.json`・`.grok-plugin/plugin.json`・`.codex-plugin/plugin.json` のうち存在するものを揃える。
- コードの場所は関数名と文面で探す。行番号は前のタスクでずれる。

各PRの前に、リポジトリのルートで次をすべて通す。

```bash
bun run build && git status --short
bun run typecheck
bun run lint
bun test --parallel --timeout=20000 plugins/metatron plugins/codiel
```

期待する結果: 4つとも終了コード0で、ビルドの後にコミット漏れの差分が無い。

### `claude` を起動する測定の共通手順

- 流す前に、起動する回数・モデル・読み込むプラグインを示し、利用者の承認を得る。測り直しも同じとする。
- このセッションの `PATH` には、元のチェックアウトの `plugins/*/bin` が入っている。`plugins/` の下の `bin` を除いた `PATH` を `env PATH=...` で渡して起動する。
- 最初の実行で `metatron-run metatron.mjs get config` を呼ばせ、出力の `cli.path` が `--plugin-dir` に渡したパスの下にあることを確かめる。違えば残りを流さずに直す。
- 改修前のプラグインは、`git worktree add --detach <スクラッチパッドの下> <コミット>` で取り出す。
- 発火率は、評価セットの全件・全試行を合計し、発火すべき件が発火した割合と、発火すべきでない件が発火しなかった割合で比べる。クエリごとに3回、モデルは `sonnet` とする。どちらかが変更前を下回ったら、前後をもう一度測り、2回分の合計で判定する。

## Review Focus

設計書に明記が無く、利用者が踏みやすい入力と期待する振る舞い。テストは担当タスクに入れてある。

1. `CLAUDE.md` が `AGENTS.md` へのシンボリックリンクである。リポジトリの中を指すので通常どおり読む(タスク9)。
2. `document` に `claude.md` のような大文字小文字の違う値がある。警告を出し、`ARCHITECTURE.md` として動く(タスク9)。
3. `init-config --document` の対象の設定が壊れているか、`version` が未知である。書き換えずに失敗を返す(タスク10)。
4. 古い手順のまま `stage-architecture --input <path>` を呼ぶ。`unknown_subcommand` と終了コード2で終わり、文書は変わらない(タスク2)。
5. 上限を超える英語の文書に、最初の `##` より前の長い本文がある。縮めた注入が上限に収まり、本文があることを示す(タスク6)。

## ファイルの分担

| ファイル | 変更後の責務 | タスク |
| --- | --- | --- |
| `plugins/metatron/src/lib/architecture.ts` | 文書の分解、マーカーのブロックの抽出、行数、読み取り | 2・6 |
| `plugins/metatron/src/lib/scan.ts` | 走査と、ドメインマップの乖離の検出 | 6 |
| `plugins/metatron/src/lib/render-architecture.ts` | 注入の本文の縮小 | 6 |
| `plugins/metatron/src/lib/config.ts` | 設定と正本の解決。`document` を加える | 1・9 |
| `plugins/metatron/src/inject-context.ts` | 案内と本文の注入 | 1・11 |
| `plugins/metatron/src/cli/config-file.ts` | 設定ファイルの作成・`document` の書き換え・文書の移動 | 10 |
| `plugins/metatron/skills/`・`references/` | 書き込みの手順、言語、文書の選択 | 3・7・13 |
| `plugins/codiel/src/hooks/lib.ts` | 同じ設定の独立した解決 | 12 |

---

## Subtask #810: 直接編集への切り替え

### タスク1: 編集の拒否を外し、案内文を変える

**Files:**

- Delete: `plugins/metatron/src/guard-docs.ts`、`plugins/metatron/scripts/guard-docs.mjs`、`plugins/metatron/src/__test__/guard-docs.test.ts`
- Modify: `plugins/metatron/build.ts`、`hooks/hooks.json`、`hooks/grok-hooks.json`、`src/lib/emit.ts`、`src/lib/config.ts`、`src/inject-context.ts`、`src/lib/folder-architecture.ts`
- Test: `src/__test__/inject-context.test.ts`、`src/__test__/inject-folder-context.test.ts`、`src/__test__/runtime.test.ts`、`src/lib/__test__/config.test.ts`

**Interfaces:**

- Produces: `lib/emit.ts` は `injectContext` だけをexportする。`ResolvedConfig` に `protectedPaths` は無い。

- [ ] **Step 1: 失敗するテストを書く。** `inject-context.test.ts` のI1に加える。

  ```ts
  expect(content.replaceAll(CLI, "")).not.toMatch(
    /拒否|直接編集|stage-|commit-|--input/
  )
  expect(content).toContain("Skill ツールで metatron:updating-architecture を起動して行う")
  ```

  SubagentStartを見るI8の「前提として読むだけにし、直接編集しない」の期待値を、次に置き換える。

  ```ts
  expect(content).toContain("前提として読み、更新が必要なら依頼元に報告する。")
  expect(content).not.toMatch(/直接編集|metatron-run/)
  ```

  `inject-folder-context.test.ts` の本文を注入するテストに加える。

  ```ts
  expect(content).toContain("更新は、Skill ツールで metatron:updating-architecture を起動して行う。")
  expect(content).not.toContain("直接編集")
  ```

- [ ] **Step 2: 失敗を確かめる。** Run: `bun test plugins/metatron/src/__test__/inject-context.test.ts plugins/metatron/src/__test__/inject-folder-context.test.ts` / Expected: 加えた期待値でFAIL
- [ ] **Step 3: 案内文を変える。** 文面は次のとおりとする。

  | 場所 | 変更後 |
  | --- | --- |
  | `buildSessionStart` の本文があるときの1行目 | `${config.architectureRelative} は metatron の管理下にあり、本文(上限を超えるときは短くしたもの)をこの案内の後に載せる。` |
  | `cliLines` | `※長い入力は…` の行を消す |
  | `updateLines` の2行目(1行目は変えない) | `計画書に ARCHITECTURE を直す手順が書かれていても、先にスキルを起動する。` |
  | `buildSubagentStart` | `以下はプロジェクトの技術的前提である。前提として読み、更新が必要なら依頼元に報告する。` |
  | `folder-architecture.ts` の `guide` | `以下は ${path.posix.dirname(relative)}/ の技術的前提である。更新は、Skill ツールで metatron:updating-architecture を起動して行う。` |

- [ ] **Step 4: hookを削除する。** 上のDeleteの3ファイルを消し、`build.ts` の `entries`、2つのhooks JSONの登録と `description` から `guard-docs` を除く。`emit.ts` から `HookInput`・`readStdin`・`emit`・`pass` を消し、`config.ts` から `protectedPaths` を消す。`lib/patch-paths.ts` はフォルダの文書の注入が使うので残す。`config.ts` と `folder-architecture.ts` のコメントにある `guard-docs` への言及も直す。
- [ ] **Step 5: 残るテストを直す。** `config.test.ts` の `protectedPaths` の期待値を消す。`runtime.test.ts` は、`guard-docs` を使うケースと期待値を消し、`onFailure: continue` のテストを `inject-folder-context` だけにする。
- [ ] **Step 6: 通ることを確かめる。** Run: `bun run --filter "./plugins/metatron" build && bun test plugins/metatron/src/__test__ plugins/metatron/src/lib/__test__/config.test.ts && ! grep -rn "guard-docs" plugins/metatron/src plugins/metatron/hooks plugins/metatron/build.ts plugins/metatron/scripts` / Expected: 終了コード0
- [ ] **Step 7: hookの発火を確かめる。** `claude -p` を1回、`--plugin-dir plugins/metatron` で流し、SessionStartの案内が新しい文面であることを `stream-json` の記録で見る。
- [ ] **Step 8: コミットする。** `feat(metatron): ARCHITECTUREの直接編集の拒否を外す`

### タスク2: CLI経由の書き込みを削除する

**Files:**

- Delete: `src/cli/{stage,commit,diff}.ts`、`src/lib/{staging,file-lock}.ts`、`src/lib/__test__/{staging,file-lock}.test.ts`、`src/lib/__test__/helpers/write-faults.ts`(すべて `plugins/metatron/` の下)
- Modify: `src/cli/{main,paths,get,input}.ts`、`src/lib/architecture.ts`、`src/lib/atomic-write.ts`、`src/lib/scan.ts`
- Test: `src/cli/__test__/cli.test.ts`、`src/lib/__test__/architecture.test.ts`、`src/lib/__test__/checks.test.ts`、`src/__test__/section-reference-inventory.test.ts`

**Interfaces:**

- Produces: `WRITE_SUBCOMMANDS = new Set(["init-config", "move-architecture"])`。`DocumentRead` は `path`・`exists`・`text`・`outside`・`warnings` を持つ。`get config` の `cli` は `path`・`command`・`initConfig`・`moveArchitecture` を持つ。
- `lib/architecture.ts` に残すexport: `ARCHITECTURE_HEADINGS`(タスク6で消す)、行数、`scanFences`、`parseArchitecture`、`parseArchitectureForRead`、`findSection`、マーカーのブロック・ドメインマップ・検査の定義の抽出、`readArchitectureFile` と、これらが使う型

- [ ] **Step 1: 失敗するテストを書く。** `cli.test.ts` のS13に、廃止したサブコマンドとして2つを加える。文書のあるリポジトリで流し、前後のバイト列を比べる。

  ```ts
  for (const args of [
    ["stage-architecture", "--input", inputPath],
    ["commit-architecture", "--staging-id", "x"]
  ]) {
    const run = runCli(args, root)
    expect(run.status).toBe(2)
    expect((run.json as { error: string }).error).toBe("unknown_subcommand")
  }
  expect(fs.readFileSync(architecture)).toEqual(before)
  ```

  S14に加える。

  ```ts
  expect(json).not.toHaveProperty("inputSchemas")
  expect(Object.keys(json.cli).sort()).toEqual(
    ["command", "initConfig", "moveArchitecture", "path"]
  )
  ```

- [ ] **Step 2: 失敗を確かめる。** Run: `bun test plugins/metatron/src/cli/__test__/cli.test.ts -t "S13|S14"` / Expected: FAIL
- [ ] **Step 3: 実装を削除する。** Deleteのファイルと、Producesに無いexportを消す。使う箇所の無くなった `atomic-write.ts` の関数も消し、`writeFileAtomic` は残す。`input.ts` からは `InputLoad`・`loadInputJson`・`isPlainObject`・`hash` を消す。
- [ ] **Step 4: 残る文言を直す。**
  - `get architecture` の `not_created` の `message` は、正本なら `${path} は未作成です。/metatron:init で作成します。`、フォルダの文書なら `${path} は未作成です。` とする。正本が無く `migrationCandidates` が空でないときは、`${path} は未作成です。<候補> を /metatron:update で移します。` とし、テストを1件加える。
  - `scan.ts` の `LEGACY_SECTIONS` の `detail` にある `stage-architecture` の案内は「旧見出しを削除します。」に縮める。タスク6で定数ごと消える。
  - `USAGE_LINES` から「段階」の区分と `commit-architecture` の行を消す。
- [ ] **Step 5: テストを整理する。** 書き込みの処理だけを確かめるテストを消す。1つのテストが読み取りと書き込みの両方を確かめるとき(S6・S15・S16・AT2・AT5・OR11など)は、読み取りの期待値を残す。OR16は、`get architecture` が `outside_root` を返すテストに直す。`src/testing/` の故障注入は、残るテストが使うので残し、使う箇所の無い `runTsAsync` だけを消す。`checks.test.ts` の `prepareArchitectureUpdate` を使うテストは、`extractChecks` で同じ不正な定義を検出するテストに直す。
- [ ] **Step 6: 登録簿の照合を直す。** `section-reference-inventory.test.ts` の `TERMS` を、`references/architecture-format.md` の「セクション構成」にある1つ目の表(番号の列がある行)から、`` `## <見出し>` `` の形で取り出す。8件取れることも確かめる。

  ```ts
  expect(TERMS).toHaveLength(8)
  ```

- [ ] **Step 7: 通ることを確かめる。** Run: `bun run typecheck && bun run --filter "./plugins/metatron" build && bun test plugins/metatron && grep -rnE "stage-architecture|commit-architecture|stagingId|INPUT_SCHEMAS" plugins/metatron/src --include=*.ts` / Expected: 前の3つはPASS、grepは `cli.test.ts` のS13だけ
- [ ] **Step 8: コミットする。** `feat(metatron): stage-architectureとcommit-architectureを廃止する`

### タスク3: スキルと参照文書を直接編集の手順に変える

**Files:** Modify: `plugins/metatron/skills/{capturing-architecture,updating-architecture}/SKILL.md`、`plugins/metatron/references/{cli-usage,architecture-format,check-format,config-schema}.md`

**Interfaces:**

- Produces: `references/cli-usage.md` の「文書への書き込み」セクション。2つのスキルとタスク13が、この名前で参照する。

- [ ] **Step 1: `cli-usage.md` を直す。** 冒頭のdeny hookの拒否メッセージへの言及、「長い入力の渡し方」のセクション全体、「書き込み系の入力」の `stage-architecture` の小見出し、「stage から commit の 2 段階」のセクション全体を消す。代わりに「文書への書き込み」を置き、設計書の「書き込みの手順」の2〜6を書く。設計書を実行できる形にするため、次も書く。
  - 一時ファイルは `mktemp` で作り、確かめ終えたら消す。
  - `git diff --no-index` は、差分があると終了コード1を返す。
  - 承認していない差分が文書に見つかったら、一時ファイルの内容を使い、文書の該当行を書く前の状態に戻す。一時ファイルは変えない。
  - 承認された単位が1つも無いときは、文書に触れずに終える。
- [ ] **Step 2: `capturing-architecture` を直す。** 手順5〜7(stage・照合・commit)を「5. 書き込みと確認」の1つにまとめ、後の番号を詰める。順序は、承認がそろう→`init-config`→書き込み→確認とする。報告の行数は `get architecture` の `lineCount` から取る。
- [ ] **Step 3: `updating-architecture` を直す。** 手順8〜10を「8. 書き込みと確認」にまとめ、後の番号と、本文にある手順番号への参照を直す。`{ heading, remove: true }` による削除は、承認を得た行をEditで消す指示に変える。旧見出しの移行の手順はこのSubtaskでは残す。
  - 2つのスキルから、「CLI だけで行う」「CLI 経由だけで行う」「Edit / Write で直接書き換えない」という規則と、拒否メッセージ・`--input` の記述を消す。`config-schema.md` の、直接編集を拒否する対象の記述も消す。
- [ ] **Step 4: `architecture-format.md` を直す。** 書き込み経路の拒否を述べる項目を消し、「書いた後に、閉じていないコードフェンスと、読めない `metatron:domains`・`metatron:checks` が無いことを確かめる」に変える。見出しの表は変えない。
- [ ] **Step 5: 確かめる。** Run: `! grep -rnE "stage|commit-architecture|staging|inputSchemas|--input|CLI だけで|CLI 経由だけ|直接書き換えない|直接編集|拒否メッセージ|deny hook" plugins/metatron/skills plugins/metatron/references plugins/metatron/commands` / Expected: 終了コード0。手順番号への参照がすべて実在する見出しを指すことを読んで確かめる。
- [ ] **Step 6: コミットする。** `feat(metatron): initとupdateが文書を直接書く手順に変える`

### タスク4: #810 の文書を追随させる

**Files:** Modify: `harness-docs/design/2026-08-16-file-contract-freeze.md`、`plugins/metatron/README.md`、`README.md`、`.claude-plugin/marketplace.json`、`plugins/metatron/docs/{rationale,format-change-checklist}.md`、`plugins/metatron/evals/updating-architecture.json`、`plugins/codiel/docs/guard-write-policy.md`、`plugins/codiel/src/hooks/guard-write.ts`、2つのプラグインのバージョン

- [ ] **Step 1: 契約文書を直す。** §1と§4-3は、書き込み経路による拒否をスキルによる書いた後の確認に変え、`unclosed_fence` の表からARCHITECTUREの書き込み経路を消す。§12は、サブコマンドの表と、「staging の保証」「書き込みの排他」を消す。§13は、deny hookの記述のうちmetatronの分を消す。codielの記述は残す。§15は、`file-lock.ts` を消す。§4-1と§6にある `remove: true` による削除は、承認を得た行をEditで消す記述に変える。
- [ ] **Step 2: `rationale.md` に、拒否とCLI経由の書き込みを外した理由を書く。** 設計書の「方式の比較」と「失うもの」を要約し、「真の強制点」とした判断を改めたと明記する。
- [ ] **Step 3: 残る文書を直す。** `marketplace.json` のmetatronの `description` は次の文面にする。

  ```text
  プロジェクトの技術的前提(ARCHITECTURE)を記録・更新し、hook で毎セッション AI に読ませる。書式の誤りとドメインマップの乖離を CLI で検査する
  ```

  - 2つのREADMEから、拒否の範囲・staging・ハーネスごとの拒否の対応表の行を消し、直接編集の手順に置き換える。
  - 評価セットは、直接編集の拒否を題材にした件を、同じ `should_trigger` の別の依頼に差し替える。件数は変えない。
  - codielの2ファイルは、`guard-docs.ts` への言及を消す。
- [ ] **Step 4: 確かめる。** Run: `bun run build && bun run lint && grep -rnE "guard-docs|stage-architecture|commit-architecture" --include=*.md --include=*.json --include=*.ts plugins README.md .claude-plugin | grep -v node_modules` / Expected: lintはPASS。grepは `rationale.md` の経緯と `cli.test.ts` だけ
- [ ] **Step 5: コミットする。** 契約と文書、codiel、バージョンの3つに分ける。

### タスク5: 拒否を外す前後を比べ、#810 のPRを出す

**Files:** Create: 測定用のスクリプトと題材をスクラッチパッドに置く。リポジトリには入れない。

- [ ] **Step 1: 題材を作る。** `ARCHITECTURE.md`(システム概要・ディレクトリ構成・禁止事項)、`src/` の小さなTypeScript、`metatron.config.json` を持つgitリポジトリを1つ作り、1回ごとに複製して使う。3つ目の依頼用に、`src/` への機能追加とARCHITECTURE.mdの更新をステップに含み、スキルに触れない計画書を置く。1つ目の依頼には、加える項目の文面(「`src/` から `scripts/` を import しない」)を書いて固定する。
- [ ] **Step 2: 流す前に利用者の承認を得る。** 本測定36回と動作確認2回であること、モデル(OpusとSonnet)、読み込むプラグインを示す。承認が無ければここで止まる。
- [ ] **Step 3: 前後を測る。** 改修前は `origin/dev` のworktree、改修後は作業中のworktreeの `plugins/metatron` を `--plugin-dir` に渡す。3つの依頼を、モデルごとに3回ずつ流す。

  ```bash
  env PATH="<pluginsのbinを除いたPATH>" TMPDIR="<一時ディレクトリ>" \
  claude -p "<依頼>" --plugin-dir <metatronのパス> --setting-sources project \
    --permission-mode acceptEdits --add-dir "<一時ディレクトリ>" \
    --allowedTools "Skill" "Bash(metatron-run *)" "Bash(mktemp *)" "Bash(cp *)" "Bash(git diff *)" \
    --model <opus|sonnet> --output-format stream-json --verbose
  ```

  本測定の前に、「`metatron-run metatron.mjs get config` を実行し、その後 `ARCHITECTURE.md` の指定した1行をEditで直す」と直接命じる動作確認を、前後で1回ずつ流す。`cli.path` が渡したパスの下にあり、改修前はEditが拒否され、改修後は通ることを確かめる。
- [ ] **Step 4: 数える。** `claude -p` には承認を返す人がいないので、文書のハッシュが変わった回を「承認を求めずに書き換えた」と数える。そのうち、書き換えの前に `metatron:updating-architecture` のSkillの呼び出しが無い回を「スキルを起動せずに書き換えた」と数える。改修前は、拒否されたEditの回数も数える。スキルを起動した回数も表に載せる。文書が変わらなかった回は、承認待ち・内容の質問・権限の拒否・編集なしに分ける。権限の拒否で止まった回は、許可を直して測り直す。
- [ ] **Step 5: 判定する。** 改修後にどちらかが1回でもあれば、`updateLines` を直して改修後だけを測り直す。測り直しも、流す前に回数を示して承認を得る。2回直しても残るときは、内容を利用者に示して受け入れるかを決めてもらう。
- [ ] **Step 6: PRを出す。** 設計書とこの計画書は、`worktree-docs-metatron-document-target` のコミットを取り込んでPRに含める。`base` はdevとし、本文に比較の表を載せる。`pr-review-loop` を回してsquash mergeする。

---

## Subtask #811: 文書の言語と書式外の内容の受け入れ

### タスク6: CLIから見出しの前提を外す

**Files:**

- Modify: `plugins/metatron/src/lib/{architecture,scan,render-architecture}.ts`、`plugins/metatron/src/cli/analysis.ts`
- Test: `plugins/metatron/src/lib/__test__/{architecture,scan}.test.ts`、`plugins/metatron/src/cli/__test__/cli.test.ts`、`plugins/metatron/src/__test__/inject-context.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export type DiffFindingKind = "domain_gap" | "domain_dead_glob"
  export interface DiffArchitectureInput {
    scan: ScanResult
    /** 文書の全文。文書が無ければ空文字列。 */
    text: string
    domains?: Record<string, string[]> | null
  }
  ```

  `ArchitectureDocument.warnings` は、`parseArchitecture` では常に空で、`parseArchitectureForRead` では `UNCLOSED_FENCE_WARNING` だけを持つ。

- [ ] **Step 1: 失敗するテストを書く。**

  `cli.test.ts` に、英語の見出しと書式外の内容を持つ文書のテストを加える。文書はfrontmatter、`# Guide`、`@docs/setup.md`、`## System Overview`、`## Contributing`、同じ名前の `## Contributing` を持つ。

  ```ts
  const diff = runCli(["diff-architecture"], root).json as any
  expect(diff.findings).toEqual([])
  expect(diff.warnings).toEqual([])
  const get = runCli(["get", "architecture"], root).json as any
  expect(get.warnings).toEqual([])
  expect(get.text).toBe(source)
  ```

  `scan.test.ts` に、見出しによらず文書全体を突き合わせるテストを加える。

  ```ts
  const result = diffArchitecture({
    scan: scan(root),
    text: "## Layout\n\n`src/gone` holds the API.\n",
    domains: null
  })
  expect(result.skipped.some((s) => s.includes("src/gone"))).toBe(true)
  ```

  `inject-context.test.ts` に、縮めた注入のテストを加える。文書は `# Guide`、`Read this first.`、`## Overview`(1行目は `This is an API. It serves clients.`)、`## Details` を持つ。`## Details` は `Short line.` で始め、合計で10,000文字を超えるまで行を重ねる。

  ```ts
  expect(content.length).toBeLessThanOrEqual(10_000)
  expect(content).toContain("最初の ## 見出しより前にも本文がある。")
  expect(content).toContain("- Overview: This is an API.\n")
  ```

- [ ] **Step 2: 失敗を確かめる。** Run: `bun test plugins/metatron` / Expected: 加えた3件がFAIL
- [ ] **Step 3: `architecture.ts` を直す。** `ARCHITECTURE_HEADINGS`・`ARCHITECTURE_TITLE`・`DOMAINS_HEADING` のうち使う箇所の無くなるものと、最初の `##` より前の本文の警告、同名の見出しの警告を消す。同名の見出しがあるとき、`findSection` は今と同じく最初のものを返す。
- [ ] **Step 4: `scan.ts` と `analysis.ts` を直す。** `ARCHITECTURE_SECTIONS`・`LEGACY_SECTIONS`・`normalizeSections`・`section_missing`・`legacy_section` を消す。`diffDirectories(result, text, skipped)` は文書の全文を受け、空文字列なら何も返さない。`skipped` の文面の `## ${section} に` は「文書に」に変える。
- [ ] **Step 5: `render-architecture.ts` を直す。**
  - `firstSentence` は、`。` の直後か、`. ` のように空白が続くピリオドの直後のうち、先に現れる方で切る。`v1.2` や行末のピリオドでは切れず、行全体を返す。
  - `outline` と `headings` では、`full` が使う前置き(タイトル行を除いた本文)が空でなければ、一覧の前に「最初の ## 見出しより前にも本文がある。」を1行加える。`none` でも、全文を読む案内の後に同じ1行を加える。`##` の無い長い文書でこの行が出ることも確かめる。
- [ ] **Step 6: 古い前提のテストを消す。** 欠落・旧見出し・前置きの警告・同名の警告・`ARCHITECTURE_HEADINGS` を確かめるテストを消すか、警告が出ない期待値に変える。
- [ ] **Step 7: 通ることを確かめる。** Run: `bun run typecheck && bun run --filter "./plugins/metatron" build && bun test plugins/metatron plugins/codiel` / Expected: PASS
- [ ] **Step 8: コミットする。** `feat(metatron): 見出しの言語と書式外の内容をCLIが受け入れる`

### タスク7: 言語と書式外の内容の規則を指示書に書く

**Files:** Modify: `plugins/metatron/references/{architecture-format,writing-discipline,document-boundary,cli-usage}.md`、`plugins/metatron/skills/{capturing-architecture,updating-architecture}/SKILL.md`、`plugins/metatron/docs/ARCHITECTURE.example.md`

**Interfaces:**

- Produces: `architecture-format.md` の「文書の言語」と「書式に無い内容」。2つのスキルが、この名前で参照する。

- [ ] **Step 1: `architecture-format.md` を直す。** 「文書の言語」に設計書の同名のセクションの7項目を書く。「書式に無い内容」に、手を加えない対象と、新しいセクションの置き場所を書く。旧見出しの表と、表に無い見出しの拒否、`##` より前に本文を置かない規定を消す。`# ARCHITECTURE` のタイトルは、新しく `ARCHITECTURE.md` を作るときだけ書く。
- [ ] **Step 2: `updating-architecture` を直す。**
  - 旧見出しと `## ADR 一覧` の検出・移行・退避の手順を消す。旧rulesの移行と配置の移行は残す。
  - 旧rulesの移し先を直接書く。`protected-paths.md` は、触らないパスを「禁止事項」へ、変更に慎重を要するパスを「変更時の追随」へ分ける。`testing-policy.md` は「テスト方針」へ移す。触ることを一律に禁じる記述を前者、条件や確認を添えて変更を認める記述を後者とみなす。移し先の見出しは文書の言語に合わせる。
  - 8つの役割に当たるセクションを見出しと本文の意味で判定し、無い役割を候補に加える。
  - 監査・乖離・削れる内容の候補は、8つの役割に当たるセクションだけから出す。監査の「書式の表に無い `##` の見出しは候補に加える」を消す。
  - CLAUDE.mdの行を消す候補と手順、CLAUDE.mdへ移す候補を自分から出す記述を消す。利用者が頼んだときの移動は残す。起草中にCLAUDE.mdに当たる内容に気づいたとき手順4へ戻す項目も消す。
- [ ] **Step 3: `capturing-architecture` を直す。** 旧見出しの確認を消し、起草の前に「文書の言語」に従って言語を決める指示を加える。
- [ ] **Step 4: 残る文書を直す。** `writing-discipline.md` は、日本語の文法・文末・字数を定める項目を「日本語で書くとき」の小見出しにまとめる。`document-boundary.md` は、ARCHITECTUREにある作業の進め方を自分から移さないと書く。`ARCHITECTURE.example.md` の冒頭に、ほかの言語では型として使い、訳して書くことを1行加える。
- [ ] **Step 5: 確かめる。** Run: `! grep -rnE "legacy_section|section_missing|旧見出し|ADR 一覧|unknown_heading" plugins/metatron/skills plugins/metatron/references` / Expected: 終了コード0。`commands/` はタスク8で直す。
- [ ] **Step 6: コミットする。** `feat(metatron): 文書を利用者の言語で書き、書式外の内容に手を加えない`

### タスク8: descriptionと文書を追随させ、#811 のPRを出す

**Files:** Modify: `plugins/metatron/skills/updating-architecture/SKILL.md`・`plugins/metatron/commands/update.md`(frontmatterのdescription)、`plugins/metatron/evals/updating-architecture.json`、契約文書の§4、`plugins/metatron/README.md`、`README.md`、`plugins/metatron/docs/format-change-checklist.md`

- [ ] **Step 1: 変更前の発火率を測る。** 旧見出しの移行を題材にした件を先に別の更新の依頼へ差し替え、変更の前後で同じ評価セットを使う。`prompt-smith-run run-trigger-eval.mjs` の引数は `--help` で確かめ、共通手順に従って流す。
- [ ] **Step 2: descriptionを直す。** `updating-architecture` は「旧構成の見出しや旧 rules から移行する」を旧rulesだけにする。`commands/update.md` は「旧構成の見出しは新しい構成へ移す」を消す。
- [ ] **Step 3: 変更後の発火率を測る。** Expected: 共通手順の2つの割合が、どちらも変更前を下回らない。下回れば文面を直して測り直す。
- [ ] **Step 4: 契約文書の§4、2つのREADME、チェックリストを直す。** 契約の§4-1は、日本語の見出しの表を残し、ほかの言語・書式外の見出し・警告の廃止を書く。§6の `legacy_section` の記述も消す。
- [ ] **Step 5: 無いセクションの提案を比べる。** タスク5の題材に `bun:test` のテストを1つ加え、`## テスト方針` は書かない。改修前は #810 をマージした時点のdevとし、タスク5と同じコマンドに `--model sonnet` を渡して `/metatron:update` を前後3回ずつ流す。Expected: 改修後の3回とも、候補か草案に「テスト方針」の見出しがこの文言で現れる。
- [ ] **Step 6: コミットし、PRを出す。** Global Constraintsの検証を通し、本文にStep 3とStep 5の結果を載せる。

---

## Subtask #812: 文書の選択

### タスク9: metatronが `document` を解決する

**Files:**

- Modify: `plugins/metatron/src/lib/config.ts`、`plugins/metatron/src/cli/get.ts`
- Test: `plugins/metatron/src/lib/__test__/config.test.ts`、`plugins/metatron/src/cli/__test__/cli.test.ts`

**Interfaces:**

- Produces:

  ```ts
  export const DOCUMENT_NAMES = ["ARCHITECTURE.md", "CLAUDE.md", "AGENTS.md"] as const
  export type DocumentName = (typeof DOCUMENT_NAMES)[number]
  // ResolvedConfig に加える
  document: DocumentName
  ```

  `architecturePath` は `path.resolve(docRoot, document)`、`architectureRelative` は `document` になる。`get config` は最上位に `document` を返す。

- [ ] **Step 1: 失敗するテストを書く。** `config.test.ts` に加える。設定は `writeConfig` で、文書は `fs.writeFileSync` で作る。

  | ケース | 設定と文書 | 期待する結果 |
  | --- | --- | --- |
  | C21 | `document` が3つの値のどれか、または未設定 | `document` と `architectureRelative` がその値(未設定は `ARCHITECTURE.md`)、`warnings` は空 |
  | C22 | `document` が `"claude.md"`・`"README.md"`・`1`・`null` | `ARCHITECTURE.md`、`warnings` は1件 |
  | C23 | `document: "CLAUDE.md"`、`paths.architecture: ["api/ARCHITECTURE.md", "/abs"]`、`docs/ARCHITECTURE.md` が存在 | `folderArchitecturePaths` と `migrationCandidates` が空、`warnings` は1件 |
  | C24 | `document: "AGENTS.md"`、`paths.architecture: []` | `document` は `AGENTS.md`、`warnings` は空 |
  | C25 | `document` 未設定、`paths.architecture: ["CLAUDE.md", "sub/agents.md"]`、2ファイルが存在 | `migrationCandidates` が空 |
  | C26 | 未知の `version` と `document: "CLAUDE.md"` | `document` は `ARCHITECTURE.md` |

  `cli.test.ts` に加える。

  ```ts
  // paths.architecture: "CLAUDE.md"、ARCHITECTURE.md は無い
  const run = runCli(["move-architecture", "--from", "CLAUDE.md"], root)
  expect(run.status).not.toBe(0)
  expect((run.json as any).error).toBe("not_a_candidate")
  expect(fs.readFileSync(path.join(root, "CLAUDE.md"), "utf8")).toBe(source)
  ```

  - `document: "CLAUDE.md"` で201行のCLAUDE.mdがあるとき、`get architecture` の `lineCount` は201、`warnings` は空になる。
  - `CLAUDE.md` が同じリポジトリの `AGENTS.md` へのリンクのとき、`get architecture` は `ok: true` で `AGENTS.md` の本文を返す。
  - `get config` は `document: "CLAUDE.md"` を返す。

- [ ] **Step 2: 失敗を確かめる。** Run: `bun test plugins/metatron/src/lib/__test__/config.test.ts plugins/metatron/src/cli/__test__/cli.test.ts` / Expected: 加えたケースがFAIL
- [ ] **Step 3: 実装する。** 警告の文面は次のとおりとする。`document` が `ARCHITECTURE.md` でないときは、`resolveFolderArchitectures` と `migrationWarning` を呼ばない。`paths.architecture` は、未設定・空文字列・空の配列を「空」とみなす。

  ```text
  document の値(<JSON>)は ARCHITECTURE.md・CLAUDE.md・AGENTS.md のどれでもないため、ARCHITECTURE.md を使います。
  document が <名前> のため、paths.architecture を無視します。
  ```

  `renamedFolders` は、ファイル名を小文字にした値が `claude.md` か `agents.md` の要素を除く。
- [ ] **Step 4: 通ることを確かめる。** Run: Step 2と同じ / Expected: PASS
- [ ] **Step 5: ビルドしてコミットする。** `feat(metatron): 管理する文書をdocumentで選べるようにする`

### タスク10: `init-config --document` を加える

**Files:** Modify: `plugins/metatron/src/cli/{config-file,paths}.ts` / Test: `plugins/metatron/src/cli/__test__/cli.test.ts`

**Interfaces:**

- Consumes: `DOCUMENT_NAMES`・`DocumentName`・`ResolvedConfig.document`
- Produces: `init-config [--document <名前>]`。出力は今のキーに `document` を加える。`written` は、ファイルを作ったか書き換えたときに `true` になる。`document` と `warnings` は、書き込みの後に `loadConfig` で読み直した値を返す。

- [ ] **Step 1: 失敗するテストを書く。**

  | ケース | 操作 | 期待する結果 |
  | --- | --- | --- |
  | IC3 | 設定なしで `--document CLAUDE.md` | 内容が `{ "version": 1, "document": "CLAUDE.md" }`、`configCreated: true`、`written: true`、出力の `document` は `CLAUDE.md` |
  | IC4 | タブの字下げで `$schema`・`injection`・`paths` を持つ設定に `--document AGENTS.md` | ほかのキーと字下げが残り、`document` だけが加わる。`written: true`、`configCreated: false`、出力の `document` は `AGENTS.md` |
  | IC5 | 既に同じ値(`CLAUDE.md`) | バイト列が不変、`written: false`、出力の `document` は `CLAUDE.md` |
  | IC6 | `--document README.md` と `--document claude.md` | 終了コード2、`invalid_option`、設定は作られない |
  | IC7 | 壊れたJSON、未知の `version`、最上位が配列の設定、リポジトリの外を指すリンクの設定のそれぞれ | 終了コード1、`invalid_config`、バイト列が不変 |
  | IC8 | 設定ありで `--document` なし | 今と同じく書き換えない |

- [ ] **Step 2: 失敗を確かめる。** Run: `bun test plugins/metatron/src/cli/__test__/cli.test.ts -t "IC"` / Expected: IC3〜IC7がFAIL
- [ ] **Step 3: 実装する。** `createConfigIfMissing(configPath: string, document?: DocumentName): boolean` に引数を加える。書き換えは `readConfigText`・`indentOf`・`writeFileAtomic` を使う。`USAGE_LINES` の行を `init-config [--document <名前>]` に変え、`cli-usage.md` の `init-config` に引数と `invalid_config` を書く。
- [ ] **Step 4: 通ることを確かめ、ビルドしてコミットする。** `feat(metatron): init-configで管理する文書を設定できるようにする`

### タスク11: 選んだ文書で案内と注入を分ける

**Files:** Modify: `plugins/metatron/src/inject-context.ts` / Test: `plugins/metatron/src/__test__/inject-context.test.ts`

**Interfaces:** Consumes: `ResolvedConfig.document`

- [ ] **Step 1: 失敗するテストを書く。** `CLAUDE.md` と `AGENTS.md` のそれぞれで確かめる。

  | ケース | 状態 | 期待する結果 |
  | --- | --- | --- |
  | I31 | 文書がある | SessionStartに本文の目印の文字列と「## 技術的前提」が無い。`自由に直接編集してよい`・`metatron:updating-architecture`・`metatron:placing-instructions`・`get architecture` がある |
  | I32 | 選んだ文書と `ARCHITECTURE.md` の両方がある | SubagentStartと、Grok Build向けの `subagent_type` 付きPreToolUseの標準出力が空 |
  | I33 | 文書が無い | `このプロジェクトにはまだ <文書名> が無い` と `/metatron:init` を案内し、`自由に直接編集してよい` は出さない |
  | I34 | 旧rulesが残る | `/metatron:update で <文書名> へ移行する` を案内し、「ARCHITECTURE」を含まない |
  | I35 | 不正な `document` | `※注意:` に理由が出て、ARCHITECTURE.mdの本文を注入する |

- [ ] **Step 2: 失敗を確かめる。** Run: `bun test plugins/metatron/src/__test__/inject-context.test.ts -t "I3[1-5]"` / Expected: I31〜I34がFAIL
- [ ] **Step 3: 実装する。** 文書があるときの案内は次の2行とし、その後に `cliLines`・`PLACEMENT_LINE`・移行の案内・警告を続ける。

  ```text
  metatron が管理する文書は <名前> である。この文書は、自由に直接編集してよい。
  構成や決まりを実装と突き合わせて直すよう利用者が頼んだときは、Skill ツールで metatron:updating-architecture を起動する。
  ```

  「文書がある」は、`readArchitecture` が `doc` を返すことを指す。文書が無いときは `このプロジェクトにはまだ <名前> が無い。/metatron:init で作成する。` とする。読めないときの案内は今の文面を使う。
- [ ] **Step 4: 通ることを確かめ、ビルドしてコミットする。** `feat(metatron): CLAUDE.mdとAGENTS.mdでは本文を注入しない`

### タスク12: codielを追随させる

**Files:**

- Modify: `plugins/codiel/src/hooks/lib.ts`、`plugins/codiel/README.md`
- Test: `plugins/codiel/src/hooks/__test__/lib.test.ts`、`plugins/codiel/src/__test__/check-intent-env.twoway-config.test.ts`、`plugins/codiel/src/__test__/helpers/check-intent-env-fixtures.ts`

**Interfaces:**

- Consumes: タスク9の規則。metatronの `src/` は、テストの外ではimportしない。
- Produces: `DocPaths.architecture` が、選ばれた文書の絶対パスになる。`projectDocs.architecture` と `knowledgeTarget` のキーと判定は変わらない。

- [ ] **Step 1: 出力言語の改修が入ったかを確かめる。** Run: `git log origin/dev --oneline -10 -- plugins/codiel` / devに入っていれば、その後の `lib.ts` を基に書く。入っていなければ、今の `lib.ts` を基に書く。
- [ ] **Step 2: 失敗するテストを書く。** 2者比較に「ケース 16f: document」を加え、タスク9のC21〜C26の構成を `expectTwoWayMatch` に渡す。`document: "CLAUDE.md"` でCLAUDE.mdに `metatron:domains` があるとき、`readDomains` がその値を返すことも確かめる。`lib.test.ts` に、`CLAUDE.md` がリポジトリの外を指すときの理由の文が `CLAUDE.md の実体が` で始まることを加える。
- [ ] **Step 3: 失敗を確かめる。** Run: `bun test plugins/codiel/src/__test__/check-intent-env.twoway-config.test.ts plugins/codiel/src/hooks/__test__/lib.test.ts` / Expected: 正しい `document` を使うケースと `lib.test.ts` のケースがFAIL。未設定とC26は実装前から通る
- [ ] **Step 4: 実装する。** `OUTSIDE_ARCHITECTURE_WARNING` は文書名を受ける関数に変える。警告の件数と条件をタスク9とそろえる。READMEの「読むのはリポジトリのルートの `ARCHITECTURE.md` だけです」を、`document` で選んだ文書を読むという記述に直す。続く、置き場所とシンボリックリンクの説明も選んだ文書に合わせる。
- [ ] **Step 5: 通ることを確かめ、ビルドしてコミットする。** Run: `bun test plugins/codiel` / Expected: PASS。`feat(codiel): metatronが選んだ文書からドメインマップを読む`

### タスク13: 文書の選択と切り替えを指示書に書く

**Files:** Modify: `plugins/metatron/skills/{capturing-architecture,updating-architecture,placing-instructions}/SKILL.md`、`plugins/metatron/references/{architecture-format,document-boundary,instruction-placement,config-schema,cli-usage}.md`

**Interfaces:** Consumes: `get config` の `document`、`init-config --document`、`cli-usage.md` の「文書への書き込み」

- [ ] **Step 1: `capturing-architecture` に、設計書の「initでの選び方」の全項目を書く。** 次の点を補う。
  - 質問文と、3つの選択肢の名前を書く。
  - 各選択肢の説明には、本文が届くハーネス、metatronを使わない人への影響、codielを併用したときの影響を入れる。
  - 推奨は、`@AGENTS.md` だけのCLAUDE.mdがあれば `AGENTS.md` とする。それ以外では推奨を付けない。
  - `init-config --document <名前>` は、草案の承認がそろった後、文書を書く前に実行する。すべて否認されたら実行しない。
  - 既にある `CLAUDE.md` か `AGENTS.md` には、足りないセクションだけを加える。ドメインマップと検査の定義は、利用者が望んだときだけ書く。
- [ ] **Step 2: `updating-architecture` に、設計書の「ARCHITECTURE.mdからの切り替え」の全項目を書く。** 段階ごとの承認とフォルダの文書の選択も含む。次の点を補う。
  - ARCHITECTURE.mdは、承認を得てからBashで消す。拒否されたら `! rm <絶対パス>` の実行を利用者に頼む。
  - `paths.architecture` は、`init-config --document` の前に設定ファイルから読む。切り替えた後の `get config` には出ない。
  - ARCHITECTURE.mdを消す前に、その全セクションと、最初の `##` より前の本文が移し先にあることを確かめる。重複として加えなかった部分は、移し先の対応する行を示す。
  - `document` が `CLAUDE.md` か `AGENTS.md` で `ARCHITECTURE.md` が残っているときは、移して消すことを候補に加える。
- [ ] **Step 3: 2つのスキルに、AGENTS.mdが読まれない条件の確認を書く。** 条件と、`@AGENTS.md` を加える案は設計書の「本文が届く範囲」に従う。上位のディレクトリは、`docRoot` の親からホームディレクトリかルートまでを順に見る。
- [ ] **Step 4: 境界と置き場の判定を直す。** 設計書の「文書の境界と置き場の判定」に従う。`placing-instructions` は、判定の前に `get config` の `document` を読む。
- [ ] **Step 5: 書式と設定の文書を直す。** `config-schema.md` に `document` の値・既定・警告・`paths.architecture` との関係を書く。`architecture-format.md` の行数の目安とタイトルの規定を、`ARCHITECTURE.md` に限る。2つのスキルにある `lineLimit` の超過の候補と報告も、`document` が `ARCHITECTURE.md` のときに限る。
- [ ] **Step 6: 確かめてコミットする。** `ARCHITECTURE` だけを対象として述べる行を `grep -rn "ARCHITECTURE" plugins/metatron/skills plugins/metatron/references plugins/metatron/commands` で洗い出し、選んだ文書に当てはまるものを「管理する文書」に直す。`feat(metatron): 文書の選択と切り替えの手順をスキルに加える`

### タスク14: descriptionと文書を追随させ、実機で確かめて #812 のPRを出す

**Files:** Modify: 3つのスキルと3つのコマンドのdescription、`plugins/metatron/evals/*.json`、`plugins/metatron/{.claude-plugin,.grok-plugin}/plugin.json`、`.claude-plugin/marketplace.json`、契約文書の§2・§3・§8・§14、2つの `README.md`、`plugins/metatron/docs/format-change-checklist.md`、hooksのJSONの `description`

- [ ] **Step 1: 評価セットに依頼を加える。** 設計書の「descriptionの変更」が挙げる依頼と、3つの評価セットへの英語の依頼を、発火する件としない件の両方で加える。
- [ ] **Step 2: 変更前の発火率を測る。** 変更前は、Step 1の評価セットと、#811 をマージした時点のdevのdescriptionで測る。承認を得るときは、変更後の回数も合わせて示す。
- [ ] **Step 3: descriptionを直し、変更後を測る。** 変更は設計書の表に従う。Expected: 既存の件は共通手順の2つの割合が変更前を下回らず、加えた件は3回のうち2回以上が期待どおりになる。各descriptionが680バイト以下であることを `wc -c` で確かめる。
- [ ] **Step 4: 契約と利用者向けの文書を直す。** 契約は次のとおり直す。
  - §2は、`document` の値・既定・不正な値の扱いと、`paths.architecture` を無視する条件を加える。
  - §3は、正本を `docRoot` 直下の `document` の文書とする。
  - §8は、正本の既定値を `document` で変えられることを書く。
  - §14は、比べる構成に `document` のケースを加える。

  `plugin.json` と `marketplace.json` のmetatronの説明は、次の文面にする。

  ```text
  プロジェクトの技術的前提を、ARCHITECTURE.md・CLAUDE.md・AGENTS.md から選んだ文書に記録・更新する。ARCHITECTURE.md を選ぶと hook で毎セッション AI に読ませる
  ```

  READMEには、3つの文書の選び方、ハーネスごとに本文が届く範囲の表、古いmetatronと古いcodielを更新する必要があることを書く。
- [ ] **Step 5: 英語のセッションで、設計書の「言語と文書の選択の実機確認」の3つを流す。** 流す前に利用者の承認を得る。承認の応答が要るので、最初の `claude -p` に、承認の返答を `--resume <session_id>` で続けて渡す。依頼も返答も英語で書く。Expected: 3つとも設計書の期待どおりで、言語を尋ねられない。2つ目は、書く前のコピーとの `git diff --no-index` で、承認した行のほかに差分が無いことを確かめる。3つ目は、`plugins/codiel/scripts/check-intent-env.mjs` の出力でドメインマップを読めたことを確かめる。
- [ ] **Step 6: コミットし、PRを出す。** Global Constraintsの検証を通し、本文にStep 3とStep 5の結果を載せる。ルートの `ARCHITECTURE.md` にある `metatron` の記述に影響する変更があれば、`/metatron:update` で追随させる。マージした後、#812 と #809 のステータスを確かめる。
