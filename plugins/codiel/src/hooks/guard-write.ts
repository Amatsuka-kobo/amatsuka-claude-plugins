#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import {
  findActiveRun,
  type RunState,
  readCodielDirs,
  readSubState
} from "../codiel-state.js"
import {
  emit,
  findMainRoot,
  findRepoRoot,
  pass,
  readStdin,
  resolvePhysicalPath,
  subForPath
} from "./lib.js"

// この間は書き込みを止めない。intent-sync は test-loop の後なので含めない
const DOC_PHASES = new Set<string | null>([
  "intent",
  "discuss",
  "design",
  "test-spec",
  "dev-plan"
])
// テストの保護を当てるフェーズ(設計書 §6.13.6)。test-code はテストを書くフェーズなので当てない。
const TEST_GUARD_PHASES = new Set<string | null>([
  "workflow",
  "implement",
  "test-loop",
  "fix-loop",
  "intent-sync",
  "pr",
  "review",
  "triage",
  "finalize"
])

// codiel の worktree(`.codiel/worktrees/<slug>/<名前>`。設計書 §6.6.3)の中のパス。
// 1 つ目のグループは worktree のルートの相対パス、2 つ目はその worktree の中の相対パスである。
const WORKTREE_REL_RE = /^(\.codiel\/worktrees\/[^/]+\/[^/]+)(?:\/(.*))?$/

// §6.8 の docs/intents/**(直下の *.md、domains/、持続層の設計資料の design/)。フェーズを問わず通す。
// 大文字小文字を区別しない FS(macOS・Windows の既定)で綴りを変えても同じに扱うよう、i フラグを付ける。
const INTENT_DOC_RE = /^docs\/intents\/((domains|design)\/.+|[^/]+\.md$)/i

// abs か、abs のまだ無い祖先のどれかが、指す先の無い symlink か
function hasDanglingLink(abs: string): boolean {
  let cur = abs
  for (;;) {
    try {
      if (!fs.lstatSync(cur).isSymbolicLink()) return false
      try {
        fs.realpathSync(cur)
        return false
      } catch {
        return true
      }
    } catch {
      const parent = path.dirname(cur)
      if (parent === cur) return false
      cur = parent
    }
  }
}

// 実体パスへ解決する。**書き込み先とその親はまだ存在しないことがある**(新規作成)ため、
// 実在する最も近い祖先を実体パスにして、残りの区間を付け直す。例外は投げない。
// metatron の `src/guard-docs.ts` の `realpathOrParent` は親 1 つだけを解決する。ここは
// 祖先まで辿る。持続層の初回の書き込み(`docs/intents/domains/` がまだ無い)でも、
// 実体パスで返る repoRoot と座標系をそろえるためである。親が在るときの結果は同じになる。
// 2 プラグイン(metatron と codiel)は互いのインストールパスを解決できないため、import しない。
function realpathOrAncestor(abs: string): string {
  let dir = abs
  let rest = ""
  while (true) {
    try {
      return path.join(fs.realpathSync(dir), rest)
    } catch {
      const parent = path.dirname(dir)
      if (parent === dir) return abs
      rest = path.join(path.basename(dir), rest)
      dir = parent
    }
  }
}

function toPosix(p: string): string {
  return p.replaceAll("\\", "/")
}

// repoRoot 相対のパスを比べられるように、`./` と末尾の `/` を落とす。
// codiel-state の step-update が worktree の一意性を検査するときと同じ正規化である。
function normalizeRel(p: string): string {
  return path.posix.normalize(toPosix(p)).replace(/\/+$/, "")
}

// testsDir・runsDir の配下か。値が `.` ならリポジトリ全体を指す。
function underDir(repoRel: string, dir: string): boolean {
  return dir === "." || repoRel.startsWith(`${dir}/`)
}

// spec.md の frontmatter(先頭の `---` で囲む部分)の tests の値を返す(設計書 §6.13.5)。
// 値はブロックの列(`- <パス>`)か、1 行の列(`[a, b]`)で書かれる。
function frontmatterTests(text: string): string[] {
  const lines = text.split(/\r?\n/)
  if (lines[0]?.trim() !== "---") return []
  const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, "$2")
  const tests: string[] = []
  let inTests = false
  for (const line of lines.slice(1)) {
    if (line.trim() === "---") break
    const item = /^\s*-\s+(.+)$/.exec(line)
    if (inTests && (item || line.trim() === "")) {
      if (item) tests.push(unquote(item[1]))
      continue
    }
    const key = /^tests:\s*(.*)$/.exec(line)
    inTests = key !== null
    const flow = key && /^\[(.*)\]$/.exec(key[1].trim())
    if (flow) tests.push(...flow[1].split(",").map(unquote).filter(Boolean))
  }
  return tests
}

// メインの作業ツリーの `<testsDir>/**/spec.md` の tests に載ったパス(repoRoot 相対)を集める
// (設計書 §6.13.6)。worktree の中の spec.md は読まない。記録は run ブランチの HEAD と同じである。
// シンボリックリンクのディレクトリは辿らない(循環を避ける)。
function recordedTests(testsRoot: string): Set<string> {
  const found = new Set<string>()
  const walk = (dir: string): void => {
    if (!fs.existsSync(dir)) return
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name === "spec.md")
        for (const t of frontmatterTests(fs.readFileSync(p, "utf8")))
          found.add(normalizeRel(t))
    }
  }
  walk(testsRoot)
  return found
}

// p が dir そのものか、その配下か
function isUnder(p: string, dir: string): boolean {
  const rel = path.relative(dir, p)
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
  )
}

// `.codiel/config.json`。testsDir と runsDir を持つので、run の間に書き換えると、テストの保護が
// 外れる。codiel の worktree の写しも同じ形なので、パスの末尾で判定する。
// シンボリックリンクの別名は、論理パスと実体パスの両方で比べて塞ぐ。
const CODIEL_CONFIG_RE = /[/\\]\.codiel[/\\]config\.json$/i

try {
  const input = await readStdin()
  const cwd = input.cwd ?? process.cwd()
  const filePath = input.tool_input?.file_path
  if (!filePath) pass()
  const abs = path.resolve(cwd, filePath)

  // cwd がプロジェクトルートのサブディレクトリであっても、絶対パス指定での
  // 書き込みが state.json 保護をすり抜けないよう、絶対パス自体を検査する
  // (cwd 非依存)。ケース非依存 FS でのすり抜けも防ぐため大文字小文字を無視する。
  // symlink を通した別名(`link/state.json`・`alias/../state.json`)も止めるため、字句で畳んだ
  // パス・生の結合パスを実体で辿ったパス・字句で畳んだパスを実体で辿ったパスの 3 つに同じ判定を当てる。
  // `.codiel/runs` 自体が外への symlink でも止めるため、メインの作業ツリーの runs の字句パスと
  // 実体パスを求め、その配下の state.json かでも判定する(guard-bash と同じ考え方)。
  // 名前の照合(STATE_JSON_PATH_RE)は、大文字小文字を区別しない FS でのすり抜けを防ぐために残す
  // サブの archive/*.json(作り直す前と外したサブの state)も守る。
  // 番号つきの archive は、sub-reset が数と最後のファイルの内容で次の番号を決めるので守る。dropped.json は、外したサブの記録として同じ規則で守る
  const STATE_JSON_PATH_RE =
    /[/\\]\.codiel[/\\]runs[/\\].+[/\\](state\.json|archive[/\\][^/\\]+\.json)$/i
  const isStateFile = (p: string): boolean =>
    path.basename(p) === "state.json" ||
    (path.basename(path.dirname(p)) === "archive" && p.endsWith(".json"))
  const mainRoot = findMainRoot(cwd)
  const runsDirs = [
    path.join(mainRoot, ".codiel", "runs"),
    resolvePhysicalPath(mainRoot, path.join(".codiel", "runs"))
  ]
  if (
    [
      abs,
      resolvePhysicalPath(cwd, filePath),
      resolvePhysicalPath(cwd, abs)
    ].some(
      (p) =>
        STATE_JSON_PATH_RE.test(p) ||
        (isStateFile(p) && runsDirs.some((d) => p !== d && isUnder(p, d)))
    )
  )
    emit(
      "deny",
      "state.json とサブの archive/*.json は codiel-state スクリプト経由でのみ変更できます(フェーズ飛ばし・ゲート偽装の防止)"
    )

  // 基準の異なる 2 つの相対パスを持つ。同じ「rel」で複数を指すと取り違えが起きる。
  //
  // codielRel = codielRoot(`.codiel` を持つ最も近い祖先)基準。判定対象は
  // **ハーネス自身の運用資産の位置**(`.codiel/` 配下か)。
  // repoRel = repoRoot(git ルート)基準。判定対象は **intent 文書とテストの位置**
  // (`docs/intents/**`、テストの保護と `<testsDir>/`。
  // 設計書 §6.2.1・§6.3.1・§6.8・§6.13.6)。
  //
  // repoRoot と codielRoot は、git ルートの下のディレクトリでセッションを始めて
  // `.codiel` をそこに作った構成(repo/app/.codiel)では一致しない。
  //
  // **相対パスは前処理も異なる。** 揃える相手が違うためである。
  // codielRel は **論理パス基準**(abs をそのまま使う)。基準の findProjectRoot は
  // 論理パスを `path.dirname` で辿るだけで実体化しないので、こちらだけ実体パス化すると
  // symlink 越しの cwd で相対が `../` に落ち、`.codiel/` 免除が外れる。
  // repoRel は **実体パス基準**(realpathOrAncestor を通す)。基準の findRepoRoot は、
  // git の出力に従って実体パスを返す。
  // 「一貫性のため」どれか 1 つに揃えると、揃えた側の基準関数と食い違って壊れる。
  //
  // 書き込み先が worktree の中なら、2 つとも worktree の中へ写した基準で取る(下記)。
  // run は常にメインの作業ツリーで探す(設計書 §6.8 の (a))。cwd が worktree の中でも
  // findMainRoot がメインのルートを返す(mainRoot は state.json の判定の前に求めてある)。
  const run = findActiveRun(mainRoot)
  // run が active・awaiting_human の間は config.json を書き換えさせない。awaiting_human でも効かせるため、
  // status で通す分岐と、`.codiel/` 配下を通す規則より先に置く
  if (
    run &&
    (CODIEL_CONFIG_RE.test(abs) ||
      CODIEL_CONFIG_RE.test(realpathOrAncestor(abs)))
  )
    emit(
      "deny",
      ".codiel/config.json は書き換えられません。run が active・awaiting_human の間、testsDir と runsDir を書き換えて、テストの保護を外すのを防ぐためです。変更するときは、利用者が自分で変更してください"
    )
  if (!run) pass()
  // 書き込み先がサブ intent の worktree の中なら、そのサブの state で判定する。
  // サブは、親 run の workflow フェーズの間に、design から fix-loop までを自分の state で進める。
  // 親が人の判断を待つ間も、サブは並行して動くので、サブの worktree への書き込みは判定を続ける
  const sub = subForPath(run.state, mainRoot, abs)
  if (run.state.status !== "active" && !sub) pass()
  let st: RunState = run.state
  if (sub) {
    try {
      st = readSubState(
        { statePath: run.statePath, state: run.state },
        sub.slug
      )
    } catch (e) {
      emit(
        "deny",
        `サブ intent ${sub.slug} の state を読めないため、書き込みを拒否しました(${(e as Error).message})。テストの保護を当てるフェーズが分かりません。state を直さずに、人に state の不具合として知らせてください`
      )
    }
    // state の形が欠けていると、フェーズの規則を当てられない
    if (
      typeof st !== "object" ||
      st === null ||
      typeof st.phases !== "object" ||
      st.phases === null ||
      (st.phase !== null && typeof st.phases[st.phase] !== "object")
    )
      emit(
        "deny",
        `サブ intent ${sub.slug} の state の形が欠けているため、書き込みを拒否しました。テストの保護を当てるフェーズが分かりません。state を直さずに、人に state の不具合として知らせてください`
      )
  }
  const phase = st.phase
  // repoRoot は run の置き場(メインのルート)から解決する。git の子プロセスを起動するので、
  // active run があると分かってから求める。
  const repoRoot = findRepoRoot(mainRoot)
  const mainReal = realpathOrAncestor(mainRoot)
  const absReal = realpathOrAncestor(abs)
  // メインの作業ツリーとリポジトリの外(一時ディレクトリ・プラグインのデータ置き場など)は、run の
  // 成果物ではないので判定しない。run の間も、ほかのプラグインが外の一時ファイルを書けるようにする(#574)。
  // 比べるパスは 3 つある。字句で畳んだパス、実体パス、生のパスを 1 区切りずつ実体へたどったパス(symlink の後ろの `..`)である。
  // 3 つとも外にあるときだけ通す。`.codiel/worktrees` が外への symlink でも、その実体の配下は中とみなす。
  // 大文字小文字と Unicode の正規化を区別しない FS では、綴りを変えたパスが同じファイルを指す。外とみなさないよう、比べる前にそろえる。
  // 次の書き込みは、書き込み先を字句で決められないので下の判定に回す。
  // - `..` を含む生のパス。後ろに dangling link を置かれると、実体へたどれない
  // - 指す先の無い symlink を通るもの
  // - 既にあるファイルで hard link が 2 つ以上あるもの(中のファイルと同じ実体かもしれない)
  // - サブ intent の worktree への書き込み(サブの state で判定する)
  const fold = (p: string) => p.normalize("NFC").toLowerCase()
  const roots = [
    mainRoot,
    mainReal,
    repoRoot,
    realpathOrAncestor(repoRoot),
    realpathOrAncestor(path.join(mainRoot, ".codiel", "worktrees"))
  ].map(fold)
  const physical = resolvePhysicalPath(cwd, filePath)
  const inside = [abs, absReal, physical].some((t) =>
    roots.some((r) => isUnder(fold(t), r))
  )
  const hardLinked = (() => {
    try {
      const s = fs.statSync(abs)
      return s.isFile() && s.nlink > 1
    } catch {
      return false
    }
  })()
  if (
    !inside &&
    !sub &&
    !/(^|[\\/])\.\.([\\/]|$)/.test(filePath as string) &&
    !hasDanglingLink(abs) &&
    !hasDanglingLink(physical) &&
    !hardLinked
  )
    pass()

  // 書き込み先が worktree の中なら、その worktree のルートを基準に判定する(設計書 §6.8 の (b))。
  // codielRel と repoRel は worktreeRoot 基準の相対パスになる。メインのルート基準のままだと、
  // worktree の中のすべての書き込みが `.codiel/` 配下と判定されて免除される。
  // worktree の位置は実体パスどうしで見る(findMainRoot は cwd のパスの形からルートを得るので、
  // realpathOrAncestor で実体化してから書き込み先の実体パスと比べる)。
  // `.codiel` が外を指す symlink の環境では、worktree の実体がメインの作業ツリーの外にある。
  // その実体の配下も worktree として見分ける(PR #587 の R1-1)
  const worktreesReal = realpathOrAncestor(
    path.join(mainRoot, ".codiel", "worktrees")
  )
  const relWorktrees = toPosix(path.relative(worktreesReal, absReal))
  const viaWorktrees =
    relWorktrees !== ".." &&
    !relWorktrees.startsWith("../") &&
    !path.isAbsolute(relWorktrees)
  const wt =
    WORKTREE_REL_RE.exec(toPosix(path.relative(mainReal, absReal))) ??
    (viaWorktrees
      ? WORKTREE_REL_RE.exec(`.codiel/worktrees/${relWorktrees}`)
      : null)
  const worktreeRoot = wt
    ? isUnder(absReal, path.join(mainReal, wt[1]))
      ? path.join(mainReal, wt[1])
      : path.join(worktreesReal, wt[1].slice(".codiel/worktrees/".length))
    : null
  const codielRel = wt ? (wt[2] ?? "") : toPosix(path.relative(mainRoot, abs))
  const repoRel = wt ? (wt[2] ?? "") : toPosix(path.relative(repoRoot, absReal))

  // testsDir と runsDir(設計書 §6.13.4)。不正な設定では null にし、それに頼る規則だけを外すか、
  // テストの保護を当てるフェーズでは deny にする(フェイルクローズド)。
  let config: { testsDir: string; runsDir: string } | null = null
  let configError = ""
  try {
    config = readCodielDirs(mainRoot)
  } catch (e) {
    configError = (e as Error).message
  }

  // docs/intents/** は git で戻せるので、フェーズを問わず通す
  if (INTENT_DOC_RE.test(repoRel)) pass()

  // phase が null(intent を始める前)と intent〜dev-plan の間は、書き込みを止めない(#578)。
  // PR へ進む run では、この間に書いたコードも後の implement・test-loop・review を通る。
  // 文書の外のファイルをゲートの後にコミットしたときは、次の start-phase が止める
  if (phase === null || DOC_PHASES.has(phase)) pass()

  // 次の範囲は、テストの保護より先に通す
  if (phase === "intent-sync") {
    if (codielRel.startsWith(".codiel/") || codielRel.startsWith("docs/"))
      pass()
    // test-spec が testsDir を docs/ の外に置いた仕様を書けるように、<testsDir>/ も通す
    // (設計書 §6.13.6)。runsDir を docs/ の外に置いても run の文書を書けるように、
    // <runsDir>/ も通す(§6.17.6)。設定が不正なときはこの 2 つの規則だけを外す(§6.13.4)。
    if (
      config &&
      (underDir(repoRel, config.testsDir) || underDir(repoRel, config.runsDir))
    )
      pass()
  } else if (
    (phase === "pr" ||
      phase === "review" ||
      phase === "triage" ||
      phase === "finalize") &&
    codielRel.startsWith(".codiel/")
  )
    pass()

  // テストの保護(設計書 §6.13.6)。
  // 期待結果(spec.md・cases.md)と記録されたテストは test-spec と test-code が書くもので、
  // コードを直すフェーズで書き換えると、テストを実装に合わせる改竄になりうる。
  // test-loop(broken の修正)と fix-loop(所見がテストに向くとき)は set-test-edit で保護を外せる。
  if (TEST_GUARD_PHASES.has(phase)) {
    // 保護の対象を決められないので、このフェーズの書き込みをすべて止める(フェイルクローズド)
    if (!config)
      emit(
        "deny",
        `.codiel/config.json が不正なため、${phase} 中の書き込みを拒否しました。テストの保護の対象を決められません(${configError})。run の間は AI が config.json を書き換えられないので、人に直してもらってください`
      )
    const testsDir = config.testsDir
    const testEdit =
      (phase === "test-loop" || phase === "fix-loop") && st.testEdit === true
    if (
      !testEdit &&
      ((underDir(repoRel, testsDir) &&
        /(^|\/)(spec|cases)\.md$/.test(repoRel)) ||
        // サブの test-code が記録したテストは、マージの前はサブの worktree にしか無い
        recordedTests(
          path.join(sub && worktreeRoot ? worktreeRoot : repoRoot, testsDir)
        ).has(repoRel))
    ) {
      let next =
        "テストを変えずに実装を直してください。test-loop で原因がテスト側にあると確かめた broken と、fix-loop でテストに向く所見は、set-test-edit で保護を外してから書き、書き終えたら clear-test-edit で戻します。それ以外でテストの誤りが疑われるときは、書き換えずに人に知らせてください"
      if (phase === "intent-sync")
        next =
          "書かずに、人に知らせてください。どのフェーズへ戻すかは人が決めます"
      else if (phase === "pr" || phase === "review")
        next = "書かずに、fix-loop の所見として直してください"
      else if (phase === "triage" || phase === "finalize")
        next = "書かずに、人に伝えて adjust で直してください"
      // サブの fix-loop が passed の後に書くのは、マージの競合の解消である
      if (sub && st.phases["fix-loop"]?.status === "passed")
        next =
          "サブのマージの競合なら、git merge --abort で取り消し、<plugin-root>/skills/orchestrating-runs/references/phase-workflow.md の「マージ」に従って、競合の記録を --ruling で渡してから sub-reset --from fix-loop で修正に戻してください。それ以外は、書き換えずに人に知らせてください"
      emit(
        "deny",
        `テスト(${repoRel})の書き換えを拒否しました。${phase} 中にテストの期待値を変えると、テストの合格が意味を失います。${next}`
      )
    }
  }
  pass()
} catch (e) {
  emit(
    "deny",
    `guard-write の内部エラーで判定できないため、書き込みを拒否しました(${(e as Error).message})。書き方を変えて繰り返さず、hook の不具合として人に知らせてください`
  )
}
