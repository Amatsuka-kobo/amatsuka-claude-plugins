#!/usr/bin/env bash
# 基準のブランチ(既定は main)から差分のあるプラグインと、それに依存するプラグインのテストだけを実行する。
# コミット前の変更も差分に含める。ルートの設定ファイルに差分があるときは、全プラグインのテストを実行する。
# 使い方: scripts/test-changed.sh [基準のブランチ]
set -euo pipefail

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${project_root}"
base="${1:-main}"

# ルートの設定ファイルはどのプラグインにも属さないので、ここで見る
root_config='^(package\.json|bun\.lock|bunfig\.toml|test-preload\.ts|tsconfig\.json|biome\.json)$'
if git diff --name-only "$(git merge-base "${base}" HEAD)" | grep -Eq "${root_config}"; then
  echo "ルートの設定ファイルに差分があるため、全プラグインのテストを実行します"
  exec bun run test
fi

# 差分のあるワークスペースと、それに依存するワークスペースを、package.json の依存の名前でたどる
mapfile -t dirs < <(
  git diff --name-only "$(git merge-base "${base}" HEAD)" |
    node -e '
const fs = require("fs")
const files = fs.readFileSync(0, "utf8").split("\n")
const pkgs = JSON.parse(fs.readFileSync("package.json", "utf8")).workspaces.map((dir) => {
  const json = JSON.parse(fs.readFileSync(`${dir}/package.json`, "utf8"))
  return { dir, name: json.name, deps: Object.keys({ ...json.dependencies, ...json.devDependencies }) }
})
const selected = new Set(pkgs.filter((p) => files.some((f) => f.startsWith(`${p.dir}/`))))
for (let grew = true; grew; ) {
  grew = false
  for (const p of pkgs)
    if (!selected.has(p) && p.deps.some((d) => [...selected].some((s) => s.name === d))) {
      selected.add(p)
      grew = true
    }
}
for (const p of selected) console.log(p.dir)
'
)
if [ "${#dirs[@]}" -eq 0 ]; then
  echo "${base} から差分のあるプラグインはありません"
  exit 0
fi
printf 'テストするプラグイン: %s\n' "${dirs[*]}"
exec bun run test "${dirs[@]}"
