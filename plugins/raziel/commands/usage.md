---
description: このプロジェクトのセッションの記録を集計して報告する。hook・スキル・エージェント・指示書のコンテキストの量と利用の実績、無効にする候補を示す
argument-hint: "[--days <n>] [--since <YYYY-MM-DD>] [--until <YYYY-MM-DD>] [--project <path>]"
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs" *)
disable-model-invocation: true
---

!`node "${CLAUDE_PLUGIN_ROOT}/scripts/report.mjs" $ARGUMENTS`

上の Markdown は、raziel が記録から作った利用実績の報告である。

- 報告を、見出し・表・数値を変えずにそのまま利用者に示す。
- 報告の後に要約・解釈・候補の追加を書かず、報告を示したところで応答を終える。
