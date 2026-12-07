import fs from "node:fs"

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * cond が真になるまで待つ。固定の時間を待つ代わりに使う。
 * 上限は、負荷のかかった環境でも届く長さにする。上限に達したら、what を添えて失敗する
 */
export async function until(
  cond: () => boolean,
  what = "条件",
  ms = 10_000
): Promise<void> {
  const deadline = performance.now() + ms
  while (!cond()) {
    if (performance.now() > deadline)
      throw new Error(`${what}が、${ms}ms 待っても満たされなかった`)
    await sleep(10)
  }
}

/** 外から解決できる Promise。「ここまで進んだ」ことを、別の処理へ知らせるために使う */
export function signal(): { promise: Promise<void>; fire: () => void } {
  let fire: () => void = () => {}
  const promise = new Promise<void>((resolve) => {
    fire = resolve
  })
  return { promise, fire }
}

/** 偽の言語サーバーが、起動してログに boot を書いたか */
export const hasBooted = (logPath: string): boolean =>
  fs.existsSync(logPath) && fs.readFileSync(logPath, "utf8").includes('"boot"')
