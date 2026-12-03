# Web システム開発のベストプラクティス

Web システムのコードや構成を変更するかレビューするときは、作業の前に、当たる領域のベストプラクティスを読む。

## 領域の判定

- 領域は、変更またはレビューする対象のファイルとコードから決める。
- 複数の領域に当たるときは、当たる領域をすべて読む。
- どの領域にも当たらないときは読まない。Web システムに関わらないコードは、どの領域にも当たらない。

| 領域 | 範囲 | スキル | パス |
| --- | --- | --- | --- |
| frontend | 画面、UI コンポーネント、クライアントの状態、アクセシビリティ、表示性能 | webcraft:frontend | {{SKILLS_DIR}}/frontend/SKILL.md |
| backend | API、外部サービスの呼び出し、エラー処理、並行性、可観測性 | webcraft:backend | {{SKILLS_DIR}}/backend/SKILL.md |
| infra | IaC、コンテナ、CI/CD、ネットワーク、可用性 | webcraft:infra | {{SKILLS_DIR}}/infra/SKILL.md |
| data | スキーマ、マイグレーション、クエリ、データの保持と複製 | webcraft:data | {{SKILLS_DIR}}/data/SKILL.md |
| security | 認証、認可、権限、トークン、秘密情報、個人情報の保護、外部からの入力、AI への入力と出力 | webcraft:security | {{SKILLS_DIR}}/security/SKILL.md |

## 読み方

- Skill ツールがあれば、表のスキルの名前で起動する。
- Skill ツールが無ければ、表のパスを Read で読む。
- Read で読めなかったときは、本文なしで作業を続け、読めなかった領域を報告に書く。
