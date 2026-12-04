# raziel 集計 CLI 設計書

新しいプラグイン `raziel` の土台として、Claude Code のセッションの記録を集計する CLI を作る。CLI は hook・スキル・エージェント・指示書について、読み込まれた量と使われた実績を JSON で返す。Issue #56(親 Story #55)の設計である。

## 1. 入れたものが使われているかを確かめる手段が無い

プラグイン・スキル・hook・指示書を増やすほど、毎セッションと毎ターンに読み込まれる量が増える。Claude Code の `/context` は今のセッションの内訳だけを示し、使われた実績をセッションをまたいで集計する機能は無い。

### 目標

- コマンドを実行したプロジェクトの記録を、期間で絞って集計できる。
- 集計の結果を、後続の Subtask(#57 の報告、#58 の衝突の検出)が読める JSON で返す。
- hook の注入は、どのプラグインが出したかまで示す。割り出せないときは、割り出せなかったことと、見分ける手がかりを示す。

### 対象外

- 報告の文面とコマンド(#57)。
- 指示の本文を集めて衝突を判定する処理(#58)。#58 は記録を自分で読み直すので、この CLI は指示書の本文を返さない。
- 無効化・削除・設定の変更。
- 記録のディレクトリ名を `CLAUDE_CODE_PROJECT_DIR_NAME` で変えた環境。出力に警告を出し、README に書く。
- ルートの外にあった worktree のうち、今は削除済みのものの記録(セクション 4)。README に書く。
- Windows のパスと CRLF。動かす環境は Linux と WSL とする。

### 失敗とみなす状態

- 出力に利用者の発言の本文、メールアドレス、アカウントの ID が入る。
- 出所を割り出せた hook の注入文の本文が、出力に入る。
- 記録を外部へ送る、または記録のファイルを書き換える。
- 同じトークンを二重に数える(セクション 7)。
- 知らない形の記録で CLI が止まる。

## 2. 記録の形は調査で確かめた

2026-12-04 に、このリポジトリの記録を jq と Python で集計した。調べたのはルートのディレクトリと、名前がルートで始まる全ディレクトリで、主要の記録 62 件、サブエージェントの記録 604 件、Claude Code 2.1.312〜2.1.336 である。設計が前提にする事実は次のとおりである。

| 項目 | 記録での残り方 |
| --- | --- |
| 記録の場所 | `<configDir>/projects/<エンコードしたパス>/<sessionId>.jsonl`。サブエージェントは `<sessionId>/subagents/` の下の `agent-<agentId>.jsonl` と同名の `.meta.json`(`agentType` を持つ)。Workflow のサブエージェントは `subagents/workflows/<wf>/` の下にある |
| worktree のセッション | worktree に入ったセッションは、記録のファイルごと worktree のパスのディレクトリへ移る。`relocated` と `worktree-state.worktreeSession.originalCwd` のレコードが付く。worktree から出ると、ルートのディレクトリへ戻る |
| hook の出力 | `attachment.type == "hook_success"`。`hookEvent`・`hookName`・`command`・`stdout`・`content`・`toolUseID` を持つ。stdout が空の実行は記録に残らないと推定する(54,571 件で stdout が空のものは 0 件) |
| hook の `command` 欄 | 未展開の `${CLAUDE_PLUGIN_ROOT}/…` の形で残る。hook 定義に `statusMessage` があると、その文言が入る。2.1.319 の一部は `command hook 1` や `command hook` のようなラベルに置き換わる |
| hook の拒否 | `attachment.type == "hook_blocking_error"`。`blockingError.blockingError`(本文)と `blockingError.command` を持つ。exit 2 の stderr で、モデルに渡る |
| 注入文の本文 | JSON の stdout なら `hookSpecificOutput.additionalContext`。JSON でない stdout は `content` にそのまま入る。`systemMessage` は利用者への表示で、`hook_system_message` として別に残る |
| 注入文のまとめ | `attachment.type == "hook_additional_context"`。`hookEvent`・`hookName`・`toolUseID`・`content`(文字列の配列)を持ち、`command` は無い。SessionStart・Stop・SubagentStart の本文は hook_success の本文と同じか、その一部である。UserPromptSubmit は hook_success が無く、ここにしか残らない。一部は `hookKinds`(例 `OfficialPluginHookText superpowers@claude-plugins-official`)を持つ |
| Stop のまとめ | `system.subtype == "stop_hook_summary"`。`hookInfos[].command` と `hookAdditionalContext[]` は添字で対応しない |
| スキルの一覧 | `attachment.type == "skill_listing"`。`isInitial`・`skillCount`・`names[]`。`skillCount` は `names` の長さと一致する |
| スキルの起動 | assistant の `tool_use` で `name == "Skill"`、`input.skill`。スラッシュ起動は user の文字列に `<command-name>/<名前></command-name>` で残り、組み込みコマンド(`/model` など)も同じ形 |
| エージェントの一覧 | `attachment.type == "agent_listing_delta"`。`isInitial`・`addedTypes[]`・`removedTypes[]`・`builtInTypes[]`。`isInitial: true` は compact の後などにセッションの途中でも出る |
| エージェントの起動 | assistant の `tool_use` で `name == "Agent"`(旧名 `Task`)、`input.subagent_type`。Workflow が起動したサブエージェントは tool_use に現れず、`.meta.json` にだけ残る |
| 指示書 | `attachment.type == "instructions"` の `files[]{path,type,content}`。`type` は `User`・`Project`・`AutoMem`。`paths` 付き rules の途中読み込みは `attachment.type == "nested_memory"` で、`content{path,type,content,isRule,globs}` を持つ。このリポジトリの記録には nested_memory が無く、形は別ディレクトリの記録 2 件で確かめた |
| トークン | assistant の `message.usage`。1 つのメッセージが content ブロックごとに複数のレコードに分かれ、同じ `message.id` と同じ usage が繰り返される(usage を持つ 30,436 レコードに対し message.id は 14,127 件)。ファイルをまたぐ message.id は 0 件 |
| advisor のトークン | top-level の usage に入らず、`usage.iterations[]` の `type == "advisor_message"` に入る |
| 保持期間 | 既定 30 日。`cleanupPeriodDays` で変えられる(公式の settings reference で確認)。2026-12-04 時点の最古の記録は 2026-11-07 |

集計に使う種類のレコードは、すべて `timestamp` を持っていた。持たないのは `relocated`・`worktree-state`・`ai-title` などのメタ系である。キーはバージョンによって増減し、`usage.iterations` を持たない usage が 16 件あった。

## 3. CLI は 1 本で、引数で期間とプロジェクトを受け取る

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/aggregate.mjs" [--days <n>] [--since <YYYY-MM-DD>] [--until <YYYY-MM-DD>] [--project <path>]
```

| 引数 | 既定 | 意味 |
| --- | --- | --- |
| `--days` | 30 | `--until` の日を含む直近 n 日。`--since` と同時に指定すると誤り |
| `--since` / `--until` | なし / 今日 | 両端の日を含む。`--since` が `--until` より後なら誤り |
| `--project` | カレントディレクトリ | 集計するプロジェクト。存在しないパスなら誤り |

- 日付の境界は実行環境のローカルの時刻帯(`Intl.DateTimeFormat().resolvedOptions().timeZone`)で解釈し、記録の `timestamp`(UTC)と比べる。例として Asia/Tokyo で 2026-12-04 に既定で実行すると、範囲は `2026-11-04T15:00:00.000Z` から `2026-12-04T14:59:59.999Z` になる。
- 既定を 30 日にしたのは、既定の保持期間と揃えるためである。
- 期間で絞る単位はレコードである。`timestamp` を持たないレコードは期間で絞らない。
- 最後の書き込み(ファイルの mtime)が期間の始まりより前のファイルは、集計に使うレコードを持たない。全体を読まず、最初の `timestamp` だけを読んで最古の記録に反映する。記録は時刻の順に追記されるからである。
- 結果は標準出力に JSON 1 つで返し、終了コードは 0 とする。記録のディレクトリが 1 つも無いときも、件数 0 の結果と警告を返す。
- 引数の誤りは `{"ok":false,"error":"invalid-args","message":"…"}`、それ以外で続けられない誤りは `{"ok":false,"error":"failed","message":"…"}` を返し、終了コードは 1 とする。
- ネットワークに接続しない。ファイルは読むだけで書かない。

## 4. 集計の範囲は、ルートで始まるディレクトリのうち cwd がプロジェクトの中にある記録とする

1. `--project` で `git rev-parse --path-format=absolute --git-common-dir` を実行し、その親をルートとする。git の外か git が無ければ、そのパスをルートとする。
2. 設定のディレクトリは `CLAUDE_CONFIG_DIR`、無ければ `~/.claude` とする。
3. `<configDir>/projects/` の下で、次のどちらかに当たるディレクトリを候補にする。エンコードは英数字以外を `-` に置き換える(実測と一致)。
   - ルートをエンコードした名前で始まる。
   - 今ある worktree のパスをエンコードした名前と一致する。worktree のパスは `git worktree list --porcelain` で得る。
4. 候補の中の主要の記録ごとに、cwd を持つ最初のレコードの `cwd` か `worktree-state.worktreeSession.originalCwd` を見る。どちらかがルートかその下、または今の worktree のパスかその下にあれば、そのファイルとサブエージェントの記録を集計に含める。
5. サブエージェントの記録は `<sessionId>/subagents/` の下を再帰的にたどって集める。

- 前方一致だけで決めないのは、兄弟のディレクトリ(`…-amatsuka-claude-plugins-codiel-ab` など)の記録を別のプロジェクトとして扱うためである。そのため、ルートの外にあって今は削除済みの worktree の記録は拾えない。2026-12-04 の時点で、30 日の範囲の message.id の約 4% がこれに当たる。
- `/tmp/…-amatsuka-claude-plugins-…-scratchpad-…` のような試験用のディレクトリは、ルートで始まらないので候補にならない。
- 同じ `sessionId` が 2 つのディレクトリにあれば 1 つのセッションとして扱い、レコードは `uuid` で重複を除く。実測では 0 件だった。
- `CLAUDE_CODE_PROJECT_DIR_NAME` が設定されていれば、`warnings` に載せる。

## 5. サブエージェントの記録は含め、主要の記録と分けて数える

サブエージェントにも hook(SubagentStart など)・スキルの一覧・指示書が注入され、トークンを使う。含めないと、委譲の多いセッションの消費を過小に示す。一方で、ルートのディレクトリでは Agent の起動 413 件のうち 236 件が chat-recorder だった。混ぜると、主要のセッションで何が起きたかが埋もれる。

そのため、セッションごとの集計項目(hook・スキルの起動・エージェントの起動・指示書・トークン)は `scope` を `main` と `subagent` に分けて返す。スキルとエージェントの一覧の和集合と、起動されなかったスキルは、両方の scope をまとめて 1 つにする。

## 6. hook の注入は hook_success と hook_blocking_error を正とし、出したプラグインを照合で割り出す

### 6.1 注入文の取り方

注入文の単位は、記録された hook の出力 1 件とする。

| 元のレコード | 注入文 |
| --- | --- |
| hook_success | stdout が JSON なら `hookSpecificOutput.additionalContext`。JSON でなく、イベントが SessionStart か UserPromptSubmit なら `content`(無ければ stdout)。それ以外は注入文なし |
| hook_blocking_error | `blockingError.blockingError` |
| hook_additional_context | `content` の各要素。同じ記録のファイルで、同じ `hookEvent` の hook_success の注入文のどれにも本文が含まれないときだけ使う。SubagentStart の hook_success と hook_additional_context は、どちらもサブエージェントの記録に残る |

- SessionStart・Stop・SubagentStart の hook_additional_context の本文は、hook_success の本文と同じか一部である。レビューで実データの全件と照らし、本文の包含で捨てても取りこぼしと二重計上が起きないことを確かめた。イベント単位で丸ごと捨てると、同じイベントに hook_success の無い hook が混ざったときに取りこぼす。
- stop_hook_summary は使わない。添字で hook と本文を対応付けられないためである。
- `systemMessage` は数えない。モデルではなく利用者に表示する文である。
- 注入文の量は、コードポイント数と UTF-8 のバイト数で数える。JavaScript の文字列の length は使わない。
- additionalContext が 10,000 字を超えると、モデルに渡るのは先頭 2,000 字とファイルのパスだけになる(公式の hooks の文書)。この CLI は記録の文字数をそのまま数え、10,000 字を超えた件数を `oversized` で返す。2026-12-04 時点の最大は 7,380 字である。
- 本文は sha256 の先頭 12 桁だけを使い、異なる本文の数を `distinctContents` で返す。`sameEveryTime` は、注入が 2 回以上あり `distinctContents` が 1 のとき true とする。
- 出力のある実行しか記録に残らないので、件数は実行回数ではない。欄の名前は `recorded` とし、何も出力しない hook は一覧に現れない。

### 6.2 出したプラグインの割り出し

照合の元は、hook の定義の一覧である。次の 3 つから作る。

- settings ファイル(`<configDir>/settings.json`、ルートの `.claude/settings.json` と `.claude/settings.local.json`)の `hooks`。出どころは `settings` とする。
- 有効なプラグイン(同じ settings ファイルの `enabledPlugins` が true のもの)の、今の導入先。
  - 導入先は `<configDir>/plugins/installed_plugins.json` の項目から選ぶ。`scope` が `project` か `local` で `projectPath` がルートのものを優先し、無ければ `scope: "user"` のものを使う。
  - `installPath` の `hooks/hooks.json` と、`.claude-plugin/plugin.json` の `hooks` を読む。`hooks` はオブジェクトのほか、ファイルのパスの文字列か、その配列のことがある。
- 同じプラグインの、キャッシュに残る古いバージョン(`installPath` の親ディレクトリの下の各バージョン)。更新で消えた hook を拾うためである。親ディレクトリの名前がプラグイン名のとき(`cache/<marketplace>/<name>/<version>` の形)だけ集める。ローカルのパスを直接指す導入先では、兄弟は無関係なディレクトリだからである。

hook_success と hook_blocking_error は、`hookEvent` と `command` を、定義のイベントと `command` または `statusMessage` に完全一致で照らす。結果は `attribution` で返す。

| `attribution` | 条件 |
| --- | --- |
| `exact` | 今の定義のうち、1 つのプラグインか settings だけに一致する |
| `ambiguous` | 今の定義で複数に一致する。`candidates` に名前を並べる |
| `inferred` | 今の定義に一致せず、古いバージョンの定義で 1 つに絞れた。または、下の本文の照合で 1 つに絞れた |
| `unknown` | どれにも当たらない |

- `command` が `/^command hook( \d+)?$/` に当たるラベルは `unknown` とする。ラベルはイベントの中の順番しか表さず、別の hook が同じ組に入り得るので、`distinctContents` と `sameEveryTime` を null にする。
- hook_additional_context はコマンドを持たないので、次の順で推定する。
  1. `hookKinds` に `<plugin>@<marketplace>` の形の名前があれば、それとする。
  2. 本文を有効なプラグインのファイルと照らす。照らす先は、各プラグインの今のバージョンと古いバージョンの下のテキストファイル(`.mjs`・`.js`・`.cjs`・`.ts`・`.sh`・`.py`・`.md`・`.json`、1 ファイル 1MB まで)である。hook の定義を持たないプラグインも照らす。genshijin のように、定義の場所が一覧の外にあるプラグインを拾うためである。
     - 本文の最初の行を、括弧・引用符・空白・句読点で区間に切り、6 コードポイント以上の区間を長い順に照らす。例として「原始人モード有効 (通常)。」は「原始人モード有効」(8 コードポイント)で照らす。実行時に文字列を連結して組み立てる注入文も、固定の部分で当たる。
     - 区間を含むプラグインが 1 つだけなら、それとする。
     - 複数に当たったら、以後の短い区間はその中だけで照らす。短い区間は一般的な語になりやすく、別のプラグインに当たって誤って 1 つに決まるのを防ぐためである。最後まで 1 つに絞れなければ `ambiguous` とし、候補を返す。
  3. どれにも当たらなければ `unknown` とする。
- 本文でしか見分けられない注入文(hook_additional_context 由来)が `unknown` か `ambiguous` になったときは、本文の先頭 40 コードポイントを `excerpt` で返す。本文の先頭を出力に載せるのは、利用者の判断(2026-12-04)による。
- `ambiguous` になった注入文は、上の 2 の照合を候補のプラグインの中だけで行い、1 つに絞れたら `inferred` にする。
- 照合は今の設定とキャッシュで行うので、キャッシュからも消えたプラグインの hook は `unknown` になる。報告の側でそう注記する。
- 2026-12-04 にこのリポジトリの記録(既定の 30 日)で試すと、UserPromptSubmit の注入 2,645 件はすべて `inferred` になった。`unknown` に残ったのは 2.1.319 のラベルと、更新で消えた metatron の SubagentStart の hook(525 件)である。

## 7. トークンは message.id で重複を除き、主要・サブエージェント・advisor を分ける

- assistant レコードの usage は、プロジェクト全体で `message.id` ごとに 1 回だけ数える。
- `message.model == "<synthetic>"` は除く。
- Agent ツールの結果の `toolUseResult.usage` と `totalTokens` は数えない。サブエージェントの記録の usage と同じトークンだからである。
- advisor の分は `usage.iterations[]` の `type == "advisor_message"` から数え、別の欄に返す。
- 数えるのは `input_tokens`・`output_tokens`・`cache_creation_input_tokens`・`cache_read_input_tokens` の 4 つである。

## 8. スキルとエージェントは一覧と起動を別に数える

- スキルの一覧: 期間内の skill_listing の `names` の和集合と、`isInitial: true` の skill_listing の `skillCount` の最大値。
- スキルの起動: `Skill` の tool_use の `input.skill` と、スラッシュ起動の名前を、記録のままの表記で数える。スラッシュ起動は、先頭の `/` を除いた名前が一覧にあるものだけを数え、組み込みコマンドを除く。
- 起動されなかったスキル: 一覧の和集合から、どちらかの scope で起動された名前を除いたもの。一覧に無い名前の起動は、起動の数には入れる。
- エージェントの一覧: セッションごとに、記録の出現順で agent_listing_delta を当てる。`isInitial: true` が来たら一覧を作り直し、それ以外は `addedTypes` を足して `removedTypes` を除く。これに `builtInTypes` を加え、期間内の全セッションの和集合を返す。
- エージェントの起動: 主要の記録の `Agent` と `Task` の tool_use の `input.subagent_type`。無ければ `general-purpose` とする。Workflow が起動したものは、`.meta.json` の `agentType` で別に数える。

## 9. 指示書はルートからの相対パスごとに、読み込みの回数とサイズを返す

- `instructions` の `files[]` と `nested_memory` を、パスごとにまとめる。
- パスがルートか worktree のパスの下にあれば、ルートからの相対パスに直してまとめる。同じ CLAUDE.md が worktree ごとに分かれないようにするためである。それ以外は絶対パスのまま返す。
- 返すのは、パス・種別(`files[].type` か `content.type` の値をそのまま)・`paths` 付きの rules かどうか(`isRule`)・読み込まれたセッションの数・最後に読み込まれたときの文字数と UTF-8 のバイト数である。「最後」は記録の `timestamp` の順で決める。
- nested_memory の量は、frontmatter を除いた `content.content` で数える。
- 本文は返さない。

## 10. 知らない形の記録は読み飛ばし、理由ごとに数える

読み飛ばしの件数は `skipped` で、次の 3 つに分けて返す。

| 欄 | 数えるもの |
| --- | --- |
| `unparseableLines` | JSON として読めない行。書き込み途中の記録の最後の行も含む |
| `malformedRecords` | この CLI が読む種類のレコードのうち、必要なキーの型が合わないもの。種類ごとに数える |
| `unknownTypes` | 最上位の `type` か `attachment.type` が、2026-12-04 の調査で見た種類の一覧に無いもの。種類の名前ごとに数える |

- 読む種類と必要なキーは、セクション 6〜9 で挙げたものである。必要なキーの一覧は実装の型定義に置き、テストで固定する。
- `unknownTypes` で、記録の形が変わったことに気づけるようにする。一覧に無い種類を数えるだけで、集計には使わない。

## 11. 出力の JSON

```json
{
  "ok": true,
  "range": { "since": "2026-11-04T15:00:00.000Z", "until": "2026-12-04T14:59:59.999Z", "timezone": "Asia/Tokyo" },
  "project": { "root": "/abs/root", "recordDirs": ["…"] },
  "retention": { "cleanupPeriodDays": 30, "oldestRecord": "2026-11-07T13:06:39.000Z", "rangeStartsBeforeOldest": true },
  "sessions": { "count": 12, "subagentFiles": 40 },
  "skipped": { "unparseableLines": 0, "malformedRecords": { "hook_success": 0 }, "unknownTypes": { "attachment:foo": 3 } },
  "warnings": [],
  "hooks": [
    {
      "scope": "main",
      "event": "UserPromptSubmit",
      "record": "hook_additional_context",
      "command": null,
      "source": { "kind": "plugin", "name": "native-japanese", "attribution": "inferred", "candidates": [] },
      "excerpt": null,
      "recorded": 56, "chars": 15260, "bytes": 40000, "oversized": 0,
      "distinctContents": 1, "sameEveryTime": true
    }
  ],
  "skills": {
    "listedMax": 131,
    "listed": ["…"],
    "invoked": [{ "scope": "main", "name": "better-agentics:orchestration", "count": 4 }],
    "neverInvoked": ["…"]
  },
  "agents": {
    "listed": ["…"],
    "invoked": [{ "scope": "main", "via": "tool_use", "type": "general-explorer", "count": 1 }]
  },
  "instructions": [
    { "scope": "main", "path": "CLAUDE.md", "kind": "Project", "isRule": false, "sessions": 12, "chars": 2400, "bytes": 6000 }
  ],
  "tokens": [
    { "sessionId": "…", "start": "…", "main": { "input": 0, "output": 0, "cacheCreation": 0, "cacheRead": 0 }, "subagent": { "…": 0 }, "advisor": { "…": 0 } }
  ]
}
```

- `hooks` は `scope`・`event`・`record`・`command`・出どころ(候補を含む)の組ごとに 1 件とする。
- hook_additional_context 由来で出どころが `unknown` か `ambiguous` の行だけは、さらに本文の sha256 ごとに分け、`excerpt` を本文ごとに示す。コマンドが無いので、分けないと別の hook の注入文が 1 つの行に混ざる。出どころが決まった行は分けず、本文の違いを `distinctContents` に数える。
- `source.kind` は `plugin`・`settings`・`unknown` のどれかである。`settings` のときの `name` は settings ファイルのパスとする。
- `excerpt` は、`record` が `hook_additional_context` で `attribution` が `unknown` か `ambiguous` のときだけ値を持つ。
- `sessions.count` と `sessions.subagentFiles` は、`timestamp` が期間内のレコードを 1 件以上持つ記録のファイルだけを数える。
- `retention.rangeStartsBeforeOldest` は、期間の始まりが最古の記録より前のとき true になる。報告の側は、期間の一部が消えている可能性があると示す。
- `command` は記録の `command` 欄をそのまま返す。settings の hook の command に秘密が直書きされていれば、それも出力に入る。出力は手元のセッションの中だけで使うので、伏せない。

## 12. 構成とテスト

```
plugins/raziel/
├── .claude-plugin/plugin.json   version 0.1.0-dev
├── package.json                 name raziel-scripts、version 0.1.0-dev
├── build.ts                     entry aggregate → scripts/aggregate.mjs(esbuild、ESM、target node22)
├── README.md
├── scripts/aggregate.mjs        ビルド出力
└── src/
    ├── aggregate.ts             CLI の入口(引数・出力)
    ├── lib/locate.ts            ルートと記録のファイルの解決
    ├── lib/records.ts           JSONL を 1 行ずつ読み、レコードを分類する
    ├── lib/hook-sources.ts      hook の定義の一覧と出どころの割り出し
    ├── lib/summarize.ts         集計
    ├── __test__/aggregate.test.ts   入口の統合テスト(fixtures で全モジュールを通す)
    ├── __test__/helpers/fixture.ts  fixtures を一時ディレクトリへ写し、パスを埋める
    └── fixtures/                形だけを写した記録と、設定・プラグインの固定データ
```

- hook を持たない。起動はコマンド(#57)からだけになる。
- JSONL は `readline` で 1 行ずつ読む。記録は合計で数百 MB になる。
- 依存は Node.js の標準ライブラリだけにする。
- `.claude-plugin/marketplace.json`・`pnpm-workspace.yaml`・ルートの `README.md` に追加する。
- fixtures は実際の会話を写さず、キーの形だけを写して値を作る。次の記録を含める。
  - 2.1.319 のラベルの `command`(番号ありと番号なし)
  - 同じ message.id に分かれた usage と、`iterations` の無い usage
  - SessionStart の hook_success と hook_additional_context の重なり
  - hook_blocking_error、`hookKinds`、文字列を連結して組み立てた注入文
  - `plugin.json` の `hooks` がパスの文字列のプラグイン
  - nested_memory、途中の `isInitial: true` の agent_listing_delta
  - 壊れた行、知らない `attachment.type`
  - worktree へ移った記録と、cwd がルートの外の記録
- 受け入れの確認として、このセッションの記録に CLI をかけ、jq で手で数えた値(SessionStart の hook の本数、UserPromptSubmit の注入の回数、message.id の数)と照らす。UserPromptSubmit の注入のうち、出どころを割り出せた割合も記録する。
