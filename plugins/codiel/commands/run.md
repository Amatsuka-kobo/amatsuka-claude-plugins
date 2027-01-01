---
description: Issue 番号・Issue の URL・確定済み intent 文書のパス・自由記述・省略のいずれかを起点に、成果物の振る舞いの定義から設計・実装・テスト・PR・レビューまでを自律実行する Codiel run を開始・再開する
argument-hint: "[--workflow] [<Issue番号> | <IssueのURL> | <intentパス> | <やりたいこと>] [<規模や起票の指定>](省略時は会話から判断)"
---

引数: $ARGUMENTS

codiel プラグインの `orchestrating-runs` スキルを Skill ツールで起動して読み、その手順に従って run を開始(未完了の run があれば再開)する。
