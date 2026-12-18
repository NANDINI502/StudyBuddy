"""The teacher's view of a class: who needs what, and the controls."""

import csv
import io
from collections import Counter, defaultdict

from fastapi import HTTPException
from sqlalchemy import delete, func, insert, select, update

from app import auth, course as courses, db, learning, lessons, llm, mastery, numeric, prompts, quota, schemas
from app.config import settings
from app.course import BUILTIN, Course, builtin, pick

HELP_WRONG_STREAK = 3
HELP_FAILED_CHECKS = 2
SYMBOLS = {"new": "●", "some": "■", "strong": "▲"}


def create_class(conn, name: str, lang: str, custom: bool) -> dict:
    class_id, token = db.uuid(), auth.new_token()
    code = auth.new_code()
    while conn.scalar(select(db.classes.c.id).where(db.classes.c.code == code)):
        code = auth.new_code()
    moment = db.now()
    conn.execute(insert(db.classes).values(
        id=class_id, code=code, name=name, course_id=db.uuid() if custom else BUILTIN,
        teacher_hash=auth.digest(token), lang=lang, is_demo=False, created_at=moment,
        last_used=moment))
    return {"class_id": class_id, "code": code, "teacher_token": token}


def touch(conn, cls):
    conn.execute(update(db.classes).where(db.classes.c.id == cls.id).values(last_used=db.now()))


def _rows(conn, table, column, ids):
    grouped = defaultdict(list)
    if ids:
        for row in conn.execute(select(table).where(column.in_(ids))):
            grouped[row.student_id].append(row)
    return grouped


def _need_help(course: Course, records, lang: str) -> list[str]:
    reasons = []
    for record in records:
        concept = course.concept(record.concept)
        if not concept or record.mastered_at:
            continue
        name = pick(concept["name"], lang)
        if record.wrong_streak >= HELP_WRONG_STREAK:
            reasons.append(
                f"{record.wrong_streak} wrong answers in a row on {name}" if lang == "en"
                else f"{name} par lagataar {record.wrong_streak} galat jawab")
        if record.failed_checks >= HELP_FAILED_CHECKS:
            reasons.append(
                f"{record.failed_checks} checks not passed on {name}" if lang == "en"
                else f"{name} ke {record.failed_checks} checks pass nahi hue")
    return reasons


def dashboard(conn, cls, lang: str) -> dict:
    course = courses.load(conn, cls)
    students = conn.execute(select(db.students).where(db.students.c.class_id == cls.id)
                            .order_by(db.students.c.nickname)).all()
    ids = [s.id for s in students]
    records = _rows(conn, db.mastery, db.mastery.c.student_id, ids)
    attempts = _rows(conn, db.attempts, db.attempts.c.student_id, ids)
    mastered = Counter()
    shown, fixed, example = defaultdict(set), defaultdict(set), {}
    rows = []

    for student in students:
        for record in records[student.id]:
            if record.mastered_at:
                mastered[record.concept] += 1
        ever, put_right = learning.mistakes(attempts[student.id])
        for idea in ever:
            shown[idea].add(student.id)
        for idea in put_right:
            fixed[idea].add(student.id)
        for attempt in attempts[student.id]:
            if attempt.misconception:
                example.setdefault(attempt.misconception, attempt.question_id)
        latest = max(attempts[student.id], key=lambda a: a.created_at, default=None)
        current = latest and course.concept(latest.concept)
        rows.append({
            "id": student.id, "nickname": student.nickname,
            "level": student.forced or student.level, "forced": bool(student.forced),
            "current": pick(current["name"], lang) if current else None,
            "mastered": sum(bool(r.mastered_at and course.concept(r.concept)) for r in records[student.id]),
            "last_active": student.last_active.isoformat() + "Z",
            "help": _need_help(course, records[student.id], lang),
            "open_ideas": sorted(ever - put_right),
        })

    stuck = []
    for idea, who in sorted(shown.items(), key=lambda item: -len(item[1])):
        if idea not in course.misconceptions:
            continue
        stuck.append({"id": idea, "name": pick(course.misconceptions[idea], lang)["name"],
                      "count": len(who), "fixed": len(fixed[idea] & who),
                      "question": _revealing_question(course, example.get(idea), idea, lang),
                      "demo": course.misconceptions[idea].get("demo")})

    reports = conn.execute(select(db.reports).where(db.reports.c.class_id == cls.id)
                           .order_by(db.reports.c.created_at.desc()).limit(20)).all()
    return {
        "class": {"id": cls.id, "name": cls.name, "code": cls.code, "demo": cls.is_demo,
                  "builtin": course.id == BUILTIN, "ready": course.ready, "lang": cls.lang},
        "concepts": [{"id": c["id"], "name": pick(c["name"], lang), "needs": c["needs"],
                      "x": c["x"], "y": c["y"], "mastered": mastered[c["id"]]}
                     for c in course.concepts],
        "students": rows,
        "stuck": stuck,
        "groups": _groups(course, rows, lang),
        "ai_used": quota._count(conn, db.llm_usage.c.class_id, cls.id),
        "ai_limit": settings().per_class_per_day,
        "reports": [{"concept": r.concept, "text": r.text} for r in reports],
    }


def _revealing_question(course: Course, question_id, idea, lang):
    question = course.question(question_id) if question_id else None
    if not question or question["type"] != "choice":
        return None
    text = pick(question, lang)
    chose = next((w[0] for w, tag in zip(text["wrong"], question["tags"]) if tag == idea), None)
    return {"q": text["q"], "chose": chose, "right": text["right"]}


def _groups(course: Course, students, lang) -> list[dict]:
    """Students who share an unfixed wrong idea, largest first. Nobody is listed twice."""
    by_idea = defaultdict(list)
    for student in students:
        for idea in student["open_ideas"]:
            if idea in course.misconceptions:
                by_idea[idea].append(student["nickname"])
    groups, placed = [], set()
    for idea, names in sorted(by_idea.items(), key=lambda item: -len(item[1])):
        fresh = [n for n in names if n not in placed]
        if len(fresh) < 2:
            continue
        name = pick(course.misconceptions[idea], lang)["name"]
        reason = f"They all think {name}." if lang == "en" else f"Sabko lagta hai ki {name}."
        groups.append({"students": fresh, "reason": reason, "idea": idea})
        placed.update(fresh)
    return groups[:5]


def student_of(conn, cls, student_id):
    row = conn.execute(select(db.students).where(
        db.students.c.id == student_id, db.students.c.class_id == cls.id)).first()
    if not row:
        raise HTTPException(404, "That student is not in this class.")
    return row


def set_level(conn, cls, student_id, level):
    student_of(conn, cls, student_id)
    conn.execute(update(db.students).where(db.students.c.id == student_id).values(forced=level, open=None))


def _delete_students(conn, ids: list[str]):
    if not ids:
        return
    for table in (db.sessions, db.attempts, db.mastery, db.tutor_turns, db.live_answers):
        conn.execute(delete(table).where(table.c.student_id.in_(ids)))
    conn.execute(delete(db.students).where(db.students.c.id.in_(ids)))


def remove_student(conn, cls, student_id):
    student_of(conn, cls, student_id)
    _delete_students(conn, [student_id])


def delete_class(conn, cls):
    ids = [r.id for r in conn.execute(select(db.students.c.id).where(db.students.c.class_id == cls.id))]
    _delete_students(conn, ids)
    live = select(db.live_questions.c.id).where(db.live_questions.c.class_id == cls.id)
    conn.execute(delete(db.live_answers).where(db.live_answers.c.live_id.in_(live)))
    if cls.course_id != BUILTIN:
        conn.execute(delete(db.concepts).where(db.concepts.c.course_id == cls.course_id))
    for table in (db.courses, db.content, db.questions, db.live_questions, db.reports):
        conn.execute(delete(table).where(table.c.class_id == cls.id))
    conn.execute(delete(db.llm_usage).where(db.llm_usage.c.class_id == cls.id))
    conn.execute(delete(db.classes).where(db.classes.c.id == cls.id))


def export_csv(conn, cls, lang) -> str:
    board = dashboard(conn, cls, lang)
    course = courses.load(conn, cls)
    ids = [s["id"] for s in board["students"]]
    records = _rows(conn, db.mastery, db.mastery.c.student_id, ids)
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["nickname", "level", "last_active",
                     *(pick(c["name"], lang) for c in course.concepts), "may_need_help"])
    moment = db.now()
    for student in board["students"]:
        found = {r.concept: r for r in records[student["id"]]}
        states = []
        for concept in course.concepts:
            record = found.get(concept["id"])
            state = record and mastery.State(p=record.p, answers=record.answers,
                                             mastered_at=record.mastered_at, due_at=record.due_at)
            states.append(mastery.status(state, moment) + (f" {record.p:.2f}" if record else ""))
        cells = [student["nickname"], student["level"] or "", student["last_active"], *states,
                 "; ".join(student["help"])]
        writer.writerow([_safe_cell(c) for c in cells])
    return out.getvalue()


def _safe_cell(value: str) -> str:
    """Stop a spreadsheet from running a nickname as a formula."""
    return "'" + value if value.startswith(("=", "+", "-", "@", "\t")) else value


# Lessons and questions


def question_list(conn, cls, concept_id: str, lang: str) -> list[dict]:
    course = courses.load(conn, cls)
    out = []
    for question in course.questions.values():
        if question["concept"] != concept_id or question["type"] != "choice":
            continue
        text = pick(question, lang)
        out.append({"id": question["id"], "tier": question["tier"], "q": text["q"],
                    "options": [text["right"], *(w[0] for w in text["wrong"])],
                    "hidden": question["id"] in course.hidden})
    return sorted(out, key=lambda q: (q["tier"], q["id"]))


def edit_question(conn, cls, edit: schemas.QuestionEdit):
    course = courses.load(conn, cls)
    question = course.questions.get(edit.question_id)
    if not question or question["type"] != "choice":
        raise HTTPException(404, "That question is not in this course.")
    concept = question["concept"]
    if edit.hidden is not None:
        if edit.hidden:
            lessons.put(conn, cls.id, concept, "question_hidden", edit.question_id, "all", {})
        else:
            conn.execute(delete(db.content).where(
                db.content.c.class_id == cls.id, db.content.c.kind == "question_hidden",
                db.content.c.key == edit.question_id))
    if edit.q is not None and edit.options is not None:
        options = [o.strip() for o in edit.options]
        if len(set(options)) != 4 or not all(options):
            raise HTTPException(422, "Give four different options. The first is the correct one.")
        text = pick(question, edit.lang)
        body = {"q": edit.q, "right": options[0],
                "wrong": [[option, old[1]] for option, old in zip(options[1:], text["wrong"])]}
        lessons.put(conn, cls.id, concept, "question_edit", edit.question_id, edit.lang, body)


def edit_lesson(conn, cls, edit: schemas.LessonEdit):
    course = courses.load(conn, cls)
    if not course.concept(edit.concept):
        raise HTTPException(404, "That concept is not in this course.")
    where = (db.content.c.class_id == cls.id, db.content.c.concept == edit.concept,
             db.content.c.key == edit.level, db.content.c.lang == edit.lang)
    conn.execute(delete(db.content).where(*where, db.content.c.kind == "lesson_hidden"))
    if edit.hidden:
        lessons.put(conn, cls.id, edit.concept, "lesson_hidden", edit.level, edit.lang, {})
    if edit.cards is not None:
        conn.execute(delete(db.content).where(*where, db.content.c.kind == "lesson_edit"))
        cards = [c.strip() for c in edit.cards if c.strip()]
        if cards:
            lessons.put(conn, cls.id, edit.concept, "lesson_edit", edit.level, edit.lang, {"cards": cards})


def mark_checked(conn, cls, concept_id: str):
    conn.execute(update(db.content).where(
        db.content.c.class_id == cls.id, db.content.c.concept == concept_id,
        db.content.c.kind == "lesson").values(checked=True))


# Live question


def start_live(conn, cls, question_id: str):
    course = courses.load(conn, cls)
    question = course.question(question_id)
    if not question or question["type"] != "choice":
        raise HTTPException(404, "Pick a multiple choice question from this course.")
    end_live(conn, cls)
    conn.execute(insert(db.live_questions).values(
        id=db.uuid(), class_id=cls.id, concept=question["concept"], question_id=question_id,
        revealed=False, open=True, created_at=db.now()))


def reveal_live(conn, cls):
    conn.execute(update(db.live_questions).where(
        db.live_questions.c.class_id == cls.id, db.live_questions.c.open).values(revealed=True))


def end_live(conn, cls):
    conn.execute(update(db.live_questions).where(db.live_questions.c.class_id == cls.id).values(open=False))


def live_board(conn, cls, lang: str) -> dict | None:
    row = conn.execute(select(db.live_questions).where(
        db.live_questions.c.class_id == cls.id, db.live_questions.c.open)).first()
    if not row:
        return None
    course = courses.load(conn, cls)
    question = course.question(row.question_id)
    if not question:
        return None
    text = pick(question, lang)
    counts = dict(conn.execute(select(db.live_answers.c.choice, func.count())
                               .where(db.live_answers.c.live_id == row.id)
                               .group_by(db.live_answers.c.choice)).all())
    options = [text["right"], *(w[0] for w in text["wrong"])]
    # A fixed shuffle per live question, so the correct bar is not always first.
    order = learning.option_order(row.id, row.question_id)
    bars = []
    for index in order:
        bar = {"text": options[index], "count": counts.get(index, 0)}
        if row.revealed:
            bar["correct"] = index == 0
            tag = question["tags"][index - 1] if index else None
            idea = course.misconceptions.get(tag) if isinstance(tag, str) else None
            bar["idea"] = pick(idea, lang)["name"] if idea else None
        bars.append(bar)
    return {"q": text["q"], "bars": bars, "revealed": row.revealed, "answers": sum(counts.values())}


# Worksheets and reteach


def worksheets(conn, cls, concept_id: str, lang: str) -> dict:
    course = courses.load(conn, cls)
    concept = course.concept(concept_id)
    if not concept:
        raise HTTPException(404, "That concept is not in this course.")
    sheets = []
    for level, tier in (("new", 1), ("some", 2), ("strong", 3)):
        pool = sorted(course.bank(concept_id, tier=tier) or course.bank(concept_id),
                      key=lambda q: q["id"])[:3]
        questions, key = [], []
        for question in pool:
            text = pick(question, lang)
            options = [text["right"], *(w[0] for w in text["wrong"])]
            order = learning.option_order(f"sheet-{cls.id}", question["id"])
            questions.append({"q": text["q"], "options": [options[i] for i in order]})
            key.append(f"{'ABCD'[order.index(0)]}. {text['right']}")
        example = None
        for index, kind in enumerate(course.number_kinds(concept_id)[:1] * 2):
            item = numeric.build(kind, 100 * tier + index)
            if level == "new" and index == 0:
                example = {"q": numeric.prompt(item, lang), "steps": item["steps"]}
                continue
            questions.append({"q": numeric.prompt(item, lang), "options": None})
            key.append(f"{round(item['answer'], 2)} ({'; '.join(item['steps'])})")
        sheets.append({"level": level, "symbol": SYMBOLS[level], "example": example,
                       "questions": questions, "key": key})
    return {"concept": pick(concept["name"], lang), "goal": pick(concept["goal"], lang), "sheets": sheets}


def reteach(cls, idea_id: str, lang: str) -> dict | None:
    """Ready made for built in ideas. Written once by AI for a custom course."""
    with db.engine().begin() as conn:
        course = courses.load(conn, cls)
    idea = course.misconceptions.get(idea_id)
    if not idea:
        raise HTTPException(404, "That idea is not part of this course.")
    text = pick(idea, lang)
    if course.id == BUILTIN:
        plan = {k: text[k] for k in ("open", "show", "check")}
        return {"name": text["name"], "fix": text["fix"], "demo": idea["demo"], **plan}

    def write():
        lessons.need_quota(cls.id, None)
        system = prompts.RETEACH.format(course=course.title, idea=text["name"], fix=text["fix"], language_rule=prompts.LANGUAGE[lang])
        plan, _ = llm.run("reteach", "write", system, "Write the plan.", schemas.Reteach, class_id=cls.id)
        return plan.model_dump()

    plan = lessons.once(cls.id, idea_id.split("-")[0], "reteach", idea_id, lang, write)
    return plan and {"name": text["name"], "fix": text["fix"], "demo": None, **plan}


def builtin_ideas(lang: str) -> list[dict]:
    return [{"id": key, "name": pick(idea, lang)["name"]} for key, idea in builtin()["misconceptions"].items()]
