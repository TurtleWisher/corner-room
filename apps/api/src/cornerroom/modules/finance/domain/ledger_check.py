"""Does the ledger agree with Income? (owner, 2026-12-06, D-LEDGER-MUSIC-01, stage 4.)

Pure rules, no database. Income works music out from orders; the ledger books it as it happens.
They should say the same, order by order. Where they differ, this says why when the reason is
known, and names the order when it isn't. Amounts are minor units of one currency.

Two comparisons:
- money: what fans paid after refunds, against music revenue and deferred revenue together;
- shares: what the acts' shares are on Income, against the share owed in the ledger.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

AGREES = "AGREES"  # the same, to the minor unit
EXPLAINED = "EXPLAINED"  # different, and every part of the difference has a known reason
DIFFERS = "DIFFERS"  # something to look at

# Known reasons. Each is an amount Income has that the ledger doesn't have yet.
NOT_RECORDED = "NOT_RECORDED"  # sold before the ledger booked music, not added yet
NOT_CLAIMED = "NOT_CLAIMED"  # paid by hand before launch, the buyer has no account yet
NOT_OUT = "NOT_OUT"  # a pre-order's act is owed once its music is out
ROUNDING = "ROUNDING"  # a refund shared between a gift's people, less than one minor unit each

# Reasons to look at an order.
DIFFERENT = "DIFFERENT"
LEDGER_ONLY = "LEDGER_ONLY"  # booked, but not a sale on Income (such as a cancelled order paid late)
SHOWN = 25


@dataclass(frozen=True, slots=True)
class IncomeLineFact:
    """One music line of the Income page. `order_id` is None for a payment nobody has claimed."""

    item_id: UUID
    order_id: UUID | None
    net_minor: int
    share_minor: int  # 0 when no rate covers the sale


@dataclass(frozen=True, slots=True)
class LedgerOrderFact:
    net_minor: int  # music revenue after refunds, plus what is still held
    held_minor: int


@dataclass(slots=True)
class Comparison:
    income_minor: int = 0
    ledger_minor: int = 0
    reasons: dict[str, int] = field(default_factory=dict)
    orders: list[dict[str, Any]] = field(default_factory=list)

    def explain(self, reason: str, amount: int) -> None:
        if amount:
            self.reasons[reason] = self.reasons.get(reason, 0) + amount

    def look_at(self, order_id: UUID, reason: str, income: int, ledger: int) -> None:
        self.orders.append(
            {"order_id": order_id, "reason": reason, "income_minor": income, "ledger_minor": ledger}
        )

    def out(self) -> dict[str, Any]:
        difference = self.income_minor - self.ledger_minor
        if self.orders:
            verdict = DIFFERS
        elif difference == 0 and not self.reasons:
            verdict = AGREES
        else:
            verdict = EXPLAINED
        ranked = sorted(self.orders, key=lambda o: -abs(o["income_minor"] - o["ledger_minor"]))
        return {
            "verdict": verdict,
            "income_minor": self.income_minor,
            "ledger_minor": self.ledger_minor,
            "difference_minor": difference,
            "reasons": [{"reason": k, "amount_minor": v} for k, v in sorted(self.reasons.items())],
            "orders": ranked[:SHOWN],
            "orders_total": len(self.orders),
        }


def compare(
    lines: list[IncomeLineFact], ledger: dict[UUID, LedgerOrderFact], shares: dict[UUID, int], share_orders: dict[UUID, UUID]
) -> dict[str, dict[str, Any]]:
    """`shares` is the share booked per order line, `share_orders` the order of each such line."""
    money, owed = Comparison(), Comparison()
    by_order: dict[UUID, list[IncomeLineFact]] = {}
    for line in lines:
        money.income_minor += line.net_minor
        owed.income_minor += line.share_minor
        if line.order_id is None:
            money.explain(NOT_CLAIMED, line.net_minor)
            owed.explain(NOT_CLAIMED, line.share_minor)
        else:
            by_order.setdefault(line.order_id, []).append(line)
    money.ledger_minor = sum(fact.net_minor for fact in ledger.values())
    owed.ledger_minor = sum(shares.values())

    booked_by_order: dict[UUID, int] = {}
    for item_id, amount in shares.items():
        order_id = share_orders[item_id]
        booked_by_order[order_id] = booked_by_order.get(order_id, 0) + amount

    for order_id, group in by_order.items():
        net = sum(line.net_minor for line in group)
        share = sum(line.share_minor for line in group)
        fact = ledger.get(order_id)
        if fact is None:
            money.explain(NOT_RECORDED, net)
            owed.explain(NOT_RECORDED, share)
            continue
        difference = net - fact.net_minor
        if difference:
            if len(group) > 1 and abs(difference) < len(group):
                money.explain(ROUNDING, difference)
            else:
                money.look_at(order_id, DIFFERENT, net, fact.net_minor)
        booked = booked_by_order.get(order_id, 0)
        if share != booked:
            if fact.held_minor > 0 and booked == 0:
                owed.explain(NOT_OUT, share)
            else:
                owed.look_at(order_id, DIFFERENT, share, booked)

    for order_id, fact in ledger.items():
        if order_id in by_order:
            continue
        if fact.net_minor:
            money.look_at(order_id, LEDGER_ONLY, 0, fact.net_minor)
        if booked_by_order.get(order_id, 0):
            owed.look_at(order_id, LEDGER_ONLY, 0, booked_by_order[order_id])
    return {"money": money.out(), "shares": owed.out()}
