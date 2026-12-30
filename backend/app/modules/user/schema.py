# pydantic请求和响应
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

NewPassword = Annotated[str, Field(min_length=12, max_length=128, pattern=r"\S")]


class CreateTenantUserInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=3, max_length=64, pattern=r"^[a-z0-9._-]+$")
    display_name: str = Field(min_length=1, max_length=128)
    external_id: str = Field(min_length=1, max_length=64)
    password: NewPassword = Field(repr=False)

    @field_validator("username", mode="before")
    @classmethod
    def normalize_username(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value


class UpdateMemberInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    display_name: str = Field(min_length=1, max_length=128)
    contact_phone: str | None = Field(default=None, max_length=32)
    contact_email: str | None = Field(default=None, max_length=128)
    expected_updated_at: datetime
    organization_id: UUID | None = None


class ResetPasswordInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: NewPassword = Field(repr=False)


class CreateSchoolMemberInput(CreateTenantUserInput):
    membership_type: Literal["STUDENT", "SUPERVISOR"]
    organization_id: UUID | None = None
