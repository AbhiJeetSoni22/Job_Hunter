"""Optional calendar dates for personal application tracking."""

import sqlalchemy as sa

from alembic import op

revision = "f6a7b8c9d0e1"
down_revision = "e5f6a7b8c9d0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Leave previous applications undated: updated_at can reflect edits or scoring.
    op.add_column("user_jobs", sa.Column("applied_on", sa.Date(), nullable=True))
    op.add_column("user_jobs", sa.Column("next_follow_up_on", sa.Date(), nullable=True))
    op.create_index(
        "ix_user_jobs_follow_up", "user_jobs", ["user_id", "next_follow_up_on"],
        postgresql_where=sa.text("next_follow_up_on IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_user_jobs_follow_up", table_name="user_jobs")
    op.drop_column("user_jobs", "next_follow_up_on")
    op.drop_column("user_jobs", "applied_on")
