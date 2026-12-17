"""Check the built in question bank.

    python -m scripts.verify_bank            structure and arithmetic, no AI needed
    python -m scripts.verify_bank --solve    also have the checking model solve every question

Solved questions are remembered in verified.json, so a rerun only checks what changed.
A disagreement is listed for a person to look at; fix the question, or add its id to "accepted"
in verified.json with the reason the key is right.
"""

import hashlib
import json
import re
import sys
import time

from app import checks, db, llm, prompts, schemas
from app.course import builtin

LONGEST_LIMIT = 0.4
BATCH = 8


def problems() -> list[str]:
    data = builtin()
    ideas = set(data["misconceptions"])
    found, seen, longest = [], set(), 0
    choice = [q for q in data["questions"].values() if q["type"] == "choice"]

    for q in choice:
        if q["id"] in seen:
            found.append(f"{q['id']}: repeated id")
        seen.add(q["id"])
        if any(isinstance(t, str) and t not in ideas for t in q["tags"]):
            found.append(f"{q['id']}: unknown misconception")
        for lang in ("en", "hi"):
            text = q[lang]
            options = [text["right"], *(w[0] for w in text["wrong"])]
            if len({o.strip().lower() for o in options}) != 4:
                found.append(f"{q['id']} {lang}: options are not four distinct choices")
            right = text["right"].strip()
            if len(right) > 6 and any(right.lower() in hint.lower() for hint in text["hints"]):
                found.append(f"{q['id']} {lang}: a hint contains the answer")
            if re.fullmatch(r"-?\d+(\.\d+)?", right) and any(
                    re.search(rf"(=|is|hai)\s*{re.escape(right)}(?![\d.])", h) for h in text["hints"]):
                found.append(f"{q['id']} {lang}: a hint states the number")
        longest += len(q["en"]["right"]) > max(len(w[0]) for w in q["en"]["wrong"])

    if longest > LONGEST_LIMIT * len(choice):
        found.append(f"the correct option is the longest in {longest} of {len(choice)} questions")
    found += [f"wrong arithmetic in questions: {bad}" for bad in _bad_sums(data["questions"])]
    found += [f"wrong arithmetic in lessons: {bad}" for bad in _bad_sums(data["lessons"])]

    for concept, lesson in data["lessons"].items():
        for level in checks.WORD_LIMITS:
            for lang in ("en", "hi"):
                body = lesson[level][lang]
                example = "\n".join([body["example"]["setup"], *body["example"]["steps"]])
                found += [f"{concept} {level} {lang}: {p}"
                          for p in checks.lesson_problems(body["cards"], level, example)]
    return found


def _bad_sums(node) -> list[str]:
    if isinstance(node, str):
        return checks.bad_arithmetic(node)
    children = node.values() if isinstance(node, dict) else node if isinstance(node, list) else []
    return [bad for child in children for bad in _bad_sums(child)]


def solve():
    db.migrate()
    store = builtin_path().with_name("verified.json")
    saved = json.loads(store.read_text(encoding="utf-8")) if store.exists() else {}
    saved.setdefault("agreed", {})
    saved.setdefault("accepted", {})
    disagreed = saved["disagreed"] = {}

    todo = [q for q in builtin()["questions"].values()
            if q["type"] == "choice" and saved["agreed"].get(q["id"]) != digest(q)
            and q["id"] not in saved["accepted"]]
    print(f"{len(todo)} questions to solve")

    for start in range(0, len(todo), BATCH):
        batch = todo[start:start + BATCH]
        # The key is option 0 in the files, so shuffle by hash before the model sees them.
        orders = [sorted(range(4), key=lambda i, q=q: hashlib.sha256(f"{q['id']}{i}".encode()).digest())
                  for q in batch]
        user = "\n\n".join(
            f"Question {n}: {q['en']['q']}\n" + "\n".join(
                f"{k}. {[q['en']['right'], *(w[0] for w in q['en']['wrong'])][i]}" for k, i in enumerate(order))
            for n, (q, order) in enumerate(zip(batch, orders)))
        try:
            solved, model = llm.run("solve", "check", prompts.SOLVER, user, schemas.Solutions,
                                    class_id=None, temperature=0)
        except llm.Unavailable as error:
            print(f"Stopped: live AI unavailable ({error.reason}). Run again to continue.")
            break
        picked = {s.number: s.answer for s in solved.solutions}
        for n, (q, order) in enumerate(zip(batch, orders)):
            answer = picked.get(n)
            if answer is not None and 0 <= answer < 4 and order[answer] == 0:
                saved["agreed"][q["id"]] = digest(q)
            else:
                disagreed[q["id"]] = {"model": model, "question": q["en"]["q"], "key": q["en"]["right"]}
        store.write_text(json.dumps(saved, indent=1, ensure_ascii=False), encoding="utf-8")
        time.sleep(8)

    print(f"Agreed: {len(saved['agreed'])}. To review: {len(disagreed)}.")
    for qid, item in disagreed.items():
        print(f"  {qid}: {item['question']}  (key: {item['key']})")


def builtin_path():
    from app.config import ROOT

    return ROOT / "app" / "courses" / "neural_networks" / "concepts.json"


def digest(question) -> str:
    return hashlib.sha256(json.dumps(question["en"], sort_keys=True).encode()).hexdigest()[:16]


if __name__ == "__main__":
    found = problems()
    print("\n".join(found) or "Structure, hints, option lengths and arithmetic: all good.")
    if "--solve" in sys.argv:
        solve()
    sys.exit(1 if found else 0)
