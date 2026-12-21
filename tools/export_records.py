#!/usr/bin/env python3
"""Copy the records of recorded harness runs into this repository, and print the result tables.

    python3 -I tools/export_records.py [--runs DIR] [--git-copy DIR] [--summary]

--runs      folder the run homes are relative to (default: the repository root)
--git-copy  optional folder of <label>/.git copies for product repositories this
            user cannot read in place (they are owned by the builder container)
--summary   print the markdown tables used in RESULTS.md and RELEASES.md

Every file written under ledger/, conversations/, deliveries/ and molds/ is a
copy or a row-filtered subset of what the harness wrote during the run; derived
files are named stage_summary.json, verify_rounds.json, product_commits.jsonl
and run.json and say so. Secrets are never copied: the harness stores tokens as
<redacted>, and llm_messages.jsonl (raw prompts, hundreds of MB) is left out.
"""
import argparse
import collections
import glob
import json
import os
import re
import subprocess
import sys
from datetime import datetime

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# label, home, product_id, sim hours run id, window (UTC) of the attempt
RUNS = [
    dict(label="01a28850-1ffe-770c-9bbc-4559b1705bfc", home="run/relay-final-capture-20261218T0935", product="larkspur-order-1", run_id="01a28850-1ffe-770c-9bbc-4559b1705bfc", scenario="larkspur-pantry", score=59, window=("2026-12-18T08:41:00", "2026-12-18T09:44:00"), git="run59"),
    dict(label="01a28a79-4951-7416-8a6a-b162b4288cb5", home="run/relay-real-20261218T184452", product="larkspur-order-1", run_id="01a28a79-4951-7416-8a6a-b162b4288cb5", scenario="larkspur-pantry", score=46, window=("2026-12-18T18:45:00", "2026-12-18T20:27:00"), git="run46"),
    dict(label="01a28e92-916d-7504-b360-b21c0b310f59", home="run/relay-test-20261219T134826", product="larkspur-order-1", run_id="01a28e92-916d-7504-b360-b21c0b310f59", scenario="larkspur-pantry", score=64, window=("2026-12-19T13:49:00", "2026-12-19T15:58:00"), git="run64", worker_log="run/relay-test-20261219T134826/worker.log"),
    dict(label="01a29154-b423-7083-b52d-71686e99e7b2", home="run/relay-20261219T180554", product="larkspur-order-1", run_id="01a29154-b423-7083-b52d-71686e99e7b2", scenario="larkspur-pantry", score=91, window=("2026-12-20T02:42:00", "2026-12-20T04:43:00"), git="final", worker_log="run/relay-20261219T180554/worker.log"),
    dict(label="replay-20261218T140408", home="run/halden-last-20261218-140408", product="order-halden-1", run_id=None, scenario="halden-trail (local replay of the recorded shift; not a Sim Hours run)", score=None, window=("2026-12-18T14:04:00", "2026-12-18T15:36:00"), git="halden"),
]
# attempts that produced no release: the order record only
FAILED = [
    dict(label="01a28cfa-b29d-76c8-b7d2-6242baf0ab83", home="run/relay-real-20261218T184452", product="larkspur-order-1", run_id="01a28cfa-b29d-76c8-b7d2-6242baf0ab83", score=0, window=("2026-12-19T06:26:00", "2026-12-19T06:27:00"),
         note="The order was accepted at 06:26:22 UTC; the relay worker was replaced 32 s later, so no stage ran. The relay item is the only record."),
    dict(label="01a28cff-605b-721d-bef6-31ae5a8d57fb", home="run/relay-real-20261219T062654", product="larkspur-order-1", run_id="01a28cff-605b-721d-bef6-31ae5a8d57fb", score=None, window=("2026-12-19T06:31:00", "2026-12-19T06:36:00"),
         note="The order failed in discovery on a world request timeout; automatic retries were added later (commit c5f88ef)."),
]

FILES = ["stages", "releases", "orders", "llm_calls", "world_calls", "tool_calls", "deliveries"]


def jsonl(path):
    rows = []
    if not os.path.exists(path):
        return rows
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            if line.strip():
                try:
                    rows.append(json.loads(line))
                except ValueError:
                    pass
    return rows


def put(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)


def put_jsonl(path, rows):
    put(path, "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))


def put_json(path, value):
    put(path, json.dumps(value, indent=1, ensure_ascii=False) + "\n")


def in_window(at, lo, hi):
    return at is not None and lo <= at[:19] <= hi


def usage(row):
    return row.get("usage") or {}


def prompt_tokens(row):
    return (usage(row).get("input") or 0) + (usage(row).get("cacheRead") or 0)


def mmss(seconds):
    return f"{seconds // 60}m{seconds % 60:02d}s"


def seconds_between(a, b):
    from datetime import datetime, timezone
    pa = datetime.fromisoformat(a.replace("Z", "+00:00"))
    pb = datetime.fromisoformat(b.replace("Z", "+00:00"))
    return int(round((pb - pa).total_seconds()))


def copy_tree(src, dst, skip_dirs=(".git", "node_modules", "dist")):
    for root, dirs, files in os.walk(src):
        dirs[:] = [d for d in dirs if d not in skip_dirs]
        for name in files:
            s = os.path.join(root, name)
            d = os.path.join(dst, os.path.relpath(s, src))
            os.makedirs(os.path.dirname(d), exist_ok=True)
            with open(s, "rb") as fi, open(d, "wb") as fo:
                fo.write(fi.read())


def product_commits(git_dir):
    fmt = "%H%x1f%an%x1f%ae%x1f%aI%x1f%s%x1f%b%x1e"
    out = subprocess.run(["git", "--git-dir", git_dir, "log", "--reverse", "--format=" + fmt], capture_output=True, text=True, check=True).stdout
    rows = []
    for record in out.split("\x1e"):
        record = record.strip("\n")
        if not record:
            continue
        sha, name, email, date, subject, body = record.split("\x1f")
        trailers = {}
        for line in body.splitlines()[1:]:
            m = re.match(r"^(Run|Order|Stage|Harness|Model|By|Fixes):\s*(.*)$", line.strip())
            if m:
                trailers[m.group(1)] = m.group(2)
        rows.append({"sha": sha, "author": f"{name} <{email}>", "authored_at": date, "subject": subject, **trailers})
    return rows


def export(run, runs_dir, git_copy):
    home = os.path.join(runs_dir, run["home"])
    led = os.path.join(home, "ledger")
    lo, hi = run["window"]
    rid = run["run_id"]
    label, pid = run["label"], run["product"]

    data = {name: jsonl(os.path.join(led, name + ".jsonl")) for name in FILES}
    items = jsonl(os.path.join(led, "simhours_items.jsonl"))
    own = lambda r: in_window(r.get("at"), lo, hi) and (rid is None or r.get("run_id") in (None, rid))
    sel = {name: [r for r in rows if own(r)] for name, rows in data.items()}
    sel["stages"] = [r for r in sel["stages"] if rid is None or r.get("run_id") == rid]
    sel["tool_calls"] = [r for r in sel["tool_calls"] if rid is None or r.get("run_id") == rid]
    sel["releases"] = [r for r in sel["releases"] if rid is None or r.get("run_id") == rid]
    sel["deliveries"] = [r for r in sel["deliveries"] if r.get("product_id") == pid]
    check_items = sum(1 for i in items if in_window(i.get("at"), lo, hi) and str((i.get("item") or {}).get("args", {}).get("order_id", "")).startswith("check-") if i.get("direction") == "in")
    submits = [i for i in items if i.get("direction") == "in" and (i.get("item") or {}).get("tool") == "submit_order" and in_window(i.get("at"), lo, hi) and not str((i["item"].get("args") or {}).get("order_id", "")).startswith("check-")]

    out = os.path.join(REPO, "ledger", pid, label)
    for name in FILES:
        put_jsonl(os.path.join(out, name + ".jsonl"), sel[name])
    for i in submits:
        i["item"]["args"]["world"] = {k: v for k, v in (i["item"]["args"].get("world") or {}).items() if k in ("mcp_url", "expires_at", "inbound_url")}
    put_jsonl(os.path.join(out, "orders_received.jsonl"), [{"at": i["at"], "kind": i["item"]["args"].get("kind"), "order_id": i["item"]["args"].get("order_id"), "run_id": i["item"]["args"].get("run_id"), "world": i["item"]["args"].get("world")} for i in submits])

    order_at = submits[0]["at"] if submits else min(r["at"] for name in FILES for r in sel[name] if r.get("at"))
    token_expires = next((i["item"]["args"]["world"].get("expires_at") for i in submits if (i["item"]["args"].get("world") or {}).get("expires_at") and not str(i["item"]["args"]["world"].get("expires_at", "")).startswith("2026-01-05")), None)

    # milestones: every point where a stage ended, then the time between them
    milestones = []
    for r in sel["stages"]:
        stage, commit = r.get("stage"), r.get("commit")
        if stage in ("discovery", "change-discovery"):
            milestones.append((r["at"], "discovery" if stage == "discovery" else "change discovery (reads the order)"))
        elif stage in ("plan", "change-plan") and commit:
            milestones.append((r["at"], "plan" if stage == "plan" else f"change plan ({r.get('role')})"))
        elif stage == "implement" and commit:
            milestones.append((r["at"], f"build: issue #{r.get('issue')} committed"))
        elif stage == "verify-result":
            milestones.append((r["at"], f"verification ({r.get('outcome')}): {r.get('summary')}"))
    for r in sel["releases"]:
        if r.get("event") == "build_complete":
            milestones.append((r["at"], f"release {r.get('version')} announced live"))
        elif r.get("event") == "change_live":
            milestones.append((r["at"], f"release {r.get('version')} switched live"))
    for r in sel["orders"]:
        if r.get("event") == "failed" and not str(r.get("order_id", "")).startswith("check-"):
            milestones.append((r["at"], f"order attempt failed: {str(r.get('note'))[:90]}"))
    milestones.sort()
    first_fail = min((m[0] for m in milestones if m[1].startswith("order attempt failed")), default=None)
    for f in sorted(m[0] for m in milestones if m[1].startswith("order attempt failed")):
        after = [r["at"] for r in sel["llm_calls"] if r["at"] > f]
        if after and not any(f < m[0] <= after[0] for m in milestones):
            milestones.append((after[0], "harness back at work (first model call after the failure)"))
    change_submit = next((i["at"] for i in submits if i["item"]["args"].get("kind") == "change"), None)
    if change_submit:
        milestones.append((change_submit, "change order received"))
    milestones.sort()
    points = [(order_at, "order received")] + milestones
    last_delivery = max((r["at"] for r in sel["deliveries"]), default=None)
    if last_delivery and last_delivery > points[-1][0]:
        points.append((last_delivery, "last delivery of the acceptance shift"))

    segments = []
    for (a, name_a), (b, name_b) in zip(points, points[1:]):
        calls = [r for r in sel["llm_calls"] if a < r["at"] <= b]
        dels = [r for r in sel["deliveries"] if a < r.get("at", "") <= b]
        world = [r for r in sel["world_calls"] if a < r["at"] <= b]
        segments.append({
            "from": a, "to": b, "ends_at": name_b, "seconds": seconds_between(a, b),
            "model_calls": len(calls), "cost_usd": round(sum(r.get("costUsd") or 0 for r in calls), 4),
            "prompt_tokens": sum(prompt_tokens(r) for r in calls), "output_tokens": sum(usage(r).get("output") or 0 for r in calls),
            "world_calls": len(world), "world_call_errors": sum(1 for r in world if not r.get("ok")),
            "deliveries_answered": len(dels),
            "deliveries_by_status": dict(collections.Counter(r.get("status") for r in dels)),
            "deliveries_by_version": dict(collections.Counter(str(r.get("served_by_version")) for r in dels)),
        })

    rounds = []
    stages = sel["stages"]
    issues = []
    for path in sorted(glob.glob(os.path.join(home, "products", pid, "issues", "*.md"))):
        text = open(path, encoding="utf-8").read()
        m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
        meta = {}
        for line in (m.group(1).splitlines() if m else []):
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip()] = v.strip().strip('"')
        meta["file"] = os.path.basename(path)
        issues.append(meta)
    issues.sort(key=lambda i: int(i.get("id") or 0))
    result_times = [x["at"] for x in stages if x.get("stage") == "verify-result"]
    for n, r in enumerate(stages):
        if r.get("stage") != "verify":
            continue
        result = next((x for x in stages[n + 1:] if x.get("stage") == "verify-result"), None)
        if result is None:
            continue
        later = [t for t in result_times if t > result["at"]]
        opened = [i for i in issues if i.get("stage") == "verify" and result["at"] <= i.get("created_at", "") and (not later or i.get("created_at", "") < later[0])]
        rounds.append({
            "verified_at": r["at"], "order_id": r.get("order_id"), "attempt": r.get("attempt"), "outcome": r.get("outcome"),
            "result_at": result["at"], "result": result.get("outcome"), "summary": result.get("summary"),
            "rules_judged": (len(re.findall(r"R\d+", result.get("summary", ""))) if result.get("outcome") == "pass" else None),
            "issues_opened": [{"id": i.get("id"), "title": i.get("title"), "rules": re.findall(r"\*\*(R\d+)\*\*", open(os.path.join(home, "products", pid, "issues", i["file"]), encoding="utf-8").read().split("## What the verification found")[0].split("## Rules behind it")[-1])} for i in opened],
        })

    commits = []
    git_dir = os.path.join(git_copy, run["git"], ".git") if git_copy else os.path.join(home, "products", pid, ".git")
    try:
        commits = product_commits(git_dir)
        put_jsonl(os.path.join(out, "product_commits.jsonl"), commits)
    except (OSError, subprocess.CalledProcessError) as error:
        print(f"! product commits for {label}: {error.__class__.__name__} (not written)", file=sys.stderr)

    run_json = {
        "sim_hours_run_id": rid, "scenario": run["scenario"], "product_id": pid, "record_home": run["home"],
        "sim_hours_composite_score": run["score"], "score_source": "Sim Hours assignment page (graded run list)" if rid else "not graded: local replay",
        "order_received_at": order_at, "token_expires_at": token_expires, "window_utc": list(run["window"]),
        "harness": "claude-agent-sdk", "model": "deepseek-flash",
        "records": {name: len(sel[name]) for name in FILES},
        "sim_hours_contract_check_items_in_window": check_items,
        "llm_calls": {"count": len(sel["llm_calls"]), "cost_usd": round(sum(r.get("costUsd") or 0 for r in sel["llm_calls"]), 4),
                      "prompt_tokens": sum(prompt_tokens(r) for r in sel["llm_calls"]), "output_tokens": sum(usage(r).get("output") or 0 for r in sel["llm_calls"])},
        "segments_model_calls": sum(s["model_calls"] for s in segments), "segments_cost_usd": round(sum(s["cost_usd"] for s in segments), 4),
        "deliveries": {"count": len(sel["deliveries"]), "by_status": dict(collections.Counter(r.get("status") for r in sel["deliveries"])), "by_version": dict(collections.Counter(str(r.get("served_by_version")) for r in sel["deliveries"]))},
        "world_calls": {"count": len(sel["world_calls"]), "errors": sum(1 for r in sel["world_calls"] if not r.get("ok")),
                        "error_codes": dict(collections.Counter(str((r.get("error") or {}).get("code") if isinstance(r.get("error"), dict) else r.get("error")) for r in sel["world_calls"] if not r.get("ok")))},
        "issues": len(issues), "issues_closed": sum(1 for i in issues if i.get("status") == "closed"),
        "product_commits": len(commits),
        "product_commit_identities": sorted({c["author"] for c in commits}),
        "note": "Files with the harness's own names are row-filtered copies of the run's ledger. run.json, orders_received.jsonl, stage_summary.json and verify_rounds.json are derived here. llm_messages.jsonl (raw prompts) is not copied.",
    }
    put_json(os.path.join(out, "run.json"), run_json)
    put_json(os.path.join(out, "stage_summary.json"), {"method": "Time is cut at every point where a stage ended (stages.jsonl, releases.jsonl, and the change order's arrival). Model calls and costs are the llm_calls.jsonl rows inside each interval. The intervals are consecutive, so their sums equal the run totals in run.json.", "segments": segments})
    put_json(os.path.join(out, "verify_rounds.json"), {"method": "One entry per verifier run: its result line in stages.jsonl and the issues it opened (stage: verify in the issue front matter). The harness rejects a verdict set that does not give every requested rule exactly one verdict (src/stages/verify.ts).", "rounds": rounds})
    if run.get("worker_log"):
        src = os.path.join(runs_dir, run["worker_log"])
        if os.path.exists(src):
            text = open(src, encoding="utf-8", errors="replace").read().replace(os.path.join(runs_dir, run["home"]), "<home>").replace(run["home"], "<home>")
            put(os.path.join(out, "worker.log"), text)

    # conversations, deliveries, molds
    conv = os.path.join(REPO, "conversations", pid, label)
    for path in glob.glob(os.path.join(home, "conversations", "*.jsonl")):
        rows = [r for r in jsonl(path) if in_window(r.get("at"), lo, hi)]
        if rows:
            put_jsonl(os.path.join(conv, os.path.basename(path)), rows)
    relay_in, relay_out = {}, {}
    for i in items:
        it = i.get("item") or {}
        if it.get("tool") == "deliver" and i.get("direction") == "in":
            relay_in[it.get("message_id")] = (i["at"], (it.get("args") or {}).get("request_id"))
        elif i.get("direction") == "out" and (i.get("reply") or {}).get("message_id"):
            relay_out[i["reply"]["message_id"]] = i["at"]
    relay_by_request = {rid_: (at, relay_out.get(mid)) for mid, (at, rid_) in relay_in.items() if mid in relay_out}
    deliv = []
    for r in sel["deliveries"]:
        row = {k: r.get(k) for k in ("request_id", "product_id", "kind", "virtual_now", "received_at", "status", "served_by_version", "summary")}
        row["received_at"] = row.pop("received_at") or r.get("received_at")
        row["answered_at"] = r.get("at")
        got, sent = relay_by_request.get(r.get("request_id"), (None, None))
        row["relay_received_at"], row["relay_answered_at"] = got, sent
        row["latency_ms"] = int(round((datetime.fromisoformat(sent.replace("Z", "+00:00")) - datetime.fromisoformat(got.replace("Z", "+00:00"))).total_seconds() * 1000)) if got and sent else None
        deliv.append(row)
    put_jsonl(os.path.join(REPO, "deliveries", label + ".jsonl"), deliv)
    prod = os.path.join(home, "products", pid)
    mold_out = os.path.join(REPO, "molds", pid, label)
    if os.path.isdir(os.path.join(prod, "mold")):
        copy_tree(os.path.join(prod, "mold"), os.path.join(mold_out, "mold"))
    for name in ("issues", "docs"):
        if os.path.isdir(os.path.join(prod, name)):
            copy_tree(os.path.join(prod, name), os.path.join(mold_out, name))
    for name in ("AGENTS.md", "WORLD.md", "REPO_MAP.md"):
        if os.path.exists(os.path.join(prod, name)):
            put(os.path.join(mold_out, name), open(os.path.join(prod, name), encoding="utf-8").read())
    return run_json, segments, rounds, deliv, issues


def export_failed(run, runs_dir):
    led = os.path.join(runs_dir, run["home"], "ledger")
    lo, hi = run["window"]
    orders = [r for r in jsonl(os.path.join(led, "orders.jsonl")) if in_window(r.get("at"), lo, hi)]
    items = [i for i in jsonl(os.path.join(led, "simhours_items.jsonl")) if in_window(i.get("at"), lo, hi) and (i.get("item") or {}).get("tool") == "submit_order"]
    out = os.path.join(REPO, "ledger", run["product"], run["label"])
    put_jsonl(os.path.join(out, "orders.jsonl"), orders)
    put_jsonl(os.path.join(out, "orders_received.jsonl"), [{"at": i["at"], "kind": i["item"]["args"].get("kind"), "order_id": i["item"]["args"].get("order_id"), "run_id": i["item"]["args"].get("run_id")} for i in items])
    put_json(os.path.join(out, "run.json"), {"sim_hours_run_id": run["run_id"], "product_id": run["product"], "sim_hours_composite_score": run["score"], "releases": [], "deliveries_served": 0, "note": run["note"]})


def pct(values, q):
    if not values:
        return None
    values = sorted(values)
    return values[min(len(values) - 1, int(q * len(values)))]


def summary(all_runs):
    def name(run):
        return run["run_id"][:8] if run["run_id"] else "halden-replay"

    def find(segs, prefix):
        return next((k for k, s in enumerate(segs) if s["ends_at"].startswith(prefix)), None)

    lines = ["| Run | Score | 1.0.0 live after | Change live after | Deliveries | Model calls | Cost |", "|---|---|---|---|---|---|---|"]
    notes = []
    for rj, segs, rounds, deliv, issues, run in all_runs:
        first, change = find(segs, "release 1.0.0"), find(segs, "release 1.1.0")
        t0 = sum(s["seconds"] for s in segs[: first + 1]) if first is not None else None
        t1, star = None, ""
        if change is not None:
            k = find(segs, "change order received")
            if k is None:
                k, star = first, "*"
            t1 = sum(s["seconds"] for s in segs[k + 1: change + 1])
        score = run["score"] if run["score"] is not None else "not graded"
        lines.append(f"| {name(run)} | {score} | {mmss(t0) if t0 is not None else 'no release'} | {(mmss(t1) + star) if t1 is not None else 'no release'} | {len(deliv)} | {rj['llm_calls']['count']} | ${rj['llm_calls']['cost_usd']:.4f} |")
    lines.append("")
    lines.append("Times are wall-clock from the order's arrival, including failed attempts and waits; `*` is counted from 1.0.0 going live because the replay has no record of when the change order arrived.")
    for rj, segs, rounds, deliv, issues, run in all_runs:
        lines += ["", f"### {name(run)} ({run['scenario']}, score {run['score']})", "",
                  "| Interval ends at | From (UTC) | Time | Model calls | Cost | Deliveries answered |", "|---|---|---|---|---|---|"]
        for s in segs:
            by = ", ".join(f"{k}: {v}" for k, v in sorted(s["deliveries_by_status"].items()) if k) or "—"
            lines.append(f"| {s['ends_at']} | {s['from'][11:19]} | {mmss(s['seconds'])} | {s['model_calls']} | ${s['cost_usd']:.4f} | {by} |")
        lines.append("")
        lines.append(f"- Model calls: {rj['llm_calls']['count']} in `llm_calls.jsonl`, {rj['segments_model_calls']} in the intervals; cost ${rj['llm_calls']['cost_usd']:.4f} vs ${rj['segments_cost_usd']:.4f} (the difference is rounding to four decimals per interval).")
        if deliv:
            lines.append(f"- Cost per delivery, whole run: ${rj['llm_calls']['cost_usd'] / len(deliv):.6f}.")
            lat = [d["latency_ms"] for d in deliv if d.get("latency_ms") is not None]
            if lat:
                lines.append(f"- Delivery answer time (relay reply sent − relay item received): median {pct(lat, 0.5) / 1000:.2f} s, 95th percentile {pct(lat, 0.95) / 1000:.2f} s, longest {max(lat) / 1000:.2f} s ({len(lat)} of {len(deliv)} deliveries have a relay record).")
            else:
                lines.append("- Delivery answer time: not recorded by the local replay.")
            unavail = sum(1 for d in deliv if "unavailable" in (d.get("summary") or ""))
            lines.append(f"- Deliveries answered that the systems were unavailable: {unavail}.")
            lines.append("- Deliveries by status: " + ", ".join(f"{k}: {v}" for k, v in sorted(rj["deliveries"]["by_status"].items())) + "; by version: " + ", ".join(f"{k}: {v}" for k, v in sorted(rj["deliveries"]["by_version"].items())) + ".")
        lines.append(f"- World calls: {rj['world_calls']['count']}, errors {rj['world_calls']['errors']} {rj['world_calls']['error_codes']}.")
        lines.append(f"- Issues: {rj['issues']}, closed {rj['issues_closed']}; product commits {rj['product_commits']} by {', '.join(rj['product_commit_identities'])}.")
    lines += ["", "## Verification rounds", "", "Every round gives each requested rule exactly one verdict; the harness rejects the answer otherwise. Rounds end at three per order, then the product is released with what is still unmet disclosed here.", "",
              "| Run | Order | Round | Result | Issues opened by the round |", "|---|---|---|---|---|"]
    for rj, segs, rounds, deliv, issues, run in all_runs:
        for n, r in enumerate(rounds, 1):
            lines.append(f"| {name(run)} | {r.get('order_id')} | {n} | {r['summary']} | {', '.join('#' + str(i['id']) for i in r['issues_opened']) or 'none'} |")
    lines += ["", "## Releases", "", "| Product | Version | Commit | Built (UTC) | Live (UTC) | Switch (ms) | Sim Hours run |", "|---|---|---|---|---|---|---|"]
    for rj, segs, rounds, deliv, issues, run in all_runs:
        rel = jsonl(os.path.join(REPO, "ledger", run["product"], run["label"], "releases.jsonl"))
        live = {r["version"]: r for r in rel if r.get("event") in ("build_complete", "change_live")}
        for r in rel:
            if r.get("event") == "built":
                l = live.get(r["version"], {})
                lines.append(f"| {run['product']} | {r['version']} | `{r['commit'][:12]}` | {r['at'][:19]}Z | {l.get('at', '')[:19]}Z | {l.get('switch_ms', '—')} | {run['run_id'] or 'local replay (not graded)'} |")
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", default=REPO, help="folder the run homes are relative to")
    ap.add_argument("--git-copy")
    ap.add_argument("--summary", action="store_true")
    args = ap.parse_args()
    all_runs = []
    for run in RUNS:
        all_runs.append((*export(run, args.runs, args.git_copy), run))
        print("exported", run["label"], file=sys.stderr)
    for run in FAILED:
        export_failed(run, args.runs)
        print("exported (order only)", run["label"], file=sys.stderr)
    if args.summary:
        print(summary(all_runs))


if __name__ == "__main__":
    main()
