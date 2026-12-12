"""Past music sales, added to the ledger once staff approve (owner, 2026-12-06, D-LEDGER-MUSIC-01,
stage 3).

Sales made before stage 1 shipped were never booked. `report` works out every entry they would
get, dated when it happened, and adds it up without writing anything; `add` books those same
entries, a batch of orders at a time. Both go through `domain/ledger_history.py`.

- Only whole orders the ledger has nothing for; keys are the live ones, so pressing twice, or the
  worker running alongside, can't book anything twice.
- Dates: the payment's own capture, the refund's own completion (audit log), the day the buyer
  paid for a payment made before launch, and the day the music came out.
- One workspace at a time, the one whose books staff are looking at. Sales of music with no
  workspace are counted and left alone, never guessed.
- Reading needs `finance.read`, adding needs `finance.post`; both answer 404 without it.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, time
from typing import Any
from uuid import UUID

import structlog
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cornerroom.infra.errors import AppError, ForbiddenError, NotFoundError
from cornerroom.kernel.auth_context import AuthContext
from cornerroom.kernel.clock import Clock, SystemClock
from cornerroom.modules.audit.application.service import AuditService
from cornerroom.modules.audit.domain.models import AuditLog
from cornerroom.modules.authorization.application.service import AuthorizationService
from cornerroom.modules.commerce.domain.models import Order, OrderItem, PresaleClaim
from cornerroom.modules.finance.application.artist_shares import SHARE_TYPE
from cornerroom.modules.finance.application.ledger import LedgerLineInput, LedgerService
from cornerroom.modules.finance.application.music_ledger import (
    CLAIM_KEY,
    JOURNAL_TYPE,
    MusicLedgerService,
    MusicFacts,
)
from cornerroom.modules.finance.domain.coa import (
    CODE_CONTRA_REVENUE,
    CODE_DEFERRED_REVENUE,
    CODE_PSP_CLEARING,
    CODE_ROYALTY_EXPENSE,
    CODE_ROYALTY_LIABILITY,
)
from cornerroom.modules.finance.domain.income import DHAKA, dhaka_day
from cornerroom.modules.finance.domain.ledger_history import (
    EARN,
    REFUND,
    SALE,
    PastLine,
    PastRefund,
    Step,
    order_history,
    summary,
)
from cornerroom.modules.finance.domain.models import FinanceTransaction, Payment, Refund
from cornerroom.modules.finance.domain.music_ledger import (
    SOURCE_RELEASED,
    SOURCE_SALE,
    SOURCE_SHARE,
    SOURCE_SHARE_CHANGE,
)
from cornerroom.modules.identity.domain.models import Organization
from cornerroom.modules.royalties.application.artist_rates import ArtistRatesService, Judged

log = structlog.get_logger("finance.ledger_catch_up")

BATCH = 50


@dataclass(frozen=True, slots=True)
class PastOrder:
    order_id: UUID
    organization_id: UUID | None
    currency_code: str
    act_id: UUID
    music: MusicFacts
    lines: tuple[UUID, ...]
    no_rate_lines: int
    steps: tuple[Step, ...]


class LedgerCatchUpService:
    def __init__(self, session: AsyncSession, clock: Clock | None = None) -> None:
        self.session = session
        self.clock = clock or SystemClock()
        self.authz = AuthorizationService(session, clock=self.clock)
        self.audit = AuditService(session)
        self.ledger = LedgerService(session, clock=self.clock)
        self.music = MusicLedgerService(session, clock=self.clock)
        self.rates = ArtistRatesService(session, clock=self.clock)

    async def _workspace(self, ctx: AuthContext, permission: str) -> UUID:
        if ctx.organization_id is None:
            raise AppError("WORKSPACE_REQUIRED", "Active organization workspace is required", 409)
        try:
            await self.authz.authorize(
                ctx.user_id, permission, resource_type="organization", resource_id=ctx.organization_id,
                scope_organization_id=ctx.organization_id,
            )
        except ForbiddenError as exc:
            raise NotFoundError("Not found") from exc
        return ctx.organization_id

    # ----- facts -----------------------------------------------------------------------

    async def _audited(self, action: str, entity_type: str, ids: list[UUID]) -> dict[str, datetime]:
        """When each thing happened, from the audit log (the first time, if it is there twice)."""
        if not ids:
            return {}
        rows = await self.session.execute(
            select(AuditLog.entity_id, func.min(AuditLog.occurred_at))
            .where(
                AuditLog.entity_type == entity_type, AuditLog.action == action,
                AuditLog.entity_id.in_([str(i) for i in ids]),
            )
            .group_by(AuditLog.entity_id)
        )
        return {entity_id: at for entity_id, at in rows.all()}

    async def past_orders(self) -> list[PastOrder]:
        """Every paid music order the ledger has nothing for, oldest payment first."""
        judged = await self.rates.judge(await self.rates.sale_lines())
        if not judged:
            return []
        ids = [j.line.item_id for j in judged]
        tx = FinanceTransaction
        booked = set(
            (
                await self.session.execute(
                    select(OrderItem.order_id)
                    .join(tx, tx.source_id == OrderItem.id)
                    .where(tx.type == JOURNAL_TYPE, tx.source_type == SOURCE_SALE, OrderItem.id.in_(ids))
                )
            ).scalars()
        )
        by_order: dict[UUID, list[Judged]] = defaultdict(list)
        for j in judged:
            if j.line.order_id not in booked:
                by_order[j.line.order_id].append(j)
        if not by_order:
            return []
        order_ids = list(by_order)
        orders = {
            o.id: o for o in (await self.session.execute(select(Order).where(Order.id.in_(order_ids)))).scalars()
        }
        items = {
            i.id: i
            for i in (
                await self.session.execute(select(OrderItem).where(OrderItem.order_id.in_(order_ids)))
            ).scalars()
        }
        payments = (
            await self.session.execute(
                select(Payment.id, Payment.order_id).where(Payment.order_id.in_(order_ids), Payment.status == "CAPTURED")
            )
        ).all()
        captured = await self._audited("payment.captured", "Payment", [pid for pid, _o in payments])
        paid_at = {oid: captured[str(pid)] for pid, oid in payments if str(pid) in captured}
        refund_rows = (
            await self.session.execute(
                select(Refund.id, Refund.amount_minor, Refund.updated_at, Payment.order_id)
                .join(Payment, Payment.id == Refund.payment_id)
                .where(Payment.order_id.in_(order_ids), Refund.status == "COMPLETED", Refund.amount_minor > 0)
            )
        ).all()
        completed = await self._audited("refund.completed", "Refund", [row.id for row in refund_rows])
        refunds: dict[UUID, list[PastRefund]] = defaultdict(list)
        for row in refund_rows:
            refunds[row.order_id].append(
                PastRefund(row.id, completed.get(str(row.id), row.updated_at), int(row.amount_minor))
            )
        claims = {
            oid: paid_on
            for oid, paid_on in (
                await self.session.execute(
                    select(PresaleClaim.order_id, PresaleClaim.paid_on).where(
                        PresaleClaim.order_id.in_(order_ids), PresaleClaim.paid_on.is_not(None)
                    )
                )
            ).all()
        }
        works: dict[tuple[str, UUID], MusicFacts] = {}
        owners: dict[UUID | None, UUID | None] = {}
        out: list[PastOrder] = []
        for order_id, group in by_order.items():
            order = orders[order_id]
            first = items[group[0].line.item_id]
            work = (first.item_type, first.ref_id)
            if work not in works:
                works[work] = await self.music.facts(first)
            music = works[work]
            owner_key = first.product_id
            if owner_key is None:
                org_id = music.org_id
            else:
                if owner_key not in owners:
                    owners[owner_key] = await self.music._organization(first, music)
                org_id = owners[owner_key]
            paid = paid_at.get(order_id, order.created_at)
            if order.idempotency_key.startswith(CLAIM_KEY) and order_id in claims:
                paid = min(datetime.combine(claims[order_id], time(12), tzinfo=DHAKA), paid)
            lines = [
                PastLine(j.line.item_id, j.line.paid_minor, j.applied, j.has_collectible)
                for j in sorted(group, key=lambda j: str(j.line.item_id))
            ]
            out.append(
                PastOrder(
                    order_id=order_id,
                    organization_id=org_id,
                    currency_code=group[0].line.currency_code,
                    act_id=group[0].line.artist_id,
                    music=music,
                    lines=tuple(line.item_id for line in lines),
                    no_rate_lines=sum(1 for line in lines if line.applied is None),
                    steps=tuple(
                        order_history(
                            paid_at=paid,
                            out=music.state,
                            total_minor=order.total_amount_minor,
                            currency_code=group[0].line.currency_code,
                            lines=lines,
                            refunds=refunds.get(order_id, []),
                        )
                    ),
                )
            )
        out.sort(key=lambda o: (o.steps[0].at, str(o.order_id)))
        return out

    # ----- the report ------------------------------------------------------------------

    async def report(self, ctx: AuthContext) -> dict[str, Any]:
        org_id = await self._workspace(ctx, "finance.read")
        past = await self.past_orders()
        mine = [o for o in past if o.organization_id == org_id]
        elsewhere: dict[UUID, int] = defaultdict(int)
        for o in past:
            if o.organization_id is not None and o.organization_id != org_id:
                elsewhere[o.organization_id] += len(o.lines)
        names = (
            {
                oid: name
                for oid, name in (
                    await self.session.execute(
                        select(Organization.id, Organization.name).where(Organization.id.in_(list(elsewhere)))
                    )
                ).all()
            }
            if elsewhere
            else {}
        )
        keys = await self.authz.permission_keys(ctx.user_id, organization_id=org_id)
        currencies: dict[str, dict[str, Any]] = {}
        for o in mine:
            cell = currencies.setdefault(
                o.currency_code,
                {
                    "currency_code": o.currency_code, "sales": 0, "no_rate_sales": 0,
                    "sales_minor": 0, "refunds_minor": 0, "revenue_minor": 0, "held_minor": 0, "owed_minor": 0,
                    "months": {},
                },
            )
            cell["sales"] += len(o.lines)
            cell["no_rate_sales"] += o.no_rate_lines
            for key, amount in summary(list(o.steps)).items():
                cell[key] += amount
            for step in o.steps:
                month = cell["months"].setdefault(
                    dhaka_day(step.at).strftime("%Y-%m"),
                    {"sales": 0, "sales_minor": 0, "refunds_minor": 0, "released_minor": 0, "owed_minor": 0},
                )
                if step.kind == SALE:
                    month["sales"] += 1
                    month["sales_minor"] += step.amount_minor
                elif step.kind == REFUND:
                    month["refunds_minor"] += step.amount_minor
                elif step.kind == EARN:
                    month["released_minor"] += step.amount_minor
                else:
                    month["owed_minor"] += step.amount_minor
        for cell in currencies.values():
            cell["months"] = [{"month": m, **v} for m, v in sorted(cell["months"].items())]
        return {
            "generated_at": self.clock.now(),
            "orders": len(mine),
            "sales": sum(len(o.lines) for o in mine),
            "entries": sum(len(o.steps) for o in mine),
            "first_at": mine[0].steps[0].at if mine else None,
            "last_at": max((s.at for o in mine for s in o.steps), default=None),
            "by_currency": [currencies[c] for c in sorted(currencies)],
            "other_workspaces": [
                {"name": names.get(oid, "Another workspace"), "sales": n}
                for oid, n in sorted(elsewhere.items(), key=lambda kv: -kv[1])
            ],
            "without_workspace": sum(len(o.lines) for o in past if o.organization_id is None),
            "can_add": "finance.post" in keys,
        }

    # ----- booking ---------------------------------------------------------------------

    async def add(self, ctx: AuthContext, *, batch: int = BATCH) -> dict[str, int]:
        """Book the next batch of this workspace's past orders. The page asks again until none is left."""
        org_id = await self._workspace(ctx, "finance.post")
        mine = [o for o in await self.past_orders() if o.organization_id == org_id]
        added = entries = failed = 0
        for past in mine:
            if added >= batch:
                break
            try:
                # One order that can't be booked never holds up the others.
                async with self.session.begin_nested():
                    n = await self._book(past)
            except Exception:
                failed += 1
                log.exception("past_order_not_booked", order_id=str(past.order_id))
                continue
            added += 1 if n else 0
            entries += n
        if added:
            await self.audit.record_from_auth(
                ctx, action="ledger.past_sales_added", entity_type="Organization", entity_id=org_id,
                new_state={"orders": added, "entries": entries}, organization_id=org_id,
            )
        return {"added": added, "entries": entries, "failed": failed, "remaining": max(0, len(mine) - added - failed)}

    async def _book(self, past: PastOrder) -> int:
        assert past.organization_id is not None
        await self.music._lock(past.order_id)
        for item_id in past.lines:
            if await self.music._booked(f"music-purchase:{item_id}"):
                return 0  # booked meanwhile
        tags = {"artist_id": past.music.artist_id, "track_id": past.music.track_id}
        shares: dict[UUID, int] = defaultdict(int)
        for step in past.steps:
            if step.kind == SALE:
                await self._sale(past, step, tags)
            elif step.kind == EARN:
                credit, net = await self.music._revenue_lines(
                    past.organization_id, step.amount_minor, "CREDIT", past.music
                )
                journal = await self._post(
                    past, step, JOURNAL_TYPE, "COMMERCE", SOURCE_RELEASED, past.order_id,
                    await self.music._next_key(past.order_id),
                    [LedgerLineInput(CODE_DEFERRED_REVENUE, "DEBIT", step.amount_minor, **tags), *credit],
                )
                await self.music._recognized(
                    None, past.organization_id, SOURCE_RELEASED, journal.id, net, past.currency_code, journal.id,
                    past.music, at=step.at,
                )
            elif step.kind == REFUND:
                parts = ((CODE_DEFERRED_REVENUE, step.held_minor), (CODE_CONTRA_REVENUE, step.amount_minor - step.held_minor))
                await self._post(
                    past, step, "REFUND", "FINANCE", "REFUND", step.source_id, f"refund:{step.source_id}",
                    [
                        *[LedgerLineInput(code, "DEBIT", part, **tags) for code, part in parts if part > 0],
                        LedgerLineInput(CODE_PSP_CLEARING, "CREDIT", step.amount_minor, **tags),
                    ],
                )
            else:
                assert step.source_id is not None
                shares[step.source_id] += 1
                n = shares[step.source_id]
                up, amount = step.amount_minor > 0, abs(step.amount_minor)
                act = {"artist_id": past.act_id, "track_id": past.music.track_id}
                await self._post(
                    past, step, SHARE_TYPE, "ROYALTIES", SOURCE_SHARE if n == 1 else SOURCE_SHARE_CHANGE,
                    step.source_id, f"sale-share:{step.source_id}:{n}",
                    [
                        LedgerLineInput(CODE_ROYALTY_EXPENSE, "DEBIT" if up else "CREDIT", amount, **act),
                        LedgerLineInput(
                            CODE_ROYALTY_LIABILITY, "CREDIT" if up else "DEBIT", amount, **act,
                            payee_type="ARTIST", payee_id=past.act_id,
                        ),
                    ],
                )
        return len(past.steps)

    async def _sale(self, past: PastOrder, step: Step, tags: dict[str, Any]) -> None:
        assert past.organization_id is not None and step.source_id is not None
        net = 0
        if step.held_minor:
            credit = [LedgerLineInput(CODE_DEFERRED_REVENUE, "CREDIT", step.amount_minor, **tags)]
        else:
            credit, net = await self.music._revenue_lines(past.organization_id, step.amount_minor, "CREDIT", past.music)
        journal = await self._post(
            past, step, JOURNAL_TYPE, "COMMERCE", SOURCE_SALE, step.source_id, f"music-purchase:{step.source_id}",
            [LedgerLineInput(CODE_PSP_CLEARING, "DEBIT", step.amount_minor, **tags), *credit],
        )
        if not step.held_minor:
            await self.music._recognized(
                None, past.organization_id, SOURCE_SALE, step.source_id, net, past.currency_code, journal.id,
                past.music, at=step.at,
            )

    async def _post(
        self, past: PastOrder, step: Step, journal_type: str, module: str, source_type: str,
        source_id: UUID | None, key: str, lines: list[LedgerLineInput],
    ) -> FinanceTransaction:
        assert past.organization_id is not None and source_id is not None
        # The system's entries; who approved them is the one `ledger.past_sales_added` audit line.
        return await self.ledger.post(
            None, organization_id=past.organization_id, journal_type=journal_type, source_module=module,
            source_type=source_type, source_id=source_id, currency_code=past.currency_code, idempotency_key=key,
            occurred_at=step.at, lines=lines,
        )
