"""Bayesian estimate of a student's starting level. No LLM involved."""

from math import log2

LEVELS = ("new", "some", "strong")

# P(correct | level, tier). Starting estimates, not measured data.
P_CORRECT = {
    "new": {1: 0.36, 2: 0.27, 3: 0.25},
    "some": {1: 0.84, 2: 0.39, 3: 0.27},
    "strong": {1: 0.88, 2: 0.84, 3: 0.77},
}

FIRST_TIER = 2
MIN_QUESTIONS = 4
MAX_QUESTIONS = 8
MAX_PER_TIER = 4
CONFIDENT = 0.85
UNCLEAR = 0.6


def prior() -> dict[str, float]:
    return {level: 1 / 3 for level in LEVELS}


def update(belief: dict[str, float], tier: int, correct: bool) -> dict[str, float]:
    weighted = {
        level: p * (P_CORRECT[level][tier] if correct else 1 - P_CORRECT[level][tier])
        for level, p in belief.items()
    }
    total = sum(weighted.values())
    return {level: value / total for level, value in weighted.items()}


def estimate(answers: list[tuple[int, bool]]) -> dict[str, float]:
    belief = prior()
    for tier, correct in answers:
        belief = update(belief, tier, correct)
    return belief


def _entropy(belief):
    return -sum(p * log2(p) for p in belief.values() if p > 0)


def _expected_entropy(belief, tier):
    p_right = sum(belief[level] * P_CORRECT[level][tier] for level in LEVELS)
    return p_right * _entropy(update(belief, tier, True)) + (1 - p_right) * _entropy(
        update(belief, tier, False)
    )


def finished(answers: list[tuple[int, bool]]) -> bool:
    if len(answers) >= MAX_QUESTIONS:
        return True
    return len(answers) >= MIN_QUESTIONS and max(estimate(answers).values()) >= CONFIDENT


def next_tier(answers: list[tuple[int, bool]]) -> int | None:
    if finished(answers):
        return None
    if not answers:
        return FIRST_TIER
    belief = estimate(answers)
    used = [tier for tier, _ in answers]
    open_tiers = [t for t in (1, 2, 3) if used.count(t) < MAX_PER_TIER]
    return min(open_tiers, key=lambda t: _expected_entropy(belief, t))


def result(answers: list[tuple[int, bool]]) -> tuple[str, bool]:
    """The most likely level, and whether the student sits between two levels."""
    belief = estimate(answers)
    level = max(belief, key=belief.get)
    return level, belief[level] < UNCLEAR
