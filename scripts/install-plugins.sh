#!/bin/bash
# .claude/settings.json で有効なプラグインを、プロジェクトスコープでインストールする。
# 使い方: scripts/install-plugins.sh [--dry-run]
# 未登録のマーケットプレイスは先に登録し、インストール済みのプラグインは飛ばす。

set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

dry=0
[ "${1:-}" = "--dry-run" ] && dry=1

# settings.json から「market <名前> <source>」と「plugin <id>」の行を作る
plan=$(node -e '
const s = JSON.parse(require("fs").readFileSync(".claude/settings.json", "utf8"));
for (const [name, { source: x }] of Object.entries(s.extraKnownMarketplaces ?? {})) {
  const src = { github: x.repo, git: x.url, url: x.url, directory: x.path, file: x.path }[x.source];
  if (!src) throw new Error(`未対応の source: ${x.source}`);
  console.log(`market ${name} ${src}`);
}
for (const [id, on] of Object.entries(s.enabledPlugins ?? {})) if (on) console.log(`plugin ${id}`);
')

known=$(claude plugin marketplace list --json | node -e '
console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).map((m) => m.name).join("\n"))')
installed=$(claude plugin list --json | ROOT="$root" node -e '
const l = JSON.parse(require("fs").readFileSync(0, "utf8"));
console.log(l.filter((p) => p.scope === "project" && p.projectPath === process.env.ROOT).map((p) => p.id).join("\n"))')

failed=()
run() {
  echo "$1"
  shift
  [ "$dry" = 1 ] && return 0
  claude plugin "$@" || failed+=("$*")
}

while read -r kind a b; do
  case "$kind" in
    market) grep -qxF "$a" <<<"$known" || run "marketplace add: $a" marketplace add "$b" --scope project ;;
    plugin) if grep -qxF "$a" <<<"$installed"; then echo "skip (installed): $a"; else run "install: $a" install "$a" --scope project; fi ;;
  esac
done <<<"$plan"

if [ ${#failed[@]} -gt 0 ]; then
  printf '失敗: %s\n' "${failed[@]}" >&2
  exit 1
fi
