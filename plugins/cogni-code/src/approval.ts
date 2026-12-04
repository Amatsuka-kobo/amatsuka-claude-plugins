import { createHash, randomBytes } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import {
  canonicalDefinition,
  needsApproval,
  type ServerDefinition
} from "./config.js"

/** 承認・断り・取り消し */
export type ApprovalOutcome = "approved" | "declined" | "cancelled"

/** 利用者に尋ねる処理。message を見せ、答えを返す。尋ねられないときは "cancelled" を返すか、例外を投げる */
export type Asker = (message: string) => Promise<ApprovalOutcome>

/** JSON.stringify(mainWorktree)、改行、canonicalDefinition(def) を連結した文字列の SHA-256。16進の64文字 */
export function approvalKey(
  mainWorktree: string,
  def: ServerDefinition
): string {
  return createHash("sha256")
    .update(`${JSON.stringify(mainWorktree)}\n${canonicalDefinition(def)}`)
    .digest("hex")
}

// JSON.stringify がそのまま出力する文字のうち、表示を変え得るもの。
// DEL と C1 制御文字、行と段落の区切り、文字の向きを変える文字
const DISPLAY_UNSAFE =
  /[\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g

/** JSON の文字列に残る、表示を変え得る文字を \uXXXX の形に置き換える */
function displaySafe(json: string): string {
  return json.replace(
    DISPLAY_UNSAFE,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
  )
}

/** ダイアログに見せる文面。リポジトリが決めた値は、JSON の形で1行にして見せる */
export function approvalMessage(def: ServerDefinition): string {
  return [
    "cogni-code: プロジェクトの設定が、次の言語サーバーを起動しようとしている。",
    `設定ファイル: ${displaySafe(JSON.stringify(def.sourcePath ?? ""))}`,
    `サーバー定義: ${displaySafe(canonicalDefinition(def))}`,
    "承認すると、このリポジトリとその worktree で、この定義のコマンドが起動する。"
  ].join("\n")
}

/** CLAUDE_PLUGIN_DATA があれば <その値>/approvals.json。無ければ <CLAUDE_CONFIG_DIR か ~/.claude>/cogni-code-approvals.json */
export function approvalStorePath(env: NodeJS.ProcessEnv): string {
  if (env.CLAUDE_PLUGIN_DATA)
    return join(env.CLAUDE_PLUGIN_DATA, "approvals.json")
  return join(
    env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
    "cogni-code-approvals.json"
  )
}

type Entry = {
  mainWorktree: string
  name: string
  sourcePath: string | undefined
  command: string
  approvedAt: string
}
type Store = { approved: Record<string, Entry>; broken: boolean }

export class Approvals {
  /** このプロセスで断られた鍵 */
  private readonly declined = new Set<string>()
  /** 承認されたが、記録に書けなかった鍵 */
  private readonly unsaved = new Set<string>()
  /** 尋ねている最中の鍵 */
  private readonly asking = new Map<string, Promise<ApprovalOutcome>>()
  /** 記録への書き込みを1つずつ行うための列 */
  private writing: Promise<void> = Promise.resolve()

  constructor(
    private readonly storePath: string,
    private readonly ask: Asker,
    private readonly now: () => Date = () => new Date()
  ) {}

  /**
   * def を起動してよいかを返す。
   * 承認が要らない定義は、尋ねずに "approved" を返す。
   * 記録を読み直し、鍵があれば "approved" を返す。記録への書き込みに失敗した承認は、このインスタンスが覚えていて "approved" を返す。
   * このインスタンスで断られていれば、尋ねずに "declined" を返す。
   * それ以外は、ask に approvalMessage(def) を渡して尋ねる。同じ鍵への同時の呼び出しは、1回の ask の答えを共有する
   */
  async check(
    def: ServerDefinition,
    mainWorktree: string
  ): Promise<ApprovalOutcome> {
    if (!needsApproval(def)) return "approved"
    const key = approvalKey(mainWorktree, def)
    const store = await this.read()
    // ここから asking への登録までは同期で進む。同時の呼び出しが二重に尋ねない
    if (Object.hasOwn(store.approved, key)) return "approved"
    if (this.unsaved.has(key)) return "approved"
    if (this.declined.has(key)) return "declined"
    const running = this.asking.get(key)
    if (running) return running
    const asked = this.askAndRecord(key, def, mainWorktree).finally(() =>
      this.asking.delete(key)
    )
    this.asking.set(key, asked)
    return asked
  }

  private async askAndRecord(
    key: string,
    def: ServerDefinition,
    mainWorktree: string
  ): Promise<ApprovalOutcome> {
    let outcome: ApprovalOutcome
    try {
      outcome = await this.ask(approvalMessage(def))
    } catch {
      return "cancelled"
    }
    if (outcome === "declined") this.declined.add(key)
    if (outcome !== "approved") return outcome
    const entry: Entry = {
      mainWorktree,
      name: def.name,
      sourcePath: def.sourcePath,
      command: def.command,
      approvedAt: this.now().toISOString()
    }
    const saved = this.writing.then(() => this.save(key, entry))
    this.writing = saved.catch(() => {})
    try {
      await saved
    } catch {
      // 書けなくても、このプロセスの間は承認として扱う
      this.unsaved.add(key)
    }
    return "approved"
  }

  /** 記録を読む。無い・読めない・形が違うときは0件 */
  private async read(): Promise<Store> {
    let text: string
    try {
      text = await readFile(this.storePath, "utf8")
    } catch {
      return { approved: {}, broken: false }
    }
    try {
      const json: unknown = JSON.parse(text)
      const approved = (json as { approved?: unknown } | null)?.approved
      if (
        approved !== null &&
        typeof approved === "object" &&
        !Array.isArray(approved)
      )
        return { approved: approved as Record<string, Entry>, broken: false }
    } catch {
      // 下で壊れた記録として扱う
    }
    return { approved: {}, broken: true }
  }

  /** 記録を読み直して1件を足し、一時ファイルに書いてから置き換える */
  private async save(key: string, entry: Entry): Promise<void> {
    const store = await this.read()
    await mkdir(dirname(this.storePath), { recursive: true })
    if (store.broken) await rename(this.storePath, `${this.storePath}.broken`)
    const body = { version: 1, approved: { ...store.approved, [key]: entry } }
    const tmp = `${this.storePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`
    try {
      await writeFile(tmp, `${JSON.stringify(body, null, 2)}\n`, {
        mode: 0o600
      })
      await rename(tmp, this.storePath)
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {})
      throw e
    }
  }
}
