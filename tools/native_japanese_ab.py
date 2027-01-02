#!/usr/bin/env python3
"""native-japanese の 2 つの時点で同じ題材を claude -p に書かせ、指定した型の件数を比べる。

使い方:
  native_japanese_ab.py run --before <ref> --after <ref|WORKTREE> --prompts <json> --patterns <json> --out <dir>
                            [--targets <json>] [--before-only] [--bare] [--mode normal|business|friendly] [--models opus,sonnet] [--runs 2] [--workers 6] [--timeout 300]
  native_japanese_ab.py report --patterns <json> --out <dir> [--targets <json>] [--before-only] [--show <型の id>]
  native_japanese_ab.py --self-check

run は採取の後に report も出す。保存済みの応答は採り直さないので、中断した採取は同じ引数で続けられる。
時点・題材・モデル・回数・口調のモードが初回と違う run は、同じ --out では受け付けない。
--targets を渡すと、指標・目安・改修前・改修後・判定の表を出す。判定には目安までの差と、合否が変わったときの後退か改善かが付く。
--before-only を渡すと、run と report は改修後の列と判定を出さない。目安の値を決める前に、改修前の値だけを見るために使う。
--bare を渡すと、プラグインを読み込まず hook も切った素の出力も採り、表に「素」の列を足す。
--mode を渡すと、環境変数 AMATSUKA_JAPANESE_MODE にその値を設定して採る。省くと normal になる。
題材に "fixture" の欄があると、--prompts の隣の fixtures/<名前>/ を <out>/fixtures/<名前>/ に複製し、その中で採る。
複製のときに、ファイル名の末尾の .fixture を外す(CLAUDE.md.fixture は CLAUDE.md になる)。
題材の "prompt" を文字列の配列にすると、1 つのセッションに順に送る複数ターンの題材になる。"plant" を書くと、1 ターン目の応答をその文に差し替えてから残りのターンを送り、残りのターンの応答だけを数える。
report は応答の本文を <out>/text/<before|after>/<モデル>/<題材>-<回>.txt にも書き出す。
"""
import argparse
import json
import os
import queue
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

PLUGIN = "plugins/native-japanese"
LABELS = ("before", "after")
NAMES = {"bare": "素", "before": "改修前", "after": "改修後"}
META = "meta.json"
MARK = ".native-japanese-ab"


def repo_root():
    out = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True)
    if out.returncode:
        sys.exit("リポジトリの中で実行する")
    return Path(out.stdout.strip())


# 祖先の .claude は、rules が --setting-sources project でも読まれる。ホームの下に置くとユーザーのルールが混ざる
INSTRUCTIONS = (".git", ".claude", "CLAUDE.md", "CLAUDE.local.md", "AGENTS.md")


def instructions_above(out):
    """out かその祖先にある、採取に混ざるものを返す。別の作業ツリーから実行しても見つかるように、祖先をたどる"""
    return next((p / n for p in (out, *out.parents) for n in INSTRUCTIONS if (p / n).exists()), None)


def resolve(ref):
    """ブランチ名や HEAD を、再実行しても動かないコミットに直す。"""
    if ref == "WORKTREE":
        return ref
    out = subprocess.run(["git", "rev-parse", "--verify", f"{ref}^{{commit}}"], capture_output=True, text=True)
    if out.returncode:
        sys.exit(f"コミットを解決できない: {ref}")
    return out.stdout.strip()


def export_plugin(ref, dest):
    """ref の時点のプラグインを dest に複製する。WORKTREE は作業ツリーをそのまま写す。"""
    dest.mkdir(parents=True)
    root = repo_root()
    if ref == "WORKTREE":
        shutil.copytree(root / PLUGIN, dest, dirs_exist_ok=True, ignore=shutil.ignore_patterns("node_modules"))
        return
    archive = subprocess.run(["git", "-C", str(root), "archive", ref, PLUGIN], capture_output=True, check=True)
    subprocess.run(["tar", "-x", "-C", str(dest), "--strip-components=2"], input=archive.stdout, check=True)


def parse_stream(text, turns=1):
    """stream-json の出力から、応答の本文と、Skill ツールで japanese-writing を起動したかを取り出す。
    複数ターンの題材は、各ターンの応答を空行でつないで 1 本にする。
    どれかのターンが空か失敗のとき、応答の数が turns と違うとき、規律を渡す SessionStart の hook が失敗したときは None にする。"""
    results, failed, skill = [], False, False
    for line in text.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        if event.get("type") == "result":
            if event.get("is_error") or not event.get("result"):
                failed = True
            else:
                results.append(event["result"])
        if event.get("subtype") == "hook_response" and event.get("hook_event") == "SessionStart" and event.get("outcome") != "success":
            failed = True
        message = event.get("message")
        for block in (message.get("content") if isinstance(message, dict) else None) or []:
            if not (isinstance(block, dict) and block.get("type") == "tool_use" and block.get("name") == "Skill"):
                continue
            if "japanese-writing" in json.dumps(block.get("input")):
                skill = True
    if failed or not results or len(results) != turns:
        return None, skill
    return "\n\n".join(results), skill


def plant_reply(session, text):
    """保存したセッションの応答の本文を text に差し替える。
    本文のブロックが複数あれば最後の 1 つに text を置き、ほかは取り除く。中身が空になった応答のイベントも取り除く。
    --resume は parentUuid の鎖をたどるので、取り除いたイベントの子は、取り除いたイベントの親につなぎ直す。"""
    events = [json.loads(line) for line in session.read_text().splitlines() if line.strip()]
    texts = [
        (e, b) for e in events if e.get("type") == "assistant"
        for b in e.get("message", {}).get("content", []) if isinstance(b, dict) and b.get("type") == "text"
    ]
    if not texts:
        return False
    last = texts[-1][1]
    last["text"] = text
    kept, moved = [], {}
    for e in events:
        if e.get("parentUuid") in moved:
            e["parentUuid"] = moved[e["parentUuid"]]
        if e.get("type") == "assistant":
            content = e["message"]["content"]
            e["message"]["content"] = [b for b in content if not (isinstance(b, dict) and b.get("type") == "text") or b is last]
            if not e["message"]["content"]:
                if e.get("uuid"):
                    moved[e["uuid"]] = e.get("parentUuid")
                continue
        kept.append(e)
    session.write_text("".join(json.dumps(e, ensure_ascii=False) + "\n" for e in kept))
    return True


def turn_count(prompt, plant):
    """題材が返すはずの応答の数。plant の題材は 1 ターン目を数えない。"""
    return len(prompt) - (1 if plant else 0) if isinstance(prompt, list) else 1


def converse(cmd, cwd, turns, timeout):
    """stream-json の入力で、前のターンの応答が返ってから次の依頼文を送る。
    まとめて送ると、処理中に届いた依頼文が次のターンに合流する。1 ターンごとに timeout 秒を待ち、超えたら止めて TimeoutError を出す。"""
    proc = subprocess.Popen(cmd, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    lines = queue.Queue()

    def read():
        for line in proc.stdout:
            lines.put(line)
        lines.put(None)

    threading.Thread(target=read, daemon=True).start()
    out = []

    def wait_for(stop):
        deadline = time.monotonic() + timeout
        while True:
            line = lines.get(timeout=max(0.0, deadline - time.monotonic()))
            if line is None:
                return False
            out.append(line)
            if stop(line):
                return True

    def is_result(line):
        try:
            return json.loads(line).get("type") == "result"
        except (ValueError, AttributeError):
            return False

    try:
        for t in turns:
            proc.stdin.write(json.dumps({"type": "user", "message": {"role": "user", "content": t}}, ensure_ascii=False) + "\n")
            proc.stdin.flush()
            if not wait_for(is_result):
                break
        proc.stdin.close()
        wait_for(lambda line: False)
    except queue.Empty:
        proc.kill()
        proc.wait()
        raise TimeoutError from None
    except BrokenPipeError:
        pass
    try:
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()
    return "".join(out)


def config_dir():
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")


def sample(job):
    path, plugin_dir, cwd, model, prompt, plant, timeout = job
    expected = turn_count(prompt, plant)
    if path.exists() and parse_stream(path.read_text(), expected)[0]:
        return "skip"
    # plugin_dir が無いのは素の採取で、プラグインを読み込まず hook も切る
    source = ["--plugin-dir", str(plugin_dir)] if plugin_dir else ["--settings", '{"disableAllHooks":true}']
    base = [*source, "--setting-sources", "project", "--strict-mcp-config", "--model", model]
    out = ["--output-format", "stream-json", "--verbose", "--no-session-persistence"]
    sid = str(uuid.uuid4()) if plant else None
    try:
        if not isinstance(prompt, list):
            text = subprocess.run(["claude", "-p", prompt, *base, *out], cwd=cwd, capture_output=True, text=True, timeout=timeout).stdout
        else:
            turns, resume = prompt, []
            if plant:
                # 1 ターン目を保存して応答を plant に差し替え、残りのターンだけを続けて送る。数えるのは残りのターンの応答である
                first = subprocess.run(["claude", "-p", turns[0], *base, "--session-id", sid], cwd=cwd, capture_output=True, text=True, timeout=timeout)
                found = list((config_dir() / "projects").glob(f"*/{sid}.jsonl"))
                if first.returncode or not found or not plant_reply(found[0], plant):
                    return "error"
                turns, resume = turns[1:], ["--resume", sid]
            text = converse(["claude", "-p", "--input-format", "stream-json", *base, *resume, *out], cwd, turns, timeout)
    except (subprocess.TimeoutExpired, TimeoutError):
        return "timeout"
    finally:
        if sid:
            for f in (config_dir() / "projects").glob(f"*/{sid}.jsonl"):
                f.unlink(missing_ok=True)
    path.write_text(text)
    return "ok" if parse_stream(text, expected)[0] else "error"


def labels(meta):
    """採取した構成を、表に出す順で返す。素は --bare で採ったときだけ入る。"""
    return (["bare"] if meta.get("bare") else []) + list(LABELS)


def check_ids(items, what):
    ids = [item["id"] for item in items]
    bad = [i for i in ids if not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", i)]
    if bad or len(set(ids)) != len(ids):
        sys.exit(f"{what}の id は英数字・_・-・. だけで書き、重ならないようにする: {bad or ids}")
    return ids


def run(args):
    out = Path(args.out).resolve()
    if found := instructions_above(out):
        sys.exit(f"--out は {found} のあるディレクトリの外に置く。中に置くと、採取がその場所の指示書とルールを読む。/var/tmp の下なら混ざらない")
    prompts = json.loads(Path(args.prompts).read_text())
    models = args.models.split(",")
    check_ids([{"id": m} for m in models], "モデル")
    patterns = json.loads(Path(args.patterns).read_text())
    pattern_ids = check_patterns(patterns)
    prompt_ids = check_ids(prompts, "題材")
    for item in prompts:
        p = item["prompt"]
        if not (isinstance(p, str) and p or isinstance(p, list) and p and all(isinstance(t, str) and t for t in p)):
            sys.exit(f"題材 {item['id']} の prompt は、空でない文字列か、空でない文字列の配列にする")
    # 採取の後で止まらないように、型と目安が指す題材の id を先に確かめる
    for item in patterns:
        if [i for i in scope_ids(item) if i not in prompt_ids]:
            sys.exit(f"型 {item['id']} の prompts か exclude に、題材の一覧に無い id がある")
    if args.targets:
        check_targets(json.loads(Path(args.targets).read_text()), patterns, prompt_ids)
    if out.exists() and not out.is_dir():
        sys.exit(f"--out はディレクトリにする: {out}")
    meta = {
        "refs": {"before": resolve(args.before), "after": resolve(args.after)},
        "prompts": {item["id"]: item["prompt"] for item in prompts},
        "models": models,
        "runs": args.runs,
    }
    # 題材の fixture は、一覧の隣の fixtures/<名前>/ を作業ディレクトリに複製して使う
    fixtures = {item["id"]: item["fixture"] for item in prompts if "fixture" in item}
    check_ids([{"id": name} for name in set(fixtures.values())], "fixture")
    source = Path(args.prompts).resolve().parent / "fixtures"
    for name in set(fixtures.values()):
        if not (source / name).is_dir():
            sys.exit(f"fixture のディレクトリが無い: {source / name}")
    if fixtures:
        meta["fixtures"] = fixtures
    # plant は 2 ターン以上の依頼文の配列にだけ書ける。1 ターン目の応答をこの文に差し替える
    plants = {item["id"]: item["plant"] for item in prompts if "plant" in item}
    for i, text in plants.items():
        turns = next(item["prompt"] for item in prompts if item["id"] == i)
        if not (isinstance(text, str) and text and isinstance(turns, list) and len(turns) >= 2):
            sys.exit(f"題材 {i} の plant は、2 ターン以上の依頼文の配列を持つ題材に、空でない文字列で書く")
    if plants:
        meta["plants"] = plants
    if args.bare:
        meta["bare"] = True
    # normal のときは欄を書かず、モードを指定できなかったころの採取と照合できるようにする
    if args.mode != "normal":
        meta["mode"] = args.mode
        os.environ["AMATSUKA_JAPANESE_MODE"] = args.mode
    if (out / META).exists():
        if json.loads((out / META).read_text()) != meta:
            sys.exit(f"時点・題材・モデル・回数・口調のモードが {out / META} と違う。新しい --out を使う")
    else:
        # meta.json が無いのは初回か、初回の複製が途中で止まった後である。作りかけを消してやり直す
        # 印の無い、空でないディレクトリは他の用途のものなので触らない
        if out.exists() and any(out.iterdir()) and not (out / MARK).exists():
            sys.exit(f"--out は空か、まだ無いディレクトリにする: {out}")
        out.mkdir(parents=True, exist_ok=True)
        (out / MARK).touch()
        for name in ("plugin", "cwd", "fixtures"):
            shutil.rmtree(out / name, ignore_errors=True)
        for label in LABELS:
            export_plugin(meta["refs"][label], out / "plugin" / label)
        (out / "cwd").mkdir()
        for name in set(fixtures.values()):
            shutil.copytree(source / name, out / "fixtures" / name)
            # 一覧では CLAUDE.md.fixture のように置き、リポジトリを開いたセッションが指示書として読まないようにする
            for path in list((out / "fixtures" / name).rglob("*.fixture")):
                if path.with_suffix("").exists():
                    sys.exit(f"fixture に同じ名前のファイルがある: {path.with_suffix('').name} と {path.name}")
                path.rename(path.with_suffix(""))
        (out / META).write_text(json.dumps(meta, ensure_ascii=False))
    jobs = []
    for label in labels(meta):
        for model in models:
            for item in prompts:
                for n in range(1, args.runs + 1):
                    path = out / "raw" / label / model / f"{item['id']}-{n}.jsonl"
                    path.parent.mkdir(parents=True, exist_ok=True)
                    plugin_dir = None if label == "bare" else out / "plugin" / label
                    cwd = out / "fixtures" / fixtures[item["id"]] if item["id"] in fixtures else out / "cwd"
                    jobs.append((path, plugin_dir, cwd, model, item["prompt"], item.get("plant"), args.timeout))
    with ThreadPoolExecutor(args.workers) as pool:
        states = list(pool.map(sample, jobs))
    for state in sorted(set(states)):
        print(f"{state}: {states.count(state)}", file=sys.stderr)
    report(args)


# 閉じていないフェンスは本文の末尾までをコードとして除く
FENCE = re.compile(r"```.*?(?:```|\Z)", re.S)
INLINE = re.compile(r"`[^`\n]*`")
UNITS = ("text", "prose", "sentence")


def prose(text):
    """コードフェンスと表の行を除き、インラインコードを 1 字に置き換える。"""
    text = INLINE.sub("甲", FENCE.sub("", text))
    return "\n".join(ln for ln in text.splitlines() if not ln.lstrip().startswith("|"))


def sentences(text):
    """prose の結果を文に分ける。ひらがなを含む 8 字以上のものだけを文とする。"""
    out = []
    for ln in prose(text).splitlines():
        # ** を先に落とす。行頭の箇条書きの記号と取り違えないためである。番号は後ろに空白があるものだけを落とす
        ln = re.sub(r"^\s*(#+|[-*]|\d+\.(?=\s))\s*", "", ln.replace("**", "")).strip()
        # 閉じ括弧の直前では切らない(「確認します。」と言いました。)
        for s in re.split("(?<=[。!?\uff01\uff1f])(?![」)\uff09])", ln):
            s = s.strip()
            if len(s) >= 8 and re.search(r"[ぁ-ん]", s):
                out.append(s)
    return out


def matches(item, text):
    """型の unit に従って本文に当て、一致した箇所を返す。sentence は当たった文を、ほかは一致の末尾がある行を返す。"""
    regex = re.compile(item["regex"])
    unit = item.get("unit", "text")
    if unit == "sentence":
        return [s for s in sentences(text) if regex.search(s)]
    body = prose(text) if unit == "prose" else text
    found = []
    for m in regex.finditer(body):
        at = max(m.start(), m.start() + len(m.group(0).rstrip()) - 1)
        found.append(body[body.rfind("\n", 0, at) + 1:].split("\n", 1)[0].strip())
    return found


def prompt_id(path):
    return path.stem.rsplit("-", 1)[0]


SCOPE_KEYS = ("prompts", "exclude")


def scope_ids(item):
    """型や目安が prompts と exclude に書いた題材の id を返す。"""
    return [i for key in SCOPE_KEYS for i in item.get(key, [])]


def targets_of(item, texts):
    """prompts があればその題材だけに絞り、exclude の題材を除いた応答を返す。型にも目安にも使う。"""
    only, skip = item.get("prompts"), item.get("exclude", [])
    return [(p, t) for p, t in texts if (not only or prompt_id(p) in only) and prompt_id(p) not in skip]


def count(texts, patterns):
    """型ごとに、一致の件数、一致を含む応答の本数、対象の応答の本数、対象の文の数を返す。"""
    rows = []
    for item in patterns:
        mine = targets_of(item, texts)
        hits = [len(matches(item, text)) for _, text in mine]
        n_sent = sum(len(sentences(t)) for _, t in mine) if item.get("unit") == "sentence" else 0
        rows.append((sum(hits), sum(1 for h in hits if h), len(mine), n_sent))
    return rows


def cell(row):
    hits, docs, n, n_sent = row
    share = f"、文の {100 * hits / n_sent:.1f}%" if n_sent else ""
    return f"{hits} / {docs} / {n}{share}"


def touten(texts):
    body = "".join(prose(t) for _, t in texts)
    chars = len(re.sub(r"\s", "", body))
    return f"{100 * body.count('、') / chars:.2f}" if chars else "-"


def load(out, label, meta):
    texts, skills = [], 0
    plants = meta.get("plants", {})
    for path in sorted((out / "raw" / label).glob("*/*.jsonl")):
        pid = prompt_id(path)
        text, skill = parse_stream(path.read_text(), turn_count(meta["prompts"].get(pid, ""), plants.get(pid)))
        if text is None:
            continue
        texts.append((path, text))
        skills += skill
    return texts, skills


METRICS = ("skill", "touten", "share", "ratio", "mixed", "per10k", "per100", "in_range")


RULE = re.compile(r"^---[ \t]*\r?$", re.M)


def before_rule(text):
    """最後の区切り線より後が依頼者への短い一言(全体の3割以下かつ300字以下)なら、区切り線から後を落とす。"""
    rules = list(RULE.finditer(text))
    if not rules:
        return text
    tail = len(re.sub(r"\s", "", text[rules[-1].end():]))
    whole = len(re.sub(r"\s", "", text))
    return text[: rules[-1].start()] if tail and tail <= 300 and tail <= 0.3 * whole else text


def measure(target, texts, skills, by_id):
    """目安の 1 行の値と、表に出す文字列を返す。分母が 0 のときは (None, "測れない") を返す。"""
    kind = target["metric"]
    none = (None, "測れない")
    if kind == "skill":
        return (100 * skills / len(texts), f"{skills}/{len(texts)}") if texts else none
    mine = targets_of(target, texts)
    if target.get("before_rule"):
        mine = [(k, before_rule(t)) for k, t in mine]
    if kind == "touten":
        body = "".join(prose(t) for _, t in mine)
        chars = len(re.sub(r"\s", "", body))
        value = 100 * body.count("、") / chars if chars else None
        return (value, f"{value:.2f}") if chars else none
    # 題材の絞り込みは目安の prompts と exclude で決めるので、型の側の 2 つは外して当てる
    types = [{k: v for k, v in by_id[i].items() if k not in SCOPE_KEYS} for i in target["patterns"]]
    per_doc = [[len(matches(item, text)) for item in types] for _, text in mine]
    totals = [sum(col) for col in zip(*per_doc)] if per_doc else [0] * len(types)
    if kind in ("share", "ratio"):
        n = sum(len(sentences(t)) for _, t in mine) if kind == "share" else totals[0] + totals[1]
        value = 100 * (sum(totals) if kind == "share" else totals[0]) / n if n else None
        return (value, f"{value:.1f}%") if n else none
    if kind == "per10k":
        chars = sum(len(re.sub(r"\s", "", t)) for _, t in mine)
        value = 10000 * sum(totals) / chars if chars else None
        return (value, f"{value:.1f}") if chars else none
    if not mine:
        return none
    if kind == "per100":
        return 100 * sum(totals) / len(mine), f"{sum(totals)} 件({len(mine)} 本)"
    if kind == "mixed":
        # 少ない側の型の件数が、2 つの型の件数の合計に占める割合が limit(%)を超える応答を数える
        limit = target.get("limit", 10)
        hit = sum(1 for a, b, *_ in per_doc if a + b and 100 * min(a, b) / (a + b) > limit)
    else:
        low, high = target.get("min", 0), target.get("max", float("inf"))
        hit = sum(1 for row in per_doc if low <= sum(row) <= high)
    return 100 * hit / len(mine), f"{hit} 本({len(mine)} 本)"


def goal(target):
    """目安を表に出す形にする。"""
    if "value" not in target:
        return "未定"
    kind, value, op = target["metric"], target["value"], target["op"]
    if kind in ("mixed", "in_range") and value == 0 and op == "以下":
        return "無い"
    if kind == "per100":
        return f"100 本に {value} 件{op}"
    return f"{value}{'' if kind in ('touten', 'per10k') else '%'} {op}"


def margin(target, value):
    """目安までの差を返す。0 以上なら届いている。"""
    return target["value"] - value if target["op"] == "以下" else value - target["value"]


def verdict(target, before, after):
    """改修後が目安に届いたかを、目安までの差と、改修前から合否が変わったかを添えて返す。"""
    if "value" not in target:
        return "目安が未定"
    if after is None:
        return "測れない"
    m = margin(target, after)
    text = f"届いた(余裕 {m:.2f})" if m >= 0 else f"届かない(不足 {-m:.2f})"
    if before is not None and (margin(target, before) >= 0) != (m >= 0):
        text += "、改善" if m >= 0 else "、後退"
    if m < 0 and target.get("note"):
        text += f"。{target['note']}"
    # open は、届かないことを受け入れていない目安に付ける。note と違い、直す対象として残っていることを示す
    if m < 0 and target.get("open"):
        text += f"。未解決: {target['open']}"
    return text


def check_targets(targets, patterns, prompt_ids):
    # value と op の無い目安は、値を決める前の行として受け付ける
    if any(not {"id", "metric"} <= set(t) or ("value" in t) != ("op" in t) for t in targets):
        sys.exit("目安には id・metric を書く。op と value は 2 つとも書くか、2 つとも省く")
    check_ids(targets, "目安")
    units = {item["id"]: item.get("unit", "text") for item in patterns}
    for t in targets:
        kind, used = t["metric"], t.get("patterns", [])
        bad = [i for i in used if i not in units] + [i for i in scope_ids(t) if i not in prompt_ids]
        if kind not in METRICS or t.get("op", "以下") not in ("以下", "以上"):
            bad.append("metric か op")
        elif kind in ("skill", "touten"):
            if used or (kind == "skill" and t.get("prompts")):
                bad.append("この metric は patterns を取らない。skill は prompts も取らない")
        elif kind in ("ratio", "mixed"):
            if len(used) != 2:
                bad.append("patterns は 2 つ")
        elif not used:
            bad.append("patterns が無い")
        if kind == "share" and any(units.get(i) != "sentence" for i in used):
            bad.append("share の型は unit が sentence のもの")
        if kind == "in_range" and "min" not in t and "max" not in t:
            bad.append("in_range は min か max が要る")
        if any(not isinstance(t[k], (int, float)) or isinstance(t[k], bool) for k in ("value", "limit", "min", "max") if k in t):
            bad.append("value・limit・min・max は数で書く")
        elif t.get("min", 0) > t.get("max", float("inf")):
            bad.append("min は max 以下にする")
        if bad:
            sys.exit(f"目安 {t['id']} を確かめる: {bad}")


def check_patterns(patterns):
    if any("id" not in item or "regex" not in item for item in patterns):
        sys.exit("型には id と regex を書く")
    ids = check_ids(patterns, "型")
    for item in patterns:
        if any(not isinstance(item.get(key, []), list) for key in SCOPE_KEYS):
            sys.exit(f"型の prompts と exclude は題材の id の配列にする: {item['id']}")
        if item.get("unit", "text") not in UNITS:
            sys.exit(f"型の unit は {UNITS} のどれかにする: {item['id']}")
        re.compile(item["regex"])
    return ids


def report(args):
    out = Path(args.out).resolve()
    if not (out / META).exists():
        sys.exit(f"{out / META} が無い。--out を確かめる")
    meta = json.loads((out / META).read_text())
    patterns = json.loads(Path(args.patterns).read_text())
    ids = check_patterns(patterns)
    for item in patterns:
        unknown = [i for i in scope_ids(item) if i not in meta["prompts"]]
        if unknown:
            sys.exit(f"型 {item['id']} の prompts か exclude に、採取した題材に無い id がある: {unknown}")
    targets = json.loads(Path(args.targets).read_text()) if getattr(args, "targets", None) else None
    if targets is not None:
        check_targets(targets, patterns, meta["prompts"])
    cols = labels(meta)
    hide = getattr(args, "before_only", False)
    if hide:
        cols.remove("after")
    data = {label: load(out, label, meta) for label in cols}
    show = getattr(args, "show", None)
    if show:
        if show not in ids:
            sys.exit(f"型の id が無い: {show}")
        item = patterns[ids.index(show)]
        for label in cols:
            for path, text in targets_of(item, data[label][0]):
                for line in dict.fromkeys(matches(item, text)):
                    print(f"{label}\t{path.parent.name}/{path.stem}\t{line}")
        return
    for label in cols:
        for path, text in data[label][0]:
            dest = out / "text" / label / path.parent.name / f"{path.stem}.txt"
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(text)
    expected = len(meta["prompts"]) * len(meta["models"]) * meta["runs"]
    refs = dict(meta["refs"], bare="プラグイン無し")
    cells = {
        label: (
            refs[label][:8], len(texts), expected - len(texts), sum(len(t[1]) for t in texts), skills,
            sum(len(sentences(t[1])) for t in texts), touten(texts),
        )
        for label, (texts, skills) in data.items()
    }

    def row(first, values):
        print("| " + " | ".join([first, *map(str, values)]) + " |")

    row("項目、型は「件数 / 含む本数 / 対象の本数」", [NAMES[c] for c in cols])
    row("---", ["---"] * len(cols))
    names = ("時点", "応答の本数", "採れなかった本数", "文字数", "Skill を起動した本数", "文の数", "読点(100 字あたり)")
    for i, name in enumerate(names):
        row(name, [cells[c][i] for c in cols])
    if meta.get("mode"):
        row("口調のモード", [meta["mode"]] * len(cols))
    counted = {label: count(data[label][0], patterns) for label in cols}
    for i, item in enumerate(patterns):
        want = f"・{item['want']}" if item.get("want") else ""
        row(f"{item['id']}{want}", [cell(counted[c][i]) for c in cols])
    if targets is None:
        return
    by_id = dict(zip(ids, patterns))
    print()
    row("指標", ["目安", *[NAMES[c] for c in cols], *([] if hide else ["判定"])])
    row("---", ["---"] * (len(cols) + (1 if hide else 2)))
    for t in targets:
        got = {c: measure(t, *data[c], by_id) for c in cols}
        judged = [] if hide else [verdict(t, got["before"][0], got["after"][0])]
        row(t.get("item", t["id"]), [goal(t), *[got[c][1] for c in cols], *judged])


def self_check():
    skill = {"type": "tool_use", "name": "Skill", "input": {"skill": "native-japanese:japanese-writing"}}
    stream = "\n".join([
        json.dumps({"type": "assistant", "message": {"content": [skill]}}),
        "壊れた行",
        "123",
        json.dumps({"type": "result", "is_error": False, "result": "超えるかもしれません。"}),
    ])
    assert parse_stream(stream) == ("超えるかもしれません。", True)
    other = {"type": "assistant", "message": {"content": [{"type": "tool_use", "name": "Skill", "input": {"skill": "x"}}]}}
    assert parse_stream(json.dumps(other)) == (None, False)
    assert parse_stream(json.dumps({"type": "result", "is_error": True, "result": "x"})) == (None, False)
    assert parse_stream(json.dumps({"type": "result", "result": ""})) == (None, False)
    hook = {"type": "system", "subtype": "hook_response", "hook_event": "SessionStart"}
    assert parse_stream(json.dumps({**hook, "outcome": "success"}) + "\n" + stream)[0] == "超えるかもしれません。"
    assert parse_stream(json.dumps({**hook, "outcome": "error"}) + "\n" + stream) == (None, True)
    two = [json.dumps({"type": "result", "result": r}) for r in ("一つ目です。", "二つ目です。")]
    assert parse_stream("\n".join(two), 2) == ("一つ目です。\n\n二つ目です。", False)
    # 応答の数がターンの数と違えば、ターンが合流したか欠けたものとして採れなかった扱いにする
    assert parse_stream("\n".join(two)) == (None, False)
    assert parse_stream(two[0], 2) == (None, False)
    assert parse_stream("\n".join([two[0], json.dumps({"type": "result", "is_error": True})]), 2) == (None, False)
    assert turn_count("依頼", None) == 1 and turn_count(["a", "b", "c"], None) == 3 and turn_count(["a", "b", "c"], "植える") == 2
    with tempfile.TemporaryDirectory() as d:
        session = Path(d) / "s.jsonl"
        session.write_text("\n".join(json.dumps(e) for e in [
            {"type": "user", "uuid": "u1", "parentUuid": None, "message": {"content": "質問"}},
            {"type": "assistant", "uuid": "a1", "parentUuid": "u1", "message": {"content": [{"type": "text", "text": "確認します"}]}},
            {"type": "assistant", "uuid": "a2", "parentUuid": "a1", "message": {"content": [{"type": "thinking", "thinking": "x"}, {"type": "text", "text": "二つ目"}]}},
        ]) + "\n")
        root = Path(d).resolve()
        (root / "repo").mkdir()
        (root / "repo" / ".git").touch()
        (root / "doc").mkdir()
        (root / "doc" / "CLAUDE.md").touch()
        assert instructions_above(root / "repo" / "private" / "ab") == root / "repo" / ".git"
        assert instructions_above(root / "doc" / "ab") == root / "doc" / "CLAUDE.md"
        (root / "home" / ".claude").mkdir(parents=True)
        assert instructions_above(root / "home" / "data" / "ab") == root / "home" / ".claude"
        assert instructions_above(root / "ab") is None
        assert plant_reply(session, "前の版です。")
        # 空になった応答のイベントは取り除き、空の本文のブロックを残さない。鎖は取り除いたイベントの親につなぎ直す
        events = [json.loads(line) for line in session.read_text().splitlines()]
        assert [(e["uuid"], e["parentUuid"]) for e in events] == [("u1", None), ("a2", "u1")]
        assert [b.get("text") for b in events[1]["message"]["content"]] == [None, "前の版です。"]
        session.write_text(json.dumps({"type": "user", "message": {"content": "質問"}}) + "\n")
        assert not plant_reply(session, "前の版です。")
    # converse は前のターンの応答を待ってから次を送る。偽の子プロセスは、届いた依頼文ごとに 1 つ応答を返す
    child = (
        "import sys, json\n"
        "for n, line in enumerate(sys.stdin, 1):\n"
        "    t = json.loads(line)['message']['content']\n"
        "    print(json.dumps({'type': 'result', 'result': f'{n}:{t}'}), flush=True)\n"
    )
    got = converse([sys.executable, "-c", child], None, ["一", "二", "三"], 10)
    assert parse_stream(got, 3) == ("1:一\n\n2:二\n\n3:三", False)
    try:
        converse([sys.executable, "-c", "import time; time.sleep(30)"], None, ["一"], 1)
        raise AssertionError("応答が返らない子プロセスで TimeoutError にならなかった")
    except TimeoutError:
        pass

    text = "結果を確認します。\n設定は、変更しました。\n```\n設定は、コードの中です。\n```\n| 設定は、表の中です。 |\n"
    assert sentences(text) == ["結果を確認します。", "設定は、変更しました。"]
    assert sentences("**注意**: 設定は再起動の後に反映されます。\n10.5GB を超えると止まります。") == [
        "注意: 設定は再起動の後に反映されます。", "10.5GB を超えると止まります。"]
    assert sentences("「確認します。」と言いました。\n```\n閉じていないコードの中の文です。") == ["「確認します。」と言いました。"]
    head = {"id": "h", "unit": "sentence", "regex": "^[^、。]{1,6}(は|が)、"}
    raw = {"id": "r", "regex": "設定は、"}
    a, b = Path("m/p01-x-1.jsonl"), Path("m/p02-1.jsonl")
    assert prompt_id(a) == "p01-x"
    rows = count([(a, text), (b, "言い切ります。")], [head, raw, dict(raw, prompts=["p02"]), dict(raw, exclude=["p02"])])
    assert rows == [(1, 1, 2, 2), (3, 1, 2, 0), (0, 0, 1, 0), (3, 1, 1, 0)], rows
    assert cell(rows[0]) == "1 / 1 / 2、文の 50.0%"
    assert matches(raw, "お手伝いします。\n\n") == [] and matches({"regex": r"お手伝い[^。\n]*。?\s*\Z"}, "a\nお手伝いします。\n\n") == ["お手伝いします。"]

    doc = [(a, "設定は、変更しました。結果を確認します。見れるし、食べれるし、出れる。")]
    by_id = {"h": head, "ra": {"id": "ra", "unit": "prose", "regex": "(見|食べ|出)れ"}, "r": raw}
    assert measure({"metric": "skill"}, doc, 1, by_id) == (100, "1/1")
    assert measure({"metric": "share", "patterns": ["h"]}, doc, 0, by_id)[1] == "33.3%"
    assert measure({"metric": "ratio", "patterns": ["h", "ra"]}, doc, 0, by_id) == (25, "25.0%")
    assert measure({"metric": "mixed", "patterns": ["ra", "h"]}, doc, 0, by_id) == (100, "1 本(1 本)")
    assert measure({"metric": "mixed", "patterns": ["ra", "h"], "limit": 25}, doc, 0, by_id)[0] == 0
    body = "見れるし、食べれるし、出れる。" * 3
    ruled = [(a, body + "\n\n---\n\nこの設定は、後で見てください。")]
    assert before_rule(body) == body and before_rule(body + "\n---\n") == body + "\n---\n"
    assert before_rule("---\ntitle: x\n---\n" + body) == "---\ntitle: x\n---\n" + body
    assert before_rule("a\n---\n" + body + "\n---\n短い一言。") == "a\n---\n" + body + "\n"
    assert before_rule(body + "\r\n---\r\n短い一言。") == body + "\r\n"
    assert measure({"metric": "mixed", "patterns": ["ra", "h"], "limit": 5}, ruled, 0, by_id)[0] == 100
    assert measure({"metric": "mixed", "patterns": ["ra", "h"], "limit": 5, "before_rule": True}, ruled, 0, by_id)[0] == 0
    assert measure({"metric": "per100", "patterns": ["ra"]}, doc, 0, by_id) == (300, "3 件(1 本)")
    assert measure({"metric": "in_range", "patterns": ["ra"], "min": 3}, doc, 0, by_id)[0] == 100
    assert measure({"metric": "in_range", "patterns": ["ra"], "min": 1, "max": 2}, doc, 0, by_id)[0] == 0
    assert measure({"metric": "share", "patterns": ["h"], "prompts": ["none"]}, doc, 0, by_id) == (None, "測れない")
    low = {"metric": "share", "op": "以下", "value": 5, "note": "現状のままと決定済み"}
    assert verdict(low, 4, 4.3) == "届いた(余裕 0.70)"
    assert verdict(low, 4, 6) == "届かない(不足 1.00)、後退。現状のままと決定済み"
    assert verdict(low, 6, 4) == "届いた(余裕 1.00)、改善" and verdict(low, None, None) == "測れない"
    unresolved = {"metric": "share", "op": "以下", "value": 5, "open": "30 本のうち 24 本"}
    assert verdict(unresolved, 6, 6) == "届かない(不足 1.00)。未解決: 30 本のうち 24 本" and verdict(unresolved, 6, 4) == "届いた(余裕 1.00)、改善"
    assert [goal(low), goal({"metric": "in_range", "op": "以下", "value": 0}), goal({"metric": "touten", "op": "以下", "value": 2.44}),
            goal({"metric": "per100", "op": "以下", "value": 5})] == ["5% 以下", "無い", "2.44 以下", "100 本に 5 件以下"]
    pending = {"id": "t", "metric": "touten"}
    assert goal(pending) == "未定" and verdict(pending, 1, 2) == "目安が未定"
    check_targets([pending], [], [])
    assert labels({"bare": True}) == ["bare", "before", "after"] and labels({}) == ["before", "after"]
    assets = Path(__file__).resolve().parent.parent / ".agents/skills/native-japanese-ab/assets"
    types = {item["id"]: item for item in json.loads((assets / "patterns.json").read_text())}
    check_patterns(list(types.values()))
    listed_prompts = json.loads((assets / "prompts.json").read_text())
    prompt_ids = check_ids(listed_prompts, "題材")
    for item in listed_prompts:
        assert "fixture" not in item or (assets / "fixtures" / item["fixture"]).is_dir(), item["id"]
    check_targets(json.loads((assets / "targets.json").read_text()), list(types.values()), prompt_ids)
    for bad in (
        {"metric": "share", "patterns": ["kakko-no-bun"]}, {"metric": "ratio", "patterns": ["keitai"]},
        {"metric": "in_range", "patterns": ["keitai"]}, {"metric": "skill", "prompts": ["p07-article"]},
        {"metric": "per100", "patterns": ["keitai"], "value": "5"}, {"metric": "in_range", "patterns": ["keitai"], "min": 3, "max": 1},
    ):
        try:
            check_targets([dict({"id": "t", "op": "以下", "value": 0}, **bad)], list(types.values()), prompt_ids)
        except SystemExit:
            continue
        raise AssertionError(bad)
    for kei in ("できますか。", "合っていますよね。", "ご覧くださいませ。", "ですが。", "確認しますけどね。", "遅いですし。"):
        assert matches(types["keitai"], "これは敬体の文で" + kei) and not matches(types["jotai"], "これは敬体の文で" + kei)
    assert matches(types["jotai"], "値が上がると動作は遅い。") and not matches(types["jotai"], "始業と終業の手順を決める")
    assert matches(types["kakko-no-bun"], "設定（再起動の後に反映される既定の値を使う）")
    assert matches(types["futoji-label"], "- **原因**： キャッシュ")
    for bad in ([{"id": "a/b"}], [{"id": ".."}], [{"id": "型"}], [{"id": "a"}, {"id": "a"}]):
        try:
            check_ids(bad, "型")
        except SystemExit:
            continue
        raise AssertionError(bad)
    print("ok")


def main():
    if "--self-check" in sys.argv:
        return self_check()
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)
    for name in ("run", "report"):
        p = sub.add_parser(name)
        p.add_argument("--patterns", required=True)
        p.add_argument("--out", required=True)
        p.add_argument("--targets")
        p.add_argument("--before-only", action="store_true")
        if name == "report":
            p.add_argument("--show")
        else:
            p.add_argument("--before", required=True)
            p.add_argument("--after", required=True)
            p.add_argument("--prompts", required=True)
            p.add_argument("--bare", action="store_true")
            p.add_argument("--mode", choices=["normal", "business", "friendly"], default="normal")
            p.add_argument("--models", default="opus,sonnet")
            p.add_argument("--runs", type=int, default=2)
            p.add_argument("--workers", type=int, default=6)
            p.add_argument("--timeout", type=int, default=300)
    args = parser.parse_args()
    # 目安は normal の口調で決めたので、端末に設定された口調のモードを採取に引き継がない。
    # ほかのモードは --mode で指定する
    os.environ.pop("AMATSUKA_JAPANESE_MODE", None)
    (run if args.cmd == "run" else report)(args)


if __name__ == "__main__":
    main()
