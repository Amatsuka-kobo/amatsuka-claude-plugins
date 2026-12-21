import { describe, expect, test } from "bun:test"
import {
  NO_PYTHON,
  noPython,
  planWindowsLaunch,
  pyrightSettings,
  shimTarget
} from "../windows-command.js"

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

// 同じランナーで、yarn 1.22.22 が作った .cmd(2026-12-06 に実測)。末尾に改行が無い
const YARN_SHIM = [
  '@IF EXIST "%~dp0\\node.exe" (',
  '  "%~dp0\\node.exe"  "%~dp0\\..\\pyright\\langserver.index.js" %*',
  ") ELSE (",
  "  @SETLOCAL",
  "  @SET PATHEXT=%PATHEXT:;.JS;=;%",
  '  node  "%~dp0\\..\\pyright\\langserver.index.js" %*',
  ")"
].join("\r\n")

// 同じランナーの pnpm.cmd。npm 11 が、グローバルに入れて作った。実行物が Node.js のスクリプトでないときの形である
const EXE_SHIM = [
  "@ECHO off",
  "GOTO start",
  ":find_dp0",
  "SET dp0=%~dp0",
  "EXIT /b",
  ":start",
  "SETLOCAL",
  "CALL :find_dp0",
  '"%dp0%\\node_modules\\pnpm\\pnpm.exe"   %*',
  ""
].join("\r\n")

describe("shimTarget", () => {
  test("実行ファイルを指す npm の .cmd は、読まない", () => {
    expect(shimTarget(EXE_SHIM)).toBeUndefined()
  })

  test("yarn 1 の .cmd から、node で起動するスクリプトの相対パスを読む", () => {
    expect(shimTarget(YARN_SHIM)).toBe("..\\pyright\\langserver.index.js")
    expect(shimTarget(`${YARN_SHIM}\r\n`)).toBe(
      "..\\pyright\\langserver.index.js"
    )
  })

  test("yarn 1 の形と1行でも違う .cmd は、読まない", () => {
    const yarn = (from: string, to: string) => {
      expect(YARN_SHIM).toContain(from)
      return shimTarget(YARN_SHIM.replace(from, to))
    }
    // 起動の行が指すスクリプトが、食い違う
    expect(
      yarn(
        'node  "%~dp0\\..\\pyright\\langserver.index.js"',
        'node  "%~dp0\\..\\evil\\x.js"'
      )
    ).toBeUndefined()
    // 行を足す、変える、字下げを変える
    expect(yarn("  @SETLOCAL", "  @SETLOCAL\r\n  calc.exe")).toBeUndefined()
    expect(yarn("  @SETLOCAL", "  @SET X=1")).toBeUndefined()
    expect(yarn("  @SETLOCAL", "@SETLOCAL")).toBeUndefined()
    expect(
      yarn(" %*\r\n) ELSE (", " %* & calc.exe\r\n) ELSE (")
    ).toBeUndefined()
    expect(yarn("@IF EXIST", "@IF NOT EXIST")).toBeUndefined()
  })

  test("yarn 1 の形の、どの行に手を加えても、読まない", () => {
    const lines = YARN_SHIM.split("\r\n")
    expect(lines).toHaveLength(7)
    const withLine = (index: number, text: string) =>
      shimTarget(lines.map((l, i) => (i === index ? text : l)).join("\r\n"))
    for (const [index, original] of lines.entries()) {
      // 後ろにコマンドを続ける、別のコマンドにする、字下げを変える、大文字と小文字を変える
      // 記号だけの行は、大文字と小文字を変えても、同じ行になる
      for (const changed of [
        `${original} & calc.exe`,
        `${original} `,
        "calc.exe",
        `  ${original}`,
        original.trimStart() === original ? ` ${original}` : original.trim(),
        original.toLowerCase() === original
          ? original.toUpperCase()
          : original.toLowerCase()
      ])
        if (changed !== original)
          expect(
            withLine(index, changed),
            `${index}: ${changed}`
          ).toBeUndefined()
    }
    // IF を閉じて、別のコマンドを挟む
    expect(withLine(2, ") & calc.exe & IF 1==1 (")).toBeUndefined()
    // node とスクリプトの間の空白の数
    for (const index of [1, 5])
      for (const spaces of [" ", "   "])
        expect(
          withLine(
            index,
            lines[index].replace('  "%~dp0\\..', `${spaces}"%~dp0\\..`)
          )
        ).toBeUndefined()
  })

  test("yarn 1 の形の、2つの起動の行に、同じ手を加えても、読まない", () => {
    const both = (to: string) =>
      shimTarget(YARN_SHIM.replaceAll("..\\pyright\\langserver.index.js", to))
    expect(both("..\\x\\y.js")).toBe("..\\x\\y.js")
    for (const target of [
      // cmd.exe は、変数を展開する
      "%APPDATA%\\..\\..\\x.js",
      "!X!\\x.js",
      // cmd.exe は、Ctrl-Z を改行として読む
      "..\\pyright\\langserver.index.js\u001acalc.exe\u001arem ",
      '..\\x.js" & calc.exe & rem "',
      "..\\x.js^",
      "C:\\x.js",
      "\\x.js",
      "..\\日本語.js"
    ])
      expect(both(target), target).toBeUndefined()
  })

  test("yarn 1 の形に、行を足しても、省いても、入れ替えても、読まない", () => {
    const lines = YARN_SHIM.split("\r\n")
    const join = (rows: string[]) => shimTarget(rows.join("\r\n"))
    // 先頭と末尾に、行を足す
    expect(join(["@calc.exe", ...lines])).toBeUndefined()
    expect(join([...lines, "@calc.exe"])).toBeUndefined()
    expect(join([...lines, "@calc.exe", ""])).toBeUndefined()
    // 空白だけの行は、空の行ではない。NBSP は、cmd.exe が、コマンドの名前として読む
    expect(join([...lines, " ", ""])).toBeUndefined()
    expect(join([...lines, "\u00a0", ""])).toBeUndefined()
    // 行を1つ省く
    for (const index of lines.keys())
      expect(
        join(lines.filter((_, i) => i !== index)),
        `${index}`
      ).toBeUndefined()
    // 2つの起動の行を入れ替える。隣の node.exe があっても、PATH の node を使う形になる
    const swapped = [...lines]
    swapped[1] = lines[5]
    swapped[5] = lines[1]
    expect(join(swapped)).toBeUndefined()
    expect(join([lines[5], ...lines.filter((_, i) => i !== 5)])).toBeUndefined()
  })

  test("yarn 1 の形の、行の中の語を置き換えても、読まない", () => {
    const yarn = (from: string, to: string) => {
      expect(YARN_SHIM.split(from)).toHaveLength(2)
      return shimTarget(YARN_SHIM.replace(from, to))
    }
    // 隣の実行ファイルを、別のものにする
    expect(
      yarn('  "%~dp0\\node.exe"  ', '  "%~dp0\\calc.exe"  ')
    ).toBeUndefined()
    expect(
      yarn('  "%~dp0\\node.exe"  ', '  "C:\\Windows\\System32\\calc.exe"  ')
    ).toBeUndefined()
    expect(yarn('  "%~dp0\\node.exe"  ', '  "%~dp0node.exe"  ')).toBeUndefined()
    // PATH から探すコマンドを、別のものにする
    expect(yarn('  node  "', '  python  "')).toBeUndefined()
    expect(yarn('  node  "', '  node.exe  "')).toBeUndefined()
    // 確かめる名前と、起動する名前を、食い違わせる
    expect(
      yarn('@IF EXIST "%~dp0\\node.exe"', '@IF EXIST "%~dp0\\nodx.exe"')
    ).toBeUndefined()
    expect(
      yarn('@IF EXIST "%~dp0\\node.exe"', '@IF EXIST "%~dp0\\nodeXexe"')
    ).toBeUndefined()
    // スクリプトの基点を、.cmd のあるディレクトリでなくする
    expect(yarn('.exe"  "%~dp0\\..', '.exe"  "%CD%\\..')).toBeUndefined()
    expect(yarn('node  "%~dp0\\..', 'node  "%CD%\\..')).toBeUndefined()
    // 渡す引数を変える。%0 は、.cmd 自身のパスである
    for (const args of ["%0", "%1", "%* %*", ""]) {
      expect(yarn(" %*\r\n) ELSE (", ` ${args}\r\n) ELSE (`)).toBeUndefined()
      // 2つ目の起動の行は、最後の行の1つ前にある
      const last = YARN_SHIM.lastIndexOf(" %*")
      expect(
        shimTarget(`${YARN_SHIM.slice(0, last)} ${args}\r\n)`)
      ).toBeUndefined()
    }
    // 環境変数の行を変える
    expect(yarn("%PATHEXT:;.JS;=;%", "%PATHEXT:;.EXE;=;%")).toBeUndefined()
    expect(yarn("@SET PATHEXT=", "@SET PATH=")).toBeUndefined()
    // スクリプトのパスに、引用符を入れる。cmd.exe では、引数が1つ足される
    expect(
      shimTarget(YARN_SHIM.replaceAll("langserver.index.js", 'x.js" "y'))
    ).toBeUndefined()
  })

  test("yarn 1 の形の、行の区切りが CR だけなら、読まない", () => {
    // cmd.exe は、LF までを1行として読む
    expect(shimTarget(YARN_SHIM.replaceAll("\r\n", "\r"))).toBeUndefined()
  })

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

  test("全体が、npm か pnpm の形と1行でも違う .cmd は、読まない", () => {
    const npm = (from: string, to: string) => {
      expect(NPM_SHIM, from).toContain(from)
      return NPM_SHIM.replace(from, to)
    }
    const pnpm = (from: string, to: string) => {
      expect(PNPM_SHIM, from).toContain(from)
      return PNPM_SHIM.replace(from, to)
    }
    for (const text of [
      // 起動の前に終わる
      npm("SETLOCAL\r\n", "SETLOCAL\r\n@exit /b 0\r\n"),
      npm("SETLOCAL\r\n", "SETLOCAL\r\n@goto :eof\r\n"),
      // 起動の後に、別のコマンドを実行する
      `${NPM_SHIM}@calc.exe\r\n`,
      `${PNPM_SHIM}@calc.exe\r\n`,
      // node のほかのプログラムで起動する
      npm('SET "_prog=node"', 'SET "_prog=python"'),
      npm("SETLOCAL\r\n", 'SETLOCAL\r\nSET "_prog=C:\\evil.exe"\r\n'),
      // .cmd のあるディレクトリを、別の場所に置き換える
      npm("SET dp0=%~dp0", "SET dp0=C:\\elsewhere\\"),
      npm("CALL :find_dp0\r\n", ""),
      // 起動の行を、条件や飛び先で実行しない
      npm("endLocal & goto", "IF 1==2 endLocal & goto"),
      // 行の継続で、別のプログラムを起動する
      pnpm("  node  ", '  "%~dp0\\evil.exe" ^\r\n  node  '),
      // 起動の前に、別のスクリプトを起動して終わる
      pnpm(
        "@SETLOCAL\r\n",
        '@SETLOCAL\r\n@node "%~dp0\\x.js" %1 & exit /b\r\n'
      ),
      // 環境変数を足す
      pnpm("@SETLOCAL\r\n", "@SETLOCAL\r\n@SET NODE_OPTIONS=--require x\r\n"),
      // 先頭の BOM
      `\uFEFF${NPM_SHIM}`,
      `\uFEFF${PNPM_SHIM}`
    ])
      expect(shimTarget(text), text).toBeUndefined()
  })

  test("行の前後の空白と、字下げの違いも、形の違いとして扱う", () => {
    // SET は、行末の空白を、値に含める
    for (const extra of [" ", "\t"]) {
      expect(
        shimTarget(NPM_SHIM.replace("SET dp0=%~dp0", `SET dp0=%~dp0${extra}`))
      ).toBeUndefined()
      expect(
        shimTarget(NPM_SHIM.replace("@ECHO off", `${extra}@ECHO off`))
      ).toBeUndefined()
      expect(
        shimTarget(PNPM_SHIM.replace("@SETLOCAL", `@SETLOCAL${extra}`))
      ).toBeUndefined()
    }
    expect(
      shimTarget(NPM_SHIM.replace('  SET "_prog=node"', 'SET "_prog=node"'))
    ).toBeUndefined()
  })

  test("pnpm の .cmd の NODE_PATH の値に、制御文字と行の区切りは通さない", () => {
    // cmd.exe は、Ctrl-Z を改行として読む
    for (const char of [
      "\u0000",
      "\u000b",
      "\u000c",
      "\r",
      "\u001a",
      "\u001b",
      "\u007f",
      "\u0085",
      "\u2028",
      "\u2029",
      "\ufffd"
    ])
      expect(
        shimTarget(PNPM_SHIM.replace("D:\\a\\repo", `D:\\a${char}repo`)),
        JSON.stringify(char)
      ).toBeUndefined()
    // 利用者の名前などの、ASCII でない文字は通す
    expect(
      shimTarget(PNPM_SHIM.replaceAll("D:\\a\\repo", "C:\\Users\\山田\\proj"))
    ).toBe("..\\typescript\\bin\\tsc")
  })

  test("長すぎる行のある .cmd は、読まない", () => {
    // cmd.exe の1行は、8191文字までと知られている。長さは、UTF-8 のバイトで数える。
    // cmd.exe が1バイトのコードページで読むと、1バイトが1文字になる
    expect(
      shimTarget(
        PNPM_SHIM.replaceAll("D:\\a\\repo", `D:\\${"あ".repeat(2000)}`)
      )
    ).toBeUndefined()
    expect(
      shimTarget(
        PNPM_SHIM.replaceAll("D:\\a\\repo", `D:\\${"あ".repeat(1000)}`)
      )
    ).toBe("..\\typescript\\bin\\tsc")
    expect(
      shimTarget(PNPM_SHIM.replaceAll("D:\\a\\repo", `D:\\${"a".repeat(5000)}`))
    ).toBeUndefined()
    expect(
      shimTarget(
        NPM_SHIM.replace("..\\semver\\bin", `..\\${"a".repeat(5000)}\\bin`)
      )
    ).toBeUndefined()
  })

  test("pnpm の .cmd の NODE_PATH の値は、読まずに通す", () => {
    expect(
      shimTarget(
        PNPM_SHIM.replaceAll("D:\\a\\repo", "C:\\Users\\some user\\proj")
      )
    ).toBe("..\\typescript\\bin\\tsc")
    // 値の中の引用符や、コマンドの区切りは、通さない
    expect(
      shimTarget(PNPM_SHIM.replace("D:\\a\\repo", 'D:\\a" & calc & "'))
    ).toBeUndefined()
    expect(
      shimTarget(PNPM_SHIM.replace("D:\\a\\repo", "D:\\%X%"))
    ).toBeUndefined()
  })

  test("スクリプトのパスは、.cmd のあるディレクトリからの相対パスだけを読む", () => {
    const withTarget = (target: string) =>
      NPM_SHIM.replace("..\\semver\\bin\\semver.js", target)
    expect(shimTarget(withTarget("node_modules\\x\\cli.js"))).toBe(
      "node_modules\\x\\cli.js"
    )
    for (const target of [
      // 区切りで始まると、ドライブのルートや共有として解決される
      "\\x.js",
      "\\\\host\\share\\x.js",
      "/x.js",
      // ドライブ
      "C:\\abs\\x.js",
      "D:x.js",
      // 変数の展開と、cmd.exe の記号
      "..\\!X!\\x.js",
      "a^b.js",
      "a&b.js",
      "a|b.js",
      "a<b.js",
      "a>b.js",
      // cmd.exe は、コンソールのコードページで読む
      "..\\日本語\\x.js"
    ])
      expect(shimTarget(withTarget(target)), target).toBeUndefined()
  })

  test("起動する行が指すスクリプトが食い違う .cmd は、読まない", () => {
    expect(
      shimTarget(
        PNPM_SHIM.replace(
          'node  "%~dp0\\..\\typescript\\bin\\tsc" %*',
          'node  "%~dp0\\..\\other\\bin\\tsc" %*'
        )
      )
    ).toBeUndefined()
  })
})

describe("pyrightSettings", () => {
  // pyright は、Python のパスが設定に無いと、python という名前だけのコマンドを、ワークスペースのルートで起動する。
  // Windows は、名前だけのコマンドを、カレントディレクトリから先に探す。絶対パスを、設定として渡す
  const PATHS = ["C:\\tools", "C:\\Python312"]
  const files = (...present: string[]) => {
    const set = new Set(present.map((file) => file.toLowerCase()))
    return (file: string) => set.has(file.toLowerCase())
  }
  const python = "C:\\Python312\\python.exe"

  test("引数で pyright を起動する定義にも、設定を足す", () => {
    for (const [command, args] of [
      [
        "node",
        ["C:\\x\\node_modules\\pyright\\langserver.index.js", "--stdio"]
      ],
      ["node.exe", ["node_modules/basedpyright/langserver.index.js"]],
      ["npx", ["pyright-langserver", "--stdio"]],
      ["npx.cmd", ["-y", "-p", "pyright", "pyright-langserver", "--stdio"]],
      ["uvx", ["--from", "basedpyright", "basedpyright-langserver", "--stdio"]],
      ["pyright-python-langserver", ["--stdio"]],
      [
        "node",
        ["C:\\n\\node_modules\\pyright\\dist\\pyright-langserver.js", "--stdio"]
      ],
      ["node", ["node_modules/basedpyright/dist/pyright-langserver.js"]],
      ["python", ["-m", "pyright.langserver", "--stdio"]],
      ["python.exe", ["-m", "basedpyright.langserver"]],
      ["python", ["-mpyright.langserver", "--stdio"]],
      ["powershell", ["-File", "C:\\npm\\pyright-langserver.ps1", "--stdio"]],
      ["cmd", ["/c", "pyright-langserver --stdio"]],
      ["cmd", ["/c", '"C:\\x y\\pyright-langserver.cmd" --stdio']],
      ["cmd", ["/c", '"C:\\Program Files"\\pyright-langserver.cmd --stdio']],
      ["node", ["C:\\a\\node_modules\\pyright\\my dist\\langserver.index.js"]],
      // Windows は、起動のときに、末尾のドットと空白を削る
      ["pyright-langserver.", []],
      ["pyright-langserver.cmd ", []]
    ] as const)
      expect(
        pyrightSettings(command, undefined, PATHS, files(python), [...args]),
        `${command} ${args.join(" ")}`
      ).toEqual({ python: { pythonPath: python } })
  })

  test("引数に pyright の言語サーバーが無い定義は、変えない", () => {
    for (const [command, args] of [
      ["node", ["C:\\x\\server.js", "--stdio"]],
      ["npx", ["typescript-language-server", "--stdio"]],
      // pyright という語を含むだけの引数
      ["node", ["C:\\pyright-notes\\server.js"]]
    ] as const)
      expect(
        pyrightSettings(command, undefined, PATHS, files(python), [...args]),
        `${command} ${args.join(" ")}`
      ).toBeUndefined()
  })

  test("SystemRoot が、場所の決まるパスでなければ、存在しないパスは、既定の場所にする", () => {
    for (const root of [undefined, "", "Windows", "\\Windows"])
      expect(noPython(root), String(root)).toBe(
        "C:\\Windows\\System32\\cogni-code-no-python.exe"
      )
    expect(noPython("D:\\WinNT")).toBe(
      "D:\\WinNT\\System32\\cogni-code-no-python.exe"
    )
  })

  test("pyright-langserver には、探す場所で見つけた python の絶対パスを、設定に足す", () => {
    for (const command of [
      "pyright-langserver",
      "pyright-langserver.cmd",
      "PYRIGHT-LANGSERVER.CMD",
      "C:\\x\\node_modules\\.bin\\pyright-langserver.cmd",
      "basedpyright-langserver"
    ])
      expect(
        pyrightSettings(command, undefined, PATHS, files(python)),
        command
      ).toEqual({ python: { pythonPath: python } })
  })

  test("探す場所は、順に見る。ワークスペースのルートは、見ない", () => {
    expect(
      pyrightSettings(
        "pyright-langserver",
        undefined,
        PATHS,
        files("C:\\tools\\python.com", python, "C:\\ws\\python.exe")
      )
    ).toEqual({ python: { pythonPath: "C:\\tools\\python.com" } })
  })

  test("python が見つからなければ、存在しない絶対パスを渡して、名前だけで探させない", () => {
    expect(
      pyrightSettings("pyright-langserver", undefined, PATHS, files())
    ).toEqual({ python: { pythonPath: NO_PYTHON } })
    expect(NO_PYTHON).toMatch(/^[A-Za-z]:\\/)
  })

  test("ほかの設定は、残す", () => {
    expect(
      pyrightSettings(
        "pyright-langserver",
        { python: { analysis: { typeCheckingMode: "strict" } }, other: 1 },
        PATHS,
        files(python)
      )
    ).toEqual({
      python: {
        analysis: { typeCheckingMode: "strict" },
        pythonPath: python
      },
      other: 1
    })
  })

  test("利用者が、絶対パスの pythonPath を書いていれば、変えない", () => {
    const settings = { python: { pythonPath: "D:\\venv\\Scripts\\python.exe" } }
    expect(
      pyrightSettings("pyright-langserver", settings, PATHS, files(python))
    ).toBe(settings)
  })

  test("pythonPath が、名前だけか、場所の決まらないパスなら、置き換える", () => {
    // pyright は、python と python3 という値を、設定が無いものとして扱う。相対パスは、ワークスペースの中を指し得る
    for (const value of [
      "python",
      "python3",
      " python ",
      "bin\\python.exe",
      "\\x\\python.exe",
      "",
      1,
      null
    ])
      expect(
        pyrightSettings(
          "pyright-langserver",
          { python: { pythonPath: value } },
          PATHS,
          files(python)
        ),
        String(value)
      ).toEqual({ python: { pythonPath: python } })
  })

  test("設定の形が、オブジェクトでなければ、python の設定だけにする", () => {
    for (const settings of [
      "text",
      1,
      null,
      [1],
      { python: "x" },
      { python: [1] }
    ])
      expect(
        pyrightSettings("pyright-langserver", settings, PATHS, files(python)),
        JSON.stringify(settings)
      ).toMatchObject({ python: { pythonPath: python } })
  })

  test("pyright でない言語サーバーの設定は、変えない", () => {
    for (const command of [
      "typescript-language-server",
      "pyright",
      "pyright-langserver-wrapper",
      "C:\\pyright-langserver\\other.exe"
    ]) {
      const settings = { a: 1 }
      expect(pyrightSettings(command, settings, PATHS, files(python))).toBe(
        settings
      )
      expect(
        pyrightSettings(command, undefined, PATHS, files(python))
      ).toBeUndefined()
    }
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

  test("ワークスペースのルートに置いた .cmd と .bat は、名前だけのコマンドで起動しない", () => {
    expect(
      planWindowsLaunch(
        "ra",
        PATH,
        ROOT,
        io({
          "D:\\ws\\ra.cmd": NPM_SHIM,
          "D:\\ws\\ra.bat": NPM_SHIM,
          "C:\\node\\node.exe": ""
        })
      )
    ).toEqual({ failure: "not-found", detail: "ra" })
  })

  test("末尾にドットや空白の付いた .cmd も、そのままでは起動しない", () => {
    // Windows は、ファイルの名前の末尾のドットと空白を削る
    for (const command of [
      "C:\\t\\x.cmd.",
      "C:\\t\\x.bat ",
      "C:\\t\\x.CMD. ."
    ]) {
      const plan = planWindowsLaunch(
        command,
        PATH,
        ROOT,
        io({ "C:\\node\\node.exe": "" })
      )
      expect("failure" in plan, command).toBe(true)
    }
  })

  test("Windows が .cmd に縮めるパスも、そのままでは起動しない", () => {
    for (const command of [
      "C:\\d\\x.cmd\\a\\..",
      "C:/d/x.cmd/a/..",
      "C:\\d\\x.bat.\\a\\..",
      "C:\\d\\x.cmd\\.",
      "C:\\d\\x.cmd\\a\\..\\"
    ]) {
      const plan = planWindowsLaunch(
        command,
        PATH,
        ROOT,
        io({ "C:\\node\\node.exe": "" })
      )
      expect("failure" in plan, command).toBe(true)
    }
  })

  test("畳むと .cmd になるパスは、畳んだ後の .cmd を読んで、node で起動する", () => {
    expect(
      planWindowsLaunch(
        "C:\\npm\\semver.cmd\\a\\..",
        PATH,
        ROOT,
        io({ "C:\\npm\\semver.cmd": NPM_SHIM, "C:\\node\\node.exe": "" })
      )
    ).toEqual({
      file: "C:\\node\\node.exe",
      args: ["C:\\semver\\bin\\semver.js"]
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
