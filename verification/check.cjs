"use strict";

const assert = require("node:assert/strict");
const S = require("../demo/engine.js");
const methods = ["edd", "fuzzy", "ga", "hybrid"];

function verify(result, jobs, locked, now) {
  const { operations, metrics, history } = result;
  assert.deepEqual(operations.map((op) => op.job.id).sort(), jobs.map((j) => j.id).sort());
  for (const op of locked) assert(operations.includes(op));
  for (const op of operations) {
    assert.equal(op.end - op.start, op.job.duration);
    assert(op.setupStart >= op.job.release);
    if (!locked.includes(op)) assert(op.setupStart >= now);
  }
  for (let m = 0; m < 3; m += 1) {
    const lane = operations.filter((op) => op.machine === m).sort((a, b) => a.start - b.start);
    for (let i = 0; i < lane.length; i += 1) {
      const op = lane[i];
      const prior = lane[i - 1];
      const change = prior ? S.setup[S.products.indexOf(prior.job.product)][S.products.indexOf(op.job.product)] : 0;
      assert.equal(op.start - op.setupStart, change);
      if (prior) assert(prior.end <= op.setupStart);
    }
  }
  assert.equal(metrics.tardiness, operations.reduce((s, op) => s + Math.max(0, op.end - op.job.due), 0));
  for (let i = 1; i < history.length; i += 1) assert(history[i] <= history[i - 1]);
}

for (const kind of [0, 1, 2]) {
  for (const seed of [8, 12, 25]) {
    const jobs = S.scenario(kind, seed);
    const baseline = S.optimize(jobs);
    const locked = S.lockAt(baseline.operations, 70);
    const urgent = { id: "U01", product: "C", priority: 3, release: 70, due: 125, duration: 23 };
    for (const method of methods) {
      verify(S.optimize(jobs, { method }), jobs, [], 0);
      verify(S.optimize([...jobs, urgent], { method, now: 70, locked }), [...jobs, urgent], locked, 70);
    }
  }
}
const demo = S.scenario(1);
assert.deepEqual(S.optimize(demo), S.optimize(demo));
assert.throws(() => S.optimize([demo[0], demo[0]]));
const single = S.optimize([demo[0]]);
assert.equal(S.lockAt(single.operations, single.operations[0].setupStart).length, 0);
const tight = { ...demo[0], due: demo[0].release + demo[0].duration };
assert.equal(S.fuzzy({ ...tight, priority: 3 }, 0).score, 100);
assert(S.fuzzy({ ...tight, priority: 3 }, 0).score > S.fuzzy({ ...tight, priority: 1 }, 0).score);
console.log("72 schedules checked: completeness, locking, release, duration, changeovers, no overlap, objective history.");
