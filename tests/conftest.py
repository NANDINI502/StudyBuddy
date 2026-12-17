import json
import os
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app import config, db, learning, llm
from app.course import builtin, numeric


@pytest.fixture
def database(tmp_path, monkeypatch):
    # Set TEST_DATABASE_URL to a throwaway Postgres to run the same tests there. Its tables are dropped.
    url = os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{(tmp_path / 'test.db').as_posix()}"
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv("CRON_SECRET", "cron-test")
    monkeypatch.setenv("LLM_API_KEY", "")
    config.settings.cache_clear()
    db.engine.cache_clear()
    if os.environ.get("TEST_DATABASE_URL"):
        db.metadata.drop_all(db.engine())
    db.migrate()
    yield url
    db.engine().dispose()
    db.engine.cache_clear()
    config.settings.cache_clear()


class FakeLLM:
    """Stands in for the network call. Queue a dict, or a function of the prompt, per schema."""

    def __init__(self):
        self.replies = {}
        self.calls = []

    def __call__(self, model, system, user, schema, temperature):
        self.calls.append((model, schema.__name__, system, user))
        queue = self.replies[schema.__name__]
        reply = queue[0] if len(queue) == 1 else queue.pop(0)
        if callable(reply):
            reply = reply(system, user)
        return json.dumps(reply), 100, 50


@pytest.fixture
def fake(monkeypatch):
    stub = FakeLLM()
    monkeypatch.setattr(llm, "_send", stub)
    return stub


@pytest.fixture
def client(database):
    from app.main import app

    with TestClient(app) as test_client:
        yield test_client


class Student:
    def __init__(self, client, token):
        self.client = client
        self.headers = {"X-Student-Token": token}
        with db.engine().begin() as conn:
            self.id = conn.scalar(select(db.sessions.c.student_id).where(
                db.sessions.c.token_hash == __import__("app.auth").auth.digest(token)))

    def get(self, path):
        return self.client.get(path, headers=self.headers)

    def post(self, path, body):
        return self.client.post(path, json=body, headers=self.headers)

    def question(self, concept, phase="try"):
        response = self.get(f"/api/question/{concept}?phase={phase}")
        assert response.status_code == 200, response.text
        return response.json()

    def answer(self, question, right=True, attempt_id=None):
        body = {"attempt_id": attempt_id or uuid.uuid4().hex, "question_id": question["id"]}
        if question["type"] == "number":
            _, kind, seed = question["id"].split(":")
            answer = numeric.build(kind, int(seed))["answer"]
            body["number"] = round(answer, 2) if right else answer + 7.3
        else:
            order = learning.option_order(self.id, question["id"])
            body["choice"] = order.index(0 if right else 1)
        response = self.post("/api/answer", body)
        assert response.status_code == 200, response.text
        return response.json()

    def master(self, concept):
        for _ in range(8):
            if self.answer(self.question(concept, "check"))["just_mastered"]:
                return True
        return False


@pytest.fixture
def classroom(client):
    made = client.post("/api/classes", json={"name": "Class 9 B", "lang": "en"}).json()
    made["headers"] = {"X-Teacher-Token": made["teacher_token"]}
    made["url"] = f"/api/teacher/{made['class_id']}"

    def join(nickname="Asha", level=None):
        response = client.post("/api/join", json={"code": made["code"], "nickname": nickname})
        assert response.status_code == 200, response.text
        student = Student(client, response.json()["token"])
        student.resume_code = response.json()["resume_code"]
        if level:
            client.patch("/api/me", json={"level": level}, headers=student.headers)
        return student

    made["join"] = join
    return made


@pytest.fixture
def bank():
    return builtin()["questions"]
