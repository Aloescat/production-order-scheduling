"use strict";

const fs = require("node:fs");
const path = require("node:path");
const S = require("../demo/engine.js");
const methods = ["edd", "fuzzy", "ga", "hybrid"];
const out = path.join(__dirname, "../results");
const modes = ["normal", "busy", "peak"];
const rows = [];
const sample = {};

for (let kind = 0; kind < modes.length; kind += 1) {
  for (let dataSeed = 12; dataSeed <= 21; dataSeed += 1) {
    const jobs = S.scenario(kind, dataSeed);
    const initial = S.optimize(jobs);
    const urgent = { id: "U01", product: "C", priority: 3, release: 70, duration: 23, due: 125 };
    const locked = S.lockAt(initial.operations, urgent.release);
    const after = [...jobs, urgent];
    for (const method of methods) {
      const base = S.optimize(jobs, { method });
      rows.push({ kind: modes[kind], dataSeed, phase: "initial", method,
        total: jobs.length, locked: 0, urgentEnd: "", ...base.metrics });
      const plan = S.optimize(after, { method, now: urgent.release, locked });
      const urgentEnd = plan.operations.find((op) => op.job.id === urgent.id).end;
      rows.push({ kind: modes[kind], dataSeed, phase: "urgent", method,
        total: after.length, locked: locked.length, urgentEnd, ...plan.metrics });
      if (kind === 1 && dataSeed === 12) sample[method] = { base, plan, urgentEnd };
    }
  }
}

const headers = Object.keys(rows[0]);
const csv = [headers.join(","), ...rows.map((r) => headers.map((key) => r[key]).join(","))];
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "benchmark.csv"), `${csv.join("\n")}\n`);
fs.writeFileSync(path.join(out, "example.json"), `${JSON.stringify(sample, null, 2)}\n`);
console.log(`${rows.length} schedules evaluated across 30 paired instances.`);
