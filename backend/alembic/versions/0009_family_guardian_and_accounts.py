"""Phase Family & Accounts: Guardian Invitations, Relationships, Police Fields, and Audit Logs

Revision ID: 0009_family_and_accounts
Revises: 0008_phase_c_realtime_and_police
Create Date: 2026-11-27 21:50:00.000000

"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

# revision identifiers, used by Alembic.
revision = '0009_family_and_accounts'
down_revision = '0008_phase_c_realtime_and_police'
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())
    user_cols = {c['name'] for c in inspector.get_columns('users')} if 'users' in existing_tables else set()

    # 1. Add account status and police officer metadata columns to users
    if 'is_active' not in user_cols:
        op.add_column(
            'users',
            sa.Column('is_active', sa.Boolean(), nullable=False, server_default=sa.text('true'))
        )
    if 'badge_number' not in user_cols:
        op.add_column(
            'users',
            sa.Column('badge_number', sa.String(length=64), nullable=True)
        )
        op.create_index('ix_users_badge_number', 'users', ['badge_number'], unique=True)
    if 'station' not in user_cols:
        op.add_column(
            'users',
            sa.Column('station', sa.String(length=128), nullable=True)
        )

    # 2. Create guardian_invitations table
    if 'guardian_invitations' not in existing_tables:
        op.create_table(
            'guardian_invitations',
            sa.Column('id', UUID(as_uuid=True), primary_key=True),
            sa.Column('traveller_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
            sa.Column('invitee_email', sa.String(length=255), nullable=False),
            sa.Column('token_hash', sa.String(length=64), nullable=False),
            sa.Column('status', sa.String(length=32), nullable=False, server_default='pending'),
            sa.Column('can_view_live_location', sa.Boolean(), nullable=False, server_default=sa.text('true')),
            sa.Column('can_view_trips', sa.Boolean(), nullable=False, server_default=sa.text('true')),
            sa.Column('can_receive_sos', sa.Boolean(), nullable=False, server_default=sa.text('true')),
            sa.Column('expires_at', sa.DateTime(), nullable=False),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column('accepted_at', sa.DateTime(), nullable=True),
            sa.CheckConstraint("status IN ('pending', 'accepted', 'expired', 'revoked')", name='check_invitation_status')
        )
        op.create_index('ix_guardian_invitations_traveller_id', 'guardian_invitations', ['traveller_id'])
        op.create_index('ix_guardian_invitations_invitee_email', 'guardian_invitations', ['invitee_email'])
        op.create_index('ix_guardian_invitations_token_hash', 'guardian_invitations', ['token_hash'], unique=True)
        op.create_index('ix_guardian_invitations_status', 'guardian_invitations', ['status'])

    # 3. Create guardian_relationships table
    if 'guardian_relationships' not in existing_tables:
        op.create_table(
            'guardian_relationships',
            sa.Column('id', UUID(as_uuid=True), primary_key=True),
            sa.Column('traveller_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
            sa.Column('guardian_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
            sa.Column('status', sa.String(length=32), nullable=False, server_default='active'),
            sa.Column('can_view_live_location', sa.Boolean(), nullable=False, server_default=sa.text('true')),
            sa.Column('can_view_trips', sa.Boolean(), nullable=False, server_default=sa.text('true')),
            sa.Column('can_receive_sos', sa.Boolean(), nullable=False, server_default=sa.text('true')),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column('revoked_at', sa.DateTime(), nullable=True),
            sa.CheckConstraint("status IN ('active', 'revoked')", name='check_relationship_status')
        )
        op.create_index('ix_guardian_relationships_traveller_id', 'guardian_relationships', ['traveller_id'])
        op.create_index('ix_guardian_relationships_guardian_id', 'guardian_relationships', ['guardian_id'])
        op.create_index('ix_guardian_relationships_status', 'guardian_relationships', ['status'])

    # 4. Create account_audit_logs table
    if 'account_audit_logs' not in existing_tables:
        op.create_table(
            'account_audit_logs',
            sa.Column('id', UUID(as_uuid=True), primary_key=True),
            sa.Column('actor_user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
            sa.Column('target_user_id', UUID(as_uuid=True), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
            sa.Column('action', sa.String(length=64), nullable=False),
            sa.Column('metadata_json', sa.String(length=1024), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index('ix_account_audit_logs_actor_user_id', 'account_audit_logs', ['actor_user_id'])
        op.create_index('ix_account_audit_logs_target_user_id', 'account_audit_logs', ['target_user_id'])
        op.create_index('ix_account_audit_logs_action', 'account_audit_logs', ['action'])
        op.create_index('ix_account_audit_logs_created_at', 'account_audit_logs', ['created_at'])


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    existing_tables = set(inspector.get_table_names())

    if 'account_audit_logs' in existing_tables:
        op.drop_table('account_audit_logs')
    if 'guardian_relationships' in existing_tables:
        op.drop_table('guardian_relationships')
    if 'guardian_invitations' in existing_tables:
        op.drop_table('guardian_invitations')

    if 'users' in existing_tables:
        user_cols = {c['name'] for c in inspector.get_columns('users')}
        if 'station' in user_cols:
            op.drop_column('users', 'station')
        if 'badge_number' in user_cols:
            op.drop_index('ix_users_badge_number', table_name='users')
            op.drop_column('users', 'badge_number')
        if 'is_active' in user_cols:
            op.drop_column('users', 'is_active')
