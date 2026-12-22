"""Keeps AI spending under a monthly cap."""

from decimal import Decimal

from django.conf import settings
from django.db import connection, transaction
from django.db.models import Sum
from django.utils import timezone

from ..models import AiCall

# US dollars per million tokens: input, output. Checked 2026-12-22 at
# https://platform.claude.com/docs/en/about-claude/pricing
PRICES = {
    "claude-opus-5-6": (Decimal(4), Decimal(20)),
    "claude-sonnet-5-6": (Decimal(2), Decimal(10)),
}
LOCK_ID = 7_301_966
MILLION = Decimal(1_000_000)


class BudgetReached(Exception):
    pass


def cost(model, input_tokens, output_tokens):
    input_price, output_price = PRICES[model]
    return (input_tokens * input_price + output_tokens * output_price) / MILLION


def spent_this_month():
    start = timezone.now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    total = AiCall.objects.filter(created_at__gte=start).aggregate(total=Sum("cost_usd"))["total"]
    return total or Decimal(0)


def reserve(kind, model, characters, max_output_tokens):
    """Record the highest cost this call could have, or refuse it.

    The lock makes simultaneous requests take turns, so together they can't pass the cap.
    """
    # English text averages more than 3 characters per token. 2 leaves a margin.
    highest = cost(model, characters // 2 + 1, max_output_tokens)
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s)", [LOCK_ID])
        if spent_this_month() + highest > settings.AI_MONTHLY_BUDGET_USD:
            raise BudgetReached
        return AiCall.objects.create(kind=kind, model=model, cost_usd=highest)


def settle(call, input_tokens, output_tokens):
    call.input_tokens = input_tokens
    call.output_tokens = output_tokens
    call.cost_usd = cost(call.model, input_tokens, output_tokens)
    call.save()
