from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Lang = Literal["en", "hi"]
Level = Literal["new", "some", "strong"]
Interest = Literal["cricket", "music", "cooking", "games", "none"]
Phase = Literal["try", "check", "review"]


class Request(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Join(Request):
    code: str = Field(max_length=8)
    nickname: str = Field(min_length=1, max_length=30)


class Resume(Request):
    code: str = Field(max_length=8)
    resume_code: str = Field(max_length=16)


class Profile(Request):
    lang: Lang | None = None
    interest: Interest | None = None
    start: str | None = None
    level: Level | None = None


class PlacementAnswer(Request):
    attempt_id: str = Field(max_length=64)
    question_id: str
    choice: int | None = Field(ge=0, le=3)


class Answer(Request):
    attempt_id: str = Field(max_length=64)
    question_id: str
    choice: int | None = None
    number: float | None = Field(default=None, allow_inf_nan=False)
    text: str | None = Field(default=None, max_length=800)


class QuestionRef(Request):
    question_id: str


class Tutor(Request):
    concept: str
    message: str = Field(min_length=1, max_length=500)


class Explain(Request):
    concept: str
    level: Level
    seen: int = Field(default=0, ge=0, le=20)


class TeachBack(Request):
    concept: str
    attempt_id: str = Field(max_length=64)
    text: str = Field(min_length=1, max_length=800)


class Report(Request):
    concept: str
    text: str = Field(max_length=2000)


class LiveAnswer(Request):
    live_id: str
    choice: int = Field(ge=0, le=3)


class NewClass(Request):
    name: str = Field(min_length=1, max_length=80)
    lang: Lang = "en"
    custom: bool = False
    subject: str = Field(default="", max_length=70)
    topic: str = Field(default="", max_length=120)
    goals: str = Field(default="", max_length=1500)


class LevelChange(Request):
    level: Level | None


class DeleteClass(Request):
    name: str


class LessonEdit(Request):
    concept: str
    level: Level
    lang: Lang
    cards: list[str] | None = None
    hidden: bool = False


class QuestionEdit(Request):
    question_id: str
    lang: Lang
    q: str | None = Field(default=None, max_length=600)
    options: list[str] | None = None
    hidden: bool | None = None


class StartLive(Request):
    question_id: str


class MapConcept(Request):
    id: str = Field(max_length=16)
    name: str = Field(min_length=1, max_length=120)
    goal: str = Field(min_length=1, max_length=400)
    needs: list[str]


class ApproveMap(Request):
    concepts: list[MapConcept] = Field(min_length=5, max_length=9)


class MarkChecked(Request):
    concept: str


class Rewrite(Request):
    concept: str = Field(max_length=16)


# Shapes the model must return. Strict mode needs every field required and no extras.


class Out(BaseModel):
    model_config = ConfigDict(extra="forbid")


class WrongIdea(Out):
    name: str
    fix: str


class MapItem(Out):
    id: str
    name: str
    goal: str
    needs: list[str]
    wrong_ideas: list[WrongIdea]


class GoalPart(Out):
    part: str
    in_notes: bool


class ConceptMap(Out):
    goal_parts: list[GoalPart]
    concepts: list[MapItem]
    not_covered: list[str]


class Summary(Out):
    summary: str


class Lesson(Out):
    cards: list[str]
    example_setup: str
    example_steps: list[str]
    predict_q: str
    predict_options: list[str]
    predict_right: str
    predict_reveal: str
    not_covered: list[str]


class Question(Out):
    tier: int
    q: str
    options: list[str]
    answer: int
    tags: list[str | None]
    feedback: list[str | None]
    why: str
    hints: list[str]


class QuestionSet(Out):
    questions: list[Question]
    short_question: str
    rubric: list[str]


class Solved(Out):
    number: int
    answer: int


class Solutions(Out):
    solutions: list[Solved]


class Explanation(Out):
    cards: list[str]


class Point(Out):
    point: int
    verdict: Literal["met", "partly", "missing"]
    quote: str | None


class Feedback(Out):
    points: list[Point]
    good: str | None
    fix: str
    next: str
    misconception: str | None


class TutorReply(Out):
    reply: str
    needs_adult: bool


class Reteach(Out):
    open: str
    show: str
    check: str
