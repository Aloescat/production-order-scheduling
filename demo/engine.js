"use strict";

const Scheduler = (() => {
  const machines = ["M1", "M2", "M3"];
  const products = ["A", "B", "C", "D"];
  const setup = [[0, 14, 8, 12], [9, 0, 16, 7], [13, 10, 0, 15], [8, 12, 11, 0]];
  const weights = [1, 2, 4];
  const sum = (items, f) => items.reduce((total, item) => total + f(item), 0);

  function rng(seed) {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  function fuzzy(job, now) {
    const slack = job.due - Math.max(now, job.release) - job.duration;
    const tight = Math.max(0, Math.min(1, (75 - slack) / 75));
    const medium = Math.max(0, 1 - Math.abs(slack - 75) / 75);
    const relaxed = Math.max(0, Math.min(1, (slack - 75) / 75));
    const membership = [tight, medium, relaxed];
    const rules = [[72, 86, 100], [38, 57, 78], [12, 28, 53]];
    const weightedScore = membership.reduce((value, degree, index) => value + degree * rules[index][job.priority - 1], 0);
    return { score: weightedScore / sum(membership, (x) => x), membership, slack };
  }

  function metrics(operations, now = 0) {
    const remaining = operations.filter((op) => op.setupStart >= now);
    const late = (op) => Math.max(0, op.end - op.job.due);
    const makespan = Math.max(now, ...operations.map((op) => op.end));
    return {
      tardiness: sum(operations, late),
      weightedTardiness: sum(operations, (op) => late(op) * weights[op.job.priority - 1]),
      lateCount: operations.filter((op) => late(op) > 0).length,
      setupTime: sum(operations, (op) => op.start - op.setupStart),
      makespan,
      remaining: remaining.length,
    };
  }

  function decode(jobs, order, assigned, now, locked) {
    const last = machines.map(() => null);
    for (const op of locked) {
      if (!last[op.machine] || op.end > last[op.machine].end) last[op.machine] = op;
    }
    const operations = [...locked];
    for (const index of order) {
      const job = jobs[index];
      const machine = assigned[index];
      const previous = last[machine];
      const change = previous ? setup[products.indexOf(previous.job.product)][products.indexOf(job.product)] : 0;
      const setupStart = Math.max(now, job.release, previous?.end ?? 0);
      const op = { job, machine, setupStart, start: setupStart + change, end: setupStart + change + job.duration };
      operations.push(op);
      last[machine] = op;
    }
    return operations;
  }

  function greedy(jobs, now, locked, method) {
    const order = jobs.map((_, index) => index);
    order.sort((a, b) => {
      const left = jobs[a];
      const right = jobs[b];
      const difference = method === "edd" ? left.due - right.due : fuzzy(right, now).score - fuzzy(left, now).score;
      return difference || left.due - right.due || left.id.localeCompare(right.id);
    });
    const assigned = new Array(jobs.length).fill(0);
    for (let i = 0; i < order.length; i += 1) {
      const prefix = order.slice(0, i + 1);
      const index = order[i];
      let best = Infinity;
      let selected = 0;
      for (let machine = 0; machine < machines.length; machine += 1) {
        assigned[index] = machine;
        const schedule = decode(jobs, prefix, assigned, now, locked);
        const candidate = schedule.at(-1).end;
        if (candidate < best) {
          best = candidate;
          selected = machine;
        }
      }
      assigned[index] = selected;
    }
    return { order, assigned };
  }

  function validate(jobs) {
    if (!Array.isArray(jobs) || !jobs.length || jobs.length > 50) throw Error("Допустимо от 1 до 50 заказов");
    const ids = new Set();
    for (const j of jobs) {
      if (!j.id || ids.has(j.id) || !products.includes(j.product)
        || ![j.release, j.due, j.duration, j.priority].every(Number.isInteger)
        || j.release < 0 || j.due < j.release || j.duration < 1 || j.duration > 360
        || j.priority < 1 || j.priority > 3 || j.due > 1440) {
        throw Error("Некорректные или повторяющиеся данные заказа");
      }
      ids.add(j.id);
    }
  }

  function optimize(jobs, { method = "hybrid", now = 0, locked = [], seed = 2026 } = {}) {
    validate(jobs);
    const pending = jobs.filter((job) => !locked.some((op) => op.job.id === job.id));
    if (!pending.length) return { operations: locked, metrics: metrics(locked, now), history: [] };
    const random = rng(seed);
    const integer = (n) => Math.floor(random() * n);
    const edd = greedy(pending, now, locked, "edd");
    const fuzzySeed = method === "fuzzy" || method === "hybrid"
      ? greedy(pending, now, locked, "fuzzy") : null;
    const unpack = ({ order, assigned }) => decode(pending, order, assigned, now, locked);
    if (method === "edd" || method === "fuzzy") {
      const operations = unpack(fuzzySeed || edd);
      return { operations, metrics: metrics(operations, now), history: [] };
    }
    const urgencies = new Map(pending.map((job) => [job.id, fuzzy(job, now).score / 100]));
    const objective = (operations) => {
      const quality = metrics(operations, now);
      const waiting = method === "hybrid" ? sum(operations.slice(locked.length), (op) =>
        urgencies.get(op.job.id) * (op.setupStart - Math.max(now, op.job.release))) : 0;
      return 8 * quality.weightedTardiness + quality.setupTime + 0.10 * quality.makespan + 0.035 * waiting;
    };
    const randomOrder = () => {
      const order = [...edd.order];
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = integer(i + 1);
        [order[i], order[j]] = [order[j], order[i]];
      }
      return order;
    };
    let population = [edd];
    if (fuzzySeed) population.push(fuzzySeed);
    while (population.length < 28) {
      population.push({ order: randomOrder(), assigned: pending.map(() => integer(machines.length)) });
    }
    const history = [];
    for (let generation = 0; generation < 36; generation += 1) {
      const ranked = population.map((genome) => {
        const operations = unpack(genome);
        return { genome, operations, score: objective(operations) };
      }).sort((left, right) => left.score - right.score);
      history.push(ranked[0].score);
      if (generation === 35) {
        const operations = ranked[0].operations;
        return { operations, metrics: metrics(operations, now), history };
      }
      const tournament = () => {
        const rank = Math.min(integer(ranked.length), integer(ranked.length), integer(ranked.length));
        return ranked[rank].genome;
      };
      population = ranked.slice(0, 2).map((item) => item.genome);
      while (population.length < 28) {
        const a = tournament();
        const b = tournament();
        const split = integer(pending.length + 1);
        const prefix = a.order.slice(0, split);
        const chosen = new Set(prefix);
        const order = [...prefix, ...b.order.filter((index) => !chosen.has(index))];
        const assigned = a.assigned.map((x, index) => random() < 0.5 ? x : b.assigned[index]);
        if (random() < 0.30) {
          const i = integer(order.length);
          const j = integer(order.length);
          [order[i], order[j]] = [order[j], order[i]];
        }
        if (random() < 0.25) assigned[integer(assigned.length)] = integer(machines.length);
        population.push({ order, assigned });
      }
    }
  }

  function scenario(kind = 0, seed = 12) {
    const random = rng(seed);
    const count = [12, 17, 22][kind];
    return Array.from({ length: count }, (_, index) => {
      const release = index < 5 ? 0 : Math.floor(random() * (kind === 0 ? 65 : 85));
      const duration = 13 + Math.floor(random() * 27);
      const product = products[Math.floor(random() * products.length)];
      const priority = Math.floor(random() * 3) + 1;
      const buffer = [95, 67, 50][kind] + Math.floor(random() * 54) - 6 * priority;
      return { id: `J${String(index + 1).padStart(2, "0")}`, product, priority, duration, release, due: release + duration + buffer };
    });
  }

  function lockAt(operations, minute) {
    return operations.filter((op) => op.setupStart < minute);
  }

  return { machines, products, setup, fuzzy, optimize, scenario, lockAt, validate };
})();

if (typeof module !== "undefined") module.exports = Scheduler;
