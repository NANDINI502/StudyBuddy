"""The two flows, clicked through in a real browser against a fake model.

Skipped when Playwright's Chromium is not installed: `python -m playwright install chromium`.
"""

import re
import socket
import threading
import time

import pytest
import uvicorn
from sqlalchemy import select

from app import config, course as courses, db, quota
from app.main import app

sync_api = pytest.importorskip("playwright.sync_api")
expect = sync_api.expect


@pytest.fixture
def site(database, fake):
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(100):
        if server.started:
            break
        time.sleep(0.05)
    yield f"http://127.0.0.1:{port}/"
    server.should_exit = True
    thread.join(timeout=5)


@pytest.fixture
def browser(site):
    with sync_api.sync_playwright() as playwright:
        try:
            chromium = playwright.chromium.launch()
        except sync_api.Error:
            pytest.skip("Chromium is not installed")
        yield chromium
        chromium.close()


@pytest.fixture
def opened(browser):
    """Every page opened here must finish without a script error or a blocked resource."""
    problems = []

    def new_page(width=1100):
        page = browser.new_context(viewport={"width": width, "height": 800}, reduced_motion="reduce").new_page()
        page.set_default_timeout(10_000)
        page.on("pageerror", lambda error: problems.append(str(error)))
        page.on("console", lambda m: "Content Security Policy" in m.text and problems.append(m.text))
        return page

    yield new_page
    assert problems == []


def open_question(nickname):
    """What the server knows the right answer to be, so the test can give it or miss it."""
    with db.engine().begin() as conn:
        student = conn.execute(select(db.students).where(db.students.c.nickname == nickname)).one()
        cls = conn.execute(select(db.classes).where(db.classes.c.id == student.class_id)).one()
        question = courses.load(conn, cls).question(student.open["qid"])
    return question, student.lang


def answer(page, nickname, right=True):
    page.locator(".option:not([disabled]), input#answer:not([disabled])").first.wait_for()
    question, lang = open_question(nickname)
    if question["type"] == "number":
        page.locator("#answer").fill(str(question["answer"] if right else question["answer"] + 7))
    else:
        correct = question[lang]["right"]
        options = page.locator(".option span")
        index = next(i for i in range(4) if (options.nth(i).inner_text().strip() == correct) == right)
        page.locator(".option").nth(index).click()
    page.get_by_role("button", name="Check answer").click()


def make_class(page, site, name, custom=False):
    page.goto(f"{site}#/teach")
    page.get_by_label("Class name").fill(name)
    domain, subject, topic = (("Science", "Biology", "Photosynthesis") if custom else
                              ("Computer science and AI", "Machine learning", "Neural networks (ready to use)"))
    for choice in (domain, subject, topic):
        page.get_by_role("radio", name=choice, exact=True).check()
    page.get_by_role("button", name="Create class").click()
    code = page.locator(".big-code").inner_text()
    page.get_by_role("link", name="Open the dashboard").click()
    page.get_by_role("heading", name=name).wait_for()
    return code, page.url


def join(page, site, code, nickname):
    page.goto(f"{site}#/join")
    page.get_by_label("Class code").fill(code)
    page.get_by_label("Nickname").fill(nickname)
    page.get_by_role("button", name="Join", exact=True).click()
    page.get_by_role("link", name="I have saved it").click()


def place(page, nickname, knows):
    page.get_by_role("button", name="Start", exact=True).click()
    for number in range(1, 10):
        heading = page.get_by_text(re.compile(rf"^Question {number}$"))
        done = page.get_by_role("button", name="I want to start somewhere else")
        expect(heading.or_(done)).to_be_visible()
        if done.is_visible():
            break
        if not knows:
            page.get_by_role("button", name="I don't know yet").click()
            continue
        shown = page.locator("h2#placement-q").inner_text()
        bank = courses.builtin()["questions"].values()
        correct = next(q["en"]["right"] for q in bank if q["type"] == "choice" and q["en"]["q"] == shown)
        page.locator(".option").filter(has=page.get_by_text(correct, exact=True)).first.click()
        page.get_by_role("button", name="Next", exact=True).click()
    page.get_by_role("button", name="I want to start somewhere else").click()
    page.locator("svg.net").wait_for()


def master(page, nickname):
    page.locator(".steps button", has_text="Check").click()
    expect(page.get_by_text("No hints now.")).to_be_visible()
    unlocked = page.get_by_role("button", name="See what you unlocked")
    for _ in range(6):
        answer(page, nickname)
        following = page.get_by_role("button", name="Next question")
        expect(unlocked.or_(following)).to_be_visible()
        if unlocked.is_visible():
            return unlocked.click()
        following.click()
    pytest.fail("six right answers in a row did not reach mastery")


def test_a_class_learns_and_the_teacher_sees_it(site, opened):
    teacher, strong, new = opened(), opened(), opened(width=360)
    code, dashboard = make_class(teacher, site, "Physics 11 B")

    join(strong, site, code, "Asha")
    place(strong, "Asha", knows=True)
    join(new, site, code, "Bilal")
    place(new, "Bilal", knows=False)
    expect(new.get_by_text("Starting out")).to_be_visible()
    assert new.evaluate("document.documentElement.scrollWidth <= window.innerWidth")

    # Wrong, then fixed, while the network is away for a moment.
    new.goto(f"{site}#/learn/c2")
    new.locator(".steps button", has_text="Try").click()
    answer(new, "Bilal", right=False)
    expect(new.get_by_role("heading", name=re.compile("Not yet"))).to_be_visible()
    new.context.set_offline(True)
    answer(new, "Bilal")
    expect(new.get_by_text("Saved on this device")).to_be_visible()
    new.context.set_offline(False)
    expect(new.get_by_role("heading", name="That's right")).to_be_visible()
    master(new, "Bilal")
    expect(new.get_by_text("You have learned The neuron.")).to_be_visible()

    teacher.reload()
    row = teacher.get_by_role("row", name=re.compile("Bilal"))
    expect(row).to_contain_text("1 / 8")
    expect(row).to_contain_text("Automatic (Starting out)")
    expect(teacher.get_by_role("row", name=re.compile("Asha"))).to_contain_text("Automatic (Going deeper)")


def test_live_question_worksheets_and_hinglish(site, opened):
    teacher, pupil = opened(), opened()
    code, dashboard = make_class(teacher, site, "Live class")
    join(pupil, site, code, "Charu")
    place(pupil, "Charu", knows=False)

    teacher.goto(f"{dashboard}/live")
    teacher.get_by_role("button", name="Ask the class").first.click()
    pupil.goto(f"{site}#/live")
    pupil.locator(".option").first.click()
    pupil.get_by_role("button", name="Send answer").click()
    expect(teacher.get_by_text("1 of 1 have answered.")).to_be_visible()
    teacher.get_by_role("button", name="Show the answer").click()
    expect(pupil.locator(".note h3")).to_be_visible()

    teacher.goto(f"{dashboard}/worksheets")
    expect(teacher.locator(".worksheet")).to_have_count(4)
    teacher.emulate_media(media="print")
    expect(teacher.locator(".top")).to_be_hidden()
    teacher.emulate_media(media="screen")

    pupil.goto(f"{site}#/map")
    pupil.get_by_role("button", name="Hinglish").click()
    expect(pupil.get_by_role("heading", level=1)).to_have_text("Live class")
    expect(pupil.get_by_role("link", name="Meri progress")).to_be_visible()


def test_used_up_quota_leaves_lessons_working(site, opened, monkeypatch):
    teacher, pupil = opened(), opened()
    code, _ = make_class(teacher, site, "Quota class")
    join(pupil, site, code, "Dev")
    place(pupil, "Dev", knows=False)
    monkeypatch.setattr(quota, "left", lambda *a, **k: 0)

    pupil.goto(f"{site}#/learn/c2")
    pupil.get_by_role("button", name="Ask", exact=True).click()
    pupil.get_by_label("Your question").fill("what is a bias?")
    pupil.get_by_role("button", name="Send", exact=True).click()
    expect(pupil.get_by_text("Live AI is used up for today.")).to_be_visible()
    pupil.keyboard.press("Escape")
    pupil.locator(".steps button", has_text="Try").click()
    answer(pupil, "Dev")
    expect(pupil.get_by_role("heading", name="That's right")).to_be_visible()


def tab_to(page, pattern):
    """Move with the Tab key only, the way someone without a mouse does."""
    for _ in range(80):
        page.keyboard.press("Tab")
        label = page.evaluate("document.activeElement === document.body ? '' : (document.activeElement.getAttribute('aria-label') || document.activeElement.innerText || document.activeElement.labels?.[0]?.innerText || '').trim()")
        if re.search(pattern, label):
            return
    pytest.fail(f"Tab never reached {pattern}")


def test_a_student_can_get_through_by_keyboard(site, opened):
    teacher, pupil = opened(), opened()
    code, _ = make_class(teacher, site, "Keyboard class")
    pupil.goto(site)
    tab_to(pupil, "Join a class")
    pupil.keyboard.press("Enter")
    tab_to(pupil, "Class code")
    pupil.keyboard.type(code)
    tab_to(pupil, "Nickname")
    pupil.keyboard.type("Esha")
    pupil.keyboard.press("Enter")
    expect(pupil.get_by_role("link", name="I have saved it")).to_be_visible()
    tab_to(pupil, "I have saved it")
    pupil.keyboard.press("Enter")
    expect(pupil.get_by_role("button", name="Start", exact=True)).to_be_visible()
    tab_to(pupil, "^Start$")
    pupil.keyboard.press("Enter")
    for _ in range(10):
        done = pupil.get_by_role("button", name="I want to start somewhere else")
        unsure = pupil.get_by_role("button", name="I don't know yet")
        expect(done.or_(unsure)).to_be_enabled()
        if done.is_visible():
            break
        with pupil.expect_response("**/api/placement"):
            tab_to(pupil, "I don't know yet")
            pupil.keyboard.press("Enter")
    tab_to(pupil, "I want to start somewhere else")
    pupil.keyboard.press("Enter")
    expect(pupil.get_by_role("link", name=re.compile("^Start:"))).to_be_visible()
    tab_to(pupil, "^Start:")
    pupil.keyboard.press("Enter")
    expect(pupil.locator(".steps")).to_be_visible()
    tab_to(pupil, "Try")
    pupil.keyboard.press("Enter")
    expect(pupil.locator(".option").first).to_be_visible()
    tab_to(pupil, r"^A\b")
    pupil.keyboard.press("Enter")
    tab_to(pupil, "Check answer")
    pupil.keyboard.press("Enter")
    expect(pupil.locator(".feedback")).to_be_visible()


MAP = {"goal_parts": [], "concepts": [
    {"id": f"k{n}", "name": f"Leaf idea {n}", "goal": f"Explain leaf idea {n}", "needs": [f"k{n - 1}"] if n > 1 else [],
     "wrong_ideas": [{"name": "plants eat soil", "fix": "Plants make their food from air and water."}]}
    for n in range(1, 6)], "not_covered": ["the light independent reactions"]}

LESSON = {
    "cards": ["A leaf takes in light and uses it to make sugar."], "example_setup": "A plant sits by a window.",
    "example_steps": ["Light reaches the leaf.", "The leaf makes sugar."], "predict_q": "What happens in the dark?",
    "predict_options": ["It stops", "It speeds up", "Nothing changes"], "predict_right": "It stops",
    "predict_reveal": "It stops. Light is needed.", "not_covered": [],
}

QUESTIONS = {
    "questions": [
        {"tier": 1 + n % 3, "q": f"Question {n} about leaves?", "options": ["Light", "Sand", "Plastic", "Noise"],
         "answer": 0, "tags": [None] * 4, "feedback": [None, "No.", "No.", "No."], "why": "Light powers it.",
         "hints": ["Think about the sun.", "What is bright?", "It comes from above."]} for n in range(6)],
    "short_question": "Why does a leaf need light?", "rubric": ["light is energy", "sugar is made"],
}


def test_a_teacher_builds_a_course_from_notes(site, opened, fake):
    fake.replies.update({
        "ConceptMap": [MAP], "Lesson": [LESSON], "QuestionSet": [QUESTIONS],
        "Solutions": [{"solutions": [{"number": n, "answer": 0} for n in range(6)]}],
    })
    teacher, pupil = opened(), opened()
    code, dashboard = make_class(teacher, site, "Biology", custom=True)
    teacher.goto(f"{dashboard}/course")
    expect(teacher.get_by_label("Topic")).to_have_value("Biology: Photosynthesis")
    expect(teacher.get_by_label("What should students be able to do at the end?")).to_have_value(re.compile("plants make food"))
    join(pupil, site, code, "Farah")
    expect(pupil.get_by_text("Your teacher is still preparing it.", exact=False)).to_be_visible()
    teacher.get_by_label("Your notes (optional)").fill("Leaves use light, water and carbon dioxide to make sugar.")
    teacher.get_by_role("button", name="Propose a concept map").click()
    expect(teacher.get_by_text("Your notes do not cover")).to_be_visible()
    teacher.get_by_role("button", name="Approve the map").click()
    expect(teacher.get_by_text("Saved.", exact=False)).to_be_visible()

    teacher.goto(f"{dashboard}/content")
    expect(teacher.get_by_text("Written by AI.", exact=False)).to_be_visible()
    teacher.get_by_role("button", name="Mark as checked").click()
    expect(teacher.get_by_text("You have checked it.", exact=False)).to_be_visible()

    pupil.goto(f"{site}#/start")
    pupil.reload()
    buttons = [pupil.get_by_role("button", name=name, exact=True)
               for name in ("I want to start somewhere else", "Start", "I don't know yet", "Building up")]
    for _ in range(12):
        expect(buttons[0].or_(buttons[1]).or_(buttons[2]).or_(buttons[3]).first).to_be_enabled()
        button = next(b for b in buttons if b.is_visible())
        if button is buttons[1]:
            button.click()
            continue
        with pupil.expect_response(re.compile(r"/api/(placement|me)")):
            button.click()
        if button is buttons[0]:
            break
    pupil.goto(f"{site}#/map")
    expect(pupil.locator("svg.net [data-node]")).to_have_count(5)
    pupil.goto(f"{site}#/learn/k1")
    expect(pupil.get_by_role("heading", name="Leaf idea 1")).to_be_visible()


def test_a_teacher_can_write_in_any_subject(site, opened):
    page = opened(width=360)
    page.goto(f"{site}#/teach")
    page.get_by_label("Class name").fill("Music club")
    create = page.get_by_role("button", name="Create class")
    page.get_by_role("radio", name="Another domain").check()
    page.get_by_label("Name of the subject").fill("Music")
    expect(create).to_be_disabled()
    page.get_by_label("Name of the topic").fill("Rhythm and taal")
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    create.click()
    page.get_by_role("link", name="Set up the course").click()
    expect(page.get_by_label("Topic")).to_have_value("Music: Rhythm and taal")


def test_the_demo_class_fills_itself(site, opened):
    page = opened()
    page.goto(f"{site}#/demo")
    # The first visit runs the whole simulation.
    expect(page.get_by_role("row", name=re.compile("Aarav"))).to_be_visible(timeout=30_000)
    expect(page.locator("tbody tr")).to_have_count(24)
