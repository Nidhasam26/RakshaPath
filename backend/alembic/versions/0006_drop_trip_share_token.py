"""drop trip share_token duplicate columns

Revision ID: 0006_drop_trip_share_token
Revises: 0005_trip_shares_and_spatial
Create Date: 2026-11-22 22:30:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = '0006_drop_trip_share_token'
down_revision = '0005_trip_shares_and_spatial'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Drop legacy duplicate direct sharing columns from trips table
    # Raw tokens must never be stored in the database; tokens are stored hashed in trip_shares
    op.execute("DROP INDEX IF EXISTS ix_trips_share_token;")
    op.execute("ALTER TABLE trips DROP COLUMN IF EXISTS share_token;")
    op.execute("ALTER TABLE trips DROP COLUMN IF EXISTS share_expires_at;")


def downgrade() -> None:
    op.add_column('trips', sa.Column('share_token', sa.VARCHAR(length=128), nullable=True))
    op.add_column('trips', sa.Column('share_expires_at', sa.TIMESTAMP(), nullable=True))
    op.create_index('ix_trips_share_token', 'trips', ['share_token'], unique=True)
