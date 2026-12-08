---
description: <testsDir> 配下の仕様のディレクトリに記録されたテストを、run の状態を変えずに単独実行し結果を報告するとき使用する
argument-hint: "[パス](testsDir からの相対パス。省略時は testsDir 全体)"
---

対象パス: $ARGUMENTS(testsDir からの相対パス。空なら testsDir 全体)

codiel プラグインの `running-regression-tests` スキルを Skill ツールで起動して読み、単独実行モードの手順に従ってテストを実行し結果を報告する。
