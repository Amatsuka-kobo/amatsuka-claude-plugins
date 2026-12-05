import { spawn } from "node:child_process"
import path from "node:path"

/**
 * Windows に付属する taskkill のパス。PATH に頼らない。
 * SystemRoot がドライブから始まる絶対パスでなければ、既定の場所を使う。空や相対パスだと、カレントディレクトリから探される
 */
export function taskkillPath(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.SystemRoot
  return path.win32.join(
    root !== undefined && /^[A-Za-z]:[\\/]/.test(root) ? root : "C:\\Windows",
    "System32",
    "taskkill.exe"
  )
}

/** pid のプロセスと、そこから親子でたどれるプロセスを、強制的に終了する taskkill の起動の仕方 */
export function taskkillCommand(
  pid: number,
  env: NodeJS.ProcessEnv = process.env
): {
  file: string
  args: string[]
  options: { stdio: "ignore"; windowsHide: true }
} {
  return {
    file: taskkillPath(env),
    args: ["/pid", String(pid), "/T", "/F"],
    options: { stdio: "ignore", windowsHide: true }
  }
}

/** 止める相手のプロセス。kill は、そのプロセスだけを止める */
type Target = { pid?: number | undefined; kill(): boolean }
/** 起動した taskkill */
type Killer = {
  on(event: "exit", listener: (code: number | null) => void): unknown
  on(event: "error", listener: (err: Error) => void): unknown
  unref(): void
  kill(): boolean
}

function launchTaskkill(pid: number): Killer {
  const { file, args, options } = taskkillCommand(pid)
  return spawn(file, args, options)
}

/**
 * Windows で、プロセスを、その子プロセスごと強制的に終了する。
 * Windows には、プロセスグループへのシグナルが無い。taskkill /T は、親のプロセスから子をたどるので、親が生きている間にだけ使える
 */
export class WindowsTreeKill {
  /** 動いている taskkill。無ければ undefined */
  private running: Killer | undefined

  constructor(
    private readonly target: Target,
    /** 止める相手が、終了していれば true */
    private readonly exited: () => boolean,
    /** taskkill が終わらないときに、打ち切るまでの時間。呼び出し元が停止を待つ1段階の時間に合わせる */
    private readonly timeoutMs: number,
    private readonly launch: (pid: number) => Killer = launchTaskkill
  ) {}

  kill(): void {
    const pid = this.target.pid
    // 終了した後は、子プロセスをたどれない。同じ pid を、別のプロセスが使っているかもしれない
    if (pid === undefined || this.exited()) return
    // 動いている taskkill は、1つまでにする。2つ目が動き出す前に、1つ目が相手を止めると、pid が空く。
    // 相手だけを先に止めることもしない。taskkill が、子プロセスをたどれなくなる
    if (this.running) return
    let killer: Killer
    try {
      killer = this.launch(pid)
    } catch {
      this.stopTargetOnly()
      return
    }
    this.running = killer
    let timer: NodeJS.Timeout | undefined
    /** taskkill が終わった。働かなかったなら、相手のプロセスだけを止める。子プロセスは残る */
    const done = (worked: boolean) => {
      clearTimeout(timer)
      // 新しい taskkill の記録を、古い taskkill の遅れたイベントで消さない。打ち切った後の終了も、ここで戻る
      if (this.running !== killer) return
      this.running = undefined
      if (!worked) this.stopTargetOnly()
    }
    // 終わらない taskkill を残さない。プロセスの終了を妨げないように、unref する
    timer = setTimeout(() => {
      done(false)
      killer.kill()
    }, this.timeoutMs)
    timer.unref()
    // error は、1つの taskkill が2度出すことがある。受ける先を外さない
    killer.on("error", () => done(false))
    killer.on("exit", (code) => done(code === 0))
    killer.unref()
  }

  private stopTargetOnly(): void {
    if (!this.exited()) this.target.kill()
  }
}
