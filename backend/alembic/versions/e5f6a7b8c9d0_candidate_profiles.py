"""Add optional, user-owned candidate profiles."""

import sqlalchemy as sa

from alembic import op

revision = "e5f6a7b8c9d0"
down_revision = "d4e5f6a7b8c9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "candidate_profiles",
        sa.Column("user_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("work_country", sa.String(2)),
        sa.Column("open_to_relocation", sa.Boolean()),
        sa.Column("graduation_month", sa.Date()),
        sa.Column("available_from", sa.Date()),
        sa.Column("available_until", sa.Date()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("available_until >= available_from", name="ck_profile_dates"),
    )


def downgrade() -> None:
    op.drop_table("candidate_profiles")
