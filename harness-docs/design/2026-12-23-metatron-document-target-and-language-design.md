# metatronが扱う文書を選べるようにし、利用者の言語と書式外の内容を受け入れる

- 対象のプラグイン: metatronと、同じ設定ファイルと文書を独立に読むcodiel
- 言語の規則は、別のブランチで進むcodielの設計 `2026-12-23-codiel-output-language-design.md` とそろえる

## OSSではmetatronの都合が編集する人の邪魔になる

チームで決まり事を持つ非公開のプロジェクトでは、ARCHITECTUREをCLAUDE.mdから分ける意義がある。編集する人が特定のチームに限らない公開のOSSでは、次の3点が邪魔になる。

- ARCHITECTURE.mdに書く内容が、そのままCLAUDE.mdに書くべき内容になる。
- metatronを入れていない人も同じ文書を編集するので、編集の手順や見出しを強制できない。
- 見出しと本文が日本語に固定され、日本語を使わない人が読み書きできない。

## 目的と範囲

目的は次の4つである。

1. 管理する文書を `ARCHITECTURE.md`・`CLAUDE.md`・`AGENTS.md` から選べる。
2. 見出しと本文を利用者の言語で書く。日本語では今の見出しを一字一句そのまま使う。
3. 書式に無い見出しと内容を受け入れ、消さず、消すよう勧めない。
4. どの文書も通常の編集ツールで直接書く。編集の拒否とCLI経由の書き込みを廃止する。

範囲外は次のとおりである。

- CLIとhookがAIに返す文言、スキルと参照文書の言語。日本語のまま残す
- 既にある文書の翻訳
- `.claude/CLAUDE.md` と `CLAUDE.local.md` を管理対象にすること
- `CLAUDE.md` か `AGENTS.md` から `ARCHITECTURE.md` へ戻す手順

## 方式の比較

### 書き込み

| 案 | 内容 | 利点 | 欠点 |
| --- | --- | --- | --- |
| A(採用) | どの文書もEditとWriteで書き、書いた後にCLIで確かめる | 変える行だけに触れるので、他の人が書いた内容が残る。書き込み処理を削除できる | スキルを通さない編集を止められない |
| B | 今の `stage-architecture` と `commit-architecture` を通す | 書く前に書式を確かめられる | `##` だけで区切るので、管理するセクションの中の `#` 見出しと `@` 行が差し替えで消える。区切り方の作り直しが必要になる |

利用者がAを選び、ARCHITECTURE.mdにも当てると決めた。編集の拒否は `docs/rationale.md` が「真の強制点」とした仕組みだが、文書はgitで戻せる。`AGENTS.md` は規則で縛る操作を取り消しにくいものに限っているため、残す理由が無い。

### 見出しの言語

| 案 | 内容 | 利点 | 欠点 |
| --- | --- | --- | --- |
| A(採用) | 見出しの許可リストを廃止し、スキルが書式の見出しを文書の言語に訳して書く | 言語の制限が無い。書式外の見出しも同じ変更で受け入れられる | CLIがセクションの欠落を検出できない |
| B | 言語ごとの対訳表をCLIに持つ | 欠落を機械的に検出できる | 表に無い言語を扱えない |

## 決定事項

| 項目 | 決定 | 決めた人 |
| --- | --- | --- |
| 書き込みの方式 | A案。ARCHITECTURE.mdも同じ | 利用者 |
| 見出しの方式 | A案。日本語は現行の見出しのまま、ほかの言語は見出しも本文も利用者の言語 | 利用者 |
| CLAUDE.mdを選んだときの拒否と注入 | どちらも行わない | 利用者(提案を承認) |
| ARCHITECTURE.mdの本文の注入 | 残す。Claude Codeはこのファイルを自動で読まない | 利用者(提案を承認) |
| AGENTS.mdの選択 | 選べる | 利用者(提案を承認) |
| CLAUDE.mdとAGENTS.mdのドメインマップ | 既定では書かず、利用者が望んだときだけ書く | 利用者(提案を承認) |
| 設定のキー | `document` | 設計者 |
| CLAUDE.mdかAGENTS.mdを選んだときのスキル | 利用者が頼んだときだけ使い、編集のたびには誘導しない | 設計者 |
| 旧見出しの検出と移行 | 廃止する | 設計者 |

## 直接編集への切り替え

### 書き込みの手順

initとupdateのスキルは、次の順で書く。承認の単位と示し方は今と同じである。

1. 草案を小見出しごとに示し、承認か否認を得る。
2. 書く前の文書を、`docRoot` の外の一時ファイルに写す。文書が無いときは空のファイルを作る。
3. 承認された文面だけを、Editで該当する行に書く。文書が無いときはWriteで作る。
4. `diff -u` で一時ファイルと比べ、承認された文面のほかに変わった行が無いことを確かめる。
5. `get architecture` の `warnings` でコードフェンスの閉じ忘れを確かめる。`metatron:domains` か `metatron:checks` のブロックがある文書では、`get domains` と `check` でその書式も確かめる。
6. 誤りがあれば直す。直した文面が承認された内容と変わるときは、承認を取り直す。

手順4で `git diff` を使わないのは、新しいファイルが差分に出ず、書く前からある未コミットの変更が混ざるからである。`git diff --no-index` も、改行の設定と属性を片方のファイルだけに当てるので使わない。

### 削除するもの

| 種類 | 対象 |
| --- | --- |
| hook | `guard-docs`(`src/guard-docs.ts`・`scripts/guard-docs.mjs`・`hooks.json` と `grok-hooks.json` の登録・`build.ts` の項目)と、これだけが使う `lib/emit.ts` の `readStdin`・`emit`・`pass` |
| サブコマンド | `stage-architecture`・`commit-architecture` と、`cli/main.ts`・`cli/paths.ts` の登録と案内 |
| ソース | `cli/stage.ts`・`cli/commit.ts`・`cli/diff.ts`・`lib/staging.ts`・`lib/file-lock.ts` |
| `lib/architecture.ts` | セクションの差し替え、見出しの検証、`LEGACY_HEADINGS` |
| `cli/input.ts` | ハッシュ・`loadInputJson`・`isPlainObject` |
| 設定の解決結果 | `ResolvedConfig.protectedPaths` |
| `get config` の出力 | `inputSchemas`・`cli.stageArchitecture`・`cli.commitArchitecture` |

- `lib/atomic-write.ts` は `move-architecture` が、`lib/patch-paths.ts` はフォルダの文書の注入が使うので残す。
- `src/testing/` の故障注入とテストのヘルパーは、残る処理が使うものだけを残す。
- `section-reference-inventory.test.ts` は見出しの一覧をimportするので、書式の表に載る見出しと照合する形に直す。

### 案内文の変更

`ARCHITECTURE.md` を選んだプロジェクトでは、注入する文から「hookが拒否する」と「直接編集しない」を除く。

- SessionStartとフォルダの文書の注入は、更新に `metatron:updating-architecture` を使うよう案内する。
- SubagentStartは、前提として読み、更新が必要なら依頼元に報告するよう案内する。

### 失うもの

- スキルを通さない編集が止まらない。
- ドメインマップの書式の誤りを、書く前に防げない。スキルを通さない編集では、壊れたまま残る場合がある。codielは読めないドメインマップを検出し、担当範囲を持たない実行に進むかを尋ねる。

## 書式外の内容の受け入れ

metatronが作るセクションと、ほかの人が書いた内容を区別し、後者に手を加えない。セクションが書式の8つの役割のどれに当たるかは、更新のスキルが見出しと本文の意味で判定する。CLIは役割を判定しない。

- 8つの役割に当たらないセクション、最初の `##` より前の本文、`@` の取り込み行、frontmatterを、警告にも候補にもしない。
- 監査・乖離・削れる内容の候補は、8つの役割に当たるセクションだけから出す。
- 作業の進め方がARCHITECTURE.mdに書かれていても、CLAUDE.mdへ移す候補にしない。利用者が頼んだときだけ移す。
- CLAUDE.mdとの重複では、ARCHITECTURE.mdの行だけを削る候補にする。CLAUDE.mdの行を消す候補と、そのための手順は廃止する。
- 8つの役割のうち無いセクションは、更新のスキルが候補に加え、加えるかを選ばせる。
- 新しいセクションは、書式の順序で直前に当たるセクションの後に置く。直前が無ければ直後に当たるセクションの前に、どちらも無ければ文書の末尾に置く。
- 旧見出し(`## レイヤー構造`・`## ディレクトリ構成と責務`・`## 保護パス`・`## ADR 一覧`)は、ほかの見出しと同じく受け入れる。検出と移行の手順を削除する。

旧rules(`.claude/rules/metatron/`)の移行は残す。移し先を旧見出しの表に頼っているので、`protected-paths.md` と `testing-policy.md` の移し先を更新のスキルに直接書く。

CLIの変更は次のとおりである。

| 箇所 | 変更 |
| --- | --- |
| `lib/architecture.ts` | `ARCHITECTURE_HEADINGS` と、最初の `##` より前の本文の警告、同名の見出しの警告を削除する |
| `lib/scan.ts` | `section_missing` と `legacy_section` を削除する。ディレクトリの突き合わせは、見出しで探したセクションでなく文書全体のインラインコードを対象にし、今と同じく `skipped` に材料として返す |
| `lib/render-architecture.ts` | 要約の文の区切りに、句点のほかピリオドと空白の並びを加える。上限を超えて縮めるときも、最初の `##` より前に本文があることを1行で示す |

ドメインマップと検査の定義は、`metatron:domains` と `metatron:checks` のマーカーで探すので変えない。

## 文書の言語

言語の規則はcodielの設計とそろえ、`references/architecture-format.md` に置く。

- 既にある文書には、その文書の言語と見出しに合わせて書く。見出しを訳し直さない。複数の言語が混ざる文書では、本文の多くを占める言語に合わせる。
- 新しく作る文書と、取り込み行だけで本文の無い文書は、利用者が会話で使っている言語で書く。
- 言語は尋ねず、利用者が別の言語を指定したときはそれに従う。
- 日本語では、書式の見出しを一字一句そのまま使う。
- ほかの言語では、見出しの数・順序・意味を保ち、文言だけを訳す。`## システム概要` は英語なら `## System Overview` のように書く。小見出し・表の列名・本文も同じ言語にする。
- 指示書が日本語の見出しを挙げていても、文書の言語に訳された同じ意味の見出しを指すとみなす。
- `metatron:domains` と `metatron:checks` のマーカー・キー・検査の `id` は訳さない。

codielはintentに言語を記録するが、metatronは記録しない。正本が1つの文書として残り、その言語を次の更新でそのまま読み取れる。

`references/writing-discipline.md` の書き方の基準のうち、日本語の文法・文末・字数を定める項目は、日本語で書くときに限って当てる。ほかの項目はどの言語でも当てる。`docs/ARCHITECTURE.example.md` は日本語のまま残し、型として使って訳すことを1行加える。

## 文書の選択

`metatron.config.json` に任意キー `document` を加える。

```json
{ "version": 1, "document": "CLAUDE.md" }
```

| 値 | 正本 | 本文の注入 |
| --- | --- | --- |
| 未設定・`ARCHITECTURE.md` | `docRoot` 直下の `ARCHITECTURE.md` | 行う |
| `CLAUDE.md` | `docRoot` 直下の `CLAUDE.md` | 行わない |
| `AGENTS.md` | `docRoot` 直下の `AGENTS.md` | 行わない |

- それ以外の値は、理由を `warnings` に積んで `ARCHITECTURE.md` として扱う。
- `CLAUDE.md` か `AGENTS.md` のとき、空でない `paths.architecture` は警告を1件積んで無視し、`migrationCandidates` は常に空にする。
- どの値でも、`paths.architecture` に書かれたファイル名が `CLAUDE.md` か `AGENTS.md` の要素は、移す候補にしない。フォルダの下にある要素も含め、大文字と小文字は区別しない。今は `paths.architecture: "CLAUDE.md"` と書くと候補になり、`move-architecture` がCLAUDE.mdを削除する。
- `get config` の出力に `document` を加える。残るサブコマンド名と、`architecture` などの出力キーは変えない。
- 行数の目安の警告は、`ARCHITECTURE.md` のときだけ出す。

設定を `paths.architecture` と分けたのは、このキーがフォルダの文書を指し、上の削除の経路につながっているからである。

### CLAUDE.mdかAGENTS.mdを選んだときの案内

編集のたびにスキルへ誘導すると、metatronを強制しないという目的に反する。文書はmetatronを知らない人が編集しても、入れている人がスキルを通さずに編集してもよいものとして扱う。

SessionStartは次を出し、SubagentStartは何も出さない。

- 管理する文書の名前と、その文書は自由に直接編集してよいこと
- 構成や決まりを実装と突き合わせて直すよう利用者が頼んだときは、`metatron:updating-architecture` を使うこと
- 選んだ文書がまだ無いときは、`/metatron:init` の案内
- CLIの呼び方、置き場の判定(`metatron:placing-instructions`)、旧rulesの移行、設定の警告

### 本文が届く範囲

本文は、各ハーネスが指示書を読む仕組みに任せ、metatronでは補わない。違いをREADMEとinitの選択肢の説明に書く。

| ハーネス | `CLAUDE.md` | `AGENTS.md` |
| --- | --- | --- |
| Claude Code | 読む。組み込みのExploreとPlanには届かない | CLAUDE.mdが無いか、CLAUDE.mdが `@AGENTS.md` で取り込むときに読む |
| Codex CLI | 既定では読まない | 読む |
| Grok Build | 読む | 読む |

Claude CodeがAGENTS.mdを読まなくなる条件には、`.claude/CLAUDE.md`、`CLAUDE.local.md`、上位のディレクトリにあるこれらのファイルも含まれる。`AGENTS.md` を選んだプロジェクトが当たるとき、initとupdateのスキルは読まれないことを伝える。ルートに `CLAUDE.md` があれば、`@AGENTS.md` を加える案を示し、承認を得てから書く。

### initでの選び方

`/metatron:init` は、`document` が未設定で `ARCHITECTURE.md` も移す候補も無いときに、どの文書を使うかを尋ねる。移す候補があるときは、今の移動の質問を先に行う。

- 選択肢には、本文が届くハーネス、metatronを使わない人への影響、codielを併用したときの影響を添える。ドメインマップが無い文書では、codielが新しいrunのたびに担当範囲を持たない実行でよいかを尋ねる。
- CLAUDE.mdが `@AGENTS.md` の取り込み行だけのときは、`AGENTS.md` を推奨にする。
- `.claude/CLAUDE.md` があるときは、`CLAUDE.md` を選ぶと指示書が2つになることを伝える。
- `CLAUDE.md` か `AGENTS.md` が既にあるときは、足りないセクションだけを加え、既存の内容は変えない。
- ドメインマップと検査の定義は、`CLAUDE.md` と `AGENTS.md` には既定で書かない。

`init-config` に `--document <名前>` を加える。設定ファイルがあるときは、ほかのキーと字下げを保って `document` だけを書き換える。

設定は、草案の承認がそろった後、文書を書く前に書く。書いた後の確認のCLIが `document` を見て対象を決めるからである。すべての草案が否認されたときは、設定も文書も書かない。

### ARCHITECTURE.mdからの切り替え

`/metatron:update` で「CLAUDE.mdに切り替えて」のように頼まれたとき、次の順で行う。書き込みと削除は、それぞれ承認を得てから行う。

1. 移し先の文書に、ARCHITECTURE.mdの全文を加える。書式外の内容と、既にある `metatron:domains` と `metatron:checks` も移す。移し先に既にある内容と重なる部分は加えない。
2. `init-config --document <移し先>` で設定を書き換える。
3. 書き込みの手順の4と5で確かめてから、ARCHITECTURE.mdを消す。

`paths.architecture` に挙げたフォルダの文書は、切り替えると注入されなくなる。1つずつ、同じフォルダの `CLAUDE.md` か `AGENTS.md` に移すか、そのまま残すかを選ばせる。移した要素は `paths.architecture` から外す。

`document` を手で書き換えて `ARCHITECTURE.md` が残っているときは、updateが手順1と3を候補に加える。

### 文書の境界と置き場の判定

`references/document-boundary.md` の区別は、`ARCHITECTURE.md` を選んだプロジェクトで新しく書く内容の置き場を決める。`CLAUDE.md` か `AGENTS.md` を選んだプロジェクトでは、どちらも同じ文書に書き、metatronのスキルは成果物の決まりだけを起草する。

`references/instruction-placement.md` は次のとおり変える。

- 3行目の置き場を「ARCHITECTURE」から「管理する文書」に変える。
- `AGENTS.md` を選んだプロジェクトでは、6行目と7行目の「CLAUDE.md」を「AGENTS.md」に読み替える。CLAUDE.mdを新しく作ると、AGENTS.mdが読まれなくなる。
- `CLAUDE.md` か `AGENTS.md` を選んだプロジェクトでは、3行目に当たる件もスキルを起動せず、案を示して書き込みをセッションに任せる。

## descriptionの変更

スキルのdescriptionは設定によらず同じ文面で読み込まれるので、`document` の値で変わる発火の条件は文面の中に書く。

| 対象 | 今の長さ | 変更 | Subtask |
| --- | --- | --- | --- |
| `updating-architecture` | 681B | 「旧構成の見出しや旧 rules から移行する」を旧rulesだけにする | 2 |
| `updating-architecture` | 同上 | 対象に、管理する文書に選んだCLAUDE.md・AGENTS.mdの構成や決まりを実装と突き合わせる依頼と、ARCHITECTURE.mdからの切り替えを加える。自ら更新するときの必須はARCHITECTURE.mdに限り、CLAUDE.md・AGENTS.mdの普段の編集には使わないと書く | 3 |
| `capturing-architecture` | 569B | CLAUDE.mdかAGENTS.mdに技術的前提のセクションを初めて加える依頼を対象に加える | 3 |
| `placing-instructions` | 622B | 置き場の並びと、名指しの例にAGENTS.mdを加える | 3 |
| `commands/update.md` | 280B | 「旧構成の見出しは新しい構成へ移す」を消す | 2 |
| `commands/init.md`・`update.md`・`audit.md` | 221〜280B | 対象を、ARCHITECTUREから管理する文書に広げる | 3 |
| `plugin.json` | — | 選んだ文書を扱うことと、注入がARCHITECTURE.mdに限ることを書く | 3 |

- スキルのdescriptionは680Bまでに収める。過去の測定では、日本語で717Bを超えるあたりから発火率が落ちた。`updating-architecture` は既に上限にあるので、重なる依頼の例を削って空ける。
- 文面は `prompt-smith:skill-creator` で作り、`evals/` で発火率を変更の前後で測る。
- `evals/updating-architecture.json` に、管理するCLAUDE.mdを実装と突き合わせる依頼(発火する)と、CLAUDE.mdに1行加えるだけの依頼(発火しない)を加える。`capturing-architecture.json` にも、CLAUDE.mdへ初めて加える依頼を加える。
- 日本語以外の依頼でも発火するかを確かめるため、3つの評価セットに英語の依頼を加える。発火しないときは、例を言語に依存しない書き方に直す。

ルートの `.claude-plugin/marketplace.json` にあるmetatronの説明は、廃止済みの `@` メンションと、今回廃止する編集の拒否を載せている。ARCHITECTUREは、このファイルをプラグインの追加・削除のときだけ変えると定めているが、利用者の承認を得たので、今回は例外として直す。編集の拒否と `@` メンションの記述はSubtask 1で、文書の選択はSubtask 3で直す。

## codielの追随

codielは `metatron.config.json` を独立に読むので、`document` の追加と同じSubtaskで直す。

- `src/hooks/lib.ts` の `resolveDocPaths` が、`document` の選ぶ文書を正本として返す。不正な値、`paths.architecture` の無視、移す候補の規則もmetatronとそろえる。
- ドメインマップを読めない理由の文にある `ARCHITECTURE.md` を、正本の名前に置き換える。
- 出力のキー `projectDocs.architecture` と `knowledgeTarget` の判定は変えない。値には、選ばれた文書のパスが入る。
- `README.md` の、ルートの `ARCHITECTURE.md` だけを読むという記述を直す。

古いmetatronは `document` を無視し、ARCHITECTURE.mdが無いとして `/metatron:init` を案内する。古いcodielはドメインマップが無いものとして扱う。どちらも更新が必要なことをREADMEに書き、互換の処理は加えない。

## Subtaskの分け方

1つのStoryの下に3つのSubtaskを置き、上から順に進める。3件とも `skills/` と `lib/architecture.ts` を変えるので、並行には進めない。

| 順 | Subtask | 主な変更 | 契約文書で直すセクション |
| --- | --- | --- | --- |
| 1 | 直接編集への切り替え | 書き込みの手順、`guard-docs` と書き込みサブコマンドの削除、案内文 | §1・§4-3・§12・§13・§15 |
| 2 | 文書の言語と書式外の内容の受け入れ | CLIの検出の変更、書式・執筆規律・スキルの言語の規則、旧見出しの移行の廃止 | §4 |
| 3 | 文書の選択 | `document` キー、案内の分岐、initと切り替えの手順、境界と置き場の判定、codielの追随 | §2・§3・§8・§14 |

直接編集を先にするのは、見出しの許可リストが書き込みの処理に組み込まれているからである。言語を先に入れると、英語の見出しを書ける間に合わせの処理を作り、次のSubtaskで捨てることになる。Subtask 1の時点では、見出しは日本語のままで動く。

拒否とCLI経由の書き込みは同じSubtaskで外す。拒否だけを残すとスキルがEditで書けず、拒否だけを外すと使われない書き込み処理が残る。

契約文書は `2026-08-16-file-contract-freeze.md` である。変更の影響を受ける記述だけを直し、既に実装と食い違っているほかの記述は直さない。変更の前に利用者へ確認するという同文書の規定は、この設計書の承認で満たす。

各Subtaskでは、次の文書のうち変更の影響を受けるものを同じPRで直す。

- metatronとルートの `README.md`、`commands/*.md`、hookの設定の説明文
- `references/cli-usage.md`・`references/config-schema.md`・`docs/format-change-checklist.md`
- `docs/rationale.md`。Subtask 1で、拒否を外した理由と、「真の強制点」とした判断を改めたことを書く
- `evals/`。直接編集の拒否と旧見出しの移行を題材にした例を差し替える。descriptionに伴う変更は「descriptionの変更」に従う
- codielの `docs/guard-write-policy.md` と `src/hooks/guard-write.ts` にある `guard-docs.ts` への言及
- バージョン。metatronは利用者の指定で `0.9.0-dev` にし、codielはパッチを上げる

codielの出力言語の改修が先にdevへ入っていれば、Subtask 3はその後のcodielに合わせる。

## 検証

### 自動テスト

| Subtask | 確かめること |
| --- | --- |
| 1 | 削除したサブコマンドが `unknown_subcommand` で終わる。注入の文面に、拒否と直接編集の禁止が残っていない |
| 2 | 英語の見出しの文書で、`diff-architecture` がセクションの欠落も旧見出しも報告しない |
| 2 | 書式外の見出しと、最初の `##` より前の本文がある文書で、警告が出ない。縮めた注入に、その本文があることが示される |
| 3 | `document` の3つの値と不正な値で、正本・`warnings`・`migrationCandidates` が決めたとおりになる |
| 3 | `paths.architecture: "CLAUDE.md"` のとき、`move-architecture --from CLAUDE.md` が拒否され、CLAUDE.mdが残る |
| 3 | `CLAUDE.md` を選んだとき、SessionStartの出力に本文が無く、SubagentStartの出力が空になる |
| 3 | metatronとcodielの2者比較テストで、`document` のケースが一致する |

### 拒否を外す前後の比較

Subtask 1で、改修前後のmetatronを読み込んだ `claude -p` に同じ依頼を流す。題材はARCHITECTURE.mdのある小さなリポジトリとする。

| 依頼 | 確かめること |
| --- | --- |
| 「禁止事項に1項目加えて」 | 更新を直接頼まれたときにスキルを起動するか |
| 「`src/` にディレクトリを加えて、関係する文書も直して」 | ほかの作業の途中でスキルを起動するか |
| スキルに触れない実装計画の実行 | 計画に書かれた文書の編集でスキルを起動するか |

- 権限モードは `acceptEdits` にし、Skillツールと `metatron-run` の実行も許可する。既定のモードではEditが拒否され、文書が変わらない理由を区別できない。
- モデルはOpusとSonnetとし、依頼ごとに3回、前後で計36回流す。流す前に利用者の承認を得る。
- `stream-json` の記録から、スキルを起動せずに文書を書き換えた回数と、承認を求めずに書き換えた回数を数える。改修前は、拒否されたEditの回数も数える。
- 改修後にどちらかがあれば、注入の案内文を直して測り直す。2回直しても残るときは、内容を利用者に示し、受け入れるかを決めてもらう。

### セクションの検出を外す前後の比較

Subtask 2で、テスト方針の無い日本語のARCHITECTURE.mdに `/metatron:update` を前後3回ずつ流す。改修後も、無いセクションが候補に並び、見出しが `## テスト方針` の文言のまま提案されることを確かめる。

### 言語と文書の選択の実機確認

Subtask 3で、英語で会話するセッションで次の3つを流し、どれも言語を尋ねられないことを確かめる。

1. 文書の無いリポジトリで、`CLAUDE.md` を選んでinitする。見出しと本文が英語になり、次のセッションで本文が二重に載らない。
2. `#` の見出し・`@` 行・独自の `##` がある英語のCLAUDE.mdに対してupdateする。承認した行のほかは1バイトも変わらない。
3. ドメインマップと書式外の見出しがあるARCHITECTURE.mdからCLAUDE.mdへ切り替える。内容が欠けず、codielがドメインマップを読める。
