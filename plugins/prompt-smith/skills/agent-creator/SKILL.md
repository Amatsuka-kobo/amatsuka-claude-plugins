---
name: agent-creator
description: |-
  `agents/` 配下(`.claude/agents/`, `plugins/*/agents/`, `~/.claude/agents/`)の subagent 定義 `*.md` を作る・直す・監査するときに使う。tools権限の絞り込み、責務分割、model継承、agent間の受け渡し形式を扱う。話題が契約書、請求、費用集計などの業務内容でも、対象ファイルが agent 定義なら使う。skill/command/output-style/references ファイルの編集や、subagent概念の説明だけの質問には使わない。`.codex/agents/*.toml`・`.grok/agents/*.md`・`.agents/agents/*.md` の agent 定義にも使う。
---
# Agent 定義の作成

対象は次の Agent 定義である。対象のハーネスの仕様を併せて読み、これに従う。

| ハーネス | 対象 | 仕様 |
| --- | --- | --- |
| Claude Code | `.claude/agents/*.md`・`plugins/*/agents/*.md` | `../../references/agent-definition-spec.md` |
| Codex CLI | `.codex/agents/*.toml` | `../../references/agent-definition-spec-other-harnesses.md` |
| Grok Build | `.grok/agents/*.md` | `../../references/agent-definition-spec-other-harnesses.md` |
| Antigravity | `.agents/agents/*.md` | `../../references/agent-definition-spec-other-harnesses.md` |

## 対象のハーネス

- 依頼か対象ファイルのパスがハーネスを示していれば、そのハーネスを対象にする。
- 示していなければ、自分が動いているハーネスを対象にする。
- 複数のハーネスを挙げられたときは、ハーネスごとに定義を 1 つずつ作る。
- Claude Code と Grok Build の両方で使う定義は、`.claude/agents/` に 1 つだけ置き、`model` を省略する。

## 手順

### 1. 用途を聞く

- 何をする agent かを聞く。
- 1 つの責務に収まらないときは分割を提案する。

### 2. 配置を決める

Claude Code の配置は次の表から選ぶ。


| 配置                       | 使う場面       |
| ------------------------ | ---------- |
| `.claude/agents/`        | このプロジェクト専用 |
| `~/.claude/agents/`      | 全プロジェクトで使う |
| `plugins/<name>/agents/` | プラグインとして配る |


配置で使えるフィールドが変わる。

他のハーネスの配置は、仕様の「形式と置き場」と「プラグインに同梱する定義」から選ぶ。

### 3. フィールドを書く

- フィールドの名前・値・ツールの名前は、対象のハーネスの仕様にあるものだけを書く。他のハーネスの名前を写さない。
- `tools` は必要なものだけを許可する。読み取りだけの agent に `Write` や `Edit` を与えない。
- `tools` の無いハーネスでは、仕様が挙げる機能の無効化を使い、残る制限は本文に書く。
- `model` は、呼び出し側でモデルを決める運用なら省略する。特定のモデルに固定したいときだけ書く。
- 仕様が「文書のみ」とするフィールドは、要るときだけ書き、実機で確かめていないことをユーザーに伝える。

### 4. description を書く

`../../references/description-guide.md` に従う。

- 使用する場面を具体的に書き、「積極的に使用する」と書く。

### 5. 本文を書く

- 本文を書く前に `prompt-smith:prompt-smith` スキルを起動し、その規律で書く。
- 何をする agent か、どう進めるか、何を返すかを書く。
- Codex CLI では、本文を `developer_instructions` に書く。

### 6. 既存定義を点検する

- 既存の記述を手順 3・4・5 の基準に照らし、逸脱箇所を挙げる。
- `tools` に、本文が使わないツールが含まれていないかを照合する。
- Claude Code の定義は、`../../references/agent-definition-spec.md` §配置による制約 に照らし、その配置で使えないフィールドが書かれていないかを確認する。
- 他のハーネスの定義は、仕様の表に無いフィールドとツールの名前が書かれていないかを確認する。
- 他のハーネスの定義を作ったときと直したときは、仕様の「検証手段」で読み込みを確かめる。確かめられないときは、その旨をユーザーに伝える。
