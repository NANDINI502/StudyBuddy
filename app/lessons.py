"""Lessons: built in ones are read from files, others are written once per class and stored."""

import logging
from datetime import timedelta

from sqlalchemy import insert, select, update
from sqlalchemy.exc import IntegrityError

from app import checks, db, llm, prompts, quota
from app.course import BUILTIN, Course, builtin, pick

log = logging.getLogger("layerwise.lessons")

LEASE = timedelta(seconds=60)
MAX_VERSIONS = 3
MIN_QUESTIONS = 3
SOLO = "solo"


def _where(class_id, concept, kind, key, lang):
    c = db.content.c
    return (c.class_id == class_id, c.concept == concept, c.kind == kind, c.key == key, c.lang == lang)


def stored(conn, class_id, concept, kind, key, lang):
    return conn.execute(select(db.content).where(*_where(class_id, concept, kind, key, lang))).first()


def put(conn, class_id, concept, kind, key, lang, body, *, status="ready", checked=False):
    values = dict(body=body, status=status, lease_until=None, checked=checked)
    done = conn.execute(update(db.content).where(*_where(class_id, concept, kind, key, lang)).values(**values))
    if not done.rowcount:
        conn.execute(insert(db.content).values(
            id=db.uuid(), class_id=class_id, concept=concept, kind=kind, key=key, lang=lang,
            created_at=db.now(), **values))


def _claim(class_id, concept, kind, key, lang):
    """('ready', body), ('mine', None) if this request should write, or ('writing', None)."""
    try:
        with db.engine().begin() as conn:
            row = stored(conn, class_id, concept, kind, key, lang)
            lease = db.now() + LEASE
            if not row:
                put(conn, class_id, concept, kind, key, lang, None, status="writing")
            elif row.status == "ready":
                return "ready", row.body
            elif row.lease_until and row.lease_until > db.now():
                return "writing", None
            conn.execute(update(db.content).where(*_where(class_id, concept, kind, key, lang))
                         .values(status="writing", lease_until=lease))
            return "mine", None
    except IntegrityError:
        return "writing", None


def once(class_id, concept, kind, key, lang, write):
    """Run `write` in one request only. Others get None and poll."""
    state, body = _claim(class_id, concept, kind, key, lang)
    if state == "ready":
        return body
    if state == "writing":
        return None
    try:
        body = write()
    except Exception:
        with db.engine().begin() as conn:
            conn.execute(db.content.delete().where(*_where(class_id, concept, kind, key, lang)))
        raise
    with db.engine().begin() as conn:
        put(conn, class_id, concept, kind, key, lang, body)
    return body


def need_quota(class_id, student_id):
    with db.engine().begin() as conn:
        if not quota.left(conn, class_id=class_id, student_id=student_id):
            raise llm.Unavailable("quota")


def notes_for(conn, course: Course) -> str:
    notes = conn.scalar(select(db.courses.c.notes).where(db.courses.c.id == course.id))
    return f"<notes>\n{notes}\n</notes>" if notes else ""


# Reading


def view(conn, cls, course: Course, concept_id: str, level: str, lang: str, interest="none") -> dict | None:
    """The lesson as shown. None means an AI lesson that has not been written yet."""
    class_id = cls.id if cls else SOLO
    hidden = cls and stored(conn, class_id, concept_id, "lesson_hidden", level, lang)
    edit = cls and stored(conn, class_id, concept_id, "lesson_edit", level, lang)
    base = {"concept": concept_id, "level": level, "cards": [], "example": None, "predict": None,
            "play": None, "analogy": None, "demo": None, "written_by_ai": False, "checked": True,
            "bridge": None, "not_covered": [], "hidden": bool(hidden)}

    if course.id == BUILTIN:
        data = builtin()
        lesson = data["lessons"][concept_id]
        body = pick(lesson[level], lang)
        play = pick(lesson["play"], lang)
        predict = lesson["predict"]
        base.update(
            cards=body["cards"],
            example={**body["example"], "answer": lesson[level].get("answer")},
            predict={**pick(predict, lang), "answer": predict["answer"]},
            play={"goal": play["goal"], "notice": play["notice"][level]},
            demo=concept_id,
        )
        if level == "new" and interest in lesson["analogy"]:
            base["analogy"] = pick(lesson["analogy"][interest], lang)
    else:
        row = stored(conn, class_id, concept_id, "lesson", level, lang)
        if row and row.status == "ready":
            body = row.body
            base.update(
                cards=body["cards"],
                example={"setup": body["example_setup"], "steps": body["example_steps"]},
                predict={"q": body["predict_q"], "options": body["predict_options"],
                         "answer": body["predict_answer"], "reveal": body["predict_reveal"]},
                not_covered=body["not_covered"], written_by_ai=True, checked=row.checked,
            )
        elif not edit:
            return None

    if edit:
        base["cards"] = edit.body["cards"]
    if hidden:
        base.update(cards=[], example=None, predict=None, analogy=None)
    return base


# Writing AI lessons and questions


def _wrong_ideas(course: Course, concept_id: str, lang: str) -> dict[str, str]:
    return {key: pick(idea, lang)["name"] for key, idea in course.misconceptions.items()
            if key.startswith(f"{concept_id}-")}


def write_lesson(cls, course: Course, concept_id, level, lang, student_id):
    concept = course.concept(concept_id)
    ids = [c["id"] for c in course.concepts]
    position = ids.index(concept_id)
    names = [pick(c["name"], lang) for c in course.concepts]
    with db.engine().begin() as conn:
        notes = notes_for(conn, course)

    def write():
        need_quota(cls.id, student_id)
        system = prompts.LESSON_WRITER.format(course=course.title,
            goal=pick(concept["goal"], lang), level_rules=prompts.LEVEL_RULES[level],
            mastered_concepts=", ".join(names[:position]) or "nothing yet",
            later_concepts=", ".join(names[position + 1:]) or "nothing", interest="none",
            wrong_ideas="; ".join(_wrong_ideas(course, concept_id, lang).values()) or "none listed",
            language_rule=prompts.LANGUAGE[lang])
        user = f"Concept: {pick(concept['name'], lang)}\n{notes}"
        for _ in range(2):
            lesson, _model = llm.run("lesson", "lesson", system, user, llm_schema("Lesson"),
                                     class_id=cls.id, student_id=student_id)
            example = "\n".join([lesson.example_setup, *lesson.example_steps])
            if (not checks.lesson_problems(lesson.cards, level, example, any_subject=course.id != BUILTIN)
                    and lesson.predict_right in lesson.predict_options):
                return {**lesson.model_dump(exclude={"predict_right"}),
                        "predict_answer": lesson.predict_options.index(lesson.predict_right),
                        "not_covered": lesson.not_covered if notes else []}
        raise llm.Unavailable("rejected")

    return once(cls.id, concept_id, "lesson", level, lang, write)


def llm_schema(name: str):
    from app import schemas

    return getattr(schemas, name)


def _blind_solve(cls, questions, student_id) -> list[bool]:
    """The checking model answers without seeing the key."""
    user = "\n\n".join(
        f"Question {n}: {q.q}\n" + "\n".join(f"{i}. {option}" for i, option in enumerate(q.options))
        for n, q in enumerate(questions)
    )
    solved, _ = llm.run("solve", "check", prompts.SOLVER, user, llm_schema("Solutions"),
                        class_id=cls.id, student_id=student_id, temperature=0)
    picked = {s.number: s.answer for s in solved.solutions}
    return [picked.get(n) == q.answer for n, q in enumerate(questions)]


def _as_bank(question, lang: str) -> dict:
    """AI questions are stored in the same shape as the built in bank."""
    order = [question.answer, *(i for i in range(4) if i != question.answer)]
    return {
        "type": "choice", "tier": question.tier, "tags": [question.tags[i] for i in order[1:]],
        lang: {
            "q": question.q, "right": question.options[question.answer], "why": question.why,
            "wrong": [[question.options[i], question.feedback[i] or question.why] for i in order[1:]],
            "hints": question.hints,
        },
    }


def write_questions(cls, course: Course, concept_id, lang, student_id):
    concept = course.concept(concept_id)
    ideas = _wrong_ideas(course, concept_id, lang)
    with db.engine().begin() as conn:
        notes = notes_for(conn, course)

    def write():
        need_quota(cls.id, student_id)
        system = prompts.QUESTION_WRITER.format(course=course.title,
            concept=pick(concept["name"], lang), goal=pick(concept["goal"], lang),
            wrong_ideas="; ".join(f"{k}: {v}" for k, v in ideas.items()) or "none, always null",
            language_rule=prompts.LANGUAGE[lang])
        passed, short = [], None
        for _ in range(2):  # one rewrite for whatever fails
            batch, _model = llm.run("questions", "author", system, notes or "No notes.",
                                    llm_schema("QuestionSet"), class_id=cls.id, student_id=student_id)
            if not short and checks.rubric_is_sound(batch.rubric):
                short = {"type": "short", "tier": 2,
                         lang: {"q": batch.short_question, "rubric": batch.rubric}}
            sound = [
                q for q in batch.questions
                if len(q.tags) == len(q.feedback) == 4 and 1 <= q.tier <= 3
                and not checks.question_problems(q.model_dump(), set(ideas))
            ]
            if sound:
                agreed = _blind_solve(cls, sound, student_id)
                passed += [q for q, ok in zip(sound, agreed) if ok]
            log.info("questions written=%s sound=%s passed=%s", len(batch.questions), len(sound), len(passed))
            if len(passed) >= 5:
                break

        status = "ok" if len(passed) >= MIN_QUESTIONS else "review"
        bodies = [_as_bank(q, lang) for q in passed[:6]] + ([short] if short else [])
        with db.engine().begin() as conn:
            for body in bodies:
                conn.execute(insert(db.questions).values(
                    id=f"ai-{db.uuid()}", class_id=cls.id, concept=concept_id, lang=lang,
                    body=body, status=status))
        return {"passed": len(passed), "status": status}

    return once(cls.id, concept_id, "questions", "set", lang, write)


# Explain another way


def another_way(cls, course: Course, concept_id, level, lang, interest, seen, student_id):
    class_id = cls.id if cls else SOLO
    with db.engine().begin() as conn:
        rows = conn.execute(select(db.content).where(
            db.content.c.class_id == class_id, db.content.c.concept == concept_id,
            db.content.c.kind == "another", db.content.c.lang == lang,
            db.content.c.key.startswith(f"{level}:{interest}:"), db.content.c.status == "ready",
        ).order_by(db.content.c.created_at)).all()
    if seen < len(rows):
        return rows[seen].body
    if len(rows) >= MAX_VERSIONS:
        return rows[seen % MAX_VERSIONS].body

    concept = course.concept(concept_id)

    def write():
        need_quota(cls.id if cls else None, student_id)
        system = prompts.EXPLAIN.format(course=course.title,
            concept=pick(concept["name"], lang), goal=pick(concept["goal"], lang),
            level_rules=prompts.LEVEL_RULES[level], interest=interest,
            language_rule=prompts.LANGUAGE[lang])
        with db.engine().begin() as conn:
            shown = view(conn, cls, course, concept_id, level, lang)
        result, _model = llm.run("explain", "write", system,
                                 "Lesson shown:\n" + "\n".join(shown["cards"] if shown else []),
                                 llm_schema("Explanation"), class_id=cls.id if cls else None,
                                 student_id=student_id)
        cards = result.cards[:2]
        if not cards or checks.lesson_problems(cards, level, any_subject=course.id != BUILTIN):
            raise llm.Unavailable("rejected")
        return {"cards": cards}

    return once(class_id, concept_id, "another", f"{level}:{interest}:{len(rows)}", lang, write)
