/**
 * code/new-dependency — 依存パッケージの追加の検出(既定 ask)。設計書 §6.4.2(A10)。
 * package.json は dependencies・devDependencies・peerDependencies・optionalDependencies の
 * ブロックの内側だけを見る。どのマニフェストも削除行と名前を突き合わせ、新しい名前だけを数える。
 * lockfile(pnpm-lock.yaml・package-lock.json・yarn.lock)は、同じ diff のほかのマニフェストに新しい依存があるときだけ数える。
 * ただし registry(npmjs・yarnpkg・GitHub Packages)の外へ解決される追加(git・file:・ほかの URL)は、マニフェストが無くても数える。
 * Cargo.toml は依存のセクション([dependencies]・[patch.*]・[replace] など)の内側だけを見る。
 * .gitmodules は空行とコメント以外の追加行があれば 1 件、submodule(mode 160000)の参照先の追加と変更も依存として数える。
 */

import type { Finding, Rule } from "../../core/types.js"
import { getSeverity, truncateExcerpt } from "../util.js"
import { type DetailedDiffFile, parseDiff } from "./diffParse.js"

const RULE_ID = "code/new-dependency"

type ManifestKind =
  | "npm-package"
  | "npm-lock"
  | "requirements"
  | "cargo"
  | "gomod"

function manifestKind(path: string): ManifestKind | null {
  const base = path.slice(path.lastIndexOf("/") + 1)
  if (base === "package.json") return "npm-package"
  if (
    base === "pnpm-lock.yaml" ||
    base === "package-lock.json" ||
    base === "yarn.lock"
  ) {
    return "npm-lock"
  }
  if (base === "requirements.txt") return "requirements"
  if (base === "Cargo.toml") return "cargo"
  if (base === "go.mod") return "gomod"
  return null
}

// Cargo.toml の [package] で依存を意味しないキー
const CARGO_NON_DEPENDENCY_KEYS = new Set([
  "name",
  "version",
  "edition",
  "description",
  "authors",
  "license",
  "repository",
  "readme",
  "keywords",
  "categories",
  "publish",
  "rust-version",
  "documentation",
  "homepage",
  "resolver",
  "members",
  "exclude",
  "default-members",
  "build",
  "links",
  "workspace",
  "lints",
  "include"
])

// `serde = ...`・`serde.workspace = true`・`"serde" = ...` のどれも、名前は serde
const CARGO_ENTRY_RE =
  /^\s*(?:"([^"]+)"|'([^']+)'|([\w-]+)((?:\.[\w-]+)*))\s*=\s*(.*)$/

function cargoEntry(
  line: string
): { name: string; dotted: string; value: string } | null {
  const m = line.match(CARGO_ENTRY_RE)
  if (!m) return null
  return {
    name: m[1] ?? m[2] ?? m[3],
    dotted: m[4]?.slice(1) ?? "",
    value: m[5]
  }
}

/** package.json 以外のマニフェストの行から依存の名前を取る。依存の行でなければ null */
function dependencyName(kind: ManifestKind, line: string): string | null {
  switch (kind) {
    case "npm-lock": {
      // pnpm-lock: "  lodash@4.17.21:"、yarn.lock: "lodash@^1.0.0:"
      const m = line.match(
        /^\s*['"]?\/?((?:@[\w.-]+\/)?[\w.-]+)@[\w^~.>=<, |:-]+['"]?:\s*$/
      )
      return m ? m[1] : null
    }
    case "requirements": {
      const t = line.trim()
      if (t === "" || t.startsWith("#")) return null
      return t.match(/^[A-Za-z0-9_.-]+/)?.[0].toLowerCase() ?? null
    }
    case "cargo": {
      return cargoEntry(line)?.name ?? null
    }
    case "gomod":
      return (
        line.match(/^\s*(?:require\s+)?([\w.\-/]+)\s+v\d+\.\d+\.\d+/)?.[1] ??
        null
      )
    default:
      return null
  }
}

const NPM_DEPENDENCY_BLOCKS = new Set([
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies"
])

// ブロックの見出しが hunk の外にあるとき、トップレベルのキーを依存と取り違えないための除外
const NPM_TOP_LEVEL_KEYS = new Set([
  "name",
  "version",
  "description",
  "main",
  "module",
  "types",
  "license",
  "author",
  "homepage",
  "packageManager",
  "type",
  // engines・devEngines の中身。見出しが hunk の外にあるときの取り違えを避ける
  "node",
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "deno",
  "vscode"
])

const ENTRY_RE = /^\s*"([^"]+)"\s*:\s*"([^"]*)"/
const OPEN_RE = /^\s*"([^"]+)"\s*:\s*\{\s*$/
const VERSION_LIKE_RE =
  /^([\^~<>=*]|\d|workspace:|npm:|file:|link:|git\+|github:|https?:|latest$|next$)/

interface Added {
  name: string
  index: number
}

/**
 * package.json の hunk を読み、依存のブロックの中で追加された名前を返す。
 * hunk の中に見出し(`"dependencies": {`)があればそれで決め、無ければ値が版の指定に見えるかで決める。
 * ponytail: hunk の外の見出しは読まない。誤りが目立つならファイルを HEAD から読んでブロックを決める
 */
function npmAdded(file: DetailedDiffFile): Added[] {
  const added: Added[] = []
  let addIndex = 0
  for (const hunk of file.hunks) {
    // null は hunk の外で開いたブロック(何のブロックか分からない)
    const stack: (string | null)[] = [null]
    for (const raw of hunk) {
      const mark = raw[0]
      if (mark === "-" || mark === "\\") continue
      const text = raw.slice(1)
      const isAdd = mark === "+"
      const open = text.match(OPEN_RE)
      if (open) stack.push(open[1])
      else if (/^\s*\{\s*$/.test(text)) stack.push("")
      else if (/^\s*\}/.test(text)) {
        if (stack.length > 1) stack.pop()
      } else if (isAdd) {
        const entry = text.match(ENTRY_RE)
        const block = stack[stack.length - 1]
        const isDependency =
          entry !== null &&
          (block === null
            ? !NPM_TOP_LEVEL_KEYS.has(entry[1]) &&
              VERSION_LIKE_RE.test(entry[2])
            : NPM_DEPENDENCY_BLOCKS.has(block))
        if (entry && isDependency)
          added.push({ name: entry[1], index: addIndex })
      }
      if (isAdd) addIndex++
    }
  }
  return added
}

function addedNames(kind: ManifestKind, file: DetailedDiffFile): Added[] {
  if (kind === "npm-package") return npmAdded(file)
  if (kind === "cargo") return cargoAdded(file)
  const added: Added[] = []
  file.additions.forEach((line, index) => {
    const name = dependencyName(kind, line)
    if (name) added.push({ name, index })
  })
  return added
}

function deletedNames(kind: ManifestKind, file: DetailedDiffFile): Set<string> {
  return new Set(
    file.deletions
      .map((line) =>
        kind === "npm-package"
          ? (line.match(ENTRY_RE)?.[1] ?? null)
          : dependencyName(kind, line)
      )
      .filter((n): n is string => n !== null)
  )
}

const CARGO_HEADER_RE = /^\s*\[\[?([^\]]+)\]\]?\s*(?:#.*)?$/
const CARGO_DEP_SECTION_RE =
  /^(?:(?:target\.[^\]]+\.|workspace\.)?(?:dev-|build-)?dependencies|patch\.[^\]]+|replace)$/
const CARGO_DEP_TABLE_RE =
  /^(?:target\.[^\]]+\.|workspace\.)?(?:dev-|build-)?dependencies\.(?:"([^"]+)"|'([^']+)'|([\w-]+))$/
// 見出しが hunk の外にあるとき、版の文字列かパス・git・workspace を指すテーブルだけを依存とみなす
const CARGO_DEP_VALUE_RE =
  /^(?:["'](?:[\^~<>=*]+\s*)?[\d*]|\{.*\b(?:version|path|git|workspace)\s*=.*\})/
const CARGO_DOTTED_DEP_KEYS = new Set(["workspace", "version", "path", "git"])

/**
 * Cargo.toml の hunk を読み、依存のセクションの中で追加されたキーを返す。
 * 見出しが hunk の中にあればそれで決め、無ければ値が依存の書式に見えるかで決める。
 * [dependencies.foo] の形は見出しの追加を依存の追加とみなす
 */
function cargoAdded(file: DetailedDiffFile): Added[] {
  const added: Added[] = []
  let addIndex = 0
  for (const hunk of file.hunks) {
    let section: "unknown" | "dependencies" | "other" = "unknown"
    for (const raw of hunk) {
      const mark = raw[0]
      if (mark === "-" || mark === "\\") continue
      const text = raw.slice(1)
      const isAdd = mark === "+"
      const header = text.match(CARGO_HEADER_RE)?.[1]?.trim()
      if (header !== undefined) {
        const table = header.match(CARGO_DEP_TABLE_RE)
        if (table && isAdd)
          added.push({
            name: table[1] ?? table[2] ?? table[3],
            index: addIndex
          })
        section = CARGO_DEP_SECTION_RE.test(header) ? "dependencies" : "other"
      } else if (isAdd && section !== "other") {
        const entry = cargoEntry(text)
        if (
          entry &&
          // 節が分かるときは、どの名前の crate も数える。除外のキーは節が分からないときだけ当てる
          (section === "dependencies" ||
            (!CARGO_NON_DEPENDENCY_KEYS.has(entry.name) &&
              (CARGO_DEP_VALUE_RE.test(entry.value) ||
                CARGO_DOTTED_DEP_KEYS.has(entry.dotted))))
        ) {
          added.push({ name: entry.name, index: addIndex })
        }
      }
      if (isAdd) addIndex++
    }
  }
  return added
}

const REGISTRY_HOSTS = new Set([
  "registry.npmjs.org",
  "registry.yarnpkg.com",
  "npm.pkg.github.com"
])

// pnpm-lock.yaml の `tarball:`・`repo:`(行頭か `{`・`,` の直後)、package-lock.json の `"resolved":`、yarn.lock の `resolved`(行頭)
const RESOLVED_RE =
  /(?:^\s*["']?resolved["']?\s*:?|(?:^\s*|[{,]\s*)(?:tarball|repo)\s*:)\s*["']?([^\s"',}]+)/

const SHARED_HOSTS = new Set([
  "github.com",
  "codeload.github.com",
  "gitlab.com",
  "bitbucket.org",
  "raw.githubusercontent.com"
])

function hostOf(value: string): string | null {
  try {
    const u = new URL(value)
    return u.protocol === "https:" || u.protocol === "http:" ? u.hostname : null
  } catch {
    return null
  }
}

/** lockfile の追加行のうち、registry の外へ解決される行(マニフェストの有無によらず数える) */
function offRegistryAdditions(file: DetailedDiffFile): number[] {
  // 許可リストの 3 つに加え、同じ diff の削除行にあるホスト(private registry)も許可する。
  // 文脈行は取らない。誰でも置ける共有のホストは、削除行にあっても許可しない
  const hosts = new Set(REGISTRY_HOSTS)
  const deleted = new Set<string>()
  for (const l of file.deletions) {
    const value = l.match(RESOLVED_RE)?.[1]
    if (!value) continue
    deleted.add(value)
    const host = hostOf(value)
    if (host && !SHARED_HOSTS.has(host)) hosts.add(host)
  }
  const indexes: number[] = []
  file.additions.forEach((line, index) => {
    const value = line.match(RESOLVED_RE)?.[1]
    if (!value || deleted.has(value)) return
    const host = hostOf(value)
    if (host === null || !hosts.has(host)) indexes.push(index)
  })
  return indexes
}

const SUBPROJECT_RE = /^Subproject commit [0-9a-f]+$/

/**
 * .gitmodules は書式の揺れ(キーの大小・空白・タブ・見出しの変形・include)で
 * パーサーとずれないよう解析しない。空行とコメント以外の追加行が 1 行でもあれば取り込み元の変更とみなす
 */
function gitmodulesAdditionIndex(file: DetailedDiffFile): number {
  return file.additions.findIndex((l) => !/^\s*([#;]|$)/.test(l))
}

/** mode 160000 のパスの参照先の追加と変更(Subproject commit 行の追加)か */
function isSubmodulePointer(file: DetailedDiffFile): boolean {
  return file.isGitlink && file.additions.some((l) => SUBPROJECT_RE.test(l))
}

export const newDependencyRule: Rule = {
  id: RULE_ID,
  appliesTo: ["code"],
  sealed: false,
  defaultSeverity: "ask",
  check(artifact, ctx): Finding[] {
    const severity = getSeverity(ctx.config.rules[RULE_ID], "ask")
    const findings: Finding[] = []
    // lockfile の追加は、同じ diff のマニフェストに新しい依存があるときだけ数える(無ければ推移依存の更新)
    const lockFindings: Finding[] = []

    for (const file of parseDiff(artifact.content).files) {
      if (isSubmodulePointer(file)) {
        const index = file.additions.findIndex((l) => SUBPROJECT_RE.test(l))
        findings.push({
          ruleId: RULE_ID,
          severity,
          message: `依存パッケージの追加を検出しました: ${file.path}(submodule の参照先の変更)`,
          evidence: {
            location: file.path,
            path: file.path,
            line: file.additionLines[index],
            excerpt: truncateExcerpt(file.additions[index])
          }
        })
        continue
      }
      if (file.path.slice(file.path.lastIndexOf("/") + 1) === ".gitmodules") {
        const index = gitmodulesAdditionIndex(file)
        if (index >= 0) {
          findings.push({
            ruleId: RULE_ID,
            severity,
            message: `依存パッケージの追加を検出しました: ${file.path}(submodule の設定の変更)`,
            evidence: {
              location: file.path,
              path: file.path,
              line: file.additionLines[index],
              excerpt: truncateExcerpt(file.additions[index])
            }
          })
        }
        continue
      }
      const kind = manifestKind(file.path)
      if (!kind) continue
      if (kind === "npm-lock") {
        for (const index of offRegistryAdditions(file)) {
          findings.push({
            ruleId: RULE_ID,
            severity,
            message: `依存パッケージの追加を検出しました: ${file.path}(registry の外へ解決される依存)`,
            evidence: {
              location: file.path,
              path: file.path,
              line: file.additionLines[index],
              excerpt: truncateExcerpt(file.additions[index])
            }
          })
        }
      }
      const deleted = deletedNames(kind, file)
      for (const { name, index } of addedNames(kind, file)) {
        if (deleted.has(name)) continue
        ;(kind === "npm-lock" ? lockFindings : findings).push({
          ruleId: RULE_ID,
          severity,
          message: `依存パッケージの追加を検出しました: ${file.path}(${name})`,
          evidence: {
            location: file.path,
            path: file.path,
            line: file.additionLines[index],
            excerpt: truncateExcerpt(file.additions[index])
          }
        })
      }
    }

    return findings.length > 0 ? [...findings, ...lockFindings] : findings
  }
}
