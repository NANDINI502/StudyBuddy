import logging
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import timedelta
from typing import Annotated

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from app import (
    auth, authoring, course as courses, db, demo as demo_class, learning, lessons, llm, schemas, teacher, tutoring,
)
from app.config import ROOT, settings

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)

KEEP_CLASS_FOR = timedelta(days=120)
# Per address in 10 minutes. High enough for a whole school behind one connection.
MAX_TRIES, MAX_CLASSES = 60, 20
MESSAGES = {
    "quota": "Live AI is used up for today. Anything already written still works.",
    "busy": "Live AI is busy right now. Anything already written still works. Try again in {wait}.",
    "no_key": "Live AI is not set up. Anything already written still works.",
    "rejected": "The AI's answer did not pass our checks, so it is not shown. Try again.",
}


@asynccontextmanager
async def lifespan(_):
    if settings().database_url.startswith("sqlite"):
        db.migrate()
    yield


app = FastAPI(title="StudyBuddy", lifespan=lifespan, docs_url=None, redoc_url=None)


@app.exception_handler(llm.Unavailable)
def ai_unavailable(_, error: llm.Unavailable):
    minutes = max(1, -(-(error.retry_after or 0) // 60))
    wait = "a minute" if minutes == 1 else f"about {minutes} minutes"
    return JSONResponse(
        {"detail": MESSAGES[error.reason].format(wait=wait), "reason": error.reason, "retry_after": error.retry_after},
        status_code=503,
    )


def transaction():
    with db.engine().begin() as conn:
        yield conn


Conn = Annotated[object, Depends(transaction, scope="function")]
StudentToken = Annotated[str | None, Header(alias="X-Student-Token")]
TeacherToken = Annotated[str | None, Header(alias="X-Teacher-Token")]


def _class_of(conn, student):
    if not student.class_id:
        return None
    return conn.execute(select(db.classes).where(db.classes.c.id == student.class_id)).first()


def _context(conn, token):
    student = auth.student(conn, token)
    cls = _class_of(conn, student)
    if cls:
        teacher.touch(conn, cls)
    course = courses.load(conn, cls)
    if not course.ready:  # a draft is for the teacher only
        course = replace(course, concepts=[], questions={}, misconceptions={})
    return student, cls, course


def student_context(conn: Conn, token: StudentToken = None):
    return (conn, *_context(conn, token))


def short_context(token: str | None):
    """For routes that call the LLM: read, commit, then call without holding a transaction."""
    with db.engine().begin() as conn:
        return _context(conn, token)


def teacher_class(class_id: str, conn: Conn, token: TeacherToken = None):
    cls = auth.teacher(conn, class_id, token)
    teacher.touch(conn, cls)
    return conn, cls


def teacher_for_ai(class_id: str, token: TeacherToken = None):
    with db.engine().begin() as conn:
        return auth.teacher(conn, class_id, token)


Student = Annotated[tuple, Depends(student_context, scope="function")]
Teacher = Annotated[tuple, Depends(teacher_class, scope="function")]
TeacherAI = Annotated[object, Depends(teacher_for_ai)]


@app.get("/api/health")
def health(conn: Conn):
    conn.execute(select(1))
    return {"ok": True, "live_ai": bool(settings().llm_api_key)}


# Joining


def _address(request: Request) -> str:
    return request.headers.get("x-forwarded-for", request.client.host).split(",")[0].strip()


def _find_class(request: Request, code: str):
    address = _address(request)
    with db.engine().begin() as conn:
        auth.check_guesses(conn, address)
        cls = conn.execute(select(db.classes).where(
            db.classes.c.code == code.upper(), db.classes.c.is_demo.is_(False))).first()
    if not cls:
        auth.count_wrong_guess(address)
        raise HTTPException(404, "No class has that code. Check it with your teacher.")
    return cls, address


@app.post("/api/join")
def join(body: schemas.Join, request: Request):
    cls, _ = _find_class(request, body.code)
    with db.engine().begin() as conn:
        _, token, resume_code = learning.create(conn, cls.id, body.nickname, cls.lang)
    return {"token": token, "resume_code": resume_code}


@app.post("/api/try")
def try_it(request: Request):
    auth.limit_new("try", _address(request), MAX_TRIES)
    with db.engine().begin() as conn:
        _, token, _ = learning.create(conn, None, "You")
    return {"token": token}


@app.post("/api/resume")
def resume(body: schemas.Resume, request: Request):
    cls, address = _find_class(request, body.code)
    with db.engine().begin() as conn:
        token = learning.resume(conn, cls.id, body.resume_code)
    if not token:
        auth.count_wrong_guess(address)
        raise HTTPException(404, "That resume code does not match this class.")
    return {"token": token}


# Student


@app.get("/api/me")
def me(context: Student):
    conn, student, cls, course = context
    return learning.overview(conn, student, course, cls)


@app.patch("/api/me")
def update_me(body: schemas.Profile, context: Student):
    conn, student, cls, course = context
    changes = {k: v for k, v in body.model_dump().items() if v is not None}
    if "start" in changes and not course.concept(changes["start"]):
        raise HTTPException(404, "That concept is not in this course.")
    if "level" in changes and student.level:
        del changes["level"]
    if "level" in changes and not course.concepts:
        raise HTTPException(409, "Your teacher is still preparing this course.")
    if "level" in changes:
        changes.setdefault("start", course.concepts[0]["id"])
    if changes:
        learning._save(conn, student, **changes)
    return learning.overview(conn, learning.fresh(conn, student.id), course, cls)


@app.get("/api/placement")
def placement_next(context: Student):
    conn, student, _, course = context
    return learning.placement_state(conn, student, course)


@app.post("/api/placement")
def placement_answer(body: schemas.PlacementAnswer, context: Student):
    conn, student, _, course = context
    learning.placement_answer(conn, student, course, body.attempt_id, body.question_id, body.choice)
    return learning.placement_state(conn, learning.fresh(conn, student.id), course)


@app.get("/api/lesson/{concept}")
def lesson(concept: str, level: schemas.Level | None = None, token: StudentToken = None):
    student, cls, course = short_context(token)
    if not course.concept(concept):
        raise HTTPException(404, "That concept is not in this course.")
    level = level or learning.level_for(student, concept)
    return _lesson(cls, course, concept, level, student.lang, student.interest, student.id)


def _lesson(cls, course, concept, level, lang, interest, student_id):
    with db.engine().begin() as conn:
        shown = lessons.view(conn, cls, course, concept, level, lang, interest)
    if course.id != courses.BUILTIN:
        if not shown:
            if lessons.write_lesson(cls, course, concept, level, lang, student_id) is None:
                return {"writing": True}
        if lessons.write_questions(cls, course, concept, lang, student_id) is None:
            return {"writing": True}
        with db.engine().begin() as conn:
            shown = lessons.view(conn, cls, course, concept, level, lang, interest)
    return shown


@app.post("/api/explain")
def explain(body: schemas.Explain, token: StudentToken = None):
    student, cls, course = short_context(token)
    if not course.concept(body.concept):
        raise HTTPException(404, "That concept is not in this course.")
    result = lessons.another_way(cls, course, body.concept, body.level, student.lang,
                                 student.interest, body.seen, student.id)
    return result or {"writing": True}


@app.get("/api/question/{concept}")
def question(concept: str, phase: schemas.Phase, context: Student):
    conn, student, _, course = context
    return learning.next_question(conn, student, course, concept, phase)


@app.post("/api/answer")
def answer(body: schemas.Answer, token: StudentToken = None):
    with db.engine().begin() as conn:
        student, _, course = _context(conn, token)
        if saved := learning.replay(conn, student.id, body.attempt_id):
            return saved
        _, item = learning.open_question(student, course, body.question_id)
        if item["type"] != "short":
            marked = learning.mark(student, item, choice=body.choice, number=body.number)
            return learning.record(conn, student, course, item, body.attempt_id, **marked)

    if not body.text:
        raise HTTPException(422, "Write your answer first.")
    try:
        graded = tutoring.grade(student, course, item, body.text)
    except llm.Unavailable:
        with db.engine().begin() as conn:
            learning.marking_failed(conn, auth.student(conn, token))
        raise
    with db.engine().begin() as conn:
        student, _, course = _context(conn, token)
        if saved := learning.replay(conn, student.id, body.attempt_id):
            return saved
        learning.open_question(student, course, body.question_id)
        return _record_graded(conn, student, course, item, body.attempt_id, graded)


def _record_graded(conn, student, course, item, attempt_id, graded):
    feedback = {k: graded[k] for k in ("points", "good", "fix", "next")}
    return learning.record(
        conn, student, course, item, attempt_id, correct=graded["correct"], chosen=None,
        feedback=None, ai_graded=True, misconception=graded["misconception"], extra={"graded": feedback})


@app.post("/api/hint")
def hint(body: schemas.QuestionRef, context: Student):
    conn, student, _, course = context
    return learning.hint(conn, student, course, body.question_id)


@app.post("/api/solution")
def solution(body: schemas.QuestionRef, context: Student):
    conn, student, _, course = context
    return learning.solution(conn, student, course, body.question_id)


def _teachback_question(course, concept):
    shorts = course.bank(concept, "short")
    if not shorts:
        raise HTTPException(404, "There is no teach-back task for this concept.")
    return shorts[0]


@app.get("/api/teachback/{concept}")
def teachback_prompt(concept: str, context: Student):
    _, student, _, course = context
    return {"q": courses.pick(_teachback_question(course, concept), student.lang)["q"]}


@app.post("/api/teachback")
def teachback(body: schemas.TeachBack, token: StudentToken = None):
    student, _, course = short_context(token)
    item = _teachback_question(course, body.concept)
    graded = tutoring.grade(student, course, item, body.text)
    with db.engine().begin() as conn:
        student, _, course = _context(conn, token)
        if saved := learning.replay(conn, student.id, body.attempt_id):
            return saved
        current = {"qid": item["id"], "concept": body.concept, "phase": "try", "hints": 0, "tries": 0}
        learning._save(conn, student, open=current)
        student = learning.fresh(conn, student.id)
        result = _record_graded(conn, student, course, item, body.attempt_id, graded)
        learning._save(conn, student, open=None)
        return {**result, "retry": False}


@app.post("/api/tutor")
def tutor(body: schemas.Tutor, token: StudentToken = None):
    student, _, course = short_context(token)
    return tutoring.tutor(student, course, body.concept, body.message)


@app.post("/api/report")
def report(body: schemas.Report, context: Student):
    conn, student, cls, _ = context
    if cls:
        conn.execute(db.reports.insert().values(
            id=db.uuid(), class_id=cls.id, concept=body.concept[:16], text=body.text, created_at=db.now()))
    return {"ok": True}


@app.get("/api/progress")
def progress(context: Student):
    conn, student, _, course = context
    return learning.progress(conn, student, course)


@app.get("/api/live")
def live(context: Student):
    conn, student, _, course = context
    return {"live": learning.live(conn, student, course)}


@app.post("/api/live")
def live_answer(body: schemas.LiveAnswer, context: Student):
    conn, student, _, course = context
    learning.live_answer(conn, student, course, body.live_id, body.choice)
    return {"live": learning.live(conn, student, course)}


# Teacher


@app.get("/api/catalog")
def catalog():
    return {"domains": courses.catalog(), "live_ai": bool(settings().llm_api_key)}


@app.post("/api/classes")
def new_class(body: schemas.NewClass, request: Request):
    auth.limit_new("class", _address(request), MAX_CLASSES)
    with db.engine().begin() as conn:
        made = teacher.create_class(conn, body.name, body.lang, body.custom)
        if body.custom and body.topic:
            authoring.choose(conn, made["class_id"], body.subject, body.topic, body.goals)
    return made


@app.get("/api/demo")
def demo(lang: schemas.Lang = "en"):
    with db.engine().begin() as conn:
        missing = demo_class.missing(conn)
    if missing:
        try:
            with db.engine().begin() as conn:
                demo_class.install(conn)
        except IntegrityError:
            pass  # another visitor has just made it
    with db.engine().begin() as conn:
        cls = conn.execute(select(db.classes).where(db.classes.c.is_demo.is_(True))).first()
        board = teacher.dashboard(conn, cls, lang)
    board["class"]["code"] = None
    return board


@app.get("/api/teacher/{class_id}")
def dashboard(context: Teacher, lang: schemas.Lang = "en"):
    conn, cls = context
    board = teacher.dashboard(conn, cls, lang)
    board["live"] = teacher.live_board(conn, cls, lang)
    return board


@app.delete("/api/teacher/{class_id}")
def delete_class(body: schemas.DeleteClass, context: Teacher):
    conn, cls = context
    if body.name != cls.name:
        raise HTTPException(422, "Type the class name exactly to delete it.")
    teacher.delete_class(conn, cls)
    return {"ok": True}


@app.patch("/api/teacher/{class_id}/students/{student_id}")
def student_level(student_id: str, body: schemas.LevelChange, context: Teacher):
    teacher.set_level(*context, student_id, body.level)
    return {"ok": True}


@app.delete("/api/teacher/{class_id}/students/{student_id}")
def remove_student(student_id: str, context: Teacher):
    teacher.remove_student(*context, student_id)
    return {"ok": True}


@app.get("/api/teacher/{class_id}/export")
def export(context: Teacher, lang: schemas.Lang = "en"):
    conn, cls = context
    return PlainTextResponse(teacher.export_csv(conn, cls, lang), media_type="text/csv")


@app.get("/api/teacher/{class_id}/questions/{concept}")
def teacher_questions(concept: str, context: Teacher, lang: schemas.Lang = "en"):
    return teacher.question_list(*context, concept, lang)


@app.put("/api/teacher/{class_id}/question")
def edit_question(body: schemas.QuestionEdit, context: Teacher):
    teacher.edit_question(*context, body)
    return {"ok": True}


@app.get("/api/teacher/{class_id}/lesson/{concept}")
def preview_lesson(concept: str, level: schemas.Level, cls: TeacherAI, lang: schemas.Lang = "en"):
    with db.engine().begin() as conn:
        course = courses.load(conn, cls)
    if not course.concept(concept):
        raise HTTPException(404, "That concept is not in this course.")
    return _lesson(cls, course, concept, level, lang, "none", None)


@app.put("/api/teacher/{class_id}/lesson")
def edit_lesson(body: schemas.LessonEdit, context: Teacher):
    teacher.edit_lesson(*context, body)
    return {"ok": True}


@app.post("/api/teacher/{class_id}/live")
def start_live(body: schemas.StartLive, context: Teacher):
    teacher.start_live(*context, body.question_id)
    return {"ok": True}


@app.post("/api/teacher/{class_id}/live/reveal")
def reveal_live(context: Teacher):
    teacher.reveal_live(*context)
    return {"ok": True}


@app.delete("/api/teacher/{class_id}/live")
def end_live(context: Teacher):
    teacher.end_live(*context)
    return {"ok": True}


@app.get("/api/teacher/{class_id}/worksheets/{concept}")
def worksheets(concept: str, context: Teacher, lang: schemas.Lang = "en"):
    return teacher.worksheets(*context, concept, lang)


@app.get("/api/teacher/{class_id}/reteach/{idea}")
def reteach(idea: str, cls: TeacherAI, lang: schemas.Lang = "en"):
    return teacher.reteach(cls, idea, lang) or {"writing": True}


@app.get("/api/teacher/{class_id}/course")
def course_draft(context: Teacher):
    return {"course": authoring.draft(*context)}


@app.post("/api/teacher/{class_id}/course")
def propose_course(
    cls: TeacherAI,
    topic: Annotated[str, Form(min_length=2, max_length=200)],
    goals: Annotated[str, Form(min_length=2, max_length=1500)],
    notes: Annotated[str, Form(max_length=60_000)] = "",
    pdf: Annotated[UploadFile | None, File()] = None,
):
    if cls.course_id == courses.BUILTIN:
        raise HTTPException(409, "This class takes the built in course.")
    if pdf and pdf.filename:
        notes = f"{notes}\n\n{authoring.pdf_text(pdf.file.read(authoring.MAX_BYTES + 1))}"
    return authoring.propose(cls, topic, goals, notes)


@app.put("/api/teacher/{class_id}/course")
def approve_course(body: schemas.ApproveMap, context: Teacher):
    authoring.approve(*context, body.concepts)
    return {"ok": True}


@app.post("/api/teacher/{class_id}/course/rewrite")
def rewrite_questions(body: schemas.Rewrite, context: Teacher):
    authoring.rewrite_questions(*context, body.concept)
    return {"ok": True}


@app.post("/api/teacher/{class_id}/course/checked")
def mark_checked(body: schemas.MarkChecked, context: Teacher):
    teacher.mark_checked(*context, body.concept)
    return {"ok": True}


# Housekeeping


@app.get("/api/cron/cleanup")
def cleanup(conn: Conn, authorization: str | None = Header(default=None)):
    secret = settings().cron_secret
    if not secret or authorization != f"Bearer {secret}":
        raise HTTPException(403, "Not allowed.")
    old = conn.execute(select(db.classes).where(
        db.classes.c.last_used < db.now() - KEEP_CLASS_FOR, db.classes.c.is_demo.is_(False))).all()
    for cls in old:
        teacher.delete_class(conn, cls)
    # People learning without a class have nobody to delete them.
    alone = conn.scalars(select(db.students.c.id).where(
        db.students.c.class_id.is_(None), db.students.c.last_active < db.now() - KEEP_CLASS_FOR)).all()
    teacher._delete_students(conn, alone)
    learning.cleanup_turns(conn)
    conn.execute(delete(db.guesses))
    return {"deleted": len(old)}


app.frontend("/", directory=ROOT / "frontend")
