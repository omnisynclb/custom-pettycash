from datetime import date
from unittest import TestCase

from center_expense_management.periods import settlement_period


class SettlementPeriodTests(TestCase):
    def test_period_start_is_the_21st_regardless_of_previous_month_length(self):
        for month, start in [
            (date(2026, 9, 1), date(2026, 8, 21)),
            (date(2026, 10, 1), date(2026, 9, 21)),
            (date(2026, 3, 1), date(2026, 2, 21)),
            (date(2024, 3, 1), date(2024, 2, 21)),
            (date(2027, 1, 1), date(2026, 12, 21)),
        ]:
            with self.subTest(month=month):
                self.assertEqual(settlement_period(month), (start, month.replace(day=20)))
