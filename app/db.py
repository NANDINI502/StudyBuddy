from datetime import UTC, datetime
from functools import lru_cache
from uuid import uuid4

from sqlalchemy import (
    JSON, Boolean, Column, DateTime, Float, Integer, MetaData, String, Table, Text,
    UniqueConstraint, create_engine, event,
)

from app.config import settings

metadata = MetaData()


def now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def uuid() -> str:
    return uuid4().hex


def _id(name="id", **kw):
    return Column(name, String(64), primary_key=True, **kw)


def _ref(name, **kw):
    return Column(name, String(64), index=True, **kw)


classes = Table(
    "classes", metadata, _id(),
    Column("code", String(8), unique=True),
    Column("name", String(80), nullable=False),
    Column("course_id", String(64), nullable=False),
    Column("teacher_hash", String(64), nullable=False),
    Column("lang", String(4), nullable=False),
    Column("is_demo", Boolean, nullable=False),
    Column("created_at", DateTime, nullable=False),
    Column("last_used", DateTime, nullable=False),
)

courses = Table(
    "courses", metadata, _id(),
    _ref("class_id", nullable=False),
    Column("title", String(200), nullable=False),
    Column("goals", Text, nullable=False),
    Column("notes", Text, nullable=False),
    Column("status", String(12), nullable=False),
    Column("not_covered", JSON, nullable=False),
    Column("created_at", DateTime, nullable=False),
)

concepts = Table(
    "concepts", metadata, _id("course_id"), _id(),
    Column("position", Integer, nullable=False),
    Column("name", String(120), nullable=False),
    Column("goal", Text, nullable=False),
    Column("needs", JSON, nullable=False),
    Column("wrong_ideas", JSON, nullable=False),
)

content = Table(
    "content", metadata, _id(),
    _ref("class_id", nullable=False),
    Column("concept", String(16), nullable=False),
    Column("kind", String(24), nullable=False),
    Column("key", String(64), nullable=False),
    Column("lang", String(4), nullable=False),
    Column("body", JSON),
    Column("status", String(12), nullable=False),
    Column("lease_until", DateTime),
    Column("checked", Boolean, nullable=False),
    Column("created_at", DateTime, nullable=False),
    UniqueConstraint("class_id", "concept", "kind", "key", "lang"),
)

questions = Table(
    "questions", metadata, _id(),
    _ref("class_id", nullable=False),
    Column("concept", String(16), nullable=False),
    Column("lang", String(4), nullable=False),
    Column("body", JSON, nullable=False),
    Column("status", String(12), nullable=False),
)

students = Table(
    "students", metadata, _id(),
    _ref("class_id"),
    Column("nickname", String(30), nullable=False),
    Column("resume_hash", String(64), nullable=False),
    Column("lang", String(4), nullable=False),
    Column("interest", String(12), nullable=False),
    Column("level", String(8)),
    Column("start", String(16)),
    Column("levels", JSON, nullable=False),
    Column("forced", String(8)),
    Column("open", JSON),
    Column("rounds", JSON, nullable=False),
    Column("created_at", DateTime, nullable=False),
    Column("last_active", DateTime, nullable=False),
)

sessions = Table(
    "sessions", metadata, _id("token_hash"),
    _ref("student_id", nullable=False),
)

attempts = Table(
    "attempts", metadata, _id("student_id"), _id(),
    Column("concept", String(16), nullable=False),
    Column("question_id", String(64), nullable=False),
    Column("phase", String(10), nullable=False),
    Column("tier", Integer, nullable=False),
    Column("correct", Boolean, nullable=False),
    Column("misconception", String(24)),
    Column("offered", JSON, nullable=False),
    Column("scored", Boolean, nullable=False),
    Column("result", JSON),
    Column("created_at", DateTime, nullable=False),
)

mastery = Table(
    "mastery", metadata, _id("student_id"), _id("concept"),
    Column("p", Float, nullable=False),
    Column("answers", Integer, nullable=False),
    Column("typed_right", Boolean, nullable=False),
    Column("hinted", JSON, nullable=False),
    Column("mastered_at", DateTime),
    Column("review_step", Integer, nullable=False),
    Column("due_at", DateTime),
    Column("failed_checks", Integer, nullable=False),
    Column("wrong_streak", Integer, nullable=False),
)

tutor_turns = Table(
    "tutor_turns", metadata, _id(),
    _ref("student_id", nullable=False),
    Column("concept", String(16), nullable=False),
    Column("role", String(10), nullable=False),
    Column("text", Text, nullable=False),
    Column("created_at", DateTime, nullable=False),
)

live_questions = Table(
    "live_questions", metadata, _id(),
    _ref("class_id", nullable=False),
    Column("concept", String(16), nullable=False),
    Column("question_id", String(64), nullable=False),
    Column("revealed", Boolean, nullable=False),
    Column("open", Boolean, nullable=False),
    Column("created_at", DateTime, nullable=False),
)

live_answers = Table(
    "live_answers", metadata, _id("live_id"), _id("student_id"),
    Column("choice", Integer, nullable=False),
)

reports = Table(
    "reports", metadata, _id(),
    _ref("class_id", nullable=False),
    Column("concept", String(16), nullable=False),
    Column("text", Text, nullable=False),
    Column("created_at", DateTime, nullable=False),
)

llm_usage = Table(
    "llm_usage", metadata, _id(),
    _ref("class_id"),
    _ref("student_id"),
    Column("day", String(10), nullable=False),
    Column("job", String(24), nullable=False),
    Column("model", String(64), nullable=False),
    Column("tokens_in", Integer, nullable=False),
    Column("tokens_out", Integer, nullable=False),
)

guesses = Table(
    "guesses", metadata, _id("address"), _id("window"),
    Column("count", Integer, nullable=False),
)


def make_engine(url: str):
    if url.startswith(("postgres://", "postgresql://")):
        url = "postgresql+psycopg://" + url.split("://", 1)[1]
    if url.startswith("sqlite"):
        engine = create_engine(url, connect_args={"timeout": 15})

        # pysqlite delays BEGIN until the first write, which lets two requests read the same row.
        @event.listens_for(engine, "connect")
        def _connect(dbapi_connection, _):
            dbapi_connection.isolation_level = None
            dbapi_connection.execute("PRAGMA journal_mode=WAL")

        @event.listens_for(engine, "begin")
        def _begin(connection):
            connection.exec_driver_sql("BEGIN IMMEDIATE")

        return engine
    return create_engine(
        url,
        pool_size=1,
        max_overflow=4,
        pool_pre_ping=True,
        connect_args={"prepare_threshold": None},
    )


@lru_cache
def engine():
    return make_engine(settings().database_url)


def migrate(target=None):
    """Create whatever is missing. Safe to run twice."""
    metadata.create_all(target or engine())
