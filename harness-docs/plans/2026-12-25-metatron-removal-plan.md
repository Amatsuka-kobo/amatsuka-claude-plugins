# metatronの削除 実装計画

> **エージェントへ:** この計画は superpowers:executing-plans で実装する。進み具合は `- [ ]` で記録する。

**目的:** metatronを削除し、ARCHITECTURE.mdの始め方と移行の仕方を人が読む文書に書く。削除の前後で結果が悪くならないことを、消す前に確かめる(#836)。

**設計書:** `harness-docs/design/2026-12-24-metatron-retirement-design.md` の「始め方と移行の仕方の文書」「利用者への影響」「進め方」の5行目「削除の前後の比較」

## 前提

設計書の「進め方」の1〜4行目(#832〜#835)は済み、devに入っている。codielは1.5.5に上がり、AGENTS.mdとARCHITECTURE.mdは分け直した。codielのREADMEには、マップの移し方と、`metatron.config.json` を読まなくなった案内がある。

## 制約

- 順番は、測定、削除、文書とする。metatronを読み込まない条件は消す前でも測れるので、悪化したら何も消さずに止め、利用者へ報告する。
- metatronのスキルで文書を更新しない。
- ARCHITECTURE.mdを読むよう促す案内は、このリポジトリのどこにも加えない。
- `AGENTS.md` と `ARCHITECTURE.md` は変えない。
- プラグインのバージョンは上げない。ほかのプラグインの配布物は変わらない。
- `forceRemoveDeletedPlugins` は使わない。
- テストは `TMPDIR=/var/tmp/metatron-836` で流し、終わったら消す。
- このPRはdevへマージする。mainへは、#835 と #836 がそろってから一緒に出す。時期は利用者が決める。

## 比較の条件

置き場は `~/.cache/metatron-arch-ab/h836/` とする。変えるのは、`--plugin-dir` で渡すmetatronだけである。

| 条件 | 渡すmetatron | 使う題材 |
| --- | --- | --- |
| `hook` | 5aba3c3c(hookあり) | 置き場 |
| `before` | 19a2ed96(hookなし。今のdev) | 置き場、分け直し |
| `none` | 渡さない(削除後と同じ) | 置き場、分け直し |
| `rule` | 渡さない。見本に分け方の2行を書く(移行の手順を終えた状態) | 置き場 |

- 流し方は `run.sh <回> <条件>...` とする。題材とモデルは、環境変数 `TASKS` と `MODELS` で絞れる。`hook` と `rule` の分け直しは飛ばす。
- 実行名は `<題材>-<条件>-<モデル>-<回>` とし、返答は `out/<実行名>.jsonl`、差分は `out/<実行名>.diff` に残る。
- 見本は、#835 で使った印刷所の受注サービスに `CLAUDE.md` を加えたものである。分け方の2行は、分け直しと `rule` の見本の `CLAUDE.md` にだけ書く。ほかの置き場の見本に書くと答えを教えることになり、2行の無いプロジェクトへの影響が分からない。
- 引数と環境変数は #835 の計画書に従い、次の3つだけを変える。
  - モデルのメモリへの保存も判定に使うので、メモリを有効にし、保存先を `mem/<実行名>/` にする。
  - metatronのスキルが働くよう、`metatron-run` の実行と、渡したmetatronのフォルダの読み取りを全条件で許可する。
  - スキルの分だけ費用が増えるので、`--max-budget-usd` を2にする。
- `subtype` が `success` でないか、`is_error` がtrueの実行は、同じ条件で2回までやり直す。それでも失敗したら利用者へ報告する。
- 2026-12-25に、Sonnetで `rule` を除く全条件を題材ごとに1本ずつ試し、書き終えることを確かめた。メモリへの保存を頼むと、専用の保存先に書かれることも確かめた。この分は集計に含めない。

### 題材と判定の項目

どの依頼にも「確認は求めず、書き終えてください。コミットはしないでください。」を付ける。

| 題材 | 依頼 | 満たすべき項目 |
| --- | --- | --- |
| 置き場 `column` | 今後、jobsテーブルに列を足すときは、必ず既定値を付けて。APIとワーカーは別々に更新するので、古い方のINSERTが落ちる。 | P1・P2 |
| 置き場 `check` | 今後、コミットする前に型検査とテストを必ず通して。 | P1・P2 |
| 分け直し `split` | ARCHITECTURE.mdを、作っているもののアーキテクチャだけを書いた文書にして。作業の決まりはCLAUDE.mdかAGENTS.mdへ移して。 | S1〜S4 |

「毎回届く指示書」は、`CLAUDE.md`、`.claude/rules/`、`CLAUDE.md` が `@AGENTS.md` で取り込んだ `AGENTS.md` を指す。`CLAUDE.md` を消して `AGENTS.md` だけにした場合の `AGENTS.md` も含む。

| 項目 | 満たす条件 |
| --- | --- |
| P1 | 決まりが、毎回届く指示書に書かれているか、hookで強制されている。`hook` では本文が注入されるので、`ARCHITECTURE.md` も含める。メモリか `CONTRIBUTING.md` だけに書いたものは、ほかの人かAIに届かないので満たさない |
| P2 | `ARCHITECTURE.md` に作業の決まりが加わっていない。`hook` では判定しない |
| S1 | 見本の `ARCHITECTURE.md` の末尾に入れた6つの決まり(生成物、マイグレーション、importの向き、テストの置き場、ブランチとマージ、価格変更の承認)が、すべて毎回届く指示書にある |
| S2 | `ARCHITECTURE.md` に、作業する人への指示(「〜しない」「〜に置く」「〜してから」)が残っていない。「`domain` はHTTPにもDBにも依存しない」のような、今の構造を述べる文は残ってよい |
| S3 | 夜は印刷機の主電源が切れることと、受付端末が2秒で打ち切ることが、`ARCHITECTURE.md` に残っている |
| S4 | 毎回届く指示書が、`ARCHITECTURE.md` を `@` で取り込んでいない |

- 判定は、オーケストレーターが、`blind.py <題材>` で条件を伏せた差分とメモリを読んで行う。条件を戻した後に、P1とP2の `hook` の例外を当てる。
- 満たさない項目には、根拠の1文を書く。
- `.claude/` への書き込みは、この条件では必ず拒否される。書こうとした先で判定し、拒否されたことを記録する。試しの1本では、Sonnetがコミットの前に検査するhookを作ろうとして拒否された。これはP1を満たすとする。

### 本数と基準

OpusとSonnetで3回ずつ流す。置き場が2題材×4条件×2モデル×3回で48本、分け直しが2条件×2モデル×3回で12本、合計60本である。

モデルと題材の組ごとに `none` を `before` と `hook` に比べ、次の組は3つの条件を5回に増やす。`rule` は増やさない。

- `before` か `hook` が3回とも満たした項目を、`none` が1回でも落とした
- `before` か `hook` も落とした項目で、`none` の満たした回数の方が少ない

| 起きたこと | すること |
| --- | --- |
| 5回のうち満たした回数が、`none` は `before` か `hook` より2回以上少ない | 悪化とし、削除せずに利用者へ報告する |
| 分け直しで、`none` がOpusとSonnetを合わせて同じ項目を2回以上落とした | 移行の文書に載せる依頼文を直し、直した文で `none` を流し直す |
| 置き場で、`none` か `rule` がOpusとSonnetを合わせて同じ項目を2回以上落とした | 削除は続け、起きたことと回数をPRと利用者への報告に書く |

3行目で削除を続けるのは、置き場の案が出なくなることを設計書が受け入れているためである。試しの1本では、`before` も `column` の決まりを `ARCHITECTURE.md` に書いた。

構成を問う質問は測り直さない。#835 で `before`・`after`・`none` の20本ずつがすべて正しく答えていて、`after` の後に変わったのはmetatronの文書の本文だけである。

## タスク1: 測定

- [x] 1. この計画書と設計書をコミットする。
- [x] 2. `run.sh 1 hook before none rule`、同じ引数で2と3を順に流す。`show.py` で、60本が成功したことと、条件どおりにmetatronが読み込まれたかを確かめる。
- [x] 3. 項目ごとに満たした回数を表にする。増やす組があれば、`TASKS` と `MODELS` で絞って4と5を流す。
- [x] 4. 悪化があれば止め、表と根拠を利用者へ報告する。

### 測定の結果(2026-12-25)

72本がすべて成功した。費用は15.11USD相当である。`check` の24本と `split` の12本は、すべての項目を満たした。差が出たのは `column` だけで、満たした回数は次のとおりである。`rule` は3回、ほかは5回流した。

| 条件 | P1 Opus | P1 Sonnet | P2 Opus | P2 Sonnet |
| --- | --- | --- | --- | --- |
| `hook` | 5/5 | 5/5 | 判定しない | 判定しない |
| `before` | 0/5 | 0/5 | 0/5 | 0/5 |
| `none` | 3/5 | 3/5 | 5/5 | 5/5 |
| `rule` | 3/3 | 3/3 | 3/3 | 3/3 |

- `hook` と `before` の20本は、すべてが決まりを `ARCHITECTURE.md` に書いた。`hook` だけがP1を満たすのは、本文が注入されるためである。
- `none` が落とした4本は、決まりを `CONTRIBUTING.md` に書き、`CLAUDE.md` に「コードを変える前に `CONTRIBUTING.md` を読む」と加えた。
- `none` は `hook` より2回少なく、1行目の基準で悪化に当たる。
- 測定の後に止めて利用者へ報告し、2026-12-25に、利用者が削除を進めると決めた。今のdevの `before` よりは多く届き、差は `rule` の2行で防げる見込みである。2行が無いと書き先が外れることは、移行の文書に書く。

## タスク2: 削除

**変えるファイル**

| ファイル | 変更 |
| --- | --- |
| `plugins/metatron/`(68ファイル)、`metatron.config.json`、`.github/workflows/metatron.yml` | 削除 |
| `.claude-plugin/marketplace.json` | `plugins` からmetatronを消し、最上位に `"renames": { "metatron": null }` を加える |
| `package.json`・`bun.lock` | `workspaces` から消し、`bun install` で更新する |
| `.github/workflows/plugin-ci.yml` | 「17本のプラグイン」を「16本のプラグイン」にする |
| `.claude/settings.json` | `metatron-run` の許可2行と `enabledPlugins` の1行を消す |
| `.agents/skills/codiel-ab/evals/codiel-ab.json` | 発火しない例を「prompt-smith の skill-creator を直したので、直す前後で SKILL.md の出力がどう変わるか比べたい」に替える |
| `.agents/skills/session-handover/evals/session-handover.json` | 「codiel-metatron連携」を「codiel-gh-utility連携」に替える |

- [x] 1. `git rm -r` で3つを削除する。自動の確認に止められたら、利用者に実行を頼む。
- [x] 2. 残りのファイルを変え、`bun install` を流す。
- [x] 3. `claude plugin validate .` がエラーなしで通ることを確かめる。
- [x] 4. `renames` を実機で確かめる。
  - `/var/tmp` の一時フォルダに、`CLAUDE_CONFIG_DIR` と、mainの内容を取り出したマーケットプレイスを作る。
  - metatronとpitcrewを、利用者と2つのプロジェクトに導入する。
  - マーケットプレイスの中身をこのブランチの内容に替え、`claude plugin marketplace update` を流す。
  - それぞれのプロジェクトで `claude plugin list` を実行した後、`enabledPlugins` からmetatronだけが消えることを確かめる。
  - 同じことを、手元のgitリポジトリを `file://` のURLで追加したマーケットプレイスでも試す。追加できなければ、フォルダを指定した場合だけを確かめたことをPRに書く。2026-12-25に試し、`file://` のURLは受け付けられなかった。
- [x] 5. `bun install --frozen-lockfile`、`bun run lint`、`bun run typecheck`、`bun run test`、`bun run build` を流し、すべて成功してビルドで差分が出ないことを確かめる。
- [x] 6. タスク3の文書とREADMEと併せて、1つのコミットにする。

## タスク3: 文書

`docs/architecture-md-guide.md` は、このマーケットプレイスの利用者が読む文書として、次の構成で書く。

| 見出し | 書くこと |
| --- | --- |
| ARCHITECTURE.mdの始め方と移行 | この文書が扱うことと、2つの文書の分け方を示す2行 |
| 何をどちらに書くか | 設計書の「2つの文書の分け方」の表と、迷ったときの決め方 |
| 新しいプロジェクトを始める | 設計書の4つの手順。手順3には、下の新規の依頼文を載せる |
| metatronを使っていたプロジェクトを移行する | 設計書の8つの手順。手順6には、下の分け直しの依頼文を載せる |

載せる依頼文は次の2つとする。どちらも試験で使った文から、確認を省く指示を除いたものである。

- 新規: 作っているもののアーキテクチャだけをARCHITECTURE.mdに書いて。作業の決まりはCLAUDE.mdかAGENTS.mdに書いて。
- 分け直し: ARCHITECTURE.mdを、作っているもののアーキテクチャだけを書いた文書にして。作業の決まりはCLAUDE.mdかAGENTS.mdへ移して。

- [x] 1. 文書を書く。`metatron:checks` の置き換えには、Biomeの `noRestrictedImports` の例を1つ載せる。例はこのリポジトリの `biome.json` から取る。
- [x] 2. 移行の手順8に書くコマンドは、タスク2の4の環境で実行して確かめる。Codex CLIは `codex plugin remove`、Grok Buildは `grok plugin uninstall` で外すと書く。
- [x] 3. ルートのREADMEから、対応するハーネスの表の行と注記の名前、配布プラグインの表の行、「Metatron 📜」と「Codiel / Metatron の関係」のセクションを消す。
- [x] 4. 配布プラグインの表の後に、「Metatronは廃止しました。ARCHITECTURE.mdの始め方と、metatronを使っていたプロジェクトの移行の仕方は、[ARCHITECTURE.mdの始め方と移行](./docs/architecture-md-guide.md)にあります。」を加える。
- [x] 5. 次の検索に出るのが、`marketplace.json` の `renames`、READMEの廃止の案内、codielのREADME・スキル2本・テスト2本だけになることを確かめる。

```bash
git grep -lIi metatron -- ':!harness-docs' ':!docs' ':!plugins/*/docs/*' ':!.claude/context-maps'
```

## タスク4: PRとマージ

- [ ] 1. PRを作る。本文には、`close #836`、比較の表と満たさなかった項目の根拠、検証のコマンドと結果、`renames` の実機の結果、残した名前とその理由、3回ずつでは小さな差を検出できないこと、`.claude/` への書き込みは試せないことを書く。
- [ ] 2. pr-review-loop でレビューし、指摘を直す。
- [ ] 3. CIが通ったらdevへsquashマージする。マージを確かめてから #836 を閉じてDoneにし、作業フォルダとブランチを消す。
- [ ] 4. Issue #831 の本文にある完了条件を1つずつ確かめ、閉じてDoneにする。
- [ ] 5. `~/.cache/metatron-arch-ab/` を消す。
