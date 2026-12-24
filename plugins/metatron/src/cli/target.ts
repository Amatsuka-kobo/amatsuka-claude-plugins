// `--architecture <相対パス>` で対象の ARCHITECTURE を選ぶ。
//
// 受け付けるのは、管理する文書(`document`)と `paths.architecture` に挙げた文書だけである。
// パスは docRoot からの相対で受け、解決した絶対パスを一覧と照らす。
// 省いたときは管理する文書を対象にする。

import path from "node:path"
import { ARCHITECTURE_PATH, type ResolvedConfig } from "../lib/config.js"
import { stringFlag } from "./args.js"

export interface ArchitectureTarget {
  /** 対象の文書の絶対パス。 */
  path: string
  /** docRoot からの相対パス(区切りは `/`)。 */
  relative: string
  /** 走査と検査の基準ディレクトリ。ルートなら docRoot、フォルダの文書ならそのフォルダ。 */
  baseDir: string
}

export type TargetResult =
  | { ok: true; target: ArchitectureTarget }
  | { ok: false; message: string }

function relativeOf(docRoot: string, p: string): string {
  return path.relative(docRoot, p).split(path.sep).join("/")
}

/** 受け付ける文書の相対パスの一覧。拒否のメッセージに載せる。 */
export function acceptedTargets(config: ResolvedConfig): string[] {
  return [
    config.architectureRelative,
    ...config.folderArchitecturePaths.map((p) => relativeOf(config.docRoot, p))
  ]
}

export function resolveTarget(
  config: ResolvedConfig,
  flags: Record<string, string | true>
): TargetResult {
  const root: ArchitectureTarget = {
    path: config.architecturePath,
    relative: config.architectureRelative,
    baseDir: config.docRoot
  }
  if (flags.architecture === undefined) return { ok: true, target: root }

  const raw = stringFlag(flags, "architecture")?.trim() ?? ""
  const accepted = acceptedTargets(config).join(" / ")
  if (raw === "" || path.isAbsolute(raw)) {
    return {
      ok: false,
      message: `--architecture には docRoot からの相対パスを渡してください。受け付ける文書: ${accepted}`
    }
  }

  const resolved = path.resolve(config.docRoot, raw)
  if (resolved === config.architecturePath) return { ok: true, target: root }
  if (config.folderArchitecturePaths.includes(resolved)) {
    return {
      ok: true,
      target: {
        path: resolved,
        relative: relativeOf(config.docRoot, resolved),
        baseDir: path.dirname(resolved)
      }
    }
  }
  const hint =
    config.document === ARCHITECTURE_PATH
      ? "(フォルダの文書は metatron.config.json の paths.architecture に挙げる)"
      : `(document が ${config.document} のときは、フォルダの文書を対象にできません)`
  return {
    ok: false,
    message: `${raw} は metatron の対象の文書ではありません。受け付ける文書: ${accepted}${hint}`
  }
}
