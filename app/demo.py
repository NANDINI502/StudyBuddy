"""The demo class. The students are invented; the engine that scores them is the real one."""

import random
from datetime import timedelta

from sqlalchemy import func, insert, select, update

from app import course as courses, db, learning, teacher

NAMES = (
    "Aarav", "Diya", "Kabir", "Meera", "Rohan", "Ananya", "Vivaan", "Ishita", "Arjun", "Saanvi",
    "Dev", "Nisha", "Yash", "Tara", "Neel", "Priya", "Aditya", "Riya", "Farhan", "Zoya",
    "Harleen", "Joseph", "Lakshmi", "Imran",
)
# Ability sets the chance of a right answer. Wrong answers lean towards one idea per concept,
# the way a real class tends to share a few mistakes.
GROUPS = ((8, 0.3, 1), (10, 0.62, 3), (6, 0.9, 6))
CLASS_ID = "demo"  # fixed, so two visitors at once cannot make two demo classes


def simulate(conn, course, student_id, ability, reach, random_):
    student = lambda: learning.fresh(conn, student_id)

    def pick_choice(item, right):
        order = learning.option_order(student_id, item["id"])
        if right:
            return order.index(0)
        tagged = [i for i, tag in enumerate(item["tags"], 1) if isinstance(tag, str)]
        wrong = tagged[0] if tagged and random_.random() < 0.7 else random_.randint(1, 3)
        return order.index(wrong)

    attempt = 0
    while not (state := learning.placement_state(conn, student(), course))["done"]:
        attempt += 1
        if state.get("ask_level"):
            break
        item = course.question(state["question"]["id"])
        choice = pick_choice(item, random_.random() < ability)
        learning.placement_answer(conn, student(), course, f"p{attempt}", item["id"], choice)

    for concept in course.concepts[:reach]:
        for phase in ["try"] * 3 + ["check"] * 6:
            view = learning.next_question(conn, student(), course, concept["id"], phase)
            item = course.question(view["id"])
            right = random_.random() < ability
            if item["type"] == "number":
                marked = learning.mark(student(), item, number=item["answer"] + (0 if right else 1))
            elif item["type"] == "choice":
                marked = learning.mark(student(), item, choice=pick_choice(item, right))
            else:
                marked = {"correct": right, "chosen": None, "feedback": None, "steps": None}
            attempt += 1
            result = learning.record(conn, student(), course, item, f"a{attempt}", **marked)
            learning._save(conn, student(), open=None)
            if result["just_mastered"] or result["outcome"]:
                break


def _build() -> dict:
    """Run the simulation in memory. It makes thousands of queries, too many for a remote database."""
    random_ = random.Random(2026)
    scratch = db.make_engine("sqlite://")
    db.migrate(scratch)
    with scratch.begin() as conn:
        course = courses.load(conn)
        made = teacher.create_class(conn, "Class 11 A (demo)", "en", custom=False)
        names = list(NAMES)
        for count, ability, reach in GROUPS:
            for _ in range(count):
                student_id, _, _ = learning.create(conn, made["class_id"], names.pop(0))
                simulate(conn, course, student_id, ability, reach + random_.randint(0, 2), random_)
                seen = db.now() - timedelta(minutes=random_.randint(1, 60 * 30))
                conn.execute(update(db.students).where(db.students.c.id == student_id).values(last_active=seen))
        conn.execute(update(db.classes).values(id=CLASS_ID, is_demo=True))
        conn.execute(update(db.students).values(class_id=CLASS_ID))
        rows = {table: [dict(row._mapping) for row in conn.execute(select(table))]
                for table in (db.classes, db.students, db.attempts, db.mastery)}
    scratch.dispose()
    return rows


def missing(conn) -> bool:
    """True when there is no demo class, or only an empty one."""
    return not conn.scalar(select(func.count()).select_from(db.students).join(
        db.classes, db.classes.c.id == db.students.c.class_id).where(db.classes.c.is_demo.is_(True)))


def install(conn):
    rows = _build()
    for old in conn.execute(select(db.classes).where(db.classes.c.is_demo.is_(True))).all():
        teacher.delete_class(conn, old)
    for table, values in rows.items():
        conn.execute(insert(table), values)
