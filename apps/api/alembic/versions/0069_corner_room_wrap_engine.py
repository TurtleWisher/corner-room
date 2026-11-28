"""Corner Room's own Wrap and the engine that builds it. Additive only.

Revision ID: 0069_corner_room_wrap_engine
Revises: 0068_staff_accounts_royalty_rates
Create Date: 2026-11-29

Owner, 2026-11-29 (D-WRAP-02): besides each listener's own Wrap, Corner Room gets a Wrap of its own,
seen from the platform's side, like a yearly wrapped a music service publishes about itself. A
platform admin picks a start and end date and generates it; an engine counts everything that
happened on Corner Room in that period (listening, music bought, new music, events, gifts, new
listeners) and keeps the result. It is featured on Corner Room until an admin removes it or until a
time they set; then they can generate another. Counts only: never money and never anyone named
except acts and their music.

- `analytics.platform_wraps`: one Corner Room Wrap: the period, its look and cards, the kept
  numbers and the engine's checks, the build state (QUEUED, BUILDING, IDLE, FAILED), whether it
  builds by itself when the period ends and features itself once built, and whether it is featured
  now (at most one at a time, by a partial unique index).
- `analytics.platform_wrap_counts`: opens, finishes and link shares per Wrap and Dhaka day.
- `ix_listens_listen_day` on `streaming.listens`: the engine reads listens by day across everyone.
  Built CONCURRENTLY so listening is never blocked while it is made.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0069_corner_room_wrap_engine"
down_revision: Union[str, Sequence[str], None] = "0068_staff_accounts_royalty_rates"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

UUID = postgresql.UUID(as_uuid=True)
JSONB = postgresql.JSONB()
S = "analytics"


def upgrade() -> None:
    op.create_table(
        "platform_wraps",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("ends_on", sa.Date(), nullable=False),
        sa.Column("settings", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("stats", JSONB, nullable=True),
        sa.Column("checks", JSONB, nullable=True),
        sa.Column("built_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("build_ms", sa.Integer(), nullable=True),
        sa.Column("complete", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("build_state", sa.String(16), nullable=False, server_default="IDLE"),
        sa.Column("build_asked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("build_started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("build_attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("build_error", sa.String(64), nullable=True),
        sa.Column("auto_build", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("auto_feature", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("featured", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("featured_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("feature_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", UUID, nullable=True),
        sa.Column("updated_by", UUID, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("ends_on >= starts_on", name="ck_platform_wraps_period"),
        sa.CheckConstraint("build_state IN ('IDLE','QUEUED','BUILDING','FAILED')", name="ck_platform_wraps_build_state"),
        sa.CheckConstraint("NOT featured OR stats IS NOT NULL", name="ck_platform_wraps_featured_built"),
        schema=S,
    )
    op.create_index("ix_platform_wraps_build_state", "platform_wraps", ["build_state"], schema=S)
    op.create_index(
        "uq_platform_wraps_one_featured",
        "platform_wraps",
        ["featured"],
        unique=True,
        schema=S,
        postgresql_where=sa.text("featured AND deleted_at IS NULL"),
    )

    op.create_table(
        "platform_wrap_counts",
        sa.Column("id", UUID, primary_key=True),
        sa.Column("wrap_id", UUID, sa.ForeignKey("analytics.platform_wraps.id", ondelete="CASCADE"), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False, server_default="0"),
        sa.CheckConstraint("count >= 0", name="ck_platform_wrap_counts_count"),
        sa.UniqueConstraint("wrap_id", "day", "kind", name="uq_platform_wrap_counts_wrap_day_kind"),
        schema=S,
    )

    with op.get_context().autocommit_block():
        op.create_index(
            "ix_listens_listen_day",
            "listens",
            ["listen_day"],
            schema="streaming",
            postgresql_concurrently=True,
            if_not_exists=True,
        )


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.drop_index("ix_listens_listen_day", table_name="listens", schema="streaming", postgresql_concurrently=True, if_exists=True)
    op.drop_table("platform_wrap_counts", schema=S)
    op.drop_index("uq_platform_wraps_one_featured", table_name="platform_wraps", schema=S)
    op.drop_index("ix_platform_wraps_build_state", table_name="platform_wraps", schema=S)
    op.drop_table("platform_wraps", schema=S)
