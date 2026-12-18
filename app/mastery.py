"""Bayesian Knowledge Tracing and spaced review. No LLM involved."""

from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta

START = {"new": 0.15, "some": 0.30, "strong": 0.50}
SLIP = 0.10
LEARN = 0.15
GUESS_CHOICE = 0.25
GUESS_TYPED = 0.05
GUESS_AFTER_HINT = 0.50
MASTERED_AT = 0.95
MIN_ANSWERS = 3
MIN_CHOICE_ANSWERS = 5  # when no typed question can be asked, more choices are needed instead
REVIEW_GAPS = (1, 3, 7, 16)


@dataclass(frozen=True)
class State:
    p: float = START["some"]
    answers: int = 0
    typed_right: bool = False
    hinted: list[bool] = field(default_factory=list)  # the last two answers
    mastered_at: datetime | None = None
    review_step: int = 0
    due_at: datetime | None = None


def bkt(p: float, correct: bool, guess: float) -> float:
    if correct:
        posterior = p * (1 - SLIP) / (p * (1 - SLIP) + (1 - p) * guess)
    else:
        posterior = p * SLIP / (p * SLIP + (1 - p) * (1 - guess))
    return posterior + (1 - posterior) * LEARN


def record(
    state: State,
    *,
    correct: bool,
    now: datetime,
    typed: bool = False,
    hinted: bool = False,
    ai_graded: bool = False,
    typed_possible: bool = True,
) -> State:
    """Apply one scored answer. `typed` means a number or a rubric-marked short answer."""
    if ai_graded and not correct:
        return state  # the grader can be wrong, so it never counts against the student

    guess = GUESS_AFTER_HINT if hinted else GUESS_TYPED if typed else GUESS_CHOICE
    state = replace(
        state,
        p=bkt(state.p, correct, guess),
        answers=state.answers + 1,
        typed_right=state.typed_right or (typed and correct),
        hinted=[*state.hinted, hinted][-2:],
    )
    if state.mastered_at is None and is_mastered(state, typed_possible):
        state = replace(state, mastered_at=now, due_at=now + timedelta(days=REVIEW_GAPS[0]))
    return state


def is_mastered(state: State, typed_possible: bool = True) -> bool:
    return (
        state.p >= MASTERED_AT
        and state.answers >= MIN_ANSWERS
        and (state.typed_right or (not typed_possible and state.answers >= MIN_CHOICE_ANSWERS))
        and not any(state.hinted)
    )


def review(state: State, *, correct: bool, now: datetime, typed: bool = False) -> State:
    step = min(state.review_step + 1, len(REVIEW_GAPS) - 1) if correct else 0
    return replace(
        state,
        p=bkt(state.p, correct, GUESS_TYPED if typed else GUESS_CHOICE),
        answers=state.answers + 1,
        review_step=step,
        due_at=now + timedelta(days=REVIEW_GAPS[step]),
    )


def status(state: State | None, now: datetime) -> str:
    if state is None or state.answers == 0:
        return "new"
    if state.mastered_at is None:
        return "learning"
    return "review" if state.due_at and state.due_at <= now else "mastered"
