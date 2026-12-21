// vi.waitFor は bun test に無いため、同じ形の待ち関数を置く。
export async function waitFor(
  fn: () => void | Promise<void>,
  { timeout = 1000, interval = 10 } = {}
): Promise<void> {
  const deadline = performance.now() + timeout
  for (;;) {
    try {
      await fn()
      return
    } catch (error) {
      if (performance.now() >= deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, interval))
    }
  }
}
