/**
 * テストの一時ディレクトリを消すときの、fs.rmSync のオプション。
 * Windows では、止めた直後のプロセスが、ディレクトリを使い続けていることがある(推定)。消せるまで、やり直す。合計で約4秒待つ。
 * Linux と macOS では、やり直さない。残ったプロセスがディレクトリに書き続けていれば、ここで失敗させる
 */
export const RM =
  process.platform === "win32"
    ? { recursive: true, force: true, maxRetries: 20, retryDelay: 20 }
    : { recursive: true, force: true }
