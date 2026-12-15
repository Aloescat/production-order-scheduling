"""Reproduce the 240 production scheduling runs using only Python."""
import argparse
import csv
import json
from pathlib import Path

from scheduler import METHODS, lock_at, optimize, scenario


def run(output):
    rows = []
    sample = {}
    for kind, name in enumerate(("normal", "busy", "peak")):
        for data_seed in range(12, 22):
            jobs = scenario(kind, data_seed)
            initial = optimize(jobs)
            urgent = {"id": "U01", "product": "C", "priority": 3,
                      "release": 70, "duration": 23, "due": 125}
            locked = lock_at(initial["operations"], urgent["release"])
            after = [*jobs, urgent]
            for method in METHODS:
                base = initial if method == "hybrid" else optimize(jobs, method)
                rows.append(dict(kind=name, dataSeed=data_seed, phase="initial", method=method,
                                 total=len(jobs), locked=0, urgentEnd="", **base["metrics"]))
                plan = optimize(after, method, urgent["release"], locked)
                urgent_end = next(op["end"] for op in plan["operations"] if op["job"]["id"] == "U01")
                rows.append(dict(kind=name, dataSeed=data_seed, phase="urgent", method=method,
                                 total=len(after), locked=len(locked), urgentEnd=urgent_end, **plan["metrics"]))
                if kind == 1 and data_seed == 12:
                    sample[method] = {"base": base, "plan": plan, "urgentEnd": urgent_end}
    output.mkdir(parents=True, exist_ok=True)
    with (output / "benchmark.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    (output / "example.json").write_text(json.dumps(sample, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(rows)} schedules evaluated across 30 paired instances with Python.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent / "results")
    run(parser.parse_args().output)
