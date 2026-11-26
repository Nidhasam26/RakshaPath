import uuid
from datetime import datetime
from typing import Optional, Literal
from pydantic import BaseModel, Field, ConfigDict


ContactType = Literal["family", "police"]


class ContactBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=255, description="Contact display name")
    phone: str = Field(..., min_length=3, max_length=32, description="Contact phone number with country code")
    type: ContactType = Field(..., description="Contact relationship type: 'family' or 'police'")
    relationship: Optional[str] = Field(None, max_length=64, description="Granular relationship, e.g. Sister, Doctor, Friend, Parent")


class ContactCreate(ContactBase):
    pass


class ContactUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=255, description="Updated contact display name")
    phone: Optional[str] = Field(None, min_length=3, max_length=32, description="Updated contact phone number")
    type: Optional[ContactType] = Field(None, description="Updated contact relationship type: 'family' or 'police'")
    relationship: Optional[str] = Field(None, max_length=64, description="Updated granular relationship")


class ContactResponse(ContactBase):
    id: uuid.UUID
    user_id: uuid.UUID
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
