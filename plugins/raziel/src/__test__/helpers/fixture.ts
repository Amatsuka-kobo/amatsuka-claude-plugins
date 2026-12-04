import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { encodePath } from "../../lib/locate.js"

const FIXTURE = fileURLToPath(new URL("../../fixtures/config", import.meta.url))
const ROOT_FIXTURE = fileURLToPath(
  new URL("../../fixtures/root", import.meta.url)
)

// 期間より前に最後の書き込みがあったことにする記録。集計は最初の timestamp だけを読む。
const STALE = /sess-old/
const STALE_MTIME = new Date("2026-09-02T00:00:00.000Z")

// fixtures/config を一時ディレクトリへ写し、プレースホルダーを実際のパスに置き換える。
// __ROOT_ENC__ はルートのエンコード、__ROOT__ はルート、__CONFIG__ は設定のディレクトリ。
export function setupFixture(): {
  config: string
  root: string
  cleanup: () => void
} {
  const tmp = mkdtempSync(path.join(tmpdir(), "raziel-"))
  const config = path.join(tmp, "config")
  const root = path.join(tmp, "root")
  mkdirSync(root)
  cpSync(FIXTURE, config, { recursive: true })
  cpSync(ROOT_FIXTURE, root, { recursive: true })
  const replace = (s: string): string =>
    s
      .replaceAll("__ROOT_ENC__", encodePath(root))
      .replaceAll("__ROOT__", root)
      .replaceAll("__CONFIG__", config)
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      let p = path.join(dir, name)
      const renamed = path.join(dir, replace(name))
      if (renamed !== p) {
        renameSync(p, renamed)
        p = renamed
      }
      if (statSync(p).isDirectory()) walk(p)
      else {
        writeFileSync(p, replace(readFileSync(p, "utf8")))
        if (STALE.test(p)) utimesSync(p, STALE_MTIME, STALE_MTIME)
      }
    }
  }
  walk(config)
  return {
    config,
    root,
    cleanup: () => rmSync(tmp, { recursive: true, force: true })
  }
}
