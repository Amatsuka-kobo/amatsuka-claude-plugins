// bun test の preload。--parallel か --isolate ではテストファイルごとに、どちらも無ければ全体で1回読まれる
import { afterAll } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// 日付の表示を確かめるテストを、どの環境でも日本時間で動かす
process.env.TZ = "Asia/Tokyo"

// テストと子プロセスが作る一時フォルダーを1か所に集め、テストが失敗しても最後にまとめて消す。
// bun test では process の exit イベントが発火しないので、afterAll で消す。
// 最初のファイルか最初の繰り返しの後に消えてしまうので、--parallel --no-isolate と --rerun-each は使えない。
// 並列にせず --bail で止めたときと強制終了したときは afterAll も動かず、フォルダーが1つ残る。
// Bun.spawn は起動時の環境変数を引き継ぐので、env: process.env を渡さないと子プロセスに反映されない
const testTmp = mkdtempSync(join(tmpdir(), "bt-"))
// Windows は TEMP と TMP を、ほかの OS は TMPDIR を先に見る
for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = testTmp
afterAll(() => {
  // 止まりかけの子プロセスがファイルを掴んでいるときに備えて、消し直す
  rmSync(testTmp, { recursive: true, force: true, maxRetries: 5 })
})
