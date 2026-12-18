import unittest

from summary import compare_openings, waiting_times


class MainnetMeasurements(unittest.TestCase):
    def test_only_visible_pairs_count_and_exactly_one_day_is_excluded(self):
        opening = {"t": "2026-01-01T00:00:00Z"}
        payment = {"t": "2026-01-02T00:00:00Z"}
        sample = [
            {"opening": None, "first_payment": payment},
            {"opening": opening, "first_payment": None},
            {"opening": opening, "first_payment": payment},
            {"opening": opening, "first_payment": {"t": "2026-01-03T00:00:00Z"}},
        ]
        self.assertEqual(waiting_times(sample), (2, 1, 2))

    def test_counts_distinct_accounts_and_separates_treasury_only_matches(self):
        openings = [
            {"acc": address, "t": date + "T00:00:00Z"}
            for address, date in [
                ("early", "2025-11-30"), ("both", "2025-12-01"),
                ("treasury", "2026-03-01"), ("none", "2026-06-30"),
                ("late", "2026-07-01"),
            ]
        ]
        payments = [{"to": a} for a in ("both", "both", "early", "late")]
        treasury = [{"to": a} for a in ("both", "treasury")]
        self.assertEqual(compare_openings(openings, payments, treasury), (3, 1, 1, 1))
