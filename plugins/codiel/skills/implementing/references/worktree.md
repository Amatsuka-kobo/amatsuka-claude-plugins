# worktree 内での作業

- `parallel` グループのステップでは、契約が絶対パスで渡す brief ファイル(`.codiel/runs/<slug>/try-<n>/steps/step-<k>/brief.md`)を読み、実行モード・担当タグ・担当範囲・worktree の絶対パス・触るファイル・前提ステップ・`## 環境準備`・単位の種類・実行する通すテスト・E2E レポートの出力先を確認する(`serial` グループと方式 b の最終ステップは run ブランチ上で直接作業する)。
- worktree 内のコマンドは単独の `cd` を残さず `git -C <パス>` か `( cd <パス> && <コマンド> )` で実行する。
- 実装の前に brief の `## 環境準備` のコマンドで依存をインストールする。「なし」のときは worktree の lockfile に合う行のコマンドを下の表から使い、該当する lockfile が無ければ省く。

## lockfile ごとの既定のインストールコマンド

| lockfile | 既定のコマンド |
| --- | --- |
| `pnpm-lock.yaml` | `pnpm install --frozen-lockfile` |
| `package-lock.json` / `npm-shrinkwrap.json` | `npm ci` |
| `yarn.lock` | `.yarnrc.yml` があれば `yarn install --immutable`、無ければ `yarn install --frozen-lockfile` |
| `bun.lockb` / `bun.lock` | `bun install --frozen-lockfile` |
| `uv.lock` | `uv sync --frozen` |
