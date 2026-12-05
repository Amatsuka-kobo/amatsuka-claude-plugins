import { describe, expect, test } from "vitest"
import { planWindowsLaunch, shimTarget } from "../windows-command.js"

// GitHub Actions の Windows のランナーで、npm 11 と pnpm 12 が作った .cmd(2026-12-06 に実測)
const NPM_SHIM = [
  "@ECHO off",
  "GOTO start",
  ":find_dp0",
  "SET dp0=%~dp0",
  "EXIT /b",
  ":start",
  "SETLOCAL",
  "CALL :find_dp0",
  "",
  'IF EXIST "%dp0%\\node.exe" (',
  '  SET "_prog=%dp0%\\node.exe"',
  ") ELSE (",
  '  SET "_prog=node"',
  "  SET PATHEXT=%PATHEXT:;.JS;=;%",
  ")",
  "",
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\..\\semver\\bin\\semver.js" %*',
  ""
].join("\r\n")

const PNPM_SHIM = [
  "@SETLOCAL",
  "@IF NOT DEFINED NODE_PATH (",
  '  @SET "NODE_PATH=D:\\a\\repo\\node_modules\\.pnpm\\typescript@6.0.3\\node_modules"',
  ") ELSE (",
  '  @SET "NODE_PATH=D:\\a\\repo\\node_modules\\.pnpm\\typescript@6.0.3\\node_modules;%NODE_PATH%"',
  ")",
  '@IF EXIST "%~dp0\\node.exe" (',
  '  "%~dp0\\node.exe"  "%~dp0\\..\\typescript\\bin\\tsc" %*',
  ") ELSE (",
  "  @SET PATHEXT=%PATHEXT:;.JS;=;%",
  '  node  "%~dp0\\..\\typescript\\bin\\tsc" %*',
  ")",
  ""
].join("\r\n")

describe("shimTarget", () => {
  test("npm と pnpm の .cmd から、node で起動するスクリプトの相対パスを読む", () => {
    expect(shimTarget(NPM_SHIM)).toBe("..\\semver\\bin\\semver.js")
    expect(shimTarget(PNPM_SHIM)).toBe("..\\typescript\\bin\\tsc")
    // 改行が LF でも読む
    expect(shimTarget(NPM_SHIM.replaceAll("\r\n", "\n"))).toBe(
      "..\\semver\\bin\\semver.js"
    )
  })

  test("node でスクリプトを起動する行が無い .cmd は、読まない", () => {
    expect(shimTarget("@echo off\r\necho hello\r\n")).toBeUndefined()
    expect(shimTarget("")).toBeUndefined()
    // スクリプトを、node を通さずに起動する
    expect(shimTarget('@"%~dp0\\..\\pkg\\bin\\x.exe" %*\r\n')).toBeUndefined()
    // node のほかのプログラムで起動する
    expect(
      shimTarget('python  "%~dp0\\..\\pkg\\bin\\x.py" %*\r\n')
    ).toBeUndefined()
  })

  test("引数を足したり、ほかのコマンドを続けたりする行は、読まない", () => {
    // 台本が足す引数は、承認のダイアログに出ない
    expect(
      shimTarget('node  "%~dp0\\..\\pkg\\x.js" --inspect %*\r\n')
    ).toBeUndefined()
    expect(
      shimTarget('node --require evil.js "%~dp0\\..\\pkg\\x.js" %*\r\n')
    ).toBeUndefined()
    expect(
      shimTarget('node  "%~dp0\\..\\pkg\\x.js" %* & calc.exe\r\n')
    ).toBeUndefined()
  })

  test("スクリプトのパスに、変数の展開や引用符があれば、読まない", () => {
    expect(
      shimTarget('node  "%~dp0\\..\\%USERNAME%\\x.js" %*\r\n')
    ).toBeUndefined()
    expect(shimTarget('node  "%~dp0\\" "x.js" %*\r\n')).toBeUndefined()
  })

  test("起動する行が指すスクリプトが食い違う .cmd は、読まない", () => {
    expect(
      shimTarget(
        '"%~dp0\\node.exe"  "%~dp0\\..\\a\\x.js" %*\r\nnode  "%~dp0\\..\\b\\x.js" %*\r\n'
      )
    ).toBeUndefined()
  })
})

describe("planWindowsLaunch", () => {
  const io = (files: Record<string, string>) => {
    const table = new Map(
      Object.entries(files).map(([file, text]) => [file.toLowerCase(), text])
    )
    return {
      isFile: (file: string) => table.has(file.toLowerCase()),
      readText: (file: string) => table.get(file.toLowerCase())
    }
  }
  const PATH = ["C:\\npm", "C:\\node"]
  const ROOT = "D:\\ws"

  test("名前だけのコマンドは、.exe を、探す場所から見つけて、そのまま起動する", () => {
    expect(
      planWindowsLaunch(
        "ra",
        PATH,
        ROOT,
        io({ "C:\\node\\ra.exe": "", "D:\\ws\\ra.exe": "" })
      )
    ).toEqual({ file: "C:\\node\\ra.exe", args: [] })
  })

  test("名前だけのコマンドが .cmd なら、指すスクリプトを、node で起動する", () => {
    expect(
      planWindowsLaunch(
        "semver",
        PATH,
        ROOT,
        io({ "C:\\npm\\semver.cmd": NPM_SHIM, "C:\\node\\node.exe": "" })
      )
    ).toEqual({
      file: "C:\\node\\node.exe",
      args: ["C:\\semver\\bin\\semver.js"]
    })
  })

  test(".cmd の隣に node.exe があれば、探す場所の先頭の node より、それを使う", () => {
    expect(
      planWindowsLaunch(
        "semver",
        ["C:\\node", "C:\\npm"],
        ROOT,
        io({
          "C:\\npm\\semver.cmd": NPM_SHIM,
          "C:\\npm\\node.exe": "",
          "C:\\node\\node.exe": ""
        })
      )
    ).toEqual({
      file: "C:\\npm\\node.exe",
      args: ["C:\\semver\\bin\\semver.js"]
    })
  })

  test("同じディレクトリに .exe と .cmd があれば、.exe を使う", () => {
    expect(
      planWindowsLaunch(
        "x",
        PATH,
        ROOT,
        io({ "C:\\npm\\x.cmd": NPM_SHIM, "C:\\npm\\x.exe": "" })
      )
    ).toEqual({ file: "C:\\npm\\x.exe", args: [] })
  })

  test("パスのコマンドが .cmd を指すなら、ルートからの相対で読み、node で起動する", () => {
    expect(
      planWindowsLaunch(
        "node_modules\\.bin\\tsc.cmd",
        PATH,
        ROOT,
        io({
          "D:\\ws\\node_modules\\.bin\\tsc.cmd": PNPM_SHIM,
          "C:\\node\\node.exe": ""
        })
      )
    ).toEqual({
      file: "C:\\node\\node.exe",
      args: ["D:\\ws\\node_modules\\typescript\\bin\\tsc"]
    })
  })

  test("パスのコマンドが .cmd でなければ、そのまま起動する", () => {
    expect(planWindowsLaunch("C:\\tools\\ra.exe", PATH, ROOT, io({}))).toEqual({
      file: "C:\\tools\\ra.exe",
      args: []
    })
    expect(planWindowsLaunch("bin\\ra", PATH, ROOT, io({}))).toEqual({
      file: "bin\\ra",
      args: []
    })
  })

  test("見つからなければ not-found", () => {
    expect(planWindowsLaunch("ra", PATH, ROOT, io({}))).toEqual({
      failure: "not-found",
      detail: "ra"
    })
    // .cmd は読めたが、node が無い
    expect(
      planWindowsLaunch(
        "semver",
        PATH,
        ROOT,
        io({ "C:\\npm\\semver.cmd": NPM_SHIM })
      )
    ).toEqual({ failure: "not-found", detail: "node" })
    // パスの .cmd が無い
    expect(planWindowsLaunch("C:\\x\\a.cmd", PATH, ROOT, io({}))).toEqual({
      failure: "not-found",
      detail: "C:\\x\\a.cmd"
    })
  })

  test("読めない形の .cmd と .bat は、起動せずに unsupported-script", () => {
    const plan = planWindowsLaunch(
      "tool",
      PATH,
      ROOT,
      io({ "C:\\npm\\tool.bat": "@echo off\r\necho hi\r\n" })
    )
    expect(plan).toMatchObject({ failure: "unsupported-script" })
    expect("detail" in plan && plan.detail).toContain("C:\\npm\\tool.bat")
  })
})
