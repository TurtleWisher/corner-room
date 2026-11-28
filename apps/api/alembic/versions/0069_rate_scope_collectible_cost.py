"""Royalty settings for chosen music, and a collectible cost. Additive only.

Revision ID: 0069_rate_scope_collectible_cost
Revises: 0068_staff_accounts_royalty_rates
Create Date: 2026-11-29

Owner, 2026-11-29 (D-ROYALTY-RATE-02): a royalty setting is for all of an act's music or for one
release or one song. A song uses its own setting, else its release's, else the act's. Each setting
can carry a collectible cost set by staff: it comes off the artist's earning, only on sales that
earn the act's collectible (a gift recipient row with that order), and an earning never goes
below 0. Existing rows are the act's "all music" settings.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0069_rate_scope_collectible_cost"
down_revision: Union[str, Sequence[str], None] = "0068_staff_accounts_royalty_rates"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ZERO = "'00000000-0000-0000-0000-000000000000'::uuid"


def upgrade() -> None:
    op.add_column(
        "artist_rates",
        sa.Column("scope_type", sa.String(8), nullable=False, server_default="ALL"),
        schema="royalties",
    )
    op.add_column("artist_rates", sa.Column("scope_id", sa.Uuid(), nullable=True), schema="royalties")
    op.add_column(
        "artist_rates", sa.Column("collectible_cost_minor", sa.BigInteger(), nullable=True), schema="royalties"
    )
    op.add_column("artist_rates", sa.Column("cost_currency", sa.String(3), nullable=True), schema="royalties")
    op.create_check_constraint(
        "ck_artist_rates_scope_type", "artist_rates", "scope_type IN ('ALL','RELEASE','TRACK')", schema="royalties"
    )
    op.create_check_constraint(
        "ck_artist_rates_scope_pair", "artist_rates", "(scope_type = 'ALL') = (scope_id IS NULL)", schema="royalties"
    )
    op.create_check_constraint(
        "ck_artist_rates_cost",
        "artist_rates",
        "(collectible_cost_minor IS NULL) = (cost_currency IS NULL) AND "
        "(collectible_cost_minor IS NULL OR collectible_cost_minor >= 0)",
        schema="royalties",
    )
    op.drop_index("uq_artist_rates_current", table_name="artist_rates", schema="royalties")
    # At most one current setting per act and scope.
    op.execute(
        "CREATE UNIQUE INDEX uq_artist_rates_current_scope ON royalties.artist_rates "
        f"(artist_id, scope_type, COALESCE(scope_id, {ZERO})) WHERE effective_to IS NULL"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS royalties.uq_artist_rates_current_scope")
    op.execute("DELETE FROM royalties.artist_rates WHERE scope_type <> 'ALL'")
    op.create_index(
        "uq_artist_rates_current",
        "artist_rates",
        ["artist_id"],
        unique=True,
        schema="royalties",
        postgresql_where=sa.text("effective_to IS NULL"),
    )
    op.drop_constraint("ck_artist_rates_cost", "artist_rates", schema="royalties")
    op.drop_constraint("ck_artist_rates_scope_pair", "artist_rates", schema="royalties")
    op.drop_constraint("ck_artist_rates_scope_type", "artist_rates", schema="royalties")
    op.drop_column("artist_rates", "cost_currency", schema="royalties")
    op.drop_column("artist_rates", "collectible_cost_minor", schema="royalties")
    op.drop_column("artist_rates", "scope_id", schema="royalties")
    op.drop_column("artist_rates", "scope_type", schema="royalties")
