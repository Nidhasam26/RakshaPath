"""sos expansion and police incidents

Revision ID: 0007_sos_and_police_incidents
Revises: 0006_drop_trip_share_token
Create Date: 2026-11-24 23:45:00.000000

"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

# revision identifiers, used by Alembic.
revision = '0007_sos_and_police_incidents'
down_revision = '0006_drop_trip_share_token'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. Update sos_alerts status constraint & add tracking columns
    op.execute("ALTER TABLE sos_alerts DROP CONSTRAINT IF EXISTS check_sos_status;")
    op.execute("""
        ALTER TABLE sos_alerts 
        ADD CONSTRAINT check_sos_status 
        CHECK (status IN ('prepared', 'queued', 'sent', 'delivery_confirmed', 'failed', 'cancelled', 'new', 'acknowledged', 'closed'));
    """)
    op.add_column('sos_alerts', sa.Column('failure_reason', sa.String(length=255), nullable=True))
    op.add_column('sos_alerts', sa.Column('twilio_message_sid', sa.String(length=64), nullable=True))
    op.add_column('sos_alerts', sa.Column('contacts_notified_count', sa.Integer(), nullable=False, server_default='0'))
    op.add_column('sos_alerts', sa.Column('cancelled_at', sa.DateTime(), nullable=True))
    op.create_index('ix_sos_alerts_twilio_sid', 'sos_alerts', ['twilio_message_sid'])

    # 2. Create sos_retry_queue
    op.create_table(
        'sos_retry_queue',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('sos_id', UUID(as_uuid=True), sa.ForeignKey('sos_alerts.id', ondelete='CASCADE'), nullable=False),
        sa.Column('contact_id', UUID(as_uuid=True), sa.ForeignKey('contacts.id', ondelete='SET NULL'), nullable=True),
        sa.Column('phone', sa.String(length=32), nullable=False),
        sa.Column('message', sa.Text(), nullable=False),
        sa.Column('retry_count', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('max_retries', sa.Integer(), nullable=False, server_default='3'),
        sa.Column('status', sa.String(length=32), nullable=False, server_default='queued'),
        sa.Column('last_error', sa.Text(), nullable=True),
        sa.Column('next_retry_at', sa.DateTime(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.create_index('idx_sos_retry_queue_sos_id', 'sos_retry_queue', ['sos_id'])
    op.create_index('idx_sos_retry_queue_status_next', 'sos_retry_queue', ['status', 'next_retry_at'])

    # 3. Create police_incidents
    op.create_table(
        'police_incidents',
        sa.Column('id', UUID(as_uuid=True), primary_key=True),
        sa.Column('sos_id', UUID(as_uuid=True), sa.ForeignKey('sos_alerts.id', ondelete='SET NULL'), nullable=True),
        sa.Column('user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        sa.Column('trip_id', UUID(as_uuid=True), sa.ForeignKey('trips.id', ondelete='SET NULL'), nullable=True),
        sa.Column('incident_number', sa.String(length=64), unique=True, nullable=False),
        sa.Column('lat', sa.Float(), nullable=False),
        sa.Column('lng', sa.Float(), nullable=False),
        sa.Column('severity', sa.String(length=32), nullable=False, server_default='critical'),
        sa.Column('status', sa.String(length=32), nullable=False, server_default='new'),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('simulated', sa.Boolean(), nullable=False, server_default=sa.text('true')),
        sa.Column('dispatched_unit', sa.String(length=128), nullable=True),
        sa.Column('dispatched_at', sa.DateTime(), nullable=True),
        sa.Column('resolved_at', sa.DateTime(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("severity IN ('low', 'medium', 'high', 'critical')", name='check_police_severity'),
        sa.CheckConstraint("status IN ('new', 'acknowledged', 'dispatched', 'resolved')", name='check_police_status'),
    )
    op.create_index('idx_police_incidents_status', 'police_incidents', ['status'])
    op.create_index('idx_police_incidents_severity', 'police_incidents', ['severity'])
    op.create_index('idx_police_incidents_created_at', 'police_incidents', ['created_at'])
    op.create_index('idx_police_incidents_sos_id', 'police_incidents', ['sos_id'])


def downgrade() -> None:
    op.drop_table('police_incidents')
    op.drop_table('sos_retry_queue')
    op.drop_index('ix_sos_alerts_twilio_sid', table_name='sos_alerts')
    op.drop_column('sos_alerts', 'cancelled_at')
    op.drop_column('sos_alerts', 'contacts_notified_count')
    op.drop_column('sos_alerts', 'twilio_message_sid')
    op.drop_column('sos_alerts', 'failure_reason')
    op.execute("ALTER TABLE sos_alerts DROP CONSTRAINT IF EXISTS check_sos_status;")
    op.execute("""
        ALTER TABLE sos_alerts 
        ADD CONSTRAINT check_sos_status 
        CHECK (status IN ('new', 'acknowledged', 'closed'));
    """)
