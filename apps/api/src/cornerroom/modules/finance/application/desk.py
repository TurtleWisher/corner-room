"""The Finance page's one read (owner, 2026-12-06, D-INCOME-01: "connect and properly activate the
finance page with functioning details").

`GET /staff/finance/desk` gives, for the active workspace: every ledger account with what was
debited and credited and its balance (per currency, on the account's normal side), the latest
journals with their lines, the payout settings as saved, payment checks by state (Corner Room
wide), and how many paid music sales the ledger has not recorded. Reads only; amounts are added
up here, never in the browser. Same access as the rest of Finance: `finance.read` in the
workspace, else 404.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cornerroom.infra.errors import AppError, ForbiddenError, NotFoundError
from cornerroom.kernel.auth_context import AuthContext
from cornerroom.kernel.clock import Clock, SystemClock
from cornerroom.modules.authorization.application.service import AuthorizationService
from cornerroom.modules.finance.application.ledger import LedgerService
from cornerroom.modules.finance.domain.models import (
    FinanceConfig,
    FinanceTransaction,
    LedgerAccount,
    LedgerEntry,
)
from cornerroom.modules.finance.domain.models_payments import PaymentSubmission
from cornerroom.modules.royalties.application.artist_rates import ArtistRatesService

JOURNALS = 60
CONFIG_KEYS = (
    "payout_minimum_threshold_minor",
    "payout_second_approver_threshold_minor",
    "payout_schedule",
    "tax_rate_bps",
)
# Which side an account's balance grows on (double entry): assets and expenses on the debit side.
DEBIT_NORMAL = frozenset({"ASSET", "EXPENSE"})


def balance_minor(account_type: str, debit_minor: int, credit_minor: int) -> int:
    if account_type in DEBIT_NORMAL:
        return debit_minor - credit_minor
    return credit_minor - debit_minor


def type_totals(accounts: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """Each account type's balance per currency (assets, liabilities, revenue, expenses)."""
    sums: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for acc in accounts:
        for cell in acc["by_currency"]:
            sums[acc["type"]][cell["currency_code"]] += cell["balance_minor"]
    return {
        kind: [{"currency_code": code, "balance_minor": total} for code, total in sorted(by.items())]
        for kind, by in sorted(sums.items())
    }


class FinanceDeskService:
    def __init__(self, session: AsyncSession, *, clock: Clock | None = None) -> None:
        self.session = session
        self.clock = clock or SystemClock()
        self.authz = AuthorizationService(session, clock=self.clock)

    async def _require(self, ctx: AuthContext) -> UUID:
        if ctx.organization_id is None:
            raise AppError("WORKSPACE_REQUIRED", "Active organization workspace is required", 409)
        try:
            await self.authz.authorize(
                ctx.user_id,
                "finance.read",
                resource_type="organization",
                resource_id=ctx.organization_id,
                scope_organization_id=ctx.organization_id,
            )
        except ForbiddenError as exc:
            raise NotFoundError("Not found") from exc
        return ctx.organization_id

    async def _accounts(self, org_id: UUID, actor_id: UUID) -> list[dict[str, Any]]:
        # Like GET /ledger/accounts: a workspace's chart of accounts is set up the first time it's read.
        await LedgerService(self.session, clock=self.clock).ensure_provisional_coa(org_id, actor_id)
        accounts = list(
            (
                await self.session.execute(
                    select(LedgerAccount).where(LedgerAccount.organization_id == org_id).order_by(LedgerAccount.code)
                )
            ).scalars()
        )
        sums = (
            await self.session.execute(
                select(
                    LedgerEntry.account_id,
                    LedgerEntry.currency_code,
                    LedgerEntry.direction,
                    func.sum(LedgerEntry.amount_minor),
                    func.count(),
                )
                .join(FinanceTransaction, FinanceTransaction.id == LedgerEntry.transaction_id)
                .where(FinanceTransaction.organization_id == org_id, FinanceTransaction.status != "DRAFT")
                .group_by(LedgerEntry.account_id, LedgerEntry.currency_code, LedgerEntry.direction)
            )
        ).all()
        moved: dict[UUID, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(lambda: {"debit": 0, "credit": 0, "entries": 0}))
        for account_id, currency, direction, total, count in sums:
            cell = moved[account_id][currency]
            cell["debit" if direction == "DEBIT" else "credit"] += int(total or 0)
            cell["entries"] += int(count)
        out = []
        for acc in accounts:
            by_currency = [
                {
                    "currency_code": code,
                    "debit_minor": cell["debit"],
                    "credit_minor": cell["credit"],
                    "balance_minor": balance_minor(acc.type, cell["debit"], cell["credit"]),
                    "entries": cell["entries"],
                }
                for code, cell in sorted(moved.get(acc.id, {}).items())
            ]
            out.append(
                {
                    "id": acc.id,
                    "code": acc.code,
                    "name": acc.name,
                    "type": acc.type,
                    "status": acc.status,
                    "provisional": acc.provisional,
                    "by_currency": by_currency,
                }
            )
        return out

    async def _journals(self, org_id: UUID) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        heads = list(
            (
                await self.session.execute(
                    select(FinanceTransaction)
                    .where(FinanceTransaction.organization_id == org_id)
                    .order_by(FinanceTransaction.occurred_at.desc(), FinanceTransaction.id.desc())
                    .limit(JOURNALS)
                )
            ).scalars()
        )
        names = {
            acc_id: (code, name)
            for acc_id, code, name in (
                await self.session.execute(
                    select(LedgerAccount.id, LedgerAccount.code, LedgerAccount.name).where(LedgerAccount.organization_id == org_id)
                )
            ).all()
        }
        lines: dict[UUID, list[dict[str, Any]]] = defaultdict(list)
        if heads:
            entries = (
                await self.session.execute(
                    select(LedgerEntry)
                    .where(LedgerEntry.transaction_id.in_([h.id for h in heads]))
                    .order_by(LedgerEntry.direction.desc(), LedgerEntry.amount_minor.desc())
                )
            ).scalars()
            for e in entries:
                code, name = names.get(e.account_id, ("", "Unknown account"))
                lines[e.transaction_id].append(
                    {
                        "account_code": code,
                        "account_name": name,
                        "direction": e.direction,
                        "amount_minor": e.amount_minor,
                        "currency_code": e.currency_code,
                    }
                )
        journals = [
            {
                "id": h.id,
                "type": h.type,
                "status": h.status,
                "source_module": h.source_module,
                "source_type": h.source_type,
                "occurred_at": h.occurred_at,
                "currency_code": h.currency_code,
                "amount_minor": sum(x["amount_minor"] for x in lines[h.id] if x["direction"] == "DEBIT"),
                "reversal_of_id": h.reversal_of_id,
                "lines": lines[h.id],
            }
            for h in heads
        ]
        counts = (
            await self.session.execute(
                select(FinanceTransaction.type, FinanceTransaction.status, func.count())
                .where(FinanceTransaction.organization_id == org_id)
                .group_by(FinanceTransaction.type, FinanceTransaction.status)
            )
        ).all()
        by_type: dict[str, int] = defaultdict(int)
        total = 0
        posted = 0
        for kind, status, n in counts:
            by_type[kind] += int(n)
            total += int(n)
            posted += int(n) if status == "POSTED" else 0
        return journals, {"total": total, "posted": posted, "by_type": dict(sorted(by_type.items()))}

    async def _config(self, org_id: UUID) -> dict[str, Any]:
        rows = (
            await self.session.execute(
                select(FinanceConfig).where(FinanceConfig.organization_id == org_id, FinanceConfig.key.in_(CONFIG_KEYS))
            )
        ).scalars()
        found = {row.key: row for row in rows}
        return {
            key: (
                None
                if key not in found
                else {"int_value": found[key].int_value, "text_value": found[key].text_value, "updated_at": found[key].updated_at}
            )
            for key in CONFIG_KEYS
        }

    async def _payment_checks(self) -> list[dict[str, Any]]:
        rows = (
            await self.session.execute(
                select(PaymentSubmission.status, func.count()).group_by(PaymentSubmission.status)
            )
        ).all()
        return [{"status": status, "count": int(n)} for status, n in sorted(rows)]

    async def _ledger_gap(self) -> dict[str, int]:
        """Paid music sales and how many of them the ledger has recorded (Corner Room wide)."""
        sales = await ArtistRatesService(self.session, clock=self.clock).sale_lines()
        if not sales:
            return {"music_sales": 0, "recorded": 0}
        ids = [line.item_id for line in sales]
        recorded = (
            await self.session.execute(
                # The journal, not the revenue row: a pre-order is booked as deferred before it earns.
                select(func.count(func.distinct(FinanceTransaction.source_id))).where(
                    FinanceTransaction.source_type == "ORDER_ITEM",
                    FinanceTransaction.type == "MUSIC_PURCHASE",
                    FinanceTransaction.source_id.in_(ids),
                )
            )
        ).scalar_one()
        return {"music_sales": len(sales), "recorded": int(recorded)}

    async def desk(self, ctx: AuthContext) -> dict[str, Any]:
        org_id = await self._require(ctx)
        journals, journal_counts = await self._journals(org_id)
        accounts = await self._accounts(org_id, ctx.user_id)
        return {
            "generated_at": self.clock.now(),
            "accounts": accounts,
            "type_totals": type_totals(accounts),
            "journals": journals,
            "journal_counts": journal_counts,
            "config": await self._config(org_id),
            "payment_checks": await self._payment_checks(),
            "ledger_gap": await self._ledger_gap(),
        }
