import unittest

from scheduler import MACHINES, METHODS, PRODUCTS, SETUP, calculate, fuzzy, lock_at, optimize, scenario


class SchedulingTests(unittest.TestCase):
    def verify_schedule(self, result, jobs, locked, now):
        operations = result["operations"]
        self.assertCountEqual([op["job"]["id"] for op in operations], [job["id"] for job in jobs])
        for op in operations:
            self.assertEqual(op["end"] - op["start"], op["job"]["duration"])
            self.assertGreaterEqual(op["setupStart"], op["job"]["release"])
            if op not in locked:
                self.assertGreaterEqual(op["setupStart"], now)
        for op in locked:
            self.assertIn(op, operations)
        for machine in range(len(MACHINES)):
            lane = sorted([op for op in operations if op["machine"] == machine], key=lambda op: op["start"])
            prior = None
            for op in lane:
                setup = 0
                if prior:
                    self.assertLessEqual(prior["end"], op["setupStart"])
                    setup = SETUP[PRODUCTS.index(prior["job"]["product"])][PRODUCTS.index(op["job"]["product"])]
                self.assertEqual(op["start"] - op["setupStart"], setup)
                prior = op
        self.assertEqual(result["metrics"]["tardiness"],
                         sum(max(0, op["end"] - op["job"]["due"]) for op in operations))
        history = result["history"]
        self.assertTrue(all(after <= before for before, after in zip(history, history[1:])))

    def test_72_schedules(self):
        urgent = {"id": "U01", "product": "C", "priority": 3, "release": 70, "due": 125, "duration": 23}
        for kind in range(3):
            for seed in (8, 12, 25):
                jobs = scenario(kind, seed)
                locked = lock_at(optimize(jobs)["operations"], 70)
                for method in METHODS:
                    with self.subTest(kind=kind, seed=seed, method=method):
                        self.verify_schedule(optimize(jobs, method), jobs, [], 0)
                        after = [*jobs, urgent]
                        self.verify_schedule(optimize(after, method, 70, locked), after, locked, 70)

    def test_edges_and_reproducibility(self):
        jobs = scenario(1)
        self.assertEqual(optimize(jobs), optimize(jobs))
        with self.assertRaises(ValueError):
            optimize([jobs[0], jobs[0]])
        single = optimize([jobs[0]])["operations"]
        self.assertEqual(lock_at(single, single[0]["setupStart"]), [])
        tight = {**jobs[0], "due": jobs[0]["release"] + jobs[0]["duration"]}
        self.assertEqual(fuzzy({**tight, "priority": 3}, 0)["score"], 100)
        self.assertLess(fuzzy({**tight, "priority": 1}, 0)["score"], 100)

    def test_demo_response(self):
        result = calculate(1, "hybrid", {"product": "C", "release": 70, "due": 125, "duration": 23})
        self.assertEqual(len(result["locked"]), 10)
        urgent = next(op for op in result["comparison"]["hybrid"]["operations"] if op["job"]["id"] == "U01")
        self.assertEqual((urgent["machine"], urgent["start"], urgent["end"]), (0, 97, 120))


if __name__ == "__main__":
    unittest.main()
