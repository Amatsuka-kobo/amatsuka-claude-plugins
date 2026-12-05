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

/** 止める相手のプロセス。kill は、そのプロセスだけを止める */
type Target = { pid?: number | undefined; kill(): boolean }
/** 起動した taskkill。exit と error のどちらかを、1度だけ出す */
type Killer = {
  once(event: "exit", listener: (code: number | null) => void): unknown
  once(event: "error", listener: (err: Error) => void): unknown
  unref(): void
}

/** taskkill が終わらないときに、打ち切るまでの時間 */
const TASKKILL_TIMEOUT_MS = 10_000

/** pid のプロセスと、そこから親子でたどれるプロセスを、強制的に終了する taskkill を起動する */
function launchTaskkill(pid: number): Killer {
  return spawn(taskkillPath(), ["/pid", String(pid), "/T", "/F"], {
    stdio: "ignore",
    windowsHide: true,
    // 終わらない taskkill を残さない。打ち切ると、終了コードが null の exit が出る
    timeout: TASKKILL_TIMEOUT_MS
  })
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
    /** taskkill が終わった。働かなかったなら、相手のプロセスだけを止める。子プロセスは残る */
    const done = (worked: boolean) => {
      // 新しい taskkill の記録を、古い taskkill の遅れたイベントで消さない
      if (this.running !== killer) return
      this.running = undefined
      if (!worked) this.stopTargetOnly()
    }
    killer.once("error", () => done(false))
    killer.once("exit", (code) => done(code === 0))
    killer.unref()
  }

  private stopTargetOnly(): void {
    if (!this.exited()) this.target.kill()
  }
}
