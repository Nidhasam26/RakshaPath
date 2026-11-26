"""Add trip shares table, spatial location columns, and composite indexes

Revision ID: 0005_trip_shares_and_spatial
Revises: 0004_trips_notifications
Create Date: 2026-11-22 10:10:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID
import geoalchemy2


# revision identifiers, used by Alembic.
revision: str = '0005_trip_shares_and_spatial'
down_revision: Union[str, None] = '0004_trips_notifications'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. Dedicated trip_shares table: token stored hashed, expiry, revoked flag
    op.create_table(
        'trip_shares',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('trip_id', UUID(as_uuid=True), sa.ForeignKey('trips.id', ondelete='CASCADE'), nullable=False),
        sa.Column('token_hash', sa.String(length=64), nullable=False),
        sa.Column('expires_at', sa.DateTime(), nullable=False),
        sa.Column('is_revoked', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('created_at', sa.DateTime(), nullable=False),
    )
    # Index: share links by token hash
    op.create_index('idx_trip_shares_token_hash', 'trip_shares', ['token_hash'], unique=True)
    op.create_index('idx_trip_shares_trip_id', 'trip_shares', ['trip_id'])

    # 2. Add spatial location and deviation fields to trips
    op.add_column('trips', sa.Column('last_known_location', geoalchemy2.Geometry(geometry_type='POINT', srid=4326, spatial_index=False), nullable=True))
    op.add_column('trips', sa.Column('is_deviated', sa.Boolean(), nullable=False, server_default=sa.text('false')))
    op.add_column('trips', sa.Column('deviation_meters', sa.Float(), nullable=False, server_default='0.0'))
    op.add_column('trips', sa.Column('last_updated_at', sa.DateTime(), nullable=True))

    # Index: trips by user and status
    op.create_index('idx_trips_user_status', 'trips', ['user_id', 'status'])
    op.create_index('idx_trips_last_known_location', 'trips', ['last_known_location'], postgresql_using='gist')

    # 3. Add PostGIS geometry location to trip_locations
    op.add_column('trip_locations', sa.Column('location', geoalchemy2.Geometry(geometry_type='POINT', srid=4326, spatial_index=False), nullable=True))
    op.create_index('idx_trip_locations_location', 'trip_locations', ['location'], postgresql_using='gist')

    # 4. Composite index: notifications by user and read state
    op.create_index('idx_notifications_user_is_read', 'notifications', ['user_id', 'is_read'])


def downgrade() -> None:
    op.drop_index('idx_notifications_user_is_read', table_name='notifications')
    op.drop_index('idx_trip_locations_location', table_name='trip_locations', postgresql_using='gist')
    op.drop_column('trip_locations', 'location')
    op.drop_index('idx_trips_last_known_location', table_name='trips', postgresql_using='gist')
    op.drop_index('idx_trips_user_status', table_name='trips')
    op.drop_column('trips', 'last_updated_at')
    op.drop_column('trips', 'deviation_meters')
    op.drop_column('trips', 'is_deviated')
    op.drop_column('trips', 'last_known_location')
    op.drop_index('idx_trip_shares_trip_id', table_name='trip_shares')
    op.drop_index('idx_trip_shares_token_hash', table_name='trip_shares')
    op.drop_table('trip_shares')
