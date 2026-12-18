"""Checks on content and tutor replies. Plain Python, no LLM."""

import re

from app import numeric

WORD_LIMITS = {"new": 150, "some": 120, "strong": 90}

_NUMBER = r"-?\d+(?:\.\d+)?"
_SUM = re.compile(
    rf"(?<![\w.)^/*+=-])(?<!x )(?<![-+*/] )({_NUMBER}(?:\s+[-+x×*/]\s+{_NUMBER})+)\s*=\s*({_NUMBER})"
)


def _evaluate(expression: str) -> float:
    parts = expression.split()
    total, term, sign = 0.0, float(parts[0]), 1
    for operator, value in zip(parts[1::2], map(float, parts[2::2])):
        if operator in ("x", "×", "*"):
            term *= value
        elif operator == "/":
            term = term / value if value else float("inf")
        else:
            total, term, sign = total + sign * term, value, 1 if operator == "+" else -1
    return total + sign * term


def bad_arithmetic(text: str) -> list[str]:
    wrong = []
    for match in _SUM.finditer(text):
        expression, claimed = match.group(1), match.group(2)
        decimals = len(claimed.partition(".")[2])
        if abs(_evaluate(expression) - float(claimed)) > 0.5 * 10**-decimals + 1e-9:
            wrong.append(match.group(0))
    return wrong


_FORMULA = re.compile(r"[=^$\\]")
# Other subjects need plain signs: prices, code and word equations are not algebra.
_LATEX = re.compile(r"\\(?:frac|sqrt|cdot|times|sum|int|left|text|[(\[])")


def lesson_problems(cards: list[str], level: str, extra: str = "", *, any_subject: bool = False) -> list[str]:
    problems = [
        f"a card has more than {WORD_LIMITS[level]} words"
        for card in cards
        if len(card.split()) > WORD_LIMITS[level]
    ]
    text = "\n".join([*cards, extra])
    if level == "new" and (_LATEX if any_subject else _FORMULA).search(text):
        problems.append("a lesson for new learners has a formula")
    problems += [f"wrong arithmetic: {found}" for found in bad_arithmetic(text)]
    return problems


def question_problems(question: dict, known_ideas: set[str]) -> list[str]:
    options = [o.strip().lower() for o in question["options"]]
    problems = []
    if len(options) != 4 or len(set(options)) != 4:
        problems.append("options are not four distinct choices")
    if not 0 <= question["answer"] < 4:
        problems.append("there is no correct option")
    if any(tag and tag not in known_ideas for tag in question["tags"]):
        problems.append("unknown misconception")
    text = " ".join([question["q"], question["why"], *question["hints"]])
    problems += [f"wrong arithmetic: {found}" for found in bad_arithmetic(text)]
    return problems


def rubric_is_sound(rubric: list[str]) -> bool:
    """Each line must be one idea to look for. Score bands cannot be marked as met or missing."""
    return 2 <= len(rubric) <= 4 and not any(re.search(r"\d\s*(points?|marks?)\b", line, re.I) for line in rubric)


def _plain(text: str) -> str:
    return " " + " ".join(re.sub(r"[^\w.\- ]", " ", text.lower()).split()).strip(". ") + " "


_VERDICT = re.compile(
    r"^\W*(yes|no|correct|right|exactly|haan|nahi|sahi|bilkul)\b"
    r"|\b(that|it|this)('s| is) (not )?(right|correct|wrong|the answer)\b"
    r"|\b(sahi|galat) (jawab )?hai\b",
    re.IGNORECASE,
)
_LETTER = r"\b(answer|option|jawab|choice)\b[^.?!]{{0,20}}\b{letter}\b|\b{letter}\b (is|sahi) (correct|right|hai)"


def reveals_answer(reply: str, *, option: str | None, letter: str | None, value: float | None) -> bool:
    """True when a reply to an open question gives away or confirms its answer."""
    if _VERDICT.search(reply.strip()):
        return True
    if value is not None:
        return any(
            abs(float(found) - value) <= numeric.TOLERANCE
            for found in re.findall(_NUMBER, reply)
        )
    if option and _plain(option).strip() and _plain(option) in _plain(reply):
        return True
    return bool(letter and re.search(_LETTER.format(letter=letter), reply, re.IGNORECASE))


def quoted_in(quote: str, answer: str) -> bool:
    return bool(quote.strip()) and _plain(quote).strip() in _plain(answer)
