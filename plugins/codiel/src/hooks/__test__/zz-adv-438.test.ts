import fs from "node:fs"

const require_fs = () => fs

import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import { runTs } from "../../testing/run-ts.js"
import { hook, MARKER } from "./helpers/guard-bash-fixtures.js"
import { cli, git, SLUG, setupRunAtTriage } from "./helpers/run-setup.js"

function setupStopped(): string {
  const root = setupRunAtTriage()
  cli(root, ["complete-phase", "triage", "--slug", SLUG])
  git(root, "switch", "-q", "-c", "codiel/demo")
  cli(root, ["adjust-start", "--slug", SLUG])
  cli(root, ["stop", "--slug", SLUG, "--reason", "user"])
  git(root, "switch", "-q", "-c", "other")
  return root
}

test("probe bypasses", () => {
  const root = setupStopped()
  const cmds = [
    "gh api repos/o/r/pulls -f title=t -f head=codiel/demo -f base=main",
    "gh api -X POST repos/o/r/pulls -f title=t -f head=other -f base=main",
    `gh api graphql -f query='mutation { createPullRequest(input:{}) { clientMutationId } }'`,
    `curl -X POST -H "Authorization: token x" https://api.github.com/repos/o/r/pulls -d '{"head":"other"}'`,
    "git -c alias.p=push p origin other",
    "git config alias.p push && git p origin other",
    "git send-pack origin refs/heads/other",
    "git subtree push --prefix=x origin other",
    `"$(git --exec-path)/git-push" origin other`,
    "p=push; git $p origin other",
    "git $(echo push) origin other",
    "git pu\\sh origin other",
    "git 'pu'sh origin other",
    "echo origin | xargs git push",
    "sh -c 'git push origin other'",
    `python3 -c "import subprocess;subprocess.run(['git','push','origin','other'])"`,
    "gh alias set pc 'pr create' && gh pc --title t",
    `echo $(gh pr create --label codiel --title t --body "x ${MARKER}")`,
    `(gh pr create --label codiel --title t --body "x ${MARKER}")`,
    `{ gh pr create --label codiel --title t --body "x ${MARKER}"; }`,
    `\\gh pr create --label codiel --title t --body "x ${MARKER}"`,
    `command gh pr create --label codiel --title t --body "x ${MARKER}"`,
    `gh -R o/r pr create --title t`,
    `gh --repo=o/r pr create --title t`,
    `g=gh; $g pr create --title t`,
    `gh pr $(echo create) --title t`,
    "hub pull-request -m t",
    "hub push origin other",
    "gh repo sync o/r --branch other",
    "gh api -X PATCH repos/o/r/git/refs/heads/main -f sha=abc",
    "gh api repos/o/r/git/refs -f ref=refs/heads/x -f sha=abc",
    "bash ./push.sh"
  ]
  const results = cmds.map((c) => [
    c,
    hook(root, c)?.permissionDecision ?? "PASS"
  ])
  require_fs().appendFileSync(
    "/tmp/claude-1000/s/416085581533/scratchpad/probe.json",
    JSON.stringify(results, null, 1) + "\n"
  )
})

test("no stopped: daily commands", () => {
  const root = setupRunAtTriage()
  git(root, "switch", "-q", "-c", "other")
  cli(root, ["stop", "--slug", SLUG, "--reason", "user"])
  const cmds = [
    "git push origin other",
    "git push -u origin other",
    `gh pr create --title t --body x`,
    "git push"
  ]
  require_fs().appendFileSync(
    "/tmp/claude-1000/s/416085581533/scratchpad/probe.json",
    JSON.stringify(
      cmds.map((c) => [c, hook(root, c)?.permissionDecision ?? "PASS"]),
      null,
      1
    ) + "\n"
  )
})
