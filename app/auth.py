import hashlib
import secrets
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import insert, select, update

from app import db

CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
MAX_WRONG_GUESSES = 10


def new_token() -> str:
    return secrets.token_urlsafe(16)


def new_code(length: int = 5) -> str:
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(length))


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _window() -> str:
    moment = db.now()
    return (moment - timedelta(minutes=moment.minute % 10)).strftime("%Y%m%d%H%M")


def check_guesses(conn, address: str):
    count = conn.scalar(
        select(db.guesses.c.count).where(
            db.guesses.c.address == address, db.guesses.c.window == _window()
        )
    )
    if count and count >= MAX_WRONG_GUESSES:
        raise HTTPException(429, "Too many wrong codes. Wait 10 minutes, then try again.")


def count_wrong_guess(address: str):
    """Runs in its own transaction, so the count survives the error that follows."""
    with db.engine().begin() as conn:
        where = (db.guesses.c.address == address, db.guesses.c.window == _window())
        done = conn.execute(update(db.guesses).where(*where).values(count=db.guesses.c.count + 1))
        if not done.rowcount:
            conn.execute(insert(db.guesses).values(address=address, window=_window(), count=1))
        return conn.scalar(select(db.guesses.c.count).where(*where))


def limit_new(kind: str, address: str, most: int):
    """Slow down one address that keeps creating things. Call it outside any open transaction."""
    if count_wrong_guess(f"{kind}:{address}"[:64]) > most:
        raise HTTPException(429, "Too many new starts from this network. Wait 10 minutes, then try again.")


def student(conn, token: str | None):
    if token:
        row = conn.execute(
            select(db.students)
            .join(db.sessions, db.sessions.c.student_id == db.students.c.id)
            .where(db.sessions.c.token_hash == digest(token))
            .with_for_update(of=db.students)
        ).first()
        if row:
            return row
    raise HTTPException(401, "This device is not signed in to a class. Join with your class code.")


def teacher(conn, class_id: str, token: str | None):
    row = conn.execute(select(db.classes).where(db.classes.c.id == class_id)).first()
    if row and token and secrets.compare_digest(row.teacher_hash, digest(token)):
        return row
    raise HTTPException(403, "This teacher link does not open that class.")
