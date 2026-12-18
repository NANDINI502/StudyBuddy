# StudyBuddy

A teaching assistant for any subject. The whole class shares the same goals, and each student gets a
different route to them. The interface is in English and Hinglish.

## What it does

**Teachers** pick a domain, a subject and a topic, or write their own. Neural networks is ready to use,
with checked lessons, questions and interactive demos. For every other topic, AI proposes a map of 5 to 9
concepts from the topic and any notes or PDF. Students see nothing until the teacher approves the map.
The dashboard shows who is stuck and on which wrong idea, and offers groups, live questions, worksheets
and reteach plans.

**Students** join with a class code and a nickname. Lessons, hints, practice, checks and spaced review
follow from a short placement check, or from a level they choose when a course has no questions yet.

## How it adapts

Python decides, the language model only writes.

- **Placement** (`app/placement.py`): a Bayesian estimate of one of three levels, in 4 to 8 questions.
  Its probabilities are starting estimates, not measured data.
- **Mastery** (`app/mastery.py`): Bayesian Knowledge Tracing. A concept needs 0.95, at least 3 answers,
  and one typed number or marked written answer. If no typed question can be asked, for example when the
  AI quota is used up in an AI-written course, 5 answers are needed instead.
- **Review**: mastered concepts come back after 1, 3, 7 and 16 days.
- **AI content** is checked before it is shown: shape, arithmetic, and a second model that must solve each
  question without seeing the key.
- **The tutor** gives hints and never the answer to an open question. Python checks every reply.

## Run it locally

Needs Python 3.12 or newer.

```
python -m venv .venv
.venv\Scripts\activate            # macOS or Linux: source .venv/bin/activate
pip install -e ".[dev]"
copy .env.example .env            # macOS or Linux: cp .env.example .env
uvicorn app.main:app --reload
```

Open http://127.0.0.1:8000. Put a key in `.env` as `LLM_API_KEY` to turn on live AI.

## Test it

```
python -m playwright install chromium     # once, for the browser tests
pytest
python -m scripts.evaluate                # 16 checks against the real models, uses your AI quota
```

`scripts/evaluate.py` saves every reply in `scripts/eval_results.json` and continues where it stopped.

## Deploy

The app runs on Vercel with Postgres. Set `DATABASE_URL`, `LLM_API_KEY` and `CRON_SECRET` there, then run
`python -m scripts.migrate` against that database. Without `CRON_SECRET` the daily cleanup does not run.
The demo class builds itself on the first visit. `python -m scripts.seed_demo` rebuilds it.

## Limits and privacy

- Live AI is limited per student and per class each day. People learning without a class share one
  class-sized allowance.
- Only a nickname and learning data are stored. Tutor chats are deleted after 7 days, and unused classes
  and solo learners after 120 days.
- Anyone with a teacher link can open that class. There are no accounts and no way to recover a lost link.
- Number questions and interactive demos exist only in the neural networks course.
- Lessons and questions are written only by `MODEL_WRITE`. When its quota is used up, new ones wait.
- AI-written courses can contain mistakes. Teachers should read them before relying on them.

## Add a topic to the picker

Edit `app/courses/catalog.json`. A topic needs a name and a goal in both languages.
