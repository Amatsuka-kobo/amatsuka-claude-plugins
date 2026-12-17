import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { afterAll, describe, expect, test } from "vitest"
import type { ServerDefinition } from "../config.js"
import { LanguageServer } from "../language-server.js"
import { DEFAULT_TIMINGS } from "../timings.js"
import { shimTarget } from "../windows-command.js"
import { RM } from "./helpers/rm.js"

const ON_CI_WINDOWS = process.platform === "win32" && !!process.env.CI
const dirs: string[] = []
const started: LanguageServer[] = []

// 既定の上限(10秒)では、Windows のジョブで、実物の言語サーバーの停止と、ディレクトリの削除が、終わらないことがあった
afterAll(async () => {
  await Promise.all(started.map((server) => server.stop()))
  for (const dir of dirs) fs.rmSync(dir, RM)
}, 120_000)

/** npm の本体。npm.cmd は、spawn で起動できない */
const npmCli = path.join(
  path.dirname(process.execPath),
  "node_modules",
  "npm",
  "bin",
  "npm-cli.js"
)

/** created は、プロセスが始まった時刻(FILETIME)。pid の使い回しを見分ける */
type Process = {
  pid: number
  parent: number
  created: number
  commandLine: string
}

/** 動いているプロセスの、pid・親の pid・始まった時刻・コマンドライン。PowerShell で取る */
function processes(): Process[] {
  const out = execFileSync(
    path.join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe"
    ),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.CreationDate.ToFileTimeUtc()) $($_.CommandLine)" }'
    ],
    { encoding: "utf8", timeout: 60000 }
  )
  const found: Process[] = []
  for (const row of out.split(/\r?\n/)) {
    const [pid, parent, created, ...rest] = row.trim().split(" ")
    if (!Number.isInteger(Number(pid)) || !Number.isInteger(Number(parent)))
      continue
    found.push({
      pid: Number(pid),
      parent: Number(parent),
      // 始まった時刻を取れないプロセスは、0にする。どのプロセスの子孫にも、数えない
      created: Number(created) || 0,
      commandLine: rest.join(" ")
    })
  }
  return found
}

/**
 * pid のプロセスの、子孫。親より先に始まったプロセスは、数えない。
 * Windows は、終了した親の pid を、子の記録に残したまま、その番号を、別のプロセスに使い回す。
 * 言語サーバーの pid が、winlogon.exe の、終了した親の pid と同じ番号になり、システムのプロセスが、子孫に数えられたことがある
 */
function descendants(pid: number): Process[] {
  const all = processes()
  const root = all.find((p) => p.pid === pid)
  if (!root) return []
  const found: Process[] = []
  const queue = [root]
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const parent = next
    for (const child of all.filter(
      (p) => p.parent === parent.pid && p.created >= parent.created
    )) {
      found.push(child)
      queue.push(child)
    }
  }
  return found
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(cond: () => boolean, ms: number): Promise<boolean> {
  const deadline = performance.now() + ms
  while (!cond()) {
    if (performance.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return true
}

// 入れるバージョンを固定する。新しいリリースで、関係の無い変更のジョブが落ちないようにする。依存の先のバージョンは、固定していない
const SEMVER = "semver@7.8.6"
const TS_LANGUAGE_SERVER = "typescript-language-server@6.1.0"
// TypeScript 7 は tsserver.js を持たず、typescript-language-server が使えない
const TYPESCRIPT = "typescript@5.9.3"
const PYRIGHT = "pyright@1.1.414"

/** 一時ディレクトリに、npm でパッケージを入れる。node_modules/.bin を返す */
function npmInstall(...packages: string[]): string {
  const dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "cogni-shim-"))
  )
  dirs.push(dir)
  fs.writeFileSync(path.join(dir, "package.json"), '{"private":true}')
  execFileSync(
    process.execPath,
    [npmCli, "install", "--no-audit", "--no-fund", ...packages],
    { cwd: dir, stdio: "pipe", timeout: 150000 }
  )
  return path.join(dir, "node_modules", ".bin")
}

// パッケージマネージャーが作る .cmd を、Windows のランナーで作って確かめる。ネットワークを使う
describe.skipIf(!ON_CI_WINDOWS)("パッケージマネージャーが作る .cmd", () => {
  test("pnpm が作る .cmd から、スクリプトを読める", () => {
    const bin = path.resolve("node_modules", ".bin")
    const name = fs.readdirSync(bin).find((entry) => /^tsc\.cmd$/i.test(entry))
    expect(name).toBeDefined()
    const text = fs.readFileSync(path.join(bin, name ?? ""), "utf8")
    expect(shimTarget(text), text).toBe("..\\typescript\\bin\\tsc")
  })

  test("npm が作る .cmd から、スクリプトを読める。.cmd は、そのままでは起動できない", () => {
    const bin = npmInstall(SEMVER)
    const shim = path.join(bin, "semver.cmd")
    const text = fs.readFileSync(shim, "utf8")
    expect(shimTarget(text), text).toBe("..\\semver\\bin\\semver.js")
    expect(() => execFileSync(shim, ["1.2.3"])).toThrow(/EINVAL/)
  }, 180000)

  // 言語サーバーは、npm install -g で入れることが多い。.cmd の置き場所と、指すパスの形が、ローカルと違う
  test("npm がグローバルに入れて作る .cmd から、スクリプトを読める", () => {
    const prefix = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), "cogni-global-"))
    )
    dirs.push(prefix)
    execFileSync(
      process.execPath,
      [
        npmCli,
        "install",
        "--global",
        "--prefix",
        prefix,
        "--no-audit",
        "--no-fund",
        SEMVER
      ],
      { stdio: "pipe", timeout: 150000 }
    )
    const text = fs.readFileSync(path.join(prefix, "semver.cmd"), "utf8")
    expect(shimTarget(text), text).toBe("node_modules\\semver\\bin\\semver.js")
  }, 180000)

  /** 言語サーバーを、名前だけのコマンドで起動し、応答を確かめて、止める。止めた後に、プロセスが残らないことを見る */
  async function startAndStop(
    bin: string,
    command: string,
    extension: string,
    languageId: string
  ): Promise<void> {
    const root = path.dirname(path.dirname(bin))
    const definition: ServerDefinition = {
      name: command,
      command,
      args: ["--stdio"],
      extensionToLanguage: { [extension]: languageId },
      env: { PATH: [bin, path.dirname(process.execPath)].join(path.delimiter) },
      source: "user"
    }
    const server = await LanguageServer.start(
      definition,
      root,
      DEFAULT_TIMINGS,
      { preferLocalBin: false }
    )
    started.push(server)
    expect(server.hasExited).toBe(false)
    expect(server.capabilities.hoverProvider).toBeTruthy()
    const pid = server.pid ?? 0
    // 起動の直後の子孫。まだ現れていなければ、空である。残らないことは、下の、ワークスペースの名前で探す検査が、主に見る
    const children = descendants(pid)
    await server.stop()
    expect(server.hasExited).toBe(true)
    await until(() => !alive(pid) && !children.some((p) => alive(p.pid)), 15000)
    expect(alive(pid)).toBe(false)
    expect(children.filter((p) => alive(p.pid))).toEqual([])
    const marker = path.basename(root).toLowerCase()
    const leftovers = () =>
      processes().filter((p) => p.commandLine.toLowerCase().includes(marker))
    await until(() => leftovers().length === 0, 15000)
    expect(leftovers().map((p) => p.commandLine)).toEqual([])
  }

  /** 一時ディレクトリを作り、install で、パッケージを入れる。node_modules/.bin を返す */
  function installWith(
    install: (dir: string) => void,
    files: Record<string, string> = {}
  ): string {
    const dir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), "cogni-shim-"))
    )
    dirs.push(dir)
    fs.writeFileSync(path.join(dir, "package.json"), '{"private":true}')
    for (const [name, text] of Object.entries(files))
      fs.writeFileSync(path.join(dir, name), text)
    install(dir)
    return path.join(dir, "node_modules", ".bin")
  }

  /**
   * PATH の pnpm を、node で実行する。pnpm.cmd は、spawn で起動できない。
   * ランナーの pnpm.cmd は、npm が作ったもので、スクリプトでなく pnpm.exe を指す。読める形ではない。隣の本体を使う
   */
  function runPnpm(args: string[], cwd: string): void {
    const cli = (process.env.PATH ?? "")
      .split(path.delimiter)
      .map((dir) => path.join(dir, "node_modules", "pnpm", "bin", "pnpm.mjs"))
      .find((file) => fs.existsSync(file))
    // ワークフローは、pnpm を、npm のグローバルに入れる。入れ方を変えたら、ここを直す
    if (!cli)
      throw new Error(
        "pnpm の本体(node_modules/pnpm/bin/pnpm.mjs)が、PATH の要素の隣に無い"
      )
    execFileSync(process.execPath, [cli, ...args], {
      cwd,
      stdio: "pipe",
      timeout: 200000
    })
  }

  const YARN = "yarn@1.22.22"

  test("npm で入れた pyright-langserver を、起動して、止める", async () => {
    const bin = npmInstall(PYRIGHT)
    await startAndStop(bin, "pyright-langserver", ".py", "python")
  }, 240000)

  // pyright は、設定に Python のパスが無いと、python という名前だけのコマンドを起動する。
  // Windows は、名前だけのコマンドを、カレントディレクトリから先に探す。言語サーバーのカレントディレクトリは、ワークスペースのルートである。
  // 対策の前は、ルートに置いた python.exe が、起動された(#179 で実測した)。
  // 承認の経路は、通さない。承認は、言語サーバーの定義に対するもので、言語サーバーが起動する子プロセスには、及ばない
  // bun test では飛ばす。テストを動かす実行ファイルを python.exe として置き、NODE_OPTIONS の --require で印を書かせるが、bun は NODE_OPTIONS を読まない
  test.skipIf(process.versions.bun !== undefined)(
    "ワークスペースのルートに置いた python.exe を、pyright が起動しない。PATH の python を起動する",
    async () => {
      const bin = npmInstall(PYRIGHT)
      const root = path.dirname(path.dirname(bin))
      // 印: node.exe を python.exe という名前で置く。起動されると、NODE_OPTIONS で読み込むスクリプトが、自分の実行ファイルを書く
      const slashed = (file: string) => file.replaceAll("\\", "/")
      const marker = slashed(path.join(root, "ran.txt"))
      const hook = slashed(path.join(root, "hook.cjs"))
      fs.writeFileSync(
        hook,
        `require("fs").appendFileSync(${JSON.stringify(marker)}, process.execPath + " " + JSON.stringify(process.argv.slice(1)) + "\\n")\n`
      )
      const PLANTED = ["python.com", "python.exe", "python3.exe", "py.exe"]
      for (const name of PLANTED)
        fs.copyFileSync(process.execPath, path.join(root, name))
      // PATH の python。pyright が Python を探したことを、これが起動されたことで知る
      const onPath = fs.realpathSync.native(
        fs.mkdtempSync(path.join(os.tmpdir(), "cogni-python-"))
      )
      dirs.push(onPath)
      fs.copyFileSync(process.execPath, path.join(onPath, "python.exe"))
      const file = path.join(root, "a.py")
      fs.writeFileSync(file, "import os\nx: int = 1\n")
      const definition: ServerDefinition = {
        name: "pyright",
        command: "pyright-langserver",
        args: ["--stdio"],
        extensionToLanguage: { ".py": "python" },
        env: {
          PATH: [bin, path.dirname(process.execPath), onPath].join(
            path.delimiter
          ),
          NODE_OPTIONS: `--require ${hook}`
        },
        source: "user"
      }
      const server = await LanguageServer.start(
        definition,
        root,
        DEFAULT_TIMINGS,
        { preferLocalBin: false }
      )
      started.push(server)
      await server.sync(file, "python", fs.readFileSync(file, "utf8"))
      await server
        .request("textDocument/hover", {
          textDocument: { uri: pathToFileURL(file).href },
          position: { line: 1, character: 0 }
        })
        .catch(() => undefined)
      const rows = () =>
        fs.existsSync(marker)
          ? fs.readFileSync(marker, "utf8").split("\n").filter(Boolean)
          : []
      const startsWith = (row: string, dir: string) =>
        row.toLowerCase().startsWith(`${dir.toLowerCase()}\\`)
      // pyright が、PATH の python を起動するのを待つ
      await until(() => rows().some((row) => startsWith(row, onPath)), 60000)
      await server.stop()
      const ran = rows()
      expect(
        ran.filter((row) => startsWith(row, onPath)).length,
        `pyright が、PATH の python を起動しなかった。印の全体:\n${ran.join("\n")}`
      ).toBeGreaterThan(0)
      // ルートに置いたものは、起動されない
      expect(
        ran.filter((row) =>
          PLANTED.some((name) =>
            row.toLowerCase().startsWith(path.join(root, name).toLowerCase())
          )
        )
      ).toEqual([])
    },
    240000
  )

  test("pnpm で入れた実物の言語サーバーを、起動して、止める", async () => {
    // pnpm の .cmd は、NODE_PATH を設定する。設定せずに、起動できる
    const bin = installWith(
      (dir) => runPnpm(["add", TS_LANGUAGE_SERVER, TYPESCRIPT, PYRIGHT], dir),
      // 一時ディレクトリを、ほかのワークスペースの一部として扱わせない
      { "pnpm-workspace.yaml": "packages: []\n" }
    )
    const text = fs.readFileSync(
      path.join(bin, "pyright-langserver.cmd"),
      "utf8"
    )
    expect(text).toContain("NODE_PATH")
    expect(shimTarget(text), text).toBe("..\\pyright\\langserver.index.js")
    await startAndStop(bin, "typescript-language-server", ".ts", "typescript")
    await startAndStop(bin, "pyright-langserver", ".py", "python")
  }, 240000)

  test("yarn 1 で入れた実物の言語サーバーを、起動して、止める", async () => {
    const yarnBin = npmInstall(YARN)
    const yarnJs = path.join(yarnBin, "..", "yarn", "bin", "yarn.js")
    const bin = installWith((dir) => {
      execFileSync(
        process.execPath,
        [yarnJs, "add", TS_LANGUAGE_SERVER, TYPESCRIPT, PYRIGHT],
        { cwd: dir, stdio: "pipe", timeout: 200000 }
      )
    })
    const text = fs.readFileSync(
      path.join(bin, "pyright-langserver.cmd"),
      "utf8"
    )
    expect(shimTarget(text), text).toBe("..\\pyright\\langserver.index.js")
    await startAndStop(bin, "typescript-language-server", ".ts", "typescript")
    await startAndStop(bin, "pyright-langserver", ".py", "python")
  }, 240000)

  test("npm で入れた実物の言語サーバーを、名前だけのコマンドで起動して、止める", async () => {
    const bin = npmInstall(TS_LANGUAGE_SERVER, TYPESCRIPT)
    // 言語サーバーは、ワークスペースの node_modules から TypeScript を探す
    const root = path.dirname(path.dirname(bin))
    const definition: ServerDefinition = {
      name: "typescript",
      command: "typescript-language-server",
      args: ["--stdio"],
      extensionToLanguage: { ".ts": "typescript" },
      env: { PATH: [bin, path.dirname(process.execPath)].join(path.delimiter) },
      source: "user"
    }
    const options = { preferLocalBin: false }
    const server = await LanguageServer.start(
      definition,
      root,
      DEFAULT_TIMINGS,
      options
    )
    started.push(server)
    expect(server.hasExited).toBe(false)
    expect(server.capabilities.hoverProvider).toBeTruthy()
    // 言語サーバーは、tsserver を子プロセスとして起動する。tsserver が現れるまで待つ
    const pid = server.pid ?? 0
    const isTsserver = (p: Process) => /tsserver/i.test(p.commandLine)
    let children: Process[] = []
    await until(() => {
      children = descendants(pid)
      return children.some(isTsserver)
    }, 60000)
    expect(
      children.filter(isTsserver).length,
      children.map((p) => p.commandLine).join("\n")
    ).toBeGreaterThan(0)
    // 止めた後の検査は、コマンドラインの中の、一時ディレクトリの名前に頼る。tsserver のコマンドラインが、その名前を含むことを、先に確かめる
    const marker = path.basename(root).toLowerCase()
    const named = (p: Process) => p.commandLine.toLowerCase().includes(marker)
    const tsservers = children.filter(isTsserver)
    expect(tsservers.filter(named), tsservers[0]?.commandLine).toEqual(
      tsservers
    )
    await server.stop()
    expect(server.hasExited).toBe(true)
    // 止めた後に、このワークスペースのプロセスが、1つも残らない。親子の関係が切れたプロセスも、見つかる
    const leftovers = () => processes().filter(named)
    await until(() => leftovers().length === 0, 15000)
    expect(leftovers().map((p) => p.commandLine)).toEqual([])
    // コマンドラインに名前の入らない子孫も、残らない
    await until(() => !children.some((p) => alive(p.pid)), 10000)
    expect(children.filter((p) => alive(p.pid))).toEqual([])
    // 強制的に終了した後も、同じワークスペースで起動し直せる
    const again = await LanguageServer.start(
      definition,
      root,
      DEFAULT_TIMINGS,
      options
    )
    started.push(again)
    expect(again.capabilities.hoverProvider).toBeTruthy()
    await again.stop()
    expect(again.hasExited).toBe(true)
  }, 240000)
})
