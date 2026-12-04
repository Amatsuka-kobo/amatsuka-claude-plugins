# Web システム開発のベストプラクティス

Web システムのコードや構成を変更するかレビューするときは、作業の前に、当たる領域のベストプラクティスを読む。

## 領域の判定

- 領域は、変更またはレビューする対象のファイルとコードから決める。
- 複数の領域に当たるときは、当たる領域をすべて読む。
- どの領域にも当たらないときは読まない。Web システムに関わらないコードは、どの領域にも当たらない。

| 領域 | 範囲 | スキル | パス |
| --- | --- | --- | --- |
| frontend | 画面、UI コンポーネント、アクセシビリティ、表示性能、クライアントの状態、ブラウザで扱うトークンと秘密情報、信頼できない内容と LLM の出力の描画、CSP | webcraft:frontend | {{SKILLS_DIR}}/frontend/SKILL.md |
| backend | API、認可の判定、外部サービスの呼び出しと webhook、レートの上限、キャッシュ、トランザクション、可観測性、秘密情報を読むコード、MCP サーバー | webcraft:backend | {{SKILLS_DIR}}/backend/SKILL.md |
| infra | IaC、実行ロールの権限、秘密情報の保管、ネットワーク、CI/CD とサプライチェーン、コンテナ、デプロイと可用性、監視 | webcraft:infra | {{SKILLS_DIR}}/infra/SKILL.md |
| data | スキーマ、マイグレーション、クエリ、行ごとのアクセス範囲、個人情報の保持と複製、検索と AI 向けのデータ、時刻と金額 | webcraft:data | {{SKILLS_DIR}}/data/SKILL.md |
| security | トークンの検証、OAuth、セッションと Cookie、サーバーが取得する URL、注入とファイルのアップロード、AI とエージェント、依存と MCP サーバーの導入、監査ログ | webcraft:security | {{SKILLS_DIR}}/security/SKILL.md |

## 読み方

- Skill ツールがあれば、表のスキルの名前で起動する。
- Skill ツールが無ければ、表のパスを Read で読む。
- Read で読めなかったときは、本文なしで作業を続け、読めなかった領域を報告に書く。
