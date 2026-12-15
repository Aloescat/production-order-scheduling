"""Production scheduling engine shared by the Python web app and experiments."""

MACHINES = ("M1", "M2", "M3")
PRODUCTS = ("A", "B", "C", "D")
SETUP = ((0, 14, 8, 12), (9, 0, 16, 7), (13, 10, 0, 15), (8, 12, 11, 0))
WEIGHTS = (1, 2, 4)
METHODS = ("edd", "fuzzy", "ga", "hybrid")


class RandomSequence:
    """Match the published demo's 32-bit sequence for reproducible comparisons."""

    def __init__(self, seed):
        self.state = seed & 0xFFFFFFFF

    def next(self):
        self.state = (1664525 * self.state + 1013904223) & 0xFFFFFFFF
        return self.state / 4294967296

    def integer(self, size):
        return int(self.next() * size)


def fuzzy(job, now):
    slack = job["due"] - max(now, job["release"]) - job["duration"]
    membership = (
        max(0, min(1, (75 - slack) / 75)),
        max(0, 1 - abs(slack - 75) / 75),
        max(0, min(1, (slack - 75) / 75)),
    )
    rules = ((72, 86, 100), (38, 57, 78), (12, 28, 53))
    score = sum(degree * row[job["priority"] - 1]
                for degree, row in zip(membership, rules)) / sum(membership)
    return {"score": score, "membership": membership, "slack": slack}


def tardiness(operation):
    return max(0, operation["end"] - operation["job"]["due"])


def metrics(operations, now=0):
    return {
        "tardiness": sum(map(tardiness, operations)),
        "weightedTardiness": sum(tardiness(op) * WEIGHTS[op["job"]["priority"] - 1]
                                 for op in operations),
        "lateCount": sum(tardiness(op) > 0 for op in operations),
        "setupTime": sum(op["start"] - op["setupStart"] for op in operations),
        "makespan": max([now, *(op["end"] for op in operations)]),
        "remaining": sum(op["setupStart"] >= now for op in operations),
    }


def decode(jobs, order, assigned, now, locked):
    last = [None] * len(MACHINES)
    for op in locked:
        machine = op["machine"]
        if last[machine] is None or op["end"] > last[machine]["end"]:
            last[machine] = op
    operations = list(locked)
    for index in order:
        job = jobs[index]
        machine = assigned[index]
        previous = last[machine]
        change = end = 0
        if previous is not None:
            change = SETUP[PRODUCTS.index(previous["job"]["product"])][PRODUCTS.index(job["product"])]
            end = previous["end"]
        setup_start = max(now, job["release"], end)
        start = setup_start + change
        operation = {"job": job, "machine": machine, "setupStart": setup_start,
                     "start": start, "end": start + job["duration"]}
        operations.append(operation)
        last[machine] = operation
    return operations


def greedy(jobs, now, locked, method):
    def priority(index):
        job = jobs[index]
        return (job["due"], job["id"]) if method == "edd" else (
            -fuzzy(job, now)["score"], job["due"], job["id"])

    order = sorted(range(len(jobs)), key=priority)
    assigned = [0] * len(jobs)
    for i, index in enumerate(order):
        best_end = float("inf")
        selected = 0
        for machine in range(len(MACHINES)):
            assigned[index] = machine
            candidate = decode(jobs, order[:i+1], assigned, now, locked)[-1]["end"]
            if candidate < best_end:
                best_end, selected = candidate, machine
        assigned[index] = selected
    return order, assigned


def validate(jobs):
    if not 1 <= len(jobs) <= 50:
        raise ValueError("Допустимо от 1 до 50 заказов")
    ids = set()
    for job in jobs:
        if (not job["id"] or job["id"] in ids or job["product"] not in PRODUCTS
                or any(type(job[field]) is not int for field in ("release", "due", "duration", "priority"))
                or not 0 <= job["release"] <= job["due"] <= 1440
                or not 1 <= job["duration"] <= 360 or not 1 <= job["priority"] <= 3):
            raise ValueError("Некорректные или повторяющиеся данные заказа")
        ids.add(job["id"])


def optimize(jobs, method="hybrid", now=0, locked=(), seed=2026):
    validate(jobs)
    if method not in METHODS:
        raise ValueError("Неизвестный метод")
    locked_ids = {op["job"]["id"] for op in locked}
    pending = [job for job in jobs if job["id"] not in locked_ids]
    if not pending:
        return {"operations": list(locked), "metrics": metrics(locked, now), "history": []}
    edd = greedy(pending, now, locked, "edd")
    fuzzy_seed = greedy(pending, now, locked, "fuzzy") if method in ("fuzzy", "hybrid") else None

    def unpack(genome):
        return decode(pending, *genome, now, locked)

    if method in ("edd", "fuzzy"):
        operations = unpack(fuzzy_seed or edd)
        return {"operations": operations, "metrics": metrics(operations, now), "history": []}

    urgencies = {job["id"]: fuzzy(job, now)["score"] / 100 for job in pending}

    def objective(operations):
        quality = metrics(operations, now)
        waiting = 0
        if method == "hybrid":
            for op in operations[len(locked):]:
                job = op["job"]
                waiting += urgencies[job["id"]] * (op["setupStart"] - max(now, job["release"]))
        return 8 * quality["weightedTardiness"] + quality["setupTime"] + 0.10 * quality["makespan"] + 0.035 * waiting

    random = RandomSequence(seed)
    population = [edd]
    if fuzzy_seed:
        population.append(fuzzy_seed)
    while len(population) < 28:
        order = edd[0].copy()
        for i in range(len(order) - 1, 0, -1):
            j = random.integer(i + 1)
            order[i], order[j] = order[j], order[i]
        population.append((order, [random.integer(len(MACHINES)) for _ in pending]))
    history = []
    for generation in range(36):
        ranked = []
        for genome in population:
            plan = unpack(genome)
            ranked.append((objective(plan), genome, plan))
        ranked.sort(key=lambda item: item[0])
        history.append(ranked[0][0])
        if generation == 35:
            operations = ranked[0][2]
            return {"operations": operations, "metrics": metrics(operations, now), "history": history}

        def tournament():
            return ranked[min(random.integer(len(ranked)) for _ in range(3))][1]

        population = [item[1] for item in ranked[:2]]
        while len(population) < 28:
            a_order, a_assigned = tournament()
            b_order, b_assigned = tournament()
            split = random.integer(len(pending) + 1)
            prefix = a_order[:split]
            chosen = set(prefix)
            order = prefix + [index for index in b_order if index not in chosen]
            assigned = [a if random.next() < 0.5 else b for a, b in zip(a_assigned, b_assigned)]
            if random.next() < 0.30:
                i, j = random.integer(len(order)), random.integer(len(order))
                order[i], order[j] = order[j], order[i]
            if random.next() < 0.25:
                # JavaScript evaluates the subscript before the new machine value.
                index = random.integer(len(assigned))
                assigned[index] = random.integer(len(MACHINES))
            population.append((order, assigned))


def scenario(kind=0, seed=12):
    random = RandomSequence(seed)
    jobs = []
    for i in range((12, 17, 22)[kind]):
        release = 0 if i < 5 else random.integer(65 if kind == 0 else 85)
        duration = 13 + random.integer(27)
        product = PRODUCTS[random.integer(len(PRODUCTS))]
        priority = random.integer(3) + 1
        buffer = (95, 67, 50)[kind] + random.integer(54) - 6 * priority
        jobs.append({"id": f"J{i+1:02}", "product": product, "priority": priority, "duration": duration,
                     "release": release, "due": release + duration + buffer})
    return jobs


def lock_at(operations, minute):
    return [op for op in operations if op["setupStart"] < minute]


def calculate(kind, initial_method, urgent=None):
    if type(kind) is not int or kind not in range(3):
        raise ValueError("Неверный уровень загрузки")
    jobs = scenario(kind)
    initial = optimize(jobs, initial_method)
    now = 0
    locked = []
    if urgent is not None:
        job = {key: urgent.get(key) for key in ("release", "due", "product", "duration")}
        job.update(id="U01", priority=3)
        validate([job])
        now = job["release"]
        locked = lock_at(initial["operations"], now)
        jobs.append(job)
    comparison = {method: optimize(jobs, method, now, locked) for method in METHODS}
    return {"initial": initial, "now": now, "locked": locked, "comparison": comparison,
            "jobs": jobs, "urgencies": {job["id"]: fuzzy(job, now) for job in jobs}}
