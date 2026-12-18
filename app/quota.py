"""Live AI use, counted per student, class and day."""

from sqlalchemy import func, insert, select

from app import db
from app.config import settings

# Jobs that write shared course content count for the class, not against one student.
SHARED_JOBS = {"lesson", "questions", "solve", "map", "summary", "reteach"}


def today() -> str:
    return db.now().strftime("%Y-%m-%d")


def _count(conn, column, value) -> int:
    return conn.scalar(
        select(func.count()).select_from(db.llm_usage).where(
            column == value, db.llm_usage.c.day == today()
        )
    )


def left(conn, *, class_id: str | None, student_id: str | None) -> int:
    limits = []
    if student_id:
        limits.append(settings().per_student_per_day - _count(conn, db.llm_usage.c.student_id, student_id))
    if class_id:
        limits.append(settings().per_class_per_day - _count(conn, db.llm_usage.c.class_id, class_id))
    elif student_id:
        # Everyone learning without a class shares one allowance, or new visitors could use it all up.
        limits.append(settings().per_class_per_day - _count(conn, db.llm_usage.c.class_id, None))
    return max(0, min(limits)) if limits else 0


def record(*, class_id, student_id, job, model, tokens_in, tokens_out):
    with db.engine().begin() as conn:
        conn.execute(insert(db.llm_usage).values(
            id=db.uuid(), class_id=class_id,
            student_id=None if job in SHARED_JOBS else student_id,
            day=today(), job=job, model=model, tokens_in=tokens_in, tokens_out=tokens_out,
        ))
