"""Widen hazard id column to VARCHAR(128) across hazards and notifications_sent

Revision ID: 0003_widen_hazard_id
Revises: 0002_user_auth
Create Date: 2026-11-21 23:20:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0003_widen_hazard_id'
down_revision: Union[str, None] = '0002_user_auth'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. Drop foreign key constraint on notifications_sent referencing hazards.id
    try:
        op.drop_constraint('notifications_sent_hazard_id_fkey', 'notifications_sent', type_='foreignkey')
    except Exception:
        pass

    # 2. Alter hazards.id to VARCHAR(128)
    op.alter_column(
        'hazards',
        'id',
        existing_type=sa.String(length=64),
        type_=sa.String(length=128),
        existing_nullable=False,
    )

    # 3. Alter notifications_sent.hazard_id to VARCHAR(128)
    op.alter_column(
        'notifications_sent',
        'hazard_id',
        existing_type=sa.String(length=64),
        type_=sa.String(length=128),
        existing_nullable=False,
    )

    # 4. Re-create foreign key constraint
    op.create_foreign_key(
        'notifications_sent_hazard_id_fkey',
        'notifications_sent',
        'hazards',
        ['hazard_id'],
        ['id'],
        ondelete='CASCADE',
    )


def downgrade() -> None:
    try:
        op.drop_constraint('notifications_sent_hazard_id_fkey', 'notifications_sent', type_='foreignkey')
    except Exception:
        pass

    op.alter_column(
        'notifications_sent',
        'hazard_id',
        existing_type=sa.String(length=128),
        type_=sa.String(length=64),
        existing_nullable=False,
    )

    op.alter_column(
        'hazards',
        'id',
        existing_type=sa.String(length=128),
        type_=sa.String(length=64),
        existing_nullable=False,
    )

    op.create_foreign_key(
        'notifications_sent_hazard_id_fkey',
        'notifications_sent',
        'hazards',
        ['hazard_id'],
        ['id'],
        ondelete='CASCADE',
    )
