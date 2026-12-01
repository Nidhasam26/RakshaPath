"""Add safety mode sessions, check-ins, and safety mode events

Revision ID: 0012_safety_mode
Revises: 0011_police_timeline
Create Date: 2026-11-28 22:55:00.000000

"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

# revision identifiers, used by Alembic.
revision = '0012_safety_mode'
down_revision = '0011_police_timeline'
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    # 1. Create safety_mode_sessions
    if 'safety_mode_sessions' not in existing_tables:
        op.create_table(
            'safety_mode_sessions',
            sa.Column('id', UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column('user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
            sa.Column('status', sa.String(32), nullable=False, server_default='active'),
            sa.Column('check_in_interval_minutes', sa.Integer(), nullable=False, server_default='15'),
            sa.Column('grace_period_minutes', sa.Integer(), nullable=False, server_default='5'),
            sa.Column('escalation_enabled', sa.Boolean(), nullable=False, server_default='true'),
            sa.Column('escalation_contacts_json', sa.Text(), nullable=True),
            sa.Column('share_live_location', sa.Boolean(), nullable=False, server_default='false'),
            sa.Column('live_share_id', UUID(as_uuid=True), sa.ForeignKey('live_location_shares.id', ondelete='SET NULL'), nullable=True),
            sa.Column('trip_id', UUID(as_uuid=True), sa.ForeignKey('trips.id', ondelete='SET NULL'), nullable=True),
            sa.Column('last_lat', sa.Float(), nullable=True),
            sa.Column('last_lng', sa.Float(), nullable=True),
            sa.Column('last_accuracy_m', sa.Float(), nullable=True),
            sa.Column('last_speed_mps', sa.Float(), nullable=True),
            sa.Column('last_location_updated_at', sa.DateTime(), nullable=True),
            sa.Column('started_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column('ended_at', sa.DateTime(), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column('updated_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint("status IN ('active', 'stopping', 'completed')", name='check_safety_session_status'),
            sa.CheckConstraint("check_in_interval_minutes >= 1", name='check_safety_interval_positive'),
            sa.CheckConstraint("grace_period_minutes >= 1", name='check_safety_grace_positive'),
        )
        op.create_index('ix_safety_mode_sessions_user_id', 'safety_mode_sessions', ['user_id'])
        op.create_index('ix_safety_mode_sessions_status', 'safety_mode_sessions', ['status'])
        op.create_index('ix_safety_mode_sessions_trip_id', 'safety_mode_sessions', ['trip_id'])

    # 2. Create safety_check_ins
    if 'safety_check_ins' not in existing_tables:
        op.create_table(
            'safety_check_ins',
            sa.Column('id', UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column('session_id', UUID(as_uuid=True), sa.ForeignKey('safety_mode_sessions.id', ondelete='CASCADE'), nullable=False),
            sa.Column('user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
            sa.Column('sequence', sa.Integer(), nullable=False, server_default='1'),
            sa.Column('interval_minutes', sa.Integer(), nullable=False),
            sa.Column('grace_minutes', sa.Integer(), nullable=False),
            sa.Column('deadline', sa.DateTime(), nullable=False),
            sa.Column('grace_deadline', sa.DateTime(), nullable=False),
            sa.Column('status', sa.String(32), nullable=False, server_default='pending'),
            sa.Column('confirmed_at', sa.DateTime(), nullable=True),
            sa.Column('escalated_at', sa.DateTime(), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.CheckConstraint(
                "status IN ('pending', 'due', 'in_grace_period', 'confirmed', 'missed', 'escalated', 'cancelled')",
                name='check_check_in_status',
            ),
        )
        op.create_index('ix_safety_check_ins_session_id', 'safety_check_ins', ['session_id'])
        op.create_index('ix_safety_check_ins_user_id', 'safety_check_ins', ['user_id'])
        op.create_index('ix_safety_check_ins_status', 'safety_check_ins', ['status'])
        op.create_index('ix_safety_check_ins_deadline', 'safety_check_ins', ['deadline'])
        op.create_index('ix_safety_check_ins_grace_deadline', 'safety_check_ins', ['grace_deadline'])

    # 3. Create safety_mode_events
    if 'safety_mode_events' not in existing_tables:
        op.create_table(
            'safety_mode_events',
            sa.Column('id', UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column('session_id', UUID(as_uuid=True), sa.ForeignKey('safety_mode_sessions.id', ondelete='CASCADE'), nullable=False),
            sa.Column('user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
            sa.Column('event_type', sa.String(64), nullable=False),
            sa.Column('details', sa.Text(), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index('ix_safety_mode_events_session_id', 'safety_mode_events', ['session_id'])
        op.create_index('ix_safety_mode_events_user_id', 'safety_mode_events', ['user_id'])
        op.create_index('ix_safety_mode_events_event_type', 'safety_mode_events', ['event_type'])
        op.create_index('ix_safety_mode_events_created_at', 'safety_mode_events', ['created_at'])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if 'safety_mode_events' in existing_tables:
        op.drop_table('safety_mode_events')
    if 'safety_check_ins' in existing_tables:
        op.drop_table('safety_check_ins')
    if 'safety_mode_sessions' in existing_tables:
        op.drop_table('safety_mode_sessions')
