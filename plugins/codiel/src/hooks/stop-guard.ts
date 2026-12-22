#!/usr/bin/env node
import { findActiveRun, STAGES } from "../codiel-state.js"
import { findMainRoot, readStdin } from "./lib.js"

// 判定の途中の例外では停止を通す。block にすると利用者がセッションを止められなくなる
try {
  const input = await readStdin()
  if (!input.stop_hook_active) {
    // run はメインの作業ツリーで探す。cwd が worktree の中でも同じ run に届く(設計書 §6.8 の (a))
    const run = findActiveRun(findMainRoot(input.cwd ?? process.cwd()))
    // 待ちの記録がある間は、委譲の完了通知を待つターンの終わりなので止めない(設計書 §10.2.2)
    if (
      run &&
      run.state.status === "active" &&
      (run.state.waits ?? []).length === 0
    ) {
      const { runId, phase } = run.state
      const header = `Codiel run ${runId} が未完了です(phase: ${phase})。`
      let reason: string
      const stopHint = `中止するなら codiel-state stop --slug ${runId} --reason <理由> で明示的に止めること。`
      if (phase === null) {
        reason =
          `${header}` +
          stopHint +
          `capturing-intent の手順 5 の (6) を最後まで進めること。` +
          `git switch -c か git commit が失敗したときは、codiel-state stop --slug ${runId} --reason commit-failed で run を終端にしてから確かめること。`
      } else if (run.state.phases[phase].status === "passed") {
        if (
          run.state.branch === null &&
          run.state.phases.intent.status === "passed"
        ) {
          // intent-only の run(branch が null)は intent 以外のフェーズを持てないので、
          // intent の pass-gate の後は close で終える(決定 52・61、§6.1.2 の手順 5 の
          // (6)、M2-FX5-AR medium)。start-phase・skip-phase・mark-ask finalize は
          // どれも失敗するので示さない。
          reason =
            `${header}` +
            stopHint +
            `intent-only の run(branch が null)なので、codiel-state close --slug ${runId} --reason intent-only で run を終えること。`
        } else if (phase === "finalize") {
          // finalize は自分自身の状態を検査しないので、通常の手順では起きないが
          // (phases.finalize が passed のまま status が active に残る状態)、
          // 再実行すれば awaiting_outcome に戻せる(M2-FX5-B c)。
          reason =
            `${header}` +
            stopHint +
            `finalize は完了済みだが run が active のまま残っている。codiel-state finalize --slug ${runId} を実行し直して awaiting_outcome にしてから停止すること。`
        } else if (phase === "triage") {
          // triage の次は adjust で、start-phase ではなく adjust-start で入る(1.3 設計書 3.1)。
          // adjust が無効の run は、adjust を飛ばして finalize へ進む
          reason =
            `${header}` +
            stopHint +
            (run.state.adjustEnabled === false
              ? `triage は完了済みです。この run は adjust を行わないので、orchestrating-runs の references/phase-finalize.md に従って finalize を進め、codiel-state finalize --slug ${runId} を実行してから停止すること(adjust-start は呼ばない)。`
              : `triage は完了済みです。codiel-state adjust-start --slug ${runId} で adjust に入り、人と会話してから停止すること(start-phase は使えない)。`)
        } else {
          // 次のフェーズは並列ステージやスキップの有無で変わり、機械的には決められない
          // (M2-FX3-AR medium)。フェーズ名を決め打ちせず、手順の一般則(決定 61・§6.1.1)を示す。
          const stage = STAGES.find((s) => s.includes(phase)) ?? []
          const inProgressSibling = stage.find(
            (p) => p !== phase && run.state.phases[p].status === "in_progress"
          )
          reason =
            `${header}` +
            stopHint +
            `次に進めるフェーズを codiel-state start-phase <フェーズ> --slug ${runId} で開始してから` +
            `(スキップするフェーズなら先に codiel-state skip-phase <フェーズ> --slug ${runId} --reason "<理由>" で飛ばしてから)、` +
            `codiel-state mark-ask <フェーズ> --slug ${runId} で awaiting_human にしてから停止すること。` +
            `finalize へ進むときは start-phase を使わず、codiel-state mark-ask finalize --slug ${runId} で直接 awaiting_human にすること。` +
            // 並列ステージの in_progress のきょうだいへの確認案内(M2-FX5-B b)。
            (inProgressSibling
              ? `同じステージの ${inProgressSibling} が in_progress のまま残っているなら、次のフェーズへ進む前に codiel-state mark-ask ${inProgressSibling} --slug ${runId} で確認すること。`
              : "")
        }
      } else if (run.state.phases[phase].status === "pending") {
        // reopen でフェーズを戻した直後は、戻したフェーズが pending のまま phase に入る。
        // mark-ask は pending を拒むので、start-phase を案内する(1.3 設計書 2.4)。
        // adjust は start-phase で始められず adjust-start で入り、finalize は start-phase を持たない
        reason =
          `${header}` +
          stopHint +
          (phase === "adjust"
            ? `phase の adjust は pending なので、codiel-state adjust-start --slug ${runId} で入ること(start-phase は使えない)。`
            : phase === "finalize"
              ? `phase の finalize は pending なので、codiel-state mark-ask finalize --slug ${runId} で確認してから進めること(start-phase は使わない)。`
              : `phase の ${phase} は pending なので、codiel-state start-phase ${phase} --slug ${runId} で開始してから進めること。`)
      } else {
        reason =
          `${header}` +
          stopHint +
          `人に確認して止まるときは codiel-state mark-ask ${phase} --slug ${runId} で awaiting_human にしてから停止すること。` +
          // 委譲の完了を待つ停止は、待ちを記録すれば通る(設計書 §10.2.2)
          `委譲の完了を待つなら、codiel-state wait-add で待ちを記録してから停止すること。`
      }
      process.stdout.write(`${JSON.stringify({ decision: "block", reason })}\n`)
    }
  }
} catch (e) {
  process.stderr.write(`codiel stop-guard: ${(e as Error).message}\n`)
}
process.exit(0)
