import { createHash, randomBytes } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import {
  canonicalDefinition,
  needsApproval,
  type ServerDefinition
} from "./config.js"
import { isBareName } from "./windows-command.js"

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

/**
 * リポジトリが決めた値を、先頭の3行に載せる形にする。JSON の形にし、印字できる ASCII のほかを \uXXXX の形に置き換える。
 * 似た引用符、全角の空白、幅の無い文字、全角の文字で、固定の語や省いた印を装えない。1文字が1桁になるので、長さで桁数が決まる。
 * 代償として、日本語の値はエスケープの並びになる。読める形は、5行目の定義の全体と設定ファイルにある
 */
const ascii = (value: unknown): string =>
  JSON.stringify(value).replace(
    /[^ -~]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
  )

const COMMAND_CHARS = 40
const COMMAND_HEAD_CHARS = 12
/** 省いた印「 …(N桁を省略)… 」のおよその桁数 */
const OMIT_MARK_CHARS = 16
const ENV_KEYS_CHARS = 80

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

const NAME = "名前(node_modules/.bin か PATH)"
const DOTS = "、. や .. や // を含む"

/**
 * コマンドのパスが、. か .. か空の区切りを含むか。先頭の ./ だけは数えない。
 * 含むパスは、見えている先頭と違うディレクトリのファイルを指し得る
 */
function hasDotSegments(command: string): boolean {
  const root = command.startsWith("/") ? "/" : ""
  const segments = command.slice(root.length).split("/")
  return segments.some((segment, index) => {
    if (segment === "..") return true
    if (segment === ".") return root !== "" || index > 0
    // 末尾の空は、末尾の区切り
    return segment === "" && index < segments.length - 1
  })
}

/**
 * Windows のコマンドの探し方。\ も区切りである。
 * 絶対パスは、ドライブと区切りで始まるもの(C:\…)と、ホストと共有の名前のあるもの(\\host\share\…)に限る。
 * C:name と \name と \\host は、今のドライブや、ドライブごとの今のディレクトリで、指す先が変わる
 */
function windowsCommandKind(command: string): string {
  if (isBareName(command)) return NAME
  // 1:\x のように、1文字目が英字でないドライブの形は、Windows がどう読むかを確かめていない。絶対パスとしない
  const drive = /^[^\\/:]:/.test(command)
  const letter = /^[A-Za-z]:/.test(command)
  const rest = drive ? command.slice(2) : command
  const lead = /^[\\/]*/.exec(rest)?.[0].length ?? 0
  const segments = rest.slice(lead).split(/[\\/]/)
  const shared = !drive && lead === 2
  let kind = "相対パス"
  if (drive) kind = letter && lead > 0 ? "絶対パス" : "場所の決まらないパス"
  else if (
    shared &&
    segments.length > 1 &&
    segments[0] !== "" &&
    segments[1] !== ""
  )
    kind = "絶対パス"
  else if (lead > 0) kind = "場所の決まらないパス"
  // 先頭の区切りは、ドライブの後に1つ、共有の前に2つまでである
  const doubled = lead > (drive ? 1 : 2)
  const dots = segments.some((segment, index) => {
    if (segment === "..") return true
    // \\.\ は、機器の名前の空間の印である
    if (segment === ".")
      return !(index === 0 && (shared || (!drive && lead === 0)))
    return segment === "" && index < segments.length - 1
  })
  return doubled || dots ? `${kind}${DOTS}` : kind
}

/**
 * コマンドの探し方を、文字列の形だけで決める。ファイルシステムは引かない。
 * 引いて見せると、見せた時点と起動する時点で結果が違い得る。
 * 名前だけのコマンドは、ワークスペースの node_modules/.bin か PATH から探す。相対パスは、ワークスペースの中のファイルを指す
 */
function commandKind(command: string, windows: boolean): string {
  if (windows) return windowsCommandKind(command)
  if (!command.includes("/")) return NAME
  const kind = command.startsWith("/") ? "絶対パス" : "相対パス"
  return hasDotSegments(command) ? `${kind}${DOTS}` : kind
}

/** エスケープの後の文字列を、エスケープのまとまりに分ける。まとまりの途中で切ると、引用符のエスケープが割れる */
const units = (escaped: string): string[] =>
  escaped.match(/\\u[0-9a-f]{4}|\\.|[^\\]/g) ?? []

/** まとまりを、先頭から max 桁まで取る */
function takeHead(parts: string[], max: number): string {
  let out = ""
  for (const part of parts) {
    if (out.length + part.length > max) break
    out += part
  }
  return out
}

/** まとまりを、末尾から max 桁まで取る */
function takeTail(parts: string[], max: number): string {
  let out = ""
  for (let i = parts.length - 1; i >= 0; i--) {
    if (out.length + parts[i].length > max) break
    out = parts[i] + out
  }
  return out
}

/**
 * コマンドを見せる形にする。起動する文字列のまま見せる。
 * 文字の上で . と .. を消してから見せると、シンボリックリンクを通るパスで、表示と起動するファイルが食い違う。
 * 長いときは、中ほどを省き、省いた印を引用の外に書く。数えるのは、エスケープの後の桁である
 */
function shownCommand(command: string): string {
  const quoted = ascii(command)
  const inner = quoted.slice(1, -1)
  // 省いた印より短い分は、省かない
  if (inner.length <= COMMAND_CHARS + OMIT_MARK_CHARS) return quoted
  const parts = units(inner)
  const head = takeHead(parts, COMMAND_HEAD_CHARS)
  const tail = takeTail(parts, COMMAND_CHARS - COMMAND_HEAD_CHARS)
  return `"${head}" …(${inner.length - head.length - tail.length}桁を省略)… "${tail}"`
}

/** env のキー名。値は書かない。長ければ後ろを省く。件数は、行の先頭に別に書く */
function shownEnvKeys(def: ServerDefinition): string {
  const keys = ascii(Object.keys(def.env ?? {}))
  return keys.length > ENV_KEYS_CHARS
    ? `${takeHead(units(keys), ENV_KEYS_CHARS)} …(省略)`
    : keys
}

/** null は、言語サーバーへ送るので、有ると書く */
const has = (value: unknown): string => (value === undefined ? "無" : "有")

/**
 * ダイアログに見せる文面。6行で、行の数は定義の内容で変わらない。
 * Claude Code は、文面の先頭の数行(実測では3行か4行)だけを表示し、各行を端末の幅で切り詰める。端末の幅は分からない。
 * 先頭の3行は、次の規則で作る。
 * - 行の先頭に、リポジトリが決められない語(設定ファイルの名前、件数、有無、知らせ)を置く。リポジトリの値は、行の最後に置く。
 *   どの幅で切れても、消えるのは値だけになる。
 * - リポジトリの値は、起動に使う文字列そのものを、印字できる ASCII にして見せる。表示のために変換せず、ファイルシステムも引かない。
 * 先頭の3行が保証するのは、設定ファイルの名前・件数・有無・知らせまでである。値の全体は、設定ファイルで確かめる
 */
export function approvalMessage(
  def: ServerDefinition,
  windows = process.platform === "win32"
): string {
  const file =
    def.source === "projectLocal"
      ? ".claude/cogni-code.local.json"
      : ".claude/cogni-code.json"
  return [
    `承認の前に ${file} を確認。サーバー: ${ascii(def.name)}`,
    `引数 ${def.args.length}件、${commandKind(def.command, windows)}。コマンド: ${shownCommand(def.command)} 引数: ${ascii(def.args)}`,
    `env ${Object.keys(def.env ?? {}).length}件、settings ${has(def.settings)}、initializationOptions ${has(def.initializationOptions)}。キー: ${shownEnvKeys(def)}`,
    `設定ファイル: ${displaySafe(JSON.stringify(def.sourcePath ?? ""))}`,
    `サーバー定義の全体: ${displaySafe(canonicalDefinition(def))}`,
    "承認すると、このリポジトリとその worktree で、この定義のコマンドが起動する。"
  ].join("\n")
}

const STORE_FILE = "cogni-code-approvals.json"

/**
 * 承認の記録の置き場。上から順に当てる。
 * - CLAUDE_PLUGIN_DATA か PLUGIN_DATA があれば <その値>/approvals.json
 * - クライアントが Codex なら <CODEX_HOME か ~/.codex>、Grok なら ~/.grok の下
 * - どれでもなければ <CLAUDE_CONFIG_DIR か ~/.claude> の下
 * clientName は、MCP の initialize でクライアントが名乗った名前
 */
export function approvalStorePath(
  env: NodeJS.ProcessEnv,
  clientName?: string
): string {
  const dataDir = env.CLAUDE_PLUGIN_DATA || env.PLUGIN_DATA
  if (dataDir) return join(dataDir, "approvals.json")
  const client = clientName?.toLowerCase() ?? ""
  if (client.startsWith("codex"))
    return join(env.CODEX_HOME || join(homedir(), ".codex"), STORE_FILE)
  if (client.startsWith("grok")) return join(homedir(), ".grok", STORE_FILE)
  return join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), STORE_FILE)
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
  /** 出ているダイアログの待ちを打ち切る関数。尋ねている間だけ登録する。残すと、尋ねた回数に比例してメモリが増える */
  private readonly asking = new Set<() => void>()
  /** 記録への書き込みを1つずつ行うための列 */
  private writing: Promise<void> = Promise.resolve()

  constructor(
    /** 記録のパス。関数で渡すと、使うたびに呼ぶ。クライアントの名前が決まる前に作るときに使う */
    private readonly store: string | (() => string),
    private readonly ask: Asker,
    private readonly now: () => Date = () => new Date()
  ) {}

  private get storePath(): string {
    return typeof this.store === "string" ? this.store : this.store()
  }

  /** 答えを待っているダイアログの数 */
  get pendingAsks(): number {
    return this.asking.size
  }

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
    // 時間切れの後は、ほかの呼び出しが出しているダイアログの答えを待たない。待つと、1回の呼び出しが上限の2倍近く止まる
    if (this.absent) return this.decide(key, def, mainWorktree)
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
      // ほかの定義のダイアログが時間切れになったら、このダイアログの答えも待たない。
      // 待つと、1回の呼び出しが上限の2倍近く止まる。打ち切った後に届いた答えは、捨てる
      let stop: () => void = () => {}
      const stopped = new Promise<"timed-out">((resolve) => {
        stop = () => resolve("timed-out")
      })
      this.asking.add(stop)
      try {
        const answer = this.ask(approvalMessage(def))
        answer.catch(() => {})
        outcome = await Promise.race([answer, stopped])
      } finally {
        this.asking.delete(stop)
      }
    } catch {
      return "cancelled"
    }
    if (outcome === "declined") this.declined.add(key)
    if (outcome === "timed-out") {
      this.absent = true
      for (const stop of this.asking) stop()
    }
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
