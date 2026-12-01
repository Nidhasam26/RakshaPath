"""Add live_location_shares table for independent live location sharing

Revision ID: 0010_live_location_shares
Revises: 0009_family_and_accounts
Create Date: 2026-11-28 18:40:00.000000

"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID
from geoalchemy2 import Geometry

# revision identifiers, used by Alembic.
revision = '0010_live_location_shares'
down_revision = '0009_family_and_accounts'
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if 'live_location_shares' not in existing_tables:
        op.create_table(
            'live_location_shares',
            sa.Column('id', UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column('user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
            sa.Column('token_hash', sa.String(length=64), nullable=False),
            sa.Column('expires_at', sa.DateTime(), nullable=False),
            sa.Column('is_revoked', sa.Boolean(), nullable=False, server_default=sa.text('false')),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column('current_lat', sa.Float(), nullable=True),
            sa.Column('current_lng', sa.Float(), nullable=True),
            sa.Column('accuracy_m', sa.Float(), nullable=True),
            sa.Column('speed_mps', sa.Float(), nullable=True),
            sa.Column('last_updated_at', sa.DateTime(), nullable=True),
            sa.Column('current_location', Geometry(geometry_type='POINT', srid=4326), nullable=True),
        )
        op.create_index('ix_live_location_shares_user_id', 'live_location_shares', ['user_id'])
        op.create_index('ix_live_location_shares_token_hash', 'live_location_shares', ['token_hash'], unique=True)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if 'live_location_shares' in existing_tables:
        op.drop_table('live_location_shares')
