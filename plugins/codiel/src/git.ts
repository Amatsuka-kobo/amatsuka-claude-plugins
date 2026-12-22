// git の読み取り。codiel-state が HEAD・ブランチ・作業ツリーの状態を読むために使う
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

function realpathOrResolve(p: string): string {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}

// git の共通ディレクトリの実体パス。git の管理外(または git が無い)なら null
export function gitCommonDir(dir: string): string | null {
  try {
    const out = execFileSync(
      "git",
      ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    ).trim()
    return out ? realpathOrResolve(out) : null
  } catch {
    return null
  }
}

// dir の HEAD のコミット。読めなければ null
export function gitHead(dir: string): string | null {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim()
  } catch {
    return null
  }
}

// dir にローカルブランチ name があるか。git が失敗したら false
export function gitBranchExists(dir: string, name: string): boolean {
  try {
    execFileSync(
      "git",
      ["-C", dir, "show-ref", "--verify", "--quiet", `refs/heads/${name}`],
      { stdio: "ignore" }
    )
    return true
  } catch {
    return false
  }
}

// a と b の分岐点のコミット。読めなければ null
export function gitMergeBase(dir: string, a: string, b: string): string | null {
  try {
    return execFileSync("git", ["-C", dir, "merge-base", a, b], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim()
  } catch {
    return null
  }
}

// ancestor が descendant の祖先(同じコミットを含む)か。git が失敗したら false
export function isAncestor(
  dir: string,
  ancestor: string,
  descendant: string
): boolean {
  try {
    execFileSync(
      "git",
      ["-C", dir, "merge-base", "--is-ancestor", ancestor, descendant],
      { stdio: "ignore" }
    )
    return true
  } catch {
    return false
  }
}

// from..HEAD のコミットのうち、exclude から届かず、マージコミットでもないもの。git が失敗したら null
export function ownCommitsSince(
  dir: string,
  from: string,
  exclude: string
): string[] | null {
  try {
    return execFileSync(
      "git",
      ["-C", dir, "rev-list", "--no-merges", `${from}..HEAD`, "--not", exclude],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    )
      .split("\n")
      .filter(Boolean)
  } catch {
    return null
  }
}

// from と to の差分を、ファイルごとのモード・変更の前後の内容の ID・状態の並びで返す。
// 2つの差分が同じ変更かどうかを比べるために使う。git が失敗したら null
export function rawDiff(dir: string, from: string, to: string): string | null {
  try {
    return execFileSync(
      "git",
      [
        "-C",
        dir,
        "diff",
        "--raw",
        "--no-abbrev",
        "--no-renames",
        // サブモジュールを無視する設定があっても、参照の差し替えを差分に出す
        "--ignore-submodules=none",
        "-z",
        from,
        to
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    )
  } catch {
    return null
  }
}

// from..HEAD のマージコミットのうち、branchHead から届かないものを、親の一覧と合わせて返す。
// git が失敗したら null
export function mergesSince(
  dir: string,
  from: string,
  branchHead: string
): { commit: string; parents: string[] }[] | null {
  try {
    return execFileSync(
      "git",
      [
        "-C",
        dir,
        "rev-list",
        "--merges",
        "--parents",
        `${from}..HEAD`,
        "--not",
        branchHead
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    )
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [commit, ...parents] = line.split(" ")
        return { commit, parents }
      })
  } catch {
    return null
  }
}

// ブランチの完全な名前(refs/heads/…)が指すコミット。タグやほかの ref と取り違えない。無ければ null
export function gitBranchHead(dir: string, branch: string): string | null {
  try {
    return execFileSync(
      "git",
      [
        "-C",
        dir,
        "rev-parse",
        "--verify",
        "-q",
        `refs/heads/${branch}^{commit}`
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    ).trim()
  } catch {
    return null
  }
}

// 今チェックアウトしているブランチの名前。detached か、git が失敗したら null
export function gitCurrentBranch(dir: string): string | null {
  try {
    const out = execFileSync("git", ["-C", dir, "branch", "--show-current"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim()
    return out === "" ? null : out
  } catch {
    return null
  }
}

// git のルートから dir までの相対パス。ルートなら空、下のディレクトリなら / で終わる。git が失敗したら null
export function gitPrefix(dir: string): string | null {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--show-prefix"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).replace(/\r?\n$/, "")
  } catch {
    return null
  }
}

// コミットしていない変更の、git のルートからの相対パス(追跡するファイルの変更と、無視されていない未追跡のファイル)。
// 名前の変更とコピーは、移動先と移動元の両方を返す。git が失敗したら null
export function gitDirtyPaths(dir: string): string[] | null {
  try {
    const out = execFileSync(
      "git",
      ["-C", dir, "status", "--porcelain=v1", "-z", "--untracked-files=all"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    )
    const paths: string[] = []
    const parts = out.split("\0")
    for (let i = 0; i < parts.length; i++) {
      const entry = parts[i]
      if (entry.length < 4) continue
      paths.push(entry.slice(3))
      // 名前の変更とコピーは、次の要素に移動元を持つ
      if (/^[RC]/.test(entry) && i + 1 < parts.length) paths.push(parts[++i])
    }
    return paths
  } catch {
    return null
  }
}

// コミットしていない変更(追跡するファイルの変更と、無視されていない未追跡のファイル)の指紋。
// 変更ごとの状態・パス・中身(作業ツリーのファイルと、index に載せた内容)をハッシュにする。
// skip は、git のルートからの相対パスと、dir からの相対パス(dir の外なら null)を受け、真なら数えない。
// git が失敗したら null
export function gitTreeFingerprint(
  dir: string,
  skip: (relTop: string, relDir: string | null) => boolean
): string | null {
  try {
    const git = (args: string[]): string =>
      execFileSync("git", ["-C", dir, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"]
      })
    // porcelain のパスは git のルートからの相対である。.codiel が git のルートより下にある構成でも読める
    const top = git(["rev-parse", "--show-toplevel"]).trim()
    // 名前の変更は --no-renames で削除と追加に分ける。移動先が数えない置き場でも、
    // 移動元の削除を数えるためである
    const out = git([
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--no-renames"
    ])
    const hash = createHash("sha256")
    for (const entry of out.split("\0")) {
      if (entry.length < 4) continue
      const rel = entry.slice(3)
      const abs = path.join(top, rel)
      const fromDir = path.relative(
        realpathOrResolve(dir),
        path.join(realpathOrResolve(top), rel)
      )
      const relDir =
        fromDir === ".." || fromDir.startsWith(`..${path.sep}`)
          ? null
          : fromDir.split(path.sep).join("/")
      if (skip(rel, relDir)) continue
      const xy = entry.slice(0, 2)
      hash.update(`${xy} ${rel}\0`)
      try {
        const stat = fs.lstatSync(abs)
        hash.update(
          stat.isSymbolicLink()
            ? `link:${fs.readlinkSync(abs)}`
            : stat.isFile()
              ? createHash("sha256").update(fs.readFileSync(abs)).digest("hex")
              : "other"
        )
      } catch {
        hash.update("absent")
      }
      // index に載せた内容。MM の状態で index だけを差し替えても指紋が変わるようにする
      if (xy[0] !== " " && xy[0] !== "?")
        hash.update(
          `\0index:${execFileSync("git", ["-C", top, "ls-files", "-s", "-z", "--", rel], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })}`
        )
      hash.update("\0")
    }
    return hash.digest("hex")
  } catch {
    return null
  }
}

// base..HEAD で変わったファイルの repoRoot 相対のパス。名前の変更は --no-renames で削除と追加に
// 分け、移動元と移動先の両方を返す。git が失敗したら null
export function changedPathsSince(dir: string, base: string): string[] | null {
  try {
    return execFileSync(
      "git",
      ["-C", dir, "diff", "--name-only", "--no-renames", "-z", base, "HEAD"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    )
      .split("\0")
      .filter(Boolean)
  } catch {
    return null
  }
}
