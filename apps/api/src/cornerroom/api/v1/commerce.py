"""Catalog commerce, entitlements, and additive refunds. Thin controllers."""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Path, Query
from pydantic import BaseModel, EmailStr, Field

from cornerroom.api.deps import (
    catalog_commerce_service,
    checkout_service,
    get_auth_context,
    get_optional_auth_context,
    payment_service,
    customer_profile_service,
    customer_service,
    music_audience_service,
    presale_service,
)
from cornerroom.infra.errors import AppError
from cornerroom.infra.settings import get_settings
from cornerroom.kernel.auth_context import AuthContext
from cornerroom.modules.commerce.application.catalog import CatalogCommerceService
from cornerroom.modules.commerce.application.customer_profile import CustomerProfileService
from cornerroom.modules.commerce.application.customers import CustomerService
from cornerroom.modules.commerce.application.music_audience import MusicAudienceService
from cornerroom.modules.commerce.application.presales import MAX_NAME_LENGTH, MAX_ROWS_PER_UPLOAD, PresaleService
from cornerroom.modules.commerce.application.service import CheckoutService
from cornerroom.modules.commerce.domain.models import Offer, Product
from cornerroom.modules.entitlements.domain.models import Entitlement
from cornerroom.modules.finance.application.service import PaymentService
from cornerroom.modules.finance.domain.models import Refund

router = APIRouter(tags=["commerce"])


class ProductCreate(BaseModel):
    product_type: str
    subject_id: UUID
    name: str = Field(min_length=1, max_length=200)


class ProductOut(BaseModel):
    id: UUID
    organization_id: UUID
    product_type: str
    subject_id: UUID
    name: str
    status: str
    version: int


class ProductPage(BaseModel):
    items: list[ProductOut]
    next_cursor: str | None


class LifecycleIn(BaseModel):
    action: str = Field(pattern="^(activate|retire)$")
    version: int | None = Field(default=None, ge=1)


class OfferCreate(BaseModel):
    product_id: UUID
    amount_minor: int = Field(ge=0)
    currency_code: str = Field(min_length=3, max_length=3)


class OfferOut(BaseModel):
    id: UUID
    organization_id: UUID
    product_id: UUID
    product_type: str | None = None
    name: str | None = None
    # What the offer sells (track id for TRACK products), so a track page can show its own price.
    subject_id: UUID | None = None
    amount_minor: int
    currency_code: str
    status: str
    version: int | None = None
    # EVERYONE, or OWNS_PART_OF_RELEASE for the price fans who own some songs pay (D-AUDIO-11).
    audience: str = "EVERYONE"
    # SINGLE, EP, ALBUM ... for a release's price, so every page can say "Buy the album" (owner,
    # 2026-10-30: a song page said "Release ৳115", which read as the price of that one song).
    release_type: str | None = None
    # D-OPEN-PRICE-01: amount_minor is the lowest amount and the buyer chooses what to pay.
    open_price: bool = False
    # The most one payment can be for an open price, when a limit is set (else None).
    open_price_max_minor: int | None = None
    # The least a buyer can pay for an open price: the artist's lowest or the range's floor.
    open_price_min_minor: int | None = None


class OfferPage(BaseModel):
    items: list[OfferOut]
    next_cursor: str | None


class EntitlementOut(BaseModel):
    id: UUID
    entitlement_type: str
    ref_id: UUID
    scope: str
    status: str
    expires_at: datetime | None


class EntitlementPage(BaseModel):
    items: list[EntitlementOut]
    next_cursor: str | None


class GrantIn(BaseModel):
    user_id: UUID
    entitlement_type: str
    ref_id: UUID
    scope: str = "TRACK"
    expires_at: datetime | None = None


class RefundCreate(BaseModel):
    payment_id: UUID | None = None
    amount_minor: int | None = Field(default=None, ge=0)
    reason_code: str = Field(min_length=1, max_length=64)
    # Q-COM-01: refund exactly these tickets of `order_id`; the server works out the amount.
    order_id: UUID | None = None
    ticket_ids: list[UUID] | None = Field(default=None, max_length=100)
    # Refund everything still refundable on `order_id`; the server works out the amount.
    refund_remaining: bool = False


class RefundOut(BaseModel):
    id: UUID
    payment_id: UUID
    status: str
    amount_minor: int
    currency_code: str
    reason_code: str
    ticket_ids: list[UUID] | None = None


class RefundReasonOut(BaseModel):
    reason_code: str
    label: str
    requires_finance_approve: bool


class StaffTicketOut(BaseModel):
    id: UUID
    status: str
    ticket_type_name: str | None
    unit_amount_minor: int
    currency_code: str
    refundable: bool
    refund_pending: bool


class StaffRefundOut(RefundOut):
    order_id: UUID
    created_at: datetime
    payment_provider: str | None = None


class StaffOrderOut(BaseModel):
    id: UUID
    status: str
    purpose: str
    total_amount_minor: int
    currency_code: str
    created_at: datetime | None
    buyer_email: str | None
    payment_id: UUID | None
    payment_status: str | None
    payment_provider: str | None
    refunded_amount_minor: int
    items: list[dict]
    tickets: list[StaffTicketOut]
    refunds: list[StaffRefundOut]


def _product_out(row: Product) -> ProductOut:
    return ProductOut(
        id=row.id,
        organization_id=row.organization_id,
        product_type=row.product_type,
        subject_id=row.subject_id,
        name=row.name,
        status=row.status,
        version=row.version,
    )


def _offer_out(row: Offer, product: Product | None = None, *, staff: bool, release_type: str | None = None) -> OfferOut:
    return OfferOut(
        id=row.id,
        organization_id=row.organization_id,
        product_id=row.product_id,
        product_type=product.product_type if product else None,
        name=product.name if product else None,
        subject_id=product.subject_id if product else None,
        amount_minor=row.amount_minor,
        currency_code=row.currency_code,
        status=row.status,
        version=row.version if staff else None,
        audience=getattr(row, "audience", None) or "EVERYONE",
        release_type=release_type,
        open_price=bool(getattr(row, "open_price", False)),
        open_price_max_minor=(
            (int(get_settings().open_price_max_minor) or None) if getattr(row, "open_price", False) else None
        ),
        open_price_min_minor=(
            max(row.amount_minor, int(get_settings().open_price_min_minor))
            if getattr(row, "open_price", False) else None
        ),
    )


def _entitlement_out(row: Entitlement) -> EntitlementOut:
    return EntitlementOut(
        id=row.id,
        entitlement_type=row.entitlement_type,
        ref_id=row.ref_id,
        scope=row.scope,
        status=row.status,
        expires_at=row.expires_at,
    )


def _refund_out(row: Refund) -> RefundOut:
    return RefundOut(
        id=row.id,
        payment_id=row.payment_id,
        status=row.status,
        amount_minor=row.amount_minor,
        currency_code=row.currency_code,
        reason_code=row.reason_code,
        ticket_ids=row.ticket_ids,
    )


@router.get("/offers", response_model=OfferPage)
async def list_public_offers(
    svc: Annotated[CatalogCommerceService, Depends(catalog_commerce_service)],
    _ctx: Annotated[object, Depends(get_optional_auth_context)] = None,
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
) -> OfferPage:
    rows, next_cursor = await svc.list_public_offers(cursor=cursor, limit=limit)
    types = await svc.release_types([p.subject_id for _o, p in rows if p.product_type == "RELEASE"])
    return OfferPage(
        items=[_offer_out(offer, product, staff=False, release_type=types.get(product.subject_id)) for offer, product in rows],
        next_cursor=next_cursor,
    )


@router.post("/products", response_model=ProductOut, status_code=201)
async def create_product(
    body: ProductCreate,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CatalogCommerceService, Depends(catalog_commerce_service)],
) -> ProductOut:
    row = await svc.create_product(
        ctx,
        product_type=body.product_type,
        subject_id=body.subject_id,
        name=body.name,
    )
    return _product_out(row)


@router.get("/products", response_model=ProductPage)
async def list_products(
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CatalogCommerceService, Depends(catalog_commerce_service)],
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
) -> ProductPage:
    rows, next_cursor = await svc.list_org_products(ctx, cursor=cursor, limit=limit)
    return ProductPage(items=[_product_out(row) for row in rows], next_cursor=next_cursor)


@router.post("/products/{product_id}/lifecycle", response_model=ProductOut)
async def product_lifecycle(
    product_id: UUID,
    body: LifecycleIn,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CatalogCommerceService, Depends(catalog_commerce_service)],
) -> ProductOut:
    row = await svc.transition_product(
        ctx, product_id, action=body.action, expected_version=body.version
    )
    return _product_out(row)


@router.post("/offers", response_model=OfferOut, status_code=201)
async def create_offer(
    body: OfferCreate,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CatalogCommerceService, Depends(catalog_commerce_service)],
) -> OfferOut:
    row = await svc.create_offer(
        ctx,
        product_id=body.product_id,
        amount_minor=body.amount_minor,
        currency_code=body.currency_code,
    )
    return _offer_out(row, staff=True)


@router.get("/staff/offers", response_model=OfferPage)
async def list_staff_offers(
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CatalogCommerceService, Depends(catalog_commerce_service)],
    product_id: UUID | None = None,
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
) -> OfferPage:
    rows, next_cursor = await svc.list_org_offers(
        ctx, product_id=product_id, cursor=cursor, limit=limit
    )
    return OfferPage(items=[_offer_out(row, staff=True) for row in rows], next_cursor=next_cursor)


@router.post("/offers/{offer_id}/lifecycle", response_model=OfferOut)
async def offer_lifecycle(
    offer_id: UUID,
    body: LifecycleIn,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CatalogCommerceService, Depends(catalog_commerce_service)],
) -> OfferOut:
    row = await svc.transition_offer(ctx, offer_id, action=body.action, expected_version=body.version)
    return _offer_out(row, staff=True)


@router.get("/me/entitlements", response_model=EntitlementPage)
async def my_entitlements(
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CheckoutService, Depends(checkout_service)],
    cursor: str | None = None,
    limit: int = Query(default=50, ge=1, le=100),
) -> EntitlementPage:
    rows, next_cursor = await svc.entitlements.list_for_user(ctx.user_id, cursor=cursor, limit=limit)
    return EntitlementPage(items=[_entitlement_out(row) for row in rows], next_cursor=next_cursor)


@router.get("/entitlements/{entitlement_id}", response_model=EntitlementOut)
async def get_entitlement(
    entitlement_id: UUID,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CheckoutService, Depends(checkout_service)],
) -> EntitlementOut:
    row = await svc.entitlements.get_own(ctx.user_id, entitlement_id)
    return _entitlement_out(row)


@router.post("/entitlements/grants", response_model=EntitlementOut, status_code=201)
async def grant_entitlement(
    body: GrantIn,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CheckoutService, Depends(checkout_service)],
) -> EntitlementOut:
    row = await svc.grant_staff_entitlement(
        ctx,
        user_id=body.user_id,
        entitlement_type=body.entitlement_type,
        ref_id=body.ref_id,
        scope=body.scope,
        expires_at=body.expires_at,
    )
    return _entitlement_out(row)


@router.post("/refunds", response_model=RefundOut, status_code=201)
async def request_refund(
    body: RefundCreate,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[PaymentService, Depends(payment_service)],
    checkout: Annotated[CheckoutService, Depends(checkout_service)],
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> RefundOut:
    if not idempotency_key:
        raise AppError("VALIDATION_ERROR", "Idempotency-Key is required", 422)
    key = f"{ctx.user_id}:{idempotency_key}"
    if body.refund_remaining:
        if body.order_id is None or body.amount_minor is not None or body.ticket_ids is not None:
            raise AppError("VALIDATION_ERROR", "refund_remaining needs order_id only", 422)
        row = await checkout.request_remaining_refund(
            ctx, order_id=body.order_id, reason_code=body.reason_code, idempotency_key=key
        )
        return _refund_out(row)
    if body.ticket_ids is not None:
        if body.order_id is None:
            raise AppError("VALIDATION_ERROR", "order_id is required with ticket_ids", 422)
        if body.amount_minor is not None:
            raise AppError("VALIDATION_ERROR", "The amount of a per-ticket refund is worked out by the server", 422)
        row = await checkout.request_ticket_refund(
            ctx, order_id=body.order_id, ticket_ids=body.ticket_ids, reason_code=body.reason_code, idempotency_key=key
        )
        return _refund_out(row)
    if body.payment_id is None or body.amount_minor is None:
        raise AppError("VALIDATION_ERROR", "payment_id and amount_minor are required", 422)
    await checkout.assert_payment_refund_access(ctx, body.payment_id)
    row = await svc.request_refund(
        ctx,
        payment_id=body.payment_id,
        amount_minor=body.amount_minor,
        reason_code=body.reason_code,
        idempotency_key=key,
    )
    return _refund_out(row)


class ManualRefundIn(BaseModel):
    payout_reference: str = Field(max_length=120)


@router.post("/refunds/{refund_id}/complete-manual", response_model=RefundOut)
async def complete_manual_refund(
    refund_id: UUID,
    body: ManualRefundIn,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    payments: Annotated[PaymentService, Depends(payment_service)],
    checkout: Annotated[CheckoutService, Depends(checkout_service)],
) -> RefundOut:
    """Bangla QR: finance paid the money back by hand and records the transfer reference."""
    label = await checkout.staff_refund(ctx, refund_id)
    row = await payments.complete_manual_refund(
        ctx, refund_id, payout_reference=body.payout_reference, organization_id=label
    )
    await checkout.apply_completed_refund(ctx, row)
    return _refund_out(row)


@router.get("/refund-reasons", response_model=list[RefundReasonOut])
async def refund_reasons(
    _ctx: Annotated[AuthContext, Depends(get_auth_context)],
    checkout: Annotated[CheckoutService, Depends(checkout_service)],
) -> list[RefundReasonOut]:
    """The platform refund reasons (D-REF-01), as data from the policy table."""
    from sqlalchemy import select

    from cornerroom.modules.ticketing.domain.models import RefundPolicy

    rows = (
        await checkout.session.execute(
            select(RefundPolicy)
            .where(RefundPolicy.scope_type == "PLATFORM", RefundPolicy.scope_id.is_(None))
            .order_by(RefundPolicy.created_at)
        )
    ).scalars()
    return [
        RefundReasonOut(reason_code=r.reason_code, label=r.notes or r.reason_code, requires_finance_approve=r.requires_finance_approve)
        for r in rows
    ]


@router.get("/staff/orders/lookup", response_model=StaffOrderOut)
async def staff_order_lookup(
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    checkout: Annotated[CheckoutService, Depends(checkout_service)],
    reference: str = Query(min_length=8, max_length=16),
) -> StaffOrderOut:
    view = await checkout.staff_order_view(ctx, reference)
    order, payment, details = view["order"], view["payment"], view["details"]
    return StaffOrderOut(
        id=order.id,
        status=order.status,
        purpose=order.purpose,
        total_amount_minor=order.total_amount_minor,
        currency_code=order.currency_code,
        created_at=details["created_at"],
        buyer_email=view["buyer_email"],
        payment_id=payment.id if payment else None,
        payment_status=payment.status if payment else None,
        payment_provider=payment.provider if payment else None,
        refunded_amount_minor=details["refunded_amount_minor"],
        items=[{k: (str(v) if isinstance(v, UUID) else v) for k, v in item.items()} for item in details["items"]],
        tickets=[StaffTicketOut(**t) for t in view["tickets"]],
        refunds=[StaffRefundOut(**r) for r in view["refunds"]],
    )


class StaffSubmissionOut(BaseModel):
    id: UUID
    order_id: UUID
    purpose: str
    amount_minor: int
    currency_code: str
    transaction_ref: str
    paid_from: str
    paid_with: str
    status: str
    decision_note: str | None
    buyer_email: str | None
    submitted_at: datetime
    decided_at: datetime | None = None
    buyer_user_id: UUID | None = None
    buyer_picture_url: str | None = None


class SubmissionRejectIn(BaseModel):
    reason: str = Field(max_length=400)


@router.get("/staff/payment-submissions", response_model=list[StaffSubmissionOut])
async def staff_payment_submissions(
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    checkout: Annotated[CheckoutService, Depends(checkout_service)],
    status: str = Query(default="SUBMITTED", pattern="^(SUBMITTED|CONFIRMED|REJECTED)$"),
) -> list[StaffSubmissionOut]:
    """Bangla QR payments waiting for finance to check them against the statement (Q-PAY-01)."""
    return [StaffSubmissionOut(**row) for row in await checkout.staff_submissions(ctx, status=status)]


@router.post("/staff/payment-submissions/{submission_id}/confirm", response_model=StaffSubmissionOut)
async def confirm_payment_submission(
    submission_id: UUID,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    checkout: Annotated[CheckoutService, Depends(checkout_service)],
) -> StaffSubmissionOut:
    await checkout.confirm_submission(ctx, submission_id)
    return StaffSubmissionOut(**(await checkout.staff_submissions(ctx, status=None, submission_id=submission_id))[0])


@router.post("/staff/payment-submissions/{submission_id}/reject", response_model=StaffSubmissionOut)
async def reject_payment_submission(
    submission_id: UUID,
    body: SubmissionRejectIn,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    checkout: Annotated[CheckoutService, Depends(checkout_service)],
) -> StaffSubmissionOut:
    await checkout.reject_submission(ctx, submission_id, reason=body.reason)
    return StaffSubmissionOut(**(await checkout.staff_submissions(ctx, status=None, submission_id=submission_id))[0])


@router.get("/staff/refunds", response_model=list[StaffRefundOut])
async def staff_open_refunds(
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    checkout: Annotated[CheckoutService, Depends(checkout_service)],
) -> list[StaffRefundOut]:
    if ctx.organization_id is None:
        raise AppError("WORKSPACE_REQUIRED", "An active organization is required", 409)
    return [StaffRefundOut(**r) for r in await checkout.staff_open_refunds(ctx)]


@router.post("/refunds/{refund_id}/approve", response_model=RefundOut)
async def approve_refund(
    refund_id: UUID,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[PaymentService, Depends(payment_service)],
    checkout: Annotated[CheckoutService, Depends(checkout_service)],
) -> RefundOut:
    label = await checkout.staff_refund(ctx, refund_id)
    row = await svc.approve_refund(ctx, refund_id, organization_id=label)
    return _refund_out(row)


@router.post("/refunds/{refund_id}/sandbox-complete", response_model=RefundOut)
async def sandbox_complete_refund(
    refund_id: UUID,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    payments: Annotated[PaymentService, Depends(payment_service)],
    checkout: Annotated[CheckoutService, Depends(checkout_service)],
) -> RefundOut:
    label = await checkout.staff_refund(ctx, refund_id)
    row = await payments.complete_sandbox_refund(ctx, refund_id, organization_id=label)
    await checkout.apply_completed_refund(ctx, row)
    return _refund_out(row)


# --- Price proposals from the artist Studio (D-AUDIO-11, D-AUDIO-15) -----------------------------


class ProposalQueueOut(BaseModel):
    id: UUID
    release_id: UUID
    release_title: str
    release_status: str
    subject_type: str
    subject_id: UUID
    subject_title: str
    audience: str
    amount_minor: int
    currency_code: str
    open_price: bool = False
    note: str | None
    status: str
    decision_note: str | None
    created_at: datetime


class ProposalDecisionIn(BaseModel):
    decision: str = Field(pattern="^(accept|counter)$")
    note: str | None = Field(default=None, max_length=500)


@router.get("/offer-proposals", response_model=list[ProposalQueueOut])
async def list_offer_proposals(
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CatalogCommerceService, Depends(catalog_commerce_service)],
    status: str | None = Query(default="PROPOSED", pattern="^(PROPOSED|ACCEPTED|COUNTERED|WITHDRAWN)$"),
) -> list[ProposalQueueOut]:
    return [ProposalQueueOut(**row) for row in await svc.list_proposals(ctx, status=status)]


@router.post("/offer-proposals/{proposal_id}/decision", response_model=ProposalQueueOut)
async def decide_offer_proposal(
    proposal_id: UUID,
    body: ProposalDecisionIn,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CatalogCommerceService, Depends(catalog_commerce_service)],
) -> ProposalQueueOut:
    proposal = await svc.decide_proposal(ctx, proposal_id, decision=body.decision, note=body.note)
    rows = await svc.list_proposals(ctx, status=None, proposal_id=proposal.id)
    return ProposalQueueOut(**rows[0])


# --- Pre-sales (owner, 2026-10-25, D-PRESALE-01) ----------------------------------------------


class PresaleRowIn(BaseModel):
    email: EmailStr
    buyer_name: str | None = Field(default=None, max_length=MAX_NAME_LENGTH)
    amount_minor: int = Field(ge=0)  # 0 = a gift (owner, 2026-10-25): counts as a sale, no money
    currency_code: str = Field(default="BDT", min_length=3, max_length=3)
    paid_on: date | None = None
    # From the sheet (owner, 2026-10-27): staff with customer access only.
    phone: str | None = Field(default=None, max_length=64)
    address: str | None = Field(default=None, max_length=1000)


class PresaleUploadIn(BaseModel):
    product_id: UUID
    rows: list[PresaleRowIn] = Field(min_length=1, max_length=MAX_ROWS_PER_UPLOAD)


class PresaleUploadOut(BaseModel):
    added: int
    skipped: list[str]
    claimed_now: int
    # Already-listed buyers whose missing phone or address was filled in from this upload.
    contact_filled: int = 0


class PresaleOut(BaseModel):
    id: UUID
    email: str
    buyer_name: str | None
    amount_minor: int
    currency_code: str
    paid_on: date | None
    status: str
    claimed_at: datetime | None
    order_id: UUID | None
    phone: str | None = None
    address: str | None = None


class PresaleTotalsOut(BaseModel):
    buyers: int
    claimed: int
    amount_minor: int
    claimed_amount_minor: int


class PresaleListOut(BaseModel):
    product_id: UUID
    items: list[PresaleOut]
    totals: dict[str, PresaleTotalsOut]


class CustomerPresaleOut(BaseModel):
    product: str | None
    amount_minor: int
    currency_code: str
    paid_on: date | None
    status: str


class CustomerPaymentOut(BaseModel):
    """One order and how its payment stands (D-CUSTOMERS-02)."""

    order_id: UUID
    # PAID, REFUNDED, WAITING (sent, not checked yet), REJECTED, EXPIRED or NOT_SENT.
    status: str
    items: list[str]
    amount_minor: int
    currency_code: str
    # What the buyer typed when paying (Bangla QR), if they sent a payment.
    transaction_ref: str | None
    paid_from: str | None
    paid_with: str | None
    decision_note: str | None
    at: datetime


class CustomerOut(BaseModel):
    key: str
    # The person's own picture, else their act's approved one; a signed link (owner, 2026-11-27).
    picture_url: str | None = None
    name: str | None
    email: str | None
    phone: str | None
    address: str | None
    user_id: UUID | None
    account_status: str | None
    email_verified: bool
    joined_at: datetime | None
    orders: int
    spent: dict[str, int]
    last_order_at: datetime | None
    presales: list[CustomerPresaleOut]
    # "WEBSITE" (has a Corner Room account) and/or "PRESALE" (paid before launch).
    sources: list[str]
    # D-CUSTOMERS-02: artist and band names the account manages; "fan", "artist", "staff".
    manages: list[str] = []
    account_types: list[str] = []
    # The most telling status across their orders (PAID first); null when they never ordered.
    payment_status: str | None = None
    payments: list[CustomerPaymentOut] = []
    # What they did last and when (owner, 2026-11-27): CHECKOUT_OPENED, PAYMENT_SENT, PAID,
    # PAYMENT_REJECTED, CHECKOUT_EXPIRED, REFUNDED, SIGNED_UP or PRESALE_PAID. The list is newest first.
    last_activity: str | None = None
    last_activity_at: datetime | None = None
    last_activity_items: list[str] = []


class CustomerListOut(BaseModel):
    items: list[CustomerOut]
    total: int
    truncated: bool
    presale_buyers: int
    website_customers: int


@router.get("/staff/customers", response_model=CustomerListOut)
async def staff_customers(
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CustomerService, Depends(customer_service)],
    q: str | None = Query(default=None, max_length=200),
    profile_kind: str | None = Query(default=None, pattern="^(artist|band)$"),
    profile_id: UUID | None = None,
    scope: str | None = Query(default=None, pattern="^(track|release|event)$"),
    scope_id: UUID | None = None,
) -> CustomerListOut:
    """All customers (website accounts and pre-sale buyers), for admins and finance staff
    (owner, 2026-10-27, D-CUSTOMERS-01). Filter to one artist's or band's buyers, or to one
    song's, release's or event's buyers."""
    data = await svc.list_customers(
        ctx, q=q, profile_kind=profile_kind, profile_id=profile_id, scope=scope, scope_id=scope_id
    )
    return CustomerListOut(**data)


class ProfileActOut(BaseModel):
    id: UUID
    name: str
    picture_url: str | None


class ProfilePersonOut(BaseModel):
    key: str
    picture_url: str | None = None
    # The artists and bands this account runs, with their approved pictures.
    acts: list[ProfileActOut] = []
    user_id: UUID | None
    name: str | None
    email: str | None
    phone: str | None
    address: str | None
    account_status: str | None
    email_verified: bool
    verified_at: datetime | None
    joined_at: datetime | None
    account_types: list[str]
    manages: list[str]
    sources: list[str]
    # PASSWORD and any linked sign-in (GOOGLE).
    sign_in_methods: list[str]
    locale: str | None
    security_locked: bool


class ProfileSummaryOut(BaseModel):
    """Counted and added up by the server; the page only formats them."""

    spent: dict[str, int]
    refunded: dict[str, int]
    credit: dict[str, int]
    payment_status: str | None
    orders_paid: int
    waiting: int
    rejected: int
    unfinished: int
    refunds: int
    owned: int
    listens: int
    follows: int
    gifts_given: int
    gifts_received: int
    presales: int
    last_seen_at: datetime | None
    last_activity_at: datetime | None


class ProfileMomentOut(BaseModel):
    at: datetime
    # SIGNED_UP, EMAIL_VERIFIED, CHECKOUT_OPENED, PAYMENT_SENT, PAID, PAYMENT_REJECTED,
    # CHECKOUT_EXPIRED, REFUND, PRESALE_PAID, PRESALE_CLAIMED, LISTENED, FOLLOWED, GIFT_GIVEN,
    # GIFT_RECEIVED, EMAIL_FROM_ACT or ACCOUNT_ACTION (title is then the recorded action).
    kind: str
    title: str
    detail: str | None = None
    amount_minor: int | None = None
    currency_code: str | None = None
    order_id: UUID | None = None
    count: int | None = None


class ProfileOrderItemOut(BaseModel):
    name: str
    kind: str
    quantity: int
    amount_minor: int
    currency_code: str


class ProfileSubmissionOut(BaseModel):
    status: str
    transaction_ref: str
    paid_from: str
    paid_with: str
    sent_at: datetime
    decided_at: datetime | None
    decision_note: str | None


class ProfileRefundOut(BaseModel):
    status: str
    amount_minor: int
    currency_code: str
    reason_code: str
    requested_at: datetime


class ProfileOrderOut(BaseModel):
    order_id: UUID
    status: str
    order_status: str
    purpose: str
    is_presale: bool
    is_gift: bool
    is_music_gift: bool
    paid_with_credit_minor: int
    amount_minor: int
    currency_code: str
    created_at: datetime
    updated_at: datetime | None
    items: list[ProfileOrderItemOut]
    submissions: list[ProfileSubmissionOut]
    refunds: list[ProfileRefundOut]
    delivery_address: str | None


class ProfilePresaleOut(BaseModel):
    product: str | None
    amount_minor: int
    currency_code: str
    paid_on: date | None
    status: str
    claimed_at: datetime | None
    listed_at: datetime


class ProfileOwnedOut(BaseModel):
    title: str
    kind: str
    status: str
    source: str | None
    since: datetime


class ProfileSongOut(BaseModel):
    title: str
    listens: int
    last_at: datetime | None


class ProfileFollowOut(BaseModel):
    name: str
    picture_url: str | None = None
    kind: str
    since: datetime
    active: bool


class ProfileGiftGivenOut(BaseModel):
    music: str
    status: str
    people: int
    people_states: list[str]
    amount_minor: int
    currency_code: str
    at: datetime


class ProfileGiftReceivedOut(BaseModel):
    music: str | None
    from_: str | None = Field(default=None, alias="from", serialization_alias="from")
    from_picture_url: str | None = None
    kind: str
    status: str
    at: datetime

    model_config = {"populate_by_name": True}


class ProfileEmailOut(BaseModel):
    from_name: str
    from_picture_url: str | None = None
    subject: str
    kind: str
    status: str
    at: datetime


class ProfileSignInOut(BaseModel):
    signed_in_at: datetime
    last_used_at: datetime | None
    device: str | None
    active: bool


class CustomerProfileOut(BaseModel):
    person: ProfilePersonOut
    summary: ProfileSummaryOut
    timeline: list[ProfileMomentOut]
    timeline_truncated: bool
    orders: list[ProfileOrderOut]
    presales: list[ProfilePresaleOut]
    library: list[ProfileOwnedOut]
    top_songs: list[ProfileSongOut]
    follows: list[ProfileFollowOut]
    gifts_given: list[ProfileGiftGivenOut]
    gifts_received: list[ProfileGiftReceivedOut]
    emails: list[ProfileEmailOut]
    sign_ins: list[ProfileSignInOut]


@router.get("/staff/customers/{key}", response_model=CustomerProfileOut, response_model_by_alias=True)
async def staff_customer_profile(
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CustomerProfileService, Depends(customer_profile_service)],
    key: str = Path(max_length=80, pattern=r"^(presale-)?[0-9a-fA-F-]{36}$"),
) -> CustomerProfileOut:
    """One person's whole story with Corner Room, for the same staff as the list (owner,
    2026-11-27, D-CUSTOMERS-03): orders and payments, music owned, listening, follows, gifts,
    emails from acts, sign-ins and their own account actions. Audited; read only."""
    return CustomerProfileOut.model_validate(await svc.profile(ctx, key))


class AudienceMusicOut(BaseModel):
    kind: str
    id: UUID
    title: str
    songs: int
    release_ids: list[UUID]
    act_id: UUID | None
    act_name: str | None


class AudienceSummaryOut(BaseModel):
    """Counted by the server (D-AUDIENCE-01); counts only, never money."""

    people: int
    listeners: int
    listens: int
    listened_ms: int
    owners: int
    buyers: int
    gift_givers: int
    unfinished: int
    liked: int
    in_playlists: int
    follow_act: int


class AudienceDayOut(BaseModel):
    day: date
    listens: int
    buys: int


class AudiencePersonOut(BaseModel):
    key: str
    user_id: UUID
    name: str | None
    email: str | None
    picture_url: str | None
    account_types: list[str]
    listens: int
    listened_ms: int
    first_listen_at: datetime | None
    last_listen_at: datetime | None
    owns: bool
    # BOUGHT, PRESALE, GIFT (from a fan), MUSIC_GIFT (from the act), CREDIT or STAFF.
    how: str | None
    owned_since: datetime | None
    paid_orders: int
    bought_for_self: bool
    spent: dict[str, int]
    unfinished: int
    gifts_given: int
    gift_received: bool
    liked: bool
    saved: bool
    playlists: int
    follows_act: bool
    # LISTENED, OWNS, BOUGHT, GAVE_GIFT, LIKED, SAVED, IN_PLAYLIST, FOLLOWS_ACT.
    touchpoints: list[str]
    last_activity_at: datetime | None


class MusicAudienceOut(BaseModel):
    music: AudienceMusicOut
    summary: AudienceSummaryOut
    daily: list[AudienceDayOut]
    days: int
    people: list[AudiencePersonOut]
    truncated: bool


@router.get("/staff/audience/{kind}/{music_id}", response_model=MusicAudienceOut)
async def staff_music_audience(
    music_id: UUID,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[MusicAudienceService, Depends(music_audience_service)],
    kind: str = Path(pattern="^(track|release)$"),
) -> MusicAudienceOut:
    """Everyone who touched one song or release, with what they did, for the same staff as
    Customers and users (owner, 2026-11-29, D-AUDIENCE-01). Audited; read only."""
    return MusicAudienceOut.model_validate(await svc.audience(ctx, kind=kind, music_id=music_id))


class FollowerOut(BaseModel):
    user_id: UUID
    picture_url: str | None = None
    name: str | None
    email: str | None
    phone: str | None
    followed_at: datetime | None


class FollowerListOut(BaseModel):
    items: list[FollowerOut]
    total: int


@router.get("/staff/followers", response_model=FollowerListOut)
async def staff_followers(
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[CustomerService, Depends(customer_service)],
    kind: str = Query(pattern="^(artist|band)$"),
    target_id: UUID = Query(),
) -> FollowerListOut:
    """Followers of an artist or band, for admins and finance staff (owner, 2026-10-27)."""
    return FollowerListOut(**await svc.list_followers(ctx, kind=kind, target_id=target_id))


@router.get("/staff/presales", response_model=PresaleListOut)
async def staff_presales(
    product_id: UUID,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[PresaleService, Depends(presale_service)],
) -> PresaleListOut:
    """A song's or release's pre-sale list: who paid before launch and who has claimed it."""
    data = await svc.list_for_product(ctx, product_id)
    return PresaleListOut(
        product_id=data["product_id"],
        items=[PresaleOut.model_validate(row, from_attributes=True) for row in data["items"]],
        totals={code: PresaleTotalsOut(**t) for code, t in data["totals"].items()},
    )


@router.post("/staff/presales", response_model=PresaleUploadOut, status_code=201)
async def upload_presales(
    body: PresaleUploadIn,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[PresaleService, Depends(presale_service)],
) -> PresaleUploadOut:
    """Add buyers who paid before launch. Already-listed emails are skipped, so re-uploading is safe;
    buyers with a verified account get the song at once, everyone else when they verify."""
    result = await svc.upload(ctx, product_id=body.product_id, rows=[row.model_dump() for row in body.rows])
    return PresaleUploadOut(**result)


@router.post("/staff/presales/{presale_id}/cancel", response_model=PresaleOut)
async def cancel_presale(
    presale_id: UUID,
    ctx: Annotated[AuthContext, Depends(get_auth_context)],
    svc: Annotated[PresaleService, Depends(presale_service)],
) -> PresaleOut:
    """Remove a mistaken row that is still waiting (a claimed pre-sale is refunded like any order)."""
    return PresaleOut.model_validate(await svc.cancel(ctx, presale_id), from_attributes=True)
