"""Add trip sharing, paused status, and notifications system

Revision ID: 0004_trips_notifications
Revises: 0003_widen_hazard_id
Create Date: 2026-11-22 09:20:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID


# revision identifiers, used by Alembic.
revision: str = '0004_trips_notifications'
down_revision: Union[str, None] = '0003_widen_hazard_id'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. Update check constraint on trips.status to allow 'paused'
    try:
        op.drop_constraint('check_trip_status', 'trips', type_='check')
    except Exception:
        pass
    op.create_check_constraint(
        'check_trip_status',
        'trips',
        "status IN ('active', 'paused', 'completed', 'cancelled')",
    )

    # 2. Add destination and sharing columns to trips
    op.add_column('trips', sa.Column('destination_lat', sa.Float(), nullable=True))
    op.add_column('trips', sa.Column('destination_lng', sa.Float(), nullable=True))
    op.add_column('trips', sa.Column('destination_name', sa.String(length=255), nullable=True))
    op.add_column('trips', sa.Column('share_token', sa.String(length=128), nullable=True))
    op.add_column('trips', sa.Column('share_expires_at', sa.DateTime(), nullable=True))

    op.create_index('idx_trips_share_token', 'trips', ['share_token'], unique=True)

    # 3. Create notifications table for in-app and push notification tracking
    op.create_table(
        'notifications',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('trip_id', UUID(as_uuid=True), sa.ForeignKey('trips.id', ondelete='SET NULL'), nullable=True),
        sa.Column('title', sa.String(length=255), nullable=False),
        sa.Column('message', sa.Text(), nullable=False),
        sa.Column('type', sa.String(length=64), nullable=False, server_default='hazard_ahead'),
        sa.Column('data', sa.Text(), nullable=True),
        sa.Column('is_read', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('created_at', sa.DateTime(), nullable=False),
    )
    op.create_index('idx_notifications_user_id', 'notifications', ['user_id'])
    op.create_index('idx_notifications_trip_id', 'notifications', ['trip_id'])
    op.create_index('idx_notifications_is_read', 'notifications', ['is_read'])
    op.create_index('idx_notifications_created_at', 'notifications', ['created_at'])

    # 4. Create notification_preferences table
    op.create_table(
        'notification_preferences',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('hazard_alerts', sa.Boolean(), nullable=False, server_default=sa.text('true')),
        sa.Column('route_deviation_alerts', sa.Boolean(), nullable=False, server_default=sa.text('true')),
        sa.Column('missed_update_alerts', sa.Boolean(), nullable=False, server_default=sa.text('true')),
        sa.Column('push_enabled', sa.Boolean(), nullable=False, server_default=sa.text('true')),
        sa.Column('sms_enabled', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
    )
    op.create_index('idx_notification_preferences_user_id', 'notification_preferences', ['user_id'], unique=True)


def downgrade() -> None:
    op.drop_table('notification_preferences')
    op.drop_table('notifications')
    op.drop_index('idx_trips_share_token', table_name='trips')
    op.drop_column('trips', 'share_expires_at')
    op.drop_column('trips', 'share_token')
    op.drop_column('trips', 'destination_name')
    op.drop_column('trips', 'destination_lng')
    op.drop_column('trips', 'destination_lat')
    try:
        op.drop_constraint('check_trip_status', 'trips', type_='check')
    except Exception:
        pass
    op.create_check_constraint(
        'check_trip_status',
        'trips',
        "status IN ('active', 'completed', 'cancelled')",
    )
