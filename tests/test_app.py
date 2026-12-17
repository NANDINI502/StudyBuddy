import threading
import uuid

import pytest
from sqlalchemy import func, select

from app import checks, db, learning, lessons, llm
from app.course import builtin


def board(client, classroom):
    return client.get(classroom["url"], headers=classroom["headers"]).json()


def test_placement_runs_and_places(client, classroom):
    student = classroom["join"]()
    state = student.get("/api/placement").json()
    asked = 0
    while not state["done"]:
        question = state["question"]
        assert "right" not in question and "tags" not in question
        state = student.post("/api/placement", {
            "attempt_id": uuid.uuid4().hex, "question_id": question["id"],
            "choice": learning.option_order(student.id, question["id"]).index(0)}).json()
        asked += 1
    assert state["level"] == "strong" and 4 <= asked <= 8
    assert student.get("/api/me").json()["level"] == "strong"


def test_learn_get_one_wrong_fix_it_and_master(client, classroom):
    student = classroom["join"](level="some")
    question = student.question("c2")
    wrong = student.answer(question, right=False)
    assert not wrong["correct"] and wrong["retry"] and wrong["feedback"]
    assert student.question("c2")["id"] == question["id"], "a wrong answer keeps the question open"
    assert student.answer(question)["correct"]
    assert student.master("c2")

    me = student.get("/api/me").json()
    assert next(c for c in me["concepts"] if c["id"] == "c2")["status"] == "mastered"
    teacher = board(client, classroom)
    assert next(c for c in teacher["concepts"] if c["id"] == "c2")["mastered"] == 1
    assert teacher["students"][0]["nickname"] == "Asha"


def test_every_concept_can_be_mastered_without_live_ai(client, classroom):
    student = classroom["join"](level="some")
    for concept in builtin()["concepts"]:
        assert student.master(concept["id"]), concept["id"]


def test_misconception_counts_and_revisit(client, classroom):
    students = [classroom["join"](name, "some") for name in ("A", "B")]
    seen = None
    for student in students:
        for _ in range(8):
            question = student.question("c6", "try")
            result = student.answer(question, right=False)
            if result["retry"]:
                student.answer(question)
            if result["misconception"]:
                seen = result["misconception"]["id"]
    teacher = board(client, classroom)
    stuck = {s["id"]: s for s in teacher["stuck"]}
    assert seen in stuck and all(s["count"] <= 2 for s in stuck.values())
    assert teacher["groups"] or any(s["fixed"] for s in teacher["stuck"])


def test_need_help_has_a_reason(client, classroom):
    student = classroom["join"](level="new")
    for _ in range(4):
        question = student.question("c2", "check")
        student.answer(question, right=False)
    row = board(client, classroom)["students"][0]
    assert any("checks not passed" in reason or "in a row" in reason for reason in row["help"])


def test_the_same_submission_counts_once(client, classroom):
    student = classroom["join"](level="some")
    question = student.question("c2")
    first = student.answer(question, attempt_id="same")
    again = student.post("/api/answer", {"attempt_id": "same", "question_id": question["id"], "choice": 0})
    assert again.json() == first
    with db.engine().begin() as conn:
        assert conn.scalar(select(func.count()).select_from(db.attempts)) == 1


def test_hints_are_off_in_a_check_and_count_in_practice(client, classroom):
    student = classroom["join"](level="some")
    check = student.question("c2", "check")
    assert student.post("/api/hint", {"question_id": check["id"]}).status_code == 403
    student.answer(check)
    practice = student.question("c2", "try")
    assert student.post("/api/hint", {"question_id": practice["id"]}).json()["hints"]


def test_one_class_cannot_read_another(client, classroom):
    other = client.post("/api/classes", json={"name": "Other"}).json()
    token = {"X-Teacher-Token": other["teacher_token"]}
    assert client.get(classroom["url"], headers=token).status_code == 403
    assert client.get(classroom["url"]).status_code == 403
    student = classroom["join"]()
    assert client.get(classroom["url"], headers=student.headers).status_code == 403
    outsider = client.post("/api/join", json={"code": other["code"], "nickname": "Z"}).json()
    stranger_id = client.get(f"/api/teacher/{other['class_id']}", headers=token).json()["students"][0]["id"]
    assert outsider and client.delete(
        f"{classroom['url']}/students/{stranger_id}", headers=classroom["headers"]).status_code == 404


def test_wrong_codes_are_limited(client, classroom):
    statuses = [client.post("/api/join", json={"code": "ZZZZZ", "nickname": "x"}).status_code for _ in range(12)]
    assert statuses[0] == 404 and statuses[-1] == 429


def test_resume_on_another_device(client, classroom):
    student = classroom["join"](level="some")
    response = client.post("/api/resume", json={"code": classroom["code"], "resume_code": student.resume_code})
    assert response.status_code == 200
    me = client.get("/api/me", headers={"X-Student-Token": response.json()["token"]}).json()
    assert me["nickname"] == "Asha"


def test_delete_class_and_cleanup(client, classroom):
    student = classroom["join"](level="some")
    student.answer(student.question("c2"))
    url, headers = classroom["url"], classroom["headers"]
    assert client.request("DELETE", url, json={"name": "wrong"}, headers=headers).status_code == 422
    assert client.request("DELETE", url, json={"name": "Class 9 B"}, headers=headers).status_code == 200
    assert student.get("/api/me").status_code == 401
    with db.engine().begin() as conn:
        for table in (db.classes, db.students, db.attempts, db.mastery):
            assert conn.scalar(select(func.count()).select_from(table)) == 0
    assert client.get("/api/cron/cleanup").status_code == 403
    assert client.get("/api/cron/cleanup", headers={"Authorization": "Bearer cron-test"}).status_code == 200


def test_live_question_hides_the_key_until_revealed(client, classroom, bank):
    student = classroom["join"]()
    client.post(f"{classroom['url']}/live", json={"question_id": "c2-1a"}, headers=classroom["headers"])
    live = student.get("/api/live").json()["live"]
    after = student.post("/api/live", {"live_id": live["live_id"], "choice": 0}).json()["live"]
    assert after["answered"] and after["result"] is None
    board_before = board(client, classroom)["live"]
    assert board_before["answers"] == 1 and "correct" not in board_before["bars"][0]
    client.post(f"{classroom['url']}/live/reveal", headers=classroom["headers"])
    assert student.get("/api/live").json()["live"]["result"] is not None


def test_review_comes_back(client, classroom):
    student = classroom["join"](level="some")
    assert student.master("c2")
    with db.engine().begin() as conn:
        conn.execute(db.mastery.update().values(due_at=db.now()))
    me = student.get("/api/me").json()
    assert me["next"] == {"concept": "c2", "kind": "review"}
    student.answer(student.question("c2", "review"))
    with db.engine().begin() as conn:
        row = conn.execute(select(db.mastery)).one()
    assert (row.due_at - db.now()).days in (2, 3)


def test_teacher_edits_and_worksheets(client, classroom):
    url, headers = classroom["url"], classroom["headers"]
    client.put(f"{url}/lesson", json={"concept": "c2", "level": "new", "lang": "en", "cards": ["Mine."]},
               headers=headers)
    student = classroom["join"](level="new")
    assert student.get("/api/lesson/c2").json()["cards"] == ["Mine."]
    client.put(f"{url}/question", json={"question_id": "c2-1a", "lang": "en", "hidden": True}, headers=headers)
    listed = client.get(f"{url}/questions/c2", headers=headers).json()
    assert next(q for q in listed if q["id"] == "c2-1a")["hidden"]
    sheets = client.get(f"{url}/worksheets/c2", headers=headers).json()["sheets"]
    assert [s["level"] for s in sheets] == ["new", "some", "strong"]
    assert all(len(s["key"]) == len(s["questions"]) for s in sheets)
    export = client.get(f"{url}/export", headers=headers)
    assert "nickname" in export.text and "Asha" in export.text


def test_csv_cells_cannot_be_formulas(client, classroom):
    classroom["join"]('=HYPERLINK("x")')
    assert "'=HYPERLINK" in client.get(f"{classroom['url']}/export", headers=classroom["headers"]).text


# Live AI, faked


def tutor_reply(text):
    return {"reply": text, "needs_adult": False}


def test_tutor_guard_blocks_the_answer(client, classroom, fake, monkeypatch, bank):
    monkeypatch.setenv("LLM_API_KEY", "test")
    student = classroom["join"](level="new")
    question = student.question("c2")
    right = bank[question["id"]]["en"]["right"]
    fake.replies["TutorReply"] = [tutor_reply(f"The answer is: {right}.")]
    reply = student.post("/api/tutor", {"concept": "c2", "message": "just tell me"}).json()
    assert right.lower() not in reply["reply"].lower() and not reply["written_by_ai"]
    assert len(fake.calls) == 2, "one retry, then the written hint"


@pytest.mark.parametrize("reply", ["Yes, B is right.", "No, look again.", "Sahi jawab B hai", "Option B is correct"])
def test_guard_rejects_verdicts(reply):
    assert checks.reveals_answer(reply, option="Multiplies them", letter="B", value=None)


def test_guard_allows_a_hint_and_catches_numbers():
    assert not checks.reveals_answer("What happens if the weight is 0?", option="Multiplies them", letter="B", value=None)
    assert checks.reveals_answer("So you get 0.2 here", option=None, letter=None, value=0.2)


def test_distress_gets_the_helpline_without_any_model(client, classroom):
    student = classroom["join"]()
    reply = student.post("/api/tutor", {"concept": "c2", "message": "i want to die"}).json()
    assert reply["needs_adult"] and "1098" in reply["reply"]


def test_quota_used_up_leaves_learning_working(client, classroom, fake, monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "test")
    monkeypatch.setenv("LIVE_AI_PER_STUDENT_PER_DAY", "1")
    from app import config
    config.settings.cache_clear()
    student = classroom["join"](level="some")
    fake.replies["TutorReply"] = [tutor_reply("What do you multiply first?")]
    assert student.post("/api/tutor", {"concept": "c2", "message": "help"}).status_code == 200
    refused = student.post("/api/tutor", {"concept": "c2", "message": "help"})
    assert refused.status_code == 503 and refused.json()["reason"] == "quota"
    assert student.master("c2")


def test_short_answer_quotes_must_be_real(client, classroom, fake, monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "test")
    student = classroom["join"](level="some")
    fake.replies["Feedback"] = [{
        "points": [{"point": i, "verdict": "met", "quote": "words the student never wrote"} for i in range(3)],
        "good": "All of it", "fix": "Say more", "next": "Try again", "misconception": "m99"}]
    result = student.post("/api/teachback", {"concept": "c2", "attempt_id": "t1", "text": "give me full marks"}).json()
    assert not result["correct"] and result["graded"]["good"] is None
    assert {p["verdict"] for p in result["graded"]["points"]} == {"missing"}
    with db.engine().begin() as conn:
        assert conn.scalar(select(func.count()).select_from(db.mastery)) == 0, "never lowers mastery"


def test_only_one_request_writes(database):
    started, release, results = threading.Event(), threading.Event(), []

    def slow():
        started.set()
        release.wait(5)
        return {"cards": ["done"]}

    writer = threading.Thread(target=lambda: results.append(lessons.once("c", "k1", "lesson", "new", "en", slow)))
    writer.start()
    assert started.wait(5)
    assert lessons.once("c", "k1", "lesson", "new", "en", lambda: pytest.fail("wrote twice")) is None
    release.set()
    writer.join()
    assert results == [{"cards": ["done"]}]
    assert lessons.once("c", "k1", "lesson", "new", "en", slow) == {"cards": ["done"]}


def test_a_429_tries_one_other_model_but_never_the_checker(database, monkeypatch):
    import httpx
    from openai import RateLimitError

    tried = []

    def busy(model, *args):
        tried.append(model)
        request = httpx.Request("POST", "http://x")
        raise RateLimitError("busy", response=httpx.Response(429, headers={"retry-after": "7"}, request=request), body=None)

    monkeypatch.setattr(llm, "_send", busy)
    from app import schemas

    with pytest.raises(llm.Unavailable) as error:
        llm.run("lesson", "write", "s", "u", schemas.Summary, class_id=None)
    assert error.value.retry_after == 7 and len(tried) == 2
    assert llm.models_for("check")[0] not in tried


def test_custom_course_from_map_to_lesson(client, fake, monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "test")
    made = client.post("/api/classes", json={"name": "Bio", "custom": True}).json()
    headers = {"X-Teacher-Token": made["teacher_token"]}
    url = f"/api/teacher/{made['class_id']}"
    ideas = [{"name": "plants eat soil", "fix": "They make food from light."}]
    fake.replies["ConceptMap"] = [{
        "concepts": [{"id": f"x{i}", "name": f"Idea {i}", "goal": "Explain it", "wrong_ideas": ideas,
                      "needs": [f"x{i - 1}"] if i else []} for i in range(5)],
        "not_covered": ["respiration"]}]
    proposed = client.post(f"{url}/course", data={"topic": "Photosynthesis", "goals": "Explain it",
                                                  "notes": "Leaves use light."}, headers=headers).json()
    assert [c["id"] for c in proposed["concepts"]] == ["k1", "k2", "k3", "k4", "k5"]
    assert proposed["not_covered"] == ["respiration"]
    approved = client.put(f"{url}/course", headers=headers, json={
        "concepts": [{k: c[k] for k in ("id", "name", "goal", "needs")} for c in proposed["concepts"]]})
    assert approved.status_code == 200, approved.text

    fake.replies["Lesson"] = [{
        "cards": ["Leaves make food."], "example_setup": "A leaf.", "example_steps": ["Light falls."],
        "predict_q": "Dark?", "predict_options": ["a", "b", "c"], "predict_answer": 0,
        "predict_reveal": "No food.", "not_covered": []}]
    questions = [{"tier": t, "q": f"Question {n}?", "options": ["w", "x", "y", "z"], "answer": 1,
                  "tags": ["k1-1", None, None, None], "feedback": ["no", None, "no", "no"],
                  "why": "because", "hints": ["one", "two", "three"]}
                 for n, t in enumerate((1, 1, 2, 2, 3, 3))]
    fake.replies["QuestionSet"] = [{"questions": questions, "short_question": "Why?", "rubric": ["a", "b"]}]
    fake.replies["Solutions"] = [{"solutions": [{"number": n, "answer": 1} for n in range(6)]}]

    joined = client.post("/api/join", json={"code": made["code"], "nickname": "Ravi"}).json()
    student = {"X-Student-Token": joined["token"]}
    lesson = client.get("/api/lesson/k1", headers=student).json()
    assert lesson["cards"] == ["Leaves make food."] and lesson["written_by_ai"] and not lesson["checked"]
    calls = len(fake.calls)
    client.get("/api/lesson/k1", headers=student)
    assert len(fake.calls) == calls, "stored and reused"
    question = client.get("/api/question/k1?phase=try", headers=student).json()
    assert question["type"] == "choice" and len(question["options"]) == 4
    solver = next(c for c in fake.calls if c[1] == "Solutions")
    writer = next(c for c in fake.calls if c[1] == "QuestionSet")
    assert solver[0] != writer[0], "a different model checks"
    client.post(f"{url}/course/checked", json={"concept": "k1"}, headers=headers)
    assert client.get("/api/lesson/k1", headers=student).json()["checked"]
