import { createHash, randomBytes } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import {
  canonicalDefinition,
  needsApproval,
  type ServerDefinition
} from "./config.js"

/** 承認・断り・取り消し・時間切れ(上限まで答えが無かった) */
export type ApprovalOutcome =
  | "approved"
  | "declined"
  | "cancelled"
  | "timed-out"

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
// 制御文字・書式の文字・行と段落の区切り・私用と未割り当ての文字・対にならないサロゲート・結合文字と、
// 既定で表示されない文字(幅の無い文字、異体字セレクタ、空白に見える字母)、点字の空白。
// 文字を列挙すると漏れるので、Unicode のカテゴリと性質で指定する
const DISPLAY_UNSAFE =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}\p{Mn}\p{Me}\p{Default_Ignorable_Code_Point}\u2800]/gu

/** JSON の文字列に残る、表示を変え得る文字を \uXXXX の形に置き換える。BMP の外は、サロゲートペアの2つにする */
function displaySafe(json: string): string {
  return json.replace(DISPLAY_UNSAFE, (c) =>
    Array.from(
      { length: c.length },
      (_, i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`
    ).join("")
  )
}

/** リポジトリが決めた値を、JSON の形で1行にする */
const shown = (value: unknown): string => displaySafe(JSON.stringify(value))

/** 長い値の後ろを省く。後ろに続く固定の文言を、端末の幅の外へ押し出させない */
const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text

const NAME_CHARS = 40
const COMMAND_CHARS = 40
const COMMAND_HEAD_CHARS = 12
const ENV_KEYS = 3
const ENV_KEY_CHARS = 24

/**
 * コマンドのパスが、. か .. か空の区切りを含むか。先頭の ./ だけは数えない。
 * 含むパスは、見えている先頭と違うディレクトリのファイルを指し得る
 */
function hasDotSegments(command: string): boolean {
  if (!command.includes("/")) return false
  const segments = command.split("/")
  return segments.some((segment, index) => {
    if (segment === "..") return true
    if (segment === ".") return index > 0
    // 先頭の空は絶対パス、末尾の空は末尾の区切り
    return segment === "" && index > 0 && index < segments.length - 1
  })
}

/**
 * コマンドを、ダイアログに見せる形にする。起動する文字列のまま見せる。
 * 文字の上で . と .. を消してから見せると、シンボリックリンクを通るパスで、表示と起動するファイルが食い違う。
 * . か .. を含むパスは、その旨を行の先頭で知らせる。
 * 長いときは、中ほどを省き、省いた印と文字数を引用の外に書く。値の中の文字で、省いた印を装えない
 */
function shownCommand(command: string): string {
  const label = hasDotSegments(command)
    ? "コマンド(パスが . や .. を含む): "
    : "コマンド: "
  if (command.length <= COMMAND_CHARS) return `${label}${shown(command)}`
  const tail = COMMAND_CHARS - COMMAND_HEAD_CHARS
  return `${label}${shown(command.slice(0, COMMAND_HEAD_CHARS))} …(${command.length - COMMAND_CHARS}文字を省略)… ${shown(command.slice(-tail))}`
}

/** 文面が扱っている、サーバー定義の項目。項目を足したら、文面のどの行に見せるかを決めてからここに加える */
type Shown =
  | "name"
  | "command"
  | "args"
  | "extensionToLanguage"
  | "env"
  | "initializationOptions"
  | "settings"
  | "startupTimeout"
  | "source"
  | "sourcePath"
/** 文面が扱っていない項目があると、型検査が落ちる */
const ALL_FIELDS_SHOWN: Exclude<keyof ServerDefinition, Shown> extends never
  ? true
  : never = true
void ALL_FIELDS_SHOWN

/**
 * コマンドと引数のほかに、起動に関わる項目を書く。
 * env は、キー名を見せる。NODE_OPTIONS や LD_PRELOAD のように、コマンドが同じでも起動の中身を変えるものがある。値は書かない。
 * ほかの項目は、有無だけを書く
 */
function otherFields(def: ServerDefinition): string {
  const fields: string[] = []
  if (def.env !== undefined) {
    const keys = Object.keys(def.env)
    const head = keys.slice(0, ENV_KEYS).map((k) => clip(k, ENV_KEY_CHARS))
    const rest = keys.length - head.length
    fields.push(`env ${shown(head)}${rest > 0 ? ` ほか${rest}件` : ""}`)
  }
  if (def.initializationOptions !== undefined)
    fields.push("initializationOptions あり")
  if (def.settings !== undefined) fields.push("settings あり")
  if (def.startupTimeout !== undefined)
    fields.push(`startupTimeout ${Number(def.startupTimeout)}`)
  return fields.length === 0 ? "なし" : fields.join("、")
}

/**
 * ダイアログに見せる文面。6行で、行の数は定義の内容で変わらない。リポジトリが決めた値は、JSON の形で1行にして見せる。
 * Claude Code は、文面の先頭の数行(実測では3行か4行)だけを表示し、各行を端末の幅で切り詰める。
 * 先頭の3行に、設定の種類・サーバー名・コマンド・引数・ほかの項目を、判断に要る順に置く。
 * 設定ファイルのパスは4行目、定義の全体は5行目に置く
 */
export function approvalMessage(def: ServerDefinition): string {
  const kind =
    def.source === "projectLocal"
      ? "プロジェクトの個人用の設定"
      : "プロジェクトの設定"
  return [
    `cogni-code: ${kind}が、言語サーバー ${shown(clip(def.name, NAME_CHARS))} を起動しようとしている。承認するか。`,
    `${shownCommand(def.command)} 引数 ${def.args.length}件: ${shown(def.args)}`,
    `ほかの項目: ${otherFields(def)}。表示が切れている場合がある。全体は設定ファイルで確かめる。`,
    `設定ファイル: ${shown(def.sourcePath ?? "")}`,
    `サーバー定義の全体: ${displaySafe(canonicalDefinition(def))}`,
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
  /**
   * このプロセスで、ダイアログに上限まで答えが無かったか。
   * 定義ごとに覚えると、名前だけを変えた定義を並べたリポジトリが、定義の数だけ呼び出しを止められる
   */
  private absent = false
  /** 承認されたが、記録に書けなかった鍵 */
  private readonly unsaved = new Set<string>()
  /** 記録を読んでから答えを記録するまでの間の鍵 */
  private readonly deciding = new Map<string, Promise<ApprovalOutcome>>()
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
   * このインスタンスで1度でも上限まで答えが無かったら、以後はどの定義も尋ねずに "timed-out" を返す。利用者が見ていない間の呼び出しを、何度も止めない。
   * それ以外は、ask に approvalMessage(def) を渡して尋ねる。同じ鍵への同時の呼び出しは、1回の ask の答えを共有する
   */
  async check(
    def: ServerDefinition,
    mainWorktree: string
  ): Promise<ApprovalOutcome> {
    if (!needsApproval(def)) return "approved"
    const key = approvalKey(mainWorktree, def)
    // 記録を読む前に登録する。答えの記録の前後に来た呼び出しが、古い記録を見て尋ね直さない
    const running = this.deciding.get(key)
    if (running) return running
    const decided = this.decide(key, def, mainWorktree).finally(() =>
      this.deciding.delete(key)
    )
    this.deciding.set(key, decided)
    return decided
  }

  private async decide(
    key: string,
    def: ServerDefinition,
    mainWorktree: string
  ): Promise<ApprovalOutcome> {
    const store = await this.read()
    if (Object.hasOwn(store.approved, key)) return "approved"
    if (this.unsaved.has(key)) return "approved"
    if (this.declined.has(key)) return "declined"
    if (this.absent) return "timed-out"
    return this.askAndRecord(key, def, mainWorktree)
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
    if (outcome === "timed-out") this.absent = true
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

  /** 記録を読む。無ければ0件。読めない・形が違うときは、壊れた記録として0件 */
  private async read(): Promise<Store> {
    let text: string
    try {
      text = await readFile(this.storePath, "utf8")
    } catch (e) {
      const missing = (e as NodeJS.ErrnoException).code === "ENOENT"
      return { approved: {}, broken: !missing }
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
