"use strict";

const byId = (id) => document.getElementById(id);
const machines = ["M1", "M2", "M3"];
const methods = { edd: "По сроку (EDD)", fuzzy: "Нечёткий приоритет", ga: "ГА", hybrid: "Нечёткая логика + ГА" };
const display = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
let baseJobs;
let initial;
let result;
let trial;
let jobs;
let urgencies;
let initialMethod;
let requestId = 0;
const usePython = location.protocol !== "file:" && ["localhost", "127.0.0.1"].includes(location.hostname);

function element(tag, value, cls) {
  const item = document.createElement(tag);
  if (value !== undefined) item.textContent = value;
  if (cls) item.className = cls;
  return item;
}

function reset() {
  if (!usePython) baseJobs = Scheduler.scenario(Number(byId("scenario").value));
  trial = null;
  byId("status").textContent = "";
  refresh();
}

function row(values) {
  const tr = element("tr");
  for (const value of values) tr.append(element("td", value));
  return tr;
}

function showOrder(op, now) {
  const { job } = op;
  const { score, slack } = urgencies?.[job.id] ?? Scheduler.fuzzy(job, now);
  byId("details").textContent = `${job.id} · изделие ${job.product} · станок ${machines[op.machine]} · переналадка ${op.start - op.setupStart} мин · обработка ${op.start}–${op.end} мин · срок ${job.due} мин · запас ${slack} мин · нечёткий приоритет ${display.format(score)}/100`;
}

function gantt(target, operations, horizon, now) {
  target.replaceChildren();
  const pct = (minute) => `${100 * minute / horizon}%`;
  const scale = element("div", undefined, "scale");
  const axis = element("div", undefined, "axis");
  axis.append(element("span", "мин"), scale);
  target.append(axis);
  for (let tick = 0; tick <= 6; tick += 1) {
    const label = element("span", Math.round(horizon * tick / 6));
    label.style.left = `${100 * tick / 6}%`;
    scale.append(label);
  }
  for (const [machine, name] of machines.entries()) {
    const lane = element("div", undefined, "lane");
    const track = element("div", undefined, "track");
    lane.append(element("span", name), track);
    for (let tick = 1; tick < 6; tick += 1) {
      const line = element("span", undefined, "gridline");
      line.style.left = `${100 * tick / 6}%`;
      track.append(line);
    }
    const machineJobs = operations.filter((op) => op.machine === machine)
      .sort((a, b) => a.setupStart - b.setupStart);
    for (const op of machineJobs) {
      if (op.start > op.setupStart) {
        const prep = element("span", undefined, "setup-block");
        prep.style.left = pct(op.setupStart);
        prep.style.width = pct(op.start - op.setupStart);
        track.append(prep);
      }
      const slot = element("button", op.job.id, `op item-${op.job.product}`);
      slot.type = "button";
      if (now !== null && op.setupStart < now) slot.classList.add("lock");
      if (op.job.id === "U01") slot.classList.add("urgent");
      slot.style.left = pct(op.start);
      slot.style.width = pct(op.end - op.start);
      slot.title = `${op.job.id} · ${name} · ${op.start}–${op.end} мин`;
      slot.setAttribute("aria-label", slot.title);
      slot.addEventListener("click", () => showOrder(op, now ?? 0));
      track.append(slot);
    }
    if (now !== null) {
      const marker = element("span", undefined, "marker");
      marker.style.left = pct(now);
      track.append(marker);
    }
    target.append(lane);
  }
}

async function refresh() {
  const method = byId("method").value;
  if (!trial) initialMethod = method;
  if (usePython) {
    const current = ++requestId;
    byId("status").textContent = "Расчёт в Python…";
    try {
      const response = await fetch("/api/schedule", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({kind: Number(byId("scenario").value), initial_method: initialMethod,
          urgent: trial?.job ?? null}),
      });
      const plan = await response.json();
      if (current !== requestId) return;
      if (!response.ok) throw new Error(plan.error);
      initial = plan.initial;
      jobs = plan.jobs;
      urgencies = plan.urgencies;
      if (trial) trial.locked = plan.locked;
      byId("status").textContent = "";
      drawPlan(method, Object.entries(plan.comparison), trial ? {now: plan.now, locked: plan.locked} : {});
      return;
    } catch (error) {
      if (current === requestId) byId("status").textContent = `Ошибка расчёта: ${error.message}`;
      return;
    }
  }
  if (!trial) initial = Scheduler.optimize(baseJobs, { method });
  jobs = trial ? [...baseJobs, trial.job] : baseJobs;
  const options = trial ? { now: trial.job.release, locked: trial.locked } : {};
  const comparison = Object.keys(methods).map((id) => [
    id, Scheduler.optimize(jobs, { ...options, method: id }),
  ]);
  drawPlan(method, comparison, options);
}

function drawPlan(method, comparison, options) {
  result = comparison.find(([id]) => id === method)[1];
  const metrics = result.metrics;
  byId("schedule-meta").textContent = trial
    ? `${methods[method]} · вставка на ${options.now}-й минуте · зафиксировано ${options.locked.length}`
    : `${methods[method]} · ${jobs.length} заказов${usePython ? " · расчёт в Python" : ""}`;
  const kpis = [
    [`${metrics.lateCount} / ${jobs.length}`, "Просрочено"],
    [`${metrics.tardiness} мин`, "Сумма опозданий"],
    [`${metrics.setupTime} мин`, "Переналадка"],
    [`${metrics.makespan} мин`, "Конец работ"],
  ];
  byId("kpis").replaceChildren(...kpis.map(([value, label]) => {
    const card = element("div", undefined, "kpi");
    card.append(element("strong", value), element("span", label));
    return card;
  }));
  const longest = Math.max(result.metrics.makespan, trial ? initial.metrics.makespan : 0);
  const horizon = Math.max(60, Math.ceil(longest / 60) * 60);
  gantt(byId("gantt"), result.operations, horizon, trial ? options.now : null);
  byId("before").hidden = !trial;
  if (trial) gantt(byId("previous"), initial.operations, horizon, options.now);
  byId("comparison-meta").textContent = trial
    ? "У всех методов одинаковые зафиксированные операции и один и тот же новый заказ."
    : "Четыре метода рассчитываются на одной и той же исходной очереди.";
  byId("comparison").replaceChildren(...comparison.map(([id, item]) => {
    const k = item.metrics;
    const tr = row([methods[id], k.lateCount, k.tardiness, k.setupTime, k.makespan]);
    if (id === method) tr.classList.add("active");
    return tr;
  }));
  byId("orders").replaceChildren(...jobs.map((job) =>
    row([job.id, job.product, job.priority, job.release, job.duration, job.due])));
  if (trial) {
    const op = result.operations.find((item) => item.job.id === "U01");
    showOrder(op, options.now);
    byId("status").textContent = `U01 · ${machines[op.machine]} · завершение ${op.end} мин · срок ${op.job.due} мин`;
  } else {
    byId("details").textContent = "Выберите заказ на графике, чтобы посмотреть его срок и нечёткий приоритет.";
  }
}

byId("scenario").addEventListener("change", reset);
byId("method").addEventListener("change", refresh);
byId("reset").addEventListener("click", reset);
byId("urgent").addEventListener("submit", (event) => {
  event.preventDefault();
  const data = event.currentTarget.elements;
  const due = Number(data.due.value);
  const release = Number(data.time.value);
  data.due.setCustomValidity("");
  if (due < release) {
    data.due.setCustomValidity("Срок должен быть не раньше момента поступления.");
    data.due.reportValidity();
    return;
  }
  const job = { id: "U01", release, due, product: data.product.value,
    duration: Number(data.duration.value), priority: 3 };
  trial = { job, locked: usePython ? [] : Scheduler.lockAt(initial.operations, release) };
  refresh();
});
byId("urgent").addEventListener("input", () => byId("urgent").elements.due.setCustomValidity(""));

byId("download").addEventListener("click", () => {
  if (!result) return;
  const output = ["order,machine,product,release,setup_start,start,end,due,locked"];
  const sorted = [...result.operations].sort((a, b) => a.machine - b.machine || a.start - b.start);
  for (const op of sorted) {
    output.push([op.job.id, machines[op.machine], op.job.product, op.job.release,
      op.setupStart, op.start, op.end, op.job.due,
      trial && trial.locked.some((locked) => locked.job.id === op.job.id) ? 1 : 0].join(","));
  }
  const url = URL.createObjectURL(new Blob([output.join("\r\n") + "\r\n"], { type: "text/csv" }));
  const link = element("a");
  link.href = url;
  link.download = "production-schedule.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

reset();
