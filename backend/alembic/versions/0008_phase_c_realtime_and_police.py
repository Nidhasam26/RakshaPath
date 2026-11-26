"""Phase C: Real-Time Safety, Police Workflow, SOS Idempotency, and Granular Contacts

Revision ID: 0008_phase_c_realtime_and_police
Revises: 0007_sos_and_police_incidents
Create Date: 2026-11-26 13:30:00.000000

"""
from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision = '0008_phase_c_realtime_and_police'
down_revision = '0007_sos_and_police_incidents'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. Add idempotency_key to sos_alerts
    op.add_column('sos_alerts', sa.Column('idempotency_key', sa.String(length=64), nullable=True))
    op.create_index('ix_sos_alerts_idempotency_key', 'sos_alerts', ['idempotency_key'])

    # 2. Update police_incidents status check constraint and add assignment/acknowledgement fields
    op.execute("ALTER TABLE police_incidents DROP CONSTRAINT IF EXISTS check_police_status;")
    op.execute("""
        ALTER TABLE police_incidents 
        ADD CONSTRAINT check_police_status 
        CHECK (status IN ('new', 'acknowledged', 'in_progress', 'dispatched', 'resolved'));
    """)
    op.add_column('police_incidents', sa.Column('assigned_officer', sa.String(length=128), nullable=True))
    op.add_column('police_incidents', sa.Column('assigned_at', sa.DateTime(), nullable=True))
    op.add_column('police_incidents', sa.Column('acknowledged_at', sa.DateTime(), nullable=True))
    op.add_column('police_incidents', sa.Column('acknowledged_by', sa.String(length=128), nullable=True))

    # 3. Add granular relationship column to contacts
    op.add_column('contacts', sa.Column('relationship', sa.String(length=64), nullable=True))


def downgrade() -> None:
    # 3. Remove relationship from contacts
    op.drop_column('contacts', 'relationship')

    # 2. Revert police_incidents
    op.drop_column('police_incidents', 'acknowledged_by')
    op.drop_column('police_incidents', 'acknowledged_at')
    op.drop_column('police_incidents', 'assigned_at')
    op.drop_column('police_incidents', 'assigned_officer')
    op.execute("ALTER TABLE police_incidents DROP CONSTRAINT IF EXISTS check_police_status;")
    op.execute("""
        ALTER TABLE police_incidents 
        ADD CONSTRAINT check_police_status 
        CHECK (status IN ('new', 'acknowledged', 'dispatched', 'resolved'));
    """)

    # 1. Remove idempotency_key from sos_alerts
    op.drop_index('ix_sos_alerts_idempotency_key', table_name='sos_alerts')
    op.drop_column('sos_alerts', 'idempotency_key')
