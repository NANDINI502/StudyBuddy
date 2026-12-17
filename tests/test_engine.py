from datetime import datetime, timedelta
from math import exp
from random import Random

import pytest

from app import mastery, numeric, placement

NOW = datetime(2026, 12, 17, 10, 0)


def test_placement_worked_example():
    belief = placement.estimate([(2, True), (3, False), (2, True), (3, False)])
    assert belief["new"] == pytest.approx(0.26, abs=0.01)
    assert belief["some"] == pytest.approx(0.51, abs=0.01)
    assert belief["strong"] == pytest.approx(0.23, abs=0.01)


def test_placement_starts_at_tier_two_and_caps_each_tier():
    answers = []
    rng = Random(1)
    assert placement.next_tier(answers) == 2
    while (tier := placement.next_tier(answers)) is not None:
        answers.append((tier, rng.random() < 0.5))
    assert 4 <= len(answers) <= 8
    assert all(sum(t == tier for t, _ in answers) <= 4 for tier in (1, 2, 3))


@pytest.mark.parametrize("level", placement.LEVELS)
def test_placement_simulation(level):
    rng = Random(level)
    placed = 0
    for _ in range(2000):
        answers = []
        while (tier := placement.next_tier(answers)) is not None:
            answers.append((tier, rng.random() < placement.P_CORRECT[level][tier]))
        placed += placement.result(answers)[0] == level
    assert placed / 2000 >= 0.75


def run(steps):
    state, seen = mastery.State(), []
    for correct, typed in steps:
        state = mastery.record(state, correct=correct, typed=typed, now=NOW)
        seen.append(state.p)
    return state, seen


def test_mastery_all_right():
    state, seen = run([(True, False), (True, False), (True, True)])
    assert seen == pytest.approx([0.666, 0.896, 0.995], abs=0.001)
    assert state.mastered_at == NOW
    assert state.due_at == NOW + timedelta(days=1)


def test_mastery_with_a_mistake():
    _, seen = run([(True, False), (False, False), (True, True), (True, False)])
    assert seen == pytest.approx([0.666, 0.328, 0.913, 0.978], abs=0.001)


def test_no_mastery_without_a_typed_answer():
    state, _ = run([(True, False)] * 6)
    assert state.p > 0.95 and state.mastered_at is None


def test_hints_on_final_two_block_mastery():
    state, _ = run([(True, False), (True, False), (True, True)])
    state = mastery.State(p=0.99, answers=4, typed_right=True, hinted=[True, False])
    assert not mastery.is_mastered(state)


def test_hinted_answer_is_weaker_evidence():
    plain = mastery.record(mastery.State(), correct=True, now=NOW)
    hinted = mastery.record(mastery.State(), correct=True, hinted=True, now=NOW)
    assert hinted.p < plain.p


def test_ai_graded_wrong_answer_never_lowers():
    state = mastery.State(p=0.7, answers=2)
    assert mastery.record(state, correct=False, typed=True, ai_graded=True, now=NOW) == state


def test_review_dates():
    state, _ = run([(True, False), (True, False), (True, True)])
    gaps = []
    for _ in range(4):
        state = mastery.review(state, correct=True, now=NOW)
        gaps.append((state.due_at - NOW).days)
    assert gaps == [3, 7, 16, 16]
    before = state.p
    state = mastery.review(state, correct=False, now=NOW)
    assert (state.due_at - NOW).days == 1 and state.p < before
    assert mastery.status(state, NOW + timedelta(days=2)) == "review"


def independent_answer(kind, v):
    if kind == "rule":
        return v["w"] * v["x"] + v["b"]
    if kind == "sum":
        return sum((v["w1"] * v["x1"], v["w2"] * v["x2"], v["b"]))
    if kind == "relu":
        z = v["x"] * v["w"] + v["b"]
        return z if z > 0 else 0
    if kind == "sigmoid":
        return exp(v["z"]) / (exp(v["z"]) + 1)
    if kind == "forward":
        hidden = [
            max(v["a"] * v["x1"] + v["b"] * v["x2"], 0),
            max(v["c"] * v["x1"] + v["d"] * v["x2"], 0),
        ]
        return v["v"] * hidden[0] + v["u"] * hidden[1]
    if kind == "loss":
        return (v["t"] - v["y"]) ** 2
    if kind in ("step", "blame"):
        def loss(w):
            if kind == "step":
                return (w - v["t"]) ** 2
            return (v["w2"] * max(0, w * v["x"]) - v["t"]) ** 2

        w = v["w"] if kind == "step" else v["w1"]
        slope = (loss(w + 1e-5) - loss(w - 1e-5)) / 2e-5
        return w - v["rate"] * slope if kind == "step" else slope
    if kind == "gap":
        return (v["a"] + v["b"] + v["c"]) / 3 - v["train"]


@pytest.mark.parametrize("kind", numeric.KINDS)
def test_numeric_questions_match_an_independent_calculation(kind):
    for seed in range(200):
        item = numeric.build(kind, seed)
        expected = independent_answer(kind, item["values"])
        assert item["answer"] == pytest.approx(expected, abs=1e-4)
        assert numeric.is_correct(item, round(item["answer"], 2))
        assert numeric.prompt(item, "en") and numeric.prompt(item, "hi")
