#!/usr/bin/env python3
"""codiel の 2 つの時点で同じ題材の run を人なしで回し、結果を比べる。

使い方:
  codiel_ab.py run --before <ref> --after <ref|WORKTREE> --out <dir> --answers <json>
                   [--bench ~/codiel-cost-bench] [--start 0f23d8d] [--start-after <ref>] [--intent docs/intents/2026-10-02-todo-title-search.md]
                   [--scale 標準|軽量] [--models sonnet,opus] [--runs 1]
                   [--idle-minutes 45] [--max-hours 8] [--max-replies 80]
  codiel_ab.py judge --out <dir> --prompt <md> [--model opus] [--reps 2] [--timeout 1800]
  codiel_ab.py report --out <dir> --contracts <json> [--ledger <jsonl> --title <題>]
  codiel_ab.py ledger --ledger <jsonl>
  codiel_ab.py template [--name codiel-ab-base:v1]
  codiel_ab.py --self-check

run は Docker Sandboxes(sbx)の中で回す。1 本ごとに template から sandbox を作り、終わったら消す。
sandbox には複製した題材と codiel(読み取り専用)だけを mount し、認証と API キーは --env-file で渡す。
run は題材のリポジトリを <out>/work の下へ複製して使い、元の題材には書き込まない。
run は 1 本ずつ順に回す。終わった run は採り直さないので、中断した採取は同じ引数で続けられる。
人への質問には --answers の規則で答え、codiel の hook が出す許可の確認は拒否して数える。
hook が確認を求めた操作のほかは、すべて許可する。sandbox の外では run を起動しない。
"""
import argparse
import fcntl
import hashlib
import json
import os
import queue
import re
import shutil
import stat
import statistics
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import codiel_run_usage as usage  # noqa: E402

PLUGIN = "plugins/codiel"
LABELS = ("before", "after")
NAMES = {"before": "改修前", "after": "改修後"}
META = "meta.json"
TERMINAL = {"awaiting_outcome", "completed", "stopped", "rejected"}
SEVERITIES = ("critical", "high", "medium", "low")
PROXY_TEXT = (
    "これは自動実行で、人は応答しません。あなたの推奨で続けてください。"
    "推奨が無いときは、run を止めずに進む選択肢を選んでください。"
    "起票するか見送るかを選ぶ場面では、すべて見送ってください。"
)
NUDGE_TEXT = "run はまだ finalize まで終わっていません。続きから進めてください。"
DENY_TEXT = "自動実行中のため、hook が確認を求めた操作は許可されません。指示書に沿った別の方法で進めてください。"
TEMPLATE = "codiel-ab-base:v1"
ENV_FILE = "sandbox.local.env"  # リポジトリのルートからのパス。sandbox.local.example.env からコピーして作る
SANDBOX_HOME = "/home/agent"
NODE = "26.13.0"  # 題材を手で動かすときの mise の node と揃える


class InfraError(Exception):
    """sandbox・認証・起動の失敗。run の結果として記録せず、採取を止める。"""


def sbx(*args, check=True, timeout=900):
    try:
        out = subprocess.run(["sbx", "--no-input", *args], capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise InfraError(f"sbx {' '.join(args[:2])} を実行できなかった: {e}") from e
    if check and out.returncode:
        raise InfraError(f"sbx {' '.join(args[:2])} が失敗した: {(out.stderr or out.stdout).strip()[-500:]}")
    return out


def sandbox_name(work):
    """sandbox の名前は ASCII で 63 字までなので、題材の複製のパスから作る。"""
    return "cab-" + hashlib.sha256(str(work).encode()).hexdigest()[:12]


def env_keys(path):
    """env ファイルが渡す変数の名前を返す。値は返さない。"""
    return sorted(line.split("=", 1)[0].strip() for line in Path(path).read_text().splitlines() if "=" in line and not line.lstrip().startswith("#"))


def git(cwd, *args, check=True):
    # 題材の複製は sandbox の中のエージェントが .git/config を書き換えられる。ホストでコマンドを起こす設定を無効にして読む
    safe = ["-c", "core.fsmonitor=false", "-c", "core.pager=cat", "-c", "diff.external=", "-c", "core.hooksPath=/dev/null"]
    out = subprocess.run(["git", *safe, "-C", str(cwd), *args], capture_output=True, text=True)
    if check and out.returncode:
        sys.exit(f"git {' '.join(args)} が失敗した: {out.stderr.strip()}")
    return out.stdout


def repo_root():
    return Path(git(Path(__file__).parent, "rev-parse", "--show-toplevel").strip())


def main_root():
    """worktree から見ても、元のリポジトリのルートを返す。git の管理外のファイルを worktree 間で共有するため。"""
    common = git(Path(__file__).parent, "rev-parse", "--path-format=absolute", "--git-common-dir").strip()
    return Path(common).parent


def resolve(ref):
    """ブランチ名や HEAD を、再実行しても動かないコミットに直す。"""
    if ref == "WORKTREE":
        return ref
    return git(repo_root(), "rev-parse", "--verify", f"{ref}^{{commit}}").strip()


def export_plugin(ref, dest):
    """ref の時点の codiel を dest に複製する。WORKTREE は作業ツリーをそのまま写す。"""
    dest.mkdir(parents=True)
    root = repo_root()
    if ref == "WORKTREE":
        shutil.copytree(root / PLUGIN, dest, dirs_exist_ok=True, ignore=shutil.ignore_patterns("node_modules"))
        return
    archive = subprocess.run(["git", "-C", str(root), "archive", ref, PLUGIN], capture_output=True, check=True)
    subprocess.run(["tar", "-x", "-C", str(dest), "--strip-components=2"], input=archive.stdout, check=True)


def prepare_bench(bench, start, work):
    """題材を work へ複製し、開始コミットの状態に戻す。scripts/reset-cost-bench.sh と同じ手順を複製に当てる。"""
    if work.exists():
        shutil.rmtree(work)
    shutil.copytree(bench, work, symlinks=True)
    git(work, "worktree", "prune")
    git(work, "checkout", "-q", "-f", "main")
    git(work, "reset", "-q", "--hard", start)
    for branch in git(work, "for-each-ref", "--format=%(refname:short)", "refs/heads").split():
        if branch != "main":
            git(work, "branch", "-q", "-D", branch)
    git(work, "clean", "-q", "-fdx", "-e", "node_modules")
    # sandbox の git には利用者名が無く、codiel のコミットが失敗するため、複製にだけ置く
    git(work, "config", "user.name", "codiel-ab")
    git(work, "config", "user.email", "codiel-ab@localhost")
    for sub in ("runs", "reports"):
        (work / ".codiel" / sub).mkdir(parents=True, exist_ok=True)


def inside(path, root):
    """path が、途中のリンクを解いても root の中にあれば True を返す。"""
    return path.resolve().is_relative_to(root.resolve())


def run_files(runs, rel):
    """runs の下の run の文書を、今の置き場(<slug>/)と 1.2 以前の置き場(<slug>/try-<n>/)の両方から探して返す。"""
    return [p for pattern in (f"*/{rel}", f"*/try-*/{rel}") for p in runs.glob(pattern)]


def latest_state(runs, root):
    """runs の下で最後に更新された state を返す。無ければ None。run の中の判定と集計で同じ選び方をする。

    エージェントが置いたリンクを辿ってホストのファイルを読まないよう、root の外に解決される state は選ばない。
    """
    files = sorted((p for p in run_files(runs, "state.json") if inside(p, root) and p.is_file()), key=lambda p: p.stat().st_mtime)
    if not files:
        return None
    try:
        return json.loads(files[-1].read_text())
    except ValueError:
        return None


def read_state(work):
    """複製した題材の中で、最後に更新された run の state を返す。無ければ None。"""
    return latest_state(work / ".codiel" / "runs", work)


def answer(questions, rules, scale):
    """AskUserQuestion の質問ごとに、規則で選んだラベルと、当たった規則の id を返す。

    規則は上から順に見る。when が選択肢のラベルのどれかに当たり、pick に当たるラベルがある最初の規則を使う。
    question を持つ規則は、質問文にも当たるときだけ使う。ラベルが run ごとに変わる質問は question で見分ける。
    どの規則にも当たらない質問は、先頭の選択肢で答えて unmatched と記録する。
    """
    answers, log = {}, []
    for q in questions:
        labels = [o["label"] for o in q.get("options", [])]
        chosen = rule_id = None
        for rule in rules:
            pick = rule["pick"].replace("{scale}", re.escape(scale))
            if "question" in rule and not re.search(rule["question"], q["question"]):
                continue
            if not any(re.search(rule.get("when", "."), label) for label in labels):
                continue
            hit = next((label for label in labels if re.search(pick, label)), None)
            if hit:
                chosen, rule_id = hit, rule["id"]
                break
        if chosen is None:
            chosen, rule_id = (labels[0] if labels else ""), "unmatched"
        answers[q["question"]] = chosen
        log.append({"kind": "question", "rule": rule_id, "question": q["question"], "labels": labels, "answer": chosen})
    return answers, log


def decide(state):
    """ターンが終わったときの state から、次の動きを決める。done / wait / proxy / nudge のどれかを返す。"""
    if state is None:
        return "proxy"  # run を作る前の確認は state が無い
    if state.get("status") in TERMINAL:
        return "done"
    if state.get("status") == "awaiting_human":
        return "proxy"
    return "wait" if state.get("waits") else "nudge"


def classify(req):
    """許可の要求を、代理で答える質問・hook の確認・それ以外に分ける。hook の確認は decision_reason_type が hook で届く。"""
    if req.get("subtype") != "can_use_tool":
        return "other"
    if req.get("tool_name") == "AskUserQuestion":
        return "question"
    return "hook" if req.get("decision_reason_type") == "hook" else "allow"


def drive(job, rules, args):
    """run を 1 本回し、終わり方を返す。標準出力の全行と、代理で答えた記録を run のディレクトリに残す。"""
    run_dir, work, plugin = job["dir"], job["work"], job["plugin"]
    # sbx の user 設定は bypassPermissions なので、--setting-sources project で読ませず、許可の確認を stdio に出させる
    cmd = [
        "sbx", "exec", "-i", "-w", str(work), "--env-file", str(Path(args.env_file).expanduser()), job["sandbox"],
        "claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
        "--permission-prompt-tool", "stdio", "--plugin-dir", str(plugin),
        "--setting-sources", "project", "--model", job["model"],
    ]
    # hook とサブエージェントの上限は既定のままにする
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    lines = queue.Queue()

    def pump():
        for line in proc.stdout:
            lines.put(line)
        lines.put(None)  # 出力の終わり

    threading.Thread(target=pump, daemon=True).start()
    stream, proxy = (run_dir / "stream.jsonl").open("w"), (run_dir / "proxy.jsonl").open("w")
    info = {"session": None, "plugins": [], "replies": 0, "results": 0, "end": None, "errors": 0}

    def send(obj):
        try:
            proc.stdin.write(json.dumps(obj, ensure_ascii=False) + "\n")
            proc.stdin.flush()
        except (BrokenPipeError, ValueError):
            pass

    def say(text, kind):
        info["replies"] += 1
        proxy.write(json.dumps({"kind": kind, "text": text}, ensure_ascii=False) + "\n")
        proxy.flush()
        send({"type": "user", "message": {"role": "user", "content": text}, "parent_tool_use_id": None})

    def permit(event):
        req = event["request"]
        kind, tool, tool_input = classify(req), req.get("tool_name"), req.get("input") or {}
        if kind == "other":
            return {}
        if kind == "question":
            answers, log = answer(tool_input.get("questions", []), rules, args.scale)
            for row in log:
                proxy.write(json.dumps(row, ensure_ascii=False) + "\n")
            info["replies"] += 1
            proxy.flush()
            return {"behavior": "allow", "updatedInput": dict(tool_input, answers=answers)}
        if kind == "hook":
            row = {"kind": "hook-ask", "tool": tool, "reason": req.get("decision_reason"),
                   "target": tool_input.get("file_path") or str(tool_input.get("command", ""))[:300]}
            proxy.write(json.dumps(row, ensure_ascii=False) + "\n")
            proxy.flush()
            return {"behavior": "deny", "message": DENY_TEXT}
        return {"behavior": "allow", "updatedInput": tool_input}

    send({"type": "user", "message": {"role": "user", "content": f"/codiel:run {args.intent}"}, "parent_tool_use_id": None})
    deadline, idle_hits = time.time() + args.max_hours * 3600, 0
    while info["end"] is None:
        try:
            line = lines.get(timeout=args.idle_minutes * 60)
        except queue.Empty:
            # 委譲先の完了待ちで黙ることがある。1 度だけ促し、次も黙っていたら打ち切る
            idle_hits += 1
            if idle_hits > 1:
                info["end"] = "idle"
            else:
                say(NUDGE_TEXT, "nudge")
            continue
        if line is None:
            info["end"] = "exited"
            break
        stream.write(line)
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        idle_hits = 0
        kind = event.get("type")
        if kind == "system" and event.get("subtype") == "init":
            info["session"], info["plugins"] = event.get("session_id"), event.get("plugins") or []
        elif kind == "control_request":
            send({"type": "control_response", "response": {
                "subtype": "success", "request_id": event.get("request_id"), "response": permit(event)}})
        elif kind == "result":
            info["results"] += 1
            state = read_state(work)
            step = decide(state)
            # エラーの result が続くときは、認証や利用上限の失敗とみなす。run の結果として記録しない
            info["errors"] = info["errors"] + 1 if event.get("is_error") else 0
            if (info["errors"] == 1 and info["results"] == 1 and re.search(r"Not logged in|/login|authentication_error|OAuth token|Invalid API key", str(event.get("result")))) \
                    or info["errors"] >= (2 if state is None else 3):
                info["end"] = "auth"
            elif step == "done":
                info["end"] = "finished"
            elif step != "wait":
                say(PROXY_TEXT if step == "proxy" else NUDGE_TEXT, "text" if step == "proxy" else "nudge")
        if info["end"] is None and time.time() > deadline:
            info["end"] = "max-hours"
        if info["end"] is None and info["replies"] > args.max_replies:
            info["end"] = "max-replies"
    try:
        proc.stdin.close()
    except OSError:
        pass
    try:
        # 終わった run は残りの出力を待つ。打ち切った run はすぐ止める
        proc.wait(timeout=900 if info["end"] == "finished" else 5)
    except subprocess.TimeoutExpired:
        # sbx exec を止めても sandbox の中の claude は残るので、中で止めてから記録を写す
        sbx("exec", job["sandbox"], "pkill", "-f", "claude -p", check=False)
        proc.terminate()
        try:
            proc.wait(timeout=30)
        except subprocess.TimeoutExpired:
            proc.kill()
    while True:
        try:
            line = lines.get_nowait()
        except queue.Empty:
            break
        if line:
            stream.write(line)
    stream.close()
    proxy.close()
    if info["session"] is None and info["end"] != "auth":
        info["end"] = "no-init"
    elif info["end"] == "exited" and proc.returncode and decide(read_state(work)) != "done":
        info["end"] = "sbx-error"  # sbx exec が異常終了した。run の結果ではない
    return info


def fetch(job, src, dest):
    """sandbox の中の src を、ホストの dest に写す。写せたら True を返す。"""
    shutil.rmtree(dest, ignore_errors=True)
    dest.parent.mkdir(parents=True, exist_ok=True)
    return sbx("cp", f"{job['sandbox']}:{src}", str(dest), check=False).returncode == 0


def no_links(directory, names):
    """copytree の ignore に渡す。通常のファイルとディレクトリだけを写す。

    リンクは辿るとホストのファイルを読み、残すと後で辿られる。FIFO などの特殊ファイルは、開くと止まったまま戻らない。
    読めないものは、写すと copytree が途中で失敗し、run の結果を失うので落とす。
    """
    kept = (stat.S_ISREG, stat.S_ISDIR)
    path = lambda n: os.path.join(directory, n)
    return [n for n in names
            if not any(ok(os.lstat(path(n)).st_mode) for ok in kept) or not os.access(path(n), os.R_OK | (os.X_OK if os.path.isdir(path(n)) else 0))]


def copy_tree(src, dest, root):
    """root の中にある src だけを、シンボリックリンクを除いて dest へ写す。"""
    if src.is_symlink() or not src.is_dir() or not inside(src, root):
        return
    shutil.copytree(src, dest, dirs_exist_ok=True, ignore=no_links)


def sgit(job, *args, check=True):
    """sandbox の中で git を動かす。題材の複製はエージェントが .git/config を書き換えられるので、ホストの git で読まない。"""
    out = sbx("exec", "-w", str(job["work"]), job["sandbox"], "git", *args, check=False)
    if check and out.returncode:
        raise InfraError(f"sandbox の中の git {' '.join(args[:1])} が失敗した: {out.stderr.strip()[-300:]}")
    return out.stdout if out.returncode == 0 else ""


def snapshot(job, info, args, started):
    """run の記録を run のディレクトリへ写す。複製した題材と sandbox は、次の run の前に消えるため。

    sandbox を使う作業(sbx cp での取り出しと git)を先に済ませ、sandbox を止めてからホストで写す。
    止めた後は中のプロセスが題材の複製を書き換えないので、検査と複製の間にリンクへ差し替えられない。
    """
    run_dir, work = job["dir"], job["work"]
    tmp = run_dir / "sandbox"
    fetched = fetch(job, f"{SANDBOX_HOME}/.raguel/cases", tmp / "cases")
    if info["session"]:
        # sandbox の中も同じパスで mount するので、transcript のディレクトリ名はホストと同じ規則になる
        fetch(job, f"{SANDBOX_HOME}/.claude/projects/" + re.sub(r"[^A-Za-z0-9]", "-", str(work)), tmp / "projects")
    start = sgit(job, "rev-parse", "--verify", "-q", f"{job['start']}^{{commit}}", check=False).strip()
    if not start:
        raise InfraError(f"sandbox の中で開始コミット {job['start']} を引けなかった")
    commits = sgit(job, "log", "--all", "--format=%H%x09%s", f"{start}..")
    # run が切ったブランチは state に記録されている。state はエージェントが書けるので、名前の形とブランチの実在を確かめる
    branch = str((read_state(work) or {}).get("branch") or "")
    exists = lambda ref: bool(sgit(job, "rev-parse", "--verify", "-q", ref, check=False).strip())
    tip = f"refs/heads/{branch}" if re.fullmatch(r"codiel/[\w./-]+", branch) and exists(f"refs/heads/{branch}") else "refs/heads/main"
    if not exists(tip):
        raise InfraError("sandbox の中で比べるブランチを引けなかった")
    diff = sgit(job, "diff", "--no-ext-diff", "--no-textconv", start, tip, "--", ".", ":!docs/codiel", ":!.codiel")
    sbx("stop", job["sandbox"])
    copy_tree(work / ".codiel" / "runs", run_dir / "codiel-runs", work)
    config_path = work / ".codiel" / "config.json"
    try:
        config = json.loads(config_path.read_text()) if inside(config_path, work) and config_path.is_file() else {}
    except ValueError:
        config = {}
    # runsDir と testsDir が題材の外を指しても、copy_tree が写さない
    copy_tree(work / str(config.get("runsDir", "docs/codiel/runs")), run_dir / "docs-runs", work)
    copy_tree(work / str(config.get("testsDir", "docs/codiel/tests")), run_dir / "docs-tests", work)
    copy_tree(work / "docs" / "intents", run_dir / "docs-intents", work)
    if fetched:
        for cases in (tmp / "cases").glob(work.name + "-*"):
            copy_tree(cases, run_dir / "raguel", tmp)
    if info["session"]:
        src = tmp / "projects"
        main = src / f"{info['session']}.jsonl"
        if main.is_symlink() or not main.is_file():
            # transcript が無いとコストを採れない。run.json を書かずに止め、この run を採り直させる
            raise InfraError(f"sandbox から transcript を取り出せなかった: {info['session']}")
        (run_dir / "transcript").mkdir(exist_ok=True)
        shutil.copy(main, run_dir / "transcript")
        copy_tree(src / info["session"], run_dir / "transcript" / info["session"], tmp)
    shutil.rmtree(tmp, ignore_errors=True)
    (run_dir / "commits.txt").write_text(commits)
    (run_dir / "diff.patch").write_text(diff)
    plugin = next((p for p in info["plugins"] if p.get("name") == "codiel"), None)
    state = read_state(work)
    meta = {
        "label": job["label"], "model": job["model"], "n": job["n"], "session": info["session"],
        "end": info["end"], "seconds": round(time.time() - started), "results": info["results"],
        # 複製した codiel を読んだことを確かめる。インストール済みの codiel を読んだ run は比較に使えない
        "pluginOk": bool(plugin) and Path(plugin.get("path", "")).resolve() == job["plugin"].resolve(),
        "plugins": [p.get("name") for p in info["plugins"]],
        "typesafeKey": "TYPESAFE_API_KEY" in env_keys(Path(args.env_file).expanduser()),
        "template": args.template,
        "status": (state or {}).get("status"),
    }
    (run_dir / "run.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))
    shutil.rmtree(work, ignore_errors=True)
    return meta


def run(args):
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    rules = json.loads(Path(args.answers).read_text())
    models = [m for m in args.models.split(",") if m]
    meta = {"before": resolve(args.before), "after": resolve(args.after), "scale": args.scale, "models": models,
            "runs": args.runs, "start": args.start, "intent": args.intent, "bench": str(Path(args.bench).expanduser()),
            "answers": hashlib.sha256(Path(args.answers).read_bytes()).hexdigest()[:12], "template": args.template}
    if args.start_after:
        meta["startAfter"] = args.start_after
    env_file = Path(args.env_file).expanduser()
    if not env_file.exists():
        sys.exit(f"{env_file} が無い。sandbox.local.example.env をコピーして値を書く")
    if not any(line.startswith("CLAUDE_CODE_OAUTH_TOKEN=") and line.strip() != "CLAUDE_CODE_OAUTH_TOKEN="
               for line in env_file.read_text().splitlines()):
        sys.exit(f"{env_file} の CLAUDE_CODE_OAUTH_TOKEN が空である。claude setup-token のトークンを書く")
    # 同じ --out を 2 つのプロセスで回すと、同じ名前の sandbox を互いに消してしまう
    lock = (out / ".lock").open("w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit(f"{out} は別のプロセスが採取中である")
    meta_path = out / META
    if meta_path.exists():
        old = json.loads(meta_path.read_text())
        if {k: old.get(k) for k in meta} != meta or old.get("startAfter") != args.start_after:
            sys.exit(f"{out} は別の条件で採取済みである。新しい --out を使う")
    else:
        # 誤った開始コミットを meta に書くと、直した後に同じ --out で続けられない
        for start in (args.start, args.start_after or args.start):
            git(Path(meta["bench"]), "rev-parse", "--verify", f"{start}^{{commit}}")
        # codiel の複製を終えてから meta を書く。途中で止まっても、再実行で複製からやり直せる
        shutil.rmtree(out / "plugin", ignore_errors=True)
        for label in LABELS:
            export_plugin(meta[label], out / "plugin" / label)
        meta["created"] = datetime.now().strftime("%Y-%m-%d")
        meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2))
    # 前後を交互に回し、時間帯による偏りが片方に寄らないようにする
    jobs = [{"label": label, "start": meta.get("startAfter", args.start) if label == "after" else args.start, "model": model, "n": n, "plugin": out / "plugin" / label,
             "dir": out / "runs" / label / f"{model}-{n}", "work": out / "work" / f"cab-{out.name}-{label}-{model}-{n}"}
            for n in range(1, args.runs + 1) for model in models for label in LABELS]
    for job in jobs:
        name = f"{NAMES[job['label']]} {job['model']}-{job['n']}"
        if (job["dir"] / "run.json").exists():
            print(f"skip {name}", flush=True)
            continue
        if job["dir"].exists():
            shutil.rmtree(job["dir"])
        job["dir"].mkdir(parents=True)
        prepare_bench(Path(meta["bench"]), job["start"], job["work"])
        job["sandbox"] = sandbox_name(job["work"])
        started = time.time()
        print(f"start {name} {datetime.now():%H:%M} sandbox={job['sandbox']}", flush=True)
        try:
            sbx("rm", "--force", job["sandbox"], check=False)  # 前の採取が残した同じ名前の sandbox
            sbx("create", "--name", job["sandbox"], "-t", args.template, "--pull", "never", "--no-progress",
                "claude", str(job["work"]), f"{job['plugin']}:ro")
            # snapshot が sandbox の中の git で開始コミットを引けるかを、run を回す前に確かめる
            sgit(job, "rev-parse", "--verify", "-q", f"{job['start']}^{{commit}}")
            info = drive(job, rules, args)
            if info["end"] in ("auth", "no-init", "sbx-error"):
                raise InfraError(f"claude が起動しなかったか、途中で異常終了した({info['end']})。{job['dir'] / 'stream.jsonl'} を読む")
            done = snapshot(job, info, args, started)
        except InfraError as e:
            # run.json を書かないので、直した後に同じ引数で続けるとこの run から採り直す
            sys.exit(f"採取を止めた: {name}: {e}")
        finally:
            try:
                sbx("rm", "--force", job["sandbox"], check=False)
            except InfraError as e:
                print(f"sandbox を消せなかった: {job['sandbox']}: {e}", flush=True)
        print(f"end {name} {done['end']} status={done['status']} {done['seconds'] // 60}分 pluginOk={done['pluginOk']}", flush=True)
    print("採取が終わった。report で表を出す", flush=True)


def template(args):
    """run に使う sandbox の template を作る。sbx の claude には node が無いので、ホストの node と、題材の Playwright の Chromium を入れる。"""
    import tempfile
    name, bench = "cab-template", Path(args.bench).expanduser()
    node = Path.home() / ".local" / "share" / "mise" / "installs" / "node" / NODE
    wrap = Path(tempfile.mkdtemp()) / "wrap"
    # npm と npx は相対の symlink とスクリプトなので、/usr/local/bin からは包んで呼ぶ
    wrap.write_text('#!/bin/sh\nPATH=/opt/node/bin:$PATH exec /opt/node/bin/"$(basename "$0")" "$@"\n')
    sbx("rm", "--force", name, check=False)
    try:
        # 主の workspace は書き込み可でなければならないので、空の一時ディレクトリを当て、題材は読み取り専用で足す
        sbx("create", "--name", name, "--no-progress", "claude", str(wrap.parent), f"{bench}:ro")
        sbx("cp", str(node), f"{name}:{SANDBOX_HOME}/node")
        sbx("cp", str(wrap), f"{name}:{SANDBOX_HOME}/wrap")
        sbx("exec", "-u", "root", name, "sh", "-c",
            # sandbox の起動直後は別の apt-get が lock を持つので、空くまで待つ
            "for i in $(seq 60); do apt-get update -qq && break; sleep 5; done"
            " && apt-get install -y -qq -o DPkg::Lock::Timeout=300 libatomic1 && mv /home/agent/node /opt/node"
            " && ln -sf /opt/node/bin/node /usr/local/bin/node"
            " && install -m 755 /home/agent/wrap /usr/local/bin/npm && install -m 755 /home/agent/wrap /usr/local/bin/npx"
            " && rm /home/agent/wrap", timeout=1800)
        sbx("exec", "-w", str(bench), name, "npx", "playwright", "install", "--with-deps", "chromium", timeout=1800)
        sbx("stop", name)  # 動いている sandbox は保存できない
        sbx("template", "save", name, args.name, timeout=1800)
    except InfraError as e:
        sys.exit(f"template を作れなかった: {e}")
    finally:
        sbx("rm", "--force", name, check=False)
        shutil.rmtree(wrap.parent, ignore_errors=True)
    print(f"template を保存した: {args.name}")


# ---- 集計 ----

def jsonl(path):
    if not path.exists():
        return []
    rows = []
    for line in path.read_text().splitlines():
        try:
            rows.append(json.loads(line))
        except ValueError:
            pass
    return rows


def contexts(path):
    """オーケストレーターの 1 ターンごとのコンテキストの大きさを返す。同じ message.id は最後の行を採る。"""
    seen = {}
    for row in jsonl(path):
        message = row.get("message") or {}
        u = message.get("usage")
        if row.get("type") == "assistant" and not row.get("isSidechain") and message.get("id") and u:
            seen[message["id"]] = sum(u.get(k) or 0 for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
    return list(seen.values())


def findings(text):
    """review のレポートから、重大度ごとの所見の数を返す。所見は「### [重大度] 要約」の見出しで数える。"""
    found = re.findall(r"^### \[(critical|high|medium|low)\]", text, re.M)
    return {s: found.count(s) for s in SEVERITIES}


def contract_files(run_dir, c):
    """契約の対象のファイルを返す。target は glob か glob の配列で、run の文書は両方の置き場に当たる形で書く。"""
    targets = [c["target"]] if isinstance(c["target"], str) else c["target"]
    return [p for t in targets for p in sorted(run_dir.glob(t)) if p.is_file()]


def check_contracts(run_dir, contracts):
    """契約として残した書式を検査し、破った契約の id と対象を返す。"""
    broken = []
    for c in contracts:
        if c["target"] == "commits":
            texts = [(line.split("\t", 1)[1], line.split("\t", 1)[1]) for line in (run_dir / "commits.txt").read_text().splitlines() if "\t" in line]
        else:
            texts = [(str(p.relative_to(run_dir)), p.read_text(errors="replace")) for p in contract_files(run_dir, c) if not p.is_symlink()]
        for name, text in texts:
            if re.search(c.get("skip", r"(?!)"), text):
                continue
            ok = all(re.search(r, text, re.M) for r in c.get("require", [])) and not any(re.search(r, text, re.M) for r in c.get("forbid", []))
            if not ok:
                broken.append(f"{c['id']}: {name}")
    return broken


def empty_contracts(run_dir, contracts):
    """対象のファイルが 1 件も無い契約の id を返す。glob の書き間違いと、その規模で通らないフェーズを見分けるため。"""
    return [c["id"] for c in contracts if c["target"] != "commits" and not contract_files(run_dir, c)]


def raguel_metrics(run_dir):
    """Raguel の評価の記録がある run(Raguel を使う 1.3 以前)の指標を返す。記録が無い run は空にする。"""
    record = next(iter(run_dir.glob("raguel/evaluations.jsonl")), None)
    if not record:
        return {}
    verdicts = [e.get("verdict") for e in jsonl(record)]
    return {"Raguel の評価回数": len(verdicts), "Raguel の ASK": verdicts.count("ASK"), "Raguel の STOP": verdicts.count("STOP")}


def review_reports(run_dir):
    """review の報告を番号順に返す。review-checks-<m>.md は review の報告ではないので、番号だけの名前を数える。"""
    reviews = [p for p in run_files(run_dir / "codiel-runs", "reports/review-[0-9]*.md") if p.is_file()]
    return sorted(reviews, key=lambda p: int(re.sub(r"\D", "", p.stem) or 0))


def measure(run_dir, contracts):
    """run 1 本の指標を返す。採れなかった指標は None にする。"""
    meta = json.loads((run_dir / "run.json").read_text())
    state = latest_state(run_dir / "codiel-runs", run_dir) or {}  # copytree は更新時刻を保つ
    phases = state.get("phases") or {}
    transcript = bool(meta["session"]) and (run_dir / "transcript" / f"{meta['session']}.jsonl").exists()
    # transcript の無い run はコストを採れないので、比較に使えない
    m = {"有効な run": int(meta["pluginOk"] and transcript), "finalize まで完走": int((phases.get("finalize") or {}).get("status") == "passed"),
         "通過したフェーズ数": sum(1 for p in phases.values() if p.get("status") == "passed"),
         "所要時間(分)": round(meta["seconds"] / 60)}
    tokens = turns = median = None
    if transcript:
        ctx = contexts(run_dir / "transcript" / f"{meta['session']}.jsonl")
        turns, median = len(ctx), (round(statistics.median(ctx)) if ctx else None)
        try:
            tokens = usage.total(usage.aggregate(str(run_dir / "transcript"), [meta["session"]])["total"])
        except Exception:  # 区間が見つからない transcript は合計を出せない
            tokens = None
    m.update({"合計トークン": tokens or None, "ターン数": turns, "1ターンのコンテキスト(中央値)": median})
    # Raguel の記録は Raguel を使う 1.3 以前の run にだけある。1.4 以降の run は指標を出さない
    m.update(raguel_metrics(run_dir))
    m.update({"test-loop の修正回数": (phases.get("test-loop") or {}).get("attempts"),
              "fix-loop の修正回数": (phases.get("fix-loop") or {}).get("attempts")})
    reviews = review_reports(run_dir)
    first = findings(reviews[0].read_text()) if reviews else dict.fromkeys(SEVERITIES)
    m.update({"review の回数": len(reviews), "所見 critical+high(初回)": None if first["critical"] is None else first["critical"] + first["high"],
              "所見 medium+low(初回)": None if first["medium"] is None else first["medium"] + first["low"]})
    proxy = jsonl(run_dir / "proxy.jsonl")
    kinds = [r["kind"] for r in proxy]
    m.update({"代理で答えた質問": kinds.count("question"), "規則に無い質問": sum(1 for r in proxy if r.get("rule") == "unmatched"),
              "平文への代理回答": kinds.count("text"), "続行の促し": kinds.count("nudge"),
              "hook が確認を求めた操作": kinds.count("hook-ask")})
    broken = check_contracts(run_dir, contracts)
    m["契約の違反"] = len(broken)
    return m, {"end": meta["end"], "status": meta["status"], "stopReason": state.get("stopReason"), "broken": broken,
               "empty": empty_contracts(run_dir, contracts),
               "unmatched": [r["question"] for r in proxy if r.get("rule") == "unmatched"],
               "hookAsks": [f"{r['tool']} {r['target']}" for r in proxy if r["kind"] == "hook-ask"]}


def judged(out):
    """質の判定の結果を、モデルごと・観点ごとに 改修後の勝ち/改修前の勝ち/引き分け で数える。"""
    tally = {}
    for path in sorted((out / "judge").glob("*/verdict-*.json")):
        v = json.loads(path.read_text())
        model = path.parent.name.rsplit("-", 1)[0]
        for axis, side in v["verdict"].items():
            if axis == "reason":
                continue
            row = tally.setdefault(model, {}).setdefault(axis, [0, 0, 0])
            row[{"after": 0, "before": 1}.get(v["sides"].get(side), 2)] += 1
    return tally


def fmt(values):
    return " / ".join("-" if v is None else str(v) for v in values) or "-"


def mean(values):
    nums = [v for v in values if v is not None]
    return round(statistics.mean(nums), 1) if nums else None


def report(args):
    out = Path(args.out).resolve()
    meta = json.loads((out / META).read_text())
    contracts = json.loads(Path(args.contracts).read_text())
    table, notes, summary = {}, [], {}
    for label in LABELS:
        for run_dir in sorted((out / "runs" / label).glob("*-*")):
            if not (run_dir / "run.json").exists():
                continue
            model = run_dir.name.rsplit("-", 1)[0]
            m, extra = measure(run_dir, contracts)
            for key, value in m.items():
                table.setdefault(model, {}).setdefault(key, {l: [] for l in LABELS})[label].append(value)
            detail = [f"終わり方 {extra['end']}", f"status {extra['status']}"]
            detail += [f"止めた理由 {extra['stopReason']}"] if extra["stopReason"] else []
            for name, items in (("契約の違反", extra["broken"]), ("対象が無かった契約", extra["empty"]), ("規則に無い質問", extra["unmatched"]), ("hook が確認を求めた操作", extra["hookAsks"])):
                detail += [f"{name}: " + "; ".join(items)] if items else []
            notes.append(f"- {NAMES[label]} {run_dir.name}: " + "、".join(detail))
    print(f"改修前 {meta['before'][:9]} / 改修後 {meta['after'][:9]} / 規模 {meta['scale']} / 題材 {meta['intent']}\n")
    for model, rows in table.items():
        print(f"### {model}\n\n| 指標 | 改修前 | 改修後 | 平均の差 |\n| --- | --- | --- | --- |")
        for key, by in rows.items():
            b, a = mean(by["before"]), mean(by["after"])
            diff = "-" if a is None or b is None else f"{a - b:+g}"
            print(f"| {key} | {fmt(by['before'])} | {fmt(by['after'])} | {diff} |")
            summary.setdefault(model, {})[key] = {"before": b, "after": a}
        print()
    tally = judged(out)
    if tally:
        print("### 成果物の質(改修後の勝ち / 改修前の勝ち / 引き分け)\n\n| モデル | 観点 | 判定 |\n| --- | --- | --- |")
        for model, axes in tally.items():
            for axis, row in axes.items():
                print(f"| {model} | {axis} | {row[0]} / {row[1]} / {row[2]} |")
        print()
    print("### run ごとの記録\n\n" + "\n".join(notes))
    if args.ledger:
        if not args.title:
            sys.exit("--ledger には --title が要る")
        # 規則と template が違う行同士は比べられないので、行に残す
        row = {"date": meta.get("created"), "title": args.title, "before": meta["before"], "after": meta["after"],
               "scale": meta["scale"], "runs": meta["runs"], "answers": meta.get("answers"), "template": meta.get("template"),
               "metrics": summary, "judge": tally}
        ledger = Path(args.ledger)
        lines = ledger.read_text().splitlines() if ledger.exists() else []
        if len(jsonl(ledger)) != sum(1 for line in lines if line.strip()):
            sys.exit(f"{ledger} に読めない行がある。直してから記録する")  # 書き直すと壊れた行が消えるため
        kept = [r for r in jsonl(ledger) if r.get("title") != args.title]
        ledger.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in kept + [row]))
        print(f"\n台帳に記録した: {args.title}")


LEDGER_KEYS = ("finalize まで完走", "1ターンのコンテキスト(中央値)", "合計トークン", "Raguel の ASK", "所見 critical+high(初回)",
               "hook が確認を求めた操作", "契約の違反")


def ledger(args):
    cell = lambda v: "-" if v is None else v
    print("| 日付 | 題 | 規模 | 規則 | template | モデル | " + " | ".join(LEDGER_KEYS) + " | 質(総合) |\n" + "| --- " * (len(LEDGER_KEYS) + 7) + "|")
    for row in jsonl(Path(args.ledger)):
        for model, metrics in row["metrics"].items():
            cells = [f"{cell(metrics.get(k, {}).get('before'))} → {cell(metrics.get(k, {}).get('after'))}" for k in LEDGER_KEYS]
            quality = (row.get("judge") or {}).get(model, {}).get("overall")
            cells.append(" / ".join(map(str, quality)) if quality else "-")
            print(f"| {row['date']} | {row['title']} | {row['scale']} | {row.get('answers', '-')} | {row.get('template', '-')} | {model} | "
                  + " | ".join(cells) + " |")


# ---- 質の判定 ----

def judge(args):
    """同じモデル・同じ回の前後の成果物を、どちらが改修後かを伏せて比べさせる。回ごとに左右を入れ替える。"""
    out = Path(args.out).resolve()
    prompt = Path(args.prompt).read_text()
    for before in sorted((out / "runs" / "before").glob("*-*")):
        after = out / "runs" / "after" / before.name
        if not ((before / "run.json").exists() and (after / "run.json").exists()):
            continue
        pair = out / "judge" / before.name
        for rep in range(1, args.reps + 1):
            target = pair / f"verdict-{rep}.json"
            if target.exists():
                continue
            # 名前と回から左右を決める。同じ組でも回が変われば入れ替わる
            flip = (int(hashlib.sha256(before.name.encode()).hexdigest(), 16) + rep) % 2
            sides = {"A": "after" if flip else "before", "B": "before" if flip else "after"}
            # 判定役が上の階層を探ると前後が分かるので、<out> の外の一時ディレクトリで判定させる
            work = Path(tempfile.mkdtemp(prefix="cab-judge-"))
            # 成果物はエージェントが書いた文章なので、判定役が中の指示に従っても作業ディレクトリの外を読めないようにする。
            # Read を許可に入れると外も読めるので入れない。作業ディレクトリの中は許可なしで読める
            cmd = ["claude", "-p", prompt, "--model", args.model, "--setting-sources", "project", "--strict-mcp-config",
                   "--disallowedTools", "Bash,Write,Edit,NotebookEdit,WebFetch,WebSearch,Agent",
                   "--output-format", "json", "--no-session-persistence"]
            try:
                for side, label in sides.items():
                    src = out / "runs" / label / before.name
                    for name in ("docs-runs", "docs-tests", "docs-intents"):
                        copy_tree(src / name, work / side / name, src)
                    if (src / "diff.patch").is_file() and not (src / "diff.patch").is_symlink():
                        shutil.copy(src / "diff.patch", work / side / "diff.patch")
                proc = subprocess.run(cmd, cwd=work, capture_output=True, text=True, timeout=args.timeout)
                verdict = parse_verdict(json.loads(proc.stdout).get("result") or "")
            except (subprocess.TimeoutExpired, ValueError):
                verdict = None
            finally:
                shutil.rmtree(work, ignore_errors=True)
            pair.mkdir(parents=True, exist_ok=True)
            if verdict is None:
                print(f"判定を採れなかった: {before.name} rep-{rep}", flush=True)
                continue
            target.write_text(json.dumps({"sides": sides, "verdict": verdict}, ensure_ascii=False, indent=2))
            print(f"判定 {before.name} rep-{rep}: " + " ".join(f"{k}={sides.get(v, v)}" for k, v in verdict.items() if k != "reason"), flush=True)


def parse_verdict(text):
    """応答の最後にある JSON を取り出す。各観点の値が A・B・tie のどれかでなければ None を返す。"""
    found = re.findall(r"\{[^{}]*\}", text, re.S)
    for raw in reversed(found):
        try:
            v = json.loads(raw)
        except ValueError:
            continue
        axes = {k: x for k, x in v.items() if k != "reason"}
        if "overall" in axes and all(x in ("A", "B", "tie") for x in axes.values()):
            return v
    return None


def self_check():
    rules = [{"id": "scale", "when": "軽量", "pick": "{scale}"}, {"id": "ask", "when": "このまま承認", "pick": "このまま承認"},
             {"id": "recommended", "when": "推奨", "pick": "推奨"}]
    q = lambda *labels: [{"question": "q", "options": [{"label": x} for x in labels]}]
    assert answer(q("標準", "軽量"), rules, "標準")[0] == {"q": "標準"}
    assert answer(q("修正して再提出", "このまま承認", "中止"), rules, "標準")[1][0]["rule"] == "ask"
    assert answer(q("退避する", "コミットする(推奨)"), rules, "標準")[0] == {"q": "コミットする(推奨)"}
    got = answer(q("赤", "青"), rules, "標準")[1][0]
    assert got["rule"] == "unmatched" and got["answer"] == "赤"
    by_text = [{"id": "dir", "question": "ディレクトリ名", "pick": "."}]
    named = [{"question": "仕様のディレクトリ名はどれにしますか?", "options": [{"label": "home"}, {"label": "todos"}]}]
    got = answer(named, by_text, "標準")[1][0]
    assert got["rule"] == "dir" and got["answer"] == "home"
    assert answer(q("home", "todos"), by_text, "標準")[1][0]["rule"] == "unmatched"
    assert decide(None) == "proxy" and decide({"status": "awaiting_outcome"}) == "done"
    assert decide({"status": "awaiting_human"}) == "proxy"
    assert decide({"status": "active", "waits": [{"id": "w"}]}) == "wait" and decide({"status": "active", "waits": []}) == "nudge"
    assert findings("### [high] a\n### [low] b\n#### [high] c\n### [low] d") == {"critical": 0, "high": 1, "medium": 0, "low": 2}
    assert parse_verdict('前置き {"design": "A", "overall": "tie", "reason": "r"}')["design"] == "A"
    assert parse_verdict('{"overall": "C"}') is None
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        run_dir = Path(d)
        (run_dir / "commits.txt").write_text("a\tcodiel(implement): 検索欄 (slug)\nb\tfix typo\nc\tstep-1 をマージ\n")
        commit = [{"id": "commit", "target": "commits", "skip": "をマージ$", "require": [r"^codiel\([a-z-]+\): .+ \(\S+( try-\d+)?\)$"]}]
        assert check_contracts(run_dir, commit) == ["commit: fix typo"]
        (run_dir / "commits.txt").write_text("a\tcodiel(implement): 検索欄 (slug try-1)\nb\tcodiel(pr): 検索欄 (slug)\nc\tcodiel(pr): 検索欄\n")
        assert check_contracts(run_dir, commit) == ["commit: codiel(pr): 検索欄"]
        # assets/contracts.json の除外。マージコミットの件名だけを除き、codiel の形式の件名は検査する
        merge_skip = r"^(?!codiel\().*をマージ|^[Mm]erge[ :]"
        (run_dir / "commits.txt").write_text("a\tmerge step-1\nb\tmerge: step-2 (slug try-1)\nc\tMerge branch 'x'\nd\tstep-3 をマージ\ne\tcodiel(implement): 一覧をマージする\nf\tmerge-base を直す\n")
        merged = [{"id": "commit", "target": "commits", "skip": merge_skip, "require": [r"^codiel\([a-z-]+\): .+ \(\S+( try-\d+)?\)$"]}]
        assert check_contracts(run_dir, merged) == ["commit: codiel(implement): 一覧をマージする", "commit: merge-base を直す"]
        (run_dir / "commits.txt").write_text("a\tcodiel(implement): 検索欄 (slug)\nb\tfix typo\nc\tstep-1 をマージ\n")
        (run_dir / "design.md").write_text("# d\n(候補: x)\n")
        assert check_contracts(run_dir, [{"id": "cand", "target": "*.md", "forbid": [r"\(候補:"]}]) == ["cand: design.md"]
        assert empty_contracts(run_dir, [{"id": "spec", "target": "docs-tests/**/spec.md"}] + commit) == ["spec"]
        # 題材の中のリンクと、題材の外を指す src は写さない
        (run_dir / "w" / "d").mkdir(parents=True)
        (run_dir / "w" / "d" / "a.md").write_text("a")
        (run_dir / "w" / "d" / "leak").symlink_to(run_dir / "commits.txt")
        copy_tree(run_dir / "w" / "d", run_dir / "o1", run_dir / "w")
        assert sorted(p.name for p in (run_dir / "o1").iterdir()) == ["a.md"]
        copy_tree(run_dir / "w" / "d" / ".." / "..", run_dir / "o2", run_dir / "w")
        assert not (run_dir / "o2").exists()
        # FIFO は写さない。途中のディレクトリがリンクの state は読まない
        os.mkfifo(run_dir / "w" / "d" / "fifo")
        copy_tree(run_dir / "w" / "d", run_dir / "o3", run_dir / "w")
        assert sorted(p.name for p in (run_dir / "o3").iterdir()) == ["a.md"]
        # 読めないファイルは落とし、copytree を止めない
        (run_dir / "w" / "d" / "secret").write_text("s")
        (run_dir / "w" / "d" / "secret").chmod(0)
        if not os.access(run_dir / "w" / "d" / "secret", os.R_OK):  # root では読めてしまうので確かめない
            copy_tree(run_dir / "w" / "d", run_dir / "o4", run_dir / "w")
            assert sorted(p.name for p in (run_dir / "o4").iterdir()) == ["a.md"]
        (run_dir / "w" / "d" / "secret").chmod(0o600)
        # 今の置き場(<slug>/)と 1.2 以前の置き場(<slug>/try-<n>/)の run を、どちらも見つける
        for layout, sub in (("cur", ""), ("old", "try-1")):
            runs = run_dir / layout / "codiel-runs"
            (runs / "s" / sub / "reports").mkdir(parents=True)
            (runs / "s" / sub / "state.json").write_text('{"status": "awaiting_outcome"}')
            (runs / "s" / sub / "reports" / "review-1.md").write_text("### [high] a\n### [low] b\n")
            (runs / "s" / sub / "reports" / "review-checks-1.md").write_text("### [high] c\n")
            (runs / "s" / sub / "reports" / "test-run-1.md").write_text("green")
            assert latest_state(runs, run_dir / layout) == {"status": "awaiting_outcome"}
            assert [p.name for p in review_reports(run_dir / layout)] == ["review-1.md"]
            verdict = [{"id": "v", "target": ["codiel-runs/*/reports/test-run-*.md", "codiel-runs/*/try-*/reports/test-run-*.md"], "require": ["green"]}]
            assert check_contracts(run_dir / layout, verdict) == [] and empty_contracts(run_dir / layout, verdict) == []
        # Raguel の評価の記録がある run にだけ、Raguel の指標が出る
        (run_dir / "cur" / "raguel").mkdir()
        (run_dir / "cur" / "raguel" / "evaluations.jsonl").write_text('{"verdict": "ASK"}\n{"verdict": "PASS"}\n')
        assert raguel_metrics(run_dir / "cur") == {"Raguel の評価回数": 2, "Raguel の ASK": 1, "Raguel の STOP": 0}
        assert raguel_metrics(run_dir / "old") == {}
        (run_dir / "host" / "s" / "try-1").mkdir(parents=True)
        (run_dir / "host" / "s" / "try-1" / "state.json").write_text('{"status": "leak"}')
        (run_dir / "w" / "runs").symlink_to(run_dir / "host")
        assert latest_state(run_dir / "w" / "runs", run_dir / "w") is None
    # 2026-12-04 に sandbox で、Write に ask を返す hook を当てて採った要求の形
    hook_req = {"subtype": "can_use_tool", "tool_name": "Write", "decision_reason": "probe ask", "decision_reason_type": "hook",
                "decision_reason_hook_event": "PreToolUse", "decision_reason_hook_source": "plugin:askprobe"}
    assert classify(hook_req) == "hook" and classify(dict(hook_req, decision_reason_type="other")) == "allow"
    assert classify({"subtype": "can_use_tool", "tool_name": "AskUserQuestion"}) == "question" and classify({"subtype": "x"}) == "other"
    print("self-check ok")


def main():
    if sys.argv[1:] == ["--self-check"]:
        return self_check()
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("run")
    p.add_argument("--before", required=True)
    p.add_argument("--after", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--answers", required=True)
    p.add_argument("--bench", default="~/codiel-cost-bench")
    p.add_argument("--start", default="0f23d8d")
    # /codiel:init が題材に置くものを変えたときだけ、改修後の開始コミットを分ける
    p.add_argument("--start-after")
    p.add_argument("--intent", default="docs/intents/2026-10-02-todo-title-search.md")
    p.add_argument("--scale", default="標準", choices=["標準", "軽量"])
    p.add_argument("--models", default="sonnet,opus")
    p.add_argument("--runs", type=int, default=1)
    p.add_argument("--idle-minutes", type=float, default=45)
    p.add_argument("--max-hours", type=float, default=8)
    p.add_argument("--max-replies", type=int, default=80)
    p.add_argument("--template", default=TEMPLATE)
    # 作業中の worktree に無ければ、元のリポジトリのルートの 1 枚を使う
    p.add_argument("--env-file", default=str(next((r / ENV_FILE for r in (repo_root(), main_root()) if (r / ENV_FILE).exists()), main_root() / ENV_FILE)))
    p = sub.add_parser("template")
    p.add_argument("--name", default=TEMPLATE)
    p.add_argument("--bench", default="~/codiel-cost-bench")
    p = sub.add_parser("judge")
    p.add_argument("--out", required=True)
    p.add_argument("--prompt", required=True)
    p.add_argument("--model", default="opus")
    p.add_argument("--reps", type=int, default=2)
    p.add_argument("--timeout", type=int, default=1800)
    p = sub.add_parser("report")
    p.add_argument("--out", required=True)
    p.add_argument("--contracts", required=True)
    p.add_argument("--ledger")
    p.add_argument("--title")
    p = sub.add_parser("ledger")
    p.add_argument("--ledger", required=True)
    args = ap.parse_args()
    {"run": run, "judge": judge, "report": report, "ledger": ledger, "template": template}[args.cmd](args)


if __name__ == "__main__":
    main()
