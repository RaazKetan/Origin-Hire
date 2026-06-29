"""ORM models.

`Candidate` mirrors Origin's `candidates` table exactly (we read the same rows
in the shared DB — do not diverge the columns). The `hr_*` tables are new and
owned by this platform.
"""

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from app.database import Base, is_postgres


def json_column():
    if is_postgres:
        from sqlalchemy.dialects.postgresql import JSONB

        return Column(JSONB)
    return Column(JSON)


def vector_column(dim=3072):
    if is_postgres:
        from pgvector.sqlalchemy import Vector

        return Column(Vector(dim))
    return Column(JSON)  # SQLite: vectors stored as JSON arrays


class Candidate(Base):
    """Shared with Origin. Columns must match Origin/models.py:Candidate."""

    __tablename__ = "candidates"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    email = Column(String, unique=True, index=True, nullable=False)
    phone = Column(String)
    title = Column(String, index=True)
    location = Column(String)
    experience_years = Column(Integer, index=True)
    current_company = Column(String)
    current_role = Column(String)
    work_history = json_column()
    skills = json_column()
    certifications = json_column()
    education = json_column()
    summary = Column(Text)
    candidate_vector = vector_column(3072)
    is_active = Column(Boolean, default=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())


class HRUser(Base):
    __tablename__ = "hr_users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    name = Column(String, nullable=False)
    password_hash = Column(String, nullable=False)
    company = Column(String)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    conversations = relationship(
        "HRConversation", back_populates="hr_user", cascade="all, delete-orphan"
    )


class HRConversation(Base):
    __tablename__ = "hr_conversations"

    id = Column(Integer, primary_key=True, index=True)
    hr_user_id = Column(
        Integer, ForeignKey("hr_users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title = Column(String)
    search_spec = json_column()  # the current SearchSpec (single source of truth)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    hr_user = relationship("HRUser", back_populates="conversations")
    messages = relationship(
        "HRMessage",
        back_populates="conversation",
        cascade="all, delete-orphan",
        order_by="HRMessage.id",
    )


class HRMessage(Base):
    __tablename__ = "hr_messages"

    id = Column(Integer, primary_key=True, index=True)
    conversation_id = Column(
        Integer,
        ForeignKey("hr_conversations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    role = Column(String, nullable=False)  # "user" | "assistant"
    content = Column(Text, nullable=False)
    candidate_results = json_column()  # cards returned on this turn (assistant only)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    conversation = relationship("HRConversation", back_populates="messages")


# Create only OUR tables; never touch the shared `candidates` table.
def init_hr_tables():
    from app.database import engine

    Base.metadata.create_all(
        bind=engine,
        tables=[HRUser.__table__, HRConversation.__table__, HRMessage.__table__],
    )
