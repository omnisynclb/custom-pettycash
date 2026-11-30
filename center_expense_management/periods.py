from datetime import timedelta


def settlement_period(month):
    previous_month = month.replace(day=1) - timedelta(days=1)
    return previous_month.replace(day=21), month.replace(day=20)
