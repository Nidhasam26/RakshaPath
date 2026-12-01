"""Add police incident timeline, investigation notes, and resolution report fields

Revision ID: 0011_police_timeline
Revises: 0010_live_location_shares
Create Date: 2026-11-28 19:45:00.000000

"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

# revision identifiers, used by Alembic.
revision = '0011_police_timeline'
down_revision = '0010_live_location_shares'
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if 'police_incidents' in existing_tables:
        existing_cols = {col['name'] for col in inspector.get_columns('police_incidents')}

        if 'incident_type' not in existing_cols:
            op.add_column('police_incidents', sa.Column('incident_type', sa.String(64), nullable=False, server_default='sos'))
        if 'investigation_notes' not in existing_cols:
            op.add_column('police_incidents', sa.Column('investigation_notes', sa.Text(), nullable=True))
        if 'investigated_at' not in existing_cols:
            op.add_column('police_incidents', sa.Column('investigated_at', sa.DateTime(), nullable=True))
        if 'resolution_notes' not in existing_cols:
            op.add_column('police_incidents', sa.Column('resolution_notes', sa.Text(), nullable=True))
        if 'resolved_by' not in existing_cols:
            op.add_column('police_incidents', sa.Column('resolved_by', sa.String(128), nullable=True))
        if 'reopened_at' not in existing_cols:
            op.add_column('police_incidents', sa.Column('reopened_at', sa.DateTime(), nullable=True))
        if 'reopened_by' not in existing_cols:
            op.add_column('police_incidents', sa.Column('reopened_by', sa.String(128), nullable=True))

        # Update check_police_status constraint to support expanded workflow statuses
        try:
            op.drop_constraint('check_police_status', 'police_incidents', type_='check')
        except Exception:
            pass

        try:
            op.create_check_constraint(
                'check_police_status',
                'police_incidents',
                "status IN ('new', 'open', 'acknowledged', 'in_progress', 'under_investigation', 'dispatched', 'resolved', 'reopened')"
            )
        except Exception:
            pass

    if 'police_incident_events' not in existing_tables:
        op.create_table(
            'police_incident_events',
            sa.Column('id', UUID(as_uuid=True), primary_key=True, nullable=False),
            sa.Column('incident_id', UUID(as_uuid=True), sa.ForeignKey('police_incidents.id', ondelete='CASCADE'), nullable=False),
            sa.Column('event_type', sa.String(64), nullable=False),
            sa.Column('actor_name', sa.String(128), nullable=True),
            sa.Column('details', sa.Text(), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index('ix_police_incident_events_incident_id', 'police_incident_events', ['incident_id'])
        op.create_index('ix_police_incident_events_created_at', 'police_incident_events', ['created_at'])

        # Seed initial events for existing incidents so no incident lacks a chronological timeline
        bind.execute(sa.text("""
            INSERT INTO police_incident_events (id, incident_id, event_type, actor_name, details, created_at)
            SELECT gen_random_uuid(), id, 'sos_triggered', 'System SOS Alert', description, created_at
            FROM police_incidents
            ON CONFLICT DO NOTHING
        """))
        bind.execute(sa.text("""
            INSERT INTO police_incident_events (id, incident_id, event_type, actor_name, details, created_at)
            SELECT gen_random_uuid(), id, 'acknowledged', acknowledged_by, 'Incident acknowledged by operator', acknowledged_at
            FROM police_incidents
            WHERE acknowledged_at IS NOT NULL
            ON CONFLICT DO NOTHING
        """))
        bind.execute(sa.text("""
            INSERT INTO police_incident_events (id, incident_id, event_type, actor_name, details, created_at)
            SELECT gen_random_uuid(), id, 'assigned', assigned_officer, 'Assigned to field officer', assigned_at
            FROM police_incidents
            WHERE assigned_at IS NOT NULL
            ON CONFLICT DO NOTHING
        """))
        bind.execute(sa.text("""
            INSERT INTO police_incident_events (id, incident_id, event_type, actor_name, details, created_at)
            SELECT gen_random_uuid(), id, 'resolved', resolved_by, 'Incident marked resolved', resolved_at
            FROM police_incidents
            WHERE resolved_at IS NOT NULL
            ON CONFLICT DO NOTHING
        """))


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if 'police_incident_events' in existing_tables:
        op.drop_table('police_incident_events')
