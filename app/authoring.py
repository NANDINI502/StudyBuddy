"""A teacher's own course: notes in, a concept map out, which the teacher approves."""

import io
import re

from fastapi import HTTPException
from pypdf import PdfReader
from pypdf.errors import PyPdfError
from sqlalchemy import delete, insert, select

from app import db, llm, prompts, schemas
from app.lessons import need_quota

MAX_BYTES = 4 * 1024 * 1024
MAX_PAGES = 20
ONE_CALL = 12_000
MAX_NOTES = 60_000


def pdf_text(data: bytes) -> str:
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "The PDF is over 4 MB. Use a smaller file or paste the text.")
    try:
        reader = PdfReader(io.BytesIO(data))
        if len(reader.pages) > MAX_PAGES:
            raise HTTPException(413, f"The PDF has more than {MAX_PAGES} pages. Upload the part you teach.")
        text = "\n".join(page.extract_text() or "" for page in reader.pages).strip()
    except (PyPdfError, ValueError, KeyError) as error:
        raise HTTPException(422, "That file could not be read as a PDF. Paste the text instead.") from error
    if len(text) < 100:
        raise HTTPException(422, "This PDF has no text in it, it is probably scanned. Paste the text instead.")
    return text


def _sections(text: str, size: int = 8000) -> list[str]:
    parts, current = [], ""
    for paragraph in re.split(r"\n\s*\n", text):
        while len(paragraph) > size:
            parts.append(paragraph[:size])
            paragraph = paragraph[size:]
        if len(current) + len(paragraph) > size and current:
            parts.append(current)
            current = ""
        current += paragraph + "\n\n"
    if current.strip():
        parts.append(current)
    return parts


def condense(cls, notes: str) -> tuple[str, bool]:
    if len(notes) <= ONE_CALL:
        return notes, False
    summaries = []
    for section in _sections(notes[:MAX_NOTES]):
        need_quota(cls.id, None)
        result, _ = llm.run("summary", "write", prompts.SUMMARY, f"<notes>\n{section}\n</notes>",
                            schemas.Summary, class_id=cls.id)
        summaries.append(result.summary)
    return "\n\n".join(summaries)[:ONE_CALL], True


def _sound_map(concepts) -> bool:
    seen = set()
    for concept in concepts:
        if concept.id in seen or not set(concept.needs) <= seen:
            return False
        seen.add(concept.id)
    return 5 <= len(concepts) <= 9


def choose(conn, class_id: str, subject: str, topic: str, goals: str):
    """Remember the topic picked with the class, so the course form starts filled in."""
    course_id = conn.scalar(select(db.classes.c.course_id).where(db.classes.c.id == class_id))
    conn.execute(insert(db.courses).values(
        id=course_id, class_id=class_id, title=f"{subject}: {topic}" if subject else topic, goals=goals,
        notes="", status="chosen", not_covered=[], created_at=db.now()))


def propose(cls, topic: str, goals: str, notes: str) -> dict:
    notes, summarised = condense(cls, notes.strip())
    need_quota(cls.id, None)
    system = prompts.MAP_WRITER.format(topic=topic, goals=goals, language_rule=prompts.LANGUAGE[cls.lang])
    user = f"<notes>\n{notes}\n</notes>" if notes else "No notes were given."
    for _ in range(2):
        result, _model = llm.run("map", "write", system, user, schemas.ConceptMap, class_id=cls.id)
        if _sound_map(result.concepts):
            break
    else:
        raise llm.Unavailable("rejected")

    missing = [p.part for p in result.goal_parts if not p.in_notes] + result.not_covered if notes else []

    # Ids are ours, never the model's, so they are safe to use in keys and URLs.
    # A new map continues the numbering, so progress on the old one never counts as progress on it.
    with db.engine().begin() as conn:
        used = conn.scalars(select(db.concepts.c.id).where(db.concepts.c.course_id == cls.course_id))
        first = 1 + max((int(i[1:]) for i in used if i[1:].isdigit()), default=0)
        ids = {c.id: f"k{n}" for n, c in enumerate(result.concepts, first)}
        clear(conn, cls)
        conn.execute(insert(db.courses).values(
            id=cls.course_id, class_id=cls.id, title=topic[:200], goals=goals, notes=notes,
            status="draft", not_covered=missing, created_at=db.now()))
        for position, concept in enumerate(result.concepts):
            conn.execute(insert(db.concepts).values(
                course_id=cls.course_id, id=ids[concept.id], position=position,
                name=concept.name[:120], goal=concept.goal, needs=[ids[n] for n in concept.needs],
                wrong_ideas=[{"id": f"{ids[concept.id]}-{n}", "name": w.name, "fix": w.fix}
                             for n, w in enumerate(concept.wrong_ideas[:3], 1)]))
        out = draft(conn, cls)
    return {**out, "summarised": summarised}


def clear(conn, cls):
    conn.execute(delete(db.concepts).where(db.concepts.c.course_id == cls.course_id))
    conn.execute(delete(db.courses).where(db.courses.c.id == cls.course_id))
    conn.execute(delete(db.content).where(db.content.c.class_id == cls.id))
    conn.execute(delete(db.questions).where(db.questions.c.class_id == cls.id))


def _failed_sets(conn, cls) -> set[str]:
    """Concepts where too few AI questions passed, so students have none."""
    rows = conn.execute(select(db.content.c.concept, db.content.c.body).where(
        db.content.c.class_id == cls.id, db.content.c.kind == "questions", db.content.c.status == "ready"))
    return {row.concept for row in rows if row.body["status"] == "review"}


def draft(conn, cls) -> dict | None:
    row = conn.execute(select(db.courses).where(db.courses.c.id == cls.course_id)).first()
    if not row:
        return None
    concepts = conn.execute(select(db.concepts).where(db.concepts.c.course_id == cls.course_id)
                            .order_by(db.concepts.c.position)).all()
    needs_review = _failed_sets(conn, cls)
    written = dict(conn.execute(select(db.content.c.concept, db.content.c.checked).where(
        db.content.c.class_id == cls.id, db.content.c.kind == "lesson")).all())
    return {
        "title": row.title, "goals": row.goals, "status": row.status, "not_covered": row.not_covered,
        "concepts": [{"id": c.id, "name": c.name, "goal": c.goal, "needs": c.needs,
                      "written": c.id in written, "checked": bool(written.get(c.id)),
                      "needs_review": c.id in needs_review} for c in concepts],
    }


def rewrite_questions(conn, cls, concept_id: str):
    """Forget a set that failed its checks, so the next visit to the lesson writes a new one."""
    if concept_id not in _failed_sets(conn, cls):
        raise HTTPException(409, "The questions for this concept passed their checks. Edit or hide them instead.")
    conn.execute(delete(db.questions).where(
        db.questions.c.class_id == cls.id, db.questions.c.concept == concept_id, db.questions.c.status == "review"))
    conn.execute(delete(db.content).where(
        db.content.c.class_id == cls.id, db.content.c.concept == concept_id, db.content.c.kind == "questions"))


def approve(conn, cls, concepts: list[schemas.MapConcept]):
    if not _sound_map(concepts):
        raise HTTPException(422, "Each concept may only need concepts listed above it.")
    old = {c.id: c for c in conn.execute(select(db.concepts).where(db.concepts.c.course_id == cls.course_id))}
    if not old:
        raise HTTPException(409, "Propose a map first.")
    conn.execute(delete(db.concepts).where(db.concepts.c.course_id == cls.course_id))
    for position, concept in enumerate(concepts):
        conn.execute(insert(db.concepts).values(
            course_id=cls.course_id, id=concept.id, position=position, name=concept.name,
            goal=concept.goal, needs=concept.needs,
            wrong_ideas=old[concept.id].wrong_ideas if concept.id in old else []))
    conn.execute(db.courses.update().where(db.courses.c.id == cls.course_id).values(status="ready"))
