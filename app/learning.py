"""The student's side: placement, questions, marking, mastery and progress."""

import hashlib
from dataclasses import asdict
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import delete, func, insert, select, update

from app import auth, db, mastery, numeric, placement, quota
from app.course import BUILTIN, Course, pick

PLACEMENT_ORDER = ("c2", "c5", "c4", "c6", "c3", "c7", "c8", "c1")
TRY_QUESTIONS = 3
CHECK_MAX = 6
CHECK_MAX_WRONG = 2
LOW_AI = 3


def _hash(*parts) -> str:
    return hashlib.sha256(":".join(map(str, parts)).encode()).hexdigest()


def option_order(student_id: str, question_id: str) -> list[int]:
    """Shuffled positions. Canonical option 0 is the correct one."""
    return sorted(range(4), key=lambda i: _hash(student_id, question_id, i))


def _save(conn, student, **changes):
    conn.execute(update(db.students).where(db.students.c.id == student.id).values(**changes))


def fresh(conn, student_id):
    return conn.execute(select(db.students).where(db.students.c.id == student_id)).one()


# Joining


def create(conn, class_id, nickname, lang="en"):
    student_id, token, resume_code = db.uuid(), auth.new_token(), auth.new_code(8)
    moment = db.now()
    conn.execute(insert(db.students).values(
        id=student_id, class_id=class_id, nickname=nickname, resume_hash=auth.digest(resume_code),
        lang=lang, interest="none", levels={}, rounds={}, created_at=moment, last_active=moment,
    ))
    conn.execute(insert(db.sessions).values(token_hash=auth.digest(token), student_id=student_id))
    return student_id, token, resume_code


def resume(conn, class_id, resume_code) -> str | None:
    row = conn.execute(select(db.students).where(
        db.students.c.class_id == class_id,
        db.students.c.resume_hash == auth.digest(resume_code.upper()),
    )).first()
    if not row:
        return None
    token = auth.new_token()
    conn.execute(insert(db.sessions).values(token_hash=auth.digest(token), student_id=row.id))
    return token


# Reading state


def states(conn, student_id) -> dict[str, mastery.State]:
    fields = mastery.State.__dataclass_fields__
    return {
        row.concept: mastery.State(**{name: getattr(row, name) for name in fields})
        for row in conn.execute(select(db.mastery).where(db.mastery.c.student_id == student_id))
    }


def level_for(student, concept_id: str) -> str:
    """A teacher's choice wins over the automatic level."""
    return student.forced or student.levels.get(concept_id) or student.level or "some"


def _next_step(course: Course, student, found: dict) -> dict | None:
    moment = db.now()
    status = {c["id"]: mastery.status(found.get(c["id"]), moment) for c in course.concepts}
    ids = [c["id"] for c in course.concepts]
    for concept_id in ids:
        if status[concept_id] == "review":
            return {"concept": concept_id, "kind": "review"}
    start = ids.index(student.start) if student.start in ids else 0
    for concept_id in ids[start:] + ids[:start]:
        if status[concept_id] != "mastered":
            return {"concept": concept_id, "kind": status[concept_id]}
    return None


def overview(conn, student, course: Course, cls) -> dict:
    found = states(conn, student.id)
    moment, lang = db.now(), student.lang
    concepts = []
    for c in course.concepts:
        status = mastery.status(found.get(c["id"]), moment)
        missing = [n for n in c["needs"] if not (found.get(n) and found[n].mastered_at)]
        concepts.append({
            "id": c["id"], "name": pick(c["name"], lang), "goal": pick(c["goal"], lang),
            "needs": c["needs"], "x": c["x"], "y": c["y"], "status": status,
            "level": level_for(student, c["id"]),
            "helps_first": [pick(course.concept(n)["name"], lang) for n in missing],
        })
    left = quota.left(conn, class_id=student.class_id, student_id=student.id)
    return {
        "nickname": student.nickname, "lang": lang, "interest": student.interest,
        "level": student.level, "start": student.start,
        "class_name": cls.name if cls else None, "ready": course.ready, "builtin": course.id == BUILTIN,
        "concepts": concepts, "next": _next_step(course, student, found),
        "ai_left": left if left <= LOW_AI else None,
    }


# Placement


def _placement_rows(conn, student_id):
    return conn.execute(select(db.attempts).where(
        db.attempts.c.student_id == student_id, db.attempts.c.phase == "placement"
    ).order_by(db.attempts.c.created_at)).all()


def _placement_pick(course: Course, student_id: str, tier: int, rows) -> dict | None:
    used_concepts = {r.concept for r in rows}
    used = {r.question_id for r in rows}
    ids = [c["id"] for c in course.concepts]
    order = [c for c in PLACEMENT_ORDER if c in ids] if course.id == BUILTIN else ids
    for concept_id in sorted(order, key=lambda c: c in used_concepts):
        candidates = [q for q in course.bank(concept_id, tier=tier) if q["id"] not in used]
        if candidates:
            return min(candidates, key=lambda q: _hash(student_id, q["id"]))
    return None


def present(question: dict, student, lang: str) -> dict:
    """A question as the browser may see it: no key, no rubric."""
    out = {"id": question["id"], "type": question["type"], "concept": question["concept"]}
    if question["type"] == "number":
        out["q"] = numeric.prompt(question, lang)
    elif question["type"] == "short":
        out["q"] = pick(question, lang)["q"]
    else:
        text = pick(question, lang)
        options = [text["right"], *(w[0] for w in text["wrong"])]
        out["q"] = text["q"]
        out["options"] = [options[i] for i in option_order(student.id, question["id"])]
    return out


def placement_state(conn, student, course: Course) -> dict:
    if not course.concepts:
        return {"done": False, "waiting": True}
    rows = _placement_rows(conn, student.id)
    if student.level:
        right = sum(r.correct for r in rows)
        return {"done": True, "level": student.level, "start": student.start,
                "right": right, "total": len(rows),
                "between": bool(rows) and placement.result([(r.tier, r.correct) for r in rows])[1]}

    answers = [(r.tier, r.correct) for r in rows]
    tier = placement.next_tier(answers)
    question = _placement_pick(course, student.id, tier, rows) if tier else None
    if question:
        return {"done": False, "number": len(rows) + 1,
                "question": present(question, student, student.lang)}
    if len(rows) < placement.MIN_QUESTIONS:
        return {"done": False, "ask_level": True}
    _finish_placement(conn, student, course, rows)
    return placement_state(conn, fresh(conn, student.id), course)


def _finish_placement(conn, student, course: Course, rows):
    level, _ = placement.result([(r.tier, r.correct) for r in rows])
    missed = {r.concept for r in rows if not r.correct}
    ids = [c["id"] for c in course.concepts]
    fallback = {"new": 0, "some": 1, "strong": 3}[level]
    start = ids[0] if level == "new" else next((c for c in ids if c in missed), ids[min(fallback, len(ids) - 1)])
    _save(conn, student, level=level, start=start)


def placement_answer(conn, student, course: Course, attempt_id, question_id, choice):
    if student.level or _seen(conn, student.id, attempt_id):
        return
    rows = _placement_rows(conn, student.id)
    tier = placement.next_tier([(r.tier, r.correct) for r in rows])
    question = _placement_pick(course, student.id, tier, rows) if tier else None
    if not question or question["id"] != question_id:
        raise HTTPException(409, "That question has moved on. Reload to see the current one.")
    canonical = None if choice is None else option_order(student.id, question_id)[choice]
    _log_attempt(conn, student, question, attempt_id, "placement",
                 correct=canonical == 0, chosen=canonical, scored=True)


# Questions


def _seen(conn, student_id, attempt_id):
    return conn.execute(select(db.attempts).where(
        db.attempts.c.student_id == student_id, db.attempts.c.id == attempt_id
    )).first()


def _log_attempt(conn, student, question, attempt_id, phase, *, correct, chosen, scored,
                 misconception=None, result=None):
    offered = []
    if question["type"] == "choice":
        offered = [t for t in question["tags"] if isinstance(t, str)]
        if chosen:
            tag = question["tags"][chosen - 1]
            misconception = tag if isinstance(tag, str) else None
    conn.execute(insert(db.attempts).values(
        student_id=student.id, id=attempt_id, concept=question["concept"],
        question_id=question["id"], phase=phase, tier=question.get("tier", 2), correct=correct,
        misconception=misconception, offered=offered, scored=scored, result=result,
        created_at=db.now(),
    ))
    return misconception


def _count(conn, student_id, concept_id, phase=None) -> int:
    where = [db.attempts.c.student_id == student_id, db.attempts.c.concept == concept_id,
             db.attempts.c.scored]
    if phase:
        where.append(db.attempts.c.phase == phase)
    return conn.scalar(select(func.count()).select_from(db.attempts).where(*where))


def _can_write(conn, student, concept_id: str) -> bool:
    """Whether a written answer could be marked now. If not, it must not block the student."""
    if student.rounds.get(concept_id, {}).get("no_ai"):
        return False
    return quota.left(conn, class_id=student.class_id, student_id=student.id) > 0


def marking_failed(conn, student):
    """Live AI could not mark a written answer, so this round goes on without written questions."""
    if student.open:
        concept_id = student.open["concept"]
        tally = {**student.rounds.get(concept_id, {}), "no_ai": True}
        _save(conn, student, rounds={**student.rounds, concept_id: tally})


def _choose(conn, student, course: Course, concept_id: str, phase: str) -> dict | None:
    done = _count(conn, student.id, concept_id, phase)
    base = {"new": 1, "some": 2, "strong": 3}[level_for(student, concept_id)]
    kinds = course.number_kinds(concept_id)

    if phase == "try":
        turn = ("choice", "number", "choice")[done % TRY_QUESTIONS]
        tier = min(3, base + (done % TRY_QUESTIONS == 2))
    else:
        asked = student.rounds.get(concept_id, {}).get("asked", done)
        turn = ("choice", "number")[asked % 2]
        tier = max(2, base)

    if turn == "number":
        if kinds:
            seed = int(_hash(student.id, concept_id, phase, _count(conn, student.id, concept_id))[:8], 16)
            return course.question(f"num:{kinds[done % len(kinds)]}:{seed}")
        shorts = course.bank(concept_id, "short")
        if shorts and phase != "try" and _can_write(conn, student, concept_id):
            return min(shorts, key=lambda q: _hash(student.id, done, q["id"]))

    seen = dict(conn.execute(
        select(db.attempts.c.question_id, func.count())
        .where(db.attempts.c.student_id == student.id, db.attempts.c.concept == concept_id)
        .group_by(db.attempts.c.question_id)
    ).all())
    pool = course.bank(concept_id, tier=tier) or course.bank(concept_id)
    if not pool:
        return None
    # Prefer the target tier, but a question already seen loses to an unseen one nearby.
    if all(seen.get(q["id"]) for q in pool):
        pool = course.bank(concept_id)
    return min(pool, key=lambda q: (seen.get(q["id"], 0), _hash(student.id, q["id"])))


def question_view(conn, student, question, phase) -> dict:
    current = student.open
    hints = _hints(question, student.lang)[: current["hints"]]
    out = present(question, student, student.lang)
    return {**out, "phase": phase, "hints": hints, "tries": current["tries"],
            "hints_left": 0 if phase == "check" else len(_hints(question, student.lang)) - len(hints),
            "can_solve": phase == "try" and current["tries"] >= 2}


def next_question(conn, student, course: Course, concept_id: str, phase: str) -> dict:
    if not course.concept(concept_id):
        raise HTTPException(404, "That concept is not in this course.")
    current = student.open
    question = None
    if current and current["concept"] == concept_id and current["phase"] == phase:
        question = course.question(current["qid"])
        if current["qid"] in course.hidden:
            question = None
        elif question and question["type"] == "short" and not _can_write(conn, student, concept_id):
            question = None
    if not question:
        question = _choose(conn, student, course, concept_id, phase)
        if not question:
            raise HTTPException(404, "There are no questions for this concept yet. Ask your teacher.")
        current = {"qid": question["id"], "concept": concept_id, "phase": phase, "hints": 0, "tries": 0}
        _save(conn, student, open=current, last_active=db.now())
        student = fresh(conn, student.id)
    return question_view(conn, student, question, phase)


def open_question(student, course: Course, question_id: str):
    current = student.open
    if not current or current["qid"] != question_id:
        raise HTTPException(409, "That question is closed. Load the next one.")
    question = course.question(question_id)
    if not question:
        raise HTTPException(409, "Your teacher has changed this question. Load the next one.")
    return current, question


def _hints(question: dict, lang: str) -> list[str]:
    if question["type"] == "number":
        return numeric.hints(question, lang)
    return pick(question, lang).get("hints", [])


def hint(conn, student, course: Course, question_id: str) -> dict:
    current, question = open_question(student, course, question_id)
    if current["phase"] == "check":
        raise HTTPException(403, "Hints are off during a check.")
    hints = _hints(question, student.lang)
    current = {**current, "hints": min(len(hints), current["hints"] + 1)}
    _save(conn, student, open=current)
    return {"hints": hints[: current["hints"]], "hints_left": len(hints) - current["hints"]}


def solution(conn, student, course: Course, question_id: str) -> dict:
    current, question = open_question(student, course, question_id)
    if current["phase"] != "try" or current["tries"] < 2:
        raise HTTPException(403, "Try it twice first.")
    _save(conn, student, open=None)
    if question["type"] == "number":
        return {"steps": question["steps"]}
    text = pick(question, student.lang)
    return {"steps": [text["right"], text["why"]]}


# Marking


def mark(student, question, *, choice=None, number=None) -> dict:
    """Decide correct or not, with the feedback that goes with it."""
    lang = student.lang
    if question["type"] == "number":
        if number is None:
            raise HTTPException(422, "Type a number first.")
        correct = numeric.is_correct(question, number)
        slip = None if correct else numeric.slip(question, number)
        feedback = pick(numeric.SLIPS[slip], lang) if slip else None
        steps = question["steps"] if correct else None
        return {"correct": correct, "chosen": None, "feedback": feedback, "steps": steps}

    if choice is None or not 0 <= choice < 4:
        raise HTTPException(422, "Choose one answer first.")
    chosen = option_order(student.id, question["id"])[choice]
    text = pick(question, lang)
    feedback = text["why"] if chosen == 0 else text["wrong"][chosen - 1][1]
    return {"correct": chosen == 0, "chosen": chosen, "feedback": feedback, "steps": None}


def _level_step(level: str, by: int) -> str:
    levels = placement.LEVELS
    return levels[max(0, min(len(levels) - 1, levels.index(level) + by))]


def record(conn, student, course: Course, question, attempt_id: str, *, correct, chosen,
           feedback, steps=None, ai_graded=False, misconception=None, extra=None) -> dict:
    """Save one marked answer to the open question and update what follows from it."""
    current = student.open
    concept_id, phase = current["concept"], current["phase"]
    scored = current["tries"] == 0 and not (ai_graded and not correct)
    typed = question["type"] in ("number", "short")
    moment = db.now()

    found = states(conn, student.id)
    state = found.get(concept_id) or mastery.State(p=mastery.START[level_for(student, concept_id)])
    was_mastered = state.mastered_at is not None
    row = conn.execute(select(db.mastery).where(
        db.mastery.c.student_id == student.id, db.mastery.c.concept == concept_id)).first()
    failed_checks, streak = (row.failed_checks, row.wrong_streak) if row else (0, 0)

    typed_possible = bool(course.number_kinds(concept_id)) or (
        bool(course.bank(concept_id, "short")) and _can_write(conn, student, concept_id))
    if scored:
        if phase == "review" and mastery.status(state, moment) == "review":
            state = mastery.review(state, correct=correct, typed=typed, now=moment)
        else:
            state = mastery.record(state, correct=correct, typed=typed, hinted=current["hints"] > 0,
                                   ai_graded=ai_graded, typed_possible=typed_possible, now=moment)
        streak = 0 if correct else streak + 1

    changes = {"last_active": moment}
    levels, rounds = dict(student.levels), dict(student.rounds)
    note = outcome = bridge = None
    just_mastered = not was_mastered and state.mastered_at is not None

    if phase == "check" and scored:
        tally = rounds.get(concept_id, {})
        tally = {**tally, "asked": tally.get("asked", 0) + 1, "wrong": tally.get("wrong", 0) + (not correct)}
        rounds[concept_id] = tally
        if state.mastered_at:
            outcome = "passed"
        elif tally["wrong"] >= CHECK_MAX_WRONG or tally["asked"] >= CHECK_MAX:
            outcome = "failed"
            failed_checks += 1
            if failed_checks >= 2 and not student.forced:
                levels[concept_id] = _level_step(level_for(student, concept_id), -1)
                note = "eased"
                bridge = True
        if outcome:
            del rounds[concept_id]

    if phase == "review":
        rounds.pop(concept_id, None)

    if just_mastered and state.answers == mastery.MIN_ANSWERS and not student.forced:
        higher = _level_step(level_for(student, concept_id), 1)
        for other in course.concepts:
            if concept_id in other["needs"] and higher != level_for(student, other["id"]):
                levels[other["id"]] = higher
                note = "stepped_up"

    keep_open = phase == "try" and not correct
    changes.update(levels=levels, rounds=rounds,
                   open={**current, "tries": current["tries"] + 1} if keep_open else None)

    result = {
        "correct": correct, "feedback": feedback, "steps": steps,
        "retry": keep_open, "can_solve": keep_open and current["tries"] + 1 >= 2,
        "status": mastery.status(state, moment) if state.answers else "new",
        "just_mastered": just_mastered, "outcome": outcome, "note": note,
        "bridge": _bridge(course, concept_id, student.lang) if bridge else None,
        "misconception": None, "revisit": None, **(extra or {}),
    }
    misconception = _log_attempt(conn, student, question, attempt_id, phase, correct=correct,
                                 chosen=chosen, scored=scored, misconception=misconception)
    idea = course.misconceptions.get(misconception or "")
    if idea:
        text = pick(idea, student.lang)
        result["misconception"] = {"id": misconception, "name": text["name"]}
        times = conn.scalar(select(func.count()).select_from(db.attempts).where(
            db.attempts.c.student_id == student.id, db.attempts.c.misconception == misconception))
        if times >= 2:
            result["revisit"] = {"id": misconception, "name": text["name"], "fix": text["fix"],
                                 "demo": idea.get("demo")}
    conn.execute(update(db.attempts).where(
        db.attempts.c.student_id == student.id, db.attempts.c.id == attempt_id
    ).values(result=result))

    if state.answers:
        conn.execute(delete(db.mastery).where(
            db.mastery.c.student_id == student.id, db.mastery.c.concept == concept_id))
        conn.execute(insert(db.mastery).values(
            student_id=student.id, concept=concept_id, failed_checks=failed_checks,
            wrong_streak=streak, **asdict(state)))
    _save(conn, student, **changes)
    return result


def replay(conn, student_id, attempt_id) -> dict | None:
    """The stored result, when the same answer arrives twice."""
    row = _seen(conn, student_id, attempt_id)
    return row.result if row else None


def _bridge(course: Course, concept_id: str, lang: str) -> dict | None:
    from app.course import builtin

    if course.id != BUILTIN:
        return None
    for bridge in builtin()["bridges"].values():
        if concept_id in bridge["for"]:
            return pick(bridge, lang)
    return None


# Progress


def mistakes(rows) -> tuple[set[str], set[str]]:
    """Wrong ideas a student has shown, and those a later right answer has put to rest."""
    shown, fixed = set(), set()
    for row in sorted(rows, key=lambda r: r.created_at):
        if row.misconception and not row.correct:
            shown.add(row.misconception)
            fixed.discard(row.misconception)
        elif row.correct and row.phase != "placement":
            fixed |= shown & set(row.offered)
    return shown, fixed


def progress(conn, student, course: Course) -> dict:
    found = states(conn, student.id)
    rows = conn.execute(select(db.attempts).where(db.attempts.c.student_id == student.id)).all()
    shown, fixed = mistakes(rows)
    lang, moment = student.lang, db.now()

    def concepts(*wanted):
        return [
            {"id": c["id"], "name": pick(c["name"], lang), "goal": pick(c["goal"], lang)}
            for c in course.concepts
            if mastery.status(found.get(c["id"]), moment) in wanted
        ]

    def ideas(ids):
        return [pick(course.misconceptions[i], lang)["fix"] for i in sorted(ids) if i in course.misconceptions]

    return {"nickname": student.nickname, "can_do": concepts("mastered", "review"),
            "working_on": concepts("learning"), "fixed": ideas(fixed), "watch": ideas(shown - fixed)}


# Live question


def live(conn, student, course: Course) -> dict | None:
    if not student.class_id:
        return None
    row = conn.execute(select(db.live_questions).where(
        db.live_questions.c.class_id == student.class_id, db.live_questions.c.open
    ).order_by(db.live_questions.c.created_at.desc())).first()
    question = row and course.question(row.question_id)
    if not question:
        return None
    mine = conn.scalar(select(db.live_answers.c.choice).where(
        db.live_answers.c.live_id == row.id, db.live_answers.c.student_id == student.id))
    out = {"live_id": row.id, "question": present(question, student, student.lang),
           "answered": mine is not None, "result": None}
    if row.revealed and mine is not None:
        order = option_order(student.id, row.question_id)
        text = pick(question, student.lang)
        out["result"] = {"correct": mine == 0, "yours": order.index(mine),
                         "feedback": text["why"] if mine == 0 else text["wrong"][mine - 1][1]}
    return out


def live_answer(conn, student, course: Course, live_id: str, choice: int):
    current = live(conn, student, course)
    if not current or current["live_id"] != live_id:
        raise HTTPException(409, "That live question has closed.")
    if current["answered"]:
        return
    question_id = current["question"]["id"]
    canonical = option_order(student.id, question_id)[choice]
    conn.execute(insert(db.live_answers).values(live_id=live_id, student_id=student.id, choice=canonical))
    _log_attempt(conn, student, course.question(question_id), f"live-{live_id}", "live",
                 correct=canonical == 0, chosen=canonical, scored=False)


def cleanup_turns(conn):
    conn.execute(delete(db.tutor_turns).where(db.tutor_turns.c.created_at < db.now() - timedelta(days=7)))
