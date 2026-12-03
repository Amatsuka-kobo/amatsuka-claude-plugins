# basic-design

基本設計フェーズの成果物を、ユーザーとのブレインストーミングで練り上げて生成する Claude Code プラグイン。

- 図(ER図・画面遷移図・システム構成図・シーケンス図)は spec JSON を経由して .drawio / 単一 HTML の 2 形式で生成する
- 設計ドキュメント: `harness-docs/superpowers/specs/2026-07-12-basic-design-plugin-design.md`

## 動作要件

フックとスクリプトは Node.js で動作します。`node` が PATH 上にあり、バージョンが 22 以上である必要があります。

Claude Code 本体はネイティブバイナリで配布され Node.js を同梱しないため、未導入の場合は別途インストールしてください。

## 使い方

- **一式まとめて**: 「基本設計を始めたい」→ `basic-design` スキルが概要ブレスト → 成果物選択 → 各スキルを順に実行
- **個別に**: 「ER図を作って」「画面遷移図を作って」「システム構成図を作って」「シーケンス図を作って」「API 一覧を作って」「非機能要件を整理して」→ 各専用スキルが直接発動
- 成果物は `docs/design/<種別>/` に保存される。図は .drawio / .html だけが残り、生成の入力にした spec JSON は一時ディレクトリに置いて保存先に残さない
- このプラグインが担うのは設計のたたき台の初回生成だけである。生成した資料は直接編集してよい。spec JSON を書き直して図を作り直してもよい
- Google Drive 連携(任意): `.claude/basic-design.local.md` に `drive_folder_id` を設定すると、保存後にアップロードを提案する

## 現在の実装状況

- Stage 1: 変換パイプライン基盤 + ER図スキル
- Stage 2: 画面遷移図・システム構成図・シーケンス図(スキル+レイアウト+両レンダラ対応)
- Stage 3: API/IF 一覧・非機能要件チェックリスト・入口オーケストレーションスキル(basic-design)
- Stage 4: Google Drive アップロード(オプトイン、Drive 系 MCP Tool 経由)

## 図生成スクリプトの開発

`pnpm install` / `pnpm test` / `pnpm typecheck` / `pnpm build` はいずれもリポジトリルートで実行する(ルート `package.json` のスクリプト)。basic-design だけをビルドしたい場合は `pnpm --filter basic-design-generator build`。

`src/` が正で `scripts/*.mjs` は生成物。elkjs 更新は exact version 更新 → install → test/typecheck/build → samples 再生成 → HTML/drawio 目視 → lock/bundle/samples 同時 commit。
