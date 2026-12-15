import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { bundledScript } from "../../testing/run-ts.js"

const CLI = fileURLToPath(new URL("../../codiel-state-cli.ts", import.meta.url))

// codiel-state の CLI を cwd で起動する。終了コードにかかわらず stdout と stderr を返す
// (get --active は成功時にも stderr に書く)
export function runCli(cwd: string, args: string[]) {
  const r = spawnSync(process.execPath, [bundledScript(CLI), ...args], {
    cwd,
    encoding: "utf8"
  })
  return {
    code: r.status,
    out: r.status === 0 ? JSON.parse(r.stdout) : undefined,
    err: r.stderr
  }
}
