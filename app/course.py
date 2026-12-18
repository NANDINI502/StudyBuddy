"""One view of a course, whether it ships with the app or was written by AI for a class."""

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from sqlalchemy import select

from app import db, numeric

BUILTIN = "nn"
ROOT = Path(__file__).parent / "courses" / "neural_networks"


def _read(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


@lru_cache
def builtin():
    concepts = _read("concepts.json")
    banks = {c["id"]: _read(f"questions/{c['id']}.json") for c in concepts}
    return {
        "concepts": concepts,
        "lessons": {c["id"]: _read(f"lessons/{c['id']}.json") for c in concepts},
        "questions": {
            q["id"]: {**q, "concept": cid, "type": kind}
            for cid, bank in banks.items()
            for kind in ("choice", "short")
            for q in bank[kind]
        },
        "misconceptions": _read("misconceptions.json"),
        "bridges": _read("bridges.json"),
    }


@lru_cache
def catalog():
    """Domains, their subjects and topics, for the teacher to choose from."""
    return json.loads((ROOT.parent / "catalog.json").read_text(encoding="utf-8"))


def pick(value: dict, lang: str):
    """A translated field, falling back to whatever language it was written in."""
    return value.get(lang) or value.get("en") or next(iter(value.values()))


@dataclass
class Course:
    id: str
    concepts: list[dict]
    questions: dict[str, dict]
    misconceptions: dict[str, dict]
    hidden: set[str]
    ready: bool = True  # False until the teacher approves the map
    title: str = "Neural networks"

    def concept(self, concept_id: str) -> dict | None:
        return next((c for c in self.concepts if c["id"] == concept_id), None)

    def bank(self, concept_id: str, kind: str = "choice", tier: int | None = None):
        return [
            q for q in self.questions.values()
            if q["concept"] == concept_id and q["type"] == kind and q["id"] not in self.hidden
            and (tier is None or q["tier"] == tier)
        ]

    def question(self, question_id: str) -> dict | None:
        if question_id.startswith("num:"):
            _, kind, seed = question_id.split(":")
            return {**numeric.build(kind, int(seed)), "type": "number"}
        return self.questions.get(question_id)

    def number_kinds(self, concept_id: str) -> list[str]:
        return numeric.kinds_for(concept_id) if self.id == BUILTIN else []


def load(conn, cls=None) -> Course:
    """The course a class is taking, with the teacher's edits applied. `None` means solo."""
    course_id = cls.course_id if cls else BUILTIN
    edits, hidden = {}, set()
    if cls:
        for row in conn.execute(
            select(db.content).where(
                db.content.c.class_id == cls.id,
                db.content.c.kind.in_(("question_edit", "question_hidden")),
            )
        ):
            if row.kind == "question_hidden":
                hidden.add(row.key)
            else:
                edits[(row.key, row.lang)] = row.body

    ready, title = True, "Neural networks"
    if course_id == BUILTIN:
        data = builtin()
        concepts, bank, wrong = data["concepts"], dict(data["questions"]), data["misconceptions"]
    else:
        concepts, bank, wrong = _custom(conn, cls)
        row = conn.execute(select(db.courses.c.status, db.courses.c.title).where(db.courses.c.id == course_id)).first()
        ready, title = bool(row and row.status == "ready"), row.title if row else ""

    for (question_id, lang), body in edits.items():
        if question_id in bank:
            bank[question_id] = {**bank[question_id], lang: {**bank[question_id][lang], **body}}
    return Course(course_id, concepts, bank, wrong, hidden, ready, title)


def _custom(conn, cls):
    rows = conn.execute(
        select(db.concepts)
        .where(db.concepts.c.course_id == cls.course_id)
        .order_by(db.concepts.c.position)
    ).all()
    concepts, wrong = [], {}
    depth: dict[str, int] = {}
    for row in rows:
        depth[row.id] = 1 + max((depth.get(n, 0) for n in row.needs), default=-1)
        level = [c for c in concepts if depth[c["id"]] == depth[row.id]]
        concepts.append({
            "id": row.id,
            "needs": row.needs,
            "name": {cls.lang: row.name},
            "goal": {cls.lang: row.goal},
            "x": 80 + 190 * depth[row.id],
            "y": 100 + 120 * len(level),
        })
        for idea in row.wrong_ideas:
            wrong[idea["id"]] = {cls.lang: {"name": idea["name"], "fix": idea["fix"]}, "demo": None}

    bank = {}
    for row in conn.execute(
        select(db.questions).where(db.questions.c.class_id == cls.id, db.questions.c.status == "ok")
    ):
        bank[row.id] = {**row.body, "id": row.id, "concept": row.concept}
    return concepts, bank, wrong
