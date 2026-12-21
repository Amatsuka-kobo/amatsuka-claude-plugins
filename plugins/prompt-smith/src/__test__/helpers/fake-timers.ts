import { vi } from "bun:test"

// vitest の偽のタイマーは setImmediate も差し替えるので、読み込んだ時点の本物を取っておく。
// bun test には vi.advanceTimersByTimeAsync が無いため、同じ名前で置き換える。
const realSetImmediate = globalThis.setImmediate

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) {
    await new Promise<void>((resolve) => realSetImmediate(resolve))
  }
}

export async function advanceTimersByTimeAsync(ms: number): Promise<void> {
  await flush()
  vi.advanceTimersByTime(ms)
  await flush()
}
