# test-driven-development

テスト駆動開発の進め方を、エージェント向けのスキルで渡すプラグインです。hook とスクリプトは持ちません。

## インストール

```
/plugin install test-driven-development@amatsuka-claude-plugins
```

## 使い方

機能の追加・変更やバグ修正を依頼すると、スキル `test-driven-development:tdd` が読み込まれます。「TDD で」と書く必要はありません。

スキルは次の進め方を定めます。

| 場面 | 進め方 |
| --- | --- |
| 実装の前 | 満たす振る舞いと壊してはならない振る舞いを、テストリストとして並べる |
| 実装 | 1つの振る舞いにまとまる分のテストを書き、未実装が理由で失敗することを確かめてから実装する |
| パスした後 | 構造を整え、全テストを再実行する。構造だけの変更は別のコミットにする |
| バグ修正 | 不具合を再現するテストを先に書く |
| テストの無い既存コード | 変更の前に、現状の振る舞いを記録するテストを書く |
| テストダブル | プロジェクトの規約に従う。規約が無ければ実物を使い、外部サービス・時刻・乱数だけを置き換える |

見た目だけの調整、設定値や文言だけの変更、捨てる試作には手順を当てません。

## 循環の単位

1ケースずつではなく、1つの振る舞いにまとまる分を1回の循環で進めます。同じテストが2回の修正でパスしないときだけ、1件ずつに刻みます。

Kent Beck の Canon TDD は1件ずつの循環を定めています。一方、エージェントに TDD の手順で進めさせた実行と、手順を指定しなかった実行を比べた実験(Böckeler)は、品質の差が出ないままトークンが約3倍になったと報告しています。そのため、循環の回数が増えないように単位を広げています。

このスキルを渡した実行と渡さなかった実行を、新機能の追加とバグ修正の2題で1回ずつ比べたところ、渡した実行はトークンが7〜8%、所要時間が約50%増えました。題材は小さく、試行は各1回です。

## 参考

- Kent Beck「Canon TDD」 https://newsletter.kentbeck.com/p/canon-tdd
- Martin Fowler「Test Driven Development」 https://www.martinfowler.com/bliki/TestDrivenDevelopment.html
- Martin Fowler「Mocks Aren't Stubs」 https://martinfowler.com/articles/mocksArentStubs.html
- Birgitta Böckeler「TDD inside the agent loop」 https://martinfowler.com/articles/exploring-gen-ai/tdd-in-the-agent-loop.html
