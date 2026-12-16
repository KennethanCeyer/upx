#!/usr/bin/env python3
"""Reproducible VM, JIT, and interpreter performance regression suite for `upx`.

Usage:
  python3 benchmarks/perf_regression.py --upx /path/to/upx --out results.json
  python3 benchmarks/perf_regression.py --compare base.json head.json --threshold 15
"""

import argparse
import json
import os
import resource
import statistics
import subprocess
import sys
import tempfile
import time

LOOP_BENCH = r'''
func work(n: int) -> int {
    s = 0
    for i in range(n) {
        s = (s + i * 7) % 1000000007
    }
    return s
}
func main() {
    print(work(200000))
}
'''

INTERP_BENCH = r'''
let s = 0
let i = 0
while i < 10000 {
    s = s + (i * 3)
    i += 1
}
print(s)
'''


def run_timed(cmd, cwd=None, runs=5, warmup=1):
    for _ in range(warmup):
        subprocess.run(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
    times_ms = []
    peak_rss_kb = 0
    for _ in range(runs):
        t0 = time.perf_counter()
        subprocess.run(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
        dt = (time.perf_counter() - t0) * 1000.0
        times_ms.append(dt)
        ru = resource.getrusage(resource.RUSAGE_CHILDREN)
        if ru.ru_maxrss > peak_rss_kb:
            peak_rss_kb = ru.ru_maxrss
    return {
        "median_ms": round(statistics.median(times_ms), 2),
        "min_ms": round(min(times_ms), 2),
        "max_ms": round(max(times_ms), 2),
        "peak_rss_kb": peak_rss_kb,
    }


def measure_suite(upx_bin, repo_dir, runs):
    results = {}
    with tempfile.TemporaryDirectory() as td:
        loop_p = os.path.join(td, "loop.up")
        interp_p = os.path.join(td, "interp.us")
        with open(loop_p, "w") as f:
            f.write(LOOP_BENCH)
        with open(interp_p, "w") as f:
            f.write(INTERP_BENCH)

        dp = os.path.join(repo_dir, "benchmarks/data_pipeline/main.up")
        fib = os.path.join(repo_dir, "benchmarks/fib_loop/main.up")

        results["upx_check_pipeline"] = run_timed([upx_bin, "check", dp], runs=runs, warmup=1)
        results["upx_jit_loop"] = run_timed([upx_bin, "run", loop_p], runs=runs, warmup=1)
        results["upx_vm_loop"] = run_timed([upx_bin, "run", "--no-jit", loop_p], runs=runs, warmup=1)
        results["upx_jit_data_pipeline"] = run_timed([upx_bin, "run", dp], runs=runs, warmup=1)
        results["upx_vm_data_pipeline"] = run_timed([upx_bin, "run", "--no-jit", dp], runs=runs, warmup=1)
        if os.path.exists(fib):
            results["upx_jit_fib_loop"] = run_timed([upx_bin, "run", fib], runs=runs, warmup=1)
        results["upx_interp_loop"] = run_timed([upx_bin, "run", "--no-jit", interp_p], runs=runs, warmup=1)
    return results


def compare_results(base_path, head_path, threshold_pct):
    with open(base_path) as f:
        base = json.load(f)["metrics"]
    with open(head_path) as f:
        head = json.load(f)["metrics"]

    print(f"{'Metric':<26} {'Base (ms)':>10} {'Head (ms)':>10} {'Delta':>9} {'Status':>8}")
    print("-" * 68)
    regressions = []
    for k in sorted(set(base.keys()) & set(head.keys())):
        b = base[k]["median_ms"]
        h = head[k]["median_ms"]
        delta = ((h - b) / b * 100.0) if b > 0 else 0.0
        is_reg = delta > threshold_pct and (h - b) > 2.0
        status = "REGRESS" if is_reg else "OK"
        if is_reg:
            regressions.append((k, b, h, delta))
        print(f"{k:<26} {b:10.2f} {h:10.2f} {delta:+8.1f}% {status:>8}")
    if regressions:
        print(f"\nFAIL: {len(regressions)} performance regression(s) > {threshold_pct}% detected.")
        return 1
    print(f"\nPASS: no regressions > {threshold_pct}%.")
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--upx", default="upx")
    ap.add_argument("--repo", default=".")
    ap.add_argument("--runs", type=int, default=5)
    ap.add_argument("--out", default="")
    ap.add_argument("--compare", nargs=2, metavar=("BASE", "HEAD"))
    ap.add_argument("--threshold", type=float, default=15.0)
    args = ap.parse_args()

    if args.compare:
        sys.exit(compare_results(args.compare[0], args.compare[1], args.threshold))

    metrics = measure_suite(args.upx, args.repo, args.runs)
    payload = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "metrics": metrics,
    }
    if args.out:
        with open(args.out, "w") as f:
            json.dump(payload, f, indent=2)
    print(json.dumps(payload, indent=2))


if __name__ == "__main__":
    main()
