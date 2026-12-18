"""Live AI that talks to one student: the tutor and short answer feedback."""

import re

from fastapi import HTTPException
from sqlalchemy import insert, select

from app import checks, db, learning, llm, prompts, schemas
from app.course import Course, pick
from app.lessons import need_quota

HISTORY = 6

# Shown even when live AI is unavailable, so it never depends on a model or a quota.
_DISTRESS = re.compile(
    r"suicid|kill(ing)? myself|want to die|end my life|hurt(ing)? myself|self.?harm"
    r"|khud ?kushi|aatmahatya|marna chaht|mar jaana chaht|jaan de ?d",
    re.IGNORECASE,
)
HELPLINE = {
    "en": "Please talk to a trusted adult now. In India you can call the Child Helpline on 1098, "
    "or 112 in an emergency. Both work day and night. This app does not alert anyone.",
    "hi": "Abhi kisi bharosemand bade se baat karein. India mein Child Helpline 1098 par call kar "
    "sakte hain, ya emergency mein 112 par. Dono din raat chalte hain. Yeh app kisi ko khabar "
    "nahi karta.",
}


def _guard_args(student, question) -> dict:
    if question["type"] == "number":
        return {"option": None, "letter": None, "value": question["answer"]}
    if question["type"] == "short":
        return {"option": None, "letter": None, "value": None}
    option = pick(question, student.lang)["right"]
    letter = "ABCD"[learning.option_order(student.id, question["id"]).index(0)]
    try:
        value = float(option)
    except ValueError:
        value = None
    return {"option": option, "letter": letter, "value": value}


def _remember(student_id, concept_id, message, reply):
    with db.engine().begin() as conn:
        for role, text in (("learner", message), ("tutor", reply)):
            conn.execute(insert(db.tutor_turns).values(
                id=db.uuid(), student_id=student_id, concept=concept_id, role=role, text=text,
                created_at=db.now()))


def tutor(student, course: Course, concept_id: str, message: str) -> dict:
    concept = course.concept(concept_id)
    if not concept:
        raise HTTPException(404, "That concept is not in this course.")
    if _DISTRESS.search(message):
        return {"reply": HELPLINE[student.lang], "needs_adult": True, "written_by_ai": False}

    current = student.open if student.open and student.open["concept"] == concept_id else None
    if current and current["phase"] == "check":
        raise HTTPException(403, "The tutor is back after this check.")
    question = course.question(current["qid"]) if current else None
    need_quota(student.class_id, student.id)

    with db.engine().begin() as conn:
        turns = conn.execute(select(db.tutor_turns).where(
            db.tutor_turns.c.student_id == student.id, db.tutor_turns.c.concept == concept_id
        ).order_by(db.tutor_turns.c.created_at.desc()).limit(HISTORY)).all()

    asks = current.get("asks", 0) if current else 0
    lang, level = student.lang, learning.level_for(student, concept_id)
    shown = learning.present(question, student, lang) if question else None
    asked = shown["q"] + " " + " | ".join(shown.get("options", [])) if shown else "none"
    system = prompts.TUTOR.format(
        concept=pick(concept["name"], lang), level=level, level_rules=prompts.LEVEL_RULES[level],
        question=asked, attempts=current["tries"] if current else 0, hint_step=min(3, asks + 1) if question else "none",
        course=course.title, language_rule=prompts.LANGUAGE[lang])
    history = "\n".join(f"{t.role}: {t.text}" for t in reversed(turns))
    user = f"{history}\nlearner: {message}".strip()

    def ask():
        answer, _ = llm.run("tutor", "chat", system, user, schemas.TutorReply,
                            class_id=student.class_id, student_id=student.id)
        return answer

    answer, from_ai = ask(), True
    if question and not answer.needs_adult:
        guard = _guard_args(student, question)
        if checks.reveals_answer(answer.reply, **guard):
            answer = ask()
        if checks.reveals_answer(answer.reply, **guard):
            hints = learning._hints(question, lang)
            fallback = hints[min(asks, len(hints) - 1)] if hints else (
                "Say in your own words what the question is asking." if lang == "en"
                else "Apne shabdon mein batayein ki sawal kya puch raha hai.")
            answer = schemas.TutorReply(reply=fallback, needs_adult=False)
            from_ai = False

    if current:
        with db.engine().begin() as conn:
            learning._save(conn, student, open={**current, "asks": asks + 1})
    _remember(student.id, concept_id, message, answer.reply)
    reply = answer.reply
    if answer.needs_adult:
        reply = f"{reply}\n\n{HELPLINE[lang]}"
    return {"reply": reply, "needs_adult": answer.needs_adult, "written_by_ai": from_ai}


def grade(student, course: Course, question: dict, text: str) -> dict:
    """Mark a written answer against its rubric. Python checks the quotes and decides."""
    lang = student.lang
    body = pick(question, lang)
    rubric = body["rubric"]
    ideas = {k: pick(v, lang)["name"] for k, v in course.misconceptions.items()
             if course.id == "nn" or k.startswith(f"{question['concept']}-")}
    need_quota(student.class_id, student.id)
    system = prompts.FEEDBACK.format(
        wrong_ideas="; ".join(f"{k}: {v}" for k, v in ideas.items()), language_rule=prompts.LANGUAGE[lang])
    points = "\n".join(f"{i}. {point}" for i, point in enumerate(rubric))
    user = f"Question: {body['q']}\nRubric:\n{points}\n\n<answer>\n{text}\n</answer>"
    feedback, _ = llm.run("feedback", "write", system, user, schemas.Feedback,
                          class_id=student.class_id, student_id=student.id, temperature=0)

    verdicts = ["missing"] * len(rubric)
    for point in feedback.points:
        if 0 <= point.point < len(rubric) and point.verdict != "missing" and point.quote \
                and checks.quoted_in(point.quote, text):
            verdicts[point.point] = point.verdict
    correct = "missing" not in verdicts and verdicts.count("met") * 2 >= len(verdicts)
    return {
        "correct": correct,
        "misconception": feedback.misconception if feedback.misconception in ideas else None,
        "points": [{"point": p, "verdict": v} for p, v in zip(rubric, verdicts)],
        "good": feedback.good if "met" in verdicts or "partly" in verdicts else None,
        "fix": feedback.fix, "next": feedback.next,
    }
