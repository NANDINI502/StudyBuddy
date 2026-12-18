"""One job in, one validated object out."""

import logging

from openai import APIError, OpenAI, RateLimitError
from pydantic import BaseModel, ValidationError

from app import quota
from app.config import settings
from app.schemas import Lesson

log = logging.getLogger("layerwise.llm")

MAX_OUTPUT = 3500


class Unavailable(Exception):
    """Live AI cannot answer right now. Everything built in keeps working."""

    def __init__(self, reason: str, retry_after: int | None = None):
        super().__init__(reason)
        self.reason = reason
        self.retry_after = retry_after


def models_for(role: str) -> list[str]:
    """The model for a role and one fallback. Writing and checking never share a model.

    Lessons and questions are kept for the whole class, so the small chat model never writes them.
    A lesson may come from the checking model instead, because nothing solves a lesson blind.
    Questions have no fallback: the checking model has to stay a stranger to them.
    """
    s = settings()
    return {
        "author": [s.model_write],
        "lesson": [s.model_write, s.model_check],
        "write": [s.model_write, s.model_chat],
        "check": [s.model_check],
        "chat": [s.model_chat, s.model_write],
    }[role]


def _send(model: str, system: str, user: str, schema: type[BaseModel], temperature: float):
    """The only network call. Tests replace it."""
    s = settings()
    if not s.llm_api_key:
        raise Unavailable("no_key")
    client = OpenAI(base_url=s.llm_base_url, api_key=s.llm_api_key, timeout=60, max_retries=0)
    extra = {"reasoning_effort": "low"} if "gpt-oss" in model else {}
    limit = MAX_OUTPUT
    if "qwen" in model and schema is Lesson:
        # Groq's free plan refuses this model more than 1,000 output tokens a minute.
        limit, extra = 950, {"reasoning_effort": "none"}
    reply = client.chat.completions.create(
        model=model,
        temperature=temperature,
        max_completion_tokens=limit,
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        response_format={
            "type": "json_schema",
            "json_schema": {"name": schema.__name__, "strict": True, "schema": schema.model_json_schema()},
        },
        **extra,
    )
    return reply.choices[0].message.content, reply.usage.prompt_tokens, reply.usage.completion_tokens


def run(job: str, role: str, system: str, user: str, schema: type[BaseModel], *,
        class_id: str | None, student_id: str | None = None, temperature: float = 0.3):
    waits = []
    # A model sometimes breaks the required shape by chance, so each gets a second go at that.
    queue = [(model, True) for model in models_for(role)]
    while queue:
        model, may_retry = queue.pop(0)
        try:
            text, tokens_in, tokens_out = _send(model, system, user, schema, temperature)
        except RateLimitError as error:
            waits.append(int(float(error.response.headers.get("retry-after", 60))))
            continue
        except APIError as error:
            log.warning("llm job=%s model=%s failed: %s %s", job, model, type(error).__name__, error.code)
            if may_retry and error.code == "json_validate_failed":
                queue.insert(0, (model, False))
            continue

        quota.record(class_id=class_id, student_id=student_id, job=job, model=model,
                     tokens_in=tokens_in, tokens_out=tokens_out)
        log.info("llm job=%s model=%s tokens_in=%s tokens_out=%s", job, model, tokens_in, tokens_out)
        try:
            return schema.model_validate_json(text), model
        except ValidationError:
            log.warning("llm job=%s model=%s returned an invalid shape", job, model)
    raise Unavailable("busy", min(waits, default=None))
